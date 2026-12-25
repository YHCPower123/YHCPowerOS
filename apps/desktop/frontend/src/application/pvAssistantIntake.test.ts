import {readPvProjectIntake,pvAutomaticChoices} from './pvAssistantIntake';
import { describe, expect, it } from 'vitest';
import { isPvAssessmentRequest, readPvAssessmentEnergy, pvAssessmentQuestion, trialCommon } from './pvAssistantIntake';

import { assistantProjectName } from './assistantProjectName';
import type { CouplingCommon } from './couplingTypes';
import type { ProjectAiCapacityGroup } from './projectAi';

describe('standalone PV chat intake', () => {
 it('reads a stated project without asking the AI, but not a question about one', () => {
  expect(readPvProjectIntake('惠州市，年用电118万，做光伏储能项目')).toMatchObject({ models: ['PV', 'STORAGE'], energy: { period: 'ANNUAL', kwh: '1180000' }, locationText: '惠州市，年用电118万，做光伏储能项目' });
  expect(readPvProjectIntake('年用电118万度，要建一个工商业光储项目')).toMatchObject({ models: ['PV', 'STORAGE'] });
  for (const text of ['惠州市，年用电118万度，做光伏储能项目要注意什么', '年用电118万度，怎么做光伏储能项目', '年用电118万度，不做光伏', '惠州市，做光伏储能项目'])
   expect(readPvProjectIntake(text), text).toBeNull();
 });
 it('recognizes the user example and preserves the monthly assumption', () => {
  const text = '每月15万用电量的企业，能装多大光伏';
  expect(isPvAssessmentRequest(text)).toBe(true);
  expect(readPvAssessmentEnergy(text)).toEqual({ period: 'MONTHLY', kwh: '150000' });
  expect(pvAssessmentQuestion(readPvAssessmentEnergy(text))).toBe('已记下典型月用电 15 万度，测算时按各月用电权重推算全年。 项目在哪个市？我可以先做光伏初测，不用先建项目。');
 });
 it('does not guess annual or monthly or extrapolate one bill', () => {
  expect(readPvAssessmentEnergy('用电量15万度，光伏帮我算一下')).toEqual({ period: null, kwh: '150000' });
  expect(readPvAssessmentEnergy('上个月用电15万度，光伏帮我算一下')).toEqual({ period: null, kwh: '150000' });
  expect(readPvAssessmentEnergy('全年用电量 1,800 MWh，光伏帮我算一下')).toEqual({ period: 'ANNUAL', kwh: '1800000' });
  expect(readPvAssessmentEnergy('年用电 15 万度，月用电 2 万度，算光伏')).toBeNull();
  expect(readPvAssessmentEnergy('年用电 -15 万度，算光伏')).toBeNull();
 });
 it('does not start from knowledge, past-result, negated or coupled requests', () => {
  for (const text of ['光伏装多少的原理是什么','查看上次的光伏初测','先不要帮我测算光伏','帮我测算光伏和储能','算一下光储充项目的光伏']) {
   expect(isPvAssessmentRequest(text), text).toBe(false);
  }
  expect(isPvAssessmentRequest('广东东莞，年用电量180万度，帮我初测光伏')).toBe(true);
 });
});

it('reads the approved approximate monthly storage wording without asking for the same amount again',()=>{
 expect(readPvAssessmentEnergy('东莞工厂，每月约15万度，想做光储')).toEqual({period:'MONTHLY',kwh:'150000'});
 expect(readPvAssessmentEnergy('每月大约 150 MWh，想做光储')).toEqual({period:'MONTHLY',kwh:'150000'});
 expect(readPvAssessmentEnergy('上个月约15万度，想做光储')).toBeNull();
 expect(readPvAssessmentEnergy('每月约-15万度，想做光储')).toBeNull();
});


