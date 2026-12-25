export const layers=Object.freeze({ac:{title:'交流电力',color:'#258bb1'},dc:{title:'直流电力 + / −',color:'#bd513b',negative:'#434958'},data:{title:'通信／调度',color:'#27867f'},integrated:{title:'综合能源关系',color:'#974a9d'}});
const validId=/^[a-z0-9][a-z0-9-]*$/;
const str=x=>typeof x==='string'&&x.length>0;
export const edgeEnabled=(e,mode)=>!e.inactiveIn?.includes(mode);
export const edgeDirection=(e,mode)=>!edgeEnabled(e,mode)?0:e.reverseIn?.includes(mode)?-1:e.direction==='both'?2:1;
export function compileOverview(spec){
 if(!spec||!validId.test(spec.id??'')||!str(spec.title)||!['charging','wind','microgrid','grid'].includes(spec.group))throw Error('场景定义无效');
 if(!Array.isArray(spec.nodes)||!spec.nodes.length||!Array.isArray(spec.edges)||!spec.edges.length)throw Error('场景没有设备或线路');
 const nodes=spec.nodes.map(n=>({...n,position:Array.isArray(n.position)?n.position.slice():null}));
 if(nodes.some(n=>!validId.test(n.id??'')||!str(n.label)||!validId.test(n.kind??'')||n.position?.length!==2||!n.position.every(Number.isFinite)||n.size!==undefined&&(!Number.isFinite(n.size)||n.size<=0)))throw Error('设备或场景位置无效');
 const byId=new Map(nodes.map(n=>[n.id,n]));
 if(byId.size!==nodes.length)throw Error('设备编号重复');
 const modes=spec.modes?.length?spec.modes.map(m=>({...m})):[{id:'overview',label:'结构总览',note:'仅说明设备和线路之间的关系。'}];
 const modeIds=new Set(modes.map(m=>m.id));
 if(modeIds.size!==modes.length||modes.some(m=>!validId.test(m.id??'')||!str(m.label)))throw Error('运行模式定义无效');
 const seen=new Set();
 const edges=spec.edges.map((e,i)=>{
  if(!byId.has(e.from)||!byId.has(e.to)||e.from===e.to)throw Error('线路端点无效');
  if(!Object.hasOwn(layers,e.type)||e.direction&&!['both','forward'].includes(e.direction)||e.kv!==undefined&&(!Number.isFinite(e.kv)||e.kv<=0))throw Error('线路类型、方向或电压无效');
  for(const k of ['inactiveIn','reverseIn'])if(e[k]!==undefined&&(!Array.isArray(e[k])||e[k].some(id=>!modeIds.has(id))))throw Error('线路引用未知运行模式');
  const typed=[e.from,e.to].sort().join(':')+':'+e.type;
  if(seen.has(typed))throw Error('同类线路重复：'+typed);seen.add(typed);
  return {...e,id:'link-'+i,direction:e.direction??'forward',inactiveIn:[...(e.inactiveIn??[])],reverseIn:[...(e.reverseIn??[])]};
 });
 const incident=new Set(edges.flatMap(e=>[e.from,e.to]));
 for(const n of nodes)if(!incident.has(n.id)&&!n.decorative)throw Error('设备无关联：'+n.id);
 return {...spec,byId,nodes,edges,modes};
}
