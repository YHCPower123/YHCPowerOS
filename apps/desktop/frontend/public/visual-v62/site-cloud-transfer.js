/** Reads the actual editor owners. Receiving never writes their local drafts. */
import {validateCanvasDraft} from './site-canvas-draft.js';
import {inspectReferenceAsset} from './site-canvas-reference-panel.js';
import {validateImageBuffer} from './site-workbench-import.js';
import {validateRenderGallery,assertRenderImage} from './site-canvas-render-gallery.js';
import {siteDesignId,readDraft,readReferencesVersioned,receiveReferences,receiveRenderGallery,renderGalleryStore,emptyRenderGallery,isEmptyGallery} from './site-canvas-storage.js?load=gallery';
const conflict=()=>Error('TEMPORARY_LOCAL_VISUAL_CONFLICT');
function mediaBudget(value){
 let bytes=0,nodes=0;
 function visit(v,depth){
  if(++nodes>200000||depth>64)throw conflict();
  if(v instanceof Blob){bytes+=v.size;if(bytes>32*1024*1024)throw conflict();}
  else if(Array.isArray(v))for(const item of v)visit(item,depth+1);
  else if(v&&typeof v==='object')for(const item of Object.values(v))visit(item,depth+1);
 }visit(value,0);
}
export async function validateIncomingDesign(design){
 mediaBudget(design);
 if(design?.version!==1||!design.capacity||typeof design.capacity!=='object')throw conflict();
 validateCanvasDraft(design.draft);
 const references=design.media?.references??[];
 if(!Array.isArray(references)||references.length>13||new Set(references.map(r=>r.view)).size!==references.length)throw conflict();
 for(const {view,file}of references)await inspectReferenceAsset(view,file);
 if(design.media?.gallery!==undefined)await validateRenderGallery(design.media.gallery);
 if(design.outputs?.png){const file=design.outputs.png;if(!(file instanceof Blob))throw conflict();validateImageBuffer(await file.arrayBuffer(),{name:'saved.png'});}
 if(design.outputs?.glb){const file=design.outputs.glb;if(!(file instanceof Blob))throw conflict();await inspectReferenceAsset('glb',new File([file],'saved.glb',{type:file.type}));}
 for(const record of design.outputs?.images??[]){
  if(typeof record?.id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(record.id)||typeof record.label!=='string'||!record.label.trim()||record.label.length>500)throw conflict();
  await assertRenderImage(record.image,{decode:false});
 }
 return design;
}
function canonicalDraft(draft,id){
 const value=validateCanvasDraft({...draft,scene:{...draft.scene,id}});
 // The normal editor changes only its audit timestamp on an untouched open.
 const {at,...content}=value;return content;
}
async function equal(a,b){
 if(a===b)return true;
 if(a instanceof Blob||b instanceof Blob){
  if(!(a instanceof Blob)||!(b instanceof Blob)||a.size!==b.size||a.type!==b.type||(a instanceof File?a.name:null)!==(b instanceof File?b.name:null))return false;
  for(let offset=0;offset<a.size;offset+=65536){
   const x=new Uint8Array(await a.slice(offset,offset+65536).arrayBuffer()),y=new Uint8Array(await b.slice(offset,offset+65536).arrayBuffer());
   if(!x.every((v,i)=>v===y[i]))return false;
  }return true;
 }
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a).sort(),other=Object.keys(b).sort();if(keys.length!==other.length||keys.some((v,i)=>v!==other[i]))return false;
 for(const key of keys)if(!await equal(a[key],b[key]))return false;return true;
}
export async function assertOwnedCompatible(id,design,owned,{requireDraft=false}={}){
 await validateIncomingDesign(design);mediaBudget(owned);
 if(requireDraft&&!owned.draft)throw conflict();
 if(owned.draft&&(owned.draft.scene?.id!==id||!await equal(canonicalDraft(design.draft,id),canonicalDraft(owned.draft,id))))throw conflict();
 const expectedReferences=[...(design.media?.references??[])].sort((a,b)=>a.view.localeCompare(b.view));
 const actualReferences=[...(owned.references??[])].sort((a,b)=>a.view.localeCompare(b.view));
 if((requireDraft||actualReferences.length)&&!await equal(expectedReferences,actualReferences))throw conflict();
 const gallery=owned.gallery??emptyRenderGallery();
 if((requireDraft||!isEmptyGallery(gallery))&&!await equal(design.media?.gallery??emptyRenderGallery(),gallery))throw conflict();
}
async function ownedState(scope){
 const id=await siteDesignId(scope),references=await readReferencesVersioned(id),gallery=await renderGalleryStore.readVersioned(id);
 return {id,draft:readDraft(id),references:references.records,gallery:gallery.value};
}
export async function inspectReceivedDesign(scope,design,{requireDraft=false}={}){
 await validateIncomingDesign(design);
 const owned=await ownedState(scope);await assertOwnedCompatible(owned.id,design,owned,{requireDraft});
}
export async function inspectFallbackDesign(scope,design){
 const id=await siteDesignId(scope);
 if(readDraft(id))throw conflict();
 const plan={id,expected:canonicalDraft(design.draft,id),media:design.media};
 // Ordinary historical fallback keeps the editor's existing per-file rules;
 // the relay-only aggregate transfer budget is never applied here.
 if(design.media){
  plan.references=await readReferencesVersioned(id);
  const expected=[...design.media.references].sort((a,b)=>a.view.localeCompare(b.view)),actual=[...plan.references.records].sort((a,b)=>a.view.localeCompare(b.view));
  if(actual.length&&!await equal(expected,actual))throw conflict();
  if(design.media.gallery!==undefined){plan.gallery=await renderGalleryStore.readVersioned(id);if(!isEmptyGallery(plan.gallery.value)&&!await equal(design.media.gallery,plan.gallery.value))throw conflict();}
 }
 if(readDraft(id))throw conflict();return plan;
}
export async function restoreFallbackMedia(plan,{gallery=true}={}){
 if(readDraft(plan.id))throw conflict();
 if(plan.references)await receiveReferences(plan.id,plan.media.references,plan.references);
 if(gallery&&plan.gallery)await receiveRenderGallery(plan.id,plan.media.gallery,plan.gallery);
}
function stable(value){return Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stable(v)])):value;}
export function guardFallbackDraft(plan){
 const current=readDraft(plan.id);if(!current)return;
 if(current.scene?.id!==plan.id||JSON.stringify(stable(canonicalDraft(current,plan.id)))!==JSON.stringify(stable(plan.expected)))throw conflict();
}