it('names the common workspace before adopting a trial; preserves explicit names and monthly/annual periods',()=>{
 const trial={countryCode:'CN',location:{provinceObjectId:'p',cityObjectId:'c',countyObjectId:null},locationLabel:'东莞市'};
 const common={} as CouplingCommon;
 expect(trialCommon(common,{...trial,energy:{period:'MONTHLY',kwh:'150000'}})).toMatchObject({
  projectName:'东莞市 · 月用电15万度',monthlyReferenceEnergyKwh:'150000',annualEnergyKwh:null,
 });
 expect(trialCommon(common,{...trial,energy:{period:'ANNUAL',kwh:'150000'}})).toMatchObject({
  projectName:'东莞市 · 年用电15万度',annualEnergyKwh:'150000',monthlyReferenceEnergyKwh:null,
 });
 expect(trialCommon(common,{...trial,settings:{name:'园区二期'},energy:{period:'ANNUAL',kwh:'150000'}}).projectName).toBe('园区二期');
});

it('uses a verified customer heading without adding meter identifiers or guessing between names',()=>{
 const input={location:'东莞市',energy:{period:'MONTHLY' as const,kwh:'150000'},fallback:'光储项目'};
 expect(assistantProjectName({...input,customers:['合成企业','合成企业 ']})).toEqual({name:'合成企业',temporary:false});
 expect(assistantProjectName({...input,customers:['企业一','企业二']})).toEqual({name:'东莞市 · 月用电15万度',temporary:true});
 expect(assistantProjectName({...input,explicit:'项目二期',customers:['合成企业']})).toEqual({name:'项目二期',temporary:false});
 expect(assistantProjectName({fallback:'光储项目'})).toEqual({name:'光储项目',temporary:true});
});

it('carries explicit roof area into the first project instead of requesting it again',()=>{
 const input=readPvProjectIntake('项目在广东东莞市，每月用电15万度，可用屋顶面积10000平方米，倾角0度，新建光储项目，按默认推荐容量输出方案。');
 expect(input?.settings?.modelInputs?.PV).toMatchObject({availableAreaM2:'10000',tiltDeg:'0'});
});

it('carries both models and the original annual energy from a normal project request',()=>{
 const s='项目在广州市，年用电量300万，做光伏配储项目';
 expect(readPvProjectIntake(s)).toMatchObject({models:['PV','STORAGE'],energy:{period:'ANNUAL',kwh:'3000000'},locationText:s});
 expect(readPvProjectIntake(s,undefined,true)?.models).toEqual(['PV','STORAGE']);
 expect(readPvProjectIntake('项目在广州市，年用电量300万，做光伏项目，不配储')?.models).toEqual(['PV']);
 expect(readPvProjectIntake('项目在广州市，年用电量300万，做光伏充电桩项目',undefined,true)).toBeNull();
});

it.each(['先不配储','暂不配置储能','储能先不做','不配储能','只做光伏'])('respects an explicit PV-only scope: %s', scope=>{
 const text='项目在广州市，年用电量300万，做光伏配储项目，'+scope;
 expect(readPvProjectIntake(text)).toMatchObject({models:['PV'],energy:{period:'ANNUAL',kwh:'3000000'}});
});

it('never treats an explicit no-project instruction as a storage adjustment',()=>{
 expect(readPvProjectIntake('不要做光伏配储项目，项目在广州市，年用电量300万')).toBeNull();
});

it('only falls back to a feasible expert area tier after area confirmation',()=>{
 const groups:ProjectAiCapacityGroup[]=[
  {model:'PV' as const,selected:'CONSUMPTION_80',availableAreaM2:'7488.29',options:[
   {value:'CONSUMPTION_80',label:'80%',available:true,requiredAreaM2:'7488.29',fitsAvailableArea:false},
   {value:'AREA',label:'可用面积',available:true,fitsAvailableArea:true},
  ]},
  {model:'STORAGE' as const,selected:'2',options:[{value:'2',label:'默认档',available:true}]},
 ];
 expect(pvAutomaticChoices(['PV','STORAGE'],groups,false)).toBeNull();
 expect(pvAutomaticChoices(['PV','STORAGE'],groups,true)).toEqual({PV:'AREA'});
 expect(pvAutomaticChoices(['PV','STORAGE'],[groups[0]!],true)).toBeNull();
 const fitting=structuredClone(groups);fitting[0]!.options[0]!.fitsAvailableArea=true;
 expect(pvAutomaticChoices(['PV','STORAGE'],fitting,true)).toEqual({});
 const none=structuredClone(groups);none[0]!.options[1]!.available=false;
 expect(pvAutomaticChoices(['PV','STORAGE'],none,true)).toBeNull();
});

