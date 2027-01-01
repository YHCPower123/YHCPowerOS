/** Plan-view shape parameters in world X/Z. Outlines are compatibility geometry. */
const EPS=1e-7, MAX_POINTS=64, MAX_COORD=100000, MIN_RADIUS=.1;
const fail=message=>{throw Error(message);};
const coord=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=MAX_COORD;
function point(p){
 if(!Array.isArray(p)||p.length!==2||!coord(p[0])||!coord(p[1]))fail('图形坐标无效或超出场地范围。');
 return [...p];
}
const dist=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const side=(a,b,c)=>{const v=cross(a,b,c);return Math.abs(v)<EPS?0:Math.sign(v);};
const on=(a,b,c)=>!side(a,b,c)&&[0,1].every(i=>c[i]>=Math.min(a[i],b[i])-EPS&&c[i]<=Math.max(a[i],b[i])+EPS);
function validatePath(points,closed){
 const count=points.length-Number(!closed);
 for(let i=0;i<count;i++){
  const a=points[i],b=points[(i+1)%points.length];
  if(dist(a,b)<EPS)fail('图形路径有重复相邻点。');
  const c=points[(i+2)%points.length];
  if((closed||i<count-1)&&(on(a,b,c)||on(b,c,a)))fail('图形路径自相交或重复边。');
  for(let j=i+2;j<count;j++){
   if(closed&&i===0&&j===count-1)continue;
   const c=points[j],d=points[(j+1)%points.length];
   if((side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0)||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b))fail('图形路径自相交或重复边。');
  }
 }
 if(closed){
  const base=points[0],a2=points.reduce((acc,p,i)=>acc+cross(base,p,points[(i+1)%points.length]),0);
  if(Math.abs(a2)<EPS*2)fail('区域轮廓至少需要三个不共线的点。');
 }
}
// A shifted quadratic passes through the orange drag point at t=1/2.
// For tangential-only edits inside the straight chord, reparameterize the
// same line through the handle without making a segment double back.
function edgePoint(a,b,len,bow,shift,t){
 const dx=b[0]-a[0],dz=b[1]-a[1],h=4*t*(1-t);
 const offset=!bow&&shift?t+2*Math.min(t,1-t)*shift:t+h*shift;
 return [a[0]+dx*offset-dz/len*h*bow,a[1]+dz*offset+dx/len*h*bow];
}
function sample(s){
 if(s.kind==='circle'){
  // A multiple of four includes all extrema, making its bounding box exact.
  const count=Math.max(24,Math.min(MAX_POINTS,4*Math.ceil(Math.PI*Math.sqrt(s.radius/.1)/4)));
  return Array.from({length:count},(_,i)=>{
   const t=i*2*Math.PI/count;
   return point([s.center[0]+s.radius*Math.cos(t),s.center[1]+s.radius*Math.sin(t)]);
  });
 }
 const count=s.bends.length;
 // Keep every control vertex, then apportion remaining points among curved edges.
 const parts=s.bends.map((b,i)=>b||s.shifts?.[i]?2:1);
 const desired=s.bends.map((b,i)=>b?Math.min(16,2*Math.max(1,Math.ceil(Math.sqrt(Math.abs(b)/.1)),Math.ceil(Math.abs(s.shifts?.[i]??0)*8))):parts[i]);
 const available=MAX_POINTS-s.points.length-parts.filter(n=>n>1).length;
 if(available<0)fail('轮廓点或弯曲边过多，请简化图形。');
 for(let left=available;left>=2;left-=2){
  let best=-1,gap=0;
  for(let i=0;i<count;i++)if(desired[i]-parts[i]>gap){best=i;gap=desired[i]-parts[i];}
  if(best<0)break;
  parts[best]+=2;
 }
 const out=[];
 for(let i=0;i<count;i++){
  const a=s.points[i],b=s.points[(i+1)%s.points.length],len=dist(a,b);
  if(len<EPS)fail('图形路径有重复相邻点。');
  const bow=s.bends[i],shift=s.shifts?.[i]??0;
  if(!bow&&Math.abs(shift)>=.5)fail('直线控制点已到边端，请略微向侧面拖动以避免路径折返。');
  out.push([...a]);
  for(let j=1;j<parts[i];j++)out.push(point(edgePoint(a,b,len,bow,shift,j/parts[i])));
 }
 if(!s.closed)out.push([...s.points.at(-1)]);
 return out;
}
function resolve(value){
 if(!value||!['line','box','circle'].includes(value.kind))fail('不支持的图形工具。');
 let shape;
 if(value.kind==='circle'){
  const {radius}=value,center=point(value.center);
  if(!coord(radius)||radius<MIN_RADIUS-EPS||radius>5000)fail('圆形半径须为 0.1 至 5000 米。');
  const {bearing}=value;
  if(bearing!==undefined&&(!coord(bearing)||Math.abs(bearing)>Math.PI))fail('圆的控制点角度无效。');
  shape={kind:'circle',center,radius,...(bearing===undefined?{}:{bearing})};
 }else{
  if(value.closed!==undefined&&typeof value.closed!=='boolean')fail('图形闭合标识无效。');
  const closed=value.kind==='box'||value.closed===true;
  const min=closed?3:2;
  if(!Array.isArray(value.points)||value.points.length<min||value.points.length>MAX_POINTS||
    (value.kind==='box'&&value.points.length!==4))fail('图形控制点数量不正确。');
  const points=Array.from(value.points,point),count=points.length-Number(!closed);
  const bends=value.bends===undefined?Array(count).fill(0):Array.isArray(value.bends)?Array.from(value.bends):null;
  if(!bends||bends.length!==count||!bends.every(coord))fail('图形弯曲参数无效。');
  const shifts=value.shifts===undefined?[]:Array.isArray(value.shifts)?Array.from(value.shifts):null;
  if(!shifts||(value.shifts!==undefined&&shifts.length!==count)||!shifts.every(Number.isFinite))fail('图形控制点偏移参数无效。');
  shape={kind:value.kind,points,bends,closed,...(shifts.some(Boolean)?{shifts}:{})};
 }
 const outline=sample(shape);
 if(shape.kind!=='circle')validatePath(outline,shape.closed);
 return {shape,outline};
}
export function normalizeShape(value){return resolve(value).shape;}
export function shapeOutline(value){return resolve(value).outline;}

