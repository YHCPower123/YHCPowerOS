import * as T from './vendor/three.module.js';
export const foundationLimits=Object.freeze({minHeight:.35,maxHeight:2,defaultHeight:.5});
export function resolveFoundationOptions(search=''){
 const q=new URLSearchParams(search),equipment=['cabinet','container'].includes(q.get('equipment'))?q.get('equipment'):'cabinet',type=['concrete','steel'].includes(q.get('type'))?q.get('type'):'concrete';
 const raw=q.get('height'),value=raw===null||raw.trim()===''?NaN:Number(raw);
 const height=Number.isFinite(value)?Math.max(foundationLimits.minHeight,Math.min(foundationLimits.maxHeight,value)):foundationLimits.defaultHeight;
 return {equipment,type,height};
}
/** Reusable mechanical display only. Origin is grade level (Y=0); height is the
 * actual device-bottom elevation. The source Object3D is cloned, not edited.
 * This does not choose structural member sizes, ground bearing or anchor design.
 */
export function buildStorageFoundation({equipment='cabinet',type='concrete',height=.5,deviceSource}={}){
 if(!['cabinet','container'].includes(equipment)||!['concrete','steel'].includes(type)||!Number.isFinite(height)||height<foundationLimits.minHeight||height>foundationLimits.maxHeight)throw Error('基础类型、设备或展示高度无效');
 if(equipment==='cabinet'&&!deviceSource?.isObject3D)throw Error('柜体需要既有设备模型，不能以空占位体声称真实接触');
 const root=new T.Group(),device=new T.Group(),foundation=new T.Group(),grade=new T.Group();root.name='储能设备基础 · 几何教学';device.name='设备副本';foundation.name=type==='concrete'?'混凝土承台示意':'钢架承台示意';grade.name='地坪参考';root.add(device,foundation,grade);
 const geometries=new Set(),materials=new Set(),unit=new T.BoxGeometry(1,1,1);geometries.add(unit);
 const mat=(color,metalness=0)=>{const m=new T.MeshStandardMaterial({color,metalness,roughness:.63});materials.add(m);return m;};
 const concrete=mat(0xb6c3c9),steel=mat(0x648596,.45),deckMaterial=mat(0x8da7b5,.35),pale=mat(0xe5edf1,.15),dark=mat(0x3c6174,.15),accent=mat(0x4099a3,.2),ground=mat(0xe0e9e9);
 const box=(parent,name,position,size,material)=>{const m=new T.Mesh(unit,material);m.name=name;m.position.fromArray(position);m.scale.fromArray(size);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;};
 if(deviceSource){const copy=deviceSource.clone(true);copy.traverse(o=>{if(o.isMesh){o.material=Array.isArray(o.material)?o.material.map(m=>{const c=m.clone();materials.add(c);return c;}):(()=>{const c=o.material.clone();materials.add(c);return c;})();o.castShadow=true;o.receiveShadow=true;}});device.add(copy);}
 else{
  // Neutral battery container envelope: no manufacturer dimensions, capacity,
  // fire certification or internal battery/PCS completeness is implied.
  box(device,'程序电池舱壳',[0,1.38,0],[6.1,2.44,2.5],pale);
  for(const z of [-1.05,1.05])box(device,'舱底纵向底梁 '+z,[0,.08,z],[6.1,.16,.18],steel);
  for(const x of [-1.53,1.53]){box(device,'电池舱门 '+x,[x,1.43,1.262],[3,.12+2.05,.024],pale);box(device,'舱门识别带 '+x,[x,2.2,1.28],[2.75,.12,.012],accent);box(device,'舱门把手 '+x,[x+.12,1.3,1.30],[.035,.35,.055],dark);}
  for(let x=-2.8;x<3;x+=.4)box(device,'侧壁加强纹 '+x,[x,1.43,-1.26],[.032,2.1,.02],deckMaterial);
 }
 root.updateMatrixWorld(true);const initial=new T.Box3().setFromObject(device,true),center=initial.getCenter(new T.Vector3()),size=initial.getSize(new T.Vector3());
 if(initial.isEmpty()||!size.toArray().every(v=>Number.isFinite(v)&&v>0))throw Error('设备几何包络无效');
 device.position.set(-center.x,height-initial.min.y,-center.z);
 const w=size.x+.30,d=size.z+.30,parts={deck:[],beams:[],columns:[],baseplates:[],footings:[]},joints=[];
 let top;
 if(type==='concrete'){
  top=box(foundation,'混凝土承台',[0,height/2,0],[w,height,d],concrete);parts.footings.push(top);
 }else{
  const deckH=.04,beamH=.10,footH=.10,plateH=.02,beamBottom=height-deckH-beamH,columnBottom=footH+plateH,columnH=beamBottom-columnBottom;
  top=box(foundation,'钢平台上承面',[0,height-deckH/2,0],[w,deckH,d],deckMaterial);parts.deck.push(top);
  const xs=equipment==='container'?[-w*.36,0,w*.36]:[-w*.30,w*.30];
  for(const [i,x]of xs.entries()){
   const beam=box(foundation,'钢架横梁 '+i,[x,beamBottom+beamH/2,0],[.11,beamH,d],steel);parts.beams.push(beam);joints.push({lower:beam,upper:top});
   for(const [j,z]of [-d*.32,d*.32].entries()){
    const id=i+'-'+j,foot=box(foundation,'落地混凝土垫座 '+id,[x,footH/2,z],[.29,footH,.29],concrete),plate=box(foundation,'柱脚底板 '+id,[x,footH+plateH/2,z],[.20,plateH,.20],steel),column=box(foundation,'钢架立柱 '+id,[x,columnBottom+columnH/2,z],[.09,columnH,.09],steel);
    parts.footings.push(foot);parts.baseplates.push(plate);parts.columns.push(column);joints.push({lower:foot,upper:plate},{lower:plate,upper:column},{lower:column,upper:beam});
   }
  }
 }
 const groundMesh=box(grade,'地坪参考面 · Y = 0',[0,-.04,0],[w+2.2,.08,d+2.2],ground);groundMesh.castShadow=false;
 root.updateMatrixWorld(true);
 const deviceBounds=new T.Box3().setFromObject(device,true),foundationBounds=new T.Box3().setFromObject(foundation,true),ray=new T.Raycaster(),contacts=[];
 device.traverse(mesh=>{
  if(!mesh.isMesh)return;const b=new T.Box3().setFromObject(mesh,true);if(Math.abs(b.min.y-height)>1e-5)return;
  const xs=[b.min.x*.75+b.max.x*.25,b.min.x*.25+b.max.x*.75],zs=[b.min.z*.75+b.max.z*.25,b.min.z*.25+b.max.z*.75];
  for(const x of xs)for(const z of zs){
   ray.set(new T.Vector3(x,height-.001,z),new T.Vector3(0,1,0));ray.near=0;ray.far=.003;
   const a=ray.intersectObject(mesh,false).find(h=>Math.abs(h.point.y-height)<1e-5);if(!a)continue;
   ray.set(new T.Vector3(x,height+.001,z),new T.Vector3(0,-1,0));const b=ray.intersectObject(top,false).find(h=>Math.abs(h.point.y-height)<1e-5);if(!b)continue;
   contacts.push({devicePoint:a.point.toArray(),supportPoint:b.point.toArray(),deviceMesh:mesh.name,supportMesh:top.name});
  }
 });
 const touch=(a,b)=>{const x=new T.Box3().setFromObject(a,true),y=new T.Box3().setFromObject(b,true);return Math.abs(x.max.y-y.min.y)<1e-6&&Math.min(x.max.x,y.max.x)>Math.max(x.min.x,y.min.x)&&Math.min(x.max.z,y.max.z)>Math.max(x.min.z,y.min.z);};
 const checks=[
  {id:'device-bottom',ok:Math.abs(deviceBounds.min.y-height)<1e-6,label:'设备真实底面随高度抬升'},
  {id:'surface-contact',ok:contacts.length>=4,label:'底面与承面实体射线采样接触'},
  {id:'support-chain',ok:joints.every(j=>touch(j.lower,j.upper)),label:'上承台 / 横梁 / 立柱 / 底板 / 垫座无竖向空隙'},
  {id:'grade-contact',ok:parts.footings.every(f=>touch(groundMesh,f)),label:'每个基础或垫座落在地坪参考面'}
 ];
 const metadata={engineeringApproved:false,sourceGLBUnchanged:true,heightMeaning:'grade-to-device-bottom',coordinateFrame:'foundation-root-local (origin at grade)',scope:'仅验证当前数字几何的采样接触与承接关系；不验证地基承载、钢结构强度、稳定性、抗震、抗风、防洪、防腐、锚栓或施工合规。',deviceBasis:deviceSource?'既有 GLB 副本，未修改源资产；数字包络非实物规格':'中性程序电池舱；外形不是厂家产品或容量依据',foundationBasis:'新建展示几何；梁柱截面与垫座尺寸未进行结构选型',units:'m'};
 let disposed=false;return {root,device,foundation,grade,parts,contacts,checks,parameters:{equipment,type,height},bounds:{device:deviceBounds,foundation:foundationBounds,all:new T.Box3().setFromObject(root,true)},metadata,dispose(){if(disposed)return;disposed=true;root.removeFromParent();for(const g of geometries)g.dispose();for(const m of materials)m.dispose();}};
}
