import * as T from './vendor/three.module.js';
import {getPortWorld,findPortNode} from './electrical-port-core.js';
const normalize=s=>String(s).replace(/[\s.]+/g,'_').toLowerCase();
export const guidePortColor=port=>port.type==='DC+'?'#cc4e39':port.type==='DC-'?'#34445a':port.domain==='COMM'?'#7b61a8':port.type==='PE'?'#6b8a36':port.type==='AC'?'#147fab':'#9b6e38';
export function buildAssetReference(source,entry){
 if(!source?.isObject3D||!entry?.url)throw Error('缺少资产或目录定义');
 const root=source.clone(true),materials=new Set(),parts=new Map(entry.parts.map(p=>[p.id,[]])),sourceMaterials=new WeakMap();
 root.traverse(mesh=>{if(!mesh.isMesh)return;mesh.material=Array.isArray(mesh.material)?mesh.material.map(m=>m.clone()):mesh.material.clone();
  for(const m of [].concat(mesh.material)){materials.add(m);sourceMaterials.set(m,{opacity:m.opacity,transparent:m.transparent,depthWrite:m.depthWrite})}
  let p;for(let n=mesh;n&&!p;n=n.parent)p=entry.parts.find(p=>p.match.some(prefix=>normalize(n.name).startsWith(normalize(prefix))));if(p){parts.get(p.id).push(mesh);mesh.userData.guidePart=p.id}
 });root.updateMatrixWorld(true);
 const b=new T.Box3().setFromObject(root,true),bounds={size:b.getSize(new T.Vector3()).toArray(),center:b.getCenter(new T.Vector3()).toArray(),min:b.min.toArray(),max:b.max.toArray(),units:'m',basis:'GLB-world-AABB-not-physical-measurement'};
 const ports=entry.ports.map(p=>({...p,position:getPortWorld(root,p).toArray(),displayType:p.type==='unknown'?'未知':p.type==='AC'?'AC 束（未分相）':p.type,
  status:p.physicalStatus==='actual-mesh-outlet'?'实体网格出口（非厂家核验）':p.physicalStatus==='conceptual-anchor-not-terminal'?'概念锚点（非接线柱）':'接口外形（针脚未知）',
  coordinateFrame:'GLB 世界坐标，m；当前克隆未施加布局变换',manufacturerVerified:false,pinoutVerified:false,powerConductor:p.domain!=='COMM'&&p.type!=='PE',nodeObject:findPortNode(root,p)}));
 const references=entry.interfaces.map(i=>{const meshes=parts.get(i.partId)||[],b=new T.Box3();meshes.forEach(m=>b.union(new T.Box3().setFromObject(m,true)));return {...i,position:meshes.length?b.getCenter(new T.Vector3()).toArray():null,status:'部件包围盒中心（机械语义位置，非孔位）'}});
 let disposed=false;return {entry,root,parts,ports,references,bounds,sourceMaterials,dispose(){if(disposed)return;disposed=true;root.removeFromParent();materials.forEach(m=>m.dispose())}};
}
export function highlightReference(ref,{part,port}={}){
 const portObject=port&&ref.ports.find(p=>p.id===port)?.nodeObject;
 const chosen=new Set(part?ref.parts.get(part)||[]:portObject?[portObject]:[]);
 ref.root.traverse(mesh=>{if(!mesh.isMesh)return;let selected=!chosen.size;for(let p=mesh;p;p=p.parent)if(chosen.has(p))selected=true;
  for(const m of [].concat(mesh.material)){const original=ref.sourceMaterials.get(m);if(!original)continue;m.opacity=selected?original.opacity:.16;m.transparent=selected?original.transparent:true;m.depthWrite=selected?original.depthWrite:false;m.needsUpdate=true}
 });return chosen;
}
