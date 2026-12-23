import * as T from './vendor/three.module.js';
const normalize=s=>String(s).replace(/[^a-z0-9]/gi,'').toLowerCase();
const V=(...p)=>new T.Vector3(...p);
function unique(root,name){if(typeof name!=='string'||!name.trim())throw Error('端口节点名称缺失');const out=[];root.traverse(o=>{if(normalize(o.name)===normalize(name))out.push(o)});if(out.length!==1)throw Error('端口节点不存在或名称不唯一：'+name);return out[0];}
function finiteMatrix(object){const m=object.matrixWorld,d=m.determinant();if(!m.elements.every(Number.isFinite)||!Number.isFinite(d)||d===0)throw Error('端口世界矩阵非有限或退化');}
export function getHVPort(root,definition){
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
export function checkHVContact({rootA,portA,rootB,portB,positionToleranceM=1e-5,angleToleranceDeg=.01}={}){
 if(![positionToleranceM,angleToleranceDeg].every(x=>Number.isFinite(x)&&x>=0))throw Error('公差无效');
 const a=getHVPort(rootA,portA),b=getHVPort(rootB,portB),distanceM=V(...a.position).distanceTo(V(...b.position)),oppositeNormalErrorDeg=T.MathUtils.radToDeg(V(...a.normal).angleTo(V(...b.normal).negate()));
 return {ok:distanceM<=positionToleranceM&&oppositeNormalErrorDeg<=angleToleranceDeg,distanceM,oppositeNormalErrorDeg,a,b,engineeringApproved:false,scope:'仅指定平面中心重合及反法向；不证明完整承托面积、载荷、螺栓或轴承配合'};
}
export function checkHVSupport({rootA,portA,rootB,portB,toleranceM=1e-5,angleToleranceDeg=.01}={}){
 if(!Number.isFinite(toleranceM)||toleranceM<0||!Number.isFinite(angleToleranceDeg)||angleToleranceDeg<0)throw Error('支承容差无效');
 const a=getHVPort(rootA,portA),b=getHVPort(rootB,portB),normal=V(...a.normal),planeGapM=Math.abs(V(...b.position).sub(V(...a.position)).dot(normal)),angleErrorDeg=T.MathUtils.radToDeg(normal.angleTo(V(...b.normal).negate()));
 function contains(root,def,point){const mesh=unique(root,def.faceNode),g=mesh.geometry,p=g.attributes.position,idx=g.index,n=idx?idx.count:p.count,local=mesh.worldToLocal(point.clone()),plane=g.boundingBox[def.face.side][def.face.axis],eps=Math.max(1e-8,g.boundingBox.getSize(V()).length()*1e-6);local[def.face.axis]=plane;for(let i=0;i+2<n;i+=3){const v=[0,1,2].map(k=>V().fromBufferAttribute(p,idx?idx.getX(i+k):i+k));if(v.every(x=>Math.abs(x[def.face.axis]-plane)<eps)){const tri=new T.Triangle(...v),q=tri.closestPointToPoint(local,V());if(q.distanceTo(local)<=eps)return true;}}return false;}
 const projectedCentreContact=contains(rootA,portA,V(...b.position))||contains(rootB,portB,V(...a.position));
 return {ok:planeGapM<=toleranceM&&angleErrorDeg<=angleToleranceDeg&&projectedCentreContact,planeGapM,angleErrorDeg,projectedCentreContact,engineeringApproved:false,scope:'实际平面共面/反法向且至少一面重心投影落在另一实三角面；不等于完整接触面积或承载能力'};
}
// Side labels are relative asset roles, never rated voltage, phase sequence or instantaneous current direction.
export const hvPairRules=Object.freeze({PRIMARY_AC:[['terminal','terminal'],['terminal','conductor-end'],['primary-tap','terminal']],SECONDARY_AC:[['terminal','terminal'],['terminal','conductor-end']],AC_CONDUCTOR:[['terminal','terminal'],['terminal','conductor-end']],CT_SECONDARY:[['measurement-terminal','meter-input']],VT_SECONDARY:[['measurement-terminal','meter-input']],PE:[['bond','earth-terminal'],['terminal','earth-terminal']],MECHANICAL_SUPPORT:[['support-face','supported-face'],['seat','foot']]});
export function validateHVPair(a,b,{allowTeaching=false,connectionKind='conductor-link'}={}){
 const reasons=[],family=f=>typeof f==='string'&&f.trim()===f&&f.length>0&&!['unknown','unverified','待核验'].includes(f.toLowerCase());
 if(!a||!b)reasons.push('缺少接口定义');else{
 if(!Object.hasOwn(hvPairRules,a.domain)||!Object.hasOwn(hvPairRules,b.domain))reasons.push('未知高压/测量/机械接口域');else if(a.domain!==b.domain)reasons.push('主/次侧、CT/VT测量、PE与支承不可跨域');else if(!hvPairRules[a.domain].some(([x,y])=>a.role===x&&b.role===y||a.role===y&&b.role===x))reasons.push('接口角色未定义');
 if(!family(a.pairFamily)||!family(b.pairFamily)||a.pairFamily!==b.pairFamily)reasons.push('教学配对族未明确或不一致');
 if(a===b)reasons.push('同一端口不能自连');
 if(a.domain==='MECHANICAL_SUPPORT'||b.domain==='MECHANICAL_SUPPORT'){if(connectionKind!=='mechanical-contact')reasons.push('机械支承只允许mechanical-contact');}else if(connectionKind==='mechanical-contact')reasons.push('非机械域不能声明机械接触');
 if((a.measurementTapOnly===true||b.measurementTapOnly===true||a.role==='primary-tap'||b.role==='primary-tap')&&connectionKind!=='measurement-branch')reasons.push('VT一次只允许明确测量支路，不可作串联馈通端');}
 if(!['conductor-link','measurement-branch','mechanical-contact'].includes(connectionKind))reasons.push('未知连接语义');
 if(allowTeaching!==true)reasons.push('需布尔true教学许可');
 return {ok:!reasons.length,reasons,connectionKind,mechanicalOnly:a?.domain==='MECHANICAL_SUPPORT',electricallyConnected:false,engineeringApproved:false,currentDirectionInferred:false,scope:'仅教学域/角色配对，不证明额定电压、绝缘配合、保护、测量负担、极性、现场操作或带负荷开断；CT/VT测量端严禁作主功率端'};
}
const hvBases=new WeakMap();
export function applyHVPose(exterior,interior,motionDef,{openRatio=0}={}){
 if(typeof openRatio!=='number'||!Number.isFinite(openRatio)||openRatio<0||openRatio>1)throw Error('开合比例必须是0到1有限数值');
 const operations=[];for(const [root,defs]of [[exterior,motionDef?.exterior||[]],[interior,motionDef?.interior||[]]]){
 if(!Array.isArray(defs))throw Error('运动定义需数组');if(!root)continue;root.updateWorldMatrix(true,true);finiteMatrix(root);
 for(const def of defs){if(!['rotation','translation'].includes(def.kind)||def.unit!==(def.kind==='rotation'?'degrees':'metres')||![def.closed,def.open].every(Number.isFinite)||!Array.isArray(def.axisLocal)||def.axisLocal.length!==3||!def.axisLocal.every(Number.isFinite)||V(...def.axisLocal).lengthSq()<1e-12)throw Error('运动轴/单位/限位无效');const node=unique(root,def.node);finiteMatrix(node);if(operations.some(o=>o.node===node))throw Error('同节点运动定义重复');operations.push({node,def,axis:V(...def.axisLocal).normalize()});}}
 for(const {node,def,axis}of operations){if(!hvBases.has(node))hvBases.set(node,{position:node.position.clone(),quaternion:node.quaternion.clone()});const base=hvBases.get(node),delta=(def.open-def.closed)*openRatio;
 if(def.kind==='rotation')node.quaternion.copy(base.quaternion).multiply(new T.Quaternion().setFromAxisAngle(axis,T.MathUtils.degToRad(delta)));else node.position.copy(base.position).addScaledVector(axis.applyQuaternion(base.quaternion),delta);}
 exterior?.updateWorldMatrix(true,true);interior?.updateWorldMatrix(true,true);return {openRatio,applied:operations.map(({def})=>({node:def.node,kind:def.kind,value:def.closed+(def.open-def.closed)*openRatio,unit:def.unit})),engineeringApproved:false,electricalOperationSimulated:false,scope:'首次调用基态作为几何闭位，绝对比例不累计；只是模型观察，不模拟带负荷隔离、灭弧、联锁、保护或现场操作'};
}
export const getHvPort=getHVPort,validateHvPair=validateHVPair;
export function inspectHVAnnularClearance({root,sleeveNode,conductorNode,axis='y'}={}){
 if(!['x','y','z'].includes(axis))throw Error('孔轴定义无效');const sleeve=unique(root,sleeveNode),conductor=unique(root,conductorNode);root.updateWorldMatrix(true,true);for(const o of [root,sleeve,conductor])finiteMatrix(o);if(!sleeve.isMesh||!conductor.isMesh)throw Error('孔与导体需真实网格');
 const sg=sleeve.geometry;sg.computeBoundingBox();const center=sg.boundingBox.getCenter(V()),axes=['x','y','z'].filter(a=>a!==axis),p=sg.attributes.position,idx=sg.index,n=idx?idx.count:p.count;let innerRadius=Infinity;
 const distSegment=(a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy,t=l?T.MathUtils.clamp(-(a[0]*dx+a[1]*dy)/l,0,1):0;return Math.hypot(a[0]+t*dx,a[1]+t*dy)};
 const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
 for(let i=0;i+2<n;i+=3){const v=[0,1,2].map(k=>{const q=V().fromBufferAttribute(p,idx?idx.getX(i+k):i+k).sub(center);if(!q.toArray().every(Number.isFinite))throw Error('孔几何非有限');return [q[axes[0]],q[axes[1]]]});for(let j=0;j<3;j++)innerRadius=Math.min(innerRadius,distSegment(v[j],v[(j+1)%3]));const c=[cross(v[0],v[1]),cross(v[1],v[2]),cross(v[2],v[0])],area=c.reduce((a,b)=>a+b,0);if(Math.abs(area)>1e-12&&(c.every(x=>x>=0)||c.every(x=>x<=0)))innerRadius=0;}
 let conductorEnvelope=0,axMin=Infinity,axMax=-Infinity;const cp=conductor.geometry.attributes.position;for(let i=0;i<cp.count;i++){const q=sleeve.worldToLocal(conductor.localToWorld(V().fromBufferAttribute(cp,i)));if(!q.toArray().every(Number.isFinite))throw Error('导体几何非有限');axMin=Math.min(axMin,q[axis]);axMax=Math.max(axMax,q[axis]);conductorEnvelope=Math.max(conductorEnvelope,Math.hypot(q[axes[0]]-center[axes[0]],q[axes[1]]-center[axes[1]]));}
 const radialGap=innerRadius-conductorEnvelope,axialOverlap=Math.min(axMax,sg.boundingBox.max[axis])-Math.max(axMin,sg.boundingBox.min[axis]);return {ok:radialGap>0&&axialOverlap>0,innerRadius,conductorEnvelope,radialGap,axialOverlap,coordinateSystem:'sleeve mesh local units; not world engineering clearance',engineeringApproved:false,scope:'实际三角面投影的最小孔半径与导体最大径向包络的保守比较；只适用本批直轴环孔，不证明绝缘距离或全体积碰撞'};
}
