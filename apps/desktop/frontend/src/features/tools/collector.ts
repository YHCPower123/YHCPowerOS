import type {CountReading} from './outputLines';
import {parkWidth} from './utilityMeters';
import {mapReadings} from './deviceAccess';
import {decodeFrame, validConfig, type Frame, type Config} from "./energyLab";
import {simulate,defaultGas,measuredProcess} from "./industry";
import {plantDefaults,takeProduction} from "./production";

export interface BatchRead {
  config: Config;
  records: {seq:number; gap:boolean; words:number[];park?:{step?:number;plan:number;counters?:CountReading[];values:(number|null)[]}}[];
}
export interface CollectorState {
  desired:boolean; resume:boolean; seconds:number; pid:number; heartbeat:number; last:number;
  total:number; removed:number; status:string; gateway:boolean; pending:number;
  installed?:boolean; registered?:boolean;
}

export function applySnapshot(f:Frame, cfg:Config, gap:boolean, park?:BatchRead["records"][number]["park"]):Frame{
  f.gap=gap;
  f.archiveSeconds=cfg.archiveSeconds??1;
  if(park!==undefined){
    if(!Number.isSafeInteger(park.plan)||park.plan<1||!Array.isArray(park.values)||![18,parkWidth].includes(park.values.length)||
      !park.values.every((v,i)=>v===null||Number.isFinite(v)&&Math.abs(v)<2147484&&(i===6||v>=0)&&(i!==7||v<=100)))throw Error('park data');
    if(park.counters!==undefined&&(!Array.isArray(park.counters)||park.values.length!==parkWidth))throw Error('counter data');
    f.v=park.values.slice(0,18); // engineering units already applied exactly once, at acquisition
    if(park.step!==undefined){
      if(!Number.isSafeInteger(park.step)||park.step<1||park.step>3600)throw Error('park interval');
      f.jointSeconds=park.step;
    }
    f.mapping='park:'+park.plan;
  }else{
    f.v=mapReadings(f.v,cfg);
    if(cfg.channels)f.mapping=JSON.stringify(cfg.channels.map(p=>[p.enabled,p.gain]));
  }
  if(cfg.processEnabled!==false){
    const factor=cfg.gasFactor??defaultGas;
    f.process=park?.values.length===parkWidth?measuredProcess(f,park.values,factor):simulate(f,factor);
    f.production=takeProduction(f,cfg.production??plantDefaults(cfg.target),park?.counters);
  }
  return f;
}

// Only a local, version-bound sample may be replayed. Device and process rules
// are the same as live mode. Never reinterpret old readings with today's settings.
export async function restoreQueue(batch:BatchRead, prior:Frame[],
  store:(frames:Frame[],seconds:number,replay:boolean)=>Promise<void>){
  const {config,records}=batch;
  if(!validConfig(config)||!records.length||records.length>180)throw Error("invalid batch");
  const fresh:Frame[]=[];
  let seq=0,at=0;
  for(const record of records){
    const {words,gap}=record;
    if(!Number.isSafeInteger(record.seq)||record.seq<=seq||typeof gap!=="boolean")throw Error("sequence");
    const stamp=(words[4]??0)*65536+(words[5]??0);
    if(stamp<=at||stamp>Math.floor(Date.now()/1000)+1)throw Error("time");
    const frame=decodeFrame(words,stamp);
    const prev=fresh.at(-1)??prior.at(-1);
    const boundary=!!prev&&(stamp-prev.at>(record.park?.step??config.seconds)+2||prev.session!==frame.session);
    applySnapshot(frame,config,gap||boundary,record.park);
    if(prev&&prev.mapping!==frame.mapping)frame.gap=true;
    fresh.push(frame);
    seq=record.seq;at=stamp;
  }
  // Backfill checks the IDB high-water mark inside the transaction. The cache
  // is updated only after commit. Retrying a page after a crash is harmless.
  await store(fresh,config.seconds,true);
  const last=prior.at(-1)?.at??0;
  return prior.concat(fresh.filter(x=>x.at>last)).slice(-180);
}
