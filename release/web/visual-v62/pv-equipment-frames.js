import * as T from './vendor/three.module.js';
/** Visual zone annotations only: real device membership, no solids or power ports. */
export function makeEquipmentFrames(defs,devices,auxiliaries=new Map()){
 const root=new T.Group();root.name='配电设备逻辑分区（非实体围护）';
 const mats=[],entries=[],seen=new Set();
 if((defs??[]).some(def=>!def.id||!def.label||!Array.isArray(def.members)||!def.members.length||def.members.some(id=>!devices.has(id))))
  throw Error('配电分区定义缺少有效设备');
 for(const d of defs??[]){
  if(seen.has(d.id))throw Error('配电分区编号重复');seen.add(d.id);
  const monitorIds=[...auxiliaries].filter(([,m])=>d.monitorRoles?.includes(m.node.role)&&!m.group.userData.contextualReference&&(!m.group.userData.equipmentGroupId||m.group.userData.equipmentGroupId===d.id)).map(([id])=>id);
  const members=[...d.members.map(id=>devices.get(id).group),...monitorIds.map(id=>auxiliaries.get(id).group)],bounds=new T.Box3();
  for(const object of members)bounds.union(new T.Box3().setFromObject(object,true));
  bounds.min.y=bounds.min.y-.02;
  bounds.min.x-=.30;bounds.max.x+=.30;bounds.min.z-=.31;bounds.max.z+=.31;bounds.max.y+=.32;
  const size=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3());
  const basis=new T.BoxGeometry(size.x,size.y,size.z),geo=new T.EdgesGeometry(basis);basis.dispose();
  const m=new T.LineDashedMaterial({color:d.id==='pv-equipment-group'?0x27867f:d.id.includes('hv')||d.id.includes('mv')?0x7d539b:0x396f96,transparent:true,opacity:.72,dashSize:.21,gapSize:.13,depthWrite:false});
  const line=new T.LineSegments(geo,m);line.computeLineDistances();mats.push(geo,m);
  const group=new T.Group();group.name=d.label;group.userData={physicalBarrier:false,equipmentGroup:true,members:d.members.slice(),auxiliaryMembers:monitorIds};group.position.copy(center);
  group.add(line);const anchor=new T.Object3D();anchor.position.set(0,size.y/2+.12,size.z/2);group.add(anchor);root.add(group);
  entries.push({...d,group,anchor,bounds,monitorIds});
 }
 let disposed=false;return {root,entries,dispose(){if(disposed)return;disposed=true;mats.forEach(m=>m.dispose());root.clear();root.removeFromParent();}};
}
