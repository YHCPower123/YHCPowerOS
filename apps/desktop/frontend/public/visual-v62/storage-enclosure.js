import * as T from './vendor/three.module.js';
/** Neutral reusable exterior. Metre-scale teaching geometry, not a manufacturer
 * product, rating or verified terminal layout. +Z is the service front; origin
 * is at the bottom centre. All hardware is INSIDE the requested envelope. */
function options({variant='cabinet',size=variant==='container'?[6.1,2.6,2.5]:[1.5,2.5,1.15]}={}){
 if(!['cabinet','container'].includes(variant)||!Array.isArray(size)||size.length!==3||!size.every(v=>Number.isFinite(v)&&v>0))throw Error('储能外壳类型或包络尺寸无效');
 return {variant,size:[...size]};
}
/** Conceptual exit centres on the right skin, shared with the interior routing.
 * These openings do not claim real product pin positions. Container auxiliary
 * AC is separate from its DC main circuit and does not imply an internal PCS. */
export function storageEnclosureExitPoints(input={}){
 const {variant,size:[w,h,d]}=options(input),container=variant==='container',hy=h/(container?2.6:2.5),dz=d/(container?2.5:1.15);
 const port=(id,type,y,z)=>({id,type,position:[w/2,y*hy,z*dz],direction:[1,0,0],manufacturerVerified:false});
 return container?[port('dc+','dc',.35,.59),port('dc-','dc',.35,.71),port('aux-ac','ac',.85,.65)]:[port('ac','ac',.35,.40)];
}
export function buildStorageEnclosure(input={}){
 const {variant,size}=options(input),[w,h,d]=size,container=variant==='container',sideExits=input.sideExits!==false;
 const root=new T.Group(),controls=new Map(),resources=new Set();root.name='storage-enclosure:'+variant;
 const unit=new T.BoxGeometry(1,1,1);resources.add(unit);
 const mat=(color,metalness=.16,roughness=.59)=>{const m=new T.MeshStandardMaterial({color,metalness,roughness});resources.add(m);return m;};
 const pale=mat(0xe2e9e7),door=mat(0xd4dedc),frame=mat(0xa9bebc,.32),chassis=mat(0x355052,.38),gasket=mat(0x263c40,.1),metal=mat(0x6e8587,.62),glass=mat(0x214851,.22,.23),red=mat(0xc62f2c),yellow=mat(0xf3c62f),green=mat(0x3a9773),amber=mat(0xd9a22c),fault=mat(0xac5550),stripe=mat(0x558b85);
 const mesh=(name,geometry,material,p,scale,face,detail)=>{const m=new T.Mesh(geometry,material);m.name=name;m.position.fromArray(p);if(scale)m.scale.fromArray(scale);m.userData={face,detail};m.castShadow=true;m.receiveShadow=true;root.add(m);return m;};
 const box=(name,p,s,m,face,detail)=>mesh(name,unit,m,p,s,face,detail);
 const cylinder=(name,x,y,z,r,depth,m,detail)=>{const geo=new T.CylinderGeometry(r,r,depth,24);resources.add(geo);const o=mesh(name,geo,m,[x,y,z],null,'front',detail);o.rotation.x=Math.PI/2;return o;};
 const thickness=Math.min(w*.033,d*.0435),base=h*.062,cap=h*.024,front=d/2,frontInset=container?d*.014:d*(.025/1.15),doorDepth=container?d*.014:d*(.025/1.15),surface=front-frontInset;
 // Recessed load surface plus a hollow perimeter skirt. A full plinth filled
 // to `base` would bury the low AC/DC boxes and service tray of the interior.
 const floorH=.07*h/(container?2.6:2.5),skirtT=Math.min(thickness,.035*w/(container?6.1:1.5)),skirtH=base-floorH,skirtY=(base+floorH)/2;
 box('recessed-floor',[0,floorH/2,0],[w,floorH,d],chassis,'bottom','chassis');
 for(const side of [-1,1])box('chassis-side-skirt:'+side,[side*(w/2-skirtT/2),skirtY,0],[skirtT,skirtH,d],chassis,side<0?'left':'right','chassis');
 for(const side of [-1,1])box('chassis-end-skirt:'+side,[0,skirtY,side*(d/2-skirtT/2)],[w-2*skirtT,skirtH,skirtT],chassis,side<0?'back':'front','chassis');
 box('weather-top-cap',[0,h-cap/2,0],[w,cap,d],pale,'top','shell');
 box('left-side-skin',[-w/2+thickness/2,(base+h-cap)/2,0],[thickness,h-base-cap,d],pale,'left','shell');
 box('rear-skin',[0,(base+h-cap)/2,-d/2+thickness/2],[w-2*thickness,h-base-cap,thickness],pale,'back','shell');
 const exits=sideExits?storageEnclosureExitPoints({variant,size}):[];
 // Real openings, made by splitting the right wall. A decorative opaque plate
 // would invalidate the interior exit path, so there is no filled backing here.
 const windows=sideExits?(container?[{y:.35*h/2.6,z:.65*d/2.5,hh:.065*h/2.6,hw:.105*d/2.5},{y:.85*h/2.6,z:.65*d/2.5,hh:.065*h/2.6,hw:.065*d/2.5}]:[{y:.35*h/2.5,z:.40*d/1.15,hh:.065*h/2.5,hw:.065*d/1.15}]):[];
 let previous=base;for(const [i,q]of windows.entries()){
  const low=q.y-q.hh,high=q.y+q.hh;
  if(low>previous)box('right-wall-below-exit-'+i,[w/2-thickness/2,(previous+low)/2,0],[thickness,low-previous,d],pale,'right','shell');
  const leftZ=q.z-q.hw,rightZ=q.z+q.hw;
  box('right-wall-rear-of-exit-'+i,[w/2-thickness/2,q.y,(-d/2+leftZ)/2],[thickness,high-low,leftZ+d/2],pale,'right','shell');
  box('right-wall-front-of-exit-'+i,[w/2-thickness/2,q.y,(rightZ+d/2)/2],[thickness,high-low,d/2-rightZ],pale,'right','shell');
  previous=high;
 }
 if(h-cap>previous)box('right-side-skin',[w/2-thickness/2,(previous+h-cap)/2,0],[thickness,h-cap-previous,d],pale,'right','shell');
 for(const p of exits){const geo=new T.TorusGeometry(Math.min(h*.009,d*.022),Math.min(w*.003,d*.004),8,24);resources.add(geo);const m=mesh('concept-exit-ring:'+p.id,geo,metal,[w/2-Math.min(w*.003,d*.004),p.position[1],p.position[2]],null,'right','exit');m.rotation.y=Math.PI/2;m.userData.exitId=p.id;}
 // The front is a distinct door assembly with an uninterrupted perimeter seal.
 const doorBottom=base+h*.025,doorTop=h-cap-h*.025,doorH=doorTop-doorBottom,doorY=(doorBottom+doorTop)/2;
 const frontDoor=(id,x,width)=>{
  // An open four-strip gasket, not a nearly coplanar full dark backing plate.
  const seal=h*.004;
  for(const side of [-1,1]){
   box('door-perimeter-gasket:'+id+':side:'+side,[x+side*(width/2+seal/2),doorY,surface-doorDepth/2],[seal,doorH+2*seal,doorDepth],gasket,'front','seam');
   box('door-perimeter-gasket:'+id+':end:'+side,[x,doorY+side*(doorH/2+seal/2),surface-doorDepth/2],[width,seal,doorDepth],gasket,'front','seam');
  }
  const body=box('service-door:'+id,[x,doorY,surface-doorDepth/2],[width,doorH,doorDepth],door,'front','door');
  for(const y of [.25,.5,.75])box('door-hinge:'+id+':'+y,[x-width/2+h*.008,doorBottom+y*doorH,surface+frontInset*.21],[h*.014,h*.043,frontInset*.42],metal,'front','hinge');
  const hx=x+width*.36,hy=doorY-h*.035;
  for(const dy of [-h*.06,h*.06])box('handle-mount:'+id+':'+dy,[hx,hy+dy,surface+frontInset*.28],[h*.019,h*.019,frontInset*.56],chassis,'front','handle');
  box('door-handle:'+id,[hx,hy,surface+frontInset*.57],[h*.013,h*.14,frontInset*.24],chassis,'front','handle');
  return body;
 };
 if(container){
  for(let i=0;i<4;i++)frontDoor('container-'+i,-w*.47+(i+.5)*w*.185,w*.178);
  box('service-control-bay',[w*.375,doorY,surface-doorDepth/2],[w*.18,doorH,doorDepth],frame,'front','panel');
  // Rear ribs and top/bottom rails make the long battery enclosure distinct
  // from an enlarged cabinet, without consuming neighbouring scene clearance.
  for(let i=0;i<18;i++)box('rear-corrugation:'+i,[-w*.46+i*w*.92/17,h*.52,-d/2+thickness*.24],[w*.008,h*.80,thickness*.48],frame,'back','rib');
  for(const x of[-w*.47,w*.47])for(const y of[base*.5,h-cap*.5])box('corner-hardware:'+x+':'+y,[x,y,d*.46],[w*.045,Math.min(base,cap)*.9,d*.08],metal,y<h/2?'bottom':'top','hardware');
 }else frontDoor('cabinet',0,w*.88);
 function vents(x,y,width,height){
  box('vent-recess:'+x,[x,y,surface+frontInset*.12],[width,height,frontInset*.16],gasket,'front','vent');
  for(let i=0;i<7;i++)box('vent-louver:'+x+':'+i,[x,y+height*(i-3)/8,surface+frontInset*.46],[width*.91,height*.045,frontInset*.28],frame,'front','vent');
 }
 vents(container?w*.375:0,container?h*.30:h*.28,container?w*.15:w*.67,container?h*.22:h*.19);
 // Passive display hardware: blank screen and physical coloured lenses. No
 // invented charge, capacity, SOC, power values or live light animation.
 const cx=container?w*.375:-w*.12,cy=h*.735,sw=container?w*.105:w*.38,sh=h*.13;
 box('screen-bezel',[cx,cy,surface+frontInset*.28],[sw*1.15,sh*1.19,frontInset*.55],chassis,'front','control-bezel');
 const screen=box('blank-display-screen',[cx,cy,surface+frontInset*.59],[sw,sh,frontInset*.10],glass,'front','control');controls.set('screen',screen);screen.userData.controlId='screen';
 box('screen-reflection',[cx-sw*.27,cy+sh*.38,surface+frontInset*.78],[sw*.36,sh*.028,frontInset*.08],frame,'front','detail');
 const lensRadius=h*.014;
 for(const [i,[id,m]]of [['status-ready',green],['status-warning',amber],['status-fault',fault]].entries()){
  const x=cx+(i-1)*sw*.32,y=h*.855;
  cylinder('lamp-ring:'+id,x,y,surface+frontInset*.30,lensRadius*1.30,frontInset*.48,metal,'control-bezel');
  const lens=cylinder(id,x,y,surface+frontInset*.59,lensRadius,frontInset*.20,m,'control');lens.userData.controlId=id;lens.userData.liveTelemetry=false;controls.set(id,lens);
 }
 const ex=container?cx:w*.29,ey=container?h*.59:h*.735,r=h*.025;
 cylinder('emergency-stop-yellow-collar',ex,ey,surface+frontInset*.24,r*1.55,frontInset*.40,yellow,'estop-collar');
 cylinder('emergency-stop-stem',ex,ey,surface+frontInset*.53,r*.61,frontInset*.25,red,'estop-stem');
 const stop=cylinder('emergency-stop-mushroom',ex,ey,surface+frontInset*.80,r,frontInset*.32,red,'control');stop.userData.controlId='estop';controls.set('estop',stop);
 box('identity-strip',[container?w*.375:0,h*.935,surface+frontInset*.08],[container?w*.13:w*.52,h*.015,frontInset*.12],stripe,'front','identity');
 const metadata={variant,size:[...size],coordinateFrame:'bottom-centred; +Z front',manufacturerVerified:false,liveTelemetry:false,includesPCS:false,sideExits,ports:exits,note:'中性外壳教学模型。控制屏和三色灯仅为静态外观，不报告运行状态；急停外观不代表实际安全回路。尺寸和出口为展示坐标，非厂家规格或施工依据。'};
 root.userData.enclosure=metadata;let disposed=false;
 return {root,shell:root,controls,metadata,dispose(){if(disposed)return;disposed=true;root.removeFromParent();for(const r of resources)r.dispose();}};
}
