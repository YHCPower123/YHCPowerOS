import {dayBeside,quarter} from './pvForecast'
import {dayOf,type Company,type DaySum} from './energyScope'
import type {DayRow} from './energyDays'
import type {Day,OpsDevice} from './operations'
/** What the analysis pages compare: inverters with each other, stations with each other, and two stretches of time. */
export type InverterRow={device:OpsDevice;kwh:number|null;hours:number|null;/** Against the others of the station, all weighted by size. */off:number|null;lost:number|null}
export function compareInverters(devices:readonly OpsDevice[],days:readonly (Day|null|undefined)[]):InverterRow[]{
 const list=devices.filter(d=>d.type==='PV'&&d.meter!=null&&d.capacity),known=days.filter((d):d is Day=>!!d)
 const rows=list.map(device=>{const silent=device.state==='offline',kwh=known.length&&!silent?known.reduce((s,d)=>s+(d.meters[device.meter!]?.pv??0),0)*(device.share??1):null;return {device,kwh,hours:kwh==null?null:kwh/device.capacity!}})
 return rows.map(r=>{
  const others=rows.filter(o=>o!==r&&o.kwh!=null),size=others.reduce((s,o)=>s+o.device.capacity!,0),usual=size?others.reduce((s,o)=>s+o.kwh!,0)/size:0
  const off=r.hours==null||!usual?null:r.hours/usual-1
  return {...r,off,lost:off!=null&&off<-.1?(usual-r.hours!)*r.device.capacity!:null}
 }).sort((a,b)=>(b.hours??-1)-(a.hours??-1))
}
export const judge=(off:number|null)=>off==null?'':off<-.2?'明显偏低':off<-.1?'偏低':'正常'
export type Span={name:string;starts:number[]}
export const spans=[['day','昨天和前天'],['week','最近 7 天和前 7 天'],['last','本月和上月同期'],['month','最近 30 天和前 30 天'],['two','自己选两天']] as const
export type SpanId=typeof spans[number][0]
/** The two stretches of a choice. `today` is not over yet and never in them. */
export function spanOf(id:SpanId,today:number,two:readonly [number|null,number|null]=[null,null]):[Span,Span]|null{
 const back=(count:number,from:number)=>Array.from({length:count},(_,i)=>dayBeside(today,-from-i)),text=(at:number)=>new Date(at*1000).toLocaleDateString('zh-CN',{month:'long',day:'numeric'})
 if(id==='two')return two[0]!=null&&two[1]!=null&&two[0]!==two[1]?[{name:text(two[0]),starts:[two[0]]},{name:text(two[1]),starts:[two[1]]}]:null
 if(id==='day')return [{name:'昨天',starts:back(1,1)},{name:'前天',starts:back(1,2)}]
 if(id!=='last'){const n=id==='week'?7:30;return [{name:`最近 ${n} 天`,starts:back(n,1)},{name:`前 ${n} 天`,starts:back(n,n+1)}]}
 const first=new Date(today*1000),n=first.getDate()-1;first.setDate(1)
 if(!n)return null
 // The month before may be shorter.
 const before=new Date(first);before.setMonth(before.getMonth()-1)
 const same=Math.min(n,new Date(first.getFullYear(),first.getMonth(),0).getDate()),from=(d:Date)=>Array.from({length:same},(_,i)=>dayBeside(d.getTime()/1000,i))
 return [{name:'本月',starts:from(first)},{name:'上月同期',starts:from(before)}]
}
export type SpanSum={name:string;days:number;asked:number;pv:number;load:number|null;buy:number;out:number;charge:number;discharge:number;ev:number;money:number|null;peak:number;slots:(number|null)[]}
/** A stretch as one sum and as its mean day. */
export function sumSpan(span:Span,rows:readonly DayRow[],companies:readonly Company[]):SpanSum{
 const days=span.starts.flatMap((start):DaySum[]=>{const row=rows.find(r=>r.start===start),sum=row&&dayOf(companies.filter(c=>c.site.streamPlan!=null).map(company=>({company,day:row.days.get(company.plan)})));return sum?[sum]:[]})
 const add=(of:(d:DaySum)=>number|null)=>days.reduce<number|null>((s,d)=>{const v=of(d);return v==null?s:(s??0)+v},null),slots=Array.from({length:96},()=>[] as number[])
 let peak=0
 for(const d of days)for(const t of d.curve)if(t.pv!=null){slots[Math.floor((t.at-d.start)/quarter)]?.push(t.pv);peak=Math.max(peak,t.pv)}
 return {name:span.name,asked:span.starts.length,days:days.length,pv:add(d=>d.total.pv)??0,load:add(d=>d.load),buy:add(d=>d.total.grid)??0,out:add(d=>d.out)??0,charge:add(d=>d.total.charge)??0,discharge:add(d=>d.total.discharge)??0,ev:add(d=>d.total.ev)??0,
  money:add(d=>d.revenue.total),peak,slots:slots.map(v=>v.length?v.reduce((a,b)=>a+b,0)/v.length:null)}
}
