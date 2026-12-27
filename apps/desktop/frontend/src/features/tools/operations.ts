import {deviceTemplates,type DeviceTypeId} from '../../application/deviceTemplates'
import {sampleKeys,type Enterprise,type Plant,type Prices} from './campusDirectory'
import {resolveReading} from './readingTypes'
import {unpack,type PackedPage} from './historyEnvelope'
import type {Device} from './deviceAccess'
import type {HistoryPage} from './pointHistory'
import type {Station} from './plantReceiver'

/** What the operations pages show. Everything is read from the devices; nothing is sent to them. */
export type State='run'|'idle'|'warn'|'fault'|'waiting'|'unset'
export const stateNames:Record<State,string>={run:'运行',idle:'待机',warn:'需要检查',fault:'故障',waiting:'等待读数',unset:'未填地址'}
export type Gun={name:string;state:'充电中'|'空闲'|'离线'}
export type OpsDevice={id:string;type:DeviceTypeId;name:string;state:State;note?:string;power:number|null;soc?:number|null;capacity?:number
 meter?:number;share?:number;guns?:Gun[];values:{name:string;value:number|null;unit:string}[]}
export type Attention={id:string;device:string;type:DeviceTypeId;state:'fault'|'warn';text:string;advice:string}

/** Pages of the operations mode, in order. Water, gas and heat only show when somebody connected them. */
export const views:{id:DeviceTypeId;name:string}[]=[{id:'PV',name:'光伏'},{id:'STORAGE',name:'储能'},{id:'CHARGER',name:'充电桩'},{id:'WIND',name:'风电'},
 {id:'METER',name:'电表'},{id:'WATER',name:'水表'},{id:'GAS',name:'燃气表'},{id:'HEAT',name:'冷热量表'}]
const kinds:Record<number,DeviceTypeId>={0:'METER',1:'METER',2:'PV',3:'STORAGE',4:'CHARGER',5:'WIND',6:'WATER',7:'HEAT',8:'HEAT',9:'GAS'}
export const typeOfKind=(kind:number)=>kinds[kind]
export const kindOfType:Record<DeviceTypeId,number>={METER:0,PV:2,STORAGE:3,CHARGER:4,WIND:5,WATER:6,HEAT:8,GAS:9}

// The capacities behind the two sample projects, as their readings are simulated with.
type Sample={pv:number[];storage:{kw:number;kwh:number}[];guns:number;gunKw:number;inverters:number[];plant:Plant;prices:Prices}
const prices:Prices={buy:.72,peak:1.05,valley:.35,service:.4}
const samples:Record<string,Sample>={
 [sampleKeys[0]!]:{pv:[285,350,405,315],storage:[240,320,360,280].map(kwh=>({kw:kwh/2,kwh})),guns:4,gunKw:7,inverters:[1],prices,
  plant:{pvKw:1355,pvYearKwh:1355*1500,storageKw:600,storageKwh:1200,chargeKw:112,guns:16}},
 [sampleKeys[1]!]:{pv:[760],storage:[{kw:125,kwh:300}],guns:8,gunKw:30,inverters:[1,1,1,.74,1,1],prices,
  plant:{pvKw:760,pvYearKwh:760*950,storageKw:125,storageKwh:300,chargeKw:240,guns:8}}}
export const sampleOf=(org:Enterprise)=>samples[org.source]
export const plantOf=(org:Enterprise):Plant=>org.sample?sampleOf(org)?.plant??{}:org.plant??{}
export const pricesOf=(org:Enterprise):Prices=>org.sample?sampleOf(org)?.prices??{}:org.prices??{}

