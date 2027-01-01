import {validGuides,validateCanvasDraft} from './site-canvas-draft.js';
import {inspectFallbackDesign,restoreFallbackMedia,guardFallbackDraft} from './site-cloud-transfer.js';
import {createSite,siteProductModel,serializeSite,validateSite,computeLayout,siteZoneOutline,siteBuildingFootprint,roofHeight,buildingRoof,buildingFromShape,environmentFromShape,environmentProfile,environmentTypes,makeBuildingProfile,updateBuildingProfile,makePvArray,roofItems,deviceSupport,deviceFootprint,deviceSize,pointInPolygon,planRectangle} from './site-workbench-core.js';
import {siteConflicts,pushOut,plotOf,shadedModules} from './site-checks.js';
import {SUN_DAYS,validDay,readCoordinates,outlineShape,toSite,fromSite} from './site-place.js';
import {shotWidth} from './site-survey.js';
import {makeProposal,transformSelection,boundaryWarnings,autoPlaceRoofPv,makeRoofItem,settleRoofItems,pvLayouts,pvLayout,roofAt} from './site-canvas-actions.js';
import {createShape,normalizeShape,shapeOutline,shapeHandles,editShape,zoneFromShape,shapeEdgeLength,scaleShapeToEdge,scaleShapeBy,constrainDrag,scaleShapeAxes,stretchShapeEdge,pullCorner,shapeYaw} from './site-canvas-shapes.js';
import {marqueeSelect} from './site-canvas-marquee.js';
import {moveRoofStairwell} from './site-building-profile.js';
import {BUILDING_STYLES} from './site-kit.js';
import {bindRenderGallery,replaceRenderGallery,validateRenderGallery} from './site-canvas-render-gallery.js?load=8';
import {bindReferencePanel,inspectReferenceAsset} from './site-canvas-reference-panel.js?load=2';
import {bindRailWidths} from './site-canvas-rails.js';
import {createViewport} from './site-canvas-viewport.js?load=6';
import {validateImageBuffer} from './site-workbench-import.js';
import {buildSiteDiagram,validateElectrical} from './site-workbench-exchange.js';
import {writeDraftAutomatically,readDraft,recentDrafts,storeReference,readReference,replaceReferences,renderGalleryImages,siteDesignId} from './site-canvas-storage.js?load=gallery';
import {GLTFExporter} from './vendor/exporters/GLTFExporter.js';

const $=id=>document.getElementById(id), all=sel=>[...document.querySelectorAll(sel)], copy=structuredClone;
const element=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const clamp=(n,min,max)=>Math.min(Math.max(n,min),max);
const presets={module550:[1.1,2.2,550],module650:[1.3,2.38,650]};
const names={flat:'平顶厂房',gable:'双坡厂房',shed:'单坡厂房',office:'多层办公楼',carport:'停车棚',pv:'光伏区',storage:'储能区',charger:'充电区',walkway:'走道区域',obstacle:'不铺区域',pcc:'并网位置',grid:'电网',inverter:'光伏逆变器',bus:'并网柜',pcs:'PCS','storage-device':'储能柜','charger-device':'充电桩',diesel:'柴油发电机组',auxiliary:'附加柜',charging:'充电设备',terminal:'液冷终端',wind:'风力发电机组'};
const sceneSun={id:'scene-sun',kind:'sun',name:'太阳与天气'};
const editorHost=document.querySelector('main');
const greenNames={grass:'草地',hedge:'绿篱',tree:'树木',road:'路面'};
const buildingNames={factory:'厂房',house:'住宅',office:'办公楼',carport:'停车棚'};
const styleNames=Object.fromEntries(Object.entries(BUILDING_STYLES).map(([key,[,name]])=>[key,name]));
const baseType={factory:'flat',house:'gable',office:'office',carport:'carport'};
const profileCategory=b=>b.profile?.category??({office:'office',carport:'carport'}[b.type]||'factory');
let referencePanel=null,visionPreview=null,renderGallery=null,referenceOpacity=1,stairSelection=null,stairDrag=null;
const isShapeTool=k=>['building','green'].includes(k)||zoneKinds.includes(k);
const zoneKinds=['pv','storage','charger','walkway','obstacle'], deviceKinds=['pcc','grid','inverter','bus','pcs','storage-device','charger-device','diesel','auxiliary','charging','terminal','wind'], cameraKinds=['angle','top','left','right'];
const viewNames={angle:'角度',top:'顶视',left:'左视',right:'右视'};
function newScene(){const blank=createSite();blank.id='site-'+(globalThis.crypto?.randomUUID?.()??(Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)));blank.settings.explicitDevicePlacement=true;return blank;}
const blank=newScene();
let scene=validateSite(blank), guides=[], made=false, history=[], selection=new Set(), mode='3d', camera='angle', tool=null, gesture=null, clickStart=null, draftScene=null,dimsBase=null, frame=null, seq=0;
let pvPreset=null,eraseModules=false,shaded=null,conflictCache=null,hostPlace=null,ruler=null,sunDay='12-22';
let pvTools=false,marquee=null,pointerMode='normal';
let shapeKind='box', drawingDrag=null, shapeDrag=null, draftGuides=null, edgePick=null;
let proposalWarnings=[], layoutCache=null, viewport=null, stage='building', dimsTimer=null, restoreToken=0, persisted=false;
const photos=new Map(), photoEpoch=new Map();
const orthographicViews=cameraKinds.slice(1);
const referenceOffsets=new Map();
let referenceEdit=null,referenceDrag=null,referenceRemoval=null;
const params=new URLSearchParams(globalThis.location?.search);
const embedded=params.get('host')==='1';
const oneClick=embedded&&params.get('current-view')==='1';
let scopeReady=!embedded,loadSequence=0,loadingDesign=false;
const state=()=>({scene:copy(scene),guides:copy(guides),made});
const saveBadge=t=>{$('autosave-state').textContent=t;};
const sun=()=>({time:Number($('sun-time').value),weather:$('weather').value,...(scene.place?{place:scene.place,day:sunDay}:{})});
const siteLat=()=>scene.place?.lat??hostPlace?.lat;
const freeSize=()=>$('free-size').checked;
const emitChange=(draftSaved=true)=>{if(embedded&&scopeReady)window.dispatchEvent(new CustomEvent('yhc-v62-change',{detail:{draftSaved}}));};
function updateRecents(){
 if(embedded)return;
 const items=recentDrafts(),el=$('recent-drafts'),opt=element('option','选择草稿');opt.value='';
 el.replaceChildren(opt,...items.map(o=>{const e=element('option',o.label+' · '+new Date(o.at).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}));e.value=o.id;return e;}));el.value=scene.id;
}
function canvasDraft(){
 const refs=Object.fromEntries(orthographicViews.map(view=>[view,{
  ...referencePlacement(view),visible:referenceField('visible',view).checked
 }]));
 return {schema:'yhc.site.canvas.v1',scene:serializeSite(scene),guides:copy(guides),made,at:Date.now(),camera,mode,stage,refs,referenceOpacity,presentation:{sun:$('sun-time').value,weather:$('weather').value,guides:$('guides-visible').checked,zones:$('zones-visible').checked,labels:$('view-labels').checked,links:$('links-visible').checked,display:2,...(freeSize()?{freeSize:true}:{}),...(scene.place?{day:sunDay}:{})}};
}
function autoSave(reason=''){
 if(!scopeReady)return;
 try{
  writeDraftAutomatically(canvasDraft(),undefined,{makeActive:!embedded});
  persisted=true;saveBadge('已自动保存'+(reason?' · '+reason:''));updateRecents();emitChange(true);
 }catch(e){saveBadge('没有保存');notice('暂时没有存下来，请不要关闭页面：'+(e.message||e),true);emitChange(false);}
}
function savePreference(){if(persisted)autoSave();}
const NEXT={building:'下一步：放光伏和设备',devices:'下一步：出效果图'};
/** Moving on accepts the drawn sizes: there is no separate step for it. */
function confirmDrawnSizes(){
 if(scene.calibration.confirmed||!scene.buildings.length&&!scene.zones.length)return;
 const next=copy(scene);next.calibration={confirmed:true,source:'用户确认手工米制尺寸（不代表现场测绘）'};commit(next);
}
/** Lays out what the drawn areas hold; connections only when the user placed a grid position. */
function layOutAreas(){
 if(!scene.zones.some(z=>['pv','storage','charger'].includes(z.kind)))return;
 if(scene.devices.filter(d=>d.kind==='pcc'&&!d.generated).length===1)try{
  const p=makeProposal(scene);commit(p.scene,{newMade:true,warnings:p.warnings});return;
 }catch(e){console.warn('Drawing without connections',e);}
 if(!made)commit(copy(scene),{newMade:true});
}
function nextStep(){
 cancelTool();if(dimsBase)commitDimensions();
 if(stage==='building'){
  if(!scene.buildings.length&&!scene.zones.length)throw Error('先画一栋建筑，再进入下一步。');
  selectStep('devices');notice('点「屋顶自动铺满光伏」，或选一种设备放到画面上。');return;
 }
 layOutAreas();select(null);selectStep('final');setCamera('angle');notice('转到满意的角度，再点「一键出效果图」。');
}
function selectStep(v,save=true){clearMarquee();if(save&&stage==='building'&&v!=='building')confirmDrawnSizes();if(v!=='building')finishReferenceAlignment();stage=['building','devices','final'].includes(v)?v:'building';eraseModules=false;
 enabled(all('[data-edit]'),'edit',stage);$('building-tools').hidden=stage!=='building';$('device-tools').hidden=stage!=='devices';$('final-tools').hidden=stage!=='final';$('real-references').hidden=$('coordinate-tools').hidden=stage!=='building';$('draw-rail').hidden=stage==='final';$('next-step').hidden=stage==='final';$('next-step').textContent=NEXT[stage]??'';
 selection=new Set([...selection].filter(id=>!locked(id)));edgePick=null;stairSelection=null;if(stage!=='building')visionPreview=null;
 if(save){refresh();savePreference();}
}
const notice=(t,error=false)=>{$('status').textContent=t;$('status').classList.toggle('error',error);};
function attempt(fn){return async(...a)=>{try{await fn(...a);}catch(e){notice(e.message||String(e),true);}};}

