import {appendSceneVision,parseSceneVision,sceneVisionToken,SCENE_VISION_SCHEMA} from './site-canvas-vision.js';
import {readReference,storeReference} from './site-canvas-storage.js';
import {validateImageBuffer,validateGLB} from './site-workbench-import.js';
import {prepareSurveyImage} from './site-survey.js';
import {createSiteAiRequest} from './site-canvas-ai-request.js';

const VIEW_NAMES={top:'航拍/平面',left:'左视图',right:'右视图',angle:'透视图',glb:'GLB 模型'};
const views=Object.keys(VIEW_NAMES),orthos=new Set(['top','left','right']);
const extraViews=Array.from({length:8},(_,i)=>'extra-'+(i+1));
const imageViews=[...views.filter(view=>view!=='glb'),...extraViews];
const allViews=[...views,...extraViews];
const viewName=view=>VIEW_NAMES[view]??'更多图 '+view.slice(6);
const MAX_FILE=30*1024*1024;
function chooseGlbLimit(buffer){
 const v=new DataView(buffer),end=v.getUint32(12,true)+20;
 const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,end-20)));
 const arrays=['accessors','nodes','materials','textures','images','meshes','scenes','animations','skins','cameras'];
 if(arrays.some(k=>json[k]!==undefined&&(!Array.isArray(json[k])||json[k].length>3000)))throw Error('模型节点或资源过多。');
 if((json.images?.length??0)>24||(json.accessors??[]).reduce((n,a)=>n+(Number.isInteger(a?.count)&&a.count>=0?a.count:Infinity),0)>2e6)throw Error('模型超过本地参考预览复杂度上限。');
 if((json.extensionsRequired??[]).some(name=>!['KHR_materials_unlit','KHR_texture_transform','KHR_mesh_quantization','KHR_materials_emissive_strength','KHR_materials_specular'].includes(name)))throw Error('参考模型仅支持本地可解码的自包含 GLB。');
 const nodes=json.nodes??[], parents=new Set(),active=new Set(),finished=new Set();
 if(nodes.some(n=>!n||typeof n!=='object'||(n.children!==undefined&&!Array.isArray(n.children))))throw Error('模型节点格式无效。');
 for(const node of nodes)for(const child of node.children??[]){
  if(!Number.isInteger(child)||child<0||child>=nodes.length||parents.has(child))throw Error('模型节点引用无效。');
  parents.add(child);
 }
 function walk(i,depth){
  if(depth>64||active.has(i))throw Error('模型层级过深或有循环。');
  if(finished.has(i))return;active.add(i);for(const child of nodes[i].children??[])walk(child,depth+1);
  active.delete(i);finished.add(i);
 }
 for(let i=0;i<nodes.length;i++)if(!parents.has(i))walk(i,0);
 if(finished.size!==nodes.length)throw Error('模型节点有循环。');
 return json;
}
export async function inspectReferenceAsset(view,file){
 if(!allViews.includes(view)||!file||file.size>MAX_FILE||typeof file.arrayBuffer!=='function')throw Error('参考文件无效或超过 30 MB。');
 const buffer=await file.arrayBuffer();
 if(view==='glb'){
  const info=validateGLB(buffer,{name:file.name,maxBytes:MAX_FILE});
  if(info.requiresLocalDecoder)throw Error('请导出自包含 GLB，并关闭 Draco、Meshopt 或 KTX2 压缩。');
  chooseGlbLimit(buffer);
  if(!info.meshCount||info.requiresLocalDecoder)throw Error('请提供含网格、无需额外解码器的自包含 GLB。');
  return info;
 }
 return validateImageBuffer(buffer,{name:file.name,maxBytes:MAX_FILE});
}
export function buildSceneVisionRequest(records) {
 const images=renderReferences(records).filter(({view})=>view==='top');
 if(!images.length)throw Error('请先选择平面参考图。');
 return {task:'infer-scene-assets-only',schema:SCENE_VISION_SCHEMA,scale:'approximate',images};
}
const renderReferences=records=>imageViews.filter(view=>records.has(view)).map(view=>({view,file:records.get(view).file}));
async function decodeGlb(file){
 const THREE=await import('./vendor/three.module.js');
 const {GLTFLoader}=await import('./vendor/loaders/GLTFLoader.js');
 const manager=new THREE.LoadingManager();
 manager.setURLModifier(url=>{
  if(!/^blob:|^data:image\/(?:png|jpeg|webp);base64,/i.test(url))throw Error('模型包含非本地资源。');
  return url;
 });
 const model=(await new GLTFLoader(manager).parseAsync(await file.arrayBuffer(),'')).scene;
 model.traverse(o=>{
  if(o.isMesh&&(!o.geometry?.attributes?.position||[...o.position,...o.scale,...o.quaternion.toArray()].some(x=>!Number.isFinite(x))))throw Error('参考模型含无效几何。');
 });
 return {THREE,model};
}
function disposeModel(root){
 root?.traverse?.(o=>{
  o.geometry?.dispose?.();
  for(const mat of [o.material].flat().filter(Boolean)){
   for(const t of Object.values(mat))if(t?.isTexture){t.source?.data?.close?.();t.dispose();}
   mat.dispose?.();
  }
 });
}
async function miniPreview(host,THREE,model){
 const {OrbitControls}=await import('./vendor/controls/OrbitControls.js');
 const bounds=new THREE.Box3().setFromObject(model);
 if(bounds.isEmpty()||bounds.min.toArray().concat(bounds.max.toArray()).some(n=>!Number.isFinite(n)))throw Error('参考模型没有可显示的有效范围。');
 const scene=new THREE.Scene(),view=new THREE.PerspectiveCamera(46,2,.01,10000);
 const {createSceneRenderer}=await import('./scene-quality.js');
 const renderer=createSceneRenderer(THREE,{antialias:true});
 try{
  renderer.setSize(510,260,false);renderer.domElement.style.cssText='width:100%;height:auto;border-radius:6px;';
  scene.background=new THREE.Color(0xe2edf1);scene.add(model,new THREE.HemisphereLight(0xffffff,0x647887,2.4));
  const light=new THREE.DirectionalLight(0xffffff,2.2);light.position.set(9,12,7);scene.add(light);
  const center=bounds.getCenter(new THREE.Vector3()),span=Math.max(.1,bounds.getSize(new THREE.Vector3()).length());
  view.near=span*.001;view.far=span*100;view.updateProjectionMatrix();view.position.copy(center).add(new THREE.Vector3(1,.75,1).multiplyScalar(span));
  const controls=new OrbitControls(view,renderer.domElement);controls.target.copy(center);controls.update();host.replaceChildren(renderer.domElement);
  const draw=()=>renderer.render(scene,view);draw();controls.addEventListener('change',draw);
  return ()=>{controls.dispose();renderer.dispose();renderer.forceContextLoss?.();renderer.domElement.remove();};
 }catch(error){renderer.dispose();throw error;}
}
/** Local files remain on the device unless the user asks a named connected host provider to process the images. */
export function bindReferencePanel({host,getScene,onView,onOrthographicFile,onApply,onPreview,onReferenceModel,onNotice,onChanged,onOpacity,
 storage={get:readReference,put:storeReference}}={}){
 const doc=host?.ownerDocument;if(!doc?.createElement)return {restore(){},destroy(){},setOpacity(){},getRenderReferences:()=>[],getDisplayReference:()=>null};
 const n=(tag,text)=>{const e=doc.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
 const button=(text,fn)=>{const e=n('button',text);e.type='button';e.onclick=fn;return e;};
 const renderStatus=(text,error=false)=>{status.textContent=text;onNotice?.(text,error);};
 const grid=n('div');grid.className='site-reference-grid';grid.setAttribute('aria-label','实景参考入口');
 const status=n('p');status.className='quiet';status.setAttribute('aria-live','polite');
 const controls=n('div');controls.className='site-reference-controls';
 const result=n('div');result.className='site-reference-result';
 const dialog=n('dialog');dialog.className='site-reference-modal';dialog.setAttribute('aria-label','实景参考图图库');dialog.hidden=true;
 const header=n('header'),heading=n('strong','实景参考图'),close=button('关闭',closeGallery);header.append(heading,close);
 const gallery=n('div');gallery.className='site-reference-gallery';
 const modalStatus=n('p');modalStatus.className='quiet';modalStatus.setAttribute('role','status');modalStatus.hidden=true;
 const preview=n('div');preview.hidden=true;preview.className='site-reference-preview';
 dialog.append(header,gallery,modalStatus,preview);
 const records=new Map(),cells=new Map(),inputs=new Map(),uploads=new Map(),orthographicWrites=new Set();let generation=0,draftEpoch=0,disposed=false,model=null,stopModel=null,previewVersion=0,ownerId=null,extraEpoch=null;
 const clearPreview=()=>{
  previewVersion++;
  stopModel?.();stopModel=null;
  onReferenceModel?.(null);
  disposeModel(model);model=null;
  preview.hidden=true;preview.replaceChildren();
 };
 function closeGallery(){
  clearPreview();
  if(dialog.open&&dialog.close)dialog.close();
  dialog.hidden=true;modalStatus.hidden=true;
 }
 dialog.onclose=()=>{if(dialog.open)return;clearPreview();dialog.hidden=true;modalStatus.hidden=true;};
 dialog.onclick=e=>{
  if(e.target!==dialog)return;
  const box=dialog.getBoundingClientRect?.();
  if(box&&(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom))closeGallery();
 };
 function openGallery(){
  if(dialog.open)return;
  updateGallery();
  dialog.hidden=false;
  if(dialog.showModal)dialog.showModal();
 }
 const clearRecord=view=>{const old=records.get(view);if(old?.url)URL.revokeObjectURL(old.url);records.delete(view);};
 const current=()=>getScene?.();
 const matchesOwner=()=>!disposed&&ownerId===current()?.id;
 function setTile(tile,view,rec){
  const name=viewName(view);
  tile.setAttribute('data-view',view);
  tile.setAttribute('aria-label',rec?name+'：'+rec.file.name:name);
  tile.title=rec?'查看 '+rec.file.name:'选择'+name+'文件';
  tile.replaceChildren(n('span',name));
  if(!rec)return;
  if(view==='glb'){
   const icon=n('small','◇ '+rec.info.meshCount+' 个网格');icon.setAttribute('aria-hidden','true');tile.append(icon);
  }else{
   const image=n('img');image.src=rec.url;image.alt='';tile.append(image);
  }
 }
 function setRecord(view,file,info){
  clearRecord(view);
  records.set(view,{file,info,...(view==='glb'?{}:{url:URL.createObjectURL(file)})});
  if(cells.has(view))setTile(cells.get(view),view,records.get(view));
  updateGallery();
 }
 function updateGallery(){
  const items=[...views,...extraViews.filter(view=>records.has(view))];
  const rows=items.map(view=>{
   const wrap=n('div');wrap.className='site-reference-gallery-item';
   const tile=button('',run(()=>records.has(view)?show(view):inputs.get(view).click()));tile.className='site-reference-tile';
   setTile(tile,view,records.get(view));wrap.append(tile);
   if(records.has(view)){
    const replace=button('更换',()=>inputs.get(view).click());replace.setAttribute('aria-label','更换'+viewName(view));
    wrap.append(replace);
   }
   return wrap;
  });
  const addMore=button('＋ 添加更多图',()=>extraInput.click());addMore.className='site-reference-tile';
  addMore.setAttribute('aria-label','添加更多图');addMore.disabled=extraViews.every(view=>records.has(view));rows.push(addMore);
  gallery.replaceChildren(...rows);
  const extras=extraViews.filter(view=>records.has(view));
  more.replaceChildren(n('span','更多图'+(extras.length?' · '+extras.length:'')));
  if(extras.length){
   const image=n('img');image.src=records.get(extras[0]).url;image.alt='';more.append(image);
  }
 }
 function feedback(message,error){
  renderStatus(message,error);
  modalStatus.textContent=message;modalStatus.hidden=false;
 }
 async function changeOrthographic(view,change){
  const key=ownerId+'|'+view;
  if(orthographicWrites.has(key))throw Error('此视角的参考图正在修改，请稍后再试。');
  orthographicWrites.add(key);
  try{return await change();}finally{orthographicWrites.delete(key);}
 }
 function useAsset(view,file,strict=false){
  const load=()=>loadAsset(view,file,strict);
  return orthos.has(view)?changeOrthographic(view,load):load();
 }
 async function removeOrthographic(view){
  if(!orthos.has(view)||!matchesOwner())return false;
  const active=ownerId,epoch=draftEpoch;
  return changeOrthographic(view,async()=>{
   await storage.put(active,view,null);
   if(!matchesOwner()||epoch!==draftEpoch)return false;
   uploads.set(view,(uploads.get(view)??0)+1);
   generation++;result.replaceChildren();onPreview?.(null);
   clearRecord(view);setTile(cells.get(view),view);updateGallery();
   renderStatus('已删除'+viewName(view)+'参考图。');
   return true;
  });
 }
 async function loadAsset(view,file,strict){
  if(!file||disposed)return;
  const active=current()?.id;if(ownerId!==active)return;
  const request=(uploads.get(view)??0)+1,epoch=draftEpoch;
  uploads.set(view,request);generation++;result.replaceChildren();onPreview?.(null);
  const allowed=()=>matchesOwner()&&request===uploads.get(view)&&epoch===draftEpoch;
  let survey=null,told=null;
  if(view!=='glb')({file,...survey}=await prepareSurveyImage(file));
  const info=await inspectReferenceAsset(view,file);
  if(!allowed())return;
  if(orthos.has(view)&&onOrthographicFile)told=await onOrthographicFile(view,file,survey);
  else if(view!=='glb'&&typeof globalThis.Image==='function'){
   const img=new Image(),url=URL.createObjectURL(file);
   try{
    img.src=url;await img.decode();
    if(img.naturalWidth!==info.width||img.naturalHeight!==info.height)throw Error('参考图尺寸校验不一致。');
   }catch{throw Error('参考图无法解码，请重新导出 PNG 或 JPEG。');}finally{URL.revokeObjectURL(url);}
  }
  if(!allowed())return;
  clearPreview();setRecord(view,file,info);onChanged?.();
  try{if(active)await storage.put(active,view,file);}catch(error){if(allowed())feedback('已载入，浏览器未能保留该参考文件，重开后需重选。',true);if(strict)throw error;return;}
  if(allowed()){
   if(view==='angle')await onView?.('angle');
   if(allowed()){feedback(told||'已载入'+viewName(view)+'，文件仅保存在本机。');return true;}
  }
 }
 async function show(view){
  if(!matchesOwner())return;
  const rec=records.get(view);if(!rec)return;
  clearPreview();
  if(orthos.has(view)){closeGallery();onView?.(view);return;}
  if(view==='angle'||view==='glb')onView?.('angle');
  openGallery();
  preview.hidden=false;
  const title=n('strong',viewName(view)+' · '+rec.file.name),x=button('收起预览',clearPreview),mount=n('div');
  preview.append(title,x,mount);
  if(view!=='glb'){
   const img=n('img');img.src=rec.url;img.alt=viewName(view);mount.append(img);return;
  }
  const ticket=previewVersion;
  const loaded=await decodeGlb(rec.file);
  if(ticket!==previewVersion||disposed){disposeModel(loaded.model);return;}
  model=loaded.model;
  if(onReferenceModel){await onReferenceModel(model);return;}
  const stop=await miniPreview(mount,loaded.THREE,model);
  if(ticket!==previewVersion||disposed){stop();return;}
  stopModel=stop;
 }
 const run=fn=>async()=>{try{await fn();}catch(e){feedback(e.message||String(e),true);}};
 function selectFile(view){
  if(!records.has(view))return inputs.get(view).click();
  if(view==='angle'&&matchesOwner()){closeGallery();return onView?.('angle');}
  return show(view);
 }
 const topInputs=n('div');topInputs.hidden=true;
 function fileControl(view){
  const file=n('input');file.type='file';file.accept=view==='glb'?'.glb,model/gltf-binary':'image/*';file.hidden=true;
  file.setAttribute('data-input-view',view);topInputs.append(file);inputs.set(view,file);return file;
 }
 for(const view of allViews){
  const file=fileControl(view);
  file.onchange=run(async()=>{try{await useAsset(view,file.files?.[0]);}finally{file.value='';}});
  if(!views.includes(view))continue;
  const tile=button('',run(()=>selectFile(view)));tile.className='site-reference-tile';
  setTile(tile,view);cells.set(view,tile);grid.append(tile);
 }
 const extraInput=fileControl('extra');extraInput.multiple=true;
 extraInput.onchange=run(async()=>{
  const files=Array.from(extraInput.files??[]),epoch=draftEpoch;extraInput.value='';
  if(extraEpoch===epoch)return;extraEpoch=epoch;
  try{
   const errors=[];
   for(const file of files){
    if(epoch!==draftEpoch||!matchesOwner())break;
    const free=extraViews.find(view=>!records.has(view));
    if(!free){errors.push('更多图最多可保留 '+extraViews.length+' 张。');break;}
    try{await useAsset(free,file);}catch(error){errors.push(file.name+'：'+error.message);}
   }
   if(epoch===draftEpoch&&errors.length)feedback(errors.join('；'),true);
  }finally{if(extraEpoch===epoch)extraEpoch=null;}
 });
 const more=button('更多图',openGallery);more.className='site-reference-tile';more.setAttribute('data-view','more');grid.append(more);
 function displayProposal(value,token,allowed){
  const parsed=parseSceneVision(structuredClone(value)),{scene:previewScene,warnings}=appendSceneVision(current(),parsed,token);
  if(!allowed())throw Error('当前草稿已变化，请重新预览识别结果。');
  const buildings=parsed.assets.filter(x=>x.kind==='building').length;
  const text=n('p','将新增 '+buildings+' 栋建筑、'+(parsed.assets.length-buildings)+' 个场地对象。不会替换现有对象。');
  const list=n('ul');for(const w of warnings.slice(0,20))list.append(n('li',w));
  if(warnings.length>20)list.append(n('li','另有 '+(warnings.length-20)+' 项待核对。'));
  const applyVision=()=>{
   if(!allowed())throw Error('当前草稿已变化，请重新预览识别结果。');
   if(typeof onApply!=='function')throw Error('当前编辑器无法接收草稿。');
   const {scene,warnings}=appendSceneVision(current(),parsed,token);onPreview?.(null);onApply(scene,warnings);currentProposal=null;result.replaceChildren();renderStatus('已添加识别草稿，请复核尺寸和位置。');
  };
  const apply=button('确认加入草稿',run(applyVision));
  currentProposal=applyVision;
  const cancel=button('取消预览',()=>{currentProposal=null;generation++;result.replaceChildren();onPreview?.(null);});
  result.replaceChildren(text,list,apply,cancel);onPreview?.(previewScene);
 }
 let currentProposal=null;
 function ticket(){
  const active=sceneVisionToken(current()),epoch=++generation;
  currentProposal=null;result.replaceChildren();onPreview?.(null);
  const latest=()=>!disposed&&epoch===generation;
  return {active,latest,allowed:()=>latest()&&active.id===current()?.id&&active.revision===current()?.revision};
 }
 function previewRecognition(data){
  const {active,allowed}=ticket();
  displayProposal(data,active,allowed);
 }
 function applyRecognition(){
  if(!currentProposal)throw Error('请先预览当前草稿的识别候选。');
  return currentProposal();
 }
 const recognitionRequest=createSiteAiRequest();
 const recognize=button('一键识别建模',run(async()=>{
  const provider=globalThis.window?.yhcSiteVisionProvider;
  if(typeof provider?.recognize!=='function')throw Error('独立版尚未连接 AI 视觉服务；不会发送参考图。');
  const destination=typeof provider.destination==='string'&&provider.destination.trim().slice(0,160);
  if(!destination)throw Error('视觉服务未声明接收方，未传出任何图片。');
  if(!matchesOwner())throw Error('参考图仍在切换草稿，请稍后重试。');
  const request=buildSceneVisionRequest(records);
  const draft=sceneVisionToken(current()),epoch=draftEpoch;
  const attempt=recognitionRequest.prepare(request.images[0].file,provider.billing);
  const prompt=recognitionRequest.prompt(attempt,'发送当前平面参考图给「'+destination+'」进行场景识别？');
  const approved=typeof provider.confirm==='function'
   ? await provider.confirm(prompt)
   : typeof globalThis.confirm==='function'&&globalThis.confirm(prompt);
  if(!approved||disposed||epoch!==draftEpoch||!matchesOwner()
   ||draft.id!==current()?.id||draft.revision!==current()?.revision
   ||request.images.some(({view,file})=>records.get(view)?.file!==file))return;
  const {active,allowed,latest}=ticket();result.replaceChildren(n('p','正在识别…'));
  recognitionRequest.start(attempt);
  try{
   const data=await provider.recognize(attempt.billing?{...request,billing:attempt.billing}:request);
   if(!allowed()){if(latest())result.replaceChildren();return;}
   displayProposal(data,active,allowed);
   recognitionRequest.finish(attempt);
  }catch(error){
   const failure=recognitionRequest.failure(attempt,error);
   if(latest())result.replaceChildren();
   if(allowed())throw failure;
  }
 }));
 const choice=n('select');choice.setAttribute('aria-label','参考图显示和透明度');
 for(const [value,label] of [[1,'显示'],[.5,'50%透明'],[0,'不显示']]){
  const option=n('option',label);option.value=String(value);choice.append(option);
 }
 function setOpacity(value){choice.value=String([0,.5,1].includes(value)?value:1);}
 setOpacity(1);
 choice.onchange=()=>{const opacity=Number(choice.value);if([0,.5,1].includes(opacity))onOpacity?.(opacity);};
 controls.append(recognize,choice);host.replaceChildren(grid,controls,topInputs,status,result,dialog);
 status.textContent='参考图保存在本机。经您确认，才会发送给已连接的 AI 服务。';
 ownerId=current()?.id;
 async function restore(){
  const active=current()?.id,epoch=++draftEpoch;generation++;uploads.clear();
  closeGallery();result.replaceChildren();onPreview?.(null);ownerId=active;
  for(const view of allViews){clearRecord(view);if(cells.has(view))setTile(cells.get(view),view);}
  updateGallery();
  if(!active)return;
  await Promise.all(allViews.map(async view=>{
   try{
    const file=await storage.get(active,view);if(!file||!matchesOwner()||epoch!==draftEpoch||uploads.has(view))return;
    const info=await inspectReferenceAsset(view,file);
    if(matchesOwner()&&epoch===draftEpoch&&!uploads.has(view))setRecord(view,file,info);
   }catch{}
  }));
 }
 return {restore,setOpacity,previewRecognition,applyRecognition,removeOrthographic,setReferenceImage:async file=>{
  if(!await useAsset('top',file,true))throw Error('参考图载入时草稿已切换，请重试。');
 },
  getReferences:()=>matchesOwner()?[...records].map(([view,{file}])=>({view,file})):[],
  getDisplayReference:view=>matchesOwner()&&records.has(view)&&view!=='glb'?{...records.get(view)}:null,
  destroy(){disposed=true;generation++;draftEpoch++;closeGallery();onPreview?.(null);for(const view of allViews)clearRecord(view);host.replaceChildren();}};
}
