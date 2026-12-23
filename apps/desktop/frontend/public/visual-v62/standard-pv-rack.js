/** Shared row rack for the standard PV viewer only. Metres throughout.
 * Geometry follows measured panel frames. It is a teaching model, not a mounting design.
 * No product ratings, roof loading, fastener selection or waterproofing are inferred.
 */
import * as T from './vendor/three.module.js';
const V=(...v)=>new T.Vector3(...v);
const finite=(n,min,max,name)=>{if(!Number.isFinite(n)||n<min||n>max)throw Error(`${name}须在${min}–${max}范围内`);return n};
const isFrame=o=>o.isMesh&&(o.userData?.isPanelFrame===true||/alumin(?:ium|um).*edge/i.test(o.name)||[].concat(o.material||[]).some(m=>/extruded.*alumin/i.test(m.name)));
function points(object,into){const out=[];object.updateWorldMatrix(true,true);object.traverse(o=>{if(!isFrame(o))return;const a=o.geometry.attributes.position;for(let i=0;i<a.count;i++)out.push(V().fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld).applyMatrix4(into))});if(!out.length)throw Error('组件缺少可测量的 aluminium edge 铝边框');return out}
function meshBounds(object,frame){const out=[];object.updateWorldMatrix(true,true);object.traverse(o=>{if(!o.isMesh)return;const a=o.geometry.attributes.position;for(let i=0;i<a.count;i++)out.push(frame.worldToLocal(V().fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld)))});return new T.Box3().setFromPoints(out)}
const check=(id,label,ok,value=null,message='')=>({id,label,ok,value,message});

/**
 * panels: the current panel-body Object3D array, with visible aluminium edge meshes.
 * parent: optional scene/container to attach root to. If omitted, add root yourself.
 * groundY: horizontal host top in world metres, NOT panel-local coordinates.
 * structureScale: rail cross-section and base/leg hardware section only. Panel anchors,
 * rail span, frame-edge gap and clamp grip faces remain measured and unchanged.
 * update({panels,...}) must be called after replacing panel bodies or changing transforms.
 */
