import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import schemaText from '../../../../../contracts/catalog/load-policy/v1/schema.json?raw';
import type {LocalProject} from '../infrastructure/desktopBridge';

export interface ProductionCalendarGroup {id:string;name:string;year:number;startDate:string;endDate:string;dates:string[]}
export interface ProductionCalendarYear {year:number;sourceKind?:'MANUAL'|'SIMULATED';documentNumber:string;publishedDate:string|null;sourceUrl:string|null;evidenceUrl:string|null;coverageStatus:'COMPLETE';holidays:string[];adjustedWorkdays:string[];holidayGroups:ProductionCalendarGroup[]}
export interface ProductionCalendar {countryCode:string;calendarVersion:string;years:ProductionCalendarYear[]}


export interface LoadPolicySnapshot {
 policyId:string; policyVersion:string; loadAlgorithmVersion:'5.0.0';
 initializationAlgorithm:'SHA256_TRIANGLE_V1'; distribution:'SYMMETRIC_TRIANGLE'; ratioDecimalPlaces:6;
 afternoon:{low:string;high:string}; evening:{low:string;high:string}; night:{low:string;high:string};
 monthly?:{low:string;high:string};
}
export interface ProductionSettings {shiftType:string;restLoadRatio:string;weekendRatio:string;statutoryHolidayRatio:string;statutoryHolidayEnabled:boolean;weeklyRestType:'无休'|'单休'|'双休';holidaySelections?:Record<string,boolean>;shifts:{id:'morning'|'afternoon'|'evening'|'night';enabled:boolean;startHour:number;endHour:number;baseLoadRatioPercent?:string;newProjectRandomAmplitudePercent?:string}[]}
export interface LoadDefaults {configurationInfo?:{description:string;shiftCategory:'正常白班'|'白班+晚班'|'晚班+夜班'|'三班两倒'|'其他排班'};productionSchedule:{normalDailyVariation:string;normalHourlyVariation:string;holidayDailyVariation:string;holidayHourlyVariation:string;nonProductionLoadRatio:string};monthlyProfile?:{profileId:'NATIONAL_GENERAL_CI_MONTHLY_PROFILE_V1';baseRatiosPercent:string[];newProjectRandomAmplitudePercent?:string[]};productionCalendar?:ProductionCalendar;productionSettings?:ProductionSettings}
export interface CurrentLoadPolicy {contractVersion:'1.0.0';countryCode:string;scope:{scopeType:'GLOBAL';ownerOemId:null};status:'PUBLISHED'|'MISSING';revision:number;policySnapshot:LoadPolicySnapshot|null;defaultParameters:LoadDefaults|null}
export interface PublishedLoadInitialization {operationId:string;countryCode:string;policySnapshot:LoadPolicySnapshot;defaultParameters:LoadDefaults}
const ajv=new Ajv2020({strict:true});addFormats(ajv);
const validate=ajv.compile(JSON.parse(schemaText));

const calendarSchema=JSON.parse(schemaText);
const validateCalendar=ajv.compile({$schema:calendarSchema.$schema,$defs:calendarSchema.$defs,$ref:'#/$defs/ProductionCalendar'});
/** Source integrity only, not day classification or defaults. */
export function parseProductionCalendar(raw:unknown):ProductionCalendar {
 if(!validateCalendar(raw))throw new Error('LOAD_CALENDAR_INVALID');
 const value=raw as ProductionCalendar;
 if(new Set(value.years.map(row=>row.year)).size!==value.years.length)throw new Error('LOAD_CALENDAR_INVALID');
 if(value.calendarVersion==='CN_PUBLIC_HOLIDAYS_2025_2026_V1'&&(value.countryCode!=='CN'||value.years.length!==2||!value.years.some(row=>row.year===2025)||!value.years.some(row=>row.year===2026)))throw new Error('LOAD_CALENDAR_INVALID');
 for(const row of value.years){
  if(row.sourceKind==='MANUAL'&&value.calendarVersion!=='USER_PRODUCTION_CALENDAR_V1'||row.sourceKind===undefined&&(!row.documentNumber||row.publishedDate===null||row.sourceUrl===null||row.evidenceUrl===null))throw new Error('LOAD_CALENDAR_INVALID');
  if(row.sourceKind==='SIMULATED'&&(value.countryCode!=='CN'||!['SIMULATED_CN_FIXED_V1','USER_PRODUCTION_CALENDAR_V1'].includes(value.calendarVersion)||row.documentNumber||[row.publishedDate,row.sourceUrl,row.evidenceUrl].some(v=>v!==null)))throw new Error('LOAD_CALENDAR_INVALID');
  const holidays=new Set(row.holidays),workdays=new Set(row.adjustedWorkdays),groups=new Set<string>(),ids=new Set<string>(),yearPrefix=String(row.year).padStart(4,'0')+'-';
  if([...holidays,...workdays].some(date=>!date.startsWith(yearPrefix))||[...workdays].some(date=>holidays.has(date)))throw new Error('LOAD_CALENDAR_INVALID');
  for(const group of row.holidayGroups){
   const dates=[...group.dates].sort();
   if(group.year!==row.year||!group.id.startsWith(value.countryCode+'-'+row.year+'-')||ids.has(group.id)
     ||dates[0]!==group.startDate||dates.at(-1)!==group.endDate
     ||dates.some(date=>!date.startsWith(yearPrefix)||groups.has(date)))throw new Error('LOAD_CALENDAR_INVALID');
   ids.add(group.id);dates.forEach(date=>groups.add(date));
  }
  if(groups.size!==holidays.size||[...groups].some(date=>!holidays.has(date)))throw new Error('LOAD_CALENDAR_INVALID');
 }
 return structuredClone(value);
}

