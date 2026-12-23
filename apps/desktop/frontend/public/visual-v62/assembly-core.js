import * as THREE from './vendor/three.module.js';
const V=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z),norm=s=>s.replace(/[ _]/g,'').toLowerCase();
const named=(root,prefix)=>{const a=[];root.traverse(o=>{if(o.isMesh&&norm(o.name).startsWith(norm(prefix)))a.push(o);});return a;};
const points=o=>{o.updateWorldMatrix(true,false);const a=o.geometry.attributes.position,r=[];for(let i=0;i<a.count;i++)r.push(V().fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld));return r;};
const center=ps=>ps.reduce((a,p)=>a.add(p),V()).multiplyScalar(1/ps.length);
const extent=(ps,axis)=>[Math.min(...ps.map(p=>p.dot(axis))),Math.max(...ps.map(p=>p.dot(axis)))];
const check=(id,label,ok,value,unit,message)=>({id,label,ok,value,unit,message});
function railPlane(mount){mount.updateWorldMatrix(true,true);const rails=named(mount,'Module bearing rail');if(rails.length!==2)throw Error('需要两根实际承托导轨');const ps=rails.map(points),c=ps.map(center);const worldX=V(1,0,0).transformDirection(mount.matrixWorld);const delta=c[1].clone().sub(c[0]);let n;if(Math.abs(delta.clone().normalize().dot(worldX))>.9){const rail=rails[0];rail.geometry.computeBoundingBox();const size=rail.geometry.boundingBox.getSize(V()),axis=size.y>size.x&&size.y>size.z?V(0,1,0):size.z>size.x?V(0,0,1):V(1,0,0);const longitudinal=axis.transformDirection(rail.matrixWorld);n=worldX.clone().cross(longitudinal).normalize();}else n=worldX.clone().cross(delta).normalize();const up=V(0,1,0).transformDirection(mount.matrixWorld);if(n.dot(up)<0)n.negate();const tops=ps.map(a=>extent(a,n)[1]),d=(tops[0]+tops[1])/2;const p=center(c);p.addScaledVector(n,d-p.dot(n));const z=worldX.clone().cross(n).normalize();return {point:p,normal:n,x:worldX,z,rails,points:ps.flat(),coplanar:Math.abs(tops[0]-tops[1]),quaternion:new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(worldX,n,z))};}
export function analyzeMount(root){return railPlane(root);}
function frameMeshes(root){const a=[];root.traverse(o=>{if(o.isMesh&&([].concat(o.material)).some(m=>/extruded aluminium/i.test(m.name)))a.push(o);});if(!a.length)throw Error('组件无可识别Extruded aluminium背框材质，不能改用全模型底部');return a;}
export function buildAssembly({moduleSource,mountSource,roofSource=null,mountId='flat-mount',width=1.165,length=2.105,thickness=undefined,position=[0,0,0],yaw=0,adaptClamps=false}={}){
 if(!Array.isArray(position)||position.length!==3||!position.every(Number.isFinite)||!Number.isFinite(yaw))throw Error('position需三个有限数，yaw需有限度数');
 if(!Number.isFinite(width)||!Number.isFinite(length)||width<=0||length<=0)throw Error('宽长必须为正有限数');
 if(thickness!==undefined&&(!Number.isFinite(thickness)||thickness<.015||thickness>.1))throw Error('组件厚度须0.015–0.1m');
 const root=new THREE.Group();root.name='Diagnostic geometry assembly';const mount=mountSource.clone(true);root.add(mount);root.updateMatrixWorld(true);const plane=railPlane(mount);
 const model=moduleSource.clone(true);model.updateMatrixWorld(true);const frames=frameMeshes(model),frame=frames[0];const basis=frame.getWorldQuaternion(new THREE.Quaternion());const inverse=basis.clone().invert();const sourcePts=frames.flatMap(points).map(p=>p.applyQuaternion(inverse));const bounds=new THREE.Box3().setFromPoints(sourcePts),size=bounds.getSize(V()),mid=bounds.getCenter(V());
 const carrier=new THREE.Group(),normalizer=new THREE.Group();normalizer.quaternion.copy(inverse);normalizer.add(model);const offset=new THREE.Group();offset.position.set(-mid.x,-bounds.min.y,-mid.z);offset.add(normalizer);carrier.add(offset);carrier.scale.set(width/size.x,thickness===undefined?1:thickness/size.y,length/size.z);carrier.quaternion.copy(plane.quaternion);carrier.position.copy(plane.point);root.add(carrier);
 root.updateMatrixWorld(true);
 const result={root,mount,moduleCarrier:carrier,module:model,checks:[],anchors:[],metadata:{mountId,width,length,thickness:thickness??size.y,sourceThickness:size.y,sourceWidth:size.x,sourceLength:size.z,backFrameLocalY:bounds.min.y,sourceModelsUnchanged:true,adaptClamps,derivedAdjustments:[],remainingUnverified:['压块与导轨紧固槽、孔位、螺纹连接' ,'真实面接触和接线盒/线缆碰撞','锁边夹持槽及夹持力/工程性能'],resourceOwnership:'仅派生参考板拥有独立几何材质，其余共享源缓存；移动仅修改克隆节点变换',yawUnit:'degrees',yaw,anchorsCoordinateSystem:'world',roofPlaneCoordinateSystem:'assembly-local-before-placement',scope:'几何教学挂接，不是工程认证；导轨支承采用实际顶面极值切平面，不保证整个面接触。'}};
 result._frame=frames;result._baseRoofChecks=[];
 result.metadata.beforeAdjustments=validateAssembly(result).map(c=>({...c}));
 if(adaptClamps)adaptModuleClamps(result);
 if(roofSource){
  const roof=roofSource.clone(true);result.roof=roof;
  if(mountId!=='slope-mount')result._baseRoofChecks.push(check('roof-type','屋面与支架类型',false,null,'','配重平铺/倾角支架不能直接套用双坡金属屋顶；请使用独立平面参考底座。'));
  else{
   // Face normal from actual roof mesh axes. Source roof mesh thin local Y is the normal in GLTF.
   roof.updateMatrixWorld(true);const panels=named(roof,'Color steel roof');if(!panels.length)throw Error('未找到实际屋面板');const panel=panels[0],pps=points(panel);const q=panel.getWorldQuaternion(new THREE.Quaternion());let n=V(0,1,0).applyQuaternion(q);if(n.y<0)n.negate();const top=extent(pps,n)[1];
   const feet=named(mount,'Standing seam clamp');const feetCenters=feet.map(o=>center(points(o)));let footN=plane.normal.clone();const currentQ=root.getWorldQuaternion(new THREE.Quaternion());footN.applyQuaternion(currentQ);const correction=new THREE.Quaternion().setFromUnitVectors(footN,n);root.quaternion.premultiply(correction);root.updateMatrixWorld(true);
   // Anchor assembly centre onto a roof half, align lowest clamp projection to roof skin.
   const target=center(pps);const origin=root.getWorldPosition(V());root.position.add(V(target.x-origin.x,0,target.z-origin.z));root.updateMatrixWorld(true);const fpts=feet.flatMap(points);const low=extent(fpts,n)[0];root.position.addScaledVector(n,top-low);root.updateMatrixWorld(true);
   const seams=named(roof,'Standing seam').map(o=>center(points(o)));
   const seamError=()=>Math.max(...feet.map(o=>{const f=center(points(o));return Math.min(...seams.map(s=>Math.abs(s.x-f.x)));}));
   const beforeSeam=seamError();
   if(adaptClamps)for(const foot of feet){const c=center(points(foot));const target=seams.reduce((best,s)=>Math.abs(s.x-c.x)<Math.abs(best.x-c.x)?s:best);moveDerived(foot,V(target.x-c.x,0,0),result,'锁边夹具仅横向对齐实际缝中心');}
   const maxMiss=seamError();result.metadata.seamAlignment={beforeMm:beforeSeam*1000,afterMm:maxMiss*1000,coordinateSystem:'assembly-local-before-placement',scope:'仅横向中心对齐；无夹持槽、真实接触或夹持力验证'};
   result._baseRoofChecks.push(check('roof-seam-fit','夹具与实际锁边横向匹配',maxMiss<.015,maxMiss*1000,'mm','源夹具间距与屋面锁边间距未必兼容；只贴合屋面法向不能称为锁边夹持通过。'));
   result._baseRoofChecks.push(check('roof-contact','屋面挂接完整性',false,null,'','仅完成夹具最低点与屋面皮肤的几何对齐；锁边夹持槽/局部面接触/碰撞尚未完整验证，不宣称安装成立。'));
   result.metadata.roofNormal=n.toArray();result.metadata.roofSkinProjection=top;
  }
 }
 if(mountId==='flat-mount'||mountId==='tilt-mount'){
  root.updateMatrixWorld(true);const ballast=named(mount,'Concrete ballast').flatMap(points);const b=new THREE.Box3().setFromPoints(ballast.length?ballast:plane.points);const size=b.getSize(V()),c=b.getCenter(V());const board=new THREE.Mesh(new THREE.BoxGeometry(Math.max(size.x+1.2,width+1),.08,Math.max(size.z+1.2,length+1)),new THREE.MeshStandardMaterial({color:0xc3ccd1,roughness:.95}));board.name='参考平屋面（非建筑产品）';board.position.set(c.x,b.min.y-.04,c.z);board.userData.assemblyGeneratedVisualOnly=true;root.add(board);result.metadata.generatedVisualOnly=['参考平屋面（非建筑产品）'];
 }
 const placement=new THREE.Group();placement.name='Assembly placement';placement.add(root);if(result.roof&&mountId==='slope-mount')placement.add(result.roof);placement.position.fromArray(position);placement.rotation.y=THREE.MathUtils.degToRad(yaw);placement.updateMatrixWorld(true);result.root=placement;result.metadata.sharedSourceGeometry=true;result.metadata.sharedSourceMaterials=true;
 validateAssembly(result);result.metadata.afterAdjustments=result.checks.map(c=>({...c}));return result;
}
export function validateAssembly(result){
 const {root,mount,moduleCarrier:carrier,module,metadata}=result;root.updateMatrixWorld(true);const plane=railPlane(mount),frames=frameMeshes(module);const framePts=frames.flatMap(points);const d=plane.point.dot(plane.normal),lo=extent(framePts,plane.normal)[0];const moduleNormal=V(0,1,0).applyQuaternion(carrier.getWorldQuaternion(new THREE.Quaternion()));const angle=THREE.MathUtils.radToDeg(moduleNormal.angleTo(plane.normal));
 const frameX=extent(framePts,plane.x),railX=extent(plane.points,plane.x);const railZ=plane.rails.map(r=>center(points(r)).dot(plane.z)),frameZ=extent(framePts,plane.z);const longitudinal=metadata.mountId==='floating-mount';const cover=longitudinal?plane.rails.every(r=>{const x=center(points(r)).dot(plane.x);return x>=frameX[0]&&x<=frameX[1]}):frameX[0]>=railX[0]-.001&&frameX[1]<=railX[1]+.001&&railZ.every(z=>z>=frameZ[0]&&z<=frameZ[1]);
 const clamps=named(mount,'Module end clamp').map(o=>center(points(o)).dot(plane.x));const clampMiss=Math.max(...clamps.map(x=>Math.min(Math.abs(x-frameX[0]),Math.abs(x-frameX[1]))));
 const frameTop=extent(framePts,plane.normal)[1],clampTopError=Math.max(...named(mount,'Module end clamp').map(o=>Math.abs(extent(points(o),plane.normal)[0]-frameTop)));
 if(result.roof&&metadata.mountId==='slope-mount'){
  result.roof.updateWorldMatrix(true,true);const axis=V(1,0,0).transformDirection(result.roof.matrixWorld);
  const seams=named(result.roof,'Standing seam').map(o=>center(points(o)).dot(axis)),feet=named(mount,'Standing seam clamp').map(o=>center(points(o)).dot(axis));
  const miss=feet.length&&seams.length?Math.max(...feet.map(x=>Math.min(...seams.map(s=>Math.abs(s-x))))):Infinity;
  result._baseRoofChecks=result._baseRoofChecks.map(c=>c.id==='roof-seam-fit'?check(c.id,c.label,Number.isFinite(miss)&&miss<.015,Number.isFinite(miss)?miss*1000:null,'mm','每次按当前世界变换下屋顶横向轴重算；只验证横向中心，不验证槽体/接触/夹持力。'):c);
  if(metadata.seamAlignment)metadata.seamAlignment.lastValidatedMm=Number.isFinite(miss)?miss*1000:null;
 }
 result.checks=[check('clamp-top','压块下沿与背框顶面投影',clampTopError<.001,clampTopError*1000,'mm','只验证沿支承法向的极值投影，不验证压块面角度、实际接触面积或夹紧力。'),check('frame-contact','背框对导轨支承面高度',Math.abs(lo-d)<.001,(lo-d)*1000,'mm','以铝背框材质识别，不以接线盒或整模型最低点判定。'),check('inclination','组件与支承平面倾角差',angle<.05,angle,'°','使用真实导轨顶面支承平面及组件载体法向。'),check('rail-plane','两导轨切平面高度差',plane.coplanar<.001,plane.coplanar*1000,'mm','相同法向下两根真实导轨极值应共面。'),check('coverage','导轨承托覆盖',cover,null,'','组件宽度不超出导轨总跨度，两个承托轨中心位于组件长度内。'),check('clamp-fit','压块与背框边缘匹配',clampMiss<.025,clampMiss*1000,'mm',metadata.adaptClamps?'派生压块中心按背框边缘调位；仅极值切面定位，孔位和真实夹持未验证。':'几何边缘距离阈值仅用于演示筛查；源压块未自动移动，不是夹持认证。'),check('collision-verification','完整碰撞/接触检查',false,null,'','当前仅验证背框最低投影与导轨极值切面，未验证接线盒、线缆、非背框穿模及实际接触面积；不能判定完整装配安全。'),...result._baseRoofChecks];
 result.anchors=[{name:'导轨支承面',position:plane.point.toArray(),kind:'support'},{name:'组件背框定位',position:carrier.getWorldPosition(V()).toArray(),kind:'frame'}];for(const [prefix,label,kind] of [['Module end clamp','组件压块','clamp'],['Standing seam clamp','锁边夹具','seam-clamp']])named(mount,prefix).forEach((o,i)=>result.anchors.push({name:label+' '+(i+1),position:center(points(o)).toArray(),kind}));metadata.ok=result.checks.every(c=>c.ok);return result.checks;
}

