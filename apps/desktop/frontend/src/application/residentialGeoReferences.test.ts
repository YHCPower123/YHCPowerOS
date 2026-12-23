import {it,expect} from 'vitest';
import examples from '../../../../../tests/fixtures/residential/geo-reference-examples.json';
import {residentialCatalog} from './residentialTestFixtures';
import {resolveResidentialTariff,validateResidentialRecord,validateResidentialSelection} from './residentialTariff';
import {ProjectWorkflow} from './projectWorkflow';
import {decodeDraftContent} from './workingDraft';
import type {CatalogRecord} from './catalogTypes';
function setup(record:CatalogRecord=structuredClone(examples.record) as CatalogRecord){
 const catalog=residentialCatalog();catalog['retail-tou-tariffs']!.records=[record];
 const query={countryCode:'CN',priceAreaObjectId:record.data.priceAreaObjectId,month:'2025-01',schemeCode:record.data.schemeCode,voltageKv:'0.220'};
 return {catalog,query,record};
}
it.each(examples.selections)('selects precise GEO evidence at $businessMonth without rewriting the record',({businessMonth,priceAreaReference})=>{
 const {catalog,query,record}=setup();const result=resolveResidentialTariff({...query,month:businessMonth},catalog);
 expect(result.status).toBe('RESOLVED');if(result.status!=='RESOLVED')throw Error();
 expect((result.value.residential as any).priceAreaReference).toEqual(priceAreaReference);
 expect(result.value.residential!.record).toEqual(record);expect(result.value.data).toEqual(record.data);
 expect(()=>validateResidentialSelection(result.value)).not.toThrow();
});
it.each(['null','empty','gap','overlap','reversed','anchor','late-start','early-end','middle-open'])('rejects %s reference evidence without industrial fallback',kind=>{
 const {catalog,query,record}=setup();const refs=record.data.priceAreaReferences;
 if(kind==='null')record.data.priceAreaReferences=null;
 if(kind==='empty')record.data.priceAreaReferences=[];
 if(kind==='gap')refs[1].fromMonth='2025-02';
 if(kind==='overlap')refs[1].fromMonth='2024-12';
 if(kind==='reversed')refs[1].toMonthExclusive='2024-01';
 if(kind==='anchor')record.data.priceAreaReleaseId=refs[1].priceAreaReleaseId;
 if(kind==='late-start')refs[0].fromMonth='2023-02';
 if(kind==='early-end')refs[1].toMonthExclusive='2026-01';
 if(kind==='middle-open')refs[0].toMonthExclusive=null;
 expect(validateResidentialRecord(record)).toBe(false);
 expect(resolveResidentialTariff(query,catalog).status).toBe('MISSING');
});
it('keeps retained-policy evidence untrimmed and rejects months outside policy and other countries',()=>{
 const {catalog,query,record}=setup(structuredClone(examples.retainedRecord) as CatalogRecord);
 expect(validateResidentialRecord(record)).toBe(true);
 const result=resolveResidentialTariff({...query,month:'2023-12'},catalog);expect(result.status).toBe('RESOLVED');
 if(result.status==='RESOLVED')expect(result.value.residential!.record.data.priceAreaReferences).toEqual(examples.record.data.priceAreaReferences);
 for(const month of ['2022-12','2024-01','2025-01'])expect(resolveResidentialTariff({...query,month},catalog).status).toBe('MISSING');
 expect(resolveResidentialTariff({...query,month:'2023-12',countryCode:'VN'},catalog).status).toBe('MISSING');
});
it('accepts USER_FILE provenance and scalar-only historical selections while rejecting forged month evidence',()=>{
 const {catalog,query,record}=setup();record.data.provenance={kind:'USER_FILE',recordId:'uploaded-record',version:'1',fileSha256:'a'.repeat(64),fieldPaths:{price:'Sheet1!A1'}};
 let result=resolveResidentialTariff(query,catalog);if(result.status!=='RESOLVED')throw Error();
 expect(result.value.residential!.record.data.provenance).toEqual(record.data.provenance);
 const bad=structuredClone(result.value);(bad.residential as any).priceAreaReference=examples.selections[0]!.priceAreaReference;
 expect(()=>validateResidentialSelection(bad)).toThrow();delete (bad.residential as any).priceAreaReference;
 expect(()=>validateResidentialSelection(bad)).toThrow();
 delete record.data.priceAreaReferences;result=resolveResidentialTariff(query,catalog);if(result.status!=='RESOLVED')throw Error();
 delete (result.value.residential as any).priceAreaReference;expect(()=>validateResidentialSelection(result.value)).not.toThrow();
 record.data.sourceNotes='ENGINEERING TRACE';expect(validateResidentialRecord(record)).toBe(false);
});
it('saves and reopens full evidence, selected reference and exact values without refreshing a historical project',async()=>{
 const {catalog,query,record}=setup();let saved:any=null;
 const port={open:async()=>saved,save:async(projectId:string,revision:number|null,content:any)=>(saved={projectId,revision:(revision??0)+1,savedAt:'test',content:structuredClone(content)})};
 const workflow=new ProjectWorkflow(port,async()=> 'b'.repeat(64));await workflow.openDraft('p');
 await workflow.selectGeo({status:'RESOLVED',value:{packageId:catalog.packageId,objectId:'geo',releaseId:'geo',schemaVersion:'2.0.0',categoryCode:'REGION_PRICE_AREA_BINDING',scopeType:'GLOBAL',validFrom:'2023-01-01T00:00:00Z',validTo:null,sourceRefs:[],data:{priceAreaObjectId:query.priceAreaObjectId},selectionContext:{countryCode:'CN',month:query.month,sourcePriceAreaObjectId:query.priceAreaObjectId,targetPriceAreaObjectId:query.priceAreaObjectId}}});
 await workflow.selectRetail(resolveResidentialTariff(query,catalog));await workflow.saveDraft();const adopted=structuredClone((workflow.content as any).retailSelection);
 expect(adopted.residential.priceAreaReference).toEqual(examples.selections[1]!.priceAreaReference);
 expect(adopted.residential.record).toEqual(record);expect(adopted.data.seasons[0].tiers[0].allDayPrice.value).toBe('0.0000');
 catalog['retail-tou-tariffs']!.records=[];const reopened=new ProjectWorkflow(port);await reopened.openDraft('p');reopened.editProjectName('改名');await reopened.saveDraft();
 expect((decodeDraftContent(saved.content) as any).retailSelection).toEqual(adopted);
});
it('rejects an older month adoption that completes after a newer month request',async()=>{
 const {catalog,query}=setup();const finish:Array<(v:string)=>void>=[];
 const workflow=new ProjectWorkflow({open:async()=>null,save:async()=>{throw Error('unused');}},()=>new Promise(resolve=>finish.push(resolve)));await workflow.openDraft('p');
 workflow.content={schemaVersion:4,countryCode:'CN',projectName:'',objectiveText:'',geoSelection:{source:'PLATFORM',packageId:catalog.packageId,objectId:'geo',releaseId:'geo',schemaVersion:'2.0.0',categoryCode:'REGION_PRICE_AREA_BINDING',scopeType:'GLOBAL',validFrom:'2023-01-01T00:00:00Z',validTo:null,sourceRefs:[],contentHash:'b'.repeat(64),data:{priceAreaObjectId:query.priceAreaObjectId}},touSelection:null,tariffSelection:null,retailSelection:null};
 const first=workflow.selectRetail(resolveResidentialTariff({...query,month:'2024-12'},catalog));const second=workflow.selectRetail(resolveResidentialTariff(query,catalog));
 finish[1]!('b'.repeat(64));expect(await second).toBe(true);finish[0]!('b'.repeat(64));expect(await first).toBe(false);
 expect((workflow.content as any).retailSelection.residential.priceAreaReference).toEqual(examples.selections[1]!.priceAreaReference);
});

import {reactive} from 'vue';
it('validates a reactive saved selection without cloning proxy evidence',()=>{
 const {catalog,query}=setup();const result=resolveResidentialTariff(query,catalog);if(result.status!=='RESOLVED')throw Error();
 expect(()=>validateResidentialSelection(reactive(result.value))).not.toThrow();
});
