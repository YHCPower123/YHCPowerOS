import {validateImageBuffer} from './site-workbench-import.js';
import {createSiteAiRequest} from './site-canvas-ai-request.js';
import {Box3,Frustum,Matrix4,Vector3} from './vendor/three.module.js';
import {buildingRoof,roofHeight,siteBuildingFootprint} from './site-workbench-core.js';
import {RENDER_VIEW_NAMES as VIEW_NAMES,emptyRenderGallery as empty,renderGalleryStore as localStore} from './site-canvas-storage.js?load=gallery';

const NUMS=['x','y','z','w','d','h','yaw','tilt','slope'];
const KINDS=new Set(['pcc','storage','charger','pcs','inverter','bus','grid']);
const IMAGE_BYTES=30*1024*1024,MAX_VIEWS=16,MAX_RESULTS=24;
const finite=Number.isFinite;
const pick=(obj,keys,check)=>Object.fromEntries(keys.filter(k=>check(obj?.[k])).map(k=>[k,obj[k]]));
const geom=obj=>pick(obj,NUMS,finite);
const tags=(obj,keys,values)=>pick(obj,keys,x=>values.includes(x));
const tuple=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(finite)?a.slice():undefined;
const each=(array,f)=>Array.isArray(array)?array.map(f).filter(Boolean):[];
const path=array=>{const p=each(array,p=>tuple(p,2));return p.length>=3?p:undefined;};
const roofs=['flat','shed','gable'];
const deviceKind=kind=>{
 if(kind==='storage-device')return 'storage';
 if(kind==='charger-device')return 'charger';
 return KINDS.has(kind)?kind:null;
};

function cameraProjection(camera){
 const projection=tuple(camera?.projectionMatrix,16),world=tuple(camera?.worldMatrix,16);
 if(!projection||!world)return;
 const inverse=new Matrix4().fromArray(world);
 if(!inverse.determinant())return;
 return new Matrix4().fromArray(projection).multiply(inverse.invert());
}

function renderSceneDevices(snapshot){
 const layout=snapshot?.layout,cameraMatrix=cameraProjection(snapshot?.camera);
 if(!cameraMatrix)return [];
 const positions=new Set(),devices=[];
 for(const d of [...each(layout?.placements,x=>x),...each(layout?.devices,x=>x)]){
  const kind=deviceKind(d?.kind);
  if(!kind||!finite(d.x)||!finite(d.z))continue;
  const point=new Vector3(d.x,finite(d.y)?d.y:0,d.z).applyMatrix4(cameraMatrix);
  if(![point.x,point.y,point.z].every(n=>finite(n)&&Math.abs(n)<=1))continue;
  const key=JSON.stringify([kind,d.x,d.z]);
  if(positions.has(key))continue;
  positions.add(key);
  devices.push({kind,x:Math.round((point.x+1)*50),y:Math.round((1-point.y)*50)});
  if(devices.length===8)break;
 }
 return devices;
}

function rectangularArray(modules){
 const rows=new Map();
 for(const module of modules){
  const prefix=module.zoneId+'-pv-';
  const grid=module.id.startsWith(prefix)&&/^(\d+)-(\d+)$/.exec(module.id.slice(prefix.length));
  if(!grid)return {};
  const row=Number(grid[1]),column=Number(grid[2]);
  if(!rows.has(row))rows.set(row,[]);
  rows.get(row).push(column);
 }
 const ordered=[...rows].sort(([a],[b])=>a-b),first=ordered[0][1].sort((a,b)=>a-b);
 if(!ordered.every(([row,columns],index)=>row===ordered[0][0]+index&&columns.length===first.length&&
    columns.sort((a,b)=>a-b).every((column,j)=>column===first[0]+j)))return {};
 return {rows:rows.size,columns:first.length};
}

