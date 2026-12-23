import type {CouplingParameterField,ModelCode} from './couplingTypes';
import {parameterInput} from './projectParameterEdit';

export interface WindMechanismQuestion {signature:string;fields:CouplingParameterField[]}
export interface WindMechanismAnswer {eligibleRatio:string;executionYears:number}
export function windMechanismQuestion(input:{models:readonly ModelCode[];enabled:unknown;
 references:Record<string,unknown>|undefined;fields:readonly CouplingParameterField[]}):WindMechanismQuestion|null {
 const refs=input.references,missing=(value:unknown)=>value===null||value===undefined||value==='';
 if(!input.models.includes('WIND')||input.enabled!==true||!refs||!missing(refs.eligibleRatio)||
   !missing(refs.executionYears)||missing(refs.mechanismPriceCnyPerKwh))return null;
 const ratio=input.fields.find(f=>f.key==='eligibleRatio'&&f.kind==='ratio');
 const years=input.fields.find(f=>f.key==='executionYears'&&f.kind==='integer');
 if(!ratio||!years)return null;
 const fields=JSON.parse(JSON.stringify([ratio,years])) as CouplingParameterField[];
 return {signature:JSON.stringify([refs.eligibleRatio??null,refs.executionYears??null,refs.mechanismPriceCnyPerKwh,fields]),fields};
}
/** Narrow missing-input form, never a general batch-edit contract. */
export function readWindMechanismAnswer(question:WindMechanismQuestion,values:Record<string,string>):WindMechanismAnswer {
 if(Object.keys(values).sort().join('|')!=='eligibleRatio|executionYears')throw Error('请填写两项机制参数。');
 const ratio=question.fields.find(f=>f.key==='eligibleRatio'&&f.kind==='ratio');
 const years=question.fields.find(f=>f.key==='executionYears'&&f.kind==='integer');
 if(!ratio||!years)throw Error('参数已变化，请重新核对。');
 try{
   const eligibleRatio=parameterInput(ratio,values.eligibleRatio!.trim());
   const executionYears=parameterInput(years,values.executionYears!.trim());
   if(typeof eligibleRatio!=='string'||typeof executionYears!=='number'||executionYears<1||executionYears>9999)throw Error();
   return {eligibleRatio,executionYears};
 }catch{throw Error('请核对机制上网比例（0–100%）与执行年限（1–9999整数年）。');}
}
