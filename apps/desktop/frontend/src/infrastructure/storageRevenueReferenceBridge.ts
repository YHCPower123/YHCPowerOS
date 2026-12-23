import type {ProductInvoke} from './productBridge';
import {parseStorageRevenueReference,storageRegion,storageMonth,type StorageRevenueReferencePort} from '../application/storageRevenueReferenceWorkflow';
export function createStorageRevenueReferencePort(invoke:ProductInvoke,countryCode:string):StorageRevenueReferencePort{
 if(!['CN','VN'].includes(countryCode))throw Error('STORAGE_REVENUE_REFERENCE_SCOPE_INVALID');
 // Keep a closed panel's unavailable account failure for its next read.
 const epoch=invoke<{epoch:number}>('product_account_status').then(value=>({value:value.epoch}),error=>({error}));
 return {async read(regionObjectId,businessMonth,projectType='UTILITY_SCALE'){
  if(!storageRegion.test(regionObjectId)||!storageMonth.test(businessMonth))throw Error('STORAGE_REVENUE_REFERENCE_SCOPE_INVALID');
  const account=await epoch;if('error' in account)throw account.error;
  return parseStorageRevenueReference(await invoke('read_storage_revenue_references',{
   accountEpoch:account.value,countryCode,regionObjectId,businessMonth,projectType}),countryCode,regionObjectId,businessMonth,projectType);
 }};
}
