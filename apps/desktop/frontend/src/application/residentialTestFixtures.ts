// Test-only adapter of the shared, read-only review records. Never production data.
import samples from '../../../../../tests/fixtures/residential/review-samples.json';
import type {CatalogRecord, VerifiedLocalCatalog} from './catalogTypes';
export function residentialRecord(index=0):CatalogRecord {
 const data:any=structuredClone(samples.records[index]);delete data.sourceNotes;
 return {release:{contractVersion:'1.0.0',createdAt:'2026-10-03T00:00:00Z',createdBy:'30000000-0000-4000-8000-000000000002',publishedBy:'30000000-0000-4000-8000-000000000002',objectId:`10000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,releaseId:`20000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,categoryCode:'RETAIL_TOU_TARIFF',schemaVersion:'2.0.0',version:1,scopeType:'GLOBAL',ownerOemId:null,status:'PUBLISHED',validFrom:`${data.effectiveFromMonth}-01T00:00:00Z`,validTo:data.effectiveToMonthExclusive?`${data.effectiveToMonthExclusive}-01T00:00:00Z`:null,businessMonth:data.effectiveFromMonth,businessEndMonth:data.effectiveToMonthExclusive,stoppedFromMonth:null,publishedAt:'2026-10-03T00:00:00Z',sourceRefs:[{sourceId:'30000000-0000-4000-8000-000000000001',sourceTypeCode:'OFFICIAL',locator:'SYNTHETIC test mapping'}]},data};
}
export function residentialCatalog(country='CN'):VerifiedLocalCatalog {
 const records=samples.records.map((_,i)=>residentialRecord(i)).filter(r=>r.data.countryCode===country);
 const chunk=(catalogType:any)=>({contractVersion:'3.0.0',formalRevision:7,catalogType,records:[]});
 return {packageId:'a'.repeat(64),formalRevision:7,contentScope:{countryCode:country,scopeType:'GLOBAL',ownerOemId:null,featureCodes:['RETAIL_TOU_TARIFF']},'geo-grid':chunk('geo-grid'),'tou-plans':chunk('tou-plans'),'proxy-tariffs':chunk('proxy-tariffs'),'retail-tou-tariffs':{...chunk('retail-tou-tariffs'),records}};
}

import incomplete from '../../../../../tests/fixtures/residential/incomplete-facts-examples.json';
export function incompleteResidentialRecord(index=0):CatalogRecord {
 const record=residentialRecord();const data:any=structuredClone(incomplete.examples[index]!.data);delete data.sourceNotes;
 record.data=data;Object.assign(record.release,{businessMonth:data.effectiveFromMonth,businessEndMonth:data.effectiveToMonthExclusive,validFrom:`${data.effectiveFromMonth}-01T00:00:00Z`,validTo:data.effectiveToMonthExclusive?`${data.effectiveToMonthExclusive}-01T00:00:00Z`:null});return record;
}