// Facts describe the same fitted geometry and camera as the images. Identifiers,
// free-form labels, device serials and the rest of the project stay in the editor.
export function buildRenderSceneFacts({camera,scene,layout}){
 const projection=cameraProjection(camera);
 if(!projection)return;
 const frustum=new Frustum().setFromProjectionMatrix(projection),bounds=new Box3(),point=new Vector3();
 const buildings=[],buildingNumbers=new Map();
 for(const building of scene.buildings){
  if(building.mount)continue;
  const roof=buildingRoof(building),points=siteBuildingFootprint(building);
  bounds.makeEmpty();
  for(const [x,z] of points){
   bounds.expandByPoint(point.set(x,0,z));
   bounds.expandByPoint(point.set(x,roofHeight(building,x,z)??building.h,z));
  }
  if(roof!=='flat')bounds.max.y=Math.max(bounds.max.y,roofHeight(building,building.x,building.z)??building.h);
  if(!frustum.intersectsBox(bounds))continue;
  buildings.push({widthM:building.w,depthM:building.d,eaveM:building.h,roof,
   ...(roof!=='flat'&&{roofPitchDeg:building.slope})});
  buildingNumbers.set(building.id,buildings.length);
  if(buildings.length===6)break;
 }
 const arrays=[],groups=new Map(),zones=new Map(scene.zones.map(zone=>[zone.id,zone]));
 const hosts=new Map(scene.buildings.map(building=>[building.id,building]));
 const compass=degrees=>((degrees%360)+360)%360;
 for(const module of layout.modules){
  const radius=Math.hypot(module.w,module.d)/2;
  bounds.min.set(module.x-radius,module.y-radius,module.z-radius);
  bounds.max.set(module.x+radius,module.y+radius,module.z+radius);
  if(!frustum.intersectsBox(bounds))continue;
  const host=hosts.get(zones.get(module.zoneId)?.buildingId);
  const azimuthDeg=compass(180-module.yaw+(module.tilt<0?180:0));
  let roofAspectDeg;
  if(host&&buildingRoof(host)==='gable'){
   const yaw=(host.yaw??0)*Math.PI/180;
   const localZ=(module.x-host.x)*Math.sin(yaw)+(module.z-host.z)*Math.cos(yaw);
   roofAspectDeg=compass((localZ<0?0:180)-(host.yaw??0));
  }
  const key=JSON.stringify([module.zoneId,module.w,module.d,module.tilt,module.mountHeight,module.rackType,azimuthDeg,roofAspectDeg]);
  if(!groups.has(key))groups.set(key,{modules:[],azimuthDeg,roofAspectDeg,buildingNumber:buildingNumbers.get(host?.id)});
  groups.get(key).modules.push(module);
 }
 for(const {modules,azimuthDeg,roofAspectDeg,buildingNumber} of groups.values()){
  const {w,d,tilt,mountHeight,rackType,zoneId}=modules[0];
  arrays.push({panelCount:modules.length,widthM:w,depthM:d,tiltDeg:Math.abs(tilt),clearanceM:mountHeight,
   rack:rackType,onRoof:Boolean(zones.get(zoneId)?.buildingId),azimuthDeg,
   ...(roofAspectDeg!==undefined&&{roofAspectDeg}),...(buildingNumber!==undefined&&{buildingNumber}),...rectangularArray(modules)});
  if(arrays.length===8)break;
 }
 return {calibrated:scene.calibration.confirmed,buildings,arrays};
}

