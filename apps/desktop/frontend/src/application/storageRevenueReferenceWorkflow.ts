/** Current provincial catalog rules; no local policy selection or note inference. */
export const storageNumericFields=['capacityPriceCnyPerKwYear','peakReferenceDurationHours','leasePriceCnyPerKwhYear',
 'peakServicePriceCnyPerKwh','frequencyMileagePriceCnyPerKw'] as const;
export const storageRuleFields=['frequencyPerformanceMode','leasedCapacityPaymentRule','peakServiceResourceRule',
 'frequencyServiceResourceRule','peakServiceStackingRule','frequencyServiceStackingRule'] as const;
export type StorageReferenceField=typeof storageNumericFields[number]|typeof storageRuleFields[number];
export type StorageReferenceValues=Record<StorageReferenceField,string|null>;
export type StorageRevenueData=StorageReferenceValues&{countryCode:string;regionObjectId:string;displayName:string;
 projectType:'UTILITY_SCALE';effectiveFromMonth:string;effectiveToMonthExclusive:string|null};
export type StorageRevenueRecord={release:{releaseId:string;objectId:string;categoryCode:'STORAGE_REVENUE_REFERENCE';
 schemaVersion:'1.0.0';scopeType:'GLOBAL';ownerOemId:null;status:'PUBLISHED';version:number;
 sourceRefs:Record<string,unknown>[];[key:string]:unknown};data:StorageRevenueData};
export type StorageRevenueSelection={contractVersion:'1.0.0'|'1.1.0';applicableFields?:['peakServicePriceCnyPerKwh'];countryCode:string;regionObjectId:string;actualRegionObjectId:string;
 projectType:'UTILITY_SCALE'|'COMMERCIAL_INDUSTRIAL';businessMonth:string;formalRevision:number;status:'AVAILABLE'|'MISSING'|'STOPPED'|'AMBIGUOUS';record:StorageRevenueRecord|null};
export interface StorageRevenueReferencePort {read(regionObjectId:string,businessMonth:string,projectType?:'UTILITY_SCALE'|'COMMERCIAL_INDUSTRIAL'):Promise<StorageRevenueSelection>}
export const storageRegion=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const storageMonth=/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/;
const decimal=/^[0-9]{1,30}(?:\.[0-9]{1,24})?$/;
const object=(value:any):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const invalid=():never=>{throw Error('STORAGE_REVENUE_REFERENCE_RESPONSE_INVALID');};
export function parseStorageRevenueReference(value:unknown,country:string,region:string,businessMonth:string,projectType:'UTILITY_SCALE'|'COMMERCIAL_INDUSTRIAL'='UTILITY_SCALE'):StorageRevenueSelection{
 const commercial=projectType==='COMMERCIAL_INDUSTRIAL';
 if(!object(value)||Object.keys(value).length!==(commercial?10:9)||value.contractVersion!==(commercial?'1.1.0':'1.0.0')||commercial&&JSON.stringify(value.applicableFields)!=='["peakServicePriceCnyPerKwh"]'||value.countryCode!==country
  ||value.regionObjectId!==region||value.actualRegionObjectId!==region||value.businessMonth!==businessMonth
  ||value.projectType!==projectType||!Number.isSafeInteger(value.formalRevision)||value.formalRevision<0
  ||!['AVAILABLE','MISSING','STOPPED','AMBIGUOUS'].includes(value.status))invalid();
 const v=value as Record<string,any>;
 if(v.status!=='AVAILABLE'){if(v.record!==null)invalid();return structuredClone(v) as StorageRevenueSelection;}
 const row=v.record;if(!object(row)||Object.keys(row).sort().join('|')!=='data|release'||!object(row.release)||!object(row.data))invalid();
 const r=row.release,d=row.data;
 if(r.categoryCode!=='STORAGE_REVENUE_REFERENCE'||r.schemaVersion!=='1.0.0'||r.scopeType!=='GLOBAL'||r.ownerOemId!==null
  ||r.status!=='PUBLISHED'||!storageRegion.test(r.releaseId)||!storageRegion.test(r.objectId)||!Number.isSafeInteger(r.version)||r.version<1)invalid();
 if(!Array.isArray(r.sourceRefs)||!r.sourceRefs.length||r.sourceRefs.some((s:any)=>!object(s)||!storageRegion.test(s.sourceId)
  ||typeof s.sourceTypeCode!=='string'||!s.sourceTypeCode||typeof s.locator!=='string'||!s.locator.trim()))invalid();
 const keys=['countryCode','regionObjectId','displayName','projectType','effectiveFromMonth','effectiveToMonthExclusive',...storageNumericFields,...storageRuleFields];
 if(Object.keys(d).sort().join('|')!==keys.sort().join('|')||d.countryCode!==country||d.regionObjectId!==region||d.projectType!=='UTILITY_SCALE'
  ||typeof d.displayName!=='string'||!d.displayName.trim()||!storageMonth.test(d.effectiveFromMonth)||d.effectiveFromMonth>businessMonth
  ||d.effectiveToMonthExclusive!==null&&(!storageMonth.test(d.effectiveToMonthExclusive)||d.effectiveToMonthExclusive<=d.effectiveFromMonth||d.effectiveToMonthExclusive<=businessMonth)
  ||r.businessEndMonth!=null&&(!storageMonth.test(r.businessEndMonth)||r.businessEndMonth<=businessMonth)
  ||r.stoppedFromMonth!=null&&(!storageMonth.test(r.stoppedFromMonth)||r.stoppedFromMonth<=businessMonth))invalid();
 for(const key of storageNumericFields){if(d[key]!==null&&(typeof d[key]!=='string'||!decimal.test(d[key])))invalid();}
 if(d.peakReferenceDurationHours!==null&&!/[1-9]/.test(d.peakReferenceDurationHours))invalid();
 const rules:Record<typeof storageRuleFields[number],readonly string[]>={frequencyPerformanceMode:['NONE','SEPARATE','INCLUDED_IN_PRICE'],
  leasedCapacityPaymentRule:['ELIGIBLE','INELIGIBLE'],peakServiceResourceRule:['DEDICATED'],frequencyServiceResourceRule:['DEDICATED'],
  peakServiceStackingRule:['ALLOWED','NOT_ALLOWED'],frequencyServiceStackingRule:['ALLOWED','NOT_ALLOWED']};
 for(const key of storageRuleFields)if(d[key]!==null&&!rules[key].includes(d[key]))invalid();
 return structuredClone(v) as StorageRevenueSelection;
}
export function mergeStorageRevenueReference(current:Partial<StorageReferenceValues>,touched:ReadonlySet<string>,selection:StorageRevenueSelection|null):StorageReferenceValues{
 const result={} as StorageReferenceValues;
 for(const key of [...storageNumericFields,...storageRuleFields])result[key]=touched.has(key)?current[key]??null:selection?.projectType==='COMMERCIAL_INDUSTRIAL'&&key!=='peakServicePriceCnyPerKwh'?null:selection?.record?.data[key]??null;
 return result;
}
