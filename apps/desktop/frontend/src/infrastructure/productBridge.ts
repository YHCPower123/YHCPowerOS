import type {ProductPort} from '../application/productWorkflow';
export type ProductInvoke=<T>(command:string,args?:Record<string,unknown>)=>Promise<T>;
export function createProductPort(invoke:ProductInvoke,countryCode:string):ProductPort {
 // A mounted editor retains this epoch. Account switching cannot reassign its writes.
 const accountEpoch=invoke<{epoch:number}>('product_account_status').then(status=>status.epoch);
 const call=async<T>(command:string,args:Record<string,unknown>)=>invoke<T>(command,{countryCode,accountEpoch:await accountEpoch,...args});
 return {
  list:query=>call('list_products',{query}),
  read:(source,productId)=>call('read_product',{source,productId}),
  readSummaries:references=>call('read_product_summaries',{references}),
  save:(productId,expectedRevision,draft,origin)=>call('save_personal_product',{productId,expectedRevision,draft,origin}),
  delete:(productId,expectedRevision)=>call('delete_personal_product',{productId,expectedRevision}),
  scenes:()=>call('list_product_scenes',{}),
 };
}
