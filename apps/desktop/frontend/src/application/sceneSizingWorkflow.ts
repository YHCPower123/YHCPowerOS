/** Internal input assembly only. Explicit selected facts and published parameters;
 * no project adoption/save, catalog fallback, load/area fusion or model defaults. */
import {pvAreaSizing,pvRequiredArea,windIntegerCandidates,storageIntegerRecommendation,type WindEvaluator,type StorageEvaluator} from '../../../../../packages/domain/src/sceneSizing';
import {validateProductDraft,validAmount,type ProductRecord,type ProductCategory} from './productCatalog';
import {parsePublishedSceneMethods,type PublishedSceneMethods} from '../infrastructure/sceneMethodsBridge';
import type {ScopedLatestTariffs} from './catalogQueryWorkflow';
import {validateBusinessRecord} from './catalogBusiness';

function selected(product:ProductRecord,category:ProductCategory){
  if(product.ownership==='PLATFORM'&&product.status!=='PUBLISHED')throw new Error('SCENE_SIZING_PRODUCT_NOT_CURRENT');
  const draft=validateProductDraft(product.draft);
  if(draft.category!==category)throw new Error('SCENE_SIZING_PRODUCT_MISMATCH');
  if(!product.productId||!product.configurationVersion)throw new Error('SCENE_SIZING_PRODUCT_INVALID');
  return draft;
}
// Existing product decimals may be scientific notation (e.g. 1E-12). Preserve
// their exact decimal value rather than passing through a binary float.
function productAmount(value:unknown):string|null {
  if(value==null)return null;
  if(!validAmount(value)||typeof value!=='string')throw new Error('SCENE_SIZING_PRODUCT_INVALID');
  const match=/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if(!match)throw new Error('SCENE_SIZING_PRODUCT_INVALID');
  const digits=match[1]!+(match[2]??'');
  if(/^0+$/.test(digits))return '0';
  const point=match[1]!.length+Number(match[3]??0);
  const integer=point<=0?'0':point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point);
  const fraction=(point<=0?'0'.repeat(-point)+digits:point>=digits.length?'':digits.slice(point)).replace(/0+$/,'');
  return integer.replace(/^0+(?=\d)/,'')+(fraction?'.'+fraction:'');
}
function pvInput(methods:PublishedSceneMethods|null,product:ProductRecord){
  if(!methods)throw new Error('SCENE_METHOD_NOT_AVAILABLE');
  const current=parsePublishedSceneMethods(methods,methods.countryCode,methods.sceneId);
  const parameters=current?.configuration.methods.find(m=>m.methodId==='PV_AREA')?.parameters;
  if(!parameters)throw new Error('SCENE_METHOD_NOT_AVAILABLE');
  const draft=selected(product,'PV_MODULE');
  const p=draft.parameters;
  if(p.kind!=='PV_MODULE')throw new Error('SCENE_SIZING_PRODUCT_MISMATCH');
  return {facts:{lengthMm:productAmount(draft.dimensions.lengthMm),widthMm:productAmount(draft.dimensions.widthMm),
    ratedPowerWp:productAmount(p.ratedPowerWp),...parameters},identity:{sceneId:methods.sceneId,
    countryCode:methods.countryCode,methodConfigurationVersion:methods.configurationVersion,
    productId:product.productId,productConfigurationVersion:product.configurationVersion}};
}
export function pvForwardRecommendation(methods:PublishedSceneMethods|null,product:ProductRecord,areaM2:string){
  const input=pvInput(methods,product);return {...input.identity,sizing:pvAreaSizing({areaM2,...input.facts})};
}
export function pvReverseRecommendation(methods:PublishedSceneMethods|null,product:ProductRecord,count:number){
  const input=pvInput(methods,product);return {...input.identity,sizing:pvRequiredArea({count,...input.facts})};
}
export function windRecommendation(product:ProductRecord,recommendedCapacityKw:string,evaluate:WindEvaluator){
  const draft=selected(product,'WIND');const p=draft.parameters;
  if(p.kind!=='WIND')throw new Error('SCENE_SIZING_PRODUCT_MISMATCH');
  return {productId:product.productId,productConfigurationVersion:product.configurationVersion,
    sizing:windIntegerCandidates({recommendedCapacityKw,ratedPowerKw:productAmount(p.ratedPowerKw)},evaluate)};
}

