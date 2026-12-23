import * as T from './vendor/three.module.js';
import {buildLocalModel} from './v47-local-models.js';
import {buildWindModel} from './v47-wind-model.js';
import {buildGridModel} from './v47-grid-models.js';
import {buildChargeModel} from './v47-charge-models.js';
import {planRoutes} from './v47-routes.js';
import {layers} from './v47-systems-core.js';

const widths={wind:5,pv:4.6,thermal:6,nuclear:6,hydro:6,pumped:6,bio:5,transmission:5,stepup:5,ehv500:6,hv220:5,hv110:4.8,stepdown:4.6,agri:4,industry:4.5,commercial:4,residential:4,integrated:5,dispatch:3.5,storage:2.05,inverter:1.7,pcs:1.9,transformer:2.45,switch:1.65,bus:2.2,load:3.4,grid:2.2,diesel:3.5,ev:3.7,charger:1.35,'ac-evse':1.3,'charge-cabinet':2.1,v2g:1.7,obc:1.35,'ev-battery':2,'charge-ems':1.7};
const vector=p=>new T.Vector3(...p);
const macroScale={pv:1.23,wind:1.12,thermal:1.36,nuclear:1.36,hydro:1.36,pumped:1.34,bio:1.28,stepup:1.22,ehv500:1.24,hv220:1.24,hv110:1.23,stepdown:1.20,agri:1.12,industry:1.16,commercial:1.14,residential:1.12,storage:.80,charger:.75,v2g:.75};
const microScale={pv:1.19,wind:1.08,load:1.18,grid:.88,bus:.90,charger:.93,storage:.91};
function visualSize(model,node){return model.group==='grid'?(macroScale[node.kind]??1):model.group==='microgrid'?(microScale[node.kind]??1):1;}
function visualPosition(model,n){
 const [x,z]=n.position;
 return model.group==='microgrid'?[x*.98,z*.89]:model.group==='grid'?[x*.96,z]:[x,z];
}
// Both conductors fit in the clearance tested for the route centre. Phase labels
// in the teaching display are not conductor specifications.
function dcPair(points,sign){
 const step=(a,b)=>{const dx=b[0]-a[0],dz=b[2]-a[2],len=Math.hypot(dx,dz);return len>1e-7?[-dz/len,dx/len]:null;};
 return points.map((p,i)=>{
  let prev=null,next=null;
  for(let j=i;j>0&&!prev;j--)prev=step(points[j-1],points[j]);
  for(let j=i;j<points.length-1&&!next;j++)next=step(points[j],points[j+1]);
  const a=prev??next??[1,0],b=next??a,dot=a[0]*b[0]+a[1]*b[1],k=.046*sign/(dot<-.6?1:1+dot);
  const normal=dot<-.6?a:[a[0]+b[0],a[1]+b[1]];
  return [p[0]+k*normal[0],p[1],p[2]+k*normal[1]];
 });
}
export function buildOverviewGeometry(model){
 const root=new T.Group(),assets=new Map(),links=new Map(),parts=[],rotors=[];
 const materials=new Map(),volumes=new Map();
 const mat=(key,init)=>{
  if(!materials.has(key))materials.set(key,new T.MeshStandardMaterial(init));
  return materials.get(key);
 };
 const mountMat=mat('terminal-mount',{color:0x73828c,roughness:.72,metalness:.25});
 const post=(name,x0,x1,r,m)=>{
  const a=vector(x0),b=vector(x1),dv=b.clone().sub(a);
  if(dv.length()<1e-7)return null;
  const o=new T.Mesh(new T.CylinderGeometry(r,r,dv.length(),8),m);
  o.name=name;o.position.copy(a).addScaledVector(dv,.5);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dv.normalize());return o;
 };
 for(const n of model.nodes){
  const name=n.kind==='switchgear'?'switch':n.kind;
  const group=new T.Group(),asset=name==='wind'?buildWindModel(T):buildGridModel(T,name)??buildChargeModel(T,name)??buildLocalModel(T,name);
  if(!asset)throw Error('缺少可辨识模型：'+n.kind);
  group.name=n.label;group.userData.nodeId=n.id;group.add(asset);root.add(group);
  let b=new T.Box3().setFromObject(asset,true);
  const size=b.getSize(new T.Vector3()),cc=b.getCenter(new T.Vector3());
  const position=visualPosition(model,n),scale=visualSize(model,n)*(n.size??widths[name]??2.5)/Math.max(size.x,size.z);
  asset.scale.setScalar(scale);
  const offset=name==='wind'?new T.Vector3(0,b.min.y,0):new T.Vector3(cc.x,b.min.y,cc.z);
  asset.position.copy(offset).multiplyScalar(-scale);
  group.position.set(position[0],0,position[1]);group.updateMatrixWorld(true);
  b=new T.Box3().setFromObject(group,true);
  const dim=b.getSize(new T.Vector3()),track=[];
  if(asset.userData.rotor){rotors.push(asset.userData.rotor);}
  if(name==='transmission'){
   asset.traverse(o=>{
    if(o.isMesh&&o.name==='导线短段')track.push(o.getWorldPosition(new T.Vector3()).toArray());
   });
   track.sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
  }
  const towerPort=asset.userData.electricalPort?asset.localToWorld(vector(asset.userData.electricalPort.position??asset.userData.electricalPort)).toArray():null;
  let vehiclePort=null;
  if(name==='ev'){
   const inlet=asset.getObjectByName('车辆充电插座');if(!inlet)throw Error('车辆模型缺少充电口');
   const shell=new T.Box3().setFromObject(inlet,true),center=shell.getCenter(new T.Vector3());
   vehiclePort=[shell.min.x,center.y,center.z];
  }
  const footprint=name==='wind'?[1.3*scale,1.2*scale]:[dim.x,dim.z];
  const positioned={...n,position,footprint};parts.push(positioned);volumes.set(n.id,b);
  assets.set(n.id,{def:n,group,body:asset,position,height:dim.y,towerPort,vehiclePort,track,labels:[position[0],b.max.y+.23,position[1]]});
 }
 function receiverBridge(terminal,node){
  const p=node.vehiclePort,b=volumes.get(node.def.id),c=b.getCenter(new T.Vector3());
  const [x,y,z]=terminal,left=b.min.x-.16,right=b.max.x+.16,front=b.max.z+.16,back=b.min.z-.16;
  const planar=[[b.min.x,'left'],[b.max.x,'right'],[b.min.z,'back'],[b.max.z,'front']].sort((a,b)=>Math.abs(a[0]-(a[1]==='left'||a[1]==='right'?x:z))-Math.abs(b[0]-(b[1]==='left'||b[1]==='right'?x:z)));
  const face=planar[0][1],side=face==='back'?back:face==='front'?front:z>c.z?front:back;
  const around=face==='left'?[[left,y,z]]:
   face==='right'?[[right,y,z],[right,y,side],[left,y,side]]:[[x,y,side],[left,y,side]];
  return [...around,[left,y,p[2]],[left,p[1],p[2]],p];
 }
 const routeData=planRoutes(parts,model.edges);
 for(const route of routeData){
  const e=route.edge,a=assets.get(e.from),b=assets.get(e.to),segments=new T.Group();segments.name=e.label??layers[e.type].title;segments.userData.edgeId=e.id;root.add(segments);
  const l=layers[e.type],color=l.color,primary=e.type==='ac'||e.type==='dc',
   wire=mat(e.type,{color,roughness:.66,emissive:color,emissiveIntensity:.18}),
   off=mat(e.type+'-off',{color:0xa0a9ae,roughness:.84});
  const plan=route.points.map(p=>[...p]);
  if(primary&&a.towerPort){const p=a.towerPort;plan.unshift(p,[p[0],plan[0][1],p[2]]);}
  if(primary&&b.towerPort){const p=b.towerPort;plan.push([p[0],plan.at(-1)[1],p[2]],p);}
  if(e.type==='dc'&&a.vehiclePort)plan.unshift(...receiverBridge(plan[0],a).reverse());
  if(e.type==='dc'&&b.vehiclePort)plan.push(...receiverBridge(plan.at(-1),b));
  const spans=[];
  const overhead=e.type==='ac'&&(a.track.length||b.track.length);
  if(overhead){
   const tower=a.track.length?a:b,atStart=a===tower,other=atStart?b:a,ends=atStart?plan.at(-1):plan[0];
   const to=atStart?1:-1,towerX=tower.position[0];
   const three=tower.track.filter(p=>p[0]>towerX);
   for(const [i,p] of three.entries()){
    const end=[ends[0]+(i-1)*.52,Math.min(other.height+.88,3.8),ends[2]];
    const pts=[];
    for(let k=0;k<=24;k++){const t=k/24,point=p.map((v,j)=>v+(end[j]-v)*t);point[1]-=.47*4*t*(1-t);pts.push(point);}
    const q=atStart?pts:pts.reverse();spans.push(q);
    const foot=end[1]-.4;
    const mast=post('站端门架金属支承',[end[0],.04,end[2]],[end[0],foot,end[2]],.052,mountMat);if(mast)segments.add(mast);
    const ceramic=mat('station-insulator',{color:0xf0e7d4,roughness:.47}),stem=post('站端绝缘支柱',[end[0],foot,end[2]],[end[0],end[1],end[2]],.048,ceramic);if(stem)segments.add(stem);
    for(let stack=1;stack<=5;stack++){
     const y=foot+.058*stack,disc=post('站端绝缘伞裙',[end[0],y,end[2]],[end[0],y+.027,end[2]],.09,ceramic);if(disc)segments.add(disc);
    }
    const neck=post('悬垂过渡端',[p[0],p[1],p[2]],[p[0],p[1]+.12,p[2]],.046,mountMat);if(neck)segments.add(neck);
   }
  }
  if(!spans.length){spans.push(plan);
   for(const [node,ep] of [[a,plan[0]],[b,plan.at(-1)]]){
    if(node.towerPort&&primary)continue;
    if(node.vehiclePort&&e.type==='dc'){
     const p=node.vehiclePort,head=post('车辆插接头',[p[0]-.16,p[1],p[2]],p,.096,mountMat);if(head)segments.add(head);
     continue;
    }
    if(!primary)continue;
    const p=ep,stem=post('设备边界接线座',[p[0],.03,p[2]],p,.071,mountMat);if(stem)segments.add(stem);
    const o=new T.Mesh(new T.SphereGeometry(.082,9,6),mountMat);o.position.set(...p);segments.add(o);
   }
  }
  const wireMeshes=[],negative=e.type==='dc'?mat('dc-negative',{color:layers.dc.negative,roughness:.66}):null;
  const conductorPaths=e.type==='dc'?[{points:dcPair(plan,1),material:wire,pole:'+'},{points:dcPair(plan,-1),material:negative,pole:'−'}]:spans.map(points=>({points,material:wire,pole:null}));
  const addWire=(o,m)=>{if(!o)return;o.userData.liveMaterial=m;segments.add(o);wireMeshes.push(o);};
  for(const {points:pts,material,pole} of conductorPaths)for(let k=1;k<pts.length;k++){
   const p=pts[k-1],q=pts[k],r=e.type==='dc'?.027:primary?(overhead?.045:.057):.041;
   if(e.type==='data'){
    const bv=vector(q),av=vector(p),delta=bv.clone().sub(av),len=delta.length();
    for(let s=0;s<len;s+=.73)addWire(post('通信短划线',av.clone().addScaledVector(delta,s/len).toArray(),av.clone().addScaledVector(delta,Math.min(len,s+.42)/len).toArray(),r,material),material);
   }else{
    addWire(post(pole?'直流 '+pole:e.type==='ac'?'交流线束':'综合能源关系',p,q,r,material),material);
    if(!overhead&&k<pts.length-1){const n=new T.Mesh(new T.SphereGeometry(r,8,5),material);n.position.set(...q);addWire(n,material);}
   }
  }
  const path=new T.CurvePath();
  spans[0].slice(1).forEach((p,i)=>{const q=spans[0][i];if(vector(p).distanceTo(vector(q))>1e-6)path.add(new T.LineCurve3(vector(q),vector(p)));});
  const particles=new T.Group();const balls=[];
  if(primary&&path.curves.length)for(let i=0;i<2;i++){const dot=new T.Mesh(new T.SphereGeometry(.148,8,6),mat(e.type+'-animated',{color,emissive:color,emissiveIntensity:.70,roughness:.55}));particles.add(dot);balls.push(dot);}
  segments.add(particles);links.set(e.id,{edge:e,segments,wire,off,wireMeshes,path,balls,particles,plans:spans,conductorPaths,route});
 }
 const bounds=new T.Box3().setFromObject(root,true);
 const disposable=new Set();root.traverse(o=>{if(o.geometry)disposable.add(o.geometry);if(o.material)disposable.add(o.material);});
 materials.forEach(m=>disposable.add(m));
 return {root,assets,links,volumes,parts,rotors,bounds,dispose(){for(const r of disposable)r.dispose();root.clear();root.removeFromParent();}};
}
