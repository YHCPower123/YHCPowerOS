import {validCapacityRule} from '../application/projectCouplingContract';
import type {ProjectCapacityRule} from '../application/gridCapacity';
import type {ProductInvoke} from './productBridge';
/** What new projects copy. Null means that this country has no published rule yet. */
export function parseCapacityRules(value:unknown,country:string):ProjectCapacityRule|null{
 const v=value as Record<string,unknown>|null;
 if(!v||typeof v!=='object'||Object.keys(v).filter(key=>key!=='weatherSeats').sort().join('|')!=='contractVersion|countryCode|gridCapacity|monthWeights|revision'
  ||v.contractVersion!=='1.0.0'||v.countryCode!==country)throw Error('CALCULATION_RULE_RESPONSE_INVALID');
 if(v.gridCapacity===null)return null;
 const rule={revision:v.revision,gridCapacity:v.gridCapacity,monthWeights:v.monthWeights};
 if(!validCapacityRule(rule))throw Error('CALCULATION_RULE_RESPONSE_INVALID');
 return rule;
}
export const createCapacityRulePort=(invoke:ProductInvoke)=>async(countryCode:string)=>
 parseCapacityRules(await invoke('read_calculation_rules',{countryCode}),countryCode);
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Province or city to the county whose climate stands for it. */
export function parseWeatherSeats(value:unknown,country:string):Readonly<Record<string,string>>{
 const v=value as {countryCode?:unknown;weatherSeats?:unknown}|null,seats=v?.weatherSeats??{};
 if(!v||v.countryCode!==country||typeof seats!=='object'||Array.isArray(seats)
  ||Object.entries(seats as object).some(([area,county])=>!uuid.test(area)||typeof county!=='string'||!uuid.test(county)))throw Error('CALCULATION_RULE_RESPONSE_INVALID');
 return seats as Record<string,string>;
}
export const createWeatherSeatPort=(invoke:ProductInvoke)=>async(countryCode:string)=>
 parseWeatherSeats(await invoke('read_calculation_rules',{countryCode}),countryCode);
