/** Local, deterministic scene drafts. No formal measurement or grid approval writes. */
import {zoneFromShape} from './site-canvas-shapes.js';
import {computeLayout,validateSite,makePvArray,siteBuildingFootprint,siteZoneOutline,buildingFromShape,environmentFromShape,buildingRoof,roofHeight,roofItems,deviceSupport,planRectangle,makeBuildingProfile,worldToLocal} from './site-workbench-core.js';
import {winterRowAngle} from './site-place.js';

const rounded=n=>Math.round(n*1e6)/1e6;
const radians=n=>n*Math.PI/180;
const normalize=n=>((n%360)+360)%360;
const all=s=>[...s.buildings,...s.zones,...s.devices,...(s.environment??[])];
const fail=m=>{throw Error(m);};
const existingYaw=(item,scene)=>item.yaw??scene.buildings.find(b=>b.id===item.buildingId)?.yaw??0;
const owns=(device,zone)=>device.id.startsWith(zone.id+'-'+zone.kind+'-');
const distance=([x,z],[a,b])=>Math.hypot(x-a,z-b);
const inside=(p,points)=>{
 let within=false;
 for(let i=0,j=points.length-1;i<points.length;j=i++){
  const a=points[j],b=points[i],dx=b[0]-a[0],dz=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(dx*dx+dz*dz||1)));
  if(distance(p,[a[0]+t*dx,a[1]+t*dz])<0.001)return true;
  if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])within=!within;
 }
 return within;
};
export function boundaryWarnings(scene){
 const warnings=[];
 for(const z of scene.zones.filter(z=>z.shape&&['storage','charger'].includes(z.kind))){
  const poly=siteZoneOutline(z,scene.buildings.find(b=>b.id===z.buildingId));
  for(const d of scene.devices.filter(d=>d.generated&&d.kind===z.kind&&owns(d,z)))
   if(!inside([d.x,d.z],poly))warnings.push('「'+d.name+'」已在「'+z.name+'」边界外。已保留原设备位置，请手动移回区域。');
 }
 return warnings;
}
const distToBoundary=(p,poly)=>Math.min(...poly.map((a,i)=>{
 const b=poly[(i+1)%poly.length],dx=b[0]-a[0],dz=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(dx*dx+dz*dz||1)));
 return distance(p,[a[0]+t*dx,a[1]+t*dz]);
}));
function chooseGroundPosition(anchor,scene){
 const blockers=[...scene.buildings.map(siteBuildingFootprint),...scene.zones.filter(z=>!z.buildingId).map(z=>siteZoneOutline(z))];
 // These are draft view clearances, never regulatory or installation clearances.
 const clear=(x,z)=>Math.abs(x)<=100000&&Math.abs(z)<=100000&&
  blockers.every(poly=>!inside([x,z],poly)&&distToBoundary([x,z],poly)>=.75)&&
  scene.devices.every(d=>distance([x,z],[d.x,d.z])>=1.5);
 for(const r of [1.6,2.6,4,6,8,11,15,20,28,40,60])for(let i=0;i<16;i++){
  const a=i*Math.PI/8,x=rounded(anchor.x+Math.cos(a)*r),z=rounded(anchor.z+Math.sin(a)*r);
  if(clear(x,z))return {x,z};
 }
 return null;
}
const edgeKey=(from,to,type)=>JSON.stringify([[from,to].sort(),type]);
const hasAsset=z=>['pv','storage','charger'].includes(z.kind);

