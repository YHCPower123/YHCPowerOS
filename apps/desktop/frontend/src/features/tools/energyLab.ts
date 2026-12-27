import {readingText} from './energyDisplay'
import {readOwn} from './energyOwner'
import {intervals} from './rollup';
import {utilityMeters} from './utilityMeters';
import { computed, ref, shallowRef, type InjectionKey } from "vue";
import {projectedConfig} from './parkSources';
import {createFeed} from './mappedFeeds';
import {validChannels,enabledCount,type Channel} from './deviceAccess';
import {validProcess,type Process} from "./industry";
import {plantDefaults,productionError,validBatch,type Routing,type Batch} from "./production";
import {archiveFrames} from './energyHistory';
import { invoke, isTauri } from "@tauri-apps/api/core";
import {applySnapshot,restoreQueue,type BatchRead,type CollectorState} from "./collector";

// Internal v1, two signed 32-bit points per device. Only grid is the settlement boundary.
// No project, catalog, account or field telemetry keys are shared with this lab.
export const configKey = "yhc.desktop.simulation.lab01.config.v1";
export const sampleKey = "yhc.desktop.simulation.lab01.frames.v1";
export const source = "127.0.0.1:15502";
export const devices = [
  ["配电房", "进线总表", "购电功率", "累计购电", "kW", "kWh"],
  ["电表", "车间分表", "用电功率", "累计用电", "kW", "kWh"],
  ["光伏", "屋顶逆变器", "交流功率", "累计发电", "kW", "kWh"],
  ["储能", "储能 EMS", "放电为正", "荷电状态 SOC", "kW", "%"],
  ["充电桩", "充电终端", "充电功率", "累计充电", "kW", "kWh"],
  ["风电", "风力发电机", "有功功率", "累计发电", "kW", "kWh"],
  ["水表", "生产用水", "瞬时流量", "累计水量", "m³/h", "m³"],
  ["冷量表", "制冷站", "制冷功率", "累计冷量", "kW冷", "kWh冷"],
  ["热量表", "供热站", "供热功率", "累计热量", "kW热", "kWh热"],
] as const;
export const deviceId = (i:number) => "SIM-" + String(i+1).padStart(2,"0");
export const protocol = (i:number) => i===4 ? "OCPP 1.6J → Modbus TCP" : "Modbus TCP";
export interface Config {
  channels?:Channel[];
  seconds: number;
  archiveSeconds?: number;
  production?: Routing;
  gasFactor?: number;
  target?: number;
  processEnabled?: boolean;
  assets: {id:string; name:string; enabled:boolean; alternate:boolean}[];
}
export function defaults():Config {
  return {seconds: 2, archiveSeconds:60, production:plantDefaults(), assets: devices.map((d,i)=>({id:deviceId(i), name:d[1], enabled:true, alternate:false}))};
}
export function validConfig(c:Config):boolean {
  return !!c && validChannels(c) && (c.production===undefined||!productionError(c.production)) && (c.gasFactor===undefined||Number.isFinite(c.gasFactor)&&c.gasFactor>0&&c.gasFactor<=10)
    && (c.target===undefined||Number.isFinite(c.target)&&c.target>0&&c.target<=10000)
    && (c.processEnabled===undefined||typeof c.processEnabled==="boolean") && [1,2,5,10].includes(c.seconds) && (c.archiveSeconds===undefined||intervals.includes(c.archiveSeconds)) && Array.isArray(c.assets) &&
    c.assets.length===devices.length && c.assets.every((a,i)=> a?.id===deviceId(i)
      && typeof a.name==="string" && !!a.name.trim() && a.name.length<=24 &&
      typeof a.enabled==="boolean" && typeof a.alternate==="boolean");
}
export type Frame = {metering?:import("./plantPark").MeterFrame;jointSeconds?:number;archiveSeconds?:number;mapping?:string;at:number; session:number; v:(number|null)[]; gap?:boolean; process?:Process|undefined; production?:Batch|undefined};
const limit = 180;
const now = ()=>Math.floor(Date.now()/1000);
function validFrame(f:Frame) {
  return f && (f.production===undefined||!!f.process&&validBatch(f.production)) && (f.process===undefined||validProcess(f.process)) && Number.isSafeInteger(f.at) && f.at>0 && Number.isSafeInteger(f.session) &&
    Array.isArray(f.v) && f.v.length===devices.length*2 && f.v.every((v,i)=>v===null||
      (Number.isFinite(v) && (i===6 || v>=0) && (i!==7 || v<=100) && Math.abs(v)<2147484));
}
function checkWords(w:number[],count:number){
  if(!Array.isArray(w)||w.length!==count||w[0]!==0x5948||w[1]!==1||
     !w.every(n=>Number.isInteger(n)&&n>=0&&n<=65535)) throw Error("frame");
}
export function decodeFrame(w:number[], time:number):Frame {
  checkWords(w,42);
  const pair=(i:number)=>w[i]!*65536+w[i+1]!;
  const frame:Frame={session:pair(2),at:pair(4),v:[]};
  for(let i=6;i<w.length;i+=2){
    const raw=pair(i)|0;
    frame.v.push(raw===-2147483648 ? null : raw/1000);
  }
  if(!validFrame(frame)||frame.at<time-5||frame.at>time+1) throw Error("sample");
  return frame;
}
export const feed = (f?:Frame) => [f?.v[0]??null,f?.v[1]??null] as const;
export function pointValue(f:Frame|undefined,i:number,j:number,alternate:boolean):[number|null,string]{
  const tag=utilityMeters[i-9]?.tags[j];
  if(tag)return [f?.process?.metered?f.process[tag[3]]:null,tag[1]];
  const unit=devices[i]![j===0?4:5];
  const v=f?.v[2*i+j]??null;
  if(!alternate||unit==="%")return [v,unit];
  if(i===6)return [v===null?null:Math.round(v*1000),unit.replace("m³","L")];
  return [v===null?null:Math.round(v*1000)/1e6,unit.replace("k","M")];
}
export const formatPoint=(v:number|null)=>readingText(v,'缺测');
export const stamp=(at:number)=>new Date(at*1000).toLocaleString("zh-CN",{hour12:false});
export function traceSegments(frames:Frame[],i:number,j:number,seconds:number){
  const paths:{at:number;value:number}[][]=[];
  let prev:Frame|undefined;
  for(const f of frames){
    const value=pointValue(f,i,j,false)[0];
    if(value==null){prev=undefined;continue;}
    if(!prev||f.gap||prev.session!==f.session||f.at-prev.at>seconds+2) paths.push([]);
    paths.at(-1)!.push({at:f.at,value});
    prev=f;
  }
  return paths;
}

