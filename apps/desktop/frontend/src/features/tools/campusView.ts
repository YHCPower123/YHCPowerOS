import {models3d} from '../../infrastructure/models3dBridge';
import {campusScene,pins,type DeviceParts} from './campusScene';
import {devices,flowDirection,type DeviceKind} from './campusModels';

export type Marker={x:number;y:number};
export interface ViewState{live:boolean;data:(number|null)[];big:boolean;highlight:number}
type Library=typeof import('../../../../../../packages/ui-components/src/model3d/openStage');
/** The models of the devices, standing with their ground level at zero. */
async function deviceParts({three,blades,readLibraryModel}:Library){
 const T:any=three;
 await models3d.start();
 const found:DeviceParts={};
 await Promise.all((Object.entries(devices) as [DeviceKind,string][]).map(async([kind,id])=>{
  const model=models3d.library.value.find(item=>item.id===id);
  if(!model)return;
  try{
   const root=await readLibraryModel(await models3d.load(models3d.fromLibrary(model))),size=model.body??model.size,list=found[kind]=[] as NonNullable<DeviceParts[DeviceKind]>;
   // The library's main transformer belongs to a power station; the one of a factory is much smaller.
   const fit=new T.Matrix4().makeScale(...(kind==='transformer'?[.26,.38,.26]:[1,1,1]));
   root.traverse((mesh:any)=>{
    // Cables that lead away from a device have nothing to connect to here.
    if(!mesh.isMesh||mesh.userData.part==='lead')return;
    const matrix=fit.clone().multiply(mesh.matrixWorld),turning=kind==='turbine'&&mesh.material.name==='snow'?blades(mesh,size):null;
    list.push({geometry:turning?.still??mesh.geometry,material:mesh.material,matrix});
    if(turning)list.push({geometry:turning.moving,material:mesh.material,matrix,hub:turning.hub});
   });
  }catch{/* The map is still useful without this device. */}
 }));
 return found;
}
export async function campusView(canvas:HTMLCanvasElement,state:()=>ViewState,open:(id:number)=>void,
 project:(a:Marker[])=>void,hover:(id:number)=>void,failed:()=>void){
 const library=await import('../../../../../../packages/ui-components/src/model3d/openStage'),T:any=library.three;
 const parts=await deviceParts(library);
 if(!canvas.isConnected)return;
 const {scene,objects,tracks,rotors,ids}=campusScene(T,parts);
 const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
 renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.7));
 const camera=new T.OrthographicCamera(-60,60,35,-35,.1,500),pointer=new T.Vector2(),caster=new T.Raycaster();
 const up=new T.Vector3(0,1,0),temp=new T.Object3D(),vec=new T.Vector3();
 const control=new AbortController(),opt={signal:control.signal};
 let yaw=0,pitch=0,zoom=1,dirty=true,frame=0,previous=0,selected=-1,show=false;
 let drag:{x:number;y:number;a:number;b:number;moved:boolean}|null=null;
 function reset(){yaw=.31;pitch=.68;zoom=1;dirty=true}
 function scale(k:number){zoom=Math.min(3,Math.max(.58,zoom*k));dirty=true}
 function resize(){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  renderer.setSize(w,h,false);
  const cos=Math.cos(yaw),sin=Math.sin(yaw),p=Math.cos(pitch);
  camera.position.set(sin*p*180,180*Math.sin(pitch),cos*p*180);
  camera.lookAt(0,0,0);camera.updateMatrixWorld();
  let x=0,t=-Infinity,b=Infinity;
  for(const xx of [-53,53])for(const zz of [-28,28])for(const y of [-3,5]){
   vec.set(xx,y,zz).applyMatrix4(camera.matrixWorldInverse);
   x=Math.max(x,Math.abs(vec.x));t=Math.max(t,vec.y);b=Math.min(b,vec.y);
  }
  // Fit the full swept rotor, even after the view is rotated.
  vec.set(...pins[5]!).applyMatrix4(camera.matrixWorldInverse);
  t=Math.max(t,vec.y+12.5);x=Math.max(x,Math.abs(vec.x)+12.5);
  const space=state().big&&w>860?Math.min(.27*w,440):0;
  const unit=Math.max((t-b+5)/h,(2*x+3)/(w-space))/zoom;
  camera.left=-unit*w/2;camera.right=unit*w/2;
  camera.top=(t+b+unit*h)/2;camera.bottom=(t+b-unit*h)/2;
  camera.updateProjectionMatrix();
  project(pins.map(p=>{
   vec.set(...p).project(camera);
   return {x:(vec.x+1)*w/2,y:(1-vec.y)*h/2};
  }));
 }
 function pick(e:PointerEvent){
  const r=canvas.getBoundingClientRect();
  pointer.set((e.clientX-r.left)*2/r.width-1,1-(e.clientY-r.top)*2/r.height);
  caster.setFromCamera(pointer,camera);
  const hit=caster.intersectObject(objects,true)[0];
  if(!hit)return -1;
  if(ids.has(hit.object))return ids.get(hit.object)![hit.instanceId]??-1;
  for(let o=hit.object;o;o=o.parent)if(o.userData.id!=null)return o.userData.id;
  return -1;
 }
 function point(id:number){
  selected=id;canvas.style.cursor=id<0?'grab':'pointer';hover(id);
 }
 canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0||!e.isPrimary)return;
  canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,a:yaw,b:pitch,moved:false};
 },opt);
 canvas.addEventListener('pointermove',e=>{
  if(!drag){if(e.pointerType==='mouse')point(pick(e));return}
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(Math.hypot(dx,dy)>4||drag.moved){
   drag.moved=true;point(-1);canvas.style.cursor='grabbing';
   yaw=drag.a-dx*.008;pitch=Math.min(1.36,Math.max(.27,drag.b+dy*.008));dirty=true;
  }
 },opt);
 canvas.addEventListener('pointerleave',()=>point(-1),opt);
 canvas.addEventListener('pointercancel',()=>{drag=null;point(-1)},opt);
 canvas.addEventListener('pointerup',e=>{
  if(drag&&!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5){
   const id=pick(e);if(id>=0)open(id);
  }
  drag=null;point(-1);
 },opt);
 canvas.addEventListener('wheel',e=>{if(e.ctrlKey)return;e.preventDefault();scale(e.deltaY<0?1.12:1/1.12)},{...opt,passive:false});
 canvas.addEventListener('webglcontextlost',failed,opt);
 const observer=new ResizeObserver(()=>{dirty=true});observer.observe(canvas);
 const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
 let lastData:ViewState|undefined;
 function draw(ms:number){
  const s=state();
  if(!dirty&&ms-previous<40)return;
  if(!dirty&&!s.live&&s===lastData&&selected<0&&!show)return;
  if(dirty||s.big!==lastData?.big){resize();dirty=false}
  const dt=Math.min(.1,(ms-previous)/1000);previous=ms;lastData=s;
  const mark=s.highlight>=0?s.highlight:selected;show=mark>=0;
  if(s.live&&!reduce.matches&&(s.data[5]??0)>0)for(const rotor of rotors)rotor.rotation.z-=dt*.92;
  for(const {id,tube,tips,path,length,color} of tracks){
   const n=s.data[id]??null;
   const dir=flowDirection(id,n,s.live);
   tube.material.color.set(n==null?'#455c74':mark===id?'#ffffff':color);
   tips.visible=!!dir;
   if(!dir)continue;
   for(let i=0;i<tips.count;i++){
    const offset=reduce.matches?0:ms*.001*(3+Math.min(Math.abs(n!)/50,4))/length;
    const t=(offset+(i+.5)/tips.count)%1;
    // Gas enters the boiler, steam/air leave their stations; their paths start at the station.
    const sign=id>=9?1:dir,k=sign===1?t:1-t;
    temp.position.copy(path.getPoint(k));
    temp.quaternion.setFromUnitVectors(up,path.getTangent(k).multiplyScalar(sign));
    temp.updateMatrix();tips.setMatrixAt(i,temp.matrix);
   }
   tips.instanceMatrix.needsUpdate=true;
  }
  renderer.render(scene,camera);
 }
 function loop(ms:number){
  try{draw(ms);frame=requestAnimationFrame(loop)}catch{failed()}
 }
 reset();frame=requestAnimationFrame(loop);
 return {scale,reset,dispose(){
  cancelAnimationFrame(frame);control.abort();observer.disconnect();
  const gpu=new Set<any>();
  scene.traverse((o:any)=>{
   if(o.isInstancedMesh)o.dispose();
   if(o.geometry)gpu.add(o.geometry);
   if(o.material)for(const m of [o.material].flat())gpu.add(m);
  });
  gpu.forEach(x=>x.dispose());renderer.dispose();renderer.forceContextLoss();
 }};
}
