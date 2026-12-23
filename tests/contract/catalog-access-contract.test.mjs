import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
test('catalog access boundary validates every shared synthetic request and decision',()=>{
  const ajv=new Ajv2020({allErrors:true,strict:true});addFormats(ajv);
  ajv.addSchema(read('../../contracts/common/primitives/v1/schema.json'));
  ajv.addSchema(read('../../contracts/identity/v1/schema.json'));
  const validate=ajv.compile(read('../../contracts/catalog/access/v1/schema.json'));
  const fixture=read('../fixtures/catalog-access-behavior.json');
  assert.equal(fixture.dataClass,'SYNTHETIC');
  for(const example of fixture.cases){
    assert.equal(validate(example.input),true,example.caseId+JSON.stringify(validate.errors));
    assert.equal(validate(example.expected.decision),true,example.caseId+JSON.stringify(validate.errors));
  }
  const invalid=structuredClone(fixture.cases[0].input);
  invalid.request.scope={scopeType:'GLOBAL',ownerOemId:'00000000-0000-4000-8000-000000000003'};
  assert.equal(validate(invalid),false);
});


test('captured synthetic Desktop delivery retains schema, exact value and chunk hash',()=>{
  const evidence=read('../fixtures/catalog-current-behavior.json').stage2DeliveryEvidence;
  assert.equal(evidence.dataClass,'SYNTHETIC');
  assert.equal(evidence.response.status,'RESOLVED');
  assert.equal(evidence.response.record.data.rates[0].energyPrice,'0.765432109876543219');
  assert.deepEqual(evidence.proxyChunk.records[0].data,evidence.response.record.data);
  const ajv=new Ajv2020({allErrors:true,strict:false});addFormats(ajv);
  const validate=ajv.compile(read('../../contracts/catalog/data-distribution/v3/schema.json'));
  for(const value of [evidence.manifest,evidence.proxyChunk])assert.equal(validate(value),true,JSON.stringify(validate.errors));
  const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const bytes=Buffer.from(JSON.stringify(canonical(evidence.proxyChunk))+'\n');
  const entry=evidence.manifest.chunks.find(c=>c.catalogType==='proxy-tariffs');
  assert.equal(bytes.length,entry.byteLength);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);
});
