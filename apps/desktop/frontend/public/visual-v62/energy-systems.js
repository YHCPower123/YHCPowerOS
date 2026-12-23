import {createSceneRenderer} from './scene-quality.js';
import * as T from './vendor/three.module.js';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {compileOverview,edgeDirection,edgeEnabled,layers} from './v47-systems-core.js';
import {buildOverviewGeometry} from './v47-geometry.js';
import {renderOverviewTopology,renderOverviewWiring} from './v47-schematic.js';
import {canvasSelectionGesture} from './standard-scene-interaction.js';
import {fitSceneClipPlanes} from './scene-camera-depth.js';
import {chargeScenes} from './v47-charge-scenes.js';
import {windScenes} from './v47-wind-scenes.js';
import {microgridScenes} from './v47-microgrid-scenes.js';
import {gridScenes} from './v47-grid-scenes.js';

const $=id=>document.getElementById(id);
const scenes=[...chargeScenes,...windScenes,...microgridScenes,...gridScenes];
const params=new URLSearchParams(location.search),requested=params.get('scene');
const model=compileOverview(scenes.find(s=>s.id===requested)??gridScenes[0]);
const titles={charging:'充电桩',wind:'风电',microgrid:'微电网与耦合',grid:'电力系统全景'};
const labels=[],activeTypes=new Set(model.id==='grid-modern'?['ac','dc']:Object.keys(layers));const selection=new Set(),partButtons=new Map(),filters=new Map();let mode=model.modes.find(m=>m.id===params.get('mode'))?.id??model.modes[0].id,view='3d',pose='angle',svgScale=1;
const first=()=>selection.values().next().value??'';
const create=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e;};
const op=(value,name)=>{const e=create('option','',name);e.value=value;return e;};
$('scene-title').textContent=model.title;$('summary').textContent=model.summary||'';$('scenario-type').textContent=titles[model.group];
$('scope').textContent=model.note||'通用结构课，只展示设备之间的关系，不用于施工、保护或并网审批，不会修改项目测算。';
$('mode').replaceChildren(...model.modes.map(m=>op(m.id,m.label)));$('mode').value=mode;$('mode-note').textContent=model.modes.find(m=>m.id===mode).note||'';
$('device').replaceChildren(op('','全部设备'),...model.nodes.map(n=>op(n.id,n.label)));
for(const n of model.nodes){
 const b=create('button','',n.label);b.type='button';b.setAttribute('aria-pressed','false');
 b.onclick=e=>select(n.id,{toggle:$('multi-select').checked||!!e?.ctrlKey||!!e?.metaKey});
 $('component-buttons').append(b);partButtons.set(n.id,b);
}
for(const group of Object.keys(titles)){
 $('scene-nav').append(create('h2','',titles[group]));
 for(const s of scenes.filter(x=>x.group===group)){
  const nav=create('a','scene',s.navLabel??s.title);
  nav.href='?scene='+s.id;if(s.id===model.id)nav.setAttribute('aria-current','page');$('scene-nav').append(nav);
 }
}
for(const [type,l] of Object.entries(layers)){
 const label=create('label','switch'),input=create('input'),sw=create('i','swatch '+type);
 input.type='checkbox';input.checked=activeTypes.has(type);input.id='show-'+type;sw.style.borderColor=l.color;
 input.disabled=!model.edges.some(e=>e.type===type);filters.set(type,input);
 input.onchange=()=>{if(input.checked)activeTypes.add(type);else activeTypes.delete(type);refresh();};
 label.append(input,sw);if(l.negative){const neg=create('i','swatch dc-negative');neg.style.borderColor=l.negative;label.append(neg);}label.append(document.createTextNode(l.title));$('layers').append(label);
}
for(const r of model.references??[]){
 if(!r.url?.startsWith('https://'))continue;
 const a=create('a','',r.title??r.name);a.href=r.url;a.target='_blank';a.rel='noopener';$('sources').append(a,create('br'));
}
const holder=$('canvas-holder'),diagram=$('schematic');let renderer,controls,geo,camera,world,frameBounds,placedModel,loadError='';
const gesture=canvasSelectionGesture(6),ray=new T.Raycaster(),p=new T.Vector3(),materialStates=new WeakMap();
const depthCenter=new T.Vector3(),depthExtent=new T.Vector3();
const ghost=new T.MeshBasicMaterial({color:0x839ca9,opacity:.12,transparent:true,depthWrite:false,forceSinglePass:true});
const ghostLine=new T.LineBasicMaterial({color:0x839ca9,opacity:.12,transparent:true,depthWrite:false});
try{
 geo=buildOverviewGeometry(model);
 world=new T.Scene();world.background=new T.Color(0xdce6ec);world.add(geo.root);
 const dim=geo.bounds.getSize(new T.Vector3()),c=geo.bounds.getCenter(new T.Vector3());
 frameBounds=geo.bounds.clone();frameBounds.min.y=Math.min(frameBounds.min.y,-.25);frameBounds.expandByScalar(.20);
 placedModel={...model,nodes:geo.parts};
 const ground=new T.Mesh(new T.BoxGeometry(dim.x+5,.20,dim.z+5),new T.MeshStandardMaterial({color:0xd1dddd,roughness:.92}));ground.position.set(c.x,-.135,c.z);ground.receiveShadow=true;world.add(ground);frameBounds.union(new T.Box3().setFromObject(ground));
 if(model.group==='grid'){
  const bands=[[-29,-18,0xc6dccc],[-17.9,34.8,0xcbdce6],[34.9,47,0xdad4e5]];
  for(const [lo,hi,color] of bands){
   const region=new T.Mesh(new T.BoxGeometry(dim.x+5,.045,hi-lo),new T.MeshStandardMaterial({color,roughness:.96}));
   region.position.set(c.x,-.029,(hi+lo)/2);region.receiveShadow=true;world.add(region);frameBounds.union(new T.Box3().setFromObject(region));
  }
 }
 const ambient=new T.HemisphereLight(0xf4fdff,0x90a4b0,1.7),sun=new T.DirectionalLight(0xfff2da,2.5);
 sun.position.set(c.x-16,52,c.z+22);sun.target.position.set(c.x,0,c.z);sun.castShadow=true;
 const span=Math.max(dim.x,dim.z)*.74+6;
 Object.assign(sun.shadow.camera,{left:-span,right:span,top:span,bottom:-span,near:.1,far:160});
 sun.shadow.camera.updateProjectionMatrix();sun.shadow.mapSize.set(2048,2048);sun.shadow.bias=-.00012;sun.shadow.normalBias=.033;sun.shadow.radius=2;
 world.add(ambient,sun,sun.target);
 renderer=createSceneRenderer(T,{antialias:true});
 renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.5));renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.08;if(renderer.shadowMap){renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;}holder.prepend(renderer.domElement);
 for(const [id,asset] of geo.assets){
  const lead=create('span','leader'),tag=create('span','tag',model.byId.get(id).label);$('labels').append(lead,tag);labels.push({id,tag,lead,asset});
 }
 fit('angle');
 for(const [type,method] of [['pointerdown','down'],['pointermove','move'],['pointercancel','cancel'],['lostpointercapture','cancel']])
  renderer.domElement.addEventListener(type,e=>gesture[method](e));
 renderer.domElement.addEventListener('pointerup',e=>{
  const action=gesture.up(e);if(action==='clear'){select('');return;}if(action!=='pick')return;
  const d=renderer.domElement.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-d.left)/d.width*2-1,1-(e.clientY-d.top)/d.height*2),camera);
  for(const hit of ray.intersectObjects([...geo.assets.values()].map(o=>o.group),true))
   for(let o=hit.object;o;o=o.parent)if(o.userData.nodeId){select(o.userData.nodeId,{toggle:$('multi-select').checked||e.ctrlKey||e.metaKey});return;}
 });
 renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());
 renderer.setAnimationLoop(t=>animate(t));
 window.addEventListener('resize',()=>{if(view==='3d')fit(pose);});
}catch(e){loadError=e.message;renderer=null;console.error(e);}
$('mode').onchange=()=>{if(model.modes.some(m=>m.id===$('mode').value)){mode=$('mode').value;$('mode-note').textContent=model.modes.find(m=>m.id===mode).note||'';refresh();}};
$('device').onchange=()=>select($('device').value);
$('device-focus').onclick=()=>{
 if(view!=='3d'||!selection.size)return;
 const bounds=new T.Box3();for(const id of selection)bounds.union(geo.volumes.get(id));fit('angle',bounds);
};
$('clear-selection').onclick=()=>select('');
for(const key of ['flow','names','leaders','wires'])$(key).onchange=refresh;
for(const [which,ids] of [['3d',['three-view','local-3d']],['svg',['svg-view','local-topology']],['wiring',['wiring-view','local-wiring']]])
 for(const id of ids)$(id).onclick=()=>changeView(which);
