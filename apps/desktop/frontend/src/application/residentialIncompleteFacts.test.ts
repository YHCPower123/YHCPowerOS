import {it,expect} from 'vitest';
import {incompleteResidentialRecord,residentialCatalog} from './residentialTestFixtures';
import {validateResidentialRecord,resolveResidentialTariff} from './residentialTariff';
import {ProjectWorkflow} from './projectWorkflow';
import {decodeDraftContent} from './workingDraft';
it.each([0,1])('accepts exact incomplete fixture %i without changing unknown, unbounded or cycle facts',index=>{
 const record=incompleteResidentialRecord(index),before=structuredClone(record);expect(validateResidentialRecord(record)).toBe(true);
 const c=residentialCatalog();c['retail-tou-tariffs']!.records=[record];
 const q={countryCode:'CN',priceAreaObjectId:record.data.priceAreaObjectId,month:'2025-05',schemeCode:record.data.schemeCode,voltageKv:'0.22'};
 const result=resolveResidentialTariff(q,c);expect(result.status).toBe('RESOLVED');if(result.status==='RESOLVED')expect(result.value.residential!.record).toEqual(before);
 expect(record).toEqual(before);expect(resolveResidentialTariff({...q,month:'2025-04'},c).status).toBe('MISSING');expect(resolveResidentialTariff({...q,countryCode:'VN'},c).status).toBe('MISSING');
});
it.each([
 {bounds:[['0','100'],['UNKNOWN','UNKNOWN'],['200',null]],valid:true},
 {bounds:[['0','100'],['UNKNOWN','UNKNOWN'],['99',null]],valid:false},
 {bounds:[['0','100'],['UNKNOWN','UNKNOWN'],['100',null]],valid:false},
 {bounds:[['0','100'],['100','UNKNOWN'],['UNKNOWN',null]],valid:true},
 {bounds:[['0','UNKNOWN'],['UNKNOWN','0']],valid:false},
 {bounds:[['UNKNOWN','100'],['50','UNKNOWN']],valid:false},
 {bounds:[['UNKNOWN',null],['UNKNOWN','UNKNOWN']],valid:false},
 {bounds:[['UNKNOWN','UNKNOWN'],['UNKNOWN','UNKNOWN'],['UNKNOWN','UNKNOWN']],valid:true},
 {bounds:[['0.0000','0.000000000000000001'],['0.000000000000000001',null]],valid:true},
])('validates only known ordered endpoints: $bounds',({bounds,valid})=>{
 const r=incompleteResidentialRecord();const base=r.data.seasons[0].tiers[0];r.data.seasons[0].tiers=bounds.map(([lowerExclusiveKwh,upperInclusiveKwh])=>({...structuredClone(base),lowerExclusiveKwh,upperInclusiveKwh}));
 expect(validateResidentialRecord(r)).toBe(valid);
});
it.each([null,0,'', 'unknown'])('rejects invalid lower endpoint %s',value=>{const r=incompleteResidentialRecord();r.data.seasons[0].tiers[0].lowerExclusiveKwh=value;expect(validateResidentialRecord(r)).toBe(false);});
it.each([0,1])('saves and reopens incomplete fixture %i as exact historical project facts',async index=>{
 const record=incompleteResidentialRecord(index),c=residentialCatalog();c['retail-tou-tariffs']!.records=[record];const area=record.data.priceAreaObjectId;
 let saved:any=null;const port={open:async()=>saved,save:async(projectId:string,revision:number|null,content:any)=>(saved={projectId,revision:(revision??0)+1,savedAt:'test',content:structuredClone(content)})};
 const workflow=new ProjectWorkflow(port,async()=> 'b'.repeat(64));await workflow.openDraft('p');
 await workflow.selectGeo({status:'RESOLVED',value:{packageId:c.packageId,objectId:'geo',releaseId:'geo',schemaVersion:'2.0.0',categoryCode:'REGION_PRICE_AREA_BINDING',scopeType:'GLOBAL',validFrom:'2025-05-01T00:00:00Z',validTo:null,sourceRefs:[],data:{priceAreaObjectId:area},selectionContext:{countryCode:'CN',month:'2025-05',sourcePriceAreaObjectId:area,targetPriceAreaObjectId:area}}});
 expect(await workflow.selectRetail(resolveResidentialTariff({countryCode:'CN',priceAreaObjectId:area,month:'2025-05',schemeCode:record.data.schemeCode,voltageKv:'0.22'},c))).toBe(true);
 await workflow.saveDraft();const adopted=structuredClone((workflow.content as any).retailSelection);c['retail-tou-tariffs']!.records=[];
 const reopened=new ProjectWorkflow(port);await reopened.openDraft('p');reopened.editProjectName('只改名称');await reopened.saveDraft();
 expect((decodeDraftContent(saved.content) as any).retailSelection).toEqual(adopted);expect(adopted.residential.record).toEqual(record);
});