export function createShape(kind,a,b){
 a=point(a);b=point(b);
 if(kind==='line')return normalizeShape({kind,points:[a,b]});
 if(kind==='box'){
  const x=Math.min(a[0],b[0]),z=Math.min(a[1],b[1]),X=Math.max(a[0],b[0]),Z=Math.max(a[1],b[1]);
  return normalizeShape({kind,points:[[x,z],[X,z],[X,Z],[x,Z]]});
 }
 if(kind==='circle')return normalizeShape({kind,center:a,radius:dist(a,b),bearing:Math.atan2(b[1]-a[1],b[0]-a[0])});
 fail('不支持的图形工具。');
}

function edgeFrame(a,b){
 const len=dist(a,b);
 return {len,mid:[(a[0]+b[0])/2,(a[1]+b[1])/2],nx:(a[1]-b[1])/len,nz:(b[0]-a[0])/len};
}
export function shapeHandles(value){
 const s=normalizeShape(value);
 if(s.kind==='circle'){
  const t=s.bearing??0;return [{type:'center',index:0,point:s.center},{type:'radius',index:0,point:[s.center[0]+s.radius*Math.cos(t),s.center[1]+s.radius*Math.sin(t)]}];
 }
 return [
  ...s.points.map((point,index)=>({type:'point',index,point})),
  ...s.bends.map((bow,index)=>{
   const a=s.points[index],b=s.points[(index+1)%s.points.length];
   return {type:'bend',index,point:edgePoint(a,b,dist(a,b),bow,s.shifts?.[index]??0,.5)};
  })
 ];
}
/** Top view's horizontal/vertical drag axes; world Z supplies plan-view Y. */
export function constrainDrag(from,to,keys={}){
 const a=point(from),b=point(to);
 return [keys.shiftKey&&!keys.ctrlKey?0:b[0]-a[0],keys.ctrlKey?0:b[1]-a[1]];
}
export function editShape(value,type,index,next){
 const s=normalizeShape(value),p=point(next);
 if(type==='edge'&&s.kind==='circle'&&index===0)s.center=[s.center[0]+p[0],s.center[1]+p[1]];
 else if(type==='edge'&&Number.isInteger(index)&&s.bends?.[index]!==undefined){
  for(const j of [index,(index+1)%s.points.length])s.points[j]=[s.points[j][0]+p[0],s.points[j][1]+p[1]];
 }
 else if(s.kind==='circle'&&index===0&&type==='center')s.center=p;
 else if(s.kind==='circle'&&index===0&&type==='radius'){s.radius=dist(s.center,p);s.bearing=Math.atan2(p[1]-s.center[1],p[0]-s.center[0]);}
 else if(type==='point'&&Number.isInteger(index)&&s.points?.[index])s.points[index]=p;
 else if(type==='bend'&&Number.isInteger(index)&&s.bends?.[index]!==undefined){
  const {len,mid,nx,nz}=edgeFrame(s.points[index],s.points[(index+1)%s.points.length]);
  const dx=p[0]-mid[0],dz=p[1]-mid[1],bow=dx*nx+dz*nz,shift=(dx*nz-dz*nx)/len;
  s.bends[index]=Math.abs(bow)<EPS?0:bow;
  (s.shifts??=s.bends.map(()=>0))[index]=Math.abs(shift)<EPS?0:shift;
 }else fail('图形控制点不存在。');
 return normalizeShape(s);
}

