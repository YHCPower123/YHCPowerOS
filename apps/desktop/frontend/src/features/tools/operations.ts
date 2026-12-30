import {shallowReactive} from 'vue'
import {deviceTemplates,type DeviceTypeId} from '../../application/deviceTemplates'
import {isPlantOnly,sampleKeys,type Enterprise,type Plant,type Prices} from './campusDirectory'
import {resolveReading} from './readingTypes'
import {unpack,type PackedPage} from './historyEnvelope'
import type {Device} from './deviceAccess'
import {judgeParts,newPart,partOf,partsNote,type Part} from './deviceParts'
import type {HistoryPage} from './pointHistory'
import type {Station} from './plantReceiver'

/** What the operations pages show. Everything is read from the devices; nothing is sent to them. */
export type State='run'|'idle'|'warn'|'offline'|'fault'|'waiting'|'unset'
export const stateNames:Record<State,string>={run:'运行',idle:'待机',warn:'需要检查',offline:'离线',fault:'故障',waiting:'等待读数',unset:'未填地址'}
export type Gun={name:string;state:'充电中'|'空闲'|'离线'}
export type OpsDevice={id:string;type:DeviceTypeId;name:string;state:State;note?:string;power:number|null;soc?:number|null;capacity?:number
 meter?:number;share?:number;guns?:Gun[];parts?:Part[];values:{name:string;value:number|null;unit:string}[]}
export type Attention={id:string;device:string;type:DeviceTypeId;state:'fault'|'warn';text:string;advice:string}
/** What usually lies behind a warning of this kind of device, and what to do, in the order to try. */
export const guidance:Partial<Record<DeviceTypeId,{causes:string[];steps:string[]}>>={
 PV:{causes:['组件积灰，或被树木、女儿墙、新装设备遮挡','组串接头松动，或熔断器断开','个别组件损坏或老化，拖低整串'],
  steps:['先看同组其他逆变器：都偏低多半是天气，只有这一台偏低再往下查','看标黄的组串。朝向不同的组串本来就有差别，朝向相同的再往下查','到现场看这几串组件有没有遮挡和积灰，必要时清洗','请电工测这几串的电流，检查接头和熔断器']},
 STORAGE:{causes:['柜内空调停机，或设定温度过高','滤网、风道堵塞，散热不好','长时间大功率充放电'],
  steps:['看是哪一簇温度高，到柜内核对这一簇的位置','确认空调在运行，核对设定温度','清理滤网和风道，检查风扇','温度继续升高时停机，并联系厂家检查电池']},
 CHARGER:{causes:['现场网络中断，或信号弱','充电桩断电，或漏保跳闸','枪头或通信模块故障'],
  steps:['看同一台桩的其他枪是否在线，判断是单枪还是整桩','检查供电和网络，必要时重新上电','仍然离线时联系厂家更换通信模块']}}

const silent={causes:['逆变器停机，或交流侧开关跳闸','通信线松动，或采集器断电','设备已停用，但还留在清单里'],
 steps:['到现场看逆变器屏幕和指示灯，确认是停机还是只断了通信','停机时检查交流开关和直流侧，按屏幕上的故障码处理','只断通信时检查通信线、地址和采集器供电','不能恢复时联系厂家；已经停用的设备请从清单里移除']}
export const guideOf=(d:OpsDevice)=>d.state==='offline'?silent:guidance[d.type]

/** Pages of the operations mode, in order. Water, gas and heat only show when somebody connected them. */
export const views:{id:DeviceTypeId;name:string}[]=[{id:'PV',name:'光伏'},{id:'STORAGE',name:'储能'},{id:'CHARGER',name:'充电桩'},{id:'WIND',name:'风电'},
 {id:'METER',name:'电表'},{id:'WATER',name:'水表'},{id:'GAS',name:'燃气表'},{id:'HEAT',name:'冷热量表'}]
const kinds:Record<number,DeviceTypeId>={0:'METER',1:'METER',2:'PV',3:'STORAGE',4:'CHARGER',5:'WIND',6:'WATER',7:'HEAT',8:'HEAT',9:'GAS'}
export const typeOfKind=(kind:number)=>kinds[kind]
export const kindOfType:Record<DeviceTypeId,number>={METER:0,PV:2,STORAGE:3,CHARGER:4,WIND:5,WATER:6,HEAT:8,GAS:9}

