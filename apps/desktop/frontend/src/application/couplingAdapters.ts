import {parseProjectSpotPrices,projectSpotSeries,projectSpotHistory} from './projectSpotPrices';
import {readCouplingTariffReference} from './couplingTariffReference';
import {withPublishedPvDefaults} from './couplingResourceDisplay';
import {storageCooperationFromProfile} from './storageCooperation';
import {applyCouplingMaterialPrice} from './couplingInvestment';
import {billTouClassification,billTouPeriods,billTouTiers} from './couplingBillPeriods';
import type {SceneTariffMonthFacts} from './scenePreviewWorkflow';
import {monthlyImportLimits,simulatedMonthlyPeaks,importLimitsForAxis} from './couplingBill';
import {loadForCoupling} from './couplingImports';
import {compiledPolicy,validateCompiledPolicy,residentEligible} from './couplingResident';
import {copyFormal,parsePresetRelease,coupledParameters,isUuid} from './simulationPresets';
import {Exact} from './economicDecimal';
import {couplingPeriods,couplingLoadForSimulation,mapCouplingHours,couplingPriceReference} from './couplingPeriods';
import {projectBillPrices,billCellOrigin,mergeEnergyBills} from './couplingProjection';
import {duringProjectPhase,type BeginProjectPhase} from './projectProgress';
import {couplingSelectedScene,couplingSelectedProduct,type CouplingWorkspaceInput,type CouplingWorkspacePreparation,type CouplingCatalogValue,type CouplingPreparedSources} from './couplingCatalog';
import {sceneDraft} from './sceneLibrary';
import {dieselNumber,dieselOperatingFields,type DieselFormalRequest,type DieselParameters} from './formalDieselWorkflow';
import {chargingDailySessions,chargingDecimal,readChargingCurve,chargingCurveFields,type ChargingFormalRequest,type ChargingEquipment,type ChargingCurve} from './formalChargingWorkflow';
import {assembleWindFormal,type WindFormalRequest} from './formalWindWorkflow';
import {assembleFormalPvRequest,type FormalPvOverrides} from './formalPvWorkflow';
import {pvParameters,type PresetRelease} from './simulationPresets';
import {physicalOnlyDefaults,materialQuote,capacityMaterial,economicPurchaseProjection,readResidentialPriceChoices,residentialPricesFromChoices} from './modelEconomicWorkflow';
import {economicGet} from './modelEconomicDefaults';
import {buildCommonFinancialAccount,type CouplingEconomicAdoption} from './couplingEconomics';
import {futureScenePeriod,readChargingTariffPrices} from './scenePreviewWorkflow';
import type {SpotPricePort,SpotContext} from './spotPriceLibrary';
import {pvClassificationAxis,readPvTouClassification,readPvHistoricalSpotClassification,pvHistoricalSpotDisplay,type PvBandClassification,type PvHistoricalSpotClassification} from './pvGenerationClassification';
import {residentialMonthlySaving,type PvResidentialReference} from './pvResidentialEconomics';
import {sha256Data} from './projectWorkflow';
import {storageEconomicOptions,storageResourceReservations,type StorageEconomicOptions} from './storageEconomicSettlement';
import {storageNumericFields,storageRuleFields} from './storageRevenueReferenceWorkflow';
import {cableParameters} from './simulationPresets';
import type {StorageFormalRequest} from './formalStorageWorkflow';
import {couplingModelIssues,CouplingInputError,normaliseProductNumber} from './couplingValidation';
import type {ModelCode,WorkingCapitalParameters,FinancialYear} from './couplingTypes';
export interface CouplingValuationPrepared{dispatch:(string|null)[];exact:(Exact|null)[];kind:'TARIFF'|'SPOT';sourceIdentity:string;source:unknown;classification:PvBandClassification|null;confidenceClassification:PvHistoricalSpotClassification|null;residential?:PvResidentialReference;billMonthlyPrices?:Record<string,(string|null)[]>;billClassification?:PvBandClassification|null;tariffFacts?:Record<string,SceneTariffMonthFacts|null>}
export type CouplingValuationSnapshot=Omit<CouplingValuationPrepared,'exact'>&{exact:({numerator:string;denominator:string}|null)[]};
export function packCouplingValuation(value:CouplingValuationPrepared):CouplingValuationSnapshot{const {exact,...rest}=value;return {...copyFormal(rest),exact:exact.map(v=>v===null?null:{numerator:v.n.toString(),denominator:v.d.toString()})};}
export function restoreCouplingValuation(value:CouplingValuationSnapshot):CouplingValuationPrepared{const {exact,...rest}=value;return {...copyFormal(rest),exact:exact.map(v=>v===null?null:Exact.ratio(v))};}
const adoptedValuations=new WeakMap<CouplingPreparedSources,Record<string,CouplingValuationSnapshot|null>>();
export function couplingValuationVersion(source:CouplingPreparedSources){return JSON.stringify(Object.entries(adoptedValuations.get(source)??source.valuations??{}).filter(([key])=>JSON.parse(key)[0]==='HISTORY').sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>[key,value?.sourceIdentity??null]));}
export function exportCouplingValuations(source:CouplingPreparedSources){return copyFormal(adoptedValuations.get(source)??source.valuations??{});}
const valuationReads=new WeakMap<CouplingPreparedSources,Map<string,Promise<CouplingValuationPrepared|null>>>();
/** Internal owners only. Outward snapshots still copy at their trust boundary. */
export function shareCouplingValuations(from:CouplingPreparedSources,to:CouplingPreparedSources){
 to.valuations=adoptedValuations.get(from)??from.valuations??{};
 const reads=valuationReads.get(from);if(reads)valuationReads.set(to,reads);
}
export function adoptedCouplingValuations(source:CouplingPreparedSources):Readonly<Record<string,CouplingValuationSnapshot|null>>{return adoptedValuations.get(source)??source.valuations??{};}

/** Project purchase/dispatch uses original hourly prices, never scene-estimate band means. */
async function couplingNodeHours(port:SpotPricePort,context:SpotContext,timestamps:string[],releases:Record<string,string>){
 const selected=copyFormal(context),pinned={...releases},months=[...new Set(timestamps.map(t=>t.slice(0,7)))],prices=new Map<string,string|null>();
 const invalid=():never=>{throw Error('COUPLING_PRICE_SOURCE_REQUIRED');};
 if(!selected.nodeId||!selected.regionObjectIds?.length||timestamps.length!==8760||Object.keys(pinned).length!==months.length||months.some(m=>!pinned[m]))invalid();
 const rows=await Promise.all(months.map(m=>port.month(selected,m,pinned[m])));
 rows.forEach((row,i)=>{
  const month=months[i]!;
  if(!row||row.countryCode!==selected.countryCode||row.nodeId!==selected.nodeId||row.billingPeriod!==month||row.releaseId!==pinned[month]||!selected.regionObjectIds!.includes(row.regionObjectId)||!Array.isArray(row.hourly))return invalid();
  for(const hour of row.hourly!){
   const stamp=hour.timestamp,value=hour.priceCnyPerKwh;
   if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00:00$/.test(stamp)||!stamp.startsWith(month+'-')||new Date(stamp+'Z').toISOString().slice(0,19)!==stamp||hour.durationMinutes!==60||prices.has(stamp))invalid();
   if(value!==null&&(typeof value!=='string'||! /^-?\d+(?:\.\d+)?$/.test(value)||!Number.isFinite(Number(value))))invalid();
   prices.set(stamp,value);
  }
 });
 return timestamps.map(t=>prices.get(t)??null);
}

/** Published monthly rate list, independent of whether its tier occurs in this year's TOU.
 * A tier omitted by a published list has zero price; an explicit null or missing month stays unknown. */
