import {describe,it,expect} from 'vitest';
import {residentialRecord,residentialCatalog} from './residentialTestFixtures';
import {validateResidentialRecord,residentialSchemes,resolveResidentialTariff,residentialBrowseRecords} from './residentialTariff';
describe('residential v2 direct consumer',()=>{
 it('preserves Zhejiang three annual tiers, exact zeros/null and independent allDay',()=>{
  const record=residentialRecord();expect(validateResidentialRecord(record)).toBe(true);
  const catalog=residentialCatalog();const data=record.data;
  const result=resolveResidentialTariff({countryCode:'CN',priceAreaObjectId:data.priceAreaObjectId,month:'2023-01',schemeCode:data.schemeCode,voltageKv:'0.220'},catalog);
  expect(result.status).toBe('RESOLVED');if(result.status!=='RESOLVED')throw new Error();expect(result.value.data.seasons[0].tiers[0].allDayPrice.value).toBe('0.5380');expect(result.value.data.seasons[0].tiers[0].prices.FLAT).toEqual({status:'NOT_APPLICABLE',value:null});expect(result.value.residential?.record).toEqual(record);expect(result.value.residential?.formalRevision).toBe(7);
 });
 it('selects all five VN policy month segments without industrial or nearest-month fallback',()=>{
  const c=residentialCatalog('VN');const d=c['retail-tou-tariffs']!.records[0]!.data;
  for(const [month,index] of [['2023-01',0],['2023-05',1],['2023-11',2],['2024-10',3],['2025-05',4]] as const){const r=resolveResidentialTariff({countryCode:'VN',priceAreaObjectId:d.priceAreaObjectId,month,schemeCode:d.schemeCode,voltageKv:'0.4'},c);expect(r.status).toBe('RESOLVED');if(r.status==='RESOLVED')expect(r.value.releaseId).toBe(c['retail-tou-tariffs']!.records[index]!.release.releaseId);}
  expect(resolveResidentialTariff({countryCode:'VN',priceAreaObjectId:d.priceAreaObjectId,month:'2022-12',schemeCode:d.schemeCode,voltageKv:'0.4'},c).status).toBe('MISSING');
 });
 it('requires an explicit scheme and rejects >=1kV, wrong country and wrong area',()=>{
  const c=residentialCatalog();const d=residentialRecord().data;const q={countryCode:'CN',priceAreaObjectId:d.priceAreaObjectId,month:'2024-01',schemeCode:d.schemeCode,voltageKv:'0.22'};
  for(const voltageKv of ['1','1.000','20','-0.1','NaN'])expect(resolveResidentialTariff({...q,voltageKv},c).status).toBe('UNRESOLVED');
  expect(resolveResidentialTariff({...q,schemeCode:''},c).status).toBe('UNRESOLVED');expect(resolveResidentialTariff({...q,countryCode:'VN'},c).status).not.toBe('RESOLVED');expect(resolveResidentialTariff({...q,priceAreaObjectId:'other'},c).status).toBe('MISSING');
  const second=residentialRecord();second.data.schemeCode='SECOND';second.data.displayName='第二方案';c['retail-tou-tariffs']!.records.push(second);expect(residentialSchemes(q,c)).toHaveLength(2);
 });
 it('rejects schema and semantic corruption without normalizing facts',()=>{
  for(const change of [(r:any)=>r.data.seasons[0].tiers[0].prices.FLAT.value='0',(r:any)=>r.data.seasons[0].tiers[0].allDayPrice.value=0,(r:any)=>r.data.currency='VND',(r:any)=>r.data.effectiveFromMonth='2022-01',(r:any)=>r.data.seasons[0].tiers[1].lowerExclusiveKwh='1',(r:any)=>r.data.cycle={kind:'METERING_YEAR',anchorMonthDay:'02-30',boundaryDescription:'未知边界'}]){const r=residentialRecord();change(r);expect(validateResidentialRecord(r)).toBe(false);}
  const r=residentialRecord();r.data.seasons[0].tiers[0].allDayPrice.value='0.0000';expect(validateResidentialRecord(r)).toBe(true);expect(r.data.seasons[0].tiers[0].allDayPrice.value).toBe('0.0000');
 });
});

