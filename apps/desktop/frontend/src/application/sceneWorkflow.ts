import {sceneDraft,validateSceneConfiguration,validateSceneDraft,validateSceneConflict,type SceneConfiguration,type SceneDraft,type ScenePort,type SceneQuery,type SceneReferenceQuery,type SceneConflict} from './sceneLibrary';
export class SceneWorkflow{
 constructor(private readonly port:ScenePort){}
 async list(query:SceneQuery):Promise<{items:SceneConfiguration[];total:number}>{
  const page=await this.port.list({...query});
  return this.validatePage(page,query);
 }
 private validatePage(page:{items:SceneConfiguration[];total:number},query:SceneQuery){
  if(!page||!Number.isSafeInteger(page.total)||page.total<0||!Array.isArray(page.items)||page.items.length>Math.min(query.limit??50,page.total))throw Error('SCENE_RECORD_INVALID');
  const items=page.items.map(validateSceneConfiguration),seen=new Set<string>();
  for(const record of items){const draft=sceneDraft(record);
   if(record.ownership!==query.source||seen.has(record.configurationId)||query.modelCode&&draft.reference.modelCode!==query.modelCode||query.primaryClass&&draft.reference.primaryClass!==query.primaryClass||query.baseSceneId&&draft.baseSceneId!==query.baseSceneId)throw Error('SCENE_RECORD_INVALID');
   seen.add(record.configurationId);
  }
  return {items,total:page.total};
 }
 async read(source:SceneQuery['source'],id:string):Promise<SceneConfiguration>{
  const record=validateSceneConfiguration(await this.port.read(source,id));
  if(record.configurationId!==id||record.ownership!==source)throw Error('SCENE_RECORD_INVALID');return record;
 }
 async copy(source:SceneConfiguration):Promise<SceneConfiguration>{
  const record=await this.save(null,null,sceneDraft(source));if(record.configurationId===source.configurationId)throw Error('SCENE_RECORD_INVALID');return record;
 }
 async save(id:string|null,revision:number|null,draft:SceneDraft):Promise<SceneConfiguration>{
  if((id===null)!==(revision===null)||revision!==null&&(!Number.isSafeInteger(revision)||revision<1))throw Error('SCENE_REVISION_CONFLICT');
  const valid=validateSceneDraft(draft),record=validateSceneConfiguration(await this.port.save(id,revision,valid));
  if(record.ownership!=='PERSONAL'||record.revision!==(revision??0)+1||id!==null&&record.configurationId!==id)throw Error('SCENE_RECORD_INVALID');return record;
 }
 async delete(source:SceneConfiguration):Promise<void>{
  const record=validateSceneConfiguration(source);if(record.ownership!=='PERSONAL')throw Error('SCENE_READ_ONLY');
  await this.port.delete(record.configurationId,record.revision);
 }
 async join(source:SceneConfiguration):Promise<SceneConfiguration>{
  const record=validateSceneConfiguration(source);if(record.ownership!=='PERSONAL'||record.ownerUserId!==null)throw Error('SCENE_JOIN_INVALID');
  const joined=validateSceneConfiguration(await this.port.join(record.configurationId,record.revision));
  if(joined.ownership!=='PERSONAL'||joined.ownerUserId===null||joined.configurationId!==record.configurationId)throw Error('SCENE_RECORD_INVALID');return joined;
 }
 async references(query:SceneReferenceQuery){
  const page=await this.port.references({...query});
  if(!page||!Number.isSafeInteger(page.total)||page.total<0||!Array.isArray(page.items)||page.items.length>Math.min(query.limit??50,page.total))throw Error('SCENE_RECORD_INVALID');
  const seen=new Set<string>(),items=page.items.map(ref=>{
   const reference=validateSceneDraft({baseSceneId:ref?.sceneId,reference:ref,roles:{}}).reference;
   if(seen.has(reference.sceneId)||query.modelCode&&reference.modelCode!==query.modelCode||query.primaryClass&&reference.primaryClass!==query.primaryClass||query.baseSceneId&&reference.sceneId!==query.baseSceneId)throw Error('SCENE_RECORD_INVALID');
   seen.add(reference.sceneId);return reference;
  });return {items,total:page.total};
 }
 async unbound(query:SceneQuery){
  if(query.source!=='PERSONAL')throw Error('SCENE_QUERY_INVALID');
  const page=this.validatePage(await this.port.unbound({...query}),query);
  if(page.items.some(record=>record.ownership!=='PERSONAL'||record.ownerUserId!==null))throw Error('SCENE_RECORD_INVALID');
  return page;
 }
 async sync(){
  const value=await this.port.sync();
  if(!value||Object.keys(value).some(key=>!['uploaded','pending','conflicts'].includes(key))||Object.values(value).length!==3||[value.uploaded,value.pending,value.conflicts].some(n=>!Number.isSafeInteger(n)||n<0))throw Error('SCENE_RECORD_INVALID');
  return {...value};
 }
 async conflicts(){
  const page=await this.port.conflicts();
  if(!page||Object.keys(page).length!==1||!Array.isArray(page.items)||page.items.length>1000)throw Error('SCENE_RECORD_INVALID');
  const items=page.items.map(validateSceneConflict),seen=new Set<string>();
  for(const item of items){if(seen.has(item.configurationId))throw Error('SCENE_RECORD_INVALID');seen.add(item.configurationId);}
  return {items};
 }
 async resolve(conflict:SceneConflict,choice:'LOCAL'|'SERVER'){
  if(!['LOCAL','SERVER'].includes(choice))throw Error('SCENE_SYNC_CHOICE_INVALID');
  const valid=validateSceneConflict(conflict);await this.port.resolve(valid.configurationId,valid.localRevision,valid.server.revision,choice);
 }
}