export function couplingPublishedBillPrices(facts:Record<string,SceneTariffMonthFacts|null>={}):Record<string,(string|null)[]>{
 return Object.fromEntries(Object.entries(facts).map(([month,row])=>{
  if(!row?.rates.length)return [month,Array<string|null>(5).fill(null)];
  const rates=new Map<string,string|null>();for(const rate of row.rates){if(!(billTouTiers as readonly string[]).includes(rate.tierCode)||rates.has(rate.tierCode))throw Error('ECONOMIC_PURCHASE_SOURCE_INVALID');rates.set(rate.tierCode,rate.energyPrice);}
  return [month,billTouTiers.map(tier=>rates.has(tier)?rates.get(tier)!:'0')];
 }));
}
/** Original monthly rates plus project periods; display summaries never become calculation prices. */
async function tariffValuation(input:CouplingWorkspaceInput,axis:string[],facts:Record<string,SceneTariffMonthFacts|null>,originalSource:Record<string,unknown>,classification:PvBandClassification|null,confidenceClassification:PvHistoricalSpotClassification|null):Promise<CouplingValuationPrepared>{
  const published=couplingPublishedBillPrices(facts);
  const effective=Object.fromEntries(Object.entries(facts).map(([month,row])=>[month,row?{...row,rates:billTouTiers.map((tierCode,i)=>({tierCode,energyPrice:published[month]![i]??null})),...(input.bill.touPlan?{periods:billTouPeriods(input.bill.touPlan,month)}:{})}:null]));
  const {projectAgency:_oldAgency,projectTou:_oldTou,billPrices:_oldPrices,recognizedBillMonths:_oldRecognized,...publishedSource}=originalSource;
  const recognizedBillMonths=input.bill.months.filter(row=>row.reportedTotalKwh!==undefined).map(row=>row.month);
  const economics=economicPurchaseProjection(effective,axis,axis),source={...publishedSource,omittedTariffTierPolicy:'PUBLISHED_LIST_OMISSION_ZERO_V1',...(input.bill.agencyConversion&&input.bill.months.some(m=>m.agencyDerived)?{projectAgency:{releaseId:JSON.parse(input.bill.agencyConversion.ruleJson).release.releaseId,formalRevision:input.bill.agencyConversion.formalRevision}}:{}),billPrices:input.bill.months.map(m=>({month:m.month,bandPrices:projectBillPrices(m,input.bill.touPlan)})),...(input.bill.touPlan?{projectTou:input.bill.touPlan}:{})};
  const exact=economics.purchase.map((p,i)=>{
   const row=input.bill.months.find(m=>m.month===axis[i]!.slice(0,7)),manual=row?projectBillPrices(row,input.bill.touPlan):null,counts=economics.purchaseBands.minuteCounts[i]!,rates=economics.purchaseBands.rates[i]!;
   const populated=!!row&&(!!row.origins?.bandPrices.some(v=>v!==null)||row.bandPrices.some(v=>v!==null));if(!populated)return p;
   if(counts.reduce((a,b)=>a+b,0)!==60)return null;let sum=Exact.of('0');
   for(let band=0;band<5;band++)if(counts[band]){let rate=manual?.[band]??null;
    if(rate===null&&row?.reportedTotalKwh!==undefined&&billCellOrigin(row,'bandPrices',band)!=='USER')rate=rates[band]??null;
    if(rate===null&&row&&billCellOrigin(row,'bandPrices',band)!=='USER'&&published[row.month]?.[band]==='0'&&!facts[row.month]?.rates.some(r=>r.tierCode===billTouTiers[band]))rate='0';
    if(rate==null)return null;sum=sum.add(Exact.of(rate).mul(String(counts[band])).div('60'));}
   return sum;
  });
  const halfUp=(p:Exact|null)=>{if(p===null)return null;const a=p.n<0n?-p.n:p.n,n=a*10000n;let q=n/p.d;if(2n*(n%p.d)>=p.d)q++;return new Exact(p.n<0n?-q:q,10000n).text(4);};
  // Display only: expose a band price only when the published month has one
  // unambiguous rate; do not feed these summaries back into exact valuation.
  const byMonth=new Map<string,number[]>();axis.forEach((t,i)=>{const m=t.slice(0,7);if(!byMonth.has(m))byMonth.set(m,[]);byMonth.get(m)!.push(i);});
  const billMonthlyPrices=Object.fromEntries([...byMonth].map(([month,indices])=>[month,Array.from({length:5},(_,b)=>{
   const project=input.bill.months.find(m=>m.month===month),projectPrices=project?projectBillPrices(project,input.bill.touPlan):null;
   if(project?.origins?.bandPrices.some(v=>v!==null)&&(project.reportedTotalKwh===undefined||billCellOrigin(project,'bandPrices',b)==='USER'))return projectPrices![b]??null;
   if(projectPrices?.[b]!=null)return projectPrices[b]!;
   const used=indices.filter(i=>(economics.purchaseBands.minuteCounts[i]?.[b]??0)>0),rates=used.map(i=>economics.purchaseBands.rates[i]?.[b]??null);
   if(!used.length)return indices.every(i=>economics.purchaseBands.noPeriodBands[i]?.[b])?'0':null;
   if(rates.some(v=>v===null))return null;const unique=[...new Set(rates)];return unique.length===1?unique[0]!:null;
  })]));
  const identitySource=recognizedBillMonths.length?{...source,recognizedBillMonths}:source;
  return {dispatch:exact.map(halfUp),exact,kind:'TARIFF',sourceIdentity:await sha256Data(identitySource),source:identitySource,classification,billClassification:classification,confidenceClassification,billMonthlyPrices,tariffFacts:copyFormal(Object.fromEntries(Object.entries(facts).map(([month,row])=>[month,row?{...row,periods:row.periods.filter(v=>v.month===Number(month.slice(5)))}:null])))};
}
// Native JSON storage may reorder object keys. Compare the complete source
// conditions by value; phase is checked separately and arrays remain ordered.
function valuationScopeKey(parts:unknown[]):string{
 return JSON.stringify(parts.slice(1,9),(_key,value:unknown)=>value&&typeof value==='object'&&!Array.isArray(value)
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,(value as Record<string,unknown>)[key]])):value);
}
export function readCouplingValuation(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,sources:CouplingPreparedSources,phase:'HISTORY'|'SIMULATION'|'BILL_TARIFF'|'CHART_SPOT'='SIMULATION',onTariffFacts?:(facts:Record<string,SceneTariffMonthFacts|null>)=>void):Promise<CouplingValuationPrepared|null>{
 // An old no-node chart snapshot must not turn into an implicit node choice.
 if(!input.bill.projectSpot&&!input.bill.spotNodeId&&(phase==='CHART_SPOT'||phase!=='BILL_TARIFF'&&input.common.projectType==='UTILITY_SCALE'))return Promise.resolve(null);
 // A home pays the residential price, which exists only below 1 kV. The voltage class of the
 // bill belongs to agency prices for business users and never decides what a home pays.
 const homeVoltage=()=>input.models.map(m=>input.modelInputs[m]?.householdVoltageV).find((v):v is string=>typeof v==='string'&&v!=='')??'220';
 const voltage=input.common.projectType==='RESIDENTIAL'?homeVoltage():input.bill.tariffScope.voltageLevel||null;
 const key=JSON.stringify([phase,input.common.countryCode,input.common.projectType,input.common.businessMonth,input.common.provinceObjectId,input.common.cityObjectId,input.common.countyObjectId,input.bill.tariffScope,input.bill.spotNodeId,input.bill.months.map(m=>[m.month,projectBillPrices(m,input.bill.touPlan)]),voltage,...(input.bill.months.some(m=>m.origins?.bandPrices.some(v=>v!==null)&&m.bandPrices.every(v=>v===null))?['PROJECT_TABLE']:[]),...(input.bill.agencyConversion?[input.bill.agencyConversion.ruleJson]:[]),...(input.bill.touPlan?[input.bill.touPlan]:[]),...(input.bill.projectSpot?[input.bill.projectSpot]:[])]);
 const recognizedBillMonths=input.bill.months.filter(row=>row.reportedTotalKwh!==undefined).map(row=>[row.month,row.origins?.bandPrices??null]);
 const valuationKey=recognizedBillMonths.length?JSON.stringify([...JSON.parse(key),{recognizedBillMonths}]):key;
 let reads=valuationReads.get(sources);if(!reads){reads=new Map();valuationReads.set(sources,reads);}const old=reads.get(valuationKey);if(old)return old;
 const savedValues=adoptedValuations.get(sources)??sources.valuations??{};
 const remember=(pending:Promise<CouplingValuationPrepared|null>)=>{reads!.set(valuationKey,pending);void pending.then(value=>{if(phase!=='SIMULATION'){const saved=adoptedValuations.get(sources)??{...sources.valuations};saved[valuationKey]=value?packCouplingValuation(value):null;adoptedValuations.set(sources,saved);}},()=>{if(reads!.get(valuationKey)===pending)reads!.delete(valuationKey);});return pending;};
 if(input.bill.projectSpot&&phase!=='BILL_TARIFF'&&phase!=='SIMULATION')return remember((async()=>{
  const prices=parseProjectSpotPrices(input.bill.projectSpot);if(prices.countryCode!==input.common.countryCode)throw Error('PROJECT_SPOT_COUNTRY_MISMATCH');
  const axis=pvClassificationAxis(couplingPeriods(input.common.businessMonth).history),series=projectSpotSeries(prices,axis),region=input.common.countyObjectId??input.common.cityObjectId??input.common.provinceObjectId;
  const confidenceClassification=region?projectSpotHistory(prices,axis,region):null,billClassification=input.bill.touPlan?billTouClassification(input.bill.touPlan,input.common,axis):null;
  // Electricity purchased at realtime prices does not change the customer's
  // invoice periods or the already agreed charging service-fee periods.
  const classification=pvHistoricalSpotDisplay(confidenceClassification);
  const source={kind:'PROJECT_USER_SPOT',priceImport:prices,...(input.models.includes('CHARGING')?{billingPeriods:input.bill.touPlan??null}:{})};
  return {dispatch:series.prices,exact:series.prices.map(p=>p===null?null:Exact.of(p)),kind:'SPOT',sourceIdentity:await sha256Data(source),source,classification,confidenceClassification,billClassification};
 })());
 const restoreSaved=async(saved:CouplingValuationSnapshot):Promise<CouplingValuationPrepared>=>{
   if(saved.kind==='TARIFF'&&saved.tariffFacts){const axis=pvClassificationAxis(couplingPeriods(input.common.businessMonth).history),classification=input.bill.touPlan?billTouClassification(input.bill.touPlan,input.common,axis):saved.classification;return tariffValuation(input,axis,saved.tariffFacts,saved.source as Record<string,unknown>,classification,saved.confidenceClassification);}
  const restored=restoreCouplingValuation(saved),source=restored.source as {kind?:string;priceBasis?:string;context?:SpotContext;releases?:Record<string,string>;sourcePeriod?:{start:string;endExclusive:string}};
  if(saved.kind!=='SPOT')return restored;
   restored.classification=pvHistoricalSpotDisplay(restored.confidenceClassification);
   if(source.kind!=='SPOT'||source.priceBasis==='NODE_HOURLY_V1')return restored;
  // Repair legacy band-mean projections from the same saved releases; never
  // substitute a newly published node or silently change frozen Run/Result.
  if(!sources.readers.spot||!source.context||source.context.nodeId!==input.bill.spotNodeId||!source.releases)throw Error('COUPLING_PRICE_SOURCE_REQUIRED');
  const target=couplingPeriods(input.common.businessMonth).history,axis=pvClassificationAxis(source.sourcePeriod??target),values=await couplingNodeHours(sources.readers.spot,source.context,axis,source.releases),dispatch=mapCouplingHours(axis,values,target),corrected={...source,priceBasis:'NODE_HOURLY_V1',...(input.models.includes('CHARGING')?{billingPeriods:input.bill.touPlan??null}:{})};
  const billClassification=input.bill.touPlan?billTouClassification(input.bill.touPlan,input.common,pvClassificationAxis(target)):null;
  return {...restored,dispatch,exact:dispatch.map(p=>p===null?null:Exact.of(p)),source:corrected,sourceIdentity:await sha256Data(corrected),classification:restored.classification,billClassification};
 };
 if(Object.hasOwn(savedValues,valuationKey)){const saved=savedValues[valuationKey];return remember(saved?restoreSaved(saved):Promise.resolve(null));}
 if(phase!=='SIMULATION'){
  const wanted=JSON.parse(key);
  for(const [oldKey,saved]of Object.entries(savedValues)){
   const parts=JSON.parse(oldKey);if(!saved||parts[0]!==phase||valuationScopeKey(parts)!==valuationScopeKey(wanted))continue;
   if(saved.kind==='SPOT')return remember(restoreSaved(saved).then(value=>({...value,billClassification:input.bill.touPlan?billTouClassification(input.bill.touPlan,input.common,pvClassificationAxis(couplingPeriods(input.common.businessMonth).history)):saved.billClassification??null})));
   if(saved.tariffFacts){const axis=pvClassificationAxis(couplingPeriods(input.common.businessMonth).history),classification=input.bill.touPlan?billTouClassification(input.bill.touPlan,input.common,axis):saved.classification;return remember(tariffValuation(input,axis,saved.tariffFacts,saved.source as Record<string,unknown>,classification,saved.confidenceClassification));}
  }
  // A reopened project can explicitly choose a new node. Saved matching node
  // releases were restored above; only this new choice reads the node catalog.
  if(sources.restored&&phase!=='CHART_SPOT'&&!(phase==='HISTORY'&&isUuid(input.bill.spotNodeId)))return Promise.reject(Error('COUPLING_SOURCE_CHANGED'));
 }
 const pending=(async():Promise<CouplingValuationPrepared|null>=>{
  const c=input.common,r=sources.readers,scope=r.scope,periods=couplingPeriods(c.businessMonth),sourcePeriod=periods.history;
  if(phase==='SIMULATION'){
   const history=await readCouplingValuation(input,prepared,sources,'HISTORY');if(!history)return null;
   const sourceAxis=pvClassificationAxis(sourcePeriod),map=<T>(v:readonly T[])=>mapCouplingHours(sourceAxis,v,periods.simulation);
   const prices=history.billMonthlyPrices;
   return {...history,dispatch:map(history.dispatch),exact:map(history.exact),
    classification:history.classification?{...history.classification,minuteCounts:map(history.classification.minuteCounts)}:null,
    ...(history.billClassification!==undefined?{billClassification:history.billClassification?{...history.billClassification,minuteCounts:map(history.billClassification.minuteCounts)}:null}:{}),
    confidenceClassification:history.confidenceClassification?{...history.confidenceClassification,minuteCounts:map(history.confidenceClassification.minuteCounts)}:null,
    ...(prices?{billMonthlyPrices:Object.fromEntries([...new Set(pvClassificationAxis(periods.simulation).map(t=>t.slice(0,7)))].map(m=>[m,Object.entries(prices).find(([key])=>key.slice(5)===m.slice(5))?.[1]??Array(5).fill(null)]))}:{})};
  }
  const target=sourcePeriod,axis=pvClassificationAxis(target);
  if(!c.provinceObjectId||!scope||scope.countryCode!==c.countryCode)return null;
  const location={provinceObjectId:c.provinceObjectId,cityObjectId:c.cityObjectId,countyObjectId:c.countyObjectId};
  const confidenceRead=phase!=='BILL_TARIFF'&&phase!=='CHART_SPOT'&&c.projectType!=='UTILITY_SCALE'&&!input.bill.spotNodeId&&input.models.some(m=>m==='PV'||m==='WIND')?(async()=>{
   if(!r.spot)return null;const chain=[c.countyObjectId,c.cityObjectId,c.provinceObjectId].filter((v):v is string=>!!v),context={source:'platform' as const,countryCode:c.countryCode,scope:{...scope,featureCodes:['REALTIME_TARIFF']},regionObjectIds:chain};
   const nodes=await r.spot.nodes(context),rows=nodes.filter((v):v is import('./spotPriceLibrary').SpotMonth=>'billingPeriod' in v&&v.countryCode===c.countryCode&&chain.includes(v.regionObjectId)),ids=[...new Set(rows.map(v=>v.nodeId))];
   const node=input.bill.spotNodeId??rows.find(v=>v.regionObjectId===c.provinceObjectId)?.nodeId??(ids.length===1?ids[0]:null);if(!node)return null;
   const original=r.spot,reader={nodes:async()=>nodes,month:original.month.bind(original)};
   return readPvHistoricalSpotClassification(reader,{...context,nodeId:node},c.businessMonth,axis);
  })().catch(()=>null):Promise.resolve(null);

  if(phase!=='BILL_TARIFF'&&phase!=='CHART_SPOT'&&c.projectType==='RESIDENTIAL'&&!input.bill.spotNodeId){
   if(!r.catalog)return null;
   const kv=Exact.of(homeVoltage()).div('1000').text();
   const choices=await readResidentialPriceChoices(r.catalog,scope,location,c.businessMonth,kv),residential=residentialPricesFromChoices(choices)[1]!.residential!;
   if(!residential.record)return null;
   const months=new Map([...new Set(axis.map(t=>t.slice(0,7)))].map(m=>[m,residentialMonthlySaving(m,'0','0',residential).tiers[0]?.unitPriceCnyPerKwh??null]));
   const dispatch=axis.map(t=>months.get(t.slice(0,7))??null),source={kind:'RESIDENTIAL_NORMAL_NO_TOU',reference:residential,voltageKv:kv};
   return {dispatch,exact:dispatch.map(p=>p===null?null:Exact.of(p)),kind:'TARIFF',sourceIdentity:await sha256Data(source),source,classification:null,confidenceClassification:await confidenceRead,residential};
  }
  if(phase!=='BILL_TARIFF'&&(phase==='CHART_SPOT'||c.projectType==='UTILITY_SCALE'||!!input.bill.spotNodeId)){
   if(!r.spot)return null;const chain=[c.countyObjectId,c.cityObjectId,c.provinceObjectId].filter((v):v is string=>!!v);
   const nodeRows=await r.spot.nodes({source:'platform',countryCode:c.countryCode,scope:{...scope,featureCodes:['REALTIME_TARIFF']},regionObjectIds:chain});
   const rows=nodeRows.filter((v):v is import('./spotPriceLibrary').SpotMonth=>'billingPeriod' in v&&v.countryCode===c.countryCode&&chain.includes(v.regionObjectId));
   const node=input.bill.spotNodeId;
   if(!node)return null;const actual=rows.filter(v=>v.nodeId===node),context={source:'platform' as const,countryCode:c.countryCode,scope:{...scope,featureCodes:['REALTIME_TARIFF']},regionObjectIds:chain,nodeId:node},releases:Record<string,string>={};
   const latest=actual.filter(v=>v.billingPeriod<c.businessMonth).map(v=>v.billingPeriod).sort().at(-1)??null,reference=couplingPriceReference(c.businessMonth,latest),pricePeriod=reference.sourcePeriod;
   for(const month of new Set(pvClassificationAxis(pricePeriod).map(t=>t.slice(0,7)))){const matches=actual.filter(v=>v.billingPeriod===month);if(matches.length!==1||!matches[0]!.releaseId)throw Error('COUPLING_PRICE_SOURCE_REQUIRED');releases[month]=matches[0]!.releaseId!;}
   const monthReads=new Map<string,ReturnType<typeof r.spot.month>>(),original=r.spot,spot={...original,nodes:original.nodes.bind(original),year:original.year.bind(original),importFile:original.importFile.bind(original),month:(...args:Parameters<typeof original.month>)=>{const k=JSON.stringify(args),previous=monthReads.get(k);if(previous)return previous;const value=original.month(...args);monthReads.set(k,value);return value;}};
   const priceAxis=pvClassificationAxis(pricePeriod),[price,confidenceClassification]=await Promise.all([couplingNodeHours(spot,context,priceAxis,releases),readPvHistoricalSpotClassification(spot,context,c.businessMonth,axis)]);
   const dispatch=mapCouplingHours(priceAxis,price,target),source={kind:'SPOT',priceBasis:'NODE_HOURLY_V1',context,releases,...(input.models.includes('CHARGING')?{billingPeriods:input.bill.touPlan??null}:{}),...(reference.asOfBusinessMonth!==c.businessMonth?{sourcePeriod:pricePeriod,monthMapping:reference.monthMapping}: {})};
   const billClassification=input.bill.touPlan?billTouClassification(input.bill.touPlan,c,axis):null,classification=pvHistoricalSpotDisplay(confidenceClassification);
   return {dispatch,exact:dispatch.map(p=>p===null?null:Exact.of(p)),kind:'SPOT',sourceIdentity:await sha256Data(source),source,classification,confidenceClassification,billClassification};
  }
  if(!r.catalog)return null;
  // The financial boundary uses gross purchase cash. A net/unknown quote has
  // no confirmed purchase VAT here and must not silently adopt a gross record.
  if(input.bill.tariffScope.taxIncluded!=='true')return null;
  const dimensions=Object.fromEntries(['userCategory','userType','billingMode','voltageLevel'].map(k=>[k,input.bill.tariffScope[k as keyof typeof input.bill.tariffScope]]));
  if(Object.values(dimensions).some(v=>!v))return null;
  const selectedDimensions={...dimensions,priceComponent:'TOTAL_RETAIL_TOU',taxIncluded:true};
  const reference=await readCouplingTariffReference(c,r.catalog,scope,selectedDimensions);
  const price=await readChargingTariffPrices(r.catalog,futureScenePeriod(reference.asOfBusinessMonth),{scope,...location,dimensions:selectedDimensions},{asOfBusinessMonth:reference.asOfBusinessMonth,sourcePeriod:reference.sourcePeriod},true);
  if(!price.facts||!price.sourceTimestamps)throw Error('COUPLING_PRICE_SOURCE_REQUIRED');
  const classification=input.bill.touPlan?billTouClassification(input.bill.touPlan,c,axis):await readPvTouClassification(r.catalog,scope,c.businessMonth,location,axis);
  const mapped=reference.asOfBusinessMonth!==c.businessMonth,facts=mapped?Object.fromEntries(Object.entries(reference.monthMapping).map(([month,source])=>[month,price.facts![source]??null])):price.facts;
  onTariffFacts?.(facts);
  return tariffValuation(input,axis,facts,{kind:'TARIFF',selection:price.selection,releases:price.releaseIds,...(mapped?{sourcePeriod:reference.sourcePeriod,monthMapping:reference.monthMapping}:{})},classification,await confidenceRead);
 })();
 return remember(pending);
}