export function zoneFromShape(zone,value){
 const {shape,outline}=resolve(value);
 if(shape.kind==='line'&&!shape.closed)fail('生成区域前，请先闭合线条。');
 const xs=outline.map(p=>p[0]),zs=outline.map(p=>p[1]);
 const minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
 return {...zone,shape,outline,x:(minX+maxX)/2,z:(minZ+maxZ)/2,w:maxX-minX,d:maxZ-minZ};
}


// The render/layout outline has a 64-point compatibility cap for the whole
// shape. Length uses the same edge function with fixed subdivisions so it is
// scale invariant, even when the outline's adaptive segment count changes.
function edgeLength(s,index){
 if(s.kind==='circle'){
  if(index!==0)fail('圆形仅支持测量直径。');
  return 2*s.radius;
 }
 if(!Number.isInteger(index)||index<0||index>=s.bends.length)fail('所选边不存在。');
 const a=s.points[index],b=s.points[(index+1)%s.points.length],len=dist(a,b),bow=s.bends[index];
 if(!bow)return len;
 let length=0,last=a;
 for(let i=1;i<=128;i++){
  const current=edgePoint(a,b,len,bow,s.shifts?.[index]??0,i/128);
  length+=dist(last,current);last=current;
 }
 return length;
}
export function shapeEdgeLength(value,index){
 return edgeLength(normalizeShape(value),index);
}
function scaled(s,factor,pivot){
 if(!Number.isFinite(factor)||factor<=0)fail('图形缩放比例必须大于零。');
 const base=pivot===undefined?(s.center??s.points[0]):point(pivot);
 const move=p=>base.map((v,i)=>v+(p[i]-v)*factor);
 return normalizeShape(s.kind==='circle'?{...s,center:move(s.center),radius:s.radius*factor}:
  {...s,points:s.points.map(move),bends:s.bends.map(b=>b*factor)});
}
export function scaleShapeBy(value,factor,pivot){
 return scaled(normalizeShape(value),factor,pivot);
}
export function scaleShapeToEdge(value,index,meters){
 if(!Number.isFinite(meters)||meters<=0)fail('目标真实边长必须大于零。');
 const s=normalizeShape(value);
 return scaled(s,meters/edgeLength(s,index),s.center??s.points[index]);
}

