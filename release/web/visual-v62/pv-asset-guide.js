import {createSceneRenderer} from './scene-quality.js';
import * as T from './vendor/three.module.js';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {assetGuide,guideGroups,resolveGuideAsset,guideCoverage} from './pv-asset-guide-catalog.js';
import {buildAssetReference,highlightReference,guidePortColor} from './pv-asset-guide-core.js';
import {canvasSelectionGesture} from './standard-scene-interaction.js';
import {fitSceneClipPlanes} from './scene-camera-depth.js';
const $=id=>document.getElementById(id),host=$('guide-canvas'),labels=$('guide-labels');
const query=new URLSearchParams(location.search);let entry=resolveGuideAsset(query.get('asset'),query.get('group')),group=entry.group,ref=null,selection={},token=0,ready=false;
const cache=new Map(),markers=new T.Group(),scene=new T.Scene(),camera=new T.PerspectiveCamera(38,1,.001,10000);let renderer,controls;
scene.background=new T.Color('#e6eff4');scene.add(markers,new T.HemisphereLight(0xffffff,0xb8cbd5,2.5));
for(const [x,y,z,power]of [[4,8,6,2.6],[-6,3,-4,1.7]]){const light=new T.DirectionalLight(0xffffff,power);light.position.set(x,y,z);scene.add(light)}
// Generated diffuse studio environment brightens metal without altering source materials.
const data=new Uint8Array(64*32*4);for(let y=0;y<32;y++)for(let x=0;x<64;x++){const i=(y*64+x)*4,v=Math.round(125+90*Math.sin(Math.PI*y/31));data[i]=v;data[i+1]=Math.min(255,v+8);data[i+2]=Math.min(255,v+15);data[i+3]=255}
const env=new T.DataTexture(data,64,32,T.RGBAFormat);env.mapping=T.EquirectangularReflectionMapping;env.colorSpace=T.SRGBColorSpace;env.needsUpdate=true;scene.environment=env;scene.environmentIntensity=.55;
function text(id,value){$(id).textContent=value}
function paragraph(value){const p=document.createElement('p');p.textContent=value;return p}
function btn(label,fn){const b=document.createElement('button');b.textContent=label;b.onclick=fn;return b}
function updateMenu(){
 $('guide-groups').replaceChildren(...guideGroups.map(g=>{const b=btn(g.label,()=>{group=g.id;load(resolveGuideAsset(null,group).id)});b.setAttribute('aria-pressed',String(g.id===group));return b}));
 text('guide-group-note',guideGroups.find(g=>g.id===group).intro);
 $('guide-items').replaceChildren(...assetGuide.filter(e=>e.group===group).map(e=>{const b=btn(e.name,()=>load(e.id));b.setAttribute('aria-pressed',String(e.id===entry.id));return b}));
}
function sourceInfo(){
 text('guide-title',entry.name);text('guide-mechanism',entry.mechanism);text('guide-provenance',entry.url+'\n目录：'+entry.provenance.catalog+' / '+entry.id+'\nSHA-256：'+entry.provenance.sha256+'\n'+entry.provenance.basis);
 $('guide-cautions').replaceChildren(paragraph(entry.scope),...entry.cautions.map(paragraph));
 $('guide-legacy').href=entry.legacyHref;$('guide-legacy').textContent=entry.legacyLabel+' ↗';$('guide-asset-file').href=entry.url;
 text('guide-interface-note',entry.ports.length?'点击接口，查看几何位置与证据状态。未知极性在本页保持未知，不启用教学分配。':entry.interfaces.length?'机械接口是部件包围盒中心的语义位置，不是孔位或安装坐标。':'本资产没有已建立的实体电气端口，不补造接头或针脚。');
}
function clearMarkers(){while(markers.children.length){const m=markers.children[0];markers.remove(m);m.geometry?.dispose();m.material?.dispose()}labels.replaceChildren()}
function refreshMarkers(){
 clearMarkers();if(!ref||!ready||!$('guide-show-ports').checked)return;
 const span=Math.max(...ref.bounds.size,.01),points=selection.interface?ref.references.filter(p=>p.id===selection.interface&&p.position):selection.port?ref.ports.filter(p=>p.id===selection.port):ref.ports;
 for(const port of points){const mesh=new T.Mesh(new T.SphereGeometry(span*.012,12,8),new T.MeshBasicMaterial({color:guidePortColor(port),depthTest:false,transparent:true,opacity:.9}));mesh.position.fromArray(port.position);mesh.renderOrder=20;mesh.userData.guidePort=port.id;markers.add(mesh);
  const tag=document.createElement('div');tag.className='guide-tag';tag.textContent=(port.displayType?port.displayType+' · ':'')+port.name;labels.append(tag);mesh.userData.tag=tag;
 }
}
function select(next={}){
 selection=next;if(!ref)return;highlightReference(ref,next.interface?{part:entry.interfaces.find(x=>x.id===next.interface)?.partId}:next);
 for(const button of $('guide-parts').children)button.classList.toggle('active',button.dataset.part===next.part);
 for(const button of $('guide-ports').children)button.classList.toggle('active',button.dataset.port===(next.port||next.interface));
 const part=entry.parts.find(p=>p.id===next.part);text('guide-selection-note',part?part.name+'：'+part.meaning:'拖动旋转、滚轮缩放；选择部件或接口后可点击“聚焦所选”。');
 const port=ref.ports.find(p=>p.id===next.port),mechanical=ref.references.find(p=>p.id===next.interface);
 $('guide-port-detail').replaceChildren(...(port?[paragraph(port.name+' · '+port.status),paragraph('类别：'+port.displayType+'；'+(port.domain==='COMM'?'通信外形，不作为功率端口。':'极性、相制仅按已有证据解释。')),paragraph('坐标：['+port.position.map(v=>v.toFixed(4)).join(', ')+'] m'),paragraph(port.coordinateFrame),paragraph('依据：'+port.sourceEvidence+'；非厂家端序核验。')]:mechanical?[paragraph(mechanical.name+' · '+mechanical.status),paragraph(mechanical.description),paragraph('坐标：['+mechanical.position.map(v=>v.toFixed(4)).join(', ')+'] m（仅语义定位）')]:[paragraph('DC+/−只在有源标注的首对汇流箱出口显示；未标定接口不变成已验证端子。')]));
 refreshMarkers();
}
function controlsUI(){
 $('guide-parts').replaceChildren(...entry.parts.map(p=>{const b=btn(p.name,()=>select({part:p.id}));b.dataset.part=p.id;b.disabled=!ref.parts.get(p.id)?.length;return b}));
 if(!entry.parts.length)$('guide-parts').append(paragraph('本项以完整设备与接口为观察单位，未补造内部拆分。'));
 const rows=ref.ports.length?ref.ports:ref.references;
 $('guide-ports').replaceChildren(...rows.map(p=>{const b=btn((p.displayType?p.displayType+' · ':'')+p.name,()=>select(ref.ports.length?{port:p.id}:{interface:p.id}));b.dataset.port=p.id;b.disabled=!p.position;return b}));
}
function frame(mode='angle',focused=false){
 if(!ref||!controls)return;const b=new T.Box3();let objects=[];
 if(focused&&selection.part)objects=ref.parts.get(selection.part)||[];
 if(focused&&selection.port){const p=ref.ports.find(p=>p.id===selection.port);if(p)objects=[p.nodeObject]}
 if(focused&&selection.interface){const p=entry.interfaces.find(p=>p.id===selection.interface);objects=ref.parts.get(p?.partId)||[]}
 for(const object of objects)b.union(new T.Box3().setFromObject(object,true));if(b.isEmpty())b.setFromObject(ref.root,true);
 const center=b.getCenter(new T.Vector3()),size=b.getSize(new T.Vector3()),radius=Math.max(size.length(),Math.max(...ref.bounds.size)*.14,.01),directions={angle:[.75,.6,1],front:[0,.12,1],back:[0,.12,-1],top:[0,1,0],bottom:[0,-1,0]};
 camera.up.set(0,['top','bottom'].includes(mode)?0:1,mode==='bottom'?1:mode==='top'?-1:0);camera.position.copy(center).addScaledVector(new T.Vector3(...(directions[mode]||directions.angle)).normalize(),radius*1.8*Math.max(1,1/camera.aspect));controls.target.copy(center);controls.update();
 fitSceneClipPlanes(camera,new T.Vector3(...ref.bounds.center),new T.Vector3(...ref.bounds.size));
}
function resize(){if(!renderer)return;const r=host.getBoundingClientRect(),w=Math.max(1,r.width),h=Math.max(1,r.height);renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix()}
async function load(id){
 const ticket=++token;ready=false;entry=resolveGuideAsset(id,group);group=entry.group;selection={};updateMenu();sourceInfo();clearMarkers();if(ref)ref.root.visible=false;
 $('guide-parts').replaceChildren();$('guide-ports').replaceChildren();$('guide-port-detail').replaceChildren();text('guide-selection-note','等待当前模型加载完成后再选择组成或接口。');text('guide-dimensions','加载后读取数字包络');text('guide-status','正在按需加载 '+entry.name+'…');
 history.replaceState(null,'','?group='+group+'&asset='+encodeURIComponent(entry.id));
 const current=entry;
 try{if(!cache.has(current.id))cache.set(current.id,new GLTFLoader().loadAsync(current.url).then(g=>g.scene).catch(e=>{cache.delete(current.id);throw e}));const source=await cache.get(current.id);if(ticket!==token)return false;
  const next=buildAssetReference(source,current);ref?.dispose();ref=next;scene.add(ref.root);ready=true;controlsUI();select({});resize();frame();text('guide-dimensions',ref.bounds.size.map(v=>v.toFixed(3)).join(' × ')+' m · 数字模型外包络');text('guide-status',renderer?'已加载 '+current.name+' · 只读数字资产；接口标记可穿透遮挡，非带电/安装状态':'模型证据已载入，当前设备不支持 3D；可查看组成与接口记录或打开原查看器。');return true;
 }catch(e){if(ticket!==token)return false;text('guide-status','本项加载失败，未显示旧模型结果：'+e.message);return false}
}
$('guide-coverage').replaceChildren(paragraph(guideCoverage.stage),...guideCoverage.ready.map(paragraph),...guideCoverage.missing.map(paragraph));
$('guide-clear').onclick=()=>select({});$('guide-focus').onclick=()=>frame('angle',true);$('guide-show-ports').onchange=refreshMarkers;
for(const b of document.querySelectorAll('[data-camera]'))b.onclick=()=>frame(b.dataset.camera);
try{
 renderer=createSceneRenderer(T,{antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.25;renderer.outputColorSpace=T.SRGBColorSpace;host.append(renderer.domElement);controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;
 const gesture=canvasSelectionGesture(),ray=new T.Raycaster();
 renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());for(const [event,method]of [['pointerdown','down'],['pointermove','move'],['pointercancel','cancel'],['lostpointercapture','cancel']])renderer.domElement.addEventListener(event,e=>gesture[method](e));
 renderer.domElement.addEventListener('pointerup',e=>{const action=gesture.up(e);if(action==='clear'){select({});return}if(action!=='pick'||!ready)return;const r=renderer.domElement.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);
  for(const hit of ray.intersectObjects([markers,ref.root],true)){if(hit.object.userData.guidePort){const id=hit.object.userData.guidePort;select(ref.ports.some(p=>p.id===id)?{port:id}:{interface:id});return}if(hit.object.userData.guidePart){select({part:hit.object.userData.guidePart});return}}
 });
 window.addEventListener('resize',resize);if(window.ResizeObserver)new ResizeObserver(resize).observe(host);
 renderer.setAnimationLoop(()=>{controls.update();if(ready){fitSceneClipPlanes(camera,new T.Vector3(...ref.bounds.center),new T.Vector3(...ref.bounds.size));const rect=host.getBoundingClientRect(),used=[];for(const mark of markers.children){const p=mark.position.clone().project(camera),tag=mark.userData.tag;tag.hidden=p.z<-1||p.z>1;let x=(p.x+1)*rect.width/2+8,y=(1-p.y)*rect.height/2-18;while(used.some(t=>Math.abs(t.x-x)<150&&Math.abs(t.y-y)<28))y+=30;x=Math.max(4,Math.min(rect.width-180,x));y=Math.max(4,Math.min(rect.height-100,y));used.push({x,y});tag.style.left=x+'px';tag.style.top=y+'px'}}renderer.render(scene,camera)});
 load(entry.id);
}catch(e){updateMenu();sourceInfo();text('guide-dimensions','当前未读取模型包络；保留来源与边界说明。');text('guide-status','3D 不可用：'+e.message+'。可查看右侧证据卡并打开原查看器。')}
window.pvAssetGuide={load,select,frame,getEntry:()=>entry,getReference:()=>ref,isReady:()=>ready};