/** Adopts current published professional inputs into the new coupled contract.
 * No model is run here, and no PreviewResult/old physical result is fabricated. */
export interface CouplingAssemblyMemo {copies?:Partial<Record<"load"|"climate",{serialized:string;value:CouplingWorkspaceInput["load"];original?:CouplingWorkspaceInput["load"]}>>;value?:{key:string;inputLoad:CouplingWorkspaceInput["load"];inputClimate:CouplingWorkspaceInput["climate"];prepared:CouplingWorkspacePreparation;current:CouplingCatalogValue;valuation:CouplingValuationPrepared|null;request:CoupledRequest}}
function immutableAssembly<T>(v:T):T{if(v&&typeof v==='object'&&!Object.isFrozen(v)){Object.freeze(v);for(const x of Object.values(v))immutableAssembly(x);}return v;}
const immutableAssemblySources=new WeakSet<object>();
function fullyImmutableAssembly(value:unknown):boolean{
 if(!value||typeof value!=='object')return true;
 if(immutableAssemblySources.has(value))return true;
 if(!Object.isFrozen(value)||!Object.values(value).every(fullyImmutableAssembly))return false;
 immutableAssemblySources.add(value);return true;
}
function copyAssemblyInput(input:CouplingWorkspaceInput,memo?:CouplingAssemblyMemo):CouplingWorkspaceInput{
 if(!memo)return copyFormal(input);
 const {load,climate,...small}=input,copies=memo.copies??(memo.copies={});
 const owned=(key:'load'|'climate',value:CouplingWorkspaceInput['load'])=>{
  const previous=copies[key];
  // Workspace-owned trees are recursively immutable. Mutable direct callers
  // still require complete equality before their private copy may be reused.
  if(value&&fullyImmutableAssembly(value)){
   if(previous?.original===value)return previous.value;
   copies[key]={serialized:'',value,original:value};return value;
  }
  const serialized=JSON.stringify({[key]:value});
  if(previous?.serialized===serialized)return previous.value;
  const copied=immutableAssembly(JSON.parse(serialized)[key]) as CouplingWorkspaceInput['load'];
  copies[key]={serialized,value:copied};return copied;
 };
 return {...copyFormal(small),load:owned('load',load),climate:owned('climate',climate)};
}
function assemblySourceKey(input:CouplingWorkspaceInput,current:CouplingCatalogValue){
 const modelInputs={...input.modelInputs,PV:{...input.modelInputs.PV},WIND:{...input.modelInputs.WIND},STORAGE:{...input.modelInputs.STORAGE}};delete modelInputs.PV.capacityKw;delete modelInputs.WIND.capacityKw;delete modelInputs.STORAGE.firstReplacementYear;
 const reservations=Object.fromEntries(['lease','peak','frequency'].flatMap(k=>['Enabled','EnergyKwh','PowerKw','FromYear','ToYearExclusive'].map(s=>[k+s,input.references.STORAGE?.[k+s]??null])));
 const {load:_load,climate:_climate,...small}=input;
 return JSON.stringify({...small,modelInputs,economicProfiles:null,references:{reservations,renewableStoragePrices:Object.fromEntries(['PV','WIND'].map(k=>[k,input.references[k as 'PV'|'WIND']?.renewableStoragePriceCnyPerKwh??null]))},evaluation:null,commonFinance:null,current});
}
function adoptedStorageOptions(projectType:StorageEconomicOptions['projectType'],refs:Record<string,unknown>,economic:import('./modelEconomicDefaults').EconomicProfile,values:Record<string,unknown>):StorageEconomicOptions{
 const storageOptions=storageEconomicOptions(projectType);
   if(projectType==='UTILITY_SCALE'){
    for(const key of [...storageNumericFields,...storageRuleFields])storageOptions.values[key]=typeof refs[key]==='string'?refs[key] as string:null;
    storageOptions.capacity={ownPowerKw:typeof refs.ownCapacityPaymentPowerKw==='string'?refs.ownCapacityPaymentPowerKw:null,leasedPowerKw:typeof refs.leasedCapacityPaymentPowerKw==='string'?refs.leasedCapacityPaymentPowerKw:null,
     leasedEligibility:refs.leasedEligibility==='ELIGIBLE'||refs.leasedEligibility==='INELIGIBLE'?refs.leasedEligibility:null};
    for(const key of ['lease','peak','frequency'] as const){
     const row=storageOptions[key];row.enabled=refs[key+'Enabled']===true;
     for(const [suffix,field] of [['EnergyKwh','energyKwh'],['PowerKw','powerKw'],['Price','price']] as const)row[field]=typeof refs[key+suffix]==='string'?refs[key+suffix] as string:null;
     row.fromYear=refs[key+'FromYear']==null?'':String(refs[key+'FromYear']);row.toYearExclusive=refs[key+'ToYearExclusive']==null?'':String(refs[key+'ToYearExclusive']);
     if(key!=='lease'){storageOptions[key].quantity=typeof refs[key+'Quantity']==='string'?refs[key+'Quantity'] as string:null;storageOptions[key].include=refs[key+'Include']===true;storageOptions[key].performance=typeof refs[key+'Performance']==='string'?refs[key+'Performance'] as string:null;}
    }
   }

 if(projectType==='COMMERCIAL_INDUSTRIAL'){
  storageOptions.values.peakServicePriceCnyPerKwh=typeof refs.peakServicePriceCnyPerKwh==='string'?refs.peakServicePriceCnyPerKwh:null;
  const count=economicGet(economic,'income.demandResponseAnnualCount');
  if(count!==undefined)storageOptions.response={capacityKwh:typeof values.capacityKwh==='string'?values.capacityKwh:null,dischargeEfficiency:typeof values.dischargeEfficiency==='string'?values.dischargeEfficiency:null,annualCount:typeof count==='number'?count:null};
 }
 const cooperation=storageCooperationFromProfile(economic);if(cooperation)storageOptions.cooperation=cooperation;return storageOptions;
}
export async function assembleCouplingWorkspace(input:CouplingWorkspaceInput,prepared:CouplingWorkspacePreparation,current:CouplingCatalogValue,sources:CouplingPreparedSources,memo?:CouplingAssemblyMemo,begin?:BeginProjectPhase){
 const s=copyAssemblyInput({...input,load:loadForCoupling(input.load,prepared.load)},memo),inputLoad=s.load,inputClimate=s.climate,c=s.common,profile=current.profile,n=s.evaluation.operatingYears;
 if(prepared.bill&&s.bill.months.some(row=>row.reportedTotalKwh!==undefined))s.bill=mergeEnergyBills(prepared.bill,s.bill);
 if(!profile||current.profileStatus!=='PUBLISHED')throw Error('COUPLING_REQUIRED_PROFILE');
 if(n===null)throw Error('COUPLING_REQUIRED_YEARS');
 if(!s.load)throw Error('COUPLING_REQUIRED_LOAD');
 if(c.gridImportLimitKw===null)throw Error('COUPLING_REQUIRED_IMPORT');
 if(c.gridExportLimitKw===null)throw Error('COUPLING_REQUIRED_EXPORT');
 const issues=s.models.flatMap(model=>couplingModelIssues(model,s.modelInputs[model]??{},s.economicProfiles[model]??{},n));
 if(prepared.inputIssues?.length)issues.push(...prepared.inputIssues);
 if(issues.length)throw new CouplingInputError(issues);
 const eligible=c.countryCode==='CN'&&c.projectType==='COMMERCIAL_INDUSTRIAL'&&['PV|STORAGE','STORAGE|WIND'].includes([...s.models].sort().join('|'))&&['ONSITE','ONSITE_CURTAIL'].includes(String(s.modelInputs[s.models.includes('PV')?'PV':'WIND']?.consumptionMode));
 const reuseKey=eligible&&memo?assemblySourceKey(s,current):null;
 const cached=reuseKey&&memo?.value?.key===reuseKey&&memo.value.prepared===prepared&&memo.value.current===current&&memo.value.inputLoad===inputLoad&&memo.value.inputClimate===inputClimate?memo.value:null;
 s.load=cached?{...s.load,timestamps:cached.request.timestamps,series:{...s.load.series,load_kw:cached.request.baseLoadKwh}}:couplingLoadForSimulation(s.load,c.businessMonth)!;
 const period=futureScenePeriod(c.businessMonth),timestamps=cached?cached.request.timestamps:pvClassificationAxis(period);
 const curtail=s.models.some(code=>(code==='PV'||code==='WIND')&&s.modelInputs[code]?.consumptionMode==='ONSITE_CURTAIL');
 const monthly=cached?cached.request.monthlyGridImportLimitKw:monthlyImportLimits(c,s.bill,()=>simulatedMonthlyPeaks(inputLoad!.timestamps,inputLoad!.series.load_kw??[]),timestamps)??(curtail?Object.fromEntries([...new Set(timestamps.map(t=>t.slice(0,7)))].map(m=>[m,c.gridImportLimitKw!])):undefined);
 const imports=cached?[]:importLimitsForAxis({gridImportLimitKw:c.gridImportLimitKw!,monthlyGridImportLimitKw:monthly,timestamps});
 if(s.load.timestamps.length!==8760||(!cached&&s.load.timestamps.some((t,i)=>t!==timestamps[i]))||s.load.series.load_kw?.length!==8760)throw Error('COUPLING_INPUT_INVALID');
 if(!cached&&s.climate&&(s.climate.timestamps.length!==8760||s.climate.timestamps.some((t,i)=>t!==timestamps[i])||!Object.keys(s.climate.series).length||Object.entries(s.climate.series).some(([key,values])=>!['ghi_w_m2','dhi_w_m2','wind_speed_m_s','temperature_c','rh_pct'].includes(key)||values.length!==8760||values.some(v=>v!==null&&!/^-?(0|[1-9]\d{0,29})(\.\d{1,24})?$/.test(v)))))throw Error('COUPLING_CLIMATE_INPUT_INVALID');
 const valuation=cached?cached.valuation:await duringProjectPhase(begin,'READ_TARIFF',()=>readCouplingValuation(s,prepared,sources).catch(()=>null));
 const context={scope:'TOOL' as const,countryCode:c.countryCode,projectType:c.projectType,sessionId:sources.sessionId},models:CoupledModelInput[]=[],adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>={};
 const string=(v:unknown)=>typeof v==='string'?v:'';
 for(const model of s.models){
  const values=model==='PV'?withPublishedPvDefaults(s.modelInputs[model]??{},current):s.modelInputs[model]??{},scene=couplingSelectedScene(sources,model,values);if(!scene)throw Error('COUPLING_SOURCE_REQUIRED');
  const defaults=physicalOnlyDefaults((current.sourceDefaults??current.defaults)[model]??null),refs=s.references[model]??{},economic=s.economicProfiles[model]??{};
  const product=couplingSelectedProduct(sources,model,values,'productId',model==='PV'?'PV_MODULE':model);
  const selectedSources={scene,location:{countryCode:c.countryCode,provinceObjectId:c.provinceObjectId,cityObjectId:c.cityObjectId,countyObjectId:c.countyObjectId},businessMonth:c.businessMonth,load:{mode:'COUPLING_COMMON_HOURLY_INPUT'},defaults,products:product?[product]:[]};
  let capacity:Exact,materials:Parameters<typeof materialQuote>[0],storageOptions:StorageEconomicOptions|undefined;
  if(cached&&(model==='PV'||model==='WIND'||model==='STORAGE')){
   const previous=cached.request.models.find(row=>row.modelCode===model)!;
   if(model==='PV'&&previous.modelCode==='PV'){
    const panel=couplingSelectedProduct(sources,model,values,'moduleId','PV_MODULE'),inverter=couplingSelectedProduct(sources,model,values,'inverterId','PV_INVERTER'),value=string(values.capacityKw);
    if(!panel||!inverter||!['1.3.0','1.4.0','1.5.0'].includes(previous.input.contractVersion)||!/^(0|[1-9]\d{0,29})(\.\d{1,4})?$/.test(value)||Exact.of(value).compare('0')<=0)throw Error('COUPLING_PV_INPUT_INVALID');
    const child={...previous.input,requestId:crypto.randomUUID(),installedCapacityKw:value,...(previous.input.projection?{projection:{...previous.input.projection,operatingYears:n}}:{})};
    models.push({...previous,input:child});capacity=Exact.of(value);materials=[capacityMaterial(panel,value),{product:inverter,count:values.inverterQuantity==null?null:String(values.inverterQuantity)}];
   }else if(model==='WIND'&&previous.modelCode==='WIND'&&product){
    const value=string(values.capacityKw);if(!/^(?:0|[1-9]\d{0,23})(?:\.\d{1,24})?$/.test(value)||Exact.of(value).compare('0')<=0)throw Error('COUPLING_WIND_INPUT_INVALID');const child={...previous.input,requestId:crypto.randomUUID(),capacityKw:value,lifecycle:{...previous.input.lifecycle,operatingYears:n}};
    models.push({...previous,input:child});capacity=Exact.of(value);materials=[capacityMaterial(product,value)];
   }else if(model==='STORAGE'&&previous.modelCode==='STORAGE'&&product){
    storageOptions=adoptedStorageOptions(c.projectType,refs,economic,values);const child={...previous.input,requestId:crypto.randomUUID(),lifecycle:{...previous.input.lifecycle,operatingYears:n},resourceReservations:storageResourceReservations(storageOptions,n)};
    models.push({...previous,input:child});capacity=Exact.of(child.capacityKwh);materials=[capacityMaterial(product,child.capacityKwh)];
   }else throw Error('COUPLING_SOURCE_CHANGED');
  }else if(model==='DIESEL'){
   if(!product)throw Error('COUPLING_PRODUCT_SOURCE_REQUIRED');
   const rated=string(values.ratedPowerKw);dieselNumber(rated,false,true);
   const count=values.count;if(!Number.isSafeInteger(count)||Number(count)<1)throw Error('COUPLING_INPUT_INVALID');
   const parameters=Object.fromEntries(dieselOperatingFields.map(([key])=>[key,key==='initialOnlineUnits'?values[key]:string(values[key])])) as unknown as DieselParameters;
   for(const [key] of dieselOperatingFields)if(key!=='initialOnlineUnits')dieselNumber(parameters[key],['minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio'].includes(key),['minStableLoadRatio','maxOutputRatio','fuelSlopeLPerKwh'].includes(key));
   if(!Number.isSafeInteger(parameters.initialOnlineUnits)||parameters.initialOnlineUnits<0||parameters.initialOnlineUnits>Number(count)||Exact.of(parameters.minStableLoadRatio).compare(parameters.maxOutputRatio)>0)throw Error('COUPLING_INPUT_INVALID');
   const strategy=values.strategy;if(strategy!=='EMERGENCY_BACKUP'&&strategy!=='PEAK_SHAVING')throw Error('COUPLING_INPUT_REQUIRED');
   const outageText=values.outageRanges==null?'':string(values.outageRanges);
   const outages=outageText.split(/\r?\n/).filter(row=>row.trim()).map(row=>{
    const parts=row.split(',').map(t=>t.trim()),start=parts[0]??'',endExclusive=parts[1]??'';
    if(parts.length!==2||!s.load!.timestamps.includes(start)||!(s.load!.timestamps.includes(endExclusive)||endExclusive===period.endExclusive+'T00:00:00')||start>=endExclusive)throw Error('COUPLING_DIESEL_OUTAGE_INPUT_REQUIRED');
    return {start,endExclusive};
   });
   if(outages.length&&values.noOutage===true||strategy==='EMERGENCY_BACKUP'&&values.noOutage!==true&&!outages.length)throw Error('COUPLING_DIESEL_OUTAGE_INPUT_REQUIRED');
   if(strategy==='EMERGENCY_BACKUP')dieselNumber(string(values.criticalLoadRatio),true);else dieselNumber(string(values.peakShavingLimitKw));
   const powerBasis=values.powerBasis;if(!['PRP','COP','ESP','EXPLICIT'].includes(string(powerBasis)))throw Error('COUPLING_INPUT_INVALID');
   const child:DieselFormalRequest={contractVersion:'1.0.0',requestId:crypto.randomUUID(),context,period,timestamps,equipment:{productId:product.productId,configurationVersion:product.configurationVersion,count:Number(count),ratedPowerKw:rated,powerBasis:powerBasis as DieselFormalRequest['equipment']['powerBasis']},
    strategy,fuelSupplyMode:'CONTINUOUS',loadKwh:copyFormal(s.load.series.load_kw),outages,noOutage:values.noOutage===true,criticalLoadRatio:strategy==='EMERGENCY_BACKUP'?string(values.criticalLoadRatio):null,peakShavingLimitKw:strategy==='PEAK_SHAVING'?string(values.peakShavingLimitKw):null,
    parameters,sources:selectedSources,overrides:{fields:Object.keys(values),values:copyFormal(values)}};
   models.push({modelCode:model,input:child});capacity=Exact.of(rated).mul(String(count));materials=[{product,count:String(count)}];
  }else if(model==='CHARGING'){
   if(!product)throw Error('COUPLING_PRODUCT_SOURCE_REQUIRED');
   const count=values.count;if(!Number.isSafeInteger(count)||Number(count)<0)throw Error('COUPLING_INPUT_INVALID');
   const kind=values.kind,powerSide=values.powerSide,strategy=values.strategy;
   if(!['SUPER','FAST','SLOW'].includes(string(kind))||!['GRID','BATTERY'].includes(string(powerSide))||!['IMMEDIATE','LOW_PRICE_FIRST','PEAK_SHAVING'].includes(string(strategy)))throw Error('COUPLING_INPUT_REQUIRED');
   const rated=chargingDecimal(string(values.ratedPowerKw),false,true);
   const equipment:ChargingEquipment={productId:product.productId,configurationVersion:product.configurationVersion,kind:kind as ChargingEquipment['kind'],count:Number(count),ratedPowerKw:rated,powerSide:powerSide as 'GRID'|'BATTERY',
    equivalentEfficiency:chargingDecimal(string(values.equivalentEfficiency),true,true),effectivePowerRatio:chargingDecimal(string(values.effectivePowerRatio),true),availability:chargingDecimal(string(values.availability),true)};
   const curves=Object.fromEntries(chargingCurveFields.map(([key])=>{
    const raw=Array.isArray(values[key])?values[key] as unknown[]:[];
    const values24=Array.from({length:24},(_,h)=>Object.hasOwn(values,key+'.'+h)?values[key+'.'+h]:raw[h]);
    return [key,readChargingCurve(values24.map(string).join(','),key.endsWith('Weights'))];
   })) as Record<ChargingCurve,string[]>;
   const daily=Object.hasOwn(values,'dailySessionsPerPile')?chargingDailySessions(string(values.dailySessionsPerPile),Number(count)):chargingDecimal(string(values.dailySessions)),per=chargingDecimal(string(values.energyPerSessionKwh));
   if(typeof values.auxiliaryEnabled!=='boolean')throw Error('COUPLING_INPUT_REQUIRED');
   const auxiliary={enabled:values.auxiliaryEnabled,powerKw:values.auxiliaryEnabled?chargingDecimal(string(values.auxiliaryPowerKw)):null};
   if(strategy==='LOW_PRICE_FIRST'&&(!valuation||valuation.dispatch.some(p=>p===null)))throw Error('COUPLING_PRICE_SOURCE_REQUIRED');
   models.push({modelCode:model,input:{contractVersion:'1.0.0',requestId:crypto.randomUUID(),context,period,timestamps,equipment:[equipment],
    demand:{...curves,dailySessions:Array(365).fill(daily),energyPerSessionKwh:Array(365).fill(per)},strategy:strategy as ChargingFormalRequest['strategy'],baseLoadKwh:copyFormal(s.load.series.load_kw),importLimitKw:c.gridImportLimitKw,auxiliary,prices:strategy==='LOW_PRICE_FIRST'?valuation!.dispatch:null,
    sources:{...selectedSources,...(strategy==='LOW_PRICE_FIRST'?{prices:valuation!.source}:{})},overrides:{fields:Object.keys(values),values:copyFormal(values),equipment:[equipment]}}});
   capacity=Exact.of(rated).mul(String(count));materials=[{product,count:String(count)}];
  }else if(model==='WIND'){
   if(!product||!sources.readers.weather||!sources.weatherReference||!c.provinceObjectId)throw Error('COUPLING_WIND_SOURCE_REQUIRED');
   const key=JSON.stringify([product.ownership,product.ownerUserId??null,product.productId]),parameters=sources.wind[key];if(!parameters||!current.defaults.WIND)throw Error('COUPLING_WIND_SOURCE_REQUIRED');
   const overrides:Partial<Record<'hubHeightM'|'regionalCoefficient',string>>={};
   for(const key of ['hubHeightM','regionalCoefficient'] as const)if(values[key]!=null)overrides[key]=string(values[key]);
   const child=await assembleWindFormal({context,period,capacityKw:string(values.capacityKw),weather:sources.weatherReference,product,parameters,
    defaults:physicalOnlyDefaults((current.sourceDefaults??current.defaults).WIND)!,location:{provinceObjectId:c.provinceObjectId,cityObjectId:c.cityObjectId,countyObjectId:c.countyObjectId},
    profileId:string(values.profileId),utilization:string(values.generationUtilizationRatio),lifecycle:{operatingYears:n,annualDegradationRatio:string(values.annualDegradationRatio),confidenceRatio:string(values.confidenceRatio)},overrides,
    load:null,zeroLoad:false,classification:valuation?.classification??null,confidenceClassification:valuation?.confidenceClassification??null},sources.readers.weather);
   if(!['ONSITE','FULL_EXPORT','ONSITE_CURTAIL'].includes(string(values.consumptionMode)))throw Error('COUPLING_INPUT_REQUIRED');
   models.push({modelCode:model,input:{...child,requestId:crypto.randomUUID()},consumptionMode:values.consumptionMode as 'ONSITE'|'FULL_EXPORT'|'ONSITE_CURTAIL'});
   capacity=Exact.of(string(values.capacityKw));materials=[capacityMaterial(product,capacity.text())];
  }else if(model==='PV'){
   const panel=couplingSelectedProduct(sources,model,values,'moduleId','PV_MODULE'),inverter=couplingSelectedProduct(sources,model,values,'inverterId','PV_INVERTER');
   const available=current.snapshots.PV_FORMAL_DEFAULTS?.status==='PUBLISHED'?current.snapshots.PV_FORMAL_DEFAULTS.items:[],preset=available.find(r=>r.releaseId===values.presetId)??(values.presetId==null&&available.length===1?available[0]:null);
   if(!panel||!inverter||!preset||!sources.readers.weather||!sources.weatherReference||!['1.1.0','1.2.0'].includes(preset.configuration.contractVersion))throw Error('COUPLING_PV_SOURCE_REQUIRED');
   const parameters=pvParameters(preset),pins:Partial<Record<'DC'|'AC',PresetRelease>>={};
   for(const segment of parameters.includedCableSegments){
    const id=parameters[segment==='DC'?'baselineDcProfileReleaseId':'baselineAcProfileReleaseId'];if(!id)throw Error('COUPLING_PV_SOURCE_REQUIRED');
    const exact=current.snapshots.CABLE_LOSS_PROFILE?.items.find(r=>r.releaseId===id)??await sources.formal?.history({countryCode:c.countryCode,category:'CABLE_LOSS_PROFILE',projectType:c.projectType},id);
    if(!exact||exact.releaseId!==id)throw Error('COUPLING_PV_SOURCE_REQUIRED');pins[segment]=exact;
   }
   const overrides:FormalPvOverrides={};for(const key of ['baselineEfficiencyRatio','dcLengthM','acLengthM','tiltDeg','azimuthDeg','groundAlbedoRatio'] as const)if(values[key]!=null)overrides[key]=string(values[key]);
   const quantity=values.inverterQuantity;if(quantity!==null&&quantity!==undefined&&!Number.isSafeInteger(quantity))throw Error('COUPLING_INPUT_INVALID');
   const child=await assembleFormalPvRequest({executionContractVersion:preset.configuration.contractVersion==='1.2.0'?'1.5.0':'1.2.0',requestId:crypto.randomUUID(),context,defaults:preset,cableProfiles:pins,overrides,
    period,weather:sources.weatherReference,...(sources.weatherCoordinateReference?{coordinateReference:sources.weatherCoordinateReference}:{}),advanced:null,load:null,installedCapacityKw:string(values.capacityKw),module:panel,inverter,inverterQuantity:quantity==null?null:Number(quantity),
    projection:{operatingYears:n,firstYearLidRatio:values.firstYearLidRatio==null?null:string(values.firstYearLidRatio),annualDegradationRatio:values.annualDegradationRatio==null?null:string(values.annualDegradationRatio),confidenceRatio:values.confidenceRatio==null?null:string(values.confidenceRatio),classification:valuation?.classification??null,confidenceClassification:valuation?.confidenceClassification??null}},sources.readers.weather,reference=>{sources.weatherCoordinateReference=reference;});
   if(!['ONSITE','FULL_EXPORT','ONSITE_CURTAIL'].includes(string(values.consumptionMode)))throw Error('COUPLING_INPUT_REQUIRED');
   models.push({modelCode:model,input:child,consumptionMode:values.consumptionMode as 'ONSITE'|'FULL_EXPORT'|'ONSITE_CURTAIL'});capacity=Exact.of(string(values.capacityKw));
   materials=[capacityMaterial(panel,capacity.text()),{product:inverter,count:quantity==null?null:String(quantity)}];
  }else if(model==='STORAGE'){
   if(!product||product.draft.parameters.kind!=='STORAGE')throw new CouplingInputError([{model,field:'productId',reason:'SOURCE'}]);
   if(!valuation||valuation.dispatch.some(p=>p===null))throw new CouplingInputError([{model,field:'purchasePrice',reason:'SOURCE'}]);
   const lines=current.snapshots.CABLE_LOSS_PROFILE?.status==='PUBLISHED'?current.snapshots.CABLE_LOSS_PROFILE.items.filter(r=>cableParameters(r).currentKind==='AC'):[],line=lines.find(r=>r.releaseId===values.cableProfileId)??(values.cableProfileId==null&&lines.length===1?lines[0]:null);
   if(!line)throw Error('COUPLING_STORAGE_LINE_SOURCE_REQUIRED');
   const number4=(v:unknown,ratio=false,positive=false)=>{const value=string(v);if(!/^(0|[1-9]\d{0,23})(\.\d{1,4})?$/.test(value)||ratio&&Exact.of(value).compare('1')>0||positive&&Exact.of(value).compare('0')<=0)throw Error('COUPLING_STORAGE_INPUT_INVALID');return value;};
   const physics={minSoc:number4(values.minSoc,true),maxSoc:number4(values.maxSoc,true),initialSoc:number4(values.initialSoc,true),
    soh:number4(values.soh,true,true),chargeEfficiency:number4(values.chargeEfficiency,true,true),dischargeEfficiency:number4(values.dischargeEfficiency,true,true)};
   if(Exact.of(physics.minSoc).compare(physics.maxSoc)>=0||Exact.of(physics.initialSoc).compare(physics.minSoc)<0||Exact.of(physics.initialSoc).compare(physics.maxSoc)>0)throw Error('COUPLING_STORAGE_INPUT_INVALID');
   const facts={productId:product.productId,configurationVersion:product.configurationVersion,ratedEnergyKwh:number4(product.draft.parameters.ratedEnergyKwh,false,true),ratedChargePowerKw:number4(values.chargePowerKw,false,true),ratedDischargePowerKw:number4(values.dischargePowerKw,false,true)};
   storageOptions=adoptedStorageOptions(c.projectType,refs,economic,values);
   const replacementMode=values.replacementMode;if(replacementMode!=='SOH_THRESHOLD'&&replacementMode!=='CUMULATIVE_EFC')throw Error('COUPLING_STORAGE_INPUT_REQUIRED');
   // The legacy numeric layout is an internal adapter input, not a claimed
   // load-generator result. True common source/missing markers remain outside.
   const child:StorageFormalRequest={contractVersion:values.chargingStrategy?'1.2.0':'1.1.0',...(values.chargingStrategy?{chargingStrategy:values.chargingStrategy as import('./storageCooperation').StorageChargingStrategy}:{}),requestId:crypto.randomUUID(),context,operationMode:c.projectType==='UTILITY_SCALE'?'GRID':'LOAD',resourceReservations:storageResourceReservations(storageOptions,n),capacityKwh:number4(values.capacityKwh,false,true),
    input:{schemaVersion:1,operation:'STORAGE_WINDOW_BUDGET_ESTIMATE',loadAlgorithmVersion:'5.0.0',period,timestamps,loadKwh:s.load.series.load_kw.map(q=>q??'0'),gridChargeHeadroomKwh:s.load.series.load_kw.map((q,i)=>Exact.of(imports[i]!).sub(q??'0').max('0').text()),
     product:facts,physics,minimumSpread:number4(values.minimumSpreadCnyPerKwh),dischargeLoadReserveKw:number4(values.dischargeLoadReserveKw),regionalPriceInput:{kind:valuation.kind,sourceIdentity:valuation.sourceIdentity,priceCnyPerKwh:valuation.dispatch as string[]}},
    cable:{contractVersion:'1.0.0',profile:line,overrides:{oneWayLengthM:number4(values.oneWayLengthM)}},
    lifecycle:{operatingYears:n,cycleLife:normaliseProductNumber(values.cycleLife)!,cyclesPerPercent:normaliseProductNumber(values.cyclesPerPercent)!,replacementMode,sohThreshold:string(values.sohThreshold),confidenceRatio:string(values.confidenceRatio)},classification:valuation.classification,confidenceClassification:valuation.confidenceClassification};
   models.push({modelCode:model,input:child});capacity=Exact.of(child.capacityKwh);materials=[capacityMaterial(product,child.capacityKwh)];
  }else throw Error('COUPLING_MODEL_INPUT_REQUIRED');
  const workingCapital=Object.fromEntries(['cashTurnoverDays','receivableTurnoverDays','inventoryTurnoverDays','payableTurnoverDays','workingCapitalDaysPerYear'].map(k=>[k,refs[k]??null])) as unknown as WorkingCapitalParameters;
  const bases=Object.fromEntries(['cashCny','receivableCny','inventoryCny','payableCny'].map(k=>[k,refs[k]??null])) as FinancialYear['workingCapitalBases'];
  adoptions[model]={profile:economic,capacityBaseUnits:capacity.mul('1000').text(),workingCapital,workingCapitalBases:Object.fromEntries(Array.from({length:n},(_,i)=>[i+1,copyFormal(bases)])),materialQuote:applyCouplingMaterialPrice(materialQuote(materials),capacity.mul('1000').text(),['PV','WIND','STORAGE','CHARGING'].includes(model)?refs:{}),...(storageOptions?{storageOptions}:{}),
   ...(model==='PV'||model==='WIND'?{renewableStoragePriceCnyPerKwh:typeof refs.renewableStoragePriceCnyPerKwh==='string'?refs.renewableStoragePriceCnyPerKwh:null,exportFlatCnyPerKwh:typeof refs.exportFlatCnyPerKwh==='string'?refs.exportFlatCnyPerKwh:null,exportSettlement:{method:model==='PV'?'PV_EXPORT_VOLUME_SPLIT_V1':'WIND_EXPORT_VOLUME_SPLIT_V1',enabled:economicGet(economic,'income.mechanismEnabled') as boolean|null??null,
    executionStartMonth:period.start.slice(0,7),policy:{ratio:typeof refs.eligibleRatio==='string'?refs.eligibleRatio:null,mechanismPrice:typeof refs.mechanismPriceCnyPerKwh==='string'?refs.mechanismPriceCnyPerKwh:null,executionYears:typeof refs.executionYears==='number'?refs.executionYears:null,eligibleLimitKwh:null,source:null}},
    carbon:{factorKgCo2PerKwh:economicGet(economic,'carbon.emissionFactorKgCo2PerKwh') as string|null??null,priceCnyPerTonne:economicGet(economic,'carbon.priceCnyPerTonne') as string|null??null}}:{})};
 }
 const separateBilling=valuation?.kind==='SPOT'&&valuation.classification?.mode==='SPOT'&&s.models.includes('CHARGING');
 const request=cached?{...cached.request,requestId:crypto.randomUUID(),overrides:{operatingYears:n,...(s.evaluation.discountRate===null?{}:{discountRate:s.evaluation.discountRate})},models}:bindCoupledInputs({contractVersion:separateBilling||models.some(m=>m.modelCode==='STORAGE'&&m.input.contractVersion==='1.2.0')?'1.5.0':curtail?'1.4.0':monthly?'1.3.0':'1.2.0',...((separateBilling||monthly||models.some(m=>m.modelCode==='STORAGE'&&m.input.contractVersion==='1.2.0'))?{monthlyGridImportLimitKw:monthly??Object.fromEntries([...new Set(timestamps.map(t=>t.slice(0,7)))].map(month=>[month,c.gridImportLimitKw!]))}:{}),numericPolicy:{...compiledPolicy},statisticalBasis:{methodVersion:'FIRST_YEAR_BAND_STATISTICS_V1',classification:valuation?.classification??null,...(separateBilling?{billingClassification:valuation!.billClassification??null}:{})},requestId:crypto.randomUUID(),context,profile:copyFormal(profile),overrides:{operatingYears:n,...(s.evaluation.discountRate===null?{}:{discountRate:s.evaluation.discountRate})},
  location:{provinceObjectId:c.provinceObjectId,cityObjectId:c.cityObjectId,countyObjectId:c.countyObjectId},period,timestamps,baseLoadKwh:copyFormal(s.load.series.load_kw),gridImportLimitKw:c.gridImportLimitKw,gridExportLimitKw:c.gridExportLimitKw,chargingIncludedInBaseLoad:c.chargingIncludedInBaseLoad,valuation:valuation?adoptCoupledValuation(valuation.sourceIdentity,valuation.exact,s.models.includes('STORAGE')?Object.fromEntries((['PV','WIND'] as const).filter(k=>s.models.includes(k)&&typeof s.references[k]?.renewableStoragePriceCnyPerKwh==='string').map(k=>[k,s.references[k]!.renewableStoragePriceCnyPerKwh as string])):undefined):null,
  ...(s.climate?{climateOverride:{origin:'USER_INPUT' as const,series:copyFormal(s.climate.series)}}:{})},models);
 if(request.statisticalBasis){const chosen=s.modelInputs.STORAGE?.firstReplacementYear;const {storageFirstReplacementYear:previous,...basis}=request.statisticalBasis;request.statisticalBasis=chosen==null?basis:{...basis,storageFirstReplacementYear:chosen as number};}
 if(eligible&&memo&&reuseKey&&request.models.some(m=>m.modelCode==='PV'&&['1.3.0','1.4.0','1.5.0'].includes(m.input.contractVersion))){immutableAssembly(request);memo.value={key:reuseKey,inputLoad,inputClimate,prepared,current,valuation,request};}
 if(adoptions.CHARGING){
  const mode=s.references.CHARGING?.electricityPriceMode??'FIXED';
  if(mode!=='FIXED'&&mode!=='BILL')throw new CouplingInputError([{model:'CHARGING',field:'electricityPriceMode',reason:'INVALID'}]);
  if(mode==='BILL'){
   // Exact project bill cells are the sole sales-price input. Do not feed the
   // read-only billMonthlyPrices projection or another available year into it.
   const expected=[...new Set(pvClassificationAxis(couplingPeriods(c.businessMonth).history).map(t=>t.slice(0,7)))];
   const aligned=valuation?.billClassification?.mode==='TOU'||valuation?.residential!=null;
   adoptions.CHARGING.chargingBillPrices=Object.fromEntries(expected.map(month=>{
    const row=s.bill.months.find(r=>r.month===month);
    return [month.slice(5),aligned&&row?projectBillPrices(row,s.bill.touPlan):Array(5).fill(null)];
   }));
  }
 }
 const common=buildCommonFinancialAccount(input.commonFinance,n);
 return {request,adoptions,financeOptions:{...(common?{common}:{}),...(valuation?.residential?{residential:valuation.residential}:{}),sourceAllocation:coupledParameters(profile).sourceAllocation}};
}
import type {CoupledRequest,CoupledResult,CoupledModelInput} from './couplingTypes';

