import {quantityUnits} from './assistantIntent';
import { Exact } from './economicDecimal';
import type { ProjectAiCapacityGroup, ProjectAiSeed } from './projectAi';
import type { ModelCode } from './couplingTypes';

export const capacityFields = {
 PV: {key:'capacityKw',label:'光伏容量',unit:'kW'},
 STORAGE: {key:'capacityKwh',label:'储能容量',unit:'kWh'},
} as const;
type CapacityModel = keyof typeof capacityFields;
export type CapacityValues = Partial<Record<ModelCode,string>>;

export function validManualCapacity(value:string){
 return /^\d{1,12}(?:\.\d{1,4})?$/u.test(value)&&Exact.of(value).compare('0')>0;
}

// Bind a number only to a neighbouring device label. Annual consumption, kVA,
// module ratings and prices are not project capacities. Normalize before validation.
const namedQuantity=/(光伏|储能|PV|电站)\s*(?:的)?(?:装机|安装|系统|电池)?(?:容量|规模|功率|电量)?\s*(?:为|是|取|按|[:：=]|设为|改为|定在|采用|配)?\s*([+-]?\d[\d.]*(?:,\d[\d.]*)*)\s*(兆瓦时|千瓦时|兆瓦|千瓦|[a-z]+|度)?/giu;
const beforeDevice=/(?<![\d.\-+])([+-]?\d[\d.]*(?:,\d[\d.]*)*)\s*(兆瓦时|千瓦时|兆瓦|千瓦|[km]wh?p?|度)\s*(?:的)?\s*(光伏|储能|PV)/giu;

export function readCapacityInputs(text:string){
 const values:Partial<Record<CapacityModel,string|null>>={};
 const record=(model:CapacityModel,value:string|null)=>{
  values[model]=values[model]===undefined||values[model]===value?value:null;
 };
 const reversed=[...text.matchAll(beforeDevice)].filter(m=>!/(?:用电量?|耗电量?|发电量?|负荷|需量|变压器|年|月)\s*(?:为|是|[:：])?\s*$/u.test(text.slice(0,m.index)));
 const named=[...text.matchAll(namedQuantity)].filter(m=>!reversed.some(q=>
   q.index!+q[0].length-q[3]!.length===m.index));
 const matches=[...named,...reversed];
 for(const match of matches){
  const reverse=reversed.includes(match);
  const label=match[reverse?3:1], model=label==='储能'?'STORAGE':'PV';
  const literal=match[reverse?1:2]!;
  const raw=/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/u.test(literal)?literal.replaceAll(',',''):literal;
  const suffix=match[reverse?2:3];
  const tail=text.slice(match.index!+match[0].length);
  if(!suffix&&/^(?:°|度倾角|平方米|平米|块|台|套|元|万|小时|年|%|％|m²)/u.test(tail))continue;
  const units:Record<string,string>=model==='PV'?quantityUnits.PV_KW:quantityUnits.STORAGE_KWH;
  const factor=units[(suffix??'').toLowerCase()];
  const preceding=text.slice(0,match.index);
  const ambiguous=reverse
    ?/\d\s*(?:[a-z]+|兆瓦时?|千瓦时?|度)?\s*(?:或者?|至|到|[-~～—/、])\s*$/iu.test(preceding)
    :/^\s*(?:或者?|至|到|[-~～—/、])\s*[+-]?\d/u.test(tail)&&!reversed.some(q=>q.index===match.index!+match[0].length+tail.search(/[+\d-]/u)&&q[3]!==label);
  const normalized=!ambiguous&&factor&&/^\d{1,12}(?:\.\d{1,10})?$/u.test(raw)
    ?Exact.of(raw).mul(factor).text():null;
  const value=normalized&&validManualCapacity(normalized)?normalized:null;
  record(model,value);
 }
 // A stated size we cannot bind is an unresolved input, never consent to a recommended size.
 for(const m of text.matchAll(/(光伏|储能|PV)(?:的)?(?:装机|系统|电池)?(?:容量|规模|功率|电量)\s*(?:为|是|取|按|[:：=]|设为|改为|采用|配)?\s*(?=[约近大概零一二两三四五六七八九十百千万半\d])/giu)){
  if(!matches.some(v=>v.index===m.index))record(m[1]==='储能'?'STORAGE':'PV',null);
 }
 return values;
}

export function manualIntakeValues(models:readonly ModelCode[],inputs:ProjectAiSeed['modelInputs']):CapacityValues {
 const manual:CapacityValues={};
 for(const model of ['PV','STORAGE'] as const){
  const raw=inputs?.[model]?.[capacityFields[model].key];
  if(models.includes(model)&&typeof raw==='string')manual[model]=raw;
 }
 return manual;
}

// AREA is computed from the adopted expert equipment. Never infer a limit
// from a consumption tier's rounded label or convert capacity back from quantity.
export function manualAreaConflict(groups:readonly ProjectAiCapacityGroup[],manual:CapacityValues){
 const pv=groups.find(group=>group.model==='PV');
 const limit=pv?.options.find(o=>o.value==='AREA'&&o.available&&o.fitsAvailableArea===true)?.installedCapacityKw;
 if(!pv?.availableAreaM2||!limit||!manual.PV||!validManualCapacity(manual.PV))return null;
 return Exact.of(manual.PV).compare(limit)>0?limit:null;
}
