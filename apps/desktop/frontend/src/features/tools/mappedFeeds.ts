import {outputLine} from './outputLines';
import {energyLine} from './processMeters';
import {utilityMeters} from './utilityMeters';
import {shallowRef} from 'vue';
import {resolveReading} from './readingTypes';
import {readBook,type Book} from './deviceAccess';
import {fieldCode} from './gatewayMap';
import {labTopic} from './mqttLab';

export const virtualTopic=(kind:number)=>kind===0?labTopic:'yhc/lab/sensor-'+String(kind+1).padStart(2,'0');
export const virtualSN=(kind:number)=>'LAB-'+String(kind+1).padStart(2,'0');
export const virtualFields=(kind:number):readonly string[]=>energyLine(kind)?.tags.map(t=>t.field)??outputLine(kind)?.fields??utilityMeters[kind-9]?.tags.map(t=>t[2])??[kind===6?'flow':'power',kind===3?'soc':'total'] as const;

// No address, host, credentials, cloud selection or field port crosses this boundary.
export function planOf(b:Book,defaultWidth=1){
 return b.devices.map(d=>({
   id:d.id,name:d.name,kind:d.kind,protocol:d.protocol,seconds:d.seconds,sampleSeconds:d.sampleSeconds??d.seconds,archiveSeconds:d.archiveSeconds??defaultWidth,timeout:d.timeout,
   gatewayId:d.gatewayId,...(b.park?{parkSchema:2,parkSource:b.park[d.kind]===d.id}:{}),
   ...(b.park&&(outputLine(d.kind)||energyLine(d.kind))?{productionSource:true}:{}),
   ...(d.protocol==='MQTT'?{topic:d.topic,sn:d.sn}:{}),
   points:d.points.flatMap((p,i)=>!p.enabled?[]:[{
     sampleSeconds:p.sampleSeconds??d.sampleSeconds??d.seconds,archiveSeconds:p.archiveSeconds??d.archiveSeconds??defaultWidth,mode:resolveReading(d,p),
     id:p.id,name:p.name,unit:p.unit,code:fieldCode(p,i),scale:p.scale,offset:p.offset,...(p.reading?{reading:p.reading}:{}),
     ...(d.protocol==='MQTT'?{key:p.key}:{fc:p.fc,format:p.format,order:p.order,address:p.address})
   }])
 }));
}
export type Packet={at:number;written?:number;values:(number|null)[];code:string};
export type PointWindow={slot:number;step:number;width:number;at:number;value:number|null;n:number;covered:number;area:number;gaps:number;code:string};
// Legacy packets contain every point; on a partial tick only the named indices
// were due. An explicit null on a due channel is still a real interruption.
export function pointRows(rows:Packet[],index:number){
 return rows.flatMap(r=>{
   const [code,mask]=r.code.split('|');
   if(mask&&!mask.split(',').includes(String(index)))return [];
   return [{...r,code:code==='partial'&&r.values[index]!=null?'ok':code!}];
 });
}
type Reply={windows?:Record<string,PointWindow[]>;version:number;series:Record<string,Packet[]>;fault:string};
export type PointState=Reply & {devices:ReturnType<typeof planOf>;now:number};
const blank=():PointState=>({devices:[],series:{},version:0,fault:'',now:0});
export function createFeed(invoke:<T>(op:string,arg:unknown)=>Promise<T>,width=()=>1){
 const state=shallowRef(blank());
 let accepted='';
 function reload(){
   accepted='';
   try{
     const saved=readBook();
     state.value={...blank(),devices:saved.park?planOf(saved,width()):[]};
   }catch{state.value={...blank(),fault:'config'}}
 }
 reload();
 async function refresh(){
   try{
     const devices=planOf(readBook(),width());
     if(!devices.length&&!accepted&&!state.value.fault)return;
     const key=JSON.stringify(devices);
     const reply=await invoke<Reply>('point_feed',accepted===key?state.value.version:key);
     if(!Number.isInteger(reply?.version)||!reply.series)throw Error('point state');
     if(JSON.stringify(planOf(readBook(),width()))!==key)return;
     accepted=key;
     state.value={...reply,devices,now:Math.floor(Date.now()/1000)};
   }catch{
     accepted='';
     state.value={...blank(),fault:'config'};
   }
 }
 return {state,refresh,reload};
}

export function feedStatus(r:Packet|undefined,now:number,seconds:number,active:boolean){
 if(!active)return '已停止';
 if(!r)return '等待读数';
 if(r.at>now+2||now-r.at>seconds+5)return '已延迟';
 if(r.code==='mapping')return '设置不符';
 if(r.code==='offline')return '通信中断';
 if(r.code==='partial')return '点位缺测';
 return '实时';
}
export function readTrace(rows:Packet[],i:number,seconds:number){
 const runs:number[][]=[];
 let last:number|undefined;
 for(const r of rows){
   const v=r.values[i];
   if(v==null){last=undefined;continue}
   if(last===undefined||r.at-last>seconds+1)runs.push([]);
   runs.at(-1)!.push(v);
   last=r.at;
 }
 return runs;
}
