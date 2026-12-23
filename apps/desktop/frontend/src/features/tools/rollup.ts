import {parkReading} from './readingTypes';
import {mergeStats,type Stats} from './historyTotals';

import {archiveChoices} from './deviceAccess';
export const intervals=archiveChoices;
export const durationLabel=(s:number)=>s===3600?'1 小时':s<60?s+' 秒':s/60+' 分钟';
// Each quantity belongs to an observed pair. Never split a counter pulse or
// smear an interval across clock boundaries when the boundary itself is missing.
export function mergeInterval(prev:Stats|undefined,x:Stats,width:number){
 const slot=(n:number)=>Math.floor(n/width);
 if(!prev||width===1||prev.last!==x.first||slot(prev.first)!==slot(x.first)||
    slot(x.first)!==slot(x.last-1)||slot(prev.first)!==slot(prev.last-1))return x;
 return mergeStats(prev,x);
}

import type {Frame} from './energyLab';
import {utilityMeters} from './utilityMeters';
type Value=number|null;
export interface Signals{
 start:number;end:number;frames:number;
 min:Value[];max:Value[];means:Value[];integrals:Value[];deltas:Value[];
}
function values(f:Frame){
 return f.v.concat(utilityMeters.flatMap(d=>d.tags.map(x=>f.process?.[x[3]]??null)));
}
// Instantaneous channel integrals use engineering-unit seconds. An absent endpoint
// invalidates that channel only. Never average absolute meter readings to get usage.
export function signalWindow(a:Frame,b:Frame,prior?:Signals):Signals{
 const x=values(a),y=values(b);
 const min:Value[]=[],max:Value[]=[],means:Value[]=[],integrals:Value[]=[],deltas:Value[]=[];
 for(let i=0;i<x.length;i++){
  const v=x[i],w=y[i],mode=parkReading(i),meter=mode==='counter';
  const present=v!=null&&w!=null&&(!prior||prior.min[i]!=null);
  min.push(present?Math.min(v,w,prior?.min[i]??v):null);
  max.push(present?Math.max(v,w,prior?.max[i]??v):null);
  const total=b.at-(prior?.start??a.at),dt=b.at-a.at;
  means.push(mode==='gauge'&&present?((v+w)*dt/2+(prior?.means[i]??0)*(total-dt))/total:null);
  integrals.push(mode==='rate'&&present?(v+w)*(b.at-a.at)/2+(prior?.integrals[i]??0):null);
  deltas.push(meter&&present&&w>=v&&(!prior||prior.deltas[i]!=null)?(prior?.deltas[i]??0)+(w-v):null);
 }
 return {start:prior?.start??a.at,end:b.at,frames:(prior?.frames??1)+1,min,max,means,integrals,deltas};
}
