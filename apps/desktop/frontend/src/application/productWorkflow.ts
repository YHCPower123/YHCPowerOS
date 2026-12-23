import type {ProductDraft,ProductRecord,ProductOrigin,ProductQuery,ProductListing} from './productCatalog';
import {validateProductDraft} from './productCatalog';
import type {SceneProductRecord} from './sceneProductMatching';
// Internal display projection only; reference owners are not authentication.
export interface ProductSummaryReference {productId:string;ownership:'PLATFORM'|'PERSONAL';ownerUserId:string|null}
export interface ProductSummary {reference:ProductSummaryReference;name?:string;model?:string;error?:string}
export interface ProductPort {
 list(query:ProductQuery):Promise<ProductListing>; read(source:'PLATFORM'|'PERSONAL',id:string):Promise<ProductRecord>;
 save(id:string|null,expectedRevision:number|null,draft:ProductDraft,origin:ProductOrigin|null):Promise<ProductRecord>;
 delete(id:string,expectedRevision:number):Promise<void>;
 scenes?():Promise<SceneProductRecord[]>;
 readSummaries?(references:ProductSummaryReference[]):Promise<ProductSummary[]>;
}
export class ProductWorkflow {
 constructor(readonly port:ProductPort){}
 async selection(record:ProductRecord):Promise<ProductRecord>{const current=await this.port.read(record.ownership,record.productId);if(current.ownership!==record.ownership||current.productId!==record.productId||current.revision!==record.revision||current.configurationVersion!==record.configurationVersion||current.priceVersion!==record.priceVersion||(current.ownership==='PLATFORM'&&current.status!=='PUBLISHED'))throw new Error('PRODUCT_REVISION_CONFLICT');return current;}
 async copy(id:string):Promise<ProductRecord>{const current=await this.port.read('PLATFORM',id);if(current.ownership!=='PLATFORM'||current.status!=='PUBLISHED')throw new Error('PRODUCT_NOT_AVAILABLE');return this.port.save(null,null,validateProductDraft(current.draft),{productId:current.productId,configurationVersion:current.configurationVersion,priceVersion:current.priceVersion});}
 async save(record:ProductRecord|null,draft:ProductDraft):Promise<ProductRecord>{if(record&&record.ownership!=='PERSONAL')throw new Error('PRODUCT_PLATFORM_READ_ONLY');return this.port.save(record?.productId??null,record?.revision??null,validateProductDraft(draft),record?.origin?JSON.parse(JSON.stringify(record.origin)):null);}
 async remove(record:ProductRecord):Promise<void>{if(record.ownership!=='PERSONAL')throw new Error('PRODUCT_PLATFORM_READ_ONLY');return this.port.delete(record.productId,record.revision);}
}
