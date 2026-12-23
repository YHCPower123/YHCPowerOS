import { catalogFetch } from "../lib/acceptanceSession";

export type ParameterKey = "normalDailyVariation" | "normalHourlyVariation" | "holidayDailyVariation" | "holidayHourlyVariation" | "nonProductionLoadRatio";
export type MonthlyProfile = {profileId:'NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1';baseRatiosPercent:string[];newProjectRandomAmplitudePercent?:string[]};

export type ProductionCalendarGroup={id:string;name:string;year:number;startDate:string;endDate:string;dates:string[]};
export type ProductionCalendarYear={year:number;sourceKind?:'MANUAL'|'SIMULATED';documentNumber:string;publishedDate:string|null;sourceUrl:string|null;evidenceUrl:string|null;coverageStatus:'COMPLETE';holidays:string[];adjustedWorkdays:string[];holidayGroups:ProductionCalendarGroup[]};
export type ProductionCalendar={countryCode:string;calendarVersion:string;years:ProductionCalendarYear[]};

export type DefaultParameters = {configurationInfo?:{description:string;shiftCategory:'正常白班'|'白班+晚班'|'晚班+夜班'|'三班两倒'|'其他排班'};productionSchedule: Record<ParameterKey,string>;monthlyProfile?:MonthlyProfile;productionCalendar?:ProductionCalendar;productionSettings?:ProductionSettings};
export type ProductionSettings={shiftType:string;restLoadRatio:string;weekendRatio:string;statutoryHolidayRatio:string;statutoryHolidayEnabled:boolean;weeklyRestType:'无休'|'单休'|'双休';holidaySelections?:Record<string,boolean>;shifts:{id:'morning'|'afternoon'|'evening'|'night';enabled:boolean;startHour:number;endHour:number;baseLoadRatioPercent?:string;newProjectRandomAmplitudePercent?:string}[]};
// Explicit draft-edit convenience only. GET/current never adopts this preset as a fallback.
export function approvedMonthlyProfile():MonthlyProfile{return {profileId:'NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1',baseRatiosPercent:['85','70','95','100','105','110','115','115','110','100','95','100'],newProjectRandomAmplitudePercent:Array(12).fill('10')};}
export type PolicyConfig = {
  loadAlgorithmVersion: "5.0.0"; initializationAlgorithm: "SHA256_TRIANGLE_V1";
  distribution: "SYMMETRIC_TRIANGLE"; ratioDecimalPlaces: 6;
  afternoon: {low:string;high:string}; evening: {low:string;high:string}; night: {low:string;high:string}; monthly?:{low:string;high:string};
};
export type PolicyDraft = {policy:PolicyConfig;defaultParameters:DefaultParameters & {productionSettings?:ProductionSettings};name?:string;systemDefault?:boolean};
export type CurrentPolicy = {contractVersion:"1.0.0";countryCode:string;scope:{scopeType:"GLOBAL";ownerOemId:null};
  status:"PUBLISHED"|"MISSING";revision:number;
  policySnapshot:(PolicyConfig & {policyId:string;policyVersion:string})|null;defaultParameters:DefaultParameters|null};