/** The building whose roof is uppermost at a point. */
export function roofAt(scene,[x,z],prefer){
 let best=null;
 for(const b of scene.buildings){
  if(b.mount)continue;
  const y=roofHeight(b,x,z);if(y===null)continue;
  if(b.id===prefer)return b;
  if(!best||y>best.y)best={b,y};
 }
 return best?.b??null;
}
/** Roof items stay on a roof: on another one when dragged there, pulled back when their own got smaller. */
export function settleRoofItems(scene,strict=false){
 const hosts=new Map(scene.buildings.map(b=>[b.id,b]));
 for(const b of scene.buildings){
  if(!b.mount)continue;
  const host=hosts.get(b.mount.host);
  if(host&&roofHeight(host,b.x,b.z)!==null)continue;
  const other=roofAt(scene,[b.x,b.z]);
  if(other){b.mount={...b.mount,host:other.id};continue;}
  if(strict||!host)fail('「'+b.name+'」要放在建筑的屋顶上。');
  const poly=siteBuildingFootprint(host),middle=poly.reduce((p,q)=>[p[0]+q[0]/poly.length,p[1]+q[1]/poly.length],[0,0]);
  for(const goal of [[host.x,host.z],middle]){
   const step=Array.from({length:21},(_,i)=>[b.x+(goal[0]-b.x)*i/20,b.z+(goal[1]-b.z)*i/20]).find(p=>roofHeight(host,...p)!==null);
   if(!step)continue;
   const dx=step[0]-b.x,dz=step[1]-b.z;
   if(b.shape)Object.assign(b,buildingFromShape(b,b.shape.kind==='circle'?{...b.shape,center:[b.shape.center[0]+dx,b.shape.center[1]+dz]}:{...b.shape,points:b.shape.points.map(p=>[p[0]+dx,p[1]+dz])}));
   else{b.x+=dx;b.z+=dz;}
   break;
  }
 }
 return scene;
}
/** A new item on a roof. One point gives the usual size, two points the size between them. */
export function makeRoofItem(scene,kind,id,from,to,prefer){
 const item=roofItems[kind];if(!item)fail('屋顶加建类型不支持。');
 const centre=to?[(from[0]+to[0])/2,(from[1]+to[1])/2]:from,host=roofAt(scene,centre,prefer);
 if(!host)fail('请点在建筑的屋顶上。还没有建筑的话，先画一栋。');
 const yaw=host.yaw??0;let [w,d,h]=item.size,[x,z]=centre,shape=null;
 if(to){
  const a=worldToLocal({x:0,z:0,yaw},...from),b=worldToLocal({x:0,z:0,yaw},...to);
  w=Math.max(.3,Math.abs(a[0]-b[0]));d=Math.max(.3,Math.abs(a[1]-b[1]));
 }else if(kind==='steel'){shape={kind:'line',closed:true,points:siteBuildingFootprint(host)};
  if(!host.shape||host.shape.kind==='box')shape=null,[x,z]=[host.x,host.z],w=host.w,d=host.d;
 }else{w=Math.min(w,host.w*.6);d=Math.min(d,host.d*.6);}
 // The frame clears whatever stands on that roof already.
 if(kind==='steel')h=Math.max(h,...scene.buildings.filter(b=>b.mount?.host===host.id&&b.mount.kind!=='steel').map(b=>b.h+.6));
 shape??={kind:'box',points:planRectangle(x,z,w,d,yaw)};
 const category=kind==='steel'?'carport':'factory',walk=kind==='stair'||kind==='room';
 const base=buildingFromShape({id,name:item.name.replace(/（.*/,''),type:kind==='steel'?'carport':'flat',h:Math.round(h*100)/100,slope:0,yaw,mount:{host:host.id,kind}},shape);
 const profile=makeBuildingProfile(category,base);
 const wall={steel:'#7d8b94',hvac:'#dfe4e6',other:'#b9c0c3',tank:'#c9d2d6'}[kind]??host.profile?.colors?.wall??'#d6dbda';
 return {...base,profile:{...profile,roof:'flat',parapet:false,ownOpenings:true,openingsInitialized:true,colors:{...profile.colors,wall},
  openings:walk?[{kind:'door',face:'south',offset:0,bottom:0,w:Math.min(1.1,base.w*.5),h:Math.min(2.1,h*.8)}]:[]}};
}

