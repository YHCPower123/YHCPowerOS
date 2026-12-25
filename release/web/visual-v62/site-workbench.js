import {createSceneRenderer} from './scene-quality.js';
import * as T from './vendor/three.module.js';
import {OrbitControls} from './vendor/controls/OrbitControls.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {GLTFExporter} from './vendor/exporters/GLTFExporter.js';
import {createSite,validateSite,computeLayout} from './site-workbench-core.js';
import {buildSiteVisual} from './site-workbench-geometry.js';
import {buildSiteDiagram,buildHandoff,validateElectrical} from './site-workbench-exchange.js';
import {validateImageBuffer,createImageCalibration,createImageReference,pixelToWorld,worldToPixel,validateGLB,normalizeModelPose,parseOutlineCandidates} from './site-workbench-import.js';
import {parseSiteCommand,previewSiteOperations,commitSitePreview} from './site-workbench-commands.js';
import {findKnowledge,validateKnowledgeCard} from './site-workbench-knowledge.js';

const $=id=>document.getElementById(id);
const clone=x=>structuredClone(x);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const elem=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const option=(id,label)=>{const e=elem('option',label);e.value=id;return e;};
const kinds={building:{flat:'平顶厂房',gable:'双坡厂房',shed:'单坡厂房',office:'多层办公楼',carport:'停车棚',freeform:'自由轮廓'},zone:{pv:'光伏可用区',storage:'储能布置区',charger:'充电布置区',obstacle:'障碍／禁放区'},device:{pcs:'PCS',inverter:'逆变器',pcc:'拟定接入点',grid:'公用电网边界',bus:'交流母线',charger:'充电设备端口',storage:'储能电池端口'}};
const collections={building:'buildings',zone:'zones',device:'devices'};
const num=id=>{const value=$(id).value.trim();if(!value||!Number.isFinite(Number(value)))throw Error('请填写有效数值：'+id);return Number(value);};
const vector=id=>{const a=$(id).value.split(/[,，\s]+/).filter(Boolean).map(Number);if(a.length!==2||!a.every(Number.isFinite))throw Error('像素点需填写 x,y');return a;};
const list=(id,items)=>$(id).replaceChildren(...items.map(x=>elem('li',typeof x==='string'?x:(x.message??x.code??''))));
const show=text=>{$('status').textContent=text;};
function attempt(fn){return async(...args)=>{try{await fn(...args);}catch(e){show(e.message||String(e));}};}
let scene=validateSite(createSite({sample:true})),layout=computeLayout(scene),view='plan',preview=null,history=[],draw=null;
let image=null,modelRef=null,candidates=null,renderer,camera,controls,world,visual,floor,watchOne=false;
let uid=0;
const allocate=prefix=>{const existing=new Set([...scene.buildings,...scene.zones,...scene.devices].map(x=>x.id));let id;do{id=prefix+'-'+(++uid);}while(existing.has(id));return id;};
function compute(next){
 const valid=validateSite(next),result=computeLayout(valid);
 return {valid,result};
}
function store(next,{revise=true}={}){
 const candidate=clone(next);if(revise)candidate.revision=scene.revision+1;
 const {valid,result}=compute(candidate); // no writes until validation has passed
 history.push(clone(scene));if(history.length>35)history.shift();
 scene=valid;layout=result;preview=null;draw=null;
 $('preview').replaceChildren();$('commit-command').disabled=true;
 refresh();
}
function edit(fn){const next=clone(scene);fn(next);store(next);}
function replaceOptions(id,rows,init=''){const el=$(id),previous=el.value;el.replaceChildren(...rows.map(([key,label])=>option(key,label)));
 if(rows.some(r=>r[0]===previous))el.value=previous;else if(rows.some(r=>r[0]===init))el.value=init;
}
function type(){return $('entity-type').value||'building';}
function entity(){return scene[collections[type()]].find(x=>x.id===$('entity-select').value);}
function refreshEntity(){
 const t=type();replaceOptions('entity-kind',Object.entries(kinds[t]));
 replaceOptions('entity-select',[['','新增'],...scene[collections[t]].map(x=>[x.id,x.name])]);
 replaceOptions('building-ref',[['','地面'],...scene.buildings.map(x=>[x.id,x.name])]);
}
function populate(){
 const a=entity();if(!a){$('entity-name').value='';return;}
 $('entity-kind').value=type()==='building'?a.type:a.kind;$('entity-name').value=a.name;
 for(const key of ['x','z','w','d','h','floors','yaw','slope'])if(Number.isFinite(a[key]))$(key).value=String(a[key]);
 $('building-ref').value=a.buildingId??'';$('roof-side').value=a.roofSide??'all';
}
function buildFields(t,{rect=null,outline=null}={}){
 const old=entity(),kind=$('entity-kind').value,id=old?.id??allocate(t),name=$('entity-name').value.trim()||kinds[t][kind]+' '+id.split('-').at(-1);
 let pos={x:rect?.x??num('x'),z:rect?.z??num('z')};
 if(t==='building'){
  if(kind==='freeform'&&!outline&&!old?.outline)throw Error('自由轮廓请选择逐点绘制');
  return {...old,id,name,type:kind,...pos,w:rect?.w??num('w'),d:rect?.d??num('d'),h:num('h'),floors:num('floors'),yaw:outline?0:num('yaw'),slope:num('slope'),...(kind==='freeform'?{outline:outline??old.outline}:{outline:undefined})};
 }
 if(t==='zone')return {...old,id,name,kind,...pos,w:rect?.w??num('w'),d:rect?.d??num('d'),...(kind==='pv'?{buildingId:$('building-ref').value||undefined,roofSide:$('roof-side').value}:{buildingId:undefined,roofSide:undefined})};
 return {...old,id,name,kind,...pos};
}
function writeEntity(t,row){
 edit(next=>{
  const a=next[collections[t]],i=a.findIndex(x=>x.id===row.id);if(i<0)a.push(row);else a[i]=row;
  if(t==='device'&&(row.kind==='pcc'||(i>=0&&scene.devices[i]?.kind==='pcc')))next.settings.pccConfirmed=false;
 });
 $('entity-select').value=row.id;populate();show('已保存 '+row.name+' · 方案 '+scene.revision);
}
function removeEntity(){
 const row=entity(),t=type();if(!row)throw Error('请先选择对象');
 if(scene.links.some(x=>x.from===row.id||x.to===row.id))throw Error('该对象还有接线，请先移除相关连接');
 if(t==='building'&&scene.zones.some(x=>x.buildingId===row.id))throw Error('该建筑有屋面区域，请先重新绑定或移除这些区域');
 edit(next=>{next[collections[t]]=next[collections[t]].filter(x=>x.id!==row.id);if(row.kind==='pcc')next.settings.pccConfirmed=false;});
 show('已移除 '+row.name+'；可撤销。');
}
function setView(v){
 view=v;
 for(const b of document.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===v));
 for(const id of ['plan-view','render-view','diagram-view'])$(id).hidden=id!==(v==='plan'?'plan-view':v==='3d'?'render-view':'diagram-view');
 render();
}
function boxOf(points){
 const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]),l=Math.min(...xs),r=Math.max(...xs),f=Math.min(...zs),b=Math.max(...zs);
 return {x:(l+r)/2,z:(f+b)/2,w:r-l,d:b-f};
}
function limits(){
 const pts=[[-32,-23],[32,23]];
 for(const e of [...scene.buildings,...scene.zones,...scene.devices]){const r=Math.max(e.w??2,e.d??2)*.72;pts.push([e.x-r,e.z-r],[e.x+r,e.z+r]);}
 if(image)pts.push(...[[0,0],[image.meta.width,0],[0,image.meta.height],[image.meta.width,image.meta.height]].map(p=>pixelToWorld(image.mapping,p)));
 const b=boxOf(pts);return [b.x-b.w*.65,b.z-b.d*.61,b.w*1.3,b.d*1.22];
}
const kindColor={pv:'#49a18a',storage:'#8e74b6',charger:'#288cbd',obstacle:'#bd634e'};
const pos2=(x,z)=>x+','+z;
function drawPlan(){
 const bounds=limits(),elements=[];
 if(image){
  const p=pixelToWorld(image.mapping,[0,0]),q=pixelToWorld(image.mapping,[1,0]),r=pixelToWorld(image.mapping,[0,1]);
  elements.push(`<image href="${esc(image.url)}" opacity=".67" width="${image.meta.width}" height="${image.meta.height}" transform="matrix(${q[0]-p[0]} ${q[1]-p[1]} ${r[0]-p[0]} ${r[1]-p[1]} ${p[0]} ${p[1]})"/>`);
 }
 const tag=(a,cl)=>`<text font-size="1.05" fill="#284e60" stroke="white" stroke-width=".19" paint-order="stroke" pointer-events="none" x="${a.x}" y="${a.z-.7}" text-anchor="middle">${esc(a.name??a.id)}</text>`;
 for(const b of scene.buildings){
  const transform=`translate(${b.x} ${b.z}) rotate(${-(b.yaw??0)})`,outline=b.type==='freeform'?b.outline:null;
  const body=outline?`<polygon points="${outline.map(p=>p.join(',')).join(' ')}"/>`:`<rect x="${-b.w/2}" y="${-b.d/2}" width="${b.w}" height="${b.d}"/>`;
  elements.push(`<g data-entity="${esc(b.id)}" data-type="building" transform="${transform}" fill="#d7e5ec" fill-opacity=".70" stroke="#486f84" stroke-width=".25">${body}${b.type==='gable'?'<path d="M'+(-b.w/2)+' 0H'+(b.w/2)+'"/>':''}</g>`+tag(b));
 }
 for(const z of scene.zones){
  const yaw=scene.buildings.find(b=>b.id===z.buildingId)?.yaw??0,color=kindColor[z.kind]??'#738b92';
  elements.push(`<rect data-entity="${esc(z.id)}" data-type="zone" x="${z.x-z.w/2}" y="${z.z-z.d/2}" width="${z.w}" height="${z.d}" transform="rotate(${-yaw} ${z.x} ${z.z})" fill="${color}" fill-opacity=".12" stroke="${color}" stroke-width=".22" stroke-dasharray=".58 .37"/>`+tag(z));
 }
 for(const m of layout.modules)elements.push(`<rect x="${m.x-m.w/2}" y="${m.z-m.d/2}" width="${m.w}" height="${m.d}" transform="rotate(${-(m.yaw??0)} ${m.x} ${m.z})" fill="#285879" stroke="#7badd1" stroke-width=".12" pointer-events="none"/>`);
 for(const a of layout.placements)elements.push(`<rect x="${a.x-a.w/2}" y="${a.z-a.d/2}" width="${a.w}" height="${a.d}" rx=".18" fill="${kindColor[a.kind]??'#777'}" fill-opacity=".82" stroke="#fff" stroke-width=".14" pointer-events="none"/>`);
 for(const a of scene.devices)elements.push(`<circle data-entity="${esc(a.id)}" data-type="device" cx="${a.x}" cy="${a.z}" r=".72" fill="${a.kind==='pcc'?'#bd7941':'#326b87'}" stroke="white" stroke-width=".18"/>`+tag(a));
 if(candidates)for(const a of candidates.candidates){
  elements.push(`<polygon points="${a.worldPolygon.map(p=>p.join(',')).join(' ')}" fill="none" stroke="#bd7e26" stroke-width=".3" stroke-dasharray=".8 .45" pointer-events="none"/>`);
 }
 if(draw?.points?.length){const pts=draw.points;elements.push(`<polyline points="${pts.map(p=>p.join(',')).join(' ')}" fill="none" stroke="#bc633b" stroke-width=".3"/>`);for(const p of pts)elements.push(`<circle cx="${p[0]}" cy="${p[1]}" r=".3" fill="#bd653b"/>`);}
 $('plan-view').innerHTML=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds.join(' ')}" role="img" aria-label="方案平面图"><defs><pattern id="minor-grid" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 0H5V5" stroke="#a7bfcc" stroke-width=".13" fill="none"/></pattern></defs><rect x="${bounds[0]}" y="${bounds[1]}" width="${bounds[2]}" height="${bounds[3]}" fill="#edf3f5"/><rect x="${bounds[0]}" y="${bounds[1]}" width="${bounds[2]}" height="${bounds[3]}" fill="url(#minor-grid)"/>${elements.join('')}<g transform="translate(${bounds[0]+4} ${bounds[1]+4})"><path d="M0 5V0l-.7 1m.7-1 .7 1" stroke="#34586c" fill="none" stroke-width=".22"/><text x="1.1" y="1.2" font-size="1.2">北</text></g></svg>`;
}
function point(e){
 const svg=$('plan-view').querySelector('svg'),p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;
 const q=p.matrixTransform(svg.getScreenCTM().inverse());return [Number(q.x.toFixed(3)),Number(q.y.toFixed(3))];
}
$('plan-view').onclick=attempt(e=>{
 if(!draw){const a=e.target.closest?.('[data-entity]');if(a){$('entity-type').value=a.dataset.type;refreshEntity();$('entity-select').value=a.dataset.entity;populate();}return;}
 let p=point(e);
 if(draw.kind==='calibration'){
  const pixels=worldToPixel(image.mapping,p).map(n=>Math.round(n));
  if(draw.points.length===0){$('point-a').value=pixels.join(',');draw.points.push(p);drawPlan();show('已选 A，接着点 B。');}
  else{$('point-b').value=pixels.join(',');draw=null;drawPlan();show('已选 A / B，输入实际距离和方向后采用。');}return;
 }
 draw.points.push(p);
 if(draw.kind==='vertices'){drawPlan();show('已画 '+draw.points.length+' 点，完成后点击「完成轮廓」。');return;}
 if(draw.kind==='point'){const t=draw.type;writeEntity(t,buildFields(t,{rect:{x:p[0],z:p[1]}}));return;}
 if(draw.points.length<2){drawPlan();show('选取矩形另一角。');return;}
 const t=draw.type,b=boxOf(draw.points);if(b.w<.1||b.d<.1){draw.points=[];drawPlan();throw Error('矩形过小，重新选择两角。');}
 writeEntity(t,buildFields(t,{rect:b}));
});
function setup3d(){
 if(renderer)return;
 renderer=createSceneRenderer(T,{antialias:true,preserveDrawingBuffer:true});
 renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
 renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
 world=new T.Scene();world.background=new T.Color(0xdce7ed);
 world.add(new T.HemisphereLight(0xf6fcff,0x95a8a7,1.9));
 const light=new T.DirectionalLight(0xfff2de,2.5);light.castShadow=true;light.position.set(-35,60,34);
 const sh=light.shadow.camera;Object.assign(sh,{left:-100,right:100,top:100,bottom:-100,far:230});
 light.shadow.mapSize.set(1536,1536);light.shadow.normalBias=.055;world.add(light);
 camera=new T.PerspectiveCamera(40,1,.2,1000);camera.position.set(50,45,72);
 $('render-view').replaceChildren(renderer.domElement);controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;
 renderer.setAnimationLoop(()=>{if(view==='3d'){controls.update();renderer.render(world,camera);}});
 window.addEventListener('resize',resize3d);
}
function resize3d(){
 const host=$('render-view'),w=Math.max(host.clientWidth,1),h=Math.max(host.clientHeight,1);
 camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);
}
function fit3d(){
 const b=new T.Box3().setFromObject(visual.root);if(modelRef)b.union(new T.Box3().setFromObject(modelRef));
 const center=b.isEmpty()?new T.Vector3():b.getCenter(new T.Vector3()),size=b.isEmpty()?new T.Vector3(52,6,36):b.getSize(new T.Vector3()),span=Math.max(38,size.length())*1.12;
 center.y=Math.max(center.y,1);
 camera.position.copy(center).add(new T.Vector3(span*.66,span*.63,span*.91));controls.target.copy(center);controls.update();
}
function update3d(){
 try{setup3d();}catch(e){$('render-view').textContent='3D 无法启动：'+e.message+'。场地平面、拓扑和接线仍可继续使用。';return;}
 if(floor){floor.removeFromParent();floor.geometry.dispose();floor.material.dispose();}
 const b=limits();floor=new T.Mesh(new T.BoxGeometry(b[2],.11,b[3]),new T.MeshStandardMaterial({color:0xe0e8e8}));floor.position.set(b[0]+b[2]/2,-.08,b[1]+b[3]/2);floor.receiveShadow=true;world.add(floor);
 visual?.dispose();visual=buildSiteVisual(T,scene,layout);world.add(visual.root);if(modelRef)world.add(modelRef);
 resize3d();if(!watchOne){fit3d();watchOne=true;}
}
function render(){
 if(view==='plan')drawPlan();
 else if(view==='3d')update3d();
 else $('diagram-view').innerHTML=buildSiteDiagram(scene,layout,view);
}
function refresh(){
 refreshEntity();
 const settingFields={'module-w':'moduleW','module-d':'moduleD','module-watt':'moduleWatt',aisle:'aisle','storage-w':'storageW','storage-d':'storageD','charger-w':'chargerW','charger-d':'chargerD'};
 for(const [input,key] of Object.entries(settingFields))$(input).value=scene.settings[key]??'';
 $('pcc-confirm').checked=scene.settings.pccConfirmed===true;
 const info=validateElectrical(scene,layout),nodes=[...scene.zones.filter(z=>z.kind==='pv'),...scene.devices];replaceOptions('link-from',nodes.map(x=>[x.id,x.name]));replaceOptions('link-to',nodes.map(x=>[x.id,x.name]));
 const a=layout.summary,fmt=v=>v===null||v===undefined?'待确认':Number(v).toLocaleString('zh-CN',{maximumFractionDigits:2});
 $('summary').replaceChildren(...[['当前版本',scene.revision],['面积估算容量（kW）',fmt(a.areaRecommendedKw)],['效果图容量（kW）',fmt(a.drawingKw)],['测算装机容量（只读）',fmt(a.installedKw)],['光伏组件（块）',fmt(a.moduleCount)],['储能／充电布置',fmt(a.storageCount)+' / '+fmt(a.chargerCount)]].flatMap(([k,v])=>[elem('dt',k),elem('dd',v)]));
 list('warnings',layout.warnings??[]);list('electrical',[...(info.errors??[]),...(info.pending??[]),...(info.warnings??[])]);
 $('remove-links').replaceChildren(...scene.links.map((x,index)=>{
  const b=elem('button','移除 '+(x.type==='dc'?'DC':'AC')+'：'+nodes.find(n=>n.id===x.from)?.name+' → '+nodes.find(n=>n.id===x.to)?.name);
  b.onclick=attempt(()=>edit(next=>next.links.splice(index,1)));return b;
 }));
 $('undo').disabled=history.length===0;render();
}
function download(filename,bytes,mime){
 const url=URL.createObjectURL(bytes instanceof Blob?bytes:new Blob([bytes],{type:mime})),a=elem('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
const json=(x)=>JSON.stringify(x,null,2);
const stem=()=>scene.id+'-r'+scene.revision;
async function blob(file,max=4e6){if(!file||file.size>max)throw Error('文件缺失或超过本地导入大小限制');return file;}
$('entity-type').onchange=()=>{refreshEntity();populate();};
$('entity-select').onchange=populate;
$('apply-entity').onclick=attempt(()=>{const t=type();writeEntity(t,buildFields(t));});
$('remove-entity').onclick=attempt(removeEntity);
$('draw-entity').onclick=()=>{const t=type();draw={kind:t==='device'?'point':'rect',type:t,points:[]};setView('plan');show(t==='device'?'点击平面图放置设备。':'请选择范围的两个对角点。');};
$('draw-outline').onclick=()=>{$('entity-type').value='building';refreshEntity();$('entity-select').value='';$('entity-kind').value='freeform';draw={kind:'vertices',type:'building',points:[]};setView('plan');show('依次点击轮廓顶点，最后点完成轮廓。');};
$('finish-outline').onclick=attempt(()=>{
 if(draw?.kind!=='vertices'||draw.points.length<3)throw Error('先画至少三个轮廓顶点');
 const b=boxOf(draw.points),outline=draw.points.map(p=>[p[0]-b.x,p[1]-b.z]);writeEntity('building',buildFields('building',{rect:b,outline}));
});
$('apply-settings').onclick=attempt(()=>edit(next=>{for(const [input,key] of Object.entries({'module-w':'moduleW','module-d':'moduleD','module-watt':'moduleWatt',aisle:'aisle','storage-w':'storageW','storage-d':'storageD','charger-w':'chargerW','charger-d':'chargerD'}))next.settings[key]=num(input);}));
$('manual-metric').onclick=attempt(()=>{edit(next=>{next.calibration={confirmed:true,source:'manual'};});show('按用户确认的手工尺寸计算草案。');});
$('sample').onclick=attempt(()=>{watchOne=false;store(createSite({sample:true}),{revise:false});show('已打开示例；不是实际工程。');});
$('blank').onclick=attempt(()=>{watchOne=false;store(createSite(),{revise:false});show('已新建空白场地；先绘制或导入参考。');});
$('undo').onclick=attempt(()=>{
 if(!history.length)return;
 const next=clone(history.at(-1));next.revision=Math.max(next.revision,scene.revision)+1;
 const {valid,result}=compute(next);history.pop();scene=valid;layout=result;preview=null;draw=null;
 $('preview').replaceChildren();$('commit-command').disabled=true;refresh();show('已撤销，当前修订 '+scene.revision);
});
$('save').onclick=()=>download(stem()+'.site.json',json(scene),'application/json');
$('site-file').onchange=attempt(async e=>{const f=await blob(e.target.files?.[0]);const next=JSON.parse(await f.text());watchOne=false;store(next,{revise:false});show('已打开本地方案。参考图和背景模型需另载。');e.target.value='';});
$('reference-image').onchange=attempt(async e=>{
 const f=await blob(e.target.files?.[0],32000000),meta=validateImageBuffer(await f.arrayBuffer(),{name:f.name});
 if(typeof createImageBitmap==='function'){
  const decoded=await createImageBitmap(f);try{
   if(decoded.width!==meta.width||decoded.height!==meta.height)throw Error('影像解码尺寸和文件声明不一致');
  }finally{decoded.close();}
 }else throw Error('当前浏览器无法安全解码参考图');
 const mapping=createImageReference({width:meta.width,height:meta.height,displayWidthM:80});
 if(image)URL.revokeObjectURL(image.url);
 image={meta,mapping,url:URL.createObjectURL(f)};candidates=null;replaceOptions('candidate-select',[]);$('accept-outline').disabled=true;
 $('point-a').value='0,0';$('point-b').value=Math.max(1,Math.floor(meta.width/2))+',0';
 $('reference-info').textContent=f.name+' '+meta.width+'×'+meta.height+' 像素 · 未标定参考图';setView('plan');show('图片已加载。需要量尺时，先标定比例。');e.target.value='';
});
$('pick-calib').onclick=attempt(()=>{if(!image)throw Error('先导入一张底图');draw={kind:'calibration',points:[]};setView('plan');show('点击图片上的 A 和 B。');});
$('calibrate').onclick=attempt(()=>{
 if(!image)throw Error('先导入一张底图');
 const meta=image.meta,a=vector('point-a'),b=vector('point-b');
 // The UI uses a clockwise plan bearing; Three +Y rotates toward -Z.
 const bearing=Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI;
 const mapping=createImageCalibration({width:meta.width,height:meta.height,pointA:a,pointB:b,distanceM:num('metric-distance'),yawDeg:bearing-num('metric-angle'),confirmed:true});
 const checked=['point-c','point-d','check-distance'].some(id=>$(id).value.trim());
 if(checked){
  const c=vector('point-c'),d=vector('point-d'),wanted=num('check-distance');
  if(wanted<=0||[c,d].some(p=>p[0]<0||p[0]>meta.width||p[1]<0||p[1]>meta.height))throw Error('请填写图内复核两点和正的实测距离');
  const delta=Math.abs(Math.hypot(d[0]-c[0],d[1]-c[1])*mapping.metresPerPixel-wanted)/wanted;
  if(delta>.05)throw Error('第二条实测线偏差超过试用阈值 5%；请检查影像形变或控制点。暂不采用。');
 }
 edit(next=>{next.calibration={confirmed:true,source:$('image-source').value};});
 image.mapping=mapping;if(candidates?.coordinateSpace==='pixels'){candidates=null;replaceOptions('candidate-select',[]);$('accept-outline').disabled=true;}drawPlan();
 $('reference-info').textContent='已采用用户确认的比例与方向；不代表现场测绘。';show('底图标定完成。请确认房屋和区域尺寸。');
});
$('candidate-file').onchange=attempt(async e=>{
 const f=await blob(e.target.files?.[0]);candidates=parseOutlineCandidates(await f.text(),{calibration:image?.mapping});
 replaceOptions('candidate-select',candidates.candidates.map(x=>[x.id,x.id+' · '+Math.round(x.confidence*100)+'%']));
 $('accept-outline').disabled=!candidates.candidates.length;setView('plan');show('已加载待核候选，尚未修改场地。');e.target.value='';
});
$('accept-outline').onclick=attempt(()=>{
 const a=candidates?.candidates.find(x=>x.id===$('candidate-select').value);if(!a)throw Error('请选择一个待核轮廓');
 $('entity-type').value='building';refreshEntity();$('entity-select').value='';$('entity-kind').value='freeform';$('entity-name').value='识别草稿 '+a.id;
 const b=boxOf(a.worldPolygon),outline=a.worldPolygon.map(p=>[p[0]-b.x,p[1]-b.z]);
 writeEntity('building',{...buildFields('building',{rect:b,outline}),provenance:'recognition-candidate',labelVerified:false});
 show('已作为草稿建筑加入；请实测或核对层高、轮廓和屋面。');
});
function disposeModel(ref){if(!ref)return;ref.removeFromParent();const seen=new Set();ref.traverse(o=>{
 for(const r of [o.geometry,...([o.material].flat().filter(Boolean))])if(r&&!seen.has(r)){seen.add(r);r.dispose();}
});}
function poseModel(){
 if(!modelRef)throw Error('先导入 GLB');
 const pose=normalizeModelPose({scale:num('glb-scale'),yawDeg:num('glb-yaw'),position:[num('glb-x'),0,num('glb-z')],confirmed:false});
 modelRef.scale.setScalar(pose.scale);modelRef.rotation.y=T.MathUtils.degToRad(pose.yawDeg);modelRef.position.set(...pose.position);
 watchOne=false;setView('3d');
}
$('reference-glb').onchange=attempt(async e=>{
 const f=await blob(e.target.files?.[0],65000000),buffer=await f.arrayBuffer();const meta=validateGLB(buffer,{name:f.name});
 if(meta.requiresLocalDecoder)throw Error('当前样机没有此压缩解码器，请导出自包含、未压缩的 GLB。');
 const loaded=await new GLTFLoader().parseAsync(buffer,'');disposeModel(modelRef);modelRef=loaded.scene;poseModel();
 show('已加载 GLB 背景；比例、位置和结构仍需核对。');e.target.value='';
});
$('pose-glb').onclick=attempt(poseModel);
$('add-link').onclick=attempt(()=>{
 const from=$('link-from').value,to=$('link-to').value,type=$('wire-type').value;
 if(!from||!to||from===to)throw Error('请选择不同端点');
 const next=clone(scene);next.links.push({from,to,type});
 const result=validateElectrical(next,layout);
 if(result.errors?.length)throw Error(result.errors.map(x=>x.message).join('；'));
 store(next);show('已登记连接，不代表现场接线。');
});
$('pcc-confirm').onchange=attempt(()=>{
 if($('pcc-confirm').checked&&!scene.devices.some(x=>x.kind==='pcc')){$('pcc-confirm').checked=false;throw Error('请先放置拟定接入点');}
 edit(next=>{next.settings.pccConfirmed=$('pcc-confirm').checked;});
});
function previewStructured(operations,explanation=''){
 const p=previewSiteOperations(scene,operations);
 if(!p?.scene)throw Error('没有可预览的变更');
 const next=compute(p.scene).result;
 preview=p;
 const details=elem('ul');details.replaceChildren(...(p.diff??[]).map(x=>elem('li',x)));
 $('preview').replaceChildren(elem('p','预计排布：'+next.summary.moduleCount+' 块；仅在明确确认后更新方案。'),details,elem('p',explanation||p.warning));
 $('commit-command').disabled=false;
 return {operations:clone(operations),changes:clone(p.changes??p.diff),layout:clone(next.summary)};
}
$('preview-command').onclick=attempt(()=>{
 $('commit-command').disabled=true;preview=null;
 const p=parseSiteCommand($('command').value,scene);
 if(p.unresolved||!p.operations?.length){$('preview').textContent=Array.isArray(p.unresolved)?p.unresolved.join('；'):p.unresolved||p.error||'当前无法确定操作，不修改场地。';return;}
 previewStructured(p.operations,p.explanation);
});
$('commit-command').onclick=attempt(()=>{
 if(!preview)throw Error('请先预览操作');
 const next=commitSitePreview(scene,preview);
 if(next.devices.some(d=>d.kind==='pcc'&&scene.devices.some(old=>old.id===d.id&&(old.x!==d.x||old.z!==d.z))))next.settings.pccConfirmed=false;
 store(next,{revise:false});show('已应用到场地方案；未写入正式测算。');
});
$('ask').onclick=attempt(()=>{
 const r=findKnowledge($('question').value),host=$('answer');host.replaceChildren(elem('p',r.message));
 for(const card of r.cards??[]){
  if(!validateKnowledgeCard(card))continue;
  const a=elem('a','查看对应场景');a.href=card.url;a.target='_blank';a.rel='noopener';
  const item=elem('article');item.append(elem('strong',card.title),elem('p',card.text),a);host.append(item);
 }
});
for(const b of document.querySelectorAll('[data-export]'))b.onclick=attempt(async()=>{
 const kind=b.dataset.export,name=stem();
 if(kind==='handoff'){download(name+'.handoff.json',json(buildHandoff(scene,layout)),'application/json');return;}
 if(kind==='topology'||kind==='wiring'){download(name+'-'+kind+'.svg',buildSiteDiagram(scene,layout,kind),'image/svg+xml');return;}
 if(kind==='glb'){
  const v=buildSiteVisual(T,scene,layout);
  try{const buffer=await new GLTFExporter().parseAsync(v.root,{binary:true,onlyVisible:true});download(name+'.glb',buffer,'model/gltf-binary');}
  finally{v.dispose();}
  return;
 }
 if(kind==='png'){
  setView('3d');if(!renderer)throw Error('当前环境无 WebGL，不能导出效果图');
  renderer.render(world,camera);
  renderer.domElement.toBlob(b=>b?download(name+'.png',b,'image/png'):show('效果图生成失败。'),'image/png');
 }
});
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>setView(b.dataset.view);
for(const [on,panel,hideText,showText] of [['toggle-left','left-panel','收起建场地 ▴','展开建场地 ▾'],['toggle-right','right-panel','收起编辑栏 ›','展开编辑栏 ‹']]){
 $(on).onclick=()=>{const p=$(panel);p.hidden=!p.hidden;$(on).textContent=p.hidden?showText:hideText;$(on).setAttribute('aria-expanded',String(!p.hidden));};
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&draw){draw=null;render();show('已退出绘制。');}});
window.yhcSiteWorkbench=Object.freeze({snapshot:()=>clone(scene),getHandoff:()=>buildHandoff(scene,layout),previewStructured});
refresh();show('已打开工商业光储充样板。可新建空白或继续编辑。');
