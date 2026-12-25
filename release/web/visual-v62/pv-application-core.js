import * as T from './vendor/three.module.js';
import {buildAssembly,validateAssembly,disposeAssembly} from './assembly-core.js';
import {electricalCatalog} from './electrical-catalog.js';
import {getPortWorld,effectivePortType,validateConnection} from './electrical-port-core.js';
const V=(...a)=>new T.Vector3(...a);
const generated=(mesh)=>{mesh.userData.pvApplicationGenerated=true;return mesh};
const check=(id,label,ok,message,value,unit)=>({id,label,ok,message,value,unit});
function physicalPoints(group){const ps=[];group.updateWorldMatrix(true,true);group.traverse(o=>{if(o.isMesh&&!o.userData.assemblyGeneratedVisualOnly){const a=o.geometry.attributes.position;for(let i=0;i<a.count;i++)ps.push(new T.Vector3().fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld))}});return ps;}
export function validatePvConnection(role,a,b,options={}){
 const ta=effectivePortType(a,options),tb=effectivePortType(b,options);
 if(role==='ac-feeder')return validateConnection(a,b,options);
 const reasons=[],warnings=['派生教学接线盒与极性分配，不是厂家端子或实际串数设计。'];
 if(options.allowTeachingAssignment!==true)reasons.push('未显式允许派生教学极性，DC连线不绘制。');
 if(role==='module-series'){
  if(a.deviceKind!=='module'||b.deviceKind!=='module'||a.instanceId===b.instanceId||ta!=='DC+'||tb!=='DC-')reasons.push('组件串联必须是不同组件的正极到负极。');
  if(b.sequence!==a.sequence+1)reasons.push('本示例只连接相邻序号，不能跳号或闭环。');
 }else if(role==='string-positive'||role==='string-negative'){
  const expected=role==='string-positive'?'DC+':'DC-';
  if(a.deviceKind!=='module'||b.deviceKind!=='inverter'||a.stringBoundary!==(role==='string-positive'?'positive-end':'negative-end')||ta!==expected||tb!==expected)reasons.push('串端与逆变器教学端口极性/角色不匹配。');
 }else reasons.push('未知连接角色');
 return {ok:reasons.length===0,reasons,warnings,type:role==='module-series'?'series':ta,engineeringVerified:false};
}
function addJunction(assembly,index){
 const carrier=assembly.moduleCarrier,sx=carrier.scale.x,sz=carrier.scale.z,prefix='PV'+(index+1);
 const g=new T.Group();g.name=prefix+' Derived teaching junction box';g.userData.scope='派生教学附件，非源GLB或厂家结构';carrier.add(g);
 const box=generated(new T.Mesh(new T.BoxGeometry(.22/sx,.055,.12/sz),new T.MeshStandardMaterial({color:0x24343f,roughness:.7})));box.position.y=-.0275;g.add(box);
 const ports={};
 for(const [key,sign,color]of [['positive',1,0xcf4539],['negative',-1,0x26303b]]){
  const mesh=generated(new T.Mesh(new T.CylinderGeometry(.011,.011,.045,12),new T.MeshStandardMaterial({color})));mesh.rotation.z=Math.PI/2;mesh.position.set(sign*.13/sx,-.035,0);mesh.scale.y=1/sx;mesh.scale.z=1/sz;g.add(mesh);
  const tip=new T.Object3D();tip.name=prefix+'-'+key+'-teaching-outlet';tip.position.set(sign*.1525/sx,-.035,0);g.add(tip);
  ports[key]={id:prefix+'-'+key,name:prefix+(sign>0?'正极':'负极')+'（派生教学）',node:tip.name,type:'unknown',teachingType:sign>0?'DC+':'DC-',requiresTeachingConsent:true,polarityEvidence:'derived-teaching-assignment-not-manufacturer',deviceKind:'module',instanceId:prefix,sequence:index,geometryBinding:{kind:'anchor'},physicalStatus:'derived-teaching-outlet',normalLocal:[sign,0,0]};
 }
 return ports;
}
export function buildPvApplication({moduleSource,mountSource,inverterSource,distributionSource,count=3,width=1.165,length=2.105,gap=.15,mountId='tilt-mount',adaptClamps=false,allowTeachingAssignment=false,position=[0,0,0],yaw=0}={}){
 if(!Number.isInteger(count)||count<1||count>6)throw Error('组件数量须1至6整数');
 if(![width,length,gap,yaw,...position].every(Number.isFinite)||position.length!==3||width<.5||width>2||length<1||length>3||gap<0||gap>3)throw Error('尺寸、间距或变换无效');
 if(!['flat-mount','tilt-mount','ground-mount','floating-mount'].includes(mountId))throw Error('仅支持平铺/倾角/真实地面支架');
 if(![moduleSource,mountSource,inverterSource,distributionSource].every(o=>o?.isObject3D))throw Error('缺少必需GLB对象');
 const root=new T.Group();root.name='PV teaching application';const modules=[],connections=[],anchors=[],cables=new T.Group();cables.name='Derived teaching cable routes';root.add(cables);
 let pitch;
 for(let i=0;i<count;i++){
  const a=buildAssembly({moduleSource,mountSource,mountId,width,length,adaptClamps,position:[0,0,0]});
  a.root.traverse(o=>{if(o.userData.assemblyGeneratedVisualOnly)o.visible=false});
  root.add(a.root);const ports=addJunction(a,i);ports.positive.stringBoundary=i===count-1?'positive-end':'internal';ports.negative.stringBoundary=i===0?'negative-end':'internal';modules.push({assembly:a,root:a.root,ports,index:i});
 }
 const groupBox=new T.Box3().setFromPoints(physicalPoints(modules[0].root));const groupWidth=groupBox.getSize(V()).x;pitch=groupWidth+gap;modules.forEach((m,i)=>m.root.position.x=(i-(count-1)/2)*pitch);
 const roof=generated(new T.Mesh(new T.BoxGeometry(1,.08,1),new T.MeshStandardMaterial({color:0xc3ccd1,roughness:.95})));
 roof.name='公共参考平屋面（非建筑产品）';roof.position.y=-.04;root.add(roof);
 const inverter=inverterSource.clone(true),distribution=distributionSource.clone(true);inverter.position.set(count*pitch/2+1.0,.6,0);distribution.position.set(count*pitch/2+2.5,0,0);root.add(inverter,distribution);
 const invCatalog=electricalCatalog.find(e=>e.id==='inverter'),distCatalog=electricalCatalog.find(e=>e.id==='ac-distribution');
 const invPos={...invCatalog.ports.find(p=>p.id==='dc-1'),deviceKind:'inverter'},invNeg={...invCatalog.ports.find(p=>p.id==='dc-2'),deviceKind:'inverter'},invAC=invCatalog.ports.find(p=>p.type==='AC'),distAC=distCatalog.ports.find(p=>p.direction==='input')||distCatalog.ports[0];
 const links=[];
 for(let i=0;i<count-1;i++)links.push({id:'series-'+(i+1),role:'module-series',aRoot:modules[i].root,aPort:modules[i].ports.positive,bRoot:modules[i+1].root,bPort:modules[i+1].ports.negative});
 links.push({id:'string-positive',role:'string-positive',aRoot:modules.at(-1).root,aPort:modules.at(-1).ports.positive,bRoot:inverter,bPort:invPos},{id:'string-negative',role:'string-negative',aRoot:modules[0].root,aPort:modules[0].ports.negative,bRoot:inverter,bPort:invNeg},{id:'ac-feeder',role:'ac-feeder',aRoot:inverter,aPort:invAC,bRoot:distribution,bPort:distAC});
 root.position.fromArray(position);root.rotation.y=T.MathUtils.degToRad(yaw);
 const result={root,modules,inverter,distribution,connections,anchors,checks:[],metadata:{scope:'派生教学应用组合；不回写测算，不是施工设计',count,width,length,gap,pitch,groupWidth,effectivePitch:pitch,moduleActualGap:pitch-width,layoutCoordinateSystem:'application-local-before-overall-transform',layoutWorldMeasurement:'当前世界实际间距以每次updateConnections的group-clearance检查为准',gapDefinition:'设备组实际几何包络的最小净间距，不等于组件间距',mountId,adaptClamps,allowTeachingAssignment:allowTeachingAssignment===true,coordinateSystem:'world',units:'metre',yawUnit:'degrees',sourceGLBUnchanged:true,derivedAttachments:'每组件背部示意接线盒/正负出口；不是厂家结构',attachmentPositionReference:'仅以背框下沿载体平面作教学定位；未证明真实背板贴合或厂家安装区域',remainingUnverified:['逆变器挂装支承/墙体尚未建模，当前设备仅示意摆位','接线盒与支架的完整碰撞/布线避障/弯曲半径','实际组件串数、Voc/温度、MPPT、容量及电气保护匹配','支架夹持/承载/防水与屋面工程条件']},updateConnections,dispose};
 function updateConnections(options={}){
  if(Object.hasOwn(options,'allowTeachingAssignment'))result.metadata.allowTeachingAssignment=options.allowTeachingAssignment===true;
  root.updateMatrixWorld(true);while(cables.children.length){const l=cables.children[0];cables.remove(l);l.geometry.dispose();l.material.dispose()}
  connections.length=0;anchors.length=0;let maxError=0,allowed=0;
  const equipment=modules.flatMap(m=>physicalPoints(m.root)).concat(physicalPoints(inverter),physicalPoints(distribution)).map(p=>root.worldToLocal(p));const eb=new T.Box3().setFromPoints(equipment),es=eb.getSize(V()),ec=eb.getCenter(V());roof.scale.set(es.x+.6,1,es.z+1.06);roof.position.set(ec.x,-.04,ec.z-.23);roof.updateMatrixWorld(true);const corridorZ=Math.min(...equipment.map(p=>p.z))-.25;result.metadata.cableCorridor={axis:'application-local Z',value:corridorZ,lanes:{positive:corridorZ,negative:corridorZ-.18,ac:corridorZ-.36},visualLaneOffsetM:.18,referenceSurfaceIncludesVisualCorridors:true,scope:'正负及AC分开前侧视觉走廊；0.18m仅样例视觉分隔，不是规范净距；未做全网格避障/净距/弯曲半径校核'};
  for(const link of links){
   const validation=validatePvConnection(link.role,link.aPort,link.bPort,{allowTeachingAssignment:result.metadata.allowTeachingAssignment});
   const start=getPortWorld(link.aRoot,link.aPort),end=getPortWorld(link.bRoot,link.bPort),points=[];
   if(start.distanceTo(end)<1e-8){validation.ok=false;validation.reasons.push('端点重合，不绘制连线');}
   if(validation.ok){
    const sl=root.worldToLocal(start.clone()),el=root.worldToLocal(end.clone()),low=Math.min(sl.y,el.y)-(link.role==='module-series'?.015:.03);let path;
    if(link.role==='module-series'){
     const down=(ownerRoot,p)=>{const owner=modules.find(m=>m.root===ownerRoot),relative=new T.Matrix4().copy(root.matrixWorld).invert().multiply(owner.assembly.moduleCarrier.matrixWorld),n=V(0,1,0).applyMatrix3(new T.Matrix3().getNormalMatrix(relative)).normalize();return p.clone().addScaledVector(n,mountId!=='flat-mount'?-.12:-.015)};
     path=[sl,down(link.aRoot,sl),down(link.bRoot,el),el];
    }
    else if(link.role==='string-positive'||link.role==='string-negative'){
     const owner=modules.find(m=>m.root===link.aRoot),relative=new T.Matrix4().copy(root.matrixWorld).invert().multiply(owner.assembly.moduleCarrier.matrixWorld);
     const backNormal=V(0,1,0).applyMatrix3(new T.Matrix3().getNormalMatrix(relative)).normalize(),drop=sl.clone().addScaledVector(backNormal,-.12),travelY=Math.min(drop.y,el.y)-.02,laneZ=link.role==='string-negative'?corridorZ-.18:corridorZ;
     path=[sl,drop,V(drop.x,drop.y,laneZ),V(el.x,travelY,laneZ),V(el.x,travelY,el.z),el];
     if(mountId==='floating-mount'&&link.role==='string-positive'){const high=Math.max(drop.y,el.y)+.18;path=[sl,drop,V(drop.x,drop.y,laneZ),V(drop.x,high,laneZ),V(el.x,high,laneZ),V(el.x,high,el.z),el];}

    }else path=[sl,V(sl.x,low,sl.z),V(sl.x,low,corridorZ-.36),V(el.x,low,corridorZ-.36),V(el.x,low,el.z),el];
    points.push(...path.map(p=>root.localToWorld(p.clone())));
    const color=link.role==='module-series'?0x9676bb:link.role==='string-positive'?0xcf4539:link.role==='string-negative'?0x26303b:0x168ed0;
    const localPoints=points.map(p=>root.worldToLocal(p.clone()));const line=generated(new T.Line(new T.BufferGeometry().setFromPoints(localPoints),new T.LineBasicMaterial({color})));line.name=link.id;cables.add(line);allowed++;
    line.updateWorldMatrix(true,false);const pos=line.geometry.attributes.position;maxError=Math.max(maxError,new T.Vector3().fromBufferAttribute(pos,0).applyMatrix4(line.matrixWorld).distanceTo(start),new T.Vector3().fromBufferAttribute(pos,pos.count-1).applyMatrix4(line.matrixWorld).distanceTo(end));
   }
   connections.push({id:link.id,label:({'module-series':'组件间串联','string-positive':'串正端至逆变器','string-negative':'串负端至逆变器','ac-feeder':'逆变器交流束至配电柜'})[link.role],role:link.role,from:{device:link.aPort.instanceId||'inverter',port:link.aPort.id},to:{device:link.bPort.instanceId||(link.bRoot===inverter?'inverter':'distribution'),port:link.bPort.id},start:start.toArray(),end:end.toArray(),points:points.map(p=>p.toArray()),validation});
   anchors.push({name:link.aPort.name,position:start.toArray(),kind:link.role},{name:link.bPort.name,position:end.toArray(),kind:link.role});
  }
  const supports=[];for(const m of modules)m.assembly.mount.traverse(o=>{if(o.isMesh)supports.push(o)});
  const ray=new T.Raycaster(),hits=[];
  for(const c of connections)for(let i=1;i<c.points.length;i++){const from=V(...c.points[i-1]),to=V(...c.points[i]),delta=to.clone().sub(from),distance=delta.length();if(distance<2e-5)continue;ray.set(from,delta.normalize());ray.near=1e-5;ray.far=distance-1e-5;for(const hit of ray.intersectObjects(supports,false))hits.push({connection:c.id,segment:i-1,mesh:hit.object.name,point:hit.point.toArray(),distance:hit.distance})}
  result.metadata.supportSegmentIntersections={count:hits.length,hits,scope:'仅可见线段中心线对支架网格正面求交，不含端部1e-5m、线缆粗细/源设备/接线盒/所有背面，不代表完整碰撞验证'};
  result.metadata.cableSeparation=checkCableSeparation(connections);
  const mechanical=modules.flatMap((m,i)=>validateAssembly(m.assembly).map(c=>({...c,id:'module-'+(i+1)+'-'+c.id,label:'组件'+(i+1)+' '+c.label})));
  const axis=V(1,0,0).transformDirection(root.matrixWorld),spans=modules.map(m=>{const ds=physicalPoints(m.root).map(p=>p.dot(axis));return [Math.min(...ds),Math.max(...ds)]}),clearances=spans.slice(1).map((s,i)=>s[0]-spans[i][1]),minGap=clearances.length?Math.min(...clearances):null;
  result.checks=[check('cable-separation','不同电缆中心线最近距离',result.metadata.cableSeparation.ok,'只检查中心线几何交叉/接触，阈值不是绝缘或规范净距；本批无允许共享端点的角色。',result.metadata.cableSeparation.minimumDistanceM,'m'),check('support-segment-intersections','线段—支架表面求交',hits.length===0,'只检查已画中心线与支架网格表面；有命中即候选穿模，不代表无命中就全碰撞合格。',hits.length,'处'),check('inverter-support','逆变器挂装支承',false,'墙体/挂装支承尚未建模，设备仅教学摆位。'),check('group-clearance','相邻设备组投影包络间距',minGap===null||minGap>=-1e-5,'只筛查布置横向包络重叠，不代替全网格碰撞。',minGap,'m'),check('endpoint-binding','已绘连线双端坐标误差',maxError<1e-5,'以实际Line缓冲顶点变换复核，容差0.01mm；不等于路径无碰撞。',maxError,'m'),check('teaching-consent','派生教学DC极性许可',result.metadata.allowTeachingAssignment,'关闭时DC全部阻止；AC仍仅束状接口示意。'),check('string-engineering','真实串数/电压与保护匹配',false,'未获取产品/项目电气参数，不以3D串数替代设计。'),check('route-clearance','布线完整碰撞/净距',false,'当前连接路径未做障碍、弯曲半径或真实施工校核。'),...mechanical];result.metadata.visibleConnectionCount=allowed;return result;
 }
 function dispose(){root.traverse(o=>{if(o.userData.pvApplicationGenerated){o.geometry?.dispose();for(const mat of [].concat(o.material||[]))mat.dispose()}});for(const m of modules)disposeAssembly(m.assembly);root.removeFromParent()}
 updateConnections();return result;
}