import {ProjectWorkflow} from './projectWorkflow';
import {decodeDraftContent} from './workingDraft';
it('adopts full residential record, keeps override separate and reopens old exact project after catalog correction',async()=>{
 let saved:any=null;const port={open:async()=>saved,save:async(projectId:string,revision:number|null,content:any)=>(saved={projectId,revision:(revision??0)+1,savedAt:'test',content:structuredClone(content)})};
 const c=residentialCatalog(),d=residentialRecord().data;
 const resolution=resolveResidentialTariff({countryCode:'CN',priceAreaObjectId:d.priceAreaObjectId,month:'2024-01',schemeCode:d.schemeCode,voltageKv:'0.22'},c);
 const workflow=new ProjectWorkflow(port,async()=> 'b'.repeat(64));await workflow.openDraft('p');
 await expect(workflow.selectRetail(resolution)).rejects.toThrow('CATALOG_RETAIL_COUNTRY_OR_AREA_MISMATCH');
 await workflow.selectGeo({status:'RESOLVED',value:{packageId:c.packageId,objectId:'geo',releaseId:'geo-release',schemaVersion:'3.0.0',categoryCode:'REGION_PRICE_AREA_BINDING',scopeType:'GLOBAL',validFrom:'2023-01-01T00:00:00Z',validTo:null,sourceRefs:[],data:{priceAreaObjectId:d.priceAreaObjectId},selectionContext:{countryCode:'CN',month:'2024-01',sourcePriceAreaObjectId:d.priceAreaObjectId,targetPriceAreaObjectId:d.priceAreaObjectId}}});
 expect(await workflow.selectRetail(resolution)).toBe(true);
 const baseline=structuredClone(workflow.content);
 workflow.editResidentialOverrides({selectionReleaseId:resolution.status==='RESOLVED'?resolution.value.releaseId:'',fields:[{path:'seasons/0/tiers/0/allDayPrice',value:{status:'KNOWN',value:'0.0000'},reason:'本项目约定'}]});
 await workflow.saveDraft();expect((workflow.content as any).retailSelection).toEqual((baseline as any).retailSelection);expect((decodeDraftContent(saved.content) as any).residentialOverrides.fields[0].value.value).toBe('0.0000');
 c['retail-tou-tariffs']!.records[0]!.data.seasons[0].tiers[0].allDayPrice.value='99';const reopened=new ProjectWorkflow(port);await reopened.openDraft('p');expect((reopened.content as any).retailSelection.data.seasons[0].tiers[0].allDayPrice.value).toBe('0.5380');reopened.editProjectName('改名');await reopened.saveDraft();expect(saved.content.retailSelection).toEqual((baseline as any).retailSelection);
});