const running=(power:number,capacity:number)=>Math.abs(power)>Math.max(.05,capacity*.004)
/** Sample devices: one live row per metering point, spread over the equipment behind it. */
export function sampleDevices(org:Enterprise,site:Station):OpsDevice[]{
 const spec=sampleOf(org),rows=site.live?.rows
 if(!spec)return []
 const list:OpsDevice[]=[],single=site.labels.length===1,no=(i:number)=>String(i+1).padStart(2,'0')
 site.labels.forEach((label,i)=>{
  const r=rows?.[i],value=(k:number)=>Number.isFinite(r?.[k])?r![k]!:null
  const kwp=spec.pv[i%spec.pv.length]!,parts=spec.inverters.reduce((a,b)=>a+b,0)
  spec.inverters.forEach((share,j)=>{
   const capacity=kwp/spec.inverters.length,power=value(1)==null?null:value(1)!*share/parts,low=share<.9&&power!=null&&power>capacity*.05
   list.push({id:`pv-${i}-${j}`,type:'PV',name:`${no(single?j:i)} 号逆变器`,meter:i,share:share/parts,capacity,power,
    state:power==null?'waiting':low?'warn':running(power,capacity)?'run':'idle',...(low?{note:'发电比同组低，组串电流偏小'}:{}),
    values:[{name:'装机',value:capacity,unit:'kWp'},{name:'负载率',value:power==null?null:power/capacity*100,unit:'%'}]})
  })
  const battery=spec.storage[i%spec.storage.length]!,power=value(2),hot=!single&&i===2
  const temperature=power==null?null:27+Math.abs(power)/battery.kw*9+(hot?18:0)
  list.push({id:`storage-${i}`,type:'STORAGE',name:`${no(i)} 号储能柜`,meter:i,share:1,capacity:battery.kwh,power,soc:value(3),
   state:power==null?'waiting':hot?'warn':running(power,battery.kw)?'run':'idle',...(hot&&power!=null?{note:'电池温度偏高'}:{}),
   values:[{name:'剩余电量',value:value(3),unit:'%'},{name:'电池最高温度',value:temperature,unit:'℃'},{name:'容量',value:battery.kwh,unit:'kWh'}]})
  const ev=value(4),offline=i===(single?0:1)?spec.guns-1:-1
  const busy=ev==null?0:Math.min(offline<0?spec.guns:spec.guns-1,running(ev,spec.gunKw)?Math.max(1,Math.round(ev/spec.gunKw)):0)
  list.push({id:`charger-${i}`,type:'CHARGER',name:`${no(i)} 号充电桩`,meter:i,share:1,capacity:spec.guns*spec.gunKw,power:ev,
   state:ev==null?'waiting':offline>=0?'fault':busy?'run':'idle',...(offline>=0&&ev!=null?{note:`${offline+1} 号枪离线，没有收到数据`}:{}),
   guns:ev==null?[]:Array.from({length:spec.guns},(_,g)=>({name:`${g+1} 号枪`,state:g===offline?'离线':g<busy?'充电中':'空闲'})),values:[]})
  list.push({id:`meter-${i}`,type:'METER',name:label,meter:i,share:1,power:value(0),state:value(0)==null?'waiting':'run',values:[]})
 })
 return list
}

type Read=(device:string,point:string)=>{value:number;at:number}|undefined
/** Equipment the user connected. A device without readings says so; it is never shown as running. */
export function ownDevices(devices:Device[],read:Read,now:number):OpsDevice[]{
 return devices.flatMap((d):OpsDevice[]=>{
  const type=typeOfKind(d.kind)
  if(!type)return []
  const enabled=d.points.filter(p=>p.enabled)
  const fresh=enabled.map(p=>{const r=read(d.id,p.id);return {p,value:r&&now-r.at<=(p.sampleSeconds??d.sampleSeconds??d.seconds)+15?r.value:null}})
  const main=fresh.find(f=>f.p.code==='power'||f.p.code==='flow')??fresh.find(f=>resolveReading(d,f.p)==='rate')
  const power=main?.value??null,soc=fresh.find(f=>f.p.code==='soc')?.value??null
  const some=fresh.some(f=>f.value!=null)
  return [{id:d.id,type,name:d.name,power,...(type==='STORAGE'?{soc}:{}),state:!enabled.length?'unset':!some?'waiting':power!=null&&running(power,0)?'run':'idle',
   values:fresh.filter(f=>f!==main).map(f=>({name:f.p.name,value:f.value,unit:f.p.unit}))}]
 })
}

const advice:Partial<Record<DeviceTypeId,string>>={PV:'检查这台逆变器的组串接线、熔断器和组件遮挡。',STORAGE:'检查空调和风道，温度继续升高时停机检查。',
 CHARGER:'检查这把枪的网络和供电，必要时重新上电。'}
