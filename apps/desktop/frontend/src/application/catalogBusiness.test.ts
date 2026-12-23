import {it,expect} from 'vitest';
import cn from '../../../../../contracts/catalog/data-distribution/business-1/examples/cn.json';
import vn from '../../../../../contracts/catalog/data-distribution/business-1/examples/vn.json';
import {validateBusinessChunk,validateBusinessSelection} from './catalogBusiness';
import {validateResidentialRecord,resolveResidentialTariff} from './residentialTariff';
import {snapshot,sha256Data} from './projectWorkflow';
import {decodeDraftContent} from './workingDraft';
import {resolveGeo} from './catalogResolver';
import type {VerifiedLocalCatalog} from './catalogTypes';

for(const example of [cn,vn])it(`reads business ${example.manifest.contentScope.countryCode} and preserves new selections`,async()=>{
 const c={packageId:example.manifest.packageId,formalRevision:example.manifest.formalRevision,projection:'business-1',contentScope:example.manifest.contentScope,...Object.fromEntries(Object.entries(example.chunks).map(([k,v])=>[k.replace('.json',''),structuredClone(v)]))} as unknown as VerifiedLocalCatalog;
 for(const value of Object.values(example.chunks))expect(validateBusinessChunk(value)).toBe(true);
 const r=c['retail-tou-tariffs']!.records[0]!;expect(validateResidentialRecord(r)).toBe(true);
 const resolved=resolveResidentialTariff({countryCode:r.data.countryCode,priceAreaObjectId:r.data.priceAreaObjectId,month:r.data.effectiveFromMonth,schemeCode:r.data.schemeCode,voltageKv:'0.22'},c);
 expect(resolved.status).toBe('RESOLVED');if(resolved.status!=='RESOLVED')throw Error('missing');
 const selected=snapshot(resolved.value,await sha256Data(resolved.value.data));
 expect(selected.business?.record).toEqual(r);expect(selected.business?.formalRevision).toBe(c.formalRevision);
 expect(validateBusinessSelection(selected)).toBe(true);
 const draft={schemaVersion:4,countryCode:r.data.countryCode,objectiveText:'',projectName:'new',geoSelection:null,touSelection:null,tariffSelection:null,retailSelection:selected};
 expect(decodeDraftContent(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
 const bad=structuredClone(selected);bad.business!.record.release.sourceRefs[0]!.locator='secret';expect(validateBusinessSelection(bad)).toBe(false);
});
it('requires explicit projection and rejects engineering additions without stripping them',()=>{
 const c:any=structuredClone(cn.chunks['retail-tou-tariffs.json']);delete c.projection;expect(validateBusinessChunk(c)).toBe(false);
 c.projection='business-1';c.records[0].data.provenance={kind:'SYNTHETIC'};expect(validateBusinessChunk(c)).toBe(false);
});
it('applies selection exclusions before GEO selection without deleting package records',()=>{
 const c:any={packageId:cn.manifest.packageId,formalRevision:cn.manifest.formalRevision,projection:'business-1',contentScope:cn.manifest.contentScope,...Object.fromEntries(Object.entries(cn.chunks).map(([k,v])=>[k.replace('.json',''),structuredClone(v)]))};
 const binding=c['geo-grid'].records.find((r:any)=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING');
 // Examples may have no GEO: exercise actual resolver against a minimal v1-compatible candidate pair.
 const r=binding??{release:{objectId:'binding',releaseId:'selected',categoryCode:'REGION_PRICE_AREA_BINDING',schemaVersion:'2.0.0',scopeType:'GLOBAL',status:'PUBLISHED',businessMonth:'2020-01',validFrom:'2020-01-01T00:00:00Z',validTo:null,sourceRefs:[]},data:{regionObjectId:'region',priceAreaObjectId:'area',coverageType:'PROVINCE_DEFAULT'}};
 c['geo-grid']={contractVersion:'1.0.0',records:[r,structuredClone(r)],selectionExclusions:[{releaseId:'excluded',reason:'REPLACED_GEO_BINDING'}]};c['geo-grid'].records[1].release.releaseId='excluded';
 expect(resolveGeo({countryCode:'CN',regionObjectId:r.data.regionObjectId,month:'2026-01'},c).status).toBe('RESOLVED');expect(c['geo-grid'].records).toHaveLength(2);
});

it('synthetic business price fixture validates without engineering fields and preserves indexed results',async()=>{
 const {projectionBusinessCatalog}=await import('./priceLibraryProjectionFixtures');
 const {projectPriceLibrary,createPriceLibraryProjector}=await import('./priceLibraryProjection');
 const c=projectionBusinessCatalog();for(const key of ['geo-grid','tou-plans','proxy-tariffs','retail-tou-tariffs'] as const)expect(validateBusinessChunk(c[key])).toBe(true);
 const q={countryCode:'CN',regionObjectId:'00000000-0000-4000-8000-000000000004',year:2026,month:null};
 const result=createPriceLibraryProjector(c)(q);expect(result).toEqual(projectPriceLibrary(c,q));expect(result.tariff.length).toBeGreaterThan(0);
});
