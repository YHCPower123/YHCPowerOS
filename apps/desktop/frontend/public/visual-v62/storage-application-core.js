import * as T from './vendor/three.module.js';
import {assets as storageAssets} from './assets/storage-pcs/asset-catalog.js';
import {getStoragePort,validateStorageConnection,teachingFlow} from './assets/storage-pcs/ports.js';
import {electricalCatalog} from './electrical-catalog.js';
import {getPortWorld} from './electrical-port-core.js';
import {checkCableSeparation} from './pv-application-core.js';
const V=(...p)=>new T.Vector3(...p),check=(id,label,ok,value,message)=>({id,label,ok,value,message});
function meshes(root){const list=[];root.traverse(o=>{if(o.isMesh)list.push(o)});return list}
function bounds(object,frame){object.updateWorldMatrix(true,true);const out=[];for(const m of meshes(object)){const a=m.geometry.attributes.position;for(let i=0;i<a.count;i++){const p=V().fromBufferAttribute(a,i).applyMatrix4(m.matrixWorld);out.push(frame?frame.worldToLocal(p):p)}}return new T.Box3().setFromPoints(out)}
export function buildStorageApplication({cabinetSource,pcsSource,distributionSource,allowTeachingConnections=false,mode='idle',position=[0,0,0],yaw=0}={}){
 if(![cabinetSource,pcsSource,distributionSource].every(o=>o?.isObject3D)||position.length!==3||!position.every(Number.isFinite)||!Number.isFinite(yaw))throw Error('资源或场景变换无效');teachingFlow(mode);
 const root=new T.Group();root.name='储能外观充放电教学组合';const generated=[],devices={cabinet:cabinetSource.clone(true),pcs:pcsSource.clone(true),distribution:distributionSource.clone(true)};
 for(const [id,x]of [['cabinet',-2],['pcs',0],['distribution',2]]){const d=devices[id];root.add(d);root.updateMatrixWorld(true);d.position.y-=bounds(d,root).min.y;d.position.x+=x;}
 const cabinet=devices.cabinet,pcs=devices.pcs,distribution=devices.distribution;root.updateMatrixWorld(true);
 function make(name,size,colour,parent){const m=new T.Mesh(new T.BoxGeometry(...size),new T.MeshStandardMaterial({color:colour,roughness:.65}));m.name=name;m.userData.storageTeachingGenerated=true;parent.add(m);generated.push(m);return m}
 const sides=[];cabinet.traverse(o=>{if(o.name==='Side_skin_right')sides.push(o)});if(sides.length!==1)throw Error('需要唯一实际柜右侧板');
 const side=sides[0],sideBox=bounds(side,cabinet),centre=sideBox.getCenter(V()),panel=make('派生教学柜外DC接口板',[.018,.24,.32],0x304957,cabinet);
 panel.position.set(sideBox.max.x+.009,sideBox.min.y+.55,centre.z);
 const defs={cabinetPositive:{id:'cabinet-positive',name:'柜外派生教学正口',node:'PORT_cabinet-positive',faceNode:'Terminal_face_cabinet-positive',domain:'DC',polarity:'positive',normalAsset:[1,0,0]},cabinetNegative:{id:'cabinet-negative',name:'柜外派生教学负口',node:'PORT_cabinet-negative',faceNode:'Terminal_face_cabinet-negative',domain:'DC',polarity:'negative',normalAsset:[1,0,0]}};
 for(const [key,dy,z,colour]of [['cabinetPositive',.055,.07,0xca3428],['cabinetNegative',-.055,-.07,0x22252b]]){
  const def=defs[key],mount=make('Connector_body_'+def.id,[.03,.04,.04],colour,cabinet),face=make(def.faceNode,[.006,.025,.025],0xb0b8bb,cabinet);
  mount.position.set(sideBox.max.x+.033,panel.position.y+dy,z);face.position.set(sideBox.max.x+.051,panel.position.y+dy,z);
  const node=new T.Object3D();node.name=def.node;node.position.copy(face.position).x+=.003;cabinet.add(node);
 }
 const pcsDefinition=storageAssets.find(a=>a.id==='storage-pcs');
 defs.pcsPositive={...pcsDefinition.ports.find(p=>p.polarity==='positive')};defs.pcsNegative={...pcsDefinition.ports.find(p=>p.polarity==='negative')};defs.pcsAC={...pcsDefinition.ports.find(p=>p.domain==='AC_BUNDLE')};
 const distributionDefinition=electricalCatalog.find(a=>a.id==='ac-distribution').ports.find(p=>p.id==='ac-input');
 defs.distributionAC={id:'distribution-ac-display',domain:'AC_BUNDLE',polarity:null,physicalStatus:'derived-display-projection-of-concept-anchor',sourceDefinition:distributionDefinition};
 const door=distribution.getObjectByName('Independent_enclosure_door');if(!door?.isMesh)throw Error('缺少实际配电柜左门显示面');
 root.updateMatrixWorld(true);door.geometry.computeBoundingBox();const doorBox=door.geometry.boundingBox.clone(),semanticLocal=door.worldToLocal(getPortWorld(distribution,distributionDefinition));
 const projected=V(T.MathUtils.clamp(semanticLocal.x,doorBox.min.x+.035,doorBox.max.x-.035),T.MathUtils.clamp(semanticLocal.y,doorBox.min.y+.04,doorBox.max.y-.04),doorBox.max.z+.008);
 const marker=new T.Mesh(new T.RingGeometry(.018,.027,32),new T.MeshBasicMaterial({color:0x1aa4bb,side:T.DoubleSide}));marker.name='配电柜概念接口显示点（非实物端子）';marker.position.copy(projected);marker.userData.storageTeachingGenerated=true;marker.userData.conceptualOnly=true;door.add(marker);generated.push(marker);
 const lines=new T.Group();lines.name='静态储能教学馈线';root.add(lines);
 const floor=make('参考地面（非土建）',[6,.06,2.4],0xb6c0c4,root);floor.position.set(0,-.03,.3);
 const result={root,devices,wireGroup:lines,definitions:defs,checks:[],ports:[],connections:[],energyPath:null,metadata:{scope:'三外观储能教学组合，未加载柜内电芯/簇或PCS内部',exteriorOnly:true,allowTeachingConnections:allowTeachingConnections===true,mode,sourceGLBUnchanged:true,connectionCoordinateSystem:'world',yawUnit:'degrees',remainingUnverified:['柜外派生接口板到柜内电池簇没有链路，不表示内部接通','额定电压、电流、保护、接地、通信协议及厂家针脚未知','概念能量路径不是导体电流、潮流或功率测算','线段表面求交不代表线径/绝缘/全部避障合格'],engineeringApproved:false},updateConnections,dispose};
 function clearLines(){for(const m of [...lines.children]){m.geometry.dispose();m.material.dispose();lines.remove(m)}result.connections=[];result.ports=[];}
 function resolveDistribution(){const semantic=getPortWorld(distribution,distributionDefinition),display=marker.getWorldPosition(V()),normal=V(0,0,1).applyMatrix3(new T.Matrix3().getNormalMatrix(door.matrixWorld)).normalize();return {...defs.distributionAC,name:'配电柜概念接口显示点',position:display.toArray(),normal:normal.toArray(),semanticAnchorWorld:semantic.toArray(),displayEndpointWorld:display.toArray(),projection:true,displayProjection:true,projectionSourceNode:door.name,projectionScope:'既有柜内概念区域显示到左门外侧，投影高度限于实际门面；不是厂家端子，内部链路未建'};}

 function updateConnections(options={}){
  if(Object.hasOwn(options,'mode')){teachingFlow(options.mode);result.metadata.mode=options.mode;}
  if(Object.hasOwn(options,'allowTeachingConnections'))result.metadata.allowTeachingConnections=options.allowTeachingConnections===true;
  clearLines();root.updateMatrixWorld(true);
  try{
   const cp=getStoragePort(cabinet,defs.cabinetPositive),cn=getStoragePort(cabinet,defs.cabinetNegative),pp=getStoragePort(pcs,defs.pcsPositive),pn=getStoragePort(pcs,defs.pcsNegative),pa=getStoragePort(pcs,defs.pcsAC),da=resolveDistribution();
   const links=[{id:'storage-dc-positive',from:cp,to:pp,colour:0xcb3b30},{id:'storage-dc-negative',from:cn,to:pn,colour:0x30353a},{id:'pcs-ac-feeder',from:pa,to:da,colour:0x147fa6}];
   result.ports=[cp,cn,pp,pn,pa,da];
   const eb=new T.Box3().makeEmpty();for(const d of Object.values(devices))eb.union(bounds(d,root));const front=eb.max.z+.3;
   let endpointError=0;
   for(const [i,link]of links.entries()){
    const validation=validateStorageConnection(link.from,link.to,{allowTeaching:result.metadata.allowTeachingConnections});
    const a=root.worldToLocal(V(...link.from.position)),b=root.worldToLocal(V(...link.to.position));let path=[];
    if(validation.ok){const lane=front+i*.22,height=i===0?Math.max(.35,b.y+.10):i===1?Math.max(.48,b.y+.23):Math.min(a.y,b.y)-.03;
     if(i<2){const worldOrigin=root.localToWorld(V()),normal=root.worldToLocal(V(...link.from.normal).add(worldOrigin)).normalize(),out=a.clone().addScaledVector(normal,.12+i*.07);path=[a,out,V(out.x,out.y,lane),V(out.x,height,lane),V(b.x,height,lane),V(b.x,b.y,lane),b];}
     else path=[a,V(a.x,height,a.z+.10),V(a.x,height,lane),V(b.x,height,lane),V(b.x,b.y,lane),b];
     const geometry=new T.BufferGeometry().setFromPoints(path),line=new T.Line(geometry,new T.LineBasicMaterial({color:link.colour}));line.name=link.id;lines.add(line);line.updateWorldMatrix(true,false);const attr=geometry.attributes.position;
     endpointError=Math.max(endpointError,V().fromBufferAttribute(attr,0).applyMatrix4(line.matrixWorld).distanceTo(V(...link.from.position)),V().fromBufferAttribute(attr,attr.count-1).applyMatrix4(line.matrixWorld).distanceTo(V(...link.to.position)));
    }
    result.connections.push({id:link.id,role:link.id,from:link.from.id,to:link.to.id,start:link.from.position,end:link.to.position,points:path.map(p=>root.localToWorld(p.clone()).toArray()),validation,conductorAnimation:false});
   }
   const pb=bounds(panel,cabinet),currentSide=bounds(side,cabinet),attachError=Math.abs(pb.min.x-currentSide.max.x),within=pb.min.y>=currentSide.min.y&&pb.max.y<=currentSide.max.y&&pb.min.z>=currentSide.min.z&&pb.max.z<=currentSide.max.z;
   const bindings=[];for(const [owner,def,p]of [[cabinet,defs.cabinetPositive,cp],[cabinet,defs.cabinetNegative,cn],[pcs,defs.pcsPositive,pp],[pcs,defs.pcsNegative,pn],[pcs,defs.pcsAC,pa]]){const fb=bounds(owner.getObjectByName(def.faceNode),owner),local=owner.worldToLocal(V(...p.position)),axis=owner===cabinet?'x':'z',other=['x','y','z'].filter(a=>a!==axis);bindings.push({id:def.id,error:Math.abs(local[axis]-fb.max[axis]),inside:other.every(a=>local[a]>=fb.min[a]-1e-6&&local[a]<=fb.max[a]+1e-6)});}
   const socketSupport=['cabinet-positive','cabinet-negative'].map(id=>{const b=bounds(cabinet.getObjectByName('Connector_body_'+id),cabinet),f=bounds(cabinet.getObjectByName('Terminal_face_'+id),cabinet);return {id,panelGap:Math.abs(b.min.x-pb.max.x),faceGap:Math.abs(f.min.x-b.max.x),within:b.min.y>=pb.min.y&&b.max.y<=pb.max.y&&b.min.z>=pb.min.z&&b.max.z<=pb.max.z};});
   const separation=checkCableSeparation(result.connections),hits=[],ray=new T.Raycaster(),obstacles=Object.values(devices).flatMap(meshes).filter(o=>!o.userData.conceptualOnly);
   for(const c of result.connections)for(let i=1;i<c.points.length;i++){const a=V(...c.points[i-1]),delta=V(...c.points[i]).sub(a),len=delta.length();if(len<2e-5)continue;ray.set(a,delta.normalize());ray.near=1e-5;ray.far=len-1e-5;for(const h of ray.intersectObjects(obstacles,false))hits.push({connection:c.id,segment:i-1,mesh:h.object.name,position:h.point.toArray()});}
   const markerLocal=marker.position,projectionError=Math.abs(markerLocal.z-(doorBox.max.z+.008)),projectionWithin=markerLocal.x-.027>=doorBox.min.x&&markerLocal.x+.027<=doorBox.max.x&&markerLocal.y-.027>=doorBox.min.y&&markerLocal.y+.027<=doorBox.max.y;
   const feet=Object.entries(devices).map(([id,d])=>({id,height:bounds(d,root).min.y})),standing=feet.every(d=>Math.abs(d.height)<1e-5);
   result.checks=[check('distribution-display-binding','配电柜概念显示点贴实际门面',projectionError<1e-5&&projectionWithin,{projectionError,projectionWithin},'8mm是教学标记离面距离，不是接线柱；原概念锚点不变'),check('teaching-gate','严格布尔教学接线许可',result.metadata.allowTeachingConnections,null,'字符串false等不会授权'),check('cabinet-panel-contact','派生接口板贴柜侧及面域',attachError<1e-5&&within,{attachError,within},'只验证生成板与真实侧板包围面贴合，不代表螺钉与厂家接口'),check('physical-port-binding','端口锚点对应真实接头面',bindings.every(b=>b.error<1e-5&&b.inside),bindings,'真实面极值绑定，不是电气额定检查'),check('cabinet-socket-support','派生插口与接口板承接',socketSupport.every(b=>b.panelGap<1e-5&&b.faceGap<1e-5&&b.within),socketSupport,'派生教学几何承接，非厂家接口'),check('cabinet-internal-link','柜外接口到内部簇链路',false,null,'没有建立，不表示柜内部已经接通'),check('device-floor','三外观设备落参考面',standing,feet,'参考面非实际土建'),check('endpoint-binding','静态线实际缓冲端点',endpointError<1e-5,endpointError,'世界坐标复核'),check('cable-separation','不同静态馈线中心线',separation.ok,separation,'仅几何筛查'),check('device-cable-intersections','静态线段与设备表面求交',hits.length===0,hits,'不包括线径和完整体积碰撞；AC为概念投影口'),check('storage-engineering','实际储能系统工程匹配',false,null,'电压/保护/接地/针脚/内部链路均未核验')];
   result.metadata.endpointErrorM=endpointError;result.metadata.cableSeparation=separation;result.metadata.deviceIntersections=hits;result.metadata.visibleConnectionCount=result.connections.filter(c=>c.points.length).length;
   const order=result.metadata.mode==='charge'?['distribution','pcs','cabinet']:['cabinet','pcs','distribution'];result.energyPath={kind:'conceptual-energy-transfer-not-conductor-current',scope:'concept-energy-only; not conductor current or power calculation',mode:result.metadata.mode,animated:result.metadata.mode!=='idle'&&result.metadata.allowTeachingConnections,deviceOrder:order,points:order.map(id=>{const b=bounds(devices[id],root),p=b.getCenter(V());p.y=b.max.y+.25;return root.localToWorld(p).toArray()}),powerKW:null,simulation:false,internalBatteryChainConnected:false};result.metadata.energyPath=result.energyPath;
   return result;
  }catch(error){clearLines();result.energyPath=null;result.metadata.energyPath=null;result.metadata.visibleConnectionCount=0;result.checks=[check('connection-error','本次未完成校验',false,null,error.message)];throw error;}
 }
 function dispose(){clearLines();for(const m of generated){m.geometry.dispose();m.material.dispose()}root.removeFromParent()}
 root.position.fromArray(position);root.rotation.y=T.MathUtils.degToRad(yaw);updateConnections();return result;
}
