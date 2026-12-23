import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
const path=new URL('../../contracts/retail-tou-tariff/v2/schema.json',import.meta.url);
const samples=JSON.parse(readFileSync(new URL('../fixtures/residential/review-samples.json',import.meta.url)));
function validator(){assert.ok(existsSync(path),'residential v2 schema missing');const ajv=new Ajv2020({strict:false});addFormats(ajv);return ajv.compile(JSON.parse(readFileSync(path)));}
test('incomplete collected bounds and inapplicable cycle survive API and package schemas',()=>{
 const r=record(structuredClone(samples.records[0]));r.data.cycle={kind:'NOT_APPLICABLE'};
 for(const t of r.data.seasons[0].tiers){t.lowerExclusiveKwh='UNKNOWN';t.upperInclusiveKwh='UNKNOWN';}
 const resident=validator();assert.equal(resident(r),true,JSON.stringify(resident.errors));
 const distribution=JSON.parse(readFileSync(new URL('../../contracts/catalog/data-distribution/v3/schema.json',import.meta.url)));
 const ajv=new Ajv2020({strict:false});addFormats(ajv);const packaged=ajv.compile({$defs:distribution.$defs,$ref:'#/$defs/residentialRecord'});
 r.release.status='PUBLISHED';delete r.data.sourceNotes;assert.equal(packaged(r),true,JSON.stringify(packaged.errors));
 r.data.seasons[0].tiers[0].lowerExclusiveKwh=null;assert.equal(resident(r),false);assert.equal(packaged(r),false);
});
function record(data){return {release:{contractVersion:'1.0.0',categoryCode:'RETAIL_TOU_TARIFF',objectId:'00000000-0000-4000-8000-000000000001',releaseId:'00000000-0000-4000-8000-000000000002',version:1,scopeType:'GLOBAL',ownerOemId:null,status:'DRAFT',businessMonth:data.effectiveFromMonth,businessEndMonth:data.effectiveToMonthExclusive,validFrom:data.effectiveFromMonth+'-01T00:00:00Z',validTo:data.effectiveToMonthExclusive?data.effectiveToMonthExclusive+'-01T00:00:00Z':null,sourceRefs:[{sourceId:'00000000-0000-4000-8000-000000000003',sourceTypeCode:'SOURCE_REVIEW',locator:'library:review-only'}],createdAt:'2026-10-03T00:00:00Z',createdBy:'00000000-0000-4000-8000-000000000004',publishedAt:null,publishedBy:null,schemaVersion:'2.0.0'},data};}
test('six review samples and 33 tier rows validate losslessly',()=>{const validate=validator();for(const data of samples.records){const input=record(data);assert.equal(validate(input),true,JSON.stringify(validate.errors));assert.deepEqual(input.data,data);}});
test('zero is a known decimal string and unknown or NA cannot carry a value',()=>{const validate=validator();const r=record(structuredClone(samples.records[0]));const price=r.data.seasons[0].tiers[0].allDayPrice;price.value='0.0000';assert.equal(validate(r),true);price.value=0;assert.equal(validate(r),false);price.status='UNKNOWN';price.value='0';assert.equal(validate(r),false);price.value=null;assert.equal(validate(r),true);delete r.data.seasons[0].tiers[0].prices.FLAT;assert.equal(validate(r),false);});
test('residential schema rejects industrial format and catalog user overrides',()=>{const validate=validator();const r=record(structuredClone(samples.records[0]));r.data.voltageBand='GE_1_KV';assert.equal(validate(r),false);r.data.voltageBand='LT_1_KV';r.data.projectOverrides={};assert.equal(validate(r),false);});
test('user workbook provenance is exact in the resident and distribution contracts',()=>{
 const r=record(structuredClone(samples.records[0]));r.data.provenance={kind:'USER_FILE',recordId:'SYNTHETIC contract case',version:'1',fileSha256:'a'.repeat(64),fieldPaths:{'/seasons/0/tiers/0/allDayPrice':'居民电价!K3'}};
 const resident=validator();assert.equal(resident(r),true,JSON.stringify(resident.errors));
 const distribution=JSON.parse(readFileSync(new URL('../../contracts/catalog/data-distribution/v3/schema.json',import.meta.url)));
 const ajv=new Ajv2020({strict:false});addFormats(ajv);const packaged=ajv.compile({$defs:distribution.$defs,$ref:'#/$defs/residentialRecord'});
 r.release.status='PUBLISHED';delete r.data.sourceNotes;assert.equal(packaged(r),true,JSON.stringify(packaged.errors));
 r.data.provenance.fileSha256='invalid';assert.equal(resident(r),false);assert.equal(packaged(r),false);
});
test('optional reference evidence preserves exact records for consumer selection and retained history',()=>{
 const examples=JSON.parse(readFileSync(new URL('../fixtures/residential/geo-reference-examples.json',import.meta.url)));
 assert.equal(examples.kind,'SYNTHETIC');const resident=validator();
 const distribution=JSON.parse(readFileSync(new URL('../../contracts/catalog/data-distribution/v3/schema.json',import.meta.url)));
 const ajv=new Ajv2020({strict:false});addFormats(ajv);const packaged=ajv.compile({$defs:distribution.$defs,$ref:'#/$defs/residentialRecord'});
 for(const value of [examples.record,examples.retainedRecord]){assert.equal(resident(value),true,JSON.stringify(resident.errors));assert.equal(packaged(value),true,JSON.stringify(packaged.errors));}
 assert.deepEqual(examples.record.data.priceAreaReferences,examples.retainedRecord.data.priceAreaReferences);
 for(const {businessMonth,priceAreaReference} of examples.selections){assert.deepEqual(priceAreaReference,examples.record.data.priceAreaReferences.find(r=>r.fromMonth<=businessMonth&&(r.toMonthExclusive===null||businessMonth<r.toMonthExclusive)));}
 const invalid=structuredClone(examples.record);invalid.data.priceAreaReferences=[];assert.equal(resident(invalid),false);assert.equal(packaged(invalid),false);
 invalid.data.priceAreaReferences=null;assert.equal(resident(invalid),false);assert.equal(packaged(invalid),false);
});
