import {describe,expect,it} from 'vitest';
import {readPvProjectIntake,pvProjectQuestion,canConfirmPvProject,resolvePvTrialLocation} from './pvAssistantIntake';

describe('home PV and coupled intake uses explicit facts',()=>{
 it.each(['充电设备2台','2台充电设备','充电桩数量为2台'])('retains an explicit equipment count through intake and an address reply: %s',phrase=>{
  const first=readPvProjectIntake('每月15万度，想装光伏和储能，'+phrase+'，光伏倾角0度')!;
  expect(first.settings?.modelInputs?.CHARGING?.count).toBe(2);
  expect(first.settings?.modelInputs?.PV?.tiltDeg).toBe('0');
  expect(readPvProjectIntake('广东省东莞市',first)?.settings?.modelInputs).toEqual(first.settings?.modelInputs);
 });
 it.each(['充电设备120kW','充电设备单台功率120kW'])('does not guess an intake count from power: %s',phrase=>{
  const data=readPvProjectIntake('每月15万度，想装光伏和储能，'+phrase)!;
  expect(data.settings?.modelInputs?.CHARGING?.count).toBeUndefined();
 });
 it.each([['充电设备2.5台','2.5'],['充电设备2台或3台',''],['充电设备2台和充电设备3台',''],['充电设备两台或三台',''],['2台或3台充电设备',''],['两台或3台充电设备',''],['充电设备一千台','一千'],['一千台充电设备','一千']])('asks to correct an explicit invalid or ambiguous count, without discarding the other facts: %s',(phrase,count)=>{
  const first=readPvProjectIntake('每月15万度，广东东莞市，想装光伏和储能，'+phrase)!;
  expect(first.settings?.modelInputs?.CHARGING?.count).toBe(count);
  expect(pvProjectQuestion(first).field).toBe('CHARGING_COUNT');
  const corrected=readPvProjectIntake('充电设备数量为2台',first)!;
  expect(corrected.settings?.modelInputs?.CHARGING?.count).toBe(2);
  expect(corrected.models).toEqual(first.models);expect(corrected.energy).toEqual(first.energy);
  expect(corrected.locationText).toEqual(first.locationText);
  expect(pvProjectQuestion(corrected).field).not.toBe('CHARGING_COUNT');
 });
 it('retains explicit zero using the original nonnegative integer rule instead of a truthy default',()=>{
  const data=readPvProjectIntake('每月15万度，想装光储充，充电设备0台')!;
  expect(data.settings?.modelInputs?.CHARGING?.count).toBe(0);
  expect(pvProjectQuestion(data).field).not.toBe('CHARGING_COUNT');
 });
 it('keeps explicitly invalid or conflicting angles for correction instead of adopting a default',()=>{
  expect(readPvProjectIntake('每月15万度，广东东莞市，想装光伏，倾角181度')?.settings?.modelInputs?.PV?.tiltDeg).toBe('181');
  expect(readPvProjectIntake('每月15万度，广东东莞市，想装光伏，倾角0度，倾角20度')?.settings?.modelInputs?.PV?.tiltDeg).toBe('');
 });
 it.each(['0','12.5'])('keeps explicit installation tilt %s across missing-location answers',tilt=>{
  const first=readPvProjectIntake(`每月15万度，想装光伏，倾角${tilt}度`)!;
  expect(first.settings).toMatchObject({modelInputs:{PV:{tiltDeg:tilt}}});
  const located=readPvProjectIntake('广东东莞市',first)!;
  expect(located.settings).toMatchObject({modelInputs:{PV:{tiltDeg:tilt}}});
  expect(readPvProjectIntake('重试',located)?.settings).toEqual(located.settings);
 });
 it.each([
  ['每月15万度，广东东莞市，想装光储充',['PV','STORAGE','CHARGING']],
  ['每月15万度，广东东莞市，想装风光储充',['WIND','PV','STORAGE','CHARGING']],
 ])('keeps all explicitly requested models and the original energy: %s',(text,models)=>{
  const intake=readPvProjectIntake(text)!;
  expect(intake).toMatchObject({models,energy:{period:'MONTHLY',kwh:'150000'}});
  expect(readPvProjectIntake('重试',intake)?.models).toEqual(models);
 });
 it('does not invent PV for a charging-only request or broaden a negated or knowledge request',()=>{
  for(const text of ['想装充电桩','想装柴油发电','不要装风光储充','如何测算光储充','查看上次风光储充结果'])expect(readPvProjectIntake(text)).toBeNull();
 });
 it.each(['储能夜间充电','本项目不含充电桩'])('does not turn storage operation or excluded facilities into a charging model: %s',suffix=>{
  expect(readPvProjectIntake('每月15万度，广东东莞市，想装光伏和储能，'+suffix)?.models).toEqual(['PV','STORAGE']);
 });
 it.each(['光储充','风光储充'])('keeps known energy and location while asking to resolve contradictory charging facilities: %s',route=>{
  const first=readPvProjectIntake('每月15万度，广东东莞市，想装'+route+'，但不含充电桩')!;
  expect(first).not.toBeNull();
  expect(first.models).toEqual([]);expect(pvProjectQuestion(first).field).toBe('MODEL');
  const resolved=readPvProjectIntake('想装光伏和储能',first)!;
  expect(resolved.models).toEqual(['PV','STORAGE']);expect(resolved.energy).toEqual(first.energy);
  expect(resolved.locationText).toBe(first.locationText);
 });
 it('asks only missing location for the approved monthly example',()=>{
  const value=readPvProjectIntake('每月15万度，想装光伏');
  expect(value).toMatchObject({models:['PV'],energy:{period:'MONTHLY',kwh:'150000'}});
  expect(pvProjectQuestion(value!)).toEqual({field:'LOCATION',text:'项目在哪个省、市？'});
 });
 it('keeps monthly energy across an address-only answer and supports PV/storage',()=>{
  const first=readPvProjectIntake('每月15万度，想装光伏和储能')!;
  expect(first.models).toEqual(['PV','STORAGE']);
  expect(readPvProjectIntake('广东东莞市',first)?.energy).toEqual(first.energy);
 });
 it('keeps explicit common settings through missing-field answers, using the existing project seed parser',()=>{
  const first=readPvProjectIntake('项目名是合成验收B，广东东莞市，变压器500kVA，每月15万度，想装光伏')!;
  expect(first.settings).toMatchObject({name:'合成验收B',transformerKva:'500'});
  expect(readPvProjectIntake('项目在广东东莞市',first)?.settings).toEqual(first.settings);
 });
 it('keeps an address supplied before the energy and during a directory retry',()=>{
  const first=readPvProjectIntake('项目在广东东莞市，想装光伏')!;
  expect(first.locationText).toContain('广东东莞市');
  expect(readPvProjectIntake('每月15万度',first)?.locationText).toBe(first.locationText);
  expect(readPvProjectIntake('重试',first)?.locationText).toBe(first.locationText);
 });
 it('accepts a bare quantity only as an answer to a pending energy question',()=>{
  const first=readPvProjectIntake('想装光伏')!;
  expect(readPvProjectIntake('15万度',first)?.energy).toEqual({kwh:'150000',period:null});
  expect(readPvProjectIntake('15万度')).toBeNull();
 });
 it('never replaces a known address with the answer to the period question',()=>{
  const first=readPvProjectIntake('项目在广东东莞市，想装光伏')!;
  const energy=readPvProjectIntake('15万度',first)!;
  expect(readPvProjectIntake('典型月',energy)).toMatchObject({locationText:first.locationText,energy:{kwh:'150000',period:'MONTHLY'}});
 });
 it('keeps clear annual values, asks period when unknown, rejects unrelated models and negation',()=>{
  expect(pvProjectQuestion(readPvProjectIntake('用电15万度，想装光伏')! )?.field).toBe('PERIOD');
  for(const text of ['不要装光伏','查看上次光伏结果','想装风光储'])expect(readPvProjectIntake(text)).toBeNull();
 });
 it('requires every selected model to have an actual available chosen recommendation',()=>{
  const groups=[{model:'PV' as const,selected:'A',options:[{value:'A',label:'100kW',available:true}]}];
  expect(canConfirmPvProject(['PV'],groups,{})).toBe(true);
  expect(canConfirmPvProject(['PV','STORAGE'],groups,{})).toBe(false);
  expect(canConfirmPvProject(['PV'],groups,{PV:'missing'})).toBe(false);
 });
 it('requires adopted non-capacity models without inventing charging tiers',()=>{
  const groups=[{model:'PV' as const,selected:'A',options:[{value:'A',label:'100kW',available:true}]},{model:'STORAGE' as const,selected:'B',options:[{value:'B',label:'233kWh',available:true}]}];
  expect(canConfirmPvProject(['PV','STORAGE','CHARGING'],groups,{})).toBe(false);
  expect(canConfirmPvProject(['PV','STORAGE','CHARGING'],groups,{}, {}, ['CHARGING'])).toBe(true);
  expect(canConfirmPvProject(['WIND','PV','STORAGE','CHARGING'],groups,{}, {}, ['CHARGING'])).toBe(false);
 });
});