export function storageRecommendation(product:ProductRecord,targetCapacityKwh:string,evaluate:StorageEvaluator){
  const draft=selected(product,'STORAGE');const p=draft.parameters;
  if(p.kind!=='STORAGE')throw new Error('SCENE_SIZING_PRODUCT_MISMATCH');
  return {productId:product.productId,productConfigurationVersion:product.configurationVersion,
    sizing:storageIntegerRecommendation({targetCapacityKwh,singleCabinetCapacityKwh:productAmount(p.ratedEnergyKwh),
      ratedChargePowerKw:productAmount(p.ratedChargePowerKw),ratedDischargePowerKw:productAmount(p.ratedDischargePowerKw)},evaluate)};
}

/** Internal, storage-owned Working Data. Catalog identity is an exact reference,
 * not another price authority. Account ownership is assigned only by Native. */
export interface StorageThresholdContext {
 countryCode:string;provinceObjectId:string;priceAreaObjectId:string;
 scopeType:'GLOBAL'|'OEM';ownerOemId:string|null;
 dimensions:{userCategory:string;userType:string;billingMode:string;voltageLevel:string;priceComponent:string;taxIncluded:boolean};
}
export interface StorageThresholdDefaults {revision:number;defaultRatio:string}
export interface StorageThresholdReference {
 context:StorageThresholdContext;businessMonth:string;packageId:string;formalRevision:number;
 objectId:string;releaseId:string;contentHash:string;peakPrice:string;valleyPrice:string;
}
export interface StorageThresholdValue {
 context:StorageThresholdContext;ratio:string;amount:string|null;reference:StorageThresholdReference|null;
 defaultRevision:number;lastAction:'INITIAL'|'RATIO'|'AMOUNT';
}
function thresholdInvalid():never{throw Error('STORAGE_THRESHOLD_INPUT_INVALID');}
function thresholdObject(value:unknown,names:string[]):asserts value is Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join('|')!==[...names].sort().join('|'))thresholdInvalid();
}
function thresholdText(value:unknown):asserts value is string {
 if(typeof value!=='string'||!value.trim()||value.length>160)thresholdInvalid();
}
function thresholdDecimal(value:unknown,places:number):{n:bigint;scale:number}{
 if(typeof value!=='string'||value.length>160||!new RegExp(`^-?\\d+(?:\\.\\d{1,${places}})?$`).test(value))thresholdInvalid();
 const negative=value.startsWith('-'),parts=(negative?value.slice(1):value).split('.');
 return {n:BigInt(parts[0]!+(parts[1]??''))*(negative?-1n:1n),scale:(parts[1]??'').length};
}
function thresholdDecimalText(n:bigint,scale:number):string{
 const sign=n<0n?'-':'',digits=(n<0n?-n:n).toString().padStart(scale+1,'0');
 const fraction=scale?digits.slice(-scale).replace(/0+$/,''):'';
 return sign+(scale?digits.slice(0,-scale):digits)+(fraction?'.'+fraction:'');
}
/** New threshold actions only. Saved values and catalog prices remain exact. */
export function quantizeStorageThresholdAmount4(value:string|null):string|null {
 if(value===null)return null;
 const {n,scale}=thresholdDecimal(value,24);
 if(scale<=4)return thresholdDecimalText(n,scale);
 const divisor=10n**BigInt(scale-4),absolute=n<0n?-n:n;
 const rounded=absolute/divisor+(absolute%divisor*2n>=divisor?1n:0n);
 return thresholdDecimalText(n<0n?-rounded:rounded,4);
}
export function parseStorageThresholdContext(value:unknown):StorageThresholdContext {
 thresholdObject(value,['countryCode','provinceObjectId','priceAreaObjectId','scopeType','ownerOemId','dimensions']);
 if(!['CN','VN'].includes(String(value.countryCode))||!['GLOBAL','OEM'].includes(String(value.scopeType)))thresholdInvalid();
 thresholdText(value.provinceObjectId);thresholdText(value.priceAreaObjectId);
 if(value.scopeType==='GLOBAL'){if(value.ownerOemId!==null)thresholdInvalid();}else thresholdText(value.ownerOemId);
 thresholdObject(value.dimensions,['userCategory','userType','billingMode','voltageLevel','priceComponent','taxIncluded']);
 for(const key of ['userCategory','userType','billingMode','voltageLevel','priceComponent'])thresholdText(value.dimensions[key]);
 if(typeof value.dimensions.taxIncluded!=='boolean')thresholdInvalid();
 // UI consumers can supply Vue proxies. Copy validated primitives into a plain
 // contract instead of attempting to clone the framework object.
 return {countryCode:String(value.countryCode),provinceObjectId:value.provinceObjectId,priceAreaObjectId:value.priceAreaObjectId,
  scopeType:value.scopeType as 'GLOBAL'|'OEM',ownerOemId:value.ownerOemId as string|null,
  dimensions:{...value.dimensions} as StorageThresholdContext['dimensions']};
}
export function parseStorageThresholdDefaults(value:unknown):StorageThresholdDefaults {
 thresholdObject(value,['revision','defaultRatio']);
 if(!Number.isSafeInteger(value.revision)||Number(value.revision)<1)thresholdInvalid();
 thresholdDecimal(value.defaultRatio,4);return {revision:Number(value.revision),defaultRatio:value.defaultRatio as string};
}
function thresholdContextKey(context:StorageThresholdContext):string {
 const c=parseStorageThresholdContext(context),d=c.dimensions;
 return JSON.stringify([c.countryCode,c.provinceObjectId,c.priceAreaObjectId,c.scopeType,c.ownerOemId,
  d.userCategory,d.userType,d.billingMode,d.voltageLevel,d.priceComponent,d.taxIncluded]);
}
function matchingThresholdContext(context:StorageThresholdContext,other:StorageThresholdContext):void {
 if(thresholdContextKey(context)!==thresholdContextKey(other))throw Error('STORAGE_THRESHOLD_CONTEXT_MISMATCH');
}
export function parseStorageThresholdReference(value:unknown,context:StorageThresholdContext):StorageThresholdReference|null {
 if(value===null)return null;
 thresholdObject(value,['context','businessMonth','packageId','formalRevision','objectId','releaseId','contentHash','peakPrice','valleyPrice']);
 matchingThresholdContext(context,parseStorageThresholdContext(value.context));
 if(typeof value.businessMonth!=='string'||!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value.businessMonth)
  ||typeof value.packageId!=='string'||!/^[a-f0-9]{64}$/.test(value.packageId)
  ||typeof value.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(value.contentHash)
  ||!Number.isSafeInteger(value.formalRevision)||Number(value.formalRevision)<1)thresholdInvalid();
 thresholdText(value.objectId);thresholdText(value.releaseId);
 thresholdDecimal(value.peakPrice,12);thresholdDecimal(value.valleyPrice,12);
 return {context:parseStorageThresholdContext(value.context),businessMonth:value.businessMonth,packageId:value.packageId,
  formalRevision:Number(value.formalRevision),objectId:value.objectId,releaseId:value.releaseId,contentHash:value.contentHash,
  peakPrice:value.peakPrice as string,valleyPrice:value.valleyPrice as string};
}
/** Select exactly one already classified latest-month row. This content hash is
 * a consumer snapshot hash, not a fabricated source/model release identity. */