// The capacities behind the sample projects, as their readings are simulated with.
/** `pv`, `storage` and `piles` have one entry per metering point; a missing one means that there is none. `inverters` is the generation of each per installed kWp against what is usual for it, null for one that sends nothing, `kwp` their sizes when they differ, `strings` how many each has. `cabinets` equal ones share a storage entry. A cabinet's `clusters` are counted, or given as distance from the cabinet's own charge and temperature. */
type Cluster={soc:number;hot:number}
/** `offline` is the metering point whose last gun sends nothing. */
type Sample={kwp?:number[];strings?:(number|undefined)[];pv:number[];storage:{kw:number;kwh:number;cabinets?:number;clusters?:number|Cluster[]}[];piles:number[];guns:number;gunKw:number;offline?:number;inverters:(number|null)[];plant:Plant;prices:Prices}
const prices:Prices={buy:.72,peak:1.05,valley:.35,service:.4}
const samples:Record<string,Sample>=shallowReactive({
 [sampleKeys[0]!]:{pv:[285,350,405,315],storage:[240,320,360,280].map(kwh=>({kw:kwh/2,kwh,clusters:Math.round(kwh/120)})),piles:[1,1,1,1],guns:4,gunKw:7,offline:1,inverters:[1],prices,
  plant:{pvKw:1355,pvYearKwh:1355*1500,storageKw:600,storageKwh:1200,chargeKw:112,guns:16}},
 [sampleKeys[1]!]:{pv:[760],storage:[{kw:125,kwh:300,clusters:3}],piles:[1],guns:8,gunKw:30,offline:0,inverters:[1,1,1,.74,1,1],prices,
  plant:{pvKw:760,pvYearKwh:760*950,storageKw:125,storageKwh:300,chargeKw:240,guns:8}}})
// The example stations bring their equipment along with their curves (sites.gz). It is not part of the program.
export function learnSamples(sites:readonly Station[]){for(const s of sites)if(s.siteKey&&s.spec&&!samples[s.siteKey])samples[s.siteKey]=s.spec as Sample}
export const sampleOf=(org:Enterprise)=>samples[org.source]
export const plantOf=(org:Enterprise):Plant=>org.sample?sampleOf(org)?.plant??{}:org.plant??{}
export const pricesOf=(org:Enterprise):Prices=>org.sample?sampleOf(org)?.prices??{}:org.prices??{}