export function makeRenderSnapshot({camera,view,scene,layout}){
 if(!Object.hasOwn(VIEW_NAMES,view))throw Error('请切换到 3D 视图再保存当前视图。');
 const projections=['orthographic','perspective'];
 const snapshot={view,camera:{
  ...pick(camera,['zoom','fov','near','far','left','right','bottom','top'],finite),
  ...tags(camera,['kind','projection'],projections),
  ...pick(camera,['orthographic'],x=>typeof x==='boolean'),
  ...Object.fromEntries(['position','target','up'].map(k=>[k,tuple(camera?.[k],3)]).filter(([,v])=>v)),
  ...Object.fromEntries(['projectionMatrix','worldMatrix'].map(k=>[k,tuple(camera?.[k],16)]).filter(([,v])=>v)),
  ...(camera?.viewContext&&{viewContext:{...camera.viewContext}}),
  sun:{...pick(camera?.sun,['time'],n=>finite(n)&&n>=0&&n<=24),...tags(camera?.sun,['weather'],['sunny','cloudy','rain'])}
 },layout:{
  buildings:each(scene?.buildings,b=>{
   const p=b?.profile;
   return {...geom(b),...tags(b,['type'],[...roofs,'office','carport','freeform']),
    ...tags(p,['category'],['factory','house','office','carport']),...tags(p,['roof'],roofs),
    ...pick(p,['floors','floorHeight'],finite),...pick(p,['parapet'],x=>typeof x==='boolean'),
    colors:pick(p?.colors,['roof','wall','door','window'],x=>typeof x==='string'&&/^#[\da-f]{6}$/i.test(x)),
    outline:path(b?.outline),
    stairwell:p?.stairwell?{...geom(p.stairwell),...tags(p.stairwell,['roof','roofType','type'],roofs)}:undefined,
    openings:each(p?.openings,o=>({...geom(o),...pick(o,['offset','bottom'],finite),...tags(o,['kind'],['door','window']),...tags(o,['face'],['south','north','east','west'])}))
   };
  }),
  environment:each(scene?.environment,e=>({...geom(e),...tags(e,['kind'],['grass','hedge','tree','road']),
   outline:path(e.outline??e.shape?.vertices??e.shape?.points)
  })),
  pvModules:each(layout?.modules,geom),
  placements:each(layout?.placements,p=>KINDS.has(p?.kind)?{...geom(p),kind:p.kind}:null),
  devices:each(scene?.devices,d=>deviceKind(d?.kind)?{...geom(d),kind:deviceKind(d.kind)}:null)
 }};
 return snapshot;
}

export async function assertRenderImage(blob,{pngOnly=false,decode=true}={}){
 if(typeof blob?.arrayBuffer!=='function'||!(pngOnly?['image/png']:['image/png','image/jpeg']).includes(blob.type)||!blob.size||blob.size>IMAGE_BYTES)
  throw Error('需要有效的 PNG 或 JPEG 图片文件（不超过 30 MB）；不接受图片链接。');
 let meta;
 try{meta=validateImageBuffer(new Uint8Array(await blob.arrayBuffer()),{maxBytes:IMAGE_BYTES});}catch{throw Error('图片格式无效或已损坏。');}
 if(meta.format!==(blob.type==='image/png'?'png':'jpeg'))throw Error('图片的格式与内容不一致。');
 if(decode&&typeof globalThis.createImageBitmap==='function'){
  try{const image=await globalThis.createImageBitmap(blob);image.close();}catch{throw Error('无法解码图片文件。');}
 }
 return meta;
}

const validScope=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(id);
const randomID=()=>globalThis.crypto?.randomUUID?.()??(Date.now().toString(36)+Math.random().toString(36).slice(2));
const datetime=ts=>new Date(ts).toLocaleString('zh-CN',{hour12:false});
async function imageDigest(image){
 const digest=await crypto.subtle.digest('SHA-256',await image.arrayBuffer());
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

async function prepareSitePhoto(file,doc){
 await assertRenderImage(file,{decode:false});
 const bitmap=await createImageBitmap(file);
 try{
  const canvas=doc.createElement('canvas'),scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const paint=canvas.getContext('2d',{alpha:false});
  paint.fillStyle='#fff';paint.fillRect(0,0,canvas.width,canvas.height);
  paint.drawImage(bitmap,0,0,canvas.width,canvas.height);
  return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('无法读取现场照片。')),'image/jpeg',.82));
 }finally{bitmap.close();}
}

export async function validateRenderGallery(value){
 if(!Array.isArray(value?.views)||!Array.isArray(value?.results)||value.views.length>MAX_VIEWS+MAX_RESULTS||value.results.length>MAX_RESULTS)
  throw Error('效果图库记录无效。');
 const viewIds=new Set();
 const resultIds=new Set();
 for(const view of value.views){
  if(!validScope(view?.id)||viewIds.has(view.id)||!Number.isFinite(view.at)||!Object.hasOwn(VIEW_NAMES,view.snapshot?.view))
   throw Error('已保存视图记录无效。');
  await assertRenderImage(view.image,{pngOnly:true,decode:false});
  viewIds.add(view.id);
 }
 for(const result of value.results){
  if(!validScope(result?.id)||resultIds.has(result.id)||!viewIds.has(result.sourceViewId)||
    !Number.isFinite(result.at)||!Object.hasOwn(VIEW_NAMES,result.view))throw Error('AI 效果图记录无效。');
  await assertRenderImage(result.image,{decode:false});
  resultIds.add(result.id);
 }
 return value;
}

