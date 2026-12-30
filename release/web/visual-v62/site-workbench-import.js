/** Local-only import helpers. No fetch, uploads, DOM changes or scene mutations.
 * Image coordinates use the browser-decoded, EXIF-oriented top-left origin.
 * XZ is a local Cartesian plane, not longitude/latitude. Positive yaw follows
 * Three.js rotation about +Y: +X rotates towards -Z. No north is inferred.
 * A two-point ruler sets one uniform planar scale; it does not orthorectify a
 * perspective drone photograph, infer elevations, or establish survey accuracy.
 */
export const IMPORT_LIMITS=Object.freeze({imageBytes:30*1024*1024,glbBytes:64*1024*1024,imageDimension:32768,imagePixels:100000000,candidateBytes:2*1024*1024,candidates:200,vertices:128});
const finite=(v,name,min=-1e7,max=1e7)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new TypeError('Invalid '+name);return v;};
const tuple=(p,n,name)=>{if(!Array.isArray(p)||p.length!==n)throw new TypeError('Invalid '+name);return p.map(v=>finite(v,name));};
const bool=(v,name)=>{if(typeof v!=='boolean')throw new TypeError('Invalid '+name);return v;};
const yaw=v=>{finite(v,'yawDeg',-1e9,1e9);return ((v+180)%360+360)%360-180;};
function dimensions(width,height){
 finite(width,'image width',1,IMPORT_LIMITS.imageDimension);finite(height,'image height',1,IMPORT_LIMITS.imageDimension);
 if(!Number.isInteger(width)||!Number.isInteger(height)||width*height>IMPORT_LIMITS.imagePixels)throw new RangeError('Image dimensions exceed limits');
 return [width,height];
}
function bytes(input,maxBytes){
 finite(maxBytes,'maximum size',1,256*1024*1024);
 const b=input instanceof ArrayBuffer?new Uint8Array(input):ArrayBuffer.isView(input)?new Uint8Array(input.buffer,input.byteOffset,input.byteLength):null;
 if(!b)throw new TypeError('Expected local file bytes');if(!b.byteLength||b.byteLength>maxBytes)throw new RangeError('File size exceeds limit or is empty');return b;
}
function fileName(name){if(name===undefined)return '';if(typeof name!=='string'||name.length>512)throw new TypeError('Invalid file name');return name;}
const viewOf=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
function imageMetadata(format,width,height,orientation,b,name){
 dimensions(width,height);const rotated=orientation>=5&&orientation<=8;
 return {format,mime:format==='png'?'image/png':'image/jpeg',width:rotated?height:width,height:rotated?width:height,encodedWidth:width,encodedHeight:height,orientation,byteLength:b.byteLength,name,requiresDecode:true};
}
function exifOrientation(b,start,end){
 if(end-start<14||String.fromCharCode(...b.subarray(start,start+6))!=='Exif\0\0')return null;
 const base=start+6,v=viewOf(b),little=b[base]===0x49&&b[base+1]===0x49,big=b[base]===0x4d&&b[base+1]===0x4d;
 if(!little&&!big||base+8>end||v.getUint16(base+2,little)!==42)return 1;
 const ifd=base+v.getUint32(base+4,little);if(ifd<base+8||ifd+2>end)return 1;
 const count=v.getUint16(ifd,little);if(ifd+2+count*12>end)return 1;
 for(let i=0;i<count;i++){const p=ifd+2+i*12;if(v.getUint16(p,little)!==0x0112)continue;if(v.getUint16(p+2,little)!==3||v.getUint32(p+4,little)!==1)return 1;const orientation=v.getUint16(p+8,little);return orientation>=1&&orientation<=8?orientation:1;}
 return 1;
}
/** Validates the file container/header and dimensions, not compressed pixels.
 * Root must successfully decode with createImageBitmap/Image before displaying.
 * Compare decoded dimensions with these metadata before accepting ruler points.
 */
