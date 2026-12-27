import type {Enterprise} from './campusDirectory'
import {type Factor,resolveFactor,factorMonth,productionShare} from './enterpriseCarbon'
import {readingText} from './energyDisplay'
import type {Frame} from './energyLab'
import {collecting,type Station} from './plantReceiver'
import {groups} from './plantStream'
import {gridFactor, type Series} from './parkMetrics'

// Device stream v1. Each complete row describes one second, including the
// first one in the window. Delivery and disk batch lengths are independent.
export const Charge=10, Discharge=11, PurchasedCarbon=12
export const columns=[...groups.map((c,i)=>({...c,name:i===2?'储能净放电':c.name})),
 {name:'储能充电',color:'#94baff',unit:'kW'},
 {name:'储能放电',color:'#55e1bd',unit:'kW'},
 {name:'购电排放',color:'#70e5ac',unit:'kgCO₂/h'}]
export const volume=(key:number)=>key===3?'%':columns[key]!.unit==='kW'?'kWh':columns[key]!.unit.replace('/h','')
export const plantTabs=[0,1,2,3,4,6,10,12,13]
export const pointColors=['#6de8d0','#ffc16a','#5abfff','#bf9bff','#ff9caa']
export type MeterFrame={
 factors?:Factor[], labels:string[], selected:number, rows:number[][], rates:number[], amounts:number[], all:number[], totals:number[], pointAmounts:number[][]
}
// Mirrors the stream's storage templates in energy_fleet/receiver.py, CAPACITY (kWh).
// This is a projection of this stream only. Never apply these weights to equipment registers.
const capacities=[240,320,360,280]
function complete(rows:number[][],n:number){
 return n>0&&rows.length===n&&rows.every(r=>Array.isArray(r)&&r.length===10&&
  r.every((value,j)=>Number.isFinite(value)&&(j===2||value>=0))&&r[3]!<=100)
}
function expanded(r:number[],factor?:Factor){
 const discharge=Math.max(r[2]!,0)
 const kg=r[0]!*(factor?(factor.value??NaN):gridFactor)
 const row=[...r,Math.max(-r[2]!,0),discharge,kg]
 if(factor)row[9]=productionShare(r[0]!,r[1]!,discharge,r[8]!,kg)
 return row
}
export function factorCaption(m?:MeterFrame){
 if(!m?.factors)return gridFactor+' kg CO₂/kWh'
 const set=new Set((m.selected<0?m.factors:[m.factors[m.selected]]).map(f=>f?.value))
 if(set.has(null)||set.has(undefined))return '购电因子不可用'
 return set.size===1?[...set][0]+' kg CO₂/kWh':'按各企业因子核算'
}
function combine(rows:number[][],weights:number[]){
 const cap=rows.reduce((s,_,i)=>s+weights[i%weights.length]!,0)
 return columns.map((_,j)=>rows.reduce((s,r,i)=>s+r[j]!*(j===3?weights[i%weights.length]!:1),0)/(j===3?cap:1))
}
export function plantFrames(site:Station, selected:number, size:number,owners?:Enterprise[]):Frame[]{
 const l=site.live,n=site.labels.length
 if(!l||site.streamPlan==null||selected>=n||selected< -1||!Number.isInteger(selected)||!Number.isSafeInteger(l.at))return []
 // Only a synchronous, uninterrupted suffix is eligible. One missing meter
 // breaks the window. Never join two sites, fill missing seconds or use the 15-min targets.
 const byTime=new Map<number,number[][]>()
 for(const x of l.tail??[])if(x.at<l.at)byTime.set(x.at,x.rows)
 byTime.set(l.at,l.rows)
 const ticks:{at:number,rows:number[][],factors?:Factor[]}[]=[]
 const byMonth=new Map<string,Factor[]>()
 if(owners&&owners.length!==n)return []
 for(let at=l.at;at>l.at-Math.min(90,size);at--){
  const rows=byTime.get(at)
  if(!rows||!complete(rows,n))break
  const month=factorMonth(at)
  if(owners&&!byMonth.has(month))byMonth.set(month,owners.map(org=>resolveFactor(org,at)))
  const factors=byMonth.get(month)
  ticks.push({at,rows:rows.map((r,i)=>expanded(r,factors?.[i])),...(factors?{factors}:{})})
 }
 const accumulated=site.labels.map(()=>columns.map(()=>0))
 return ticks.reverse().map(({at,rows,factors})=>{
  const pointAmounts=rows.map((r,i)=>r.map((v,j)=>{
   // SOC is a state and is never accumulated.
   if(j===3)return v
   accumulated[i]![j]!+=v
   return accumulated[i]![j]!/3600
  }))
  const weights=site.capacities?.length===n?site.capacities:capacities
  const all=combine(rows,weights),totals=combine(pointAmounts,weights)
  const rates=rows[selected]??all,amounts=pointAmounts[selected]??totals
  const metering={...(factors?{factors}:{}),selected,labels:site.labels,rows,rates,amounts,all,totals,pointAmounts}
  const v=[rates[0]!,amounts[0]!,rates[8]!,amounts[8]!,rates[1]!,amounts[1]!,rates[2]!,rates[3]!,
   rates[4]!,amounts[4]!,null,null,rates[5]!,amounts[5]!,null,null,null,null]
  return {at,session:site.streamPlan!,v,metering}
 })
}
export function measureLine(frames:Frame[],k:number,total=false):Series{
 const c=columns[k]!
 return {name:c.name,color:c.color,values:frames.map(f=>{const x=f.metering?.[total?'amounts':'rates'][k];return Number.isFinite(x)?x!:null})}
}
export function pointLines(frames:Frame[],k:number):Series[]{
 const last=frames.at(-1)?.metering
 if(!last)return []
 return last.labels.flatMap((name,i)=>last.selected<0||i===last.selected?
  [{name,color:pointColors[i%pointColors.length]!,values:frames.map(f=>{const x=f.metering?.rows[i]?.[k];return Number.isFinite(x)?x!:null})}]:[])
}
export const display=(v:number|undefined|null,_digits?:number)=>readingText(v)

