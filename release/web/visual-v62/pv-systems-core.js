// One engineering-teaching graph feeds scene routes, topology and schematic. No ratings inference.
export const families=Object.freeze({
 dc:{label:'直流 + / −',color:'#b97633'},lv1:{label:'低压单相交流',color:'#247ca4'},lv3:{label:'低压三相交流',color:'#247ca4'},
 mv3:{label:'中压三相交流',color:'#7956a3'},hv3:{label:'送出侧三相交流',color:'#b2523a'}
});
const kinds=new Set('array inverter battery pcs ess isolator combiner bus meter transformer switchgear load grid building junction station capacitor'.split(' '));
const plus='#bd513b',minus='#434958';
const tuple=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const idOK=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function validateSystem(scene){
 if(!idOK(scene?.id)||!scene.title||!Array.isArray(scene.nodes)||!Array.isArray(scene.edges))throw Error('场景定义无效');
 const storage=scene.domain==='storage';
 if(scene.domain!==undefined&&!['pv','storage'].includes(scene.domain))throw Error('未知场景领域');
 if(scene.nodes.some(n=>storage?['array','inverter'].includes(n.kind):['battery','pcs','ess'].includes(n.kind)))throw Error(storage?'储能领域不允许光伏阵列或逆变器':'光伏领域不允许储能专用设备');
 if(scene.routingBaseY!==undefined&&(!Number.isFinite(scene.routingBaseY)||scene.routingBaseY<0||scene.routingBaseY>100))throw Error('布线基准高度无效');
 const by=new Map(),ins=new Map(),outs=new Map(),edgeIds=new Set();
 for(const n of scene.nodes){
  if(!idOK(n.id)||by.has(n.id)||!kinds.has(n.kind)||!n.label||!tuple(n.position)||!tuple(n.size)||n.size.some(x=>x<=0))throw Error('模型参数或编号无效：'+n.id);
  if(n.asset&&(!/^[-\w/]+\.glb$/.test(n.asset)||n.asset.startsWith('/')))throw Error('模型资源必须是本机 GLB');
  if(n.roofPose?.kind==='metal'&&(!Number.isFinite(n.roofPose.terminalY)||!Array.isArray(n.roofPose.boundsY)||n.roofPose.boundsY.length!==2||!n.roofPose.boundsY.every(Number.isFinite)||n.roofPose.boundsY[0]>=n.roofPose.boundsY[1]||n.roofPose.terminalY<n.roofPose.boundsY[0]||n.roofPose.terminalY>n.roofPose.boundsY[1]))throw Error('金属屋面端子/包络无效：'+n.id);
  by.set(n.id,n);ins.set(n.id,[]);outs.set(n.id,[]);
 }
 for(const e of scene.edges){
  if(!by.has(e.from)||!by.has(e.to)||e.from===e.to||!Object.hasOwn(families,e.type))throw Error('线路端点或类型无效');
  const key=e.from+'>'+e.to;
  if(edgeIds.has(key))throw Error('重复线路 '+key);edgeIds.add(key);
  if([e.from,e.to].some(id=>by.get(id).kind==='building'))throw Error('外观建筑不直接作为电气端点');
  ins.get(e.to).push(e);outs.get(e.from).push(e);
 }
 const state=new Map(),column=new Map(scene.nodes.map(n=>[n.id,0]));
 function visit(id){
  if(state.get(id)===1)throw Error('教学能流连接含环路');
  if(state.has(id))return;
  state.set(id,1);for(const e of outs.get(id))visit(e.to);state.set(id,2);
 }
 scene.nodes.forEach(n=>visit(n.id));
 const ordered=[...state].map(([id])=>id);
 // state insertion follows DFS pre-order, not electrical order. Propagate through a proper Kahn sort.
 const incoming=new Map(ordered.map(id=>[id,ins.get(id).length])),queue=ordered.filter(id=>!incoming.get(id));
 for(let j=0;j<queue.length;j++)for(const e of outs.get(queue[j])){
  column.set(e.to,Math.max(column.get(e.to),column.get(queue[j])+1));
  incoming.set(e.to,incoming.get(e.to)-1);if(!incoming.get(e.to))queue.push(e.to);
 }
 const arrays=scene.nodes.filter(n=>storage?['battery','ess'].includes(n.kind):n.kind==='array');
 const grids=scene.nodes.filter(n=>n.kind==='grid');
 if(!arrays.length||!grids.length)throw Error(storage?'需要储能电池或一体柜和电网边界':'需要发电阵列和电网边界');
 const reached=(seeds,links,key)=>{
  const seen=new Set(seeds),all=[...seen];for(let j=0;j<all.length;j++)for(const e of links.get(all[j]))if(!seen.has(e[key])){seen.add(e[key]);all.push(e[key])}return seen;
 };
 const fromPV=reached(arrays.map(n=>n.id),outs,'to');
 const toService=reached(scene.nodes.filter(n=>['load','grid','capacitor'].includes(n.kind)).map(n=>n.id),ins,'from');
 const fromGrid=reached(grids.map(n=>n.id),ins,'from');
 if(grids.some(n=>!fromPV.has(n.id)))throw Error('电网边界未接入');
 for(const n of scene.nodes){
  const a=ins.get(n.id),b=outs.get(n.id);
  if(storage){
   if(n.kind==='battery'&&(a.length||!b.length||b.some(e=>e.type!=='dc')))throw Error('电池必须按放电基准输出直流：'+n.id);
   if(n.kind==='pcs'&&(!a.length||!b.length||a.some(e=>e.type!=='dc')||b.some(e=>!['lv1','lv3'].includes(e.type))))throw Error('PCS必须连接电池直流与低压交流：'+n.id);
   if(n.kind==='ess'&&(a.length||!b.length||b.some(e=>!['lv1','lv3'].includes(e.type))))throw Error('一体柜仅允许低压交流外接口：'+n.id);
   if(['transformer','station','grid','load'].includes(n.kind)&&[...a,...b].some(e=>e.type==='dc'))throw Error('储能交流侧节点不能直接接直流：'+n.id);
   if(['grid','load'].includes(n.kind)&&b.length)throw Error('储能图按放电基准连接电网/负荷终点：'+n.id);
  }
  if(n.kind==='inverter'&&(!a.length||!b.length||a.some(e=>e.type!=='dc')||b.some(e=>!['lv1','lv3'].includes(e.type))))throw Error('逆变器必须将直流接到低压交流：'+n.id);
  if(n.kind==='array'&&(a.length||!b.length||b.some(e=>e.type!=='dc')))throw Error('阵列只能有直流发电输出：'+n.id);
  if(n.kind==='building')continue;
  if(n.kind==='capacitor'&&(storage||a.length!==1||b.length||a[0].role!=='support'||!['lv1','lv3'].includes(a[0].type)))throw Error('电容柜仅允许低压无功并联支路：'+n.id);
  if(!toService.has(n.id)||(!fromPV.has(n.id)&&!fromGrid.has(n.id)&&!['load','station'].includes(n.kind)))throw Error('未形成完整电气路径：'+n.id);
  const types=new Set([...a,...b].map(e=>e.type));
  if(types.size>1&&!['inverter','pcs','transformer','station'].includes(n.kind))throw Error('非转换设备的端口电压类别不一致：'+n.id);
 }
 return {by,ins,outs,column};
}

