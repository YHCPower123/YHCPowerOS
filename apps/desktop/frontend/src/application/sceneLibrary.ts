import {validateScene,type ProductRole,type SceneProductRecord} from './sceneProductMatching';
export type SceneReference=SceneProductRecord['association']&{
 taxonomyVersion?:string|null;taxonomySha256?:string|null;taxonomyDocumentId?:string|null;mappingDocumentId?:string|null;
 taxonomyLine?:number|null;mappingLine?:number|null;
};
export interface SceneProductReference{productId:string;ownership:'PLATFORM'|'PERSONAL';ownerUserId:string|null}
export interface SceneDraft{baseSceneId:string;reference:SceneReference;roles:Partial<Record<ProductRole,SceneProductReference[]>>}
export type SceneConfiguration=({configurationId:string;revision:number}&(
 {ownership:'PLATFORM';ownerUserId:null;status:'PUBLISHED';baseSceneId:string;reference:SceneReference;roles:SceneDraft['roles'];ruleVersion:string;updatedBy:string}|
 {ownership:'PERSONAL';ownerUserId:string|null;draft:SceneDraft;pending?:boolean;conflict?:boolean;remoteRevision?:number|null}));
export interface SceneQuery{source:'PLATFORM'|'PERSONAL';modelCode?:SceneReference['modelCode'];primaryClass?:Exclude<SceneReference['primaryClass'],null>;baseSceneId?:string;search?:string;limit?:number;offset?:number}
export type SceneReferenceQuery=Omit<SceneQuery,'source'>;
export interface SceneRemoteRecord{configurationId:string;ownerUserId:string;revision:number;syncRevision:number;deleted:boolean;draft:SceneDraft|null}
export interface SceneConflict{configurationId:string;localRevision:number;local:Extract<SceneConfiguration,{ownership:'PERSONAL'}>|null;localDeleted:boolean;server:SceneRemoteRecord}
export interface SceneSyncSummary{uploaded:number;pending:number;conflicts:number}
export interface ScenePort{
 list(query:SceneQuery):Promise<{items:SceneConfiguration[];total:number}>;
 read(source:SceneQuery['source'],configurationId:string):Promise<SceneConfiguration>;
 save(configurationId:string|null,expectedRevision:number|null,draft:SceneDraft):Promise<SceneConfiguration>;
 delete(configurationId:string,expectedRevision:number):Promise<void>;
 join(configurationId:string,expectedRevision:number):Promise<SceneConfiguration>;
 references(query:SceneReferenceQuery):Promise<{items:SceneReference[];total:number}>;
 unbound(query:SceneQuery):Promise<{items:SceneConfiguration[];total:number}>;
 sync():Promise<SceneSyncSummary>;
 conflicts():Promise<{items:SceneConflict[]}>;
 resolve(configurationId:string,localRevision:number,remoteRevision:number,choice:'LOCAL'|'SERVER'):Promise<void>;
}
function fail():never{throw Error('SCENE_RECORD_INVALID');}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function keys(value:Record<string,unknown>,allowed:string){if(Object.keys(value).some(key=>!allowed.split(' ').includes(key)))fail();}
function identity(value:unknown,max=160):value is string{return typeof value==='string'&&!!value.trim()&&value.length<=max;}
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
function clone<T>(value:T):T{return JSON.parse(JSON.stringify(value)) as T;}
export function validateSceneDraft(value:unknown):SceneDraft{
 if(!object(value))fail();keys(value,'baseSceneId reference roles');
 if(!identity(value.baseSceneId)||!object(value.reference)||!object(value.roles)||Object.keys(value.roles).length>20)fail();
 const ref=value.reference,metadata=['taxonomyVersion','taxonomySha256','taxonomyDocumentId','mappingDocumentId','taxonomyLine','mappingLine'];
 keys(ref,'sceneId name modelCode primaryClass order sourceVersion sourceSha256 pluginReleaseId roles manualOnlyProductIds conditions '+metadata.join(' '));
 const association={...ref};for(const key of metadata)delete association[key];
 try{validateScene({sceneId:value.baseSceneId,revision:1,status:'PUBLISHED',ruleVersion:'reference-validation',association});}catch{fail();}
 for(const [key,max] of [['taxonomyVersion',100],['taxonomyDocumentId',160],['mappingDocumentId',160]] as const){if(ref[key]!=null&&!identity(ref[key],max))fail();}
 if(ref.taxonomySha256!=null&&!/^[0-9a-f]{64}$/.test(String(ref.taxonomySha256)))fail();
 for(const key of ['taxonomyLine','mappingLine'])if(ref[key]!=null&&(!Number.isSafeInteger(ref[key])||Number(ref[key])<1))fail();
 const allowed=ref.roles as Record<string,unknown>;
 for(const [role,refs] of Object.entries(value.roles)){
  if(!(role in allowed)||!Array.isArray(refs)||refs.length>200)fail();const seen=new Set<string>();
  for(const row of refs){
   if(!object(row))fail();keys(row,'productId ownership ownerUserId');
   if(!identity(row.productId)||!Object.hasOwn(row,'ownerUserId')||!['PLATFORM','PERSONAL'].includes(String(row.ownership))||
     row.ownership==='PLATFORM'&&row.ownerUserId!==null||row.ownerUserId!==null&&(typeof row.ownerUserId!=='string'||!uuid.test(row.ownerUserId)))fail();
   const key=JSON.stringify([row.ownership,row.ownerUserId,row.productId]);if(seen.has(key))fail();seen.add(key);
  }
 }
 return clone(value) as unknown as SceneDraft;
}
export function validateSceneConfiguration(value:unknown):SceneConfiguration{
 if(!object(value))fail();
 if(typeof value.configurationId!=='string'||!uuid.test(value.configurationId)||!Number.isSafeInteger(value.revision)||Number(value.revision)<1)fail();
 if(value.ownership==='PLATFORM'){
  keys(value,'configurationId baseSceneId ownership ownerUserId revision status reference roles ruleVersion updatedBy');
  if(value.ownerUserId!==null||value.status!=='PUBLISHED'||!identity(value.ruleVersion)||!identity(value.updatedBy))fail();
  const draft=validateSceneDraft({baseSceneId:value.baseSceneId,reference:value.reference,roles:value.roles});
  if(Object.values(draft.roles).some(rows=>rows?.some(row=>row.ownership!=='PLATFORM')))fail();
 }else if(value.ownership==='PERSONAL'){
  keys(value,'configurationId ownership ownerUserId revision draft pending conflict remoteRevision');
  if(value.ownerUserId!==null&&(typeof value.ownerUserId!=='string'||!uuid.test(value.ownerUserId)))fail();
  const draft=validateSceneDraft(value.draft);
  if(Object.values(draft.roles).some(rows=>rows?.some(row=>row.ownership==='PERSONAL'&&row.ownerUserId!==value.ownerUserId)))fail();
  for(const key of ['pending','conflict'])if(value[key]!==undefined&&typeof value[key]!=='boolean')fail();
  if(value.remoteRevision!=null&&(!Number.isSafeInteger(value.remoteRevision)||Number(value.remoteRevision)<1))fail();
 }else fail();
 return clone(value) as unknown as SceneConfiguration;
}
export function sceneDraft(value:SceneConfiguration):SceneDraft{
 const record=validateSceneConfiguration(value);
 return clone(record.ownership==='PERSONAL'?record.draft:{baseSceneId:record.baseSceneId,reference:record.reference,roles:record.roles});
}
export function validateSceneConflict(value:unknown):SceneConflict{
 if(!object(value))fail();keys(value,'configurationId localRevision local localDeleted server');
 if(typeof value.configurationId!=='string'||!uuid.test(value.configurationId)||!Number.isSafeInteger(value.localRevision)||Number(value.localRevision)<1||typeof value.localDeleted!=='boolean'||!object(value.server))fail();
 const server=value.server;keys(server,'configurationId ownerUserId revision syncRevision draft deleted');
 if(server.configurationId!==value.configurationId||typeof server.ownerUserId!=='string'||!uuid.test(server.ownerUserId)||!Number.isSafeInteger(server.revision)||Number(server.revision)<1||!Number.isSafeInteger(server.syncRevision)||Number(server.syncRevision)<1||typeof server.deleted!=='boolean')fail();
 if(server.deleted){if(server.draft!==null)fail();}
 else {
  validateSceneConfiguration({configurationId:server.configurationId,revision:server.revision,ownership:'PERSONAL',ownerUserId:server.ownerUserId,draft:server.draft});
 }
 if(value.localDeleted){if(value.local!==null)fail();}
 else {
  const local=validateSceneConfiguration(value.local);
  if(local.ownership!=='PERSONAL'||local.ownerUserId!==server.ownerUserId||local.configurationId!==value.configurationId||local.revision!==value.localRevision)fail();
 }
 return clone(value) as unknown as SceneConflict;
}