for(const key of ['angle','top','left','right'])$(key).onclick=()=>{if(view==='3d')fit(key);};
$('fit').onclick=()=>{if(view==='3d')fit(pose);else{svgScale=1;scaleSvg();}};
$('zoom-in').onclick=()=>zoom(1.22);$('zoom-out').onclick=()=>zoom(1/1.22);
$('north').onclick=()=>{$('north-panel').hidden=!$('north-panel').hidden;$('north').setAttribute('aria-expanded',String(!$('north-panel').hidden));};
$('north-align').onclick=()=>{fit('top');$('north-panel').hidden=true;$('north').setAttribute('aria-expanded','false');};
for(const [button,panel,on,off] of [['site-toggle','site-panel','收起场景导航 ▴','展开场景导航 ▾'],['toggle-sidebar','inspector','收起侧栏 ›','展开侧栏 ‹']]){
 $(button).onclick=()=>{const box=$(panel);box.hidden=!box.hidden;$(button).textContent=box.hidden?off:on;$(button).setAttribute('aria-expanded',String(!box.hidden));};
}
if(window.innerWidth<=700){$('site-toggle').onclick();$('toggle-sidebar').onclick();}
let drag=null,ignoreClick=false;
$('schematic').onclick=e=>{if(ignoreClick){ignoreClick=false;return;}const el=e.target.closest?.('[data-node]');if(el)select(el.dataset.node,{toggle:$('multi-select').checked||e.ctrlKey||e.metaKey,keepFocus:true});};
$('schematic').onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&e.target.dataset.node){e.preventDefault();select(e.target.dataset.node,{toggle:$('multi-select').checked||e.ctrlKey||e.metaKey,keepFocus:true});}};
$('schematic').addEventListener('contextmenu',e=>{e.preventDefault();select('');});
diagram.addEventListener('pointerdown',e=>{if(e.button!==0)return;ignoreClick=false;drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:diagram.scrollLeft,top:diagram.scrollTop,moved:false};});
diagram.addEventListener('pointermove',e=>{
 if(!drag||e.pointerId!==drag.id)return;
 const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
 if(!drag.moved&&Math.hypot(dx,dy)<=6)return;
 if(!drag.moved)diagram.setPointerCapture?.(e.pointerId);
 drag.moved=true;ignoreClick=true;diagram.scrollLeft=drag.left-dx;diagram.scrollTop=drag.top-dy;e.preventDefault();
});
for(const key of ['pointerup','pointercancel','lostpointercapture'])diagram.addEventListener(key,e=>{if(drag?.id===e.pointerId)drag=null;});
diagram.addEventListener('wheel',e=>{if(e.ctrlKey||e.metaKey){e.preventDefault();zoom(e.deltaY<0?1.12:1/1.12);}},{passive:false});
document.addEventListener?.('keydown',e=>{if(e.key==='Escape'&&selection.size)select('');});
if(!renderer){$('three-view').disabled=true;$('local-3d').disabled=true;}
const desired=params.get('view');
changeView(desired==='topology'||desired==='svg'?'svg':desired==='wiring'?'wiring':renderer?'3d':'svg');