export function validateImageBuffer(input,{name='',maxBytes=IMPORT_LIMITS.imageBytes}={}){
 name=fileName(name);const b=bytes(input,maxBytes),v=viewOf(b),ext=name.split('.').at(-1)?.toLowerCase();
 if(b.length>=8&&[137,80,78,71,13,10,26,10].every((x,i)=>b[i]===x)){
  if(name&&ext!=='png')throw new TypeError('Image extension does not match PNG bytes');
  if(b.length<33||v.getUint32(8)!==13||String.fromCharCode(...b.subarray(12,16))!=='IHDR')throw new TypeError('Invalid PNG header');
  const width=v.getUint32(16),height=v.getUint32(20);let pos=8,data=false,ended=false;
  while(pos+12<=b.length){
   const length=v.getUint32(pos),type=String.fromCharCode(...b.subarray(pos+4,pos+8));if(length>b.length-pos-12)throw new TypeError('Invalid PNG chunk length');
   if(type==='IDAT'&&length)data=true;
   pos+=12+length;if(type==='IEND'){if(length!==0||pos!==b.length)throw new TypeError('Invalid PNG end');ended=true;break;}
  }
  if(!ended||!data)throw new TypeError('Incomplete PNG image');return imageMetadata('png',width,height,1,b,name);
 }
 if(b.length>=4&&b[0]===0xff&&b[1]===0xd8){
  if(name&&!['jpg','jpeg'].includes(ext))throw new TypeError('Image extension does not match JPEG bytes');
  if(b.at(-2)!==0xff||b.at(-1)!==0xd9)throw new TypeError('Incomplete JPEG image');
  let pos=2,width=0,height=0,orientation=1,scan=false;
  const starts=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
  while(pos+1<b.length){
   if(b[pos++]!==0xff)throw new TypeError('Invalid JPEG marker');while(b[pos]===0xff)pos++;const marker=b[pos++];
   if(marker===0xd9)break;if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue;
   if(pos+2>b.length)throw new TypeError('Invalid JPEG segment length');const length=v.getUint16(pos);if(length<2||pos+length>b.length)throw new TypeError('Invalid JPEG segment length');
   if(starts.has(marker)){if(length<8)throw new TypeError('Invalid JPEG frame');height=v.getUint16(pos+3);width=v.getUint16(pos+5);}
   if(marker===0xe1)orientation=exifOrientation(b,pos+2,pos+length)??orientation;
   if(marker===0xda){scan=true;break;}pos+=length;
  }
  if(!width||!height||!scan)throw new TypeError('JPEG frame or scan is missing');return imageMetadata('jpeg',width,height,orientation,b,name);
 }
 throw new TypeError('Only native PNG and JPEG image bytes are supported');
}

/** An uncalibrated image is a visual reference, even though displayed in XZ. */
export function createImageReference({width,height,displayWidthM=100,yawDeg=0,originXZ=[0,0]}={}){
 dimensions(width,height);finite(displayWidthM,'display width',.0001,1e7);
 return {schema:'yhc.image-reference.v1',width,height,metresPerPixel:displayWidthM/width,yawDeg:yaw(yawDeg),originXZ:tuple(originXZ,2,'originXZ'),originPixel:[width/2,height/2],confirmed:false,status:'approximate',calibration:null};
}
function pixel(p,width,height,name){p=tuple(p,2,name);if(p[0]<0||p[1]<0||p[0]>width||p[1]>height)throw new RangeError(name+' lies outside the image');return p;}
export function createImageCalibration({width,height,pointA,pointB,distanceM,yawDeg=0,originXZ=[0,0],confirmed=false}={}){
 dimensions(width,height);const a=pixel(pointA,width,height,'pointA'),b=pixel(pointB,width,height,'pointB'),length=Math.hypot(b[0]-a[0],b[1]-a[1]);
 finite(distanceM,'distanceM',.0001,1e7);bool(confirmed,'confirmed');if(length<1e-6)throw new RangeError('Calibration points must be distinct');
 const metresPerPixel=distanceM/length;if(metresPerPixel>1e7||metresPerPixel<1e-9)throw new RangeError('Invalid calibration scale');
 return {schema:'yhc.image-reference.v1',width,height,metresPerPixel,yawDeg:yaw(yawDeg),originXZ:tuple(originXZ,2,'originXZ'),originPixel:[width/2,height/2],confirmed,status:confirmed?'user-calibrated':'approximate',calibration:{pointA:a,pointB:b,distanceM}};
}
function checkedCalibration(c){
 if(!c||c.schema!=='yhc.image-reference.v1')throw new TypeError('An image calibration/reference is required');dimensions(c.width,c.height);finite(c.metresPerPixel,'calibration scale',1e-9,1e7);tuple(c.originPixel,2,'originPixel');tuple(c.originXZ,2,'originXZ');yaw(c.yawDeg);bool(c.confirmed,'confirmed');
 if(c.status!==(c.confirmed?'user-calibrated':'approximate'))throw new TypeError('Calibration confirmation status is inconsistent');return c;
}
/** Preferred call: pixelToWorld(calibration, [pixelX,pixelY]). The point-first
 * form is retained for independent pure geometry callers. */
