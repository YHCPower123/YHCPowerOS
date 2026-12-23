import {readingProblem,type Reading} from './readingTypes';
import {outputLine} from './outputLines';
import {energyLine} from './processMeters';
import {primaryCount} from './utilityMeters';
import {fieldCode,validField,validTopic,validTag,type Gateway} from './gatewayMap';
import type {Config} from './energyLab';
import {readOwn} from './energyOwner';

export const bookKey='yhc.desktop.energy.connections.v1';
export type Channel={name:string;gain:number;enabled:boolean};
export const formats=['int16','uint16','int32','uint32','float32'] as const;
export const orders=['ABCD','CDAB','BADC','DCBA'] as const;
export const archiveChoices=[1,5,15,30,60,300,900,1800,3600];
export const sampleChoices=[1,2,5,10,15,30,60,300,900,1800,3600];
export type Cadence={sampleSeconds?:number;archiveSeconds?:number};
export function cadenceFields(c:Cadence){
 return {...(c.sampleSeconds!=null?{sampleSeconds:c.sampleSeconds}:{}),...(c.archiveSeconds!=null?{archiveSeconds:c.archiveSeconds}:{})};
}
const validCadence=(c:Cadence)=>(c.sampleSeconds===undefined||sampleChoices.includes(c.sampleSeconds))&&
 (c.archiveSeconds===undefined||archiveChoices.includes(c.archiveSeconds));
export type Point=Cadence&{id:string;reading?:Reading;key?:string;code?:string;name:string;unit:string;enabled:boolean;address:number;fc:3|4;
  format:typeof formats[number];order:typeof orders[number];scale:number;offset:number};
export type Device=Cadence&{id:string;enterpriseId?:string;name:string;kind:number;host:string;port:number;unitId:number;
  seconds:number;timeout:number;points:Point[];protocol:Gateway['protocol'];gatewayId?:string;sn?:string;topic?:string;assetCode?:string;model?:string;location?:string;manufacturer?:string;range?:string};