export type AdminPolicyState = {countryCode:string;policyId:string|null;revision:number;draft:PolicyDraft|null;current:CurrentPolicy;name?:string;systemDefault?:boolean};
export type ConfigurationCatalog={countryCode:string;systemDefaultId:string|null;items:{policyId:string;name:string;systemDefault:boolean;current:CurrentPolicy;revision:number;draft:PolicyDraft|null}[]};
export type DeletePreview = AdminPolicyState & {previewDigest:string};
export type PolicyAction = "create"|"save"|"publish"|"stop"|"delete";
export const parameterKeys: readonly ParameterKey[] = ["normalDailyVariation","normalHourlyVariation","holidayDailyVariation","holidayHourlyVariation","nonProductionLoadRatio"];

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function record(v:unknown):v is Record<string,unknown>{return v!==null&&typeof v==="object"&&!Array.isArray(v);}
function keys(v:Record<string,unknown>,names:readonly string[]):boolean{
  return Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
}
function decimal(v:unknown,max:number):v is string{
  return typeof v==="string"&&/^[0-9]+(?:\.[0-9]{1,6})?$/.test(v)&&Number(v)>=0&&Number(v)<=max;
}
function config(v:unknown,snapshot=false):boolean{
  if(!record(v)||!keys(v,["loadAlgorithmVersion","initializationAlgorithm","distribution","ratioDecimalPlaces",
    "afternoon","evening","night",...(Object.hasOwn(v,'monthly')?['monthly']:[]),...(snapshot?["policyId","policyVersion"]:[])]))return false;
  if(v.loadAlgorithmVersion!=="5.0.0"||v.initializationAlgorithm!=="SHA256_TRIANGLE_V1"||
    v.distribution!=="SYMMETRIC_TRIANGLE"||v.ratioDecimalPlaces!==6)return false;
  for(const [k,low,high] of [["afternoon",0.9,1.1],["evening",0.7,0.9],["night",0.6,0.8]] as const){
    const r=v[k];
    if(!record(r)||!keys(r,["low","high"])||!decimal(r.low,Number.MAX_SAFE_INTEGER)||!decimal(r.high,Number.MAX_SAFE_INTEGER)||Number(r.low)>Number(r.high))return false;
  }
  if(Object.hasOwn(v,'monthly')){
    const r=v.monthly;if(!record(r)||!keys(r,['low','high'])||!decimal(r.low,Number.MAX_SAFE_INTEGER)||!decimal(r.high,Number.MAX_SAFE_INTEGER)||Number(r.low)<=0||Number(r.low)>Number(r.high))return false;
  }
  return !snapshot||(typeof v.policyId==="string"&&uuid.test(v.policyId)&&typeof v.policyVersion==="string"&&/^[1-9][0-9]*$/.test(v.policyVersion));
}

function calendar(v:unknown):v is ProductionCalendar {
 if(!record(v)||!keys(v,['countryCode','calendarVersion','years'])||typeof v.countryCode!=='string'||!/^[A-Z]{2}$/.test(v.countryCode)||typeof v.calendarVersion!=='string'||!v.calendarVersion
   ||!Array.isArray(v.years)||!v.years.length)return false;
 const iso=(v:unknown):v is string=>{
  if(typeof v!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v))return false;
  const [year=0,month=0,day=0]=v.split('-').map(Number);
  const days=[31,year%4===0&&(year%100!==0||year%400===0)?29:28,31,30,31,30,31,31,30,31,30,31];
  return year>0&&month>=1&&month<=12&&day>=1&&day<=days[month-1]!;
 };
 const dateList=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(iso)&&new Set(v).size===v.length;
 const years=new Set<number>();
 for(const row of v.years){
  if(!record(row)||!keys(row,['year','documentNumber','publishedDate','sourceUrl','evidenceUrl','coverageStatus','holidays','adjustedWorkdays','holidayGroups',...(Object.hasOwn(row,'sourceKind')?['sourceKind']:[])])
   ||!Number.isInteger(row.year)||(row.year as number)<1||(row.year as number)>9999||years.has(row.year as number)||row.coverageStatus!=='COMPLETE'
   ||typeof row.documentNumber!=='string'||row.publishedDate!==null&&!iso(row.publishedDate)
   ||[row.sourceUrl,row.evidenceUrl].some(url=>url!==null&&(typeof url!=='string'||!/^https:\/\/\S+$/.test(url)))
   ||Object.hasOwn(row,'sourceKind')&&!['MANUAL','SIMULATED'].includes(String(row.sourceKind))
   ||row.sourceKind==='MANUAL'&&v.calendarVersion!=='USER_PRODUCTION_CALENDAR_V1'
   ||row.sourceKind==='SIMULATED'&&(v.countryCode!=='CN'||!['SIMULATED_CN_FIXED_V1','USER_PRODUCTION_CALENDAR_V1'].includes(v.calendarVersion)||row.documentNumber!==''||row.publishedDate!==null||row.sourceUrl!==null||row.evidenceUrl!==null)
   ||row.sourceKind===undefined&&(!row.documentNumber||row.publishedDate===null||row.sourceUrl===null||row.evidenceUrl===null)
   ||!dateList(row.holidays)||!dateList(row.adjustedWorkdays)||!Array.isArray(row.holidayGroups))return false;
  years.add(row.year as number);
  const holidays=new Set(row.holidays),groups=new Set<string>(),ids=new Set<string>(),yearPrefix=String(row.year).padStart(4,'0')+'-';
  if([...row.holidays,...row.adjustedWorkdays].some(date=>!date.startsWith(yearPrefix))||row.adjustedWorkdays.some(date=>holidays.has(date)))return false;
  for(const group of row.holidayGroups){
   if(!record(group)||!keys(group,['id','name','year','startDate','endDate','dates'])||group.year!==row.year
    ||typeof group.id!=='string'||!group.id.startsWith(v.countryCode+'-'+row.year+'-')||ids.has(group.id)||typeof group.name!=='string'||!group.name
    ||!dateList(group.dates)||!group.dates.length)return false;
   const dates=[...group.dates].sort();
   if(dates[0]!==group.startDate||dates.at(-1)!==group.endDate||dates.some(date=>!date.startsWith(yearPrefix)||groups.has(date)))return false;
   ids.add(group.id);dates.forEach(date=>groups.add(date));
  }
  if(groups.size!==holidays.size||[...groups].some(date=>!holidays.has(date)))return false;
 }
 return v.calendarVersion!=='CN_PUBLIC_HOLIDAYS_2025_2026_V1'||v.countryCode==='CN'&&years.size===2&&years.has(2025)&&years.has(2026);
}
/** Explicit country-bound import; the approved legacy CN file retains its original identity. Never called from GET/current. */
export function parseProductionCalendarFile(raw:unknown,country:string):ProductionCalendar {
 if(!record(raw))throw new Error('LOAD_CALENDAR_INPUT_INVALID');
 const source=keys(raw,['calendarVersion','years'])&&raw.calendarVersion==='CN_PUBLIC_HOLIDAYS_2025_2026_V1'?{countryCode:'CN',...raw}:raw;
 if(!calendar(source)||source.countryCode!==country)throw new Error('LOAD_CALENDAR_INPUT_INVALID');
 return JSON.parse(JSON.stringify(source)) as ProductionCalendar;
}

