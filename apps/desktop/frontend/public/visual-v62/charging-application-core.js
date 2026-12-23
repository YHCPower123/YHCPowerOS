import * as T from './vendor/three.module.js';
import {chargingCatalog} from './charging-catalog.js';
import {getChargingPort,validateChargingPair,attachChargingPlug} from './charging-port-core.js';
import {segmentClosestPoints} from './pv-application-core.js';
const V=(...p)=>new T.Vector3(...p),check=(id,label,ok,value,message)=>({id,label,ok,value,message}),norm=s=>s.replace(/[^a-z0-9]/gi,'').toLowerCase();
function meshes(root){const a=[];root.traverse(o=>{if(o.isMesh){for(let n=o;n;n=n.parent){if(!n.visible)return;if(n===root)break}a.push(o)}});return a}
function find(root,name){const a=[];root.traverse(o=>{if(norm(o.name)===norm(name))a.push(o)});if(a.length!==1)throw Error('节点缺失或不唯一：'+name);return a[0]}
function box(root,frame){root.updateWorldMatrix(true,true);const p=[];for(const m of meshes(root)){const a=m.geometry.attributes.position;for(let i=0;i<a.count;i++){const q=V().fromBufferAttribute(a,i).applyMatrix4(m.matrixWorld);p.push(frame?frame.worldToLocal(q):q)}}return new T.Box3().setFromPoints(p)}
export function buildChargingApplication({evseSource,gunSource,vehicleSource,allowTeachingConnections=false,gunLocation='dock',vehiclePortOpen=false,mode='idle',position=[0,0,0],yaw=0}={}){
 if(![evseSource,gunSource,vehicleSource].every(x=>x?.isObject3D)||position.length!==3||!position.every(Number.isFinite)||!Number.isFinite(yaw))throw Error('资产或变换无效');
 const root=new T.Group();root.name='AC充电外观教学场景';root.userData={scope:'AC teaching only; no real pinout or electrical approval',loadedLayer:'exterior-only',internalStagesAreSemantic:['OBC','traction-battery']};
 const devices={evse:evseSource.clone(true),vehicle:vehicleSource.clone(true),gun:null};devices.evse.name='AC_EVSE_Device';devices.vehicle.name='EV_Vehicle_Device';root.add(devices.evse,devices.vehicle);devices.evse.position.set(2.3,1.15,-1.2);devices.evse.rotation.y=-Math.PI/2;
 const wall=chargingCatalog.find(a=>a.id==='ac-wallbox-exterior'),gun=chargingCatalog.find(a=>a.id==='ac-charge-handle'),vehicle=chargingCatalog.find(a=>a.id==='ev-vehicle');
 if(!wall||!gun||!vehicle)throw Error('缺少充电资产目录');
 const definitions={outlet:{...wall.ports.find(p=>p.id==='tether')},dock:{...wall.ports.find(p=>p.id==='dock')},plug:{...gun.ports.find(p=>p.id==='vehicle')},tail:{...gun.ports.find(p=>p.id==='tail')},park:{...gun.ports.find(p=>p.id==='park')},inlet:{...vehicle.ports[0]}};
 const flap=find(devices.vehicle,definitions.inlet.hideOnMate||'Charge flap'),wireGroup=new T.Group();wireGroup.name='真实端点教学枪缆';root.add(wireGroup);
 const floor=new T.Mesh(new T.BoxGeometry(5.2,.04,5.4),new T.MeshStandardMaterial({color:0xb6c1bf,roughness:.9}));floor.name='参考场地（非土建）';floor.position.set(.5,-.02,0);root.add(floor);
 const referenceWall=find(devices.evse,'Teaching wall reference');root.updateMatrixWorld(true);const wallBounds=box(referenceWall,devices.evse),wallSize=wallBounds.getSize(V()),wallCentre=wallBounds.getCenter(V());
 const supportHeight=wallBounds.min.y+devices.evse.position.y;if(!(supportHeight>0))throw Error('参考墙下方没有可生成支承高度');
 const wallSupport=new T.Mesh(new T.BoxGeometry(wallSize.x,supportHeight,wallSize.z),new T.MeshStandardMaterial({color:0xa8b1b4,roughness:.9}));wallSupport.name='派生教学墙体下延（非建筑产品）';wallSupport.userData.teachingGenerated=true;wallSupport.position.set(wallCentre.x,wallBounds.min.y-supportHeight/2,wallCentre.z);devices.evse.add(wallSupport);
 function supportChecks(){root.updateMatrixWorld(true);const b=box(wallSupport,devices.evse),w=box(referenceWall,devices.evse),contactError=Math.abs(b.max.y-w.min.y),within=Math.abs(b.min.x-w.min.x)<1e-5&&Math.abs(b.max.x-w.max.x)<1e-5&&Math.abs(b.min.z-w.min.z)<1e-5&&Math.abs(b.max.z-w.max.z)<1e-5;
  const a=wallSupport.geometry.attributes.position;wallSupport.geometry.computeBoundingBox();const low=wallSupport.geometry.boundingBox.min.y,heights=[];for(let i=0;i<a.count;i++){const p=V().fromBufferAttribute(a,i);if(Math.abs(p.y-low)<1e-6)heights.push(root.worldToLocal(wallSupport.localToWorld(p)).y)}const floorError=Math.max(...heights.map(Math.abs));
  const mount=box(find(devices.evse,'Wall mounting backplate'),devices.evse),housing=box(find(devices.evse,'EVSE back shell'),devices.evse),wallGap=Math.abs(mount.min.z-w.max.z),caseGap=Math.abs(housing.min.z-mount.max.z),mountWithin=mount.min.x>=w.min.x-1e-5&&mount.max.x<=w.max.x+1e-5&&mount.min.y>=w.min.y-1e-5&&mount.max.y<=w.max.y+1e-5,caseOverlap=Math.min(housing.max.x,mount.max.x)-Math.max(housing.min.x,mount.min.x)>1e-5&&Math.min(housing.max.y,mount.max.y)-Math.max(housing.min.y,mount.min.y)>1e-5;
  return [check('wallbox-mount-contact','墙盒背板贴墙与机壳承接',wallGap<1e-5&&caseGap<1e-5&&mountWithin&&caseOverlap,{wallGap,caseGap,mountWithin,caseOverlap},'真实背板与壳体包围面，仅几何接触非承载证明'),check('wall-support-contact','教学下延墙与原参考墙衔接',contactError<1e-5&&within,{contactError,within},'依据实际墙片底面/截面，不是建筑结构设计'),check('wall-support-ground','教学下延墙底面落参考地面',floorError<1e-5,floorError,'设备移动后只复检，不自动修补浮空；未验证结构强度')];}
 const result={root,devices,definitions,wireGroup,cable:null,checks:[],ports:[],connections:[],energyPath:null,metadata:{allowTeachingConnections:allowTeachingConnections===true,gunLocation,vehiclePortOpen:vehiclePortOpen===true,mode,exteriorOnly:true,referenceWallFragment:true,generatedWallSupport:'教学墙片下延到参考地面，非建筑产品，移动后不自动修正',sourceGLBUnchanged:true,remainingUnverified:['针脚、电压、协议、互锁、接地与保护未核验','机械挂接只检查接口中心反法向，不代表卡扣或车型标准兼容','缆线仅中心线碰撞筛查，真实线径净距、弯曲半径与承重未验证','OBC和动力电池只在概念流程中，未加载内部模型或连接物理线'],engineeringApproved:false},updateConnections,dispose};
 let attachment=null;
 function clear(){if(attachment){attachment.dispose();attachment=null}devices.gun=null;for(const m of [...wireGroup.children]){m.geometry.dispose();m.material.dispose();wireGroup.remove(m)}result.cable=null;result.ports=[];result.connections=[];result.energyPath=null;result.metadata.energyPath=null;result.metadata.visibleConnectionCount=0;}
 function updateConnections(options={}){
  // Clear first so malformed inputs never retain an earlier successful cable or energy path.
  clear();
  try{
   const next={...result.metadata};
   for(const k of ['allowTeachingConnections','vehiclePortOpen'])if(Object.hasOwn(options,k))next[k]=options[k]===true;
   for(const k of ['gunLocation','mode'])if(Object.hasOwn(options,k))next[k]=options[k];
   if(!['dock','vehicle'].includes(next.gunLocation)||!['idle','charge'].includes(next.mode))throw Error('枪位置或状态无效；不支持车辆放电');
   Object.assign(result.metadata,next);flap.visible=!next.vehiclePortOpen;root.updateMatrixWorld(true);
   const vehicleTarget=next.gunLocation==='vehicle',targetRoot=vehicleTarget?devices.vehicle:devices.evse,targetPort=vehicleTarget?definitions.inlet:definitions.dock,plugPort=vehicleTarget?definitions.plug:definitions.park;
   if(!next.allowTeachingConnections||vehicleTarget&&!next.vehiclePortOpen){result.checks=[...supportChecks(),check('teaching-gate','严格布尔教学许可',next.allowTeachingConnections,null,'未授权不建立挂接/枪缆'),check('vehicle-cover','车辆口盖已显式打开',!vehicleTarget||next.vehiclePortOpen,null,'关闭时不穿盖放枪')];return result;}
   attachment=attachChargingPlug({plugSource:gunSource,plugPort,targetRoot,targetPort,allowTeaching:true});
   if(!attachment.checks.every(c=>c.ok))throw Error('枪口挂接检查未通过');
   // Preserve world pose exactly, including a nonuniformly transformed application root.
   attachment.root.updateMatrixWorld(true);const local=new T.Matrix4().copy(root.matrixWorld).invert().multiply(attachment.root.matrixWorld);root.add(attachment.root);attachment.root.matrixAutoUpdate=false;attachment.root.matrix.copy(local);root.updateMatrixWorld(true);devices.gun=attachment.plug;devices.gun.name='AC_Gun_Device';
   const start=getChargingPort(devices.evse,definitions.outlet),end=getChargingPort(devices.gun,definitions.tail),validation=validateChargingPair(start,end,{allowTeaching:true});if(!validation.ok)throw Error(validation.reasons.join('；'));
   const a=root.worldToLocal(V(...start.position)),b=root.worldToLocal(V(...end.position)),origin=root.localToWorld(V()),nA=root.worldToLocal(V(...start.normal).add(origin)).normalize(),nB=root.worldToLocal(V(...end.normal).add(origin)).normalize();
   const dropA=a.clone().addScaledVector(nA,.12),dropB=b.clone().addScaledVector(nB,.12),middle=dropA.clone().add(dropB).multiplyScalar(.5);middle.y=Math.max(.13,Math.min(dropA.y,dropB.y)-.4);middle.z+=.18;
   const curve=new T.CatmullRomCurve3([a,dropA,middle,dropB,b],false,'centripetal'),samples=curve.getPoints(100),radius=.009;
   const line=new T.Line(new T.BufferGeometry().setFromPoints(samples),new T.LineBasicMaterial({color:0x202c35}));line.name='evse-to-gun-tether';wireGroup.add(line);
   const tube=new T.Mesh(new T.TubeGeometry(curve,100,radius,8,false),new T.MeshStandardMaterial({color:0x202c35,roughness:.72}));tube.name='教学充电缆外观';wireGroup.add(tube);result.cable=line;root.updateMatrixWorld(true);
   const actual=line.geometry.attributes.position,worldSamples=[];for(let i=0;i<actual.count;i++)worldSamples.push(V().fromBufferAttribute(actual,i).applyMatrix4(line.matrixWorld));
   const endpointError=Math.max(worldSamples[0].distanceTo(V(...start.position)),worldSamples.at(-1).distanceTo(V(...end.position)));
   const obstacles=[...meshes(devices.evse),...meshes(devices.vehicle),...meshes(devices.gun)],diagnostic=inspectChargingCable(worldSamples,{obstacles,groundRoot:root,radius}),hits=diagnostic.hits,selfHits=diagnostic.selfHits,groundClearance=diagnostic.groundClearance;
   const attachedPort=getChargingPort(devices.gun,plugPort),target=getChargingPort(targetRoot,targetPort),mateError=V(...attachedPort.position).distanceTo(V(...target.position)),mateAngle=T.MathUtils.radToDeg(V(...attachedPort.normal).angleTo(V(...target.normal).negate()));
   result.ports=[start,end,attachedPort,target];result.connections=[{id:line.name,from:start.id,to:end.id,points:worldSamples.map(p=>p.toArray()),start:start.position,end:end.position,validation,representation:'composite-EV_AC-tether-no-pinout'}];
   result.checks=[...supportChecks(),check('teaching-gate','严格布尔教学许可',true,null,'只教学，不是实际电气接通'),check('single-gun','唯一枪位置',devices.gun!==null,next.gunLocation,'机械座或车辆口二选一'),check('coaxial-mate','真实接口同轴反法向',mateError<1e-6&&mateAngle<1e-4,{mateError,mateAngle},'不代表枪体/锁止结构兼容'),check('endpoint-binding','实际线缓冲端点',endpointError<1e-5,endpointError,'世界变换复测'),check('cable-surface-hits','电缆中心线与设备表面求交',hits.length===0,hits,'不包括完整缆半径净距和曲面包络'),check('cable-self-intersection','电缆非相邻线段自交',selfHits.length===0,selfHits,'仅中心线'),check('cable-ground','电缆不低于参考地面',groundClearance>=0,groundClearance,'视觉半径9mm非规格'),check('charging-engineering','车辆与供电设备实际兼容',false,null,'额定/协议/针脚/安全条件未知')];
   const eligible=vehicleTarget&&next.vehiclePortOpen&&next.allowTeachingConnections&&next.mode==='charge'&&result.checks.filter(c=>c.id!=='charging-engineering').every(c=>c.ok),eb=box(devices.evse,root),vb=box(devices.vehicle,root),p1=eb.getCenter(V()),p2=vb.getCenter(V());p1.y=eb.max.y+.2;p2.y=vb.max.y+.3;
   result.energyPath={mode:next.mode,animated:eligible,scope:'concept-energy-only; not conductor current or power calculation',deviceOrder:['evse','vehicle'],points:[root.localToWorld(p1).toArray(),root.localToWorld(p2).toArray()],internalSemanticStages:[{id:'vehicle-inlet',meaning:'交流复合入口'},{id:'OBC',position:null,semanticOnly:true,meaning:'车载充电机完成AC到DC转换'},{id:'traction-battery',position:null,semanticOnly:true,meaning:'动力电池储能'}],internalModelsLoaded:false,powerKW:null,simulation:false,electricallyConnected:false};
   result.metadata.energyPath=result.energyPath;result.metadata.visibleConnectionCount=1;result.metadata.cableSurfaceHits=hits;return result;
  }catch(error){clear();result.checks=[check('connection-error','本次未完成校验',false,null,error.message)];throw error;}
 }
 function dispose(){clear();wallSupport.geometry.dispose();wallSupport.material.dispose();floor.geometry.dispose();floor.material.dispose();root.removeFromParent()}
 root.position.fromArray(position);root.rotation.y=T.MathUtils.degToRad(yaw);updateConnections();return result;
}