/** Length and width apart from each other, along the axes of a building turned by yaw degrees. */
export function scaleShapeAxes(value,yaw,alongX,alongZ,pivot){
 if(![alongX,alongZ].every(n=>Number.isFinite(n)&&n>0))fail('图形缩放比例必须大于零。');
 const s=normalizeShape(value);
 if(s.kind==='circle')return scaled(s,alongX===1?alongZ:alongX,pivot);
 const base=point(pivot??s.points[0]),c=Math.cos(yaw*Math.PI/180),q=Math.sin(yaw*Math.PI/180);
 const move=([x,z])=>{const dx=x-base[0],dz=z-base[1],u=(dx*c-dz*q)*alongX,v=(dx*q+dz*c)*alongZ;return [base[0]+u*c+v*q,base[1]-u*q+v*c];};
 const bent=shapeHandles(s).filter(h=>h.type==='bend'&&(s.bends[h.index]||s.shifts?.[h.index]));
 let out={kind:s.kind,closed:s.closed,points:s.points.map(move),bends:s.bends.map(()=>0)};
 for(const h of bent)out=editShape(out,'bend',h.index,move(h.point));
 return normalizeShape(out);
}
/** Give one side its real length. The sides next to it move along, all others keep their length. */
export function stretchShapeEdge(value,index,meters){
 if(!Number.isFinite(meters)||meters<=0)fail('目标真实边长必须大于零。');
 const s=normalizeShape(value);
 if(s.kind==='circle')return scaleShapeToEdge(s,index,meters);
 const now=edgeLength(s,index),n=s.points.length,a=s.points[index],b=s.points[(index+1)%n],chord=dist(a,b),u=[(b[0]-a[0])/chord,(b[1]-a[1])/chord];
 const moving=s.closed?n>3?[(index+1)%n,(index+2)%n]:[(index+1)%n]:Array.from({length:n-index-1},(_,i)=>index+1+i);
 const pulled=by=>({...s,points:s.points.map((p,i)=>moving.includes(i)?[p[0]+u[0]*by,p[1]+u[1]*by]:p)});
 if(!s.bends[index])return normalizeShape(pulled(meters-chord));
 let lo=-chord*.98,hi=Math.max(meters,now)*2;
 if(edgeLength(pulled(lo),index)>meters)fail('这条弧线太弯，先拉直一些再改长度。');
 for(let i=0;i<60;i++){const mid=(lo+hi)/2;if(edgeLength(pulled(mid),index)<meters)lo=mid;else hi=mid;}
 return normalizeShape(pulled((lo+hi)/2));
}
/** Pull one corner of a rectangle: it stays a rectangle and the corner across stays where it is. */
export function pullCorner(value,index,next){
 const s=normalizeShape(value),p=point(next);
 if(s.kind!=='box')return editShape(s,'point',index,p);
 const o=s.points[(index+2)%4],sides=[1,3].map(k=>{const q=s.points[(index+k)%4],len=dist(o,q);return [(q[0]-o[0])/len,(q[1]-o[1])/len];});
 if(Math.abs(sides[0][0]*sides[1][0]+sides[0][1]*sides[1][1])>.002)return editShape(s,'point',index,p);
 const points=s.points.map(v=>[...v]),reach=sides.map(u=>Math.max(.1,(p[0]-o[0])*u[0]+(p[1]-o[1])*u[1]));
 points[index]=[0,1].map(k=>o[k]+reach[0]*sides[0][k]+reach[1]*sides[1][k]);
 points[(index+1)%4]=[0,1].map(k=>o[k]+reach[0]*sides[0][k]);points[(index+3)%4]=[0,1].map(k=>o[k]+reach[1]*sides[1][k]);
 return normalizeShape({...s,points});
}
/** Direction of the longest straight side, as a yaw between -90 and 90 degrees. */
export function shapeYaw(value){
 const s=normalizeShape(value);if(s.kind==='circle')return 0;
 let best=0,yaw=0;
 for(let i=0;i<s.bends.length;i++){
  const a=s.points[i],b=s.points[(i+1)%s.points.length],len=dist(a,b);
  if(s.bends[i]||len<=best+1e-6)continue;
  best=len;yaw=-Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI;
 }
 yaw=((yaw+90)%180+180)%180-90;
 return Math.abs(yaw)<.5||Math.abs(yaw)>89.5?0:Math.round(yaw*100)/100;
}