function defaults(v:unknown,country?:string):boolean{
  if(!record(v)||!keys(v,["productionSchedule",...(Object.hasOwn(v,'configurationInfo')?['configurationInfo']:[]),...(Object.hasOwn(v,'monthlyProfile')?['monthlyProfile']:[]),...(Object.hasOwn(v,'productionCalendar')?['productionCalendar']:[]),...(Object.hasOwn(v,'productionSettings')?['productionSettings']:[])])||!record(v.productionSchedule)||!keys(v.productionSchedule,parameterKeys))return false;
  if(Object.hasOwn(v,'configurationInfo')){
    const info=v.configurationInfo;
    if(!record(info)||!keys(info,['description','shiftCategory'])||typeof info.description!=='string'||info.description.length>1000||!['正常白班','白班+晚班','晚班+夜班','三班两倒','其他排班'].includes(String(info.shiftCategory)))return false;
  }
  if(Object.hasOwn(v,'productionSettings')){
    const s=v.productionSettings;
    if(!record(s)||!keys(s,['shiftType','shifts','restLoadRatio','weekendRatio','statutoryHolidayRatio','statutoryHolidayEnabled','weeklyRestType',...(Object.hasOwn(s,'holidaySelections')?['holidaySelections']:[])])
      ||typeof s.shiftType!=='string'||typeof s.statutoryHolidayEnabled!=='boolean'||!['无休','单休','双休'].includes(String(s.weeklyRestType))
      ||!['restLoadRatio','weekendRatio','statutoryHolidayRatio'].every(k=>decimal(s[k],1))||!Array.isArray(s.shifts)||s.shifts.length!==4)return false;
    if(Object.hasOwn(s,'holidaySelections')&&(!record(s.holidaySelections)||Object.entries(s.holidaySelections).some(([key,val])=>!/^[A-Z]{2}-[0-9]{1,4}-.+$/.test(key)||typeof val!=='boolean'||country!==undefined&&!key.startsWith(country+'-'))))return false;
    const ids=new Set<string>(),hours=new Set<number>();
    for(const row of s.shifts){
      if(!record(row)||!keys(row,['id','enabled','startHour','endHour',...(Object.hasOwn(row,'baseLoadRatioPercent')?['baseLoadRatioPercent']:[]),...(Object.hasOwn(row,'newProjectRandomAmplitudePercent')?['newProjectRandomAmplitudePercent']:[])])||!['morning','afternoon','evening','night'].includes(String(row.id))
        ||ids.has(String(row.id))||typeof row.enabled!=='boolean'||!Number.isInteger(row.startHour)||!Number.isInteger(row.endHour)
        ||Number(row.startHour)<0||Number(row.endHour)<0||Number(row.startHour)>24||Number(row.endHour)>24||row.startHour===row.endHour||(row.startHour===24&&row.endHour===0))return false;
      if(Object.hasOwn(row,'baseLoadRatioPercent')!==Object.hasOwn(row,'newProjectRandomAmplitudePercent'))return false;
      if(Object.hasOwn(row,'baseLoadRatioPercent')&&[row.baseLoadRatioPercent,row.newProjectRandomAmplitudePercent].some(value=>typeof value!=='string'||value.length>64||!/^[0-9]+(?:\.[0-9]{1,6})?$/.test(value)))return false;
      ids.add(String(row.id));if(row.enabled)for(let h=0;h<24;h++)if(Number(row.startHour)<Number(row.endHour)?h>=Number(row.startHour)&&h<Number(row.endHour):h>=Number(row.startHour)||h<Number(row.endHour)){if(hours.has(h))return false;hours.add(h);}
    }
  }
  if(Object.hasOwn(v,'productionCalendar')&&(!calendar(v.productionCalendar)||country!==undefined&&v.productionCalendar.countryCode!==country))return false;
  if(Object.hasOwn(v,'monthlyProfile')){
    const profile=v.monthlyProfile;
    if(!record(profile)||!keys(profile,['profileId','baseRatiosPercent',...(Object.hasOwn(profile,'newProjectRandomAmplitudePercent')?['newProjectRandomAmplitudePercent']:[])])||profile.profileId!=='NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1'||!Array.isArray(profile.baseRatiosPercent)||profile.baseRatiosPercent.length!==12
      ||profile.baseRatiosPercent.some(w=>typeof w!=='string'||w.length>64||!/^[0-9]+(?:\.[0-9]{1,6})?$/.test(w)||!/[1-9]/.test(w)))return false;
    if(Object.hasOwn(profile,'newProjectRandomAmplitudePercent')){
      const amplitudes=profile.newProjectRandomAmplitudePercent;
      if(!Array.isArray(amplitudes)||amplitudes.length!==12||amplitudes.some(value=>typeof value!=='string'||value.length>64||!/^[0-9]+(?:\.[0-9]{1,6})?$/.test(value)))return false;
    }
  }
  const schedule=v.productionSchedule;
  return parameterKeys.every(k=>decimal(schedule[k],k==="nonProductionLoadRatio"?1:0.5));
}
export function validDraft(v:unknown,country?:string):v is PolicyDraft{
  return record(v)&&keys(v,["policy","defaultParameters",...(Object.hasOwn(v,'name')?['name','systemDefault']:[])])
    &&(!Object.hasOwn(v,'name')||typeof v.name==='string'&&v.name.trim()===v.name&&v.name.length>0&&v.name.length<=120&&typeof v.systemDefault==='boolean')
    &&config(v.policy)&&defaults(v.defaultParameters,country);
}
function current(v:unknown,country:string):v is CurrentPolicy{
  if(!record(v)||!keys(v,["contractVersion","countryCode","scope","status","revision","policySnapshot","defaultParameters"])
    ||v.contractVersion!=="1.0.0"||v.countryCode!==country||!record(v.scope)||!keys(v.scope,["scopeType","ownerOemId"])
    ||v.scope.scopeType!=="GLOBAL"||v.scope.ownerOemId!==null||!Number.isSafeInteger(v.revision)||(v.revision as number)<0)return false;
  if(v.status==="MISSING")return v.policySnapshot===null&&v.defaultParameters===null;
  return v.status==="PUBLISHED"&&(v.revision as number)>0&&config(v.policySnapshot,true)&&defaults(v.defaultParameters,country)
    &&(v.policySnapshot as Record<string,unknown>).policyVersion===String(v.revision);
}
function state(v:unknown,country:string,preview=false):v is AdminPolicyState{
  if(!record(v)||!keys(v,["countryCode","policyId","revision","draft","current",...(Object.hasOwn(v,'name')?['name','systemDefault']:[]),...(preview?["previewDigest"]:[])])
    ||v.countryCode!==country||!Number.isSafeInteger(v.revision)||(v.revision as number)<0||!current(v.current,country)
    ||!(v.draft===null||validDraft(v.draft,country)))return false;
  if(v.policyId===null){
    if(v.revision!==0||v.draft!==null||v.current.status!=="MISSING"||v.current.revision!==0)return false;
  }else if(typeof v.policyId!=="string"||!uuid.test(v.policyId)||(v.revision as number)<1||
    v.current.revision>(v.revision as number)||(v.current.policySnapshot&&v.current.policySnapshot.policyId!==v.policyId))return false;
  return !preview||(v.policyId!==null&&typeof v.previewDigest==="string"&&/^[a-f0-9]{64}$/.test(v.previewDigest));
}
async function request(country:string,path:string,method="GET",body?:unknown,preview=false,policyId?:string):Promise<AdminPolicyState|DeletePreview>{
  if(!/^[A-Z]{2}$/.test(country))throw new Error("LOAD_POLICY_COUNTRY_INVALID");
  const response=await catalogFetch(path+"?countryCode="+country+(policyId?'&policyId='+encodeURIComponent(policyId):''),{method,headers:{accept:"application/json",
    ...(body===undefined?{}:{"content-type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const value:unknown=await response.json();
  if(!response.ok){
    const code=record(value)&&typeof value.detail==="string"&&/^[A-Z][A-Z0-9_]{1,80}$/.test(value.detail)?value.detail:"LOAD_POLICY_REQUEST_FAILED";
    throw new Error(code);
  }
  if(!state(value,country,preview))throw new Error("LOAD_POLICY_RESPONSE_INVALID");
  return value;
}
export async function getLoadPolicy(country:string,policyId?:string):Promise<AdminPolicyState>{
  return request(country,"/api/v2/admin/load-policy","GET",undefined,false,policyId);
}
export async function getCalendarPreset(country:string,year:number):Promise<ProductionCalendar|null>{
 if(!/^[A-Z]{2}$/.test(country)||!Number.isInteger(year)||year<1||year>9999)throw Error('LOAD_CALENDAR_INPUT_INVALID');
 const response=await catalogFetch('/api/v2/admin/load-policy/calendar-preset?countryCode='+country+'&year='+year);
 const value:unknown=await response.json();
 if(!response.ok||!record(value)||!keys(value,['countryCode','status','calendar'])||value.countryCode!==country)throw Error('LOAD_CALENDAR_REQUEST_FAILED');
 if(value.status==='MISSING'&&value.calendar===null)return null;
 if(value.status!=='AVAILABLE')throw Error('LOAD_CALENDAR_INPUT_INVALID');
 const source=parseProductionCalendarFile(value.calendar,country);
 if(source.years.length!==1||source.years[0]!.year!==year)throw Error('LOAD_CALENDAR_INPUT_INVALID');
 return source;
}
export async function getDeletePreview(country:string,policyId?:string):Promise<DeletePreview>{
  return await request(country,"/api/v2/admin/load-policy/delete-preview","POST",undefined,true,policyId) as DeletePreview;
}
export async function listLoadConfigurations(country:string):Promise<ConfigurationCatalog>{
  if(!/^[A-Z]{2}$/.test(country))throw new Error('LOAD_POLICY_COUNTRY_INVALID');
  const response=await catalogFetch('/api/v2/admin/load-policy/configurations?countryCode='+country);
  const value:unknown=await response.json();
  if(!response.ok)throw new Error('LOAD_POLICY_REQUEST_FAILED');
  if(!record(value)||!keys(value,['countryCode','systemDefaultId','items'])||value.countryCode!==country||!Array.isArray(value.items)
    ||!(value.systemDefaultId===null||typeof value.systemDefaultId==='string'&&uuid.test(value.systemDefaultId)))throw new Error('LOAD_POLICY_RESPONSE_INVALID');
  const ids=new Set<string>();
  for(const item of value.items){
    if(!record(item)||!keys(item,['policyId','name','systemDefault','current','revision','draft'])
      ||typeof item.policyId!=='string'||!uuid.test(item.policyId)||ids.has(item.policyId)||typeof item.name!=='string'||!item.name.trim()||typeof item.systemDefault!=='boolean'
      ||!state({countryCode:country,...item,name:item.name,systemDefault:item.systemDefault},country))throw new Error('LOAD_POLICY_RESPONSE_INVALID');
    ids.add(item.policyId);
  }
  if(value.systemDefaultId!==null&&!value.items.some(row=>record(row)&&row.policyId===value.systemDefaultId&&row.systemDefault&&record(row.current)&&row.current.status==='PUBLISHED'))throw new Error('LOAD_POLICY_RESPONSE_INVALID');
  return value as ConfigurationCatalog;
}
export async function mutateLoadPolicy(country:string,action:PolicyAction,body:unknown):Promise<AdminPolicyState>{
  const paths={create:"",save:"/draft",publish:"/publish",stop:"/stop",delete:""};
  const methods={create:"POST",save:"PUT",publish:"POST",stop:"POST",delete:"DELETE"};
  return request(country,"/api/v2/admin/load-policy"+paths[action],methods[action],body);
}

export interface LoadPreviewResult {algorithmVersion:'5.0.0';monthlyTargets:{period:string;energyKwh:string}[];hours:unknown[][]}
export function rollingLoadWindow(now=new Date()){
 const year=now.getFullYear(),month=now.getMonth()+1;
 const period=(y:number,m:number)=>`${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}`;
 return {historyWindowStart:period(year-1,month)+'-01',historyWindowEndExclusive:period(year,month)+'-01',periods:Array.from({length:12},(_,i)=>{const offset=month-1+i;return period(year-1+Math.floor(offset/12),offset%12+1);})};
}
export interface LoadPreviewRequest {draft:PolicyDraft;year:number;inputMode:'ANNUAL_ENERGY'|'MONTHLY_ENERGY';energy:string;billingMonth:string|null;historyWindowStart?:string;historyWindowEndExclusive?:string}
export async function previewLoadPolicy(country:string,body:LoadPreviewRequest):Promise<LoadPreviewResult>{
 if(!/^[A-Z]{2}$/.test(country)||!validDraft(body.draft,country)||!Number.isInteger(body.year)||body.year<1||body.year>9999)throw Error('LOAD_PREVIEW_INPUT_INVALID');
 const response=await catalogFetch('/api/v2/admin/load-policy/preview?countryCode='+country,{method:'POST',headers:{accept:'application/json','content-type':'application/json'},body:JSON.stringify(body)});
 const value:unknown=await response.json();
 if(!response.ok)throw Error(record(value)&&typeof value.detail==='string'&&/^[A-Z][A-Z0-9_]{1,80}$/.test(value.detail)?value.detail:'LOAD_PREVIEW_FAILED');
 const numeric=(v:unknown)=>typeof v==='string'&&/^[0-9]+(?:\.[0-9]+)?$/.test(v)&&Number.isFinite(Number(v));
 if(!record(value)||value.algorithmVersion!=='5.0.0'||!Array.isArray(value.monthlyTargets)||value.monthlyTargets.length!==12||!Array.isArray(value.hours)||value.hours.length!==8760
  ||value.monthlyTargets.some((row,index)=>{const start=body.historyWindowStart?.slice(0,7)??String(body.year).padStart(4,'0')+'-01';const offset=Number(start.slice(5))-1+index;return !record(row)||row.period!==String(Number(start.slice(0,4))+Math.floor(offset/12)).padStart(4,'0')+'-'+String(offset%12+1).padStart(2,'0')||!numeric(row.energyKwh);})
  ||value.hours.some(row=>!Array.isArray(row)||typeof row[0]!=='string'||!numeric(row[1])))throw Error('LOAD_PREVIEW_RESPONSE_INVALID');
 return value as unknown as LoadPreviewResult;
}
