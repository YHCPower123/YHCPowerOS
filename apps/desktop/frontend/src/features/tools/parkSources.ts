import {lines,outputLine,type Counter} from './outputLines';
import {pointsOf,type Routing} from './production';
import {energyLine,energyLines} from './processMeters';
import {primaryCount,utilityMeters} from './utilityMeters';
import {newDevice,newPoint,type Book,type Device} from './deviceAccess';
import {devices,type Config} from './energyLab';
import {bindGateway,newGateway} from './gatewayMap';
import {virtualFields,virtualSN,virtualTopic,type PointState} from './mappedFeeds';

export function station(k:number){
 const base=devices[k],m=utilityMeters[k-9];
 if(base)return {label:base[0],name:base[1],tags:([0,1] as const).map(j=>[base[j?3:2],base[j?5:4]] as const)};
 if(!m)throw Error('设备类别不匹配');
 return m;
}

export function assignSource(book:Book,kind:number,id:string,seconds:number){
 const d=book.devices.find(d=>d.id===id&&d.kind===kind);
 if(kind<0||kind>=primaryCount||!Number.isInteger(kind)||(!d&&id))throw Error('设备类别不匹配');
 book.park??=Array<string>(primaryCount).fill('');
 book.park[kind]=id;
 if(d){d.seconds=seconds;d.timeout=Math.min(d.timeout,seconds*1000)}
}

// Populate an editable local lab, never replace a field record or enable cloud sharing.
// Only the original lab identity and previously provisioned virtual stations are reused.
function labGateway(book:Book){
 let gw=book.gateways?.find(g=>g.protocol==='MQTT'&&book.devices.some(d=>
   d.gatewayId===g.id&&d.assetCode==='LAB-METER-01'&&d.topic===virtualTopic(0)&&d.sn===virtualSN(0)));
 gw??=book.gateways?.find(g=>g.protocol==='MQTT'&&g.code==='PARK-LAB'&&['园区电表','园区仿真'].includes(g.model??''));
 if(!gw){
   book.gateways??=[];
   gw=newGateway(book.gateways.length+1);
   Object.assign(gw,{name:'园区采集网关',code:'PARK-LAB',protocol:'MQTT',model:'园区电表',host:'192.168.253.250',port:1883});
   book.gateways.push(gw);
 }
 return gw;
}
export function installPark(book:Book,seconds:number){
 const gw=labGateway(book);
 for(let k=0;k<primaryCount;k++){
   const model=station(k), mqtt=k>=9||k%2===0, code='PARK-SIM-'+(k+1);
   const prev=book.devices.find(d=>d.id===book.park?.[k]&&d.kind===k);
   if(prev)continue;
   let d=book.devices.find(d=>d.kind===k&&((d.assetCode===code&&['园区电表','园区仿真'].includes(d.model??''))||
      (k===0&&d.assetCode==='LAB-METER-01'&&d.protocol==='MQTT'&&d.sn===virtualSN(0)&&
       d.topic===virtualTopic(0)&&d.points.some(p=>p.key==='power')&&d.points.some(p=>p.key==='total'))));
   if(!d){
     d=newDevice(k);
     d.name=model.name; d.assetCode=code;d.model='园区电表';
     d.host='192.168.253.'+(k+1);d.unitId=61;
     if(mqtt){bindGateway(d,gw);d.sn=virtualSN(k);d.topic=virtualTopic(k)}
     d.points=model.tags.map(([name,unit],j)=>({
       ...newPoint(6+4*k+2*j),name,unit,
       ...(mqtt?{key:virtualFields(k)[j]!}:{scale:.001})
     }));
     book.devices.push(d);
   }
   assignSource(book,k,d.id,seconds);
 }
}

export function roleFor(d:Pick<Device,'protocol'|'kind'>,p:{key?:string|undefined;address?:number;unit:string}){
 const k=d.kind;
 if(k>=primaryCount||k<0||!Number.isInteger(k)||(k>=9&&d.protocol!=='MQTT'))return -1;
 return station(k).tags.findIndex((tag,j)=>(d.protocol==='MQTT'?p.key===virtualFields(k)[j]:p.address===6+4*k+2*j)
   &&p.unit===tag[1]);
}
export function projectedConfig(cfg:Config,state:PointState):Config{
 if(!state.devices.some(d=>d.parkSource!==undefined))return cfg;
 const channels:NonNullable<Config['channels']>=[];
 const assets=cfg.assets.map((a,i)=>{
   const d=state.devices.find(d=>d.kind===i&&d.parkSource);
   for(const j of [0,1]){
     const p=d?.points.find(p=>roleFor(d,p)===j);
     channels.push({gain:1,name:p?.name??'',enabled:!!p});
   }
   return {...a,id:d?.id.slice(0,8)??'—',name:d?.name??'未指定设备',enabled:!!d};
 });
 return {...cfg,assets,channels};
}