import {UnassignedDraftWorkflow} from './unassignedDraftWorkflow';
import {validateResidentialOverrides,validateResidentialSelection} from './residentialTariff';
it('rejects nonresident metadata, mismatched overrides and cross-scope package reads',()=>{
 const c=residentialCatalog(),d=residentialRecord().data,q={countryCode:'CN',priceAreaObjectId:d.priceAreaObjectId,month:'2024-01',schemeCode:d.schemeCode,voltageKv:'0.22'};
 const r=resolveResidentialTariff(q,c);if(r.status!=='RESOLVED')throw new Error();
 const copy=structuredClone(r.value);copy.residential!.record.release.version=2;expect(()=>validateResidentialSelection(copy)).not.toThrow(); // Installed-record equality is additionally checked by Native.
 copy.selectionContext!.targetPriceAreaObjectId='elsewhere';expect(()=>validateResidentialSelection(copy)).toThrow();
 for(const fields of [[{path:'seasons/0/tiers/0/allDayPrice',value:{status:'KNOWN',value:0},reason:''}],[{path:'seasons/0/tiers/0/allDayPrice',value:{status:'UNKNOWN',value:'0'},reason:''}],[{path:'seasons/0/tiers/9/allDayPrice',value:{status:'KNOWN',value:'0'},reason:''}]])expect(()=>validateResidentialOverrides({selectionReleaseId:r.value.releaseId,fields} as any,r.value)).toThrow();
 expect(()=>validateResidentialOverrides({selectionReleaseId:'old',fields:[]},r.value)).toThrow();
 c.contentScope!.scopeType='OEM';expect(resolveResidentialTariff(q,c).status).toBe('MISSING');c.contentScope!.scopeType='GLOBAL';c.contentScope!.featureCodes=['GEO_GRID'];expect(resolveResidentialTariff(q,c).status).toBe('MISSING');
});
it('scratch workflow rejects stale asynchronous residential adoption after country change and clears overrides on change',async()=>{
 const c=residentialCatalog(),d=residentialRecord().data;
 let release:((v:string)=>void)|undefined;
 const workflow=new UnassignedDraftWorkflow({openActive:async()=>null,save:async(_r,content)=>({scratchId:'s',revision:1,savedAt:'test',content})},()=>new Promise(resolve=>{release=resolve;}));
 workflow.content={schemaVersion:4,countryCode:'CN',projectName:'',objectiveText:'',geoSelection:{source:'PLATFORM',packageId:c.packageId,objectId:'geo',releaseId:'geo',schemaVersion:'3.0.0',categoryCode:'REGION_PRICE_AREA_BINDING',scopeType:'GLOBAL',validFrom:'2023-01-01T00:00:00Z',validTo:null,sourceRefs:[],contentHash:'b'.repeat(64),data:{priceAreaObjectId:d.priceAreaObjectId}},touSelection:null,tariffSelection:null,retailSelection:null};
 const r=resolveResidentialTariff({countryCode:'CN',priceAreaObjectId:d.priceAreaObjectId,month:'2024-01',schemeCode:d.schemeCode,voltageKv:'0.22'},c);
 const pending=workflow.selectRetail(r);workflow.editCountry('VN');release!('b'.repeat(64));expect(await pending).toBe(false);expect((workflow.content as any).retailSelection).toBeNull();expect((workflow.content as any).residentialOverrides).toBeUndefined();
});
it.each(['project','scratch'])('invalidates pending resident adoption in %s on credential exit without editing draft values',async(kind)=>{
 const c=residentialCatalog(),d=residentialRecord().data;let finish!: (hash:string)=>void;
 const workflow=kind==='project'?new ProjectWorkflow({open:async()=>null,save:async()=>{throw new Error('unused');}},()=>new Promise(resolve=>{finish=resolve;})):new UnassignedDraftWorkflow({openActive:async()=>null,save:async()=>{throw new Error('unused');}},()=>new Promise(resolve=>{finish=resolve;}));
 if(workflow instanceof ProjectWorkflow)await workflow.openDraft('p');
 workflow.content={schemaVersion:4,countryCode:'CN',projectName:'保存项目',objectiveText:'',geoSelection:{source:'PLATFORM',packageId:c.packageId,objectId:'geo',releaseId:'geo',schemaVersion:'3.0.0',categoryCode:'REGION_PRICE_AREA_BINDING',scopeType:'GLOBAL',validFrom:'2023-01-01T00:00:00Z',validTo:null,sourceRefs:[],contentHash:'b'.repeat(64),data:{priceAreaObjectId:d.priceAreaObjectId}},touSelection:null,tariffSelection:null,retailSelection:null};
 const before=JSON.stringify(workflow.content);const pending=workflow.selectRetail(resolveResidentialTariff({countryCode:'CN',priceAreaObjectId:d.priceAreaObjectId,month:'2024-01',schemeCode:d.schemeCode,voltageKv:'0.22'},c));workflow.invalidateCatalogSelections();finish('b'.repeat(64));
 expect(await pending).toBe(false);expect(JSON.stringify(workflow.content)).toBe(before);
});


it('browses exact resident groups under one entry without collapsing seasons or historical segments',()=>{
 const c=residentialCatalog(),first=c['retail-tou-tariffs']!.records[0]!;
 const second=structuredClone(first);second.release.releaseId='00000000-0000-4000-8000-000000009999';second.release.objectId='00000000-0000-4000-8000-000000009998';second.data.schemeCode='SYNTHETIC_TOU';second.data.seasons[0].tiers[0].allDayPrice.value='0.123456789';
 c['retail-tou-tariffs']!.records.push(second);const before=JSON.stringify(c);
 const q={countryCode:'CN',priceAreaObjectId:first.data.priceAreaObjectId,month:'2024-01'};
 expect(residentialBrowseRecords(q,c)).toEqual([first,second]);expect(JSON.stringify(c)).toBe(before);
 expect(residentialBrowseRecords({...q,priceAreaObjectId:'other'},c)).toEqual([]);
 expect(residentialBrowseRecords({...q,countryCode:'VN'},c)).toEqual([]);
 // Browsing aggregates records; project selection still needs a precise scheme.
 expect(resolveResidentialTariff({...q,schemeCode:'',voltageKv:'0.22'},c).status).toBe('UNRESOLVED');
 const vn=residentialCatalog('VN');const area=vn['retail-tou-tariffs']!.records[0]!.data.priceAreaObjectId;
 expect(residentialBrowseRecords({countryCode:'VN',priceAreaObjectId:area,month:'2025-05'},vn)).toEqual([vn['retail-tou-tariffs']!.records[4]!]);
});

 it('matches groups by explicit GEO ancestry and excludes an exact subgroup without changing prices',()=>{
  const c=residentialCatalog(),first=c['retail-tou-tariffs']!.records[0]!;
  const second=structuredClone(first);second.release.objectId='00000000-0000-4000-8000-000000009998';second.release.releaseId='00000000-0000-4000-8000-000000009999';second.data.schemeCode='OTHER_GROUP';c['retail-tou-tariffs']!.records.push(second);
  c['geo-grid'].records=[{release:{categoryCode:'ADMIN_REGION',objectId:'p',releaseId:'p-r'},data:{parentRegionReleaseId:null}},{release:{categoryCode:'ADMIN_REGION',objectId:'a',releaseId:'a-r'},data:{parentRegionReleaseId:'p-r'}},{release:{categoryCode:'ADMIN_REGION',objectId:'b',releaseId:'b-r'},data:{parentRegionReleaseId:'p-r'}},{release:{categoryCode:'ADMIN_REGION',objectId:'excluded',releaseId:'e-r'},data:{parentRegionReleaseId:'a-r'}}] as any;
  c['geo-grid'].residentialGroupBindings=[{countryCode:'CN',objectId:first.release.objectId,regionObjectIds:['a'],excludedRegionObjectIds:['excluded'],qualification:''},{countryCode:'CN',objectId:second.release.objectId,regionObjectIds:['b'],excludedRegionObjectIds:[],qualification:''}];
  const q={countryCode:'CN',priceAreaObjectId:first.data.priceAreaObjectId,month:'2024-01'};const before=JSON.stringify(c);
  expect(residentialBrowseRecords({...q,regionObjectId:'a'},c)).toEqual([first]);
  expect(residentialBrowseRecords({...q,regionObjectId:'b'},c)).toEqual([second]);
  expect(residentialBrowseRecords({...q,regionObjectId:'p'},c)).toEqual([first,second]);
  expect(residentialBrowseRecords({...q,regionObjectId:'excluded'},c)).toEqual([]);
  expect(resolveResidentialTariff({...q,regionObjectId:'a',schemeCode:'OTHER_GROUP',voltageKv:'0.22'},c).status).toBe('MISSING');
  expect(JSON.stringify(c)).toBe(before);
 });

