import * as T from './vendor/three.module.js';
import {chargingCatalog} from './charging-catalog.js';
import {getChargingPort,validateChargingPair,attachChargingPlug} from './charging-port-core.js';
import {inspectChargingCable} from './charging-application-core.js';
import {checkCableSeparation} from './pv-application-core.js';
const V=(...p)=>new T.Vector3(...p),check=(id,label,ok,value,message)=>({id,label,ok,value,message}),norm=s=>s.replace(/[^a-z0-9]/gi,'').toLowerCase();
function meshList(root){const out=[];root.traverse(o=>{if(o.isMesh){for(let p=o;p;p=p.parent){if(!p.visible)return;if(p===root)break}out.push(o)}});return out}
function box(object,frame){object.updateWorldMatrix(true,true);const pts=[];for(const m of meshList(object)){const a=m.geometry.attributes.position;for(let i=0;i<a.count;i++){const p=V().fromBufferAttribute(a,i).applyMatrix4(m.matrixWorld);pts.push(frame?frame.worldToLocal(p):p)}}return new T.Box3().setFromPoints(pts)}
function unique(root,name){const out=[];root.traverse(o=>{if(norm(o.name)===norm(name))out.push(o)});if(out.length!==1)throw Error('节点不唯一或缺失：'+name);return out[0]}
export function buildDcApplication({chargerSource,gunSource,vehicleSource,allowTeachingConnections=false,channels={},position=[0,0,0],yaw=0}={}){
 if(![chargerSource,gunSource,vehicleSource].every(o=>o?.isObject3D)||position.length!==3||!position.every(Number.isFinite)||!Number.isFinite(yaw))throw Error('DC资源或场景变换无效');
 const root=new T.Group();root.name='双枪DC充电教学组合';root.userData={scope:'dual DC teaching only; no rated or simultaneous power claim',loadedLayer:'exterior-only',internalSemanticStages:['AC input','charger power conversion','DC inlet','traction battery'],notViaOBC:true};
 const devices={charger:chargerSource.clone(true),vehicleA:vehicleSource.clone(true),vehicleB:vehicleSource.clone(true),gunA:null,gunB:null};
 for(const id of ['charger','vehicleA','vehicleB']){devices[id].name='DC_'+id;root.add(devices[id])}
 devices.charger.position.set(0,0,-3);devices.vehicleA.position.set(-2.2,0,0);devices.vehicleB.position.set(2.2,0,0);devices.vehicleB.rotation.y=Math.PI;
 const chargerDef=chargingCatalog.find(a=>a.id==='dc-dual-exterior'),gunDef=chargingCatalog.find(a=>a.id==='dc-charge-handle'),carDef=chargingCatalog.find(a=>a.id==='ev-vehicle-dc');if(!chargerDef||!gunDef||!carDef)throw Error('DC目录缺失');
 const definitions={};for(const k of ['A','B'])definitions[k]={outlet:{...chargerDef.ports.find(p=>p.id==='out-'+k)},dock:{...chargerDef.ports.find(p=>p.id==='dock-'+k)},plug:{...gunDef.ports.find(p=>p.id==='vehicle')},park:{...gunDef.ports.find(p=>p.id==='park')},tail:{...gunDef.ports.find(p=>p.id==='tail')},inlet:{...carDef.ports[0]}};
 const gunTemplates={};
 for(const k of ['A','B']){const prefix=k+'__',vehicle=devices['vehicle'+k];vehicle.traverse(o=>{if(o!==vehicle)o.name=prefix+o.name});gunTemplates[k]=gunSource.clone(true);gunTemplates[k].traverse(o=>{if(o!==gunTemplates[k])o.name=prefix+o.name});
  for(const field of ['plug','park','tail','inlet']){const d=definitions[k][field];d.node=prefix+d.node;d.faceNode=prefix+d.faceNode;if(d.hideOnMate)d.hideOnMate=prefix+d.hideOnMate;}
 }
 const wireGroup=new T.Group();wireGroup.name='双枪静态DC枪缆';root.add(wireGroup);
 const floor=new T.Mesh(new T.BoxGeometry(9,.04,8),new T.MeshStandardMaterial({color:0xb6c0be,roughness:.9}));floor.name='参考场地区域（非土建）';floor.position.set(0,-.02,-.5);root.add(floor);
 const defaults={gunLocation:'dock',vehiclePortOpen:false,mode:'idle'},states={A:{...defaults},B:{...defaults}};
 const result={root,devices,definitions,wireGroup,checks:[],ports:[],connections:[],energyPaths:{A:null,B:null},channelResults:{},metadata:{allowTeachingConnections:allowTeachingConnections===true,channels:states,exteriorOnly:true,sourceGLBUnchanged:true,totalPowerKW:null,simultaneousRatedOperationVerified:false,remainingUnverified:['DC复合接口无标准针脚、协议、额定电压或功率保证','双枪只表示两个独立教学接口，不能据此声称同时额定功率','柜内功率模块与动力电池仅语义，不经OBC、不加载内部或绘内部物理线','中心线碰撞不等于全部线径净距/弯曲半径/工程合格'],engineeringApproved:false},updateConnections,dispose};
 const attachments={A:null,B:null};
 function clear(){for(const k of ['A','B']){attachments[k]?.dispose();attachments[k]=null;devices['gun'+k]=null;}for(const m of [...wireGroup.children]){m.geometry.dispose();m.material.dispose();wireGroup.remove(m)}result.ports=[];result.connections=[];result.checks=[];result.energyPaths={A:null,B:null};result.channelResults={};result.metadata.visibleConnectionCount=0;result.metadata.energyPaths=result.energyPaths;}
 function updateConnections(options={}){
  clear();
  try{
   if(Object.hasOwn(options,'allowTeachingConnections'))result.metadata.allowTeachingConnections=options.allowTeachingConnections===true;
   if(options.channels!==undefined){if(!options.channels||typeof options.channels!=='object'||Array.isArray(options.channels))throw Error('双枪状态必须为A/B对象');
    for(const k of Object.keys(options.channels)){if(!['A','B'].includes(k))throw Error('未知枪通道');const patch=options.channels[k];if(!patch||typeof patch!=='object'||Array.isArray(patch))throw Error('枪状态无效');for(const name of ['gunLocation','mode'])if(Object.hasOwn(patch,name))states[k][name]=patch[name];if(Object.hasOwn(patch,'vehiclePortOpen'))states[k].vehiclePortOpen=patch.vehiclePortOpen===true;}}
   for(const k of ['A','B']){const s=states[k];if(!['dock','vehicle'].includes(s.gunLocation)||!['idle','charge'].includes(s.mode))throw Error('枪位置或模式无效');unique(devices['vehicle'+k],definitions[k].inlet.hideOnMate||'DC charge flap').visible=!s.vehiclePortOpen;}
   root.updateMatrixWorld(true);
   for(const [k,side]of [['A',-1],['B',1]]){
    const state=states[k],def=definitions[k],vehicle=devices['vehicle'+k],targetVehicle=state.gunLocation==='vehicle';
    if(def.outlet.id!=='out-'+k||def.dock.id!=='dock-'+k)throw Error(k+'枪通道接口映射错误');
    if(!result.metadata.allowTeachingConnections||targetVehicle&&!state.vehiclePortOpen){result.channelResults[k]={active:false,reason:!result.metadata.allowTeachingConnections?'严格布尔许可未开启':'车辆口盖关闭'};result.checks.push(check(k+'-gate',k+'枪教学与口盖门禁',false,null,result.channelResults[k].reason));continue;}
    const targetRoot=targetVehicle?vehicle:devices.charger,targetPort=targetVehicle?def.inlet:def.dock,plugPort=targetVehicle?def.plug:def.park;
    const attached=attachChargingPlug({plugSource:gunTemplates[k],plugPort,targetRoot,targetPort,allowTeaching:true});if(!attached.checks.every(c=>c.ok))throw Error(k+'枪挂接未通过');attachments[k]=attached;
    attached.root.updateMatrixWorld(true);const local=new T.Matrix4().copy(root.matrixWorld).invert().multiply(attached.root.matrixWorld);root.add(attached.root);attached.root.matrixAutoUpdate=false;attached.root.matrix.copy(local);devices['gun'+k]=attached.plug;devices['gun'+k].name='DC_Gun_'+k;root.updateMatrixWorld(true);
    const start=getChargingPort(devices.charger,def.outlet),end=getChargingPort(attached.plug,def.tail),validation=validateChargingPair(start,end,{allowTeaching:true});if(!validation.ok)throw Error(k+' '+validation.reasons.join('；'));
    const a=root.worldToLocal(V(...start.position)),b=root.worldToLocal(V(...end.position)),origin=root.localToWorld(V()),na=root.worldToLocal(V(...start.normal).add(origin)).normalize(),nb=root.worldToLocal(V(...end.normal).add(origin)).normalize(),leadA=a.clone().addScaledVector(na,.16),leadB=b.clone().addScaledVector(nb,.12),laneX=(a.x+b.x)/2+side*.28;
    const low=Math.max(.12,Math.min(a.y,b.y)-.025),frontZ=Math.max(leadA.z,leadB.z)+.2,mid1=V(laneX,low,leadA.z+.25),mid2=V(laneX,Math.max(.14,leadB.y-.25),targetVehicle?leadB.z:frontZ);
    const curve=new T.CatmullRomCurve3([a,leadA,mid1,mid2,leadB,b],false,'centripetal'),samples=curve.getPoints(120),line=new T.Line(new T.BufferGeometry().setFromPoints(samples),new T.LineBasicMaterial({color:k==='A'?0x253b47:0x354652}));line.name='dc-tether-'+k;line.userData.channel=k;wireGroup.add(line);
    const tube=new T.Mesh(new T.TubeGeometry(curve,120,.011,8,false),new T.MeshStandardMaterial({color:k==='A'?0x253b47:0x354652,roughness:.7}));tube.name='DC枪缆外观 '+k;wireGroup.add(tube);root.updateMatrixWorld(true);
    const attr=line.geometry.attributes.position,points=[];for(let i=0;i<attr.count;i++)points.push(V().fromBufferAttribute(attr,i).applyMatrix4(line.matrixWorld));const error=Math.max(points[0].distanceTo(V(...start.position)),points.at(-1).distanceTo(V(...end.position)));
    const sourcePort=getChargingPort(attached.plug,plugPort),target=getChargingPort(targetRoot,targetPort),mateError=V(...sourcePort.position).distanceTo(V(...target.position)),angle=T.MathUtils.radToDeg(V(...sourcePort.normal).angleTo(V(...target.normal).negate()));
    result.ports.push(...[start,end,sourcePort,target].map(p=>({...p,id:k+'-'+p.id,sourcePortId:p.id,channel:k})));result.connections.push({id:line.name,channel:k,from:k+'-'+start.id,to:k+'-'+end.id,points:points.map(p=>p.toArray()),start:start.position,end:end.position,validation,representation:'composite EV_DC tether, no pinout'});
    result.channelResults[k]={active:true,location:state.gunLocation,endpointError:error,mateError,angle};result.checks.push(check(k+'-coaxial',k+'枪同轴反法向',mateError<1e-6&&angle<1e-4,{mateError,angle},'几何定位不等于车型标准兼容'),check(k+'-endpoints',k+'枪缆实际缓冲端点',error<1e-5,error,'世界坐标复核'));
   }
   root.updateMatrixWorld(true);const obstacles=Object.values(devices).filter(Boolean).flatMap(meshList);
   for(const c of result.connections){const k=c.channel,diagnostic=inspectChargingCable(c.points,{obstacles,groundRoot:root,radius:.011});result.channelResults[k].diagnostic=diagnostic;result.checks.push(check(k+'-surface-hits',k+'枪缆设备表面求交',diagnostic.hits.length===0,diagnostic.hits,diagnostic.scope),check(k+'-self-intersection',k+'枪缆自交',diagnostic.selfHits.length===0,diagnostic.selfHits,'非相邻中心线段'),check(k+'-ground',k+'枪缆离参考地面',diagnostic.groundClearance>=0,diagnostic.groundClearance,'11mm视觉半径，不是产品线径'));}
   const me=root.matrixWorld.elements,scaleBound=Math.sqrt([0,1,2,4,5,6,8,9,10].reduce((v,i)=>v+me[i]*me[i],0)),visualTubeClearance=.022*scaleBound;
   const separation=checkCableSeparation(result.connections,{intersectionToleranceM:visualTubeClearance}),baseHeights=['charger','vehicleA','vehicleB'].map(id=>({id,y:box(devices[id],root).min.y})),sceneBox=new T.Box3();for(const d of Object.values(devices).filter(Boolean))sceneBox.union(box(d,root));for(const c of result.connections)for(const p of c.points)sceneBox.expandByPoint(root.worldToLocal(V(...p)));
   const clearance=Math.min(sceneBox.min.x+4.5,4.5-sceneBox.max.x,sceneBox.min.z+4.5,3.5-sceneBox.max.z),standing=baseHeights.every(h=>Math.abs(h.y)<1e-5);
   const base=unique(devices.charger,'Cabinet base');base.geometry.computeBoundingBox();const ba=base.geometry.attributes.position,bottom=base.geometry.boundingBox.min.y,baseContact=[];for(let i=0;i<ba.count;i++){const p=V().fromBufferAttribute(ba,i);if(Math.abs(p.y-bottom)<1e-6)baseContact.push(root.worldToLocal(base.localToWorld(p)).y)}const baseError=Math.max(...baseContact.map(Math.abs));
   result.checks.push(check('charger-base-contact','DC柜真实底座底面贴参考地面',baseError<1e-5,baseError,'逐底面顶点复检，不自动修正浮空/倾斜'),check('inter-cable-separation','A/B枪缆相互中心线交叉',separation.ok,separation,'使用绘制管线半径的保守缩放界限；无允许共享端点，不是工程净距'),check('device-floor','柜底座与两车落参考地面',standing,baseHeights,'实际外观底面极值，不是基础/轮胎受力校核'),check('site-boundary','全部设备与枪缆在场地范围',clearance>=0,clearance,'参考范围9×8m，非停车位或消防规范'),check('dc-engineering','双枪实际电气匹配',false,null,'额定/并发功率/协议/针脚/保护均未知'));
   for(const k of ['A','B']){if(!result.channelResults[k]?.active)continue;const state=states[k],eligible=state.gunLocation==='vehicle'&&state.vehiclePortOpen&&state.mode==='charge'&&result.metadata.allowTeachingConnections&&result.checks.filter(c=>c.id!=='dc-engineering'&&!c.id.startsWith(k==='A'?'B-':'A-')).every(c=>c.ok),cb=box(devices.charger,root),vb=box(devices['vehicle'+k],root),a=cb.getCenter(V()),b=vb.getCenter(V());a.y=cb.max.y+.25;b.y=vb.max.y+.25;
    result.energyPaths[k]={channel:k,mode:state.mode,animated:eligible,scope:'concept-energy-only; not conductor current or rated power',points:[root.localToWorld(a).toArray(),root.localToWorld(b).toArray()],deviceOrder:['charger','vehicle'+k],internalSemanticStages:[{id:'AC-input',position:null,semanticOnly:true},{id:'charger-power-module',position:null,semanticOnly:true},{id:'vehicle-DC-inlet',position:null,semanticOnly:true},{id:'traction-battery',position:null,semanticOnly:true}],bypassesOBC:true,internalModelsLoaded:false,powerKW:null,simulation:false,electricallyConnected:false};}
   result.metadata.energyPaths=result.energyPaths;result.metadata.visibleConnectionCount=result.connections.length;result.metadata.interCableSeparation=separation;return result;
  }catch(error){clear();result.checks=[check('connection-error','本次双枪校验未完成',false,null,error.message)];throw error;}
 }
 function dispose(){clear();floor.geometry.dispose();floor.material.dispose();root.removeFromParent()}
 root.position.fromArray(position);root.rotation.y=T.MathUtils.degToRad(yaw);updateConnections({channels});return result;
}
