import type {ProductRecord} from './productCatalog';
export interface ProductAccountStatus {epoch:number;user:{userId:string;loginName:string;displayName:string;expiresAt?:string}|null;connected:boolean}
export type ProductOemEdition = 'PERSONAL' | 'PERSONAL_MONTHLY' | 'TEAM';
export interface ProductOemGrant {
 organizationId:string;
 edition:ProductOemEdition;
 active?:boolean;
 expiresAt?:string|null;
}
export interface ProductConflict {productId:string;localRevision:number;local:ProductRecord|null;localDeleted:boolean;server:{revision:number;deleted:boolean;draft:ProductRecord['draft']|null}}
export interface ProductAccountPort {
 status():Promise<ProductAccountStatus>;login(loginName:string,password:string,activationToken:string|null):Promise<ProductAccountStatus>;logout():Promise<ProductAccountStatus>;
 refreshProfile(epoch:number):Promise<ProductAccountStatus>;rename(epoch:number,displayName:string):Promise<ProductAccountStatus>;
 sync(epoch:number):Promise<{uploaded:number;pending:number;conflicts:number}>;
 unbound(epoch:number):Promise<{items:ProductRecord[];total:number}>;join(epoch:number,id:string,revision:number):Promise<ProductRecord>;
 conflicts(epoch:number):Promise<{items:ProductConflict[]}>;resolve(epoch:number,id:string,localRevision:number,remoteRevision:number,choice:'LOCAL'|'SERVER'):Promise<void>;
}
function syncMessage(result:unknown){const report=result as {uploaded:number;pending:number;conflicts:number};if(![report.uploaded,report.pending,report.conflicts].every(n=>Number.isSafeInteger(n)&&n>=0))throw new Error('PRODUCT_SYNC_RESPONSE_INVALID');return report.pending||report.conflicts?`已同步 ${report.uploaded} 个产品，待同步 ${report.pending} 个，需确认冲突 ${report.conflicts} 个。`:'同步完成。';}
// Account metadata is view state only. Ownership and session decisions remain native/server-side.
export class ProductAccountWorkflow {
 state:ProductAccountStatus={epoch:0,user:null,connected:false};unbound:ProductRecord[]=[];unboundTotal=0;conflicts:ProductConflict[]=[];busy=false;message='';
 constructor(readonly port:ProductAccountPort){}
 private pendingSaveEpoch:number|null=null;
 async refresh(){this.state=await this.port.status();const [local,conflicts]=await Promise.all([this.port.unbound(this.state.epoch),this.port.conflicts(this.state.epoch)]);this.unbound=local.items;this.unboundTotal=local.total;this.conflicts=conflicts.items;}
 async refreshProfile(){
  const {epoch,connected}=this.state;
  if(!connected)return;
  let state:ProductAccountStatus;
  try{state=await this.port.refreshProfile(epoch);}
  catch{state=await this.port.status();}
  if(this.state.epoch===epoch)this.state=state;
 }
 async rename(displayName:string){
  const {epoch,connected}=this.state;
  if(!connected)throw new Error('ACCOUNT_SESSION_REQUIRED');
  try{
   const state=await this.port.rename(epoch,displayName);
   if(this.state.epoch!==epoch)throw new Error('ACCOUNT_STALE_OPERATION');
   this.state=state;
  }catch(error){
   if(this.state.epoch===epoch){
    const status=await this.port.status().catch(()=>null);
    if(status && this.state.epoch===epoch)this.state=status;
   }
   throw error;
  }
 }
 async run(action:()=>Promise<unknown>,success:string|((result:unknown)=>string)){if(this.busy)return;this.busy=true;this.message='';try{const result=await action();await this.refresh();this.message=typeof success==='string'?success:success(result);}catch(error){const code=String(error);this.message=code.includes('ACCOUNT_CREDENTIAL_INVALID')?'账号或密码不正确。':code.includes('ACCOUNT_ATTEMPTS_LIMITED')?'尝试次数较多，请稍后再试。':code.includes('ACCOUNT_SESSION_REQUIRED')?'请重新登录后再同步。':code.includes('REVISION_CONFLICT')||code.includes('STALE')?'内容已发生变化，请重新查看后操作。':'暂时无法完成，请稍后重试。';try{await this.refresh();}catch{/* Keep the last visible state; never expose transport errors. */}}finally{this.busy=false;const queued=this.pendingSaveEpoch;this.pendingSaveEpoch=null;if(queued!==null)await this.localSaved(queued);}}
 async login(name:string,password:string,activationToken:string|null){await this.run(async()=>{this.state=await this.port.login(name,password,activationToken);await this.port.sync(this.state.epoch);},'已登录。');}
 async logout(){await this.run(async()=>{this.state=await this.port.logout();},'已退出账号。');}
 async sync(){await this.run(()=>this.port.sync(this.state.epoch),syncMessage);}
 async localSaved(expectedEpoch:number){if(this.busy){this.pendingSaveEpoch=expectedEpoch;return;}await this.run(async()=>{let uploaded=0;let report:{uploaded:number;pending:number;conflicts:number}|null=null;for(let batch=0;batch<20;batch++){const status=await this.port.status();if(status.epoch!==expectedEpoch)return 'CHANGED';if(!status.connected)return 'OFFLINE';report=await this.port.sync(expectedEpoch);syncMessage(report);uploaded+=report.uploaded;if(report.pending===0||report.uploaded===0)break;}return report?{...report,uploaded}:null;},result=>result==='CHANGED'?'已保存在本机。账号已改变，请重新查看产品。':result==='OFFLINE'||result===null?'已保存在本机，登录后可同步。':syncMessage(result));}
 async join(record:ProductRecord){await this.run(async()=>{await this.port.join(this.state.epoch,record.productId,record.revision);if(this.state.connected)await this.port.sync(this.state.epoch);},'已加入当前账号，这台电脑上的产品仍保留。');}
 async resolve(row:ProductConflict,choice:'LOCAL'|'SERVER'){await this.run(async()=>{await this.port.resolve(this.state.epoch,row.productId,row.localRevision,row.server.revision,choice);if(this.state.connected)await this.port.sync(this.state.epoch);},'已按您的选择保留产品。');}
}