export function pixelToWorld(point,calibration){
 if(point?.schema==='yhc.image-reference.v1')[point,calibration]=[calibration,point];
 const c=checkedCalibration(calibration),p=tuple(point,2,'pixel point'),angle=c.yawDeg*Math.PI/180,dx=(p[0]-c.originPixel[0])*c.metresPerPixel,dz=(p[1]-c.originPixel[1])*c.metresPerPixel;
 return [c.originXZ[0]+Math.cos(angle)*dx+Math.sin(angle)*dz,c.originXZ[1]-Math.sin(angle)*dx+Math.cos(angle)*dz];
}
/** Preferred call: worldToPixel(calibration, [worldX,worldZ]). */
export function worldToPixel(point,calibration){
 if(point?.schema==='yhc.image-reference.v1')[point,calibration]=[calibration,point];
 const c=checkedCalibration(calibration),p=tuple(point,2,'world point'),angle=c.yawDeg*Math.PI/180,dx=p[0]-c.originXZ[0],dz=p[1]-c.originXZ[1];
 return [c.originPixel[0]+(Math.cos(angle)*dx-Math.sin(angle)*dz)/c.metresPerPixel,c.originPixel[1]+(Math.sin(angle)*dx+Math.cos(angle)*dz)/c.metresPerPixel];
}
export function normalizeModelPose({position=[0,0,0],scale=1,yawDeg=0,confirmed=false}={}){
 finite(scale,'model scale',.000001,1e6);bool(confirmed,'confirmed');return {position:tuple(position,3,'model position'),scale,yawDeg:yaw(yawDeg),confirmed,status:confirmed?'user-confirmed':'approximate'};
}

/** GLB v2 preflight. Reject all external buffers/images before GLTFLoader runs.
 * The renderer still must parse successfully, enforce reasonable mesh/texture
 * budgets and verify finite geometry. Header validation is not model validation.
 */