function dimensions(){return [Math.max(holder.clientWidth,1),Math.max(holder.clientHeight,1)];}
function fit(next,bounds=geo.bounds){
 pose=next;const [w,h]=dimensions(),r=w/h,d=bounds.getSize(new T.Vector3()),target=bounds.getCenter(new T.Vector3());
 renderer.setSize(w,h,false);camera=new T.PerspectiveCamera(42,r,.06,Math.max(250,d.length()*10));
 const basis=new T.Vector3(...(next==='top'?[0,1,.0001]:next==='left'?[-1,0,0]:next==='right'?[1,0,0]:model.group==='grid'?[.36,.92,1]:[.52,.82,1])).normalize();
 const right=new T.Vector3(0,1,0).cross(basis).normalize(),up=basis.clone().cross(right),tan=Math.tan(T.MathUtils.degToRad(camera.fov/2));
 let dist=0;
 for(const x of [-d.x/2,d.x/2])for(const y of [-d.y/2,d.y/2])for(const z of [-d.z/2,d.z/2]){
  const v=new T.Vector3(x,y,z);dist=Math.max(dist,v.dot(basis)+Math.max(Math.abs(v.dot(right))/(tan*r*.86),Math.abs(v.dot(up))/(tan*.80)));
 }
 camera.position.copy(target).addScaledVector(basis,dist+1.7);camera.lookAt(target);camera.updateMatrixWorld();syncDepth();
 controls?.dispose();controls=new OrbitControls(camera,renderer.domElement);controls.target.copy(target);controls.enableDamping=true;controls.minDistance=1.8;controls.maxDistance=dist*4;controls.enableRotate=next==='angle';controls.update();
}
function syncDepth(){if(camera&&frameBounds)fitSceneClipPlanes(camera,frameBounds.getCenter(depthCenter),frameBounds.getSize(depthExtent));}
function changeView(next){
 if(next==='topology')next='svg';
 if(!['3d','svg','wiring'].includes(next)||next==='3d'&&!renderer)return;
 view=next;holder.hidden=view!=='3d';$('schematic').hidden=view==='3d';$('camera-tools').hidden=view!=='3d';$('diagram-tools').hidden=view==='3d';
 for(const [v,ids] of [['3d',['three-view','local-3d']],['svg',['svg-view','local-topology']],['wiring',['wiring-view','local-wiring']]])
  for(const id of ids)$(id).setAttribute('aria-pressed',String(view===v));
 if(view==='3d')fit(pose);refresh();
}
function zoom(n){
 if(view!=='3d'){svgScale=Math.min(3,Math.max(.75,svgScale*n));scaleSvg();return;}
 camera.position.sub(controls.target).multiplyScalar(1/n).add(controls.target);controls.update();
}
function scaleSvg(){const svg=$('schematic').querySelector('svg');if(svg)svg.style.width=svgScale*100+'%';}
function select(id,{toggle=false,keepFocus=false}={}){
 if(!model.byId.has(id))selection.clear();
 else if(toggle){if(selection.has(id))selection.delete(id);else selection.add(id);}
 else{selection.clear();selection.add(id);}
 $('device').value=selection.size===1?first():'';
 refresh();
 if(keepFocus&&id)$('schematic').querySelector('[data-node="'+id+'"]')?.focus();
}
function refresh(){
 const selected=first(),node=model.byId.get(selected),count=selection.size;
 for(const [id,b] of partButtons)b.setAttribute('aria-pressed',String(selection.has(id)));
 for(const [type,input] of filters)input.disabled=!model.edges.some(e=>e.type===type)||view==='wiring'&&!['ac','dc'].includes(type);
 $('device-focus').disabled=!renderer||view!=='3d'||!count;
 $('device-note').textContent=count>1?'已选 '+count+' 个组成元素，可查看它们的关联线路。':node?.note||'未选中元素，可切换运行与线路显示。';
 $('links').replaceChildren(...(count?model.edges.filter(e=>selection.has(e.from)||selection.has(e.to)).map(e=>{
  const other=model.byId.get(selection.has(e.from)?e.to:e.from);
  return create('li',edgeEnabled(e,mode)?'':'closed',[layers[e.type].title,e.kv?e.kv+' kV':'',other.label,e.label??'',edgeEnabled(e,mode)?'':'本模式停用'].filter(Boolean).join(' · '));
 }):[]));
 if(geo){
  for(const [id,asset] of geo.assets)asset.group.traverse(o=>{
   if(!o.isMesh&&!o.isLineSegments)return;
   const dim=count&&!selection.has(id),stored=materialStates.get(o);
   if(dim&&!stored){materialStates.set(o,o.material);o.material=o.isLineSegments?ghostLine:ghost;}
   else if(!dim&&stored){o.material=stored;materialStates.delete(o);}
  });
  for(const link of geo.links.values()){
   const {edge,segments,wire,off,wireMeshes,particles}=link;
   segments.visible=$('wires').checked&&activeTypes.has(edge.type)&&(!count||selection.has(edge.from)||selection.has(edge.to));
   for(const m of wireMeshes)m.material=edgeEnabled(edge,mode)?(m.userData.liveMaterial??wire):off;
   particles.visible=$('flow').checked&&edgeEnabled(edge,mode);
  }
 }
 $('status').textContent=(loadError?'3D 不可用，可继续查看拓扑和接线。 · ':'')+`${model.nodes.length} 个设备／边界 · ${model.edges.length} 条关系 · 不写入项目`;
 if(view!=='3d'){
  const fn=view==='wiring'?renderOverviewWiring:renderOverviewTopology,types=$('wires').checked?activeTypes:new Set();
  $('schematic').innerHTML=fn(view==='svg'?(placedModel??model):model,{mode,selected,selection,types,points:geo?new Map([...geo.links].map(([id,r])=>[id,r.route.points])):null});scaleSvg();
 }
 paintLabels();
}
function paintLabels(){
 if(!renderer||!camera||view!=='3d')return;
 const [w,h]=dimensions(),shown=[],project=(a,b,c)=>p.set(a,b,c).project(camera);
 const projectedNorth=new T.Vector3(0,0,-1).applyQuaternion(camera.quaternion.clone().invert());
 $('north-arrow').style.transform='rotate('+Math.atan2(projectedNorth.x,projectedNorth.y)*180/Math.PI+'deg)';
 for(const item of labels){
  const {id,tag,lead,asset}=item;project(...asset.labels);
  const x=(p.x+1)*w/2,y=(1-p.y)*h/2,chosen=selection.has(id);
  const tight=shown.some(q=>Math.abs(q[0]-x)<65&&Math.abs(q[1]-y)<15);
  const hide=(selection.size&&!chosen)||tight||Math.abs(p.x)>.99||Math.abs(p.y)>.96||Math.abs(p.z)>1;
  tag.hidden=hide||!$('names').checked;lead.hidden=hide||!$('leaders').checked;
  if(!tag.hidden){tag.style.left=x+'px';tag.style.top=y+'px';tag.classList.toggle('selected',chosen);shown.push([x,y]);}
  if(!lead.hidden){const [ax,ay,az]=asset.labels;project(ax,ay-Math.min(1,asset.height*.40),az);
   const dx=(p.x+1)*w/2-x,dy=(1-p.y)*h/2-y;lead.style.left=x+'px';lead.style.top=y+'px';lead.style.width=Math.hypot(dx,dy)+'px';lead.style.transform='rotate('+Math.atan2(dy,dx)+'rad)';}
 }
}
let time=0;
function animate(t){
 if(view!=='3d'||!renderer)return;
 const delta=Math.min(.04,(t-time)/1000||0);time=t;
 controls.update();syncDepth();
 const turbinesMove=mode!=='stopped'&&mode!=='no-wind'&&$('flow').checked;
 if(turbinesMove)for(const rotor of geo.rotors)rotor.rotation.z+=delta*.42;
 for(const r of geo.links.values()){
  if(!r.segments.visible||!r.particles.visible)continue;
  const d=edgeDirection(r.edge,mode);if(!d)continue;
  r.balls.forEach((b,i)=>{let s=(t*3/(2200+r.path.getLength()*45)+i*.47)%1;if(d<0)s=1-s;r.path.getPointAt(s,b.position);});
 }
 paintLabels();renderer.render(world,camera);
}
window.__energyOverview={model,geo,get mode(){return mode},get view(){return view},changeView,select,activeTypes,selection};