export type Book={version:1;park?:string[];plannedPacks?:number;devices:Device[];gateways?:Gateway[];mode:'local'|'plan';selected:string[];includeHost:boolean;includeSeries:boolean};
export function channelsFor(c:Config):Channel[]{
 return c.channels?.map(ch=>({...ch}))??Array.from({length:18},()=>({name:'',enabled:true,gain:1}));
}
export function enabledCount(c:Config){
 return channelsFor(c).filter((p,i)=>p.enabled&&c.assets[Math.floor(i/2)]?.enabled).length;
}
const label=(x:string,max:number)=>typeof x==='string'&&!!x.trim()&&x.length<=max&&!/[\u0000-\u001f]/.test(x);
const whole=(n:number,lo:number,hi:number)=>Number.isInteger(n)&&n>=lo&&n<=hi;
export function validChannels(c:Config){
 return c.channels===undefined||Array.isArray(c.channels)&&c.channels.length===18&&c.channels.every((p,i)=>
   !!p&&typeof p.enabled==='boolean'&&(p.name===''||label(p.name,32))&&Number.isFinite(p.gain)&&p.gain>0&&p.gain<=1000&&(i!==7||p.gain===1));
}
export function mapReadings(raw:(number|null)[],cfg:Config){
 const channels=cfg.channels;
 return raw.map((n,i)=>{
   const point=channels?.[i];
   if(!cfg.assets[Math.floor(i/2)]?.enabled||!((point?.enabled)??true)||n===null)return null;
   const v=n*(point?.gain??1);
   return Number.isFinite(v)&&Math.abs(v)<2147484?v:null;
 });
}
export const freshBook=():Book=>({version:1,devices:[],mode:'local',selected:[],includeHost:false,includeSeries:false});
export const newPoint=(address=0):Point=>({id:crypto.randomUUID(),name:'有功功率',unit:'kW',enabled:true,address,fc:4,format:'int32',order:'ABCD',scale:1,offset:0});
export function newDevice(kind:number):Device{
 return {id:crypto.randomUUID(),name:'新设备',protocol:'Modbus TCP',kind,host:'',port:502,unitId:1,
   seconds:10,timeout:1500,points:[newPoint()]};
}
export const width=(p:Point)=>p.format.endsWith('16')?1:2;
const privateIPv4=(s:string)=>{
 if(typeof s!=='string'||!/^\d{1,3}(\.\d{1,3}){3}$/.test(s))return false;
 const nums=s.split('.').map(Number);
 if(nums.join('.')!==s||nums.some(n=>n>255))return false;
 return nums[0]===10||(nums[0]===172&&nums[1]!>=16&&nums[1]!<=31)||(nums[0]===192&&nums[1]===168);
};
const uuid=(v:string)=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export function connectionProblem(devs:Device[],gateways:Gateway[]=[]){
 const scope=(d:{enterpriseId?:string},key:string)=>JSON.stringify([d.enterpriseId??null,key]);
  const endpoints=new Set<string>(),ids=new Set<string>();
 if(!Array.isArray(gateways))return '网关资料格式有误';
 const codes=new Set<string>(),equipment=new Set<string>(),gatewayEndpoints=new Set<string>();
 for(const [i,g] of gateways.entries()){
   const text='网关 '+(i+1)+' · ';
   if((g.enterpriseId!==undefined&&!label(g.enterpriseId,256))||!uuid(g.id)||ids.has(g.id)||!validTag(g.code)||codes.has(scope(g,g.code))||!label(g.name,32))return text+'请核对名称和唯一网关编号';
   if(!['Modbus TCP','MQTT'].includes(g.protocol)||!privateIPv4(g.host)||!whole(g.port,1,65535))return text+'请核对协议、内网 IPv4 地址与端口';
   if([g.model,g.location].some(v=>v!==''&&!label(v,64)))return text+'请核对型号和位置';
   const target=scope(g,[g.protocol,g.host,g.port].join('/'));
   if(gatewayEndpoints.has(target))return text+'相同协议与地址的网关已存在，请关联现有网关';
   gatewayEndpoints.add(target);ids.add(g.id);codes.add(scope(g,g.code));
 }
 for(const [i,d] of devs.entries()){
   const text='设备 '+(i+1)+' · ';
   if((d.enterpriseId!==undefined&&!label(d.enterpriseId,256))||!uuid(d.id)||ids.has(d.id)||!label(d.name,32)||(!whole(d.kind,0,12)&&!outputLine(d.kind)&&!energyLine(d.kind))||!['Modbus TCP','MQTT'].includes(d.protocol))return text+'检查设备名称、编号和类型';
   ids.add(d.id);
   if(d.assetCode){if(!validTag(d.assetCode)||equipment.has(scope(d,d.assetCode)))return text+'请填写唯一的设备编码';equipment.add(scope(d,d.assetCode))}
   if([d.model,d.location,d.manufacturer,d.range].some(v=>v!==undefined&&v!==''&&!label(v,64)))return text+'请检查仪表档案';
   const g=gateways.find(g=>g.id===d.gatewayId),mqtt=d.protocol==='MQTT';
   if((d.gatewayId!==undefined||mqtt)&&(!g||g.enterpriseId!==d.enterpriseId||g.host!==d.host||g.port!==d.port||g.protocol!==d.protocol))return text+'关联的网关缺失或地址不一致';
   if(mqtt&&!validTopic(d.topic))return text+'请填不带通配符的精确订阅主题';
   if(mqtt&&!validTag(d.sn))return text+'请填设备序列号 SN';
   if(!privateIPv4(d.host))return text+'请填现场内网 IPv4 地址，如 192.168.1.40';
   if(!whole(d.port,1,65535)||!whole(d.unitId,1,247))return text+'端口为 1–65535，站号为 1–247';
   if(!validCadence(d))return text+'请核对设备采集、保存间隔';
   if(!whole(d.seconds,1,86400)||!whole(d.timeout,100,30000)||d.timeout>d.seconds*1000)return text+'超时需为 100–30000 毫秒，且不超过采集周期';
   if(outputLine(d.kind)||energyLine(d.kind)){
     if(!mqtt)return text+'工序采集设备需要关联 MQTT 网关';
     if(endpoints.has('counter/'+d.kind))return text+'该工序采集设备已建档，请在原设备配置点位';
     endpoints.add('counter/'+d.kind);
   }
   const endpoint=scope(d,mqtt?JSON.stringify([d.gatewayId,d.topic,d.sn]):[d.host,d.port,d.unitId].join('/'));
   if(endpoints.has(endpoint)&&mqtt)return text+'同一网关与主题下的序列号已存在';
   if(endpoints.has(endpoint))return text+'相同地址、端口和站号的设备已存在，请在该设备添加点位';
   endpoints.add(endpoint);
   if(!Array.isArray(d.points))return text+'点位清单异常';
   const used=new Set<string>(),pointCodes=new Set<string>();
   for(const [j,p] of d.points.entries()){
     const prefix=text+'点位 '+(j+1)+' · ';
     if(!uuid(p.id)||ids.has(p.id)||!label(p.name,32)||!label(p.unit,16)||typeof p.enabled!=='boolean')return prefix+'请核对点名、编号与单位';
     ids.add(p.id);
     if(!Number.isFinite(p.scale)||!p.scale||Math.abs(p.scale)>1e9||!Number.isFinite(p.offset)||Math.abs(p.offset)>1e12)return prefix+'请输入有效的倍率和偏移量，倍率不能为 0';
     if(!validCadence(p))return prefix+'请核对点位采集、保存间隔';
     const problem=readingProblem(d,p);if(problem)return prefix+problem;
     const code=fieldCode(p,j);
     if(!validTag(code)||pointCodes.has(code))return prefix+'参数编码无效或重复';
     pointCodes.add(code);
     if(mqtt){
       if(!p.key||!validField(p.key)||used.has(p.key))return prefix+'网关字段未填、保留或重复';
       used.add(p.key);
       continue;
     }
     if(![3,4].includes(p.fc)||!formats.includes(p.format)||!orders.includes(p.order)||(width(p)===1&&!['ABCD','BADC'].includes(p.order)))return prefix+'请核对功能码、数据类型和字节序';
     if(!whole(p.address,0,65536-width(p)))return prefix+'寄存器地址超出范围';
     for(let k=0;k<width(p);k++){
       const addr=p.fc+'/'+(p.address+k);
       if(used.has(addr))return prefix+'寄存器重叠，请检查地址或数据宽度';
       used.add(addr);
     }
   }
 }
 return '';
}
export async function readSimulationPoint(d:Device,p:Point,read:()=>Promise<number[]>,now?:number){
 const start=6+4*d.kind;
 if(!whole(d.kind,0,8)||p.fc!==4||![start,start+2].includes(p.address)||p.format!=='int32'||p.order!=='ABCD')throw Error('mapping');
 const words=await read();
 const at=(words[4]??0)*65536+(words[5]??0),age=(now??Math.floor(Date.now()/1000))-at;
 if(words.length!==42||words[0]!==0x5948||words[1]!==1||age>5||age< -1||
     words.some(w=>!whole(w,0,65535)))throw Error('stale');
 const pair=words.slice(p.address,p.address+2);
 if(pair[0]===32768&&pair[1]===0)throw Error('missing');
 return pair;
}
export function pointValueFromWords(p:Point,words:number[]){
 if(words.length!==width(p)||!words.every(w=>whole(w,0,65535)))throw Error('register');
 const raw=words.flatMap(n=>[n>>>8,n&255]);
 const bytes=Array.from(p.order.slice(0,raw.length),ch=>raw[ch.charCodeAt(0)-65]!);
 const view=new DataView(Uint8Array.from(bytes).buffer);
 const v=({int16:()=>view.getInt16(0),uint16:()=>view.getUint16(0),int32:()=>view.getInt32(0),uint32:()=>view.getUint32(0),float32:()=>view.getFloat32(0)})[p.format]();
 const result=v*p.scale+p.offset;
 if(!Number.isFinite(result))throw Error('non-finite');
 return result;
}
export function bookError(b:Book){
 if(!b||b.version!==1||!Array.isArray(b.devices)||!['local','plan'].includes(b.mode)||typeof b.includeHost!=='boolean'||typeof b.includeSeries!=='boolean'||!Array.isArray(b.selected))return '接入配置格式不正确';
 const problem=connectionProblem(b.devices,b.gateways);
 if(problem)return problem;
 if(b.park!==undefined&&(!Array.isArray(b.park)||![9,primaryCount].includes(b.park.length)||
    b.park.some((id,k)=>id!==''&&!b.devices.some(d=>d.id===id&&d.kind===k))))return '请重新选择与设备类别一致的园区数据源';
 if(new Set(b.selected).size!==b.selected.length||b.selected.some(id=>!b.devices.some(d=>d.id===id)))return '请核对所选设备';
 if(b.mode==='plan'){
  const count=selectedCount(b);
  if(!count)return '请为同步方案选择至少一个已启用点位的设备';
  if(b.plannedPacks!==undefined&&(!Number.isSafeInteger(b.plannedPacks)||!Number.isSafeInteger(b.plannedPacks*100)||b.plannedPacks<1))return '请输入有效的整包数量';
  if(b.plannedPacks!==undefined&&b.plannedPacks*100<count)return '所选包数不足，请增加包数或减少所选点位。';
 }
 return '';
}
export function readBook(){
 const s=readOwn(bookKey);
 if(!s)return freshBook();
 const b=JSON.parse(s);if(bookError(b))throw Error('invalid settings');
 if(b.park?.length===9)b.park.push(...Array(primaryCount-9).fill(''));
 return b as Book;
}
export const selectedCount=(b:Book)=>b.devices.filter(d=>b.selected.includes(d.id)).reduce((n,d)=>n+d.points.filter(p=>p.enabled).length,0);
export function estimate(points:number){
 if(!Number.isSafeInteger(points)||points<0)return {packs:null,amount:null};
 const packs=Number((BigInt(points)+99n)/100n);
 return {packs,amount:99*packs};
}
export function syncProjection(b:Book){
 if(b.mode!=='plan'||bookError(b))return null;
 return {version:1,includeHost:b.includeHost,includeSeries:b.includeSeries,devices:b.devices.filter(d=>b.selected.includes(d.id)&&d.points.some(p=>p.enabled)).map(d=>({
  id:d.id,name:d.name,kind:d.kind,protocol:d.protocol,...(b.includeHost?{host:d.host}:{}),
  port:d.port,seconds:d.seconds,timeout:d.timeout,...cadenceFields(d),
  ...(d.gatewayId?{gatewayId:d.gatewayId}:{}),
  ...(d.protocol==='MQTT'?(b.includeHost?{topic:d.topic,sn:d.sn}:{}):{unitId:d.unitId}),
  points:d.points.flatMap((p,i)=>p.enabled?[{
    ...cadenceFields(p),id:p.id,name:p.name,unit:p.unit,scale:p.scale,offset:p.offset,code:fieldCode(p,i),...(p.reading?{reading:p.reading}:{}),
    ...(d.protocol==='MQTT'?{key:p.key}:{address:p.address,fc:p.fc,format:p.format,order:p.order})
  }]:[])
 }))};
}
