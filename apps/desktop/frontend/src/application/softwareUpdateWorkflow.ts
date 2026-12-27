import type { UpdateContext } from './catalogUpdateWorkflow';

export interface SoftwareCandidate {id:string;currentVersion:string;version:string;notes:string;sizeBytes:number}
export interface SoftwareProgress {downloadedBytes:number;totalBytes:number}
export interface SoftwareState {currentVersion:string;lastSuccessfulCheckMs:number|null}
export interface SoftwareCheck {currentVersion:string;candidate:SoftwareCandidate|null;checkedAtMs:number}
export interface SoftwareUpdatePort {
 readState(context:UpdateContext):Promise<SoftwareState>;
 check(context:UpdateContext):Promise<SoftwareCheck>;
 download(id:string,progress:(value:SoftwareProgress)=>void):Promise<void>;
 install(id:string):Promise<void>;
}
export type SoftwareStatus='unchecked'|'checking'|'current'|'available'|'downloading'|'downloaded'|'installing'|'failed';
export class SoftwareUpdateWorkflow {
 currentVersion='';candidate:SoftwareCandidate|null=null;lastSuccessfulCheckMs:number|null=null;
 status:SoftwareStatus='unchecked';lastError='';progress:SoftwareProgress|null=null;
 private context:UpdateContext|null=null;private epoch=0;private checking:Promise<boolean>|null=null;private downloading:Promise<void>|null=null;
 constructor(private readonly port:SoftwareUpdatePort){}
 get busy(){return ['checking','downloading','installing'].includes(this.status);}
 get downloaded(){return this.status==='downloaded';}
 async onLogin(context:UpdateContext):Promise<void>{
  this.logout();this.context={...context};const epoch=this.epoch;
  try{const state=await this.port.readState(context);if(epoch!==this.epoch)return;
   if(!state.currentVersion||state.lastSuccessfulCheckMs!==null&&(!Number.isSafeInteger(state.lastSuccessfulCheckMs)||state.lastSuccessfulCheckMs<0))throw Error('SOFTWARE_STATE_INVALID');
   this.currentVersion=state.currentVersion;this.lastSuccessfulCheckMs=state.lastSuccessfulCheckMs;
  }catch{if(epoch===this.epoch){this.lastError='无法读取软件更新状态，请重试。';this.status='failed';}}
 }
 checkNow(context:UpdateContext):Promise<boolean>{
  if(!this.context||context.key!==this.context.key||context.sessionEpoch!==this.context.sessionEpoch||this.downloading||this.status==='installing')return Promise.resolve(false);
  if(this.checking)return this.checking;const epoch=this.epoch;const downloaded=this.downloaded,prior=this.candidate;
  this.status='checking';this.lastError='';
  const task=(async()=>{try{
   const value=await this.port.check(context);if(epoch!==this.epoch)return false;
   const c=value.candidate;
   if(!value.currentVersion||!Number.isSafeInteger(value.checkedAtMs)||value.checkedAtMs<0||c&&(!c.id||c.currentVersion!==value.currentVersion||!c.version||typeof c.notes!=='string'||!Number.isSafeInteger(c.sizeBytes)||c.sizeBytes<1))throw Error('SOFTWARE_CHECK_INVALID');
   this.currentVersion=value.currentVersion;this.candidate=c;this.lastSuccessfulCheckMs=value.checkedAtMs;
   this.status=c?downloaded&&prior?.id===c.id?'downloaded':'available':'current';if(prior?.id!==c?.id)this.progress=null;
  }catch{if(epoch===this.epoch){this.status=downloaded?'downloaded':'failed';this.lastError='软件更新检查失败，请重试。';}}return true;})();
  this.checking=task;void task.finally(()=>{if(this.checking===task)this.checking=null;});return task;
 }
 downloadNow():Promise<void>{
  if(this.downloading)return this.downloading;
  if(!this.context||!this.candidate||this.busy||this.downloaded)return Promise.resolve();
  const epoch=this.epoch,id=this.candidate.id;this.status='downloading';this.lastError='';this.progress={downloadedBytes:0,totalBytes:this.candidate.sizeBytes};
  const task=(async()=>{try{await this.port.download(id,value=>{
   if(epoch===this.epoch&&this.candidate?.id===id&&Number.isSafeInteger(value.downloadedBytes)&&value.downloadedBytes>=0&&Number.isSafeInteger(value.totalBytes)&&value.totalBytes>0&&value.downloadedBytes<=value.totalBytes)this.progress={...value};
  });if(epoch===this.epoch&&this.candidate?.id===id){this.status='downloaded';this.progress={downloadedBytes:this.candidate.sizeBytes,totalBytes:this.candidate.sizeBytes};}}
  catch(error){if(epoch===this.epoch){this.status='failed';this.lastError=error==='SOFTWARE_CDN_DOWNLOAD_FAILED'?'CDN 下载未完成，请重新下载。':error==='SOFTWARE_DOWNLOAD_LIMIT'?'今天的下载量已经用完，请明天再升级。':'软件下载或验证失败，请重新下载。';this.progress=null;}}})();
  this.downloading=task;void task.finally(()=>{if(this.downloading===task)this.downloading=null;});return task;
 }
 async installNow():Promise<boolean>{
  if(!this.downloaded||!this.candidate||!this.context)return false;
  const epoch=this.epoch,id=this.candidate.id;this.status='installing';this.lastError='';
  try{await this.port.install(id);return epoch===this.epoch;}
  catch(error){
   if(epoch===this.epoch){
    const code=String(error).replace(/^Error: /,'');
    if(code==='SOFTWARE_CANDIDATE_STALE'||code==='SOFTWARE_VERIFIED_DOWNLOAD_REQUIRED'){
     this.status='failed';this.progress=null;this.lastError='软件更新包已失效，请重试更新。';
    }else{
     this.status='downloaded';
     this.lastError=['SOFTWARE_ACTIVE_OPERATION','SOFTWARE_DATABASE_BUSY','SOFTWARE_BUSY'].includes(code)
      ?'本机正在处理操作，请稍后再次点击“重启升级”。'
      :'重启升级未能开始，请再次尝试。';
    }
   }
   return false;
  }
 }
 logout(){this.epoch++;this.context=null;this.checking=null;this.downloading=null;this.currentVersion='';this.candidate=null;this.lastSuccessfulCheckMs=null;this.status='unchecked';this.lastError='';this.progress=null;}
}
