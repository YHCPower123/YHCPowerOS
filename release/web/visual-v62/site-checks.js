/** Finds things that stand in each other, and modules in the shade. Pure functions. */
import {siteBuildingFootprint,buildingTop,roofHeight,roofItems,deviceSupport,deviceSize,deviceFootprint,polygonsOverlap,sharedArea,pointInPolygon,localToWorld,planRectangle,siteRoofObstacles,environmentProfile} from './site-workbench-core.js';
import {shapeOutline} from './site-canvas-shapes.js';
import {sunPosition} from './site-place.js';

const closed=b=>(b.profile?.category??b.type)!=='carport';
const span=b=>b.mount?.kind==='steel'||!closed(b)?[buildingTop(b)-.35,buildingTop(b)]:[b.base??0,buildingTop(b)];
const meets=([a,b],[c,d])=>Math.min(b,d)-Math.max(a,c)>.02;
const joined=(a,b)=>a.joined?.includes(b.id)||b.joined?.includes(a.id);
/** Pairs that take up the same space: {a, b, area, low, high}. b is the one to move. */
export function siteConflicts(scene){
 const out=[],polys=new Map(scene.buildings.map(b=>[b.id,siteBuildingFootprint(b)]));
 const add=(a,b,p,q,low,high,least=.05)=>{if(out.length>=100||!polygonsOverlap(p,q))return;const area=sharedArea(p,q);if(area>least)out.push({a:a.id,b:b.id,area,low,high});};
 for(let i=0;i<scene.buildings.length;i++)for(let j=i+1;j<scene.buildings.length;j++){
  let a=scene.buildings[i],b=scene.buildings[j];
  if(a.mount?.host===b.id||b.mount?.host===a.id||joined(a,b))continue;
  const p=span(a),q=span(b);if(!meets(p,q))continue;
  if(a.mount&&!b.mount||!!a.mount===!!b.mount&&a.w*a.d<b.w*b.d)[a,b]=[b,a];
  add(a,b,polys.get(a.id),polys.get(b.id),Math.max(p[0],q[0]),Math.min(p[1],q[1]));
 }
 const devices=scene.devices.filter(d=>d.kind!=='pcc').map(d=>{const at=deviceSupport(scene,d),y=at?.y??0;return {d,at:at?.building.id,poly:deviceFootprint(d),range:[y,y+deviceSize(d)[1]]};});
 for(const [i,x]of devices.entries()){
  const [w,,depth]=deviceSize(x.d),least=Math.max(.02,w*depth*.1);
  for(const y of devices.slice(i+1))if(!!x.d.indoor===!!y.d.indoor&&meets(x.range,y.range))add(x.d,y.d,x.poly,y.poly,Math.max(x.range[0],y.range[0]),Math.min(x.range[1],y.range[1]),least);
  if(x.d.indoor)continue;
  for(const b of scene.buildings)if(b.id!==x.at&&meets(span(b),x.range))add(b,x.d,polys.get(b.id),x.poly,x.range[0],x.range[1],least);
 }
 return out;
}
const hull=points=>{
 const p=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1]),turn=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
 const half=list=>{const out=[];for(const q of list){while(out.length>1&&turn(out.at(-2),out.at(-1),q)<=0)out.pop();out.push(q);}out.pop();return out;};
 return [...half(p),...half(p.reverse())];
};
/** The shortest way to push b out of a. */
export function pushOut(a,b){
 const A=hull(a),B=hull(b);let best=null;
 for(const poly of [A,B])for(let i=0;i<poly.length;i++){
  const p=poly[i],q=poly[(i+1)%poly.length],len=Math.hypot(q[0]-p[0],q[1]-p[1]);if(len<1e-6)continue;
  const n=[(q[1]-p[1])/len,(p[0]-q[0])/len],dot=v=>v[0]*n[0]+v[1]*n[1];
  const as=A.map(dot),bs=B.map(dot),ahead=Math.max(...as)-Math.min(...bs),back=Math.max(...bs)-Math.min(...as);
  for(const [by,s]of [[ahead,1],[back,-1]])if(by>0&&(!best||by<best.by))best={by,move:[n[0]*s*(by+.05),n[1]*s*(by+.05)]};
 }
 return best?.move??[0,0];
}
/** Footprint and name of whatever has this id. */
export function plotOf(scene,id){
 const b=scene.buildings.find(o=>o.id===id);if(b)return siteBuildingFootprint(b);
 const d=scene.devices.find(o=>o.id===id);return d?deviceFootprint(d):null;
}

const HOURS=[9,10,11,12,13,14,15];
/** Modules that lie in the shade of something for part of a midwinter day between 9 and 15. Rows of modules are not counted here: their distance follows the sun already. */
export function shadedModules(scene,layout,place,day='12-22'){
 const suns=HOURS.map(h=>sunPosition(place,day,h,true)).filter(s=>s.altitude>1).map(s=>{const flat=Math.hypot(s.vector[0],s.vector[2]);return {dir:[s.vector[0]/flat,s.vector[2]/flat],rise:s.vector[1]/flat};});
 const walls=[];
 const ring=(poly,height,own,loop=true)=>{for(let i=0;i<poly.length-(loop?0:1);i++){const a=poly[i],b=poly[(i+1)%poly.length];walls.push({a,b,ya:height(a),yb:height(b),own});}};
 for(const b of scene.buildings){
  const poly=siteBuildingFootprint(b),wall=b.profile?.parapet&&closed(b)?b.profile.parapetHeight??.4:0;
  const top=([x,z])=>roofHeight(b,x,z)??(b.base??0)+b.h;
  ring(poly,top,wall?null:b.id);
  if(wall)walls.splice(walls.length-poly.length,poly.length,...walls.slice(-poly.length).map(w=>({...w,own:null,ya:w.ya+wall,yb:w.yb+wall})));
  if((b.profile?.roof??b.type)==='gable'){const ends=[-1,1].map(s=>localToWorld(b,s*b.w/2*.999,0));walls.push({a:ends[0],b:ends[1],ya:buildingTop(b),yb:buildingTop(b),own:b.id});}
  for(const s of siteRoofObstacles(b))ring(s,p=>top(p)+b.profile.stairwell.h,null);
 }
 for(const d of scene.devices){if(d.indoor)continue;const y=(deviceSupport(scene,d)?.y??0)+deviceSize(d)[1];ring(deviceFootprint(d),()=>y,null);}
 for(const e of scene.environment??[])if(e.kind==='tree'&&e.shape){const p=environmentProfile('tree',e.profile);ring(shapeOutline(e.shape),()=>p.height,null,e.shape.kind!=='line'||e.shape.closed);}
 const out=new Set();
 const hosts=new Map(scene.zones.map(z=>[z.id,z.buildingId]));
 for(const m of layout.modules){
  const host=hosts.get(m.zoneId);
  if(suns.some(({dir,rise})=>walls.some(w=>{
   if(w.own!==null&&w.own===host)return false;
   const ex=w.b[0]-w.a[0],ez=w.b[1]-w.a[1],den=dir[0]*ez-dir[1]*ex;if(Math.abs(den)<1e-9)return false;
   const px=w.a[0]-m.x,pz=w.a[1]-m.z,t=(px*ez-pz*ex)/den,s=(px*dir[1]-pz*dir[0])/den;
   return t>.05&&s>=0&&s<=1&&w.ya+(w.yb-w.ya)*s>m.y+t*rise+.03;
  })))out.add(m.id);
 }
 return out;
}
export {roofItems,pointInPolygon,planRectangle};
