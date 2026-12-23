import {describe,expect,it} from 'vitest';
import release from '../../../../../tests/fixtures/calculation-rules-current.json';
import {parseCapacityRules} from '../infrastructure/capacityRuleBridge';
import {withEstimatedTransformer} from './couplingProjection';
import {CouplingSession} from './couplingSession';
import type {CouplingCommon} from './couplingTypes';
import {adoptCapacityRule,changeProjectType,gridCapacityWording,installedPowerKw} from './gridCapacity';

const rule=parseCapacityRules(release,'CN')!;
const common=(patch:Partial<CouplingCommon>={}):CouplingCommon=>({...new CouplingSession('CN').common,businessMonth:'2026-02',...patch});
const adopted=(patch:Partial<CouplingCommon>={})=>adoptCapacityRule(common(patch),rule);
const size=(value:CouplingCommon,installed:string|null=null)=>withEstimatedTransformer(value,null,installed).transformerCapacityKva;

describe('grid capacity by project class',()=>{
 it('adds the 1250 and 1600 sizes to new projects and leaves saved projects as they were',()=>{
  // 400 万度 × 3.5 = 1400
  expect(size(adopted({annualEnergyKwh:'4000000'}))).toBe('1600');
  expect(size(common({annualEnergyKwh:'4000000'}))).toBe('2000');
 });
 it('extends one month by the published month weights, never by twelve, except in saved projects',()=>{
  const month={energyInputMode:'MONTHLY_ENERGY',monthlyReferenceEnergyKwh:'70000'} as const;
  // February weighs 70 of 1200, so 7 万度 stands for 120 万度.
  expect(size(adopted(month))).toBe('500');
  expect(size(common(month))).toBe('315');
  expect(size(adoptCapacityRule(common(month),{...rule,monthWeights:null}))).toBeNull();
 });
 it('gives households a supply limit that the user can replace',()=>{
  const home=changeProjectType(adopted({annualEnergyKwh:'12000'}),'RESIDENTIAL');
  expect(withEstimatedTransformer(home)).toMatchObject({transformerCapacityKva:'16',transformerSafetyRatio:'1',gridImportLimitKw:'16'});
  expect(size({...home,transformerCapacityKva:'10'})).toBe('10');
  expect(gridCapacityWording(home)).toMatchObject({name:'受电上限',unit:'kW'});
 });
 it('sizes a step-up station by installed capacity, not by electricity use',()=>{
  const station=changeProjectType(adopted({annualEnergyKwh:'12000'}),'UTILITY_SCALE');
  expect(size(station)).toBeNull();
  expect(size(station,'60000')).toBe('80000');
  expect(gridCapacityWording(station).name).toBe('升压站');
 });
 it('keeps a safety ratio that the user has set',()=>{
  expect(changeProjectType(adopted({transformerSafetyRatio:'0.8'}),'RESIDENTIAL').transformerSafetyRatio).toBe('0.8');
 });
});
it('counts storage by whole-project power and leaves an unknown unit size open',()=>{
 const inputs={PV:{capacityKw:'50000'},STORAGE:{capacityKwh:'200000',dischargePowerKw:'2500'}};
 expect(installedPowerKw(['PV'],inputs)).toBe('50000');
 expect(installedPowerKw(['PV','STORAGE'],inputs,'5000')).toBe('100000');
 expect(installedPowerKw(['PV','STORAGE'],inputs)).toBeNull();
});
it('refuses a response for another country or with a broken rule',()=>{
 expect(()=>parseCapacityRules(release,'VN')).toThrow('CALCULATION_RULE_RESPONSE_INVALID');
 expect(()=>parseCapacityRules({...release,monthWeights:['1']},'CN')).toThrow('CALCULATION_RULE_RESPONSE_INVALID');
 expect(parseCapacityRules({...release,gridCapacity:null,monthWeights:null,revision:0},'CN')).toBeNull();
});