import {residentialForRegion,residentialMonths} from './residentialTariff';
it('gives a city its own price, every other place the shared one, and a province its capital\'s',()=>{
 const ownId='00000000-0000-4000-8000-000000009998',ownRelease='00000000-0000-4000-8000-000000009999',c=residentialCatalog() as any,shared=c['retail-tou-tariffs'].records[0],own=structuredClone(shared);
 own.release.objectId=ownId;own.release.releaseId=ownRelease;own.data.schemeCode='HOME_0000000000';own.data.displayName='乙市';c['retail-tou-tariffs'].records=[shared,own];
 const release=(categoryCode:string,objectId:string)=>({categoryCode,objectId,releaseId:`${objectId}-r`,scopeType:'GLOBAL',ownerOemId:null,status:'PUBLISHED',validFrom:'2023-01-01T00:00:00Z',validTo:null});
 const region=(objectId:string,level:string,parent:string|null)=>({release:release('ADMIN_REGION',objectId),data:{level,regionCode:objectId,parentRegionReleaseId:parent}}),area=shared.data.priceAreaObjectId;
 c['geo-grid'].records=[{release:release('PRICE_AREA',area),data:{}},{release:release('REGION_PRICE_AREA_BINDING','bind'),data:{regionObjectId:'p',regionReleaseId:'p-r',priceAreaObjectId:area,priceAreaReleaseId:`${area}-r`,coverageType:'PROVINCE_DEFAULT'}},
  region('CN','COUNTRY',null),region('p','PROVINCE','CN-r'),region('a','CITY','p-r'),region('b','CITY','p-r'),region('b1','COUNTY','b-r')];
 c['geo-grid'].residentialGroupBindings=[{countryCode:'CN',objectId:ownId,regionObjectIds:['b'],excludedRegionObjectIds:[],qualification:''}];
 const q={countryCode:'CN',priceAreaObjectId:shared.data.priceAreaObjectId,month:'2024-01'},at=(regionObjectId:string)=>residentialForRegion({...q,regionObjectId},c);
 const used=(regionObjectId:string)=>{const r=resolveResidentialTariff({...q,regionObjectId,voltageKv:'0.22'},c);return r.status==='RESOLVED'?r.value.releaseId:r.reason;};
 expect(['a','b','b1','p'].map(id=>at(id).current?.release.objectId)).toEqual([shared.release.objectId,ownId,ownId,shared.release.objectId]);
 expect(at('p').others).toEqual([own]);
 expect(used('b1')).toBe(ownRelease);
 c.regionSeats={p:'b1'};
 expect(at('p')).toEqual({current:own,others:[shared]});
 expect(used('p')).toBe(ownRelease);
});
it('writes months the way people say them',()=>{
 expect([[1,2,3,11,12],[5,6,7,8,9,10],[6,10],[1,2,3,4,5,6,7,8,9,10,11,12]].map(residentialMonths)).toEqual(['11–3 月','5–10 月','6、10 月','全年']);
});
