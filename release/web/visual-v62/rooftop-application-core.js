import * as T from './vendor/three.module.js';
import {buildPvApplication} from './pv-application-core.js';
const V=(...p)=>new T.Vector3(...p);
const norm=s=>String(s).replace(/[^a-z0-9]/gi,'').toLowerCase();
const check=(id,label,ok,message,value,unit)=>({id,label,ok,message,value,unit});
function meshes(root,prefix){const out=[];root.traverse(o=>{if(o.isMesh&&norm(o.name).startsWith(norm(prefix)))out.push(o)});return out}
function vertices(object,frame=null){object.updateWorldMatrix(true,false);const points=[],a=object.geometry?.attributes.position;if(!a)return points;for(let i=0;i<a.count;i++){const p=V().fromBufferAttribute(a,i).applyMatrix4(object.matrixWorld);if(frame)frame.worldToLocal(p);points.push(p)}return points}
function visible(o,root){for(let p=o;p;p=p.parent){if(!p.visible)return false;if(p===root)break}return true}
function contentMeshes(root){const out=[];root.traverse(o=>{if(o.isMesh&&visible(o,root)&&!o.userData.assemblyGeneratedVisualOnly)out.push(o)});return out}
function contentPoints(root,frame){return contentMeshes(root).flatMap(o=>vertices(o,frame))}
function box(points){if(!points.length)throw Error('几何点缺失');return new T.Box3().setFromPoints(points)}
function signedDistance(p,plane){return plane.normal.dot(p)-plane.constant}
export function inspectFlatRoof(building){
 building.updateWorldMatrix(true,true);const slab=meshes(building,'Flat roof slab');
 if(slab.length!==1)throw Error('本批仅支持具有唯一 Flat roof slab 的真实平屋面；坡屋面不可强套配重支架');
 const surface=slab[0],parapets=meshes(building,'Parapet');if(parapets.length!==4)throw Error('需要四面可识别女儿墙，不能猜测安装边界');
 surface.geometry.computeBoundingBox();const bounds=surface.geometry.boundingBox.clone(),centre=bounds.getCenter(V());
 const walls=parapets.map(mesh=>({mesh,bounds:box(vertices(mesh,surface))}));
 let minX=bounds.min.x,maxX=bounds.max.x,minZ=bounds.min.z,maxZ=bounds.max.z;
 for(const wall of walls){const s=wall.bounds.getSize(V()),c=wall.bounds.getCenter(V());if(s.x<s.z){if(c.x<centre.x)minX=Math.max(minX,wall.bounds.max.x);else maxX=Math.min(maxX,wall.bounds.min.x)}else{if(c.z<centre.z)minZ=Math.max(minZ,wall.bounds.max.z);else maxZ=Math.min(maxZ,wall.bounds.min.z)}}
 if(minX>=maxX||minZ>=maxZ)throw Error('屋面内部边界无效');
 const m=surface.matrixWorld,xScale=V(1,0,0).applyMatrix3(new T.Matrix3().setFromMatrix4(m)).length(),zScale=V(0,0,1).applyMatrix3(new T.Matrix3().setFromMatrix4(m)).length();
 const normal=V(0,1,0).applyMatrix3(new T.Matrix3().getNormalMatrix(m)).normalize(),topWorld=surface.localToWorld(V(centre.x,bounds.max.y,centre.z));
 return {surface,walls,bounds,inner:{minX,maxX,minZ,maxZ},worldScale:{x:xScale,z:zScale},plane:{normal,constant:normal.dot(topWorld),point:topWorld}};
}
function buildLegacyRooftopApplication({buildingSource,buildingId='flat-building',buildingScale=[1,1,1],roofOffset=[0,0],edgeMargin=.3,heightOffset=0,position=[0,0,0],yaw=0,...pvOptions}={}){
 if(buildingId!=='flat-building')throw Error('本批仅支持平屋顶；坡屋顶/瓦屋顶尚无兼容安装方案');
 if(!buildingSource?.isObject3D)throw Error('缺少建筑GLB');
 if(!Array.isArray(buildingScale)||buildingScale.length!==3||!buildingScale.every(n=>Number.isFinite(n)&&n>0))throw Error('建筑视觉比例须三个正有限数');
 if(!Array.isArray(roofOffset)||roofOffset.length!==2||!roofOffset.every(Number.isFinite)||!Number.isFinite(edgeMargin)||edgeMargin<0||!Number.isFinite(heightOffset)||!Array.isArray(position)||position.length!==3||!position.every(Number.isFinite)||!Number.isFinite(yaw))throw Error('屋顶偏移、边距或场景变换无效');
 const root=new T.Group();root.name='Flat rooftop PV teaching application';const building=buildingSource.clone(true);building.scale.multiply(V(...buildingScale));root.add(building);root.position.fromArray(position);root.rotation.y=T.MathUtils.degToRad(yaw);root.updateMatrixWorld(true);inspectFlatRoof(building);
 const pv=buildPvApplication({...pvOptions,position:[0,0,0],yaw:0});pv.metadata.remainingUnverified=pv.metadata.remainingUnverified.filter(s=>!s.includes('逆变器挂装'));pv.metadata.remainingUnverified.push('已生成教学逆变器支架，真实固定结构/螺钉/强度仍未验证');root.add(pv.root);
 const oldReference=pv.root.getObjectByName('公共参考平屋面（非建筑产品）');if(oldReference)oldReference.visible=false;
 const stand=new T.Group();stand.name='派生逆变器教学立柱支座（非厂家安装架）';pv.root.add(stand);
 const standNames=['左立柱','右立柱','左底板','右底板','横梁','左教学接触垫','右教学接触垫'],standParts=standNames.map(name=>{const m=new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial({color:0x657581,metalness:.65,roughness:.5}));m.name=name;m.userData.rooftopGenerated=true;stand.add(m);return m});
 const footMeshes=()=>pv.modules.flatMap(m=>meshes(m.assembly.mount,'Concrete ballast'));
 const cabinetFeet=()=>meshes(pv.distribution,'Concrete foot');
 const result={root,pv,building,checks:[],anchors:[],connections:pv.connections,metadata:{scope:'平屋面真实几何定位教学样例，不是结构/防水或电气安装合格证明',buildingId,buildingScale:[...buildingScale],roofOffset:[...roofOffset],edgeMargin,heightOffset,edgeMarginMeaning:'用户可调示意边距，不是规范退让距离',layoutCoordinateSystem:'application-root-local-before-overall-transform',anchorsCoordinateSystem:'world',positionUnit:'metre',yawUnit:'degrees',sourceGLBUnchanged:true,referencePlateHidden:true,inverterSupport:'自建教学立柱/垫块只依包围面定位，不是厂家安装架或已验证固定结构',remainingUnverified:['建筑承载、配重/风荷载、锚固、防水和排水维护','教学逆变器支座的结构、螺栓和真实接触面积','全网格碰撞、电气额定参数、保护、接地与施工条件']},updateConnections,placeOnRoof,dispose};
 function updateStand(){
  root.updateMatrixWorld(true);const inv=box(contentPoints(pv.inverter,pv.root)),c=inv.getCenter(V()),s=inv.getSize(V()),feet=footMeshes().flatMap(o=>vertices(o,pv.root)),base=box(feet).min.y;
  const postTop=inv.max.y+.05,postHeight=Math.max(.05,postTop-base),xDelta=s.x/2+.08,padDelta=Math.max(.06,s.x*.3),z=inv.min.z-.06;
  const specs=[[c.x-xDelta,base+postHeight/2,z,.04,postHeight,.04],[c.x+xDelta,base+postHeight/2,z,.04,postHeight,.04],[c.x-xDelta,base+.015,z,.16,.03,.16],[c.x+xDelta,base+.015,z,.16,.03,.16],[c.x,c.y,z,2*xDelta+.08,.04,.04],[c.x-padDelta,c.y,inv.min.z-.02,.06,.06,.04],[c.x+padDelta,c.y,inv.min.z-.02,.06,.06,.04]];
  specs.forEach((s,i)=>{standParts[i].position.set(...s.slice(0,3));standParts[i].scale.set(...s.slice(3))});stand.updateMatrixWorld(true);
  result.metadata.teachingStand={baseY:base,postHeight,coordinateSystem:'pv-application-local',contactReference:'逆变器几何包围面，未验证真实后板/固定孔/接触面积',snapshot:'支座上次显式生成参数，当前几何状态以实时检查为准'};
 }
 function placeOnRoof(){
  pv.root.position.set(0,0,0);root.updateMatrixWorld(true);updateStand();pv.updateConnections();if(oldReference)oldReference.visible=false;
  const roof=inspectFlatRoof(building),content=contentPoints(pv.root,root).concat(pv.connections.flatMap(c=>c.points.map(p=>root.worldToLocal(V(...p))))),b=box(content),feet=box(footMeshes().flatMap(o=>vertices(o,root)));
  const centre=roof.surface.localToWorld(V((roof.inner.minX+roof.inner.maxX)/2,roof.bounds.max.y,(roof.inner.minZ+roof.inner.maxZ)/2));root.worldToLocal(centre);
  pv.root.position.set(centre.x-(b.min.x+b.max.x)/2+roofOffset[0],centre.y-feet.min.y+heightOffset,centre.z-(b.min.z+b.max.z)/2+roofOffset[1]);root.updateMatrixWorld(true);return updateConnections();
 }
 function updateConnections(options={}){
  if(options.reposition===true){if(Object.hasOwn(options,'allowTeachingAssignment'))pv.updateConnections({allowTeachingAssignment:options.allowTeachingAssignment});return placeOnRoof();}
  root.updateMatrixWorld(true);if(options.rebuildStand===true)updateStand();pv.updateConnections(options);if(oldReference)oldReference.visible=false;
  const roof=inspectFlatRoof(building),marginX=edgeMargin/roof.worldScale.x,marginZ=edgeMargin/roof.worldScale.z,allowed={minX:roof.inner.minX+marginX,maxX:roof.inner.maxX-marginX,minZ:roof.inner.minZ+marginZ,maxZ:roof.inner.maxZ-marginZ};
  const geometry=contentMeshes(pv.root),worldPoints=geometry.flatMap(o=>vertices(o)),cablePoints=pv.connections.flatMap(c=>c.points.map(p=>V(...p))),all=worldPoints.concat(cablePoints),local=all.map(p=>roof.surface.worldToLocal(p.clone()));
  const minimumClearance=local.reduce((m,p)=>Math.min(m,(p.x-allowed.minX)*roof.worldScale.x,(allowed.maxX-p.x)*roof.worldScale.x,(p.z-allowed.minZ)*roof.worldScale.z,(allowed.maxZ-p.z)*roof.worldScale.z),Infinity);
  const base=footMeshes().map(o=>{const distances=vertices(o).map(p=>signedDistance(p,roof.plane));return {node:o.name,min:Math.min(...distances),max:Math.max(...distances)}});
  const cabinet=cabinetFeet().map(o=>Math.min(...vertices(o).map(p=>signedDistance(p,roof.plane))));
  const baseError=Math.max(...base.map(b=>Math.abs(b.min))),cabinetError=cabinet.length?Math.max(...cabinet.map(Math.abs)):Infinity,minHeight=worldPoints.reduce((m,p)=>Math.min(m,signedDistance(p,roof.plane)),Infinity);
  const candidates=[];for(const object of geometry){const b=box(vertices(object,roof.surface));for(const wall of roof.walls){const overlap=b.clone().intersect(wall.bounds);if(!overlap.isEmpty()){const s=overlap.getSize(V());if(s.x>1e-5&&s.y>1e-5&&s.z>1e-5)candidates.push({object:object.name,parapet:wall.mesh.name,overlapRoofLocal:s.toArray()})}}}
  const ray=new T.Raycaster(),wireHits=[],standWireHits=[];for(const c of pv.connections)for(let i=1;i<c.points.length;i++){const a=V(...c.points[i-1]),b=V(...c.points[i]),v=b.clone().sub(a),len=v.length();if(len<2e-5)continue;ray.set(a,v.normalize());ray.near=1e-5;ray.far=len-1e-5;for(const hit of ray.intersectObjects(roof.walls.map(w=>w.mesh),false))wireHits.push({connection:c.id,segment:i-1,wall:hit.object.name,position:hit.point.toArray()});for(const hit of ray.intersectObjects(standParts,false))standWireHits.push({connection:c.id,segment:i-1,part:hit.object.name,position:hit.point.toArray()})}
  const standBottom=Math.min(...vertices(standParts[2]).concat(vertices(standParts[3])).map(p=>signedDistance(p,roof.plane)));
  const invBox=box(contentPoints(pv.inverter,pv.root)),padBoxes=[standParts[5],standParts[6]].map(o=>box(vertices(o,pv.root))),backError=Math.max(...padBoxes.map(b=>Math.abs(b.max.z-invBox.min.z))),padsWithin=padBoxes.every(b=>b.min.x>=invBox.min.x-1e-5&&b.max.x<=invBox.max.x+1e-5&&b.min.y>=invBox.min.y-1e-5&&b.max.y<=invBox.max.y+1e-5);

  const rootUp=V(0,1,0).applyMatrix3(new T.Matrix3().getNormalMatrix(pv.root.matrixWorld)).normalize(),angle=T.MathUtils.radToDeg(rootUp.angleTo(roof.plane.normal));
  result.checks=[check('roof-type','识别真实平屋面及女儿墙',true,'仅支持已识别的平屋面，不强套坡屋面。'),check('roof-horizontal','屋面与布置基面法向',angle<.05,'不自动把配重架强贴倾斜屋面。',angle,'°'),check('roof-boundary','设备与线缆在女儿墙内部示意边距内',minimumClearance>=-1e-5,'超出则警告，不缩小/裁剪模型。边距不是规范值。',minimumClearance,'m'),check('roof-ballast-contact','实际配重底部对屋面高度',baseError<1e-4,'真实底部投影，不证明接触面积/承载/防水。',baseError,'m'),check('roof-cabinet-contact','配电柜实际底脚对屋面高度',cabinetError<1e-4,'柜底放置高度验证，不证明屋顶设备布置或电气设计合格。',Number.isFinite(cabinetError)?cabinetError:null,'m'),check('roof-floor-penetration','可见设备顶点不低于屋面',minHeight>=-1e-4,'仅顶点投影筛查，不代表完整网格碰撞。',minHeight,'m'),check('parapet-overlap','设备与女儿墙包络相交候选',candidates.length===0,'仅真实网格顶点包络筛查；有候选须核查。',candidates.length,'处'),check('parapet-cable-hits','线段与女儿墙表面求交',wireHits.length===0,'只检查已画中心线，不含线径/净距/完整避障。',wireHits.length,'处'),check('teaching-stand-cable-hits','线段与教学支座表面求交',standWireHits.length===0,'新增立柱/横梁也参与中心线求交；不代表完整电缆净距或实体碰撞校核。',standWireHits.length,'处'),check('teaching-stand-base','教学逆变器支座底部对屋面',Math.abs(standBottom)<1e-4,'自建教学支座，不是厂家结构；固定位置只依包围面。',standBottom,'m'),check('teaching-stand-back','教学垫块对逆变器后侧极值',backError<1e-4&&padsWithin,'只验证真实设备包围面及垫块包络，不证明后板面接触/固定孔/螺钉或强度。',backError,'m'),check('roof-engineering','屋顶安装工程条件',false,'承载/风荷载/固定/防水/排水/工程电气均未验证。'),...pv.checks.filter(c=>c.id!=='inverter-support')];
  result.connections=pv.connections;result.anchors=[...pv.anchors,{name:'真实屋面顶面',position:roof.plane.point.toArray(),kind:'roof'},{name:'教学支座左底板',position:standParts[2].getWorldPosition(V()).toArray(),kind:'teaching-support'},{name:'教学支座右底板',position:standParts[3].getWorldPosition(V()).toArray(),kind:'teaching-support'}];
  result.metadata.roof={node:roof.surface.name,roofMeshLocalBounds:{min:roof.bounds.min.toArray(),max:roof.bounds.max.toArray()},inner:roof.inner,allowed,planeWorld:{point:roof.plane.point.toArray(),normal:roof.plane.normal.toArray()},marginCoordinateSystem:'roof mesh local bounds with edgeMargin converted from world metres',parapetCandidates:candidates,wireHits,teachingStandCableHits:standWireHits,baseContacts:base};
  result.metadata.pv=pv.metadata;result.metadata.visibleConnectionCount=pv.metadata.visibleConnectionCount;return result;
 }
 function dispose(){stand.traverse(o=>{if(o.userData.rooftopGenerated){o.geometry.dispose();o.material.dispose()}});stand.removeFromParent();pv.dispose();root.removeFromParent()}
 placeOnRoof();return result;
}