/** Ways to lay out modules, by the scene they suit. */
export const pvLayouts=Object.freeze({
 full:{name:'平铺铺满',hint:'装得最多'},walkway:{name:'平铺留通道',hint:'四周和中间留出检修通道'},
 south:{name:'朝南斜铺',hint:'平屋顶常用，前后排不互相挡光'},eastwest:{name:'东西双坡',hint:'两排背靠背，平屋顶装得多'},
 raised:{name:'架高平铺',hint:'下面能走人、能放设备'},ground:{name:'两排一组斜铺',hint:'空地常用，排间不互相挡光'},
});
export function pvLayout(key,{building,lat=32}={}){
 if(!pvLayouts[key])fail('组件排布样式无效。');
 const base={...makePvArray(),gap:.02},sloped=building&&buildingRoof(building)!=='flat'&&(building.slope??0)>0;
 if(key==='full')return makePvArray();
 if(key==='walkway')return {...base,groupRows:2,groupColumns:12,groupFlatGap:.6,edge:.5};
 // On a pitched roof the modules follow the roof.
 if(sloped)return makePvArray();
 const facing=((180-(building?.yaw??0))%360+360)%360,near=want=>{const turned=[0,90,180,270].map(a=>(facing+a)%360),off=a=>Math.abs((a-want+540)%360-180);const best=turned.sort((a,b)=>off(a)-off(b))[0];return Math.round(best*100)/100;};
 const toSouth=near(180),south=Math.abs((toSouth-180+540)%360-180)<=20?toSouth:180,sun=winterRowAngle(lat);
 if(key==='south')return {...base,mode:'tilted',rackType:'tilt',tilt:Math.round(Math.max(8,Math.min(25,Math.abs(lat)*.5))),azimuth:south,mountHeight:.3,groupRows:1,groupFlatGap:.5,groupSolarAngle:sun,edge:.5};
 if(key==='eastwest')return {...base,mode:'tilted',rackType:'tilt',tilt:10,azimuth:near(90),mountHeight:.15,layout:'dual',groupFlatGap:.5,edge:.5};
 if(key==='raised')return {...base,rackType:'raised-flat',mode:'parallel',azimuth:south,mountHeight:2.2};
 return {...base,mode:'tilted',rackType:'tilt',tilt:Math.round(Math.max(10,Math.min(40,Math.abs(lat)*.8))),azimuth:south,mountHeight:.5,groupRows:2,groupFlatGap:1,groupSolarAngle:sun};
}

/**
 * Deterministic PV geometry only. Automatic zones never change equipment,
 * electrical connections, calibration, formal capacity, or the revision.
 */