/** A power station has no factory behind the meter: all it makes or stores goes to the grid, so no load may be worked out. */
export const hasLoad=(org:Enterprise)=>!org.sample||!isPlantOnly(org.source)
const running=(power:number,capacity:number)=>Math.abs(power)>Math.max(.05,capacity*.004)
// A usual string: 22 modules of 620 W, about 900 V at noon in winter.
const stringKwp=13.64
/** Spreads the power of a sample inverter over its strings; what a weak inverter lacks is missing in few strings, not in all. */
function sampleStrings(capacity:number,power:number|null,share:number,known?:number):Part[]{
 const count=known??Math.max(1,Math.round(capacity/stringKwp)),lost=(1-share)*count,weak=share<.9?Math.max(1,Math.ceil(lost/.8)):0
 const parts=Array.from({length:count},(_,k)=>(k%4===2&&k>>2<weak?1-lost/weak:1)*(1+.015*Math.sin(k*2.4))),all=parts.reduce((a,b)=>a+b,0)
 const load=power==null?0:power/capacity
 return judgeParts(parts.map((part,k)=>{const volts=load>.004?905-45*load+4*Math.sin(k*1.7):0
  return newPart('string',k+1,{current:power==null?null:volts?power*part/all*1000/volts:0,voltage:power==null?null:volts})}))
}
/** The clusters of a sample cabinet. Together they carry the power and the charge of the cabinet. */
function sampleClusters(spec:Sample['storage'][number],power:number|null,soc:number|null,temperature:number|null,hot:boolean):Part[]{
 const list:Cluster[]=typeof spec.clusters==='number'?Array.from({length:spec.clusters},(_,k)=>({soc:(k-(spec.clusters as number-1)/2)*.6,hot:hot?(k===1?18:0):-.4*k})):spec.clusters??[]
 return judgeParts(list.map((c,k)=>{
  const own=soc==null?null:Math.min(100,Math.max(0,soc+c.soc)),cell=own==null?null:3240+own*.9,volts=cell==null?null:cell*240/1000,kw=power==null?null:power/list.length,heat=temperature==null?null:temperature+c.hot
  return newPart('cluster',k+1,{soc:own,power:kw,voltage:volts,current:kw==null||!volts?null:kw*1000/volts,cell_max:cell==null?null:cell+9+2*k,cell_min:cell==null?null:cell-11-k,temp_max:heat,temp_min:heat==null?null:heat-3.2,soh:98.6-.3*k})
 }))
}
/** Sample devices: one live row per metering point, spread over the equipment behind it. */
export function sampleDevices(org:Enterprise,site:Station):OpsDevice[]{
 const spec=sampleOf(org),rows=site.live?.rows
 if(!spec)return []
 const list:OpsDevice[]=[],single=site.labels.length===1,seen:Record<string,number>={}
 // Numbers run on over all metering points.
 const no=(type:string)=>String(seen[type]=(seen[type]??0)+1).padStart(2,'0'),size=(j:number)=>spec.kwp?.[j]??1
 const sizes=spec.inverters.reduce<number>((s,_,j)=>s+size(j),0),parts=spec.inverters.reduce<number>((s,out,j)=>s+(out??0)*size(j),0)
 site.labels.forEach((label,i)=>{
  const r=rows?.[i],value=(k:number)=>Number.isFinite(r?.[k])?r![k]!:null
  const kwp=spec.pv[i],sun=value(1)
  if(kwp)spec.inverters.forEach((own,j)=>{
   const share=own??0,offline=own==null&&sun!=null
   const capacity=kwp*size(j)/sizes,power=sun==null||offline?null:sun*share*size(j)/parts,low=share<.9&&power!=null&&power>capacity*.05
   const strings=sampleStrings(capacity,power,share,spec.strings?.[j]),odd=strings.filter(p=>p.note)
   list.push({id:`pv-${i}-${j}`,type:'PV',name:`${no('PV')} 号逆变器`,meter:i,share:share*size(j)/parts,capacity,power,parts:strings,
    state:offline?'offline':power==null?'waiting':low?'warn':running(power,capacity)?'run':'idle',...(offline?{note:'离线，没有收到数据'}:low?{note:odd.length?'发电比同组低，'+partsNote(odd):'发电比同组低'}:{}),
    values:[{name:'装机',value:capacity,unit:'kWp'},{name:'负载率',value:power==null?null:power/capacity*100,unit:'%'}]})
  })
  const battery=spec.storage[i],cabinets=battery?.cabinets??1
  if(battery)for(let j=0;j<cabinets;j++){
   const power=value(2)==null?null:value(2)!/cabinets,hot=!single&&i===2
   const cool=power==null?null:27+Math.abs(power)/battery.kw*9,clusters=sampleClusters(battery,power,value(3),cool,hot),odd=partsNote(clusters)
   const temperature=cool==null?null:Math.max(cool,...clusters.map(p=>p.values.temp_max??cool))
   list.push({id:cabinets>1?`storage-${i}-${j}`:`storage-${i}`,type:'STORAGE',name:`${no('STORAGE')} 号储能柜`,meter:i,share:1/cabinets,capacity:battery.kwh,power,soc:value(3),...(clusters.length?{parts:clusters}:{}),
    state:power==null?'waiting':odd?'warn':running(power,battery.kw)?'run':'idle',...(odd&&power!=null?{note:odd}:{}),
    values:[{name:'剩余电量',value:value(3),unit:'%'},{name:'电池最高温度',value:temperature,unit:'℃'},{name:'容量',value:battery.kwh,unit:'kWh'}]})
  }
  const ev=value(4),piles=spec.piles[i]??0,all=piles*spec.guns-(i===spec.offline?1:0)
  const busy=ev==null?0:Math.min(all,running(ev,spec.gunKw)?Math.max(1,Math.round(ev/spec.gunKw)):0)
  for(let j=0;j<piles;j++){
   // Cars spread over the piles; each pile carries the power of its own guns.
   const own=Math.floor((busy+piles-1-j)/piles),offline=i===spec.offline&&j===piles-1?spec.guns-1:-1
   list.push({id:piles>1?`charger-${i}-${j}`:`charger-${i}`,type:'CHARGER',name:`${no('CHARGER')} 号充电桩`,meter:i,share:1/piles,capacity:spec.guns*spec.gunKw,power:ev==null?null:busy?ev*own/busy:ev/piles,
    state:ev==null?'waiting':offline>=0?'fault':own?'run':'idle',...(offline>=0&&ev!=null?{note:`${offline+1} 号枪离线，没有收到数据`}:{}),
    guns:ev==null?[]:Array.from({length:spec.guns},(_,g)=>({name:`${g+1} 号枪`,state:g===offline?'离线':g<own?'充电中':'空闲'})),values:[]})
  }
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
  const inner=new Map<string,Part>()
  for(const f of fresh){
   const at=partOf(f.p.code)
   if(at){const key=at.kind+at.no,part=inner.get(key)??newPart(at.kind,at.no,{});part.values[at.code]=f.value;inner.set(key,part)}
  }
  const parts=judgeParts([...inner.values()].sort((a,b)=>a.no-b.no)),note=partsNote(parts)
  return [{id:d.id,type,name:d.name,power,...(type==='STORAGE'?{soc}:{}),...(parts.length?{parts}:{}),...(note?{note}:{}),state:!enabled.length?'unset':!some?'waiting':note?'warn':power!=null&&running(power,0)?'run':'idle',
   values:fresh.filter(f=>f!==main&&!partOf(f.p.code)).map(f=>({name:f.p.name,value:f.value,unit:f.p.unit}))}]
 })
}