// Shared installed-frame outlet pose used by both render geometry and electrical ports.
export function tileArrayOutletPose(n){
 const [w,h,d]=n.size,rows=n.rows??1,cellD=d/rows,angle=(n.pitch??12)*Math.PI/180;
 const boardD=cellD-Math.min(cellD*.17,.06),deckY=Math.max(.08,Math.max(.20,h*.65)),rowZ=-d/2+(rows-.5)*cellD;
 const front=boardD/2,depth=.066,centreDistance=front+depth/2,portDistance=front+depth;
 return {angle,size:[Math.min(w*.72,1.25),.036,depth],center:[0,deckY-Math.sin(angle)*centreDistance,rowZ+Math.cos(angle)*centreDistance],port:[0,deckY-Math.sin(angle)*portDistance,rowZ+Math.cos(angle)*portDistance]};
}

export function compileSystem(scene){
 const {by,ins,outs,column}=validateSystem(scene);
 const nodes=scene.nodes.map(n=>({...n,rank:column.get(n.id)}));
 const ids=new Map(nodes.map(n=>[n.id,n]));
 const limits=nodes.map(n=>{
  const [x,y,z]=n.position,[w,h,d]=n.size;
  const rise=n.kind==='array'?Math.max(h,.20+d*.4*Math.sin(Math.abs(n.pitch??12)*Math.PI/180)):h/2;
  return {n,x1:x-w/2-.055,x2:x+w/2+.055,z1:z-d/2-.055,z2:z+d/2+.055,
   y1:n.kind==='array'&&n.roofPose?.kind==='metal'?n.roofPose.boundsY[0]-.025:y-(n.kind==='array'?.012:h/2)-.025,y2:n.kind==='array'&&n.roofPose?.kind==='metal'?n.roofPose.boundsY[1]+.03:y+rise+.03};
 });
 const eps=1e-7;
 const interior=(x,z,b)=>x>b.x1+eps&&x<b.x2-eps&&z>b.z1+eps&&z<b.z2-eps;
 const clipped=(a,b,y)=>a.y1<y&&a.y2>y;
 function planar(start,end,height){
  const rects=limits.filter(b=>clipped(b,null,height));
  const a=[start[0],start[2]],b=[end[0],end[2]];
  const xs=[...new Set([a[0],b[0],...rects.flatMap(x=>[x.x1,x.x2])])].sort((x,y)=>x-y);
  const zs=[...new Set([a[1],b[1],...rects.flatMap(x=>[x.z1,x.z2])])].sort((x,y)=>x-y);
  const w=zs.length,enc=(x,z)=>x*w+z,decode=k=>[Math.floor(k/w),k%w];
  const startId=enc(xs.indexOf(a[0]),zs.indexOf(a[1])),goal=enc(xs.indexOf(b[0]),zs.indexOf(b[1]));
  const dist=new Map([[startId,0]]),prev=new Map(),open=[[startId,0,0]];
  while(open.length){
   open.sort((x,y)=>y[2]-x[2]);
   const [k,g]=open.pop();
   if(g!==dist.get(k))continue;
   if(k===goal){
    const values=[];
    for(let i=k;i!==undefined;i=prev.get(i)){const [j,l]=decode(i);values.push([xs[j],height,zs[l]])}
    return values.reverse().filter((p,i,path)=>!i||i===path.length-1||(
      (path[i-1][0]===p[0])!==(path[i+1][0]===p[0])));
   }
   const [i,j]=decode(k);
   for(const [u,v] of [[i-1,j],[i+1,j],[i,j-1],[i,j+1]]){
    if(u<0||v<0||u>=xs.length||v>=zs.length)continue;
    const x=xs[u],z=zs[v];
    if(rects.some(r=>interior(x,z,r)||interior((x+xs[i])/2,(z+zs[j])/2,r)))continue;
    const n=enc(u,v),next=g+Math.abs(x-xs[i])+Math.abs(z-zs[j]);
    if(next>=(dist.get(n)??Infinity)-eps)continue;
    dist.set(n,next);prev.set(n,k);open.push([n,next,next+Math.abs(x-b[0])+Math.abs(z-b[1])]);
   }
  }
  return null;
 }
 // Prefer an early transverse approach to a collector. Equally short A* paths
 // otherwise hug unrelated downstream equipment and visually imply a wrong branch.
 function collectorLane(start,end,height,target,branch){
  const rects=limits.filter(b=>clipped(b,null,height));
  const clear=(a,b)=>!rects.some(r=>a[2]===b[2]
   ? a[2]>r.z1+eps&&a[2]<r.z2-eps&&Math.max(a[0],b[0])>r.x1+eps&&Math.min(a[0],b[0])<r.x2-eps
   : a[0]>r.x1+eps&&a[0]<r.x2-eps&&Math.max(a[2],b[2])>r.z1+eps&&Math.min(a[2],b[2])<r.z2-eps);
  const margin=.09+branch*.035,box=limits.find(r=>r.n.id===target.id);
  const lanes=[box.x1-margin,box.x2+margin];
  const choices=lanes.map(x=>[start,[x,height,start[2]],[x,height,end[2]],end])
   .filter(p=>p.slice(1).every((v,i)=>clear(p[i],v)));
  const length=p=>p.slice(1).reduce((n,v,i)=>n+Math.abs(v[0]-p[i][0])+Math.abs(v[2]-p[i][2]),0);
  return choices.sort((a,b)=>length(a)-length(b))[0]??null;
 }
 function leave(port,height){
  const [x,y,z]=port.position,src=[x,y,z+.14];
  const intersectsDrop=(p)=>limits.some(b=>interior(p[0],p[2],b)&&b.y1<Math.max(y,height)&&b.y2>Math.min(y,height));
  if(!intersectsDrop(src))return {route:[port.position,src,[x,height,src[2]]],exit:[x,height,src[2]]};
  const node=by.get(port.node);
  if(node?.roofPose?.kind==='metal'){
   // Follow this installed roof plane to its own south eave; never ask the
   // ground A* planner to escape an overlapping roof/array envelope at ridge height.
   const host=limits.find(b=>b.n.id===node.roofPose.host),slope=Math.tan((node.pitch??0)*Math.PI/180);
   const endZ=Math.max(z+.40,(host?.z2??z)+.32),endY=y-slope*(endZ-z),end=[x,endY,endZ];
   if(endY<height||intersectsDrop(end))throw Error('彩钢屋面出檐下引路线受阻：'+port.id);
   return {route:[port.position,[x,y-slope*.14,z+.14],end,[x,height,endZ]],exit:[x,height,endZ]};
  }
  if(node?.roofPose?.kind==='tile'){
   const slope=Math.tan(tileArrayOutletPose(node).angle),host=limits.find(b=>b.n.id===node.roofPose.host);
   const endZ=Math.max(z+.40,(host?.z2??z)+.32),endY=y-slope*(endZ-z),end=[x,endY,endZ];
   if(endY<height||intersectsDrop(end))throw Error('瓦屋面出檐下引路线受阻：'+port.id);
   return {route:[port.position,[x,y-slope*.14,z+.14],end,[x,height,endZ]],exit:[x,height,endZ]};
  }
  // Roof downlead: follow the roof above its surface, then descend once outside the building and ground equipment.
  const roof=Math.max(src[2]+.40,...limits.filter(b=>b.n.kind==='building'&&x>b.x1&&x<b.x2).map(b=>b.z2+.32));
  const top=Math.max(y,...limits.filter(b=>b.n.kind==='building'&&interior(src[0],src[2],b)).map(b=>b.y2+.09));
  const high=[src[0],top,src[2]];
  const offsets=[0,1,-1,2,-2,3,-3,4,-4,6,-6,8,-8,12,-12];
  for(let row=0;row<6;row++)for(const dx of offsets){
   const p=[x+dx,y,roof+row*.65];
   if(intersectsDrop(p))continue;
   const upper=planar(high,p,top);
   if(upper){const exit=[p[0],height,p[2]];return {route:[port.position,src,...upper,exit],exit}}
  }
  throw Error('无法避让设备的下引线路：'+port.id);
 }
 // Allocate each teaching terminal its own socket on the exposed south face. DC has separate poles.
 function port(n,e,side,leg){
  const list=[...ins.get(n.id),...outs.get(n.id)];
  const offset=list.indexOf(e),slots=list.flatMap(x=>x.type==='dc'?[x,x]:[x]);
  const slot=list.slice(0,offset).reduce((s,x)=>s+(x.type==='dc'?2:1),0)+leg;
  const [x,y,z]=n.position,[w,h,d]=n.size;
  const socketWidth=n.kind==='array'?Math.min(w*.72,1.25):w;
  const localX=(slot-(slots.length-1)/2)*Math.min(.28*socketWidth,.66*socketWidth/Math.max(1,slots.length-1));
  if(n.kind==='array'&&n.roofPose?.kind==='tile'){
   const pose=tileArrayOutletPose(n),p=[localX,pose.port[1],pose.port[2]];
   return {id:n.id+':'+side+':'+offset+':'+leg,node:n.id,local:p,position:[x+p[0],y+p[1],z+p[2]]};
  }
  const portZ=d/2+(['battery','pcs','ess'].includes(n.kind)?.06:0);
  const nearBottom=n.kind==='array' ? (n.roofPose?.kind==='metal'?n.roofPose.terminalY-y:Math.max(.10,h*.34)) : -.22*h;
  return {id:n.id+':'+side+':'+offset+':'+leg, node:n.id, local:[localX,nearBottom,portZ],position:[x+localX,y+nearBottom,z+portZ]};
 }
 const edges=scene.edges.map((raw,j)=>{
  const id='e'+(j+1),a=by.get(raw.from),b=by.get(raw.to);
  const poleCount=raw.type==='dc'?2:1;
  const conductors=Array.from({length:poleCount},(_,i)=>{
   const from=port(a,raw,'out',i),to=port(b,raw,'in',i);
   const height=(scene.routingBaseY??0)+.12+j*.062+i*.027;
   const leadA=leave(from,height),leadB=leave(to,height);
   const preferred=raw.type==='lv3'&&a.kind==='inverter'&&b.kind==='combiner'?collectorLane(leadA.exit,leadB.exit,height,b,ins.get(b.id).indexOf(raw)):null;
   const center=preferred??planar(leadA.exit,leadB.exit,height);
   if(!center)throw Error('无法布置避让线路：'+id);
   const points=[...leadA.route,...center,...leadB.route.slice().reverse()].filter((p,k,q)=>!k||p.some((v,m)=>Math.abs(v-q[k-1][m])>1e-8));
   return {a:from,b:to,points,pole:poleCount===2?(i?'−':'+'):null,color:poleCount===2?(i?minus:plus):families[raw.type].color};
  });
  return {...raw,id,a:ids.get(raw.from),b:ids.get(raw.to),conductors};
 });
 return {...scene,nodes,edges};
}