const codes=['WIND','PV','STORAGE','DIESEL','CHARGING'] as const;
const hours=['baseLoadKwh','servedBaseKwh','unservedBaseKwh','chargingRequestedKwh','chargingDeliveredKwh','chargingUnmetKwh','gridImportKwh','gridExportKwh','storageChargeKwh','storageDischargeKwh','dieselGenerationKwh','dumpedKwh'] as const;
const warnings=['BASE_LOAD_DATA_INCOMPLETE','WEATHER_DATA_INCOMPLETE','UNSERVED_BASE_LOAD','UNSERVED_CHARGING_DEMAND','STORAGE_ANNUAL_SOURCE_LIMITED','VALUATION_PRICE_INCOMPLETE'];
const fail=():never=>{throw Error('COUPLING_RESPONSE_INVALID');};
/** Original exact prices, not the rounded dispatch projection. */
export function adoptCoupledValuation(sourceIdentity:string,prices:readonly (Exact|string|null)[],renewableStoragePricesCnyPerKwh?:Partial<Record<'PV'|'WIND',string>>):NonNullable<CoupledRequest['valuation']>{
 if(!sourceIdentity.trim()||sourceIdentity.length>2000||prices.length!==8760)throw Error('COUPLING_VALUATION_INPUT_INVALID');
 if(renewableStoragePricesCnyPerKwh&&Object.entries(renewableStoragePricesCnyPerKwh).some(([k,v])=>!['PV','WIND'].includes(k)||typeof v!=='string'||! /^-?(?:0|[1-9]\d*)(?:\.\d{1,24})?$/.test(v)))throw Error('COUPLING_VALUATION_INPUT_INVALID');
 return {sourceIdentity,...(renewableStoragePricesCnyPerKwh&&Object.keys(renewableStoragePricesCnyPerKwh).length?{renewableStoragePricesCnyPerKwh:{...renewableStoragePricesCnyPerKwh}}:{}),priceCnyPerKwh:prices.map(p=>{
  if(p===null)return null;const v=Exact.of(p),numerator=v.n.toString(),denominator=v.d.toString();
  if(numerator.length>2000||denominator.length>2000)throw Error('COUPLING_VALUATION_INPUT_INVALID');
  return {numerator,denominator};
 })};
}
/** Last-mile binding of original professional assembler outputs. This does not
 * generate load/weather, infer product facts or calculate a model. Professional
 * source objects remain pinned; only the one shared TOOL context/load/period
 * and approved horizon are adopted, before either actual or baseline running. */
