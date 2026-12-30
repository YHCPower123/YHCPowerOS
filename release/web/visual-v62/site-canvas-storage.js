/** Local-only project sandbox. No formal project or network writes. */
const PREFIX='yhc.site.canvas.v50.';
const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(id);
// UI concurrency metadata is outside every valid project/reference key. It is
// not exported as design data and older readers continue to ignore it.
const revisionKey=id=>'@yhc-local-revision:'+id;
const revision=()=>globalThis.crypto.randomUUID();
export const RENDER_VIEW_NAMES={angle:'透视图',top:'顶视图',left:'左视图',right:'右视图'};
export const emptyRenderGallery=()=>({views:[],results:[]});

export async function siteDesignId(scope){
 if(typeof scope!=='string'||!scope.trim()||scope.length>1024)throw Error('当前设计缺少有效的归属标识。');
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope));
 return 'design-'+Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,'0')).join('');
}

let galleryDatabase;
function openRenderGallery(){
 if(!globalThis.indexedDB)throw Error('此浏览器不能在本机保存效果图。');
 return galleryDatabase??=new Promise((ok,bad)=>{
  const req=globalThis.indexedDB.open('yhc-site-render-gallery-v55',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('gallery');
  req.onsuccess=()=>{const result=req.result;result.onversionchange=()=>{result.close();galleryDatabase=null;};ok(result);};
  req.onerror=req.onblocked=()=>{galleryDatabase=null;bad(Error('无法打开本地效果图库。'));};
 });
}

export const renderGalleryStore={
 async readVersioned(scope){
  if(!valid(scope))throw Error('效果图库编号无效。');
  const db=await openRenderGallery();
  return new Promise((ok,bad)=>{
   const tx=db.transaction('gallery'),store=tx.objectStore('gallery');let value,version;
   store.get(scope).onsuccess=e=>{value=e.target.result;};store.get(revisionKey(scope)).onsuccess=e=>{version=e.target.result;};
   tx.oncomplete=()=>ok({value,version});tx.onabort=tx.onerror=()=>bad(tx.error);
  });
 },
 async read(scope){
  const db=await openRenderGallery();
  return new Promise((ok,bad)=>{
   const req=db.transaction('gallery').objectStore('gallery').get(scope);
   req.onsuccess=()=>ok(req.result);req.onerror=()=>bad(req.error);
  });
 },
 async update(scope,op){
  const db=await openRenderGallery();
  return new Promise((ok,bad)=>{
   const tx=db.transaction('gallery','readwrite'),gallery=tx.objectStore('gallery'),req=gallery.get(scope);
   let out,reason;
   req.onsuccess=()=>{try{out=op(req.result??emptyRenderGallery());gallery.put(out,scope);gallery.put(revision(),revisionKey(scope));}catch(e){reason=e;tx.abort();}};
   tx.oncomplete=()=>ok(out);
   tx.onerror=tx.onabort=()=>bad(reason??tx.error??Error('未能在本机保存图片。'));
  });
 },
};

export const isEmptyGallery=value=>value===undefined||value&&Object.keys(value).every(k=>['views','results'].includes(k))&&Array.isArray(value.views)&&Array.isArray(value.results)&&!value.views.length&&!value.results.length;
export async function receiveRenderGallery(scope,incoming,expected){
 if(!valid(scope))throw Error('效果图库编号无效。');
 const db=await openRenderGallery();
 return new Promise((ok,bad)=>{
  const tx=db.transaction('gallery','readwrite'),store=tx.objectStore('gallery');let value,version,result,reason,ready=0;
  const apply=()=>{if(++ready!==2)return;try{
   if(version!==expected.version||isEmptyGallery(value)!==isEmptyGallery(expected.value))throw Error('TEMPORARY_LOCAL_VISUAL_CONFLICT');
   result=version;
   if(isEmptyGallery(value)&&!isEmptyGallery(incoming)){result=revision();store.put(incoming,scope);store.put(result,revisionKey(scope));}
  }catch(e){reason=e;tx.abort();}};
  store.get(scope).onsuccess=e=>{value=e.target.result;apply();};store.get(revisionKey(scope)).onsuccess=e=>{version=e.target.result;apply();};
  tx.oncomplete=()=>ok(result);tx.onerror=tx.onabort=()=>bad(reason??tx.error);
 });
}

export function renderGalleryImages(gallery){
 return [
  ...gallery.views.map(record=>({id:record.id,label:RENDER_VIEW_NAMES[record.snapshot.view]+' · 已保存视图',image:record.image})),
  ...gallery.results.map(record=>({id:record.id,label:RENDER_VIEW_NAMES[record.view]+' · AI 效果图',image:record.image}))
 ];
}

export async function readProjectRenderImages(scope){
 const gallery=await renderGalleryStore.read(await siteDesignId(scope));
 return gallery===undefined?undefined:renderGalleryImages(gallery);
}
export function writeDraftAutomatically(data,storage=globalThis.localStorage,{makeActive=true}={}){
 const id=data?.scene?.id;if(!valid(id))throw Error('草稿编号无效。');
 if(!storage)throw Error('此浏览器不允许保存本地草稿。');
 storage.setItem(PREFIX+'draft.'+id,JSON.stringify(data));
 if(makeActive)storage.setItem(PREFIX+'active',id);
 return id;
}
export function readDraft(id,storage=globalThis.localStorage){
 if(!storage)return null;
 id??=storage.getItem(PREFIX+'active');
 if(!valid(id))return null;
 const raw=storage.getItem(PREFIX+'draft.'+id);return raw?JSON.parse(raw):null;
}
export function recentDrafts(storage=globalThis.localStorage){
 if(!storage)return [];
 const all=[];
 for(let i=0;i<storage.length;i++){const key=storage.key(i);if(!key?.startsWith(PREFIX+'draft.'))continue;
  try{const data=JSON.parse(storage.getItem(key));if(valid(data?.scene?.id)&&!data.scene.id.startsWith('design-'))all.push({id:data.scene.id,at:Number(data.at)||0,label:data.scene.buildings?.[0]?.name??'空白草稿'});}catch{}
 }
 return all.sort((a,b)=>b.at-a.at).slice(0,20);
}
let database=null;
function db(){
 if(!globalThis.indexedDB)return Promise.reject(Error('当前浏览器不支持本地保存参考图。'));
 if(!database)database=new Promise((resolve,reject)=>{const req=indexedDB.open('yhc-site-canvas-v50',1);req.onupgradeneeded=()=>req.result.createObjectStore('reference');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
 return database;
}
const validReferenceView=view=>['top','left','right','angle','glb'].includes(view)||/^extra-[1-8]$/.test(view);
export async function storeReference(id,view,file){
 if(!valid(id)||!validReferenceView(view))throw Error('参考图的草稿编号或视图不正确。');
 const d=await db(),key=id+'|'+view;
 return new Promise((ok,bad)=>{const tx=d.transaction('reference','readwrite'),store=tx.objectStore('reference');file===null?store.delete(key):store.put(file,key);store.put(revision(),revisionKey(id));tx.oncomplete=()=>ok();tx.onabort=tx.onerror=()=>bad(tx.error??Error('参考图未能保存在本机。'));});
}
export async function readReference(id,view){
 if(!valid(id)||!validReferenceView(view))return null;
 const d=await db();
 return new Promise((ok,bad)=>{const req=d.transaction('reference').objectStore('reference').get(id+'|'+view);req.onsuccess=()=>ok(req.result??null);req.onerror=()=>bad(req.error);});
}
export async function readReferencesVersioned(id){
 if(!valid(id))throw Error('参考图编号无效。');
 const d=await db(),prefix=id+'|';
 return new Promise((ok,bad)=>{
  const tx=d.transaction('reference'),store=tx.objectStore('reference');let version;const records=[];
  store.get(revisionKey(id)).onsuccess=e=>{version=e.target.result;};
  store.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff')).onsuccess=e=>{const cursor=e.target.result;if(!cursor)return;records.push({view:String(cursor.key).slice(prefix.length),file:cursor.value});cursor.continue();};
  tx.oncomplete=()=>ok({records,version});tx.onabort=tx.onerror=()=>bad(tx.error);
 });
}
export async function receiveReferences(id,records,expected){
 if(!valid(id)||!Array.isArray(records)||records.some(r=>!validReferenceView(r.view)))throw Error('参考图记录无效。');
 const d=await db(),prefix=id+'|';
 return new Promise((ok,bad)=>{
  const tx=d.transaction('reference','readwrite'),store=tx.objectStore('reference');let version,keys,result,reason,ready=0;
  const apply=()=>{if(++ready!==2)return;try{
   if(version!==expected.version||keys.length!==expected.records.length)throw Error('TEMPORARY_LOCAL_VISUAL_CONFLICT');
   result=version;
   if(!keys.length&&records.length){for(const row of records)store.add(row.file,prefix+row.view);result=revision();store.put(result,revisionKey(id));}
  }catch(e){reason=e;tx.abort();}};
  store.get(revisionKey(id)).onsuccess=e=>{version=e.target.result;apply();};
  store.getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff')).onsuccess=e=>{keys=e.target.result;apply();};
  tx.oncomplete=()=>ok(result);tx.onabort=tx.onerror=()=>bad(reason??tx.error);
 });
}
export async function replaceReferences(id,records){
 if(!valid(id)||!Array.isArray(records)||records.some(record=>!validReferenceView(record.view)))throw Error('参考图记录无效。');
 const d=await db();
 return new Promise((ok,bad)=>{
  const tx=d.transaction('reference','readwrite'),store=tx.objectStore('reference');
  const prefix=id+'|';
  store.delete(IDBKeyRange.bound(prefix,prefix+'\uffff'));
  for(const record of records)store.put(record.file,prefix+record.view);
  store.put(revision(),revisionKey(id));
  tx.oncomplete=()=>ok();tx.onabort=tx.onerror=()=>bad(tx.error??Error('参考图未能保存在本机。'));
 });
}
