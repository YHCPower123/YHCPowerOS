import * as T from './vendor/three.module.js';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {createSceneRenderer} from './scene-quality.js';
import {buildSiteVisual} from './site-workbench-geometry.js?load=5';
import {sunPosition} from './site-place.js';
import {createSiteModels} from './site-model-library.js';

const ORTHO=new Set(['top','left','right']);
const SUN_ID='scene-sun';
// The base plate top is y=0; the lowest landscaping deck starts at y=.042.
const PLAN_IMAGE_Y=.020;
const numeric=(n,fallback)=>Number.isFinite(n)?n:fallback;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));

export function worldToView(view,[x,y,z]) {
 if(view==='top'||view==='angle')return [x,z];
 if(view==='left')return [z,y];
 if(view==='right')return [-z,y];
 throw Error('未知视图：'+view);
}
export function viewToWorld(view,[u,v],depth=0) {
 if(view==='top'||view==='angle')return [u,depth,v];
 if(view==='left')return [depth,v,u];
 if(view==='right')return [depth,v,-u];
 throw Error('未知视图：'+view);
}
const DIAGONAL=Math.hypot(.66,.62,.9);
export function cameraPose(view,[x,y,z],dist=60) {
 if(view==='top')return {position:[x,y+dist,z],up:[0,0,-1]};
 if(view==='left')return {position:[x-dist,y,z],up:[0,1,0]};
 if(view==='right')return {position:[x+dist,y,z],up:[0,1,0]};
 return {position:[x+dist*.66,y+dist*.62,z+dist*.9],up:[0,1,0]};
}
export function renderViewContext(camera,view) {
 if(view==='top')return {view,background:'ground'};
 camera.updateMatrixWorld(true);
 // Perspective rays split at world-horizontal. A side elevation uses the
 // projected ground level, which moves when the user pans or zooms.
 const perspective=camera.isPerspectiveCamera;
 const eyeY=perspective?camera.matrixWorld.elements[13]:0;
 const height=y=>new T.Vector3(0,y,perspective?0:-1).unproject(camera).y-eyeY;
 const top=height(1),bottom=height(-1);
 if(top<=0)return {view,background:'ground'};
 if(bottom>=0)return {view,background:'sky'};
 return {view,background:'split',horizonY:clamp(Math.round(100*top/(top-bottom)),1,99)};
}
/** An input image is a background until an external explicit metric confirmation. */
export function referenceRect(img,options={}) {
 const ratio=(img.naturalHeight||img.height||1)/(img.naturalWidth||img.width||1);
 const width=clamp(numeric(options.width,28),.05,100000);
 const height=Number.isFinite(options.height)?clamp(options.height,.05,100000):width*ratio;
 return {x:numeric(options.x,0),y:numeric(options.y,0),width,height,
  rotationDeg:numeric(options.rotationDeg,0),opacity:clamp(numeric(options.opacity,.66),0,1),calibrated:options.calibrated===true};
}
function referenceBounds(rect) {
 if(!rect||!rect.rotationDeg)return rect;
 const radians=rect.rotationDeg*Math.PI/180,c=Math.abs(Math.cos(radians)),s=Math.abs(Math.sin(radians));
 return {x:rect.x,y:rect.y,width:c*rect.width+s*rect.height,height:s*rect.width+c*rect.height};
}
export function daylight(sun={}) {
 const t=clamp(numeric(sun.time,12),0,24),theta=(t-6)/12*Math.PI,weather={sunny:1,cloudy:.48,rain:.22}[sun.weather]??1;
 if(sun.place){
  // With a place and a day the shadows have their real direction and length.
  const at=sunPosition(sun.place,sun.day??'12-22',t),low=at.altitude<=.5,strength=low?0:Math.min(1,.35+Math.sin(at.altitude*Math.PI/180));
  const [x,y,z]=at.vector,flat=Math.max(.02,y);
  return {position:[x*90,flat*90,z*90],intensity:2.65*strength*weather,fill:1.35+(1-weather)*.28,shadows:!low&&weather>.4,dark:low};
 }
 const up=Math.max(0,Math.sin(theta));
 return {position:[Math.cos(theta)*57,Math.max(1,64*up),22+up*19],intensity:2.65*up*weather,fill:1.35+(1-weather)*.28,shadows:up>.05&&weather>.4};
}
const idOf=o=>o?.userData?.buildingId||o?.userData?.deviceId||o?.userData?.zoneId||o?.userData?.environmentId||null;
function disposeObjects(o){
 if(!o)return;o.traverse(n=>{n.geometry?.dispose();for(const m of [].concat(n.material||[])){m.map?.dispose();m.dispose();}});o.removeFromParent();
}