it('preserves an explicitly selected feasible tier and retries if it vanishes rather than silently adopting AREA',()=>{
 const groups:ProjectAiCapacityGroup[]=[{model:'PV',selected:'DEFAULT',options:[{value:'DEFAULT',label:'默认',available:true,fitsAvailableArea:true},{value:'CHOSEN',label:'已选',available:true,fitsAvailableArea:true},{value:'AREA',label:'面积',available:true,fitsAvailableArea:true}]}];
 expect(pvAutomaticChoices(['PV'],groups,true,[],'CHOSEN')).toEqual({PV:'CHOSEN'});
 for(const options of [groups[0]!.options.filter(o=>o.value!=='CHOSEN'),groups[0]!.options.map(o=>o.value==='CHOSEN'?{...o,available:false}:o)])expect(pvAutomaticChoices(['PV'],[{...groups[0]!,options}],true,[],'CHOSEN')).toBeNull();
 expect(pvAutomaticChoices(['PV'],[{...groups[0]!,options:groups[0]!.options.map(o=>o.value==='CHOSEN'?{...o,fitsAvailableArea:false}:o)}],true,[],'CHOSEN')).toEqual({PV:'AREA'});
});

describe('first proposal respects the same capacity inputs as manual editing',()=>{
 const request=(facts:string)=>readPvProjectIntake('项目在广州市，年用电量300万，'+facts+'，做光伏配储项目');
 it.each(['光伏容量500.1234kW，储能容量1200.5678kWh','光伏装机0.5001234 MW，储能1.2005678 MWh','光伏500.1234千瓦，储能容量为1200.5678千瓦时'])('keeps exact named inputs, distinct from site consumption: %s',text=>{
   const result=request(text);
   expect(result?.settings?.modelInputs).toMatchObject({PV:{capacityKw:'500.1234'},STORAGE:{capacityKwh:'1200.5678'}});
   expect(result?.energy).toEqual({period:'ANNUAL',kwh:'3000000'});
 });
 it('keeps a single PV value, existing tilt and roof across a city reply without adding storage',()=>{
   const first=readPvProjectIntake('年用电量300万，倾角0度，可用屋顶面积10000平方米，光伏容量0.5MW，做光伏项目');
   const next=readPvProjectIntake('项目在广州市',first!);
   expect(next?.models).toEqual(['PV']);
   expect(next?.settings?.modelInputs).toEqual({PV:{capacityKw:'500',tiltDeg:'0',availableAreaM2:'10000'}});
 });
 it.each(['光伏容量500kWh','光伏容量500','光伏500kW或600kW','光伏500kW，光伏容量600kW','光伏0kW','光伏-3kW','光伏500.12345kW'])('does not default an unresolved request: %s',text=>{
   expect(request(text)).toMatchObject({capacityQuestions:['PV']});
 });
 it('keeps the other input while resolving a wrong energy dimension',()=>{
   const first=request('光伏500kW，储能容量1200kW');
   expect(first).toMatchObject({capacityQuestions:['STORAGE']});
   const corrected=readPvProjectIntake('储能容量1.2MWh',first!);
   expect(corrected?.models).toEqual(['PV','STORAGE']);
   expect(corrected?.settings?.modelInputs).toMatchObject({PV:{capacityKw:'500'},STORAGE:{capacityKwh:'1200'}});
   expect(corrected).not.toHaveProperty('capacityQuestions');
 });
 it('does not replace omitted capacity with display values or a load',()=>{
   expect(request('每年发电量1000MWh')?.settings?.modelInputs).toBeUndefined();
   expect(request('光伏500kW，光伏0.5MW')?.settings?.modelInputs).toEqual({PV:{capacityKw:'500'}});
 });
 it.each(['不要做光伏项目，光伏500kW','假如光伏容量500kW，做光伏项目','光伏装机500kW能发多少电？'])('does not authorize a project: %s',facts=>{
   expect(readPvProjectIntake('项目在广州市，年用电量300万，'+facts)).toBeNull();
 });
});