/** Closest distance between two finite segments, including degenerate points. */
export function segmentClosestPoints(a0,a1,b0,b1){
 const u=a1.clone().sub(a0),v=b1.clone().sub(b0),r=a0.clone().sub(b0);
 const a=u.dot(u),e=v.dot(v),f=v.dot(r),eps=1e-18,clamp=x=>Math.max(0,Math.min(1,x));let s,t;
 if(a<=eps&&e<=eps){s=0;t=0}
 else if(a<=eps){s=0;t=clamp(f/e)}
 else {const c=u.dot(r);if(e<=eps){t=0;s=clamp(-c/a)}else{const b=u.dot(v),denom=a*e-b*b;s=denom>eps?clamp((b*f-c*e)/denom):0;t=(b*s+f)/e;if(t<0){t=0;s=clamp(-c/a)}else if(t>1){t=1;s=clamp((b-c)/a)}}}
 const pointA=a0.clone().addScaledVector(u,s),pointB=b0.clone().addScaledVector(v,t);
 return {distanceM:pointA.distanceTo(pointB),pointA,pointB,s,t};
}
/** Current graph has no allowed shared-terminal branch roles: distinct cables touching
 * anywhere are reported. Future bus branching must declare its own shared-endpoint rule.
 * Centerline screening ONLY, never electrical insulation or engineering clearance. */