export function autoPlaceRoofPv(input,{layout,lat,only}={}){
 const original=validateSite(input),warnings=[];
 const linked=new Set(original.links.flatMap(l=>[l.from,l.to]));
 const used=new Set(all(original).map(o=>o.id)), replacements=new Map();
 const fresh=[],candidateById=new Map();
 const roofMap=new Map();
 for(const b of original.buildings)if((!b.mount||b.mount.kind==='steel')&&(!only||b.id===only))roofMap.set(b.id,{building:b,manual:[],auto:[]});
 for(const z of original.zones){
  const rec=roofMap.get(z.buildingId);if(!rec||z.kind!=='pv')continue;
  rec[z.autoRoof===true?'auto':'manual'].push(z);
 }
 if(!roofMap.size)warnings.push('还没有可识别的建筑屋顶，请先在场地中放置建筑。');
 // Temporarily reserve room for original and linked items only; unlinked
 // stale automatic zones are superseded by the new candidates.
 let capacity=500-original.zones.filter(z=>z.autoRoof!==true||linked.has(z.id)).length;
 const idFor=b=>{
  const stem='auto-pv-'+b.id.slice(0,80);
  let id=stem,n=1;while(used.has(id))id=stem+'-'+(++n);
  used.add(id);return id;
 };
 for(const {building:b,manual,auto}of roofMap.values()){
  const wired=auto.filter(z=>linked.has(z.id)),name=b.name;
  if(b.referenceEstimate===true){
   warnings.push('「'+name+'」未自动排布：参考图估算的屋顶，请先核对并确认建筑尺寸和位置。'+(manual.length?'已保留手工布置。':'')+(wired.length?'已保留原接线。':''));
   continue;
  }
  if(manual.length){
   warnings.push('「'+name+'」已有手工光伏区，未覆盖。'+(wired.length?'已有接线的自动区也保留，请检查布置范围。':''));
   continue;
  }
  if(wired.length>1){
   warnings.push('「'+name+'」有多个已经接线的自动光伏区，已保留，未自动改写。');continue;
  }
  const previous=wired[0]??auto[0];
  const isReserved=previous&&linked.has(previous.id);
  if(!isReserved&&capacity<=0){warnings.push('「'+name+'」未排布：已达到场景区域数量上限。');continue;}
  const id=previous?.id??idFor(b);
  const zone={id,name:name.slice(0,140)+' · 屋顶自动阵列',kind:'pv',autoRoof:true,buildingId:b.id,
   x:b.x,z:b.z,w:b.w,d:b.d,outline:siteBuildingFootprint(b),roofSide:'all',array:layout?pvLayout(layout,{building:b,lat}):previous?.array??makePvArray()};
  if(previous)replacements.set(id,zone);else fresh.push(zone);
  candidateById.set(id,b);
  if(!isReserved)capacity--;
 }
 const assembled=[];
 for(const z of original.zones){
  if(replacements.has(z.id))assembled.push(replacements.get(z.id));
  else if(z.autoRoof!==true||linked.has(z.id)||only&&z.buildingId!==only)assembled.push(z);
 }
 assembled.push(...fresh);
 // When an already-wired automatic zone has to be retained alongside a
 // hand-drawn one, lay out the hand-drawn zone first to give it priority.
 const priority=[...assembled.filter(z=>z.autoRoof!==true),...assembled.filter(z=>z.autoRoof===true)];
 const staged=validateSite({...original,zones:priority});
 const plan=computeLayout(staged),byZone=new Map(),zoneById=new Map(staged.zones.map(z=>[z.id,z]));
 for(const m of plan.modules)byZone.set(m.zoneId,(byZone.get(m.zoneId)||0)+1);
 const drop=new Set();let autoModules=0,roofs=0;
 for(const [id,b]of candidateById){
  const count=byZone.get(id)||0;
  if(count){roofs++;autoModules+=count;continue;}
  const limited=plan.warnings.some(w=>w.includes('区域“'+zoneById.get(id).name+'”')&&w.includes('规模过大'));
  if(original.buildings.some(o=>o.mount?.host===b.id&&o.mount.kind==='steel')){if(!linked.has(id))drop.add(id);continue;}
  warnings.push('「'+b.name+'」未排布：'+(limited?'场地排布已达到草案数量上限。':'按当前组件规格、屋顶或障碍物没有可放置的组件。')+(linked.has(id)?'已保留原接线。':''));
  if(!linked.has(id))drop.add(id);
 }
 if(autoModules)warnings.push('已预览 '+roofs+' 个屋顶、'+autoModules+' 块组件；未生成接线或假定接入点。');
 const scene=drop.size?validateSite({...staged,zones:staged.zones.filter(z=>!drop.has(z.id))}):staged;
 return {scene,warnings,stats:{modules:plan.modules.length,autoModules,roofs,skipped:roofMap.size-roofs}};
}