export function bindCoupledInputs(root:Omit<CoupledRequest,'models'>,inputs:readonly CoupledModelInput[]):CoupledRequest{
 const common=copyFormal(root),models=copyFormal([...inputs]);
 parsePresetRelease(common.profile,{countryCode:common.context.countryCode,projectType:common.context.projectType,category:'COUPLED_SIMULATION_PROFILE'},true);
 const n=common.overrides.operatingYears??coupledParameters(common.profile).operatingYears;
 if(!Number.isSafeInteger(n)||n<1||n>9999-Number(common.period.endExclusive.slice(0,4))||common.context.scope!=='TOOL'
  ||common.timestamps.length!==8760||common.baseLoadKwh.length!==8760||!models.length||models.length>5||new Set(models.map(m=>m.modelCode)).size!==models.length)throw Error('COUPLING_INPUT_INVALID');
 const imports=importLimitsForAxis(common);if(['1.3.0','1.4.0','1.5.0'].includes(common.contractVersion)&&(!common.monthlyGridImportLimitKw||Object.keys(common.monthlyGridImportLimitKw).sort().join('|')!==[...new Set(common.timestamps.map(t=>t.slice(0,7)))].sort().join('|')))throw Error('COUPLING_INPUT_INVALID');
 const limit=Exact.of(common.gridImportLimitKw);if(limit.n<0n)throw Error('COUPLING_INPUT_INVALID');
 for(const q of common.baseLoadKwh)if(q!==null&&Exact.of(q).n<0n)throw Error('COUPLING_INPUT_INVALID');
 for(const model of models){
  if((model.modelCode==='PV'||model.modelCode==='WIND')&&model.consumptionMode==='ONSITE_CURTAIL'&&!['1.4.0','1.5.0'].includes(common.contractVersion))throw Error('COUPLING_INPUT_INVALID');
  const child=model.input,body=model.modelCode==='STORAGE'?model.input.input:model.input;
  if(child.context.scope!=='TOOL'||child.context.countryCode!==common.context.countryCode||child.context.projectType!==common.context.projectType
   ||body.period.start!==common.period.start||body.period.endExclusive!==common.period.endExclusive||body.timestamps.length!==8760||body.timestamps.some((t,i)=>t!==common.timestamps[i]))throw Error('COUPLING_COMMON_SOURCE_MISMATCH');
  child.context=copyFormal(common.context);child.requestId=crypto.randomUUID();
  const load=copyFormal(common.baseLoadKwh);
  switch(model.modelCode){
   case 'WIND':model.input.loadKwh=model.consumptionMode==='FULL_EXPORT'?load.map(()=>'0'):load;model.input.lifecycle.operatingYears=n;break;
   case 'PV':model.input.loadKwh=model.consumptionMode==='FULL_EXPORT'?load.map(()=>'0'):load;if(model.input.projection)model.input.projection.operatingYears=n;break;
   case 'STORAGE':
    // Original input contract uses internal calculation zeros; the outer load
    // retains true missing markers and the coupled response preserves quality.
    model.input.input.loadKwh=load.map(q=>q??'0');
    model.input.input.gridChargeHeadroomKwh=load.map((q,i)=>Exact.of(imports[i]!).sub(q??'0').max('0').text());
    model.input.lifecycle.operatingYears=n;break;
   case 'CHARGING':model.input.baseLoadKwh=load;model.input.importLimitKw=common.gridImportLimitKw;break;
   case 'DIESEL':model.input.loadKwh=load;break;
   default:throw Error('COUPLING_INPUT_INVALID');
  }
 }
 return {...common,models};
}
function closed(v:unknown,names:readonly string[]){
 if(v===null||typeof v!=='object'||Array.isArray(v))return fail();const row=v as Record<string,unknown>;
 if(Object.keys(row).length!==names.length||names.some(k=>!Object.hasOwn(row,k)))return fail();return row;
}
function list(v:unknown,size?:number):unknown[]{if(!Array.isArray(v)||size!==undefined&&v.length!==size)return fail();return v;}
function display(v:unknown){if(typeof v!=='string'||!/^(?:0|[1-9]\d{0,29})\.\d{4}$/.test(v))fail();}
function rational(v:unknown,signed=false):Exact{
 const r=closed(v,['numerator','denominator']),a=r.numerator,b=r.denominator;
 if(typeof a!=='string'||typeof b!=='string'||a.length>2000||b.length>2000||!(signed?/^-?(?:0|[1-9]\d*)$/:/^(?:0|[1-9]\d*)$/).test(a)||a==='-0'||!/^[1-9]\d*$/.test(b))return fail();
 return new Exact(BigInt(a),BigInt(b));
}
function indexes(v:unknown){let previous=-1;for(const i of list(v)){if(typeof i!=='number'||!Number.isSafeInteger(i)||i<=previous||i>=8760)return fail();previous=i;}}
function scalarYear(v:unknown,year:number){if(v!==year)return fail();}
function route(v:unknown,weighted:boolean,models:Set<string>){
 const r=closed(v,weighted?['source','sink','energyKwhExact','purchaseValueCnyExact']:['source','sink','energyKwhExact']),s=r.source,t=r.sink;
 if(typeof s!=='string'||typeof t!=='string'||!['WIND','PV','DIESEL','STORAGE','GRID','INITIAL_STORAGE'].includes(s)||!['BASE_LOAD','CHARGING','STORAGE','GRID','CURTAILMENT'].includes(t)
  ||s==='GRID'&&['GRID','CURTAILMENT'].includes(t)||t==='STORAGE'&&!['WIND','PV','GRID'].includes(s)||s!=='GRID'&&!models.has(s==='INITIAL_STORAGE'?'STORAGE':s)
  ||t==='STORAGE'&&!models.has('STORAGE')||t==='CHARGING'&&!models.has('CHARGING'))return fail();
 if(weighted){rational(r.energyKwhExact);if(r.purchaseValueCnyExact!==null)rational(r.purchaseValueCnyExact,true);}
 else for(const q of list(r.energyKwhExact,8760))rational(q);
 return r;
}
function flowList(v:unknown,weighted:boolean,models:Set<string>){
 const rows=list(v);if(rows.length>36)return fail();const seen=new Set<string>();
 return rows.map(v=>{const r=route(v,weighted,models),key=r.source+':'+r.sink;if(seen.has(key))return fail();seen.add(key);return r;});
}
/** Native and Python independently validate the same new DTO. No arbitrary
 * labels, nested debug extensions or unbound old Run can enter the business UI. */