export function createViewport(host,callbacks={}) {
 let view='angle',visual=null,editing=false,editingPointer=null,fitOnFirstObject=true;
 let referenceOpacity=null,terrainKey=null,plateRect=null,plateStyle=null;
 let selected=new Set(),stairSelected=null,guides=[],marks=[],draft=null,showZones=true,showLinks=true,layoutOnly=false,sun={time:12,weather:'sunny'},pending=null,viewSpan=80,disposed=false;
 const visualMarks=new Map(),dimMaterials=new Map(),layoutMaterials=new Map();let styleKey=null;
 const refs=new Map(),center=new T.Vector3(),target=new T.Vector3(),ray=new T.Raycaster(),hitPoint=new T.Vector3(),ndc=new T.Vector2();
 const world=new T.Scene();world.background=new T.Color(0xdce7ed);
 const ambient=new T.HemisphereLight(0xf6fcff,0xa6b7b3,1.35),light=new T.DirectionalLight(0xfff3dd,2.5);
 light.castShadow=true;
 world.add(ambient,light,light.target);
 // Camera-facing presentation object, deliberately outside the exportable
 // engineering scene. Fixed screen size makes it pickable after any pan/fit.
 const solarMarker=new T.Group();solarMarker.name=SUN_ID;
 const sunMaterial=color=>new T.MeshBasicMaterial({color,transparent:true,depthTest:false,depthWrite:false,toneMapped:false});
 const sunPart=(geometry,color,order)=>{
  const mesh=new T.Mesh(geometry,sunMaterial(color));mesh.renderOrder=order;solarMarker.add(mesh);return mesh;
 };
 const sunRim=sunPart(new T.CircleGeometry(.74,32),0x82410c,203);
 const sunCore=sunPart(new T.CircleGeometry(.65,32),0xffcf53,204);
 const sunHalo=sunPart(new T.RingGeometry(.96,1.07,36),0x00a2c5,202);sunHalo.visible=false;
 const sunRays=Array.from({length:8},(_,i)=>{
  const t=i*Math.PI/4,v=sunPart(new T.PlaneGeometry(.19,.065),0xbd6c21,203);
  v.position.set(Math.cos(t)*.88,Math.sin(t)*.88,0);v.rotation.z=t;return v;
 });
 const sunScreen=new T.Vector2(),sunProbe=new T.Vector3();
 world.add(solarMarker);

 const ground=new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial({color:0xe4ebeb,transparent:true,depthWrite:false}));
 ground.name='site-terrain';ground.renderOrder=-104;ground.receiveShadow=true;world.add(ground);
 const TERRAIN_EDGE=100000;
 function updateTerrain(plate) {
  const b=plate?new T.Box3().setFromObject(plate):null, key=b?[b.min.x,b.min.z,b.max.x,b.max.z].join('|'):'blank';
  if(key===terrainKey)return;terrainKey=key;
  const y=b?b.min.y-.02:-.035, extent=b?Math.max(TERRAIN_EDGE,Math.abs(b.min.x)+100,Math.abs(b.min.z)+100,Math.abs(b.max.x)+100,Math.abs(b.max.z)+100):TERRAIN_EDGE;
  const pos=[];
  function rect(x0,z0,x1,z1){pos.push(x0,y,z0,x0,y,z1,x1,y,z1,x0,y,z0,x1,y,z1,x1,y,z0);}
  // Remove the terrain directly under the plate, not just shift coplanar surfaces.
  // A change in camera angle or depth precision can no longer repaint the plate
  // with the much larger terrain triangle.
  if(b){
   rect(-extent,-extent,b.min.x,extent);rect(b.max.x,-extent,extent,extent);
   rect(b.min.x,-extent,b.max.x,b.min.z);rect(b.min.x,b.max.z,b.max.x,extent);
  }else rect(-extent,-extent,extent,extent);
  ground.geometry.dispose();ground.geometry=new T.BufferGeometry();
  ground.geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3));ground.geometry.computeVertexNormals();
 }
 updateTerrain(null);
 // The grid is drawn by its shader on one sheet: real lines thinner than a pixel
 // shimmer in the distance. It fades out, and the ground meets the sky softly.
 const horizon={value:new T.Color()},gridReach={value:120},groundReach={value:900};
 const gridGaps={value:[new T.Vector4(),new T.Vector4()]};
 const byDistance=(material,uniforms,head,code)=>{
  material.customProgramCacheKey=()=>code;
  material.onBeforeCompile=shader=>{
   Object.assign(shader.uniforms,uniforms);
   shader.vertexShader='varying vec2 vPlan;\n'+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\n vPlan=(modelMatrix*vec4(transformed,1.)).xz;');
   shader.fragmentShader='varying vec2 vPlan;uniform float reach;'+head+'\n'+shader.fragmentShader.replace('#include <dithering_fragment>','#include <dithering_fragment>\n float away=distance(vPlan,cameraPosition.xz);'+code);
  };
 };
 const grid=new T.Mesh(new T.PlaneGeometry(4000,4000).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:0x9db0b9,transparent:true,opacity:.36,depthWrite:false,toneMapped:false}));
 grid.name='site-grid';grid.renderOrder=-98;grid.position.y=-.015;grid.raycast=()=>{};world.add(grid);
 byDistance(grid.material,{reach:gridReach,gaps:gridGaps},'uniform vec4 gaps[2];',`
  vec2 cell=vPlan/2.,width=max(fwidth(cell),1e-6),line=abs(fract(cell-.5)-.5)/width;
  vec2 seen=(1.-smoothstep(.4,1.2,line))*(1.-smoothstep(.12,.4,width));
  gl_FragColor.a*=max(seen.x,seen.y)*(1.-smoothstep(reach*.35,reach,away));
  for(int i=0;i<2;i++)if(gaps[i].z>gaps[i].x&&all(greaterThan(vPlan,gaps[i].xy))&&all(lessThan(vPlan,gaps[i].zw)))discard;
  if(gl_FragColor.a<.004)discard;`);
 byDistance(ground.material,{reach:groundReach,horizon},'uniform vec3 horizon;','gl_FragColor.rgb=mix(gl_FragColor.rgb,horizon,smoothstep(reach*.2,reach,away));');

 // Layer order: backdrop, terrain, plate, plan, grid. These editor-only
 // surfaces test against real opaque models, but must not write depth that a
 // different background layer would clip against at grazing camera angles.
 function updatePlanGrid(rect){
  [rect,plateRect].forEach((r,i)=>r?gridGaps.value[i].set(r.x-r.width/2,r.y-r.height/2,r.x+r.width/2,r.y+r.height/2):gridGaps.value[i].set(0,0,0,0));
 }
 function stylePlate(plate,skipMask=false){
  if(plateStyle?.plate===plate||(!plate&&!plateStyle))return;
  if(plateStyle){plateStyle.plate.material=plateStyle.original;plateStyle.material.dispose();}
  plateStyle=null;plateRect=null;
  if(plate){
   const original=plate.material,material=original.clone();
   material.transparent=true;material.depthWrite=false;
   plateStyle={plate,original,material};plate.material=material;plate.renderOrder=-103;
   const bounds=new T.Box3().setFromObject(plate),mid=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3());
   plateRect={x:mid.x,y:mid.z,width:size.x,height:size.z};
  }
  if(!skipMask)updatePlanGrid((view==='angle'||view==='top')?referenceBounds(visibleReference('top')?.rect):null);
 }
 // Mark north and east without adding any objects from the teaching scene.
 const axes=new T.AxesHelper(2.5);axes.position.y=.002;world.add(axes);
 const perspective=new T.PerspectiveCamera(40,1,.08,200000),ortho=new T.OrthographicCamera(-17,17,17,-17,.08,200000);
 let camera=perspective,renderer,controls,helpers=new T.Group();
 const referenceMeshes=new Map();
 let failed='';
 try {
   const options={antialias:true,preserveDrawingBuffer:true,alpha:false};
   renderer=callbacks.Renderer?new callbacks.Renderer(options):createSceneRenderer(T,options);
   renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio||1,1.8));
   if(renderer.shadowMap){renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;}
 } catch(e){failed='3D 无法启动：'+(e.message||e);callbacks.onError?.(Error(failed));}
 const canvas=renderer?.domElement||document.createElement('canvas');
 canvas.style.cssText='display:block;width:100%;height:100%;touch-action:none;outline:none';
 canvas.setAttribute('aria-label','效果图视口');
 if(failed) canvas.title=failed;
 host.replaceChildren(canvas);
 const C=callbacks.Controls||OrbitControls;
 const notifyCamera=()=>{callbacks.onCamera?.(view);if(callbacks.onCameraChange!==callbacks.onCamera)callbacks.onCameraChange?.(view);};
 if(renderer){
  controls=new C(camera,canvas);controls.enableDamping=false;controls.screenSpacePanning=true;
  controls.maxDistance=100000;controls.maxPolarAngle=Math.PI/2-.015;controls.minDistance=.25;controls.minZoom=.025;controls.maxZoom=100;
  controls.addEventListener('change',()=>{draw();notifyCamera();});
 }
 world.add(helpers);
 getSize();orient('angle');renderReference();updateLight();draw();
 const resize=()=>{getSize();draw();notifyCamera();};
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(resize):null;
 observer?.observe(host);globalThis.addEventListener?.('resize',resize);
 function getSize(){
  const box=host.getBoundingClientRect();
  if(!box.width&&!host.clientWidth&&canvas.width&&canvas.height)return;
  const w=Math.max(1,Math.round(box.width||host.clientWidth||1)),h=Math.max(1,Math.round(box.height||host.clientHeight||1)),a=w/h;
  perspective.aspect=a;perspective.updateProjectionMatrix();
  const vh=viewSpan/2*Math.max(1,1/a);Object.assign(ortho,{left:-vh*a,right:vh*a,top:vh,bottom:-vh});ortho.updateProjectionMatrix();
  if(renderer)renderer.setSize(w,h,false);else{canvas.width=w;canvas.height=h;}
 }
 function cameraDistance() {
  if(view!=='angle')return Math.max(60,viewSpan*2.2);
  // The scene fills the picture, also in a narrow window.
  const vertical=T.MathUtils.degToRad(perspective.fov/2),narrow=Math.min(vertical,Math.atan(Math.tan(vertical)*perspective.aspect));
  return Math.max(6,viewSpan/2/Math.tan(narrow))/DIAGONAL;
 }
 function orient(v){
  camera=ORTHO.has(v)?ortho:perspective;
  const pose=cameraPose(v,target.toArray(),cameraDistance());camera.position.fromArray(pose.position);camera.up.fromArray(pose.up);
  camera.zoom=1;camera.updateProjectionMatrix();camera.lookAt(target);camera.updateMatrixWorld(true);
  if(controls){
   // OrbitControls caches its up-axis quaternion at construction; recompute when entering top view.
   controls.object=camera;
   if(controls._quat&&controls._quatInverse){
    controls._quat.setFromUnitVectors(camera.up,new T.Vector3(0,1,0));
    controls._quatInverse.copy(controls._quat).invert();
   }
   controls.enableRotate=v==='angle';
   controls.maxPolarAngle=v==='angle'?Math.PI/2-.015:Math.PI;
   if(controls.mouseButtons){controls.mouseButtons.LEFT=v==='angle'?T.MOUSE.ROTATE:T.MOUSE.PAN;controls.mouseButtons.MIDDLE=T.MOUSE.PAN;}
   controls.target.copy(target);controls.update();
  }
 }
 function projectSunMarker(){
  const box=canvas.getBoundingClientRect(),w=Math.max(1,box.width),h=Math.max(1,box.height);
  const safeX=Math.min(.68,Math.max(0,1-48/w));
  const time=clamp(numeric(sun.time,12),0,24),theta=(time-6)*Math.PI/12;
  const x=Math.cos(theta)*safeX,y=Math.min(.63+Math.max(0,Math.sin(theta))*.15,Math.max(0,1-48/h));
  const pixels=Math.min(18,Math.max(7,Math.min(w,h)*.032));
  solarMarker.position.set(x,y,-.5).unproject(camera);
  sunProbe.set(x+2*pixels/w,y,-.5).unproject(camera);
  solarMarker.scale.setScalar(sunProbe.distanceTo(solarMarker.position));solarMarker.quaternion.copy(camera.quaternion);
  solarMarker.updateMatrixWorld(true);sunScreen.set((x+1)*w*.5,(1-y)*h*.5);
  return pixels;
 }
 function draw(){
  if(!renderer||disposed)return;camera.updateMatrixWorld(true);renderer.prepareView?.(world,camera);
  const sky=world.background?.isColor?world.background:null;
  if(sky)horizon.value.copy(sky).convertLinearToSRGB();
  gridReach.value=Math.max(120,viewSpan*4);groundReach.value=sky?Math.max(900,viewSpan*12):1e9;
  const backdrop=referenceMeshes.get('angle');
  if(backdrop?.visible){
   const distance=camera.far*.65, height=2*distance*Math.tan(camera.fov*Math.PI/360),width=height*camera.aspect;
   backdrop.position.copy(camera.position).addScaledVector(camera.getWorldDirection(new T.Vector3()),distance);
   backdrop.quaternion.copy(camera.quaternion);
   const [w,h]=backdrop.userData.aspectSize,scale=Math.min(width/w,height/h);
   backdrop.scale.set(w*scale,h*scale,1);
  }
  // The side photos stand behind everything, inside whatever range the camera has now.
  const side=view==='left'||view==='right'?referenceMeshes.get(view):null;
  if(side)side.position.x=camera.position.x+(view==='left'?1:-1)*camera.far*.999;
  projectSunMarker();renderer.render(world,camera);
 }
 function visibleReference(v){const ref=refs.get(v);return ref&&(referenceOpacity??ref.rect.opacity)>0?ref:null;}
 function renderReference(){
  const active=view==='angle'?['angle','top']:[view];
  const showing=new Map(active.map(v=>[v,visibleReference(v)]).filter(([,r])=>r));
  const groundView=view==='angle'||view==='top';
  // A perspective photo is a distant backdrop. The plan is a near, horizontal
  // site surface and never suppresses the ground underneath it.
  ground.visible=groundView&&!showing.has('angle');
  grid.visible=groundView;grid.material.opacity=showing.size?.25:.36;
  updatePlanGrid(referenceBounds(showing.get('top')?.rect));
  axes.visible=groundView&&!showing.size;
  for(const [v,mesh] of referenceMeshes){
   if(showing.get(v)?.img!==mesh.userData.image){disposeObjects(mesh);referenceMeshes.delete(v);}
  }
  for(const [v,r] of showing){
   const {x,y,width,height,rotationDeg}=r.rect,opacity=referenceOpacity??r.rect.opacity;
   let mesh=referenceMeshes.get(v);
   if(!mesh){
    const texture=new T.Texture(r.img);texture.colorSpace=T.SRGBColorSpace;texture.needsUpdate=true;
    const mat=new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,depthTest:true,toneMapped:false});
    mesh=new T.Mesh(new T.PlaneGeometry(1,1),mat);
    mesh.name='reference:'+v;mesh.userData.image=r.img;
    mesh.frustumCulled=v==='top';mesh.renderOrder=v==='top'?-99:-105;
    world.add(mesh);referenceMeshes.set(v,mesh);
   }
   mesh.material.opacity=opacity;
   if(v==='angle'){mesh.userData.aspectSize=[width,height];continue;}
   mesh.scale.set(width,height,1);
   if(v==='top'){
    mesh.position.set(x,PLAN_IMAGE_Y,y);mesh.rotation.set(-Math.PI/2,0,0);
   }else{
    mesh.position.fromArray(viewToWorld(v,[x,y],v==='left'?90000:-90000));mesh.quaternion.copy(camera.quaternion);
   }
   mesh.rotateZ(-rotationDeg*Math.PI/180);
  }
 }
 function drawGuides(){
  disposeObjects(helpers);helpers=new T.Group();world.add(helpers);
  const sets=Array.isArray(guides)?guides:[];
  const labelOn=(p,label)=>{
   if(!label)return;
   const dom=document.createElement('canvas'),ctx=dom.getContext?.('2d');
   if(!ctx)return;dom.width=224;dom.height=64;ctx.fillStyle='#ffffff';ctx.fillRect(0,0,224,64);
   ctx.strokeStyle='#8672b2';ctx.lineWidth=4;ctx.strokeRect(2,2,220,60);ctx.fillStyle='#3b3153';ctx.font='600 32px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(label,112,32,208);
   const tex=new T.CanvasTexture(dom);tex.colorSpace=T.SRGBColorSpace;
   const mat=new T.SpriteMaterial({map:tex,transparent:true,opacity:.94,depthTest:false,depthWrite:false,toneMapped:false});
   const sprite=new T.Sprite(mat),span=ORTHO.has(view)?(ortho.top-ortho.bottom)/ortho.zoom:viewSpan;
   sprite.name='label:'+label;sprite.position.copy(p);sprite.scale.set(span*.092,span*.026,1);sprite.renderOrder=140;helpers.add(sprite);
  };
  function put(points,isDraft=false,label=''){
   if(!Array.isArray(points)||points.length<2)return;
   const verts=points.map(p=>new T.Vector3(...viewToWorld(view,p,(view==='angle'||view==='top')?.06:0)));
   if(!verts.every(p=>[p.x,p.y,p.z].every(Number.isFinite)))return;
   const line=new T.Line(new T.BufferGeometry().setFromPoints(verts),new T.LineDashedMaterial({color:isDraft?0x0391bf:0x8563c2,dashSize:.33,gapSize:.17,depthTest:false,depthWrite:false,transparent:true}));
   line.computeLineDistances();line.renderOrder=120;line.name=isDraft?'draft':'guide:'+label;helpers.add(line);if(!isDraft)labelOn(verts[0].clone().lerp(verts.at(-1),.5),label);
  }
  for(const g of sets)if(g.view===view||(view==='angle'&&g.view==='top'))put(g.points||[g.a,g.b],false,g.label||'');
  if(draft&&(draft.view===view||(view==='angle'&&draft.view==='top')))put(draft.points||[draft.a,draft.b],true);
  // Overlaps in red, shaded modules in orange.
  for(const color of new Set(marks.map(m=>m.color))){
   const pts=[];for(const m of marks)if(m.color===color)m.points.forEach((p,i)=>pts.push(new T.Vector3(...p),new T.Vector3(...m.points[(i+1)%m.points.length])));
   const lines=new T.LineSegments(new T.BufferGeometry().setFromPoints(pts),new T.LineBasicMaterial({color,depthTest:false,depthWrite:false,transparent:true}));
   lines.name='mark';lines.renderOrder=150;helpers.add(lines);
  }
  if(visual&&selected.size){
   const boxes=new Map();
   for(const child of visual.root.children){
    const id=idOf(child);if(!id||!selected.has(id))continue;
    const b=new T.Box3();
    if(stairSelected===id)child.traverse(o=>{if(o.userData.stairId===id)b.expandByObject(o);});
    else b.setFromObject(child);
    if(!b.isEmpty()){const current=boxes.get(id);if(current)current.union(b);else boxes.set(id,b);}
   }
   for(const [id,box] of boxes){box.expandByScalar(.045);const helper=new T.Box3Helper(box,0x008bb7);helper.name='selected:'+id;helper.material.depthTest=false;helper.material.transparent=true;helper.renderOrder=160;helpers.add(helper);}
  }
 }
 function updateLight(){
  const state=daylight(sun);ambient.intensity=state.fill*.5;light.intensity=state.intensity;light.castShadow=state.shadows;
  if(world.environment)world.environmentIntensity=.16+.2*Math.min(1,state.intensity/2.5);
  light.target.position.copy(center);light.position.fromArray(state.position).add(center);
  const look={
   sunny:{sky:0xdcebf4,ground:0xe4ebeb,core:0xffce4a,rim:0x974c08,rays:0xa95513,opacity:1},
   cloudy:{sky:0xc3ced5,ground:0xdce2e4,core:0xf7de91,rim:0x857456,rays:0x9a845b,opacity:.92},
   rain:{sky:0x91a3b2,ground:0xbecbd1,core:0xe1d8a9,rim:0x60584d,rays:0x7e7470,opacity:.70}
  }[sun.weather]??{sky:0xdcebf4,ground:0xe4ebeb,core:0xffce4a,rim:0x974c08,rays:0xa95513,opacity:1};
  const afterDark=state.dark??(numeric(sun.time,12)<6||numeric(sun.time,12)>18);
  world.background.setHex(look.sky);if(afterDark)world.background.lerp(new T.Color(0x23354b),.40);
  ground.material.color.setHex(look.ground);sunCore.material.color.setHex(afterDark?0xcac1ab:look.core);
  sunRim.material.color.setHex(look.rim);sunHalo.visible=selected.has(SUN_ID);
  for(const r of sunRays){r.material.color.setHex(look.rays);r.material.opacity=afterDark?.40:look.opacity;}
 }
 function fit(){
  const box=visual?new T.Box3().setFromObject(visual.root):new T.Box3();
  if(box.isEmpty())box.set(new T.Vector3(-24,0,-16),new T.Vector3(24,0,16));
  const v=view==='angle'?'top':view,r=visibleReference(v);
  if(r&&ORTHO.has(v)){const {x,y,width,height}=referenceBounds(r.rect);box.expandByPoint(new T.Vector3(...viewToWorld(v,[x-width/2,y-height/2])));box.expandByPoint(new T.Vector3(...viewToWorld(v,[x+width/2,y+height/2])));}
  box.getCenter(center);target.copy(center);
  const size=box.getSize(new T.Vector3()),short=view==='top'?size.z:size.y,wide=view==='left'||view==='right'?size.z:size.x;
  const aspect=perspective.aspect||1;
  viewSpan=Math.max(8,view==='angle'?size.length()*.8:Math.max(short,wide/aspect)*1.26*Math.min(1,aspect));
  grid.position.x=Math.round(target.x/2)*2;grid.position.z=Math.round(target.z/2)*2;getSize();orient(view);renderReference();drawGuides();updateLight();draw();notifyCamera();
 }
 function restoreVisualStyle(){
  for(const [o,v] of visualMarks){o.material=v.material;o.castShadow=v.castShadow;}
  visualMarks.clear();for(const catalog of [dimMaterials,layoutMaterials]){for(const m of catalog.values())m.dispose();catalog.clear();}styleKey=null;
 }
 function styleVisual(aligningReference){
  const choice=[...selected].sort().join('|')+'#'+showZones+'#'+showLinks+'#'+layoutOnly+'#'+aligningReference;
  if(!visual||styleKey===choice)return;
  restoreVisualStyle();styleKey=choice;
  const dim=visual.root.children.some(n=>selected.has(idOf(n)));
  const getDim=(m,asReference)=>{
   const map=asReference?layoutMaterials:dimMaterials;
   if(!m)return m;
   if(!map.has(m)){const clone=m.clone();clone.transparent=true;clone.opacity=!asReference?Math.min(.21,(m.opacity??1)*.29):aligningReference?Math.min(.38,(m.opacity??1)*.75):.6;clone.depthWrite=asReference&&!aligningReference;map.set(m,clone);}
   return map.get(m);
  };
  for(const child of visual.root.children){
   const id=idOf(child);if(child.userData.role==='zone-boundary')child.visible=showZones;
   if(child.userData.conceptual)child.visible=showLinks;
   const asReference=(layoutOnly||aligningReference)&&!!child.userData.buildingId;
   if(!asReference&&(!dim||!id||selected.has(id)))continue;
   child.traverse(o=>{
    if(!o.material)return;visualMarks.set(o,{material:o.material,castShadow:o.castShadow});
    o.material=Array.isArray(o.material)?o.material.map(m=>getDim(m,asReference)):getDim(o.material,asReference);o.castShadow=false;
   });
  }
 }
 function exportVisual(){
  flush();if(!visual)return null;
  const root=visual.root.clone(true),source=[],copy=[];visual.root.traverse(v=>source.push(v));root.traverse(v=>copy.push(v));
  for(let i=0;i<source.length;i++){
   const o=source[i],rec=visualMarks.get(o);
   if(rec){copy[i].material=rec.material;copy[i].castShadow=rec.castShadow;}
   if(o===plateStyle?.plate){copy[i].material=plateStyle.original;copy[i].renderOrder=0;}
   if(o.userData.role==='zone-boundary')copy[i].visible=true;
  }
  return root;
 }
 // A product model that arrives after the drawing takes the place of its outline.
 let drawn=null;
 const models=createSiteModels(()=>{if(disposed||!drawn)return;if(visual)visual.sceneInput=null;renderScene(drawn.scene,drawn.layout,{...drawn.options,live:true});});
 function update(item){
  pending=null;drawn=item;const {scene,layout,options}=item;
  selected=new Set(options.selected||[]);stairSelected=options.stairSelected??null;guides=options.guides||[];marks=options.marks||[];draft=options.draft||null;sun=options.sun||sun;showZones=options.showZones!==false;showLinks=options.showLinks!==false;layoutOnly=options.layoutOnly===true;
  if(!visual||visual.sceneInput!==scene||visual.layoutInput!==layout){
   const next=buildSiteVisual(T,scene,layout,{editor:true,models});next.sceneInput=scene;next.layoutInput=layout;restoreVisualStyle();stylePlate(null,!!next.root.getObjectByName('site-base-plate'));visual?.dispose();visual=next;world.add(visual.root);
  }
  const plate=visual.root.getObjectByName('site-base-plate');updateTerrain(plate);stylePlate(plate);grid.position.y=plate?-.25:-.015;
  styleVisual(options.aligningReference===true);
  if(fitOnFirstObject&&scene.buildings?.length){
    const first=new T.Box3().setFromObject(visual.root),size=first.getSize(new T.Vector3());
    // A reasonably drawn first object should not visibly zoom/change camera upon pointer-up.
    const bringIntoView=Math.max(size.x,size.z)>viewSpan*1.18;
    fitOnFirstObject=false;if(bringIntoView){fit();return;}
  }
  drawGuides();updateLight();draw();
 }
 function flush(){if(pending)update(pending);}
 function renderScene(scene,layout,options={}){
  pending={scene,layout,options};if(!options.live){flush();return;}
  if(typeof requestAnimationFrame!=='function'){flush();return;}
  if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;flush();});}
 }
 let queued=false;
 function setView(v){
  if(v!=='angle'&&!ORTHO.has(v))throw Error('未知视图：'+v);
  if(v===view)return;flush();if(controls)target.copy(controls.target);view=v;orient(v);renderReference();drawGuides();draw();notifyCamera();
 }
 function setNorth(){
  if(view==='top'){if(controls)target.copy(controls.target);orient('top');renderReference();draw();}
  else if(view==='angle'){if(controls)target.copy(controls.target);const d=Math.max(8,camera.position.distanceTo(target));camera.position.copy(target).add(new T.Vector3(0,d*.64,d*.92));camera.lookAt(target);controls?.update();draw();}
  else {setView('top');}
  notifyCamera();
 }
 function setReference(v,img,options={}){
  if(v!=='angle'&&!ORTHO.has(v))throw Error('参考图只支持顶视、左视、右视或透视');
  if(img){
   const old=refs.get(v),rect=referenceRect(img,options);
   if(old?.img!==img||Object.keys(rect).some(k=>old.rect[k]!==rect[k]))refs.set(v,{img,rect});
  }else refs.delete(v);
  if(v===view||(v==='top'&&view==='angle')){renderReference();draw();}
 }
 function setReferenceOpacity(value){
  referenceOpacity=clamp(numeric(value,1),0,1);renderReference();draw();
 }
 function projectWorld(x,y,z){
  const box=canvas.getBoundingClientRect();camera.updateMatrixWorld(true);
  const p=new T.Vector3(x,y,z).project(camera);
  if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.z>1||p.z< -1)return null;
  return [(p.x+1)*box.width/2,(1-p.y)*box.height/2];
 }
 function projectPoint(p){
  // Elevation annotations sit on the same horizontal/vertical projection plane.
  return projectWorld(...viewToWorld(view,p,(view==='top'||view==='angle')?.06:0));
 }
 function pointerFromEvent(e,doPick=true){
  const box=canvas.getBoundingClientRect(),w=Math.max(box.width,1),h=Math.max(box.height,1),screen=[e.clientX-box.left,e.clientY-box.top];
  ndc.set(2*screen[0]/w-1,1-2*screen[1]/h);camera.updateMatrixWorld(true);ray.setFromCamera(ndc,camera);
  const side=view==='left'||view==='right';
  const surface=new T.Plane(side?new T.Vector3(1,0,0):new T.Vector3(0,1,0),0);
  const p=ray.ray.intersectPlane(surface,hitPoint);
  const surfacePoint=p?worldToView(view,p.toArray()):null;
  const point=side?null:surfacePoint;
  let id=null,stairId=null,moduleId=null;
  if(doPick&&!editing&&renderer){
   const radius=projectSunMarker();
   if(Math.hypot(sunScreen.x-screen[0],sunScreen.y-screen[1])<=radius*1.05)id=SUN_ID;
  }
  if(!id&&visual&&doPick){
   visual.root.updateMatrixWorld(true);
   ray.params.Line.threshold=ORTHO.has(view)?Math.max(.035,(ortho.top-ortho.bottom)/(ortho.zoom||1)*6/h):.14;
   for(const hit of ray.intersectObject(visual.root,true)){
    if(!hit.object.visible)continue;
    for(let o=hit.object;o&&o!==visual.root;o=o.parent){
     if(layoutOnly&&(o.userData.buildingId||o.userData.environmentId)){id=null;break;}
     if((id=idOf(o))){moduleId=hit.object.userData.moduleIds?.[hit.instanceId]??null;stairId=hit.object.userData.stairId===id?id:null;break;}
    }
    if(id)break;
   }
  }
  return {id,stairId,moduleId,point,surfacePoint,screen,view,originalEvent:e};
 }
 function pointer(phase,e){
  if(phase==='context')e.preventDefault();
  const event={phase,...pointerFromEvent(e,phase==='down'||phase==='up'||phase==='context')};callbacks.onPointer?.(event);
  if(phase==='down'&&e.button===0&&editing){editingPointer=e.pointerId;try{canvas.setPointerCapture(e.pointerId);}catch{}}
  if((phase==='up'||phase==='cancel')&&editingPointer===e.pointerId)editingPointer=null;
 }
 const events={pointerdown:e=>pointer('down',e),pointermove:e=>pointer('move',e),pointerup:e=>pointer('up',e),pointercancel:e=>pointer('cancel',e),dblclick:e=>pointer('double',e),lostpointercapture:e=>{if(editingPointer===e.pointerId)pointer('cancel',e);},contextmenu:e=>pointer('context',e)};
 for(const [ev,fn]of Object.entries(events))canvas.addEventListener(ev,fn,true);
 function setEditing(active){editing=Boolean(active);if(controls)controls.enabled=!editing;canvas.style.cursor=editing?'crosshair':'';}
 function getCameraSnapshot(){
  flush();camera.updateMatrixWorld(true);
  return {view,position:camera.position.toArray(),target:(controls?.target??target).toArray(),up:camera.up.toArray(),zoom:camera.zoom,projectionMatrix:camera.projectionMatrix.toArray(),worldMatrix:camera.matrixWorld.toArray(),fov:camera.isPerspectiveCamera?camera.fov:null,orthographic:camera.isOrthographicCamera===true,sun:{...sun},viewContext:renderViewContext(camera,view)};
 }
 function aiBackdrop(context,sky,terrain){
  if(context.background==='ground')return terrain;
  if(context.background==='sky')return sky;
  const strip=document.createElement('canvas');strip.width=1;strip.height=512;
  const paint=strip.getContext('2d');
  const boundary=Math.round(strip.height*context.horizonY/100);
  paint.fillStyle=sky.getStyle();paint.fillRect(0,0,1,boundary);
  paint.fillStyle=terrain.getStyle();paint.fillRect(0,boundary,1,strip.height-boundary);
  const texture=new T.CanvasTexture(strip);
  texture.colorSpace=T.SRGBColorSpace;
  return texture;
 }
 function fileFromCanvas(surface,type){
  return new Promise((resolve,reject)=>surface.toBlob(blob=>blob?resolve(blob):reject(Error('浏览器无法保存当前视角。')),type,.85));
 }
 function captureSize(limit){
  const scale=Math.min(1,limit/Math.max(canvas.width,canvas.height));
  return [Math.max(1,Math.round(canvas.width*scale)),Math.max(1,Math.round(canvas.height*scale))];
 }
 function standardCamera(){
  const sphere=new T.Box3().setFromObject(visual?.root??world).getBoundingSphere(new T.Sphere());
  const focus=Number.isFinite(sphere.radius)&&sphere.radius>0?sphere.center:target;
  const radius=Number.isFinite(sphere.radius)&&sphere.radius>0?sphere.radius:12;
  const standard=new T.PerspectiveCamera(40,perspective.aspect,.08,200000);
  const vertical=T.MathUtils.degToRad(standard.fov/2);
  const narrow=Math.min(vertical,Math.atan(Math.tan(vertical)*standard.aspect));
  standard.position.set(.66,.62,.9).normalize().multiplyScalar(radius/Math.sin(narrow)*1.12).add(focus);
  standard.lookAt(focus);standard.updateMatrixWorld(true);
  return standard;
 }
 function regionFrame(context){
  const [width,height]=captureSize(1440);
  const targetBuffer=new T.WebGLRenderTarget(width,height);
  const priorTarget=renderer.getRenderTarget(),backdrop=world.background;
  const original=new Map(),palette=new Map();
  const colorFor=(material,code)=>{
   const key=code+':'+material.side+':'+material.depthWrite;
   if(!palette.has(key)){
    const shade=code/255;
    palette.set(key,new T.MeshBasicMaterial({color:new T.Color(shade,shade,shade),
     side:material.side,depthWrite:material.depthWrite,toneMapped:false}));
   }
   return palette.get(key);
  };
  const pixels=new Uint8Array(width*height*4);
  try{
   world.background=new T.Color(1,1,1);
   world.traverseVisible(object=>{
    if(!object.material)return;
    original.set(object,object.material);
    const codeFor=material=>{
     if(object===ground)return 128;
     if(object.userData.role==='pv-panel'||object.userData.role==='pv-rack-part')return 192;
     for(let node=object;node&&node!==world;node=node.parent)if(node.userData.deviceId)return 224;
     return material.userData.renderRegion??0;
    };
    const materialFor=material=>colorFor(material,codeFor(material));
    object.material=Array.isArray(object.material)?object.material.map(materialFor):materialFor(object.material);
   });
   renderer.setRenderTarget(targetBuffer);
   renderer.render(world,camera);
   renderer.readRenderTargetPixels(targetBuffer,0,0,width,height,pixels);
  }finally{
   renderer.setRenderTarget(priorTarget);
   world.background=backdrop;
   for(const [object,material] of original)object.material=material;
   for(const material of palette.values())material.dispose();
   targetBuffer.dispose();
  }
  const surface=document.createElement('canvas');surface.width=width;surface.height=height;
  const paint=surface.getContext('2d'),result=paint.createImageData(width,height);
  const horizon=Math.round(height*(context.horizonY??0)/100);
  for(let y=0;y<height;y++){
   const background=context.background==='sky'||(context.background==='split'&&y<horizon)?160:128;
   for(let x=0;x<width;x++){
    const code=pixels[((height-1-y)*width+x)*4],offset=(y*width+x)*4;
    result.data[offset]=result.data[offset+1]=result.data[offset+2]=code===255?background:code;
    result.data[offset+3]=255;
   }
  }
  paint.putImageData(result,0,0);
  return fileFromCanvas(surface,'image/png');
 }
 function exportPng(options={}){
  if(!renderer)throw Error(failed||'3D 未启动');flush();
  const clean=options.clean===true,hide=[solarMarker,helpers,axes,grid,...referenceMeshes.values()],visibility=hide.map(o=>o.visible);
  const renderSaved=()=>{
   if(!options.framed&&!options.standard)return fileFromCanvas(canvas,'image/png');
   const surface=document.createElement('canvas');
   [surface.width,surface.height]=captureSize(options.standard?960:1440);
   surface.getContext('2d').drawImage(canvas,0,0,surface.width,surface.height);
   return fileFromCanvas(surface,options.standard?'image/jpeg':'image/png');
  };
  if(!clean){draw();return renderSaved();}
  const zoneVisibility=new Map(),groundWasVisible=ground.visible,background=world.background;
  const groundColor=options.aiReference===true?ground.material.color.clone():null;
  const castShadow=light.castShadow,activeCamera=camera,activeView=view;
  let backdrop;
  try{
   if(options.standard){camera=standardCamera();view='angle';}
   hide.forEach(o=>{o.visible=false;});ground.visible=view==='angle'||view==='top';restoreVisualStyle();
   for(const o of visual?.root.children??[])if(o.userData.role==='zone-boundary'){zoneVisibility.set(o,o.visible);o.visible=false;}
   if(groundColor){
    const context=renderViewContext(camera,view);
    if(options.regions){light.castShadow=false;return regionFrame(context);}
    const terrain=new T.Color(0xb1bda2);
    backdrop=aiBackdrop(context,background,terrain);
    world.background=backdrop;
    ground.material.color.copy(terrain);
    if(!options.framed)light.castShadow=false;
   }
   draw();return renderSaved(); // toBlob takes a copy of this frame synchronously.
  }finally{
   camera=activeCamera;view=activeView;
   world.background=background;
   backdrop?.dispose?.();
   if(groundColor){
    ground.material.color.copy(groundColor);
    light.castShadow=castShadow;
   }
   hide.forEach((o,i)=>{o.visible=visibility[i];});ground.visible=groundWasVisible;
   for(const [o,value] of zoneVisibility)o.visible=value;
   styleVisual();draw();
  }
 }
 return {setView,setNorth,renderScene,setReference,setReferenceOpacity,fit,exportPng,getCameraSnapshot,getVisual:exportVisual,resize,projectPoint,projectWorld,pointerFromEvent,setEditing,
  get ready(){return !!renderer;},get error(){return failed;},get view(){return view;},get canvas(){return canvas;},
  destroy(){disposed=true;observer?.disconnect();globalThis.removeEventListener?.('resize',resize);for(const [ev,fn]of Object.entries(events))canvas.removeEventListener(ev,fn,true);restoreVisualStyle();stylePlate(null,true);visual?.dispose();models?.dispose();[helpers,...referenceMeshes.values(),grid,ground,axes,solarMarker].forEach(disposeObjects);referenceMeshes.clear();controls?.dispose();renderer?.dispose();canvas.remove();}};
}
