import {roofHeight} from './site-workbench-core.js';

const TYPES=new Set(['low-profile','tilt','raised-flat','raised-tilt']);
const BASES=new Set(['concrete-piers','anchor-plate','riveted-bracket']);
const FRAME_UNDER=-.015;
const MAX_SPAN=2.45; // visual subdivision, not an engineering spacing limit
const rad=v=>(v||0)*Math.PI/180;
const zoneKey=(m)=>JSON.stringify([m.zoneId,m.buildingId??'',m.rackType,m.baseType,m.pvGroupRow??null,m.pvGroupColumn??null,m.structureScale||1,m.yaw||0,m.tilt||0,Math.round((m.x*Math.sin(rad(m.yaw))+m.z*Math.cos(rad(m.yaw)))*1000)]);
const colOf=m=>{
 const a=String(m.id??'').match(/-pv-(\d+)-(\d+)$/);return a?{row:Number(a[1]),col:Number(a[2])}:null;
};
function along(m){return m.x*Math.cos(rad(m.yaw))-m.z*Math.sin(rad(m.yaw));}
function adjacent(a,b){
 const c=colOf(a),d=colOf(b);
 if(c&&d&&(c.row!==d.row||d.col-c.col!==1))return false;
 const expected=Number.isFinite(a.gap)?a.gap:Number.isFinite(b.gap)?b.gap:.06;
 const clear=along(b)-along(a)-(a.w+b.w)/2;
 return Math.abs(a.y-b.y)<.018&&Math.abs(a.d-b.d)<.004&&clear>=-.0015&&Math.abs(expected-clear)<.015;
}
function rowGroups(modules){
 const groups=new Map();
 for(const m of modules){
  if(!TYPES.has(m.rackType)||!BASES.has(m.baseType)||typeof m.zoneId!=='string'||![m.x,m.y,m.z,m.w,m.d].every(Number.isFinite)||m.w<=0||m.d<=0)continue;
  const key=zoneKey(m);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(m);
 }
 const out=[];
 for(const rows of groups.values()){
  rows.sort((a,b)=>along(a)-along(b));
  let run=[];
  for(const m of rows){if(run.length&&!adjacent(run.at(-1),m)){out.push(run);run=[];}run.push(m);}
  if(run.length)out.push(run);
 }
 return out;
}
function across(m){return m.x*Math.sin(rad(m.yaw))+m.z*Math.cos(rad(m.yaw));}
function pierAt(T,m,top,height,yaw,scale){
 const h=height(top.x,top.z);
 if(h===null||top.y<=h+.002)return null;
 const bottom=new T.Vector3(top.x,h,top.z),delta=.025;
 const right=height(top.x+delta,top.z),forward=height(top.x,top.z+delta);
 const up=new T.Vector3(right===null?0:(h-right)/delta,1,forward===null?0:(h-forward)/delta).normalize();
 const baseRotation=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),up).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),yaw));
 const desired=m.baseType==='concrete-piers'?.17:m.baseType==='riveted-bracket'?.08:.015;
 const baseHeight=Math.min(desired*scale,Math.max(.002,(top.y-h)*.48));
 return {top,bottom,up,baseHeight,baseRotation};
}
function addBrace(plan,a,b){
 if(!a||!b||a.top.y-a.bottom.y<.18||b.top.y-b.bottom.y<.18)return;
 plan.braces.push([a.bottom.clone().lerp(a.top,.24),b.bottom.clone().lerp(b.top,.84)]);
}
// Only merge consecutive rows with the same span and plane; neither the new
// crossbeams nor post grid may bridge a ridge, walkway or cut-out.
function layerBlocks(rows){
 const bySpan=new Map(),legacy=[];
 for(const row of rows){
  const m=row[0],end=row.at(-1);
  if(!m.rackRows&&!m.rackColumns){legacy.push(row);continue;}
  const key=JSON.stringify([m.zoneId,m.buildingId??'',m.rackType,m.baseType,m.yaw||0,m.tilt||0,m.w,m.d,m.gap??.03,m.rackRows,m.rackColumns,m.pvGroupRow??null,m.pvGroupColumn??null,
   Math.round(along(m)*1000),Math.round(along(end)*1000)]);
  if(!bySpan.has(key))bySpan.set(key,[]);
  bySpan.get(key).push(row);
 }
 const adjusted=[];
 for(const rows of bySpan.values()){
  rows.sort((a,b)=>across(a[0])-across(b[0]));
  let block=[];
  for(const row of rows){
   const m=row[0],previous=block.at(-1)?.[0];
   if(previous){
    const dz=across(m)-across(previous),tilt=rad(m.tilt),expected=(m.pvGroupRow!==undefined?(m.d+(m.gap??.03))*Math.cos(tilt):m.d*Math.cos(tilt)+(m.gap??.03));
    if(Math.abs(dz-expected)>.016||Math.abs(m.y-previous.y+dz*Math.tan(tilt))>.012){adjusted.push(block);block=[];}
   }
   block.push(row);
  }
  if(block.length)adjusted.push(block);
 }
 return {adjusted,legacy};
}
function distributed(a,b,count){
 return Array.from({length:count},(_,i)=>a.clone().lerp(b,count===1?.5:i/(count-1)));
}
function spanCount(requested,len,automatic){
 // Sub-metre fragments must not host dozens of overlapping visual posts;
 // this is solely a graphics density limit, not a structural constraint.
 return requested?Math.min(requested,1+Math.floor((len+1e-6)/.35)):automatic;
}
function planManualRack(T,block,host){
 const first=block[0],m=first[0],tail=block.at(-1),last=tail[0],scale=m.structureScale||1,yaw=rad(m.yaw);
 const rotation=new T.Quaternion().setFromEuler(new T.Euler(rad(m.tilt),yaw,0,'YXZ'));
 const normal=new T.Vector3(0,1,0).applyQuaternion(rotation);
 const height=(x,z)=>host?roofHeight(host,x,z):0;
 const at=(p,x,z)=>new T.Vector3(x,FRAME_UNDER,z).applyQuaternion(rotation).add(new T.Vector3(p.x,p.y,p.z));
 const side=m.d*.28;
 const corner=[at(m,-m.w/2,-side),at(first.at(-1),first.at(-1).w/2,-side),
               at(last,-last.w/2,side),at(tail.at(-1),tail.at(-1).w/2,side)];
 const width=corner[0].distanceTo(corner[1]),depth=corner[0].distanceTo(corner[2]);
 const inset=Math.min(.1,width*.1)/width;
 const cols=spanCount(m.rackColumns,width*(1-2*inset),Math.min(1025,Math.max(2,1+Math.ceil(width/MAX_SPAN))));
 const front=distributed(corner[0].clone().lerp(corner[1],inset),corner[0].clone().lerp(corner[1],1-inset),cols);
 const back=distributed(corner[2].clone().lerp(corner[3],inset),corner[2].clone().lerp(corner[3],1-inset),cols);
 const dc=m.rackRows?spanCount(m.rackRows,depth,2):block.length*2;
 const firstColContacts=front.map((f,i)=>m.rackRows?distributed(f,back[i],dc):
  block.flatMap(row=>[-side,side].map(z=>at(row[0],-m.w/2+width*(cols===1?.5:inset+(1-2*inset)*i/(cols-1)),z))));
 let clearance=Infinity;
 for(const column of firstColContacts)for(const p of column){const h=height(p.x,p.z);if(h!==null)clearance=Math.min(clearance,p.y-h);}
 if(clearance<=.005||!Number.isFinite(clearance))return null;
 const railHeight=Math.min(.043*scale,clearance*.26),beamHeight=Math.min(.07*scale,clearance*.26);
 const plan={zoneId:m.zoneId,moduleIds:block.flatMap(row=>row.map(p=>p.id)),rackType:m.rackType,baseType:m.baseType,rotation,scale,rails:[],crossbeams:[],supports:[],braces:[]};
 const member=(a,b,offset,t,w)=>({contact:[a,b],thickness:t,width:w,centres:[a,b].map(p=>p.clone().addScaledVector(normal,-(offset+t*.5)))});
 const columns=[];
 for(const points of firstColContacts){
  const piers=points.map(p=>pierAt(T,m,p.clone().addScaledVector(normal,-railHeight-beamHeight),height,yaw,scale));
  columns.push(piers);
  plan.supports.push(...piers.filter(Boolean));
 }
 if(!plan.supports.length)return null;
 for(const row of block)for(const z of [-side,side]){
  const p=row[0],q=row.at(-1);
  plan.rails.push(member(at(p,-p.w/2,z),at(q,q.w/2,z),0,railHeight,.056*scale));
 }
 for(let i=0;i<cols;i++)if(columns[i].some(Boolean))
  plan.crossbeams.push(member(front[i],back[i],railHeight,beamHeight,.073*scale));
 if(m.rackType.startsWith('raised')){
  for(const column of columns)for(let j=1;j<column.length;j++)addBrace(plan,column[j-1],column[j]);
  for(let i=1;i<columns.length;i++)for(const j of new Set([0,columns[i].length-1]))addBrace(plan,columns[i-1][j],columns[i][j]);
 }
 return plan;
}
/** Conceptual coordinates from rendered underside and actual supporting surface; no load checks. */
export function planSitePvRacks(T,scene={},modules=[]){
 const hosts=new Map((scene.buildings??[]).map(b=>[b.id,b])),out=[];
 const {legacy,adjusted}=layerBlocks(rowGroups(modules));
 for(const block of adjusted){
  const m=block[0][0],host=hosts.get(m.buildingId);
  if(m.buildingId!=null&&!host)continue;
  const plan=planManualRack(T,block,host);
  if(plan)out.push(plan);else legacy.push(...block);
 }
 for(const row of legacy){
  const m=row[0],host=hosts.get(m.buildingId);
  if(m.buildingId!==undefined&&m.buildingId!==null&&!host)continue; // never foot a roof array on the ground by accident
  const scale=Math.min(1.4,Math.max(.7,Number(m.structureScale)||1)),yaw=rad(m.yaw),tilt=rad(m.tilt);
  const rotation=new T.Quaternion().setFromEuler(new T.Euler(tilt,yaw,0,'YXZ'));
  const normal=new T.Vector3(0,1,0).applyQuaternion(rotation);
  const at=(piece,x,z)=>new T.Vector3(x,FRAME_UNDER,z).applyQuaternion(rotation).add(new T.Vector3(piece.x,piece.y,piece.z));
  const height=(x,z)=>host?roofHeight(host,x,z):0;
  const plan={zoneId:m.zoneId,moduleIds:row.map(p=>p.id),rackType:m.rackType,baseType:m.baseType,scale,rotation,rails:[],supports:[],braces:[]};
  const railZ=m.d*.28,last=row.at(-1),nets=[];
  for(const z of [-railZ,railZ]){
   const begin=at(m,-m.w/2,z),end=at(last,last.w/2,z);
   const len=begin.distanceTo(end),steps=Math.min(1024,Math.max(1,Math.ceil(len/MAX_SPAN))),positions=[];
   for(let i=0;i<=steps;i++)positions.push(begin.clone().lerp(end,(.09+Math.max(0,len-.18)*i/steps)/Math.max(len,.18)));
   const gaps=positions.map(p=>{const v=height(p.x,p.z);return v===null?Infinity:p.y-v;});
   const clearance=Math.min(...gaps),thickness=Math.min(.043*scale,clearance*.36);
   if(clearance<=.003||thickness<=.001)continue;
   const datum=normal.clone().multiplyScalar(thickness);
   const rail={contact:[begin,end],thickness,width:.056*scale,centres:[begin.clone().addScaledVector(datum,-.5),end.clone().addScaledVector(datum,-.5)]};
   const net=[];
   for(const p of positions){
    const support=pierAt(T,m,p.clone().sub(datum),height,yaw,scale);
    if(support)plan.supports.push(support);
    net.push(support);
   }
   if(net.some(Boolean)){plan.rails.push(rail);nets.push(net);}
  }
  if(m.rackType.startsWith('raised')){
   for(const net of nets)for(let i=0;i<net.length-1;i++)addBrace(plan,i%2?net[i+1]:net[i],i%2?net[i]:net[i+1]);
   if(nets.length===2){addBrace(plan,nets[0][0],nets[1][0]);addBrace(plan,nets[1].at(-1),nets[0].at(-1));}
  }
  if(plan.rails.length)out.push(plan);
 }
 return out;
}
export function addSitePvRacks(T,root,scene,modules,geo){
 const plan=planSitePvRacks(T,scene,modules);
 if(!plan.length)return;
 const mats={
  steel:new T.MeshStandardMaterial({color:0x657983,metalness:.52,roughness:.5}),
  shade:new T.MeshStandardMaterial({color:0x414f57,metalness:.44,roughness:.55}),
  concrete:new T.MeshStandardMaterial({color:0xaab2ac,metalness:.02,roughness:.91})
 };
 const zones=new Map(),y=new T.Vector3(0,1,0),x=new T.Vector3(1,0,0),blend=(a,b)=>a.clone().lerp(b,.5);
 for(const row of plan){
  const {zoneId,scale,baseType}=row;
  if(!zones.has(zoneId))zones.set(zoneId,new Map());
  const groups=zones.get(zoneId);
  const instance=(material,role,p,q,s)=>{
   if(!groups.has(material))groups.set(material,{parts:[],roles:new Set()});
   const pack=groups.get(material);pack.roles.add(role);pack.parts.push(new T.Matrix4().compose(p,q,new T.Vector3(...s)));
  };
  for(const [role,list,axis] of [['rail',row.rails,x],['crossbeam',row.crossbeams??[],new T.Vector3(0,0,1)]])for(const rail of list){
   const [a,b]=rail.centres,delta=b.clone().sub(a),len=delta.length();
   if(len<.01)continue;
   // Preserve the tilt around the longitudinal axis while following a non-level row.
   const q=new T.Quaternion().setFromUnitVectors(axis.clone().applyQuaternion(row.rotation),delta.normalize()).multiply(row.rotation);
   instance('steel',role,blend(a,b),q,role==='rail'?[len,rail.thickness,rail.width]:[rail.width,rail.thickness,len]);
  }
  for(const s of row.supports){
   const legBase=s.bottom.clone().addScaledVector(s.up,s.baseHeight),delta=s.top.clone().sub(legBase),distance=delta.length();
   if(s.top.y>legBase.y+.001)instance('steel','post',blend(legBase,s.top),new T.Quaternion().setFromUnitVectors(y,delta.normalize()),[.045*scale,distance,.045*scale]);
   const seat=(role,h,w,d,material,delta=0)=>{
    const p=s.bottom.clone().addScaledVector(s.up,h/2+delta);
    instance(material,role,p,s.baseRotation,[w*scale,h,d*scale]);
   };
   if(baseType==='concrete-piers'){
    seat(baseType,s.baseHeight*.87,.28,.32,'concrete');
    seat('座板',s.baseHeight*.13,.15,.15,'shade',s.baseHeight*.87);
   }else if(baseType==='riveted-bracket'){
    seat(baseType,s.baseHeight*.27,.18,.16,'shade');
    seat('铆接托架',s.baseHeight*.73,.11,.11,'steel',s.baseHeight*.27);
   }else seat(baseType,s.baseHeight,.23,.21,'shade');
  }
  for(const [a,b]of row.braces){
   const delta=b.clone().sub(a),len=delta.length();
   if(len>.04)instance('shade','brace',blend(a,b),new T.Quaternion().setFromUnitVectors(y,delta.normalize()),[.031*scale,len,.031*scale]);
  }
 }
 const used=new Set();
 for(const [zoneId,batches] of zones){
  const group=new T.Group();group.name='rack:'+zoneId;group.userData={zoneId,role:'pv-rack',engineeringVerified:false};
  for(const [material,{parts,roles}]of batches){
   const m=new T.InstancedMesh(geo,mats[material],parts.length);
   used.add(material);m.name='阵列支架 · '+({steel:'导轨立柱',shade:'基础五金与斜撑',concrete:'混凝土墩'}[material]);
   m.castShadow=true;m.receiveShadow=true;m.userData={zoneId,role:'pv-rack-part',roles:[...roles],engineeringVerified:false};
   parts.forEach((matrix,i)=>m.setMatrixAt(i,matrix));m.instanceMatrix.needsUpdate=true;group.add(m);
  }
  root.add(group);
 }
 for(const [k,m]of Object.entries(mats))if(!used.has(k))m.dispose();
}