export async function storageThresholdReferenceFromLatest(context:StorageThresholdContext,view:ScopedLatestTariffs):Promise<StorageThresholdReference|null>{
 const fixed=parseStorageThresholdContext(context),source=view?.sourceScope,q=view?.query,r=view?.response;
 const mismatch=():never=>{throw Error('STORAGE_THRESHOLD_TARIFF_MISMATCH');};
 if(view?.kind!=='SCOPED_LATEST_TARIFFS'||!/^[a-f0-9]{64}$/.test(view.packageId)
  ||!Number.isSafeInteger(view.formalRevision)||view.formalRevision<1
  ||!source||source.countryCode!==fixed.countryCode||source.scopeType!==fixed.scopeType||source.ownerOemId!==fixed.ownerOemId
  ||!source.featureCodes.includes('PROXY_TARIFF')||!q||q.catalogType!=='proxy-tariffs'||q.latestValidMonth!==true
  ||q.priceAreaObjectId!==fixed.priceAreaObjectId||!q.dimensions
  ||Object.keys(q.dimensions).sort().join('|')!==Object.keys(fixed.dimensions).sort().join('|')
  ||Object.entries(fixed.dimensions).some(([k,v])=>q.dimensions[k]!==v)
  ||!r||r.projection!=='business-1'||r.countryCode!==fixed.countryCode||r.priceAreaObjectId!==fixed.priceAreaObjectId
  ||r.latestValidMonth!==true||r.selection!=='EXPLICIT_REQUIRED'||!Array.isArray(r.items))mismatch();
 if(r.simulationMonth===null){if(r.items.length)mismatch();return null;}
 if(!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(r.simulationMonth)||r.items.length>1)mismatch();
 const item=r.items[0];if(!item)return null;
 if(item.projection!=='business-1'||(Object.prototype.hasOwnProperty.call(item,'countryCode')&&item.countryCode!==fixed.countryCode)||item.priceAreaObjectId!==fixed.priceAreaObjectId
  ||item.simulationMonth!==r.simulationMonth||!item.dimensions
  ||Object.entries(fixed.dimensions).some(([k,v])=>item.dimensions![k]!==v))mismatch();
 if(item.status!=='RESOLVED'){
  if(!['MISSING','STOPPED','UNRESOLVED'].includes(item.status)||item.record!==null)mismatch();return null;
 }
 const record=item.record;
 if(!record)return mismatch();
 if(!validateBusinessRecord(record)||record.release.categoryCode!=='PROXY_TARIFF'||record.release.status!=='PUBLISHED'
  ||record.release.schemaVersion!=='3.0.0'||record.release.scopeType!==fixed.scopeType||(record.release.ownerOemId??null)!==fixed.ownerOemId
  ||record.data.priceAreaObjectId!==fixed.priceAreaObjectId||record.data.billingPeriod!==r.simulationMonth
  ||record.data.energyUnit!=='CNY/kWh'||record.data.currency!=='CNY'
  ||Object.entries(fixed.dimensions).some(([k,v])=>record.data[k]!==v))mismatch();
 const rates=record.data.rates as Array<{tierCode:string;energyPrice:string}>;
 if(new Set(rates.map(rate=>rate.tierCode)).size!==rates.length)mismatch();
 const peak=rates.find(rate=>rate.tierCode==='PEAK'),valley=rates.find(rate=>rate.tierCode==='VALLEY');
 if(!peak||!valley)return null;
 thresholdDecimal(peak.energyPrice,12);thresholdDecimal(valley.energyPrice,12);
 const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const body=JSON.stringify(canonical(record));
 const result={context:fixed,businessMonth:r.simulationMonth,packageId:view.packageId,formalRevision:view.formalRevision,
  objectId:record.release.objectId,releaseId:record.release.releaseId,peakPrice:peak.energyPrice,valleyPrice:valley.energyPrice};
 const contentHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))),byte=>byte.toString(16).padStart(2,'0')).join('');
 return parseStorageThresholdReference({...result,contentHash},fixed);
}
function deriveThreshold(reference:StorageThresholdReference,ratio:string):string {
 const peak=thresholdDecimal(reference.peakPrice,12),valley=thresholdDecimal(reference.valleyPrice,12),r=thresholdDecimal(ratio,4);
 const scale=Math.max(peak.scale,valley.scale);
 return thresholdDecimalText((peak.n*10n**BigInt(scale-peak.scale)-valley.n*10n**BigInt(scale-valley.scale))*r.n,scale+r.scale);
}
export function parseStorageThresholdValue(value:unknown,context:StorageThresholdContext):StorageThresholdValue {
 thresholdObject(value,['context','ratio','amount','reference','defaultRevision','lastAction']);
 matchingThresholdContext(context,parseStorageThresholdContext(value.context));
 thresholdDecimal(value.ratio,4);
 if(value.amount!==null)thresholdDecimal(value.amount,24);
 if(!Number.isSafeInteger(value.defaultRevision)||Number(value.defaultRevision)<1||!['INITIAL','RATIO','AMOUNT'].includes(String(value.lastAction)))thresholdInvalid();
 const reference=parseStorageThresholdReference(value.reference,context);
 if(value.lastAction==='AMOUNT'){if(value.amount===null)thresholdInvalid();}
 else {
  const raw=reference===null?null:deriveThreshold(reference,value.ratio as string);
  if((raw===null&&value.amount!==null)||(raw!==null&&value.amount!==raw
   &&(thresholdDecimal(raw,24).n<0n||value.amount!==quantizeStorageThresholdAmount4(raw)))
   ||(value.lastAction==='RATIO'&&reference===null))thresholdInvalid();
 }
 return {context:parseStorageThresholdContext(value.context),ratio:value.ratio as string,amount:value.amount as string|null,
  reference,defaultRevision:Number(value.defaultRevision),lastAction:value.lastAction as StorageThresholdValue['lastAction']};
}
/** Observation is not an explicit user edit. It never rewrites a saved amount;
 * only the next percentage action consumes the newly observed reference. */