/** Return a validated scene candidate, with unchanged revision; caller owns undo/commit. */
export function makeProposal(input){
 const original=validateSite(input),scene=structuredClone(original);
 const eligible=scene.zones.filter(hasAsset);
 if(!eligible.length)fail('请先在顶视图圈出至少一个光伏、储能或充电布置区域。');
 const pccs=scene.devices.filter(d=>d.kind==='pcc'&&!d.generated);
 if(pccs.length!==1)fail(pccs.length?'当前有多个接入点，请只保留本次方案使用的一个接入点。':'请先在顶视图点选一个接入点；不自动猜接入位置。');
 const pcc=pccs[0],warnings=[];
 const sourceLayout=computeLayout({...scene,settings:{...scene.settings,explicitDevicePlacement:false}});
 const grouped=new Map();
 for(const item of [...sourceLayout.modules,...sourceLayout.placements]){
  if(!grouped.has(item.zoneId))grouped.set(item.zoneId,[]);
  grouped.get(item.zoneId).push(item);
 }
 if(!eligible.some(z=>grouped.get(z.id)?.length))fail('所画区域没有可放置设备，请检查尺寸、安装面与障碍，并调整区域或所选产品。');

 const stableDevices=scene.devices.filter(d=>d.generated),used=new Set(all(scene).map(d=>d.id)),active=new Set();
 // Never replace a user-specified device or an explicit branch outside this proposal.
 const manualEdges=scene.links.filter(e=>!e.generated);
 const edgeKeys=new Set(manualEdges.map(e=>edgeKey(e.from,e.to,e.type))),fresh=[];
 const link=(from,to,type)=>{
  const key=edgeKey(from,to,type);if(edgeKeys.has(key))return;
  edgeKeys.add(key);fresh.push({from,to,type,generated:true});
 };
 const generated=(stem,kind,name,anchor,direct=false)=>{
  let id=stem,n=2,device;while(used.has(id)){
   const old=stableDevices.find(d=>d.id===id&&d.kind===kind);
   if(old){device=old;break;}
   if(direct)return null;
   id=stem+'-'+n++;
  }
  if(!device){
   const p=direct?anchor:chooseGroundPosition(anchor,scene);
   if(!p)return null;
   device={id,kind,name,x:p.x,z:p.z,yaw:p.yaw??0,generated:true};scene.devices.push(device);used.add(id);
  }
  active.add(device.id);return device;
 };
 const manualByKind=(kind)=>scene.devices.filter(d=>!d.generated&&d.kind===kind);
 const unique=(kind,label)=>{const items=manualByKind(kind);if(items.length>1)fail('有多个手工'+label+'，请先只保留本次方案使用的一个，避免误接。');return items[0];};
 const panel=unique('bus','并网柜')??generated('draft-grid-panel','bus','并网柜',pcc);
 if(!panel)fail('接入点周边找不到并网柜示意位置，请预留空地或调整接入点。');
 link(panel.id,pcc.id,'ac');
 const grids=scene.devices.filter(d=>d.kind==='grid'&&!d.generated);
 if(grids.length===1)link(pcc.id,grids[0].id,'ac');
 else warnings.push(grids.length?'有多个公网边界，未代选场外接线。':'场外电网未标注：线路只画到您选的拟定接入点。');

 let completeBranches=0;
 const pvCount=eligible.filter(z=>z.kind==='pv'&&grouped.get(z.id)?.length).length;
 const storageCount=eligible.filter(z=>z.kind==='storage'&&grouped.get(z.id)?.length).length;
 const usedManual=new Set();
 for(const z of eligible){
  const items=grouped.get(z.id);if(!items?.length){warnings.push(z.name+'没有可放置项，未生成该支路。');continue;}
  if(z.kind==='pv'){
   const anchor=z.buildingId?{x:items[0].x,z:items[0].z}:z;
   const inv=(pvCount===1?unique('inverter','逆变器'):undefined)??generated(('draft-inverter-'+z.id).slice(0,92),'inverter','光伏逆变器 · '+z.name.slice(0,90),anchor);
   if(!inv){warnings.push(z.name+'周边找不到逆变器示意位置，未生成支路。');continue;}
   link(z.id,inv.id,'dc');link(inv.id,panel.id,'ac');completeBranches++;continue;
  }
  // One representative item per region by default. Prefer the previous
  // binding/manual edits, otherwise use the feasible point closest to its centre.
  const polygon=siteZoneOutline(z,scene.buildings.find(b=>b.id===z.buildingId));
  const contained=manualByKind(z.kind).filter(d=>!usedManual.has(d.id)&&inside([d.x,d.z],polygon));
  if(contained.length>1)fail(z.name+'内有多个手工设备，暂不能自动确定接线。');
  const handPlaced=contained[0];if(handPlaced)usedManual.add(handPlaced.id);
  const registered=items.map(item=>scene.devices.find(d=>d.id===item.id&&d.kind===z.kind)).filter(Boolean);
  if(registered.length>1)warnings.push(z.name+'有多个已放置设备，示意支路先连第一个，其余保留待核。');
  const item=registered[0]??[...items].sort((a,b)=>distance([a.x,a.z],[z.x,z.z])-distance([b.x,b.z],[z.x,z.z]))[0];
  const placed=handPlaced??registered[0]??generated(item.id,z.kind,z.kind==='storage'?'储能柜':'充电桩',item,true);
  if(!placed){warnings.push(z.name+'设备编号冲突，未替换原对象。');continue;}
  if(placed.generated)active.add(placed.id);
  if(z.kind==='storage'){
   const pcs=(storageCount===1?unique('pcs','PCS'):undefined)??generated(('draft-pcs-'+z.id).slice(0,92),'pcs','双向 PCS · '+z.name.slice(0,90),placed);
   if(!pcs){warnings.push(z.name+'周边找不到 PCS 示意位置，未生成该支路。');continue;}
   link(placed.id,pcs.id,'dc');link(pcs.id,panel.id,'ac');
  }else link(panel.id,placed.id,'ac');
  completeBranches++;
 }
 if(!completeBranches)fail('未能生成完整场内支路，请调整设备区与接入点周围空间。');

 const manuallyPreserved=new Set(manualEdges.flatMap(e=>[e.from,e.to]));
 scene.devices=scene.devices.filter(d=>!d.generated||active.has(d.id)||manuallyPreserved.has(d.id));
 scene.links=[...manualEdges,...fresh];scene.settings.explicitDevicePlacement=true;
 warnings.push('此处为本地规则生成的排布与线路示意，未做组串、容量选型、消防、保护或并网审核。');
 const candidate=validateSite(scene);
 return {scene:candidate,warnings};
}

