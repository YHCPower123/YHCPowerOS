import {expect,it} from 'vitest';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {assembleCouplingWorkspace} from './couplingAdapters';
import {CouplingWorkflow} from './couplingWorkflow';
import {confidenceKeyMetrics} from './couplingProjection';
import type {CoupledRequest} from './couplingTypes';
import {roundedInverterQuantity} from './couplingSizing';
import {adoptFinancialRule,materializeFinancialProfile,parseFinancialCurrent} from './financialCapability';
import {couplingSelectedProduct} from './couplingCatalog';
import {prepareCouplingPvCapacity} from './couplingPvCapacity';
import {readCouplingResourceDisplay} from './couplingResourceDisplay';
import {restoreProjectInput} from './projectCouplingContract';
import {createScenePreviewPort} from '../infrastructure/scenePreviewBridge';
import type {WeatherMonth} from './weatherResourceWorkflow';

const root=process.env.YHC_PV_PARITY_ROOT;
const hengyang=process.env.YHC_PV_HENGYANG_REPLAY;
const cases=[{name:'Guangzhou',fixture:root?join(root,'guangzhou-replay-private.json'):null,missingHours:0},
 ...(hengyang?[{name:'Hengyang',fixture:hengyang,missingHours:1}]:[])];
it.runIf(!!root).each(cases)('compares the $name load, weather and products through the installed PV runtime',async({name,fixture:fixturePath,missingHours})=>{
 const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
 const fixture=read(fixturePath!);
 const seed=process.env.YHC_PV_PARITY_SEED!,app=process.env.YHC_PV_PARITY_APP!;
 const input=restoreProjectInput(fixture,name+' replay','CN'),adopted=fixture.adopted;
 const region=input.common.cityObjectId!,catalog=adopted.catalog;
 const methods=read(join(seed,'additions.json')).plugins.CN.sceneMethods.rows[0].record;
 const installed=read(join(root!,'weather-manifest.json'));
 const baseline=read(join(root!,'local-accepted-weather-distribution.json'));
 const old=read(join(seed,'weather/manifest.json'));
 const one=async(manifest:any,runtime:string,capture=false)=>{
  const metadata=manifest.baseResources.find((v:any)=>v.regionObjectId===region);
  const bytes=readFileSync(join(seed,'weather/annual',metadata.artifactSha256+'.json.gz'));
  const annual=JSON.parse(gunzipSync(bytes).toString('utf8'));
  const ref={regionObjectId:region,countryCode:'CN',sourceYear:2024,resourceVersion:metadata.resourceVersion,artifactSha256:metadata.artifactSha256};
  const weather={distribution:async()=>manifest,async month(country:string,id:string,year:number,version:string,month:number,field:string):Promise<WeatherMonth>{
   expect([country,id,year,version]).toEqual(['CN',region,2024,ref.resourceVersion]);
   const start=(Date.UTC(2024,month-1,1)-Date.UTC(2024,0,1))/3600000,end=(Date.UTC(2024,month,1)-Date.UTC(2024,0,1))/3600000;
   const values=annual.values[field].slice(start,end),coverage=annual.coverage[field].flatMap(([count,...v]:number[])=>Array(count!).fill(v)).slice(start,end);
   return {year,month,field,unit:annual.units[field],values,coverage,resource:metadata,reference:ref,cached:true,
    summary:{validHours:values.filter((v:unknown)=>v!==null).length,expectedHours:values.length,min:null,max:null},annualSummary:metadata.summary[field]};
  }};
  const professional=createScenePreviewPort(async (_command,args)=>{
   const request=(args as {request:unknown}).request;
   if(capture&&name==='Guangzhou')writeFileSync(join(root!,'guangzhou-native-pv-request.json'),JSON.stringify(request));
   const result=spawnSync(join(runtime,'resources/load-runtime/python.exe'),['-B','-I','-S','-X','utf8','-m','yhc_load.yhc_pv'],{input:JSON.stringify(request),encoding:'utf8',maxBuffer:16*1024*1024,timeout:60000});
   if(result.status!==0)throw Error('PV_RUNTIME_REPLAY_FAILED: '+result.stderr);
   return JSON.parse(result.stdout);
  });
  const sources:import('./couplingCatalog').CouplingPreparedSources={...adopted.sources,weatherReference:ref,readers:{weather,methods:{read:async()=>methods},professional}};
  const tiers=await prepareCouplingPvCapacity(input,catalog,sources,{...adopted.preparation.modelInputs.PV,...input.modelInputs.PV});
  const display=await readCouplingResourceDisplay(input,catalog,sources);
  const selected=tiers?.selected;
  if(!selected)throw Error('PV_TIER_NOT_SELECTED');
  expect(tiers?.missingRadiationHours).toBe(missingHours);
  expect(sources.pvCapacityPlan?.missingRadiationHours??0).toBe(missingHours);
  const values={...input.modelInputs.PV,capacityKw:selected.installedCapacityKw,capacityTier:selected.kind,tiltDeg:display.tiltDeg};
  const inverter=couplingSelectedProduct(sources,'PV',values,'inverterId','PV_INVERTER')?.draft.parameters;
  const inverterQuantity=roundedInverterQuantity(selected.installedCapacityKw,inverter?.kind==='PV_INVERTER'?inverter.ratedPowerKw:null);
  const financial=adoptFinancialRule(await parseFinancialCurrent(read(join(seed,'additions.json')).plugins.CN.financial,'CN'),'1'.repeat(64));
  const draft={...input,modelInputs:{...input.modelInputs,PV:{...values,inverterQuantity}},
   economicProfiles:Object.fromEntries(Object.entries(input.economicProfiles).map(([key,value])=>[key,materializeFinancialProfile(value!,financial)]))};
  const prepared={...adopted.preparation,inputIssues:[]};
  const built=await assembleCouplingWorkspace(draft,prepared,catalog,{...sources,restored:true});
  const boundPhysical=new Map<string,CoupledRequest>();
  const workflow=new CouplingWorkflow({async current(){throw Error('UNEXPECTED_CATALOG_READ');},async history(){throw Error('UNEXPECTED_HISTORY_READ');},async cancel(){},
   async calculate<T>(operation:string,requestId:string,payload:Record<string,unknown>):Promise<T>{
    const bound=structuredClone(payload);
    for(const model of Array.isArray(bound.models)?bound.models:[]){
     if(model.modelCode!=='PV')continue;
     const canonical=manifest.baseMetadataCanonicalJson[region];
     model.input.radiation.metadataCanonicalJson=canonical;
     if(model.input.projection.geometryReference)model.input.projection.geometryReference.metadataCanonicalJson=canonical;
    }
    if(operation==='COUPLED_FORMAL_FIRST_YEAR_V1')boundPhysical.set(requestId,bound as unknown as CoupledRequest);
    const envelope={operation,protocolVersion:1,requestId,payload:bound};
    const result=spawnSync(join(runtime,'resources/load-runtime/python.exe'),['-B','-I','-S','-X','utf8','-m','yhc_load.yhc_pv_formal'],{input:JSON.stringify(envelope),encoding:'utf8',maxBuffer:16*1024*1024,timeout:60000});
    if(!result.stdout)throw Error(operation+' '+(result.error?.message??result.stderr));
    const response=JSON.parse(result.stdout);if(!response.ok)throw Error(operation+' '+response.errorCode);
    return response.result as T;
   }});
  const run=await workflow.run(built.request,built.adoptions,{...built.financeOptions,financial,evaluation:{operatingYears:draft.evaluation.operatingYears!,discountRate:draft.evaluation.discountRate!}});
  if(!run)throw Error('COUPLED_RUN_INCOMPLETE '+JSON.stringify(workflow.failure));
  if(name==='Hengyang'){
   expect(run.confidence?.confidenceRatio.status).toBe('COMPLETE');
   const baseline=run.baselines.PV!.physical;
   expect(confidenceKeyMetrics(baseline,boundPhysical.get(baseline.runId)).confidenceRatio.status).toBe('COMPLETE');
   expect(run.confidence?.pvIndependentConfidenceRatio).toEqual(confidenceKeyMetrics(baseline,boundPhysical.get(baseline.runId)).confidenceRatio);
   const request=structuredClone(boundPhysical.get(run.actual.runId)!);
   const pv=request.models.find(model=>model.modelCode==='PV');
   if(pv?.modelCode!=='PV'||!pv.input.projection?.confidenceClassification)throw Error('MISSING_TEST_CLASSIFICATION');
   pv.input.projection.confidenceClassification.minuteCounts[744]=[0,0,0,0,0];
   expect(confidenceKeyMetrics(run.actual,request).confidenceRatio.status).toBe('NOT_CALCULATED');
  }
  return {tiers,display,inverterQuantity,confidence:run.confidence?{...run.confidence,physicalIdentity:undefined}:null,firstYear:run.actual.models.map(model=>({modelCode:model.modelCode,summary:model.annualSummary[0]})),metrics:run.finance.views.find(v=>v.scopeCode==='COMBINED')?.metrics};
 };
 if(name==='Guangzhou'&&old.baseResources.find((row:{regionObjectId:string})=>row.regionObjectId===region)?.pvReferenceTilt==null){
  await expect(one(old,app)).rejects.toThrow('REFERENCE_TILT_REQUIRED');
 }
 const accepted=await one(baseline,process.env.YHC_PV_PARITY_LOCAL!);
 const portable=await one(installed,app,true);
 expect(portable).toEqual(accepted);
 expect(portable.tiers?.options).toHaveLength(7);
 expect(portable.tiers?.selected?.installedCapacityKw).toBeTruthy();
 expect(portable.display.tiltDeg).toBe(name==='Guangzhou'?'20.85':'18.85');
 if(name==='Hengyang'){
  expect(portable.tiers?.selected?.installedCapacityKw).toBe('3697.2');
  expect(portable.inverterQuantity).toBe(37);
 }
 process.stdout.write(JSON.stringify({tier:portable.tiers?.selected?.kind,capacityKw:portable.tiers?.selected?.installedCapacityKw,tiltDeg:portable.display.tiltDeg,referenceHours:portable.display.referenceHours,inverterQuantity:portable.inverterQuantity,confidence:portable.confidence,firstYear:portable.firstYear,metrics:portable.metrics})+'\n');
},300000);
