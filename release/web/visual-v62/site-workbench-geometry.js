import {usualDevices} from './site-usual-devices.js';
import {siteProductModel,deviceSupport,roofHeight,siteZoneOutline,siteBuildingFootprint,environmentProfile} from './site-workbench-core.js';
import {shapeOutline} from './site-canvas-shapes.js';
import {addSitePvRacks} from './site-pv-rack-geometry.js';
import {buildingModel,siteModel,treeModel} from './site-kit.js';
const layers={ac:{color:'#258bb1'},dc:{color:'#bd513b',negative:'#434958'}};
export {usualDevices};
/** Metre-scale teaching scene, bottom-origin buildings. Angles in degrees.
 * Gable ridge along local X; +Z south. Explicit links are conceptual, never engineering cable routing.
 * Caller owns GLB references; this module owns and disposes only its generated resources. */
export function buildSiteVisual(T,scene={},layout={},options={}){
 const editor=options.editor===true,ports=new Map();
 const root=new T.Group();root.name='site-workbench-generated';root.userData={engineeringDesign:false,coordinateFrame:'Y-up; X/Z plan; degrees'};
 const mats={};for(const [key,color]of Object.entries({wall:0xd8ddda,roof:0x768d96,trim:0xa4b6bb,glass:0x4f8198,base:0x98a5a1,plate:0xb8c3bf,road:0x586367,pv:0x153f62,frame:0xb7c3c9,zone:0x4d9b8c,wire:0xc78736,dark:0x42565b,grass:0x5e9a52,hedge:0x427746,hedgeTip:0x5c9148,bark:0x67503a,leaf:0x467943,leafSun:0x64994d}))mats[key]=new T.MeshStandardMaterial({color,roughness:.65,metalness:key==='frame'?.5:.12});
 const region={roof:32,wall:64,plate:96,road:96,grass:128,pv:192,frame:192};
 for(const [key,code] of Object.entries(region))mats[key].userData.renderRegion=code;
 const unit=new T.BoxGeometry(1,1,1),positions=new Map(),warnings=[],pvGeometries=new Map(),pvMaterials=[mats.frame,mats.pv];
 const anchor=(parent,id,key,p,dir=[0,0,1])=>{
  const o=new T.Object3D();o.name='port:'+key;o.position.fromArray(p);o.userData={conceptual:true,engineeringVerified:false};parent.add(o);
  parent.updateWorldMatrix(true,false);const point=o.getWorldPosition(new T.Vector3()),direction=new T.Vector3(...dir).transformDirection(parent.matrixWorld);
  if(!ports.has(id))ports.set(id,new Map());ports.get(id).set(key,{point,direction});
 };
 const angle=v=>T.MathUtils.degToRad(Number(v)||0);
 const add=(parent,name,geometry,material,pos=[0,0,0],scale)=>{const o=new T.Mesh(geometry,material);o.name=name;o.position.fromArray(pos);if(scale)o.scale.fromArray(scale);o.castShadow=true;o.receiveShadow=true;parent.add(o);return o};
 const box=(parent,name,p,s,m=mats.wall)=>add(parent,name,unit,m,p,s);
 const envelope=(parent,name,geo,p,scale,mat=mats.wall)=>add(parent,name,geo,mat,p,scale);

 // One solid, one non-overlapping top surface. Frame edges and cell strips
 // share the same top plane, instead of three thin solids fighting for depth.
 function pvSurface(w,d){
  const key=w+':'+d;if(pvGeometries.has(key))return pvGeometries.get(key);
  const base=new T.BoxGeometry(w,.045,d),skin=base.toNonIndexed();base.dispose();skin.translate(0,.0075,0);
  const old=skin.getAttribute('position'),p=[],u=[];
  for(let i=0;i<old.count;i+=3){
   if(skin.getAttribute('normal').getY(i)>.99)continue;
   for(let j=i;j<i+3;j++){p.push(old.getX(j),old.getY(j),old.getZ(j));u.push(0,0);}
  }
  skin.dispose();
  const x=w/2,z=d/2,b=Math.min(.0175,w*.18,d*.18),c=Math.min(.006,w*.06),y=.030;
  const quad=(l,r,n,f)=>{p.push(l,y,n,l,y,f,r,y,n,r,y,n,l,y,f,r,y,f);u.push(0,0,0,1,1,0,1,0,0,1,1,1);};
  quad(-x,-x+b,-z,z);quad(x-b,x,-z,z);
  quad(-x+b,x-b,-z,-z+b);quad(-x+b,x-b,z-b,z);
  quad(-c,c,-z+b,z-b);
  const frameCount=p.length/3;
  quad(-x+b,-c,-z+b,z-b);quad(c,x-b,-z+b,z-b);
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(p,3));geo.setAttribute('uv',new T.Float32BufferAttribute(u,2));geo.computeVertexNormals();
  geo.addGroup(0,frameCount,0);geo.addGroup(frameCount,p.length/3-frameCount,1);
  pvGeometries.set(key,geo);return geo;
 }
 const beam=(parent,name,a,b,width,mat=mats.trim)=>{const av=new T.Vector3(...a),v=new T.Vector3(...b).sub(av);if(v.length()<1e-8)return;const o=box(parent,name,av.addScaledVector(v,.5).toArray(),[width,v.length(),width],mat);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return o};
 function polygon(points,height){const shape=new T.Shape();points.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z));shape.closePath();const geo=new T.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false});geo.rotateX(-Math.PI/2);return geo;}
 // Extrude a local Z/Y wall section across X. All roof profiles follow the layout core formula.
 function section(w,points){
  const vertices=[],n=points.length;for(const x of [-w/2,w/2])for(const[z,y]of points)vertices.push(x,y,z);
  const indices=[],shape=points.map(([z,y])=>new T.Vector2(z,y));
  for(const [a,b,c]of T.ShapeUtils.triangulateShape(shape,[]))indices.push(a,b,c,n+c,n+b,n+a);
  for(let i=0;i<n;i++){const j=(i+1)%n;indices.push(n+j,j,i,n+i,n+j,i);}
  // Duplicated triangle vertices keep the light discontinuity exactly at each
  // wall/roof seam. Indexed shared vertices averaged unrelated face normals.
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(indices.flatMap(i=>vertices.slice(i*3,i*3+3)),3));geo.computeVertexNormals();return geo;
 }
 // Footprint samples are already in local X/Z. Clip triangles at the gable ridge
 // rather than bridging a concavity or averaging across two roof slopes.
 function customShell(outline,top,base,edgeOnly=false){
  const triangles=T.ShapeUtils.triangulateShape(outline.map(([x,z])=>new T.Vector2(x,z)),[]),v=[];
  function tri(a,b,c){v.push(...a,...b,...c);}
  const up=(a,b,c)=>(b[1]-a[1])*(c[0]-a[0])-(b[0]-a[0])*(c[1]-a[1]);
  function cap(points,height,above){
   for(let i=1;i<points.length-1;i++){
    const a=points[0],b=points[i],c=points[i+1],cross=up(a,b,c);
    if(Math.abs(cross)<1e-9)continue;
    const q=([x,z])=>[x,height(z),z];
    if((cross>0)===above)tri(q(a),q(b),q(c));else tri(q(a),q(c),q(b));
   }
  }
  function clip(poly,sign){
   const out=[];let a=poly.at(-1);
   for(const b of poly){
    if((a[1]*sign>=0)!==(b[1]*sign>=0))out.push([a[0]+(b[0]-a[0])*a[1]/(a[1]-b[1]),0]);
    if(b[1]*sign>=0)out.push(b);
    a=b;
   }
   return out;
  }
  if(!edgeOnly)for(const indices of triangles){
   const p=indices.map(i=>outline[i]);cap(clip(p,-1),top,true);cap(clip(p,1),top,true);cap(clip(p,-1),base,false);cap(clip(p,1),base,false);
  }
  const signed=outline.reduce((n,a,i)=>{const b=outline[(i+1)%outline.length];return n+a[0]*b[1]-a[1]*b[0];},0);
  for(let i=0;i<outline.length;i++){
   let a=outline[i],b=outline[(i+1)%outline.length];if(signed<0)[a,b]=[b,a];
   const points=a[1]*b[1]<0?[a,[a[0]+(b[0]-a[0])*a[1]/(a[1]-b[1]),0],b]:[a,b];
   for(let j=1;j<points.length;j++){
    const [x,z]=points[j-1],[u,w]=points[j],A=[x,base(z),z],B=[u,base(w),w],U=[x,top(z),z],V=[u,top(w),w];
    tri(A,U,B);tri(B,U,V);
   }
  }
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(v,3));geo.computeVertexNormals();return geo;
 }
 // Join adjacent sweeps at one shared miter. This removes the overlapping
 // same-colour boxes previously used for every sample of an open grass/hedge path.
 function ribbon(points,width,closed,lo,hi){
  const sides=[],half=width/2,normal=(a,b)=>{const [dx,dz]=[b[0]-a[0],b[1]-a[1]],len=Math.hypot(dx,dz);return len>1e-8?[-dz/len,dx/len]:[0,0];};
  for(let i=0;i<points.length;i++){
   const p=points[i],a=(i||closed)?normal(points[(i-1+points.length)%points.length],p):null,b=(i<points.length-1||closed)?normal(p,points[(i+1)%points.length]):null;
   let [nx,nz]=a&&b?[a[0]+b[0],a[1]+b[1]]:(a||b||[0,0]);const len=Math.hypot(nx,nz);
   if(len>1e-8){nx/=len;nz/=len;}else [nx,nz]=b||a||[1,0];
   const n=b||a||[1,0],depth=half/Math.max(.48,Math.abs(nx*n[0]+nz*n[1]));
   sides.push([[p[0]+nx*depth,p[1]+nz*depth],[p[0]-nx*depth,p[1]-nz*depth],p]);
  }
  const v=[],tri=(a,b,c)=>v.push(...a,...b,...c),pt=([x,z],y)=>[x,y,z];
  for(let i=0,n=sides.length-(closed?0:1);i<n;i++){
   const [a,b,p]=sides[i],[c,d,q]=sides[(i+1)%sides.length];
   const A=pt(a,hi(p)),B=pt(b,hi(p)),C=pt(c,hi(q)),D=pt(d,hi(q));
   const aa=pt(a,lo(p)),bb=pt(b,lo(p)),cc=pt(c,lo(q)),dd=pt(d,lo(q));
   tri(A,C,B);tri(B,C,D);tri(aa,bb,cc);tri(bb,dd,cc);
   tri(aa,cc,A);tri(A,cc,C);tri(bb,B,dd);tri(B,D,dd);
   if(!closed&&i===0){tri(aa,A,bb);tri(bb,A,B);}
   if(!closed&&i===n-1){tri(cc,dd,C);tri(C,dd,D);}
  }
  const g=new T.BufferGeometry(),uv=[];for(let i=0;i<v.length;i+=3)uv.push(v[i],v[i+2]);
  g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();return g;
 }
 const extraMaterials=new Map();
 function paint(color,fallback){
  if(typeof color!=='string'||!/^#[0-9a-fA-F]{6}$/.test(color))return mats[fallback];
  const key=fallback+':'+color;
  if(!extraMaterials.has(key))extraMaterials.set(key,new T.MeshStandardMaterial({
   color,roughness:.68,metalness:.12,userData:{renderRegion:region[fallback]??0}
  }));
  return extraMaterials.get(key);
 }
 // Clip the requested opening against each facade segment, not just the
 // single segment under its centre (curves otherwise reduce it to a sliver).
 function facadeOpening(outline,face,offset,width,bottom,height,ceiling){
  const axis=(face==='north'||face==='south')?0:1,other=1-axis;
  const sign=(face==='north'||face==='west')?-1:1;
  const winding=Math.sign(outline.reduce((n,a,i)=>{const b=outline[(i+1)%outline.length];return n+a[0]*b[1]-a[1]*b[0];},0))||1;
  const lo=offset-width/2,hi=offset+width/2,segments=[],cuts=[lo,hi],pos=[];
  for(let i=0;i<outline.length;i++){
   const edges=[outline[i],outline[(i+1)%outline.length]],d=edges[1].map((v,j)=>v-edges[0][j]);
   const normal=[winding*d[1],-winding*d[0]];
   if(Math.abs(d[axis])<1e-8||normal[other]*sign<=1e-8)continue;
   const a=Math.max(lo,Math.min(edges[0][axis],edges[1][axis])),z=Math.min(hi,Math.max(edges[0][axis],edges[1][axis]));
   if(z-a<=1e-7)continue;
   const depth=v=>edges[0][other]+(v-edges[0][axis])/d[axis]*d[other];
   segments.push({a,z,depth});cuts.push(a,z);
  }
  cuts.sort((a,b)=>a-b);
  for(let i=1;i<cuts.length;i++){
   const a=cuts[i-1],b=cuts[i],mid=(a+b)/2;
   if(b-a<=1e-7)continue;
   let edge=null;
   for(const option of segments)if(mid>option.a-1e-8&&mid<option.z+1e-8&&(!edge||option.depth(mid)*sign>edge.depth(mid)*sign))edge=option;
   if(!edge)continue;
   const contour=(u,y,inset)=>{
    const base=[0,0];base[axis]=u;base[other]=edge.depth(u)+inset*sign;
    return [base[0],Math.min(y,ceiling(base[1])-0.025),base[1]];
   };
   const A=contour(a,bottom,.025),B=contour(b,bottom,.025),U=contour(a,bottom+height,.025),V=contour(b,bottom+height,.025);
   if(Math.min(U[1],V[1])-bottom<.05)continue;
   if((axis===0&&sign>0)||(axis===1&&sign<0))pos.push(...A,...B,...U,...B,...V,...U);
   else pos.push(...A,...U,...B,...B,...U,...V);
  }
  if(!pos.length)return null;
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.computeVertexNormals();return geo;
 }
 function profiledBuilding(g,b,outline,w,d,h,s){
  const profile=b.profile,category=profile.category,roof=profile.roof;
  const height=z=>roof==='gable'?h+Math.tan(s)*Math.max(0,d/2-Math.abs(z)):
   roof==='shed'?h+Math.tan(s)*Math.max(0,d/2-z):h;
  const low=z=>height(z)-.095;
  const roofMat=paint(profile.colors?.roof,'roof'),wallMat=paint(profile.colors?.wall,'wall');
  g.userData.category=category;g.userData.roof=roof;
  if(category==='carport'){
   const step=Math.max(1,Math.ceil(outline.length/12));
   for(let i=0;i<outline.length;i+=step){
    const [x,z]=outline[i],top=Math.max(.21,low(z));
    box(g,'参数车棚柱',[x,top/2,z],[.16,top,.16],wallMat);
   }
   add(g,'参数车棚檐梁',ribbon(outline,.12,true,p=>low(p[1])-.13,p=>low(p[1])-.025),wallMat);
  }else envelope(g,'参数建筑围护墙',customShell(outline,low,()=>0,true),undefined,undefined,wallMat);
  envelope(g,'参数建筑屋面',customShell(outline,height,low),undefined,undefined,roofMat);
  if(profile.parapet)add(g,'参数女儿墙',ribbon(outline,.135,true,p=>height(p[1])-.011,p=>height(p[1])+(profile.parapetHeight??.40)),wallMat);
  if(category==='house'||category==='office'){
   const n=Math.min(16,Math.max(1,Number(profile.floors)||1));
   for(let f=1;f<n;f++){const y=h*f/n;const edge=ribbon(outline,.075,true,()=>y-.031,()=>y+.031);
    const trim=add(g,category==='house'?'住宅层间装饰线':'办公楼层间装饰线',edge,mats.trim);trim.castShadow=false;
   }
  }
  const seenOpenings=new Set();
  if(category!=='carport')for(const op of profile.openings||[]){
   const key=[op.kind,op.face,op.offset,op.bottom,op.w,op.h].join('|');if(seenOpenings.has(key))continue;seenOpenings.add(key);
   const geometry=facadeOpening(outline,op.face,op.offset,op.w,op.bottom,op.h,low);
   if(!geometry)continue;
   const isDoor=op.kind==='door',m=paint(isDoor?profile.colors?.door:profile.colors?.window,isDoor?'dark':'glass');
   const piece=add(g,isDoor?'参数门':'参数窗',geometry,m);piece.castShadow=false;
  }
 }
 // A rectangular building without doors and windows of its own is drawn as the common model of its kind.
 const usual=(p,h)=>{const list=p.openings??[],windows=list.filter(o=>o.kind==='window').length;return p.ownOpenings!==true&&list.length-windows<=1&&(!list.length||windows===4*Math.min(5,p.floors??1)||h<1);};
 function commonBuilding(g,b,w,d,h,s){
  const p=b.profile??{},category=p.category??(b.type==='office'?'office':b.type==='carport'?'carport':'factory'),roof=p.roof??(['gable','shed'].includes(b.type)?b.type:'flat');
  const id=buildingModel(category,roof,p.style);
  if(!id||w<2.4||d<2.4||h<2.2||!usual(p,h))return false;
  const tone=(c,k)=>'#'+new T.Color(c).multiplyScalar(k).getHexString(),c=p.colors??{};
  const model=siteModel(T,id,{size:[w,h,d],bare:true,floors:p.floors??b.floors,rise:roof==='gable'?Math.tan(s)*d/2:roof==='shed'?Math.tan(s)*d:undefined,parapet:roof==='flat'?(p.parapet??true)?p.parapetHeight??.4:0:undefined,
   colors:{...(c.wall?{wall:c.wall,wall2:tone(c.wall,.86)}:{}),...(c.roof?{roof:c.roof,deck:c.roof}:{}),...(c.door?{door:c.door}:{}),...(c.window?{window:c.window,glass:c.window}:{})}});
  for(const mesh of model.children)mesh.material.userData.renderRegion=['roof','deck'].includes(mesh.name)?region.roof:region.wall;
  g.userData.category=category;g.userData.roof=roof;g.userData.commonModel=id;
  g.add(...model.children);
  return true;
 }
 function roofStairs(g,b,d,h,s){
  const profile=b.profile,stair=profile?.stairwell;if(!stair||profile.category==='carport')return;
  const roof=profile.roof,height=z=>roof==='gable'?h+Math.tan(s)*Math.max(0,d/2-Math.abs(z)):roof==='shed'?h+Math.tan(s)*Math.max(0,d/2-z):h;
  const roofMat=paint(profile.colors?.roof,'roof'),wallMat=paint(profile.colors?.wall,'wall');
  const sides=[stair.z-stair.d/2,stair.z+stair.d/2];
  if(sides[0]<0&&sides[1]>0)sides.push(0);
  const heights=sides.map(height),base=Math.min(...heights)-.09,top=Math.max(...heights)+stair.h;
  const kind=stair.roof??'flat',rise=Math.min(.70,stair.d*.22),half=stair.d/2;
  const peak=z=>kind==='gable'?rise*(1-Math.abs(z)/half):kind==='shed'?rise*(half-z)/stair.d:0;
  const boundary=[[-stair.w/2,-half],[stair.w/2,-half],[stair.w/2,half],[-stair.w/2,half]];
  const walls=envelope(g,'屋顶楼梯井',customShell(boundary,z=>top-base+peak(z),()=>0,true),[stair.x,base,stair.z],undefined,wallMat);
  const cap=add(g,'楼梯井顶盖',customShell(boundary,z=>peak(z)+.12,z=>peak(z)),roofMat,[stair.x,top,stair.z]);
  walls.userData.stairId=b.id;cap.userData.stairId=b.id;cap.userData.roof=kind;
 }
 /** Open steel frame: posts down to the roof below, beams across, purlins that carry the modules. */
 function steelFrame(g,b,outline,h,host){
  const c=b.profile?.colors??{},posts=paint(c.wall,'frame'),deck=paint(c.roof,'trim');
  const top=(x,z)=>{const [u,v]=turned(b,x,z);return (roofHeight(b,u,v)??b.base+h)-b.base;};
  const foot=(x,z)=>{const [u,v]=turned(b,x,z),y=host&&roofHeight(host,u,v);return y===null||y===undefined?-(b.drop??0):y-b.base;};
  // Inside runs of a line across the outline, along x or along z.
  const runs=(axis,at)=>{const cut=[],o=1-axis;
   for(let i=0;i<outline.length;i++){const a=outline[i],q=outline[(i+1)%outline.length];if((a[o]<=at&&q[o]>at)||(q[o]<=at&&a[o]>at))cut.push(a[axis]+(at-a[o])*(q[axis]-a[axis])/(q[o]-a[o]));}
   cut.sort((a,b)=>a-b);const out=[];for(let i=1;i<cut.length;i+=2)if(cut[i]-cut[i-1]>.3)out.push([cut[i-1],cut[i]]);return out;};
  const lines=(half,step)=>{const n=Math.max(1,Math.ceil((2*half-.3)/step));return Array.from({length:n+1},(_,i)=>-half+.15+(2*half-.3)*i/n);};
  const ridge=(b.profile?.roof??'flat')==='gable';
  for(const x of lines(b.w/2,6))for(const [lo,hi]of runs(1,x)){
   const n=Math.max(1,Math.ceil((hi-lo)/6)),zs=Array.from({length:n+1},(_,i)=>lo+.1+(hi-lo-.2)*i/n);
   for(const z of zs){const y=top(x,z)-.3,f=foot(x,z);if(y-f>.1){box(g,'钢柱',[x,(y+f)/2,z],[.18,y-f,.18],posts);box(g,'柱脚',[x,f+.02,z],[.36,.04,.36],posts);}}
   const bends=ridge&&lo<0&&hi>0?[lo,0,hi]:[lo,hi];
   for(let i=1;i<bends.length;i++)beam(g,'钢梁',[x,top(x,bends[i-1])-.22,bends[i-1]],[x,top(x,bends[i])-.22,bends[i]],.16,posts);
  }
  for(const z of lines(b.d/2,1.5))for(const [lo,hi]of runs(0,z))beam(g,'檩条',[lo,top((lo+hi)/2,z)-.08,z],[hi,top((lo+hi)/2,z)-.08,z],.1,deck);
 }
 const turned=(b,x,z)=>{const c=Math.cos(angle(b.yaw)),q=Math.sin(angle(b.yaw));return [b.x+x*c+z*q,b.z-x*q+z*c];};
 function roofItem(g,b,outline,w,d,h){
  const kind=b.mount.kind,c=b.profile?.colors??{},host=(scene.buildings||[]).find(o=>o.id===b.mount.host);
  g.userData.mount=kind;
  if(kind==='steel'){steelFrame(g,b,outline,h,host);return true;}
  if((b.drop??0)>.01)add(g,'找平底座',customShell(outline,()=>0,()=>-b.drop,true),kind==='stair'||kind==='room'?paint(c.wall,'wall'):mats.base);
  if(kind==='tank'||kind==='cooler'){
   const model=siteModel(T,'yd-'+kind,{size:[w,h,d]});for(const mesh of model.children)mesh.material.userData.renderRegion=region.wall;
   g.add(...model.children);return true;
  }
  if(kind==='hvac'){
   box(g,'机组外壳',[0,h*.5,0],[w,h*.92,d],paint(c.wall,'wall'));
   const fan=new T.CylinderGeometry(1,1,.08,24),n=Math.max(1,Math.round(w/Math.max(.8,d))),size=Math.min(w/n,d)*.38;
   for(let i=0;i<n;i++)add(g,'风机',fan,mats.dark,[w*((i+.5)/n-.5),h*.97,0],[size,1,size]);
   for(const side of [-1,1])box(g,'进风格栅',[0,h*.5,side*(d/2+.01)],[w*.86,h*.62,.02],mats.dark);
   return true;
  }
  if(kind==='skylight'){
   add(g,'天窗边框',customShell(outline,()=>h*.7,()=>0),mats.trim);
   add(g,'天窗玻璃',customShell(outline.map(([x,z])=>[x*.96,z*.9]),()=>h,()=>h*.7),mats.glass);return true;
  }
  return false;
 }
 for(const b of scene.buildings||[]){
  const g=new T.Group();g.name='building:'+b.id;g.userData={buildingId:b.id,type:b.type,name:b.name};g.position.set(b.x||0,b.base??0,b.z||0);g.rotation.y=angle(b.yaw);root.add(g);
  const w=Math.max(.3,b.w||10),d=Math.max(.3,b.d||8),h=Math.max(.3,b.h||3),s=angle(b.slope??15),rise=Math.tan(s)*d/2,e=.22,type=b.type;
  const outline=Array.isArray(b.outline)&&b.outline.length>=3?b.outline:[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]];
  const rectangle=outline.length===4&&new Set(outline.map(([x,z])=>[Math.sign(x),Math.sign(z)].join(','))).size===4&&outline.every(([x,z])=>Math.abs(Math.abs(x)-w/2)<1e-7&&Math.abs(Math.abs(z)-d/2)<1e-7);
  if(b.mount&&roofItem(g,b,outline,w,d,h)){}
  else if(rectangle&&!b.mount&&commonBuilding(g,b,w,d,h,s))roofStairs(g,b,d,h,s);
  else if(b.profile){profiledBuilding(g,b,outline,w,d,h,s);roofStairs(g,b,d,h,s);
  }else if(type==='freeform'){
   envelope(g,'自由轮廓墙体',polygon(outline,h-.08));add(g,'自由轮廓屋面',polygon(outline,.08),mats.roof,[0,h-.08,0]);
   for(let i=0;i<outline.length;i++){const a=outline[i],bb=outline[(i+1)%outline.length];beam(g,'自由轮廓檐口',[a[0],h,a[1]],[bb[0],h,bb[1]],.13)}
  }else if(b.shape&&Array.isArray(b.outline)&&b.outline.length>=3&&!rectangle){
   const height=z=>type==='gable'?h+Math.tan(s)*(d/2-Math.abs(z)):
    (type==='shed'||type==='carport')?h+Math.tan(s)*(d/2-z):h;
   const low=z=>height(z)-.08;
   if(type==='carport'){
    const stride=Math.max(1,Math.ceil(outline.length/12));
    for(let i=0;i<outline.length;i+=stride){
     const [x,z]=outline[i],y=Math.max(.25,low(z));box(g,'轮廓车棚柱',[x,y/2,z],[.14,y,.14],mats.dark);
    }
   }else envelope(g,'轮廓建筑围护墙',customShell(outline,low,()=>0,true));
   add(g,'跟随轮廓的屋面',customShell(outline,height,low),mats.roof);
   const groupSize=outline.length;
   const signed=outline.reduce((n,a,i)=>{const b=outline[(i+1)%groupSize];return n+a[0]*b[1]-a[1]*b[0];},0);
   // Keep preset office windows, but place them on actual footprint segments.
   if(type==='office'&&groupSize<=12)for(let i=0;i<groupSize;i++){
    const a=outline[i],next=outline[(i+1)%groupSize],dx=next[0]-a[0],dz=next[1]-a[1],len=Math.hypot(dx,dz);
    const count=Math.min(10,Math.floor(len/2.2)),floors=Math.min(8,Math.max(1,b.floors||3));
    for(let col=0;col<count;col++)for(let floor=0;floor<floors;floor++){
     const t=(col+.5)/count,sgn=Math.sign(signed),p=[a[0]+dx*t+sgn*dz/len*.016,(floor+.59)*h/floors,a[1]+dz*t-sgn*dx/len*.016];
     box(g,'轮廓立面窗',p,[Math.min(1.2,len/count*.55),Math.min(.8,h/floors*.36),.024],mats.glass).rotation.y=-Math.atan2(dz,dx);
    }
   }
  }else if(type==='carport'){
   for(const x of [-w*.4,w*.4])for(const z of [-d*.38,d*.38])box(g,'车棚柱',[x,h/2,z],[.14,h,.14],mats.dark);
   for(const z of [-d*.38,d*.38])box(g,'车棚横梁',[0,h-.1,z],[w,.18,.14],mats.trim);
   const roof=box(g,'车棚单坡顶',[0,h+rise,0],[w+e*2,.08,(d+e*2)/Math.cos(s)],mats.roof);roof.rotation.x=s;
  }else{
   if(type==='gable')envelope(g,'双坡山墙与围护',section(w,[[-d/2,0],[d/2,0],[d/2,h],[0,h+rise],[-d/2,h]]));
   else if(type==='shed')envelope(g,'单坡高低墙',section(w,[[-d/2,0],[d/2,0],[d/2,h],[-d/2,h+rise*2]]));
   else envelope(g,'建筑围护墙',unit,[0,(h-.08)/2,0],[w,h-.08,d]);
   if(type==='gable'){
    for(const side of [-1,1]){const roof=box(g,side<0?'北坡屋面':'南坡屋面',[0,h+rise/2,side*d/4],[w+2*e,.07,(d/2+2*e)/Math.cos(s)],mats.roof);roof.rotation.x=side*s;}
    box(g,'屋脊压条',[0,h+rise+.05,0],[w+2*e,.10,.17],mats.trim);
   }else if(type==='shed'){
    const roof=box(g,'单坡屋面',[0,h+rise,0],[w+2*e,.07,(d+2*e)/Math.cos(s)],mats.roof);roof.rotation.x=s;
   }else{
    box(g,'平屋面板',[0,h-.04,0],[w+e*2,.08,d+e*2],mats.roof);
    for(const side of [-1,1]){box(g,'女儿墙长边',[0,h+.13,side*d/2],[w,.26,.13]);box(g,'女儿墙短边',[side*w/2,h+.13,0],[.13,.26,d-.13]);}
   }
   for(const side of [-1,1]){
    const yy=type==='shed'?h+(side<0?rise*2:0):h;
    box(g,'屋檐收边',[0,yy-.035,side*(d/2+e)],[w+2*e,.12,.12],mats.trim);
    const floors=Math.min(12,Math.max(1,type==='office'?b.floors||3:1));
    for(let floor=0;floor<floors;floor++)for(let i=0,n=editor?Math.max(1,Math.min(28,Math.floor(w/2.2))):Math.max(2,Math.floor(w/2.2));i<n;i++)box(g,'立面窗',[editor?w*((i+.5)/n-.5):(-w/2+1.1)+i*2.2,(floor+.58)*h/floors,side*(d/2+.014)],[Math.min(1.25,w*.13),Math.min(.8,h/floors*.38),.028],mats.glass);
   }
   box(g,'入口门',[w*.27,Math.min(h*.38,1.1),d/2+.025],[Math.min(1.5,w*.16),Math.min(h*.76,2.2),.05],mats.dark);
  }
  positions.set(b.id,new T.Vector3(b.x||0,(b.base??0)+.15,b.z||0));
 }
 const environment=scene.environment||[];
 const foliage=environment.some(e=>e.kind==='hedge')?new T.IcosahedronGeometry(1,1):null;
 const isInside=([x,z],poly)=>{
  let hit=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
   const [ax,az]=poly[i],[bx,bz]=poly[j];
   if((az>z)!==(bz>z)&&x<(bx-ax)*(z-az)/(bz-az)+ax)hit=!hit;
  }
  return hit;
 };
 function pathSampler(points,closed){
  const spans=[];let length=0;
  const count=points.length-Number(!closed);
  for(let i=0;i<count;i++){
   const a=points[i],b=points[(i+1)%points.length],size=Math.hypot(a[0]-b[0],a[1]-b[1]);
   if(size<=1e-7)continue;spans.push({a,b,size,start:length});length+=size;
  }
  const sample=f=>{
   const d=f*length,span=spans.find(s=>s.start+s.size>=d)??spans.at(-1);
   if(!span)return points[0];
   const {a,b,size,start}=span,t=(d-start)/size;return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  };
  return {spans,length,sample};
 }
 function areaTrees(points,preferred){
  const x=points.map(p=>p[0]),z=points.map(p=>p[1]),loX=Math.min(...x),loZ=Math.min(...z),w=Math.max(...x)-loX,d=Math.max(...z)-loZ;
  const spacing=Math.max(preferred,Math.sqrt(w*d/30),w/27,d/27);
  const nx=Math.max(1,Math.floor(w/spacing)),nz=Math.max(1,Math.floor(d/spacing)),list=[];
  for(let iz=0;iz<nz;iz++)for(let ix=0;ix<nx;ix++){
   const p=[loX+w*(ix+.5)/nx,loZ+d*(iz+.5)/nz];if(isInside(p,points))list.push(p);
  }
  if(!list.length){
   const tris=T.ShapeUtils.triangulateShape(points.map(([x,z])=>new T.Vector2(x,z)),[]);
   if(tris.length){const i=tris[0];list.push([0,1].map(k=>i.reduce((v,j)=>v+points[j][k]/3,0)));}
  }
  return list.slice(0,30);
 }
 // The drawing is preserved; only displayed pavement is trimmed against
 // enclosed ground-floor walls. Sections clipped by a wall do not participate
 // in depth testing or appear through it at a grazing camera angle.
 const aabb=points=>points.reduce(([lx,lz,hx,hz],[x,z])=>[Math.min(lx,x),Math.min(lz,z),Math.max(hx,x),Math.max(hz,z)],[Infinity,Infinity,-Infinity,-Infinity]);
 const meeting=(a,b)=>a[0]<=b[2]&&a[1]<=b[3]&&a[2]>=b[0]&&a[3]>=b[1];
 const signed=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
 const enclosed=environment.some(e=>e.kind==='road')?(scene.buildings??[]).filter(b=>!b.mount&&(b.profile?.category??b.type)!=='carport').map(b=>{
  const poly=siteBuildingFootprint(b),bounds=aabb(poly);
  const cuts=T.ShapeUtils.triangulateShape(poly.map(p=>new T.Vector2(...p)),[]).flatMap(idx=>{
   const v=idx.map(i=>poly[i]),a=signed(v[0],v[1],v[2]);
   if(Math.abs(a)<1e-10)return [];
   if(a<0)[v[1],v[2]]=[v[2],v[1]];
   return [{v,bounds:aabb(v)}];
  });
  return {bounds,cuts};
 }):[];
 function trimRoad(geometry){
  if(!enclosed.length)return geometry;
  geometry.computeBoundingBox();
  const {min,max}=geometry.boundingBox,overlap=enclosed.filter(b=>meeting(b.bounds,[min.x,min.z,max.x,max.z]));
  if(!overlap.length)return geometry;
  const cuts=overlap.flatMap(b=>b.cuts);
  const eps=1e-8,flat=p=>[p[0],p[2]];
  function subtractTriangle(poly,v){
   let inside=poly;const result=[];
   for(let j=0;j<3&&inside.length>=3;j++){
    const a=v[j],b=v[(j+1)%3],outer=[],inner=[];
    let last=inside.at(-1),dLast=signed(a,b,flat(last));
    if(Math.abs(dLast)<=eps)dLast=0;
    for(const cur of inside){
     let d=signed(a,b,flat(cur));if(Math.abs(d)<=eps)d=0;
     if((dLast<0&&d>0)||(dLast>0&&d<0)){
      const k=dLast/(dLast-d),hit=last.map((n,j)=>n+(cur[j]-n)*k);
      outer.push(hit);inner.push(hit);
     }
     if(d<=0)outer.push(cur);
     if(d>=0)inner.push(cur);
     last=cur;dLast=d;
    }
    // Strict outside test prevents a coplanar facade edge from being emitted
    // into both the retained and removed fragments.
    if(outer.length>=3&&outer.some(p=>signed(a,b,flat(p))< -eps))result.push(outer);
    inside=inner;
   }
   return result;
  }
  const p=geometry.getAttribute('position'),uv=geometry.getAttribute('uv'),ix=geometry.index;
  const position=[],tex=[];
  for(let i=0;i<(ix?.count??p.count);i+=3){
   const tri=[i,i+1,i+2].map(k=>{const j=ix?ix.getX(k):k;return [p.getX(j),p.getY(j),p.getZ(j),uv?.getX(j)??0,uv?.getY(j)??0];});
   let rest=[tri];const bounds=aabb(tri.map(flat));
   for(const cut of cuts)if(rest.length&&meeting(bounds,cut.bounds))
    rest=rest.flatMap(poly=>meeting(aabb(poly.map(flat)),cut.bounds)?subtractTriangle(poly,cut.v):[poly]);
   for(const poly of rest)for(let k=1;k<poly.length-1;k++){
    const [a,b,c]=[poly[0],poly[k],poly[k+1]];
    const u=b.slice(0,3).map((n,j)=>n-a[j]),v=c.slice(0,3).map((n,j)=>n-a[j]);
    if(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])<=1e-9)continue;
    for(const item of [a,b,c]){position.push(...item.slice(0,3));tex.push(...item.slice(3));}
   }
  }
  geometry.dispose();
  const output=new T.BufferGeometry();
  output.setAttribute('position',new T.Float32BufferAttribute(position,3));
  output.setAttribute('uv',new T.Float32BufferAttribute(tex,2));
  output.computeVertexNormals();return output;
 }
 const laneMark=new T.MeshStandardMaterial({color:0xf0b429,roughness:.7});extraMaterials.set('lane',laneMark);laneMark.userData.renderRegion=region.road;
 for(const [index,e] of environment.entries()){
  if(!['grass','hedge','tree','road'].includes(e.kind)||!e.shape)continue;
  const points=shapeOutline(e.shape),closed=e.shape.kind!=='line'||e.shape.closed===true;
  const group=new T.Group();group.name='environment:'+e.id;group.userData={environmentId:e.id,kind:e.kind,name:e.name};root.add(group);
  const {length,sample,spans}=pathSampler(points,closed),{height,width,spacing,color,type}=environmentProfile(e.kind,e.profile);
  // Physically distinct material tiers; same-kind overlaps have an additional
  // deterministic depth bias. All sampled segments of one path share a mesh.
  const grass=e.kind==='grass',road=e.kind==='road';
  const elevation=(road?.104:.042)+index*.00003;
  const batches=new Map();
  function instance(name,geo,material,p,scale,yaw=0,casts=true){
   if(!batches.has(name))batches.set(name,{geo,material,casts,parts:[]});
   batches.get(name).parts.push({p,scale,yaw});
  }
  const tint=(ratio=1)=>{
   const level=new T.Color(color).multiplyScalar(ratio).getHex();
   return paint('#'+level.toString(16).padStart(6,'0'),e.kind==='hedge'?'hedge':e.kind==='tree'?'leaf':e.kind);
  };
  if(grass||road){
   const mat=mats[e.kind].clone();mat.color.set(color);
   if(grass){mat.polygonOffset=true;mat.polygonOffsetFactor=-1;mat.polygonOffsetUnits=-(2+index);}
   const skin=closed?polygon(points,height):ribbon(points,width,false,()=>0,()=>height);
   const surface=road?trimRoad(skin):skin;
   if(surface.getAttribute('position').count){
    const turf=add(group,grass?(closed?'草坪地被':'草带地被'):(closed?'路面场坪':'道路路带'),
      surface,mat,[0,elevation,0]);turf.castShadow=false;
    if(road&&!closed&&width>=5&&length>6){
     // Lane marks on a road that is wide enough for two lanes.
     const n=Math.min(400,Math.max(1,Math.round(length/6)));
     for(let i=0;i<n;i++){
      const at=(i+.5)/n,span=spans.find(q=>q.start+q.size>=at*length)??spans.at(-1),[x,z]=sample(at),yaw=-Math.atan2(span.b[1]-span.a[1],span.b[0]-span.a[0]);
      if(enclosed.some(q=>meeting(q.bounds,[x-1.5,z-1.5,x+1.5,z+1.5])))continue;
      instance('车道线',unit,laneMark,[x,elevation+height+.006,z],[Math.min(3,length/n*.5),.01,.14],yaw,false);
     }
    }
   }else{surface.dispose();mat.dispose();}
  }else if(e.kind==='hedge'){
   const lo=.072+(index%11)*.013,base=tint(),tips=tint(1.24),natural=type==='natural',formal=type==='formal';
   const shrub=add(group,formal?'方修绿篱':'绿篱枝叶带',
     ribbon(points,formal?width:width*(natural?.52:.68),closed,()=>lo,()=>lo+height*(formal?1:natural?.48:.65)),base);
   if(!formal){
    const count=Math.min(64,Math.max(1,Math.ceil(length/Math.max(.22,width*(natural?.60:.91)))));
    for(let i=0;i<count;i++){
     const [x,z]=sample((i+.5)/count),size=1+(i%3-1)*(natural?.24:.09);
     const px=natural?x+Math.sin(i*2.4)*width*.12:x,pz=natural?z+Math.cos(i*2.4)*width*.12:z;
     instance(natural?'自然簇团':i%3===0?'绿篱冠层亮部':'绿篱冠层深部',foliage,i%3===0&&!natural?tips:base,
      [px,lo+height*(natural?.53+.12*(i%3):.65),pz],[width*(natural?.48:.50)*size,height*(natural?.39:.35)*size,width*.46*size],i*.77);
     if(natural&&i%2===0)instance('灌木新叶',foliage,tips,[px+width*.19,lo+height*.67,pz-width*.18],[width*.26,height*.31,width*.28],i*.51);
    }
   }
  }else{
   const count=Math.min(30,Math.max(1,Math.floor(length/spacing)));
   const trees=closed?areaTrees(points,spacing):Array.from({length:count},(_,i)=>sample((i+.5)/count));
   const ground=.03;
   const drawn=siteModel(T,treeModel(type),{size:[width,height,width],colors:{leaf:tint(1.5).color.getHex()}});
   for(const mesh of drawn.children){
    if(mesh.name==='leaf')mesh.material.userData.renderRegion=region.hedge??0;
    for(const [i,[x,z]]of trees.entries())instance(mesh.name==='leaf'?'树冠':'树干',mesh.geometry,mesh.material,[x,ground,z],[1,1,1].map(v=>v*(.92+i%3*.08)),i*1.7);
   }
  }
  const transform=new T.Object3D();
  for(const [name,{geo,material,casts,parts}]of batches){
   const mesh=new T.InstancedMesh(geo,material,parts.length);mesh.name=name;mesh.castShadow=casts;mesh.receiveShadow=true;
   for(const [i,{p,scale,yaw}]of parts.entries()){
    transform.position.fromArray(p);transform.scale.fromArray(scale);transform.rotation.y=yaw;transform.updateMatrix();mesh.setMatrixAt(i,transform.matrix);
   }
   mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();group.add(mesh);
  }

 }
 // Zone outline is visual only; no invented roof exclusion/structural safety claims.
 const zoneMat=new T.LineBasicMaterial({color:0x58a48e,transparent:true,opacity:.65});
 for(const z of scene.zones||[]){
  const host=(scene.buildings||[]).find(b=>b.id===z.buildingId);if(host&&!editor)continue;
  if(editor){
   const poly=siteZoneOutline(z,host),pts=poly.map(([x,pz])=>new T.Vector3(x,(host?(roofHeight(host,x,pz)??(host.base??0)+host.h):0)+.13,pz));if(pts.length<3)continue;
   const marks={pv:0x209678,storage:0x8255bc,charger:0x288cbd,obstacle:0xc76555,walkway:0xd7a23c},outline=new T.LineBasicMaterial({color:marks[z.kind]??0x817999,transparent:true,opacity:.76,depthWrite:false});
   const line=new T.LineLoop(new T.BufferGeometry().setFromPoints(pts),outline);line.name='zone:'+z.id;line.userData={zoneId:z.id,role:'zone-boundary'};root.add(line);
   continue;
  }
  const w=z.w||1,d=z.d||1,pts=[[-w/2,.025,-d/2],[w/2,.025,-d/2],[w/2,.025,d/2],[-w/2,.025,d/2]].map(a=>new T.Vector3(...a));
  const line=new T.LineLoop(new T.BufferGeometry().setFromPoints(pts),zoneMat);line.name='zone:'+z.id;line.position.set(z.x||0,0,z.z||0);line.rotation.y=angle(z.yaw);line.userData={zoneId:z.id,role:'zone-boundary'};root.add(line);if(z.kind!=='pv')positions.set(z.id,new T.Vector3(z.x||0,.15,z.z||0));
 }
 // One buffer geometry per frozen geometry, shared even on large arrays.
 const shells=new Map();
 const shellMaterial=new T.MeshStandardMaterial({color:0xd5dee3,roughness:.62,metalness:.12});
 const identity=m=>({productId:m.productId,configurationVersion:m.configurationVersion,modelVersion:m.version,
  ...(m.part?{cabinet:m.part}:{}),...(m.approximateDepth?{approximateDepth:true}:{}),
  ...(m.basis?{illustrationBasis:m.basis}:{}),
  ...(m.kind==='wind'?{rotorMm:m.rotorMm,hubMm:m.hubMm}:{}),
  ...(['diesel','auxiliary','wind','charging','terminal'].includes(m.kind)?{referenceOnly:true}:{})});
 /** A plain box of the size, shown until the model has arrived. */
 function shell(m){
  const key=m.sizeMm.join();
  if(!shells.has(key)){const [w,h,d]=m.sizeMm.map(mm=>mm/1000),geo=new T.BoxGeometry(w,h,d);geo.translate(0,h/2,0);shells.set(key,geo);}
  return shells.get(key);
 }
 const spec=scene.settings?.moduleVisual;
 const pv=siteProductModel(spec,'pv',spec?.productId);
 const library=options.models;
 // Modules of one area and one size are drawn together: a large roof stays quick to turn.
 const batches=new Map();
 for(const m of layout.modules||[]){
  // Use a real placed module for this PV zone, never a fictitious ground source.
  if(!positions.has(m.zoneId))positions.set(m.zoneId,new T.Vector3(m.x||0,m.y||0,m.z||0));
  const w=m.w||1.13,d=m.d||2.28,key=m.zoneId+':'+w+':'+d;
  if(!batches.has(key))batches.set(key,{zoneId:m.zoneId,w,d,modules:[]});
  batches.get(key).modules.push(m);
 }
 const pose=new T.Object3D();pose.rotation.order='YXZ';
 for(const {zoneId,w,d,modules} of batches.values()){
  const portrait=pv&&pv.sizeMm[0]/1000===w&&pv.sizeMm[2]/1000===d;
  const rotated=pv&&!portrait&&pv.sizeMm[0]/1000===d&&pv.sizeMm[2]/1000===w;
  const matched=portrait||rotated,turn=new T.Matrix4();
  if(rotated)turn.makeRotationY(Math.PI/2);
  const drawn=matched?library?.fit(pv.productId,pv.sizeMm,{flat:true})??[{geometry:pvSurface(pv.sizeMm[0]/1000,pv.sizeMm[2]/1000),material:pvMaterials}]
   :[{geometry:pvSurface(w,d),material:pvMaterials}];
  const group=new T.Group();group.name='modules:'+zoneId;
  group.userData={zoneId,count:modules.length,...(matched?identity(pv):{})};
  const places=modules.map(m=>{
   pose.position.set(m.x||0,m.y||0,m.z||0);pose.rotation.set(angle(m.tilt),angle(m.yaw),0);pose.updateMatrix();
   return pose.matrix.clone().multiply(turn);
  });
  for(const {geometry,material,matrix} of drawn){
   const mesh=new T.InstancedMesh(geometry,material,places.length);
   mesh.name=matched?'组件外形 '+pv.productId:'光伏组件（框与电池面）';
   mesh.castShadow=mesh.receiveShadow=true;mesh.userData={role:'pv-panel',zoneId,moduleIds:modules.map(m=>m.id)};
   places.forEach((place,index)=>mesh.setMatrixAt(index,matrix?pose.matrix.multiplyMatrices(place,matrix):place));
   mesh.instanceMatrix.needsUpdate=true;group.add(mesh);
  }
  if(editor&&!ports.has(zoneId)){
   const end=d/2-.035,first=new T.Group(),m=modules[0];
   first.position.set(m.x||0,m.y||0,m.z||0);first.rotation.order='YXZ';first.rotation.set(angle(m.tilt),angle(m.yaw),0);group.add(first);
   anchor(first,zoneId,'dc+',[.075,.012,end]);anchor(first,zoneId,'dc-',[-.075,.012,end]);
  }
  root.add(group);
 }
 addSitePvRacks(T,root,scene,layout.modules??[],unit);
 const placements=new Map((layout.placements||[]).map(p=>[p.id,p]));
 const devices=new Map((scene.devices||[]).map(d=>[d.id,{...d,y:deviceSupport({buildings:scene.buildings||[]},d)?.y??0,...(placements.get(d.id)||{})}]));for(const [id,p]of placements)if(!devices.has(id))devices.set(id,p);
 for(const d of devices.values()){
  // GLB ownership and insertion belong to the viewer. Do not invent a duplicate placeholder.
  if(d.kind==='glb'||d.kind==='reference')continue;
  const model=siteProductModel(d.visual,d.kind,d.productId);
  if(model){
   const wrap=new T.Group();wrap.name='device:'+d.id;
   wrap.userData={deviceId:d.id,kind:d.kind,...identity(model),engineeringDesign:false};
   // Older designs hold two cabinets of one product. The library has them as one model, drawn at the main cabinet.
   const parts=['auxiliary','terminal'].includes(model.part)?null:library?.fit(model.productId,model.sizeMm,{uniform:model.kind==='wind',natural:model.part==='main'});
   if(parts)for(const {geometry,material,matrix} of parts){
    const mesh=add(wrap,'产品外形 '+model.productId,geometry,material);matrix.decompose(mesh.position,mesh.quaternion,mesh.scale);
   }else add(wrap,'设备外形 '+model.productId,shell(model),shellMaterial);
   wrap.position.set(d.x||0,d.y||0,d.z||0);wrap.rotation.y=angle(d.yaw);root.add(wrap);
   // Existing conceptual links retain the centre fallback; no inferred terminals.
   positions.set(d.id,new T.Vector3(d.x||0,(d.y||0)+model.sizeMm[1]/2000,d.z||0));
   continue;
  }
  const body=new T.Group(),usual=usualDevices[d.kind]??(/storage|battery|container/.test(d.kind)?usualDevices.storage:null);
  if(d.kind==='pcc'){
   box(body,'拟定位置地标',[0,.025,0],[.62,.05,.62],mats.base);
   box(body,'接入点示意标记',[0,.35,0],[.15,.65,.15],mats.zone);box(body,'接入点顶标',[0,.71,0],[.26,.12,.26],mats.dark);
  }else{
   const [w,h,depth]=usual?.size??[1,1.4,1],parts=usual&&library?.fit(usual.model,[w*1000,h*1000,depth*1000],{natural:true});
   if(parts)for(const {geometry,material,matrix} of parts){const mesh=add(body,'设备外形',geometry,material);matrix.decompose(mesh.position,mesh.quaternion,mesh.scale);}
   else box(body,'设备外形',[0,h/2,0],[w,h,depth]);
   if(!usual)warnings.push('设备 '+d.id+' 使用通用外形：'+d.kind);
  }
  body.updateMatrixWorld(true);const bb=new T.Box3().setFromObject(body),size=bb.getSize(new T.Vector3()),center=bb.getCenter(new T.Vector3());
  const wrap=new T.Group();wrap.name='device:'+d.id;wrap.userData={deviceId:d.id,kind:d.kind,productId:d.productId,zoneId:d.zoneId};
  body.position.x-=center.x;body.position.z-=center.z;body.position.y-=bb.min.y;wrap.add(body);
  const scale=(d.w&&d.d)?Math.min(d.w/Math.max(.001,size.x),d.d/Math.max(.001,size.z)):1;body.scale.multiplyScalar(scale);body.position.multiplyScalar(scale);
  wrap.position.set(d.x||0,d.y||0,d.z||0);wrap.rotation.y=angle(d.yaw);root.add(wrap);positions.set(d.id,new T.Vector3(d.x||0,(d.y||0)+.15,d.z||0));
  if(editor){
   const connector=(key,pos,dim=.069)=>{
    const clr=key==='dc+'?mats.wire:key==='dc-'?mats.dark:mats.glass;
    box(body,'示意出线端 '+key,pos,[dim,dim,dim],clr);anchor(body,d.id,key,[pos[0],pos[1],pos[2]+dim/2]);
   };
   const z=bb.max.z+.025,dc=[['dc+',[-.10,.16,z]],['dc-',[.10,.16,z]]];
   if(d.kind==='inverter'||d.kind==='pcs'){for(const [key,pos] of dc)connector(key,pos);connector('ac',[.3,.16,z]);}
   else if(d.kind==='storage')for(const [key,pos] of dc)connector(key,pos);
   else connector('ac',[0,d.kind==='pcc'?.42:.24,z]);
   wrap.userData.portKeys=[...(ports.get(d.id)?.keys()||[])];
  }
 }
 const linkMats=Object.fromEntries(Object.entries(layers).map(([k,v])=>[k,new T.LineDashedMaterial({color:v.color,dashSize:.32,gapSize:.16})]));
 const dcNegative=new T.LineDashedMaterial({color:layers.dc.negative,dashSize:.32,gapSize:.16});
 const editorPath=(link,key)=>{
  const a=ports.get(link.from)?.get(key),b=ports.get(link.to)?.get(key);
  if(!a||!b)return null;
  const aa=a.point.clone().addScaledVector(a.direction,.23),bb=b.point.clone().addScaledVector(b.direction,.23);
  const y=Math.min(aa.y,bb.y),p=new T.Vector3(aa.x,y,aa.z),q=new T.Vector3(bb.x,y,bb.z);
  return [a.point,aa,p,new T.Vector3(q.x,y,p.z),q,bb,b.point].filter((v,i,all)=>!i||v.distanceToSquared(all[i-1])>1e-10);
 };
 for(const [i,l]of (scene.links||[]).entries()){
  const a=positions.get(l.from),b=positions.get(l.to);if(!a||!b){warnings.push('连接端点缺失：'+l.from+' → '+l.to);continue;}
  const fallback=[a,new T.Vector3(b.x,Math.max(a.y,b.y),a.z),new T.Vector3(b.x,Math.max(a.y,b.y),b.z),b];
  const pts=(editor?editorPath(l,l.type==='dc'?'dc+':'ac'):null)||fallback;
  const line=new T.Line(new T.BufferGeometry().setFromPoints(pts),linkMats[l.type]||linkMats.ac);line.name='link:'+i;line.computeLineDistances();line.userData={...l,conceptual:true,engineeringRoute:false,polarity:l.type==='dc'?'+':undefined};root.add(line);
  if(l.type==='dc'){const negative=new T.Line(new T.BufferGeometry().setFromPoints((editor?editorPath(l,'dc-'):null)||pts.map(p=>p.clone().add(new T.Vector3(.10,.035,0)))),dcNegative);negative.name='link:'+i+':negative';negative.computeLineDistances();negative.userData={...l,conceptual:true,engineeringRoute:false,polarity:'−'};root.add(negative);}
 }
 if(editor){
  const range=new T.Box3(),part=new T.Box3();
  root.updateMatrixWorld(true);
  for(const object of root.children){
   if(!object.userData.buildingId&&!object.userData.environmentId&&!object.userData.deviceId&&!object.name.startsWith('modules:'))continue;
   part.setFromObject(object);if(!part.isEmpty())range.union(part);
  }
  if(!range.isEmpty()&&[range.min.x,range.min.z,range.max.x,range.max.z].every(Number.isFinite)){
   const margin=2.05,mid=range.getCenter(new T.Vector3()),size=range.getSize(new T.Vector3());
   const plate=box(root,'site-base-plate',[mid.x,-.12,mid.z],[Math.max(1,size.x)+2*margin,.24,Math.max(1,size.z)+2*margin],mats.plate);
   plate.userData={role:'visual-site-plate',landBoundary:false,engineeringDesign:false};
   plate.raycast=()=>{};plate.castShadow=false;plate.receiveShadow=true;
  }
 }
 // Unused allocations are disposed as well; never touch caller-owned reference GLBs.
 const resources=new Set([unit,shellMaterial,...shells.values(),...[foliage].filter(Boolean),...Object.values(mats),...extraMaterials.values(),zoneMat,...Object.values(linkMats),dcNegative]);root.traverse(o=>{if(o.geometry)resources.add(o.geometry);for(const m of [].concat(o.material||[]))resources.add(m)});
 let disposed=false;return {root,warnings,dispose(){if(disposed)return;disposed=true;root.traverse(o=>{if(o.isInstancedMesh)o.dispose();});for(const r of resources)if(!library?.keeps(r))r.dispose();root.removeFromParent();}};
}
