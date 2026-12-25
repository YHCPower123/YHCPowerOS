import {createSceneRenderer} from './scene-quality.js';
import * as T from './vendor/three.module.js';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {buildStorageFoundation,resolveFoundationOptions,foundationLimits} from './storage-foundation-core.js';
import {fitSceneClipPlanes} from './scene-camera-depth.js';
const $=id=>document.getElementById(id),host=$('foundation-canvas'),asset='assets/storage-cabinet/cabinet.glb',scope='仅检查数字几何接触，不验证地基承载、钢结构强度、稳定性、抗震、抗风、防洪、防腐、锚栓或施工合规。';
let state=resolveFoundationOptions(location.search),model=null,ready=false,ticket=0,cachedCabinet=null,renderer=null,controls=null,renderReady=false,viewMode='angle';
const scene=new T.Scene(),camera=new T.PerspectiveCamera(38,1,.001,10000),markers=new T.Group();scene.background=new T.Color('#e6eff4');scene.add(markers,new T.HemisphereLight(0xffffff,0xb5cbd5,2.5));
for(const [x,y,z,power]of [[4,7,5,2.5],[-5,3,-4,1.5]]){const light=new T.DirectionalLight(0xffffff,power);light.position.set(x,y,z);scene.add(light)}
const environmentData=new Uint8Array(32*16*4);for(let y=0;y<16;y++)for(let x=0;x<32;x++){const i=(y*32+x)*4,v=Math.round(130+80*Math.sin(Math.PI*y/15));environmentData[i]=v;environmentData[i+1]=v+5;environmentData[i+2]=v+12;environmentData[i+3]=255}const env=new T.DataTexture(environmentData,32,16,T.RGBAFormat);env.mapping=T.EquirectangularReflectionMapping;env.colorSpace=T.SRGBColorSpace;env.needsUpdate=true;scene.environment=env;scene.environmentIntensity=.55;
const text=(id,value)=>$(id).textContent=value;
function button(label,pressed,fn){const b=document.createElement('button');b.textContent=label;b.setAttribute('aria-pressed',String(pressed));b.onclick=fn;return b}
function displayControls(){
 $('foundation-equipment').replaceChildren(...[['cabinet','储能柜外壳 · 既有模型'],['container','电池舱 · 程序示意']].map(([equipment,label])=>button(label,state.equipment===equipment,()=>update({equipment}))));
 $('foundation-types').replaceChildren(...[['concrete','混凝土承台'],['steel','钢架承台']].map(([type,label])=>button(label,state.type===type,()=>update({type}))));
 for(const id of ['foundation-height','foundation-height-number']){$(id).value=String(state.height);$(id).min=String(foundationLimits.minHeight);$(id).max=String(foundationLimits.maxHeight);}
 text('foundation-title',(state.equipment==='cabinet'?'储能柜':'电池舱')+' × '+(state.type==='concrete'?'混凝土承台':'钢架承台'));
 text('foundation-source',state.equipment==='cabinet'?'复用 assets/storage-cabinet/cabinet.glb；只展示柜体外壳，没有内部电池簇或 PCS。':'中性程序电池舱，强调底部支承关系；不是厂家产品规格或容量依据。');
 text('foundation-type-note',state.type==='concrete'?'完整承台上表面承接设备底座；高度从地坪参考面量起。':'钢上承台落在横梁，横梁经立柱、底板和混凝土垫座传至地坪参考面。');
 text('foundation-mechanism',state.type==='concrete'?'设备底座 → 混凝土承台 → 地坪参考面':'设备底座 → 钢上承台 → 横梁 → 立柱 → 柱脚底板 → 落地垫座 → 地坪参考面');
 text('foundation-scope',scope);
}
function clearMarkers(){while(markers.children.length){const m=markers.children[0];markers.remove(m);m.geometry.dispose();m.material.dispose();}}
function visibility(){if(!model)return;model.device.visible=$('foundation-show-device').checked;markers.visible=$('foundation-show-contacts').checked;}
function showChecks(){
 $('foundation-checks').replaceChildren(...model.checks.map(c=>{const p=document.createElement('p');p.className='check'+(c.ok?'':' fail');p.textContent=(c.ok?'✓ ':'需复核：')+c.label;return p;}));
 const d=model.bounds.device.getSize(new T.Vector3());text('foundation-result','设备底面距地坪 '+state.height.toFixed(2)+' m\n设备数字包络 '+d.toArray().map(v=>v.toFixed(3)).join(' × ')+' m\n实体底面 / 上承面采样接触 '+model.contacts.length+' 处');
 text('foundation-device-basis',model.metadata.deviceBasis+'。'+model.metadata.foundationBasis+'。');
 clearMarkers();const radius=Math.max(.012,Math.min(.04,d.x*.02));
 for(const c of model.contacts){const mark=new T.Mesh(new T.SphereGeometry(radius,12,8),new T.MeshBasicMaterial({color:0x177eaf,depthTest:false,transparent:true,opacity:.85}));mark.position.fromArray(c.devicePoint);mark.renderOrder=10;markers.add(mark);}
 visibility();
}
function frame(mode='angle'){
 viewMode=mode;if(!model||!controls)return;
 const b=viewMode==='bottom'?model.bounds.foundation.clone():model.bounds.device.clone().union(model.bounds.foundation),size=b.getSize(new T.Vector3()),center=b.getCenter(new T.Vector3()),half=T.MathUtils.degToRad(camera.fov/2),angle=Math.min(half,Math.atan(Math.tan(half)*camera.aspect)),distance=size.length()*.5/Math.sin(angle)*1.12;
 const direction={angle:[1,.65,1],front:[0,.1,1],side:[1,.1,0],top:[0,1,0],bottom:[0,-.7,1]}[mode]||[1,.65,1];
 camera.up.set(0,mode==='top'?0:1,mode==='top'?-1:0);camera.position.copy(center).addScaledVector(new T.Vector3(...direction).normalize(),distance);if(mode==='bottom')camera.position.y=Math.max(.12,state.height*.45);controls.target.copy(center);controls.update();fitSceneClipPlanes(camera,center,size);
}
function resize(){if(!renderer)return;const r=host.getBoundingClientRect(),w=Math.max(1,r.width),h=Math.max(1,r.height);renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();if(ready)frame(viewMode);}
async function update(next={}){
 const own=++ticket;state=resolveFoundationOptions('?'+new URLSearchParams({...state,...next}).toString());const options={...state};ready=false;displayControls();clearMarkers();if(model)model.root.visible=false;
 text('foundation-result','正在读取当前设备，不显示上一项结果。');$('foundation-checks').replaceChildren();text('foundation-device-basis','等待当前设备几何加载。');text('foundation-status','正在构建基础与设备接触关系…');history.replaceState(null,'','?'+new URLSearchParams(state).toString());
 try{
  let source;if(options.equipment==='cabinet'){if(!cachedCabinet)cachedCabinet=new GLTFLoader().loadAsync(asset).then(g=>g.scene).catch(e=>{cachedCabinet=null;throw e;});source=await cachedCabinet;}if(own!==ticket)return false;
  const built=buildStorageFoundation({...options,deviceSource:source});if(own!==ticket){built.dispose();return false;}model?.dispose();model=built;scene.add(model.root);ready=true;showChecks();resize();frame(viewMode);
  text('foundation-status',renderReady?'拖动旋转 · 滚轮缩放；接触点可穿透遮挡显示，仅为几何采样。':'3D 不可用；当前设备的数字几何结果与说明仍可查看。');return true;
 }catch(error){if(own!==ticket)return false;text('foundation-status','当前设备加载失败，未保留旧模型结果：'+error.message);text('foundation-device-basis','当前模型未完成加载，来源与适用边界见左侧。');return false;}
}
$('foundation-height').oninput=()=>update({height:$('foundation-height').value});$('foundation-height-number').onchange=()=>update({height:$('foundation-height-number').value});
$('foundation-show-device').onchange=visibility;$('foundation-show-contacts').onchange=visibility;$('foundation-reset').onclick=()=>update({equipment:'cabinet',type:'concrete',height:.5});
for(const b of document.querySelectorAll('[data-camera]'))b.onclick=()=>frame(b.dataset.camera);
displayControls();
try{
 renderer=createSceneRenderer(T,{antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.2;renderer.outputColorSpace=T.SRGBColorSpace;host.append(renderer.domElement);controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;renderReady=true;
 window.addEventListener('resize',resize);if(window.ResizeObserver)new ResizeObserver(resize).observe(host);renderer.setAnimationLoop(()=>{controls.update();if(ready){const b=model.bounds.all;fitSceneClipPlanes(camera,b.getCenter(new T.Vector3()),b.getSize(new T.Vector3()));}renderer.render(scene,camera)});
 update();
}catch(error){renderReady=false;renderer=null;text('foundation-status','3D 不可用：'+error.message+'。可继续选择设备查看几何说明。');text('foundation-result','当前未完成三维初始化，未宣称接触检查通过。');}
window.storageFoundations={update,frame,getModel:()=>model,getOptions:()=>({...state}),isReady:()=>ready};
