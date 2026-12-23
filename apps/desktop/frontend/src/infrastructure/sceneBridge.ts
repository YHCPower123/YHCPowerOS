import type {ScenePort} from '../application/sceneLibrary';
import type {ProductInvoke} from './productBridge';
export function createScenePort(invoke:ProductInvoke,countryCode:string):ScenePort{
 const accountEpoch=invoke<{epoch:number}>('product_account_status').then(status=>status.epoch);
 const call=async<T>(command:string,args:Record<string,unknown>)=>invoke<T>(command,{countryCode,accountEpoch:await accountEpoch,...args});
 return {
  list:query=>call('list_scene_configurations',{query}),
  read:(source,configurationId)=>call('read_scene_configuration',{source,configurationId}),
  save:(configurationId,expectedRevision,draft)=>call('save_personal_scene_configuration',{configurationId,expectedRevision,draft}),
  delete:(configurationId,expectedRevision)=>call('delete_personal_scene_configuration',{configurationId,expectedRevision}),
  join:(configurationId,expectedRevision)=>call('join_scene_configuration_account',{configurationId,expectedRevision}),
  references:query=>call('list_scene_references',{query:{...query,source:'PLATFORM'}}),
  unbound:query=>call('list_unbound_scene_configurations',{query}),
  sync:()=>call('sync_personal_scene_configurations',{}),
  conflicts:()=>call('list_scene_conflicts',{}),
  resolve:(configurationId,localRevision,remoteRevision,choice)=>call('resolve_scene_conflict',{configurationId,localRevision,remoteRevision,choice}),
 };
}
