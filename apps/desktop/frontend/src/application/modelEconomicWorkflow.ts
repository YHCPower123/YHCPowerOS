import {storageIncomeTreatments} from './storageEconomicSettlement';
import {annualSettlementProfile} from './couplingAnnualSettlement';
import {storageCooperationFromProfile} from './storageCooperation';
import type {EsgMarketRecord,EsgMarketList} from './esgMarketReferenceWorkflow';
import {Exact} from './economicDecimal';
import {settleStorageOperations,type StorageEconomicOptions,type StorageExactConfiguration,type StorageResourceReservation} from './storageEconomicSettlement';
import {settleModelEconomics,settlePvAnnualDetails,preparePvEconomics,prepareChargingEconomics,settleChargingDetails,prepareDieselEconomics,settleDieselDetails,type PreparedDieselEconomics,type PreparedChargingEconomics,type PvExportSettlementOptions,type PreparedPvEconomics,type CarbonMonth,type EconomicBasis,type EconomicYear,type EconomicPrices,type MechanismAdjustment,type ModelCode} from './modelEconomicSettlement';
import type {EconomicProfile} from './modelEconomicDefaults';
import type {SpotPricePort,SpotContext} from './spotPriceLibrary';
import type {PvHistoricalSpotClassification,PvBandClassification} from './pvGenerationClassification';
import type {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import type {CatalogContentScope,CatalogRecord,ResolvedCatalogValue} from './catalogTypes';
import {validateResidentialRecord,validateResidentialSelection,validateResidentialOverrides,type ResidentialOverrides} from './residentialTariff';
import type {SelectedPriceValue} from './workingDraft';
import type {SceneTariffSelection,SceneTariffMonthFacts} from './scenePreviewWorkflow';
/** Finance uses original minute-weighted prices, never the four-place dispatch projection. */
export function economicPurchaseProjection(facts:Record<string,SceneTariffMonthFacts|null>,sourceAxis:readonly string[],targetAxis:readonly string[]){
 const tiers=['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY'];
 const daily=new Map<string,{purchase:(Exact|null)[];counts:number[][];rates:(string|null)[][];noPeriodBands:boolean[]}>();
 for(const month of new Set(sourceAxis.map(s=>s.slice(0,7)))){
  const day={purchase:Array<Exact|null>(24).fill(null),counts:Array.from({length:24},()=>[0,0,0,0,0]),rates:Array.from({length:24},()=>Array<string|null>(5).fill(null)),noPeriodBands:Array<boolean>(5).fill(false)};daily.set(month,day);
  const f=facts[month];if(!f)continue;
  if(f.currency!=='CNY'||f.energyUnit!=='CNY/kWh')throw Error('ECONOMIC_PURCHASE_SOURCE_INVALID');
  const rates=new Map<string,string|null>();for(const r of f.rates){if(rates.has(r.tierCode)||!tiers.includes(r.tierCode))throw Error('ECONOMIC_PURCHASE_SOURCE_INVALID');if(r.energyPrice!==null)Exact.of(r.energyPrice);rates.set(r.tierCode,r.energyPrice);}
  const minutes=Array<number>(1440).fill(-1);
  for(const p of f.periods.filter(p=>p.month===Number(month.slice(5)))){
   const band=tiers.indexOf(p.tierCode);if(p.dayTypeCode!=='ALL_DAYS'||band<0||!Number.isInteger(p.startMinute)||!Number.isInteger(p.endMinute)||p.startMinute<0||p.endMinute>1440||p.endMinute<=p.startMinute)throw Error('ECONOMIC_PURCHASE_SOURCE_INVALID');
   for(let m=p.startMinute;m<p.endMinute;m++){if(minutes[m]!==-1)throw Error('ECONOMIC_PURCHASE_SOURCE_INVALID');minutes[m]=band;}
  }
  // Only a complete published day proves that a monthly band does not exist.
  // Missing months, uncovered minutes and missing prices remain unknown.
  if(minutes.every(b=>b>=0)){const present=new Set(minutes);day.noPeriodBands=tiers.map((_,b)=>!present.has(b));}
  for(let h=0;h<24;h++){
   let sum=Exact.of('0'),complete=true;
   for(let m=h*60;m<(h+1)*60;m++){const b=minutes[m]!;if(b<0){complete=false;continue;}day.counts[h]![b]!++;const value=rates.get(tiers[b]!)??null;day.rates[h]![b]=value;if(value===null)complete=false;else sum=sum.add(value);}
   day.purchase[h]=complete?sum.div('60'):null;
  }
 }
 const source=new Map(sourceAxis.map(t=>[t.slice(5),t]));if(source.size!==sourceAxis.length)throw Error('ECONOMIC_PURCHASE_AXIS_INVALID');
 const rows=targetAxis.map(t=>{const s=source.get(t.slice(5));if(!s)throw Error('ECONOMIC_PURCHASE_AXIS_INVALID');return {day:daily.get(s.slice(0,7))!,hour:Number(s.slice(11,13))};});
 return {purchase:rows.map(r=>r.day.purchase[r.hour]!),purchaseBands:{minuteCounts:rows.map(r=>r.day.counts[r.hour]!),rates:rows.map(r=>r.day.rates[r.hour]!),noPeriodBands:rows.map(r=>r.day.noPeriodBands)}};
}
export async function readEconomicPurchasePrices(workflow:CatalogQueryWorkflow,selection:Omit<SceneTariffSelection,'releaseIds'>,businessMonth:string):Promise<Record<number,EconomicPrices>>{
 const {futureScenePeriod,readChargingTariffPrices}=await import('./scenePreviewWorkflow');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(businessMonth))throw Error('ECONOMIC_PURCHASE_AXIS_INVALID');
 const sourcePeriod={start:String(Number(businessMonth.slice(0,4))-1)+businessMonth.slice(4)+'-01',endExclusive:businessMonth+'-01'},target=futureScenePeriod(businessMonth);
 const data=await readChargingTariffPrices(workflow,target,selection,{asOfBusinessMonth:businessMonth,sourcePeriod},true);
 if(!data.facts||!data.sourceTimestamps)throw Error('ECONOMIC_PURCHASE_SOURCE_INVALID');
 return {1:{...economicPurchaseProjection(data.facts,data.sourceTimestamps,data.timestamps),taxInclusive:selection.dimensions.taxIncluded===true?true:selection.dimensions.taxIncluded===false?false:null,
  source:{kind:'PUBLIC_PURCHASE_TOU_REFERENCE',sourcePeriod,targetPeriod:target,selection:data.selection,releaseIds:data.releaseIds,mappingRule:'REFERENCE_MONTH_DAY_HOUR_DROP_FEB29_V1'}}};
}
export interface EconomicSnapshot {dischargeEfficiency?:string;result:unknown;capacity:string;materials?:EconomicMaterial[];classification?:PvBandClassification|null;residential?:boolean}
export interface ResidentialPriceChoices {records:CatalogRecord[];referenceMonth:string;source:unknown}
/** Only the classified authoritative API supplies current resident records. No proxy-price fallback. */
export async function readResidentialPriceChoices(workflow:CatalogQueryWorkflow,scope:CatalogContentScope,region:{provinceObjectId:string;cityObjectId?:string|null;countyObjectId?:string|null},month:string,voltageKv:string):Promise<ResidentialPriceChoices>{
 const missing=(status:string):ResidentialPriceChoices=>({records:[],referenceMonth:month,source:{kind:'PUBLISHED_RESIDENTIAL_REFERENCE',selectionStatus:status}});
 if(!/^\d+(?:\.\d+)?$/.test(voltageKv)||Exact.of(voltageKv).compare('0')<=0||Exact.of(voltageKv).compare('1')>=0)return missing('RESIDENTIAL_VOLTAGE_REQUIRED');
 const geo=await workflow.geo(scope,{priceAreaObjectId:'',month,dimensions:{provinceObjectId:region.provinceObjectId,...(region.cityObjectId?{cityObjectId:region.cityObjectId}:{}),...(region.countyObjectId?{countyObjectId:region.countyObjectId}:{}),catalogType:'tou-plans'}});
 if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)throw Error('RESIDENTIAL_AREA_REQUIRED');
 const area=geo.response.priceAreaObjectId,entry=await workflow.query(scope,{catalogType:'retail-tou-tariffs',priceAreaObjectId:area,month,dimensions:{voltageKv,timeOfUse:false,regionObjectId:region.countyObjectId||region.cityObjectId||region.provinceObjectId}});
 const response=entry.response;
 if(response.projection!=='business-1'||response.countryCode!==scope.countryCode||response.priceAreaObjectId!==area||response.billingPeriod!==month)throw Error('RESIDENTIAL_SOURCE_INVALID');
 const record=response.status==='RESOLVED'?response.record:null;
 if(record&&(!validateResidentialRecord(record)||record.data.countryCode!==scope.countryCode||record.data.priceAreaObjectId!==area||record.data.currency!=='CNY'
   ||record.data.effectiveFromMonth>month||record.data.effectiveToMonthExclusive!==null&&month>=record.data.effectiveToMonthExclusive))throw Error('RESIDENTIAL_SOURCE_INVALID');
 const records=record&&record.data.seasons.some((s:any)=>s.tiers.some((t:any)=>t.allDayPrice.status!=='NOT_APPLICABLE'))?[JSON.parse(JSON.stringify(record)) as CatalogRecord]:[];
 return {records,referenceMonth:month,source:{kind:'PUBLISHED_RESIDENTIAL_REFERENCE',packageId:entry.packageId,formalRevision:entry.formalRevision,priceAreaObjectId:area,region:{...region},referenceMonth:month,voltageKv,timeOfUse:false,selectionStatus:response.status}};
}
export function residentialPricesFromChoices(choices:ResidentialPriceChoices,releaseId?:string):Record<number,EconomicPrices>{
 const candidates=releaseId===undefined?choices.records:choices.records.filter(r=>r.release.releaseId===releaseId);
 const record=candidates.length===1?candidates[0]!:null;
 return {1:{residential:{record:record?JSON.parse(JSON.stringify(record)):null,referenceMonth:choices.referenceMonth,source:{selectionStatus:record?'RESOLVED':candidates.length?'AMBIGUOUS':'MISSING',reference:choices.source,releaseId:record?.release.releaseId??null}},source:choices.source,taxInclusive:record?.data.taxTreatment==='INCLUDED'?true:record?.data.taxTreatment==='EXCLUDED'?false:null}};
}
/** Saved project identity and manual tariff edits outrank current catalog values. Never saves a draft. */
export function residentialPricesFromSelection(selection:SelectedPriceValue|null|undefined,overrides:ResidentialOverrides|undefined,country:string,month:string):Record<number,EconomicPrices>{
 if(!selection||!('residential' in selection)||!selection.residential)return residentialPricesFromChoices({records:[],referenceMonth:month,source:{kind:'PROJECT_RESIDENTIAL_SELECTION_MISSING'}});
 const value=selection as unknown as ResolvedCatalogValue;
 validateResidentialSelection(value);validateResidentialOverrides(overrides,value);
 if(value.data.countryCode!==country||value.data.currency!=='CNY')throw Error('RESIDENTIAL_SOURCE_INVALID');
 const reference={record:JSON.parse(JSON.stringify(value.residential!.record)),referenceMonth:value.selectionContext!.month,source:{kind:'EXACT_PROJECT_RESIDENTIAL_SELECTION',selection:JSON.parse(JSON.stringify(selection)),assumption:'SAME_TARIFF_MONTHLY_QUOTAS_ALL_OPERATING_YEARS'},...(overrides?{overrides:JSON.parse(JSON.stringify(overrides))}:{})};
 return {1:{residential:reference,source:reference.source,taxInclusive:value.data.taxTreatment==='INCLUDED'?true:value.data.taxTreatment==='EXCLUDED'?false:null}};
}
import type {ProductRecord} from './productCatalog';
export interface EconomicMaterial {product:ProductRecord;count:string|null;capacityBaseUnits?:string}
export function capacityMaterial(product:ProductRecord,capacityKwOrKwh:string):EconomicMaterial {
 return {product:JSON.parse(JSON.stringify(product)),count:null,capacityBaseUnits:Exact.of(capacityKwOrKwh).mul('1000').text()};
}
export interface MaterialQuoteLine {productId:string;configurationVersion:string;priceVersion:string;ownership:string;name:string;count:string|null;quote:ProductRecord['draft']['price'];amountCny:string|null;reason:string|null}
export interface MaterialQuote {amountCny:string|null;lines:MaterialQuoteLine[];exactAmount:Exact|null}
export function materialQuote(materials:readonly EconomicMaterial[]|undefined):MaterialQuote {
 const lines:MaterialQuoteLine[]=[];let sum=Exact.of('0'),complete=!!materials?.length;
 for(const item of materials??[]){
  const p=item.product,q=p.draft.price;
  const line:MaterialQuoteLine={productId:p.productId,configurationVersion:p.configurationVersion,priceVersion:p.priceVersion,ownership:p.ownership,name:p.draft.name,count:item.count,quote:JSON.parse(JSON.stringify(q)),amountCny:null,reason:null};
  try{
   if(p.pending||p.conflict||!p.priceVersion||!p.configurationVersion||q.currency!=='CNY')throw Error('报价类型或币种待确认');
   const amount=(v:string|null|undefined)=>{if(v==null)return null;const n=Exact.of(v);if(n.compare('0')<0)throw Error('价格或数量不能为负');return n;};
   const unit=q.basisUnit?.trim(),basis=amount(q.basisQuantity),unitPrice=amount(q.unitPrice),total=amount(q.totalPrice);
   if(unitPrice!==null&&(!unit||basis===null||basis.compare('0')<=0))throw Error('单价缺少计价单位');
   const allowed=['W','Wp','kW','kWp','MW','MWp','Wh','kWh','MWh','台','块','套'];
   if(unitPrice!==null&&!allowed.includes(unit!))throw Error('计价单位尚不支持，不能猜测换算');
   let perUnit=unitPrice!==null?unitPrice.mul(basis!):total;
   if(perUnit===null)throw Error('产品报价缺失');
   if(total!==null&&unitPrice!==null){
    // A rounded unit price can leave sub-cent residue after multiplying its
    // quoted basis. Compare at CNY cent precision using exact half-even
    // arithmetic, then retain the authored device total without rounding count.
    if(total.text(2)!==perUnit.text(2))throw Error('单价乘计价基数与单设备总价不一致');
    perUnit=total;
   }
   let count=amount(item.count);
   if(count===null&&item.capacityBaseUnits!=null){
    const parameters=p.draft.parameters as Record<string,unknown>;
    const nominal=p.draft.category==='PV_MODULE'?amount(parameters.ratedPowerWp as string|null)
     :p.draft.category==='STORAGE'?amount(parameters.ratedEnergyKwh as string|null)?.mul('1000')
     :p.draft.category==='WIND'?amount(parameters.ratedPowerKw as string|null)?.mul('1000'):null;
    if(!nominal||nominal.compare('0')<=0)throw Error('缺少数量或额定容量');
    count=Exact.of(item.capacityBaseUnits).div(nominal);
   }
   if(count===null||count.compare('0')<0)throw Error('设备数量待补');
   // W quotes belong to power equipment and Wh quotes to storage; units are never inferred from labels.
   if(unitPrice!==null&&((p.draft.category==='STORAGE'&&/W(p)?$/.test(unit!))||(p.draft.category!=='STORAGE'&&/Wh$/.test(unit!))))throw Error('报价单位与产品类别不匹配');
   const value=perUnit.mul(count);line.count=count.text();line.amountCny=value.text();sum=sum.add(value);
  }catch(e){complete=false;line.reason=e instanceof Error?e.message:'产品报价待补';}
  lines.push(line);
 }
 return {amountCny:complete?sum.text():null,lines,exactAmount:complete?sum:null};
}
/** Reuse the explicitly selected historical release window, but settle using
 * actual hourly prices, never the classification band's average. */