const enabled=(pick,key,value)=>pick.forEach(el=>el.setAttribute('aria-pressed',String(el.dataset[key]===value)));
const getObject=(id,s=scene)=>id===sceneSun.id?sceneSun:[...s.buildings,...s.zones,...s.devices,...(s.environment??[]),...guides].find(x=>x.id===id);
const locked=id=>{const o=getObject(id);return stage==='devices'&&!!o&&(!!o.type||!!greenNames[o.kind]||'a'in o);};
const buildEntries=(s=scene)=>[...s.buildings,...s.zones,...s.devices,...(s.environment??[]),...guides];
function invalidate(){layoutCache=null;}
function layoutFor(s){if(layoutCache?.scene===s&&layoutCache.made===made)return layoutCache.value;const full=computeLayout(s);const value=made?full:{...full,modules:[],placements:[],summary:{...full.summary,moduleCount:0,drawingKw:null}};layoutCache={scene:s,made,value};return value;}
function commit(next,{newGuides=guides,newMade=made,baseline=state(),message,warnings=[]}={}){
 const valid=validateSite({...next,revision:scene.revision+1});history.push(baseline);if(history.length>80)history.shift();
 visionPreview=null;shaded=null;scene=valid;guides=newGuides;made=newMade;draftScene=null;proposalWarnings=warnings;invalidate();
 selection=new Set([...selection].filter(id=>getObject(id)&&!locked(id)));if(message)notice(message);refresh();autoSave();
}
function discardOptions(){if(dimsBase){clearTimeout(dimsTimer);dimsTimer=null;draftScene=null;dimsBase=null;refresh();}}
function commitDimensions(){clearTimeout(dimsTimer);dimsTimer=null;if(!dimsBase)return;const base=dimsBase,next=draftScene;dimsBase=null;draftScene=null;if(next)commit(next,{baseline:base,message:'建筑尺寸已更新。'});}
function undo(){
 if(!history.length)return;shaded=null;visionPreview=null;cancelTool();const prev=history.pop();scene=validateSite({...prev.scene,revision:scene.revision+1});guides=prev.guides;made=prev.made;proposalWarnings=[];invalidate();
 selection=new Set([...selection].filter(id=>getObject(id)&&!locked(id)));notice('已撤销上一步。');refresh();autoSave();
}
function setMode(v){mode=v;$('diagram-controls').hidden=v==='3d';enabled(all('[data-mode]'),'mode',v);$('viewport').hidden=v!=='3d';$('diagram').hidden=v==='3d';$('canvas-annotations').hidden=v!=='3d';document.querySelector('.cameras').hidden=v!=='3d';if(v!=='3d')cancelTool();refresh();if(v==='3d')requestAnimationFrame(()=>viewport?.resize?.());}
function setCamera(v){if(!cameraKinds.includes(v))return;if(v!==camera)finishReferenceAlignment();clearMarquee();if(stairDrag)endStair(null,true);if(shapeDrag)endShapeEdit(null,true);if(v!=='top'&&pvAreaKind(tool?.kind))cancelTool();camera=v;if(tool?.points.length)tool.points=[];if(mode!=='3d')setMode('3d');viewport?.setView(v);enabled(all('[data-camera]'),'camera',v);updateDrawingButtons();scheduleDraw();}
function select(id,multi=false){
 if(id&&visionPreview){notice('请先在左侧确认或取消识别结果。');return;}
 if(id&&locked(id)){notice('这一步只放设备。要改建筑，请点「1 画场地」。');return;}
 if(id)finishReferenceAlignment();
 if(id===sceneSun.id){multi=false;if($('inspector-right').hidden)applyPanelState('right',false);}else if(multi)selection.delete(sceneSun.id);
 if(!multi&&(!id||edgePick?.id!==id)||multi)edgePick=null;
 if(dimsBase)commitDimensions();
 stairSelection=null;eraseModules=false;
 if(!id){selection.clear();}
 else if(!multi){selection=new Set([id]);}
 else if(selection.has(id))selection.delete(id);else selection.add(id);
 renderSide();scheduleDraw();
}
function emptyLabel(){return '先画一栋建筑，再点「下一步」。';}
function toObjectInfo(obj){
 if(obj===sceneSun)return '';
 if(!obj)return '';
 if('a'in obj)return viewNames[obj.view]+'参考线 · '+guideLength(obj).toFixed(2)+' m'+(obj.known?' · 已知 '+obj.known+' m':'');
 if(obj.visual){
  const m=obj.visual,[w,h,d]=m.sizeMm,part=m.part==='main'?' 主柜':m.part==='auxiliary'?' 附加柜':'';
  if(m.basis){
   const label=m.kind==='terminal'?' 终端':m.part==='main'?' 主机':'';
   const size=m.kind==='wind'?'叶轮直径 '+m.rotorMm/1000+' m，轮毂高约 '+m.hubMm/1000+' m':
     (m.basis==='lwh'?'':'约 ')+[d,w,h].join(' × ')+' mm';
   return m.productId+label+' · '+size;
  }
  return m.productId+part+' · '+[w,h,(m.approximateDepth?'约 ':'')+d].join(' × ')+' mm';
 }
 if(obj.type)return [obj.w,obj.d,obj.h].map(n=>n.toFixed(2)).join(' × ')+' m（长 × 宽 × 高）';
 if(obj.kind==='walkway'||obj.kind==='obstacle')return '铺光伏时会空出这里。';
 if(greenNames[obj.kind])return '';
 if(obj.kind==='pcc')return '设备从这里接入电网。';
 const links=scene.links.filter(e=>[e.from,e.to].includes(obj.id));return links.length?'连接到：'+links.map(l=>getObject(l.from===obj.id?l.to:l.from)?.name).filter(Boolean).join('、'):'';
}
function iconMark(kind){
 const span=element('span');span.className='shortcut-icon';span.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#sc-'+(['flat','gable','shed','office','carport'].includes(kind)?kind:'flat')+'"></use></svg>';return span;
}
function buildingLabels(){
 const totals=new Map(),seen=new Map();
 for(const b of scene.buildings)totals.set(b.name,(totals.get(b.name)||0)+1);
 return new Map(scene.buildings.map(b=>{const i=(seen.get(b.name)||0)+1;seen.set(b.name,i);return [b.id,totals.get(b.name)>1?b.name+' '+i:b.name];}));
}
function canDelete(){return !!stairSelection||[...selection].some(id=>id!==sceneSun.id&&getObject(id));}
function renderShortcuts(labels){
 const rail=$('building-shortcuts');
 const buttons=scene.buildings.map(b=>{
  const el=element('button');el.type='button';el.title=labels.get(b.id);el.setAttribute('aria-label',el.title);
  el.setAttribute('aria-pressed',String(selection.has(b.id)));el.disabled=locked(b.id);el.append(iconMark(b.type));
  el.onclick=e=>select(b.id,$('multi').checked||e?.ctrlKey||e?.metaKey);return el;
 });
 rail.replaceChildren(...buttons);
 $('select-sun').setAttribute('aria-pressed',String(selection.has(sceneSun.id)));
}
let inspecting=true; // the panel starts open in the page; the first drawing puts it away
function renderSide(){
 if(inspecting!==selection.size>0){inspecting=!inspecting;applyPanelState('right',!inspecting);}
 const profile=$('module-profile'),m=scene.settings.moduleVisual;
 const previous=profile.querySelector('option[value="catalog"]');
 if(m){
  const opt=previous||new Option('','catalog');opt.disabled=true;
  opt.textContent=m.productId+' · '+scene.settings.moduleWatt+' W';
  if(!previous)profile.append(opt);
  profile.value='catalog';$('module-custom').hidden=true;
 }else if(previous){
  previous.remove();profile.value='custom';$('module-custom').hidden=false;
 }

 const labels=buildingLabels();renderShortcuts(labels);
 const objs=buildEntries(), out=$('element-list'), ids=[...selection], obj=ids.length===1?getObject(ids[0]):null;
 out.replaceChildren(...objs.map(o=>{const b=element('button',labels.get(o.id)??o.name);b.type='button';b.setAttribute('aria-pressed',String(selection.has(o.id)));b.disabled=locked(o.id);b.onclick=e=>{select(o.id,$('multi').checked||e.ctrlKey||e.metaKey);};return b;}));
 if(!objs.length)out.append(element('small','暂未放置任何元素'));
 if(stairSelection&&!obj?.profile?.stairwell)stairSelection=null;
 $('object-info').textContent=stairSelection?'楼梯井已选中。顶视图或角度视图可直接拖动。':ids.length>1?'已选择 '+ids.length+' 项':toObjectInfo(obj);
 const isSun=obj===sceneSun;
 $('sun-inspector').hidden=!isSun;
 $('remove-right').disabled=!canDelete();
 $('object-edit').hidden=!ids.length||isSun;$('selected-title').textContent=stairSelection?'楼梯井':(obj&&labels.get(obj.id))??obj?.name??'已选 '+ids.length+' 项';$('building-dimensions').hidden=!obj?.type||!!stairSelection;
 $('guide-dimension').hidden=!(obj&&'a'in obj);if(obj&&'a'in obj&&document.activeElement!==$('guide-length'))$('guide-length').value=obj.known??'';
 renderBuildingProfile(obj?.type?obj:null);
 renderArrayInspector(obj?.kind==='pv'&&isArea(obj)?obj:null);
 renderPosition(obj);renderChecks(labels);renderSunPlace();
 renderEnvironmentInspector(obj&&greenNames[obj.kind]?obj:null);
 if(obj?.type)for(const el of all('[data-dim]'))if(document.activeElement!==el)el.value=Number(obj[el.dataset.dim].toFixed(2));
 for(const el of all('[data-transform]'))el.disabled=!!stairSelection||!ids.some(id=>scene.buildings.some(b=>b.id===id)||scene.zones.some(z=>z.id===id)||scene.devices.some(d=>d.id===id)||(scene.environment??[]).some(o=>o.id===id));
 $('undo').disabled=!history.length;
 const summary=layoutFor(scene).summary;
 const val=n=>n===null||n===undefined?'—':Number(n.toFixed(3))+' kW';
 $('readings').replaceChildren(...['光伏组件 '+summary.moduleCount+' 块','画面里的光伏容量 '+val(summary.drawingKw),'这个面积大约能装 '+val(summary.areaRecommendedKw)].map(x=>element('li',x)));
 const latest=made?layoutFor(scene).warnings:[], electrical=made?validateElectrical(scene,layoutFor(scene)).diagnostics??[]:[];
 $('warnings').replaceChildren(...[...new Set([...proposalWarnings,...latest,...boundaryWarnings(scene),...electrical.map(x=>x.message)])].filter(Boolean).map(x=>element('li',x)));
}
function centerOf(ids,s=scene){const list=[...ids].map(id=>getObject(id,s)).filter(o=>Number.isFinite(o?.x)&&Number.isFinite(o?.z));return list.length?[list.reduce((sum,o)=>sum+o.x,0)/list.length,list.reduce((sum,o)=>sum+o.z,0)/list.length]:null;}
// A point device and a fenced zone may both be called storage/charger.
const isArea=o=>o&&zoneKinds.includes(o.kind)&&scene.zones.some(zone=>zone.id===o.id);
const shapeOf=o=>o?.shape??(o?.a?{kind:'line',closed:false,points:[o.a,o.b]}:o?.type?{kind:'line',closed:true,points:siteBuildingFootprint(o)}:isArea(o)?{kind:'line',closed:true,points:siteZoneOutline(o,scene.buildings.find(b=>b.id===o.buildingId))}:null);
const guideLength=g=>{const points=shapeOutline(shapeOf(g));return points.slice(1).reduce((t,p,i)=>t+Math.hypot(p[0]-points[i][0],p[1]-points[i][1]),0);};
const handleNames={point:'拖动顶点',bend:'任意方向拖动弧线；点击可设边长',center:'拖动圆心',radius:'拖动圆的半径'};
function withEditedShape(input,id,shape){
 const next=copy(input);
 for(const [key,fn] of [['buildings',buildingFromShape],['zones',(z,v)=>{const out=zoneFromShape(z,v);if(out.array?.skips){out.array={...out.array};delete out.array.skips;}return out;}],['environment',environmentFromShape]]){
  const i=(next[key]??[]).findIndex(x=>x.id===id);
  if(i>=0){next[key][i]=fn(next[key][i],shape);return key==='buildings'?settleRoofItems(next):next;}
 }
 throw Error('当前对象不能调整轮廓。');
}
const xyDistance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function segmentDistance(p,a,b){
 const dx=b[0]-a[0],dz=b[1]-a[1], t=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(dx*dx+dz*dz||1),0,1);
 return xyDistance(p,[a[0]+t*dx,a[1]+t*dz]);
}
function edgePolylines(value){
 const shape=normalizeShape(value);
 if(shape.kind==='circle'){const pts=shapeOutline(shape);return [[...pts,pts[0]]];}
 return shape.bends.map((bend,i)=>shapeOutline({kind:'line',points:[shape.points[i],shape.points[(i+1)%shape.points.length]],bends:[bend],...(shape.shifts?{shifts:[shape.shifts[i]]}:{})}));
}
function closestEdge(e,selectedOnly=false){
 if(!e.screen||tool)return null;
 // Devices keep precedence. A boundary in top view can be selected over a roof.
 if(e.id&&scene.devices.some(d=>d.id===e.id))return null;
 let best=8, result=null;
 const items=buildEntries().filter(o=>!locked(o.id)&&(!selectedOnly||selection.has(o.id))).filter(o=>(o.view?o.view===camera&&$('guides-visible').checked:camera==='top'&&(!isArea(o)||$('zones-visible').checked))&&shapeOf(o));
 for(const obj of items.sort((a,b)=>Number(selection.has(b.id))-Number(selection.has(a.id)))){
  const shape=shapeOf(obj);
  try{for(const [index,points] of edgePolylines(shape).entries()){
   const projected=points.map(p=>viewport?.projectPoint(p));
   for(let j=1;j<projected.length;j++)if(projected[j-1]&&projected[j]){
    const dist=segmentDistance(e.screen,projected[j-1],projected[j]);
    if(dist<best){best=dist;result={id:obj.id,index};}
   }
  }}catch{}
 }
 return result;
}
function pickEdge(id,index){
 const o=getObject(id);if(!shapeOf(o))return;
 edgePick={id,index};scheduleDraw();
}
const edgeInput=()=> $('edge-meters');
function placeLengthControl(){
 const pane=$('inline-length'), o=edgePick&&getObject(edgePick.id);
 if(!o||tool||shapeDrag||mode!=='3d'||(o.view?o.view!==camera:camera!=='top')||!selection.has(o.id)){pane.hidden=true;return;}
 const shape=shapeOf(o), index=edgePick.index;
 const handles=shapeHandles(shape),h=handles.find(h=>h.index===index&&h.type===(shape.kind==='circle'?'radius':'bend'));
 const pos=h&&viewport?.projectPoint(h.point);if(!pos){pane.hidden=true;return;}
 pane.hidden=false;pane.style.left=pos[0]+'px';pane.style.top=(pos[1]+15)+'px';
 $('edge-measure-label').textContent=shape.kind==='circle'?'直径':shape.bends[index]?'沿弧长度':'边长';
 edgeInput().min=shape.kind==='circle'?'.20':'.01';$('edge-note').textContent=freeSize()&&shape.kind!=='circle'?'只改这条边':'其余边按比例一起变';
 if(document.activeElement!==edgeInput())edgeInput().value=String(Number(shapeEdgeLength(shape,index).toFixed(3)));
}
function applyEdgeLength(){
 const o=edgePick&&getObject(edgePick.id);if(!o)return;
 const meters=Number(edgeInput().value),minimum=shapeOf(o).kind==='circle'?.2:.01;if(!(meters>=minimum&&meters<=10000))throw Error('尺寸请输入 '+minimum+' 至 10000 米。');
 if(Math.abs(meters-shapeEdgeLength(shapeOf(o),edgePick.index))<.0005)return;
 const alone=freeSize(),shape=(alone?stretchShapeEdge:scaleShapeToEdge)(shapeOf(o),edgePick.index,meters);
 if(o.view){
  commit(scene,{newGuides:guides.map(g=>g.id===o.id?{...g,shape,a:shape.points[0],b:shape.points.at(-1),known:null}:g),message:'已按输入尺寸等比调整此线框。'});
 }else commit(withEditedShape(scene,o.id,shape),{message:alone?'已改这条边的长度。':'已按输入尺寸等比调整选中轮廓，未改变其他对象和建筑高度。'});
}
function moveShapeControls(entries,layer){
 for(const h of entries){
  const btn=[...layer.children].find(b=>b.dataset.handle===h.type&&Number(b.dataset.index)===h.index);
  const pos=viewport?.projectPoint(h.point);if(!btn)continue;
  btn.hidden=!pos;
  if(pos){btn.style.left=pos[0]+'px';btn.style.top=pos[1]+'px';}
 }
}
function placeShapeControls(){
 const layer=$('shape-handles');
 if(mode!=='3d'){layer.replaceChildren();return;}
 if(tool){
  const p=isShapeTool(tool.kind)&&shapeKind==='line'&&tool.points[0]&&viewport?.projectPoint(tool.points[0]);
  if(p){const marker=element('span');marker.className='shape-start'+(tool.points.length>=3?' ready':'');marker.style.left=p[0]+'px';marker.style.top=p[1]+'px';layer.replaceChildren(marker);}
  else layer.replaceChildren();
  return;
 }
 const id=!stairSelection&&selection.size===1?[...selection][0]:null;
 const o=(draftGuides??guides).find(g=>g.id===id)??getObject(id,draftScene??scene);
 const data=shapeOf(o);
 const active=o?.view?o.view===camera&&$('guides-visible').checked:camera==='top'&&(!isArea(o)||$('zones-visible').checked);
 if(!data||!active){layer.replaceChildren();return;}
 const entries=shapeHandles(data);
 if(shapeDrag){moveShapeControls(entries,layer);return;}
 layer.replaceChildren(...entries.map(h=>{
  const b=element('button');b.type='button';b.className='shape-handle';b.dataset.handle=h.type;b.dataset.index=String(h.index);
  const label=handleNames[h.type]+(['point','bend'].includes(h.type)?' '+(h.index+1):'')+' · Ctrl：仅 X 轴；Shift：仅 Y 轴';b.title=label;b.setAttribute('aria-label',label);
  b.onpointerdown=e=>{if(e.button!==0||!viewport)return;e.preventDefault();if(dimsBase)commitDimensions();
   const raw=viewport.pointerFromEvent(e,false);
   const point=o.view?raw.surfacePoint:raw.point;if(!point)return;
   shapeDrag={base:state(),id:o.id,isGuide:!!o.view,type:h.type,index:h.index,data,from:point,point:h.point,screen:raw.screen,last:null,valid:true};
   viewport.setEditing(true);try{b.setPointerCapture(e.pointerId);}catch{}
  };
  b.onpointermove=e=>{if(shapeDrag)stepShapeEdit(viewport.pointerFromEvent(e,false));};
  b.onpointerup=e=>{if(shapeDrag)endShapeEdit(viewport.pointerFromEvent(e,false));};
  b.onpointercancel=b.onlostpointercapture=()=>{if(shapeDrag)endShapeEdit(null,true);};
  return b;
 }));
 moveShapeControls(entries,layer);
}
function stepShapeEdit(raw){
 const g=shapeDrag,p=g?.isGuide?raw?.surfacePoint:raw?.point;
 if(!g||!p||!raw?.screen||Math.hypot(raw.screen[0]-g.screen[0],raw.screen[1]-g.screen[1])<2){
  if(g&&(g.last||!g.valid)){g.last=null;g.valid=true;draftScene=null;draftGuides=null;invalidate();scheduleDraw();}
  return;
 }
 const delta=constrainDrag(g.from,p,raw.originalEvent),to=g.type==='edge'?delta:[g.point[0]+delta[0],g.point[1]+delta[1]];
 try{
  const shape=g.type==='point'&&freeSize()&&!raw.originalEvent?.altKey?pullCorner(g.data,g.index,to):editShape(g.data,g.type,g.index,to);
  if(g.isGuide){
   const old=g.base.guides.find(x=>x.id===g.id), [a,...rest]=shape.points;
   draftGuides=g.base.guides.map(v=>v.id===g.id?{...old,shape,a,b:rest.at(-1)}:v);g.last={guides:draftGuides};
  }else{
   draftScene=validateSite(withEditedShape(g.base.scene,g.id,shape));g.last={scene:draftScene};
  }
  if(!g.valid)notice('正在调整形状，松开鼠标后自动保存。');
  g.valid=true;scheduleDraw();
 }catch(err){g.valid=false;notice(err.message,true);}
}
function endShapeEdit(raw,cancel=false){
 if(!shapeDrag)return;if(!cancel)stepShapeEdit(raw);
 const g=shapeDrag;shapeDrag=null;draftScene=null;draftGuides=null;invalidate();viewport?.setEditing(!!tool);
 if(!cancel&&g.last&&g.valid)commit(g.last.scene??scene,{newGuides:g.last.guides??guides,baseline:g.base,message:boundaryWarnings(g.last.scene??scene)[0]??'形状已更新，可撤销。'});
 else{if(!cancel&&g.valid&&['bend','edge'].includes(g.type)&&!g.last)pickEdge(g.id,g.index);else if(!cancel&&g.valid&&g.type==='radius'&&!g.last)pickEdge(g.id,0);if(!cancel&&!g.valid)notice('未保存：该形状无效，已恢复拖动前的边界。',true);scheduleDraw();}
}
function placeOverlays(){
 if(gesture)return;
 placeReferenceTools();
 placeShapeControls();placeLengthControl(); // Retain a captured HTML handle until pointer-up.
 const show=mode==='3d'&&!tool&&!shapeDrag&&!stairSelection&&['top','angle'].includes(camera), current=draftScene??scene;
 const pivot=show&&centerOf(selection,current), pos=pivot&&viewport?.projectWorld(...[pivot[0],.15,pivot[1]]);
 const handle=$('point-tools');handle.hidden=!pos;
 if(pos){handle.style.left=pos[0]+'px';handle.style.top=(pos[1]+13)+'px';}
 const labels=$('item-labels');labels.replaceChildren();
 if(mode!=='3d')return;
 if($('guides-visible').checked)for(const g of (draftGuides??guides).filter(g=>g.view===camera)){const p=viewport?.projectPoint([(g.a[0]+g.b[0])/2,(g.a[1]+g.b[1])/2]);if(!p)continue;const e=element('span',g.known?g.known+' m（已知）':guideLength(g).toFixed(2)+' m');e.className='item-label guide-label';e.style.left=p[0]+'px';e.style.top=p[1]+'px';labels.append(e);}
 const named=[...current.devices,...current.buildings,...(current.environment??[])].filter(d=>$('view-labels').checked||selection.has(d.id));
 for(const d of named.slice(0,65)){const p=viewport?.projectWorld(d.x,d.type?(d.base??0)+d.h:(deviceKinds.includes(d.kind)||d.kind==='storage'||d.kind==='charger'?deviceSupport(current,d)?.y??0:0)+1.2,d.z);if(!p)continue;const e=element('span',d.name);e.className='item-label';e.style.left=p[0]+'px';e.style.top=p[1]+'px';labels.append(e);}
}
function scheduleDraw(){
 if(frame!==null)return;
 frame=requestAnimationFrame(()=>{frame=null;try{
  if(mode!=='3d'){if(!scene.devices.length&&!made){$('diagram').textContent='还没有设备和连接。请回到 3D 圈区并出图。';return;}repaintDiagram(buildSiteDiagram(scene,layoutFor(scene),mode));return;}
  const current=visionPreview??draftScene??scene, raw=layoutFor(visionPreview||shapeDrag?scene:current);
  const display=current;
  const dirty=drawingPreview();
  viewport?.renderScene(display,raw,{stairSelected:stairSelection,selected:selection,showZones:$('zones-visible').checked&&stage!=='final',showLinks:$('links-visible').checked,tool:tool?.kind??null,guides:$('guides-visible').checked?(draftGuides??guides).map(g=>({...g,points:shapeOutline(shapeOf(g)),label:g.known?g.known+' m':guideLength(g).toFixed(2)+' m'})):[],marks:marks(current),draft:dirty,sun:sun(),layoutOnly:stage==='devices',aligningReference:!!referenceEdit});
  placeOverlays();
 }catch(e){notice(e.message,true);}});
}
function refresh(){renderSide();scheduleDraw();}
function repaintDiagram(svg){const container=$('diagram');container.innerHTML=svg;resizeDiagram();}
let diagramScale=1,pan=null;
function resizeDiagram(){const d=$('diagram'),svg=d.querySelector?.('svg');if(svg)svg.style.width=Math.round(Math.min(1200,Math.max(300,d.clientWidth-44))*diagramScale)+'px';}
function zoomDiagram(f){diagramScale=clamp(diagramScale*f,.45,4);resizeDiagram();}
function clearTransient(){
 clearMarquee(); if(shapeDrag)endShapeEdit(null,true);if(stairDrag)endStair(null,true);drawingDrag=null;
 if(gesture){gesture=null;draftScene=null;invalidate();}
 clickStart=null;
}
function updateDrawingButtons(){
 $('pv-area-tools').hidden=!pvTools;
 $('pv-tools-toggle').setAttribute('aria-expanded',String(pvTools));
 const line=!!(tool&&isShapeTool(tool.kind)&&shapeKind==='line');
 $('finish-zone').hidden=!line||!zoneKinds.includes(tool?.kind);$('finish-zone').disabled=(tool?.points.length??0)<3;
 $('finish-open').hidden=!line||!zoneKinds.includes(tool?.kind);$('finish-open').disabled=(tool?.points.length??0)<2;
 $('finish-open-green').hidden=!(line&&tool?.kind==='green');$('finish-open-green').disabled=(tool?.points.length??0)<2;
 enabled(all('[data-pointer]'),'pointer',tool?'':pointerMode);
 enabled(all('[data-shape]'),'shape',shapeKind);
 enabled(all('[data-building-template]'),'buildingTemplate',tool?.kind==='building'?$('building-shape').value:'');
 enabled(all('[data-green-template]'),'greenTemplate',tool?.kind==='green'?$('green-kind').value:'');
 enabled(all('[data-tool]'),'tool',tool?.kind??'');enabled(all('[data-roof-item]'),'roofItem',tool?.kind==='mount'?tool.item:'');enabled(all('[data-transform]'),'transform',tool?.kind??'');
}
function cancelTool(){finishReferenceAlignment();clearTransient();tool=null;edgePick=null;viewport?.setEditing(false);updateDrawingButtons();scheduleDraw();}
const pvAreaKind=k=>['pv','walkway','obstacle'].includes(k);
function startTool(kind,item){
 if(visionPreview){notice('请先在左侧确认或取消识别结果。');return;}
 discardOptions();cancelTool();
 if(!['move','rotate'].includes(kind))pointerMode='normal';
 if(pvAreaKind(kind)&&stage==='devices')pvTools=true;
 if(['move','rotate'].includes(kind)&&!centerOf(selection))return;
 if(kind==='mount'&&stage!=='building')selectStep('building');
 if(stage==='devices'&&['building','green'].includes(kind))return;
 const host=kind==='mount'&&selection.size===1?[...selection][0]:null;
 if((kind==='guide'&&camera==='angle')||(!['guide','move','rotate'].includes(kind)&&camera!=='top'))setCamera('top');
 if(['move','rotate'].includes(kind)&&!['top','angle'].includes(camera))setCamera('top');
 if(mode!=='3d')setMode('3d');
 tool={kind,points:[],last:null,...(item?{item,host}:{})};eraseModules=false;viewport?.setEditing(true);updateDrawingButtons();
 notice(kind==='guide'?'点两处标记参考线。':isShapeTool(kind)?
  (shapeKind==='box'?'按住拖到对角，松开即闭合；也可点两个对角。':shapeKind==='circle'?'从圆心拖到圆边，松开即完成。':'沿轮廓点选，最后一点双击闭合；也可点回起点。'+(kind==='green'?' 可选「沿线布置绿化」。':'')):
  kind==='move'||kind==='rotate'?'在画布拖动；右键或 Esc 退出。':kind==='mount'?(item==='steel'?'点一下建筑屋顶，棚架盖满整个屋顶；也可以拖出一块范围。':'点一下建筑屋顶放上去；也可以拖出大小。'):'在图上点选设备位置。');scheduleDraw();
}
const nextId=k=>{let id;do{id=k+'-'+(++seq);}while(getObject(id));return id;};
const onRoof=(point,b)=>roofHeight(b,...point)!==null;
function drawingPreview(){
 if(ruler?.points.length)return {view:camera,points:ruler.points.length>1?ruler.points:[ruler.points[0],ruler.last??ruler.points[0]],kind:'guide'};
 if(!tool)return null;
 if(tool.kind==='mount'){
  if(!tool.last)return null;
  try{const pts=siteBuildingFootprint(makeRoofItem(scene,tool.item,'preview',drawingDrag&&xyDistance(drawingDrag.a,tool.last)>.3?drawingDrag.a:tool.last,drawingDrag&&xyDistance(drawingDrag.a,tool.last)>.3?tool.last:undefined,tool.host));return {view:camera,points:[...pts,pts[0]],kind:tool.kind};}catch{return null;}
 }
 if(isShapeTool(tool.kind)&&shapeKind!=='line'){
  const anchor=drawingDrag?.a??tool.points[0];
  if(!anchor||!tool.last)return null;
  try{const pts=shapeOutline(createShape(shapeKind,anchor,tool.last));return {view:camera,points:[...pts,pts[0]],kind:tool.kind};}catch{return null;}
 }
 const pts=tool.last&&tool.points.length?[...tool.points,tool.last]:tool.points;
 return pts.length>1?{view:camera,points:pts,kind:tool.kind}:null;
}
function nearStart(screen){
 const anchor=tool?.points?.[0]&&viewport?.projectPoint(tool.points[0]);
 return !!anchor&&!!screen&&Math.hypot(anchor[0]-screen[0],anchor[1]-screen[1])<=12;
}
function addZone(shape){
 if(!tool||!isShapeTool(tool.kind)||pvAreaKind(tool.kind)&&camera!=='top')return;
 if(!shape){if(tool.points.length<3)return;shape={kind:'line',closed:true,points:tool.points};}
 const kind=tool.kind, points=shapeOutline(shape);
 if(kind==='building'||kind==='green'){
  const next=copy(scene),id=nextId(kind);
  if(kind==='building'){
   const choice=$('building-shape').value||'factory',style=BUILDING_STYLES[choice]?choice:undefined,category=style?BUILDING_STYLES[style][0]:choice,type=style==='warehouse'?'gable':baseType[category]??'flat';
   const [h,floors]={mall:[13,3],school:[14.4,4],apartment:[18,6],tower:[60,16],warehouse:[9,1],powerRoom:[4.2,1]}[style]??[category==='office'?9:category==='carport'?3.5:6];
   const yaw=shape.kind==='line'?shapeYaw(shape):0,initial=buildingFromShape({id,name:styleNames[style]??buildingNames[category]??'厂房',type,h,...(style==='warehouse'?{slope:6}:{}),yaw},shape);
   next.buildings.push(updateBuildingProfile(initial,{category,...(style?{style}:{}),...(floors?{floors,h}:{})}));
  }else{
   const green=$('green-kind').value||'grass';next.environment??=[];next.environment.push(environmentFromShape({id,name:greenNames[green],kind:green},shape));
  }
  validateSite(next);cancelTool();selection=new Set([id]);commit(next,{message:kind==='building'?'建筑已画好。右侧可以改长宽高，画完点「下一步」。':'已放好，还可以继续调整。'});return;
 }
 const roofs=scene.buildings.filter(b=>(!b.mount||b.mount.kind==='steel')&&points.every(p=>onRoof(p,b))).sort((a,b)=>Number(!!b.mount)-Number(!!a.mount)||roofHeight(b,...points[0])-roofHeight(a,...points[0]));
 const building=pvAreaKind(kind)? (roofs.find(b=>selection.has(b.id))??roofs[0]??null):null;
 const zone=zoneFromShape({id:nextId(kind),name:names[kind],kind,...(building?{buildingId:building.id}:{}),...(kind==='pv'?{array:pvPreset?pvLayout(pvPreset,{building,lat:siteLat()}):makePvArray()}: {})},shape);
 const next=copy(scene);next.zones.push(zone);validateSite(next);cancelTool();selection=new Set([zone.id]);commit(next,{newMade:kind==='pv'||made,message:'已画好，拖动四角可以改大小。'});
}
function keepOpen(){
 if(!tool||!isShapeTool(tool.kind)||shapeKind!=='line'||tool.points.length<2)return;
 if(tool.kind==='green'){addZone({kind:'line',closed:false,points:tool.points});return;}
 if(!zoneKinds.includes(tool.kind))return;
 const shape=normalizeShape({kind:'line',closed:false,points:tool.points}),id=nextId('guide');
 const guide={id,name:'参考线 '+seq,view:camera,a:shape.points[0],b:shape.points.at(-1),known:null,shape};
 cancelTool();selection=new Set([id]);commit(scene,{newGuides:[...guides,guide],message:'已保留为参考线，不参与设备排布。'});
}
function addRoofItem(from,to){
 const {item,host}=tool,next=copy(scene),id=nextId('roof');
 next.buildings.push(makeRoofItem(next,item,id,from,to,host));validateSite(next);
 cancelTool();selection=new Set([id]);
 commit(next,{message:item==='steel'?'棚架已搭好，右侧可以改高度，也可以直接在上面铺光伏。':'已放到屋顶上，铺光伏时会自动避开。'});
}
function addPoint(point,surface,screen){
 const kind=tool?.kind;if(!kind||pvAreaKind(kind)&&camera!=='top')return;
 if(kind==='mount'){if(point)addRoofItem(point);return;}
 const p=kind==='guide'?surface:point;if(!p||!Array.isArray(p)||p.some(x=>!Number.isFinite(x)))return;
 if(deviceKinds.includes(kind)){
  const model=tool.visual;
  const id=nextId(kind),next=copy(scene);
  const unique=['pcc','grid'].includes(kind)?next.devices.find(d=>d.kind===kind):null;
  if(unique){unique.x=p[0];unique.z=p[1];selection=new Set([unique.id]);}else{next.devices.push({id,name:model?model.productId:names[kind],kind:kind.replace(/-device$/,''),x:p[0],z:p[1],yaw:0,
   ...(model?{visual:model,productId:model.productId}:{})});selection=new Set([id]);}
  if(kind==='pcc')next.settings.pccConfirmed=false;
  const on=deviceSupport(next,next.devices.find(d=>selection.has(d.id)));
  cancelTool();commit(next,{message:'已放置 '+(model?model.productId:names[kind])+(on?'，在「'+on.building.name+'」的屋顶上。':'。')});return;
 }
 if(isShapeTool(kind)){
  if(shapeKind!=='line'&&tool.points.length){addZone(createShape(shapeKind,tool.points[0],p));return;}
  if(shapeKind==='line'&&tool.points.length>=3&&nearStart(screen)){addZone();return;}
 }
 if(tool.points.length>=64)throw Error('范围最多 64 个点，请闭合当前区域。');
 const prev=tool.points.at(-1);if(prev&&Math.hypot(p[0]-prev[0],p[1]-prev[1])<.02)return;
 tool.points.push([...p]);
 if(kind==='guide'&&tool.points.length===2){
  const id=nextId('guide'),guide={id,name:'参考线 '+seq,view:camera,a:tool.points[0],b:tool.points[1],known:null};
  cancelTool();selection=new Set([id]);commit(scene,{newGuides:[...guides,guide],message:'参考线已绘制。可录入已知尺寸以便对照。'});return;
 }
 updateDrawingButtons();scheduleDraw();
}
function startGesture(kind,e){
 if(mode!=='3d'||!['top','angle'].includes(camera))return;
 const pivot=centerOf(selection);if(!pivot||!e.point)return;
 gesture={kind,screen:e.screen,point:e.point,pivot,base:state(),moved:false,last:null};viewport?.setEditing(true);scheduleDraw();
}
function stepGesture(e){if(!gesture||!e?.point||!e?.screen)return;
 const g=gesture,px=e.screen[0]-g.screen[0],py=e.screen[1]-g.screen[1];if(!g.moved&&Math.hypot(px,py)<3)return;
 g.moved=true;
 const angleOf=p=>Math.atan2(p[1]-g.pivot[1],p[0]-g.pivot[0]);
 const angle=g.kind==='rotate'?(camera==='top'&&Math.hypot(g.point[0]-g.pivot[0],g.point[1]-g.pivot[1])>.1?-180/Math.PI*(angleOf(e.point)-angleOf(g.point)):-px*.65):0;
 const [dx,dz]=g.kind==='move'?constrainDrag(g.point,e.point,e.originalEvent):[0,0];
 const change={dx,dz,angle,pivot:g.pivot};
 try{g.last=transformSelection(g.base.scene,[...selection],change);draftScene=g.last;invalidate();scheduleDraw();}catch(err){notice(err.message,true);}
}
function endGesture(e,cancel=false){
 if(!gesture)return; if(!cancel)stepGesture(e);const g=gesture;gesture=null;draftScene=null;invalidate();viewport?.setEditing(!!tool);
 if(!cancel&&g.moved&&g.last)commit(g.last,{baseline:g.base,message:g.kind==='move'?'已移动。可撤销。':'已旋转。可撤销。'});else scheduleDraw();
}
function hitGuide(screen){
 if(!screen||!$('guides-visible').checked)return null;
 for(const g of [...guides].reverse()){
  if(g.view!==camera)continue;
  const poly=shapeOutline(shapeOf(g)).map(p=>viewport?.projectPoint(p));
  if(poly.some((b,i)=>{
   const a=poly[i-1];if(!a||!b)return false;
   const dx=b[0]-a[0],dy=b[1]-a[1],t=clamp(((screen[0]-a[0])*dx+(screen[1]-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
   return Math.hypot(screen[0]-a[0]-t*dx,screen[1]-a[1]-t*dy)<=7;
  }))return g;
 }
 return null;
}
function hitZone(e){
 if(camera!=='top'||!$('zones-visible').checked||!e.point)return null;
 const [x,z]=e.point;
 for(const zone of [...scene.zones].reverse()){
  // Keep real equipment selectable. For a roof footprint, the drawn region wins only on that roof.
  if(e.id&&(stage==='building'||e.id!==zone.buildingId))continue;
  const b=scene.buildings.find(b=>b.id===zone.buildingId),poly=siteZoneOutline(zone,b);
  if(x<Math.min(...poly.map(p=>p[0]))||x>Math.max(...poly.map(p=>p[0]))||
   z<Math.min(...poly.map(p=>p[1]))||z>Math.max(...poly.map(p=>p[1])))continue;
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
   const [ax,az]=poly[i],[bx,bz]=poly[j];
   if((az>z)!==(bz>z)&&x<(bx-ax)*(z-az)/(bz-az)+ax)inside=!inside;
  }
  if(inside)return zone;
 }
 return null;
}
function startEdge(hit,e){
 const o=getObject(hit.id),from=o?.view?e.surfacePoint:e.point;
 if(!from||!e.screen||!shapeOf(o))return false;
 if(dimsBase)commitDimensions();
 shapeDrag={base:state(),id:o.id,isGuide:!!o.view,type:'edge',index:hit.index,data:shapeOf(o),from,point:from,screen:e.screen,last:null,valid:true};
 viewport?.setEditing(true);return true;
}
function selectStair(id){
 if(!scene.buildings.some(b=>b.id===id&&b.profile?.stairwell)||locked(id))return;
 stairSelection=id;edgePick=null;renderSide();scheduleDraw();
}
function startStair(e){
 if(!e.point||!e.screen)return false;
 if(dimsBase)commitDimensions();
 selectStair(e.stairId);if(stairSelection!==e.stairId)return false;
 stairDrag={id:e.stairId,from:e.point,screen:e.screen,base:state(),last:null,valid:true};
 viewport?.setEditing(true);return true;
}
function stepStair(e){
 const g=stairDrag;if(!g||!e?.point||!e.screen)return;
 if(xyDistance(e.screen,g.screen)<3){g.last=null;g.valid=true;draftScene=null;scheduleDraw();return;}
 try{
  const next=copy(g.base.scene),i=next.buildings.findIndex(b=>b.id===g.id),b=next.buildings[i];
  const sw=moveRoofStairwell(b,constrainDrag(g.from,e.point,e.originalEvent));
  next.buildings[i]=updateBuildingProfile(b,{stairwell:sw});g.last=draftScene=validateSite(next);g.valid=true;scheduleDraw();
 }catch(err){g.valid=false;notice(err.message,true);}
}
function endStair(e,cancel=false){
 if(!stairDrag)return;if(!cancel)stepStair(e);
 const g=stairDrag;stairDrag=null;draftScene=null;invalidate();viewport?.setEditing(!!tool);
 if(!cancel&&g.valid&&g.last)commit(g.last,{baseline:g.base,message:'已移动楼梯井，建筑位置未变。'});
 else {if(!cancel&&!g.valid)notice('未保存：楼梯井须完整位于屋面，已恢复原位。',true);scheduleDraw();}
}
function screenShapes(){
 const layers=layoutFor(scene), placements=new Map(layers.placements.map(p=>[p.id,p]));
 const list=[];
 const projected=(poly,level)=>poly.map(([x,z])=>viewport?.projectWorld(x,typeof level==='function'?level(x,z):level,z));
 const solid=(poly,low,high)=>{
  const lo=projected(poly,low),hi=projected(poly,high);
  return [lo,hi,...lo.map((p,i)=>{const j=(i+1)%lo.length;return [p,lo[j],hi[j],hi[i]];})];
 };
 const rect=(x,z,w,d,yaw=0)=>{
  const t=yaw*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
  return [[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]].map(([u,v])=>[x+u*c+v*s,z-u*s+v*c]);
 };
 for(const o of buildEntries()){
  if(locked(o.id)||'a'in o)continue;
  let polys;
  if(o.type){
   const shell=siteBuildingFootprint(o);
   polys=solid(shell,o.base??0,(x,z)=>(roofHeight(o,x,z)??(o.base??0)+o.h)+(o.profile?.parapet ? .5 : 0));
   const sw=o.profile?.stairwell;
   if(sw){
    const r=(o.yaw??0)*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
    const sx=o.x+sw.x*c+sw.z*s,sz=o.z-sw.x*s+sw.z*c;
    const y=roofHeight(o,sx,sz)??o.h;
    polys.push(...solid(rect(sx,sz,sw.w,sw.d,o.yaw),y,y+sw.h+.28));
   }
  }else if(isArea(o)){
   if(!$('zones-visible').checked)continue;
   const b=scene.buildings.find(x=>o.buildingId===x.id);
   polys=[projected(siteZoneOutline(o,b),(x,z)=>(b?(roofHeight(b,x,z)??b.h):0)+.13)];
  }else if(greenNames[o.kind]){
   let poly=shapeOutline(o.shape);
   const appearance=environmentProfile(o.kind,o.profile),height=appearance.height+.11;
   if(o.shape.kind==='line'&&!o.shape.closed){
    const pad=appearance.width/2;
    polys=poly.slice(1).flatMap((p,i)=>{
     const a=poly[i],len=xyDistance(a,p);if(len<.01)return [];
     const nx=-(p[1]-a[1])*pad/len,nz=(p[0]-a[0])*pad/len;
     return solid([[a[0]+nx,a[1]+nz],[p[0]+nx,p[1]+nz],[p[0]-nx,p[1]-nz],[a[0]-nx,a[1]-nz]],0,height);
    });
   }else polys=solid(poly,0,height);
  }else if(deviceKinds.includes(o.kind)||['storage','charger'].includes(o.kind)){
   const d=placements.get(o.id)??o;
   const [w,h,depth]=deviceSize(o),y=d.y??deviceSupport(scene,o)?.y??0;
   polys=solid(rect(o.x,o.z,d.w??w,d.d??depth,o.yaw),y,y+h);
  }
  if(polys?.length)list.push({id:o.id,polygons:polys});
 }
 return list;
}
function clearMarquee(){
 if(!marquee)return;marquee=null;
 $('selection-marquee').hidden=true;viewport?.setEditing(!!tool);
}
function updateMarquee(screen){
 if(!marquee||!screen)return;const a=marquee.start,b=screen;
 const layer=$('selection-marquee');if(xyDistance(a,b)<5){layer.hidden=true;return;}
 layer.hidden=false;layer.dataset.crossing=String(b[0]<a[0]);
 Object.assign(layer.style,{left:Math.min(a[0],b[0])+'px',top:Math.min(a[1],b[1])+'px',width:Math.abs(a[0]-b[0])+'px',height:Math.abs(a[1]-b[1])+'px'});
}
function finishMarquee(e){
 if(!marquee)return false;
 const g=marquee;clearMarquee();
 if(!e.screen||xyDistance(g.start,e.screen)<5)return false;
 if(dimsBase)commitDimensions();
 const ids=marqueeSelect(g.start,e.screen,screenShapes());
 const holding=g.additive;
 selection=new Set([...(holding?[...selection].filter(id=>id!==sceneSun.id):[]),...ids]);
 stairSelection=null;edgePick=null;clickStart=null;refresh();
 notice(ids.length?'已框选 '+ids.length+' 项，可一起移动或旋转。':'框内没有符合条件的对象。');return true;
}
function pointer(e){
 try{
  const original=e.originalEvent??{};
  if(referenceEdit){referencePointer(e);return;}
  if(visionPreview){if(e.phase==='context')notice('请先在左侧确认或取消识别结果。');return;}
  if(e.phase==='context'){cancelTool();select(null);notice('已取消选择。');return;}
  if(e.phase==='double'&&tool&&isShapeTool(tool.kind)&&shapeKind==='line'){if(tool.points.length>=3)addZone();return;}
  if(e.phase==='cancel'){clearMarquee();if(stairDrag)endStair(e,true);if(shapeDrag)endShapeEdit(e,true);endGesture(e,true);drawingDrag=null;clickStart=null;scheduleDraw();return;}
  if(e.phase==='down'&&(original.button??0)===0){
   if(!tool&&original.altKey)return;
   clickStart=e.screen;
   const explicitBox=!tool&&pointerMode==='marquee';
   // Normal mode preserves the selected geometry handles. A Ctrl gesture
   // started on a selected object moves on X; only an unhandled Ctrl press
   // goes to temporary box selection. Route is fixed at pointer-down.
   if(!tool&&!explicitBox&&!$('multi').checked&&!original.metaKey&&selection.size===1){
    if(e.stairId&&selection.has(e.stairId)&&startStair(e))return;
    const hit=!stairSelection&&closestEdge(e,true);if(hit&&selection.has(hit.id)&&startEdge(hit,e))return;
   }
   if(!tool&&!explicitBox&&original.ctrlKey&&e.point&&
      ((e.id&&selection.has(e.id))||selection.has(hitZone(e)?.id))){
    startGesture('move',e);if(gesture)return;
   }
   if(!tool&&(explicitBox||original.ctrlKey)&&e.screen){
    marquee={start:e.screen,additive:$('multi').checked||original.metaKey||(explicitBox&&original.ctrlKey)};
    viewport?.setEditing(true);return;
   }
   if(['move','rotate'].includes(tool?.kind))startGesture(tool.kind,e);
   else if(tool&&(isShapeTool(tool.kind)||tool.kind==='mount')&&!tool.points.length&&e.point)drawingDrag={a:e.point,screen:e.screen};
   return;
  }
  if(e.phase==='move'){
   if(marquee){updateMarquee(e.screen);return;}
   if(stairDrag){stepStair(e);return;}if(shapeDrag&&shapeDrag.type==='edge'){stepShapeEdit(e);return;}if(gesture){stepGesture(e);return;}
   if(tool){const p=tool.kind==='guide'?e.surfacePoint:e.point;tool.last=isShapeTool(tool.kind)&&shapeKind==='line'&&tool.points.length>=3&&nearStart(e.screen)?tool.points[0]:p;scheduleDraw();}
   else if(viewport?.canvas){const near=pointerMode==='normal'&&selection.size===1&&!stairSelection&&!$('multi').checked&&closestEdge(e,true);const hint=near?'拖动边线；Ctrl 仅沿 X 轴，Shift 仅沿 Y 轴。点击可输入尺寸。':pointerMode==='marquee'?'左拖框选；滚轮缩放。':'点击选物，左拖转视角（正投影视图为平移）。';if(viewport.canvas.title!==hint)viewport.canvas.title=hint;}
   return;
  }
  if(e.phase!=='up')return;
  if(finishMarquee(e))return;
  if(stairDrag){endStair(e);clickStart=null;return;}
  if(shapeDrag?.type==='edge'){endShapeEdit(e);clickStart=null;return;}
  if(gesture){endGesture(e);clickStart=null;return;}
  const drag=drawingDrag;drawingDrag=null;
  if(drag&&tool&&e.point&&e.screen&&Math.hypot(e.screen[0]-drag.screen[0],e.screen[1]-drag.screen[1])>=5){
   clickStart=null;
   if(tool.kind==='mount'){addRoofItem(drag.a,e.point);return;}
   if(shapeKind==='line'){if(Math.hypot(e.point[0]-drag.a[0],e.point[1]-drag.a[1])>=.02){tool.points=[drag.a,e.point];tool.last=e.point;updateDrawingButtons();scheduleDraw();}}
   else addZone(createShape(shapeKind,drag.a,e.point));
   return;
  }
  if(!clickStart||!e.screen||Math.hypot(e.screen[0]-clickStart[0],e.screen[1]-clickStart[1])>6){clickStart=null;return;}
  clickStart=null;
  if(tool){addPoint(e.point,e.surfacePoint,e.screen);return;}
  if(eraseModules&&e.moduleId&&removeModule(e.moduleId))return;
  if(e.stairId&&selection.size===1&&selection.has(e.stairId)&&!$('multi').checked){selectStair(e.stairId);return;}
  if(e.id===sceneSun.id){select(sceneSun.id);return;}
  const multi=$('multi').checked||original.ctrlKey||original.metaKey;
  if(!multi&&['top','left','right'].includes(camera)){
   const hit=closestEdge(e);
   if(hit){select(hit.id);pickEdge(hit.id,hit.index);return;}
  }
  const id=hitZone(e)?.id??(e.id&&getObject(e.id)&&!locked(e.id)?e.id:hitGuide(e.screen)?.id);
  if(id)select(id,multi);
  else if(!$('multi').checked&&!original.ctrlKey&&!original.metaKey)select(null);
 }catch(err){notice(err.message,true);scheduleDraw();}
}
function bindHandle(el,kind){
 el.onpointerdown=e=>{e.preventDefault();if(e.button!==0||!viewport)return;const raw=viewport.pointerFromEvent(e);startGesture(kind,raw);if(gesture)el.setPointerCapture(e.pointerId);};
 el.onpointermove=e=>{if(gesture)stepGesture(viewport.pointerFromEvent(e));};
 el.onpointerup=e=>{if(gesture)endGesture(viewport.pointerFromEvent(e));};
 el.onpointercancel=()=>endGesture(null,true);
 el.onlostpointercapture=()=>endGesture(null,true);
}
const referenceField=(name,view)=>document.querySelector('[data-'+name+'="'+view+'"]');
const referenceAngle=value=>((value%360)+360)%360;
const referenceHints={
 move:'拖动参考图，与建筑位置对齐。',
 scale:'向右拖动放大，向左拖动缩小。图片保持原比例。',
 rotate:'围绕图片中心拖动，调整参考图方向。'
};
function referencePlacement(view){
 const w=referenceField('imgwidth',view).valueAsNumber;
 return {width:w>=.1&&w<=10000?w:60,...(referenceOffsets.get(view)??{x:0,y:0,rotationDeg:0})};
}
function placeReferenceTools(){
 const tools=$('reference-canvas-tools'),view=referenceEdit?.view;
 const placement=view===camera&&mode==='3d'&&photos.has(view)&&referenceField('visible',view).checked
  ?referenceDrag?.current??referencePlacement(view):null;
 const pos=placement&&viewport?.projectPoint([placement.x,placement.y]);
 tools.hidden=!pos;
 if(pos){tools.style.left=pos[0]+'px';tools.style.top=pos[1]+'px';}
}
function updateReferenceFields({width,rotationDeg}){
 $('reference-alignment-width').value=Number(width.toFixed(3));
 $('reference-alignment-angle').value=Number(rotationDeg.toFixed(2));
}
function saveReferencePlacement(view,{width,x,y,rotationDeg}){
 referenceField('imgwidth',view).value=width;
 referenceOffsets.set(view,{x,y,rotationDeg});
 updateReferenceFields({width,rotationDeg});
 applyPhoto(view);
 autoSave();
}
function stopRuler(){ruler=null;$('reference-canvas-tools').classList.remove('measuring');$('reference-ruler-fields').hidden=true;$('reference-ruler').setAttribute('aria-pressed','false');scheduleDraw();}
$('reference-ruler').onclick=()=>{
 if(!referenceEdit||referenceDrag)return;if(ruler){stopRuler();return;}
 ruler={points:[],last:null};$('reference-canvas-tools').classList.add('measuring');$('reference-ruler-length').value='';$('reference-ruler-fields').hidden=false;$('reference-ruler').setAttribute('aria-pressed','true');
 $('reference-ruler-hint').textContent='在图上点一段知道长度的东西的两头，比如一面墙、一条路宽。';
};
$('reference-ruler-length').onchange=attempt(()=>{
 if(!referenceEdit||ruler?.points.length!==2)throw Error('请先在图上点两个点。');
 const metres=$('reference-ruler-length').valueAsNumber,[a,b]=ruler.points,now=xyDistance(a,b);
 if(!(metres>0)||now<.001)throw Error('请填这两点之间的实际长度。');
 const {view}=referenceEdit,p=referencePlacement(view),k=metres/now;
 if(p.width*k<.1||p.width*k>10000)throw Error('算出来的图片大小不合理，请检查长度。');
 stopRuler();saveReferencePlacement(view,{...p,width:Number((p.width*k).toFixed(3)),x:a[0]+(p.x-a[0])*k,y:a[1]+(p.y-a[1])*k});
 viewport?.fit();notice('图片已按实际尺寸放好，照着描建筑就行。');
});
function setReferenceTool(toolName){ if(ruler)stopRuler();
 referenceEdit.tool=toolName;
 enabled(all('[data-reference-tool]'),'referenceTool',toolName);
 $('reference-alignment-hint').textContent=referenceHints[toolName];
}
function startReferenceAlignment(view){
 if(visionPreview){notice('请先在左侧确认或取消识别结果。');return;}
 cancelTool();select(null);setCamera(view);
 const visibility=referenceField('visible',view);visibility.checked=true;
 if(!photos.has(view)){savePreference();return;}
 referenceEdit={view,tool:'move'};
 const panel=$('reference-alignment');
 panel.hidden=false;panel.dataset.view=view;
 $('reference-alignment-title').textContent=viewNames[view]+'参考图对齐';
 enabled(all('#reference-panel-host button[data-view="top"],#reference-panel-host button[data-view="left"],#reference-panel-host button[data-view="right"]'),'view',view);
 setReferenceTool('move');updateReferenceFields(referencePlacement(view));
 if(referenceOpacity===0)viewport?.setReferenceOpacity(1);
 viewport?.setEditing(true);applyPhoto(view);scheduleDraw();savePreference();
}
function finishReferenceAlignment(){
 if(!referenceEdit)return;
 const {view}=referenceEdit;if(ruler)stopRuler();referenceEdit=null;referenceDrag=null;
 const panel=$('reference-alignment');panel.hidden=true;delete panel.dataset.view;
 document.querySelector('#reference-panel-host button[data-view="'+view+'"]')?.setAttribute('aria-pressed','false');
 viewport?.setReferenceOpacity(referenceOpacity);applyPhoto(view);
 viewport?.setEditing(false);scheduleDraw();
}
function referencePointer({phase,surfacePoint,originalEvent}){
 const {view,tool:toolName}=referenceEdit;
 if(ruler&&phase!=='context'){
  if(surfacePoint&&phase==='move'&&ruler.points.length===1){ruler.last=surfacePoint;scheduleDraw();}
  if(surfacePoint&&phase==='up'&&ruler.points.length<2){ruler.points.push(surfacePoint);if(ruler.points.length===2){$('reference-ruler-length').focus();$('reference-ruler-hint').textContent='现在填这两点之间的实际长度。';}scheduleDraw();}
  return;
 }
 if(phase==='context'){finishReferenceAlignment();return;}
 if(phase==='down'&&originalEvent.button===0&&surfacePoint&&!referenceDrag){
  const base=referencePlacement(view);
  referenceDrag={from:surfacePoint,base,current:base,id:originalEvent.pointerId};
  return;
 }
 const drag=referenceDrag;
 if(!drag||drag.id!==originalEvent.pointerId)return;
 if(phase==='cancel'){
  referenceDrag=null;applyPhoto(view);updateReferenceFields(drag.base);
  return;
 }
 if(!['move','up'].includes(phase))return;
 if(surfacePoint){
  const {base,from}=drag,dx=surfacePoint[0]-from[0],dy=surfacePoint[1]-from[1];
  const next={...base};
  if(toolName==='move'){
   next.x=clamp(base.x+dx,-100000,100000);
   next.y=clamp(base.y+dy,-100000,100000);
  }else if(toolName==='scale'){
   next.width=clamp(base.width+2*dx,.1,10000);
  }else{
   const angle=([x,y])=>Math.atan2((y-base.y)*(view==='top'?1:-1),x-base.x);
   if([from,surfacePoint].every(([x,y])=>Math.hypot(x-base.x,y-base.y)>.001)){
    next.rotationDeg=referenceAngle(base.rotationDeg+(angle(surfacePoint)-angle(from))*180/Math.PI);
   }
  }
  drag.current=next;
 }
 if(phase==='up'){
  referenceDrag=null;
  saveReferencePlacement(view,drag.current);
 }else{
  applyPhoto(view);updateReferenceFields(drag.current);
 }
}
for(const control of all('[data-reference-tool]'))control.onclick=()=>{if(referenceEdit&&!referenceDrag)setReferenceTool(control.dataset.referenceTool);};
for(const control of all('#reference-canvas-tools button')){
 const forward=(phase,event)=>referencePointer({phase,...viewport.pointerFromEvent(event,false)});
 control.onpointerdown=e=>{
  if(!referenceEdit||referenceDrag||!viewport||e.button!==0)return;
  e.preventDefault();
  setReferenceTool(control.dataset.referenceTool);
  forward('down',e);
  if(referenceDrag)try{control.setPointerCapture(e.pointerId);}catch{}
 };
 for(const [event,phase] of [['pointermove','move'],['pointerup','up'],['pointercancel','cancel'],['lostpointercapture','cancel']]){
  control.addEventListener(event,e=>{if(referenceDrag?.id===e.pointerId)forward(phase,e);});
 }
}
$('finish-reference-alignment').onclick=finishReferenceAlignment;
$('delete-reference').onclick=attempt(async()=>{
 if(!referenceEdit||referenceDrag||referenceRemoval?.pending)return;
 const {view}=referenceEdit,token=restoreToken;
 if(!window.confirm('删除'+viewNames[view]+'参考图？'))return;
 const operation={token,pending:true};
 referenceRemoval=operation;
 $('delete-reference').disabled=true;
 try{
  if(!await referencePanel.removeOrthographic(view)||token!==restoreToken)return;
  photoEpoch.set(view,(photoEpoch.get(view)??0)+1);
  photos.delete(view);referenceOffsets.delete(view);
  const width=referenceField('imgwidth',view);width.value=width.defaultValue;
  referenceField('visible',view).checked=true;
  referenceField('file-label',view).textContent='未导入';
  if(referenceEdit?.view===view)finishReferenceAlignment();
  else applyPhoto(view);
  autoSave();
  notice('已删除'+viewNames[view]+'参考图。');
 }finally{
  operation.pending=false;
  $('delete-reference').disabled=false;
 }
});
for(const [id,key] of [['reference-alignment-width','width'],['reference-alignment-angle','rotationDeg']]){
 $(id).onchange=()=>{
  if(!referenceEdit||referenceDrag)return;
  const {view}=referenceEdit,placement=referencePlacement(view),value=$(id).valueAsNumber;
  if(!Number.isFinite(value)||!$(id).validity.valid){updateReferenceFields(placement);return;}
  saveReferencePlacement(view,{...placement,[key]:key==='rotationDeg'?referenceAngle(value):value});
 };
}
function applyPhoto(view){
 const ref=photos.get(view);
 if(view==='angle'){viewport?.setReference(view,ref?.image??null);return;}
 const placement=referenceEdit?.view===view&&referenceDrag?referenceDrag.current:referencePlacement(view);
 if(ref&&referenceField('visible',view).checked)viewport?.setReference(view,ref.image,placement);
 else viewport?.setReference(view,null);
 if(view===camera)placeReferenceTools();
}
async function loadPhoto(view,input,restoring=false,survey=null){
 let told=null;
 const f=input.files?.[0];if(!f)return;const draftId=scene.id;
 const epoch=(photoEpoch.get(view)??0)+1;photoEpoch.set(view,epoch);
 if(f.size>30*1024*1024)throw Error('参考图需小于 30 MB。');
 let meta;try{meta=validateImageBuffer(await f.arrayBuffer(),{name:f.name});}catch{throw Error('这张图片打不开，请另存为 JPG 或 PNG 再选。');}
 const image=new Image(), url=URL.createObjectURL(f);
 try{await new Promise((ok,bad)=>{image.onload=ok;image.onerror=()=>bad(Error('参考图解码失败'));image.src=url;});
  if(image.naturalWidth!==meta.width||image.naturalHeight!==meta.height)throw Error('图片尺寸校验不一致。');
  if(photoEpoch.get(view)!==epoch||draftId!==scene.id)return;
  photos.set(view,{image,width:meta.width,height:meta.height});const label=document.querySelector('[data-file-label="'+view+'"]');if(label)label.textContent=f.name;
  if(restoring){applyPhoto(view);scheduleDraw();return;}
  document.querySelector('[data-visible="'+view+'"]').checked=true;
  cancelTool();setCamera(view);told=view==='top'&&survey?placeSurvey(survey):null;applyPhoto(view);viewport?.fit();scheduleDraw();told??='图片已放好。再点一次图片，用「按已知长度校准」，大小就和现场一样。';notice(told);
  autoSave();try{await storeReference(draftId,view,f);}catch(err){if(scene.id===draftId){saveBadge('参考图未能自动保存');notice('图片这次可以用，但没有存下来，下次打开要重新选。',true);}}
 }finally{URL.revokeObjectURL(url);input.value='';}
 return told;
}
/** A drone photo tells its height, direction and position: the picture gets its real size at once. */
function placeSurvey({shot={},width,height}){
 const metres=shotWidth(shot,width,height),slanted=Number.isFinite(shot.pitch)&&shot.pitch>-80;
 if(!metres||slanted){referenceOffsets.set('top',{x:0,y:0,rotationDeg:0});return slanted&&metres?'这张是斜着拍的，不能自动定大小。请点「按已知长度校准」，或换一张镜头垂直向下的照片。':null;}
 let at=[0,0];
 if(shot.lat!==undefined){
  if(scene.place)at=toSite(scene.place,shot);
  else if(!scene.buildings.length)commit({...copy(scene),place:{lat:shot.lat,lon:shot.lon}});
 }
 if(Math.hypot(...at)>5000)at=[0,0];
 referenceField('imgwidth','top').value=metres;referenceOffsets.set('top',{x:at[0],y:at[1],rotationDeg:referenceAngle(shot.heading??0)});
 return '已按拍摄高度自动定好大小，图片约 '+Math.round(metres)+' 米宽'+(shot.heading!==undefined?'，并转到了正确方向':'')+'。起飞点和屋顶不一样高时会有偏差，可以再点「按已知长度校准」。';
}
function replaceSetting(settings,vals){const next=copy(scene);delete next.settings.moduleVisual;Object.assign(next.settings,settings);commit(next,{message:vals??'组件已更新。'});}
function exportFile(filename,data,type){const url=URL.createObjectURL(new Blob([data],{type}));const a=element('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);}
const stem=()=>scene.id+'-r'+scene.revision;


for(const e of all('[data-mode]'))e.onclick=()=>{setMode(e.dataset.mode);savePreference();};
for(const e of all('[data-camera]'))e.onclick=()=>{cancelTool();setCamera(e.dataset.camera);savePreference();};
for(const e of all('[data-edit]'))e.onclick=()=>{cancelTool();selectStep(e.dataset.edit);};
for(const e of all('[data-pointer]'))e.onclick=()=>{cancelTool();pointerMode=e.dataset.pointer;updateDrawingButtons();if(mode!=='3d')setMode('3d');};
for(const e of all('[data-shape]'))e.onclick=()=>{
 const was=tool?.kind;shapeKind=e.dataset.shape;
 if(isShapeTool(was))startTool(was);else{updateDrawingButtons();notice('已选'+({line:'画线',box:'画框',circle:'画圆'}[shapeKind])+'，再点要绘制的区域。');}
};
for(const e of all('[data-building-template]'))e.onclick=()=>{$('building-shape').value=e.dataset.buildingTemplate;startTool('building');};
for(const e of all('[data-green-template]'))e.onclick=()=>{$('green-kind').value=e.dataset.greenTemplate;startTool('green');};
$('select-sun').onclick=()=>{cancelTool();select(sceneSun.id);};
for(const e of all('[data-weather]'))e.onclick=()=>{if(!selection.has(sceneSun.id))return;$('weather').value=e.dataset.weather;$('weather').onchange();};
$('pv-tools-toggle').onclick=()=>{cancelTool();pvTools=!pvTools;updateDrawingButtons();if(pvTools)setCamera('top');};
for(const e of all('[data-tool]'))e.onclick=()=>startTool(e.dataset.tool);
for(const e of all('[data-transform]'))e.onclick=()=>startTool(e.dataset.transform);
function applyPanelState(side,hidden){
 const panel=$(side==='left'?'editor-left':'inspector-right');
 panel.hidden=hidden;$('resize-'+side).hidden=hidden;
 editorHost?.setAttribute('data-'+side+'-collapsed',String(hidden));
 const button=$('toggle-'+side);button.setAttribute('aria-expanded',String(!hidden));
 button.textContent=side==='left'?(hidden?'展开 ›':'收起 ‹'):(hidden?'‹ 物品和显示':'› 收起');
}
for(const [side,id] of [['left','editor-left'],['right','inspector-right']])$('toggle-'+side).onclick=()=>applyPanelState(side,!$(id).hidden);
if(editorHost)bindRailWidths({host:editorHost,left:$('resize-left'),right:$('resize-right')});

$('north').onclick=()=>{if(['left','right'].includes(camera))setCamera('top');viewport?.setNorth();scheduleDraw();notice('已对齐场景北向。');};
$('fit').onclick=()=>{viewport?.fit();scheduleDraw();}; 
$('finish-zone').onclick=attempt(()=>addZone());
$('finish-open').onclick=attempt(keepOpen);
$('finish-open-green').onclick=attempt(keepOpen);
$('next-step').onclick=attempt(nextStep);$('final-sun').onclick=()=>{cancelTool();select(sceneSun.id);};
$('deselect').onclick=()=>{cancelTool();select(null);};
$('undo').onclick=attempt(undo);
$('confirm-meters').onclick=attempt(()=>{if(!scene.buildings.length&&!scene.zones.length)throw Error('请先创建建筑或圈区。');if(scene.calibration.confirmed)return notice('尺寸基准已确认。');const next=copy(scene);next.calibration={confirmed:true,source:'用户确认手工米制尺寸（不代表现场测绘）'};commit(next,{message:'已按你确认的尺寸计算效果图容量。'});});
$('diagram-plus').onclick=()=>zoomDiagram(1.2);$('diagram-minus').onclick=()=>zoomDiagram(1/1.2);$('diagram-reset').onclick=()=>{diagramScale=1;resizeDiagram();$('diagram').scrollLeft=0;$('diagram').scrollTop=0;};
const sheet=$('diagram');sheet.onwheel=e=>{if(e.ctrlKey||e.metaKey){e.preventDefault();zoomDiagram(e.deltaY<0?1.12:1/1.12);}};
sheet.onpointerdown=e=>{if(e.button!==0)return;pan=[e.clientX,e.clientY,sheet.scrollLeft,sheet.scrollTop];sheet.setPointerCapture(e.pointerId);};
sheet.onpointermove=e=>{if(pan){sheet.scrollLeft=pan[2]+pan[0]-e.clientX;sheet.scrollTop=pan[3]+pan[1]-e.clientY;}};
sheet.onpointerup=sheet.onpointercancel=sheet.onlostpointercapture=()=>{pan=null;};
function buildSceneProposal(input){
 cancelTool();
 const p=makeProposal(input);
 commit(p.scene,{newMade:true,message:'已连好线。设备还可以拖动和旋转。',warnings:p.warnings});
 setCamera('angle');selectStep('final');requestAnimationFrame(()=>viewport?.fit());
}
$('proposal').onclick=attempt(()=>buildSceneProposal(scene));
$('auto-roof').onclick=attempt(()=>{
 if(stage!=='devices')return;
 if(dimsBase)commitDimensions();
 cancelTool();const p=autoPlaceRoofPv(scene,{layout:pvPreset,lat:siteLat()});
 commit(p.scene,{newMade:true,message:p.stats.modules?'屋顶已铺 '+p.stats.modules+' 块组件。':(p.warnings[0]??'没有可以铺光伏的屋顶，请先画建筑。'),warnings:p.warnings});
});
for(const e of all('[data-roof-item]'))e.onclick=attempt(()=>{if(!scene.buildings.length)throw Error('先画一栋建筑，再往屋顶上加。');startTool('mount',e.dataset.roofItem);});
$('roof-items-link').onclick=()=>{cancelTool();selectStep('building');$('roof-items').scrollIntoView?.({block:'center'});};
$('roof-pv').onclick=attempt(()=>{
 const b=selectedBuilding();if(!b)return;if(dimsBase)commitDimensions();
 const p=autoPlaceRoofPv(scene,{layout:pvPreset,lat:siteLat(),only:b.id});
 commit(p.scene,{newMade:true,message:p.stats.autoModules?'「'+b.name+'」已铺 '+p.stats.autoModules+' 块组件。下一步可以换别的排法。':(p.warnings[0]??'这个屋顶没有能铺的地方。'),warnings:p.warnings});
});
const layoutButtons=(keys,pick)=>keys.map(key=>{const b=element('button',pvLayouts[key].name);b.type='button';b.dataset.pvLayout=key;b.title=pvLayouts[key].hint;b.append(element('small',pvLayouts[key].hint));b.onclick=attempt(()=>pick(key));return b;});
$('pv-layouts').replaceChildren(...layoutButtons(Object.keys(pvLayouts).filter(k=>k!=='ground'),key=>{pvPreset=pvPreset===key?null:key;enabled(all('#pv-layouts [data-pv-layout]'),'pvLayout',pvPreset??'');}));
enabled(all('#pv-layouts [data-pv-layout]'),'pvLayout','');
const moduleSpot=id=>id.match(/^(.*)-pv-(\d+-\d+)$/);
function removeModule(id){
 const [,zoneId,spot]=moduleSpot(id)??[],zone=scene.zones.find(z=>z.id===zoneId&&selection.has(z.id));if(!zone)return false;
 patchArray({skips:[...(zone.array?.skips??[]),spot]},'已去掉这块组件，可撤销。');return true;
}
$('pv-erase').onclick=()=>{const on=!eraseModules;cancelTool();eraseModules=on;renderSide();notice(on?'点画面上的组件，点一块去掉一块。':'');};
$('pv-restore').onclick=attempt(()=>patchArray({skips:[]},'去掉的组件已全部补回。'));
/** Position and direction in the site, or on the map once the site has a place. */
function renderPosition(o){
 const building=o?.type&&!stairSelection?o:null,plain=building&&!building.mount,device=o&&scene.devices.includes(o)?o:null;
 $('free-size-row').hidden=!o||!!stairSelection||!(o.type||isArea(o)||greenNames[o.kind]);
 $('roof-item-actions').hidden=!plain||profileCategory(building)==='carport'||stage!=='building';
 $('roof-pv').hidden=!building||stage!=='building'||!!building.mount&&building.mount.kind!=='steel';
 $('building-place').hidden=!building;
 $('device-indoor-row').hidden=!device||!scene.buildings.some(b=>!b.mount&&(b.profile?.category??b.type)!=='carport'&&roofHeight(b,device.x,device.z)!==null);
 if(device)$('device-indoor').checked=!!device.indoor;
 if(!building)return;
 const n=(v,d=2)=>Number(v.toFixed(d));
 profileValue('place-east',n(building.x));profileValue('place-north',n(-building.z)+0);
 profileValue('place-facing',n((((180-(building.yaw??0))%360)+360)%360));
 $('place-map').hidden=!scene.place;
 if(scene.place){const g=fromSite(scene.place,[building.x,building.z]);profileValue('place-lon',n(g.lon,7));profileValue('place-lat',n(g.lat,7));}
}
function moveBuilding({x,z,yaw}){
 if(dimsBase)commitDimensions();
 const b=selectedBuilding();if(!b)return;
 const change={dx:(x??b.x)-b.x,dz:(z??b.z)-b.z,angle:yaw===undefined?0:yaw-(b.yaw??0),pivot:[b.x,b.z]};
 try{commit(transformSelection(scene,[b.id],change),{message:'位置和朝向已更新。'});}catch(e){renderPosition(b);throw e;}
}
const filled=id=>{const v=$(id).valueAsNumber;if(!Number.isFinite(v)){renderSide();throw Error('请填数字。');}return v;};
$('place-east').onchange=attempt(()=>moveBuilding({x:filled('place-east')}));
$('place-north').onchange=attempt(()=>moveBuilding({z:-filled('place-north')}));
$('place-facing').onchange=attempt(()=>moveBuilding({yaw:180-filled('place-facing')}));
for(const id of ['place-lon','place-lat'])$(id).onchange=attempt(()=>{const [x,z]=toSite(scene.place,{lat:filled('place-lat'),lon:filled('place-lon')});moveBuilding({x,z});});
$('device-indoor').onchange=attempt(()=>{const next=copy(scene),d=next.devices.find(d=>selection.has(d.id));if(!d)return;if($('device-indoor').checked)d.indoor=true;else delete d.indoor;commit(next,{message:d.indoor?'已放到室内地面。':'已放到屋顶上。'});});
$('free-size').onchange=()=>{scheduleDraw();savePreference();notice(freeSize()?'改长不动宽，改宽不动长。':'改长或宽时，另一边按比例一起变。');};

const conflicts=()=>{if(conflictCache?.scene!==scene)conflictCache={scene,list:siteConflicts(scene)};return conflictCache.list;};
/** Red outlines where things stand in each other, orange ones on shaded modules. */
function marks(current){
 if(stage==='final'||visionPreview||gesture||shapeDrag||stairDrag||current!==scene)return [];
 const out=[];
 for(const c of conflicts())for(const id of [c.a,c.b])out.push({color:0xd8362a,points:plotOf(scene,id).map(([x,z])=>[x,c.high+.08,z])},{color:0xd8362a,points:plotOf(scene,id).map(([x,z])=>[x,c.low+.08,z])});
 if(shaded)for(const m of layoutFor(scene).modules)if(shaded.has(m.id))out.push({color:0xe8730c,points:planRectangle(m.x,m.z,m.w*.9,m.d*.9*Math.cos(m.tilt*Math.PI/180),m.yaw).map(([x,z])=>[x,m.y+.1,z])});
 return out;
}
let checksOpen=false;
$('checks-toggle').onclick=()=>{checksOpen=!checksOpen;renderChecks();};
function renderChecks(labels=buildingLabels()){
 const list=stage==='final'||visionPreview?[]:conflicts(),box=$('site-checks');box.hidden=!list.length;if(!list.length){checksOpen=false;return;}
 $('checks-toggle').textContent=(list.length>=100?'很多':list.length)+' 处重叠 · '+(checksOpen?'收起':'查看');$('checks-toggle').setAttribute('aria-expanded',String(checksOpen));
 const rows=$('checks-list');rows.hidden=!checksOpen;
 const name=id=>labels.get(id)??getObject(id)?.name??'';
 rows.replaceChildren(...list.slice(0,20).map(c=>{
  const row=element('li'),text=element('span','「'+name(c.a)+'」和「'+name(c.b)+'」重叠约 '+(c.area<1?c.area.toFixed(1):Math.round(c.area))+' ㎡');
  const move=element('button','挪开');move.type='button';move.onclick=attempt(()=>{
   const [dx,dz]=pushOut(plotOf(scene,c.a),plotOf(scene,c.b));let next;
   try{next=transformSelection(scene,[c.b],{dx,dz});}catch{throw Error('旁边放不下，请自己拖开，或改小一点。');}
   commit(next,{message:'已把「'+name(c.b)+'」挪开，可撤销。'});
  });
  row.append(text,move);
  if([c.a,c.b].every(id=>scene.buildings.some(b=>b.id===id))){
   const keep=element('button','本来就连着');keep.type='button';keep.title='两栋是连在一起的，以后不再提醒。铺光伏时仍会避开被盖住的部分。';
   keep.onclick=attempt(()=>{const next=copy(scene),b=next.buildings.find(b=>b.id===c.b);b.joined=[...(b.joined??[]),c.a];commit(next,{message:'记下了，不再提醒这一处。'});});
   row.append(keep);
  }
  return row;
 }));
}

function renderSunPlace(){
 const at=scene.place;profileValue('site-lon',at?Number(at.lon.toFixed(6)):'');profileValue('site-lat',at?Number(at.lat.toFixed(6)):'');
 $('sun-day-row').hidden=$('shade-check').hidden=!at;$('site-place-host').hidden=!hostPlace||!!at;$('site-place-hint').hidden=!!at;
 const known=!!SUN_DAYS[sunDay];$('sun-day').value=known?sunDay:'own';$('sun-date').hidden=known;
 if(!known)$('sun-date').value='2026-'+sunDay;
}
$('sun-day').replaceChildren(...[...Object.entries(SUN_DAYS),['own','自己选日期']].map(([v,t])=>{const o=element('option',t);o.value=v;return o;}));
function setDay(day){if(!validDay(day))return;sunDay=day;renderSunPlace();scheduleDraw();autoSave();}
$('sun-day').onchange=()=>{const v=$('sun-day').value;if(v==='own'){$('sun-date').hidden=false;$('sun-date').value='2026-'+sunDay;$('sun-date').focus();}else setDay(v);};
$('sun-date').onchange=()=>setDay($('sun-date').value.slice(5));
const setPlace=place=>commit({...copy(scene),place},{message:'影子现在按这个地方的真实太阳来算。'});
for(const id of ['site-lon','site-lat'])$(id).onchange=attempt(()=>{
 const lon=$('site-lon').valueAsNumber,lat=$('site-lat').valueAsNumber;
 if(!Number.isFinite(lon)&&!Number.isFinite(lat)&&scene.place){const next=copy(scene);delete next.place;commit(next,{message:'已去掉项目位置。'});return;}
 if(Number.isFinite(lon)&&Number.isFinite(lat))setPlace({lat,lon});
});
$('site-place-host').onclick=attempt(()=>{if(hostPlace)setPlace({...hostPlace});});
$('shade-check').onclick=attempt(()=>{
 if(shaded){shaded=null;renderShade();scheduleDraw();return;}
 const layout=layoutFor(scene);if(!layout.modules.length)throw Error('还没有铺组件，铺好后再检查。');
 shaded=shadedModules(scene,layout,scene.place);renderShade(layout.modules.length);scheduleDraw();
});
function renderShade(total){
 $('shade-check').textContent=shaded?'关闭遮挡检查':'检查组件会不会被挡光';
 $('shade-result').hidden=!shaded;if(!shaded)return;
 $('shade-text').textContent=shaded.size?'冬至上午 9 点到下午 3 点，'+total+' 块里有 '+shaded.size+' 块会被建筑、设备或树挡到，画面上标成了橙色。':'冬至上午 9 点到下午 3 点，没有组件被建筑、设备或树挡到。';
 $('shade-remove').hidden=!shaded.size;
}
$('shade-remove').onclick=attempt(()=>{
 if(!shaded?.size)return;
 const next=copy(scene),spots=new Map();for(const id of shaded){const [,zone,spot]=moduleSpot(id)??[];if(zone)spots.set(zone,[...(spots.get(zone)??[]),spot]);}
 let n=0;for(const z of next.zones)if(spots.has(z.id)&&z.array){z.array.skips=[...new Set([...(z.array.skips??[]),...spots.get(z.id)])];n+=spots.get(z.id).length;}
 commit(next,{message:'已去掉 '+n+' 块会被挡光的组件，可撤销。'});renderShade();
});

/** Buildings from corner coordinates, a map export, or one line per building. */
function drawCoordinates(text){
 const {kind,groups}=readCoordinates(text,$('coordinate-kind').value),metres=kind==='metres',height=$('coordinate-height').valueAsNumber;
 if(!(height>=.5&&height<=300))throw Error('请填建筑高度。');
 const next=copy(scene),flat=groups.flatMap(g=>g.points);
 let local;
 if(metres){
  // Survey coordinates are far from zero: the first buildings come to the middle of the site.
  const far=flat.some(p=>Math.hypot(...p)>20000),c=far?[0,1].map(k=>flat.reduce((s,p)=>s+p[k],0)/flat.length):[0,0];
  local=p=>[p[0]-c[0],p[1]-c[1]];
 }else{
  if(!next.place){
   const middle={lat:flat.reduce((s,p)=>s+p.lat,0)/flat.length,lon:flat.reduce((s,p)=>s+p.lon,0)/flat.length};
   // What is drawn already stays; the new buildings start beside it.
   const right=next.buildings.length?Math.max(...next.buildings.flatMap(b=>siteBuildingFootprint(b).map(p=>p[0])))+60:0;
   next.place=right?fromSite(middle,[-right,0]):middle;
  }
  local=p=>toSite(next.place,p);
 }
 const added=[];
 for(const g of groups){
  const points=g.points.map(local);
  if(points.some(p=>Math.hypot(...p)>20000))throw Error('这些坐标离现在的场地超过 20 公里，请检查坐标或坐标类型。');
  const id=nextId('building'),name=g.name||'建筑 '+(next.buildings.length+1);
  let yaw=0,shape,h=height;
  if(g.size){
   const {w,d,facing=180}=g.size;if(!(w>=.5&&d>=.5))throw Error('请在坐标后面写上长和宽。');
   yaw=180-facing;h=g.size.h>=.5?g.size.h:height;shape={kind:'box',points:planRectangle(...points[0],w,d,yaw)};
  }else{
   const out=outlineShape(points);if(out.rectangle){const q=out.rectangle;yaw=q.yaw;shape={kind:'box',points:planRectangle(q.x,q.z,q.w,q.d,yaw)};}else{shape=normalizeShape(out.shape);yaw=shapeYaw(shape);}
  }
  const b=buildingFromShape({id,name,type:'flat',h,yaw},shape);next.buildings.push(updateBuildingProfile(b,{category:'factory'}));added.push(id);
 }
 cancelTool();selection=new Set(added.length===1?added:[]);commit(next,{message:'已按坐标画好 '+added.length+' 栋建筑。'+(metres?'':'影子也会按这个地方的太阳来算。')});
 setCamera('top');viewport?.fit();
}
$('coordinate-draw').onclick=attempt(()=>{drawCoordinates($('coordinate-text').value);$('coordinate-text').value='';});
$('coordinate-file').onchange=attempt(async()=>{
 const input=$('coordinate-file'),f=input.files?.[0];input.value='';if(!f)return;
 if(/\.(kmz|dwg|dxf|xlsx?|shp|zip)$/i.test(f.name))throw Error('这种文件读不了。请导出成 KML 或 TXT，或者把坐标复制进来。');
 if(f.size>5*1024*1024)throw Error('文件太大，请分几次导入。');
 drawCoordinates(await f.text());
});
const profileValue=(id,value)=>{const node=$(id);if(document.activeElement!==node)node.value=value;};
const environmentInputs={height:'environment-height',width:'environment-width',spacing:'environment-spacing',color:'environment-color',type:'environment-type'};
const selectedEnvironment=()=>selection.size===1?(scene.environment??[]).find(o=>selection.has(o.id)&&!locked(o.id)):null;
function renderEnvironmentInspector(o){
 $('environment-inspector').hidden=!o;if(!o)return;
 const p=environmentProfile(o.kind,o.profile),types=environmentTypes[o.kind],tree=o.kind==='tree',hedge=o.kind==='hedge';
 const filled=o.shape.kind!=='line'||o.shape.closed;
 $('environment-type-row').hidden=!types;$('environment-spacing-row').hidden=!tree;
 $('environment-width-row').hidden=filled&&!types;
 $('environment-height-label').textContent=types?'高度 m':'厚度 m';
 $('environment-width-label').textContent=tree?'冠幅 m':hedge?'篱宽 m':'带宽 m';
 const choices=$('environment-type');
 if(choices.dataset.kind!==o.kind){
  choices.dataset.kind=o.kind;choices.replaceChildren(...Object.entries(types??{}).map(([key,label])=>{const option=element('option',label);option.value=key;return option;}));
 }
 for(const [key,id]of Object.entries(environmentInputs))if(p[key]!==undefined&&$(id).value!==String(p[key]))$(id).value=p[key];
 $('environment-footprint').textContent=(filled?'范围用顶视图边点调整。':'路径用顶视图边点调整。')+(tree?' 株距随区域大小分布。':'');
}
for(const [key,id]of Object.entries(environmentInputs))$(id).onchange=attempt(()=>{
 const previous=selectedEnvironment();if(!previous||visionPreview)return;
 const control=$(id),value=control.value;
 try{
  if(value==='')throw Error('请输入有效的环境参数。');
  const next=copy(scene),item=next.environment.find(e=>e.id===previous.id);
  item.profile=environmentProfile(item.kind,{...environmentProfile(item.kind,item.profile),[key]:['color','type'].includes(key)?value:Number(value)});
  commit(next,{message:'已更新'+greenNames[item.kind]+'，并自动保存。'});
 }catch(e){renderEnvironmentInspector(previous);throw e;}
});
const arrayInputs={edge:'pv-edge',align:'pv-align',gap:'pv-gap',tilt:'pv-tilt',azimuth:'pv-azimuth',orientation:'pv-orientation',mode:'pv-mount-mode',mountHeight:'pv-height',rackType:'pv-rack-type',baseType:'pv-base-type',structureScale:'pv-rack-scale',rackColumns:'pv-rack-columns',rackRows:'pv-rack-rows',groupRows:'pv-group-rows',groupColumns:'pv-group-columns',groupFlatGap:'pv-group-gap',groupSolarAngle:'pv-group-sun'};
const arrayUnits={gap:100,groupFlatGap:1000};
function renderArrayInspector(zone){
 $('pv-array-inspector').hidden=!zone;
 if(!zone)return;
 const roof=scene.buildings.find(b=>b.id===zone.buildingId),pitched=roof&&buildingRoof(roof)!=='flat'&&roof.slope>0;
 const keys=Object.keys(pvLayouts).filter(k=>pitched?['full','walkway'].includes(k):!roof||k!=='ground');
 if($('pv-zone-layouts').dataset.keys!==keys.join()){$('pv-zone-layouts').dataset.keys=keys.join();$('pv-zone-layouts').replaceChildren(...layoutButtons(keys,key=>{const z=scene.zones.find(z=>selection.has(z.id));patchArray({...pvLayout(key,{building:scene.buildings.find(b=>b.id===z?.buildingId),lat:siteLat()})},'已换成「'+pvLayouts[key].name+'」。',true);}));}
 const same=key=>{const want=pvLayout(key,{building:roof,lat:siteLat()}),now={...zone.array};delete now.skips;return JSON.stringify(Object.entries(want).sort())===JSON.stringify(Object.entries({...makePvArray(),...now}).sort());};
 enabled(all('#pv-zone-layouts [data-pv-layout]'),'pvLayout',keys.find(same)??'');
 $('pv-erase').setAttribute('aria-pressed',String(eraseModules));$('pv-restore').hidden=!zone.array?.skips?.length;
 const options={edge:0,align:'auto',...makePvArray(),...zone.array};
 for(const [key,id]of Object.entries(arrayInputs))profileValue(id,arrayUnits[key]?Number((options[key]*arrayUnits[key]).toFixed(3)):options[key]);
 const choice=layoutFor(scene).arrayChoices?.[zone.id];
 $('pv-group-sun').disabled=!options.groupRows||!(choice?.tilt>0);
 $('pv-group-gap').disabled=!options.groupRows&&!options.groupColumns;
 const mm=n=>Math.round(n*1000)+' mm';
 const preview=[choice?.groupRowGap!=null?'排组净距 '+mm(choice.groupRowGap):'',choice?.groupColumnGap!=null?'列组净距 '+mm(choice.groupColumnGap):''].filter(Boolean);
 $('pv-group-hint').textContent=(preview.length?preview.join(' · ')+'。':'')+
  '列数 0 随可用宽度；组内沿用组件缝。桥架默认 300 mm，斜铺排组按高差及参考太阳角留距，仅为布置示意。';
 $('pv-rivet-option').disabled=!zone.buildingId;
 $('pv-tilt').disabled=['low-profile','raised-flat'].includes(options.rackType);
 const host=scene.buildings.find(b=>b.id===zone.buildingId);
 $('pv-azimuth').disabled=options.rackType==='low-profile'&&!!host&&buildingRoof(host)!=='flat';
 const rackNames={'low-profile':'贴面支架',tilt:'固定倾角','raised-flat':'加高平铺','raised-tilt':'加高斜铺'};
 const baseNames={'concrete-piers':'混凝土墩','anchor-plate':'机械锚板','riveted-bracket':'铆接支座'};
 $('pv-rack-hint').textContent=(choice?'当前：'+rackNames[choice.rackType]+' · '+baseNames[choice.baseType]+'。':'')+
  (choice&&choice.mountHeight>options.mountHeight?'高度太低，预览按 0.045 m 最小净空显示。':'')+
  '0 为自动。手动数量按连续、同平面的板区设置；分区和走道不跨接。粗细不改变组件排布；仅作效果图示意。';
 const direction={portrait:'竖铺',landscape:'横铺'};
 $('pv-choice').textContent=choice?'当前方案：'+(direction[choice.orientation]??'')+' · '+choice.moduleCount+' 块（比较 '+choice.evaluated+' 个候选）':'当前未计算该阵列；修改参数或使用自动比较即可预览。';
}
function patchArray(patch,message='已更新选中阵列的预览和参数。',whole=false){
 const id=selection.size===1?[...selection][0]:null;
 const next=copy(scene),zone=next.zones.find(z=>z.id===id&&z.kind==='pv');
 if(!zone||visionPreview)return;
 const kept=Object.keys(patch).every(k=>['skips','structureScale','rackColumns','rackRows','baseType','mountHeight'].includes(k))?{}:{skips:undefined};
 zone.array={...makePvArray(),...(whole?{}:zone.array),...kept,...patch};
 if(!whole&&zone.array.layout==='dual'&&zone.array.tilt===0)delete zone.array.layout;
 try{commit(next,{newMade:true,message});}
 catch(e){renderArrayInspector(scene.zones.find(z=>z.id===id));throw e;}
}
for(const [key,id]of Object.entries(arrayInputs))$(id).onchange=attempt(()=>{
 const value=$(id).value;
 const z=scene.zones.find(z=>selection.size===1&&selection.has(z.id)&&z.kind==='pv');
 if(!z)return;
 const options={...makePvArray(),...z.array};
 if(['rackColumns','rackRows','groupColumns'].includes(key)&&value==='')patchArray({[key]:0});
 else if(key==='mode'||key==='baseType')patchArray({[key]:value});
 else if(key==='rackType'){
  const raised=value.startsWith('raised-'),inclined=value==='tilt'||value==='raised-tilt';
  patchArray({rackType:value,...(raised&&options.mountHeight<.8?{mountHeight:1.2}:{}),...(inclined&&!options.tilt?{tilt:15}:{})});
 }
 else if(key==='align')patchArray({align:value});
 else if(key==='orientation')patchArray({orientation:value,...(options.mode==='auto'?{mode:options.tilt?'tilted':'parallel'}:{})});
 else {
  if(value==='')throw Error('请输入有效的阵列数值。');
  patchArray({[key]:Number(value)/(arrayUnits[key]??1),...(options.mode==='parallel'&&['tilt','azimuth'].includes(key)?{mode:'tilted'}:{})});
 }
});
$('pv-maximize').onclick=attempt(()=>patchArray({mode:'auto'}));
function renderBuildingProfile(b){
 $('building-profile').hidden=!b;$('profile-estimate').hidden=b?.referenceEstimate!==true;
 if(!b)return;
 const profile=b.profile??makeBuildingProfile(profileCategory(b),b);
 $('profile-style').replaceChildren(...[['','普通'],...Object.entries(BUILDING_STYLES).filter(([,[kind]])=>kind===profile.category).map(([key,[,name]])=>[key,name])].map(([value,name])=>{const o=element('option',name);o.value=value;return o;}));
 $('profile-style').value=profile.style??'';$('profile-style-row').hidden=!!b.mount||$('profile-style').options.length<2;
 profileValue('profile-category',profile.category);profileValue('profile-roof',profile.roof);
 $('profile-parapet').checked=profile.parapet;$('profile-parapet-row').hidden=!profile.parapet;profileValue('profile-parapet-height',profile.parapetHeight??.4);
 $('profile-slope-row').hidden=profile.roof==='flat';profileValue('profile-slope',Number((b.slope??15).toFixed(2)));
 $('profile-category-row').hidden=!!b.mount;$('profile-stair-row').hidden=!profile.stairwell;
 $('profile-stories').hidden=!!b.mount||!['house','office'].includes(profile.category);
 profileValue('profile-floors',profile.floors);profileValue('profile-floor-height',profile.floorHeight);
 $('profile-stair-enabled').checked=Boolean(profile.stairwell);$('profile-stair-fields').hidden=!profile.stairwell;
 if(profile.stairwell)for(const el of all('[data-stair]'))if(document.activeElement!==el)el.value=el.dataset.stair==='roof'?(profile.stairwell.roof??'flat'):profile.stairwell[el.dataset.stair];
 $('profile-stair-pick').hidden=!profile.stairwell;$('profile-stair-pick').setAttribute('aria-pressed',String(stairSelection===b.id));
 for(const k of ['roof','wall','door','window'])profileValue('profile-'+k+'-color',profile.colors[k]);
 const listing=$('profile-openings');listing.replaceChildren();
 for(const [idx,opening]of profile.openings.entries()){
  const box=element('fieldset');box.append(element('legend',(opening.kind==='door'?'门 ':'窗 ')+(idx+1)));
  const fields=element('div');fields.className='field-grid';
  for(const [key,label]of [['face','立面'],['offset','水平位置 m'],['bottom','离地 m'],['w','宽 m'],['h','高 m']]){
   const title=element('label',label);const control=element(key==='face'?'select':'input');
   if(key==='face')for(const [value,name]of Object.entries({south:'南',north:'北',east:'东',west:'西'})){
    const o=element('option',name);o.value=value;control.append(o);
   }else{control.type='number';control.step='.05';}
   control.value=opening[key];control.onchange=attempt(()=>editOpening(idx,{[key]:key==='face'?control.value:Number(control.value)}));
   title.append(control);fields.append(title);
  }
  const remove=element('button','移除');remove.type='button';remove.onclick=attempt(()=>editOpening(idx,null));box.append(fields,remove);listing.append(box);
 }
}
const selectedBuilding=()=>selection.size===1?scene.buildings.find(b=>selection.has(b.id)&&!locked(b.id)):null;
function patchProfile(patch){
 if(visionPreview)throw Error('请先在左侧确认或取消识别结果。');
 if(dimsBase)commitDimensions();
 const prev=selectedBuilding();if(!prev)return;
 const next=copy(scene),i=next.buildings.findIndex(b=>b.id===prev.id);
 try{next.buildings[i]=updateBuildingProfile(prev,patch);if(patch.category&&patch.category!==profileCategory(prev))next.buildings[i].name=buildingNames[patch.category];if(patch.style)next.buildings[i].name=styleNames[patch.style];commit(next,{message:'建筑参数已自动保存。'});}
 catch(e){renderBuildingProfile(prev);throw e;}
}
$('profile-confirm-estimate').onclick=attempt(()=>{
 const b=selectedBuilding();if(!b?.referenceEstimate)return;
 if(typeof globalThis.confirm!=='function'||!globalThis.confirm('已核对当前建筑的尺寸和朝向？确认后允许按它的屋顶自动布置。'))return;
 const next=copy(scene);const item=next.buildings.find(x=>x.id===b.id);delete item.referenceEstimate;
 commit(next,{message:'已确认此建筑的尺寸和朝向。'});
});
const currentProfile=b=>b.profile??makeBuildingProfile(profileCategory(b),b);
function editOpening(idx,patch){
 const b=selectedBuilding();if(!b)return;
 const openings=[...currentProfile(b).openings];if(!openings[idx])return;
 if(patch)openings[idx]={...openings[idx],...patch};else openings.splice(idx,1);
 patchProfile({openings,ownOpenings:true});
}
for(const [id,key,read]of [['profile-style','style',x=>x.value||undefined],['profile-category','category',x=>x.value],['profile-roof','roof',x=>x.value],['profile-parapet','parapet',x=>x.checked],['profile-floors','floors',x=>Number(x.value)],['profile-floor-height','floorHeight',x=>Number(x.value)]])
 $(id).onchange=attempt(()=>patchProfile({[key]:read($(id))}));
$('profile-parapet-height').onchange=attempt(()=>patchProfile({parapetHeight:Number($('profile-parapet-height').value)}));
$('profile-slope').onchange=attempt(()=>{
 const b=selectedBuilding(),n=$('profile-slope').valueAsNumber;if(!b)return;if(!(n>=0&&n<=60))throw Error('坡度请填 0 到 60。');
 const next=copy(scene);next.buildings.find(x=>x.id===b.id).slope=n;commit(next,{message:'屋顶坡度已更新。'});
});
for(const k of ['roof','wall','door','window'])$('profile-'+k+'-color').onchange=attempt(()=>{
 const b=selectedBuilding();if(b)patchProfile({colors:{...currentProfile(b).colors,[k]:$('profile-'+k+'-color').value}});
});
$('profile-stair-enabled').onchange=attempt(()=>{
 const b=selectedBuilding();if(!b)return;
 patchProfile({stairwell:$('profile-stair-enabled').checked?{x:0,z:0,w:Math.min(2,b.w*.28),d:Math.min(2,b.d*.28),h:1.8,roof:'flat'}:null});
});
for(const el of all('[data-stair]'))el.onchange=attempt(()=>{
 const b=selectedBuilding(),st=b&&currentProfile(b).stairwell;if(st)patchProfile({stairwell:{...st,[el.dataset.stair]:el.dataset.stair==='roof'?el.value:Number(el.value)}});
});
$('profile-stair-pick').onclick=()=>{const b=selectedBuilding();if(b?.profile?.stairwell){if(stairSelection){stairSelection=null;refresh();}else selectStair(b.id);}};
for(const k of ['door','window'])$('profile-add-'+k).onclick=attempt(()=>{
 const b=selectedBuilding();if(!b)return;
 const profile=currentProfile(b),door=k==='door';const h=Math.min(door?2.15:1.2,b.h*.55),bottom=door?0:Math.min(1.25,b.h*.25);
 patchProfile({openings:[...profile.openings,{kind:k,face:'south',offset:0,w:Math.min(door?1.1:1.5,b.w*.35),h,bottom}],ownOpenings:true});
});
$('module-profile').onchange=attempt(()=>{const v=$('module-profile').value,p=presets[v];$('module-custom').hidden=v!=='custom';if(!p)return;for(const [i,id] of ['module-width','module-depth','module-watts'].entries())$(id).value=p[i];replaceSetting({moduleW:p[0],moduleD:p[1],moduleWatt:p[2]});});
for(const [id,key]of [['module-width','moduleW'],['module-depth','moduleD'],['module-watts','moduleWatt']])$(id).onchange=attempt(()=>{const n=Number($(id).value);if(!n)throw Error('请填写正确的组件规格。');replaceSetting({[key]:n});});
for(const e of all('[data-dim]')){
 e.oninput=()=>{
  const obj=getObject([...selection][0]),n=Number(e.value),key=e.dataset.dim;if(selection.size!==1||!obj?.type||n<.5||n>Number(e.max))return;
  if(!dimsBase)dimsBase=state();
  const next=copy(dimsBase.scene), i=next.buildings.findIndex(x=>x.id===obj.id);let b=next.buildings[i];
  if(b.shape&&['w','d'].includes(key)){
   try{const k=n/b[key];next.buildings[i]=b=buildingFromShape(b,freeSize()?scaleShapeAxes(b.shape,b.yaw??0,key==='w'?k:1,key==='d'?k:1,[b.x,b.z]):scaleShapeBy(b.shape,k,[b.x,b.z]));}
   catch(err){notice(err.message,true);return;}
  }
  if(b.outline&&!b.shape&&['w','d'].includes(key)){const k=key==='w'?0:1;for(const q of b.outline)q[k]*=n/b[key];}
  if(key==='h'&&b.profile)next.buildings[i]=b=updateBuildingProfile(b,{h:n});else if(!b.shape||key==='h')b[key]=n;try{draftScene=validateSite(settleRoofItems(next));invalidate();scheduleDraw();clearTimeout(dimsTimer);dimsTimer=setTimeout(commitDimensions,450);}catch(err){notice(err.message,true);}
 };
 e.onchange=attempt(commitDimensions);
 e.onblur=()=>{if(document.activeElement!==e&&!dimsBase){const o=getObject([...selection][0]);if(o?.type)e.value=o[e.dataset.dim];}};
}
$('guide-length').onchange=attempt(()=>{const id=[...selection][0],g=guides.find(x=>x.id===id);if(!g)return;const known=$('guide-length').value?Number($('guide-length').value):null;if(known!==null&&!(known>0))throw Error('已知长度必须大于零。');commit(scene,{newGuides:guides.map(x=>x.id===id?{...x,known}:x),message:'已记录参考尺寸，不改变背景比例。'});});
const removeSelected=attempt(()=>{
 if(eraseModules)eraseModules=false;
 if(!canDelete())return;if(dimsBase)commitDimensions();
 if(stairSelection){stairSelection=null;patchProfile({stairwell:null});return;}
 const next=copy(scene), ids=new Set(selection);for(const b of scene.buildings)if(ids.has(b.mount?.host))ids.add(b.id);for(const z of scene.zones)if(ids.has(z.buildingId))ids.add(z.id);
 next.buildings=next.buildings.filter(b=>!ids.has(b.id));next.zones=next.zones.filter(z=>!ids.has(z.id));next.devices=next.devices.filter(d=>!ids.has(d.id));if(next.environment)next.environment=next.environment.filter(o=>!ids.has(o.id));next.links=next.links.filter(l=>!ids.has(l.from)&&!ids.has(l.to));
 if(!next.devices.some(d=>d.kind==='pcc'))next.settings.pccConfirmed=false;
 cancelTool();selection.clear();commit(next,{newGuides:guides.filter(g=>!ids.has(g.id)),message:'已移除选中项，可撤销。'});});
$('remove-object').onclick=$('remove-right').onclick=removeSelected;
for(const e of all('[data-photo]'))e.onchange=attempt(()=>loadPhoto(e.dataset.photo,e));
for(const e of all('[data-visible]'))e.onchange=()=>{applyPhoto(e.dataset.visible);savePreference();};
for(const e of all('[data-imgwidth]')){e.oninput=()=>applyPhoto(e.dataset.imgwidth);e.onchange=savePreference;}
for(const id of ['guides-visible','zones-visible','view-labels','links-visible'])$(id).onchange=()=>{scheduleDraw();savePreference();};
$('weather').onchange=()=>{enabled(all('[data-weather]'),'weather',$('weather').value);scheduleDraw();autoSave();};
$('sun-time').onchange=()=>autoSave();
$('sun-time').oninput=()=>{const t=Number($('sun-time').value);$('sun-value').value=String(Math.floor(t)).padStart(2,'0')+':'+String(Math.round((t%1)*60)).padStart(2,'0');scheduleDraw();};
function loadDraftData(v,{restoring=false,save=true}={}){
 const envelope=v.schema==='yhc.site.canvas.v1',qualified=envelope?validateCanvasDraft(v):null,next=qualified?qualified.scene:validateSite(v),ng=qualified?qualified.guides:[];
 if(ng.some(g=>[...next.buildings,...next.zones,...next.devices,...(next.environment??[])].some(o=>o.id===g.id)))throw Error('参考线编号与场景对象冲突。');
 const token=++restoreToken;visionPreview=null;stairSelection=null;pvTools=false;discardOptions();cancelTool();selection.clear();
 referenceOpacity=[0,.5,1].includes(v.referenceOpacity)?v.referenceOpacity:1;viewport?.setReferenceOpacity?.(referenceOpacity);referencePanel?.setOpacity?.(referenceOpacity);
 photoEpoch.set('angle',(photoEpoch.get('angle')??0)+1);photos.delete('angle');viewport?.setReference('angle',null);
 for(const view of orthographicViews){
  photoEpoch.set(view,(photoEpoch.get(view)??0)+1);photos.delete(view);viewport?.setReference(view,null);
  document.querySelector('[data-file-label="'+view+'"]').textContent='未导入';
  const {width:w,x,y,rotationDeg}=v.refs?.[view]??{};
  referenceField('visible',view).checked=v.refs?.[view]?.visible!==false;
  referenceField('imgwidth',view).value=Number.isFinite(w)&&w>=.1&&w<=10000?w:60;
  referenceOffsets.set(view,{
   x:Number.isFinite(x)?clamp(x,-100000,100000):0,y:Number.isFinite(y)?clamp(y,-100000,100000):0,
   rotationDeg:Number.isFinite(rotationDeg)?referenceAngle(rotationDeg):0
  });
 }
 const appearance=v.presentation??{};$('sun-time').value=Number.isFinite(Number(appearance.sun))?clamp(Number(appearance.sun),0,24):Number(globalThis.yhcModels3d?.hour)||12;
 $('weather').value=['sunny','cloudy','rain'].includes(appearance.weather)?appearance.weather:'sunny';enabled(all('[data-weather]'),'weather',$('weather').value);
 for(const [id,key]of [['guides-visible','guides'],['zones-visible','zones']])$(id).checked=appearance[key]!==false;
 // Names and connections are off until asked for; designs saved before that had names on without asking.
 for(const [id,key]of [['view-labels','labels'],['links-visible','links']])$(id).checked=appearance.display===2&&appearance[key]===true;
 $('sun-time').oninput();
 $('free-size').checked=appearance.freeSize===true;sunDay=validDay(appearance.day)?appearance.day:'12-22';shaded=null;renderShade();pvPreset=null;enabled(all('#pv-layouts [data-pv-layout]'),'pvLayout','');
 $('reference-fold').open=!next.buildings.length;
 history=[];scene=next;guides=ng;made=envelope?v.made===true:next.links.length>0;
 persisted=restoring;proposalWarnings=[];invalidate();setCamera(cameraKinds.includes(v.camera)?v.camera:'angle');
 setMode(['topology','wiring'].includes(v.mode)?v.mode:'3d');selectStep(v.stage??'building',false);refresh();if(mode==='3d')requestAnimationFrame(()=>viewport?.fit());
 if(save)autoSave();else if(restoring)saveBadge('已打开上次的设计');else saveBadge('修改后自动保存');
 const media=[referencePanel?.restore?.(),renderGallery?.reload?.()];
 if(restoring)for(const view of ['top','left','right','angle']){const epoch=photoEpoch.get(view);media.push(readReference(next.id,view).then(f=>{if(f&&token===restoreToken&&epoch===photoEpoch.get(view))return loadPhoto(view,{files:[f]},true);}).catch(()=>{}));}
 return Promise.all(media);
}
function ensureScope(){
 if(!scopeReady||loadingDesign)throw Error('设计草稿仍在加载。');
}
let galleryPending=false;
function setGalleryPending(pending){
 galleryPending=pending;
 $('render-gallery').inert=pending;
 $('save-view').disabled=pending;
}
async function loadDesign({scope,design,fallbackDesign,deferGallery=false,place}={}){
 if(!embedded)throw Error('请从工作台打开项目设计。');
 const ticket=++loadSequence;
 scopeReady=false;
 hostPlace=Number.isFinite(place?.lat)&&Number.isFinite(place?.lon)&&Math.abs(place.lat)<=66?{lat:place.lat,lon:place.lon}:null;
 loadingDesign=true;
 setGalleryPending(deferGallery);
 editorHost.inert=true;
 try{
  const id=await siteDesignId(scope);
  const saved=design===undefined?readDraft(id):null;
  // A stale, model-blind draft cannot safely replace a model-aware project.
  if(saved&&fallbackDesign){
   if(fallbackDesign.version!==1)throw Error('设计草稿版本不受支持。');
   validateCanvasDraft(fallbackDesign.draft);
   if(fallbackDesign.draft.scene.schema==='yhc.site.v2'&&saved.scene?.schema!=='yhc.site.v2')
    throw Error('MODEL_SNAPSHOT_INVALID');
  }
  const source=design===undefined?(saved?null:fallbackDesign):design;
  if(source&&source.version!==1)throw Error('设计草稿版本不受支持。');
  const input=copy(source?.draft??saved??newScene());
  const data=input.schema==='yhc.site.canvas.v1'?input.scene:input;
  data.id=id;
  if(input.schema==='yhc.site.canvas.v1')validateCanvasDraft({...input,scene:data});else validateSite(data);
  const fallback=source&&design===undefined&&!saved?await inspectFallbackDesign(scope,source):null;
  const media=source?.media?copy(source.media):null;
  if(media){
   if(!Array.isArray(media.references)||media.references.length>13||new Set(media.references.map(record=>record.view)).size!==media.references.length)
    throw Error('参考图记录无效。');
   await Promise.all(media.references.map(({view,file})=>inspectReferenceAsset(view,file)));
   if(!deferGallery&&media.gallery!==undefined)await validateRenderGallery(media.gallery);
  }
  if(ticket!==loadSequence)return;
  if(fallback)await restoreFallbackMedia(fallback,{gallery:!deferGallery});
  else if(media)await Promise.all([
   replaceReferences(id,media.references),
   ...(!deferGallery&&media.gallery!==undefined?[replaceRenderGallery(id,media.gallery)]:[])
  ]);
  if(ticket!==loadSequence)return;
  scopeReady=false;
  await loadDraftData(input,{restoring:true,save:false});
  if(ticket!==loadSequence)return;
  if(fallback)guardFallbackDraft(fallback);
  writeDraftAutomatically(canvasDraft(),undefined,{makeActive:false});
  scopeReady=true;
  saveBadge('修改后自动保存');
  notice(scene.buildings.length?'':emptyLabel());
 }finally{
  if(ticket===loadSequence){loadingDesign=false;editorHost.inert=!scopeReady;}
 }
}
async function restoreSavedGallery(gallery){
 ensureScope();
 if(!galleryPending)return;
 const ticket=loadSequence,id=scene.id;
 if(gallery!=null){
  await validateRenderGallery(gallery);
  if(ticket!==loadSequence||scene.id!==id)return;
  await replaceRenderGallery(id,gallery,{ifEmpty:true});
  if(ticket!==loadSequence||scene.id!==id)return;
  await renderGallery.reload();
 }
 if(ticket===loadSequence&&scene.id===id)setGalleryPending(false);
}
async function flushDraft(){
 ensureScope();
 const id=scene.id,token=restoreToken;
 writeDraftAutomatically(canvasDraft(),undefined,{makeActive:!embedded});
 await replaceReferences(id,copy(referencePanel.getReferences()));
 if(token!==restoreToken||id!==scene.id)throw Error('VISUAL_SCOPE_CHANGED');
 await replaceRenderGallery(id,renderGallery.getMedia());
 if(token!==restoreToken||id!==scene.id)throw Error('VISUAL_SCOPE_CHANGED');
}
async function getDesign({outputs=true}={}){
 ensureScope();
 if(outputs&&galleryPending)throw Error('请等待已保存成果加载后再保存。');
 const removal=referenceRemoval;
 if(outputs&&removal?.token===restoreToken&&removal.pending)throw Error('参考图正在删除，请稍后保存。');
 if(dimsBase)commitDimensions();
 const savedScene=scene,token=restoreToken,draft=canvasDraft(),layout=layoutFor(savedScene);
 const {drawingKw,moduleCount}=layout.summary;
 const unverifiedRoofs=new Set(savedScene.buildings.filter(b=>b.referenceEstimate).map(b=>b.id));
 const pendingPv=savedScene.zones.some(zone=>zone.kind==='pv'&&unverifiedRoofs.has(zone.buildingId));
 const qualified=made&&savedScene.calibration.confirmed&&!pendingPv&&drawingKw>0&&moduleCount>0;
 const result={version:1,draft,capacity:{pvKw:qualified?drawingKw:null,moduleCount,qualified}};
 if(!outputs)return result;
 if(gesture||shapeDrag||stairDrag||marquee||draftScene||visionPreview||tool||referenceDrag)throw Error('先完成正在进行的编辑，再保存设计成果。');
 const gallery=renderGallery.getMedia();
 const images=renderGalleryImages(gallery);
 const references=referencePanel.getReferences();
 let png=gallery.views[0]?.image??null,glb=null;
 if(viewport?.ready){
  viewport.renderScene(savedScene,layout,{sun:sun(),layoutOnly:false});
  const root=viewport.getVisual();
  const [snapshot,binary]=await Promise.all([viewport.exportPng({clean:true}),new GLTFExporter().parseAsync(root,{binary:true,onlyVisible:true})]);
  png=await captionedPng(snapshot,savedScene);glb=new Blob([binary],{type:'model/gltf-binary'});
  refresh();
 }
 if(token!==restoreToken||savedScene!==scene||loadingDesign||removal!==referenceRemoval)throw Error('设计草稿已变化，请重新保存。');
 return {...result,outputs:{png,glb,images,topology:buildSiteDiagram(savedScene,layout,'topology'),wiring:buildSiteDiagram(savedScene,layout,'wiring')},
  media:{references:copy(references),gallery}};
}
async function buildHostProposal(){
 ensureScope();
 if(dimsBase)commitDimensions();
 if(!scene.calibration.confirmed)throw Error('请先确认场地米制尺寸。');
 const input=scene.zones.some(zone=>zone.kind==='pv')?scene:autoPlaceRoofPv(scene).scene;
 if(input.zones.some(zone=>zone.kind==='pv'&&input.buildings.some(building=>building.id===zone.buildingId&&building.referenceEstimate)))
  throw Error('请先核对光伏区域所用的建筑尺寸和朝向。');
 buildSceneProposal(input);
 return getDesign({outputs:false});
}
function placeProduct(input){
 ensureScope();
 const model=siteProductModel(input,input?.kind,input?.productId);
 if(!model||model.kind==='pv'||model.kind==='auxiliary'||model.kind==='terminal'||visionPreview||gesture||shapeDrag||draftScene||tool||renderGallery.isBusy())
  throw Error('请先完成当前编辑。');
 selectStep('devices');
 startTool(model.kind==='storage'?'storage-device':model.kind);
 tool.visual=model;
 notice('点选放置 '+model.productId+'，右键或 Esc 取消。');
}
async function setModuleProduct({widthMm,lengthMm,watts,visual}={}){
 ensureScope();
 const settings={moduleW:widthMm/1000,moduleD:lengthMm/1000,moduleWatt:watts};
 if(![widthMm,lengthMm,watts].every(value=>Number.isFinite(value)&&value>0))
  throw Error('请填写正确的组件规格。');
 const model=siteProductModel(visual,'pv',visual?.productId);
 if(visual&&(!model||model.sizeMm[0]!==widthMm||model.sizeMm[2]!==lengthMm))
  throw Error('组件外形与目录版本不匹配。');
 if(Object.entries(settings).every(([name,value])=>scene.settings[name]===value)
    &&JSON.stringify(model)===JSON.stringify(scene.settings.moduleVisual))return;
 if(model)settings.moduleVisual=model;
 if(dimsBase)commitDimensions();
 if(visionPreview)throw Error('请先确认或取消识别候选。');
 if(model)selectStep('devices');
 replaceSetting(settings,'已换成所选组件。');
 $('module-width').value=settings.moduleW;$('module-depth').value=settings.moduleD;$('module-watts').value=watts;
}
$('new-blank').onclick=()=>{loadDraftData(newScene(),{save:false});updateRecents();notice('已打开空白场景。已有自动保存的草稿可在「最近草稿」切回。');};
$('recent-drafts').onchange=attempt(()=>{const saved=readDraft($('recent-drafts').value);if(saved){loadDraftData(saved,{restoring:true});notice('已打开最近的本地草稿。');}});
$('open-draft').onchange=attempt(async e=>{
 const f=e.target.files?.[0];if(!f||f.size>5*1024*1024)throw Error('请打开有效的场景草稿（小于 5 MB）。');
 const v=JSON.parse(await f.text()),nextId=newScene().id;
 if(v.schema==='yhc.site.canvas.v1'){v.scene.id=nextId;delete v.refs;}else v.id=nextId;
 loadDraftData(v);e.target.value='';notice('已导入为新的本地草稿。旧草稿未被覆盖。');
});
async function captureView({framed=false}={}){
 if(galleryPending)throw Error('请等待已保存视图加载。');
 if(mode!=='3d')throw Error(oneClick?'请切换到 3D 视图再出图。':'请切换到 3D 视图，再保存当前视角。拓扑和接线图仍可导出 SVG。');
 if(gesture||shapeDrag||stairDrag||marquee||draftScene||visionPreview||tool||referenceDrag)throw Error('先完成正在进行的编辑，再保存当前视图。');
 if(!renderGallery||!viewport?.ready)throw Error('当前浏览器无法准备视图。');
 finishReferenceAlignment();
 const savedScene=scene,scopeToken=restoreToken;
 await new Promise(ok=>requestAnimationFrame(ok));
 if(savedScene!==scene||scopeToken!==restoreToken||mode!=='3d')return;
 const activeView=camera, savedLayout=layoutFor(savedScene), cameraData={...viewport.getCameraSnapshot?.(),sun:sun()};
 const capture={clean:true,aiReference:true};
 const [out,standardView,regions]=await Promise.all([
  viewport.exportPng({...capture,framed}),
  ...(framed?[viewport.exportPng({...capture,standard:true}),viewport.exportPng({...capture,regions:true})]:[])
 ]);
 const png=out instanceof Blob?out:typeof out==='string'?await (await fetch(out)).blob():null;
 if(!png)throw Error('当前浏览器无法保存视图。');
 if(savedScene!==scene||scopeToken!==restoreToken)return;
 autoSave();
 return {png,camera:cameraData,view:activeView,scene:savedScene,layout:savedLayout,
  ...(framed&&{framing:{standardView,regions}})};
}
async function saveView(){
 const view=await captureView();
 if(view){
  const scope=restoreToken,image=await captionedPng(view.png,view.scene);
  if(view.scene!==scene||scope!==restoreToken)throw Error('设计已变化，请重新保存。');
  return renderGallery.save({...view,png:image});
 }
}
// The image can leave the editor. Archived images and AI reference captures stay untouched.
function modelCaption(snapshot){
 return [snapshot.settings?.moduleVisual,...snapshot.devices.map(d=>d.visual)].some(Boolean)?'示意图，仅供方案沟通':'';
}
async function captionedPng(blob,snapshot){
 const caption=modelCaption(snapshot);
 if(!caption)return blob;
 const bitmap=await createImageBitmap(blob);
 try{
  const canvas=document.createElement('canvas');
  const fontSize=Math.max(13,Math.min(26,Math.round(bitmap.width/78)));
  const font='500 '+fontSize+'px "Microsoft YaHei",sans-serif';
  const padding=Math.ceil(fontSize*1.1),lineHeight=Math.ceil(fontSize*1.55);
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('无法生成模型说明，请重新导出。');
  ctx.font=font;
  const lines=[];
  let line='';
  for(const part of caption.split('  ·  ')){
   const next=line?line+'  ·  '+part:part;
   if(line&&ctx.measureText(next).width>bitmap.width-2*padding){lines.push(line);line=part;}
   else line=next;
  }
  lines.push(line);
  canvas.width=bitmap.width;
  canvas.height=bitmap.height+lineHeight*lines.length+padding;
  ctx.drawImage(bitmap,0,0);
  ctx.fillStyle='#163645';ctx.fillRect(0,bitmap.height,canvas.width,canvas.height-bitmap.height);
  ctx.fillStyle='#f5fbfc';ctx.font=font;ctx.textBaseline='middle';
  lines.forEach((text,i)=>ctx.fillText(text,padding,bitmap.height+padding/2+lineHeight*(i+.5),Math.max(1,bitmap.width-2*padding)));
  return await new Promise((ok,fail)=>canvas.toBlob(blob=>blob?ok(blob):fail(Error('无法导出带模型说明的图片。')),'image/png'));
 }finally{bitmap.close();}
}
for(const e of all('[data-export]'))e.onclick=attempt(async()=>{
 if(gesture||shapeDrag||stairDrag||marquee||draftScene||visionPreview||referenceDrag)throw Error('先完成正在进行的编辑，再导出。');
 finishReferenceAlignment();
 const kind=e.dataset.export==='current'?(mode==='3d'?'png':mode):e.dataset.export;
 if(kind==='png'){if(mode!=='3d')setMode('3d');
 await new Promise(ok=>requestAnimationFrame(ok));const source=scene,scope=restoreToken;const out=await viewport?.exportPng();const blob=typeof out==='string'?await (await fetch(out)).blob():out;if(!blob)throw Error('当前浏览器无法导出 PNG。');const image=await captionedPng(blob,source);
 if(source!==scene||scope!==restoreToken)throw Error('设计已变化，请重新导出。');
 exportFile(stem()+'.png',image,'image/png');}
 else if(kind==='glb'){const root=viewport?.getVisual();if(!root)throw Error('当前浏览器无法准备 3D 模型。');exportFile(stem()+'.glb',await new GLTFExporter().parseAsync(root,{binary:true,onlyVisible:true}),'model/gltf-binary');}
 else exportFile(stem()+'-'+kind+'.svg',buildSiteDiagram(scene,layoutFor(scene),kind),'image/svg+xml');
 notice('已导出。');
});
$('inline-length').onsubmit=e=>{e.preventDefault();attempt(applyEdgeLength)();};
edgeInput().onchange=attempt(applyEdgeLength);
bindHandle($('move-handle'),'move');bindHandle($('rotate-handle'),'rotate');
document.addEventListener('keydown',e=>{
 if(oneClick&&document.querySelector('.site-render-modal[open]'))return;
 if(e.key==='Escape'){cancelTool();select(null);return;}
 if(referenceEdit)return;
 if(e.target?.matches?.('input,textarea,select,[contenteditable], [contenteditable] *')||e.target?.isContentEditable)return;
 if(e.key==='Delete'&&canDelete()&&!tool&&!gesture&&!shapeDrag&&!stairDrag&&!marquee){e.preventDefault();removeSelected();return;}
 if(e.key.toLowerCase()==='z'&&(e.ctrlKey||e.metaKey)){e.preventDefault();undo();}
 if(e.key==='Enter'&&tool&&isShapeTool(tool.kind)&&shapeKind==='line'){e.preventDefault();attempt(()=>addZone())();}
});
try{viewport=createViewport($('viewport'),{onPointer:pointer,onCamera:placeOverlays});}catch(e){notice('3D 画布无法启动：'+e.message,true);}
referencePanel=bindReferencePanel({host:$('reference-panel-host'),getScene:()=>scene,onView:view=>{
 if(orthographicViews.includes(view)){startReferenceAlignment(view);return;}
 cancelTool();setCamera(view);
 if(view==='angle'){const f=referencePanel?.getDisplayReference?.(view)?.file;if(f)attempt(()=>loadPhoto(view,{files:[f]},true))();}
 savePreference();},
 onOrthographicFile:(view,file,survey)=>loadPhoto(view,{files:[file]},false,survey),onApply:(proposed,warnings)=>{if(stage!=='building'||gesture||shapeDrag||dimsBase)throw Error('请先完成正在画的内容。');cancelTool();commit(proposed,{message:'已加入识别出的建筑，原来画的都还在。',warnings});},
 onPreview:preview=>{if(stage!=='building'&&preview)return;visionPreview=preview?validateSite(preview):null;
  if(visionPreview){cancelTool();selection.clear();setCamera('angle');notice('这是识别结果的预览，确认后才会加入。');}
  refresh();if(visionPreview)requestAnimationFrame(()=>viewport?.fit());},
 onOpacity:opacity=>{referenceOpacity=opacity;if(opacity===0)finishReferenceAlignment();viewport?.setReferenceOpacity?.(opacity);autoSave();},
 onChanged:()=>autoSave(),onNotice:notice});
renderGallery=bindRenderGallery({host:$('render-gallery'),getScope:()=>scene.id,onNotice:notice,onChanged:()=>emitChange(),
 ...(oneClick&&{captureView})});
const saveViewButton=$('save-view');
if(oneClick){
 saveViewButton.replaceChildren(element('span','一键出效果图'),element('small','当前视角'));
 saveViewButton.classList.add('site-render-current');
}
saveViewButton.onclick=attempt(oneClick?renderGallery.renderCurrent:saveView);
if(embedded){
 editorHost.inert=true;
 for(const control of all('[data-standalone]'))control.hidden=true;
 saveBadge('正在打开…');
 window.yhcV62Editor=Object.freeze({
  loadDesign,restoreSavedGallery,getDesign,flushDraft,buildProposal:buildHostProposal,setModuleProduct,placeProduct,isRendering:renderGallery.isBusy,
  async setReferenceImage(file){
   ensureScope();
   if(!file||typeof file.arrayBuffer!=='function')throw Error('请先选择平面参考图。');
   $('reference-fold').open=true;
   const extension={'image/png':'.png','image/jpeg':'.jpg'}[file.type]??'';
   const name=file.name||'reference';
   await referencePanel.setReferenceImage(new File([file],/\.[\w]+$/.test(name)?name:name+extension,{type:file.type}));
  },
  previewRecognition(candidate,expectedRevision){ensureScope();
   if(expectedRevision!==undefined&&expectedRevision!==scene.revision)throw Error('设计草稿已变化，请重新识别。');
   cancelTool();selectStep('building',false);$('reference-fold').open=true;referencePanel.previewRecognition(candidate);},
  applyRecognition(){ensureScope();if(!visionPreview)throw Error('请先预览当前草稿的识别候选。');return referencePanel.applyRecognition();},
  saveView(){ensureScope();return saveView();}
 });
}else{
 window.yhcSiteCanvas=Object.freeze({snapshot:()=>state(),getView:()=>({mode,camera}),previewLayout:()=>layoutFor(scene).summary});
 renderGallery.reload();
 try{const restored=readDraft();if(restored){loadDraftData(restored,{restoring:true,save:false});notice('已恢复上次自动保存的场景。');}else if(viewport?.ready)notice(emptyLabel());updateRecents();}catch(e){saveBadge('未能读取本地草稿');notice(e.message,true);}
}
if(viewport?.error)notice(viewport.error,true);
globalThis.addEventListener?.('pagehide',()=>{if(dimsBase)commitDimensions();});
refresh();
