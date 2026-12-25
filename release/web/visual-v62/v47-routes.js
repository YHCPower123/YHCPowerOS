/** Deterministic, dependency-free teaching-scene cable routing, in world XYZ metres.
 * Footprints are centred, ground-level exclusion rectangles, not rotor sweep areas.
 * AC is one circuit bundle, not a single phase. These paths do not establish an
 * engineering cable clearance, manufacturer terminal position or electrical rating.
 * Tower conductors/insulators and sag remain the responsibility of the renderer.
 */
const EPS=1e-8;
const FAMILIES={ac:{order:0,y:.28},dc:{order:1,y:.56},data:{order:2,y:.84},integrated:{order:3,y:1.12}};
const DEFAULT_FOOTPRINTS={
 wind:[1.1,1.1],grid:[2.6,2.0],transmission:[3.2,2.4],transformer:[3.2,2.5],
 switchgear:[2.4,1.5],inverter:[1.5,1.2],pcs:[2,1.5],battery:[2.4,1.8],
 storage:[3,2.3],container:[6.5,2.7],pv:[5,4],array:[5,4],charger:[1.4,1.2],
 thermal:[7,6],nuclear:[7,6],hydro:[7,5.5],pumped:[7,5.5],bio:[6,5],
 stepup:[5,4],stepdown:[5,4],ehv500:[7.5,5],hv220:[6.5,4.5],hv110:[5.5,4],
 agri:[5,4],industry:[6,5],commercial:[5,4],residential:[5,4],integrated:[5,4],dispatch:[5,4],
};
const faces=[{name:'east',axis:0,sign:1},{name:'south',axis:1,sign:1},{name:'west',axis:0,sign:-1},{name:'north',axis:1,sign:-1}];
const compare=(a,b)=>a<b?-1:a>b?1:0;
const same=(a,b)=>Math.abs(a[0]-b[0])<EPS&&Math.abs(a[1]-b[1])<EPS;
const distance=(a,b)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1]);

/** Return a fresh [width, depth]. Explicit physical envelopes take precedence. */
export function routeFootprint(node){
 const size=node.footprint??DEFAULT_FOOTPRINTS[node.kind]??[2.4,1.8];
 if(!Array.isArray(size)||size.length!==2||!size.every(v=>Number.isFinite(v)&&v>0))throw new TypeError('Invalid footprint for '+node.id);
 return [...size];
}
function rectangle(node){const [w,d]=routeFootprint(node),[x,z]=node.position;return {id:node.id,x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2};}
function expand(r,c){return {...r,x0:r.x0-c,x1:r.x1+c,z0:r.z0-c,z1:r.z1+c};}
function inside(p,r){return p[0]>r.x0+EPS&&p[0]<r.x1-EPS&&p[1]>r.z0+EPS&&p[1]<r.z1-EPS;}
function intersects(a,b,r){
 if(same(a,b))return inside(a,r);
 if(Math.abs(a[0]-b[0])<EPS)return a[0]>r.x0+EPS&&a[0]<r.x1-EPS&&Math.max(Math.min(a[1],b[1]),r.z0)<Math.min(Math.max(a[1],b[1]),r.z1)-EPS;
 if(Math.abs(a[1]-b[1])<EPS)return a[1]>r.z0+EPS&&a[1]<r.z1-EPS&&Math.max(Math.min(a[0],b[0]),r.x0)<Math.min(Math.max(a[0],b[0]),r.x1)-EPS;
 return true;
}
function simplify(points){
 const out=[];
 for(const p of points){
  if(out.length&&same(p,out.at(-1)))continue;
  while(out.length>1){const a=out.at(-2),b=out.at(-1),aligned=(Math.abs(a[0]-b[0])<EPS&&Math.abs(b[0]-p[0])<EPS)||(Math.abs(a[1]-b[1])<EPS&&Math.abs(b[1]-p[1])<EPS);if(!aligned||(b[0]-a[0])*(p[0]-b[0])+(b[1]-a[1])*(p[1]-b[1])<0)break;out.pop();}
  out.push([...p]);
 }
 return out;
}
function valid(points,obstacles){return points.every((p,i)=>!obstacles.some(r=>i?intersects(points[i-1],p,r):inside(p,r)));}
function segmentConflict(a,b,c,d){
 const axis=Math.abs(a[0]-b[0])>EPS?0:1,other=Math.abs(c[0]-d[0])>EPS?0:1;
 if(axis===other){
  if(Math.abs(a[1-axis]-c[1-axis])>EPS)return 0;
  const overlap=Math.min(Math.max(a[axis],b[axis]),Math.max(c[axis],d[axis]))-Math.max(Math.min(a[axis],b[axis]),Math.min(c[axis],d[axis]));
  return overlap>EPS?40+overlap*12:0;
 }
 const p=axis===0?[c[0],a[1]]:[a[0],c[1]];
 return [a,b,c,d].some(v=>same(v,p))?0:distance(a,p)+distance(p,b)<distance(a,b)+EPS&&distance(c,p)+distance(p,d)<distance(c,d)+EPS?3:0;
}
function segmentCost(a,b,occupied){return distance(a,b)+occupied.reduce((sum,s)=>sum+segmentConflict(a,b,s.a,s.b),0);}
function pathCost(path,occupied){return path.slice(1).reduce((sum,p,i)=>sum+segmentCost(path[i],p,occupied),0)+Math.max(0,path.length-2)*.55;}