const advice:Partial<Record<DeviceTypeId,string>>={PV:'检查这台逆变器的组串接线、熔断器和组件遮挡。',STORAGE:'检查空调和风道，温度继续升高时停机检查。',
 CHARGER:'检查这把枪的网络和供电，必要时重新上电。'}
export function attention(devices:OpsDevice[]):Attention[]{
 const list=devices.flatMap((d):Attention[]=>d.state==='fault'||d.state==='warn'||d.state==='offline'?
  [{id:d.id,device:d.name,type:d.type,state:d.state==='warn'?'warn':'fault',text:d.note??stateNames[d.state],advice:d.state==='offline'?'到现场确认是停机还是通信断开。':advice[d.type]??'请到现场检查。'}]:[])
 return list.sort((a,b)=>Number(b.state==='fault')-Number(a.state==='fault'))
}

export type Amounts={grid:number;pv:number;charge:number;discharge:number;ev:number}
export type Tick={at:number;grid:number|null;pv:number|null;battery:number|null;ev:number|null}
export type Day={start:number;meters:Amounts[];total:Amounts;curve:Tick[];curves:Tick[][];covered:number}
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
 const quarters=[...slots].sort(([a],[b])=>a-b)
 const curveOf=(points:number[])=>quarters.map(([at,cells]):Tick=>{
  // A quarter in which one metering point is missing has no sum.
  const mean=(code:string)=>points.reduce<number|null>((sum,i)=>{const c=cells.get(i+code);return sum==null||!c?null:sum+c.area/c.seconds},0)
  return {at,grid:mean('grid'),pv:mean('pv'),battery:mean('battery'),ev:mean('ev')}
 })
 const all=site.labels.map((_,i)=>i),curve=curveOf(all),curves=all.map(i=>curveOf([i]))
 const total=meters.reduce((s,m)=>{for(const k of Object.keys(s) as (keyof Amounts)[])s[k]+=m[k];return s},none())
 return {start,meters,total,curve,curves,covered}
}

