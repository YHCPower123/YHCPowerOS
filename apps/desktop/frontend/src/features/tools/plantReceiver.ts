import type {Live} from './plantStream'
export type Reading={seq:number,kw:number[],quality:string,at:number,received:number,broadcastAt:string,interval:string}
/** `spec`: the equipment of an example station (operations.ts). */
export type Station={spec?:unknown;collecting?:boolean;stoppedAt?:number|null;siteKey?:string;cloudProject?:boolean;campus?:boolean;capacities?:number[];plan:number;period?:number|null;live?:Live|null;last?:Live|null;streamPlan?:number|null;widths?:number[];park:string,name:string,labels:string[],state:string,frames:Reading[]}
export type Receiver={sample?:boolean;revision?:number;sourceAt?:number|null;receivedAt?:number|null|undefined;enabled:boolean,status:string,pulse:number,healthy:number,expires:number,receiver:string,sites:Station[]}
const state:Record<string,string>={pending:"等待关联工厂",connecting:"正在连接",offline:"网络中断，正在重连",expired:"等待已超时",storage:"暂时无法保存",invalid:"读数异常",off:"已停止接收"}
export const quality:Record<string,string>={S:"同期读数",I:"估算值",R:"估算值",M:"估算值"}
export const quarter=(f:Reading)=>Math.floor(f.at/900)
// The source stamps completed seconds; the receiver stamps successful delivery
// on this PC. Never subtract timestamps of different machines. A repeated
// preview cannot make a stalled clock fresh. For an already-running legacy
// worker, only an observed source-clock advance can establish a local anchor.
export function observeReceipt(prev:Receiver|undefined,r:Receiver,now:number):Receiver{
 if(r.sourceAt==null||r.revision==null)return r
 if(prev?.revision===r.revision&&prev.sourceAt!=null){
  if(prev.sourceAt===r.sourceAt)return {...r,receivedAt:prev.receivedAt}
  if(prev.sourceAt<r.sourceAt&&r.receivedAt==null&&Math.abs(now-r.sourceAt)<90)return {...r,receivedAt:now}
 }
 return r
}
/** Every project has its own switch. Without one, the reader's own state counts. */
export const collecting=(r:Receiver|undefined,s:Station)=>!!r?.enabled&&s.collecting!==false
export function status(r:Receiver,now:number,s?:Station){
 // The reader rests while no park page is open. Opening one starts it again.
 if(r.enabled&&s?.collecting===false)return state.off!
 if(r.enabled&&r.status==='idle')return '打开园区后更新'
 if(r.enabled&&now-r.pulse>75)return '连接中断'
 if(!r.enabled||r.status!=="connected")return state[r.status]||"未连接"
 if(now>=r.expires||now-r.healthy>65)return '正在重新连接'
 if(!s||s.state==='removed')return "未关联"
 if(s.state!=='running')return "数据源已暂停"
 if(s.streamPlan!=null){
  const packet=s.live
  if(!packet||(!s.cloudProject&&!s.frames.some(f=>f.seq===packet.ref)))return '等待更新'
  const limit=(s.period??1)+5
  if(r.sourceAt==null||r.receivedAt==null)return Math.abs(now-packet.at)<=limit?'接收中':'等待更新'
  const delay=r.sourceAt-packet.at,elapsed=now-r.receivedAt
  return delay>=0&&elapsed>=0&&delay+elapsed<=limit?'接收中':'等待更新'
 }
 const f=s.frames.at(-1)
 return f&&quarter(f)===Math.floor(now/900)?'接收中':'等待更新'
}
export function measures(site:Station){
 const end=site.frames.at(-1)
 if(!end)return []
 const frames=site.frames.filter(f=>quarter(end)-quarter(f)<96)
 const span=Math.max(1,quarter(end)-quarter(frames[0]!))
 return site.labels.map((label,i)=>{
  let kwh=0,count=0
  const points=frames.map((f,j)=>{
   const prev=frames[j-1],linked=!!prev&&prev.seq+1===f.seq&&quarter(prev)+1===quarter(f)
   if(linked){count++;kwh+=(f.kw[i]!+prev.kw[i]!)/8}
   return {x:950*(1-(quarter(end)-quarter(f))/span),y:f.kw[i]!,linked,f}
  })
  return {label,points,kw:end.kw[i]!,kind:quality[end.quality[i]!],peak:Math.max(...points.map(p=>p.y)),count,kwh,estimated:frames.filter(f=>f.quality[i]!=='S').length}
 })
}