export function attention(devices:OpsDevice[]):Attention[]{
 const list=devices.flatMap((d):Attention[]=>d.state==='fault'||d.state==='warn'?
  [{id:d.id,device:d.name,type:d.type,state:d.state,text:d.note??stateNames[d.state],advice:advice[d.type]??'请到现场检查。'}]:[])
 return list.sort((a,b)=>Number(b.state==='fault')-Number(a.state==='fault'))
}

export type Amounts={grid:number;pv:number;charge:number;discharge:number;ev:number}
export type Tick={at:number;grid:number|null;pv:number|null;battery:number|null;ev:number|null}
export type Day={start:number;meters:Amounts[];total:Amounts;curve:Tick[];covered:number}
const channels=['grid','pv','battery','ev'] as const
export const dayStart=(now:number)=>{const d=new Date(now*1000);d.setHours(0,0,0,0);return d.getTime()/1000}
const none=():Amounts=>({grid:0,pv:0,charge:0,discharge:0,ev:0})
/** Today's amounts and the 15-minute mean powers, from the history kept on this computer. */
export async function readDay(site:Station,now:number,query:(arg:unknown)=>Promise<unknown>):Promise<Day|null>{
 const plan=site.streamPlan,key=site.siteKey
 if(plan==null||plan>=0||!key||!site.labels.length)return null
 const start=dayStart(now),end=Math.floor(now)
 const pages=await Promise.all(site.labels.flatMap((_,i)=>channels.map(async code=>{
  const device=`${key}-${String(i+1).padStart(2,'0')}`
  const reply=await query({compact:true,plan,device,point:`${device}.${code}`,start,end}) as HistoryPage|PackedPage|{tooMany:true}|undefined
  return {i,code,bins:reply&&!('tooMany' in reply)?unpack(reply).bins:[]}
 })))
 if(!pages.some(p=>p.bins.length))return null
 const meters=site.labels.map(none),slots=new Map<number,Map<string,{area:number;seconds:number}>>()
 let covered=0
 for(const {i,code,bins} of pages)for(const b of bins){
  if(b.at-b.covered<start||!b.covered||!Number.isFinite(b.area))continue
  const m=meters[i]!,kwh=b.area/3600
  if(code==='battery'){if(kwh>0)m.discharge+=kwh;else m.charge-=kwh}else m[code]+=kwh
  if(!i&&code==='grid')covered+=b.covered
  const at=Math.floor(b.slot/900)*900,slot=slots.get(at)??slots.set(at,new Map()).get(at)!
  const cell=slot.get(i+code)??slot.set(i+code,{area:0,seconds:0}).get(i+code)!
  cell.area+=b.area;cell.seconds+=b.covered
 }
 const curve=[...slots].sort(([a],[b])=>a-b).map(([at,cells]):Tick=>{
  // A quarter in which one metering point is missing has no sum.
  const mean=(code:string)=>site.labels.reduce<number|null>((sum,_,i)=>{const c=cells.get(i+code);return sum==null||!c?null:sum+c.area/c.seconds},0)
  return {at,grid:mean('grid'),pv:mean('pv'),battery:mean('battery'),ev:mean('ev')}
 })
 const total=meters.reduce((s,m)=>{for(const k of Object.keys(s) as (keyof Amounts)[])s[k]+=m[k];return s},none())
 return {start,meters,total,curve,covered}
}

/** The part of a day's generation expected by now: the sun taken as a sine between 6 and 18 o'clock. */
export function sunShare(now:number){
 const hour=(now-dayStart(now))/3600
 return hour<=6?0:hour>=18?1:(1-Math.cos(Math.PI*(hour-6)/12))/2
}
export function expectedToday(plant:Plant,now:number){
 const share=sunShare(now)
 return plant.pvYearKwh&&share>.12?plant.pvYearKwh/365*share:null
}
export type Revenue={pv:number|null;storage:number|null;charging:number|null;total:number|null}
export function revenueOf(a:Amounts,p:Prices):Revenue{
 const pv=p.buy?a.pv*p.buy:null,storage=p.peak&&p.valley?a.discharge*p.peak-a.charge*p.valley:null,charging=p.service?a.ev*p.service:null
 const known=[pv,storage,charging].filter((v):v is number=>v!=null)
 return {pv,storage,charging,total:known.length?known.reduce((x,y)=>x+y,0):null}
}
export const typeName=(id:DeviceTypeId)=>deviceTemplates.value.types.find(t=>t.id===id)?.name??views.find(v=>v.id===id)!.name