export function parseCoupledResult(value:unknown,request:CoupledRequest):CoupledResult{return checkedCoupledResult(value,request,false);}
/** Same complete parser; read-only archived consumers own the validated tree
 * instead of copying all facts a second time. */
export function parseSavedCoupledResult(value:unknown,request:CoupledRequest):CoupledResult{return checkedCoupledResult(value,request,true);}
function checkedCoupledResult(value:unknown,request:CoupledRequest,owned:boolean):CoupledResult{
 const version=!!value&&typeof value==='object'?(value as {contractVersion?:unknown}).contractVersion:null,compiled=version==='1.1.0',statistical=version==='1.2.0'||version==='1.3.0'||version==='1.4.0'||version==='1.5.0';
 const r=closed(value,['contractVersion','methodVersion','requestId','context','runId','inputSha256','period','timestamps','hourly','sourceFlows','models','projection','missingIndexes','warnings',...(compiled||statistical?['numericPolicy','numericRemainders']:[])]);
 if(compiled||statistical){validateCompiledPolicy(r.numericPolicy);validateCompiledPolicy(request.numericPolicy);if(compiled&&!residentEligible(request))return fail();if(statistical&&(request.statisticalBasis?.methodVersion!=='FIRST_YEAR_BAND_STATISTICS_V1'||list(r.numericRemainders,0).length))return fail();}
 const context=closed(r.context,['scope','countryCode','projectType','sessionId']),period=closed(r.period,['start','endExclusive']);
 if(r.contractVersion!==(statistical?request.contractVersion:compiled?'1.1.0':'1.0.0')||r.contractVersion!==request.contractVersion||r.methodVersion!==(statistical?'COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1':compiled?'COUPLED_COMPILED_FINITE_V1':'COUPLED_FORMAL_FIRST_YEAR_V1')||r.requestId!==request.requestId||r.runId!==request.requestId
  ||(['scope','countryCode','projectType','sessionId'] as const).some(k=>context[k]!==request.context[k])||(['start','endExclusive'] as const).some(k=>period[k]!==request.period[k])||typeof r.inputSha256!=='string'||!/^[a-f0-9]{64}$/.test(r.inputSha256))return fail();
 const axis=list(r.timestamps,8760);if(axis.some((t,i)=>t!==request.timestamps[i]))return fail();
 const h=closed(r.hourly,hours);for(const v of Object.values(h))for(const q of list(v,8760))display(q);
 const missing=request.baseLoadKwh.flatMap((q,i)=>q===null?[i]:[]);if(JSON.stringify(r.missingIndexes)!==JSON.stringify(missing))return fail();
 const selected=codes.filter(c=>request.models.some(m=>m.modelCode===c)),models=new Set<string>(selected);
 flowList(r.sourceFlows,false,models);
 const years=request.overrides.operatingYears??(request.profile.configuration.parameters as {operatingYears:number}).operatingYears;
 for(const [index,v] of list(r.models,selected.length).entries()){
  const m=closed(v,['modelCode','physical','actual','annualSummary']);if(m.modelCode!==selected[index])return fail();
  const p=closed(m.physical,['capacityKw','capacityKwh','missingIndexes']);display(p.capacityKw);indexes(p.missingIndexes);
  if(m.modelCode==='STORAGE')display(p.capacityKwh);else if(p.capacityKwh!==null)return fail();
  const actual=closed(m.actual,['outputKwh','inputKwh','toSiteLoadKwh']);for(const v of Object.values(actual))for(const q of list(v,8760))display(q);
  for(const [i,v] of list(m.annualSummary,years).entries()){const s=closed(v,['year','outputKwh','inputKwh','toSiteLoadKwh']);scalarYear(s.year,i+1);for(const k of ['outputKwh','inputKwh','toSiteLoadKwh'])display(s[k]);}
 }
 const projection=closed(r.projection,['operatingYears','years',...(statistical?['methodVersion','firstYearStatistics']:[])]);if(projection.operatingYears!==years)return fail();
 if(statistical)checkStatisticalBasis(projection,request,selected);
 const numericTails=compiled?compiledNumericTails(r.numericRemainders,request,years):new Map<string,Exact>();
 const startYear=Number(request.period.start.slice(0,4)),startMonth=Number(request.period.start.slice(5,7));
 for(const [yi,v] of list(projection.years,years).entries()){
  const y=closed(v,['year','months','storage',...(statistical?['basis']:[])]);scalarYear(y.year,yi+1);
  if(statistical&&y.basis!==(yi===0?'FIRST_YEAR_ACTUAL':'FIRST_YEAR_BAND_STATISTICS'))return fail();
  if(y.storage===null){if(models.has('STORAGE'))return fail();}
  else{
   if(!models.has('STORAGE'))return fail();
   const keys=['startSohExact','endSohExact','energyFactorExact','cyclesExact','cumulativeCyclesExact','initialInventoryDischargeKwhExact'],s=closed(y.storage,[...keys,'replacedAtStart','replacementNextYear',...(statistical?[]:['sourceLimited'])]);
   for(const key of keys)rational(s[key]);for(const key of ['replacedAtStart','replacementNextYear',...(statistical?[]:['sourceLimited'])])if(typeof s[key]!=='boolean')return fail();
   if(rational(s.startSohExact).compare('1')>0||rational(s.endSohExact).compare(rational(s.startSohExact))>0)return fail();
  }
  for(const [mi,v] of list(y.months,12).entries()){
   const m=closed(v,['month','totals','generationKwh','flows',...(statistical?['bands']:[]),...(Object.hasOwn(request.statisticalBasis??{},'billingClassification')?['billingDeliveredKwhByBand']:[])]),absolute=startYear*12+startMonth-1+yi*12+mi;
   if(m.month!==`${Math.floor(absolute/12).toString().padStart(4,'0')}-${String(absolute%12+1).padStart(2,'0')}`)return fail();
   const t=closed(m.totals,[...hours,'dieselFuelLiters']),g=closed(m.generationKwh,['WIND','PV','DIESEL']);for(const q of Object.values(t))rational(q);for(const q of Object.values(g))rational(q);
   if(statistical)checkStatisticalBands(m.bands,models);
   if(Object.hasOwn(request.statisticalBasis??{},'billingClassification')){checkMatchingStatisticalBands(m.bands,m,models);const billing=m.billingDeliveredKwhByBand;if(!billing||typeof billing!=='object'||Array.isArray(billing)||!Object.keys(billing).length||Object.keys(billing).some(k=>!['SHARP_PEAK','PEAK','FLAT','VALLEY','DEEP_VALLEY','UNCLASSIFIED'].includes(k))||Object.values(billing).reduce<Exact>((sum,q)=>sum.add(rational(q)),Exact.of('0')).compare(rational((m.totals as Record<string,unknown>).chargingDeliveredKwh))!==0)return fail();}
   const f=flowList(m.flows,true,models);if(statistical&&yi>0)continue;
   const sum=(source?:string,sink?:string)=>f.reduce((a,r)=>source!==undefined&&source!==r.source||sink!==undefined&&sink!==r.sink?a:a.add(rational(r.energyKwhExact)),Exact.of('0'));
   // Each independently rounded operand can contribute half a unit in its
   // declared precision. Bound the error by the number of summed operands;
   // never use a percentage tolerance or alter the supplied exact facts.
   const count=(source?:string,sink?:string)=>f.filter(r=>(source===undefined||source===r.source)&&(sink===undefined||sink===r.sink)).length;
   for(const source of ['WIND','PV','DIESEL']){
    const tail=source==='PV'?(numericTails.get(String(m.month))??Exact.of('0')):Exact.of('0');
    if(!withinCouplingRounding(sum(source).add(tail),rational(g[source]),2,count(source)))return fail();
   }
   const expected:Record<string,[Exact,number]>={servedBaseKwh:[sum(undefined,'BASE_LOAD'),count(undefined,'BASE_LOAD')],gridImportKwh:[sum('GRID'),count('GRID')],gridExportKwh:[sum(undefined,'GRID'),count(undefined,'GRID')],storageChargeKwh:[sum(undefined,'STORAGE'),count(undefined,'STORAGE')],storageDischargeKwh:[sum('STORAGE').add(sum('INITIAL_STORAGE')),count('STORAGE')+count('INITIAL_STORAGE')],dieselGenerationKwh:[rational(g.DIESEL),1],dumpedKwh:[sum(undefined,'CURTAILMENT'),count(undefined,'CURTAILMENT')]};
   for(const [key,[amount,terms]] of Object.entries(expected))if(!withinCouplingRounding(amount,rational(t[key]),2,terms))return fail();
   if(!withinCouplingRounding(rational(t.servedBaseKwh).add(rational(t.unservedBaseKwh)),rational(t.baseLoadKwh),2,2)||!withinCouplingRounding(rational(t.chargingDeliveredKwh).add(rational(t.chargingUnmetKwh)),rational(t.chargingRequestedKwh),2,2))return fail();
  }
 }
 if(statistical&&list(r.warnings).includes('STORAGE_ANNUAL_SOURCE_LIMITED'))return fail();
 const seen=new Set<string>();for(const w of list(r.warnings)){if(typeof w!=='string'||!warnings.includes(w)||seen.has(w))return fail();seen.add(w);}
 return owned?immutableAssembly(value as CoupledResult):copyFormal(value as CoupledResult);
}

