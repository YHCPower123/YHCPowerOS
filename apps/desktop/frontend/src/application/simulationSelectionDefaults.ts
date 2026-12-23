import {sceneDraft,type SceneConfiguration,type SceneReference} from './sceneLibrary';

export type SimulationBusinessClass=NonNullable<SceneReference['primaryClass']>;
export function currentBusinessMonth(now=new Date()):string{
 return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
}
export function simulationBusinessClasses(rows:readonly SceneConfiguration[]):SimulationBusinessClass[]{
 return [...new Set(rows.map(row=>sceneDraft(row).reference.primaryClass).filter((value):value is SimulationBusinessClass=>value!==null))];
}
export function simulationSceneChoices(rows:readonly SceneConfiguration[],businessClass:SimulationBusinessClass):SceneConfiguration[]{
 return rows.map(row=>({row,reference:sceneDraft(row).reference}))
  .filter(item=>item.reference.primaryClass===businessClass)
  .sort((a,b)=>Number(a.row.ownership==='PERSONAL')-Number(b.row.ownership==='PERSONAL')||(a.reference.order??Number.MAX_SAFE_INTEGER)-(b.reference.order??Number.MAX_SAFE_INTEGER))
  .map(item=>item.row);
}
export function defaultSelection(ids:readonly string[],current=''):string{
 return ids.includes(current)?current:ids[0]??'';
}
export function defaultProvinceNode(nodes:readonly {id:string;region:string}[],province:string,current=''):string{
 return nodes.some(row=>row.id===current)?current:nodes.find(row=>row.region===province)?.id??'';
}
