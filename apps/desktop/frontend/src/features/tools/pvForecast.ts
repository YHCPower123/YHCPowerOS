import type {Plant} from './campusDirectory'
import {dayStart,type Day} from './operations'
/** What the sun plants will make, from what they made lately. There is no weather forecast behind it: the page says so, and somebody who knows the weather can choose it. */
export type Weather='usual'|'clear'|'dull'
export const weathers:readonly (readonly [Weather,string])[]=[['usual','按平均'],['clear','晴天'],['dull','阴雨']]
/** A day that is over: its energy and the 96 quarter-hour means in kW. */
export type Past={start:number;kwh:number;slots:(number|null)[]}
export type Guess={start:number;kwh:number;low:number;high:number;slots:number[]}
export const leastDays=3,quarter=900
/** The start of the day `by` days on; days with a change of the clock keep their start. */
export const dayBeside=(start:number,by:number)=>{const d=new Date(start*1000);d.setDate(d.getDate()+by);return d.getTime()/1000}
const rad=Math.PI/180
/** How strong a day of the year is against others at this latitude. The square root of the sun above the air: tilted modules lose less in winter than flat ground. */
export function seasonOf(start:number,latitude:number){
 const d=new Date(start*1000),n=Math.round((Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())-Date.UTC(d.getFullYear(),0,1))/86400000)+1
 const tilt=23.45*Math.sin(2*Math.PI*(284+n)/365)*rad,at=Math.min(60,Math.max(-60,latitude))*rad,half=Math.acos(Math.min(1,Math.max(-1,-Math.tan(at)*Math.tan(tilt))))
 return Math.sqrt((1+.033*Math.cos(2*Math.PI*n/365))*(Math.cos(at)*Math.cos(tilt)*Math.sin(half)+half*Math.sin(at)*Math.sin(tilt)))
}
/** Nothing when the day has gaps while the sun is up: such a day would make every forecast too low. */
export function pastOf(day:Day|null|undefined):Past|null{
 if(!day)return null
 const slots:(number|null)[]=Array(96).fill(null)
 for(const t of day.curve){const i=Math.floor((t.at-day.start)/quarter);if(i>=0&&i<96)slots[i]=t.pv}
 return slots.slice(28,68).filter(v=>v!=null).length>=38?{start:day.start,kwh:day.total.pv,slots}:null
}
const mean=(list:number[])=>list.reduce((a,b)=>a+b,0)/list.length
/** `past` may be in any order; only days before `start` count. */
export function guess(past:readonly Past[],start:number,latitude:number,weather:Weather='usual'):Guess|null{
 const known=past.filter(p=>p.start<start).sort((a,b)=>b.start-a.start).slice(0,30)
 if(known.length<leastDays)return null
 const shares=known.map(p=>p.kwh/seasonOf(p.start,latitude)).sort((a,b)=>a-b),third=Math.max(1,Math.round(shares.length/3)),season=seasonOf(start,latitude)
 const low=mean(shares.slice(0,third))*season,high=mean(shares.slice(-third))*season,kwh=weather==='clear'?high:weather==='dull'?low:mean(shares)*season
 // The station's own shape of a day: it knows its directions and its shadows.
 const shape=Array.from({length:96},(_,i)=>{const at=known.flatMap(p=>p.slots[i]??[]);return at.length?Math.max(0,mean(at)):0}),sum=shape.reduce((a,b)=>a+b,0)/4
 return {start,kwh,low,high,slots:shape.map(v=>sum?v*kwh/sum:0)}
}
export type Today={made:number;rest:number;kwh:number;slots:(number|null)[];guess:Guess}
/** Today: what was made already and the rest, which follows today's weather more and more. */
export function today(past:readonly Past[],day:Day|null|undefined,now:number,latitude:number,weather:Weather='usual'):Today|null{
 const start=dayStart(now),all=guess(past,start,latitude,weather)
 if(!all)return null
 const slots:(number|null)[]=Array(96).fill(null)
 if(day?.start===start)for(const t of day.curve){const i=Math.floor((t.at-start)/quarter);if(i>=0&&i<96)slots[i]=t.pv}
 let expected=0,seen=0,rest=0
 all.slots.forEach((kw,i)=>{const end=start+(i+1)*quarter;if(slots[i]!=null&&end<=now){expected+=kw/4;seen+=slots[i]!/4}rest+=kw/4*Math.min(1,Math.max(0,(end-now)/quarter))})
 const made=day?.start===start?day.total.pv:0,part=all.kwh?Math.min(1,expected/all.kwh):0,ratio=expected?Math.min(1.8,Math.max(.1,seen/expected)):1,scale=weather==='usual'?1-part+part*ratio:1
 return {made,rest:rest*scale,kwh:made+rest*scale,slots,guess:all}
}
export type Check={start:number;real:number;guess:number}
/** The last days as they would have been forecast the evening before. */
export function checks(past:readonly Past[],latitude:number,count=10):Check[]{
 return [...past].sort((a,b)=>b.start-a.start).slice(0,count).flatMap(p=>{const g=guess(past,p.start,latitude);return g?[{start:p.start,real:p.kwh,guess:g.kwh}]:[]})
}
/** Mean distance between forecast and reality, as a share of what was made. */
export function missOf(list:readonly Check[]){const real=list.reduce((s,c)=>s+c.real,0);return list.length>=3&&real>0?list.reduce((s,c)=>s+Math.abs(c.real-c.guess),0)/real:null}
/** The planned energy of the twelve months: those of the calculation, or its year spread over the seasons. */
export type Plan={months:number[];exact:boolean}
export function planOf(plant:Plant,latitude:number,calculated?:readonly {month:number;pvWh:number}[]):Plan|null{
 if(calculated?.length===12&&calculated.some(m=>m.pvWh>0))return {months:[...calculated].sort((a,b)=>a.month-b.month).map(m=>m.pvWh/1000),exact:true}
 if(!plant.pvYearKwh)return null
 const weights=Array.from({length:12},(_,m)=>seasonOf(new Date(2026,m,15).getTime()/1000,latitude)*new Date(2026,m+1,0).getDate()),sum=weights.reduce((a,b)=>a+b,0)
 return {months:weights.map(w=>plant.pvYearKwh!*w/sum),exact:false}
}
export const monthLength=(at:number)=>{const d=new Date(at*1000);return new Date(d.getFullYear(),d.getMonth()+1,0).getDate()}
export const plannedDay=(plan:Plan,at:number)=>plan.months[new Date(at*1000).getMonth()]!/monthLength(at)
