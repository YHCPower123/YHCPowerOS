import {utilityMeters} from './utilityMeters';
import {calculateProduction} from './production';
import type {Frame} from './energyLab';
import {gridFactor} from './parkMetrics';
import {overview} from './parkAnalysis';

// Auxiliary simulation only. Frozen at acquisition, never generated for historic frames.
export const defaultGas=2, defaultTarget=.25;
export function simulate(f:Frame,factor:number){
 const t=f.at, wave=(s:number)=>Math.sin(t/s);
 const boiler=24+5*wave(13)+2*wave(3),fire=14+4*wave(8)+wave(2);
 const shop=f.v[2]??null;
 const compressor=shop==null?null:shop*(.12+.025*wave(6));
 const air=compressor==null?null:compressor/(6+.3*wave(5));
 return {factor,gas:boiler+fire,boiler,fire,gasKpa:18+wave(7),compressor,air,
   airMPa:air==null?null:.72+.025*wave(8),steam:boiler*10,steamMPa:.85+.03*wave(10),
   temp:186+4*wave(9),count:Math.floor(t/3)};
}
type Legacy=ReturnType<typeof simulate>;
type Instrument=typeof utilityMeters[number]['tags'][number][3];
export type Process= (Legacy & {metered?:never}) |
 (Record<Instrument|'fire',number|null> & {metered:1;factor:number;count:number});
export function measuredProcess(f:Frame,values:Value[],factor:number):Process{
 const p:Process={metered:1,factor,count:Math.floor(f.at/3),gas:null,boiler:null,fire:null,gasKpa:null,
  compressor:null,air:null,airMPa:null,steam:null,steamMPa:null,temp:null};
 let slot=18;
 for(const meter of utilityMeters)for(const tag of meter.tags)p[tag[3]]=values[slot++]??null;
 if(p.gas!=null&&p.boiler!=null&&p.boiler<=p.gas)p.fire=p.gas-p.boiler;
 return p;
}
export function validProcess(p:Process){
 if(!p||typeof p!=='object')return false;
 if(p.metered===1){
  const fire=p.gas!=null&&p.boiler!=null&&p.boiler<=p.gas?p.gas-p.boiler:null;
  return p.fire===fire&&Number.isFinite(p.factor)&&p.factor>0&&p.factor<=10&&Number.isSafeInteger(p.count)&&p.count>=0
   &&utilityMeters.every(m=>m.tags.every(t=>{
    const v=p[t[3]];return v===null||Number.isFinite(v)&&v>=0&&v<2147484;
   }));
 }
 if(p.metered!==undefined)return false;
 const keys=['gas','boiler','fire','gasKpa','steam','steamMPa','temp','factor','count'] as const;
 return keys.every(k=>Number.isFinite(p[k])&&p[k]>=0&&p[k]<1e12)&&p.factor>0&&p.factor<=10&&Number.isSafeInteger(p.count)
  && Math.abs(p.boiler+p.fire-p.gas)<1e-6 && ['air','airMPa','compressor'].every(k=>{
   const v=p[k as keyof Legacy];return p.air===null?v===null:v!==null&&Number.isFinite(v)&&v>=0;
  });
}
export const utilityNames=['天然气','压缩空气','蒸汽','产品碳足迹','碳管理'];
export type Value=number|null;
export const mul=(a:Value|null|undefined,b:number)=>a==null?null:a*b;
export function plus(a:Value,b:Value){return a==null||b==null?null:a+b}
export function sample(f:Frame|undefined,key:keyof Process):Value{
 if(!f?.process?.metered&&(key.startsWith('air')||key==='compressor'))if(f?.v[2]==null)return null;
 return f?.process?.[key]??null;
}
export function industry(fs:Frame[],productIndex=0){
 const last=fs.at(-1)?.process,first=fs[0]?.process;
 const steady=fs.length>1&&fs.every((f,i)=>!!f.process && (i===0||
   (!f.gap&&f.mapping===fs[i-1]!.mapping&&f.process.metered===fs[i-1]!.process?.metered&&f.at>fs[i-1]!.at&&f.session===fs[i-1]!.session&&f.process.count>=fs[i-1]!.process!.count)));
 function integral(key:keyof Process,scale=3600){
  if(!steady)return null;
  let n=0;
  for(let i=1;i<fs.length;i++){
   const a=fs[i-1]!,b=fs[i]!,x=sample(a,key),y=sample(b,key);
   if(x==null||y==null)return null;
   n+=(x+y)*(b.at-a.at)/(2*scale);
  }
  return n;
 }
 const factor=steady&&fs.every(f=>f.process?.factor===last?.factor)?last!.factor:null;
 const gas=integral('gas'),boiler=integral('boiler'),fire=integral('fire'),steam=integral('steam');
 const air=integral('air',60),compression=integral('compressor');
 const pieces=steady?last!.count-first!.count:null;
 const {window:w,co2}=overview(fs);
 const direct=factor==null?null:mul(gas,factor),grid=co2.kg;
 const total=plus(grid,direct),gross=plus(w.supply,w.discharge);
 // Shared bus, current interval only. No carry-in storage carbon assumed.
 const factory=calculateProduction(fs,{gross,grid,shop:w.workshop,air,compressor:compression,steam,gas:fire,boiler,factor},productIndex);
 // The pre-configuration demo is read only for previously captured frames.
 const share=gross!=null&&gross>0&&w.workshop!=null&&w.workshop<=gross?w.workshop/gross:null;
 const indirect=share==null?null:mul(grid,share);
 const foot=factory?factory.kg:plus(indirect,direct);
 const remaining=foot==null||total==null?null:total-foot;
 const stages=factory?[]:[{name:'备料',prop:.2,gas:gas==null?null:0},{name:'加工',prop:.5,gas:fire},{name:'干燥',prop:.3,gas:boiler}]
  .map(s=>({...s,kwh:mul(w.workshop,s.prop),kg:plus(mul(indirect,s.prop),factor==null?null:mul(s.gas,factor))}));
 const intensity=factory?factory.selected.displayIntensity:pieces&&foot!=null?foot/pieces:null;
 return {factory,gas,boiler,fire,steam,air,compression,pieces:factory?factory.selected.quantity:pieces,direct,grid,total,remaining,indirect,foot,stages,intensity,
   factor,workshop:w.workshop,gridKwh:w.grid,gridFactor};
}
