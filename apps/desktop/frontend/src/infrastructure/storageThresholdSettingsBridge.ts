import type {ProductInvoke} from './productBridge';
import {parseStorageThresholdContext,parseStorageThresholdDefaults,parseStorageThresholdValue,
 type StorageThresholdContext,type StorageThresholdDefaults,type StorageThresholdValue} from '../application/sceneSizingWorkflow';
export interface PersonalStorageThreshold {revision:number;value:StorageThresholdValue}
export interface StorageThresholdSettingsPort {
 defaults(refresh?:boolean):Promise<StorageThresholdDefaults>;
 read():Promise<PersonalStorageThreshold|null>;
 save(expectedRevision:number,value:StorageThresholdValue):Promise<PersonalStorageThreshold>;
}
function personal(value:unknown,context:StorageThresholdContext):PersonalStorageThreshold {
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join('|')!=='revision|value')throw Error('STORAGE_THRESHOLD_RESPONSE_INVALID');
 const row=value as Record<string,unknown>;
 if(!Number.isSafeInteger(row.revision)||Number(row.revision)<1)throw Error('STORAGE_THRESHOLD_RESPONSE_INVALID');
 return {revision:Number(row.revision),value:parseStorageThresholdValue(row.value,context)};
}
export function createStorageThresholdSettingsPort(invoke:ProductInvoke,context:StorageThresholdContext):StorageThresholdSettingsPort {
 const fixed=parseStorageThresholdContext(context);
 // A mounted caller cannot reassign its writes after login/logout. Native owns
 // the real UUID/LOCAL scope; no caller-supplied owner or credential is accepted.
 const epoch=invoke<{epoch:number}>('product_account_status').then(status=>{
  if(!Number.isSafeInteger(status?.epoch)||status.epoch<0)throw Error('ACCOUNT_RESPONSE_INVALID');return status.epoch;
 });
 const call=async<T>(command:string,args:Record<string,unknown>)=>invoke<T>(command,{accountEpoch:await epoch,...args});
 return {
  async defaults(refresh=false){return parseStorageThresholdDefaults(await call('read_storage_threshold_default',{countryCode:fixed.countryCode,refresh}));},
  async read(){const row=await call<unknown>('read_storage_threshold_personal',{context:structuredClone(fixed)});return row===null?null:personal(row,fixed);},
  async save(expectedRevision,value){
   if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw Error('STORAGE_THRESHOLD_INPUT_INVALID');
   const validated=parseStorageThresholdValue(value,fixed);
   return personal(await call('save_storage_threshold_personal',{context:structuredClone(fixed),expectedRevision,value:validated}),fixed);
  },
 };
}