export function inspectChargingCable(points,{obstacles=[],groundRoot=null,radius=.009}={}){
 if(!Array.isArray(points)||points.length<2||!Number.isFinite(radius)||radius<0)throw Error('电缆检查参数无效');
 const ps=points.map(p=>{if(p?.isVector3)return p.clone();if(!Array.isArray(p)||p.length!==3)throw Error('每个电缆点需要三个坐标');return V(...p)});if(!ps.every(p=>p.toArray().every(Number.isFinite)))throw Error('电缆点非有限');
 const hits=[],selfHits=[],ray=new T.Raycaster();
 for(let i=1;i<ps.length;i++){const a=ps[i-1],b=ps[i],delta=b.clone().sub(a),len=delta.length();if(len<2e-5)continue;const seen=new Set();
  for(const [origin,direction]of [[a,delta.clone().normalize()],[b,delta.clone().normalize().negate()]]){ray.set(origin,direction);ray.near=1e-5;ray.far=len-1e-5;for(const hit of ray.intersectObjects(obstacles,false))if(!seen.has(hit.object.uuid)){seen.add(hit.object.uuid);hits.push({segment:i-1,mesh:hit.object.name,point:hit.point.toArray()});}}
 }
 for(let i=1;i<ps.length;i++)for(let j=i+2;j<ps.length;j++){const d=segmentClosestPoints(ps[i-1],ps[i],ps[j-1],ps[j]);if(d.distanceM<1e-5)selfHits.push({a:i-1,b:j-1,distance:d.distanceM});}
 const local=ps.map(p=>groundRoot?groundRoot.worldToLocal(p.clone()):p),groundClearance=local.reduce((m,p)=>Math.min(m,p.y),Infinity)-radius;
 return {hits,selfHits,groundClearance,scope:'中心线与表面双向射线及非邻段交叉；不包含全部体积/缆线半径净距或弯曲半径'};
}
