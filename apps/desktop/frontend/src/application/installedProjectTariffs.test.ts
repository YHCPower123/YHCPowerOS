import {expect,it,vi} from 'vitest';
import {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import {readBillTouPlan} from './couplingBillPeriods';
import {CatalogDistributionClient} from '../infrastructure/catalogDistributionClient';
import type {CatalogContentScope} from './catalogTypes';
import {projectionBusinessCatalog} from './priceLibraryProjectionFixtures';
import {createInstalledProjectTariffPort} from './installedProjectTariffs';

it('prepares the project time-of-use and agency references from the installed generation with an empty query cache',async()=>{
 const local=projectionBusinessCatalog();
 const scope:CatalogContentScope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','TOU_PERIOD','RETAIL_TOU_TARIFF']};
 const identity={packageId:local.packageId,formalRevision:local.formalRevision,contentScope:scope,projection:'business-1' as const,queryYears:[2025,2026]};
 const first=local['proxy-tariffs'].records[0]!,area=first.data.priceAreaObjectId;
 const provinceObjectId=local['geo-grid'].records.find(row=>row.data.level==='PROVINCE')!.release.objectId;
 const readSelection=vi.fn(async(type,_,selection)=>({kind:'INSTALLED_SELECTION' as const,...identity,selection,content:local[type as 'geo-grid']}));
 const client=new CatalogDistributionClient({activeIdentity:async()=>identity,syncGlobal:async()=>identity,readActive:async()=>null,readSelection},'business-1');
 await client.openInstalledPackage(scope);
 const fallback={read:vi.fn(async()=>{throw Error('CATALOG_LOCAL_DATA_REQUIRED');})};
 const port=createInstalledProjectTariffPort(client,async()=>({...local,contentScope:scope}),fallback);
 const workflow=new CatalogQueryWorkflow(port);
 const navigation=await workflow.navigation(scope,'2026-01');
 expect(navigation.response.status).toBe('RESOLVED');
 expect(navigation.response.regions.some(row=>row.regionObjectId===provinceObjectId)).toBe(true);
 expect(navigation.packageId).toBe(local.packageId);
 const empty=await workflow.navigation(scope,'1900-01');
 expect(empty.response).toMatchObject({status:'MISSING',regions:[]});
 const plan=await readBillTouPlan(workflow,scope,{countryCode:'CN',businessMonth:'2026-01',provinceObjectId,cityObjectId:null,countyObjectId:null});
 expect(plan.source?.periods.length).toBeGreaterThan(0);
 const dimensions={priceComponent:first.data.priceComponent,taxIncluded:first.data.taxIncluded};
 const latest=await workflow.latestTariffs(scope,{catalogType:'proxy-tariffs',priceAreaObjectId:area,latestValidMonth:true,dimensions});
 expect(latest.response.simulationMonth).toBe('2026-01');
 expect(latest.response.items.map(row=>row.record?.release.releaseId)).toContain(first.release.releaseId);
 const gap=await workflow.query(scope,{catalogType:'proxy-tariffs',priceAreaObjectId:area,month:'2026-02',dimensions});
 expect(gap.response).toMatchObject({status:'MISSING',record:null});
 await expect(workflow.query({...scope,ownerOemId:'other-oem',scopeType:'OEM'},{catalogType:'proxy-tariffs',priceAreaObjectId:area,month:'2026-01',dimensions})).rejects.toThrow('CATALOG_CONTENT_SCOPE_MISMATCH');
 expect(fallback.read).not.toHaveBeenCalled();
 expect(readSelection.mock.calls.every(([, ,selection])=>selection.months.length<=12)).toBe(true);
});

it('does not hide an installed navigation read failure behind a remote or empty result',async()=>{
 const local=projectionBusinessCatalog();
 const scope:CatalogContentScope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','TOU_PERIOD','RETAIL_TOU_TARIFF']};
 const identity={packageId:local.packageId,formalRevision:local.formalRevision,contentScope:scope,projection:'business-1' as const};
 const fallback={read:vi.fn(),readNavigation:vi.fn()};
 const readSelection=vi.fn(async()=>{throw Error('CATALOG_CHUNK_CHECKSUM_MISMATCH');});
 const client=new CatalogDistributionClient({activeIdentity:async()=>identity,syncGlobal:async()=>identity,readActive:async()=>null,readSelection},'business-1');
 await client.openInstalledPackage(scope);
 const workflow=new CatalogQueryWorkflow(createInstalledProjectTariffPort(client,async()=>({...local,contentScope:scope}),fallback));
 await expect(workflow.navigation(scope,'2026-01')).rejects.toThrow('CATALOG_CHUNK_CHECKSUM_MISMATCH');
 expect(fallback.readNavigation).not.toHaveBeenCalled();
});

it('does not treat a failed first GEO read of an installed generation as no installation',async()=>{
 const local=projectionBusinessCatalog();
 const scope:CatalogContentScope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','TOU_PERIOD','RETAIL_TOU_TARIFF']};
 const identity={packageId:local.packageId,formalRevision:local.formalRevision,contentScope:scope,projection:'business-1' as const};
 const fallback={read:vi.fn(),readNavigation:vi.fn()};
 const client=new CatalogDistributionClient({activeIdentity:async()=>identity,syncGlobal:async()=>identity,readActive:async()=>null},'business-1');
 await client.openInstalledPackage(scope);
 const port=createInstalledProjectTariffPort(client,async()=>null,fallback);
 await expect(port.readNavigation!(scope,'2026-01')).rejects.toThrow('CATALOG_INSTALLED_GEO_UNAVAILABLE');
 expect(fallback.readNavigation).not.toHaveBeenCalled();
});

it('keeps and resolves two published capacity bands through the same installed selector',async()=>{
 const local=projectionBusinessCatalog();
 const scope:CatalogContentScope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','PROXY_TARIFF','TOU_PERIOD','RETAIL_TOU_TARIFF']};
 const first=structuredClone(local['proxy-tariffs'].records[0]!);first.data.capacityBand='315 kVA';
 const second=structuredClone(first);second.data.capacityBand='630 kVA';second.release.releaseId='00000000-0000-4000-8000-000000000092';second.release.objectId='00000000-0000-4000-8000-000000000093';
 local['proxy-tariffs'].records=[first,second];
 const identity={packageId:local.packageId,formalRevision:local.formalRevision,contentScope:scope,projection:'business-1' as const};
 const client=new CatalogDistributionClient({activeIdentity:async()=>identity,syncGlobal:async()=>identity,readActive:async()=>null,readSelection:async(type,_,selection)=>({kind:'INSTALLED_SELECTION',...identity,selection,content:local[type]})},'business-1');
 await client.openInstalledPackage(scope);
 const workflow=new CatalogQueryWorkflow(createInstalledProjectTariffPort(client,async()=>({...local,contentScope:scope}),{read:vi.fn()}));
 const query={catalogType:'proxy-tariffs' as const,priceAreaObjectId:first.data.priceAreaObjectId,month:'2026-01',dimensions:{}};
 const rows=await workflow.collection(scope,query);
 expect(rows.response.items).toHaveLength(2);expect(rows.response.items.every(row=>row.status==='RESOLVED')).toBe(true);
 const selected=await workflow.query(scope,{...query,dimensions:{capacityBand:'630 kVA'}});
 expect(selected.response.record?.release.releaseId).toBe(second.release.releaseId);
});


it.runIf(Boolean(process.env.YHC_PARITY_TARIFF_SEED))('reads the published Guangzhou tariff references across the August 2026 area change',async()=>{
 const {readFileSync}=await import('node:fs'),{join}=await import('node:path');
 const {readCouplingTariffReference}=await import('./couplingTariffReference');
 const {futureScenePeriod,readChargingTariffPrices}=await import('./scenePreviewWorkflow');
 const root=process.env.YHC_PARITY_TARIFF_SEED!;
 const read=(name:string)=>JSON.parse(readFileSync(join(root,name+'.json'),'utf8'));
 const manifest=read('manifest'),scope:CatalogContentScope=manifest.contentScope;
 const geo=read('geo-grid'),tou=read('tou-plans'),tariffs=read('proxy-tariffs'),retail=read('retail-tou-tariffs');
 const chunks={'geo-grid':geo,'tou-plans':tou,'proxy-tariffs':tariffs,'retail-tou-tariffs':retail};
 const identity={packageId:manifest.packageId,formalRevision:manifest.formalRevision,contentScope:scope,projection:'business-1' as const,queryYears:[2023,2024,2025,2026]};
 const client=new CatalogDistributionClient({activeIdentity:async()=>identity,syncGlobal:async()=>identity,readActive:async()=>null,async readSelection(type,_,selection){
  const areas=new Set(selection.priceAreaObjectIds);
  if(type==='tou-plans')for(const mapping of tou.sourceMappings)if(areas.has(mapping.targetPriceAreaObjectId))areas.add(mapping.sourcePriceAreaObjectId);
  const source=chunks[type];
  const records=source.records.filter((row:any)=>type==='geo-grid'||areas.has(row.data.priceAreaObjectId)&&(type==='tou-plans'||selection.months.includes(row.data.billingPeriod)));
  return {kind:'INSTALLED_SELECTION',...identity,selection,content:{...source,records,
   ...(type==='tou-plans'?{sourceMappings:tou.sourceMappings.filter((m:any)=>selection.priceAreaObjectIds.includes(m.targetPriceAreaObjectId))}:{})}};
 }},'business-1');
 await client.openInstalledPackage(scope);
 const fallback={read:vi.fn(async()=>{throw Error('CATALOG_LOCAL_DATA_REQUIRED');})};
 const workflow=new CatalogQueryWorkflow(createInstalledProjectTariffPort(client,async()=>({...identity,'geo-grid':geo}),fallback));
 const provinceObjectId=geo.records.find((row:any)=>row.data.regionCode==='CN_P_44').release.objectId;
 const cityObjectId=geo.records.find((row:any)=>row.data.regionCode==='CN_C_4401').release.objectId;
 const location={provinceObjectId,cityObjectId,countyObjectId:null};
 const context={countryCode:'CN',businessMonth:'2026-11',...location};
 const plan=await readBillTouPlan(workflow,scope,context);
  const mapped=tou.sourceMappings.find((row:any)=>row.targetPriceAreaObjectId==='c444e4d5-e9b1-516b-b908-72795c14df75');
 const published=tou.records.find((row:any)=>row.data.priceAreaObjectId===mapped.sourcePriceAreaObjectId&&row.release.businessMonth<='2026-11'&&row.release.businessEndMonth===null);
 expect(plan.source?.releaseId).toBe(published.release.releaseId);
 expect(plan.source?.periods).toEqual(published.data.periods);
 const resolveMonth=async(month:string)=>(await workflow.geo(scope,{priceAreaObjectId:'',month,dimensions:{catalogType:'tou-plans',provinceObjectId,cityObjectId}})).response.priceAreaObjectId!;
 expect(await resolveMonth('2026-07')).not.toBe(await resolveMonth('2026-08'));
 const area=await resolveMonth(context.businessMonth),priceFields={priceComponent:'TOTAL_RETAIL_TOU',taxIncluded:true};
 const latest=await workflow.latestTariffs(scope,{catalogType:'proxy-tariffs',priceAreaObjectId:area,latestValidMonth:true,dimensions:priceFields});
 expect(latest.response.simulationMonth).toBe('2026-09');
 const classification=latest.response.items.find(row=>row.status==='RESOLVED'&&row.record?.data.agencyPurchasePriceCnyPerKwh!=null);
 expect(classification).toBeDefined();
 const dimensions=Object.fromEntries(Object.entries(classification!.dimensions!).filter((entry):entry is [string,string|boolean]=>entry[1]!==null));
 const reference=await readCouplingTariffReference(context,workflow,scope,dimensions);
 expect(reference.asOfBusinessMonth).toBe('2026-10');
 const prices=await readChargingTariffPrices(workflow,futureScenePeriod(reference.asOfBusinessMonth),{scope,...location,dimensions},reference,true);
 expect(prices.priceCnyPerKwh).toHaveLength(8760);
 expect(prices.facts?.['2026-09']?.agencyPurchasePriceCnyPerKwh).toBe(classification!.record!.data.agencyPurchasePriceCnyPerKwh);
 expect(prices.selection.releaseIds['2026-09']?.tariffReleaseId).toBe(classification!.record!.release.releaseId);
 const {answerPlatformTariff}=await import('./platformTariffQuestion');
 const reply=await answerPlatformTariff('广州市2026年9月工商业用电常规代理购电两部制1-10(20)千伏含税到户分时电价',undefined,workflow,scope);
 expect(reply?.text).toContain('0.5058');
 expect(reply?.text).toContain('1.22156875');
 expect(reply?.text).toContain('0.29446875');
 expect(reply?.card).toMatchObject({month:'2026-09',city:'广州市',dimensions:{billingMode:'两部制',voltageLevel:'1-10(20)千伏'}});
 expect(reply?.card?.releaseId).toBe(tariffs.records.find((row:any)=>row.data.priceAreaObjectId===area&&row.data.billingPeriod==='2026-09'&&row.data.billingMode==='两部制'&&row.data.voltageLevel==='1-10(20)千伏').release.releaseId);
 const schedule=await answerPlatformTariff('广州市2026年9月分时时段',undefined,workflow,scope);
 expect(schedule?.text).toContain('分时时段');expect(schedule?.text).toMatch(/\d\d:\d\d–\d\d:\d\d/u);
 const missing=await answerPlatformTariff('广州市2027年1月代理购电价',undefined,workflow,scope);
 expect(missing?.text).toContain('暂无适用的代理购电价');expect(missing?.text).not.toContain('读取失败');
 expect(fallback.read).not.toHaveBeenCalled();
}, 20000);
