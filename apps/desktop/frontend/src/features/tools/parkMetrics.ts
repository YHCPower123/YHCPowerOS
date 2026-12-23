import type { Frame } from "./energyLab";

// Simulation only. Incoming power is positive, EMS discharge is positive.
// Grid is the sole purchase boundary. EV and workshop are observations within demand.
export const palette = ["#64caff","#a5acff","#ffcb65","#57e3c1","#b49bff","#57e9f8","#54aeff","#83def8","#ff927c"];
export const gridFactor = 0.5; // illustrative kg CO₂/kWh, same assumption as the sample report
type Value = number|null;
export const precision=(n:number)=>Math.round(n*1e6)/1e6;
export function balance(f?:Frame) {
  const grid=f?.v[0]??null,solar=f?.v[4]??null, wind=f?.v[10]??null, battery=f?.v[6]??null;
  const green=f?.metering?solar:solar===null||wind===null?null:precision(solar+wind);
  const supply=grid===null||green===null?null:precision(grid+green);
  const demand=supply===null||battery===null?null:precision(supply+battery);
  return {grid,green,supply,load:demand!==null&&demand>=0?demand:null,
    share:supply&&green!==null?100*green/supply:null};
}
export function continuous(frames:Frame[],seconds:number) {
  let start=frames.length-1;
  for(;start>0;start--){
    const f=frames[start]!, p=frames[start-1]!;
    if(f.gap||f.session!==p.session||f.at<=p.at||f.at-p.at>seconds+2)break;
  }
  return frames.slice(start);
}
// Call only with an uninterrupted window. A missing register or reset invalidates the delta.
export function counterDelta(frames:Frame[],index:number):Value {
  if(frames[0]?.metering){
    const k=({0:0,1:8,2:1,4:4,6:5} as Record<number,number>)[index];
    return k==null?null:precision(frames.reduce((n,f)=>n+f.metering!.rates[k]!,0)/3600);
  }
  if(index===3||frames.length<2)return null;
  let before:Value=null;
  for (const f of frames){
    const n=f.v[index*2+1];
    if(n==null||(before!==null&&n<before))return null;
    before=n;
  }
  return precision(before!-frames[0]!.v[index*2+1]!);
}
export function gridCarbon(frames:Frame[]){
  if(frames[0]?.metering?.factors){
    const rates=frames.map(f=>f.metering?.rates[12])
    return rates.every(Number.isFinite)?precision(rates.reduce<number>((s,v)=>s+v!,0)/3600):null
  }
  const kwh=counterDelta(frames,0);
  return kwh===null?null:precision(kwh*gridFactor);
}
export function describe(values:Value[]){
  const xs=values.filter((v):v is number=>v!==null);
  return {peak:xs.length?Math.max(...xs):null,low:xs.length?Math.min(...xs):null,
    average:xs.length?precision(xs.reduce((sum,v)=>sum+v,0)/xs.length):null,count:xs.length};
}
export const timeOf=(at:number)=>new Date(at*1000).toTimeString().slice(0,8);
export type Series={name:string;color:string;values:Value[]};