type Packet=import('./plantReceiver').Receiver & {revision?:number}
export const afterPreview=(r?:Packet)=>({dashboard:true,revision:r?.revision??null,
 after:Object.fromEntries((r?.sites??[]).flatMap(s=>s.live&&s.streamPlan!=null?[[s.streamPlan,s.live.at]]:[]))})
// Reconstruct the bounded, session-scoped preview. Never cache offline
// readings as fresh or carry a tick across a plan change or a time gap.
export function joinPreview(previous:Packet|undefined,next:Packet){
 if(!previous||previous.revision!==next.revision||next.revision==null)return next
 for(const s of next.sites){
  const packet=s.live
  const origin=previous.sites.find(item=>item.plan===s.plan&&item.streamPlan===s.streamPlan&&item.labels.join('|')===s.labels.join('|'))
  const old=origin?.live
  if(origin)s.labels=origin.labels
  if(!packet||!old||packet.at<old.at||packet.at-old.at>=90)continue
  if(packet.at===old.at&&packet.ref===old.ref){s.live=old;continue}
  const retained=(old.tail??[]).filter(x=>x.at>packet.at-90&&x.at<old.at)
  packet.tail=[...retained,{at:old.at,rows:old.rows},...(packet.tail??[]).filter(x=>x.at>old.at&&x.at<packet.at)]
 }
 return next
}
/** A stopped project keeps showing its last reading, from this session or as kept on this computer. */
export function keepLast(previous:Packet|undefined,next:Packet){
 for(const s of next.sites){
  if(s.live||collecting(next,s))continue
  const old=previous?.sites.find(item=>item.plan===s.plan&&item.labels.join('|')===s.labels.join('|')),shown=old?.live??null,kept=s.last??null
  if(old)s.labels=old.labels
  const later=shown&&(!kept||shown.at>kept.at||shown.at===kept.at&&(shown.tail?.length??0)>=(kept.tail?.length??0))
  s.live=later?shown:kept
 }
 return next
}
/** Stopped projects end at different times. Their last readings are laid over one another for the sum. */
export function aligned<T extends Station>(sites:T[]):T[]{
 const end=Math.max(...sites.map(s=>s.live?.at??0))
 return sites.map(s=>{
  const l=s.live,shift=l?end-l.at:0
  return l&&shift?{...s,live:{...l,at:end,tail:(l.tail??[]).map(x=>({...x,at:x.at+shift}))}}:s
 })
}
/** The layout of a project without a single reading. Every value in it is unknown. */
export function blankFrame(site:Station,selected:number,at:number):Frame{
 const row=()=>columns.map(()=>NaN),rows=site.labels.map(row)
 return {at,session:site.streamPlan??0,v:Array.from({length:18},()=>null),
  metering:{selected,labels:site.labels,rows,rates:row(),amounts:row(),all:row(),totals:row(),pointAmounts:site.labels.map(row)}}
}
