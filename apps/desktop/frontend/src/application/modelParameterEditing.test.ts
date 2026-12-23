import {expect,it} from 'vitest';
import {coupledEconomicFields,economicGet} from './modelEconomicDefaults';
import {editorEconomicFields,editorEconomicWritable,editorEconomicLabel,editorEconomicUnit,editorEconomicValue,editModelEconomicInput,editCommonFinanceInput} from './modelParameterEditing';
const field=(key:string)=>coupledEconomicFields.find(f=>f.group+'.'+f.key===key)!;
it('shares model applicability and refuses hidden unrelated income fields',()=>{
 const pv=editorEconomicFields({model:'PV',projectType:'COMMERCIAL_INDUSTRIAL',profile:{income:{settlementMode:'SELF_INVESTMENT'}}});
 expect(pv.some(f=>f.key==='electricityChargeCnyPerKwh'||f.key==='dieselSaleCnyPerKwh'||f.key==='fuelPriceCnyPerL')).toBe(false);
 const storage=editorEconomicFields({model:'STORAGE',projectType:'COMMERCIAL_INDUSTRIAL',profile:{income:{storageCooperationMode:'EMC'}}});
 expect(storage.some(f=>f.key==='emcOwnerRatio')).toBe(true);
 expect(storage.some(f=>f.key==='fixedPriceCnyPerKwh')).toBe(false);
});
it('uses the expert monthly charging rent label, unit and conversion, preserving unrelated values',()=>{
 const f=field('expense.rentCnyPerM2Year'),profile={expense:{rentCnyPerM2Year:'120',rentAreaM2:'100'},income:{serviceFeeCnyPerKwh:'0.5'}};
 expect(editorEconomicLabel('CHARGING',f)).toBe('场站月租金');expect(editorEconomicUnit('CHARGING',f)).toBe('元/平方米·月');
 expect(editorEconomicValue('CHARGING',f,profile)).toBe('10');
 const updated=editModelEconomicInput('CHARGING','COMMERCIAL_INDUSTRIAL',profile,f,'12');
 expect(economicGet(updated,'expense.rentCnyPerM2Year')).toBe('144');
 expect(economicGet(updated,'expense.rentAreaM2')).toBe('100');expect(updated.income).toEqual(profile.income);
});
it('sets the same project tax override used by the expert tax editor',()=>{
 const f=coupledEconomicFields.find(f=>f.group==='taxParameters'&&f.key.startsWith('tiers.')&&f.kind==='ratio')!;
 const updated=editModelEconomicInput('PV','COMMERCIAL_INDUSTRIAL',{},f,'5');
 expect(economicGet(updated,'taxParameters.projectTierOverride')).toBe(true);
 expect(economicGet(updated,'taxParameters.'+f.key)).toBe('0.05');
});
it('keeps common finance values in the original flat-key shape',()=>{
 const values={'investment.grossCny':'100','expense.insuranceRatio':'0.01'};
 const updated=editCommonFinanceInput(values,'investment.grossCny','200');
 expect(updated).toEqual({'investment.grossCny':'200','expense.insuranceRatio':'0.01'});
 expect(values['investment.grossCny']).toBe('100');
});
it('does not expose a dormant contract price or share under another cooperation mode',()=>{
 const price=field('income.fixedPriceCnyPerKwh'),share=field('income.emcOwnerRatio');
 for(const model of ['PV','WIND'] as const){
  const ctx={model,projectType:'COMMERCIAL_INDUSTRIAL' as const,profile:{income:{settlementMode:'SELF_INVESTMENT',fixedPriceCnyPerKwh:'0.8',emcOwnerRatio:'0.7'}}};
  expect(editorEconomicWritable(ctx,price)).toBe(false);expect(editorEconomicWritable(ctx,share)).toBe(false);
  expect(editorEconomicWritable({...ctx,profile:{income:{settlementMode:'FIXED_PRICE'}}},price)).toBe(true);
  expect(editorEconomicWritable({...ctx,profile:{income:{settlementMode:'EMC'}}},share)).toBe(true);
 }
});
