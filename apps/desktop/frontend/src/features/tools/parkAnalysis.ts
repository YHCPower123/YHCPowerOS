import {readingText} from './energyDisplay'
import type { Frame } from "./energyLab";
import { balance, counterDelta, describe, gridCarbon, gridFactor, precision } from "./parkMetrics";
import { feeder, rounded, storageIntegral, type Reading } from "./systemAnalysis";

export const fixed=(v:Reading,_digits?:number)=>readingText(v,'缺测',false);
export const percent=(n:Reading,d:Reading)=>n==null||d==null||d<=0?null:rounded(n*100/d,1);
const sum=(...ns:Reading[])=>ns.some(n=>n==null)?null:precision(ns.reduce<number>((s,n)=>s+n!,0));
const emission=(kw:Reading)=>kw==null?null:precision(kw*gridFactor);
const diff=(x:Reading,y:Reading)=>x==null||y==null?null:precision(x-y);

// Input is the latest uninterrupted, enabled-only span from ParkDashboard.
// Instantaneous flows use power; interval energy uses counters except storage (signed power integral).
export function overview(fs:Frame[]){
 const last=fs.at(-1);
 const power=(id:number)=>last?.v[id*2]??null;
 const powers=fs.map(f=>balance(f));
 const flow=feeder(last);
 const incoming=balance(last);
 const demand=powers.map(p=>p.load);
 const stats=describe(demand);
 const duration=last?.metering?fs.length:last?last.at-fs[0]!.at:0;
 const grid=counterDelta(fs,0),pv=counterDelta(fs,2),wind=counterDelta(fs,5);
 const clean=last?.metering?pv:sum(pv,wind),supply=sum(grid,clean);
 const store=storageIntegral(fs);
 const charge=store?precision(store.inWh/1000):null;
 const discharge=store?precision(store.outWh/1000):null;
 const net=diff(discharge,charge);
 const supplied=sum(supply,net);
 const consumed=supplied==null||supplied<0?null:supplied;
 const workshop=counterDelta(fs,1),ev=counterDelta(fs,4);
 const residual=last?.metering?precision(last.metering.amounts[7]!):diff(consumed,sum(workshop,ev));
 const splitConflict=flow.load!=null&&power(1)!=null&&power(4)!=null&&flow.rest==null;
 const peakTime=stats.peak==null?null:fs[demand.indexOf(stats.peak)]!.at;

 // Hold the same gross supply fixed. This comparison is illustrative only.
 // A missing/reset register invalidates the entire cumulative series that needs it.
 const kg=gridCarbon(fs);
 const profile=last?.metering?.factors?fs.map(f=>{
   const m=f.metering!
   const base=m.rows.reduce((s,r,i)=>m.selected<0||i===m.selected?s+(r[0]!+r[1]!)*(m.factors?.[i]?.value??NaN):s,0)
   return {base,rate:m.rates[12]!}
 }):null
 const cumulative=(key:'base'|'rate')=>{
   let sum=0
   return profile!.map(row=>{sum+=row[key];return Number.isFinite(sum)?precision(sum/3600):null})
 }
 const comparison=profile?cumulative('base'):null
 const baseline=comparison?comparison.at(-1)??null:emission(supply);
 const difference=diff(baseline,kg);
 const gridPath=profile?cumulative("rate"):fs.map(f=>grid==null?null:emission(precision(f.v[1]!-(f.metering?0:fs[0]!.v[1]!))));
 const basePath=comparison??fs.map((f,i)=>baseline==null?null:f.metering?emission(f.v[1]!+f.v[5]!):sum(gridPath[i]!,
   emission(precision(f.v[5]!-fs[0]!.v[5]!)),emission(precision(f.v[11]!-fs[0]!.v[11]!))));
 return {
   flow, incoming, splitConflict, powers, demand, stats, peakTime,duration,
   spread:stats.count>=2?diff(stats.peak,stats.low):null,
   window:{grid,pv,wind,clean,supply,consumed,charge,discharge,workshop,ev,residual},
   co2:{kg,baseline,difference,gridPath,basePath,share:percent(difference,baseline),
     rate:profile?profile.map(p=>Number.isFinite(p.rate)?p.rate:null):powers.map(p=>emission(p.grid)),baseRate:profile?profile.map(p=>Number.isFinite(p.base)?p.base:null):powers.map(p=>emission(p.supply))}
 };
}
