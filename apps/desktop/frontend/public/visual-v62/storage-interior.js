import {createSceneRenderer} from './scene-quality.js';
import * as T from './vendor/three.module.js';
import{OrbitControls}from './vendor/controls/OrbitControls.js';
import{buildStorageInterior,interiorReferences}from './storage-interior-core.js';
const $=id=>document.getElementById(id),scene=new T.Scene();scene.background=new T.Color('#e6eef2');
const camera=new T.PerspectiveCamera(38,innerWidth/innerHeight,.05,200);let renderer,renderError='';
try{renderer=createSceneRenderer(T,{antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setSize(innerWidth,innerHeight);renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;document.body.prepend(renderer.domElement)}catch(e){renderError=e.message;renderer=null}
const controls=renderer?new OrbitControls(camera,renderer.domElement):{target:new T.Vector3(),update(){camera.lookAt(this.target)},addEventListener(){}};controls.enableDamping=true;scene.add(new T.HemisphereLight(0xffffff,0x8da1ab,1.75));const sun=new T.DirectionalLight(0xfff4df,2.05);sun.position.set(6,12,8);scene.add(sun);
const layerIds={dc:'layer-dc',ac:'layer-ac',control:'layer-control',coolant:'layer-coolant'};
let model,selected=null;const ray=new T.Raycaster(),mouse=new T.Vector2();
function frame(view='angle'){if(!model)return;model.root.updateMatrixWorld(true);const b=new T.Box3().setFromObject(model.root),c=b.getCenter(new T.Vector3()),s=b.getSize(new T.Vector3()).length();controls.target.copy(c);camera.up.set(0,1,0);camera.position.copy(c).add(view==='top'?new T.Vector3(0,s*1.3,.001):view==='front'?new T.Vector3(0,0,s*1.5):new T.Vector3(s*.8,s*.55,s*1.2));camera.near=Math.max(.02,s/1000);camera.far=s*20;camera.updateProjectionMatrix();controls.update();labels()}
const getLayers=()=>Object.fromEntries(Object.entries(layerIds).map(([k,id])=>[k,$(id).checked]));
let labelNodes=new Map();
function loadLabels(){
 const host=$('labels');host.replaceChildren();labelNodes=new Map();
 if(!renderer)return;
 for(const [id,p] of model.parts){
  const tag=document.createElement('button');tag.className='tag';tag.textContent=p.label;tag.onclick=()=>choose(id);
  host.append(tag);labelNodes.set(id,tag);
 }
}
function labels(){
 if(!renderer||!model)return;
 const solid=$('shell').value==='solid',show=$('names').checked&&!solid;
 let i=0;
 for(const [id,p] of model.parts){
  const tag=labelNodes.get(id);if(!tag)continue;
  tag.hidden=!show||!p.group.visible;
  if(tag.hidden)continue;
  const q=p.group.getWorldPosition(new T.Vector3()).project(camera);
  if(q.z<-1||q.z>1||Math.abs(q.x)>1||Math.abs(q.y)>1){tag.hidden=true;continue;}
  tag.style.left=Math.max(8,Math.min(innerWidth-190,(q.x+1)*innerWidth/2))+'px';
  tag.style.top=Math.max(130,Math.min(innerHeight-100,(1-q.y)*innerHeight/2+(i++%3)*15))+'px';
  tag.setAttribute('aria-pressed',String(id===selected));
 }
}
function update(){
 const shell=$('shell').value,solid=shell==='solid',cutaway=shell==='cutaway';
 model.applyState({shell,selected,isolate:$('isolate').checked,relationships:$('relationships').checked,layers:getLayers()});
 $('view-exterior').setAttribute('aria-pressed',String(solid));$('view-cutaway').setAttribute('aria-pressed',String(cutaway));$('panel-controls').hidden=!solid;
 $('relationships').disabled=solid||shell==='exploded';
 for(const id of Object.values(layerIds))$(id).disabled=$('relationships').disabled||!$('relationships').checked;
 const hasAC=model.connections.some(c=>c.type==='ac');
 if(!hasAC)$('layer-ac').disabled=true;
 for(const b of $('parts').children){const on=b.dataset.id===selected;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));}
 const p=model.parts.get(selected);$('part-title').textContent=p?.label||'组成与边界';$('part-note').textContent=p?.note||'点击部件或名称查看用途；右键取消选择。';
 const portLabels=p?[...new Set([...p.ports.values()].map(o=>o.userData.label).filter(Boolean))]:[];
 $('port-summary').hidden=portLabels.length===0;$('ports').textContent=portLabels.join('　·　');labels();
}
function choose(id){selected=id;if(id&&$('shell').value==='solid'){$('shell').value='cutaway';update();frame();return;}update();}
function changeShell(value){if(value==='solid'){selected=null;$('isolate').checked=false;}$('shell').value=value;update();frame();}
function load(){
 model?.dispose();selected=null;$('isolate').checked=false;model=buildStorageInterior($('asset').value);scene.add(model.root);
 const container=model.asset==='container',aux=model.connections.some(c=>c.type==='ac');
 $('title').textContent=(container?'集装箱电池舱':'一体储能柜')+' · V46';
 $('summary').textContent=container?'主直流出舱接外置 PCS'+(aux?'；交流辅电是独立支路。':'。'):'电池直流经柜内双向 PCS 转换，柜外接交流。';
 $('ac-layer-label').textContent=container?'舱内交流辅电':'交流动力';
 $('flow-guide').textContent=container?'主直流：电池簇 → 直流汇集 → 出舱接外置 PCS。'+(aux?' 交流辅电：独立给液冷等辅助设备供电，不是 PCS 的交流输出。':' 舱内不展示 PCS 主交流。'):'主直流：电池 → 直流保护 → 双向 PCS。交流：PCS → 交流保护 → 柜外接入。箭头仅指部件关系，充放电可双向。';
 $('parts').replaceChildren(...[...model.parts].map(([id,p])=>{const b=document.createElement('button');b.textContent=p.label;b.dataset.id=id;b.onclick=()=>choose(id);return b;}));
 loadLabels();update();frame();
 $('status').textContent=renderer?'外壳、内部设备与走线已载入 · 离线教学模型':'三维不可用（'+renderError+'）；可继续切换设备并阅读右侧组成说明。';
 window.storageInterior={get model(){return model},choose,frame};
}
const query=new URLSearchParams(location.search);
$('asset').value=query.get('asset')==='container'?'container':'cabinet';$('shell').value=query.get('view')==='exterior'?'solid':($('shell').value||'cutaway');
$('asset').onchange=load;$('shell').onchange=()=>changeShell($('shell').value);$('isolate').onchange=update;$('names').onchange=labels;$('relationships').onchange=update;
for(const id of Object.values(layerIds))$(id).onchange=update;
$('view-exterior').onclick=()=>changeShell('solid');$('view-cutaway').onclick=()=>changeShell('cutaway');
$('clear').onclick=()=>choose(null);$('frame').onclick=()=>frame();$('front').onclick=()=>frame('front');$('top').onclick=()=>frame('top');
$('toggle').onclick=()=>{$('panel').hidden=!$('panel').hidden;$('toggle').textContent=$('panel').hidden?'展开侧栏 ‹':'收起侧栏 ›';$('toggle').setAttribute('aria-expanded',String(!$('panel').hidden));};
let down=null;renderer?.domElement.addEventListener('pointerdown',e=>{down=[e.clientX,e.clientY]});renderer?.domElement.addEventListener('pointerup',e=>{if($('shell').value==='solid'||e.button!==0||!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)return;mouse.set(e.clientX/innerWidth*2-1,1-e.clientY/innerHeight*2);ray.setFromCamera(mouse,camera);const targets=[...model.parts.values()].filter(p=>p.group.visible).map(p=>p.group),hit=ray.intersectObjects(targets,true)[0];if(hit){let o=hit.object;while(o&&!o.userData.partId)o=o.parent;if(o)choose(o.userData.partId)}});renderer?.domElement.addEventListener('contextmenu',e=>{e.preventDefault();choose(null)});
for(const source of interiorReferences){const a=document.createElement('a');a.href=source.url;a.textContent=source.title;a.target='_blank';a.rel='noopener';$('sources').append(a)}
window.addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer?.setSize(innerWidth,innerHeight);labels()});controls.addEventListener('change',labels);load();function loop(){requestAnimationFrame(loop);controls.update();renderer?.render(scene,camera)}if(renderer)loop();