// A small binary heap keeps the fallback visibility-grid search responsive.
class Heap{
 constructor(){this.a=[];this.sequence=0;}
 before(a,b){return a.f<b.f-EPS||Math.abs(a.f-b.f)<EPS&&a.sequence<b.sequence;}
 push(v){v.sequence=this.sequence++;let i=this.a.length;this.a.push(v);while(i){const p=(i-1)>>1;if(!this.before(v,this.a[p]))break;this.a[i]=this.a[p];i=p;}this.a[i]=v;}
 pop(){const best=this.a[0],last=this.a.pop();if(this.a.length){let i=0;while(i*2+1<this.a.length){let c=i*2+1;if(c+1<this.a.length&&this.before(this.a[c+1],this.a[c]))c++;if(!this.before(this.a[c],last))break;this.a[i]=this.a[c];i=c;}this.a[i]=last;}return best;}
}
function search(a,b,obstacles,occupied){
 const unique=list=>[...new Set(list)].sort((a,b)=>a-b);
 const xs=unique([a[0],b[0],...obstacles.flatMap(r=>[r.x0,r.x1])]),zs=unique([a[1],b[1],...obstacles.flatMap(r=>[r.z0,r.z1])]);
 const width=xs.length,total=width*zs.length,point=id=>[xs[id%width],zs[Math.floor(id/width)]];
 const start=zs.indexOf(a[1])*width+xs.indexOf(a[0]),end=zs.indexOf(b[1])*width+xs.indexOf(b[0]);
 const costs=new Float64Array(total*3).fill(Infinity),previous=new Int32Array(total*3).fill(-1),blocked=new Int8Array(total).fill(-1),links=new Map(),heap=new Heap();
 const clear=id=>{if(blocked[id]<0)blocked[id]=obstacles.some(r=>inside(point(id),r))?1:0;return !blocked[id];};
 const free=(id,next)=>{const key=Math.min(id,next)*total+Math.max(id,next);if(!links.has(key))links.set(key,!obstacles.some(r=>intersects(point(id),point(next),r)));return links.get(key);};
 const first=start*3;costs[first]=0;heap.push({state:first,f:distance(a,b),g:0});
 while(heap.a.length){
  const v=heap.pop();if(v.g>costs[v.state]+EPS)continue;
  const id=Math.floor(v.state/3),direction=v.state%3;if(id===end){const path=[];for(let state=v.state;state>=0;state=previous[state])path.push(point(Math.floor(state/3)));return simplify(path.reverse());}
  const x=id%width,z=Math.floor(id/width),neighbors=[];
  if(x+1<width)neighbors.push([id+1,1]);if(z+1<zs.length)neighbors.push([id+width,2]);if(x>0)neighbors.push([id-1,1]);if(z>0)neighbors.push([id-width,2]);
  for(const [next,axis]of neighbors){
   if(!clear(next)||!free(id,next))continue;
   const p=point(next),g=v.g+segmentCost(point(id),p,occupied)+(direction&&direction!==axis?.55:0),state=next*3+axis;
   if(g+EPS>=costs[state])continue;costs[state]=g;previous[state]=v.state;heap.push({state,g,f:g+distance(p,b)});
  }
 }
 return null;
}
function compassPath(a,b,obstacles,occupied){
 const candidates=[[a,b],[a,[b[0],a[1]],b],[a,[a[0],b[1]],b]];
 for(const x of new Set(obstacles.flatMap(r=>[r.x0,r.x1])))candidates.push([a,[x,a[1]],[x,b[1]],b]);
 for(const z of new Set(obstacles.flatMap(r=>[r.z0,r.z1])))candidates.push([a,[a[0],z],[b[0],z],b]);
 let best=null,bestCost=Infinity;
 for(const raw of candidates){const p=simplify(raw);if(!valid(p,obstacles))continue;const cost=pathCost(p,occupied);if(cost<bestCost-EPS){best=p;bestCost=cost;}}
 // The common case is an unobstructed one/two-bend corridor. Complex mazes use A*.
 return best??search(a,b,obstacles,occupied);
}
function faceOrder(node,other){
 const delta=[other.position[0]-node.position[0],other.position[1]-node.position[1]];
 return [...faces].sort((a,b)=>compare(-delta[a.axis]*a.sign,-delta[b.axis]*b.sign)||compare(a.name,b.name));
}
function terminal(node,incidence,margin){
 const [w,d]=routeFootprint(node),[x,z]=node.position,face=incidence.face,fraction=incidence.slot;
 const point=face.axis===0?[x+face.sign*w/2,z+fraction*d*.35]:[x+fraction*w*.35,z+face.sign*d/2],outside=[...point];outside[face.axis]+=face.sign*margin;
 return {point,outside,face};
}
function terminalClear(port,node,margin,rects){
 return rects.every(r=>r.id===node.id||!intersects(port.point,port.outside,r))&&rects.every(r=>!inside(port.outside,expand(r,margin)));
}
function allocateTerminals(incidences,byId,rects){
 // Separate front/back sockets belong to separate rails. A through-device chain
 // therefore remains straight instead of inheriting unrelated global slot offsets.
 for(const [id,list]of incidences)for(const entry of list){entry.options=faceOrder(byId.get(id),byId.get(entry.otherId));entry.face=entry.options.shift();}
 let changed=true;
 while(changed){
  changed=false;
  for(const [id,list]of incidences){
   const groups=new Map();
   for(const entry of list){const key=entry.face.name;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(entry);}
   for(const group of groups.values()){
    const tangent=1-group[0].face.axis;
    // Spatial ordering avoids crossed fans from lexicographic edge/node IDs.
    group.sort((a,b)=>FAMILIES[a.job.edge.type].order-FAMILIES[b.job.edge.type].order||byId.get(a.otherId).position[tangent]-byId.get(b.otherId).position[tangent]||compare(a.job.key,b.job.key)||compare(a.role,b.role)||a.job.index-b.job.index);
    group.forEach((entry,i)=>{entry.slot=group.length===1?0:2*(i+1)/(group.length+1)-1;});
   }
   for(const entry of list){
    const node=byId.get(id);if(terminalClear(terminal(node,entry,.22),node,.22,rects))continue;
    const next=entry.options.shift();if(!next)throw new RangeError('No clear terminal face for '+id+'; check overlapping footprints or increase layout spacing');
    entry.face=next;changed=true;
   }
  }
 }
}