export function validateGLB(input,{name='',maxBytes=IMPORT_LIMITS.glbBytes}={}){
 name=fileName(name);if(name&&!/\.glb$/i.test(name))throw new TypeError('Expected a local .glb file');
 const b=bytes(input,maxBytes),v=viewOf(b);if(b.length<20)throw new TypeError('GLB header/length is incomplete');
 if(v.getUint32(0,true)!==0x46546c67)throw new TypeError('Invalid GLB magic');if(v.getUint32(4,true)!==2)throw new TypeError('Only GLB version 2 is supported');
 if(v.getUint32(8,true)!==b.length||b.length%4)throw new TypeError('Invalid GLB total length');
 let pos=12,json=null,binLength=0,binSeen=false,chunks=0;
 while(pos<b.length){
  if(pos+8>b.length)throw new TypeError('Invalid GLB chunk length');const length=v.getUint32(pos,true),type=v.getUint32(pos+4,true);pos+=8;
  if(length%4||length>b.length-pos)throw new TypeError('Invalid GLB chunk length');
  if(chunks===0&&type!==0x4e4f534a)throw new TypeError('GLB first chunk must be JSON');
  if(type===0x4e4f534a){if(json!==null||chunks!==0)throw new TypeError('Duplicate GLB JSON chunk');try{json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(pos,pos+length)));}catch{throw new TypeError('Invalid GLB JSON');}}
  else if(type===0x004e4942){if(binSeen)throw new TypeError('Duplicate GLB BIN chunk');binSeen=true;binLength=length;}
  pos+=length;chunks++;
 }
 if(!json||typeof json!=='object'||Array.isArray(json)||json.asset?.version!=='2.0')throw new TypeError('GLB glTF asset version must be 2.0');
 for(const key of ['buffers','bufferViews','images','meshes','nodes','scenes','extensionsRequired'])if(json[key]!==undefined&&!Array.isArray(json[key]))throw new TypeError('Invalid GLB '+key);
 const buffers=json.buffers??[];if(buffers.length>1)throw new TypeError('Only a single embedded GLB BIN buffer is supported');
 for(const buffer of buffers){
  if(!buffer||typeof buffer!=='object'||buffer.uri!==undefined)throw new TypeError('GLB external buffer resources are not allowed');
  if(!Number.isInteger(buffer.byteLength)||buffer.byteLength<1||!binSeen||buffer.byteLength>binLength||binLength-buffer.byteLength>3)throw new TypeError('GLB BIN length does not match declared buffer');
 }
 for(const bv of json.bufferViews??[]){
  if(!bv||bv.buffer!==0||!buffers.length||!Number.isInteger(bv.byteLength)||bv.byteLength<1||!Number.isInteger(bv.byteOffset??0)||(bv.byteOffset??0)<0||(bv.byteOffset??0)+bv.byteLength>buffers[0].byteLength)throw new TypeError('Invalid GLB bufferView bounds');
 }
 for(const image of json.images??[]){
  if(!image||typeof image!=='object')throw new TypeError('Invalid GLB image');
  if(image.uri!==undefined&&!(typeof image.uri==='string'&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]*={0,2}$/.test(image.uri)))throw new TypeError('GLB external image resources are not allowed');
  if(image.bufferView!==undefined&&(!Number.isInteger(image.bufferView)||image.bufferView<0||image.bufferView>=(json.bufferViews??[]).length))throw new TypeError('Invalid GLB image bufferView');
 }
 const requiredExtensions=json.extensionsRequired??[];if(!requiredExtensions.every(s=>typeof s==='string'&&s.length<=100))throw new TypeError('Invalid GLB required extensions');
 return {name,version:2,byteLength:b.byteLength,binByteLength:binLength,meshCount:json.meshes?.length??0,nodeCount:json.nodes?.length??0,sceneCount:json.scenes?.length??0,requiredExtensions:[...requiredExtensions],requiresLocalDecoder:requiredExtensions.some(s=>['KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu'].includes(s)),requiresLoaderValidation:true,externalResources:false};
}