function asPoint(p){return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);}
export function transformSelection(input,ids,{dx=0,dz=0,angle=0,pivot}={}){
 const scene=validateSite(input),selected=new Set(ids??[]);
 if(![dx,dz,angle].every(Number.isFinite)||pivot!==undefined&&!asPoint(pivot))fail('位移或旋转角度无效。');
 if(!selected.size||(!dx&&!dz&&!angle))return scene;
 const objects=all(scene),direct=objects.filter(x=>selected.has(x.id));
 for(const b of scene.buildings)if(b.mount&&selected.has(b.mount.host))selected.add(b.id);
 if(direct.length!==new Set(ids).size)fail('所选对象不在当前场景。');
 const carriedBuildings=new Set(scene.buildings.filter(b=>selected.has(b.id)).map(b=>b.id));
 const carriedZones=scene.zones.filter(z=>selected.has(z.id)||carriedBuildings.has(z.buildingId));
 const carriedZoneIds=new Set(carriedZones.map(z=>z.id));
 const standing=new Set(scene.devices.filter(d=>carriedBuildings.has(deviceSupport(scene,d)?.building.id)).map(d=>d.id));
 const baselineYaw=new Map(objects.map(x=>[x.id,existingYaw(x,scene)]));
 const center=pivot??[direct.reduce((n,d)=>n+d.x,0)/direct.length,direct.reduce((n,d)=>n+d.z,0)/direct.length];
 const c=Math.cos(radians(angle)),s=Math.sin(radians(angle));
 const moved=(x,z)=>[rounded(center[0]+(x-center[0])*c+(z-center[1])*s+dx),rounded(center[1]-(x-center[0])*s+(z-center[1])*c+dz)];
 const apply=d=>{
  [d.x,d.z]=moved(d.x,d.z);
  if(angle)d.yaw=rounded(normalize(baselineYaw.get(d.id)+angle));
 };
 const moveShape=v=>{
  const theta=(v.bearing??0)-radians(angle);
  return v.kind==='circle'?{...v,center:moved(...v.center),...(angle?{bearing:Math.atan2(Math.sin(theta),Math.cos(theta))}:{})}:
   {...v,points:v.points.map(p=>moved(...p))};
 };
 for(const b of scene.buildings)if(carriedBuildings.has(b.id)){apply(b);if(b.shape)Object.assign(b,buildingFromShape(b,moveShape(b.shape)));}
 for(const z of carriedZones){
  apply(z);
  if(angle&&z.array)z.array.azimuth=rounded(normalize(z.array.azimuth-angle));
  if(z.shape)Object.assign(z,zoneFromShape(z,moveShape(z.shape)));
  else if(z.outline)z.outline=z.outline.map(p=>moved(...p));
 }
 for(const g of scene.environment??[])if(selected.has(g.id)){apply(g);Object.assign(g,environmentFromShape(g,moveShape(g.shape)));}
 for(const d of scene.devices){
  if(!selected.has(d.id)&&!standing.has(d.id)&&!scene.zones.some(z=>carriedZoneIds.has(z.id)&&['storage','charger'].includes(z.kind)&&d.kind===z.kind&&owns(d,z)))continue;
  apply(d);
  if(d.kind==='pcc'||d.kind==='grid')scene.settings.pccConfirmed=false;
 }
 return validateSite(settleRoofItems(scene,true));
}
