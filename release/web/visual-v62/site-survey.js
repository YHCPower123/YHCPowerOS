/** Pictures from a site visit: drone and phone photos, scans. Everything stays on this device. */
const LIMIT=4000,MAX_BYTES=5.5*1024*1024;
const ascii=(b,from,n)=>String.fromCharCode(...b.subarray(from,from+n));
/** Position, height and direction a drone writes into its photos. */
export function readShot(buffer){
 const b=new Uint8Array(buffer),v=new DataView(buffer),out={};
 if(b[0]!==0xff||b[1]!==0xd8)return out;
 let pos=2;
 while(pos+4<b.length&&b[pos]===0xff){
  const marker=b[pos+1],size=v.getUint16(pos+2);if(marker===0xda||size<2)break;
  const start=pos+4,end=Math.min(b.length,pos+2+size);
  if(marker===0xe1&&ascii(b,start,6)==='Exif\0\0')try{exif(start+6,end);}catch{}
  if(marker===0xe1&&ascii(b,start,28)==='http://ns.adobe.com/xap/1.0/')xmp(new TextDecoder().decode(b.subarray(start+29,end)));
  pos+=2+size;
 }
 function exif(base,end){
  const le=b[base]===0x49,u16=p=>v.getUint16(p,le),u32=p=>v.getUint32(p,le);
  const entries=at=>{const map=new Map(),n=u16(base+at);for(let i=0;i<n;i++){const p=base+at+2+12*i;if(p+12>end)break;map.set(u16(p),p);}return map;};
  const ratios=p=>{const n=u32(p+4),at=base+u32(p+8);return Array.from({length:n},(_,i)=>u32(at+8*i)/(u32(at+8*i+4)||1));};
  const root=entries(u32(base+4));
  if(root.has(0x8769)){const e=entries(u32(root.get(0x8769)+8));if(e.has(0xa405))out.focal=u16(e.get(0xa405)+8)||undefined;}
  if(!root.has(0x8825))return;
  const g=entries(u32(root.get(0x8825)+8));
  for(const [key,ref,tag,minus]of [['lat',1,2,'S'],['lon',3,4,'W']])if(g.has(tag)){
   const [d=0,m=0,s=0]=ratios(g.get(tag)),value=d+m/60+s/3600;
   if(value)out[key]=ascii(b,g.get(ref)+8,1)===minus?-value:value;
  }
 }
 function xmp(text){
  const read=name=>{const m=text.match(new RegExp('(?:drone-dji|drone|Camera|drone-parrot):'+name+'(?:="|>)\\s*([-+]?[\\d.]+)'));return m?Number(m[1]):undefined;};
  const set=(key,...names)=>{for(const n of names){const x=read(n);if(Number.isFinite(x)){out[key]=x;return;}}};
  set('height','RelativeAltitude','AboveGroundAltitude');set('heading','GimbalYawDegree','FlightYawDegree','Yaw');set('pitch','GimbalPitchDegree');
  if(out.lat===undefined){set('lat','GpsLatitude');set('lon','GpsLongitude','GpsLongtitude');}
 }
 if(!(Math.abs(out.lat)<=66&&Math.abs(out.lon)<=180)){delete out.lat;delete out.lon;}
 return out;
}
/** Ground width of a photo taken straight down. Nothing when the photo does not say. */
export function shotWidth({height,focal},width,imageHeight){
 if(!(height>1)||!(focal>5))return null;
 const metres=height*43.267/focal*width/Math.hypot(width,imageHeight);
 return metres>=1&&metres<=10000?Math.round(metres*10)/10:null;
}
const wrong=name=>{
 const ext=name.split('.').at(-1)?.toLowerCase();
 if(['tif','tiff'].includes(ext))return 'TIF 图片打不开。请在测绘软件或看图软件里另存为 JPG 再选。';
 if(['heic','heif'].includes(ext))return '苹果手机的 HEIC 照片打不开。请先转成 JPG 再选。';
 if(['dwg','dxf','pdf'].includes(ext))return '图纸文件打不开。请先导出成 JPG 或 PNG 图片再选。';
 return '这张图片打不开，请另存为 JPG 或 PNG 再选。';
};
/** Any picture the browser can show becomes a plain one of a handy size. Returns the picture and what the camera noted. */
export async function prepareSurveyImage(file){
 if(!file||typeof file.arrayBuffer!=='function')throw Error('请先选择图片。');
 if(file.size>120*1024*1024)throw Error('图片超过 120 MB，请先缩小再选。');
 const shot=/jpe?g$/i.test(file.name??'')||file.type==='image/jpeg'?readShot(await file.arrayBuffer()):{};
 if(typeof globalThis.createImageBitmap!=='function')return {file,shot};
 let bitmap;
 try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});}catch{throw Error(wrong(file.name??''));}
 try{
  const {width,height}=bitmap,plain=/\.(png|jpe?g)$/i.test(file.name??'')&&['image/png','image/jpeg'].includes(file.type);
  const info={shot,width,height};
  if(plain&&Math.max(width,height)<=LIMIT&&file.size<=MAX_BYTES&&await tidy(file))return {...info,file};
  const surface=document.createElement('canvas'),draw=limit=>{
   const k=Math.min(1,limit/Math.max(width,height));surface.width=Math.max(1,Math.round(width*k));surface.height=Math.max(1,Math.round(height*k));
   const c=surface.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,surface.width,surface.height);c.imageSmoothingQuality='high';c.drawImage(bitmap,0,0,surface.width,surface.height);
  };
  const name=(file.name??'图片').replace(/\.[^.]*$/,'')+'.jpg';
  for(const [limit,quality]of [[LIMIT,.9],[LIMIT,.75],[3000,.75],[2000,.7]]){
   draw(limit);const blob=await new Promise(ok=>surface.toBlob(ok,'image/jpeg',quality));
   if(blob&&blob.size<=MAX_BYTES)return {...info,file:new File([blob],name,{type:'image/jpeg'})};
  }
  throw Error('图片太大，请先缩小再选。');
 }finally{bitmap.close?.();}
}
// Some cameras append data behind the picture, some files carry the wrong extension.
async function tidy(file){
 const b=new Uint8Array(await file.arrayBuffer()),png=b[0]===137&&b[1]===80,jpg=b[0]===0xff&&b[1]===0xd8;
 return png&&/png$/i.test(file.name)||jpg&&/jpe?g$/i.test(file.name)&&b.at(-2)===0xff&&b.at(-1)===0xd9;
}