export function flowDirections(model,mode){
 const flow=new Map(model.edges.map(e=>[e.id,0]));
 if(model.domain==='storage'){
  if(!['discharge','charge','idle'].includes(mode))return flow;
  if(mode==='idle')return flow;
  const fed=new Set(model.nodes.filter(n=>['battery','ess'].includes(n.kind)).map(n=>n.id));
  const service=new Set(model.nodes.filter(n=>n.kind==='grid'||(mode==='discharge'&&n.kind==='load')).map(n=>n.id));
  for(let pass=0;pass<model.nodes.length;pass++)for(const e of model.edges){if(fed.has(e.from))fed.add(e.to);if(service.has(e.to))service.add(e.from);}
  for(const e of model.edges)if(fed.has(e.from)&&service.has(e.to))flow.set(e.id,mode==='charge'?-1:1);
  return flow;
 }
 if(mode==='night'){
  const loads=model.nodes.filter(n=>n.kind==='load').map(n=>n.id);
  const grids=new Set(model.nodes.filter(n=>n.kind==='grid').map(n=>n.id));
  // Grid supply follows only the AC path from the boundary to a load. Never feeds backward through PV equipment.
  const branches=model.edges.filter(e=>e.type!=='dc'&&!['inverter','array'].includes(e.a.kind)&&!['inverter','array'].includes(e.b.kind));
  for(const start of loads){
   const pending=[[start,[]]],seen=new Set([start]);
   for(let i=0;i<pending.length;i++){
    const [id,path]=pending[i];
    if(grids.has(id)){path.forEach(([edge,dir])=>flow.set(edge.id,dir));break}
    for(const e of branches){
     const next=e.from===id?e.to:e.to===id?e.from:null;
     if(next&&!seen.has(next)){seen.add(next);pending.push([next,[...path,[e,e.to===id?1:-1]]])}
    }
   }
  }
 }else if(mode==='self'){
  // Backward reachability from load but only enable branches actually fed by a PV source.
  const toLoads=new Set(model.nodes.filter(n=>n.kind==='load').map(n=>n.id));
  for(let passes=0;passes<model.nodes.length;passes++)for(const e of model.edges)if(toLoads.has(e.to))toLoads.add(e.from);
  for(const e of model.edges)if(toLoads.has(e.to)&&e.role!=='grid')flow.set(e.id,1);
 }else if(mode==='export'){
  const pv=new Set(model.nodes.filter(n=>n.kind==='array').map(n=>n.id));
  for(let passes=0;passes<model.nodes.length;passes++)for(const e of model.edges)if(pv.has(e.from)&&e.role!=='support'){pv.add(e.to);flow.set(e.id,1)}
 }
 return flow;
}

export {renderSystemDiagram} from './pv-systems-diagram-render.js';