export async function readEconomicSpotPrices(port:Pick<SpotPricePort,'month'>,context:SpotContext,reference:PvHistoricalSpotClassification,axis:readonly string[]):Promise<Record<number,EconomicPrices>>{
 const selected=JSON.parse(JSON.stringify(context)) as SpotContext,ref=JSON.parse(JSON.stringify(reference)) as PvHistoricalSpotClassification;
 if(selected.countryCode!==ref.countryCode||selected.nodeId!==ref.nodeId||!selected.regionObjectIds?.includes(ref.regionObjectId))throw Error('ECONOMIC_PRICE_IDENTITY_INVALID');
 const byMonth=new Map<string,string>();const prices=new Map<string,string|null>();
 const months=ref.sourceMonths;if(new Set(months.map(m=>m.sourceMonth.slice(5))).size!==months.length)throw Error('ECONOMIC_PRICE_WINDOW_INVALID');
 for(let i=0;i<months.length;i+=4)await Promise.all(months.slice(i,i+4).map(async m=>{
  byMonth.set(m.sourceMonth.slice(5),m.sourceMonth);if(m.releaseId===null)return;
  const row=await port.month(selected,m.sourceMonth,m.releaseId);if(row===null)return;
  if(row.countryCode!==ref.countryCode||row.nodeId!==ref.nodeId||row.regionObjectId!==ref.regionObjectId||row.releaseId!==m.releaseId||row.billingPeriod!==m.sourceMonth||!Array.isArray(row.hourly))throw Error('ECONOMIC_PRICE_IDENTITY_INVALID');
  for(const h of row.hourly){
   if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00:00$/.test(h.timestamp)||!h.timestamp.startsWith(m.sourceMonth)||h.durationMinutes!==60||prices.has(h.timestamp))throw Error('ECONOMIC_PRICE_AXIS_INVALID');
   if(h.priceCnyPerKwh!==null)Exact.of(h.priceCnyPerKwh);prices.set(h.timestamp,h.priceCnyPerKwh);
  }
 }));
 return {1:{export:axis.map(t=>{const month=byMonth.get(t.slice(5,7));return month?prices.get(month+t.slice(7))??null:null;}),source:{kind:'HISTORICAL_ACTUAL_SPOT',context:selected,sourceMonths:months,mappingRule:'REFERENCE_MONTH_DAY_HOUR_DROP_FEB29_V1'},taxInclusive:null}};
}