it('manual intake capacity still requires an available original recommendation context and positive finite syntax',()=>{
 const groups=[{model:'PV' as const,selected:'A',options:[{value:'A',label:'100kW',available:true}]}];
 expect(canConfirmPvProject(['PV'],groups,{}, {PV:'100.1'})).toBe(true);
 for(const value of ['0','-1','abc','1e4'])expect(canConfirmPvProject(['PV'],groups,{}, {PV:value})).toBe(false);
 expect(canConfirmPvProject(['PV'],[],{}, {PV:'100.1'})).toBe(false);
});

it('does not silently select a same-named county when the text explicitly provides the city',()=>{
 const regions=[{regionObjectId:'p',displayName:'广东省',level:'PROVINCE' as const,parentRegionObjectId:null},{regionObjectId:'c',displayName:'东莞市',level:'CITY' as const,parentRegionObjectId:'p'},{regionObjectId:'duplicate',displayName:'东莞市',level:'COUNTY' as const,parentRegionObjectId:'c'},{regionObjectId:'county',displayName:'合成区',level:'COUNTY' as const,parentRegionObjectId:'c'}];
 expect(resolvePvTrialLocation('项目在广东东莞市',regions)?.location).toEqual({provinceObjectId:'p',cityObjectId:'c',countyObjectId:null});
 expect(resolvePvTrialLocation('项目在广东东莞市合成区',regions)?.location).toEqual({provinceObjectId:'p',cityObjectId:'c',countyObjectId:'county'});
});