// V31 keeps the explicit V16 API for old fixtures; the household page always selects auto/manual.
import {buildAssembly,validateAssembly,disposeAssembly} from './assembly-core.js';
import {electricalCatalog} from './electrical-catalog.js';
import {getPortWorld} from './electrical-port-core.js';
export function buildRooftopApplication(options={}){
 return options.layoutMode===undefined?buildLegacyRooftopApplication(options):buildCalibratedRoof(options);
}
export const buildHouseholdApplication=buildRooftopApplication;
const boundsIn=(object,frame)=>box(contentPoints(object,frame));
function checkedNumber(n,min,max,label){if(!Number.isFinite(n)||n<min||n>max)throw Error(`${label}须为${min}–${max}内有限数`);return n}
function checkedTriple(a,min,max,label){if(!Array.isArray(a)||a.length!==3)throw Error(label+'须为三个数');a.forEach(n=>checkedNumber(n,min,max,label));return a}
function calibrated(source,target,name){
 const copy=source.clone(true),group=new T.Group();group.name=name;group.add(copy);group.updateMatrixWorld(true);
 const b=boundsIn(copy,group),s=b.getSize(V()),c=b.getCenter(V());if(s.toArray().some(n=>n<1e-5))throw Error(name+'源几何退化');
 copy.position.sub(V(c.x,b.min.y,c.z));group.scale.set(target[0]/s.x,target[1]/s.y,target[2]/s.z);group.updateMatrixWorld(true);
 return {root:group,sourceSize:s.toArray(),target:[...target],method:'完整源GLB可见网格外包络归一化；尾线等细部包含在外包络内，非厂家结构复刻'};
}
function buildCalibratedRoof({buildingSource,moduleSource,mountSource,inverterSource,distributionSource,buildingId='flat-building',mountId='tilt-mount',layoutMode='auto',count=12,width=1.134,length=1.762,thickness=.03,gap=.1,rowGap=.45,maintenanceGap=.8,edgeMargin=.3,roofOffset=[0,0],buildingSize=[10.3,6.95,8.335],inverterSize=[.365,.365,.156],cabinetSize=[.75,1,.32],adaptClamps=true,allowTeachingAssignment=false,position=[0,0,0],yaw=0}={}){
 if(buildingId!=='flat-building'||!['tilt-mount','flat-mount'].includes(mountId))throw Error('V31仅支持已核验几何的平屋面与平铺/倾角支架');
 if(!['auto','manual'].includes(layoutMode))throw Error('布局方式须auto或manual');
 if(![buildingSource,moduleSource,mountSource,inverterSource,distributionSource].every(o=>o?.isObject3D))throw Error('缺少真实GLB');
 checkedTriple(buildingSize,3,40,'建筑外包络');checkedTriple(inverterSize,.1,2,'逆变器外包络');checkedTriple(cabinetSize,.15,3,'柜体外包络');
 checkedTriple(position,-10000,10000,'整体位置');checkedNumber(yaw,-3600,3600,'旋转');checkedNumber(width,.5,2,'组件宽');checkedNumber(length,1,3,'组件长');checkedNumber(thickness,.015,.1,'组件厚');checkedNumber(gap,.02,2,'横向净间距');checkedNumber(rowGap,.05,3,'排间空位');checkedNumber(maintenanceGap,.3,3,'维修空位');checkedNumber(edgeMargin,.1,2,'边界预留');
 if(!Array.isArray(roofOffset)||roofOffset.length!==2)throw Error('屋顶偏移须两个数');roofOffset.forEach(n=>checkedNumber(n,-20,20,'屋顶偏移'));
 if(!Number.isInteger(count)||count<1||count>96)throw Error('手动数量须为1–96整数');
 const root=new T.Group();root.name='V31 calibrated rooftop teaching scene';
 const buildingFit=calibrated(buildingSource,buildingSize,'建筑'),building=buildingFit.root;root.add(building);root.updateMatrixWorld(true);
 const roof=inspectFlatRoof(building),bb=boundsIn(building,root),groundY=bb.min.y,roofY=root.worldToLocal(roof.plane.point.clone()).y;
 const lo=root.worldToLocal(roof.surface.localToWorld(V(roof.inner.minX,roof.bounds.max.y,roof.inner.minZ))),hi=root.worldToLocal(roof.surface.localToWorld(V(roof.inner.maxX,roof.bounds.max.y,roof.inner.maxZ)));
 const allowed={minX:Math.min(lo.x,hi.x)+edgeMargin,maxX:Math.max(lo.x,hi.x)-edgeMargin,minZ:Math.min(lo.z,hi.z)+edgeMargin,maxZ:Math.max(lo.z,hi.z)-edgeMargin};
 const pvRoot=new T.Group(),cables=new T.Group(),dc=new T.Group(),ac=new T.Group(),support=new T.Group();pvRoot.name='屋面光伏与逆变器';cables.name='教学线路';dc.name='直流线路';ac.name='交流线路';support.name='逆变器教学支承';root.add(pvRoot,cables);cables.add(dc,ac);pvRoot.add(support);
 const modules=[],generated=[];let pilot=makeModule(0);const footprint=boundsIn(pilot.root,pvRoot),fs=footprint.getSize(V());
 const invReserve=inverterSize[0]+maintenanceGap+.25,maxModuleX=allowed.maxX-invReserve;
 const columns=Math.floor((maxModuleX-allowed.minX+gap)/(fs.x+gap)),rows=Math.floor((allowed.maxZ-allowed.minZ+rowGap)/(fs.z+rowGap));
 if(columns<1||rows<1){disposeAssembly(pilot.assembly);throw Error('屋面在边界与维修空位后放不下组件，请增大建筑或减小组件/预留');}
 const capacity=columns*rows;if(capacity>96){disposeAssembly(pilot.assembly);throw Error('自动铺满超过96块安全上限，请缩小建筑或增大留缝');}
 const n=layoutMode==='auto'?capacity:count;if(n>capacity){disposeAssembly(pilot.assembly);throw Error(`所需${n}块超过本尺寸可放${capacity}块；未缩小模型`);}
 for(let i=0;i<n;i++){const m=i===0?pilot:makeModule(i);const row=Math.floor(i/columns),col=i%columns;const b=boundsIn(m.root,pvRoot);m.root.position.set(allowed.minX-b.min.x+col*(fs.x+gap)+roofOffset[0],roofY-b.min.y,allowed.minZ-b.min.z+row*(fs.z+rowGap)+roofOffset[1]);m.row=row;m.col=col;modules.push(m)}
 const inverterFit=calibrated(inverterSource,inverterSize,'逆变器'),inverter=inverterFit.root;pvRoot.add(inverter);inverter.position.set(allowed.maxX-inverterSize[0]/2,roofY+.6,allowed.maxZ-inverterSize[2]/2-.1);
 const cabinetFit=calibrated(distributionSource,cabinetSize,'地面接入柜'),distribution=cabinetFit.root;root.add(distribution);distribution.position.set(bb.max.x+cabinetSize[0]/2+.45,groundY,bb.max.z-cabinetSize[2]/2-.5);
 const mountMaterial=new T.MeshStandardMaterial({color:0x6d8492,metalness:.6,roughness:.5});
 const supportPads=[],postHeight=.6+inverterSize[1]*.75;
 for(const sign of [-1,1]){const post=new T.Mesh(new T.BoxGeometry(.035,postHeight,.035),mountMaterial);post.name='逆变器教学支承立柱';const px=inverter.position.x+sign*inverterSize[0]*.35,pz=inverter.position.z-inverterSize[2]/2-.025;post.position.set(px,roofY+postHeight/2,pz);support.add(post);generated.push(post);const pad=new T.Mesh(new T.BoxGeometry(.055,.055,.05),mountMaterial);pad.name='教学支承接触垫';pad.position.set(px,inverter.position.y+inverterSize[1]*.5,pz);support.add(pad);supportPads.push(pad);generated.push(pad)}
 const moduleOrder=[];for(let row=0;row<Math.ceil(n/columns);row++){const ms=modules.filter(m=>m.row===row);moduleOrder.push(...(row%2?ms.reverse():ms))}
 const split=n>1?Math.ceil(n/2):n,stringModules=n>1?[moduleOrder.slice(0,split),moduleOrder.slice(split)]:[moduleOrder];
 const invCatalog=electricalCatalog.find(x=>x.id==='inverter'),invAC={...invCatalog.ports.find(p=>p.id==='ac'),instanceId:'inverter'},distAC={...electricalCatalog.find(x=>x.id==='ac-distribution').ports.find(p=>p.id==='ac-input'),instanceId:'distribution'};
 const links=[],strings=[];
 stringModules.forEach((ms,si)=>{const sid='S'+(si+1),ports=[0,1].map((pol)=>({...invCatalog.ports.find(p=>p.id==='dc-'+(si*2+pol+1)),teachingType:pol?'DC-':'DC+',requiresTeachingConsent:true,instanceId:'inverter',teachingOnly:true}));strings.push({id:sid,moduleIds:ms.map(m=>m.id),positivePort:ports[0].id,negativePort:ports[1].id,engineeringVerified:false});for(let j=0;j<ms.length-1;j++)links.push({id:`${sid}-series-${j+1}`,role:'module-series',stringId:sid,aRoot:ms[j].root,aPort:ms[j].ports.positive,bRoot:ms[j+1].root,bPort:ms[j+1].ports.negative});for(const [role,m,p,ep] of [['string-positive',ms.at(-1),'positive',ports[0]],['string-negative',ms[0],'negative',ports[1]]])links.push({id:`${sid}-${role}`,role,stringId:sid,aRoot:m.root,aPort:m.ports[p],bRoot:inverter,bPort:ep})});
 links.push({id:'ac-feeder',role:'ac-feeder',aRoot:inverter,aPort:invAC,bRoot:distribution,bPort:distAC});
 root.position.fromArray(position);root.rotation.y=T.MathUtils.degToRad(yaw);
 const result={root,building,pv:{root:pvRoot,modules,inverter,distribution},elements:{pv:modules.map(m=>m.assembly.moduleCarrier),mount:modules.map(m=>m.assembly.mount).concat(support),building:[building],inverter:[inverter],distribution:[distribution],dc:[dc],ac:[ac]},connections:[],semanticConnections:[],anchors:[],checks:[],metadata:{version:31,scope:'独立教学场景；不回写正式测算',positionUnit:'metre',anchorsCoordinateSystem:'world',sourceGLBUnchanged:true,allowTeachingAssignment:allowTeachingAssignment===true,engineeringVerified:false,layout:{mode:layoutMode,rows:Math.ceil(n/columns),columns,moduleCount:n,capacity,edgeMargin,gap,rowGap,maintenanceGap,allowed,strings,meaning:'净间距/边界/维修空位均为演示参数，不是施工规范或运维通道认证'},calibration:{building:cleanFit(buildingFit),inverter:cleanFit(inverterFit),cabinet:cleanFit(cabinetFit),module:{width,length,thickness,reference:'晶科JKM425–445N-54HL4R 1762×1134×30mm，仅外形参照'}},remainingUnverified:['型号对应外形仅尺寸参照，不是厂家几何复刻或组件串/逆变器选型','端子极性、MPPT分配与柜接口为教学，非厂家接线图','承重/防水/消防/净距/接地/保护/电压电流/完整网格避障未验证']},updateConnections,dispose};
 function cleanFit(f){return {sourceSize:f.sourceSize,target:f.target,method:f.method}}
 function makeModule(i){
  const assembly=buildAssembly({moduleSource,mountSource,mountId,width,length,thickness,adaptClamps}),mroot=assembly.root;pvRoot.add(mroot);mroot.name='PV'+(i+1);mroot.traverse(o=>{if(o.userData.assemblyGeneratedVisualOnly)o.visible=false});
  const carrier=assembly.moduleCarrier;
  const ports={};for(const [key,sign]of [['positive',1],['negative',-1]]){const tip=new T.Mesh(new T.SphereGeometry(.012,8,6),new T.MeshStandardMaterial({color:sign>0?0xd84343:0x17232e}));tip.name=mroot.name+'-'+key+'-teaching-outlet';tip.position.set(sign*.17/carrier.scale.x,-.025/carrier.scale.y,0);carrier.add(tip);generated.push(tip);ports[key]={id:mroot.name+'-'+key,node:tip.name,name:mroot.name+(sign>0?'正极':'负极')+'（教学）',instanceId:mroot.name,type:sign>0?'DC+':'DC-',geometryBinding:{kind:'anchor'},teachingOnly:true}}
  return {id:mroot.name,root:mroot,assembly,ports,index:i};
 }
 function updateConnections(options={}){
  if(Object.hasOwn(options,'allowTeachingAssignment'))result.metadata.allowTeachingAssignment=options.allowTeachingAssignment===true;
  for(const g of [dc,ac])while(g.children.length){const l=g.children[0];g.remove(l);l.geometry.dispose();l.material.dispose()}
  root.updateMatrixWorld(true);const roofNow=inspectFlatRoof(building),roofB=boundsIn(roofNow.surface,root),bNow=boundsIn(building,root),top=bNow.max.y+.18;
  const connections=[],anchors=[];let error=0;const local=p=>root.worldToLocal(p.clone());
  for(const [idx,l] of links.entries()){
   const start=getPortWorld(l.aRoot,l.aPort),end=getPortWorld(l.bRoot,l.bPort),s=local(start),e=local(end),a=l.role==='ac-feeder',valid=a||result.metadata.allowTeachingAssignment;
   let path=[];
   if(valid){
    if(a){const outerX=bNow.max.x+.2,frontZ=bNow.max.z+.22,lead=V(s.x,s.y-.06,s.z),sideX=boundsIn(inverter,root).max.x+.06;path=[s,lead,V(sideX,lead.y,lead.z),V(sideX,top,lead.z),V(outerX,top,lead.z),V(outerX,top,frontZ),V(outerX,e.y,frontZ),V(e.x,e.y,frontZ),e]}
    else if(l.role==='module-series'){const h=Math.max(roofB.max.y+.035,Math.min(s.y,e.y)-.045);path=[s,V(s.x,h,s.z),V(e.x,h,e.z),e]}
    else {const lane=allowed.maxX-inverterSize[0]-.12-(idx%4)*.045,h=roofB.max.y+.07+(idx%4)*.035;path=[s,V(s.x,h,s.z),V(lane,h,s.z),V(lane,h,e.z),V(e.x,h,e.z),e]}
   }
   const world=path.map(p=>root.localToWorld(p.clone())),c={id:l.id,label:({'module-series':'组件间串联','string-positive':'串正端至逆变器','string-negative':'串负端至逆变器','ac-feeder':'逆变器至地面柜交流束'})[l.role],role:l.role,kind:a?'AC':'DC',stringId:l.stringId??null,from:{device:l.aPort.instanceId,port:l.aPort.id},to:{device:l.bPort.instanceId,port:l.bPort.id},start:start.toArray(),end:end.toArray(),points:world.map(p=>p.toArray()),validation:{ok:valid,reasons:valid?[]:['未启用教学端子分配，DC不绘制'],warnings:['真实GLB几何锚点；极性/串数/端序为教学，未做电气选型'],engineeringVerified:false}};
   if(valid){const color=a?0x167ebc:l.role==='module-series'?0x915cae:l.role==='string-positive'?0xd74237:0x172d3c,line=new T.Line(new T.BufferGeometry().setFromPoints(path),new T.LineBasicMaterial({color}));line.name=l.id;(a?ac:dc).add(line);line.updateWorldMatrix(true,false);const attr=line.geometry.attributes.position;error=Math.max(error,V().fromBufferAttribute(attr,0).applyMatrix4(line.matrixWorld).distanceTo(start),V().fromBufferAttribute(attr,attr.count-1).applyMatrix4(line.matrixWorld).distanceTo(end))}
   connections.push(c);anchors.push({name:l.aPort.name||l.aPort.id,position:start.toArray(),kind:l.role},{name:l.bPort.name||l.bPort.id,position:end.toArray(),kind:l.role});
  }
  const panelBoxes=modules.map(m=>({m,b:boundsIn(m.assembly.moduleCarrier,root)})),xGaps=[],zGaps=[];for(const a of panelBoxes)for(const b of panelBoxes){if(a.m.row===b.m.row&&b.m.col===a.m.col+1)xGaps.push(b.b.min.x-a.b.max.x);if(a.m.col===b.m.col&&b.m.row===a.m.row+1)zGaps.push(b.b.min.z-a.b.max.z)}result.metadata.layout.measuredPanelGapX=xGaps.length?Math.min(...xGaps):null;result.metadata.layout.measuredPanelGapZ=zGaps.length?Math.min(...zGaps):null;result.metadata.layout.measuredGapMeaning='组件（含教学出口）在场景局部X/Z轴包络投影净距，与支架组净距不同';
  const moduleBoxes=modules.map(m=>boundsIn(m.root,root)),fits=moduleBoxes.every(b=>b.min.x>=allowed.minX-1e-5&&b.max.x<=allowed.maxX-invReserve+1e-5&&b.min.z>=allowed.minZ-1e-5&&b.max.z<=allowed.maxZ+1e-5);
  const invB=boundsIn(inverter,root),distB=boundsIn(distribution,root),groundError=Math.abs(distB.min.y-bNow.min.y),ray=new T.Raycaster(),hits=[];
  const buildingMeshes=contentMeshes(building);for(const c of connections.filter(c=>c.role==='ac-feeder'))for(let i=1;i<c.points.length;i++){const s=V(...c.points[i-1]),e=V(...c.points[i]),v=e.clone().sub(s),d=v.length();if(d<1e-6)continue;ray.set(s,v.normalize());ray.near=1e-5;ray.far=d-1e-5;for(const h of ray.intersectObjects(buildingMeshes,false))hits.push({node:h.object.name,segment:i-1,position:h.point.toArray()})}
  const padError=Math.max(...supportPads.map(p=>Math.abs(boundsIn(p,root).max.z-invB.min.z))),dcHits=[];for(const c of connections.filter(c=>c.kind==='DC'&&c.validation.ok)){if(c.points.some(p=>local(V(...p)).y<roofB.max.y-1e-5))dcHits.push({connection:c.id,kind:'below-roof'});for(let i=1;i<c.points.length;i++){const a=V(...c.points[i-1]),b=V(...c.points[i]),d=a.distanceTo(b);if(d<1e-6)continue;ray.set(a,b.clone().sub(a).normalize());ray.near=1e-5;ray.far=d-1e-5;for(const h of ray.intersectObjects(roofNow.walls.map(w=>w.mesh),false))dcHits.push({connection:c.id,kind:'parapet',node:h.object.name,segment:i-1})}}
  result.connections=connections;result.semanticConnections=connections.map(c=>({id:c.id,from:c.from.device,to:c.to.device,role:c.role,kind:c.kind,stringId:c.stringId,teachingOnly:true}));result.anchors=anchors;
  result.checks=[check('stand-contact','教学支承垫连接逆变器后侧包络',padError<1e-4,'只验证后侧极值接触；不是厂家支架、螺钉或强度证明',padError,'m'),check('dc-roof-parapet-hits','DC中心线不穿屋面/女儿墙',dcHits.length===0,'已画中心线筛查；未完整核验组件/支架网格避障、线径与净距',dcHits.length,'处'),check('roof-boundary','组件保留边界与维修空位',fits,'以实际支架/组件包络检查；留缝不是规范值'),check('multirow-layout','真实多排自动铺设',layoutMode==='manual'||result.metadata.layout.rows>1,`${modules.length}块 / ${result.metadata.layout.rows}排 / 每排最多${columns}块`),check('ground-cabinet-contact','接入柜在楼旁地面',groundError<1e-4&&distB.min.x>bNow.max.x,'柜底外包络对地；不是基础或安装验收',groundError,'m'),check('inverter-roof-corner','逆变器位于屋面边角维修区',invB.min.x>allowed.maxX-invReserve&&invB.max.x<=allowed.maxX+1e-4,'自建教学支座不代表厂家安装结构'),check('ac-building-hits','AC沿外墙下降且不穿屋面',hits.length===0,'中心线对可见建筑网格求交，不代表线径/弯曲半径/完整碰撞校核',hits.length,'处'),check('endpoint-binding','已绘线路双端跟随真实几何锚点',error<1e-5,'缩放/旋转后由节点重新求端点，不用旧固定坐标',error,'m'),check('teaching-consent','教学DC接线许可',result.metadata.allowTeachingAssignment,'极性与串分配不是厂家端序'),check('roof-engineering','工程安装与电气选型',false,'未验证；示意模型不能替代施工/电气设计')];
  result.metadata.visibleConnectionCount=connections.filter(c=>c.validation.ok).length;result.metadata.acBuildingHits=hits;result.metadata.dcRoofParapetHits=dcHits;result.metadata.roof={allowed,roofY,groundY};result.pv.connections=connections;result.pv.metadata={count:modules.length,width,length,allowTeachingAssignment:result.metadata.allowTeachingAssignment};return result;
 }
 function dispose(){for(const g of [dc,ac])for(const l of g.children){l.geometry.dispose();l.material.dispose()}for(const m of modules)disposeAssembly(m.assembly);for(const m of generated){m.geometry?.dispose();if(m.material!==mountMaterial)m.material?.dispose()}mountMaterial.dispose();root.removeFromParent()}
 updateConnections();return result;
}