export function parseLoadPolicy(raw:unknown,country:string):CurrentLoadPolicy {
 if(!validate(raw))throw new Error('LOAD_POLICY_RESPONSE_INVALID');
 const value=raw as CurrentLoadPolicy;
 if(value.policySnapshot){
  const p=value.policySnapshot;
  for(const r of [p.afternoon,p.evening,p.night,...(p.monthly?[p.monthly]:[])])if(Number(r.low)>Number(r.high)||!Number.isFinite(Number(r.high)))throw new Error('LOAD_POLICY_RESPONSE_INVALID');
  if(p.monthly&&Number(p.monthly.low)<=0)throw new Error('LOAD_POLICY_RESPONSE_INVALID');
 }
 if(value.defaultParameters?.productionCalendar){
  try{if(parseProductionCalendar(value.defaultParameters.productionCalendar).countryCode!==country)throw new Error();}
  catch{throw new Error('LOAD_POLICY_RESPONSE_INVALID');}
 }
 if(value.countryCode!==country||!Number.isSafeInteger(value.revision)||(value.status==='PUBLISHED'&&value.policySnapshot?.policyVersion!==String(value.revision)))throw new Error('LOAD_POLICY_RESPONSE_INVALID');
 if(Object.keys(value.defaultParameters?.productionSettings?.holidaySelections??{}).some(k=>!k.startsWith(country+'-')))throw new Error('LOAD_POLICY_RESPONSE_INVALID');
 return structuredClone(value);
}
interface CreationPort {read(country:string):Promise<unknown>;create(kind:LocalProject['projectKind'],body?:PublishedLoadInitialization):Promise<LocalProject>}
/** One creation attempt owns one operation id and one publication, including storage retries. */
export class LoadProjectCreation {
 private readonly operationId:string;
 private identity:string|null=null;
 private prepared:PublishedLoadInitialization|null=null;
 private invalidated=false;
 private busy=false;
 constructor(private readonly port:CreationPort,operationId:()=>string=()=>crypto.randomUUID(),
  private readonly requirePublished=false){this.operationId=operationId();}
 invalidate():void {this.invalidated=true;this.prepared=null;}
 private current():void {if(this.invalidated)throw new Error('LOAD_POLICY_STALE_OPERATION');}
 async create(kind:LocalProject['projectKind'],country:string):Promise<LocalProject>{
  this.current();if(this.busy)throw new Error('LOAD_CREATION_BUSY');
  const identity=JSON.stringify([kind,country]);if(this.identity!==null&&this.identity!==identity)throw new Error('LOAD_POLICY_STALE_OPERATION');this.identity=identity;
  this.busy=true;
  try {
   if(!this.prepared){
    const raw=await this.port.read(country);this.current();const policy=parseLoadPolicy(raw,country);
    if(policy.status==='MISSING'||!policy.policySnapshot||!policy.defaultParameters){
     if(this.requirePublished)throw Error('LOAD_POLICY_MISSING');
     this.current();const result=await this.port.create(kind,undefined);this.current();return result;
    }
    this.prepared={operationId:this.operationId,countryCode:country,policySnapshot:policy.policySnapshot,defaultParameters:policy.defaultParameters};
   }
   this.current();const result=await this.port.create(kind,structuredClone(this.prepared));this.current();return result;
  } finally {this.busy=false;}
 }
}
