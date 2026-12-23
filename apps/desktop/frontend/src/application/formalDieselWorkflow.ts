import {copyFormal,type FormalSimulationPort,type ProjectType} from './simulationPresets';
import type {ProductRecord} from './productCatalog';
import type {PreviewResult} from './loadConfigurations';
import {mapSceneLoadToPeriod,type ScenePeriod} from './scenePreviewWorkflow';
import {pvClassificationAxis} from './pvGenerationClassification';
export const dieselStrategies=[['EMERGENCY_BACKUP','应急备用'],['PEAK_SHAVING','削峰运行']] as const;
export type DieselStrategy=typeof dieselStrategies[number][0];
export type DieselPowerBasis='PRP'|'COP'|'ESP'|'EXPLICIT';
export const dieselOperatingFields=[['minStableLoadRatio','最低稳定负荷比例','比例0–1'],['maxOutputRatio','最大输出比例','比例0–1'],['capacityDerateFactor','容量降额系数','比例0–1'],['availabilityFactor','可用率','比例0–1'],['reserveRatio','备用比例','比例0–1'],['initialOnlineUnits','初始在线台数','台'],['fuelSlopeLPerKwh','燃油消耗斜率','L/kWh'],['fuelInterceptLPerHourPerOnlineUnit','单台在线固定油耗','L/台·h'],['startupFuelLPerStart','单次启动油耗','L/次']] as const;
export interface DieselEquipment {productId:string;configurationVersion:string;count:number;ratedPowerKw:string;powerBasis:DieselPowerBasis}
export type DieselParameters=Record<Exclude<typeof dieselOperatingFields[number][0],'initialOnlineUnits'>,string>&{initialOnlineUnits:number};
export interface DieselFormalRequest {contractVersion:'1.0.0';requestId:string;context:{scope:'TOOL';countryCode:string;projectType:ProjectType;sessionId:string};period:ScenePeriod;timestamps:string[];equipment:DieselEquipment;strategy:DieselStrategy;fuelSupplyMode:'CONTINUOUS';loadKwh:(string|null)[];outages:{start:string;endExclusive:string}[];noOutage:boolean;criticalLoadRatio:string|null;peakShavingLimitKw:string|null;parameters:DieselParameters;sources:Record<string,unknown>;overrides:Record<string,unknown>}
export interface DieselSummary {generationKwh:string;toLoadKwh:string;excessKwh:string;unservedKwh:string;requestedKwh:string;fuelLiters:string;runningHours:number;starts:number}
export interface DieselFormalResult {contractVersion:'1.0.0';methodVersion:'DIESEL_FORMAL_FIRST_YEAR_V1';requestId:string;context:DieselFormalRequest['context'];period:ScenePeriod;inputSha256:string;timestamps:string[];hourly:Record<keyof DieselSummary|'onlineUnits',(string|number)[]>;monthly:(DieselSummary&{month:string})[];annual:DieselSummary;missingIndexes:number[];warnings:string[];sources:Record<string,unknown>}
const scale=10n**24n;
export function dieselNumber(v:string,ratio=false,positive=false){
 if(!/^(0|[1-9]\d{0,29})(\.\d{1,24})?$/.test(v))throw Error('请补齐有效非负数值；缺项不会自动补为0。');
 const [w,f='']=v.split('.'),n=BigInt(w!)*scale+BigInt(f.padEnd(24,'0'));
 if(ratio&&n>scale||positive&&n===0n)throw Error('比例须在0–1之间，额定功率、最低/最大负荷比例及油耗斜率须大于0。');return n;
}
export function dieselProductPower(p:ProductRecord,basis:DieselPowerBasis):string|null{
 if(p.draft.category!=='DIESEL'||p.draft.parameters.kind!=='DIESEL'||p.ownership==='PLATFORM'&&p.status!=='PUBLISHED'||basis==='EXPLICIT')return null;
 const key={PRP:'primePowerKw',COP:'continuousPowerKw',ESP:'standbyPowerKw'} as const,value=p.draft.parameters[key[basis]];
 try{if(typeof value==='string'){dieselNumber(value,false,true);return value;}}catch{/* Missing/invalid is not inferred from another rating. */}return null;
}
/** Explicit, version-bound simulation input; never relabel it as manufacturer PRP. */
export function dieselPresetPower(p:ProductRecord,basis:DieselPowerBasis,profile:Record<string,unknown>|null|undefined):{ratedPowerKw:string|null;powerBasis:DieselPowerBasis}{
 const published=p.draft.category==='DIESEL'&&p.draft.parameters.kind==='DIESEL'&&(p.ownership!=='PLATFORM'||p.status==='PUBLISHED');
 if(!published)return {ratedPowerKw:null,powerBasis:basis};
 const product=dieselProductPower(p,basis);if(product!==null)return {ratedPowerKw:product,powerBasis:basis};
 const value=profile?.configurationVersion===p.configurationVersion?profile.ratedPowerKw:null;
 if(typeof value==='string'){try{dieselNumber(value,false,true);return {ratedPowerKw:value,powerBasis:'EXPLICIT'};}catch{/* Invalid assumptions remain missing. */}}
 return {ratedPowerKw:null,powerBasis:basis};
}
export interface DieselSelection extends Omit<DieselFormalRequest,'contractVersion'|'requestId'|'timestamps'|'fuelSupplyMode'|'loadKwh'> {sourcePeriod:ScenePeriod;load:PreviewResult|null;zeroLoad:boolean}
export function assembleDieselFormal(selection:DieselSelection):Omit<DieselFormalRequest,'requestId'>{
 const s=copyFormal(selection),timestamps=pvClassificationAxis(s.period);
 if(!Number.isSafeInteger(s.equipment.count)||s.equipment.count<1||!Number.isSafeInteger(s.parameters.initialOnlineUnits)||s.parameters.initialOnlineUnits<0||s.parameters.initialOnlineUnits>s.equipment.count)throw Error('请核对机组整数台数及初始在线台数。');
 dieselNumber(s.equipment.ratedPowerKw,false,true);
 for(const [key] of dieselOperatingFields)if(key!=='initialOnlineUnits')dieselNumber(s.parameters[key],['minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio'].includes(key),['minStableLoadRatio','maxOutputRatio','fuelSlopeLPerKwh'].includes(key));
 if(dieselNumber(s.parameters.minStableLoadRatio)>dieselNumber(s.parameters.maxOutputRatio))throw Error('最低稳定负荷比例不得大于最大输出比例。');
 if(s.strategy==='EMERGENCY_BACKUP'){dieselNumber(s.criticalLoadRatio??'',true);if(!s.noOutage&&!s.outages.length)throw Error('请填写停电区间，或明确选择无停电。');}
 else if(s.strategy==='PEAK_SHAVING')dieselNumber(s.peakShavingLimitKw??'');else throw Error('请选择已支持的运行策略。');
 if(s.noOutage&&s.outages.length)throw Error('无停电与停电区间不能同时选择。');
 for(const row of s.outages)if(!/^\d{4}-\d\d-\d\dT\d\d:00:00$/.test(row.start)||!/^\d{4}-\d\d-\d\dT\d\d:00:00$/.test(row.endExclusive)||row.start<s.period.start+'T00:00:00'||row.start>=row.endExclusive||row.endExclusive>s.period.endExclusive+'T00:00:00')throw Error('停电区间须在本业务年内且采用整点小时，开始含、结束不含。');
 let loadKwh:(string|null)[];
 if(s.zeroLoad)loadKwh=timestamps.map(()=>'0');
 else if(s.load)loadKwh=mapSceneLoadToPeriod(s.load,s.sourcePeriod,s.period).hours.map(r=>r[1]==null?null:String(r[1]));
 else throw Error('请先生成并采用负荷，或明确选择无负荷。');
 return {contractVersion:'1.0.0',context:s.context,period:s.period,timestamps,equipment:s.equipment,strategy:s.strategy,fuelSupplyMode:'CONTINUOUS',loadKwh,outages:s.outages,noOutage:s.noOutage,criticalLoadRatio:s.criticalLoadRatio,peakShavingLimitKw:s.peakShavingLimitKw,parameters:s.parameters,sources:s.sources,overrides:s.overrides};
}
export class FormalDieselSession {
 private generation=0;private activeId:string|null=null;
 constructor(private readonly port:FormalSimulationPort){}
 async cancel(){const previous=this.activeId;this.activeId=null;this.generation++;if(previous)await this.port.cancel(previous);}
 async run(input:Omit<DieselFormalRequest,'requestId'>):Promise<DieselFormalResult|null>{
  const ticket=++this.generation,previous=this.activeId,id=crypto.randomUUID();this.activeId=id;
  try{if(previous)await this.port.cancel(previous);if(ticket!==this.generation)return null;
   const result=await this.port.calculate<DieselFormalResult>('DIESEL_FORMAL_FIRST_YEAR_V1',id,{...copyFormal(input),requestId:id});return ticket===this.generation?result:null;
  }finally{if(ticket===this.generation)this.activeId=null;}
 }
}