/** Rounding allowance for independently serialized quantities, in absolute units.
 * Two-place energy and four-place money; arithmetic remains exact rational. */
function withinCouplingRounding(actual:Exact,expected:Exact,places:2|4,terms:number):boolean{
 const difference=actual.sub(expected),absolute=difference.compare('0')<0?Exact.of('0').sub(difference):difference;
 return absolute.compare(new Exact(BigInt(terms+1),2n*10n**BigInt(places)))<=0;
}
/** Explicit numerical residues stay outside physical loss and cash flows. */
function compiledNumericTails(value:unknown,request:CoupledRequest,years:number):Map<string,Exact>{
 const rows=list(value),byMonth=new Map<string,Exact>(),groups=new Map<string,{raw:Exact;work:Exact;sum:Exact}>(),seen=new Set<string>();
 if(rows.length>years*8760*2)return fail();
 for(const value of rows){
  const r=closed(value,['year','month','hour','source','sink','energyKwh','rawCapKwh','workingChargeKwh','valuationCny','isCashIncome','isPhysicalLoss']);
  if(typeof r.year!=='number'||!Number.isSafeInteger(r.year)||r.year<2||r.year>years||typeof r.hour!=='number'||!Number.isSafeInteger(r.hour)||r.hour<0||r.hour>=8760||r.source!=='PV'||!['GRID','CURTAILMENT'].includes(String(r.sink))||r.isCashIncome!==false||r.isPhysicalLoss!==false)return fail();
  const date=request.timestamps[r.hour]!,month=String(Number(date.slice(0,4))+r.year-1).padStart(4,'0')+date.slice(4,7);if(r.month!==month)return fail();
  const amount=rational(r.energyKwh),raw=rational(r.rawCapKwh),work=rational(r.workingChargeKwh),key=r.year+':'+r.hour,route=key+':'+r.sink;
  if(seen.has(route)||work.compare(raw)>0||work.mul('1000000000000').d!==1n)return fail();seen.add(route);
  const previous=groups.get(key);if(previous&&(previous.raw.compare(raw)!==0||previous.work.compare(work)!==0))return fail();
  groups.set(key,{raw,work,sum:(previous?.sum??Exact.of('0')).add(amount)});byMonth.set(month,(byMonth.get(month)??Exact.of('0')).add(amount));
  const price=request.valuation?.priceCnyPerKwh[r.hour]??null;
  if(price===null){if(r.valuationCny!==null)return fail();}else{const p=typeof price==='string'?Exact.of(price):rational(price,true);if(r.valuationCny===null||!withinCouplingRounding(rational(r.valuationCny,true),amount.mul(p),4,1))return fail();}
 }
 for(const g of groups.values())if(g.raw.sub(g.work).compare(g.sum)!==0)return fail();
 return byMonth;
}


