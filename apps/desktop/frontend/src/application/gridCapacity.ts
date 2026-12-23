import {annualFromMonth,energyCapacity,stationCapacity,type GridCapacityRule,type StationLine} from '../../../../../packages/domain/src/gridCapacity';
import {Exact} from './economicDecimal';
import type {ProjectType} from './simulationPresets';
import type {CouplingCommon,ModelCode} from './couplingTypes';
/** The published rule a project was set up with. It stays with the project until the user adopts a newer one. */
export interface ProjectCapacityRule{revision:number;gridCapacity:GridCapacityRule;monthWeights:string[]|null}
type RuledCommon=Pick<CouplingCommon,'projectType'|'capacityRule'|'transformerSafetyRatio'>;
const originalSafetyRatio='0.9';
export const ruleSafetyRatio=(common:Pick<CouplingCommon,'projectType'|'capacityRule'>)=>
 common.capacityRule?.gridCapacity[common.projectType].safetyRatio??originalSafetyRatio;
/** A ratio the user has not changed follows the rule of the new project type or version. */
function withRule<T extends RuledCommon>(common:T,change:Partial<RuledCommon>):T{
 const next={...common,...change};
 if((common.transformerSafetyRatio??originalSafetyRatio)===ruleSafetyRatio(common))next.transformerSafetyRatio=ruleSafetyRatio(next);
 return next;
}
export const adoptCapacityRule=<T extends RuledCommon>(common:T,capacityRule:ProjectCapacityRule):T=>withRule(common,{capacityRule});
export const changeProjectType=<T extends RuledCommon>(common:T,projectType:ProjectType):T=>withRule(common,{projectType});
export function monthlyAnnualEnergy(common:Pick<CouplingCommon,'capacityRule'|'businessMonth'>,monthKwh:string):string|null{
 const rule=common.capacityRule;
 // Projects saved before rules were published keep the result they were made with.
 if(!rule)return Exact.of(monthKwh).mul('12').text();
 return rule.monthWeights?annualFromMonth(monthKwh,Number(common.businessMonth.slice(5,7)),rule.monthWeights):null;
}
/**
 * Installed generation, or storage discharge power when that is larger. Charging and backup diesel do not export.
 * Storage power is entered per unit, so an unknown unit size leaves the total open instead of understating it.
 */
export function installedPowerKw(models:readonly ModelCode[],inputs:Partial<Record<ModelCode,Record<string,unknown>>>,storageUnitKwh?:string|null):string|null{
 const read=(model:ModelCode,key:string)=>{
  const value=models.includes(model)?inputs[model]?.[key]:null;
  return typeof value==='string'&&/^\d{1,30}(?:\.\d{1,24})?$/.test(value)?Exact.of(value):Exact.of('0');
 };
 const generation=read('PV','capacityKw').add(read('WIND','capacityKw')),energy=read('STORAGE','capacityKwh');
 let storage=Exact.of('0');
 if(energy.compare('0')>0){
  const unitPower=read('STORAGE','dischargePowerKw');
  if(!storageUnitKwh||Exact.of(storageUnitKwh).compare('0')<=0||unitPower.compare('0')<=0)return null;
  storage=Exact.of(energy.mul(unitPower).div(storageUnitKwh).text());
 }
 const installed=generation.compare(storage.text())>=0?generation:storage;
 return installed.compare('0')>0?installed.text():null;
}
export interface CapacityEstimate{size:string;line:StationLine|null}
export function estimateByRule(rule:GridCapacityRule,projectType:ProjectType,annualKwh:string|null,installedKw:string|null):CapacityEstimate|null{
 if(projectType==='UTILITY_SCALE')return installedKw===null?null:stationCapacity(rule.UTILITY_SCALE,installedKw);
 const size=annualKwh===null?null:energyCapacity(rule[projectType],annualKwh);
 return size===null?null:{size,line:null};
}
export interface GridCapacityWording{name:string;total:string;size:string;unit:'kVA'|'kW';ratio:string;limit:string}
const transformer:GridCapacityWording={name:'变压器',total:'变压器总容量',size:'变压器容量',unit:'kVA',ratio:'变压器安全比例',limit:'变压器安全功率'};
/** Households have no transformer of their own; ground stations connect through a step-up station. */
export function gridCapacityWording(common:Pick<CouplingCommon,'projectType'|'capacityRule'>|null|undefined):GridCapacityWording{
 if(!common?.capacityRule)return transformer;
 if(common.projectType==='RESIDENTIAL')return {name:'受电上限',total:'受电上限',size:'受电上限',unit:'kW',ratio:'受电上限可用比例',limit:'受电可用功率'};
 return common.projectType==='UTILITY_SCALE'?{name:'升压站',total:'升压站容量',size:'升压站容量',unit:'kVA',ratio:'升压站安全比例',limit:'升压站安全功率'}:transformer;
}
export const capacityText=(value:string,wording:GridCapacityWording=transformer)=>value+' '+wording.unit;
export const stationLineText=(line:StationLine)=>`${line.voltageKv} kV`+(line.alternativeVoltageKv?`，也可用 ${line.alternativeVoltageKv} kV`:'');
