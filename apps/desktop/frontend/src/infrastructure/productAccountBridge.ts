import type {ProductAccountPort} from '../application/productAccount';
import type {ProductInvoke} from './productBridge';
export function createProductAccountPort(invoke:ProductInvoke):ProductAccountPort{return {
 status:()=>invoke('product_account_status'),
 refreshProfile:accountEpoch=>invoke('product_account_profile',{accountEpoch}),
 rename:(accountEpoch,displayName)=>invoke('product_account_profile',{accountEpoch,displayName}),
 login:(loginName,password,activationToken)=>invoke('login_product_account',{loginName,password,activationToken}),
 logout:()=>invoke('logout_product_account'),sync:accountEpoch=>invoke('sync_personal_products',{accountEpoch}),
 unbound:accountEpoch=>invoke('list_unbound_products',{accountEpoch}),
 join:(accountEpoch,productId,expectedRevision)=>invoke('join_product_account',{accountEpoch,productId,expectedRevision}),
 conflicts:accountEpoch=>invoke('list_product_conflicts',{accountEpoch}),
 resolve:(accountEpoch,productId,localRevision,remoteRevision,choice)=>invoke('resolve_product_conflict',{accountEpoch,productId,localRevision,remoteRevision,choice}),
};}
