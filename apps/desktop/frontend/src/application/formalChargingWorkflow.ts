import {copyFormal,type FormalSimulationPort,type ProjectType} from './simulationPresets';
import type {ProductRecord} from './productCatalog';
import type {PreviewResult} from './loadConfigurations';
import {mapSceneLoadToPeriod,type ScenePeriod} from './scenePreviewWorkflow';
import {pvClassificationAxis} from './pvGenerationClassification';
import {Exact} from './economicDecimal';
export const chargingKinds=[['SUPER','超充'],['FAST','快充'],['SLOW','慢充']] as const;
export const chargingStrategies=[['IMMEDIATE','即时充电'],['LOW_PRICE_FIRST','低价优先'],['PEAK_SHAVING','削峰充电']] as const;
export type ChargingStrategy=typeof chargingStrategies[number][0];
export type ChargingKind=typeof chargingKinds[number][0];
export const chargingCurveFields=[['weekdayDemandWeights','工作日需求权重'],['weekendDemandWeights','周末需求权重'],['weekdayAvailability','工作日可充电系数'],['weekendAvailability','周末可充电系数']] as const;
export const chargingEquipmentFields=[['equivalentEfficiency','等效充电效率'],['effectivePowerRatio','有效功率比例'],['availability','设备可用率']] as const;
export type ChargingCurve=typeof chargingCurveFields[number][0];
export interface ChargingEquipment {kind:ChargingKind;productId:string;configurationVersion:string;count:number;ratedPowerKw:string;powerSide:'GRID'|'BATTERY';equivalentEfficiency:string;effectivePowerRatio:string;availability:string}
export interface ChargingFormalRequest {
 contractVersion:'1.0.0';requestId:string;context:{scope:'TOOL';countryCode:string;projectType:ProjectType;sessionId:string};period:ScenePeriod;timestamps:string[];
 equipment:ChargingEquipment[];demand:Record<ChargingCurve,string[]>&{dailySessions:string[];energyPerSessionKwh:string[]};
 strategy:ChargingStrategy;baseLoadKwh:(string|null)[];importLimitKw:string;auxiliary:{enabled:boolean;powerKw:string|null};prices:(string|null)[]|null;
 sources:Record<string,unknown>;overrides:Record<string,unknown>;
}
export interface ChargingSummary {requestedKwh:string;deliveredKwh:string;unmetKwh:string;gridKwh:string;lossKwh:string;auxiliaryKwh:string;peakSiteKw:string;satisfactionRatio:string|null;utilizationRatio:string|null;limitedHours:number;limitedKwh:string}
export interface ChargingFormalResult {contractVersion:'1.0.0';methodVersion:'CHARGING_FORMAL_FIRST_YEAR_V1';requestId:string;context:ChargingFormalRequest['context'];period:ScenePeriod;inputSha256:string;timestamps:string[];hourly:Record<'gridKwh'|'deliveredKwh'|'lossKwh'|'siteLoadKw',string[]>;daily:{date:string;requestedKwh:string;deliveredKwh:string;unmetKwh:string}[];monthly:(ChargingSummary&{month:string})[];annual:ChargingSummary;missingIndexes:number[];warnings:string[];sources:Record<string,unknown>}
const scale=10n**24n;
export function chargingDecimal(value:string,ratio=false,positive=false):string {
 if(!/^(0|[1-9]\d{0,29})(\.\d{1,24})?$/.test(value))throw Error('请填写完整、有效的非负数值。');
 const [whole,fraction='']=value.split('.'),n=BigInt(whole!)*scale+BigInt(fraction.padEnd(24,'0'));
 if(ratio&&n>scale||positive&&n===0n)throw Error('比例须在0–1之间，效率和设备功率须大于0。');return value;
}
/** Working-input conversion only. The professional contract still takes station sessions/day. */
export function chargingDailySessions(perPile:string,count:number):string{
 chargingDecimal(perPile);if(!Number.isSafeInteger(count)||count<0)throw Error('请核对设备整数台数。');
 return chargingDecimal(Exact.of(perPile).mul(String(count)).mul('2').text());
}
export function chargingPerPileSessions(values:Record<string,unknown>):string|null{
 try{
  if(Object.hasOwn(values,'dailySessionsPerPile'))return chargingDecimal(String(values.dailySessionsPerPile));
  if(!Number.isSafeInteger(values.count)||Number(values.count)<=0)return null;
  return Exact.of(chargingDecimal(String(values.dailySessions))).div(String(values.count)).div('2').text(24);
 }catch{return null;}
}
export function chargingDemandEdit(values:Record<string,unknown>,key:string,value:unknown):Record<string,unknown>{
 const next={...values,[key]:value};
 if(key==='dailySessionsPerPile'){
  next.dailySessions=value==null||!Number.isSafeInteger(next.count)||Number(next.count)<0?null:chargingDailySessions(String(value),Number(next.count));
 }else if(key==='count'&&Number.isSafeInteger(value)&&Number(value)>=0){
  if(Object.hasOwn(values,'dailySessionsPerPile'))next.dailySessions=values.dailySessionsPerPile==null?null:chargingDailySessions(String(values.dailySessionsPerPile),Number(value));
  else if(Number.isSafeInteger(values.count)&&Number(values.count)>0){
   try{
    // Preserve the legacy exact station value on load and across positive count edits.
    next.dailySessions=chargingDecimal(Exact.of(chargingDecimal(String(values.dailySessions))).mul(String(value)).div(String(values.count)).text(24));
    if(value===0)next.dailySessionsPerPile=chargingPerPileSessions(values);
   }catch{/* Unmappable historical inputs stay intact until explicitly edited. */}
  }
 }
 return next;
}
export function readChargingCurve(text:string,weights:boolean):string[]{
 const rows=text.trim().split(/[，,;；\s]+/);if(rows.length!==24)throw Error('请补齐24个小时参数（0–23时）。');
 let sum=0n;for(const row of rows){chargingDecimal(row,true);const [w,f='']=row.split('.');sum+=BigInt(w!)*scale+BigInt(f.padEnd(24,'0'));}
 if(weights&&sum!==scale)throw Error('24小时需求权重之和必须为1。');return rows;
}
export function chargingProductPower(record:ProductRecord):(Pick<ChargingEquipment,'ratedPowerKw'|'powerSide'>&{referenceNote?:string})|null {
 const p=record.draft.parameters;if(record.draft.category!=='CHARGING'||p.kind!=='CHARGING'||record.ownership==='PLATFORM'&&record.status!=='PUBLISHED')return null;
 const valid=(n:unknown):n is string=>{try{return typeof n==='string'&&!!chargingDecimal(n,false,true);}catch{return false;}};
 if(valid(p.ratedInputPowerKw))return {ratedPowerKw:p.ratedInputPowerKw,powerSide:'GRID'};
 const candidates=[p.ratedOutputPowerKw,p.hostPowerKw].filter(valid);
 if(!candidates.length){
  // Explicitly approved acceptance reference only; a pricing base is not a general rated-power fallback.
  const price=record.draft.price,quantity=price.basisQuantity;
  if(record.ownership==='PLATFORM'&&record.productId==='FC-F-001'&&record.draft.model==='FC-F-001'&&valid(quantity)){
   const [whole,fraction='']=quantity.split('.'),units=BigInt(whole!)*scale+BigInt(fraction.padEnd(24,'0'));
   if((price.basisUnit==='W'&&units===240000n*scale)||(price.basisUnit==='kW'&&units===240n*scale))
    return {ratedPowerKw:'240',powerSide:'BATTERY',referenceNote:'参考产品规格 240 kW，可以修改，只用于本次测算。'};
  }
  return null;
 }
 const exact=(v:string)=>{const [w,f='']=v.split('.');return BigInt(w!)*scale+BigInt(f.padEnd(24,'0'));};
 const value=candidates.reduce((a,b)=>exact(a)<=exact(b)?a:b);return {ratedPowerKw:value,powerSide:'BATTERY'};
}
export interface ChargingSelection extends Record<ChargingCurve,string[]> {
 context:ChargingFormalRequest['context'];period:ScenePeriod;sourcePeriod:ScenePeriod;equipment:ChargingEquipment[];
 dailySessions:string;energyPerSessionKwh:string;strategy:ChargingStrategy;load:PreviewResult|null;zeroLoad:boolean;importLimitKw:string;
 auxiliary:ChargingFormalRequest['auxiliary'];prices:(string|null)[]|null;sources:Record<string,unknown>;overrides:Record<string,unknown>;
}
export function mapChargingPrices(sourcePeriod:ScenePeriod,targetPeriod:ScenePeriod,values:readonly (string|null)[]):(string|null)[]{
 const source=pvClassificationAxis(sourcePeriod),target=pvClassificationAxis(targetPeriod);
 if(values.length!==source.length)throw Error('CHARGING_PRICE_REQUIRED');
 const indexed=new Map(source.map((stamp,i)=>[stamp.slice(5),values[i]!]));
 return target.map(stamp=>{const key=stamp.slice(5);if(!indexed.has(key))throw Error('CHARGING_PRICE_REQUIRED');return indexed.get(key)!;});
}
export function assembleChargingFormal(selection:ChargingSelection):Omit<ChargingFormalRequest,'requestId'> {
 const s=copyFormal(selection),timestamps=pvClassificationAxis(s.period);
 chargingDecimal(s.dailySessions);chargingDecimal(s.energyPerSessionKwh);chargingDecimal(s.importLimitKw);
 for(const [key] of chargingCurveFields)readChargingCurve(s[key].join(','),key.endsWith('Weights'));
 if(s.auxiliary.enabled)chargingDecimal(s.auxiliary.powerKw??'');
 for(const row of s.equipment){if(!Number.isSafeInteger(row.count)||row.count<0||!chargingKinds.some(([key])=>key===row.kind))throw Error('请核对设备类型与整数台数。');
  chargingDecimal(row.ratedPowerKw,false,true);for(const [key] of chargingEquipmentFields)chargingDecimal(row[key],true,key==='equivalentEfficiency');
 }
 let baseLoadKwh:(string|null)[];
 if(s.zeroLoad)baseLoadKwh=timestamps.map(()=>'0');
 else if(s.load)baseLoadKwh=mapSceneLoadToPeriod(s.load,s.sourcePeriod,s.period).hours.map(row=>String(row[1]));
 else throw Error('CHARGING_BASE_LOAD_REQUIRED');
 if(s.strategy==='LOW_PRICE_FIRST'&&(!s.prices||s.prices.length!==8760||s.prices.some(p=>p===null)))throw Error('CHARGING_PRICE_REQUIRED');
 return {contractVersion:'1.0.0',context:s.context,period:s.period,timestamps,equipment:s.equipment,
  demand:{dailySessions:Array(365).fill(s.dailySessions),energyPerSessionKwh:Array(365).fill(s.energyPerSessionKwh),weekdayDemandWeights:s.weekdayDemandWeights,weekendDemandWeights:s.weekendDemandWeights,weekdayAvailability:s.weekdayAvailability,weekendAvailability:s.weekendAvailability},
  strategy:s.strategy,baseLoadKwh,importLimitKw:s.importLimitKw,auxiliary:s.auxiliary,prices:s.strategy==='LOW_PRICE_FIRST'?s.prices:null,sources:s.sources,overrides:s.overrides};
}
export class FormalChargingSession {
 private generation=0;private activeId:string|null=null;
 constructor(private readonly port:FormalSimulationPort){}
 async cancel(){const previous=this.activeId;this.activeId=null;this.generation++;if(previous)await this.port.cancel(previous);}
 async run(input:Omit<ChargingFormalRequest,'requestId'>):Promise<ChargingFormalResult|null>{
  const ticket=++this.generation,previous=this.activeId,id=crypto.randomUUID();this.activeId=id;
  try{if(previous)await this.port.cancel(previous);if(ticket!==this.generation)return null;
   const result=await this.port.calculate<ChargingFormalResult>('CHARGING_FORMAL_FIRST_YEAR_V1',id,{...copyFormal(input),requestId:id});
   return ticket===this.generation?result:null;
  }finally{if(ticket===this.generation)this.activeId=null;}
 }
}
