/** Project-owned financial prices only. No dispatch, catalogue lookup or time series. */
import {Exact} from './economicDecimal';
import type {EconomicProfile} from './modelEconomicDefaults';
import type {ModelCode} from './couplingTypes';
export const annualAdjustmentPath='income.annualAdjustments';
export type AnnualSettlementKey='fixedPriceCnyPerKwh'|'emcOwnerRatio'|'electricityChargeCnyPerKwh'|'serviceFeeCnyPerKwh'|'dieselSaleCnyPerKwh';
export interface AnnualAdjustment{fromYear:number;values:Partial<Record<AnnualSettlementKey,string|null>>}
const allowed:AnnualSettlementKey[]=['fixedPriceCnyPerKwh','emcOwnerRatio','electricityChargeCnyPerKwh','serviceFeeCnyPerKwh','dieselSaleCnyPerKwh'];
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function bad():never{throw Error('请核对逐年调整的年份、数值及单位。');}
export function validateAnnualAdjustments(value:unknown):asserts value is AnnualAdjustment[]|null{
 if(value===null)return;if(!Array.isArray(value)||value.length>9999)bad();let previous=0;
 for(const row of value){
  if(!record(row)||Object.keys(row).sort().join('|')!=='fromYear|values'||!Number.isSafeInteger(row.fromYear)||Number(row.fromYear)<=previous||Number(row.fromYear)>9999||!record(row.values))bad();
  previous=Number(row.fromYear);const keys=Object.keys(row.values);if(!keys.length||keys.some(k=>!allowed.includes(k as AnnualSettlementKey)))bad();
  for(const [key,v] of Object.entries(row.values))if(v!==null){
   if(typeof v!=='string'||!(key==='serviceFeeCnyPerKwh'||key==='emcOwnerRatio'?/^\d{1,30}(?:\.\d{1,24})?$/:/^-?\d{1,30}(?:\.\d{1,24})?$/).test(v))bad();
   if(key==='emcOwnerRatio'&&Exact.of(v).compare('1')>0)bad();
  }
 }
}
export function annualAdjustments(profile:EconomicProfile):AnnualAdjustment[]{
 const v=(profile.income as Record<string,unknown>|undefined)?.annualAdjustments;if(v===undefined||v===null)return [];validateAnnualAdjustments(v);return v;
}
export function annualSettlementProfile(profile:EconomicProfile,year:number):EconomicProfile{
 const points=annualAdjustments(profile);if(!points.length||points[0]!.fromYear>year)return profile;
 const income={...profile.income as Record<string,unknown>};for(const point of points){if(point.fromYear>year)break;Object.assign(income,point.values);}return {...profile,income};
}
export function editAnnualSettlement(profile:EconomicProfile,year:number,key:AnnualSettlementKey,value:string|null):EconomicProfile{
 const points=annualAdjustments(profile).map(p=>({fromYear:p.fromYear,values:{...p.values}})),existing=points.find(p=>p.fromYear===year);
 if(existing)existing.values[key]=value;else points.push({fromYear:year,values:{[key]:value}});points.sort((a,b)=>a.fromYear-b.fromYear);validateAnnualAdjustments(points);
 return {...profile,income:{...profile.income as Record<string,unknown>,annualAdjustments:points}};
}
export interface AnnualSettlementField{key:AnnualSettlementKey;label:string;unit:string;ratio?:boolean}
export function annualSettlementFields(model:ModelCode,profile:EconomicProfile,electricityFromBill=false):AnnualSettlementField[]{
 const income=profile.income as Record<string,unknown>|undefined;
 if(model==='STORAGE')return income?.storageCooperationMode==='FIXED_PRICE'?[{key:'fixedPriceCnyPerKwh',label:'合同结算单价',unit:'元/kWh'}]:income?.storageCooperationMode==='EMC'?[{key:'emcOwnerRatio',label:'EMC业主比例',unit:'%',ratio:true}]:[];
 if(model==='PV'||model==='WIND')return income?.settlementMode==='FIXED_PRICE'?[{key:'fixedPriceCnyPerKwh',label:'合同结算单价',unit:'元/kWh'}]:income?.settlementMode==='EMC'?[{key:'emcOwnerRatio',label:'EMC业主比例',unit:'%',ratio:true}]:[];
 if(model==='CHARGING'){const fields:AnnualSettlementField[]=[{key:'electricityChargeCnyPerKwh',label:'对客电费',unit:'元/kWh'},{key:'serviceFeeCnyPerKwh',label:'充电服务费（平时段）',unit:'元/kWh'}];return electricityFromBill?fields.filter(f=>f.key!=='electricityChargeCnyPerKwh'):fields;}
 if(model==='DIESEL'&&income?.dieselSaleEnabled===true)return [{key:'dieselSaleCnyPerKwh',label:'合同售电价',unit:'元/kWh'}];return [];
}
export function annualSettlementReadOnly(model:ModelCode,profile:EconomicProfile){return model==='STORAGE'?'沿用已采用电价':model==='DIESEL'?'未启用售电':(profile.income as Record<string,unknown>|undefined)?.settlementMode==='SELF_INVESTMENT'?'电费单电价':'请先选择合作方式';}
export function annualSettlementValue(profile:EconomicProfile,year:number,field:AnnualSettlementField):string{
 const v=(annualSettlementProfile(profile,year).income as Record<string,unknown>|undefined)?.[field.key];return v==null?'':Exact.of(String(v)).mul(field.ratio?'100':'1').text();
}
export function annualSettlementSummary(profile:EconomicProfile,model:ModelCode,years:number,electricityFromBill=false):string{
 const fields=annualSettlementFields(model,profile,electricityFromBill);if(!fields.length)return annualSettlementReadOnly(model,profile);if(!Number.isSafeInteger(years)||years<1)return '请先填写运营年限';
 return fields.map(field=>{const ranges:string[]=[];let start=1,value=annualSettlementValue(profile,1,field);
  const push=(end:number)=>ranges.push((start===end?start+'年':start+'–'+end+'年')+' '+(value===''?'待填写':value+field.unit));
  for(let y=2;y<=years;y++){const next=annualSettlementValue(profile,y,field);if(next!==value){push(y-1);start=y;value=next;}}push(years);return (fields.length>1?field.label+'：':'')+ranges.join('；');
 }).join('；');
}
export interface AnnualSettlementInput{key:AnnualSettlementKey;fromYear:number;toYear?:number;input:string}
export function reviewAnnualSettlementInput(profile:EconomicProfile,model:ModelCode,years:number,request:AnnualSettlementInput,electricityFromBill=false){
 const {fromYear,toYear,key,input}=request,field=annualSettlementFields(model,profile,electricityFromBill).find(row=>row.key===key);
 if(!field||!Number.isSafeInteger(years)||years<1||years>9999||!Number.isSafeInteger(fromYear)||fromYear<1||fromYear>years
  ||toYear!==undefined&&(!Number.isSafeInteger(toYear)||toYear<fromYear||toYear>years))bad();
 let value:string|null=null;
 if(input!==''){
  if(!(field.ratio?/^\d{1,30}(?:\.\d{1,22})?$/:/^-?\d{1,30}(?:\.\d{1,24})?$/).test(input))bad();
  const number=Exact.of(input);if(field.ratio&&(number.compare('0')<0||number.compare('100')>0))bad();
  value=field.ratio?number.div('100').text():number.text();
 }
 let next=editAnnualSettlement(profile,fromYear,key,value);
 if(toYear!==undefined){
  // A bounded user request replaces this field only inside the named range.
  // Other fields and all following effective values remain project-owned.
  for(let year=fromYear+1;year<=toYear;year++)next=editAnnualSettlement(next,year,key,value);
  if(toYear<years){const income=annualSettlementProfile(profile,toYear+1).income as Record<string,unknown>|undefined;
   next=editAnnualSettlement(next,toYear+1,key,income?.[key]==null?null:String(income[key]));}
 }
 const changedYears:{year:number;before:string;after:string}[]=[];
 for(let year=1;year<=years;year++){
  const before=annualSettlementValue(profile,year,field),after=annualSettlementValue(next,year,field);
  if(before!==after)changedYears.push({year,before:before===''?'未设置':before+field.unit,after:after===''?'未设置':after+field.unit});
 }
 return {profile:next,changedYears,beforeSummary:annualSettlementSummary(profile,model,years,electricityFromBill),afterSummary:annualSettlementSummary(next,model,years,electricityFromBill)};
}