export function createStandardPvRack(options={}){
 let config={baseType:'concrete-piers',hostType:'flat-roof',mountStyle:'tilt',groundY:0,structureScale:1,...options};
 const root=new T.Group();root.name='standard-pv-shared-row-rack';root.userData.standardPvRack=true;root.matrixAutoUpdate=false;
 if(config.parent){if(!config.parent.isObject3D)throw Error('parent须为Object3D');config.parent.add(root)}
 const materials={aluminium:new T.MeshStandardMaterial({color:0x9caeb9,metalness:.82,roughness:.3}),steel:new T.MeshStandardMaterial({color:0x6f8491,metalness:.8,roughness:.34}),bolt:new T.MeshStandardMaterial({color:0x566e7a,metalness:.85,roughness:.27}),concrete:new T.MeshStandardMaterial({color:0xc0c5c6,roughness:.94})};
 const result={root,rails:[],midClamps:[],endClamps:[],bases:[],legs:[],braces:[],checks:[],metadata:{},update,dispose};let destroyed=false;
 const owned=new Set();
 function mesh(parent,name,geometry,material){const o=new T.Mesh(geometry,material);o.name=name;o.castShadow=true;o.receiveShadow=true;o.userData.standardRackGenerated=true;parent.add(o);owned.add(geometry);return o}
 function box(parent,name,position,size,material){const o=mesh(parent,name,new T.BoxGeometry(...size),material);o.position.set(...position);return o}
 function cylinder(parent,name,position,radius,height,material,segments=12){const o=mesh(parent,name,new T.CylinderGeometry(radius,radius,height,segments),material);o.position.set(...position);return o}
 function emptyGeometry(){for(const g of owned)g.dispose();owned.clear();root.clear();for(const k of ['rails','midClamps','endClamps','bases','legs','braces'])result[k].length=0}
 function analyze(){
  const panels=config.panels;if(!Array.isArray(panels)||panels.length<1||panels.length>12||panels.some(p=>!p?.isObject3D))throw Error('panels须为1–12个实际组件对象');
  finite(config.groundY,-10000,10000,'host groundY');finite(config.structureScale,.7,1.4,'支架截面比例');if(config.frameThickness!==undefined)finite(config.frameThickness,.015,.1,'框厚参照');
  if(!['concrete-piers','anchor-plate','riveted-bracket'].includes(config.baseType))throw Error('未知基础形式');
  if(!['low-profile','tilt','raised-flat','raised-tilt'].includes(config.mountStyle))throw Error('未知支架形式');
  if(config.baseType==='riveted-bracket'&&config.hostType!=='compatible-metal')throw Error('铆接支座仅允许明确兼容的金属承载面 compatible-metal 教学场景');
  panels.forEach(p=>p.updateWorldMatrix(true,true));const first=panels[0],m=first.matrixWorld,x=V().setFromMatrixColumn(m,0).normalize(),y=V().setFromMatrixColumn(m,1).normalize(),z=V().setFromMatrixColumn(m,2).normalize();
  if(Math.abs(x.dot(y))+Math.abs(y.dot(z))+Math.abs(x.dot(z))>1e-5||m.determinant()<=0)throw Error('组件变换退化或剪切，不可生成共面支架');
  const angle=T.MathUtils.radToDeg(y.angleTo(V(0,1,0)));if(angle>45)throw Error('仅支持朝上0–45°教学组件姿态；翻面/爆炸视图请隐藏支架');
  const world=new T.Matrix4().makeBasis(x,y,z).setPosition(first.getWorldPosition(V())),inverse=world.clone().invert();
  const bounds=panels.map((p,index)=>({panel:p,index,box:new T.Box3().setFromPoints(points(p,inverse))})).sort((a,b)=>a.box.min.x-b.box.min.x),b0=bounds[0].box;
  for(const item of bounds){const b=item.box,s=b.getSize(V());finite(s.x,.45,2.2,'实测组件宽');finite(s.z,.7,3.8,'实测组件长');finite(s.y,.015,.1,'实测铝框厚');if(Math.max(Math.abs(b.min.y-b0.min.y),Math.abs(b.max.y-b0.max.y),Math.abs(b.min.z-b0.min.z),Math.abs(b.max.z-b0.max.z))>1e-4)throw Error('同排组件须共面且框厚/前后边界一致');}
  const raised=config.mountStyle.startsWith('raised-');
  const frontClearance=Math.min(...bounds.flatMap(({box:b})=>[b.min.x,b.max.x].flatMap(x=>[b.min.y,b.max.y].flatMap(y=>[b.min.z,b.max.z].map(z=>V(x,y,z).applyMatrix4(world).y)))))-config.groundY;
  if(raised&&config.frontClearance!==undefined){finite(config.frontClearance,.8,4,'架高前沿净高 clearance');if(Math.abs(frontClearance-config.frontClearance)>1e-4)throw Error('实测前沿框底净高 clearance 与请求不一致')}
  const gaps=[];for(let i=1;i<bounds.length;i++){const gap=bounds[i].box.min.x-bounds[i-1].box.max.x;finite(gap,.014999,.080001,'实际组件边缘间距 gap');gaps.push(gap)}
  const minimumX=bounds[0].box.min.x,maximumX=bounds.at(-1).box.max.x,span=maximumX-minimumX,length=b0.max.z-b0.min.z,railZ=[b0.min.z+length*.25,b0.max.z-length*.25];
  return {panels,bounds,gaps,world,inverse,raised,frontClearance,normal:y,axisX:x,angle,minimumX,maximumX,span,railZ,frameBottom:b0.min.y,frameTop:b0.max.y,frameThickness:b0.max.y-b0.min.y};
 }
 function update(next={}){try{const nextResult=rebuild(next);root.visible=true;return nextResult}catch(error){root.visible=false;throw error}}
 function rebuild(next={}){
  if(destroyed)throw Error('支架已释放');config={...config,...next};const a=analyze(),scale=config.structureScale,railHeight=.06*scale,railDepth=.055*scale,overhang=.065,flangeThickness=.006,gripOverlap=.012;
  // Bases and posts use the same world support locations at every section scale.
  const supportCount=Math.max(2,Math.ceil(a.span/2.4)+1),inset=Math.min(.18,a.span*.18),supportXs=Array.from({length:supportCount},(_,i)=>T.MathUtils.lerp(a.minimumX+inset,a.maximumX-inset,i/(supportCount-1)));
  const baseHeight=config.baseType==='concrete-piers'?.172*scale:config.baseType==='anchor-plate'?.012*scale:.10*scale;
  const postLocations=[];for(const rz of a.railZ)for(const x of supportXs){const top=V(x,a.frameBottom-railHeight,rz).applyMatrix4(a.world),bottom=V(top.x,config.groundY+baseHeight,top.z);if(top.y-bottom.y<.035*scale)throw Error('组件/导轨低于基础支承需要的高度；提高组件或调整安装面');postLocations.push({top,bottom,x,rz})}
  // Keep independent footing footprints separate on compact teaching frames.
  // Only the plinth/foot plate perimeter is trimmed; post seats and anchors do not move.
  const horizontalDistance=(a,b)=>Math.hypot(a.top.x-b.top.x,a.top.z-b.top.z);
  const maxBaseX=Math.min(...postLocations.slice(1,supportCount).map((p,i)=>horizontalDistance(p,postLocations[i])))-.02;
  const maxBaseZ=horizontalDistance(postLocations[0],postLocations[supportCount])-.02;
  emptyGeometry();root.parent?.updateWorldMatrix(true,false);root.matrix.copy(root.parent?root.parent.matrixWorld.clone().invert().multiply(a.world):a.world);root.updateMatrixWorld(true);
  const inv=root.matrixWorld.clone().invert(),yaw=Math.atan2(-a.axisX.z,a.axisX.x),flatQuaternion=new T.Quaternion().setFromAxisAngle(V(0,1,0),yaw);
  // A continuous extruded T-slot section, one mesh per row rail, no per-module rails.
  const shape=new T.Shape(),h=railHeight,d=railDepth,sh=.006*scale,inner=.015*scale;
  const outline=[[-d/2,-h],[d/2,-h],[d/2,0],[sh,0],[sh,-.012*scale],[inner,-.012*scale],[inner,-.022*scale],[-inner,-.022*scale],[-inner,-.012*scale],[-sh,-.012*scale],[-sh,0],[-d/2,0]];
  outline.forEach(([x,y],i)=>i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
  a.railZ.forEach((rz,i)=>{const g=new T.ExtrudeGeometry(shape,{depth:a.span+2*overhang,bevelEnabled:false,steps:1,curveSegments:1});g.rotateY(Math.PI/2);const rail=mesh(root,'shared-aluminium-rail-'+(i+1),g,materials.aluminium);rail.position.set(a.minimumX-overhang,a.frameBottom,rz);rail.userData.role='continuous-bearing-rail';result.rails.push(rail)});
  function clamp(railIndex,joint,leftEdge,rightEdge,endSide=0){
   const group=new T.Group();group.name=endSide?'row-end-clamp':'shared-mid-clamp';group.userData={role:endSide?'end-clamp':'mid-clamp',railIndex,jointIndex:joint,teachingOnly:true};root.add(group);const rz=a.railZ[railIndex],cx=(leftEdge+rightEdge)/2,gripMin=endSide<0?leftEdge-.018:endSide>0?rightEdge-gripOverlap:leftEdge-gripOverlap,gripMax=endSide<0?leftEdge+gripOverlap:endSide>0?rightEdge+.018:rightEdge+gripOverlap;
   box(group,endSide?'end-clamp-grip-flange':'mid-clamp-grip-flange',[(gripMin+gripMax)/2,a.frameTop+flangeThickness/2,rz],[gripMax-gripMin,flangeThickness,.048],materials.aluminium);
   const stemX=endSide?cx+endSide*.011:cx,stemBottom=a.frameBottom-.018*scale,stemWidth=endSide?.009:Math.min(.012,(rightEdge-leftEdge)*.42);
   box(group,'clamp-vertical-stem',[stemX,(a.frameTop+stemBottom)/2,rz],[stemWidth,a.frameTop-stemBottom,.026*scale],materials.aluminium);
   box(group,'clamp-slot-nut',[stemX,a.frameBottom-.017*scale,rz],[.025,.006*scale,.024*scale],materials.steel);
   cylinder(group,'clamp-fastener-head',[stemX,a.frameTop+flangeThickness+.004,rz],.006,.008,materials.bolt,6);
   group.userData.grip={leftFrameIndex:endSide?joint:joint,rightFrameIndex:endSide?null:joint+1,overlapM:gripOverlap,frameTop:a.frameTop,frameBottom:a.frameBottom};(endSide?result.endClamps:result.midClamps).push(group);
  }
  for(let ri=0;ri<2;ri++){for(let j=0;j<a.bounds.length-1;j++)clamp(ri,j,a.bounds[j].box.max.x,a.bounds[j+1].box.min.x);clamp(ri,0,a.minimumX,a.minimumX,-1);clamp(ri,a.bounds.length-1,a.maximumX,a.maximumX,1)}
  function worldGroup(name,position){const g=new T.Group();g.name=name;g.matrixAutoUpdate=false;g.matrix.copy(inv.clone().multiply(new T.Matrix4().compose(position,flatQuaternion,V(1,1,1))));root.add(g);return g}
  for(const {top,bottom}of postLocations){
   const base=worldGroup('independent-'+config.baseType,V(top.x,config.groundY,top.z));base.userData={baseType:config.baseType,role:'independent-base',hostType:config.hostType,teachingOnly:true};result.bases.push(base);
   if(config.baseType==='concrete-piers'){
    box(base,'concrete-pier',[0,.08*scale,0],[Math.min(.28*scale,maxBaseX),.16*scale,Math.min(.34*scale,maxBaseZ)],materials.concrete);
    box(base,'pier-top-mounting-plate',[0,.166*scale,0],[.18*scale,.012*scale,.18*scale],materials.steel);
   }else if(config.baseType==='anchor-plate'){
    box(base,'mechanical-anchor-plate',[0,.006*scale,0],[Math.min(.24*scale,maxBaseX),.012*scale,Math.min(.22*scale,maxBaseZ)],materials.steel);
    for(const x of [-.085,.085])for(const z of [-.075,.075])cylinder(base,'mechanical-anchor-head',[x*scale,.019*scale,z*scale],.009*scale,.014*scale,materials.bolt,6);
   }else{
    box(base,'riveted-bracket-foot',[0,.006*scale,0],[Math.min(.22*scale,maxBaseX),.012*scale,Math.min(.18*scale,maxBaseZ)],materials.aluminium);
    box(base,'riveted-bracket-upright',[-.055*scale,.056*scale,0],[.012*scale,.088*scale,.14*scale],materials.aluminium);
    box(base,'riveted-bracket-seat',[0,.094*scale,0],[.12*scale,.012*scale,.14*scale],materials.aluminium);
    for(const z of [-.06,.06])cylinder(base,'rivet-head',[.065*scale,.015*scale,z*scale],.006*scale,.006*scale,materials.bolt,16);
   }
   // Vertical post with an inclined top cut meeting the actual rail underside plane.
   const half=.0225*scale,normal=a.normal,constant=normal.dot(top),coords=[];
   for(const upper of [false,true])for(const [x,z]of [[-half,-half],[half,-half],[half,half],[-half,half]]){const horizontal=V(x,0,z).applyQuaternion(flatQuaternion).add(V(top.x,0,top.z));const y=upper?(constant-normal.x*horizontal.x-normal.z*horizontal.z)/normal.y:bottom.y;coords.push(...V(horizontal.x,y,horizontal.z).applyMatrix4(inv).toArray())}
   const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(coords,3));geometry.setIndex([0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]);geometry.computeVertexNormals();const post=mesh(root,'separated-support-leg',geometry,materials.aluminium);post.userData={role:'support-leg',topWorld:top.toArray(),bottomWorld:bottom.toArray(),topCut:'same plane as rail underside'};result.legs.push(post);
  }
  // Raised arrays use real diagonal members between measured vertical columns.
  // Their cross-sections do not stretch with clearance; each beam is cut to length.
  if(a.raised){
   function brace(first,second,plane,reverse=false){
    const low=reverse?second:first,high=reverse?first:second;
    const start=low.bottom.clone().lerp(low.top,.22),end=high.bottom.clone().lerp(high.top,.82);
    const delta=end.clone().sub(start),length=delta.length(),direction=delta.clone().normalize();
    const q=new T.Quaternion().setFromUnitVectors(V(0,1,0),direction),centre=start.clone().lerp(end,.5);
    const beam=mesh(root,'raised-diagonal-brace-'+plane,new T.BoxGeometry(.035*scale,length,.035*scale),materials.steel);
    beam.matrixAutoUpdate=false;beam.matrix.copy(inv.clone().multiply(new T.Matrix4().compose(centre,q,V(1,1,1))));
    beam.userData={role:'diagonal-brace',plane,startWorld:start.toArray(),endWorld:end.toArray(),teachingOnly:true};result.braces.push(beam);
   }
   for(let i=0;i<supportCount;i++){brace(postLocations[i],postLocations[supportCount+i],'transverse');brace(postLocations[i],postLocations[supportCount+i],'transverse',true)}
   for(let row=0;row<2;row++)for(let i=0;i<supportCount-1;i++)brace(postLocations[row*supportCount+i],postLocations[row*supportCount+i+1],'longitudinal',i%2===1);
  }
  root.updateMatrixWorld(true);
  const railBoxes=result.rails.map(r=>meshBounds(r,root)),seatingError=Math.max(...railBoxes.map(b=>Math.abs(b.max.y-a.frameBottom))),railSpan=railBoxes.every(b=>b.min.x<=a.minimumX&&b.max.x>=a.maximumX),clamps=[...result.midClamps,...result.endClamps],gripError=Math.max(...clamps.map(c=>Math.abs(meshBounds(c.getObjectByName(c.userData.role==='mid-clamp'?'mid-clamp-grip-flange':'end-clamp-grip-flange'),root).min.y-a.frameTop)));
  const gripOverlapOK=result.midClamps.every(c=>{const b=meshBounds(c.getObjectByName('mid-clamp-grip-flange'),root),j=c.userData.jointIndex;return b.min.x<=a.bounds[j].box.max.x-.01&&b.max.x>=a.bounds[j+1].box.min.x+.01});
  const groundInverse=new T.Matrix4().compose(V(),flatQuaternion,V(1,1,1)).invert(),groundFrame={worldToLocal:p=>p.applyMatrix4(groundInverse)},bases=result.bases.map(b=>meshBounds(b,groundFrame)),baseSeparated=bases.every((b,i)=>bases.slice(i+1).every(other=>!b.intersectsBox(other))),baseLevelError=Math.max(...bases.map(b=>Math.abs(b.min.y-config.groundY)));
  result.checks=[check('frame-gap','实际铝框边缘间距',a.gaps.every(g=>g>=.014999&&g<=.080001),a.gaps,'按模型顶点量测，不用组件中心距冒充净距'),check('rail-continuity','两条导轨连续跨越整排',result.rails.length===2&&railSpan,a.span,'同排共享导轨；截面/跨距仅教学'),check('rail-seating','导轨顶面贴合实际框底',seatingError<1e-5,seatingError),check('clamp-grip','共享中压块同时压住两侧铝框',gripError<1e-5&&gripOverlapOK,gripError,'压翼底面按实测框顶定位，不表示夹持力或扭矩合格'),check('base-separation','基础独立且底部贴安装面',baseSeparated&&baseLevelError<1e-5,baseLevelError),check('mount-style','支架姿态与组件相同',['low-profile','raised-flat'].includes(config.mountStyle)?a.angle<=3:a.angle>0&&a.angle<=45,a.angle),check('raised-bracing','架高立柱间有真实斜撑',!a.raised||result.braces.length>=4,result.braces.length),check('front-clearance','架高前沿框底净高',!a.raised||config.frontClearance===undefined||Math.abs(a.frontClearance-config.frontClearance)<1e-4,a.frontClearance),check('frame-thickness','实测框厚与请求参照',config.frameThickness===undefined||Math.abs(config.frameThickness-a.frameThickness)<1e-4,a.frameThickness),check('engineering','结构/防水/紧固工程验证',false,null,'未验证承载、风荷载、腐蚀、防水、厂家夹持区、铆接适配或锚固能力')];
  result.metadata={schema:'yhc.standard-pv-rack.v1',scope:'独立教学共享支架，不回写正式测算',units:'metre',baseType:config.baseType,hostType:config.hostType,mountStyle:config.mountStyle,frontClearance:a.frontClearance,braceCount:result.braces.length,structureScale:scale,scaleScope:'只改变导轨截面/支腿/基础五金截面，不改变导轨跨度、组件锚点和压翼接触面',frameThickness:a.frameThickness,frameBounds:a.bounds.map(b=>({sourceIndex:b.index,min:b.box.min.toArray(),max:b.box.max.toArray()})),frameEdgeGaps:a.gaps,angleDegrees:a.angle,railCount:2,railSpan:a.span+2*overhang,railHeight,railDepth,railZ:a.railZ,midClampCount:result.midClamps.length,endClampCount:4,baseCount:result.bases.length,baseFootprintLimitM:{x:maxBaseX,z:maxBaseZ},groundY:config.groundY,supportWorld:postLocations.map(p=>({top:p.top.toArray(),bottom:p.bottom.toArray()})),clampGripOverlapM:gripOverlap,supportSpacingMeaning:'最多约2.4m的示意分段不是经过计算的允许结构跨距',engineeringVerified:false,sourceFramesUnchanged:true,hostRequirement:config.baseType==='riveted-bracket'?'仅标为 compatible-metal 的兼容金属教学承载面；无实物材料/铆钉/防水证明':'具体承载面、锚固和防水条件未验证'};
  return result;
 }
 function dispose(){if(destroyed)return;emptyGeometry();for(const m of Object.values(materials))m.dispose();root.removeFromParent();destroyed=true}
 try{update()}catch(error){dispose();throw error}return result;
}