/** Release generated visual board ONLY. Source GLB buffers/materials remain cache-owned. */
export function disposeAssembly(result){const root=result.root??result;root.traverse(o=>{if(o.userData?.assemblyGeneratedVisualOnly){o.geometry?.dispose();for(const m of [].concat(o.material??[]))m.dispose();}});root.removeFromParent();}

function moveDerived(object,worldDelta,result,reason){
 object.updateWorldMatrix(true,false);const before=object.position.clone(),world=object.getWorldPosition(V());object.position.copy(object.parent.worldToLocal(world.add(worldDelta)));object.updateMatrixWorld(true);
 result.metadata.derivedAdjustments.push({node:object.name,reason,coordinateSystem:'node-parent-local',before:before.toArray(),after:object.position.toArray(),delta:object.position.clone().sub(before).toArray(),displacementM:worldDelta.length()});
}
function adaptModuleClamps(result){
 const plane=railPlane(result.mount),framePts=frameMeshes(result.module).flatMap(points),span=extent(framePts,plane.x),top=extent(framePts,plane.normal)[1];const fasteners=named(result.mount,'Hex fastener'),used=new Set();
 for(const clamp of named(result.mount,'Module end clamp')){
  const ps=points(clamp),c=center(ps),x=c.dot(plane.x),edge=Math.abs(x-span[0])<Math.abs(x-span[1])?span[0]:span[1];
  const delta=plane.x.clone().multiplyScalar(edge-x).addScaledVector(plane.normal,top-extent(ps,plane.normal)[0]);
  const bolt=fasteners.filter(f=>!used.has(f)).sort((a,b)=>center(points(a)).distanceTo(c)-center(points(b)).distanceTo(c))[0];
  moveDerived(clamp,delta,result,'压块中心对齐铝框外侧边，压块最低投影贴框顶部；不验证面接触');
  if(bolt){used.add(bolt);moveDerived(bolt,delta,result,'对应最近紧固件与压块同移；孔位/螺纹啮合未验证');}
 }
}
