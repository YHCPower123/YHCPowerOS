import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const schema=load('../../contracts/catalog/data-distribution/business-1/schema.json');
const ajv=new Ajv({strict:false});addFormats(ajv);
const validate=ajv.compile(schema);
const sort=value=>Array.isArray(value)?value.map(sort):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,sort(value[k])])):value;
const bytes=value=>Buffer.from(JSON.stringify(sort(value))+'\n');
const hash=value=>createHash('sha256').update(bytes(value)).digest('hex');
for(const country of ['cn','vn'])test(`business-1 ${country} SYNTHETIC package validates exact identity and bytes`,()=>{
 const example=load(`../../contracts/catalog/data-distribution/business-1/examples/${country}.json`);
 const m=example.manifest;assert.ok(validate(m),JSON.stringify(validate.errors));
 const identity=Object.fromEntries(['projection','contractVersion','formalRevision','scopeType','coverage','chunks','contentScope'].map(k=>[k,m[k]]));
 assert.equal(hash(identity),m.packageId);
 for(const c of m.chunks){const chunk=example.chunks[c.chunkId];assert.ok(validate(chunk),JSON.stringify(validate.errors));assert.equal(hash(chunk),c.sha256);assert.equal(bytes(chunk).length,c.byteLength);}
 const record=example.chunks['retail-tou-tariffs.json'].records[0];
 assert.equal(record.data.countryCode,country.toUpperCase());
 assert.equal(record.data.seasons[0].tiers[0].allDayPrice.value,'0.0000');
 const mutated=structuredClone(example.chunks['retail-tou-tariffs.json']);mutated.records[0].data.provenance={};
 assert.equal(validate(mutated),false);
 mutated.records[0].data=record.data;mutated.records[0].release.sourceRefs[0].locator='private://engineering';
 assert.equal(validate(mutated),false);
});
test('business-1 response preserves explicit absence and rejects engineering outer fields',()=>{
 const valid=ajv.compile({$ref:schema.$id+'#/$defs/consumerResponse'});
 const id='00000000-0000-4000-8000-000000000001';
 const value={projection:'business-1',countryCode:'CN',priceAreaObjectId:id,sourcePriceAreaObjectId:id,year:2026,months:Array.from({length:12},(_,i)=>({projection:'business-1',simulationMonth:`2026-${String(i+1).padStart(2,'0')}`,status:'STOPPED',matchType:null,sourceIssues:[],releaseId:null,effectiveMonth:null,validFrom:null,periods:[]}))};
 assert.ok(valid(value),JSON.stringify(valid.errors));
 value.months[0].publishedAt='2026-01-01T00:00:00Z';assert.equal(valid(value),false);
});