// Project a 3D segment onto a planar compass segment, returning distances on it.
function crossings(a,b,s){
 const axis=Math.abs(a[0]-b[0])>EPS?0:1,other=1-axis;
 const c=[s.a[0],s.a[2]],d=[s.b[0],s.b[2]],lo=Math.min(a[axis],b[axis]),hi=Math.max(a[axis],b[axis]),clearance=.16;
 // Include actual wire diameter, not only mathematical centreline crossings.
 if(a[other]<Math.min(c[other],d[other])-clearance||a[other]>Math.max(c[other],d[other])+clearance)return null;
 const start=Math.max(lo,Math.min(c[axis],d[axis])-clearance),end=Math.min(hi,Math.max(c[axis],d[axis])+clearance);
 if(start>end+EPS)return null;
 return [Math.min(Math.abs(start-a[axis]),Math.abs(end-a[axis])),Math.max(Math.abs(start-a[axis]),Math.abs(end-a[axis]))];
}
function bridgeCrossings(path,y,previous){
 const cumulative=[0];for(let i=1;i<path.length;i++)cumulative.push(cumulative.at(-1)+distance(path[i-1],path[i]));
 const length=cumulative.at(-1),events=[];
 for(let i=1;i<path.length;i++)for(const s of previous){
  const hit=crossings(path[i-1],path[i],s);if(!hit)continue;
  const low=Math.min(s.a[1],s.b[1]),high=Math.max(s.a[1],s.b[1]);events.push({start:hit[0]+cumulative[i-1],end:hit[1]+cumulative[i-1],low,high});
 }
 let spans=events.filter(e=>e.low<y+.16&&e.high>y-.16).map(e=>({start:Math.max(.035,e.start-.20),end:Math.min(length-.035,e.end+.20),height:Math.max(y+.20,e.high+.20)})).filter(e=>e.end>e.start);
 spans.sort((a,b)=>a.start-b.start);
 const merged=[];for(const span of spans){const tail=merged.at(-1);if(tail&&span.start<=tail.end+.08){tail.end=Math.max(tail.end,span.end);tail.height=Math.max(tail.height,span.height);}else merged.push({...span});}
 // If an overpass crosses a previously raised cable, clear its uppermost point too.
 for(const span of merged)for(const e of events)if(e.end>=span.start-EPS&&e.start<=span.end+EPS)span.height=Math.max(span.height,e.high+.20);
 function at(d,height){let i=1;while(i<cumulative.length-1&&d>cumulative[i]+EPS)i++;const a=path[i-1],b=path[i],t=(d-cumulative[i-1])/(cumulative[i]-cumulative[i-1]||1);return [a[0]+(b[0]-a[0])*t,height,a[1]+(b[1]-a[1])*t];}
 const stops=[...new Set([...cumulative,...merged.flatMap(s=>[s.start,s.end])])].sort((a,b)=>a-b),out=[];
 const append=p=>{if(!out.length||p.some((v,k)=>Math.abs(v-out.at(-1)[k])>EPS))out.push(p);};
 for(const d of stops){
  const before=merged.find(s=>d>s.start+EPS&&d<=s.end+EPS)?.height??y,after=merged.find(s=>d>=s.start-EPS&&d<s.end-EPS)?.height??y;
  append(at(d,before));if(Math.abs(before-after)>EPS)append(at(d,after));
 }
 return out;
}

