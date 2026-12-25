import * as T from './vendor/three.module.js';
// Rectilinear near-grade teaching routes. Obstacles are conservative footprint
// envelopes, not surveyed trenches. Existing signal segments get a reuse bias;
// they are drawn once instead of repeated bright lines per logical relationship.
function routeLocalSignals(points,edges,obstacles,power,height){
 const rects=obstacles.map(b=>({x1:b.min.x-.16,x2:b.max.x+.16,z1:b.min.z-.16,z2:b.max.z+.16}));
 const ac=[];
 for(const e of power.edges||[])if(e.type!=='dc')for(const c of e.conductors||[])for(let i=1;i<c.points.length;i++){
  const a=c.points[i-1],b=c.points[i];if(Math.abs(a[1]-b[1])>1e-6)continue;
  if(Math.abs(a[0]-b[0])<1e-6&&Math.abs(a[2]-b[2])>1e-6)ac.push({axis:'z',at:a[0],lo:Math.min(a[2],b[2]),hi:Math.max(a[2],b[2])});
  if(Math.abs(a[2]-b[2])<1e-6&&Math.abs(a[0]-b[0])>1e-6)ac.push({axis:'x',at:a[2],lo:Math.min(a[0],b[0]),hi:Math.max(a[0],b[0])});
 }
 const anchors=[...points.values()],xs=[...new Set([...anchors.map(p=>p.x),...rects.flatMap(r=>[r.x1,r.x2]),...ac.filter(r=>r.axis==='z').flatMap(r=>[r.at-.12,r.at+.12])])].sort((a,b)=>a-b),zs=[...new Set([...anchors.map(p=>p.z),...rects.flatMap(r=>[r.z1,r.z2]),...ac.filter(r=>r.axis==='x').flatMap(r=>[r.at-.12,r.at+.12])])].sort((a,b)=>a-b);
 if(!anchors.length)return {routes:[],segments:[],trunkSegments:[]};
 xs.unshift(xs[0]-.5);xs.push(xs.at(-1)+.5);zs.unshift(zs[0]-.5);zs.push(zs.at(-1)+.5);
 const width=zs.length,enc=(i,j)=>i*width+j,used=new Set(),drawn=new Map(),routes=[],eps=1e-7;
 const gridKey=(a,b)=>a<b?a+':'+b:b+':'+a;
 function blocked(x,z,u,v){
  if(rects.some(r=>x===u?x>r.x1+eps&&x<r.x2-eps&&Math.max(z,v)>r.z1+eps&&Math.min(z,v)<r.z2-eps:z>r.z1+eps&&z<r.z2-eps&&Math.max(x,u)>r.x1+eps&&Math.min(x,u)<r.x2-eps))return true;
  return ac.some(r=>x===u?r.axis==='z'&&Math.abs(x-r.at)<.08&&Math.max(z,v)>r.lo+eps&&Math.min(z,v)<r.hi-eps:r.axis==='x'&&Math.abs(z-r.at)<.08&&Math.max(x,u)>r.lo+eps&&Math.min(x,u)<r.hi-eps);
 }
 const allowed=new Map();
 function find(a,b){
  const start=enc(xs.indexOf(a.x),zs.indexOf(a.z)),goal=enc(xs.indexOf(b.x),zs.indexOf(b.z)),dist=new Map([[start,0]]),previous=new Map(),heap=[];
  const push=value=>{let i=heap.length;heap.push(value);while(i){const p=(i-1)>>1;if(heap[p][2]<=value[2])break;heap[i]=heap[p];i=p;}heap[i]=value;};
  const pop=()=>{const value=heap[0],tail=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let c=i*2+1;if(c+1<heap.length&&heap[c+1][2]<heap[c][2])c++;if(tail[2]<=heap[c][2])break;heap[i]=heap[c];i=c;}heap[i]=tail;}return value;};
  push([start,0,0]);
  while(heap.length){const[k,cost]=pop();if(cost!==dist.get(k))continue;if(k===goal){const path=[];for(let n=k;n!==undefined;n=previous.get(n))path.push(n);return path.reverse();}
   const i=Math.floor(k/width),j=k%width;
   for(const[u,v]of[[i-1,j],[i+1,j],[i,j-1],[i,j+1]]){
    if(u<0||v<0||u>=xs.length||v>=zs.length)continue;const next=enc(u,v),key=gridKey(k,next);
    if(!allowed.has(key))allowed.set(key,!blocked(xs[i],zs[j],xs[u],zs[v]));if(!allowed.get(key))continue;
    const length=Math.abs(xs[i]-xs[u])+Math.abs(zs[j]-zs[v]),sum=cost+length*(used.has(key)?.25:1);
    if(sum>=(dist.get(next)??Infinity)-eps)continue;dist.set(next,sum);previous.set(next,k);push([next,sum,sum+.25*(Math.abs(xs[u]-b.x)+Math.abs(zs[v]-b.z))]);
   }
  }
  throw Error('通信逻辑干线没有避让路径');
 }
 const keyPoint=p=>p.map(v=>v.toFixed(8)).join(','),add=(a,b)=>{if(a.every((v,i)=>Math.abs(v-b[i])<eps))return;const key=[keyPoint(a),keyPoint(b)].sort().join('|');if(!drawn.has(key))drawn.set(key,[a,b]);};
 for(const e of edges){const a=points.get(e.from),b=points.get(e.to);if(!a||!b)continue;const path=find(a,b),plan=path.map(k=>[xs[Math.floor(k/width)],height,zs[k%width]]);
  for(let i=1;i<path.length;i++)used.add(gridKey(path[i-1],path[i]));
  const route=[a.toArray(),...plan,b.toArray()].filter((p,i,q)=>!i||p.some((v,j)=>Math.abs(v-q[i-1][j])>eps));
  for(let i=1;i<route.length;i++)add(route[i-1],route[i]);routes.push({from:e.from,to:e.to,points:route,physicalRoute:false});
 }
 const segments=[...drawn.values()];return {routes,segments,trunkSegments:segments.filter(([a,b])=>Math.abs(a[1]-height)<eps&&Math.abs(b[1]-height)<eps)};
}
// Optional, separate monitoring overlay. No current-carrying cables or remote hardware.
export function makePvControlsGeometry(power,monitor){
 const root=new T.Group();root.name='本地监控教学叠加（非实际布线路径）';root.userData.powerGraphMutation=false;
 const markers=new Map(),by=new Map(power.nodes.map(n=>[n.id,n])),points=new Map(),occupied=[];let localBounds=null;
 const resources=new Set(),keep=r=>(resources.add(r),r);
 const body=keep(new T.MeshStandardMaterial({color:0x779b9c,roughness:.82})),dark=keep(new T.MeshStandardMaterial({color:0x263947,roughness:.85}));
 const lineMat=keep(new T.LineDashedMaterial({color:0x258e8b,dashSize:.13,gapSize:.10,transparent:true,opacity:.78,depthWrite:false}));
 const box=(n)=>new T.Box3().setFromCenterAndSize(new T.Vector3(...n.position),new T.Vector3(...n.size));
 const primary=power.nodes.map(n=>box(n));
 for(const b of primary)occupied.push(b.clone().expandByScalar(.12));
 const addBox=(g,name,size,pos,material)=>{const m=new T.Mesh(keep(new T.BoxGeometry(...size)),material);m.name=name;m.position.set(...pos);g.add(m);return m;};
 const reference=n=>(power.id?.startsWith('commercial-')&&['local-gateway','anti-export'].includes(n.role)?by.get('pv-grid-cabinet'):null)||(n.role==='connection-sensing'?power.nodes.find(p=>['settlement','export-settlement'].includes(p.measurementRole)):null)||(n.placement?.referenceIds||[]).map(id=>by.get(id)).find(Boolean)||by.get(n.sourceId)||((n.relatedSourceIds||[]).map(id=>by.get(id)).find(Boolean))||power.nodes.find(p=>p.kind==='inverter')||power.nodes[0];
 const sideAnchor=(ref)=>{
  const floor=Math.max(power.routingBaseY??0,ref.position[1]-ref.size[1]/2),y=floor+Math.min(.32,ref.size[1]*.30);
  for(let r=0;r<20;r++)for(const[dx,dz]of[[0,1],[1,0],[-1,0],[0,-1]]){
   const p=new T.Vector3(ref.position[0]+dx*(ref.size[0]/2+.34+r*.2),y,ref.position[2]+dz*(ref.size[2]/2+.34+r*.2));
   if(!occupied.some(b=>p.x>b.min.x-.16&&p.x<b.max.x+.16&&p.z>b.min.z-.16&&p.z<b.max.z+.16))return p;
  }
  throw Error('设备旁没有通信逻辑下引位置：'+ref.id);
 };
 for(const n of monitor.nodes||[]){
  const ref=reference(n);if(!ref)continue;
  if(!['local-gateway','connection-sensing','anti-export'].includes(n.role)){
   if(n.role==='inverter')points.set(n.id,sideAnchor(ref));continue;
  }
  // A household context is attached to the existing meter only. It has no
  // mesh, outline or signal endpoint and must not receive a second UI label.
  if(n.role==='connection-sensing'&&n.presentation==='contextual-reference'){
   const group=new T.Group();group.position.set(...ref.position);group.name='既有结算位置上下文（非附加设备）';
   group.userData={monitorId:n.id,role:n.role,contextualReference:true,sourceReferenceId:ref.id,electricalBoundarySourceId:n.electricalBoundarySourceId,hardware:false,label:n.label,note:n.note};
   root.add(group);markers.set(n.id,{group,node:n});continue;
  }
  const size=n.role==='local-gateway'?(n.form==='integrated-collector'?[.22,.3,.16]:[.5,.85,.34]):n.role==='anti-export'?[.3,.5,.24]:[.24,.3,.18];
  const ground=Math.max(0,ref.position[1]-(ref.kind==='array'?0:ref.size[1]/2));let position;
  // Search a small expanding ring, checking all true equipment envelopes and prior markers.
  const pair=n.role==='anti-export'&&localBounds;
  const c=pair?localBounds.getCenter(new T.Vector3()).toArray():ref.position,width=pair?localBounds.getSize(new T.Vector3()).toArray():ref.size;
  for(let r=0;r<30&&!position;r++)for(const [dx,dz]of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1]]){
   const p=[c[0]+dx*(width[0]/2+(pair?.42:.45)+r*.45),ground+size[1]/2,c[2]+dz*(width[2]/2+.4+r*.45)];
   const candidate=box({position:p,size});
   if(occupied.some(b=>b.intersectsBox(candidate)))continue;
   if(pair&&primary.some(b=>b.intersectsBox(localBounds.clone().union(candidate).expandByScalar(.11))))continue;
   position=p;break;
  }
  if(n.role==='local-gateway'&&position)localBounds=box({position,size});
  if(!position)throw Error('监控叠加无独立摆放空间：'+n.id);
  const group=new T.Group();group.position.set(...position);group.userData.monitorId=n.id;group.userData.role=n.role;
  group.userData.sourceReferenceId=ref.id;
  const equipmentGroup=power.equipmentGroups?.find(g=>g.monitorRoles?.includes(n.role));
  if(equipmentGroup)group.userData.equipmentGroupId=equipmentGroup.id;
  group.userData.label=n.label;group.userData.note=n.note;group.userData.independentCabinetRequired=false;
  group.userData.description=n.role==='local-gateway'?'本地四可网关/通信采集功能示意，远程调度经授权接口，不代表接线或独立柜强制要求':n.role==='anti-export'?'独立防逆流控制/计量功能示意，采样位置与控制执行回路需项目设计':'并网点测量位置标记（概念标记，非互感器或电表实物）';
  if(n.role==='connection-sensing'){
   const edges=keep(new T.EdgesGeometry(keep(new T.BoxGeometry(...size)))),outline=new T.LineSegments(edges,lineMat);outline.computeLineDistances();outline.userData={physicalRoute:false,description:'并网点测量逻辑位置'};group.add(outline);
  }else{
   addBox(group,'独立本地通信功能外壳',size,[0,0,0],body);
   addBox(group,'状态显示窗',[size[0]*.52,size[1]*.18,.012],[0,size[1]*.22,size[2]/2+.006],dark);
   for(let i=0;i<3;i++)addBox(group,'通信接口示意（非厂家端子）',[.035,.025,.014],[(i-1)*.06,-size[1]*.25,size[2]/2+.007],dark);
  }
  root.add(group);markers.set(n.id,{group,node:n});occupied.push(box({position,size}).expandByScalar(.12));points.set(n.id,sideAnchor({id:n.id,position,size}));
 }
 const obstacles=[...primary,...[...markers.values()].filter(m=>!m.group.userData.contextualReference).map(m=>new T.Box3().setFromObject(m.group))];
 const routed=routeLocalSignals(points,monitor.edges||[],obstacles,power,(power.routingBaseY??0)+.055);
 if(routed.segments.length){const geometry=keep(new T.BufferGeometry().setFromPoints(routed.segments.flatMap(pair=>pair.map(p=>new T.Vector3(...p))))),line=new T.LineSegments(geometry,lineMat);line.computeLineDistances();line.name='通信逻辑关系（非现场线路）';line.userData={signalLine:true,physicalRoute:false,description:'青色虚线为近地直角共用通信逻辑干线，不是电力线或已设计线槽；交叉不代表电气相连'};root.add(line);}
 root.updateMatrixWorld(true);
 let boundary=null;if(markers.size){
  const bounds=new T.Box3();for(const{group,node}of markers.values())if(node.role!=='connection-sensing')bounds.union(new T.Box3().setFromObject(group));bounds.expandByScalar(.10);
  const center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3()),group=new T.Group();group.position.copy(center);
  const outline=new T.LineSegments(keep(new T.EdgesGeometry(keep(new T.BoxGeometry(size.x,size.y,size.z)))),lineMat);outline.computeLineDistances();outline.userData={physicalRoute:false,description:'本地四可功能逻辑边界，非实体围栏或箱体'};group.add(outline);
  group.name='四可系统 · 本地功能边界';group.userData.hardware=false;group.userData.members=[...markers].filter(([,m])=>m.node.role!=='connection-sensing').map(([id])=>id);group.userData.label='四可 / 本地监控功能边界（非实体箱体）';
  const anchor=new T.Object3D();anchor.position.set(0,size.y/2+.12,0);group.add(anchor);root.add(group);boundary={group,label:group.userData.label,anchor};
 }
 let disposed=false;return {root,markers,boundary,routes:routed.routes,trunkSegments:routed.trunkSegments,dispose(){if(disposed)return;disposed=true;for(const r of resources)r.dispose();root.clear();}};
}
