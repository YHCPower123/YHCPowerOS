import type { Frame } from "./energyLab";
import { balance, precision } from "./parkMetrics";

export type Reading=number|null;
export const business={0:"grid",2:"solar",3:"storage",4:"charging",5:"wind"} as const;
export type SystemId=keyof typeof business;
export function isSystem(i:number): i is SystemId {return Object.hasOwn(business,i)}
export function feeder(f?:Frame) {
  const {load}=balance(f);
  const shop=f?.v[2], ev=f?.v[8], storage=f?.v[6];
  const rest=f?.metering?f.metering.rates[7]!:load==null||shop==null||ev==null?null:precision(load-shop-ev);
  return {load,rest:rest!=null&&rest>=0?rest:null,
    charge:f?.metering?.rates[10]??(storage==null?null:Math.max(0,-storage)),discharge:f?.metering?.rates[11]??(storage==null?null:Math.max(0,storage))};
}
const between=(a:Frame,b:Frame)=>!b.gap && a.session===b.session && b.at>a.at && b.at-a.at<=12;
export function meterSteps(fs:Frame[],id:number) {
  return fs.map((b,i)=>{
    const a=fs[i-1], x=a?.v[id*2+1],y=b.v[id*2+1];
    if(b.metering&&id!==3&&y!=null)return precision(1000*(y-(x??0)));
    return !a||id===3||x==null||y==null||y<x||!between(a,b)?null:Math.round(1000*(y-x));
  });
}
// Integrate the piecewise linear power, not delta SOC. Split a crossing into triangles.
export function storageIntegral(fs:Frame[]){
  const raw=storageArea(fs);
  return raw?{inWh:precision(raw.input/3.6),outWh:precision(raw.output/3.6),seconds:raw.seconds}:null;
}
export function storageArea(fs:Frame[]){
  if(fs[0]?.metering){
    if(fs.some((f,i)=>!f.metering||(i>0&&(!between(fs[i-1]!,f)||f.at!==fs[i-1]!.at+1))))return null;
    return {input:fs.reduce((s,f)=>s+f.metering!.rates[10]!,0),output:fs.reduce((s,f)=>s+f.metering!.rates[11]!,0),seconds:fs.length};
  }
  if(fs.length<2)return null;
  let input=0,output=0,seconds=0;
  for(let i=1;i<fs.length;i++){
    const a=fs[i-1]!,b=fs[i]!,x=a.v[6],y=b.v[6],dt=b.at-a.at;
    if(!between(a,b)||x==null||y==null)return null;
    seconds+=dt;
    if(x*y<0){
      const k=dt/2/(Math.abs(x)+Math.abs(y));
      output+=k*Math.max(x,y)**2;
      input+=k*Math.min(x,y)**2;
    }else if(x+y>0)output+=(x+y)*dt/2;
    else input-=(x+y)*dt/2;
  }
  return {input,output,seconds};
}
export function bins(values:Reading[],edges:number[]){
  const result=Array<number>(edges.length+1).fill(0);
  for(const x of values){
    if(x==null) continue;
    const k=edges.findIndex(b=>x<b);
    result[k<0?edges.length:k]!++;
  }
  return result;
}
export const rounded=(n:number,digits=2)=>Number(n.toFixed(digits));
function allocate(total:number,weights:number[]){
  const sum=weights.reduce((a,b)=>a+b,0);
  let remainder=Math.round(total*1000), weight=sum;
  return weights.map(w=>{
    const raw=Math.min(remainder,Math.round(remainder*w/weight));
    remainder-=raw;weight-=w;
    return raw/1000;
  });
}
// Auxiliary *simulation*, not meter data. Replay the same clock as scripts/energy-lab/gateway.py.
// Virtual signals only accompany a valid source. No random animation timer or local writes.
export function simulatedPoints(f?:Frame){
  const t=(f?.at??0)/12;
  const grid=f?.v[0], solar=f?.v[4], kw=f?.v[6], ev=f?.v[8],wind=f?.v[10];
  const pf=rounded(.962+.016*Math.cos(t*.7),3);
  const gridKw=grid==null?[]:allocate(grid,[1+.09*Math.sin(t),1+.07*Math.cos(t),.99]);
  const volts=rounded(412+5*Math.sin(t/2),1);
  const speed=8.4+.82*Math.sin(1.3*t)+.22*Math.sin(t*2.1);
  return {
    grid:grid==null?null:{
      pf,frequency:rounded(50+.03*Math.sin(t*.63),3),
      phases:gridKw.map((kw,i)=>{
        const v=rounded(230+1.8*Math.sin(t+i*2)+1.1*Math.cos(t*.45),1);
        return {v,kw,amps:rounded(1000*kw/(v*pf),1)};
      })
    },
    pv:solar==null?null:{
      arrays:allocate(solar,[1+.12*Math.sin(t),.96+.08*Math.cos(t),1.03+.06*Math.sin(t*.7),.93+.11*Math.sin(t*1.2)]),
      sun:rounded(716+198*Math.cos(t/2)+10*Math.sin(t*2),0),
      module:rounded(42+5*Math.cos(t/2-.35),1)
    },
    storage:kw==null||f?.v[7]==null?null:{
      probes:Array.from({length:12},(_,i)=>rounded(24+3*Math.abs(Math.sin(t/3-.28))+1.35*Math.sin(t*.62+i*.56)+i*.09,1))
    },
    ev:ev==null?null:{volts,amps:rounded(ev*1000/volts,2)},
    wind:wind==null?null:{speed:rounded(speed),direction:Math.round(354+60*Math.sin(t*.38)+8*Math.cos(t))%360,
      rpm:rounded(1.68*speed+.3*Math.cos(t*1.5),1)}
  };
}
