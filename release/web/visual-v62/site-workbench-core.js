/** Portable site draft core. No external state, automatic topology binding,
 * measurement writeback, structural design or electrical routing is performed.
 * Coordinates use metres only after user confirmation. Angles follow THREE's
 * Y-up rotation: positive yaw turns local +Z toward world +X. */
import {normalizeShape,shapeOutline,zoneFromShape} from './site-canvas-shapes.js';
import {usualDevices} from './site-usual-devices.js';
import {buildingRoof,normalizeBuildingProfile,typeForProfile,defaultBuildingOpenings} from './site-building-profile.js';
export {buildingRoof,makeBuildingProfile,updateBuildingProfile} from './site-building-profile.js';
const EPS=1e-7,MAX_ITEMS=25000,MAX_CANDIDATES=100000;
/** What can stand on a roof. Sizes in metres: length, width, height. */
export const roofItems=Object.freeze({
 stair:{name:'楼梯间（炮楼）',size:[4,6,3]},room:{name:'设备机房',size:[6,5,3.2]},steel:{name:'钢结构棚架',size:[12,8,2.8]},
 hvac:{name:'空调机组',size:[2.2,1.6,1.8]},cooler:{name:'冷却塔',size:[3,3,3.4]},tank:{name:'水箱',size:[3,3,2.6]},
 skylight:{name:'采光天窗',size:[6,1.5,.5]},other:{name:'其他障碍',size:[2,2,1.5]},
});
const buildingTypes=new Set(['flat','gable','shed','office','carport','freeform']),zoneKinds=new Set(['pv','storage','charger','obstacle','walkway']),deviceKinds=new Set(['pcs','inverter','pcc','grid','bus','charger','storage','diesel','auxiliary','charging','terminal','wind']),environmentKinds=new Set(['grass','hedge','tree','road']);
const rad=n=>n*Math.PI/180,round=n=>Math.round(n*1e6)/1e6;
const fail=m=>{throw Error(m);};
const record=(v,label)=>{if(!v||typeof v!=='object'||Array.isArray(v))fail(label+'必须是对象');return v;};
const text=(v,label,max=160,empty=false)=>{if(typeof v!=='string'||(!empty&&!v.trim())||v.length>max)fail(label+'无效');return v;};
const id=(v,label)=>{text(v,label,100);if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(v))fail(label+'格式无效');return v;};
const number=(v,label,min=-100000,max=100000)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(label+'必须是范围内的有限数');return v;};
const positive=(v,label,max=10000)=>{number(v,label,0,max);if(v<=0)fail(label+'必须大于零');return v;};
const list=(v,label,max=500)=>{if(!Array.isArray(v)||v.length>max)fail(label+'无效或过多');return v;};
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const onSegment=(p,a,b)=>Math.abs(cross(a,b,p))<EPS&&p[0]>=Math.min(a[0],b[0])-EPS&&p[0]<=Math.max(a[0],b[0])+EPS&&p[1]>=Math.min(a[1],b[1])-EPS&&p[1]<=Math.max(a[1],b[1])+EPS;
const area=p=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1];},0))/2;
function segmentCross(a,b,c,d){const u=[b[0]-a[0],b[1]-a[1]],v=[d[0]-c[0],d[1]-c[1]],den=u[0]*v[1]-u[1]*v[0];if(Math.abs(den)<EPS)return null;const q=[c[0]-a[0],c[1]-a[1]],t=(q[0]*v[1]-q[1]*v[0])/den,s=(q[0]*u[1]-q[1]*u[0])/den;return t>=-EPS&&t<=1+EPS&&s>=-EPS&&s<=1+EPS?{point:[a[0]+t*u[0],a[1]+t*u[1]],proper:t>EPS&&t<1-EPS&&s>EPS&&s<1-EPS}:null;}
function location(point,poly){let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[j],b=poly[i];if(onSegment(point,a,b))return 0;if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside?1:-1;}
function contains(outer,inner){
 if(inner.some(p=>location(p,outer)<0))return false;
 for(let i=0;i<inner.length;i++){
  const a=inner[i],b=inner[(i+1)%inner.length],dx=b[0]-a[0],dz=b[1]-a[1],d2=dx*dx+dz*dz;
  const at=t=>[a[0]+t*dx,a[1]+t*dz];
  if(location(at(.5),outer)<0)return false;
  if(!d2)continue;
  let contacts=null;
  for(let j=0;j<outer.length;j++){
   const c=outer[j],d=outer[(j+1)%outer.length],hit=segmentCross(a,b,c,d);
   if(hit?.proper)return false;
   // A crossing at a polygon vertex is not a proper intersection.
   // Include vertices and collinear boundary end points before probing edge spans.
   const point=hit?.point??(onSegment(c,a,b)?c:null);
   if(point){
    const t=((point[0]-a[0])*dx+(point[1]-a[1])*dz)/d2;
    if(t>EPS&&t<1-EPS)(contacts??=[]).push(t);
   }
  }
  if(contacts){
   contacts.sort((a,b)=>a-b);let previous=0;
   for(const end of [...contacts,1]){
    if(end-previous>EPS&&location(at((previous+end)/2),outer)<0)return false;
    previous=end;
   }
  }
 }
 return true;
}
function overlaps(a,b){const samples=p=>[...p,...p.map((v,i)=>[(v[0]+p[(i+1)%p.length][0])/2,(v[1]+p[(i+1)%p.length][1])/2]),p.reduce((s,v)=>[s[0]+v[0]/p.length,s[1]+v[1]/p.length],[0,0])];if(samples(a).some(p=>location(p,a)>=0&&location(p,b)>0)||samples(b).some(p=>location(p,b)>=0&&location(p,a)>0))return true;for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)if(segmentCross(a[i],a[(i+1)%a.length],b[j],b[(j+1)%b.length])?.proper)return true;return false;}
function localToWorld(b,x,z){const c=Math.cos(rad(b.yaw??0)),s=Math.sin(rad(b.yaw??0));return [b.x+x*c+z*s,b.z-x*s+z*c];}
function worldToLocal(b,x,z){const c=Math.cos(rad(b.yaw??0)),s=Math.sin(rad(b.yaw??0)),dx=x-b.x,dz=z-b.z;return [dx*c-dz*s,dx*s+dz*c];}
const rectangle=(x,z,w,d,yaw=0)=>[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]].map(([a,b])=>localToWorld({x,z,yaw},a,b));
const localOutline=b=>b.shape||b.type==='freeform'?b.outline:[[-b.w/2,-b.d/2],[b.w/2,-b.d/2],[b.w/2,b.d/2],[-b.w/2,b.d/2]];
const footprint=b=>localOutline(b).map(([x,z])=>localToWorld(b,x,z));
export const siteBuildingFootprint=footprint;
/** Plan helpers for the editor, the checks and the shade study. */
export {overlaps as polygonsOverlap,contains as polygonContains,rectangle as planRectangle,localToWorld,worldToLocal,area as polygonArea};
export const pointInPolygon=(p,poly)=>location(p,poly)>=0;
/** The area two outlines share, in square metres. */
export const sharedArea=(a,b)=>usableArea([[a,b]],[]);
const ridgeHeight=b=>(b.base??0)+b.h+(buildingRoof(b)==='flat'?0:Math.tan(rad(slope(b)))*(buildingRoof(b)==='shed'?b.d:b.d/2));
export const buildingTop=ridgeHeight;
/** Where a roof item rests: on the highest roof point under it, with the gap below closed. */
export function roofRest(item,host){
 const poly=footprint(item),points=[[item.x,item.z],...poly,...poly.map((p,i)=>[(p[0]+poly[(i+1)%poly.length][0])/2,(p[1]+poly[(i+1)%poly.length][1])/2])];
 const heights=points.map(p=>roofHeight(host,...p)).filter(y=>y!==null);
 if(!heights.length)return null;
 const across=poly.map(p=>worldToLocal(host,...p)[1]);
 if(buildingRoof(host)==='gable'&&Math.min(...across)<0&&Math.max(...across)>0)heights.push(ridgeHeight(host));
 const base=Math.max(...heights);return {base:round(base),drop:round(base-Math.min(...heights))};
}
/** Plan size and height of a device, in metres: width, height, depth. */
export const deviceSize=d=>d.visual?d.visual.sizeMm.map(n=>n/1000):d.kind==='pcc'?[.62,.8,.62]:usualDevices[d.kind]?.size??[1,1.4,1];
export const deviceFootprint=d=>{const [w,,depth]=deviceSize(d);return rectangle(d.x,d.z,w,depth,d.yaw??0);};
/** The roof a device stands on. Nothing when it stands on the ground or inside a building. */
export function deviceSupport(scene,d){
 if(d.indoor)return null;
 let best=null;
 for(const b of scene.buildings){
  if(b.mount?!['stair','room'].includes(b.mount.kind):(b.profile?.category??b.type)==='carport')continue;
  const y=roofHeight(b,d.x,d.z);
  if(y!==null&&(!best||y>best.y))best={building:b,y};
 }
 return best;
}
export function siteZoneOutline(z,b){return z.outline??rectangle(z.x,z.z,z.w,z.d,z.yaw??b?.yaw??0);}
export function makePvArray(){return {gap:.03,tilt:0,azimuth:180,orientation:'portrait',mode:'auto',mountHeight:.12,rackType:'auto',baseType:'auto',structureScale:1,rackColumns:0,rackRows:0,groupRows:0,groupColumns:0,groupFlatGap:.3,groupSolarAngle:30};}
export function normalizePvArray(value){
 const p={...makePvArray(),...record(value,'光伏阵列参数')};
 if(!['portrait','landscape'].includes(p.orientation))fail('组件横竖方向无效。');
 if(!['auto','parallel','tilted'].includes(p.mode))fail('支架铺设方式无效。');
 if(!['auto','low-profile','tilt','raised-flat','raised-tilt'].includes(p.rackType))fail('支架类型无效。');
 if(!['auto','concrete-piers','anchor-plate','riveted-bracket'].includes(p.baseType))fail('基础类型无效。');
 const rackColumns=number(p.rackColumns,'支架横向列数',0,64),rackRows=number(p.rackRows,'支架纵向排数',0,32);
 if(!Number.isInteger(rackColumns)||!Number.isInteger(rackRows))fail('支架横向列数和纵向排数必须为整数。');
 const groupRows=number(p.groupRows,'每组组件排数',0,4),groupColumns=number(p.groupColumns,'每组组件列数',0,250);
 if(!Number.isInteger(groupRows)||!Number.isInteger(groupColumns))fail('组件分组排数和列数必须为整数。');
 const groupFlatGap=number(p.groupFlatGap,'桥架预留宽度',.30,5),groupSolarAngle=number(p.groupSolarAngle,'参考太阳高度角',5,85);
 const azimuth=number(p.azimuth,'组件方位角',0,360)%360;
 return {gap:number(p.gap,'组件净间距',0,5),tilt:number(p.tilt,'组件倾角',0,60),azimuth,orientation:p.orientation,
  mode:p.mode,mountHeight:number(p.mountHeight,'支架净高',0,20),rackType:p.rackType,baseType:p.baseType,structureScale:number(p.structureScale,'支架尺寸比例',.7,1.4),rackColumns,rackRows,groupRows,groupColumns,groupFlatGap,groupSolarAngle,...arrayExtras(p)};
}
// Only written when used, so older designs stay as they were.
function arrayExtras(p){
 const out={};
 if(p.layout!==undefined&&!['single','dual'].includes(p.layout))fail('组件排布样式无效。');
 if(p.align!==undefined&&!['auto','center'].includes(p.align))fail('组件对齐方式无效。');
 if(p.layout==='dual')out.layout='dual';
 if(p.align==='center')out.align='center';
 if(p.edge!==undefined&&number(p.edge,'离边距离',0,10)>0)out.edge=p.edge;
 if(p.skips!==undefined){
  const skips=[...new Set(list(p.skips,'去掉的组件',MAX_ITEMS))];
  if(!skips.every(k=>typeof k==='string'&&/^\d{1,5}-\d{1,5}$/.test(k)))fail('去掉的组件记录无效。');
  if(skips.length)out.skips=skips;
 }
 return out;
}
function validateZoneOutline(value){
 let p=list(value,'区域轮廓',64).map(v=>{if(!Array.isArray(v)||v.length!==2)fail('区域轮廓点无效');return [number(v[0],'轮廓X'),number(v[1],'轮廓Z')];});
 if(p.length>3&&Math.hypot(p[0][0]-p.at(-1)[0],p[0][1]-p.at(-1)[1])<EPS)p=p.slice(0,-1);
 if(p.length<3||area(p)<EPS)fail('区域轮廓至少需要三个不共线的点');
 for(let i=0;i<p.length;i++){
  const a=p[i],b=p[(i+1)%p.length];if(Math.hypot(a[0]-b[0],a[1]-b[1])<EPS)fail('区域轮廓有重复相邻点');
  for(let j=i+1;j<p.length;j++){if(j===i+1||(i===0&&j===p.length-1))continue;const c=p[j],d=p[(j+1)%p.length];
    if(segmentCross(a,b,c,d)||onSegment(a,c,d)||onSegment(c,a,b))fail('区域轮廓自相交或重复边');
  }
 }
 return p;
}
function extent(points){
 const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs),z0=Math.min(...zs),z1=Math.max(...zs);
 return {x:(x0+x1)/2,z:(z0+z1)/2,w:x1-x0,d:z1-z0};
}
/** Canonical world control geometry, with a derived footprint in the roof template's local frame. */
export function buildingFromShape(building,value){
 const shape=normalizeShape(value);
 if(shape.kind==='line'&&!shape.closed)fail('生成建筑前，请先闭合线条。');
 const origin={x:0,z:0,yaw:building.yaw??0};
 const local=shapeOutline(shape).map(p=>worldToLocal(origin,...p)),b=extent(local);
 const [x,z]=localToWorld(origin,b.x,b.z),outline=local.map(p=>[p[0]-b.x,p[1]-b.z]);
 return {...building,shape,outline,x,z,w:b.w,d:b.d};
}
const environmentDefaults={
 grass:{height:.028,width:.9,color:'#5e9a52'},
 hedge:{type:'rounded',height:1.12,width:.9,color:'#427746'},
 tree:{type:'rounded',height:4.24,width:2.32,spacing:3.6,color:'#467943'},
 road:{height:.035,width:3,color:'#586367'}
};
export const environmentTypes=Object.freeze({
 hedge:Object.freeze({rounded:'圆冠绿篱',formal:'方形修剪',natural:'自然灌丛'}),
 tree:Object.freeze({rounded:'圆冠乔木',conifer:'塔形针叶树',spreading:'伞冠乔木'})
});
export function environmentProfile(kind,input={}){
 if(!environmentKinds.has(kind))fail('环境类型不支持。');
 const p={...environmentDefaults[kind],...record(input,'环境参数')};
 if(typeof p.color!=='string'||!/^#[a-f\d]{6}$/i.test(p.color))fail('环境颜色格式无效。');
 const limits=kind==='tree'?[[.5,35],[.25,30]]:kind==='hedge'?[[.15,6],[.12,8]]:[[.01,.6],[.1,40]];
 const profile={height:number(p.height,'环境高度或厚度',...limits[0]),width:number(p.width,'环境宽度或冠幅',...limits[1]),color:p.color.toLowerCase()};
 if(environmentTypes[kind]){
  if(!Object.hasOwn(environmentTypes[kind],p.type))fail('环境模型样式无效。');
  profile.type=p.type;
 }
 if(kind==='tree')profile.spacing=number(p.spacing,'树木间距',.6,100);
 return profile;
}
/** Green scene dressing has no implication for site capacities or electrical routes. */
export function environmentFromShape(entry,value){
 if(!environmentKinds.has(entry.kind))fail('绿化类型不支持。');
 const shape=normalizeShape(value),b=extent(shapeOutline(shape));
 return {...entry,shape,x:b.x,z:b.z,w:Math.max(.05,b.w),d:Math.max(.05,b.d)};
}
const slope=b=>b&&buildingRoof(b)!=='flat'?(b.slope??15):0;
/** World roof exclusion polygons. Profile dimensions are relative to the building centre. */
export function siteRoofObstacles(building){
 const s=building?.profile?.stairwell;if(!s)return [];
 const yaw=building.yaw??0;
 return [rectangle(...localToWorld(building,s.x,s.z),s.w,s.d,yaw)];
}
/** h is eave height. Gable ridge runs along local X. +Z is south. */
export function roofHeight(building,x,z){const [lx,lz]=worldToLocal(building,x,z);if(!Number.isFinite(lx)||!Number.isFinite(lz)||location([lx,lz],localOutline(building))<0)return null;const rise=Math.tan(rad(slope(building))),eave=(building.base??0)+building.h;if(buildingRoof(building)==='gable')return eave+rise*(building.d/2-Math.abs(lz));if(buildingRoof(building)==='shed')return eave+rise*(building.d/2-lz);return eave;}
// Serializable display-only faces. Never resolve an old scene against a live SKU.
export function siteProductModel(m,kind,id){
 const key=s=>typeof s==='string'&&/^[a-zA-Z0-9_.:-]{1,160}$/.test(s);
 if(!m||!key(m.productId)||m.productId!==id||!key(m.configurationVersion)||kind!==m.kind)return;
 const wind=kind==='wind';
 if(m.version===1){
  if(!['pv','inverter','storage','diesel','auxiliary'].includes(kind)||m.basis!==undefined
   ||(m.approximateDepth!==undefined && (kind!=='inverter'||m.approximateDepth!==true))
   ||(kind==='auxiliary' ? m.part!=='auxiliary' : m.part!==undefined && (kind!=='inverter'||m.part!=='main')))return;
 }else if(m.version===2){
  if(!['inverter','storage','diesel','charging','terminal','wind'].includes(kind)||m.approximateDepth!==undefined
   ||(wind?m.basis!=='rotor':!['typical','lwh'].includes(m.basis))
   ||(kind==='terminal'?m.part!=='terminal':m.part!==undefined&&(kind!=='charging'||m.part!=='main')))return;
 }else return;
 if(wind){
  if(!Number.isFinite(m.rotorMm)||!Number.isFinite(m.hubMm)||m.rotorMm<=0||m.hubMm<=m.rotorMm/2||
    m.sizeMm?.[1]!==m.hubMm+m.rotorMm/2||Math.abs(m.sizeMm?.[0]-Math.sqrt(3)*m.rotorMm/2)>.0001)return;
 }else if(m.rotorMm!==undefined||m.hubMm!==undefined)return;
 if(!Array.isArray(m.sizeMm)||m.sizeMm.length!==3||!m.sizeMm.every((x,i)=>Number.isFinite(x)&&x>0&&x<=(wind&&i!==2?250000:20000))
  ||!Array.isArray(m.quads)||m.quads.length<6||m.quads.length>48
  ||!m.quads.every(q=>Array.isArray(q)&&q.length===13&&Number.isInteger(q[0])&&q[0]>=0&&q[0]<=0xffffff
   &&q.slice(1).every(x=>Number.isFinite(x)&&x>=0&&x<=1)))return;
 return {productId:id,configurationVersion:m.configurationVersion,kind,version:m.version,
  ...(m.basis?{basis:m.basis}:{}),...(wind?{rotorMm:m.rotorMm,hubMm:m.hubMm}:{}),
  sizeMm:[...m.sizeMm],quads:m.quads.map(q=>[...q]),
  ...(m.approximateDepth?{approximateDepth:true}:{}),...(m.part?{part:m.part}:{})};
}
// Only persisted model scenes need the new discriminator. Old editors drop
// unknown visual fields when autosaving v1, but reject unknown scene versions.
function visualIndex(scene){
 const refs=[];
 function add(slot,m){
  if(m)refs.push([slot,m.productId,m.configurationVersion,m.version,m.kind,
    m.part??'',m.approximateDepth===true,...m.sizeMm,...(m.basis?[m.basis]:[]),...(m.kind==='wind'?[m.rotorMm,m.hubMm]:[])]);
 }
 add('',scene.settings.moduleVisual);
 for(const device of scene.devices)add(device.id,device.visual);
 return refs;
}
export function serializeSite(scene){
 const snapshot=validateSite(scene),index=visualIndex(snapshot);
 return index.length?{...snapshot,schema:'yhc.site.v2',visualIndex:index}:snapshot;
}
export function validateSite(input){
 const s=record(input,'场景');
 if(s.schema!=='yhc.site.v1'&&s.schema!=='yhc.site.v2')fail('场景schema不支持');
 const out={schema:'yhc.site.v1',id:id(s.id,'场景ID'),revision:number(s.revision,'修订号',0,1e9)};if(!Number.isInteger(out.revision))fail('修订号必须为整数');
 const cal=record(s.calibration,'校准');if(typeof cal.confirmed!=='boolean')fail('校准确认状态无效');out.calibration={confirmed:cal.confirmed,source:text(cal.source,'校准来源',500,true)};if(cal.confirmed&&!cal.source.trim())fail('确认米制尺寸需要注明来源');
 const ids=new Set(),unique=(value,label)=>{const v=id(value,label);if(ids.has(v))fail('重复对象ID：'+v);ids.add(v);return v;};
 out.buildings=list(s.buildings,'建筑',200).map(raw=>{const source=record(raw,'建筑'),b=source.shape===undefined?source:buildingFromShape({...source,yaw:number(source.yaw??0,'建筑朝向',-360,360)},source.shape);if(!buildingTypes.has(b.type))fail('建筑类型不支持');const n={id:unique(b.id,'建筑ID'),name:text(b.name,'建筑名称'),type:b.type,x:number(b.x,'建筑X'),z:number(b.z,'建筑Z'),w:positive(b.w,'建筑宽度'),d:positive(b.d,'建筑深度'),h:positive(b.h,'建筑高度'),yaw:number(b.yaw??0,'建筑朝向',-360,360),slope:number(b.slope??(buildingRoof(b)==='flat'?0:15),'坡度',0,60)};
  if(b.floors!==undefined){n.floors=number(b.floors,'楼层数',1,200);if(!Number.isInteger(n.floors))fail('楼层数必须为整数');}
  if(b.referenceEstimate!==undefined){if(typeof b.referenceEstimate!=='boolean')fail('建筑参考估算标识无效。');n.referenceEstimate=b.referenceEstimate;}
  if(b.profile!==undefined){
   n.profile=normalizeBuildingProfile(b.profile,n.h);n.floors=n.profile.floors;
   if(!n.profile.openingsInitialized){if(!n.profile.openings.length)n.profile.openings=defaultBuildingOpenings(n,n.profile);n.profile.openingsInitialized=true;}
   n.type=b.type==='freeform'&&!b.shape?'freeform':typeForProfile(n.profile);
  }
  if(b.shape!==undefined)n.shape=b.shape;
  if(b.outline!==undefined){let p=list(b.outline,'建筑轮廓',64).map(v=>{if(!Array.isArray(v)||v.length!==2)fail('轮廓点无效');return [number(v[0],'轮廓X'),number(v[1],'轮廓Z')];});if(p.length>3&&Math.hypot(p[0][0]-p.at(-1)[0],p[0][1]-p.at(-1)[1])<EPS)p=p.slice(0,-1);if(p.length<3||area(p)<EPS)fail('轮廓至少需要三个不共线的点');
   for(let i=0;i<p.length;i++){if(Math.abs(p[i][0])>n.w/2+EPS||Math.abs(p[i][1])>n.d/2+EPS)fail('轮廓点超出建筑宽深范围');const a=p[i],bb=p[(i+1)%p.length];if(Math.hypot(a[0]-bb[0],a[1]-bb[1])<EPS)fail('轮廓有重复相邻点');for(let j=i+1;j<p.length;j++){if(j===i+1||(i===0&&j===p.length-1))continue;const c=p[j],d=p[(j+1)%p.length];if(segmentCross(a,bb,c,d)||onSegment(a,c,d)||onSegment(c,a,bb))fail('轮廓自相交或重复边');}}
   n.outline=p;
  }if(n.type==='freeform'&&!n.outline)fail('自由建筑需要局部轮廓');
  const stairs=n.profile?.stairwell;
  if(stairs&&!contains(localOutline(n),rectangle(stairs.x,stairs.z,stairs.w,stairs.d)))fail('楼梯间应完整位于当前屋面轮廓内。');
  if(b.mount!==undefined){const m=record(b.mount,'屋顶加建');if(!Object.hasOwn(roofItems,m.kind))fail('屋顶加建类型不支持');n.mount={host:id(m.host,'所在建筑'),kind:m.kind};}
  if(b.joined!==undefined){const joined=[...new Set(list(b.joined,'相连建筑',200).map(v=>id(v,'相连建筑')))];if(joined.length)n.joined=joined;}
  return n;
 });
 const buildings=new Map(out.buildings.map(b=>[b.id,b]));
 for(const b of out.buildings){
  if(!b.mount)continue;
  const host=buildings.get(b.mount.host);
  if(!host||host.mount)fail('「'+b.name+'」所在的建筑不存在。');
  if(roofHeight(host,b.x,b.z)===null)fail('「'+b.name+'」要放在建筑的屋顶上。');
  const rest=roofRest(b,host);b.base=rest.base;if(rest.drop>EPS)b.drop=rest.drop;
 }
 if(s.place!==undefined){const at=record(s.place,'项目位置');out.place={lat:number(at.lat,'纬度',-66,66),lon:number(at.lon,'经度',-180,180)};}
 out.zones=list(s.zones,'区域',500).map(raw=>{const source=record(raw,'区域'),z=source.shape===undefined?source:zoneFromShape(source,source.shape);if(!zoneKinds.has(z.kind))fail('区域类型不支持');const n={id:unique(z.id,'区域ID'),name:text(z.name,'区域名称'),kind:z.kind,x:number(z.x,'区域X'),z:number(z.z,'区域Z'),w:positive(z.w,'区域宽度'),d:positive(z.d,'区域深度')};if(z.array!==undefined){if(z.kind!=='pv')fail('阵列设置仅用于光伏区。');n.array=normalizePvArray(z.array);}if(z.shape!==undefined)n.shape=z.shape;if(z.outline!==undefined)n.outline=validateZoneOutline(z.outline);if(z.yaw!==undefined)n.yaw=number(z.yaw,'区域朝向',-360,360);if(z.buildingId!==undefined){if(!buildings.has(z.buildingId))fail('区域关联建筑不存在：'+z.buildingId);n.buildingId=z.buildingId;}if(n.array?.baseType==='riveted-bracket'&&!n.buildingId)fail('铆接支座仅用于指定的屋面示意。');if(z.autoRoof!==undefined){if(typeof z.autoRoof!=='boolean'||z.kind!=='pv'||!n.buildingId)fail('自动屋面标识仅用于已关联建筑的光伏区。');n.autoRoof=z.autoRoof;}if(z.roofSide!==undefined){if(!['north','south','all'].includes(z.roofSide))fail('屋面分区无效');if(z.roofSide!=='all'&&!n.buildingId)fail('南北屋面区域必须关联建筑');n.roofSide=z.roofSide;}return n;});
 out.devices=list(s.devices,'电气设备',500).map(raw=>{const d=record(raw,'电气设备');if(!deviceKinds.has(d.kind))fail('设备类型不支持');const n={id:unique(d.id,'设备ID'),name:text(d.name,'设备名称'),kind:d.kind,x:number(d.x,'设备X'),z:number(d.z,'设备Z')};if(d.productId!==undefined)n.productId=text(d.productId,'产品ID',160);
  const model=siteProductModel(d.visual,d.kind,n.productId);
  if(d.visual!==undefined&&!model)fail('MODEL_SNAPSHOT_INVALID');
  if(['diesel','auxiliary','charging','terminal','wind'].includes(d.kind)&&!model)fail('展示设备缺少版本化外形');
  if(model)n.visual=model;
  if(d.yaw!==undefined)n.yaw=number(d.yaw,'设备朝向',-360,360);if(d.generated!==undefined){if(typeof d.generated!=='boolean')fail('生成标识无效');n.generated=d.generated;}if(d.indoor!==undefined){if(typeof d.indoor!=='boolean')fail('设备位置标识无效');if(d.indoor)n.indoor=true;}return n;});
 if(s.environment!==undefined){const items=list(s.environment,'绿化',250);if(items.length)out.environment=items.map(raw=>{
  const source=record(raw,'绿化'),g=environmentFromShape(source,source.shape);
  const n={id:unique(g.id,'绿化ID'),name:text(g.name,'绿化名称'),kind:g.kind,x:number(g.x,'绿化X'),z:number(g.z,'绿化Z'),w:positive(g.w,'绿化宽度',200000),d:positive(g.d,'绿化深度',200000),shape:g.shape};
  if(g.yaw!==undefined)n.yaw=number(g.yaw,'绿化朝向',-360,360);
  if(g.profile!==undefined)n.profile=environmentProfile(g.kind,g.profile);
  return n;
 });}
 const deviceIds=new Set([...out.devices.filter(d=>!['diesel','auxiliary','charging','terminal','wind'].includes(d.kind)).map(d=>d.id),...out.zones.filter(z=>z.kind==='pv').map(z=>z.id)]),linkKeys=new Set();out.links=list(s.links,'连接',1000).map(raw=>{const l=record(raw,'连接');if(!deviceIds.has(l.from)||!deviceIds.has(l.to)||l.from===l.to)fail('连接端点不存在或相同');if(!['ac','dc'].includes(l.type))fail('连接类型无效');const key=[l.from,l.to].sort().join('|')+'|'+l.type;if(linkKeys.has(key))fail('重复连接');linkKeys.add(key);const n={from:l.from,to:l.to,type:l.type};if(l.generated!==undefined){if(typeof l.generated!=='boolean')fail('线路生成标识无效');n.generated=l.generated;}return n;});
 const c=record(s.settings,'排布设置');out.settings={moduleW:positive(c.moduleW,'组件宽度',20),moduleD:positive(c.moduleD,'组件深度',20),moduleWatt:positive(c.moduleWatt,'组件标称功率',10000),aisle:number(c.aisle??.1,'排布间隔',0,100),storageW:positive(c.storageW??1.3,'储能设备宽度',100),storageD:positive(c.storageD??1.1,'储能设备深度',100),chargerW:positive(c.chargerW??.8,'充电设备宽度',100),chargerD:positive(c.chargerD??.6,'充电设备深度',100)};
 const pvModel=siteProductModel(c.moduleVisual,'pv',c.moduleVisual?.productId);
 if(pvModel && pvModel.sizeMm[0]/1000===out.settings.moduleW && pvModel.sizeMm[2]/1000===out.settings.moduleD)
  out.settings.moduleVisual=pvModel;
 if(c.moduleVisual!==undefined&&!out.settings.moduleVisual)fail('MODEL_SNAPSHOT_INVALID');
 if(c.explicitDevicePlacement!==undefined){if(typeof c.explicitDevicePlacement!=='boolean')fail('显式设备布置设置无效');out.settings.explicitDevicePlacement=c.explicitDevicePlacement;}
 if(c.pccConfirmed!==undefined){if(typeof c.pccConfirmed!=='boolean')fail('拟定并网点确认状态无效');out.settings.pccConfirmed=c.pccConfirmed;}
 if(s.measurement!==undefined){const m=record(s.measurement,'测算基准');out.measurement={};if(m.installedKw!==undefined)out.measurement.installedKw=number(m.installedKw,'已录入装机容量',0,1e9);}
 if(s.schema==='yhc.site.v2'){
  const refs=visualIndex(out);
  if(!refs.length||!Array.isArray(s.visualIndex)||s.visualIndex.length!==refs.length
   ||JSON.stringify(refs)!==JSON.stringify(s.visualIndex))fail('MODEL_SNAPSHOT_INVALID');
 }else if(s.visualIndex!==undefined)fail('MODEL_SNAPSHOT_INVALID');
 return out;
}
export function createSite({sample=false}={}){
 const scene={schema:'yhc.site.v1',id:sample?'site-sample':'site-new',revision:0,calibration:{confirmed:false,source:sample?'演示尺寸，未完成现场米制校准':'未校准草案'},buildings:[],zones:[],devices:[],links:[],settings:{moduleW:1.1,moduleD:2.2,moduleWatt:550,aisle:.15,storageW:1.3,storageD:1.1,chargerW:.8,chargerD:.6,pccConfirmed:false}};
 if(sample){scene.buildings=[{id:'factory',name:'双坡厂房 · 演示',type:'gable',x:0,z:0,w:24,d:14,h:7,yaw:0,slope:12}];scene.zones=[{id:'roof-pv',name:'厂房双坡光伏区',kind:'pv',x:0,z:0,w:22,d:12,buildingId:'factory',roofSide:'all'},{id:'ess-zone',name:'储能位置草案',kind:'storage',x:18,z:4,w:1.3,d:1.1},{id:'charger-zone',name:'充电位置草案',kind:'charger',x:18,z:9,w:.8,d:.6}];scene.devices=[{id:'pv-inverter',name:'光伏逆变器',kind:'inverter',x:14,z:-3},{id:'ess-zone-storage-1-1',name:'储能电池 · DC边界',kind:'storage',x:18,z:4},{id:'storage-pcs',name:'独立双向PCS',kind:'pcs',x:22,z:4},{id:'charger-zone-charger-1-1',name:'交流输入充电设备',kind:'charger',x:18,z:9},{id:'ac-bus',name:'交流母线',kind:'bus',x:25,z:4},{id:'pcc',name:'拟定并网连接点 · 待确认',kind:'pcc',x:29,z:4},{id:'grid',name:'电网等值边界',kind:'grid',x:33,z:4}];scene.links=[{from:'roof-pv',to:'pv-inverter',type:'dc'},{from:'ess-zone-storage-1-1',to:'storage-pcs',type:'dc'},{from:'storage-pcs',to:'ac-bus',type:'ac'},{from:'pv-inverter',to:'ac-bus',type:'ac'},{from:'ac-bus',to:'charger-zone-charger-1-1',type:'ac'},{from:'ac-bus',to:'pcc',type:'ac'},{from:'pcc',to:'grid',type:'ac'}];}
 return scene;
}
// Exact planar area by vertical integration. Between every polygon vertex and
// edge intersection, interval endpoints are linear. Quarter-point integration
// avoids edge/vertex ambiguity and also handles concave outlines and overlaps.
function union(intervals){const sorted=intervals.filter(([a,b])=>b-a>EPS).sort((a,b)=>a[0]-b[0]),out=[];for(const p of sorted){const last=out.at(-1);if(last&&p[0]<=last[1]+EPS)last[1]=Math.max(last[1],p[1]);else out.push([...p]);}return out;}
function intersect(a,b){const out=[];for(const x of a)for(const y of b){const lo=Math.max(x[0],y[0]),hi=Math.min(x[1],y[1]);if(hi-lo>EPS)out.push([lo,hi]);}return union(out);}
function subtract(a,b){let out=a;for(const [lo,hi]of b){const next=[];for(const [a,b]of out){if(hi<=a||lo>=b)next.push([a,b]);else{if(lo>a)next.push([a,lo]);if(hi<b)next.push([hi,b]);}}out=next;}return out;}
function spans(poly,x){const ys=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length];if((a[0]<=x&&b[0]>x)||(b[0]<=x&&a[0]>x))ys.push(a[1]+(x-a[0])*(b[1]-a[1])/(b[0]-a[0]));}ys.sort((a,b)=>a-b);const out=[];for(let i=1;i<ys.length;i+=2)out.push([ys[i-1],ys[i]]);return out;}
function spatialIndex(step){const cells=new Map();const keys=p=>{const xs=p.map(v=>v[0]),zs=p.map(v=>v[1]),out=[];for(let x=Math.floor(Math.min(...xs)/step);x<=Math.floor(Math.max(...xs)/step);x++)for(let z=Math.floor(Math.min(...zs)/step);z<=Math.floor(Math.max(...zs)/step);z++)out.push(x+','+z);return out;};return {add(poly){for(const key of keys(poly)){if(!cells.has(key))cells.set(key,[]);cells.get(key).push(poly);}},query(poly){return [...new Set(keys(poly).flatMap(key=>cells.get(key)??[]))];}};}
function usableArea(regions,blockers){if(!regions.length)return 0;const polys=[...new Set([...regions.flat(),...blockers])],segments=polys.flatMap(p=>p.map((a,i)=>[a,p[(i+1)%p.length]])),xs=polys.flatMap(p=>p.map(v=>v[0]));
 for(let i=0;i<segments.length;i++)for(let j=i+1;j<segments.length;j++){const p=segmentCross(...segments[i],...segments[j]);if(p)xs.push(p.point[0]);}
 xs.sort((a,b)=>a-b);const breaks=xs.filter((x,i)=>!i||x-xs[i-1]>EPS);
 const length=x=>{const positive=union(regions.flatMap(region=>region.map(p=>spans(p,x)).reduce((a,b)=>intersect(a,b))));const negative=union(blockers.flatMap(p=>spans(p,x)));return subtract(positive,negative).reduce((s,[a,b])=>s+b-a,0);};let total=0;
 for(let i=1;i<breaks.length;i++){const a=breaks[i-1],d=breaks[i]-a;total+=d*(length(a+d*.25)+length(a+d*.75))/2;}return Math.max(0,total);
}
function pvRackMetadata(a,b,tilt,height,gap){
 const raised=height>=.8;
 return {...(b?{buildingId:b.id}:{}),
  rackType:a?.rackType&&a.rackType!=='auto'?a.rackType:raised?(Math.abs(tilt)>EPS?'raised-tilt':'raised-flat'):(Math.abs(tilt)>EPS?'tilt':'low-profile'),
  baseType:a?.baseType&&a.baseType!=='auto'?a.baseType:b?'anchor-plate':'concrete-piers',
  structureScale:a?.structureScale??1,rackColumns:a?.rackColumns??0,rackRows:a?.rackRows??0,gap};
}
// Two roofs over one spot: only the upper one carries modules there.
const covers=(o,roof,first)=>{const gap=ridgeHeight(o)-ridgeHeight(roof);return gap>.01||Math.abs(gap)<=.01&&first;};
// Plan dimensions: net gaps replace the ordinary seam at group boundaries.
function packAxis(extent,tile,seam,perGroup,clearance){
 const step=tile+seam;
 if(!perGroup){
  const count=Math.floor((extent+seam+EPS)/step);
  return {count,free:Math.max(0,extent-(count*step-seam)),offset:i=>i*step};
 }
 const groupWidth=perGroup*step-seam,groupStep=groupWidth+clearance;
 const whole=Math.floor((extent+clearance+EPS)/groupStep);
 const extra=Math.min(perGroup-1,Math.max(0,Math.floor((extent-whole*groupStep+seam+EPS)/step)));
 const count=whole*perGroup+extra;
 const offset=i=>i*step+Math.floor(i/perGroup)*(clearance-seam);
 return {count,free:Math.max(0,extent-(count?offset(count-1)+tile:0)),offset};
}
// Rows of a two-sided array only stand in pairs.
const pairs=axis=>({...axis,count:axis.count-axis.count%2,free:axis.free+(axis.count%2?axis.offset(axis.count-1)-axis.offset(Math.max(0,axis.count-2)):0)});
// A bounded count comparison: preferred orientation first, then alternative; each
// repeated grid samples left/centre/right and near/centre/far spare-bound spacing.
// Across arrays, declaration order is kept; this is not a global packing search.
function pvArrayPlan(z,b,settings,allowed,blockers,used,budget,itemLimit,deviceById){
 const a=z.array,roofSlope=slope(b),roofType=buildingRoof(b);
 const parallel=a.rackType==='low-profile'||(a.rackType==='auto'&&(a.mode==='parallel'||(a.mode==='auto'&&roofSlope>0&&a.tilt===0)));
 const tilt=parallel?roofSlope:a.rackType==='raised-flat'?0:a.tilt;
 const yaw=parallel&&b&&(roofSlope>EPS||a.rackType==='auto')?(b.yaw??0):180-a.azimuth;
 const height=Math.max(.045,a.mountHeight),rack=pvRackMetadata(a,b,tilt,height,a.gap);
 const actualAzimuth=(((180-yaw)%360)+360)%360;
 const frame={x:z.x,z:z.z,yaw},local=allowed[0].map(p=>worldToLocal(frame,...p)),e=extent(local);
 if(a.edge){
  // Start the grid at the clear line, not at the roof edge.
  const roof=extent((b?allowed[1]:allowed[0]).map(p=>worldToLocal(frame,...p)));
  for(const [at,size]of [['x','w'],['z','d']]){
   const lo=Math.max(e[at]-e[size]/2,roof[at]-roof[size]/2+a.edge),hi=Math.min(e[at]+e[size]/2,roof[at]+roof[size]/2-a.edge);
   e[at]=(lo+hi)/2;e[size]=Math.max(0,hi-lo);
  }
 }
 const minX=e.x-e.w/2,minZ=e.z-e.d/2;
 const rotation=rad(tilt),depthFactor=Math.cos(rotation);
 const edge=a.edge??0,dual=a.layout==='dual'&&!parallel&&tilt>EPS&&roofSlope<=EPS,skips=new Set(a.skips);
 const phases=a.align==='center'?[[.5,.5]]:[[0,0],[.5,.5],[1,1],[0,.5],[.5,0],[1,.5],[.5,1],[0,1],[1,0]];
 const orientations=a.mode==='auto'?[a.orientation,a.orientation==='portrait'?'landscape':'portrait']:[a.orientation];
 let scanned=0,evaluated=0,clipped=false,best=null;
 const grids=orientations.map(orientation=>{
  const portrait=orientation==='portrait',w=portrait?settings.moduleW:settings.moduleD,d=portrait?settings.moduleD:settings.moduleW;
  const projectedD=d*depthFactor;
  const groupedRows=a.groupRows>0,groupedCols=a.groupColumns>0;
  // Within an explicitly grouped tier, spacing lies in the panel plane.
  const rowGap=parallel||groupedRows?a.gap*depthFactor:a.gap;
  const tierLength=a.groupRows*d+Math.max(0,a.groupRows-1)*a.gap;
  // Reference angle describes an illustrative profile section, not a solar
  // study. It does not depend on project latitude, season or rooftop shade.
  const groupRowGap=groupedRows?Math.max(rowGap,a.groupFlatGap,tierLength*Math.sin(Math.abs(rotation))/Math.tan(rad(a.groupSolarAngle))):null;
  const groupColumnGap=groupedCols?Math.max(a.gap,a.groupFlatGap):null;
  return {orientation,w,d,projectedD,groupRowGap,groupColumnGap,
   xAxis:packAxis(e.w,w,a.gap,a.groupColumns,groupColumnGap),
   zAxis:dual?pairs(packAxis(e.d,projectedD,a.gap,2,Math.max(a.gap,a.groupFlatGap))):packAxis(e.d,projectedD,rowGap,a.groupRows,groupRowGap),seen:new Set()};
 });
 for(const [px,pz]of phases){
  for(const {orientation,w,d,projectedD,groupRowGap,groupColumnGap,xAxis,zAxis,seen}of grids){
   const {count:cols,free:freeX}=xAxis,{count:rows,free:freeZ}=zAxis;
   const dx=px*freeX,dz=pz*freeZ,pkey=round(dx)+','+round(dz);
   if(seen.has(pkey))continue;seen.add(pkey);
   const steps=cols*rows;
   if(steps>budget-scanned||steps>MAX_ITEMS){clipped=true;continue;}
   scanned+=steps;evaluated++;
   const fitted=[],planes=new Map();
   for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const id=z.id+'-pv-'+(row+1)+'-'+(col+1);
    const existing=deviceById.get(id);if(existing)continue;
    const localZ=minZ+dz+projectedD/2+zAxis.offset(row);
    const point=localToWorld(frame,minX+dx+w/2+xAxis.offset(col),localZ);
    const poly=rectangle(...point,w,projectedD,yaw);
    const clear=edge?rectangle(...point,w+2*edge,projectedD+2*edge,yaw):poly;
    if(!allowed.every((p,i)=>contains(p,edge&&i===(b?1:0)?clear:poly))||blockers.some(p=>overlaps(p,clear))||used.query(poly).some(p=>overlaps(p,poly)))continue;
    if(b&&roofType==='gable'){
     const span=poly.map(p=>worldToLocal(b,...p)[1]);
     if(Math.min(...span)<-EPS&&Math.max(...span)>EPS)continue;
    }
    const effectiveTilt=dual?(row%2?tilt:-tilt):parallel&&roofType==='gable'&&worldToLocal(b,...point)[1]<0?-tilt:tilt;
    let y=b?roofHeight(b,...point):0;
    if(y===null)continue;
    if(!parallel&&(effectiveTilt!==0||roofSlope!==0)){
     // Rack depth is a true panel dimension. Derive midpoint from the minimum
     // requested vertical clearance between its projected corners and the roof.
     const rise=Math.tan(rad(effectiveTilt));
     for(const p of poly){
      const base=b?roofHeight(b,...p):0;if(base===null)continue;
      y=Math.max(y,base+rise*worldToLocal({x:point[0],z:point[1],yaw},...p)[1]);
     }
    }
    const module={id,x:round(point[0]),y:round(y+height),z:round(point[1]),w,d,zoneId:z.id,tilt:effectiveTilt,yaw,mountHeight:height,...rack};
    if(a.groupRows||a.groupColumns){
     module.pvGroupRow=a.groupRows?Math.floor(row/a.groupRows):0;
     module.pvGroupColumn=a.groupColumns?Math.floor(col/a.groupColumns):0;
     if(a.groupRows>1&&!dual&&!parallel&&Math.abs(effectiveTilt)>EPS){
      const key=module.pvGroupRow+':'+module.pvGroupColumn,rise=Math.tan(rad(effectiveTilt));
      if(!planes.has(key))planes.set(key,[]);
      planes.get(key).push({module,lift:localZ*rise});
     }
    }
    fitted.push({poly,module,row,col});
   }
   if(dual){
    const seen=new Set(fitted.map(f=>f.row+'-'+f.col));
    for(let i=fitted.length;i--;)if(!seen.has((fitted[i].row^1)+'-'+fitted[i].col))fitted.splice(i,1);
   }
   if(fitted.length>itemLimit){clipped=true;continue;}
   if(!best||fitted.length>best.fitted.length){
    // Support each tier on a common plane, without lowering any corner
    // through the mounting surface on irregular or sloped roofs.
    for(const group of planes.values()){
     const base=group.reduce((max,{module,lift})=>Math.max(max,module.y+lift),-Infinity);
     for(const {module,lift}of group)module.y=round(base-lift);
    }
    best={orientation,fitted,groupRowGap,groupColumnGap};
   }
  }
 }
 if(best&&skips.size)best.fitted=best.fitted.filter(f=>!skips.has((f.row+1)+'-'+(f.col+1)));
 return {scanned,clipped,unavailable:!best&&clipped,
  fitted:best?.fitted??[],
  choice:{mode:a.mode,orientation:best?.orientation??a.orientation,tilt,azimuth:actualAzimuth,gap:a.gap,mountHeight:height,rackType:rack.rackType,baseType:rack.baseType,...((a.groupRows||a.groupColumns)?{groupRows:a.groupRows,groupColumns:a.groupColumns,groupRowGap:best?.groupRowGap??null,groupColumnGap:best?.groupColumnGap??null}:{}),moduleCount:best?.fitted.length??0,evaluated}};
}
export function computeLayout(input){
 const scene=validateSite(input),settings=scene.settings,deviceById=new Map(scene.devices.map(d=>[d.id,d])),buildings=new Map(scene.buildings.map(b=>[b.id,b])),buildingPolys=new Map(scene.buildings.map(b=>[b.id,footprint(b)])),modules=[],placements=[],warnings=[];
 const warn=s=>{if(!warnings.includes(s))warnings.push(s);};if(!scene.calibration.confirmed)warn('未确认米制校准：可编辑几何草案，但不输出图面容量或面积容量估算。');
 const domain=z=>z.buildingId??'ground',zonePolys=new Map(scene.zones.map(z=>[z.id,siteZoneOutline(z,buildings.get(z.buildingId))])),blockers=new Map(),occupied=new Map(),pvRegions=new Map(),arrayChoices={};
 function blocks(key){if(!blockers.has(key)){const values=scene.zones.filter(z=>domain(z)===key&&['obstacle','walkway'].includes(z.kind)).map(z=>zonePolys.get(z.id));if(key==='ground')values.push(...buildingPolys.values());else{
   const roof=buildings.get(key),order=scene.buildings.indexOf(roof);values.push(...siteRoofObstacles(roof));
   for(const [i,o]of scene.buildings.entries()){
    if(o===roof||o.id===roof.mount?.host)continue;
    if(o.mount?.host===key||covers(o,roof,i<order)&&overlaps(buildingPolys.get(o.id),buildingPolys.get(key)))values.push(buildingPolys.get(o.id));
   }
   const zoned=d=>scene.zones.some(z=>['storage','charger'].includes(z.kind)&&d.id.startsWith(z.id+'-'+z.kind+'-'));
   for(const d of scene.devices)if(!zoned(d)&&deviceSupport(scene,d)?.building===roof)values.push(deviceFootprint(d));
  }blockers.set(key,values);}return blockers.get(key);}
 function constraints(z){const out=[zonePolys.get(z.id)],b=buildings.get(z.buildingId);if(b){out.push(buildingPolys.get(b.id));if(z.roofSide&&z.roofSide!=='all'){const point=localToWorld(b,0,z.roofSide==='north'?-b.d/4:b.d/4);out.push(rectangle(...point,b.w,b.d/2,b.yaw));}}return out;}
 let candidates=0,truncated=false,excludedReferencePv=0;
 for(const z of scene.zones){if(['obstacle','walkway'].includes(z.kind))continue;const b=buildings.get(z.buildingId);
  if(z.kind==='pv'&&b?.referenceEstimate===true){excludedReferencePv++;warn('区域“'+z.name+'”基于参考图估算，先确认建筑尺寸，再进行屋面排布；未计入容量。');continue;}
  const key=domain(z),yaw=(z.kind==='pv'&&b)?b.yaw:(z.yaw??b?.yaw??0),allowed=constraints(z),ownBlocks=[...blocks(key)],used=occupied.get(key)??spatialIndex(Math.max(1,settings.moduleW,settings.moduleD,settings.storageW,settings.storageD,settings.chargerW,settings.chargerD));occupied.set(key,used);
  if(z.kind==='pv'){ownBlocks.push(...scene.zones.filter(q=>domain(q)===key&&['storage','charger'].includes(q.kind)).map(q=>zonePolys.get(q.id)));if(!pvRegions.has(key))pvRegions.set(key,[]);pvRegions.get(key).push(allowed);}
  if(z.kind==='pv'&&z.array){
   const result=pvArrayPlan(z,b,settings,allowed,ownBlocks,used,MAX_CANDIDATES-candidates,MAX_ITEMS-modules.length-placements.length,deviceById);
   candidates+=result.scanned;
   Object.defineProperty(arrayChoices,z.id,{value:result.choice,enumerable:true,configurable:true,writable:true});
   if(result.unavailable){truncated=true;warn('区域“'+z.name+'”超过排布工作量上限，未输出完整容量。');}
   else if(result.clipped)warn('区域“'+z.name+'”候选范围超过工作量上限，取已完成试算的最佳排布。');
   if(result.fitted.length){
    for(const f of result.fitted){modules.push(f.module);used.add(f.poly);}
   }else if(!result.unavailable)warn('区域“'+z.name+'”没有可放置项：请检查边界、坡面、障碍及所选产品尺寸。');
   continue;
  }
  if(z.kind!=='pv'&&b&&slope(b)>0){warn('区域“'+z.name+'”位于斜屋面：不自动放置储能/充电设备，请另行确定平台与承载条件。');continue;}
  if(z.kind!=='pv'&&b)warn('屋顶设备仅是位置草案，未校核结构承载、消防与检修条件。');
  const w=z.kind==='pv'?settings.moduleW:z.kind==='storage'?settings.storageW:settings.chargerW,d=z.kind==='pv'?settings.moduleD:z.kind==='storage'?settings.storageD:settings.chargerD,angle=z.kind==='pv'?slope(b):0,projectedD=d*Math.cos(rad(angle)),gap=settings.aisle;
  const frame={x:z.x,z:z.z,yaw},local=allowed[0].map(p=>worldToLocal(frame,...p)),xs=local.map(p=>p[0]),zs=local.map(p=>p[1]),minX=z.outline?Math.min(...xs):-z.w/2,minZ=z.outline?Math.min(...zs):-z.d/2,maxX=z.outline?Math.max(...xs):z.w/2,maxZ=z.outline?Math.max(...zs):z.d/2;
  const cols=Math.floor((maxX-minX+gap+EPS)/(w+gap)),rows=Math.floor((maxZ-minZ+gap+EPS)/(projectedD+gap));
  if(cols*rows+candidates>MAX_CANDIDATES||modules.length+placements.length+Math.min(cols*rows,MAX_ITEMS)>MAX_ITEMS){truncated=true;warn('区域“'+z.name+'”排布规模过大，超过草案数量上限；未输出完整容量，请缩小区域或增大间隔。');continue;}
  let count=0;
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
   candidates++;const itemId=z.id+'-'+(z.kind==='pv'?'pv':z.kind)+'-'+(row+1)+'-'+(col+1),manual=deviceById.get(itemId);
   if(manual&&manual.kind!==z.kind){warn(itemId+' 的手工设备类型与排布类型不一致，保留手工设备且不覆盖。');continue;}
   const binding=z.kind!=='pv'&&manual;
   if(z.kind!=='pv'&&settings.explicitDevicePlacement&&!binding)continue;
   const facing=binding?(manual.yaw??yaw):yaw;
   const point=binding?[manual.x,manual.z]:localToWorld(frame,minX+w/2+col*(w+gap),minZ+projectedD/2+row*(projectedD+gap)),poly=rectangle(...point,w,projectedD,facing);
   const inside=allowed.every(p=>contains(p,poly)),blocked=ownBlocks.some(p=>overlaps(p,poly)),collision=used.query(poly).some(p=>overlaps(p,poly));
   if(binding){if(!inside)warn(itemId+' 的用户坐标超出所属区域或屋面边界，已保留坐标，请检查。');if(blocked||collision)warn(itemId+' 的用户坐标与障碍、建筑或其他排布相交，未自动避让。');}
   else if(!inside||blocked||collision)continue;
   let tilt=angle,y=0;if(b){const local=worldToLocal(b,...point);if(buildingRoof(b)==='gable'&&z.kind==='pv'){const half=projectedD/2;if(local[1]-half<-EPS&&local[1]+half>EPS)continue;tilt=local[1]<0?-angle:angle;}y=roofHeight(b,...point);if(y===null){if(!binding)continue;y=0;warn(itemId+' 无有效屋面高度，以地面草案显示，需重新确定安装面。');}}
   const common={id:itemId,x:round(point[0]),y:round(y+(z.kind==='pv'?.05:0)),z:round(point[1]),w,d,zoneId:z.id};if(z.kind==='pv')modules.push({...common,tilt,yaw,mountHeight:.05,...pvRackMetadata(null,b,tilt,.05,gap)});else placements.push({...common,kind:z.kind,yaw:facing});used.add(poly);count++;
  }
  if(!count&&!(settings.explicitDevicePlacement&&z.kind!=='pv'))warn('区域“'+z.name+'”没有可放置项：请检查边界、坡面、障碍及所选产品尺寸。');
 }
 let areaM2=0,areaKw=0;for(const [key,regions]of pvRegions){const reserved=scene.zones.filter(z=>domain(z)===key&&['storage','charger'].includes(z.kind)).map(z=>zonePolys.get(z.id));const a=usableArea(regions,[...blocks(key),...reserved]);areaM2+=a;const projectedModule=settings.moduleW*settings.moduleD*Math.cos(rad(slope(buildings.get(key))));areaKw+=Math.floor((a+EPS)/projectedModule)*settings.moduleWatt/1000;}
 if(pvRegions.size)warn('面积容量仅为扣障碍后的水平投影面积与所选组件几何的理论估算，不含边缘、检修、消防、结构和电气设计约束；不等于实际装机建议。');
 if(scene.links.length)warn('连接仅保留用户指定的电气端点；未校核电缆路线、截面、电压、保护、接地或并网条件。');
 if(scene.devices.length&&!scene.links.length)warn('已有手工电气设备但没有连接；排布不会自动建立设备关系。');
 if(scene.settings.pccConfirmed===true)warn('拟定并网点仅由用户确认，不表示电网接入许可或设计审查通过。');
 const hasConfirmedArea=scene.calibration.confirmed&&(!excludedReferencePv||pvRegions.size>0),complete=hasConfirmedArea&&!truncated;return {modules,placements,...(Object.keys(arrayChoices).length?{arrayChoices}:{}),summary:{moduleCount:modules.length,drawingKw:complete?round(modules.length*settings.moduleWatt/1000):null,areaRecommendedKw:hasConfirmedArea?round(areaKw):null,installedKw:scene.measurement?.installedKw??null,storageCount:placements.filter(p=>p.kind==='storage').length,chargerCount:placements.filter(p=>p.kind==='charger').length,areaM2:round(areaM2)},warnings};
}
