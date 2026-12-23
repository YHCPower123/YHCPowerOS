/** The existing H5 visual wire, kept separate from calculation snapshots. */
import type {SiteDesign} from './projectVisuals';
const MAX_MEDIA=32*1024*1024,MAX_WIRE=48*1024*1024;
const failure=()=>new Error('TEMPORARY_VISUAL_INVALID');
type Budget={bytes:number;nodes:number};
function shape(value:unknown):asserts value is SiteDesign{
 const v=value as SiteDesign;
 const scene=v?.draft?.scene as {schema?:string;visualIndex?:unknown}|undefined;
 const known=scene?.schema==='yhc.site.v1'?scene.visualIndex===undefined:
   scene?.schema==='yhc.site.v2'&&Array.isArray(scene.visualIndex)&&scene.visualIndex.length>0&&scene.visualIndex.length<=501;
 if(!v||v.version!==1||v.draft?.schema!=='yhc.site.canvas.v1'||!known||!v.capacity||typeof v.capacity!=='object')throw failure();
 if(v.outputs){
  if(v.outputs.png!=null&&(!(v.outputs.png instanceof Blob)||!/^image\/(png|jpeg|webp)$/.test(v.outputs.png.type)))throw failure();
  if(v.outputs.glb!=null&&(!(v.outputs.glb instanceof Blob)||!['model/gltf-binary','application/octet-stream'].includes(v.outputs.glb.type)))throw failure();
  if(v.outputs.images!==undefined&&(!Array.isArray(v.outputs.images)||v.outputs.images.some(item=>!item||!(item.image instanceof Blob))))throw failure();
 }
}
function tick(b:Budget,depth:number){if(++b.nodes>200000||depth>64)throw failure();}
function decode(value:unknown,b:Budget,depth:number):unknown{
 tick(b,depth);
 if(Array.isArray(value))return value.map(v=>decode(v,b,depth+1));
 if(value&&typeof value==='object'){
  const object=value as Record<string,unknown>;
  if(Object.hasOwn(object,'$blob')){
   if(Object.keys(object).some(key=>!['$blob','name'].includes(key)))throw failure();
   const match=typeof object.$blob==='string'&&object.$blob.match(/^data:(image\/(?:png|jpeg|webp)|model\/gltf-binary|application\/octet-stream);base64,([A-Za-z0-9+/]*={0,2})$/);
   if(!match||!match[2]||match[2].length%4)throw failure();
   b.bytes+=match[2].length/4*3-(match[2].endsWith('==')?2:match[2].endsWith('=')?1:0);if(b.bytes>MAX_MEDIA)throw failure();
   const raw=atob(match[2]);if(btoa(raw)!==match[2])throw failure();
   const blob=new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:match[1]!});
   if(object.name===undefined)return blob;
   if(typeof object.name!=='string'||!object.name.trim()||object.name.length>255||/[\x00-\x1f/\\]/.test(object.name))throw failure();
   return new File([blob],object.name,{type:blob.type});
  }
  return Object.fromEntries(Object.entries(object).map(([key,v])=>[key,decode(v,b,depth+1)]));
 }
 if(typeof value==='number'&&!Number.isFinite(value))throw failure();
 return value;
}
export function decodeCloudSiteDesign(value:unknown):SiteDesign{
 if(JSON.stringify(value).length>MAX_WIRE)throw failure();
 const result=decode(value,{bytes:0,nodes:0},0);shape(result);return result;
}
export async function encodeCloudSiteDesign(value:SiteDesign):Promise<unknown>{
 shape(value);const budget:Budget={bytes:0,nodes:0};const seen=new Set<object>();
 async function visit(item:unknown,depth:number):Promise<unknown>{
  tick(budget,depth);
  if(item instanceof Blob){
   budget.bytes+=item.size;if(budget.bytes>MAX_MEDIA)throw failure();
   const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(failure());reader.onload=()=>resolve(String(reader.result));reader.readAsDataURL(item);});
   return {$blob:data,...(item instanceof File?{name:item.name}:{})};
  }
  if(item&&typeof item==='object'){
   if(seen.has(item))throw failure();seen.add(item);
   try{
    if(Array.isArray(item)){const result=[];for(const value of item)result.push(await visit(value,depth+1));return result;}
    const result:Record<string,unknown>={};for(const[key,value]of Object.entries(item))if(value!==undefined)result[key]=await visit(value,depth+1);return result;
   }
   finally{seen.delete(item);}
  }
  if(typeof item==='number'&&!Number.isFinite(item))throw failure();return item;
 }
 const wire=await visit(value,0);decodeCloudSiteDesign(wire);return wire;
}
export function sameVisualWire(a:unknown,b:unknown):boolean{
 const stable=(value:unknown):unknown=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stable(v)])):value;
 return JSON.stringify(stable(a))===JSON.stringify(stable(b));
}