/** Power at one moment. Buying and discharging are positive, charging the storage is negative. */
export type PowerRow={grid:number|null;pv:number|null;battery:number|null;ev:number|null}
/** Factory load: everything that comes in, less what the chargers take. The same balance as in the carbon mode, with the chargers set apart. */
export function loadOf(r:PowerRow):number|null{
 if(r.grid==null||r.pv==null||r.battery==null||r.ev==null)return null
 const load=r.grid+r.pv+r.battery-r.ev
 return load<-.01?null:Math.max(0,load)
}
/** Factory consumption of a day in kWh. */
export const usedOf=(a:Amounts)=>Math.max(0,a.grid+a.pv+a.discharge-a.charge-a.ev)
export function splitPower(r:PowerRow){
 const load=loadOf(r)
 if(load==null)return null
 const some=(list:{key:string;kw:number}[])=>list.filter(p=>p.kw>.005)
 const from=some([{key:'pv',kw:r.pv!},{key:'battery',kw:r.battery!},{key:'grid',kw:r.grid!}]),to=some([{key:'load',kw:load},{key:'ev',kw:r.ev!},{key:'charge',kw:-r.battery!}])
 return {from,to,total:from.reduce((s,p)=>s+p.kw,0)}
}
/** The last reading of every metering point, or nothing when the project has no meter at its supply. */
export function meterRows(site:Station):PowerRow[]{
 const rows=site.live?.rows
 if(!rows||rows.length!==site.labels.length)return []
 const at=(r:number[],k:number)=>Number.isFinite(r[k])?r[k]!:null
 return rows.map(r=>({grid:at(r,0),pv:at(r,1),battery:at(r,2),ev:at(r,4)}))
}
export function sumRows(rows:PowerRow[]):PowerRow{
 const add=(k:keyof PowerRow)=>rows.length?rows.reduce<number|null>((s,r)=>s==null||r[k]==null?null:s+r[k]!,0):null
 return {grid:add('grid'),pv:add('pv'),battery:add('battery'),ev:add('ev')}
}
/** The highest 15-minute mean of the factory load and when it was. */
export function peakLoad(curve:Tick[]){
 return curve.reduce<{at:number;kw:number}|null>((best,t)=>{const kw=loadOf(t);return kw!=null&&(!best||kw>best.kw)?{at:t.at,kw}:best},null)
}

/** What a project card says about its equipment. Kinds without readings stay empty, kinds the project lacks are left out. */
export type Glance={load?:number;pv?:{power:number|null;capacity?:number};storage?:{power:number|null;soc:number|null;capacity?:number};guns?:{busy:number;total:number}}
const powerOf=(list:OpsDevice[])=>{const known=list.filter(d=>d.power!=null);return known.length?known.reduce((s,d)=>s+d.power!,0):null}
/** Remaining charge of several storage units, weighted by their capacity. */
export function socOf(list:OpsDevice[]){
 const known=list.filter(d=>d.type==='STORAGE'&&d.soc!=null),all=known.reduce((s,d)=>s+(d.capacity??1),0)
 return known.length?known.reduce((s,d)=>s+d.soc!*(d.capacity??1),0)/all:null
}
export function glance(devices:OpsDevice[],plant:Plant,site?:Station):Glance{
 const load=site?loadOf(sumRows(meterRows(site))):null
 const of=(type:DeviceTypeId)=>devices.filter(d=>d.type===type),pv=of('PV'),storage=of('STORAGE'),guns=devices.flatMap(d=>d.guns??[])
 return {...(load!=null?{load}:{}),...(pv.length?{pv:{power:powerOf(pv),...(plant.pvKw?{capacity:plant.pvKw}:{})}}:{}),
  ...(storage.length?{storage:{power:powerOf(storage),soc:socOf(storage),...(plant.storageKw?{capacity:plant.storageKw}:{})}}:{}),
  ...(guns.length?{guns:{busy:guns.filter(g=>g.state==='充电中').length,total:guns.length}}:{})}
}
/** Load of this device against the others of its kind, both as a share of the installed capacity. */
export function loadAgainstPeers(d:OpsDevice,devices:OpsDevice[]){
 const peers=devices.filter(o=>o.type===d.type&&o.id!==d.id&&o.power!=null&&o.capacity),size=peers.reduce((s,o)=>s+o.capacity!,0)
 if(d.power==null||!d.capacity||!size)return null
 return {own:d.power/d.capacity*100,peers:peers.reduce((s,o)=>s+o.power!,0)/size*100}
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
