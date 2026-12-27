import {pointRows,type PointState} from './mappedFeeds'
import type {Book} from './deviceAccess'
import type {Enterprise,Directory} from './campusDirectory'
import type {HistoryPlan} from './pointHistory'
import type {Station} from './plantReceiver'
import {groups} from './plantStream'

export const carriers=[
 {id:'cold',name:'冷',kinds:[7],channels:[]},
 {id:'heat',name:'热',kinds:[8,11],channels:[]},
 {id:'water',name:'水',kinds:[6],channels:[5]},
 {id:'power',name:'电',kinds:[0,1,2,3,4,5,12,13,14,15,16,17],channels:[0,1,2,3,4,7,8]},
 {id:'gas',name:'气',kinds:[9,10],channels:[6]},
 {id:'carbon',name:'碳',kinds:[],channels:[9]}
] as const
export type Carrier=typeof carriers[number]['id']
export const category=(id:Carrier)=>carriers.find(c=>c.id===id)!
export const hasKind=(id:Carrier,k:number)=>category(id).kinds.some(x=>x===k)
export function readings(site:Station|undefined,id:Carrier){
 if(!site)return []
 return site.labels.flatMap((label,i)=>category(id).channels.flatMap(k=>{
   if(site.streamPlan==null&&k!==0)return []
   const value=site.streamPlan==null?site.frames.at(-1)?.kw[i]:site.live?.rows[i]?.[k]
   return [{id:i+'-'+k,label,channel:groups[k],value:Number.isFinite(value)?value:null}]
 }))
}
export function localPoints(book:Book,id:string){
 return book.devices.filter(d=>d.enterpriseId===id)
}
export type Accounting={basis:'electricity'|'gas';factor:number;link:string;catalogRequired?:boolean;catalog?:import('./enterpriseCarbon').CatalogPin}
export function candidates(org:Enterprise,book:Book,site:Station|undefined,basis:Accounting['basis']){
 const meters=basis==='electricity'&&org.source&&site?site.labels.map((label,i)=>({id:'meter:'+i,name:label+' · 电网购电'})):[]
 return [...meters,...localPoints(book,org.id).flatMap(d=>d.points.flatMap(p=>
   p.enabled&&(basis==='electricity'?d.kind<=1&&p.unit==='kW':d.kind===9&&p.unit==='Nm³/h')?[{id:p.id,name:d.name+' · '+p.name}]:[]))]
}
export function companyError(orgs:Directory,b:Book){
 const ids=new Set(orgs.companies.map(c=>c.id))
 if([...b.devices,...b.gateways??[]].some(v=>v.enterpriseId!==undefined&&!v.enterpriseId.startsWith('park:')&&!ids.has(v.enterpriseId)))return '设备所属项目不可用，请保留原档案。'
 for(const org of [...orgs.companies,...orgs.examples??[]]){
   const life=org.lifePower
   if(life&&(!Number.isFinite(life.value)||life.value<=0||life.company!==org.id||life.unit!=='kgCO2e/kWh'||life.purpose!=='PRODUCT_ELECTRICITY'))return org.name+' · 请核对产品用电生命周期因子。'

   for(const a of [org.accounting,org.gas,org.electricity?{...org.electricity,basis:"electricity" as const}:undefined]){
   if(!a)continue
   if(!['electricity','gas'].includes(a.basis)||!Number.isFinite(a.factor)||(a.factor<=0&&!a.catalog))return org.name+' · 请填写有效的正数排放因子。'
   if(!a.link)continue
   if(a.basis==='electricity'&&org.source&&/^meter:(?:all|\d+)$/.test(a.link))continue
   if(!candidates(org,b,undefined,a.basis).some(p=>p.id===a.link))return org.name+' · 关联点位已停用或类型不符，请重新选择。'
   }
 }
 return ''
}
// Only local device UUIDs may select positive plans. Factory history uses its own negative plan IDs.
export function scopedPlans(plans:HistoryPlan[],ids:string[],remote:number[]=[]):HistoryPlan[]{
 const owned=new Set(ids)
 // Native profiles enumerate versions differently. Use the current stream first.
 const versions=new Map(plans.filter(p=>p.id<0).map(p=>[p.id,p]))
 const received=[...new Set(remote)].flatMap(id=>versions.get(id)??[])
 const local=plans.flatMap(p=>{
   if(p.id<=0)return []
   const devices=p.devices.filter(d=>owned.has(d.id))
   return devices.length?[{...p,devices}]:[]
 })
 return [...received,...local]
}
export function legacySets(b:Book){
 const free=b.devices.filter(d=>d.enterpriseId===undefined)
 const sets=(b.gateways??[]).filter(g=>g.enterpriseId===undefined).map(g=>({
    id:g.id,label:g.name,gateway:g,devices:free.filter(d=>d.gatewayId===g.id)
 }))
 return [...sets,...free.filter(d=>!d.gatewayId).map(d=>({id:d.id,label:d.name,gateway:undefined,devices:[d]}))]
}
export function assignLegacy(b:Book,key:string,company:string,directory:Directory){
 const group=legacySets(b).find(s=>s.id===key)
 if(!group||!directory.companies.some(c=>!c.hidden&&c.id===company))return false
 if(group.gateway)group.gateway.enterpriseId=company
 for(const d of group.devices)d.enterpriseId=company
 return true
}

export function activeReading(feed:PointState,owned:Book["devices"],device:string,point:string){
 const d=feed.devices.find(d=>d.id===device),index=d?.points.findIndex(p=>p.id===point)??-1
 const mapped=d?.points[index],source=owned.find(v=>v.id===device)
 const p=source?.points.find(p=>p.id===point)
 if(!mapped||!source||!p?.enabled||feed.fault||d?.gatewayId!==source.gatewayId||mapped.unit!==p.unit||mapped.scale!==p.scale||mapped.offset!==p.offset||
    d?.kind!==source.kind||d.protocol!==source.protocol||('key' in mapped?mapped.key!==p.key||d.topic!==source.topic||d.sn!==source.sn:
     mapped.address!==p.address||mapped.order!==p.order||mapped.format!==p.format||mapped.fc!==p.fc))return
 const row=pointRows(feed.series[device]??[],index).at(-1)
 if(row?.code!=='ok'||row.values[index]==null)return
 return {value:row.values[index],at:row.at}
}
