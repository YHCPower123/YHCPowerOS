import type {FormalSimulationPort,ProjectType,PresetRelease} from './simulationPresets';
import {copyFormal} from './simulationPresets';
import {assembleSceneHourlyInputs,assembleSceneStorageEstimateRequest,readSceneTariffPrices,readSceneStorageEstimateSpotPrices,
 type SceneStorageEstimateSelection,type SceneStorageSourceSelection} from './scenePreviewWorkflow';
import {sceneStorageEstimateInputHash} from '../infrastructure/scenePreviewBridge';
import type {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import type {SpotPricePort} from './spotPriceLibrary';
import type {PvBandClassification,PvHistoricalSpotClassification} from './pvGenerationClassification';
import type {StorageResourceReservation} from './storageEconomicSettlement';

export interface StorageLifecycle{operatingYears:number;cycleLife:string;cyclesPerPercent:string;replacementMode:'SOH_THRESHOLD'|'CUMULATIVE_EFC';sohThreshold:string;confidenceRatio:string}
export interface StorageFormalRequest{
 contractVersion:'1.0.0'|'1.1.0'|'1.2.0';chargingStrategy?:import('./storageCooperation').StorageChargingStrategy;requestId:string;context:{scope:'TOOL';countryCode:string;projectType:ProjectType;sessionId:string};
 operationMode?:'LOAD'|'GRID';resourceReservations?:StorageResourceReservation[];
 input:ReturnType<typeof assembleSceneStorageEstimateRequest>;capacityKwh:string;
 cable:{contractVersion:'1.0.0';profile:PresetRelease;overrides:{oneWayLengthM:string}};
 lifecycle:StorageLifecycle;classification:PvBandClassification|null;confidenceClassification:PvHistoricalSpotClassification|null;
}
export interface StorageMonth{month:string;chargeKwh:string;dischargeKwh:string;confidenceRatio:string|null;chargeByBandKwh:string[]|null;dischargeByBandKwh:string[]|null}
export interface StorageYear{year:number;chargeKwh:string;dischargeKwh:string;cycles:string;dailyCycles:string;startSoh:string;endSoh:string;cumulativeCycles:string;replacedAtStart:boolean;replacementNextYear:boolean;confidenceRatio:string|null;peakCapabilityKw:string|null;months:StorageMonth[]}
export interface StorageFormalResult{contractVersion:'1.0.0'|'1.1.0'|'1.2.0';chargingStrategy?:import('./storageCooperation').StorageChargingStrategy;operationMode?:'LOAD'|'GRID';resourceReservations?:StorageResourceReservation[];resourceSummary?:{energyKwh:string;chargePowerKw:string;dischargePowerKw:string}[];methodVersion:'STORAGE_FORMAL_FIRST_YEAR_V1';requestId:string;context:StorageFormalRequest['context'];inputSha256:string;period:{start:string;endExclusive:string};capacityKwh:string;chargeCableLossRatio:string;dischargeCableLossRatio:string;initialBatteryKwh:string;finalBatteryKwh:string;batteryDifferenceKwh:string;annual:StorageYear[];replacementYears:number[];warnings:string[]}

// Same adjacent-integer interaction as PV, in kWh rather than kWp/Wp.
function storageDecimal(value:string):bigint{
 if(!/^(?:0|[1-9]\d{0,23})(?:\.\d{1,12})?$/.test(value))throw Error('STORAGE_CAPACITY_INVALID');
 const [whole,part='']=value.split('.'),scaled=BigInt(whole!)*10n**12n+BigInt(part.padEnd(12,'0'));
 if(scaled<=0n)throw Error('STORAGE_CAPACITY_INVALID');return scaled;
}
function decimalText(value:bigint,places:number){
 const scale=10n**BigInt(places),tail=(value%scale).toString().padStart(places,'0').replace(/0+$/,'');
 return (value/scale).toString()+(tail?'.'+tail:'');
}
export function storageDeviceQuantity(capacity:string,ratedKwh:string,places:1|2|4=4){
 const n=storageDecimal(capacity),d=storageDecimal(ratedKwh);
 const scale=10n**BigInt(places);
 return {display:decimalText((n*scale+d/2n)/d,places),integer:n%d===0n,canDecrease:n>d};
}
export function adjustStorageCapacity(capacity:string,ratedKwh:string,direction:'UP'|'DOWN'){
 const n=storageDecimal(capacity),d=storageDecimal(ratedKwh),floor=n/d;
 if(direction!=='UP'&&direction!=='DOWN')throw Error('STORAGE_CAPACITY_DIRECTION');
 const count=direction==='UP'?floor+1n:n%d===0n?floor-1n:floor;
 if(count<=0n)throw Error('STORAGE_CAPACITY_MINIMUM');
 const value=decimalText(count*d,12);storageDecimal(value);return value;
}
export function storageReplacementNotice(result:StorageFormalResult){
 const actual=result.replacementYears.map(n=>`第${n}年年初更换`);
 const last=result.annual.at(-1);
 if(last?.replacementNextYear){
  actual.push(`第${last.year}年达到阈值，计划第${last.year+1}年年初更换，已超出运营期`);
 }
 return actual.length?actual.join('；'):'运营期内未达到阈值';
}

/** Same classified reads and assembly as seven-tier sizing, no capacity search. */
export async function assembleStorageFormalInput(selection:SceneStorageEstimateSelection,choice:SceneStorageSourceSelection['prices'],ports:{catalog:CatalogQueryWorkflow|null;spot:SpotPricePort|null}){
 const pinned=copyFormal(selection),pricing=copyFormal(choice),source=pinned.future?.sourcePeriod??pinned.period;
 let priceCnyPerKwh:(string|null)[],releaseIds:Record<string,unknown>;
 if(pricing.kind==='TARIFF'){
  if(!ports.catalog||pricing.selection.scope.countryCode!==pinned.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
  const read=await readSceneTariffPrices(ports.catalog,pinned.period,pricing.selection,pinned.future);priceCnyPerKwh=read.priceCnyPerKwh;releaseIds=read.releaseIds;
 }else{
  if(!ports.spot||pricing.context.countryCode!==pinned.countryCode)throw Error('SCENE_PREVIEW_COUNTRY_MISMATCH');
  const hourly=assembleSceneHourlyInputs(pinned.load,source,pinned.transformer);
  const read=await readSceneStorageEstimateSpotPrices(ports.spot,pricing.context,hourly,pricing.releaseIds);
  releaseIds=read.releaseIds;
  // Existing month/day/hour mapping; missing source is not a zero price.
  const byCalendar=new Map(read.timestamps.map((stamp,index)=>[stamp.slice(5),read.priceCnyPerKwh[index]!]));
  const axis=assembleSceneStorageEstimateRequest(pinned,{kind:pricing.kind,sourceIdentity:'ASSEMBLY',priceCnyPerKwh:read.priceCnyPerKwh}).timestamps;
  priceCnyPerKwh=axis.map(stamp=>byCalendar.get(stamp.slice(5))??null);
 }
 const sourceIdentity=await sceneStorageEstimateInputHash({country:pinned.countryCode,selection:pricing,releases:releaseIds,future:pinned.future??null});
 return assembleSceneStorageEstimateRequest(pinned,{kind:pricing.kind,sourceIdentity,priceCnyPerKwh});
}

export class FormalStorageSession{
 private generation=0;private activeId:string|null=null;
 constructor(private readonly port:FormalSimulationPort){}
 async cancel(){const previous=this.activeId;this.activeId=null;this.generation++;if(previous)await this.port.cancel(previous);}
 async run(selection:Omit<StorageFormalRequest,'requestId'>):Promise<StorageFormalResult|null>{
  const ticket=++this.generation,previous=this.activeId,id=crypto.randomUUID();this.activeId=id;
  try{if(previous)await this.port.cancel(previous);if(ticket!==this.generation)return null;
   const result=await this.port.calculate<StorageFormalResult>('STORAGE_FORMAL_FIRST_YEAR_V1',id,{...copyFormal(selection),requestId:id});
   return ticket===this.generation?result:null;
  }finally{if(ticket===this.generation)this.activeId=null;}
 }
}