export function checkCableSeparation(connections,{intersectionToleranceM=1e-5}={}){
 if(!Number.isFinite(intersectionToleranceM)||intersectionToleranceM<=0)throw Error('电缆几何阈值须正有限数');
 const paths=connections.filter(c=>c.points?.length>=2).map(c=>({c,points:c.points.map(p=>{if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite))throw Error('电缆点坐标无效');return V(...p)})}));
 const pairs=[],candidates=[];let minimum=Infinity;
 for(let i=0;i<paths.length;i++)for(let j=i+1;j<paths.length;j++){
  const a=paths[i],b=paths[j];let best=null;
  for(let x=1;x<a.points.length;x++)for(let y=1;y<b.points.length;y++){
   const nearest=segmentClosestPoints(a.points[x-1],a.points[x],b.points[y-1],b.points[y]);
   if(!best||nearest.distanceM<best.distanceM)best={a:a.c.id,b:b.c.id,roleA:a.c.role,roleB:b.c.role,segmentA:x-1,segmentB:y-1,distanceM:nearest.distanceM,pointA:nearest.pointA.toArray(),pointB:nearest.pointB.toArray()};
  }
  pairs.push(best);minimum=Math.min(minimum,best.distanceM);
  if(best.distanceM<intersectionToleranceM)candidates.push({...best,reason:'不同连线中心线接触/交叉；本批未声明任何允许共用端点的角色。'});
 }
 return {ok:candidates.length===0,minimumDistanceM:Number.isFinite(minimum)?minimum:null,intersectionToleranceM,pairMinimums:pairs,candidates,allowedSharedEndpointRoles:[],scope:'有限线段中心线几何筛查；绝缘电缆交叉不等于短路，此阈值不是工程净距、线径或绝缘校核',engineeringVerified:false};
}