/**
 * nodes: {id, kind, position:[x,z], footprint?:[width,depth]}[]
 * edges: {id?, from, to, type:'ac'|'dc'|'data'|'integrated', kv?, direction?}[]
 * Result is input-edge ordered, preserving each original edge object. No mutation.
 * Invalid endpoints/types/geometry throw; an impossible layout never draws through it.
 */
export function planRoutes(nodes,edges){
 if(!Array.isArray(nodes)||!Array.isArray(edges))throw new TypeError('Expected nodes and edges arrays');
 const byId=new Map(),incidences=new Map();
 for(const node of nodes){
  if(node.id===undefined||node.id===null||byId.has(node.id))throw new TypeError('Missing or duplicate node id: '+node.id);
  if(!Array.isArray(node.position)||node.position.length!==2||!node.position.every(Number.isFinite))throw new TypeError('Invalid position for '+node.id);
  routeFootprint(node);byId.set(node.id,node);incidences.set(node.id,[]);
 }
 const rects=nodes.map(rectangle).sort((a,b)=>compare(String(a.id),String(b.id))),jobs=edges.map((edge,index)=>{
  if(!Object.hasOwn(FAMILIES,edge.type))throw new TypeError('Invalid route type: '+edge.type);
  if(!byId.has(edge.from)||!byId.has(edge.to))throw new TypeError('Missing route endpoint: '+edge.from+' -> '+edge.to);
  const key=[String(FAMILIES[edge.type].order),String(edge.kv??''),String(edge.id??''),String(edge.from),String(edge.to)].join('|'),job={edge,index,key};
  for(const [role,id,otherId]of [['a',edge.from,edge.to],['b',edge.to,edge.from]]){const entry={job,role,otherId,slot:0};incidences.get(id).push(entry);job[role]=entry;}
  return job;
 }).sort((a,b)=>compare(a.key,b.key)||a.index-b.index);
 allocateTerminals(incidences,byId,rects);
 const result=new Array(edges.length),occupied=[],physical=[];
 for(const job of jobs){
  const {edge}=job,a=byId.get(edge.from),b=byId.get(edge.to),sameFamily=occupied.filter(s=>s.type===edge.type);
  let path=null,bestCost=Infinity;
  // Use the nearest clear lane, rather than making an isolated short cable take
  // a wider detour solely because it happened to be the eighth edge in a list.
  for(let lane=0;lane<8;lane++){
   const margin=.22+lane*.18,obstacles=rects.map(r=>expand(r,margin)),pa=terminal(a,job.a,margin),pb=terminal(b,job.b,margin);
   if(!terminalClear(pa,a,margin,rects)||!terminalClear(pb,b,margin,rects))continue;
   const middle=compassPath(pa.outside,pb.outside,obstacles,sameFamily);if(!middle)continue;
   const candidate=simplify([pa.point,...middle,pb.point]),cost=pathCost(candidate,sameFamily);
   if(cost<bestCost-EPS){path=candidate;bestCost=cost;}
   // Zero/one-bend Manhattan routes without shared runs cannot be shortened.
   if(candidate.length<=3&&cost<=distance(pa.point,pb.point)+.55+EPS)break;
  }
  if(!path)throw new RangeError('No clear routing corridor for '+(edge.id??edge.from+' -> '+edge.to)+'; check overlapping footprints or increase layout spacing');
  const points=bridgeCrossings(path,FAMILIES[edge.type].y,physical),route={edge,points,anchorA:[...points[0]],anchorB:[...points.at(-1)]};
  result[job.index]=route;
  for(let i=1;i<path.length;i++)occupied.push({a:path[i-1],b:path[i],type:edge.type});
  for(let i=1;i<points.length;i++)physical.push({a:points[i-1],b:points[i]});
 }
 return result;
}
