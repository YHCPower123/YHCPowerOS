import {devices, pointValue, type Frame} from "./energyLab";
import {balance, counterDelta, describe, precision} from "./parkMetrics";
import {meterSteps, rounded, type Reading} from "./systemAnalysis";

export const meters = {
  1:{kind:"electricity",label:"车间分表",increment:"Wh",links:[0,4,3]},
  6:{kind:"water",label:"生产用水",increment:"L",links:[7,8,0]},
  7:{kind:"cooling",label:"制冷站",increment:"Wh冷",links:[6,8,0]},
  8:{kind:"heating",label:"供热站",increment:"Wh热",links:[6,7,0]}
} as const;
export type MeterId = keyof typeof meters;
export function isMeter(i:number):i is MeterId{return Object.hasOwn(meters,i)}

// Read-only dashboard data. Frames have already been restricted to one continuous span.
export function meterWindow(frames: Frame[], id: MeterId, alternate: boolean){
 const rate=frames.map(f=>pointValue(f,id,0,alternate)[0]);
 const counter=frames.map(f=>pointValue(f,id,1,alternate)[0]);
 const last=frames.at(-1), current=rate.at(-1)??null, total=counter.at(-1)??null;
 const steps=meterSteps(frames,id);
 const valid=counterDelta(frames,last?.metering&&id===1?0:id)!=null && steps.slice(1).every(n=>n!=null);
 const delta=last?.metering&&valid?total:valid?precision(total!-counter[0]!):null;
 const elapsed=last?.metering?frames.length:last?last.at-frames[0]!.at:0;
 const info=describe(rate);
 const peakAt=info.peak==null?undefined:frames[rate.indexOf(info.peak)]?.at;
 const range=info.count>=2?precision(info.peak!-info.low!):null;
 const unit=pointValue(last,id,0,alternate)[1], volume=pointValue(last,id,1,alternate)[1];
 const mean=info.average==null?null:rounded(info.average,alternate&&id!==6?6:3);
 const samples=frames.map((f,i)=>({at:f.at,rate:rate[i]!,total:counter[i]!,increment:steps[i]!}));
 // A reset is a break, even if later readings rise above the start again.
 const cumulative=counter.map((v,i)=>i>0&&steps[i]==null?null:v);
 return {rate,current,total,info,mean,peakAt,range,elapsed,delta,unit,volume,samples,cumulative,steps,
   channel:devices[id],meta:meters[id]};
}
export function workshop(frames: Frame[]){
 const watts=frames.map(f=>f.v[2]??null);
 const last=frames.at(-1), load=balance(last).load, shop=watts.at(-1);
 const share=load&&shop!=null&&shop<=load?rounded(100*shop/load,1):null;
 const stats=describe(watts);
 const mean=stats.average;
 const complete=stats.count===frames.length&&stats.count>=2;
 const factor=complete&&stats.peak?rounded(100*mean!/stats.peak,1):null;
 const peakPower=stats.peak;
 const fractions=[.85,.95,1];
 const bands=fractions.map((max,i)=>watts.filter(v=>v!=null&&peakPower!=null&&peakPower>0&&
   (i===0||v>peakPower*fractions[i-1]!)&&v<=peakPower*max).length);
 return {factor,share,bands:stats.count>=2&&peakPower?bands:null,count:stats.count};
}
// Integrate an uninterrupted flow independently of the meter reading, for comparison only.
export function waterBalance(frames:Frame[]){
 let litres=0;
 for(let i=1;i<frames.length;i++){
   const f=frames[i]!, a=frames[i-1]!,dt=f.at-a.at;
   const x=a.v[12],y=f.v[12];
   if(x==null||y==null||f.session!==a.session||f.gap||dt<=0||dt>12)return null;
   litres+=(x+y)*dt/7.2;
 }
 return frames.length<2?null:rounded(litres,2);
}
// Illustrative secondary water circuits. Flow is unrelated to the production water meter.
// Approximate water heat capacity 1.163 kWh/(m³·K). No COP or electric input inferred.
export function hydronics(f:Frame|undefined,id:7|8){
 const kw=f?.v[id*2];
 if(!f||kw==null||kw<=0)return null;
 const t=f.at/12, cold=id===7;
 const supply=rounded(cold?7+.55*Math.sin(.75*t):55+2.7*Math.cos(.6*t),2);
 const lift=rounded(cold?5+.42*Math.cos(t+.4):11+1.4*Math.sin(t+.9),2);
 const back=rounded(supply+(cold?lift:-lift),2);
 return {supply,back,lift,flow:rounded(kw/(1.163*lift),3)};
}
// Display heat in GJ from the native kWh-thermal register, independent of the selected display unit.
export function heating(frames:Frame[],alternate:boolean){
 const steps=meterSteps(frames,8);
 const sum=counterDelta(frames,8);
 const gj=sum==null||steps.slice(1).includes(null)?null:rounded(sum*.0036,7);
 const rates=frames.map((f,i)=>{
   const a=frames[i-1], p=f.v[16], q=a?.v[16];
   if(!a||p==null||q==null||f.gap||f.session!==a.session||f.at<=a.at||f.at-a.at>12)return null;
   return rounded((p-q)*60/((f.at-a.at)*(alternate?1000:1)),alternate?6:3);
 });
 return {gj,rates};
}
export function change(frames:Frame[],values:Reading[]){
 const first=values[0],last=values.at(-1);
 if(frames.length<2 || first==null || last==null || values.some(v=>v==null))return null;
 return precision(last-first);
}