export function outputOptions(book:Book){
 return book.devices.flatMap(d=>{
  const line=outputLine(d.kind);
  if(!line||d.protocol!=='MQTT'||d.topic!==virtualTopic(d.kind)||d.sn!==virtualSN(d.kind))return [];
  return d.points.flatMap(p=>{
   if(!p.enabled||!p.key||!line.fields.includes(p.key)||p.scale<=0)return [];
   const ref:Counter={device:d.id,id:p.id,kind:d.kind,field:p.key,unit:p.unit};
   return [{ref,label:d.name+' / '+p.name+' · '+p.key+' ('+p.unit+')'}];
  });
 });
}

// Only an explicit sample action provisions the local counters. Never overwrite
// an existing device, change the user's cloud scope, or infer a custom binding.
export function installCounters(book:Book,r:Routing,seconds:number){
 if(!book.park)return;
 const gw=labGateway(book);
 for(const line of lines){
  if(book.devices.some(d=>d.kind===line.kind))continue;
  const d=newDevice(line.kind);
  bindGateway(d,gw);
  Object.assign(d,{assetCode:'LAB-OUTPUT-'+line.kind,name:line.name,model:'产量计数',
    sn:virtualSN(line.kind),topic:virtualTopic(line.kind),seconds,timeout:Math.min(d.timeout,seconds*1000)});
  d.points=line.fields.map((field,i)=>({...newPoint(),key:field,code:'Q-'+field.slice(1),
    name:line.labels[i]+'合格量',scale:line.gain,unit:line.unit}));
  book.devices.push(d);
 }
 const options=outputOptions(book);
 for(const plant of r.plants)for(const product of plant.products)for(const stage of product.stages){
  if(stage.counter!==undefined)continue;
  const option=options.find(({ref})=>ref.unit===product.unit&&stage.meter==='Q-'+ref.field.slice(1));
  if(option)stage.counter=option.ref;
 }
}

export function energyOptions(book:Book){
 return book.devices.flatMap(d=>{
  const line=energyLine(d.kind);
  if(!line||d.protocol!=='MQTT'||d.topic!==virtualTopic(d.kind)||d.sn!==virtualSN(d.kind))return [];
  return d.points.flatMap(p=>{
   const tag=line.tags.find(t=>p.key===t.field&&t.unit===p.unit);
   if(!tag||!p.enabled||p.scale<=0)return [];
   const ref:Counter={device:d.id,id:p.id,kind:d.kind,field:tag.field,unit:p.unit};
   return [{ref,tag,label:d.name+' / '+p.name+' · '+tag.field+' ('+p.unit+')'}];
  });
 });
}

export function installEnergyMeters(book:Book,r:Routing,seconds:number){
 if(!book.park)return;
 const gw=labGateway(book);
 for(const line of energyLines){
  if(book.devices.some(d=>d.kind===line.kind))continue;
  const d=newDevice(line.kind);
  bindGateway(d,gw);
  Object.assign(d,{assetCode:'LAB-BRANCH-'+line.kind,name:line.name,model:'工序分表',
    sn:virtualSN(line.kind),topic:virtualTopic(line.kind),seconds,timeout:Math.min(d.timeout,seconds*1000)});
  d.points=line.tags.map(t=>({...newPoint(),key:t.field,code:t.field.toUpperCase(),
    name:t.label,scale:t.gain,unit:t.unit}));
  book.devices.push(d);
 }
 // Only map the unmodified sample the first time. Operator choices win.
 const plant=r.plants[r.active]!;
 if(plant.allocation||plant.name!=='智造一厂'||plant.products.map(p=>p.name).join('/')!=='精密壳体/密封组件')return;
 const points=pointsOf(plant);
 if(points.some(p=>p.source!=='branch')||points.map(p=>p.code).join('/')!=='E-101/A-101/E-102/G-103/E-103/E-201/S-202')return;
 const options=energyOptions(book);
 plant.allocation={};
 for(const p of points){
  const match=options.find(o=>o.tag.example===p.code&&o.tag.medium===p.kind);
  if(match){p.source='direct';p.meter=match.ref}
 }
}
