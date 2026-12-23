// Shared canvas gesture and metric geometry helpers; no application state or DOM ownership.
export function canvasSelectionGesture(threshold=5){
 let state=null;
 const matches=e=>state&&e.pointerId===state.id&&e.isPrimary!==false;
 function move(e){if(matches(e)&&Math.hypot(e.clientX-state.x,e.clientY-state.y)>threshold)state.drag=true}
 return {
  down(e){if(e.isPrimary===false||![0,2].includes(e.button)){state=null;return}state={id:e.pointerId,button:e.button,x:e.clientX,y:e.clientY,drag:false}},
  move,
  up(e){if(!matches(e))return null;move(e);const action=state.drag||e.button!==state.button?null:state.button===2?'clear':'pick';state=null;return action},
  cancel(e){if(!e||matches(e))state=null}
 };
}
export const visibleWithin=(object,ancestor)=>{for(let o=object;o;o=o.parent){if(!o.visible)return false;if(o===ancestor)return true}return false};
export function meshBoundsIn(T,subject,frame){
 subject.updateWorldMatrix(true,true);frame.updateWorldMatrix(true,false);
 const inverse=frame.matrixWorld.clone().invert(),box=new T.Box3(),v=new T.Vector3(),m=new T.Matrix4();
 subject.traverse(o=>{if(!o.isMesh||!o.geometry?.attributes.position)return;m.multiplyMatrices(inverse,o.matrixWorld);const a=o.geometry.attributes.position;for(let i=0;i<a.count;i++)box.expandByPoint(v.fromBufferAttribute(a,i).applyMatrix4(m))});
 return box;
}
export function calibrateBox(T,root,asset,reference,ratio=1){
 const b=meshBoundsIn(T,asset,root),native=b.getSize(new T.Vector3());
 if(!reference.every(n=>Number.isFinite(n)&&n>0)||!Number.isFinite(ratio)||ratio<=0||native.toArray().some(n=>n<1e-8))throw Error('设备几何尺寸无法标定');
 root.scale.set(...native.toArray().map((n,i)=>reference[i]*ratio/n));root.updateWorldMatrix(true,true);
 return {native:native.toArray(),dimensions:reference.map(x=>x*ratio),box:b};
}
export function measurePort(T,root,name){
 const sanitized=T.PropertyBinding.sanitizeNodeName(name),matches=[];root.traverse(o=>{if(o.name===name||o.name===sanitized)matches.push(o)});const node=matches.length===1?matches[0]:null;if(!node)throw Error('示意端口缺少几何：'+name);
 const b=meshBoundsIn(T,node,node),p=b.getCenter(new T.Vector3());if(b.isEmpty())throw Error('示意端口无网格：'+name);
 p.y=b.min.y;return node.localToWorld(p);
}
