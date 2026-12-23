import type {Book,Device,Point} from './deviceAccess';

export type Gateway = {id:string;enterpriseId?:string;code:string;name:string;model:string;location:string;
  protocol:'Modbus TCP'|'MQTT';host:string;port:number};
export function newGateway(i:number):Gateway {
 return {id:crypto.randomUUID(),code:'GW-'+String(i).padStart(2,'0'),name:'采集网关 '+i,
   model:'',location:'',protocol:'Modbus TCP',host:'',port:502};
}
export function bindGateway(d:Device,g?:Gateway){
 if(!g){
   delete d.gatewayId;
   if(d.protocol==='MQTT'){d.protocol='Modbus TCP';d.port=502}
   return;
 }
 d.gatewayId=g.id;d.protocol=g.protocol;d.host=g.host;d.port=g.port;
}
export function changeGateway(b:Book,g:Gateway){
 for(const d of b.devices)if(d.gatewayId===g.id)bindGateway(d,g);
}
export const validTag=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_\-\u4e00-\u9fa5][A-Za-z0-9_.\-\u4e00-\u9fa5]{0,63}$/.test(s);
export const validTopic=(s:unknown):s is string=>typeof s==='string'&&s.length<=160&&/^\/?[A-Za-z0-9_\-\u4e00-\u9fa5.]+(?:\/[A-Za-z0-9_\-\u4e00-\u9fa5.]+)*$/.test(s);
export const validField=(k:unknown)=>validTag(k)&&!['SN','__proto__','constructor','prototype'].includes(k);
export function fieldCode(p:Point,i:number){return p.code??('P'+String(i+1).padStart(2,'0'))}

// One flat, bounded telemetry object. Reject duplicate (including escaped) keys before consuming it.
function telemetry(body:string){
 if(typeof body!=='string'||body.length>65536)throw Error('数据内容过长');
 const obj=JSON.parse(body);
 if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.values(obj).some(v=>v!==null&&typeof v==='object'))throw Error('需要单层 JSON 对象');
 const keys=body.match(/"(?:[^"\\]|\\.)*"\s*:/g)??[];
 if(keys.length!==Object.keys(obj).length)throw Error('数据字段重复');
 return obj as Record<string,unknown>;
}
export function decodePublication(d:Device,source:string,topic:string,body:string){
 if(d.protocol!=='MQTT'||!source||d.gatewayId!==source||!validTopic(topic)||d.topic!==topic||!validTag(d.sn))throw Error('接入来源不匹配');
 const fields=telemetry(body);
 if(!Object.hasOwn(fields,'SN')||fields.SN!==d.sn)throw Error('设备序列号不匹配');
 return d.points.flatMap((p,i)=>{
   if(!p.enabled)return [];
   if(!p.key||!validField(p.key))throw Error('请设置网关字段');
   const raw=Object.hasOwn(fields,p.key)?fields[p.key]:undefined;
   const n=typeof raw==='number'?raw*p.scale+p.offset:NaN;
   return [{id:p.id,code:fieldCode(p,i),name:p.name,unit:p.unit,value:Number.isFinite(n)?n:null}];
 });
}
export function routePublication(b:Book,source:string,topic:string,body:string){
 const {SN}=telemetry(body);
 const targets=b.devices.filter(d=>d.protocol==='MQTT'&&d.gatewayId===source&&d.topic===topic&&d.sn===SN);
 const g=b.gateways?.find(x=>x.id===source&&x.protocol==='MQTT');
 if(!g||targets.length!==1)throw Error('未匹配唯一的网关和设备');
 const d=targets[0]!;
 return {deviceId:d.id,points:decodePublication(d,source,topic,body)};
}