const fail=():never=>{throw Error('ECONOMIC_EXACT_BASIS_INVALID');};
function object(v:unknown):Record<string,unknown>{return v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:fail();}
function rational(v:unknown):Exact{
 const r=object(v);
 if(typeof r.numerator!=='string'||typeof r.denominator!=='string'||! /^-?\d{1,2000}$/.test(r.numerator)||! /^\d{1,2000}$/.test(r.denominator)||BigInt(r.denominator)<=0n)fail();
 return new Exact(BigInt(r.numerator as string),BigInt(r.denominator as string));
}
function quantity(v:unknown):Exact{const q=rational(v);return q.compare('0')<0?fail():q;}
function values(v:unknown,n:number,nullable=false):(Exact|null)[]{
 if(!Array.isArray(v)||v.length!==n)fail();
 return (v as unknown[]).map(x=>x===null&&nullable?null:quantity(x));
}
function timestamps(v:unknown):string[]{
 if(!Array.isArray(v)||!v.length||v.length>8760||v.some(x=>typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/.test(x)))fail();
 if(new Set(v as string[]).size!==(v as string[]).length)fail();
 return [...v as string[]];
}
/** Consumes only the new exact export. Rounded display fields are never a fallback. */
export function economicBasis(model:ModelCode,raw:unknown,capacityKwOrKwh:string):EconomicBasis{
 const r=object(raw),s=object(r.settlementBasis);
 if(model==='STORAGE'&&s.contractVersion==='1.1.0')return storageBasisV11(r,s,capacityKwOrKwh);
 if(s.contractVersion!=='1.0.0'||typeof r.requestId!=='string')fail();
 const axis=timestamps(model==='STORAGE'?s.timestamps:r.timestamps),n=axis.length;
 const capacity=Exact.of(capacityKwOrKwh);if(capacity.compare('0')<0)fail();
 const lifecycle=['PV','WIND','STORAGE'].includes(model);
 const factors=lifecycle?values(s.yearFactors,Array.isArray(s.yearFactors)?s.yearFactors.length:0):[Exact.of('1')];
 if(!factors.length)fail();
 const base:Omit<EconomicYear,'year'|'timestamps'>={};
 if(model==='PV'||model==='WIND'){
  base.generationKwh=values(s.generationKwhExact,n);base.selfConsumedKwh=values(s.loadKwhExact,n,true);
 }else if(model==='STORAGE'){
  base.chargeKwh=values(s.gridChargeKwhExact,n);base.dischargeKwh=values(s.loadDischargeKwhExact,n);
 }else if(model==='CHARGING'){
  base.chargeKwh=values(s.gridChargeKwhExact,n);base.deliveredKwh=values(s.deliveredKwhExact,n);
 }else{base.fuelLiters=values(s.fuelLitersExact,n);base.selfConsumedKwh=values(s.toLoadKwhExact,n);}
 const repeatedCharge=base.chargeKwh?.slice() as Exact[]|undefined,repeatedDischarge=base.dischargeKwh?.slice() as Exact[]|undefined;
 if(model==='STORAGE'){
  if(!Array.isArray(s.repeatableAdjustments))fail();const seen=new Set<number>();
  for(const item of s.repeatableAdjustments as unknown[]){const a=object(item),index=a.index;
   if(typeof index!=='number'||!Number.isInteger(index)||index<0||index>=n||seen.has(index))fail();
   const i=index as number;seen.add(i);
   repeatedCharge![i]=repeatedCharge![i]!.add(rational(a.gridChargeDelta));repeatedDischarge![i]=repeatedDischarge![i]!.add(rational(a.loadDischargeDelta));
   if(repeatedCharge![i]!.compare('0')<0||repeatedDischarge![i]!.compare('0')<0)fail();
  }
 }
 const replacements=model==='STORAGE'?r.replacementYears:[];
 if(!Array.isArray(replacements)||replacements.some(y=>!Number.isInteger(y)||y<1||y>factors.length))fail();
 return {model,physicalIdentity:{requestId:r.requestId as string,...(typeof r.inputSha256==='string'?{inputSha256:r.inputSha256}:{})},
  exactSettlementIdentity:canonical({axis,settlement:s,capacity:capacityKwOrKwh,replacements}),
  capacityBaseUnits:capacity.mul('1000').text(),operatingYears:factors.length,fullLifecycle:lifecycle,replacementYears:[...replacements as number[]],
  years:{*[Symbol.iterator](){
   for(let i=0;i<factors.length;i++){
    const year:EconomicYear={year:i+1,timestamps:axis.map(t=>String(Number(t.slice(0,4))+i)+t.slice(4))},factor=factors[i]!;
    if(model==='PV'||model==='WIND'){
     const generation=(base.generationKwh as Exact[]).map(q=>q.mul(factor));
     const self=generation.map((q,j)=>base.selfConsumedKwh![j]===null?null:q.min(base.selfConsumedKwh![j] as Exact));
     year.generationKwh=generation;year.selfConsumedKwh=self;year.exportKwh=generation.map((q,j)=>self[j]===null?null:q.sub(self[j]!));
      if(base.selfConsumedKwh)year.loadKwh=base.selfConsumedKwh;
    }else if(model==='STORAGE'){
     year.chargeKwh=((i?repeatedCharge:base.chargeKwh) as Exact[]).map(q=>q.mul(factor));
     year.dischargeKwh=((i?repeatedDischarge:base.dischargeKwh) as Exact[]).map(q=>q.mul(factor));
    }else Object.assign(year,base);
    yield year;
   }
  }}};
}
function storageBasisV11(r:Record<string,unknown>,s:Record<string,unknown>,capacityText:string):EconomicBasis{
 if(!['1.1.0','1.2.0'].includes(String(r.contractVersion))||typeof r.requestId!=='string'||!['LOAD','GRID'].includes(r.operationMode as string))fail();
 const axis=timestamps(s.timestamps),n=axis.length;
 if(!Array.isArray(s.configurations)||s.configurations.length<1||s.configurations.length>7||!Array.isArray(s.yearFactors)||!s.yearFactors.length)fail();
 const configurations=(s.configurations as unknown[]).map(raw=>{const c=object(raw),charge=values(c.gridChargeKwhExact,n) as Exact[],discharge=values(c.loadDischargeKwhExact,n) as Exact[],repeatCharge=charge.slice(),repeatDischarge=discharge.slice();
  if(!Array.isArray(c.repeatableAdjustments))fail();const seen=new Set<number>();for(const raw of c.repeatableAdjustments as unknown[]){const a=object(raw),index=a.index;
   if(typeof index!=='number'||!Number.isInteger(index)||index<0||index>=n||seen.has(index))fail();const i=index as number;seen.add(i);
   repeatCharge[i]=repeatCharge[i]!.add(rational(a.gridChargeDelta));repeatDischarge[i]=repeatDischarge[i]!.add(rational(a.loadDischargeDelta));
   if(repeatCharge[i]!.compare('0')<0||repeatDischarge[i]!.compare('0')<0)fail();
  }return {charge,discharge,repeatCharge,repeatDischarge} as StorageExactConfiguration;
 });
 const factors=values(s.yearFactors,(s.yearFactors as unknown[]).length) as Exact[];
 if(!Array.isArray(s.yearConfigurationIds)||s.yearConfigurationIds.length!==factors.length||s.yearConfigurationIds.some(v=>!Number.isInteger(v)||v<0||v>=configurations.length))fail();
 const ids=s.yearConfigurationIds as number[];
 const reservations=r.resourceReservations;
 if(!Array.isArray(reservations)||reservations.length>3)fail();const kinds=new Set<string>();
 for(const row of reservations as unknown[]){const v=object(row);if(Object.keys(v).sort().join('|')!=='energyKwh|fromYear|kind|powerKw|toYearExclusive'
  ||typeof v.kind!=='string'||!['LEASE','PEAK','FREQUENCY'].includes(v.kind)||kinds.has(v.kind)||typeof v.energyKwh!=='string'||typeof v.powerKw!=='string'
  ||Exact.of(v.energyKwh).compare('0')<0||Exact.of(v.powerKw).compare('0')<0||typeof v.fromYear!=='number'||typeof v.toYearExclusive!=='number'
  ||!Number.isSafeInteger(v.fromYear)||!Number.isSafeInteger(v.toYearExclusive)||v.fromYear<1||v.fromYear>=v.toYearExclusive||v.toYearExclusive>factors.length+1)fail();kinds.add(v.kind as string);}
 if(!Array.isArray(s.originalLoadKwh)||s.originalLoadKwh.length!==n)fail();const load=(s.originalLoadKwh as string[]).map(q=>{const v=Exact.of(q);if(v.compare('0')<0)fail();return v;});
 const replacements=r.replacementYears;if(!Array.isArray(replacements)||replacements.some(y=>!Number.isInteger(y)||y<1||y>factors.length))fail();
 const capacity=Exact.of(capacityText);if(capacity.compare('0')<=0)fail();
 return {model:'STORAGE',physicalIdentity:{requestId:r.requestId as string,inputSha256:r.inputSha256 as string},capacityBaseUnits:capacity.mul('1000').text(),operatingYears:factors.length,fullLifecycle:true,replacementYears:replacements as number[],
  exactSettlementIdentity:canonical({axis,settlement:s,capacity:capacityText,replacements}),storage:{mode:r.operationMode as 'LOAD'|'GRID',timestamps:axis,load,configurations,ids,factors,reservations:JSON.parse(JSON.stringify(reservations)) as StorageResourceReservation[]},
  years:{*[Symbol.iterator](){for(let i=0;i<factors.length;i++){const c=configurations[ids[i]!]!,factor=factors[i]!;yield {year:i+1,timestamps:axis.map(t=>String(Number(t.slice(0,4))+i)+t.slice(4)),loadKwh:load,
   chargeKwh:(i?c.repeatCharge:c.charge).map(q=>q.mul(factor)),dischargeKwh:(i?c.repeatDischarge:c.discharge).map(q=>q.mul(factor))};}}}};
}
/** Economic defaults must not become a new physical input or mutate its identity. */
export function physicalOnlyDefaults<T>(value:T):T{
 if(value==null)return value;const copy=JSON.parse(JSON.stringify(value));
 if(copy.defaults&&typeof copy.defaults==='object')delete copy.defaults.economicProfiles;
 return copy as T;
}
function canonical(v:unknown):string{
 if(v===undefined)return 'null';if(v===null||typeof v!=='object')return JSON.stringify(v);
 if(v instanceof Exact)return canonical({numerator:v.n.toString(),denominator:v.d.toString()});
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}';
}
export async function economicResult(basis:EconomicBasis,profile:EconomicProfile,prices:Record<number,EconomicPrices>,mechanisms:readonly MechanismAdjustment[],identity:unknown,annual?:{classification:PvBandClassification|null;carbonMonths:CarbonMonth[];monthly?:boolean;prepared?:PreparedPvEconomics;exportSettlement?:PvExportSettlementOptions},storage?:StorageEconomicOptions,charging?:{method:'CHARGING_FIRST_YEAR_REPEAT_V1';prepared?:PreparedChargingEconomics},diesel?:{method:'DIESEL_FIRST_YEAR_REPEAT_V1';prepared?:PreparedDieselEconomics}){
 let dieselPrepared:PreparedDieselEconomics|undefined,dieselYears:number|null=null;
 if(diesel){
  if(basis.model!=='DIESEL'||diesel.method!=='DIESEL_FIRST_YEAR_REPEAT_V1'||annual||storage||charging)throw Error('DIESEL_ECONOMIC_MODEL_INVALID');
  const value=(profile.projection as {operatingYears?:unknown}|null|undefined)?.operatingYears;
  if(value!=null&&(typeof value!=='number'||!Number.isInteger(value)||value<1||value>9999))throw Error('ECONOMIC_YEARS_INVALID');
  dieselYears=value==null?null:value as number;dieselPrepared=diesel.prepared??prepareDieselEconomics(basis);
  basis={...basis,operatingYears:dieselYears??1,fullLifecycle:dieselYears!==null,years:Array.from({length:dieselYears??1},(_,i)=>({year:i+1,timestamps:[]}))};
 }
 let chargingPrepared:PreparedChargingEconomics|undefined,chargingYears:number|null=null;
 if(charging){
  if(basis.model!=='CHARGING'||charging.method!=='CHARGING_FIRST_YEAR_REPEAT_V1'||annual||storage)throw Error('CHARGING_ECONOMIC_MODEL_INVALID');
  const projection=profile.projection as {operatingYears?:unknown}|null|undefined,value=projection?.operatingYears;
  if(value!=null&&(typeof value!=='number'||!Number.isInteger(value)||value<1||value>9999))throw Error('ECONOMIC_YEARS_INVALID');
  chargingYears=value==null?null:value as number;chargingPrepared=charging.prepared??prepareChargingEconomics(basis,prices);
  basis={...basis,operatingYears:chargingYears??1,fullLifecycle:chargingYears!==null,years:Array.from({length:chargingYears??1},(_,i)=>({year:i+1,timestamps:[]}))};
 }
 if(storage&&basis.model!=='STORAGE')throw Error('STORAGE_ECONOMIC_MODEL_INVALID');
 const storageFinance=storage?settleStorageOperations(basis,prices,{...storage,...storageIncomeTreatments(profile)},storage.cooperation?(year)=>storageCooperationFromProfile(annualSettlementProfile(profile,year)):undefined):null;
 const pvExport=annual?.exportSettlement;
  if(pvExport&&((basis.model!=='PV'&&basis.model!=='WIND')||annual?.monthly!==true))throw Error('PV_EXPORT_V2_MONTHLY_REQUIRED');
  if(annual&&basis.model==='WIND'&&pvExport?.method!=='WIND_EXPORT_VOLUME_SPLIT_V1')throw Error('WIND_EXPORT_V2_2_REQUIRED');
  if(annual&&basis.model==='WIND'&&!annual.prepared)annual={...annual,prepared:preparePvEconomics(basis,prices,annual.classification,true,true)};
 let settled:ReturnType<typeof settleModelEconomics>;
 const annualFinance:ReturnType<typeof settlePvAnnualDetails>=[];
  if(annual?.prepared&&(basis.model==='PV'||basis.model==='WIND')){
  prices=annual.prepared.prices;
  settled=settleModelEconomics(basis,profile,prices,mechanisms,annual.prepared,pvExport);
  annualFinance.push(...settlePvAnnualDetails(basis,profile,prices,mechanisms,annual.classification,annual.carbonMonths,settled,annual.monthly===true,annual.prepared,pvExport));
  }else if(annual&&(basis.model==='PV'||basis.model==='WIND')){
  // Expand each physical year once, settle and summarize it, then release it.
  // Do not retain 25/100 years of hourly arrays or introduce a persistent cache.
  let aggregate:ReturnType<typeof settleModelEconomics>|undefined;
  for(const year of basis.years){
   const one={...basis,years:[year]},part=settleModelEconomics(one,profile,prices,mechanisms,undefined,pvExport);
   annualFinance.push(...settlePvAnnualDetails(one,profile,prices,mechanisms,annual.classification,annual.carbonMonths,part,annual.monthly===true,undefined,pvExport));
   if(!aggregate)aggregate=part;
   else{aggregate.income.push(...part.income);aggregate.expense.push(...part.expense);aggregate.allocations.push(...part.allocations);if(part.status==='INCOMPLETE')aggregate.status='INCOMPLETE';}
  }
  if(!aggregate)throw Error('ECONOMIC_EXACT_BASIS_INVALID');settled=aggregate;
 }else if(storageFinance)settled=settleModelEconomics({...basis,years:storageFinance.years.map(y=>({year:y.year,timestamps:[]}))},profile,prices,mechanisms,undefined,undefined,storageFinance);
 else settled=settleModelEconomics(basis,profile,prices,mechanisms,undefined,undefined,undefined,chargingPrepared,dieselPrepared);
 // Financing is a finance-model input only; do not calculate debt or alter settlement.
 const legacy=Object.hasOwn(profile,'financing')
  ?{...settled,financing:JSON.parse(JSON.stringify(profile.financing)) as unknown}
  :settled;
 const resident=annual?.prepared?.residential===true;
 const storageView=storageFinance?{method:storageFinance.method,years:storageFinance.years,options:storageFinance.options,priceAssumption:storageFinance.priceAssumption}:null;
  const result=storageView?{...legacy,contractVersion:storage?.cooperation||storage?.response?'2.6.0' as const:'2.3.0' as const,storageFinance:storageView}:annual&&(basis.model==='PV'||basis.model==='WIND')?{...legacy,contractVersion:basis.model==='WIND'?'2.2.0' as const:resident?'2.1.0' as const:pvExport?'2.0.0' as const:annual.monthly?'1.2.0' as const:'1.1.0' as const,annualFinance,classificationSource:annual.classification,...(resident?{residentialReference:JSON.parse(JSON.stringify(prices[1]?.residential??null))}:{}),...(pvExport?{exportSettlement:JSON.parse(JSON.stringify(pvExport)) as PvExportSettlementOptions}:{})}:legacy;
 const finalResult=dieselPrepared?{...result,contractVersion:'2.5.0' as const,dieselFinance:settleDieselDetails(dieselPrepared,profile,settled,dieselYears)}:chargingPrepared?{...result,contractVersion:'2.4.0' as const,chargingFinance:settleChargingDetails(chargingPrepared,profile,settled,chargingYears)}:result;
 const bytes=new TextEncoder().encode(canonical({result:finalResult,profile,identity,prices,mechanisms,exactSettlementIdentity:basis.exactSettlementIdentity}));
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return {...finalResult,economicSha256:Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')};
}


/** Explicit selection only. Existing hourly and manual paths are unchanged otherwise. */
export function applyEsgExportReference(prices:Record<number,EconomicPrices>,axis:readonly string[],record:EsgMarketRecord|null,formalRevision:number|null):Record<number,EconomicPrices>{
 if(!record||!axis.some(t=>t.slice(0,7)===record.data.referenceMonth))return prices;
 return {...prices,1:{...prices[1],export:axis.map((t,i)=>t.slice(0,7)===record.data.referenceMonth?record.data.price:prices[1]?.export?.[i]??null),taxInclusive:record.data.taxIncluded,
 source:{inherited:prices[1]?.source??null,kind:'EXPLICIT_PUBLISHED_EXPORT_REFERENCE',formalRevision,record}}};
}

export function selectPvExportReference(list:EsgMarketList|null,province:string|undefined,businessMonth:string,model:'PV'|'WIND'='PV'){
 const empty={status:'MISSING' as const,record:null};
 if(!province||!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(businessMonth))return empty;
  const candidates=list?.records.filter(r=>r.release.status==='PUBLISHED'&&r.data.referenceKind==='EXPORT_POWER'&&r.data.regionObjectId===province&&r.data.modelCode===model&&r.data.referenceMonth<=businessMonth)??[];
 const latest=candidates.map(r=>r.data.referenceMonth).sort().at(-1),rows=candidates.filter(r=>r.data.referenceMonth===latest);
 return {status:rows.length===1?'AVAILABLE' as const:rows.length?'AMBIGUOUS' as const:'MISSING' as const,record:rows.length===1?rows[0]!:null};
}
/** One published provincial assumption for this run, not future observed prices.
 * A missing/cleared value never falls back to hourly spot prices. */
export function applyPvExportReference(prices:Record<number,EconomicPrices>,operatingYears:number,
  selection:{status:string;record:EsgMarketRecord|null},formalRevision:number|null,manual?:string,model:'PV'|'WIND'='PV'):Record<number,EconomicPrices>{
 const record=selection.record,rate=manual===undefined?record?.data.price??null:manual===''?null:Exact.of(manual).text();
 if(!Number.isSafeInteger(operatingYears)||operatingYears<1||operatingYears>9999)throw Error('ECONOMIC_YEARS_INVALID');
 return Object.fromEntries(Array.from({length:operatingYears},(_,i)=>{
  const year=i+1,{export:discarded,...original}=prices[year]??{source:null,taxInclusive:null};
  return [year,{...original,exportFlatCnyPerKwh:rate,taxInclusive:original.taxInclusive??record?.data.taxIncluded??null,
    source:{inherited:original.source,kind:model==='WIND'?'PROVINCIAL_WIND_EXPORT_REFERENCE_ASSUMPTION':'PROVINCIAL_PV_EXPORT_REFERENCE_ASSUMPTION',status:selection.status,formalRevision,record,manual:manual??null,manualOverride:manual!==undefined,assumption:'SAME_REFERENCE_PRICE_ALL_OPERATING_YEARS'}}];
 }));
}