export class StorageThresholdWorkflow {
 private value:StorageThresholdValue;
 private defaults:StorageThresholdDefaults;
 private currentReference:StorageThresholdReference|null;
 private readonly context:StorageThresholdContext;
 constructor(context:StorageThresholdContext,defaults:StorageThresholdDefaults,reference:StorageThresholdReference|null,saved:StorageThresholdValue|null,
  private readonly moneyPrecision:'EXACT'|'HALF_UP_4'='EXACT'){
  this.context=parseStorageThresholdContext(context);this.defaults=parseStorageThresholdDefaults(defaults);
  this.currentReference=parseStorageThresholdReference(reference,this.context);
  this.value=saved?parseStorageThresholdValue(saved,this.context):{context:structuredClone(this.context),ratio:this.defaults.defaultRatio,
   amount:this.currentReference?this.newAmount(deriveThreshold(this.currentReference,this.defaults.defaultRatio)):null,
   reference:this.currentReference?structuredClone(this.currentReference):null,defaultRevision:this.defaults.revision,lastAction:'INITIAL'};
 }
 private newAmount(amount:string):string{
  if(this.moneyPrecision==='EXACT')return amount;
  // The budget form already requires nonnegative amounts. Validate before
  // rounding so a tiny invalid negative cannot become a valid zero.
  if(thresholdDecimal(amount,24).n<0n)thresholdInvalid();
  return quantizeStorageThresholdAmount4(amount)!;
 }
 snapshot():StorageThresholdValue{return structuredClone(this.value);}
 observe(defaults:StorageThresholdDefaults,reference:StorageThresholdReference|null):void{
  const nextDefaults=parseStorageThresholdDefaults(defaults),nextReference=parseStorageThresholdReference(reference,this.context);
  this.defaults=nextDefaults;this.currentReference=nextReference;
 }
 changePercent(percent:string):void{
  const decimal=thresholdDecimal(percent,2);
  if(!this.currentReference)throw Error('STORAGE_THRESHOLD_REFERENCE_REQUIRED');
  const ratio=thresholdDecimalText(decimal.n,decimal.scale+2),amount=this.newAmount(deriveThreshold(this.currentReference,ratio));
  this.value={context:structuredClone(this.context),ratio,amount,reference:structuredClone(this.currentReference),
   defaultRevision:this.defaults.revision,lastAction:'RATIO'};
 }
 changeAmount(amount:string):void{
  const decimal=thresholdDecimal(amount,24);
  this.value={...this.value,amount:this.newAmount(thresholdDecimalText(decimal.n,decimal.scale)),lastAction:'AMOUNT'};
 }
}
