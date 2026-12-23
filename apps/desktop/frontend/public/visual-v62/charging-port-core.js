import * as T from './vendor/three.module.js';
const normalize=s=>String(s).replace(/[^a-z0-9]/gi,'').toLowerCase();
const V=(...p)=>new T.Vector3(...p);
export const chargingPairRules=Object.freeze({
 AC_SUPPLY:[['supply-outlet','supply-inlet'],['plug','inlet']],
 EV_AC:[['plug','inlet'],['cable-end','cable-origin']],
 EV_DC:[['plug','inlet'],['cable-end','cable-origin']],
 DOCK:[['dock-plug','dock-seat']],
 CONTROL:[['control-plug','control-inlet']],
 PE:[['pe-plug','pe-terminal']]
});
function unique(root,name){if(typeof name!=='string'||!name.trim())throw Error('端口节点名称缺失');const out=[];root.traverse(o=>{if(normalize(o.name)===normalize(name))out.push(o)});if(out.length!==1)throw Error('端口节点不存在或名称不唯一：'+name);return out[0];}
function finiteMatrix(object){const m=object.matrixWorld,d=m.determinant();if(!m.elements.every(Number.isFinite)||!Number.isFinite(d)||d===0)throw Error('端口世界矩阵非有限或退化');}
export function getChargingPort(root,definition){
 if(!root?.isObject3D||!definition?.face||!['x','y','z'].includes(definition.face.axis)||!['min','max'].includes(definition.face.side))throw Error('端口根对象/真实面定义无效');
 const node=unique(root,definition.node),face=unique(root,definition.faceNode);if(!face.isMesh||!face.geometry?.attributes.position)throw Error('接口必须绑定真实几何网格');
 root.updateWorldMatrix(true,true);for(const o of [root,node,face])finiteMatrix(o);
 const geometry=face.geometry,position=geometry.attributes.position,index=geometry.index;geometry.computeBoundingBox();const box=geometry.boundingBox,axis=definition.face.axis,side=definition.face.side,plane=box[side][axis],epsilon=Math.max(1e-8,box.getSize(V()).length()*1e-6);
 if(!Number.isFinite(plane))throw Error('接口几何坐标无效');
 let totalArea=0;const centre=V(),count=index?index.count:position.count;
 for(let i=0;i+2<count;i+=3){const ids=[0,1,2].map(k=>index?index.getX(i+k):i+k),[a,b,c]=ids.map(id=>V().fromBufferAttribute(position,id));if(![a,b,c].every(p=>p.toArray().every(Number.isFinite)))throw Error('接口几何含非有限顶点');
  if([a,b,c].every(p=>Math.abs(p[axis]-plane)<=epsilon)){const area=b.clone().sub(a).cross(c.clone().sub(a)).length()/2;if(area>1e-16){centre.add(a.add(b).add(c).multiplyScalar(area/3));totalArea+=area;}}
 }
 if(!(totalArea>1e-16))throw Error('指定极值面没有可验证的平面三角形');
 centre.multiplyScalar(1/totalArea);const normal=V();normal[axis]=side==='max'?1:-1;normal.applyMatrix3(new T.Matrix3().getNormalMatrix(face.matrixWorld)).normalize();
 const world=face.localToWorld(centre.clone());if(!world.toArray().every(Number.isFinite)||!normal.toArray().every(Number.isFinite)||normal.lengthSq()<.5)throw Error('接口变换结果无效');
 return {...definition,position:world.toArray(),normal:normal.toArray(),localFacePoint:centre.toArray(),faceAreaLocal:totalArea,positionMethod:'area-weighted planar-triangle centroid at specified local extreme face',coordinateSystem:'world',engineeringApproved:false};
}
export function validateChargingPair(a,b,{allowTeaching=false}={}){
 const reasons=[],domain=a?.domain;
 if(!a||!b)reasons.push('缺少复合接口定义');
 else{
  if(!Object.hasOwn(chargingPairRules,domain)||!Object.hasOwn(chargingPairRules,b.domain))reasons.push('未知接口域');
  else if(domain!==b.domain)reasons.push('供电、车辆AC/DC、机械挂座、控制与PE不可跨域');
  else if(!chargingPairRules[domain].some(([x,y])=>(a.role===x&&b.role===y)||(a.role===y&&b.role===x)))reasons.push('未定义该角色配对');
  const validFamily=f=>typeof f==='string'&&f.trim()===f&&f.length>0&&!['unknown','unverified','待核验'].includes(f.toLowerCase());
  if(!validFamily(a.pairFamily)||!validFamily(b.pairFamily)||a.pairFamily!==b.pairFamily)reasons.push('教学配对族未明确或不一致');
 }
 if(allowTeaching!==true)reasons.push('仅布尔true可允许教学配对');
 const mechanicalOnly=domain==='DOCK'&&a?.domain===b?.domain;
 return {ok:reasons.length===0,reasons,mechanicalOnly,electricallyConnected:false,teachingElectricalRelation:reasons.length===0&&!mechanicalOnly,engineeringApproved:false,scope:'复合接口教学角色/域配对；DOCK仅机械。即使通过也不证明针脚、协议、额定电压、绝缘、卡扣、防水或真实电气接通'};
}
export function attachChargingPlug({plugSource,plugPort,targetRoot,targetPort,allowTeaching=false,gapM=0,rollDeg=0}={}){
 const validation=validateChargingPair(plugPort,targetPort,{allowTeaching});if(!validation.ok)throw Error(validation.reasons.join('；'));
 if(!plugSource?.isObject3D||!targetRoot?.isObject3D||!Number.isFinite(gapM)||gapM<0||!Number.isFinite(rollDeg))throw Error('挂接资源/间距/转角无效');
 if(!['plug','dock-plug','control-plug','pe-plug','supply-outlet','cable-end'].includes(plugPort.role))throw Error('挂接源角色必须为插头侧');
 const sourceClone=plugSource.clone(true),root=new T.Group();root.name='派生教学同轴枪挂接';root.add(sourceClone);root.updateMatrixWorld(true);
 const before=getChargingPort(sourceClone,plugPort),target=getChargingPort(targetRoot,targetPort),targetNormal=V(...target.normal),desiredNormal=targetNormal.clone().negate();
 root.quaternion.setFromUnitVectors(V(...before.normal),desiredNormal);root.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(desiredNormal,T.MathUtils.degToRad(rollDeg)));
 root.updateMatrixWorld(true);const rotated=getChargingPort(sourceClone,plugPort),desired=V(...target.position).addScaledVector(targetNormal,gapM);root.position.copy(desired.sub(V(...rotated.position)));root.updateMatrixWorld(true);
 const actual=getChargingPort(sourceClone,plugPort),positionError=V(...actual.position).distanceTo(V(...target.position).addScaledVector(targetNormal,gapM)),angleErrorDeg=T.MathUtils.radToDeg(V(...actual.normal).angleTo(desiredNormal));
 let coverClear=true;if(targetPort.hideOnMate){const cover=unique(targetRoot,targetPort.hideOnMate);coverClear=false;for(let n=cover;n;n=n.parent){if(n.visible===false){coverClear=true;break}if(n===targetRoot)break}}
 return {root,plug:sourceClone,sourcePort:actual,targetPort:target,validation,checks:[{id:'target-cover-open',ok:coverClear,value:targetPort.hideOnMate||null},{id:'coaxial-position',ok:positionError<1e-6,value:positionError},{id:'opposite-normals',ok:angleErrorDeg<1e-4,value:angleErrorDeg}],metadata:{scope:'仅接口中心同轴与反法向定位；不验证车身/枪体避障、卡扣、插入深度、针脚和电气接通',gapM,rollDeg,requiredHiddenTargetPart:targetPort.hideOnMate||null,doesNotChangeTargetVisibility:true,coordinateSystem:'world; returned root must remain world-root or be reparented preserving world matrix',sourceGeometrySharedUnmodified:true,engineeringApproved:false},dispose(){root.removeFromParent();}};
}