const gateway=(probe:boolean)=>invoke<number[]>("read_energy_lab",{probe});
export function createLab(read=gateway,store=read===gateway||typeof indexedDB!=='undefined'?archiveFrames:undefined){
  const config=ref(defaults());
  const frames=shallowRef<Frame[]>([]);
  const active=ref(false), busy=ref(false), issue=ref(""), probeText=ref(""), warning=ref("");
  let damaged=false;
  const unreadable="采集资料读取异常，已暂停采集，保留原记录。";
  function readConfig():Config{
    const saved=readOwn(configKey);
    if(!saved)return defaults();
    const c=JSON.parse(saved);
    if(!validConfig(c)) throw Error("config");
    return {...c,production:c.production??plantDefaults(c.target)};
  }
  try{
    config.value=readConfig();
    const cache=localStorage.getItem(sampleKey);
    if(cache){
      const parsed:Frame[]=JSON.parse(cache);
      if(!Array.isArray(parsed)||parsed.length>limit||!parsed.every((f,i)=>validFrame(f)&&f.at<=now()+1&&(!i||parsed[i-1]!.at<f.at))) throw Error("cache");
      frames.value=parsed;
    }
  }catch{damaged=true;warning.value=unreadable;}
  const previous=frames.value,previousSeconds=config.value.seconds;
  let historyPending:Promise<void>|undefined;
  function ensureHistory(){
    return historyPending??=(store?store(previous,previousSeconds,true):Promise.resolve()).catch(e=>{
      historyPending=undefined;throw e;
    });
  }
  if(previous.length)void ensureHistory().catch(()=>{warning.value="本机历史暂不可用，原有采样已保留。"});
  const routed=computed(()=>feed.state.value.devices.some(d=>d.parkSource!==undefined));
  const boardConfig=computed(()=>{
    const cfg=projectedConfig(config.value,feed.state.value);
    const step=latest.value?.jointSeconds;
    return step?{...cfg,seconds:step}:cfg;
  });
  const boardFrames=computed(()=>{
    if(feed.state.value.fault==='config')return [];
    if(routed.value)return frames.value.filter(f=>f.mapping==='park:'+feed.state.value.version);
    return frames.value.filter(f=>!f.mapping?.startsWith('park:'));
  });
  const latest=computed<Frame|undefined>(()=>boardFrames.value.at(-1));
  const clock=ref(now());
  const current=computed(()=>active.value&&!issue.value&&latest.value&&
      clock.value-latest.value.at<=(latest.value.jointSeconds??config.value.seconds)+4 ? latest.value : undefined);
  let timer:ReturnType<typeof setTimeout>|undefined;
  let tick:ReturnType<typeof setInterval>|undefined;
  let generation=0, gap=true,revision=0;
  function stopLocal(){
    ++generation;issue.value="";active.value=false;busy.value=false;gap=true;
    clearTimeout(timer);clearInterval(tick);
  }
  function apply(c:Config){
    const changed=JSON.stringify(c)!==JSON.stringify(config.value);
    if(changed){
      revision++;
      const feedSettings=(x:Config)=>JSON.stringify({...x,production:undefined});
      if(feedSettings(c)!==feedSettings(config.value)){stopLocal();issue.value="";probeText.value="";}
      else gap=true;
      config.value=JSON.parse(JSON.stringify(c));
    }
  }
  async function probe(){
    if(busy.value||active.value)return;
    const g=generation;
    busy.value=true;probeText.value="";
    try {
      checkWords(await read(true),4);
      if(g===generation) probeText.value="连接正常";
    }catch{ if(g===generation) probeText.value="连接失败 · 请检查本地采集服务"; }
    finally{if(g===generation)busy.value=false;}
  }
  async function poll(g:number){
    busy.value=true;
    try{
      const words=await read(false);
      if(g!==generation)return;
      const f=decodeFrame(words,now());
      if(latest.value&&(f.at<latest.value.at||(f.at===latest.value.at && (gap||f.session!==latest.value.session))))throw Error("time");
      if(latest.value?.at!==f.at){
        applySnapshot(f,config.value,gap);
        const next=[...frames.value,f].slice(-limit);
        const interval=config.value.seconds,stamp=revision;
        try{
          await ensureHistory();
          if(g!==generation||stamp!==revision)return;
          if(store)await store([f],interval);
        }catch{
          if(g===generation){stopLocal();issue.value="读数保存失败，已停止采集。请检查电脑空间和时间设置。"}
          return;
        }
        if(g!==generation)return;
        try{localStorage.setItem(sampleKey,JSON.stringify(next));}
        catch{
          stopLocal();issue.value=store?"保存失败，已停止采集。之前的读数都在，请检查电脑空间。":"本机保存失败，已停止采集";
          return;
        }
        frames.value=next;
        gap=stamp!==revision;
      }
      clock.value=now();issue.value="";
    }catch{if(g===generation){issue.value="源不可用或数据过期，正在重连";gap=true;}}
    finally{if(g===generation){
      busy.value=false;
      timer=setTimeout(()=>void poll(g),config.value.seconds*1000);
    }}
  }
  async function startLocal(){
    if(damaged || busy.value || active.value || !enabledCount(config.value))return;
    active.value=true;issue.value="正在等待第一次读数";probeText.value="";
    tick=setInterval(()=>{clock.value=now();},1000);
    await poll(++generation);
  }
  // One independent sampler per desktop profile. Unmount detaches only this
  // reader. Only the explicit Stop action changes the worker's desired state.
  const background=shallowRef<CollectorState|null>(null);
  const checking=ref(false),actionError=ref("");
  const useNative=read===gateway&&isTauri();
  let detached=false,refreshTimer:ReturnType<typeof setTimeout>|undefined;
  let chain=Promise.resolve();
  const invokeLab=<T>(op:string,arg:unknown=null)=>invoke<T>("energy_collector_control",{op,arg});
  const feed=createFeed(invokeLab,()=>config.value.archiveSeconds??1);
  const sourceFor=(i:number)=>feed.state.value.devices.find(d=>d.parkSource&&d.kind===i);
  async function sync(op:string,arg:unknown){
    if(detached)return;
    clearTimeout(refreshTimer);
    try{
      const state=await invokeLab<CollectorState|null>(op,arg);
      if(!state)return;
      const merged={...background.value,...state};
      background.value=merged;
      clock.value=now();
      const stale=now()-state.heartbeat>state.seconds+6 || state.heartbeat>now()+2;
      active.value=state.desired&&!stale&&state.status!=="failed"&&state.status!=="stopped";
      issue.value=state.status==="failed"?"采集已停止，请检查电脑空间后重新启动。":
        state.desired&&!active.value?"采集没有响应，请重新启动采集。":
        !state.desired?"":state.status==="connecting"?"正在连接本机网关":
        state.status==="offline"?"本机网关离线，正在重连":
        state.status==="stale"?"读数时间异常，正在等待新读数":"";
      if(state.pending&&!damaged){
        if(!store)throw Error("storage");
        await ensureHistory();
        const page=await invokeLab<{snapshot:string;records:BatchRead['records']}|null>("batch");
        if(page&&!detached){
          const batch:BatchRead={config:JSON.parse(page.snapshot),records:page.records};
          const updated=await restoreQueue(batch,frames.value,store);
          const tail=batch.records.at(-1)!;
          localStorage.setItem(sampleKey,JSON.stringify(updated));
          frames.value=updated;
          await invokeLab("ack",{seq:tail.seq,at:tail.words[4]!*65536+tail.words[5]!});
          background.value={...merged,pending:Math.max(0,state.pending-batch.records.length)};
          if(background.value.pending>0)issue.value="正在补读本机历史";
        }
      }
      if(!detached)await feed.refresh();
      if(op!=="status")actionError.value="";
    }catch{
      if(op==="login")actionError.value="无法更改本用户的登录启动项，请检查系统设置。";
      else if(op==="inspect"&&!background.value)actionError.value="无法确认采集状态，已暂停。";
      else {issue.value="后台连接失败，正在重试。请检查电脑空间。";clock.value=now()}
    }finally{
      if(!detached&&background.value){
        refreshTimer=setTimeout(()=>schedule("status"),background.value.pending&&!issue.value.startsWith("后台连接")?50:1800);
      }
    }
  }
  function schedule(op:string,arg:unknown=null){
    chain=chain.then(()=>sync(op,arg));return chain;
  }
  async function control(op:string,arg:unknown=null){
    if(checking.value||detached)return;
    checking.value=true;probeText.value="";
    try{await schedule(op,arg)}finally{checking.value=false}
  }
  /** Another account signed in or out: its settings replace the ones in use. */
  function switchAccount(){
    stopLocal();probeText.value="";revision++;
    try{config.value=readConfig();damaged=false;warning.value="";}
    catch{config.value=defaults();damaged=true;warning.value=unreadable;}
    feed.reload();
  }
  function dispose(){
    detached=true;clearTimeout(refreshTimer);
    stopLocal();
  }
  async function startWorker(){
    if(checking.value||damaged||busy.value||active.value||(!routed.value&&!enabledCount(config.value)))return;
    if(background.value)return control("start",JSON.stringify(config.value));
    if(!actionError.value)return startLocal();
  }
  function stopWorker(){if(background.value)return control("stop");stopLocal()}
  function loginRestore(){if(background.value)return control("login",!(background.value.resume&&background.value.registered))}
  if(useNative&&!damaged)void control("inspect");
  return {routed,boardConfig,boardFrames,sourceFor,pointFeed:feed.state,refreshPoints:()=>{if(useNative&&!damaged&&background.value)void schedule("status")},clock,ensureHistory,configureProduct:ref(0),configureProduction:ref(false),config,frames,latest,current,active,busy,issue,probeText,warning,apply,probe,start:startWorker,stop:stopWorker,dispose,switchAccount,background,checking,actionError,loginRestore};
}
export type EnergyLab=ReturnType<typeof createLab>;
export const energyKey:InjectionKey<ReturnType<typeof createLab>>=Symbol("local simulation");