export async function replaceRenderGallery(scope,value,{ifEmpty=false}={}){
 if(!validScope(scope))throw Error('效果图库编号无效。');
 await localStore.update(scope,current=>ifEmpty&&(current.views.length||current.results.length)?current:value);
}

export function bindRenderGallery({host,getScope,onNotice=()=>{},onChanged=()=>{},store=localStore,browser=globalThis.window,captureView}){
 const doc=host.ownerDocument;
 const el=(tag,text,cls)=>{const node=doc.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
 const btn=(text,fn,cls)=>{const node=el('button',text,cls);node.type='button';node.onclick=fn;return node;};
 const urls=new Set(),URLApi=globalThis.URL;
 const objectURL=blob=>{const url=URLApi.createObjectURL(blob);urls.add(url);return url;};
 const revoke=url=>{if(url&&urls.delete(url))URLApi.revokeObjectURL(url);};
 const img=(blob,alt)=>{const node=el('img');node.src=objectURL(blob);node.alt=alt;node.loading='lazy';return node;};
 const status=el('p','', 'site-render-status');status.setAttribute('aria-live','polite');
 const views=el('div',undefined,'site-render-grid'),results=el('div',undefined,'site-render-grid');
 const modal=el('dialog',undefined,'site-render-modal');
 modal.setAttribute('aria-labelledby','site-render-dialog-title');
 const title=el('h3');title.id='site-render-dialog-title';
 const picture=el('img');const close=btn('关闭',()=>modal.close());
 const download=el('a','下载图片');const modalTools=el('div',undefined,'site-render-modal-tools');
 modalTools.append(download,close);modal.append(title,picture,modalTools);
 let isDestroyed=false,gen=0,scope=null,data=empty(),selected=null,busy=false,modalUrl=null,pair=null,retryView=null;
 let photo=null,photoReading=false;
 const photoTools=el('div',undefined,'button-row');
 const photoInput=el('input');photoInput.type='file';photoInput.accept='image/png,image/jpeg';photoInput.hidden=true;
 const selectPhoto=btn('添加现场照片',()=>photoInput.click());
 const removePhoto=btn('移除照片',()=>{photo=null;updatePhotoTools();});
 const updatePhotoTools=()=>{
  photoTools.hidden=browser?.yhcSiteRenderProvider?.geometryReferences!==true;
  selectPhoto.disabled=removePhoto.disabled=busy||photoReading;
  selectPhoto.textContent=photoReading?'正在读取照片…':photo?'更换现场照片':'添加现场照片';
  removePhoto.hidden=!photo;
 };
 photoInput.onchange=async()=>{
  const file=photoInput.files?.[0],key=scope,t=gen;
  photoInput.value='';
  if(!file||busy||photoReading)return;
  photoReading=true;updatePhotoTools();
  try{
   const image=await prepareSitePhoto(file,doc);
   if(active(key,t))photo=image;
  }catch(error){if(active(key,t))onNotice(error.message,true);}
  finally{if(active(key,t)){photoReading=false;updatePhotoTools();}}
 };
 photoTools.append(selectPhoto,removePhoto,photoInput);
 const draw=btn('一键AI效果图',()=>render());
 const steps=el('div',undefined,'site-render-steps'),stepText=el('p');
 stepText.setAttribute('role','status');
 const progress=el('progress');
 progress.setAttribute('aria-label','效果图生成进度');
 const retry=btn('重试',()=>render({record:retryView}));
 steps.append(stepText,progress,retry);
 const previews=el('div',undefined,'site-render-preview-tabs');
 const deletePair=btn('删除这组图片',removePair,'site-render-delete');
 const clearModal=()=>{
  revoke(modalUrl);modalUrl=null;
  for(const item of pair?.items??[])revoke(item.url);
  pair=null;previews.replaceChildren();
  picture.removeAttribute?.('src');download.removeAttribute?.('href');
 };
 modal.addEventListener('close',()=>{if(!modal.open)clearModal();});
 modal.addEventListener('cancel',e=>{if(captureView&&busy)e.preventDefault();});
 modal.addEventListener('click',e=>{if(e.target===modal&&!(captureView&&busy))modal.close();});
 if(captureView){
  modal.classList.add('site-render-paired');
  modal.insertBefore(steps,picture);
  modalTools.prepend(deletePair,previews);
  host.append(photoTools);
  browser?.addEventListener?.('yhc-v62-render-provider-ready',updatePhotoTools);
 }else host.append(el('h3','已保存视图'),views,draw,status);
 host.append(el('h3',captureView?'AI效果图':'AI 效果图'),results,modal);
 const active=(key,t)=>!isDestroyed&&gen===t&&getScope()===key&&scope===key;
 function displayImage(record,label,url,filename=label){
  picture.src=url;picture.alt=label;
  download.href=url;
  download.download=filename+'-'+record.id+'.'+(record.image.type==='image/jpeg'?'jpg':'png');
 }
 function show(record,label){
  clearModal();modalUrl=objectURL(record.image);title.textContent=label;
  displayImage(record,label,modalUrl,label.includes('AI')?'AI效果图':'已保存视图');
  modal.showModal?.();
 }
 function showStep(text,spinning=true){
  title.textContent='效果图预览';
  picture.hidden=download.hidden=deletePair.hidden=previews.hidden=true;
  steps.hidden=false;stepText.textContent=text;progress.hidden=!spinning;retry.hidden=spinning;
  close.disabled=busy;
  if(!modal.open)modal.showModal();
 }
 function showPair(result){
  clearModal();
  title.textContent='效果图预览';
  steps.hidden=true;picture.hidden=download.hidden=deletePair.hidden=previews.hidden=false;
  const source=data.views.find(view=>view.id===result.sourceViewId);
  const items=(source?[[source,'当前视角'],[result,'效果图']]:[[result,'效果图']]).map(([record,label])=>{
   const url=objectURL(record.image),button=btn(undefined,()=>pickPreview(item));
   const item={url,record,label,button};
   const thumb=el('img');thumb.src=url;thumb.alt='';
   button.append(thumb,el('span',label));
   return item;
  });
  pair={result,items};
  previews.append(...items.map(item=>item.button));
  pickPreview(items.at(-1));
  if(!modal.open)modal.showModal();
 }
 function pickPreview(item){
  for(const entry of pair.items)entry.button.setAttribute('aria-pressed',String(entry===item));
  displayImage(item.record,item.label,item.url);
 }
 async function removePair(){
  if(busy||!pair)return;
  const key=scope,t=gen,{id,sourceViewId}=pair.result;
  busy=true;close.disabled=deletePair.disabled=true;
  try{
   const updated=await store.update(key,d=>{
    const kept=d.results.filter(result=>result.id!==id);
    return {results:kept,views:kept.some(result=>result.sourceViewId===sourceViewId)
     ?d.views:d.views.filter(view=>view.id!==sourceViewId)};
   });
   if(active(key,t)){data=updated;modal.close();onChanged();}
  }catch(error){
   console.error('Could not delete site render pair',error);
   if(active(key,t)){
    steps.hidden=false;progress.hidden=retry.hidden=true;
    stepText.textContent='暂时无法删除这组图片，请重试。';
   }
  }finally{
   if(active(key,t)){busy=false;close.disabled=deletePair.disabled=false;drawGallery();}
  }
 }
 function drawGallery(){
  const retained=new Set(pair?.items.map(item=>item.url));
  for(const url of [...urls])if(url!==modalUrl&&!retained.has(url))revoke(url);
  if(!data.views.some(x=>x.id===selected))selected=data.views[0]?.id??null;
  const vc=captureView?[]:data.views.map(record=>{
   const label=VIEW_NAMES[record.snapshot.view]??'3D 视图';
   const select=btn(undefined,()=>{selected=record.id;drawGallery();},'site-render-thumb');
   select.setAttribute('aria-pressed',String(record.id===selected));select.title='选中用于 AI 出图';
   select.append(img(record.image,label),el('span',label+' · '+datetime(record.at)));
   const row=el('div',undefined,'site-render-card');row.append(select,btn('查看',()=>show(record,label),'site-render-open'));return row;
  });
  views.replaceChildren(...(vc.length?vc:[el('p','还没有保存的视图。')]));
  results.replaceChildren(...(data.results.length?data.results.map(record=>{
   const item=btn(undefined,()=>{if(!busy){if(captureView)showPair(record);else show(record,'AI 效果图');}},'site-render-thumb');
   item.setAttribute('aria-label','查看 AI 效果图');
   item.append(img(record.image,'AI 效果图'),el('span',(VIEW_NAMES[record.view]??'3D 视图')+' · '+datetime(record.at)));
   return item;
  }):[el('p','已生成的图片会显示在此处。')]));
  draw.disabled=busy||!selected;draw.textContent=busy?'正在生成效果图…':'一键AI效果图';
  updatePhotoTools();
 }
 async function reload(){
  const key=getScope(),t=++gen;
  if(modal.open)modal.close();clearModal();
  if(scope!==key)photo=null;
  photoReading=false;
  scope=key;data=empty();selected=null;busy=false;retryView=null;close.disabled=deletePair.disabled=false;
  status.textContent='';drawGallery();
  if(!validScope(key))return;
  try{
   const result=await store.read(key);
   if(active(key,t)){data=result??empty();drawGallery();}
  }catch{if(active(key,t))onNotice('无法读取本机效果图库。',true);}
 }
 async function save({png,camera,view,scene,layout}){
  const key=getScope(),t=gen;
  if(!validScope(key)||key!==scope||isDestroyed)throw Error('当前项目未准备好，无法保存视图。');
  const record={id:randomID(),at:Date.now(),snapshot:makeRenderSnapshot({camera,view,scene,layout}),image:png};
  await assertRenderImage(png,{pngOnly:true});
  if(!active(key,t))return null;
  const updated=await store.update(key,d=>{
   if(d.views.length>=MAX_VIEWS)throw Error('当前草稿已保存 '+MAX_VIEWS+' 个视图，新视图未保存。');
   return {...d,views:[record,...d.views]};
  });
  if(active(key,t)){data=updated;selected=record.id;drawGallery();onNotice('当前视图已保存在本机。');onChanged();}
  return record;
 }
 const renderRequest=createSiteAiRequest();
 async function render({record=data.views.find(x=>x.id===selected)}={}){
  if(isDestroyed||busy)return;
  const key=getScope(),t=gen;
  if(!active(key,t)||(!record&&!captureView))return;
  if(photoReading){onNotice('正在读取现场照片，请稍候。');return;}
  const provider=browser?.yhcSiteRenderProvider;
  const target=typeof provider?.destination==='string'?provider.destination.trim():'';
  if(!target||target.length>150||typeof provider?.render!=='function'){
   if(captureView){
    clearModal();showStep('暂时无法生成效果图，请稍后重试。',false);
   }else{
    status.textContent='AI 出图服务未连接；你仍可保存、查看及下载视图。';
    onNotice(status.textContent,true);
   }
   return;
  }
  if(data.results.length>=MAX_RESULTS){
   if(captureView){
    clearModal();showStep('效果图已满，请删除一组后再试。',false);retry.hidden=true;
   }else onNotice('当前草稿的效果图已达 '+MAX_RESULTS+' 张，未发出新请求。',true);
   return;
  }
  busy=true;status.textContent='';drawGallery();
  let received=false,attempt;
  try{
   if(captureView){
    clearModal();
    showStep('第 1 步 · 保存当前视角');
    if(!record){
     const current=await captureView({framed:provider.geometryReferences===true});
     if(!active(key,t))return;
     if(!current)throw Error('视角已变化，请重新出图。');
     await assertRenderImage(current.png,{pngOnly:true});
     const sceneFacts=current.framing&&provider.sceneFacts===true?buildRenderSceneFacts(current):undefined;
     record={id:randomID(),at:Date.now(),snapshot:makeRenderSnapshot(current),image:current.png,
      ...(current.framing&&{framing:{...current.framing,...(photo&&{photo}),...(sceneFacts&&{sceneFacts})}})};
    }
   }
   const sceneDevices=provider.sceneDevices===true?renderSceneDevices(record.snapshot):[];
   const viewContext=provider.viewContext===true?record.snapshot.camera.viewContext:undefined;
   const {framing,...sourceRecord}=record;
   if(framing&&provider.geometryReferences!==true)throw Error('出图服务已变化，请重新出图。');
   if(framing?.sceneFacts&&provider.sceneFacts!==true)throw Error('出图服务已变化，请重新出图。');
   let requestKey=record.id;
   if(captureView){
    const media=framing?[record.image,framing.standardView,framing.regions,...(framing.photo?[framing.photo]:[])]:[record.image];
    const digests=await Promise.all(media.map(imageDigest));
    requestKey=key+':'+digests.join(':')+JSON.stringify(framing?.sceneFacts?[sceneDevices,viewContext,framing.sceneFacts]:[sceneDevices,viewContext]);
   }
   if(!active(key,t))return;
   attempt=renderRequest.prepare(requestKey,provider.billing);
   if(!captureView){
    const input=sceneDevices.length?'截图与图中设备的类型和位置':'截图';
    const prompt=renderRequest.prompt(attempt,'向「'+target+'」发送所选视图的'+input+'，用于生成效果图？');
    const approved=typeof provider.confirm==='function'
     ? await provider.confirm(prompt)
     : typeof browser.confirm==='function'&&browser.confirm(prompt);
    if(!approved||!active(key,t))return;
   }else showStep('第 2 步 · 提交图片和场景参数');
   const request={task:'render-site-visual',schema:'yhc.site-visual.v1',image:record.image,
    ...(sceneDevices.length&&{sceneDevices}),...(viewContext&&{viewContext}),...(framing&&{framing})};
   renderRequest.start(attempt);
   const body=attempt.billing?{...request,billing:attempt.billing}:request;
   const image=await (captureView?provider.render(body,()=>{
    if(active(key,t))showStep('第 3 步 · 生成效果图');
   }):provider.render(body));
   received=true;
   if(!active(key,t))return;
   if(captureView)showStep('第 4 步 · 保存效果图');
   await assertRenderImage(image);
   if(!active(key,t))return;
   const result={id:randomID(),sourceViewId:record.id,view:record.snapshot.view,at:Date.now(),image};
   const updated=await store.update(key,d=>{
    if(d.results.length>=MAX_RESULTS)throw Error('当前草稿的效果图数量已达上限。');
    const views=captureView?[sourceRecord,...d.views]:d.views;
    if(views.length>MAX_VIEWS+MAX_RESULTS||!views.some(view=>view.id===result.sourceViewId))
     throw Error('当前视角无法保存。');
    return {views,results:[result,...d.results]};
   });
   renderRequest.finish(attempt);
   if(active(key,t)){
    data=updated;retryView=null;
    if(framing?.photo===photo)photo=null;
    if(captureView)showPair(result);
    else {status.textContent='AI 效果图已保存在本机。';onNotice(status.textContent);}
    onChanged();
   }
  }catch(error){
   const e=received||!attempt?error:renderRequest.failure(attempt,error);
   if(active(key,t)){
    if(captureView){
     console.error('Could not generate current-view render',error);
     retryView=record;
     const actionable=/^(请切换到 3D 视图|先完成正在进行的编辑|视角已变化|出图服务已变化)/.test(e?.message??'');
     const reason=e!==error||actionable?e.message:'暂时无法生成或保存效果图，请重试。';
     showStep(reason||'暂时无法生成效果图，请重试。',false);
    }else{
     status.textContent='未能生成或保存 AI 效果图：'+(e?.message??'服务请求失败。');
     onNotice(status.textContent,true);
    }
   }
  }finally{
   if(active(key,t)){busy=false;close.disabled=false;drawGallery();}
  }
 }
 drawGallery();
 return {save,reload,renderCurrent:()=>render({record:null}),isBusy:()=>Boolean(captureView&&busy),
  getMedia:()=>structuredClone(data),destroy(){isDestroyed=true;gen++;photo=null;
   browser?.removeEventListener?.('yhc-v62-render-provider-ready',updatePhotoTools);
   if(modal.open)modal.close();clearModal();for(const url of [...urls])revoke(url);host.replaceChildren();}};
}
