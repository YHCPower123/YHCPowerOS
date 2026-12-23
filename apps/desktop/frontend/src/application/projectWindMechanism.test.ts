import {expect,it} from 'vitest';
import {windMechanismQuestion,readWindMechanismAnswer} from './projectWindMechanism';
import type {CouplingParameterField} from './couplingTypes';
const input={models:['WIND','PV','STORAGE','CHARGING'] as const,enabled:true,
 references:{eligibleRatio:null,executionYears:null,mechanismPriceCnyPerKwh:'0.36'},
 fields:[{key:'eligibleRatio',label:'机制上网比例',unit:'%',kind:'ratio'},
 {key:'executionYears',label:'机制执行年限',unit:'年',kind:'integer',min:'1',max:'9999'}] as CouplingParameterField[]};
it('offers only the two missing wind fields without a suggested policy value',()=>{
 const q=windMechanismQuestion(input)!;expect(q.fields.map(f=>f.key)).toEqual(['eligibleRatio','executionYears']);
 expect(readWindMechanismAnswer(q,{eligibleRatio:'75',executionYears:'10'})).toEqual({eligibleRatio:'0.75',executionYears:10});
 expect(readWindMechanismAnswer(q,{eligibleRatio:'0',executionYears:'1'})).toEqual({eligibleRatio:'0',executionYears:1});
 expect(input.references).toEqual({eligibleRatio:null,executionYears:null,mechanismPriceCnyPerKwh:'0.36'});
});
it('does not overwrite existing values, lawful zero or incomplete unrelated prerequisites',()=>{
 for(const patch of [{enabled:false},{models:['PV']},{references:{...input.references,eligibleRatio:'0'}},
 {references:{...input.references,executionYears:12}},{references:{...input.references,mechanismPriceCnyPerKwh:null}},
 {fields:input.fields.slice(0,1)}])expect(windMechanismQuestion({...input,...patch} as typeof input)).toBeNull();
});
it('validates both answers before yielding any values and forbids other parameter keys',()=>{
 const q=windMechanismQuestion(input)!;
 for(const values of [{eligibleRatio:'101',executionYears:'10'},{eligibleRatio:'75',executionYears:'0'},
 {eligibleRatio:'75',executionYears:'1.5'},{eligibleRatio:'75',executionYears:''},
 {eligibleRatio:'75',executionYears:'10',capacityKw:'999'}])expect(()=>readWindMechanismAnswer(q,values)).toThrow();
});
