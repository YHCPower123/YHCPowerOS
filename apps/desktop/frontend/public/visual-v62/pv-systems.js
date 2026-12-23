import {createSceneRenderer} from './scene-quality.js';
import * as T from './vendor/three.module.js';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {compileSystem,renderSystemDiagram,flowDirections,families} from './pv-systems-core.js';
import {canvasSelectionGesture} from './standard-scene-interaction.js';
import {createDiagramViewport} from './diagram-viewport.js';
import {makeSystemGeometry} from './pv-systems-geometry.js';
import {fitSceneClipPlanes} from './scene-camera-depth.js';
import {householdScenes} from './v38-scene-household.js';
import {commercialScenes} from './v38-scene-commercial.js';
import {utilityScenes} from './v38-scene-utility.js';
import {floatingUtilityScenes} from './v40-scene-utility-floating.js';
import {storageScenes} from './v41-storage-scenes.js';
import {buildPvGridControls} from './pv-grid-controls.js';
import {renderPvControlsDiagram} from './pv-grid-controls-diagram.js';
import {makePvControlsGeometry} from './pv-grid-controls-geometry.js';
import {makeEquipmentFrames} from './pv-equipment-frames.js';

function makeSoftEnvironment(){
 const width=128,height=64,pixels=new Uint8Array(width*height*4);
 const skyPatch=new T.Vector3(-.52,.70,-.49).normalize();
 for(let y=0;y<height;y++){
  const lat=((y+.5)/height-.5)*Math.PI,cosLat=Math.cos(lat),sinLat=Math.sin(lat);
  for(let x=0;x<width;x++){
   const az=((x+.5)/width-.5)*2*Math.PI;
   const dp=skyPatch.x*cosLat*Math.cos(az)+skyPatch.y*sinLat+skyPatch.z*cosLat*Math.sin(az);
   const v=.035+.965*Math.pow(Math.max(0,dp),6),i=(y*width+x)*4;
   pixels[i]=Math.round(v*250);pixels[i+1]=Math.round(v*253);pixels[i+2]=Math.round(v*255);pixels[i+3]=255;
  }
 }
 const map=new T.DataTexture(pixels,width,height,T.RGBAFormat);
 map.name='低强度环境反光';map.mapping=T.EquirectangularReflectionMapping;
 map.colorSpace=T.LinearSRGBColorSpace;map.wrapS=T.RepeatWrapping;
 map.minFilter=map.magFilter=T.LinearFilter;map.needsUpdate=true;return map;
}
const $=id=>document.getElementById(id);
let diagramViewport=null;
const pvScenes=[...householdScenes,...commercialScenes,...utilityScenes,...floatingUtilityScenes];
const query=new URLSearchParams(location.search);
const isStorageEntry=location.pathname?.endsWith('/storage-systems.html')??false;
const entries=isStorageEntry?storageScenes:pvScenes;
const model=compileSystem(entries.find(s=>s.id===query.get('scene'))??(isStorageEntry?storageScenes[0]:commercialScenes[0]));
const storage=model.domain==='storage';
const hasLoad=model.nodes.some(n=>n.kind==='load');
let monitoring=null,activeMonitoringNode='',roomFrames=null,commGeometry=null,threeUnavailable=false;
const annotationGroups={room:[],comm:[]};
const monitoringSelector=$('pv-monitor-mode');
const monitoringDetail=$('pv-monitor-detail'),dispatchPath=$('pv-dispatch-path'),roomToggle=$('pv-room-toggle'),commToggle=$('pv-comm-toggle');
if(roomToggle)roomToggle.disabled=!model.equipmentGroups?.length;
const dcToggle=$('pv-wire-dc'),acToggle=$('pv-wire-ac'),signalToggle=$('pv-wire-signal');
const getMonitor=()=>buildPvGridControls(model,{antiExport:monitoringSelector?.checked??false,dispatchPath:dispatchPath?.value||'direct'});
const aux=$('pv-peripheral-list');
if(!storage&&aux&&Array.isArray(model.peripherals)&&model.peripherals.length){
 $('pv-peripherals').hidden=false;
 for(const item of model.peripherals){const d=document.createElement('details'),s=document.createElement('summary'),p=document.createElement('p');s.textContent=item.label;p.textContent=item.note;d.append(s,p);aux.append(d)}
}
const modes=storage?[['discharge','放电：储能 → 并网边界'],['charge','充电：并网边界 → 储能'],['idle','待机：主功率能流停止']]:hasLoad?[['export','日间：自用与余电去向'],['self','日间：仅自用示意'],...(model.id.startsWith('commercial-')?[['grid-feed','只看公用电网供电']]:[]),['night','夜间：电网供负荷']]:[['export','日间：电站发电送出'],['night','夜间：无光伏送出']];
const modeInfo={
 discharge:'演示电池经双向 PCS 向接入点放电，不表示站点获准反送，也不模拟调度、保护或 SOC。',
 charge:'沿同一主功率回路反向演示充电，不判定电量来源、交易或实际充电策略。',
 idle:'停止主功率动画；不表示 BMS、温控和站用电停止，也不等同安全隔离。',
 export:hasLoad?'展示自用与余电可能的去向，不假定项目获准上网。' :model.id==='utility-floating'?'浮台阵列经跨岸出线送至岸上设备，分区逆变、升压汇集后送出。':'两个地面分区经单元升压和集电汇合，最后由主变送出。',
 self:'只沿通向用户负荷的线路显示光伏能流，不显示向电网送出；不模拟实际限发控制。',
 'grid-feed':'高亮公用电网至用户负荷的供电通路，保留日间照明便于辨识；不模拟同时发电。',
 night:hasLoad?'光伏停发，只显示从公共电网到用电负荷的交流路径。':'投影和光伏能流关闭；不展开电站夜间辅用电。'
};
$('scene-title').textContent=model.title;$('scene-summary').textContent=model.summary;
$('scene-note').textContent=model.note;
for(const a of $('scene-menu').querySelectorAll('a'))if(a.getAttribute('href')==='?scene='+model.id)a.setAttribute('aria-current','page');
$('flow-mode').replaceChildren(...modes.map(([v,label])=>new Option(label,v)));
$('device').append(...model.nodes.map(n=>new Option(n.label,n.id)));
const legend=[...new Set(model.edges.map(e=>e.type))].flatMap(x=>x==='dc'&&!storage?[{label:'直流正极（3D 红色）',color:'#bd513b'},{label:'直流负极（3D 深灰）',color:'#434958'}]:[families[x]]);
if(!storage)legend.push({label:'信号线（青绿虚线；非电力线路）',color:'#27867f',dashed:true});
for(const item of legend){
 const li=document.createElement('li'),sw=document.createElement('i');sw.className='swatch'+(item.dashed?' dashed':'');if(item.dashed)sw.style.borderColor=item.color;else sw.style.background=item.color;
 li.append(sw,item.label+(item.label.includes('三相')?'（单线/线束）':''));$('legend').append(li);
}
for(const [button,panel,closed,open] of [
 ['scene-menu-toggle','scene-menu','场景 ▾','场景 ▴'],['inspector-toggle','inspector','展开侧栏 ‹','收起侧栏 ›']
]){
 $(button).onclick=()=>{
  $(panel).hidden=!$(panel).hidden;const visible=!$(panel).hidden;
  $(button).setAttribute('aria-expanded',String(visible));$(button).textContent=visible?open:closed;
  $('diagram').classList.toggle('with-inspector',!$('inspector').hidden);
  $('diagram').classList.toggle('with-scene-menu',!$('scene-menu').hidden);
  diagramViewport?.resize();
 };
}
if(window.innerWidth<=680){$('scene-menu-toggle').onclick();$('inspector-toggle').onclick()}
let geometries=null,selected='',view='3d',cameraView='angle',hour=model.defaultHour??12;
let runningMode=modes[0][0],dirs=flowDirections(model,runningMode),scene,camera,renderer,controls,sun,ghost=null;
const anchors=new Map(),oldMaterial=new WeakMap(),gesture=canvasSelectionGesture();
const raycaster=new T.Raycaster(),v=new T.Vector3(),direction=new T.Vector3(),q=new T.Quaternion();
const wrap=$('labels');
const clock=new T.Clock();
const clipCenter=new T.Vector3(),clipExtent=new T.Vector3();
function focus(n){
 selected=n&&model.nodes.some(item=>item.id===n)?n:'';
 $('device').value=selected;
 const node=model.nodes.find(n=>n.id===selected);
 const detailLinks=storage?$('storage-device-links'):null;
 if(detailLinks){
  const equipment=['cabinet','container'].includes(node?.formFactor)?node.formFactor:'';
  detailLinks.hidden=!equipment;
  if(equipment){
   $('storage-device-interior').setAttribute('href','./storage-interior.html?asset='+equipment);
   $('storage-device-foundation').setAttribute('href','./storage-foundations.html?equipment='+equipment);
  }
 }
 $('device-note').textContent=node?(node.note||'教学设备。外壳及连线仅用于展示布置和功能。'):'选择设备可检查连接端点与分支；画布右键取消选择。';
 const rows=model.edges.filter(e=>e.from===selected||e.to===selected).map(e=>{
  const d=document.createElement('div');d.className='endpoint';
  d.textContent=e.a.label+(storage?' ↔ ':' → ')+e.b.label+' ｜ '+families[e.type].label+(e.label?' · '+e.label:'');
  return d;
 });$('connected').replaceChildren(...rows);
 if(geometries&&ghost){
  for(const [id,part] of geometries.devices)part.group.traverse(o=>{
   if(!o.isMesh&&!o.isLineSegments)return;
   const dim=selected&&id!==selected,saved=oldMaterial.get(o);
   if(dim&&!saved){oldMaterial.set(o,{m:o.material,cast:o.castShadow,receive:o.receiveShadow});o.material=o.isLineSegments?ghost.lines:ghost.mesh;o.castShadow=false;o.receiveShadow=false}
   else if(!dim&&saved){o.material=saved.m;o.castShadow=saved.cast;o.receiveShadow=saved.receive;oldMaterial.delete(o)}
  });
 }
 $('diagram').querySelectorAll('[data-node]').forEach(g=>g.classList.toggle('selected',g.dataset.node===selected));
}
$('device').onchange=e=>focus(e.target.value);
function setMode(mode){
 if(!modes.some(([id])=>id===mode))return;
 $('mode-note').textContent=modeInfo[mode];
 runningMode=mode;if(mode==='grid-feed'&&selected)focus('');const dark=mode==='night';
 $('hour').disabled=dark;hour=dark?2:Number($('hour').value);
 dirs=flowDirections(model,mode==='grid-feed'?'night':mode);
 updateLineFilters();
 if(view!=='3d'&&view!=='controls')paintDiagram();
}
$('hour').value=hour;
$('hour').oninput=e=>{hour=Number(e.target.value)};
$('flow-mode').onchange=e=>setMode(e.target.value);
setMode(runningMode);
function switchView(next){
 if(threeUnavailable&&next==='3d')return;
 if(!['3d','topology','wiring',...(storage?[]:['controls'])].includes(next))return;
 view=next;
 for(const b of document.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
 if($('pv-monitor-section'))$('pv-monitor-section').hidden=view!=='controls';
 updateLineFilters();
 $('viewport').hidden=view!=='3d';$('camera-tools').hidden=view!=='3d';$('diagram').hidden=view==='3d';
 if(view==='3d')return;
 $('diagram').classList.toggle('with-inspector',!$('inspector').hidden);
 $('diagram').classList.toggle('with-scene-menu',!$('scene-menu').hidden);
 diagramViewport??=createDiagramViewport($('diagram'),{document,window});
 paintDiagram();
}
function paintDiagram(){
 if(view==='controls'){
  monitoring=getMonitor();
  diagramViewport?.setContent(renderPvControlsDiagram(monitoring),{key:model.id+':controls'});
  if(activeMonitoringNode)focusMonitor(activeMonitoringNode);
  return;
 }
 diagramViewport?.setContent(renderSystemDiagram(model,view,storage||runningMode==='grid-feed'?{directions:dirs,runningMode}:undefined),{key:model.id+':'+view});focus(selected);
}
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>switchView(b.dataset.view);
function focusMonitor(id){
 const n=monitoring?.nodes.find(x=>x.id===id);
 if(!n||!monitoringDetail)return;
 activeMonitoringNode=id;
 monitoringDetail.textContent=(n.label??n.title)+'：'+(n.note??n.description??'教学通信功能节点');
}
if(monitoringSelector){
 monitoringSelector.disabled=!model.id.startsWith('commercial-');
 monitoringSelector.checked=model.id.startsWith('commercial-');
 monitoringSelector.onchange=()=>{
  activeMonitoringNode='';if(monitoringDetail)monitoringDetail.textContent='点击图中的设备或通信节点查看说明。';
  if(view==='controls')paintDiagram();
  if(geometries)refresh3DControls();
 };
}
if(dispatchPath)dispatchPath.onchange=()=>{activeMonitoringNode='';if(monitoringDetail)monitoringDetail.textContent='点击图中的设备或通信节点查看说明。';if(view==='controls')paintDiagram();};
const diagramFocus=e=>{
 if(view==='controls'){const x=e.target.closest?.('[data-control-node]');if(x)focusMonitor(x.dataset.controlNode);return}
 const id=e.target.closest?.('[data-node]')?.dataset.node;if(id)focus(id)
};
$('diagram').onclick=diagramFocus;
$('diagram').onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&(e.target.closest?.('[data-node]')||e.target.closest?.('[data-control-node]'))){e.preventDefault();diagramFocus(e)}};
function updateSun(){
 const h=(T.MathUtils.clamp(hour,6,18)-12)*Math.PI/12;
 const lit=hour>=6&&hour<=18?Math.max(0,Math.cos(h)):0;
 sun.position.set(-Math.sin(h),Math.cos(h)*Math.sqrt(3)/2,Math.cos(h)*.5).multiplyScalar(70).add(sun.target.position);
 sun.intensity=2.7*lit;return lit;
}
function updateArrow(){
 if(!['angle','top'].includes(cameraView))return;
 camera.getWorldQuaternion(q);
 direction.set(0,0,-1).applyQuaternion(q.invert());
 $('north-arrow').style.transform='rotate('+T.MathUtils.radToDeg(Math.atan2(direction.x,direction.y)).toFixed(1)+'deg)';
}
$('north').onclick=()=>{
 $('north-info').hidden=!$('north-info').hidden;
 $('north').setAttribute('aria-expanded',String(!$('north-info').hidden));
};
function fitCamera(next){
 if(!geometries||!renderer)return;cameraView=next;
 const target=geometries.center.clone(),extent=geometries.extent,ratio=window.innerWidth/Math.max(1,window.innerHeight);
 const span=Math.max(extent.x,extent.z,extent.y*1.65)+5,zoom=span*Math.max(1,.94/ratio);
 if(next==='angle'){
  camera=new T.PerspectiveCamera(38,ratio,.03,Math.max(300,span*15));
  const backwards=new T.Vector3(.60,.90,1.05).normalize();
  const right=new T.Vector3(0,1,0).cross(backwards).normalize(),up=backwards.clone().cross(right);
  const tan=Math.tan(T.MathUtils.degToRad(38)/2),maxNdc=.89;
  let distance=0;
  for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]){
   const p=new T.Vector3(x*extent.x/2,y*extent.y/2,z*extent.z/2);
   distance=Math.max(distance,p.dot(backwards)+Math.max(Math.abs(p.dot(right))/(tan*ratio*maxNdc),Math.abs(p.dot(up))/(tan*maxNdc)));
  }
  camera.position.copy(target).addScaledVector(backwards,distance+Math.max(2,span*.035));
 }else{
  camera=new T.OrthographicCamera(-zoom*ratio*.59,zoom*ratio*.59,zoom*.59,-zoom*.59,.03,Math.max(300,span*15));
  camera.position.copy(target).addScaledVector(next==='top'?new T.Vector3(0,1,0):new T.Vector3(next==='left'?-1:1,0,0),span*1.8);
  camera.up.set(0,next==='top'?0:1,next==='top'?-1:0);
 }
 camera.lookAt(target);controls?.dispose();controls=new OrbitControls(camera,renderer.domElement);
 controls.enableRotate=next==='angle';controls.enableDamping=true;controls.target.copy(target);controls.update();
 fitSceneClipPlanes(camera,clipCenter,clipExtent);
 for(const b of document.querySelectorAll('[data-cam]'))b.classList.toggle('active',b.dataset.cam===next);
 $('north').disabled=!['angle','top'].includes(next);
 if($('north').disabled){$('north-info').hidden=true;$('north').setAttribute('aria-expanded','false')}
}
for(const b of document.querySelectorAll('[data-cam]'))b.onclick=()=>fitCamera(b.dataset.cam);
function frameTag(key,anchor,label,kind=''){
 const tag=document.createElement('span');tag.className='tag group-tag '+key+(kind?' '+kind:'');tag.textContent=label;
 wrap.append(tag);annotationGroups[key].push({tag,anchor,kind});
}
function clearFrameTags(key){
 for(const {tag} of annotationGroups[key])tag.remove();
 annotationGroups[key]=[];
}
const hasCombinedPvGroup=()=>model.equipmentGroups?.some(d=>d.monitorRoles?.length);
function refreshEquipmentFrames(){
 if(!geometries||!roomToggle||!model.equipmentGroups?.length)return;
 clearFrameTags('room');roomFrames?.dispose();
 const auxiliaries=commToggle?.checked?commGeometry?.markers:undefined;
 roomFrames=makeEquipmentFrames(model.equipmentGroups,geometries.devices,auxiliaries);
 geometries.root.add(roomFrames.root);roomFrames.root.visible=roomToggle.checked;
 for(const f of roomFrames.entries)frameTag('room',f.anchor,f.label,f.id==='pv-equipment-group'?'pv-zone':f.id==='user-mv-room-group'?'mv-zone':'');
}
function refresh3DControls(){
 if(storage||!geometries||!commToggle)return;
 clearFrameTags('comm');
 commGeometry?.root.removeFromParent();commGeometry?.dispose();
 commGeometry=makePvControlsGeometry(model,getMonitor());geometries.root.add(commGeometry.root);
 if(commGeometry.boundary)frameTag('comm',commGeometry.boundary.anchor,commGeometry.boundary.label,'standalone-comm');
 for(const {group,node} of commGeometry.markers.values()){
  if(group.userData.contextualReference||node.presentation==='contextual-reference')continue;
  const anchor=new T.Object3D(),size=new T.Box3().setFromObject(group,true).getSize(new T.Vector3());anchor.position.y=size.y/2+.1;group.add(anchor);
  frameTag('comm',anchor,hasCombinedPvGroup()&&node.role==='local-gateway'?'本地四可 · 采集协调':node.label);
 }
 refreshEquipmentFrames();
 updateLineFilters();
}
if(roomToggle)roomToggle.onchange=()=>{if(roomFrames)roomFrames.root.visible=roomToggle.checked;updateLineFilters();};
if(commToggle)commToggle.onchange=()=>{if(hasCombinedPvGroup())refreshEquipmentFrames();updateLineFilters();};
function updateLineFilters(){
 const diagram=$('diagram'),primary=view==='topology'||view==='wiring';
 diagram.classList.toggle('hide-dc',primary&&dcToggle?.checked===false);
 diagram.classList.toggle('hide-ac',primary&&acToggle?.checked===false);
 diagram.classList.toggle('grid-feed-only',primary&&runningMode==='grid-feed');
 if(commGeometry){
  const signal=signalToggle?.checked===true&&runningMode!=='grid-feed',equipment=commToggle?.checked===true;
  commGeometry.root.visible=equipment||signal;
  for(const {group} of commGeometry.markers.values())group.visible=equipment;
  if(commGeometry.boundary)commGeometry.boundary.group.visible=equipment&&!(hasCombinedPvGroup()&&roomToggle?.checked);
  commGeometry.root.traverse(o=>{if(o.userData.signalLine===true)o.visible=signal;});
 }
}
for(const toggle of [dcToggle,acToggle,signalToggle])if(toggle)toggle.onchange=updateLineFilters;
function tags(){
 const w=window.innerWidth,h=window.innerHeight;
 for(const [k,entries] of Object.entries(annotationGroups)){
  const visible=(k==='room'?roomToggle:commToggle)?.checked;
  for(const {tag,anchor,kind} of entries){
   anchor.getWorldPosition(v).project(camera);
   const combined=kind==='standalone-comm'&&hasCombinedPvGroup()&&roomToggle?.checked;
   tag.hidden=!(visible&&!combined&&$('names').checked&&v.z>-1&&v.z<1&&Math.abs(v.x)<1&&Math.abs(v.y)<1);
   if(!tag.hidden)tag.style.transform=`translate(${(v.x+1)*w/2+6}px,${(1-v.y)*h/2-12}px)${k==='room'?' translate(-50%,50%)':''}`;
  }
 }
 for(const [id,{tag,leader}] of anchors){
  const part=geometries.devices.get(id);
  part.anchor.getWorldPosition(v).project(camera);
  const show=v.z<1&&v.z>-1&&Math.abs(v.x)<1&&Math.abs(v.y)<1, x=(v.x+1)*w/2,y=(1-v.y)*h/2;
  const dim=selected&&id!==selected;
  tag.hidden=!(show&&$('names').checked);leader.hidden=!(show&&$('leaders').checked);
  if(!tag.hidden){tag.style.transform=`translate(${x+12}px,${y-26}px)`;tag.style.opacity=dim?'.18':'1'}
  if(!leader.hidden){leader.style.left=x+'px';leader.style.top=(y-4)+'px';leader.style.opacity=dim?'.18':'.7'}
 }
}
function start(){
 const loader=new GLTFLoader(),paths=[...new Set(model.nodes.map(n=>n.asset).filter(Boolean))];
 return Promise.all(paths.map(async p=>[p,(await loader.loadAsync(p)).scene])).then(pairs=>{
  geometries=makeSystemGeometry(model,new Map(pairs));
  refresh3DControls();
  const renderBounds=new T.Box3().setFromObject(geometries.root);
  renderBounds.getCenter(clipCenter);renderBounds.getSize(clipExtent);
  renderer=createSceneRenderer(T,{antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
  renderer.setSize(window.innerWidth,window.innerHeight);
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
  renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.2;
  scene=new T.Scene();scene.background=new T.Color('#dce6ec');scene.add(geometries.root);
  scene.environment=makeSoftEnvironment();scene.environmentIntensity=.30;
  scene.add(new T.HemisphereLight(0xf5f9ff,0xc7d0d6,2.0));
  sun=new T.DirectionalLight(0xfff2d8,0);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
  const span=Math.max(16,geometries.extent.length()+8);
  Object.assign(sun.shadow.camera,{left:-span/2,right:span/2,top:span/2,bottom:-span/2,near:.1,far:span+120});
  sun.shadow.camera.updateProjectionMatrix();sun.shadow.normalBias=Math.max(.012,span*.0006);sun.shadow.bias=-.00025;
  sun.shadow.radius=Math.max(1.1,Math.min(3,48/span));
  sun.target.position.copy(geometries.center);scene.add(sun,sun.target);
  ghost={mesh:new T.MeshBasicMaterial({color:0x718c9e,transparent:true,opacity:.08,depthWrite:false,forceSinglePass:true}),lines:new T.LineBasicMaterial({color:0x718c9e,transparent:true,opacity:.07,depthWrite:false})};
  $('viewport').prepend(renderer.domElement);
  fitCamera('angle');
  for(const [id,part] of geometries.devices){
   const tag=document.createElement('span'),leader=document.createElement('span');
   tag.textContent=part.def.label;tag.className='tag';leader.className='leader';wrap.append(leader,tag);anchors.set(id,{tag,leader});
  }
  renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());
  renderer.domElement.addEventListener('pointerdown',e=>gesture.down(e));
  renderer.domElement.addEventListener('pointermove',e=>gesture.move(e));
  renderer.domElement.addEventListener('pointercancel',e=>gesture.cancel(e));
  renderer.domElement.addEventListener('lostpointercapture',e=>gesture.cancel(e));
  renderer.domElement.addEventListener('pointerup',e=>{
   const action=gesture.up(e);if(!action)return;
   if(action==='clear'){focus('');return}
   const rect=renderer.domElement.getBoundingClientRect();
   raycaster.setFromCamera(new T.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera);
   const ranked=raycaster.intersectObjects([...geometries.devices.values()].map(d=>d.group),true);
   for(const hit of ranked)for(let p=hit.object;p;p=p.parent)if(p.userData.deviceId){focus(p.userData.deviceId);return}
  });
  window.addEventListener('resize',()=>{
   const w=window.innerWidth,h=window.innerHeight,ratio=w/Math.max(1,h);renderer.setSize(w,h);
   if(camera.isPerspectiveCamera)camera.aspect=ratio;
   else {const half=(camera.top-camera.bottom)/2;camera.left=-half*ratio;camera.right=half*ratio}
   camera.updateProjectionMatrix();
  });
  focus(selected);$('status').textContent=`${model.edges.length} 个教学回路 · 设备端点与三视图共用数据 · 不写入项目测算`;
  renderer.setAnimationLoop(()=>{
   if(view!=='3d')return;
   const t=clock.getElapsedTime();controls.update();fitSceneClipPlanes(camera,clipCenter,clipExtent);const lit=updateSun();
   $('time-label').textContent=hour.toFixed(2)+' h（太阳时）';
   for(const route of geometries.routes){
    const lineFamilyVisible=route.edge.type==='dc'?dcToggle?.checked!==false:acToggle?.checked!==false;
    route.group.visible=$('wires').checked&&lineFamilyVisible&&(runningMode!=='grid-feed'||!!dirs.get(route.edge.id))&&(!selected||selected===route.edge.from||selected===route.edge.to);
    const dir=dirs.get(route.edge.id);route.dot.visible=route.group.visible&&$('flow').checked&&!!dir&&(hour<6||lit>.005);
    if(route.dot.visible){
     const p=(t*.23+Number(route.edge.id.slice(1))*.13)%1;
     route.curve.getPointAt(dir>0?p:1-p,route.dot.position);
    }
   }
   tags();updateArrow();renderer.render(scene,camera);
  });
  window.__pvV38Ready={model,geometries,setMode,switchView,focus,fitCamera,getCamera:()=>camera,getDiagramViewport:()=>diagramViewport,getDirections:()=>new Map(dirs),getMonitoring:()=>monitoring,getRoomFrames:()=>roomFrames,getCommGeometry:()=>commGeometry};
 });
}
start().catch(err=>{
 threeUnavailable=true;
 for(const b of document.querySelectorAll('[data-view]'))if(b.dataset.view==='3d')b.disabled=true;
 $('status').textContent='3D 场景加载失败：'+err.message+(storage?'。仍可查看拓扑和接线。':'。仍可查看拓扑、接线和通信。');
 focus('');switchView('topology');console.error(err);
});