function statisticalEqual(left:unknown,right:unknown):boolean{
 if(left===right)return true;
 if(left===null||right===null||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
 const a=left as Record<string,unknown>,b=right as Record<string,unknown>,keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&statisticalEqual(a[key],b[key]));
}
function checkStatisticalBands(value:unknown,models:Set<string>){
 const seen=new Set<string>(),bands=list(value);if(bands.length<1||bands.length>6)return fail();
 for(const value of bands){
  const b=closed(value,['band','hoursExact','totals','generationKwh','flows','storageCyclesExact','referencePriceCnyPerKwhExact']);
  if(typeof b.band!=='string'||!['SHARP_PEAK','PEAK','FLAT','VALLEY','DEEP_VALLEY','UNCLASSIFIED','RESIDENTIAL'].includes(b.band)||seen.has(b.band))return fail();seen.add(b.band);
  rational(b.hoursExact);rational(b.storageCyclesExact);if(b.referencePriceCnyPerKwhExact!==null)rational(b.referencePriceCnyPerKwhExact,true);
  for(const q of Object.values(closed(b.totals,[...hours,'dieselFuelLiters'])))rational(q);
  for(const q of Object.values(closed(b.generationKwh,['WIND','PV','DIESEL'])))rational(q);
  flowList(b.flows,true,models);
 }
}
function checkMatchingStatisticalBands(value:unknown,month:Record<string,unknown>,models:Set<string>){
 checkStatisticalBands(value,models);const bands=list(value) as Record<string,unknown>[];
 for(const field of ['totals','generationKwh'])for(const [key,expected] of Object.entries(month[field] as Record<string,unknown>))if(bands.reduce((sum,b)=>sum.add(rational((b[field] as Record<string,unknown>)[key])),Exact.of('0')).compare(rational(expected))!==0)return fail();
 const amounts=(groups:unknown[])=>{const result=new Map<string,{q:Exact;v:Exact|null}>();for(const values of groups)for(const f of flowList(values,true,models)){const key=f.source+'>'+f.sink,previous=result.get(key),price=f.purchaseValueCnyExact===null?null:rational(f.purchaseValueCnyExact,true);result.set(key,{q:(previous?.q??Exact.of('0')).add(rational(f.energyKwhExact)),v:previous?.v===null||price===null?null:(previous?.v??Exact.of('0')).add(price)});}return result;};
 const expected=amounts([month.flows]),actual=amounts(bands.map(b=>b.flows));if(expected.size!==actual.size)return fail();
 for(const [key,row]of expected){const got=actual.get(key);if(!got||got.q.compare(row.q)!==0||(got.v===null)!==(row.v===null)||got.v!==null&&row.v!==null&&got.v.compare(row.v)!==0)return fail();}
}
function checkStatisticalBasis(projection:Record<string,unknown>,request:CoupledRequest,selected:readonly string[]){
 if(projection.methodVersion!=='FIRST_YEAR_BAND_STATISTICS_V1')return fail();
 const separateBilling=Object.hasOwn(request.statisticalBasis??{},'billingClassification');
 const b=closed(projection.firstYearStatistics,['methodVersion','classification','sourceAllocation','valuationSourceIdentity','models','modelCodes','months','storage',...(separateBilling?['billingClassification']:[])]);
 if(separateBilling){const secondary=request.statisticalBasis!.billingClassification,c=closed(b.billingClassification,['mode','sourceReferences']);if(!selected.includes('CHARGING')||c.mode!==(secondary?.mode??'UNCLASSIFIED')||!statisticalEqual(c.sourceReferences,secondary?.sourceReferences??[]))return fail();}
 const classification=closed(b.classification,['mode','sourceReferences']),adopted=request.statisticalBasis?.classification;
 const mode=adopted?.mode??(request.context.projectType==='RESIDENTIAL'?'RESIDENTIAL':'UNCLASSIFIED');
 if(b.methodVersion!=='FIRST_YEAR_BAND_STATISTICS_V1'||classification.mode!==mode||!statisticalEqual(classification.sourceReferences,adopted?.sourceReferences??[])||b.valuationSourceIdentity!==(request.valuation?.sourceIdentity??null)||b.sourceAllocation!==(request.overrides.sourceAllocation??(request.profile.configuration.parameters as {sourceAllocation:string}).sourceAllocation)||!statisticalEqual(b.modelCodes,[...selected].sort()))return fail();
 const renewable=selected.filter(c=>c==='WIND'||c==='PV'),configs=closed(b.models,renewable);
 for(const [code,v] of Object.entries(configs)){const c=closed(v,['annualDegradation','consumptionMode']);const input=request.models.find(m=>m.modelCode===code) as {consumptionMode?:string}|undefined;if(c.consumptionMode!==input?.consumptionMode)return fail();if(c.annualDegradation!==null&&rational(c.annualDegradation).compare('1')>=0||!(['1.4.0','1.5.0'].includes(request.contractVersion)?['ONSITE','FULL_EXPORT','ONSITE_CURTAIL']:['ONSITE','FULL_EXPORT']).includes(String(c.consumptionMode)))return fail();}
 const first=closed(list(projection.years)[0],['year','basis','months','storage']),actual=list(first.months,12),models=new Set(selected);
 for(const [i,value]of list(b.months,12).entries()){
  const secondary=separateBilling?['billingDeliveredKwhByBand']:[],m=closed(value,['month','bands',...secondary]),a=closed(actual[i],['month','totals','generationKwh','flows','bands',...secondary]);
   if(separateBilling&&!statisticalEqual(m.billingDeliveredKwhByBand,a.billingDeliveredKwhByBand))return fail();
  if(m.month!==a.month||!statisticalEqual(m.bands,a.bands))return fail();checkStatisticalBands(m.bands,models);
 }
 if(b.storage!==null){
  if(!models.has('STORAGE'))return fail();
  const s=closed(b.storage,['initialSoh','firstCycles','firstChargeKwh','firstDischargeKwh','initialInventoryDischargeKwh','repeatChargeBySourceKwh','repeatDischargeKwh','cyclesPerPercent','cycleLife','sohThreshold','replacementMode',...(Object.hasOwn(b.storage as object,'firstReplacementYear')?['firstReplacementYear']:[])]);
  if(s.firstReplacementYear!==request.statisticalBasis?.storageFirstReplacementYear)return fail();
  for(const [key,value]of Object.entries(s))if(key==='firstReplacementYear'){if(!Number.isInteger(value)||Number(value)<2||Number(value)>Number(projection.operatingYears))return fail();}else if(key==='replacementMode'){if(!['SOH_THRESHOLD','CUMULATIVE_EFC'].includes(String(value)))return fail();}else if(key==='repeatChargeBySourceKwh'){for(const q of Object.values(closed(value,['WIND','PV','GRID'])))rational(q);}else rational(value);
 }else if(models.has('STORAGE'))return fail();
}