function object(value,allowed,name){
 if(!value||typeof value!=='object'||Array.isArray(value))throw new TypeError('Invalid '+name);
 for(const key of Object.keys(value))if(!allowed.includes(key))throw new TypeError('Unknown '+name+' field: '+key);return value;
}
function text(value,name,max=300){if(typeof value!=='string'||!value.trim()||value.length>max)throw new TypeError('Invalid '+name);return value;}
function provenance(value){
 object(value,['method','source','producer'],'provenance');if(!['manual','external-model','local-heuristic'].includes(value.method))throw new TypeError('Invalid provenance method');
 return {method:value.method,source:text(value.source,'provenance source'),...(value.producer===undefined?{}:{producer:text(value.producer,'provenance producer')})};
}
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const near=(a,b)=>Math.abs(a[0]-b[0])<1e-8&&Math.abs(a[1]-b[1])<1e-8;
function onSegment(a,b,p){return Math.abs(cross(a,b,p))<1e-8&&p[0]>=Math.min(a[0],b[0])-1e-8&&p[0]<=Math.max(a[0],b[0])+1e-8&&p[1]>=Math.min(a[1],b[1])-1e-8&&p[1]<=Math.max(a[1],b[1])+1e-8;}
function segmentsMeet(a,b,c,d){const x=cross(a,b,c),y=cross(a,b,d),z=cross(c,d,a),w=cross(c,d,b);return x*y<0&&z*w<0||onSegment(a,b,c)||onSegment(a,b,d)||onSegment(c,d,a)||onSegment(c,d,b);}
function polygon(points,space,c){
 if(!Array.isArray(points)||points.length<3||points.length>IMPORT_LIMITS.vertices+1)throw new TypeError('Invalid candidate polygon vertex count');
 const p=points.map(v=>space==='pixels'?pixel(v,c.width,c.height,'candidate pixel'):tuple(v,2,'candidate XZ'));
 if(p.length>3&&near(p[0],p.at(-1)))p.pop();if(p.length>IMPORT_LIMITS.vertices)throw new TypeError('Too many polygon vertices');
 let area=0;
 for(let i=0;i<p.length;i++){
  const a=p[i],b=p[(i+1)%p.length];if(near(a,b))throw new TypeError('Duplicate polygon vertex');area+=a[0]*b[1]-b[0]*a[1];
  for(let j=i+1;j<p.length;j++){if(j===i+1||i===0&&j===p.length-1)continue;if(segmentsMeet(a,b,p[j],p[(j+1)%p.length]))throw new TypeError('Candidate polygon intersects itself');}
 }
 if(Math.abs(area)<1e-8)throw new TypeError('Candidate polygon has no area');return p;
}
/** Strict, precomputed outline import. `confidence` is the producer's claim,
 * never a verified probability. No file content can confirm or create geometry.
 * Pixel candidates require a reference/calibration; XZ candidates are local m.
 * Accepted schema keys are intentionally small. Height inference is unsupported.
 */
export function parseOutlineCandidates(jsonText,{calibration}={}){
 if(typeof jsonText!=='string'||new TextEncoder().encode(jsonText).length>IMPORT_LIMITS.candidateBytes)throw new TypeError('Candidate JSON size exceeds limit');
 let doc;try{doc=JSON.parse(jsonText);}catch{throw new TypeError('Invalid candidate JSON');}
 object(doc,['schema','coordinateSpace','provenance','candidates'],'candidate document');
 if(doc.schema!=='yhc.site-candidates.v1'||!['pixels','xz'].includes(doc.coordinateSpace))throw new TypeError('Unsupported candidate schema or coordinateSpace');
 const source=provenance(doc.provenance),space=doc.coordinateSpace,c=space==='pixels'?checkedCalibration(calibration):null;
 if(!Array.isArray(doc.candidates)||doc.candidates.length>IMPORT_LIMITS.candidates)throw new TypeError('Invalid candidate count');
 const ids=new Set(),candidates=doc.candidates.map(raw=>{
  object(raw,['id','kind','label','confidence','polygon','provenance'],'candidate');const id=text(raw.id,'candidate id',80);
  if(!/^[\w-]+$/.test(id)||ids.has(id))throw new TypeError('Invalid or duplicate candidate id');ids.add(id);
  if(raw.kind!=='building')throw new TypeError('Unsupported candidate kind');finite(raw.confidence,'confidence',0,1);
  const outline=polygon(raw.polygon,space,c);
  return {id,kind:'building',...(raw.label===undefined?{}:{label:text(raw.label,'candidate label',160)}),confidence:raw.confidence,polygon:outline,worldPolygon:space==='pixels'?outline.map(p=>pixelToWorld(p,c)):outline.map(p=>[...p]),provenance:raw.provenance===undefined?{...source}:provenance(raw.provenance),requiresConfirmation:true};
 });
 return {schema:doc.schema,coordinateSpace:space,provenance:source,candidates,calibrationStatus:c?.status??'external-unverified',requiresConfirmation:true};
}
