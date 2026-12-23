import * as T from './vendor/three.module.js';
const normalize=s=>String(s).replace(/[^a-z0-9]/gi,'').toLowerCase();
const V=(...p)=>new T.Vector3(...p);
function unique(root,name){if(typeof name!=='string'||!name.trim())throw Error('端口节点名称缺失');const out=[];root.traverse(o=>{if(normalize(o.name)===normalize(name))out.push(o)});if(out.length!==1)throw Error('端口节点不存在或名称不唯一：'+name);return out[0];}
function finiteMatrix(object){const m=object.matrixWorld,d=m.determinant();if(!m.elements.every(Number.isFinite)||!Number.isFinite(d)||d===0)throw Error('端口世界矩阵非有限或退化');}
export function getWindPort(root,definition){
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
// Wind-specific semantics. No charging plug, pinout or rating assumptions.
export const windPairRules=Object.freeze({GEN_VARIABLE_AC:[['source','inlet']],GRID_AC:[['outlet','inlet']],PE:[['bond','earth-terminal']],CONTROL:[['signal-source','signal-inlet']],ROTATION:[['shaft','bearing'],['blade-root','hub-seat']]});
export function validateWindPair(a,b,{allowTeaching=false}={}){
 const reasons=[],validFamily=f=>typeof f==='string'&&f.trim()===f&&f.length>0&&!['unknown','unverified','待核验'].includes(f.toLowerCase());
 if(!a||!b)reasons.push('缺少接口');else{
 if(!Object.hasOwn(windPairRules,a.domain)||!Object.hasOwn(windPairRules,b.domain))reasons.push('未知风电接口域');
 else if(a.domain!==b.domain)reasons.push('变频机侧、网侧、PE、控制及机械不可跨域');
 else if(!windPairRules[a.domain].some(([x,y])=>a.role===x&&b.role===y||a.role===y&&b.role===x))reasons.push('角色配对未定义');
 if(!validFamily(a.pairFamily)||!validFamily(b.pairFamily)||a.pairFamily!==b.pairFamily)reasons.push('配对族未知或不一致');}
 if(allowTeaching!==true)reasons.push('需明确布尔true教学许可');
 return {ok:!reasons.length,reasons,mechanicalOnly:a?.domain==='ROTATION',electricallyConnected:false,engineeringApproved:false,scope:'仅教学角色与域；未知额定、频率范围、同步、接地、保护、针脚或协议均未通过工程核验'};
}
const basePoses=new WeakMap();
function axis(value){if(!Array.isArray(value)||value.length!==3||!value.every(Number.isFinite)||V(...value).lengthSq()<1e-16)throw Error('旋转轴无效');return V(...value).normalize();}
export function applyWindPose(exterior,interior,motionDef,{rotorDeg=0,yawDeg=0}={}){
 if(![rotorDeg,yawDeg].every(Number.isFinite))throw Error('转角必须为有限度数');
 const operations=[];
 for(const [root,def,deg] of [[exterior,motionDef?.yaw,yawDeg],[exterior,motionDef?.rotor,rotorDeg],[interior,motionDef?.interiorYaw,yawDeg]]){
 if(!root||!def)continue;root.updateWorldMatrix(true,true);finiteMatrix(root);const node=unique(root,def.node),ax=axis(def.axisLocal);finiteMatrix(node);operations.push({node,ax,deg});}
 if(!exterior||!motionDef?.yaw||!motionDef?.rotor)throw Error('缺少外观偏航/转子定义');
 for(const {node,ax,deg}of operations){if(!basePoses.has(node))basePoses.set(node,node.quaternion.clone());node.quaternion.copy(basePoses.get(node)).multiply(new T.Quaternion().setFromAxisAngle(ax,T.MathUtils.degToRad(deg)));}
 exterior.updateWorldMatrix(true,true);interior?.updateWorldMatrix(true,true);
 return {rotorDeg,yawDeg,angleUnit:'degrees',interiorYawApplied:!!(interior&&motionDef.interiorYaw),interiorRotorSimulated:false,gearRatioSimulated:false,scope:'相对首次调用基态的几何姿态，不是动力学或齿轮传动仿真'};
}
export function checkWindJoint({rootA,portA,rootB,portB,positionToleranceM=1e-5,angleToleranceDeg=.01}={}){
 if(![positionToleranceM,angleToleranceDeg].every(x=>Number.isFinite(x)&&x>=0))throw Error('公差无效');
 const a=getWindPort(rootA,portA),b=getWindPort(rootB,portB),distanceM=V(...a.position).distanceTo(V(...b.position)),oppositeNormalErrorDeg=T.MathUtils.radToDeg(V(...a.normal).angleTo(V(...b.normal).negate()));
 return {ok:distanceM<=positionToleranceM&&oppositeNormalErrorDeg<=angleToleranceDeg,distanceM,oppositeNormalErrorDeg,a,b,engineeringApproved:false,scope:'仅指定平面中心重合及反法向；不证明完整承托面积、载荷、螺栓或轴承配合'};
}
// Discrete vertices and triangle-edge samples only. This is deliberately not a continuous swept-volume proof.
export function sampleWindBladeTowerClearance({rotorRoot,bladeRoots,towerRoot,axisLocal,anglesDeg=[0,30,60,90,120,150,180,210,240,270,300,330],maxTrianglesPerMesh=256}={}){
 if(!rotorRoot?.isObject3D||!towerRoot?.isObject3D||!Array.isArray(bladeRoots)||!bladeRoots.length||!anglesDeg.length||!anglesDeg.every(Number.isFinite)||!Number.isInteger(maxTrianglesPerMesh)||maxTrianglesPerMesh<1)throw Error('离散避塔采样参数无效');
 const ax=axis(axisLocal),base=rotorRoot.quaternion.clone(),towerMeshes=[];towerRoot.updateWorldMatrix(true,true);finiteMatrix(towerRoot);towerRoot.traverse(o=>{if(o.isMesh)towerMeshes.push(o)});if(!towerMeshes.length)throw Error('缺少塔体实几何');
 for(const bladeRoot of bladeRoots){if(!bladeRoot?.isObject3D)throw Error('缺少叶片对象');let meshes=0;bladeRoot.traverse(m=>{if(!m.isMesh)return;const p=m.geometry?.attributes?.position;if(!p||p.count<3)throw Error('叶片无三角几何');for(let i=0;i<p.count;i++)if(![p.getX(i),p.getY(i),p.getZ(i)].every(Number.isFinite))throw Error('叶片顶点非有限');meshes++;});if(!meshes)throw Error('叶片根下没有真实网格');}
 for(const m of towerMeshes){finiteMatrix(m);const p=m.geometry?.attributes?.position;if(!p||p.count<3)throw Error('塔体缺真实三角几何');for(let i=0;i<p.count;i++)if(![p.getX(i),p.getY(i),p.getZ(i)].every(Number.isFinite))throw Error('塔体顶点非有限');}
 const records=[],ray=new T.Raycaster(),direction=V(.813,.327,.481).normalize();
 try{for(const angleDeg of anglesDeg){rotorRoot.quaternion.copy(base).multiply(new T.Quaternion().setFromAxisAngle(ax,T.MathUtils.degToRad(angleDeg)));rotorRoot.updateWorldMatrix(true,true);finiteMatrix(rotorRoot);let surfaceHits=0,insideSamples=0,samples=0;
 for(const r of bladeRoots){r.updateWorldMatrix(true,true);r.traverse(m=>{if(!m.isMesh)return;finiteMatrix(m);const p=m.geometry.attributes.position,idx=m.geometry.index,n=Math.floor((idx?idx.count:p.count)/3),step=Math.max(1,Math.ceil(n/maxTrianglesPerMesh));for(let t=0;t<n;t+=step){const pts=[0,1,2].map(k=>V().fromBufferAttribute(p,idx?idx.getX(3*t+k):3*t+k).applyMatrix4(m.matrixWorld));for(let i=0;i<3;i++){const start=pts[i],end=pts[(i+1)%3],delta=end.clone().sub(start),len=delta.length();samples++;if(len>1e-8){ray.set(start,delta.multiplyScalar(1/len));ray.near=1e-7;ray.far=len-1e-7;const forward=ray.intersectObjects(towerMeshes,false);ray.set(end,delta.negate());const back=ray.intersectObjects(towerMeshes,false);surfaceHits+=forward.length+back.length;}
 // Cast both directions of each surface to avoid mutating shared material.side.
 const far=1e5;ray.set(start,direction);ray.near=1e-7;ray.far=far;let ds=ray.intersectObjects(towerMeshes,false).map(h=>h.distance);ray.set(start.clone().addScaledVector(direction,far),direction.clone().negate());ray.near=1e-7;ray.far=far-1e-7;ds.push(...ray.intersectObjects(towerMeshes,false).map(h=>far-h.distance));ds.sort((a,b)=>a-b);const uniqueD=ds.filter((d,k)=>k===0||Math.abs(d-ds[k-1])>1e-6);if(uniqueD.length%2)insideSamples++;
 }}});}
 records.push({angleDeg,samples,surfaceHits,insideSamples,ok:surfaceHits===0&&insideSamples===0});}}
 finally{rotorRoot.quaternion.copy(base);rotorRoot.updateWorldMatrix(true,true);}
 return {ok:records.every(r=>r.ok),records,continuousSweepVerified:false,engineeringApproved:false,scope:'选定角度、抽样三角边表面求交与顶点封闭塔体奇偶测试；可能漏掉角度间/未采样三角形/非封闭模型碰撞，不提供最小工程净距'};
}
export function checkWindSupport({rootA,portA,rootB,portB,toleranceM=1e-5,angleToleranceDeg=.01}={}){
 if(!Number.isFinite(toleranceM)||toleranceM<0||!Number.isFinite(angleToleranceDeg)||angleToleranceDeg<0)throw Error('支承容差无效');
 const a=getWindPort(rootA,portA),b=getWindPort(rootB,portB),normal=V(...a.normal),planeGapM=Math.abs(V(...b.position).sub(V(...a.position)).dot(normal)),angleErrorDeg=T.MathUtils.radToDeg(normal.angleTo(V(...b.normal).negate()));
 function contains(root,def,point){const mesh=unique(root,def.faceNode),g=mesh.geometry,p=g.attributes.position,idx=g.index,n=idx?idx.count:p.count,local=mesh.worldToLocal(point.clone()),plane=g.boundingBox[def.face.side][def.face.axis],eps=Math.max(1e-8,g.boundingBox.getSize(V()).length()*1e-6);local[def.face.axis]=plane;for(let i=0;i+2<n;i+=3){const v=[0,1,2].map(k=>V().fromBufferAttribute(p,idx?idx.getX(i+k):i+k));if(v.every(x=>Math.abs(x[def.face.axis]-plane)<eps)){const tri=new T.Triangle(...v),q=tri.closestPointToPoint(local,V());if(q.distanceTo(local)<=eps)return true;}}return false;}
 const projectedCentreContact=contains(rootA,portA,V(...b.position))||contains(rootB,portB,V(...a.position));
 return {ok:planeGapM<=toleranceM&&angleErrorDeg<=angleToleranceDeg&&projectedCentreContact,planeGapM,angleErrorDeg,projectedCentreContact,engineeringApproved:false,scope:'实际平面共面/反法向且至少一面重心投影落在另一实三角面；不等于完整接触面积或承载能力'};
}
