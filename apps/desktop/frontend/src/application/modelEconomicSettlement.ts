import {Exact,economicSum} from './economicDecimal';
import {economicGet,parseEconomicProfiles,type EconomicProfile} from './modelEconomicDefaults';
import type {PvBandClassification} from './pvGenerationClassification';
import {residentialMonthlySaving,residentialDisplay,summarizeResidentialMonths,type ResidentialCalculation,type PvResidentialReference} from './pvResidentialEconomics';
import type {StorageExactBasis} from './storageEconomicSettlement';
export type ModelCode='PV'|'WIND'|'STORAGE'|'CHARGING'|'DIESEL';
export type EconomicQuantity=string|Exact|null;
export interface EconomicYear{year:number;timestamps:readonly string[];
 loadKwh?:readonly EconomicQuantity[];
 generationKwh?:readonly EconomicQuantity[];selfConsumedKwh?:readonly EconomicQuantity[];exportKwh?:readonly EconomicQuantity[];
 chargeKwh?:readonly EconomicQuantity[];dischargeKwh?:readonly EconomicQuantity[];deliveredKwh?:readonly EconomicQuantity[];fuelLiters?:readonly EconomicQuantity[]}
export interface EconomicBasis{model:ModelCode;physicalIdentity:{requestId:string;inputSha256?:string};capacityBaseUnits:string;
 storage?:StorageExactBasis;
 materialQuote?:{amountCny:string|null;lines:unknown[];exactAmount?:Exact|null};
 exactSettlementIdentity?:string;
 operatingYears:number;fullLifecycle:boolean;replacementYears:readonly number[];years:Iterable<EconomicYear>}
export interface EconomicPrices{purchase?:EconomicQuantity[];export?:(string|null)[];source:unknown;taxInclusive:boolean|null;
 residential?:PvResidentialReference;
 exportFlatCnyPerKwh?:EconomicQuantity;
 purchaseBands?:{minuteCounts:number[][];rates:(string|null)[][];noPeriodBands?:boolean[][]}}
export interface MechanismAdjustment{year:number;month:string;status:'AVAILABLE'|'MISSING'|'AMBIGUOUS'|'UNAVAILABLE';eligibleKwh:string|null;mechanismPrice:string|null;marketReference:string|null;source:unknown}
export interface PvExportSettlementOptions{method:'PV_EXPORT_VOLUME_SPLIT_V1'|'WIND_EXPORT_VOLUME_SPLIT_V1';enabled:boolean|null;executionStartMonth:string;policy:{ratio:string|null;mechanismPrice:string|null;executionYears:number|null;eligibleLimitKwh:string|null;source:unknown}|null}
export interface EconomicLine{year:number;code:string;classification:'DIRECT_CASH'|'AVOIDED_COST'|'POTENTIAL'|'EXPENSE';amountCny:string|null;status:'COMPLETE'|'MISSING'|'NOT_APPLICABLE'|'POTENTIAL';reason:string|null;monthly?:{month:string;amountCny:string|null}[]}
function nullable(value:unknown):Exact|null{return value==null?null:Exact.of(value as string);}
function purchaseBandRate(tariff:NonNullable<EconomicPrices['purchaseBands']>,hour:number,band:number,aligned:boolean|undefined,parse:(value:EconomicQuantity|undefined)=>Exact|null=nullable):Exact|null{
 const counts=tariff.minuteCounts[hour];
 if(tariff.noPeriodBands?.[hour]?.[band]===true&&counts?.length===5&&counts[band]===0
  &&counts.every(v=>Number.isInteger(v)&&v>=0&&v<=60)&&counts.reduce((a,b)=>a+b,0)===60)return Exact.of('0');
 return aligned?parse(tariff.rates[hour]?.[band]):null;
}
function total(values:readonly EconomicQuantity[]|undefined,n:number):Exact|null{if(!values||values.length!==n||values.some(v=>v===null))return null;if(values.some(v=>Exact.of(v!).compare('0')<0))throw Error('ECONOMIC_NEGATIVE_QUANTITY');return economicSum(values as (string|Exact)[]);}
function weighted(values:readonly EconomicQuantity[]|undefined,prices:readonly EconomicQuantity[]|undefined,n:number):Exact|null{
 if(!values||!prices||values.length!==n||prices.length!==n||values.some(v=>v===null)||prices.some(v=>v===null))return null;
 let sum=Exact.of('0');for(let i=0;i<n;i++){const quantity=Exact.of(values[i]!);if(quantity.compare('0')<0)throw Error('ECONOMIC_NEGATIVE_QUANTITY');sum=sum.add(quantity.mul(prices[i]!));}return sum;
}
function mul(a:Exact|null,b:Exact|null){return a===null||b===null?null:a.mul(b);}
function exportWeighted(q:readonly EconomicQuantity[]|undefined,p:readonly EconomicQuantity[]|undefined,n:number){
 if(!q||q.length!==n)return null;let sum=Exact.of('0');
 for(let i=0;i<n;i++){const v=nullable(q[i]);if(v===null)return null;if(v.compare('0')<0)throw Error('ECONOMIC_NEGATIVE_QUANTITY');if(v.compare('0')===0)continue;const rate=nullable(p?.length===n?p[i]:null);if(rate===null)return null;sum=sum.add(v.mul(rate));}return sum;
}
function exportAmount(q:readonly EconomicQuantity[]|undefined,price:EconomicPrices|undefined,n:number,indices?:readonly number[]){
 if(Object.hasOwn(price??{},'exportFlatCnyPerKwh')){const quantity=total(q,n);return quantity?.compare('0')===0?Exact.of('0'):mul(quantity,nullable(price?.exportFlatCnyPerKwh));}
 return exportWeighted(q,indices?price?.export?indices.map(i=>price.export![i]??null):undefined:price?.export,n);
}
export function pvExportMonth(q:Exact|null,fullMarket:Exact|null,month:string,options:PvExportSettlementOptions){
 const zero=()=>Exact.of('0');
 if(options.method!=='PV_EXPORT_VOLUME_SPLIT_V1'&&options.method!=='WIND_EXPORT_VOLUME_SPLIT_V1')throw Error('PV_EXPORT_METHOD_INVALID');
 if(options.policy?.eligibleLimitKwh!=null)throw Error('PV_EXPORT_LIMIT_REQUIRES_REVIEW');
 if(q?.compare('0')===0||options.enabled===false)return {eligible:zero(),trade:q,nominal:zero(),market:zero()};
 const unknown={eligible:null,trade:null,nominal:null,market:null};
 if(q===null||options.enabled!==true)return unknown;
 const policy=options.policy,r=nullable(policy?.ratio),years=policy?.executionYears,start=options.executionStartMonth;
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(start)||years==null||r===null)return unknown;
 if(!Number.isSafeInteger(years)||years<1||years>9999||r.compare('0')<0||r.compare('1')>0)throw Error('PV_EXPORT_POLICY_INVALID');
 const offset=(Number(month.slice(0,4))-Number(start.slice(0,4)))*12+Number(month.slice(5))-Number(start.slice(5));
 const ratio=offset<0||offset>=years*12?zero():r,eligible=q.mul(ratio),trade=q.sub(eligible);
 return {eligible,trade,nominal:eligible.compare('0')===0?zero():mul(eligible,nullable(policy?.mechanismPrice)),market:trade.compare('0')===0?zero():mul(fullMarket,Exact.of('1').sub(ratio))};
}
export interface CarbonMonth {year:number;month:string;factor:string|null;price:string|null;source:unknown}
type PvBandTotal={g:Exact|null;q:Exact|null;purchase:Exact|null;project:Exact|null};
type PvTotals={generation:Exact|null;consumed:Exact|null;exported:Exact|null;purchase:Exact|null;market:Exact|null;bands:PvBandTotal[]};
type PvMonthTotals=PvTotals&{month:string;originalLoad?:Exact|null;residential?:ResidentialCalculation};
type PvYearTotals=PvTotals&{year:number;months:PvMonthTotals[]};
export interface PreparedPvEconomics {years:PvYearTotals[];prices:Record<number,EconomicPrices>;residential?:true}
type ChargingTotals={gridKwh:Exact|null;deliveredKwh:Exact|null;purchaseCny:Exact|null;deliveredByBand?:Record<string,Exact>|undefined;electricityCny?:Exact|null};
/** Explicit project bill rates applied to the same exact delivered band quantities. */
export function chargingBillElectricityCharge(row:ChargingTotals,rates:readonly(string|null)[]):Exact|null{
 if(row.deliveredKwh?.n===0n)return Exact.of('0');
 if(row.deliveredKwh===null||!row.deliveredByBand)return null;
 const bands=['SHARP_PEAK','PEAK','FLAT','VALLEY','DEEP_VALLEY'];let sum=Exact.of('0'),quantity=Exact.of('0');
 for(const [band,q] of Object.entries(row.deliveredByBand)){
  quantity=quantity.add(q);
  if(q.n===0n)continue;
  const index=band==='RESIDENTIAL'?2:bands.indexOf(band),rate=index<0?null:rates[index];
  if(rate==null)return null;sum=sum.add(q.mul(rate));
 }
 return quantity.compare(row.deliveredKwh)===0?sum:null;
}
function chargingElectricityCharge(row:ChargingTotals,profile:EconomicProfile):Exact|null{
 if(Object.hasOwn(row,'electricityCny'))return row.electricityCny??null;
 return row.deliveredKwh?.n===0n?Exact.of('0'):mul(row.deliveredKwh,nullable(economicGet(profile,'income.electricityChargeCnyPerKwh')));
}
/** Uses delivered battery energy from the same adopted physical band statistics. */
export function chargingServiceCharge(row:ChargingTotals,profile:EconomicProfile):Exact|null{
 const flat=nullable(economicGet(profile,'income.serviceFeeCnyPerKwh'));
 const charge=(q:Exact|null,p:Exact|null)=>q?.n===0n?Exact.of('0'):q===null||p===null?null:q.mul(p);
 if(!row.deliveredByBand)return charge(row.deliveredKwh,flat);
 const keys:Record<string,string>={SHARP_PEAK:'serviceFeeSharpPeakCnyPerKwh',PEAK:'serviceFeePeakCnyPerKwh',VALLEY:'serviceFeeValleyCnyPerKwh',DEEP_VALLEY:'serviceFeeDeepValleyCnyPerKwh'};
 let total:Exact|null=Exact.of('0');
 for(const [band,q] of Object.entries(row.deliveredByBand)){
  const key=keys[band],income=profile.income as Record<string,unknown>|undefined;
  const fee=key&&income&&Object.hasOwn(income,key)?nullable(income[key]):flat;
  const amount=charge(q,fee);total=total===null||amount===null?null:total.add(amount);
 }
 return total;
}
export interface PreparedChargingEconomics {total:ChargingTotals;months:(ChargingTotals&{month:string})[]}
/** One exact first-year pass, shared by all projected years and financial edits. */
export function prepareChargingEconomics(basis:EconomicBasis,prices:Record<number,EconomicPrices>):PreparedChargingEconomics{
 if(basis.model!=='CHARGING')throw Error('CHARGING_ECONOMIC_MODEL_INVALID');
 const year=basis.years[Symbol.iterator]().next().value as EconomicYear|undefined;
 if(!year||year.year!==1||!year.timestamps.length)throw Error('ECONOMIC_EXACT_BASIS_INVALID');
 const n=year.timestamps.length,months=new Map<string,{month:string;sums:PreparationSum[]}>();
 const grid=year.chargeKwh?.length===n?year.chargeKwh:null,delivered=year.deliveredKwh?.length===n?year.deliveredKwh:null;
 const rates=prices[1]?.purchase?.length===n?prices[1]!.purchase:null,zero=Exact.of('0');
 for(let i=0;i<n;i++){
  const stamp=year.timestamps[i]!;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/.test(stamp))throw Error('ECONOMIC_AXIS_INVALID');
  const month=stamp.slice(0,7);let row=months.get(month);if(!row){row={month,sums:[new PreparationSum(),new PreparationSum(),new PreparationSum()]};months.set(month,row);}
  const q=nullable(grid?.[i]),d=nullable(delivered?.[i]);
  if(q!==null&&q.n<0n||d!==null&&d.n<0n)throw Error('ECONOMIC_NEGATIVE_QUANTITY');
  row.sums[0]!.add(q);row.sums[1]!.add(d);row.sums[2]!.add(q?.n===0n?zero:mul(q,nullable(rates?.[i])));
 }
 const rows=[...months.values()].map(r=>({month:r.month,gridKwh:r.sums[0]!.finish(zero),deliveredKwh:r.sums[1]!.finish(zero),purchaseCny:r.sums[2]!.finish(zero)}));
 return {months:rows,total:{gridKwh:sumExact(rows.map(r=>r.gridKwh)),deliveredKwh:sumExact(rows.map(r=>r.deliveredKwh)),purchaseCny:sumExact(rows.map(r=>r.purchaseCny))}};
}
/** A view of the single settlement, not another ledger. Never allocates annual costs to months. */
export function settleChargingDetails(prepared:PreparedChargingEconomics,profile:EconomicProfile,settled:ReturnType<typeof settleModelEconomics>,operatingYears:number|null){
 const text=(v:Exact|null)=>v?.text()??null,rate=(key:string)=>nullable(economicGet(profile,key));
 const fee=rate('income.electricityChargeCnyPerKwh'),service=rate('income.serviceFeeCnyPerKwh');
 const display=(r:ChargingTotals)=>{
  const electricity=chargingElectricityCharge(r,profile),serviceCny=r===prepared.total&&prepared.months.length?prepared.months.map(m=>chargingServiceCharge(m,profile)).reduce((a,b)=>addExact(a,b),Exact.of('0') as Exact|null):chargingServiceCharge(r,profile);
  return {gridKwh:text(r.gridKwh),deliveredKwh:text(r.deliveredKwh),purchaseCny:text(r.purchaseCny),
   purchasePriceCnyPerKwh:r.gridKwh?.n===0n?'0':r.gridKwh&&r.purchaseCny?r.purchaseCny.div(r.gridKwh).text():null,
    electricityPriceCnyPerKwh:Object.hasOwn(r,'electricityCny')?(r.deliveredKwh?.n&&electricity!==null?electricity.div(r.deliveredKwh).text():null):text(fee),servicePriceCnyPerKwh:r.deliveredKwh?.n&&serviceCny!==null?serviceCny.div(r.deliveredKwh).text():text(service),electricityCny:text(electricity),serviceCny:text(serviceCny),incomeCny:text(addExact(electricity,serviceCny))};
 };
 return {method:'CHARGING_FIRST_YEAR_REPEAT_V1' as const,operatingYears,priceAssumption:'FIRST_YEAR_SAME_QUANTITIES_AND_PRICES' as const,
  years:Array.from({length:operatingYears??1},(_,i)=>{
   const year=i+1,expenses=settled.expense.filter(l=>l.year===year),incomes=settled.income.filter(l=>l.year===year);
   return {year,...display(prepared.total),expenses,incomes,months:i===0?prepared.months.map(m=>({month:m.month,...display(m),
    expenses:expenses.map(l=>{const match=l.monthly?.find(r=>r.month===m.month);return {code:l.code,amountCny:match?.amountCny??null,status:match?(match.amountCny===null?'MISSING':'COMPLETE'):'UNALLOCATED'};})})):[]};
  })};
}
const addExact=(a:Exact|null,b:Exact|null)=>a===null||b===null?null:a.add(b);
const sumExact=(xs:(Exact|null)[])=>xs.every(x=>x!==null)?economicSum(xs as Exact[]):null;
type DieselTotals={toLoadKwh:Exact|null;fuelLiters:Exact|null};
export interface PreparedDieselEconomics {total:DieselTotals;months:(DieselTotals&{month:string})[]}
/** Current-snapshot quantities only; financial price edits never reread the hourly basis. */
export function prepareDieselEconomics(basis:EconomicBasis):PreparedDieselEconomics{
 if(basis.model!=='DIESEL')throw Error('DIESEL_ECONOMIC_MODEL_INVALID');
 const year=basis.years[Symbol.iterator]().next().value as EconomicYear|undefined;
 if(!year||year.year!==1||!year.timestamps.length)throw Error('ECONOMIC_EXACT_BASIS_INVALID');
 const n=year.timestamps.length,load=year.selfConsumedKwh?.length===n?year.selfConsumedKwh:null,fuel=year.fuelLiters?.length===n?year.fuelLiters:null;
 const months=new Map<string,{month:string;load:PreparationSum;fuel:PreparationSum}>(),zero=Exact.of('0');
 for(let i=0;i<n;i++){
  const stamp=year.timestamps[i]!;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/.test(stamp))throw Error('ECONOMIC_AXIS_INVALID');
  const month=stamp.slice(0,7);let row=months.get(month);if(!row){row={month,load:new PreparationSum(),fuel:new PreparationSum()};months.set(month,row);}
  const q=nullable(load?.[i]),f=nullable(fuel?.[i]);if(q!==null&&q.n<0n||f!==null&&f.n<0n)throw Error('ECONOMIC_NEGATIVE_QUANTITY');
  row.load.add(q);row.fuel.add(f);
 }
 const rows=[...months.values()].map(r=>({month:r.month,toLoadKwh:r.load.finish(zero),fuelLiters:r.fuel.finish(zero)}));
 return {months:rows,total:{toLoadKwh:sumExact(rows.map(r=>r.toLoadKwh)),fuelLiters:sumExact(rows.map(r=>r.fuelLiters))}};
}
function dieselAmounts(row:DieselTotals,profile:EconomicProfile){
 const enabled=economicGet(profile,'income.dieselSaleEnabled'),salePrice=nullable(economicGet(profile,'income.dieselSaleCnyPerKwh')),fuelPrice=nullable(economicGet(profile,'expense.fuelPriceCnyPerL'));
 const product=(q:Exact|null,p:Exact|null)=>q?.n===0n?Exact.of('0'):mul(q,p);
 return {salePrice,fuelPrice,sale:enabled===false?Exact.of('0'):product(row.toLoadKwh,enabled===true?salePrice:null),fuel:product(row.fuelLiters,fuelPrice)};
}
/** A monthly/yearly view of the same settlement, not a second ledger. */
export function settleDieselDetails(prepared:PreparedDieselEconomics,profile:EconomicProfile,settled:ReturnType<typeof settleModelEconomics>,operatingYears:number|null){
 const text=(v:Exact|null)=>v?.text()??null;
 const display=(r:DieselTotals)=>{const a=dieselAmounts(r,profile);return {toLoadKwh:text(r.toLoadKwh),fuelLiters:text(r.fuelLiters),salePriceCnyPerKwh:text(a.salePrice),fuelPriceCnyPerL:text(a.fuelPrice),saleCny:text(a.sale),fuelCny:text(a.fuel)};};
 const expensesByYear=new Map<number,EconomicLine[]>(),incomeByYear=new Map<number,EconomicLine[]>();
 for(const [lines,map] of [[settled.expense,expensesByYear],[settled.income,incomeByYear]] as const)for(const l of lines){if(!map.has(l.year))map.set(l.year,[]);map.get(l.year)!.push(l);}
 return {method:'DIESEL_FIRST_YEAR_REPEAT_V1' as const,operatingYears,priceAssumption:'FIRST_YEAR_SAME_QUANTITIES_AND_PRICES' as const,
  years:Array.from({length:operatingYears??1},(_,i)=>{
   const year=i+1,expenses=expensesByYear.get(year)??[],incomes=incomeByYear.get(year)??[];
   return {year,...display(prepared.total),expenses,incomes,months:i===0?prepared.months.map(m=>({month:m.month,...display(m),
    expenses:expenses.map(l=>{const match=l.monthly?.find(r=>r.month===m.month);return {code:l.code,amountCny:match?.amountCny??null,status:match?(match.amountCny===null?'MISSING':'COMPLETE'):'UNALLOCATED'};})})):[]};
  })};
}
// Preparation-local denominator buckets: addition stays exact, but repeated
// denominators are combined before normalization instead of once per hour.
export class PreparationSum{
 private terms:Map<bigint,bigint>|undefined;
 constructor(private missing=false){}
 add(value:Exact|null){
  if(this.missing)return;
  if(value===null){this.missing=true;this.terms=undefined;return;}
  if(value.n===0n)return;
  this.terms??=new Map();this.terms.set(value.d,(this.terms.get(value.d)??0n)+value.n);
 }
 finish(zero:Exact):Exact|null{
  if(this.missing)return null;let result=zero;
  if(this.terms)for(const [d,n]of this.terms)if(n!==0n)result=new Exact(result.n*d+n*result.d,result.d*d);
  return result;
 }
}
/** Request-local exact aggregates. Bound to one physical snapshot, classification and
 * price selection; no global/persistent cache and no rounded display inputs. */
export function preparePvEconomics(basis:EconomicBasis,prices:Record<number,EconomicPrices>,classification:PvBandClassification|null,repeatFirstYearPurchase=false,zeroExportPrice=false):PreparedPvEconomics{
 if(basis.model!=='PV'&&basis.model!=='WIND')throw Error('ECONOMIC_PV_REQUIRED');
 const counts=classification?.minuteCounts;
 const valid=!!counts&&counts.every(r=>r.length===5&&r.every(v=>Number.isInteger(v)&&v>=0&&v<=60)&&r.reduce((a,b)=>a+b,0)===60);
 const shares=Array.from({length:61},(_,i)=>Exact.of(String(i)).div('60'));
 const plan=valid?counts!.map(row=>row.flatMap((m,b)=>m?[{b,share:shares[m]!}]:[])):[];
 const exactZero=Exact.of('0'),zero=()=>exactZero;
 const priceValues=new Map<string,Exact>();
 const priceValue=(v:EconomicQuantity|undefined):Exact|null=>{
  if(v==null)return null;if(v instanceof Exact)return v;
  let parsed=priceValues.get(v);if(!parsed){parsed=Exact.of(v);priceValues.set(v,parsed);}return parsed;
 };
 const product=(a:Exact|null,b:Exact|null):Exact|null=>a===null||b===null?null:a.n===0n||b.n===0n?exactZero:a.n===a.d?b:b.n===b.d?a:a.mul(b);
 const totalKeys=['generation','consumed','exported','purchase','market'] as const,bandKeys=['g','q','purchase','project'] as const;
 const sums=(ok:boolean)=>({totals:totalKeys.map(()=>new PreparationSum()),bands:Array.from({length:5},()=>bandKeys.map(()=>new PreparationSum(!ok))),load:new PreparationSum()});
 const fresh=(ok:boolean):PvTotals=>({generation:zero(),consumed:zero(),exported:zero(),purchase:zero(),market:zero(),bands:Array.from({length:5},()=>({g:ok?zero():null,q:ok?zero():null,purchase:ok?zero():null,project:ok?zero():null}))});
 const resident=prices[1]?.residential;
 const prepared:PreparedPvEconomics={years:[],prices:{...prices},...(resident?{residential:true as const}:{})};let firstMeans:(Exact|null)[]|null=null;
 for(const y of basis.years){
  const n=y.timestamps.length,ok=valid&&counts!.length===n,price=prices[y.year],inherit=!resident&&repeatFirstYearPurchase&&y.year>1&&!price?.purchase;
  const flatExport=Object.hasOwn(price??{},'exportFlatCnyPerKwh'),flatRate=flatExport?nullable(price?.exportFlatCnyPerKwh):null;
  const year:PvYearTotals={...fresh(ok),year:y.year,months:[]},months=new Map<string,{value:PvMonthTotals;sums:ReturnType<typeof sums>}>();
  const values=(items:readonly EconomicQuantity[]|undefined)=>items?.length===n?items:null;
  const gs=values(y.generationKwh),qs=values(y.selfConsumedKwh),es=values(y.exportKwh),ps=values(price?.purchase),ms=values(price?.export),loads=resident?values(y.loadKwh):null;
  for(let i=0;i<n;i++){
   const stamp=y.timestamps[i]!;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/.test(stamp))throw Error('ECONOMIC_AXIS_INVALID');
   const key=stamp.slice(0,7);let month=months.get(key);if(!month){month={value:{...fresh(ok),month:key,...(resident?{originalLoad:zero()}: {})},sums:sums(ok)};months.set(key,month);year.months.push(month.value);}
   if(resident)month.sums.load.add(nullable(loads?.[i]));
   const g=nullable(gs?.[i]),q=nullable(qs?.[i]),e=nullable(es?.[i]),p=priceValue(ps?.[i]),m=flatExport?null:priceValue(ms?.[i]);
   if(g!==null&&g.n<0n||q!==null&&q.n<0n||e!==null&&e.n<0n)throw Error('ECONOMIC_NEGATIVE_QUANTITY');
   const purchase=product(q,p),market=flatExport||zeroExportPrice&&e?.n===0n?zero():product(e,m);
   const totals=month.sums.totals;totals[0]!.add(g);totals[1]!.add(q);totals[2]!.add(e);totals[3]!.add(purchase);totals[4]!.add(market);
   if(!ok)continue;
   const tariff=price?.purchaseBands,aligned=!tariff||tariff.minuteCounts[i]?.every((v,b)=>v===counts![i]![b]);
   for(const {b,share} of plan[i]!){
    const bg=product(g,share),bq=product(q,share),bp=bq?.n===0n?zero():product(purchase,share);
    const rate=inherit?firstMeans?.[b]??null:classification?.mode==='TOU'&&tariff?purchaseBandRate(tariff,i,b,aligned,priceValue):p;
    const row=month.sums.bands[b]!;row[0]!.add(bg);row[1]!.add(bq);
    if(!inherit){const project=bq?.n===0n?zero():product(bq,rate);row[2]!.add(bp);row[3]!.add(project);}
   }
  }
  for(const month of months.values()){
   totalKeys.forEach((key,k)=>{month.value[key]=month.sums.totals[k]!.finish(exactZero);});
   month.value.bands.forEach((band,b)=>bandKeys.forEach((key,k)=>{band[key]=month.sums.bands[b]![k]!.finish(exactZero);}));
   if(resident)month.value.originalLoad=month.sums.load.finish(exactZero);
  }
  if(flatExport)for(const month of year.months)month.market=month.exported?.compare('0')===0?zero():mul(month.exported,flatRate);
  if(resident){
   for(const month of year.months){month.residential=residentialMonthlySaving(month.month,month.originalLoad??null,month.consumed,price?.residential??resident);month.purchase=month.residential.exactBenefit;}
   if(y.year>1)prepared.prices[y.year]={...price,source:{inherited:price?.source??null,purchaseAssumption:{kind:'FIRST_YEAR_RESIDENTIAL_TARIFF',source:resident.source}},taxInclusive:price?.taxInclusive??prices[1]?.taxInclusive??null};
  }
  if(inherit){
   for(const row of year.months){for(const [i,b] of row.bands.entries()){b.project=b.q?.compare('0')===0?zero():mul(b.q,firstMeans?.[i]??null);b.purchase=b.project;}row.purchase=sumExact(row.bands.map(b=>b.project));}
   prepared.prices[y.year]={...price,taxInclusive:price?.taxInclusive??prices[1]?.taxInclusive??null,source:{inherited:price?.source??null,purchaseAssumption:{kind:'FIRST_YEAR_CONSUMPTION_WEIGHTED_BANDS',firstYearSource:prices[1]?.source??null,means:firstMeans?.map(v=>v?{numerator:v.n.toString(),denominator:v.d.toString()}:null)??null}}};
  }
  // Explicit zero consumption needs no purchase price or classification. Keep
  // unknown generation bands unknown; this rule applies only to the new wind path.
  if(basis.model==='WIND')for(const month of year.months)if(month.consumed?.compare('0')===0)month.purchase=zero();
  // Exact rational addition is associative: monthly facts are the sole accumulator.
  for(const month of year.months){
   for(const key of ['generation','consumed','exported','purchase','market'] as const)year[key]=addExact(year[key],month[key]);
   for(let b=0;b<5;b++)for(const key of ['g','q','purchase','project'] as const)year.bands[b]![key]=addExact(year.bands[b]![key],month.bands[b]![key]);
  }
  if(y.year===1)firstMeans=year.bands.map(b=>b.project!==null&&b.q!==null&&b.q.compare('0')>0?b.project.div(b.q):null);
  prepared.years.push(year);
 }
 return prepared;
}
/** Reuse the request-local monthly energy and purchase-band aggregates on export-price edits. */
export function repricePreparedPvExport(prepared:PreparedPvEconomics,prices:Record<number,EconomicPrices>):PreparedPvEconomics{
 const updated={...prices};
 const years=prepared.years.map(year=>{
  const price=prices[year.year];if(!Object.hasOwn(price??{},'exportFlatCnyPerKwh'))throw Error('ECONOMIC_FLAT_EXPORT_PRICE_REQUIRED');
  const rate=nullable(price?.exportFlatCnyPerKwh),months=year.months.map(month=>({...month,market:month.exported?.compare('0')===0?Exact.of('0'):mul(month.exported,rate)}));
  const source=prepared.prices[year.year]?.source as {purchaseAssumption?:Record<string,unknown>}|null|undefined;
  if(year.year>1&&!price?.purchase&&source?.purchaseAssumption)updated[year.year]={...price!,taxInclusive:price?.taxInclusive??prices[1]?.taxInclusive??null,
   source:{inherited:price?.source??null,purchaseAssumption:prepared.residential?source.purchaseAssumption:{...source.purchaseAssumption,firstYearSource:prices[1]?.source??null}}};
  return {...year,months,market:sumExact(months.map(month=>month.market))};
 });
 return {...prepared,years,prices:updated};
}
/** View/finance facts only. Does not alter physical quantities or the original ledger lines. */
export function settlePvAnnualDetails(basis:EconomicBasis,profile:EconomicProfile,prices:Record<number,EconomicPrices>,
 mechanisms:readonly MechanismAdjustment[],classification:PvBandClassification|null,carbonMonths:readonly CarbonMonth[],
 settled:ReturnType<typeof settleModelEconomics>|undefined=undefined,monthly=false,prepared?:PreparedPvEconomics,pvExport?:PvExportSettlementOptions){
 if(basis.model!=='PV'&&basis.model!=='WIND')return [];
 const settlement=settled??settleModelEconomics(basis,profile,prices,mechanisms,prepared,pvExport);
 const result=[];
 const mode=economicGet(profile,'income.settlementMode');
 const sum=(values:(Exact|null)[])=>values.every(v=>v!==null)?economicSum(values as Exact[]):null;
 const text=(v:Exact|null)=>v?.text()??null;
 const unit=(amount:Exact|null,q:Exact|null)=>amount!==null&&q!==null&&q.compare('0')>0?amount.div(q).text():null;
 const shares=Array.from({length:61},(_,m)=>Exact.of(String(m)).div('60'));
 const fixed=nullable(economicGet(profile,'income.fixedPriceCnyPerKwh')),owner=nullable(economicGet(profile,'income.emcOwnerRatio'));
 const ownerShare=owner===null?null:Exact.of('1').sub(owner);
 const counts=classification?.minuteCounts;
 const countsValid=!!counts&&counts.every(row=>row.length===5&&row.every(v=>Number.isInteger(v)&&v>=0&&v<=60)&&row.reduce((a,b)=>a+b,0)===60);
 type Acc={g:Exact|null;q:Exact|null;a:Exact|null;p:Exact|null};
 const newBands=(valid:boolean)=>Array.from({length:5},():Acc=>({g:valid?Exact.of('0'):null,q:valid?Exact.of('0'):null,a:valid?Exact.of('0'):null,p:valid?Exact.of('0'):null}));
 const add=(a:Exact|null,b:Exact|null)=>a===null||b===null?null:a.add(b);
 const displayBands=(rows:Acc[],project=false)=>rows.map((v,band)=>({band,generationKwh:text(v.g),selfConsumedKwh:text(v.q),unitPriceCnyPerKwh:project&&v.q?.compare('0')===0&&v.p?.compare('0')===0?'0':unit(project?v.p:v.a,v.q),amountCny:text(project?v.p:v.a)}));
 for(const y of prepared?prepared.years.map(s=>({year:s.year,timestamps:[]} as EconomicYear)):basis.years){
  const summary=prepared?.years.find(s=>s.year===y.year);
  const n=y.timestamps.length,price=prices[y.year];
  const bandsValid=countsValid&&counts!.length===n,acc=newBands(bandsValid),monthBands=new Map<string,Acc[]>();
  const aggregateBands=(bands:PvBandTotal[]):Acc[]=>bands.map(b=>({g:b.g,q:b.q,a:b.q?.compare('0')===0?Exact.of('0'):mode==='FIXED_PRICE'?mul(b.q,fixed):mode==='EMC'?mul(b.purchase,ownerShare):mode==='SELF_INVESTMENT'?b.purchase:null,p:b.project}));
  if(summary){acc.splice(0,5,...aggregateBands(summary.bands));if(monthly&&y.year===1)for(const m of summary.months)monthBands.set(m.month,aggregateBands(m.bands));}
  for(let i=0;i<n;i++){
   const month=y.timestamps[i]!.slice(0,7);if(monthly&&y.year===1&&!monthBands.has(month))monthBands.set(month,newBands(bandsValid));
   if(!bandsValid)continue;
   const generation=nullable(y.generationKwh?.[i]),consumed=nullable(y.selfConsumedKwh?.[i]),purchase=nullable(price?.purchase?.[i]);
   const settlementPrice=mode==='FIXED_PRICE'?fixed:mode==='EMC'?mul(purchase,ownerShare):mode==='SELF_INVESTMENT'?purchase:null;
   const tariff=price?.purchaseBands,aligned=!tariff||tariff.minuteCounts[i]?.every((v,b)=>v===counts![i]![b]);
   for(let b=0;b<5;b++){
    const minutes=counts![i]![b]!;if(!minutes)continue;
    const share=shares[minutes]!,g=mul(generation,share),q=mul(consumed,share),a=q?.compare('0')===0?Exact.of('0'):mul(q,settlementPrice);
    const tariffPrice=classification?.mode==='TOU'&&tariff?purchaseBandRate(tariff,i,b,aligned):purchase;
    const p=monthly?(q?.compare('0')===0?Exact.of('0'):mul(q,tariffPrice)):null;
    for(const row of [acc[b]!,...(monthBands.has(month)?[monthBands.get(month)![b]!]:[])]){row.g=add(row.g,g);row.q=add(row.q,q);row.a=add(row.a,a);if(monthly)row.p=add(row.p,p);}
   }
  }
  const bands=displayBands(acc),bandAmounts=acc.map(b=>b.a);
  const line=(code:string)=>nullable(settlement.income.find(v=>v.year===y.year&&v.code===code)?.amountCny);
  const exported=summary?summary.exported:total(y.exportKwh,n),self=summary?summary.consumed:total(y.selfConsumedKwh,n),generation=summary?summary.generation:total(y.generationKwh,n);
  const market=line('marketExport'),adjustment=line(pvExport?'mechanismExport':'mechanismAdjustment');
  const enabled=economicGet(profile,'income.mechanismEnabled');
  const indices=new Map<string,number[]>();y.timestamps.forEach((t,i)=>{const m=t.slice(0,7);if(!indices.has(m))indices.set(m,[]);indices.get(m)!.push(i);});
  if(summary)for(const m of summary.months)indices.set(m.month,[]);
  const eligibleValues:(Exact|null)[]=[],nominalValues:(Exact|null)[]=[],referenceValues:(Exact|null)[]=[];
  const carbonExact:{selfConsumedTonnes:Exact|null;exportTonnes:Exact|null;selfConsumedIncomeCny:Exact|null;exportIncomeCny:Exact|null}[]=[];
  const carbonValues:{month:string;factor:string|null;price:string|null;source:unknown;selfConsumedTonnes:string|null;exportTonnes:string|null;selfConsumedIncomeCny:string|null;exportIncomeCny:string|null}[]=[];
  const firstYearMonths:ReturnType<typeof monthlyRow>[]=[];
  function monthlyRow(month:string,positions:number[],eligible:Exact|null,nominal:Exact|null,reference:Exact|null,sq:Exact|null,monthlyExport:Exact|null,c:typeof carbonValues[number]){
   const sm=summary?.months.find(m=>m.month===month);
   const quantities=y.exportKwh?positions.map(i=>y.exportKwh![i]??null):undefined;
   const mb=monthBands.get(month)!,rawMarket=sm?sm.market:pvExport?exportAmount(quantities,price,positions.length,positions):weighted(quantities,price?.export?positions.map(i=>price.export![i]??null):undefined,positions.length);
   const split=pvExport?pvExportMonth(monthlyExport,rawMarket,month,pvExport):null,market=split?split.market:rawMarket;
   const adjusted=split?split.nominal:enabled===false?Exact.of('0'):nominal!==null&&reference!==null?nominal.sub(reference):null;
   const purchase=sm?sm.purchase:weighted(y.selfConsumedKwh?positions.map(i=>y.selfConsumedKwh![i]??null):undefined,price?.purchase?positions.map(i=>price.purchase![i]??null):undefined,positions.length);
   const contract=mode==='SELF_INVESTMENT'?Exact.of('0'):mode==='FIXED_PRICE'?mul(sq,fixed):mode==='EMC'?mul(purchase,ownerShare):null;
   const zeroConsumption=basis.model==='WIND'&&sq?.compare('0')===0;
   const benefit=zeroConsumption?Exact.of('0'):sm?.residential?sm.residential.exactBenefit:sum(mb.map(b=>b.p));
   return {year:y.year,month,classificationMode:sm?.residential?'RESIDENTIAL' as const:classification?.mode??null,bands:displayBands(mb),projectBands:displayBands(mb,true),...(sm?.residential?{residential:residentialDisplay(sm.residential)}:{}),
    generationKwh:text(sm?sm.generation:total(y.generationKwh?positions.map(i=>y.generationKwh![i]??null):undefined,positions.length)),selfConsumedKwh:text(sq),exportKwh:text(monthlyExport),
    selfConsumptionClassification:mode==='SELF_INVESTMENT'?'AVOIDED_COST' as const:'DIRECT_CASH' as const,selfConsumedAmountCny:text(zeroConsumption?Exact.of('0'):sm?.residential?(mode==='SELF_INVESTMENT'?purchase:contract):sum(mb.map(b=>b.a))),
    projectConsumedBenefitCny:text(benefit),projectBenefitCny:text(sum([benefit,market,adjusted])),investorContractCny:text(contract),
    eligibleKwh:text(eligible),nonMechanismKwh:monthlyExport!==null&&eligible!==null?monthlyExport.sub(eligible).text():null,
    mechanismPriceCnyPerKwh:unit(nominal,eligible),...(pvExport?{}:{policyReferenceCnyPerKwh:unit(reference,eligible)}),marketPriceCnyPerKwh:pvExport&&Object.hasOwn(price??{},'exportFlatCnyPerKwh')?text(nullable(price?.exportFlatCnyPerKwh)):unit(market,split?split.trade:monthlyExport),
    marketExportCny:text(market),...(pvExport?{mechanismRevenueCny:text(adjusted)}:{mechanismAdjustmentCny:text(adjusted)}),exportTotalCny:text(sum([market,adjusted])),directIncomeCny:text(sum([contract,market,adjusted])),avoidedCostCny:text(purchase),
    carbon:{classification:'POTENTIAL' as const,selfConsumedTonnes:c.selfConsumedTonnes,exportTonnes:c.exportTonnes,selfConsumedIncomeCny:c.selfConsumedIncomeCny,exportIncomeCny:c.exportIncomeCny,months:[c]},
    expenses:settlement.expense.filter(e=>e.year===y.year).map(e=>({code:e.code,amountCny:e.monthly?.find(m=>m.month===month)?.amountCny??null,status:e.monthly?'MONTHLY':'UNALLOCATED'}))};
  }
  for(const [month,positions] of indices){
   const ms=mechanisms.filter(m=>m.year===y.year&&m.month===month),m=ms.length===1?ms[0]:null;
   const sm=summary?.months.find(m=>m.month===month);
   const monthlyExport=sm?sm.exported:total(y.exportKwh?positions.map(i=>y.exportKwh![i]??null):undefined,positions.length);
   const split=pvExport?pvExportMonth(monthlyExport,sm?sm.market:exportAmount(y.exportKwh?positions.map(i=>y.exportKwh![i]??null):undefined,price,positions.length,positions),month,pvExport):null;
   let eligible=split?split.eligible:enabled===false?Exact.of('0'):enabled===true&&m?.status==='AVAILABLE'?nullable(m.eligibleKwh):null;
   if(eligible!==null&&(monthlyExport===null||eligible.compare('0')<0||eligible.compare(monthlyExport)>0))eligible=null;
   eligibleValues.push(eligible);nominalValues.push(split?split.nominal:enabled===false?Exact.of('0'):mul(eligible,nullable(m?.mechanismPrice)));
   referenceValues.push(pvExport?Exact.of('0'):enabled===false?Exact.of('0'):mul(eligible,nullable(m?.marketReference)));
   const cs=carbonMonths.filter(c=>c.year===y.year&&c.month===month),c=cs.length===1?cs[0]:null;
   const factor=nullable(c?.factor),carbonPrice=nullable(c?.price);
   if(factor!==null&&factor.compare('0')<0||carbonPrice!==null&&carbonPrice.compare('0')<0)throw Error('CARBON_REFERENCE_INVALID');
   const sq=sm?sm.consumed:total(y.selfConsumedKwh?positions.map(i=>y.selfConsumedKwh![i]??null):undefined,positions.length);
   const st=mul(sq,factor)?.div('1000')??null,et=mul(monthlyExport,factor)?.div('1000')??null;
   const si=mul(st,carbonPrice),ei=mul(et,carbonPrice);
   carbonExact.push({selfConsumedTonnes:st,exportTonnes:et,selfConsumedIncomeCny:si,exportIncomeCny:ei});
   carbonValues.push({month,factor:text(factor),price:text(carbonPrice),source:c?.source??null,
    selfConsumedTonnes:text(st),exportTonnes:text(et),selfConsumedIncomeCny:text(si),exportIncomeCny:text(ei)});
   if(monthly&&y.year===1)firstYearMonths.push(monthlyRow(month,positions,eligible,nominalValues.at(-1)!,referenceValues.at(-1)!,sq,monthlyExport,carbonValues.at(-1)!));
  }
  const eligible=sum(eligibleValues),nominal=sum(nominalValues),reference=sum(referenceValues);
  const carbonSum=(key:'selfConsumedTonnes'|'exportTonnes'|'selfConsumedIncomeCny'|'exportIncomeCny')=>text(sum(carbonExact.map(c=>c[key])));
  const residentSummary=summary?.months.some(m=>m.residential)?summarizeResidentialMonths(summary.months.flatMap(m=>m.residential?[m.residential]:[])):null;
  const zeroConsumption=basis.model==='WIND'&&self?.compare('0')===0;
  const projectBenefit=zeroConsumption?Exact.of('0'):residentSummary?summary!.purchase:sum(acc.map(b=>b.p));
  result.push({year:y.year,classificationMode:residentSummary?'RESIDENTIAL' as const:classification?.mode??null,bands,...(residentSummary?{residential:residentSummary}:{}),
   generationKwh:text(generation),selfConsumedKwh:text(self),exportKwh:text(exported),
   selfConsumptionClassification:mode==='SELF_INVESTMENT'?'AVOIDED_COST' as const:'DIRECT_CASH' as const,
   selfConsumedAmountCny:text(zeroConsumption?Exact.of('0'):residentSummary?(mode==='SELF_INVESTMENT'?summary!.purchase:line('selfConsumptionContract')):sum(bandAmounts)),
   eligibleKwh:text(eligible),nonMechanismKwh:exported!==null&&eligible!==null?exported.sub(eligible).text():null,
   mechanismPriceCnyPerKwh:unit(nominal,eligible),...(pvExport?{}:{policyReferenceCnyPerKwh:unit(reference,eligible)}),
   marketPriceCnyPerKwh:pvExport&&Object.hasOwn(price??{},'exportFlatCnyPerKwh')?text(nullable(price?.exportFlatCnyPerKwh)):unit(market,pvExport&&exported!==null&&eligible!==null?exported.sub(eligible):exported),marketExportCny:text(market),...(pvExport?{mechanismRevenueCny:text(adjustment)}:{mechanismAdjustmentCny:text(adjustment)}),
   exportTotalCny:text(sum([market,adjustment])),directIncomeCny:text(sum([line('selfConsumptionContract'),market,adjustment])),
   avoidedCostCny:text(line('selfConsumptionSaving')),
   ...(monthly?{projectBands:displayBands(acc,true),projectConsumedBenefitCny:text(projectBenefit),projectBenefitCny:text(sum([projectBenefit,market,adjustment])),
    investorContractCny:text(line('selfConsumptionContract')),firstYearMonths,
    expenses:settlement.expense.filter(e=>e.year===y.year).map(e=>({code:e.code,amountCny:e.amountCny,status:'ANNUAL'}))}:{}),
   carbon:{classification:'POTENTIAL' as const,selfConsumedTonnes:carbonSum('selfConsumedTonnes'),exportTonnes:carbonSum('exportTonnes'),
    selfConsumedIncomeCny:carbonSum('selfConsumedIncomeCny'),exportIncomeCny:carbonSum('exportIncomeCny'),months:carbonValues}});
 }
 return result;
}
export function settleModelEconomics(basis:EconomicBasis,profile:EconomicProfile,prices:Record<number,EconomicPrices>,mechanisms:readonly MechanismAdjustment[],prepared?:PreparedPvEconomics,pvExport?:PvExportSettlementOptions,storage?:{income:EconomicLine[];expense:EconomicLine[]},charging?:PreparedChargingEconomics,diesel?:PreparedDieselEconomics){
 if(pvExport&&((basis.model!=='PV'&&basis.model!=='WIND')||basis.model==='WIND'&&pvExport.method!=='WIND_EXPORT_VOLUME_SPLIT_V1'||basis.model==='PV'&&pvExport.method==='WIND_EXPORT_VOLUME_SPLIT_V1'))throw Error('ECONOMIC_EXPORT_MODEL_INVALID');
 parseEconomicProfiles({COMMERCIAL_INDUSTRIAL:profile});
 const income:EconomicLine[]=[],expense:EconomicLine[]=[],allocations:Record<string,unknown>[]=[];
 const get=(path:string)=>economicGet(profile,path),number=(path:string)=>nullable(get(path)),incomeMode=get('income.settlementMode');
 const capacity=Exact.of(basis.capacityBaseUnits);if(capacity.compare('0')<0)throw Error('ECONOMIC_CAPACITY_INVALID');
 const split=get('expense.investmentMode')==='THREE_PART';
 const grossParts:(Exact|null)[]=[],vatParts:(Exact|null)[]=[];
 const part=(code:string,amount:Exact|null,prefix:string)=>{
  const inclusive=get('taxParameters.'+prefix+'TaxInclusive'),rate=number('taxParameters.'+prefix+'InputVatRatio');
  const vat=amount!==null&&typeof inclusive==='boolean'&&rate!==null
   ?inclusive?amount.mul(rate).div(Exact.of('1').add(rate)):amount.mul(rate):null;
  const gross=amount!==null&&typeof inclusive==='boolean'?(inclusive?amount:vat===null?null:amount.add(vat)):null;
  grossParts.push(gross);vatParts.push(vat);
  return {code,amountCny:amount?.text()??null,pricesTaxInclusive:typeof inclusive==='boolean'?inclusive:null,
   inputVatRatio:rate?.text()??null,inputVatCny:vat?.text()??null,grossAmountCny:gross?.text()??null,
   netAmountCny:gross!==null&&vat!==null?gross.sub(vat).text():null};
 };
 const design=mul(capacity,number('expense.designCnyPerUnit')),service=mul(capacity,number('expense.serviceCnyPerUnit'));
 const parts=split?[
  part('MAIN_MATERIAL',basis.materialQuote?.exactAmount??nullable(basis.materialQuote?.amountCny),'material'),
  part('ENGINEERING',mul(capacity,number('expense.engineeringCnyPerUnit')),'engineering'),
  {...part('DESIGN_SERVICE',design!==null&&service!==null?design.add(service):null,'designService'),designAmountCny:design?.text()??null,serviceAmountCny:service?.text()??null}
 ]:[];
 const investment=split?(grossParts.every(p=>p!==null)?economicSum(grossParts as Exact[]):null):mul(capacity,number('expense.constructionCnyPerUnit'));
 const inputVat=number('taxParameters.constructionInputVatRatio');
 const constructionVat=split?(vatParts.every(p=>p!==null)?economicSum(vatParts as Exact[]):null):investment&&inputVat&&get('taxParameters.pricesTaxInclusive')!==null&&get('taxParameters.pricesTaxInclusive')!==undefined
  ?get('taxParameters.pricesTaxInclusive')?investment.mul(inputVat).div(Exact.of('1').add(inputVat)):investment.mul(inputVat):null;
 const line=(target:EconomicLine[],year:number,code:string,classification:EconomicLine['classification'],value:Exact|null,status?:EconomicLine['status'],reason?:string)=>{
  const entry:EconomicLine={year,code,classification,amountCny:value?.text()??null,status:status??(value===null?'MISSING':'COMPLETE'),reason:value===null?(reason??'缺少对应参数、逐时量或价格'):reason??null};target.push(entry);return entry;
 };
 for(const year of prepared?prepared.years.map(s=>({year:s.year,timestamps:[]} as EconomicYear)):basis.years){
  const summary=prepared?.years.find(s=>s.year===year.year);
  const n=year.timestamps.length,price=prices[year.year],idx=new Map<string,number[]>();
  if(summary)for(const m of summary.months)idx.set(m.month,[]);
  for(let i=0;i<n;i++){const stamp=year.timestamps[i]!;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/.test(stamp))throw Error('ECONOMIC_AXIS_INVALID');const key=stamp.slice(0,7);if(!idx.has(key))idx.set(key,[]);idx.get(key)!.push(i);}
  const addEnergyLine=(code:string,classification:EconomicLine['classification'],quantities:readonly EconomicQuantity[]|undefined,p:readonly EconomicQuantity[]|undefined)=>{
   const amount=(s:PvTotals)=>code==='selfConsumptionSaving'?s.purchase:s.market;
   const entry=line(classification==='EXPENSE'?expense:income,year.year,code,classification,summary?amount(summary):weighted(quantities,p,n));
   entry.monthly=summary?summary.months.map(m=>({month:m.month,amountCny:amount(m)?.text()??null})):[...idx].map(([month,indices])=>({month,amountCny:weighted(quantities?indices.map(i=>quantities[i]??null):undefined,p?indices.map(i=>p[i]??null):undefined,indices.length)?.text()??null}));
   return entry;
  };
  const addFixedPriceLine=(code:string,classification:EconomicLine['classification'],quantities:readonly EconomicQuantity[]|undefined,price:Exact|null)=>addEnergyLine(code,classification,quantities,price===null?undefined:year.timestamps.map(()=>price.text()));
  if(basis.model==='PV'||basis.model==='WIND'){
   const saving=summary?summary.purchase:weighted(year.selfConsumedKwh,price?.purchase,n),q=summary?summary.consumed:total(year.selfConsumedKwh,n);
   addEnergyLine('selfConsumptionSaving','AVOIDED_COST',year.selfConsumedKwh,price?.purchase);
   let contract:Exact|null=null,owner:Exact|null=null;
   if(incomeMode==='FIXED_PRICE'){contract=mul(q,number('income.fixedPriceCnyPerKwh'));owner=saving&&contract?saving.sub(contract):null;}
   else if(incomeMode==='EMC'){const ratio=number('income.emcOwnerRatio');contract=saving&&ratio?saving.mul(Exact.of('1').sub(ratio)):null;owner=saving&&contract?saving.sub(contract):null;}
   else if(incomeMode==='SELF_INVESTMENT'){contract=Exact.of('0');owner=saving;}
   line(income,year.year,'selfConsumptionContract','DIRECT_CASH',contract,incomeMode==='SELF_INVESTMENT'?'NOT_APPLICABLE':undefined);
   const a=number('income.investorThirdPartyRatio'),b=number('income.ownerThirdPartyRatio');
   if(incomeMode==='SELF_INVESTMENT'){
    const third=saving&&a&&b?saving.mul(a.add(b)):null;
    allocations.push({year:year.year,sameSubject:true,baseCny:saving?.text()??null,thirdPartyCny:third?.text()??null,retainedCny:saving&&third?saving.sub(third).text():null});
   }else{
    const third=contract&&owner&&a&&b?contract.mul(a).add(owner.mul(b)):null;
    allocations.push({year:year.year,sameSubject:false,investorBaseCny:contract?.text()??null,ownerBaseCny:owner?.text()??null,
     investorRetainedCny:contract&&a?contract.mul(Exact.of('1').sub(a)).text():null,ownerRetainedCny:owner&&b?owner.mul(Exact.of('1').sub(b)).text():null,thirdPartyCny:third?.text()??null});
   }
   if(pvExport){
    const monthly=[...idx].map(([month,indices])=>{
     const sm=summary?.months.find(s=>s.month===month),qs=year.exportKwh?indices.map(i=>year.exportKwh![i]??null):undefined;
     const q=sm?sm.exported:total(qs,indices.length),market=sm?sm.market:exportAmount(qs,price,indices.length,indices);
     return {month,...pvExportMonth(q,market,month,pvExport)};
    });
    for(const [code,key] of [['mechanismExport','nominal'],['marketExport','market']] as const){
     const entry=line(income,year.year,code,'DIRECT_CASH',sumExact(monthly.map(r=>r[key])),pvExport.enabled===false?'NOT_APPLICABLE':undefined);
     entry.monthly=monthly.map(r=>({month:r.month,amountCny:r[key]?.text()??null}));
    }
   }else{
   addEnergyLine('marketExport','DIRECT_CASH',year.exportKwh,price?.export);
   const enabled=get('income.mechanismEnabled');
   if(enabled===false)line(income,year.year,'mechanismAdjustment','DIRECT_CASH',Exact.of('0'),'NOT_APPLICABLE','明确未启用机制');
   else{
    let sum=Exact.of('0'),complete=enabled===true;const monthly:{month:string;amountCny:string|null}[]=[];
    for(const [month,indices]of idx){
     const matches=mechanisms.filter(m=>m.year===year.year&&m.month===month),m=matches.length===1?matches[0]:null;
     const eligible=nullable(m?.eligibleKwh),exported=summary?summary.months.find(s=>s.month===month)!.exported:total(year.exportKwh?indices.map(i=>year.exportKwh![i]??null):undefined,indices.length);
     const amount=m?.status==='AVAILABLE'&&eligible&&exported&&eligible.compare('0')>=0&&eligible.compare(exported)<=0&&m.mechanismPrice!==null&&m.marketReference!==null
      ?eligible.mul(Exact.of(m.mechanismPrice).sub(m.marketReference)):null;
     if(amount===null)complete=false;else sum=sum.add(amount);monthly.push({month,amountCny:amount?.text()??null});
    }
    const entry=line(income,year.year,'mechanismAdjustment','DIRECT_CASH',complete?sum:null,undefined,'机制匹配、电量边界、机制价或政策结算参考价尚未完整');entry.monthly=monthly;
   }
   }
  }else if(basis.model==='STORAGE'){
   if(storage){income.push(...storage.income.filter(l=>l.year===year.year));expense.push(...storage.expense.filter(l=>l.year===year.year));}
   else{
   addEnergyLine('dischargeSaving','AVOIDED_COST',year.dischargeKwh,price?.purchase);
   addEnergyLine('gridPurchase','EXPENSE',year.chargeKwh,price?.purchase);
   line(income,year.year,'demandBenefit','POTENTIAL',null,'POTENTIAL','需量收益未确认，不自动计收入');
   }
  }else if(basis.model==='CHARGING'){
   if(charging){
    for(const [code,classification,key] of [
     ['chargingElectricity','DIRECT_CASH','deliveredKwh'],
     ['chargingService','DIRECT_CASH','deliveredKwh'],
     ['gridPurchase','EXPENSE','purchaseCny']
    ] as const){
      const amount=(row:ChargingTotals)=>code==='chargingService'?chargingServiceCharge(row,profile):key==='purchaseCny'?row.purchaseCny:chargingElectricityCharge(row,profile);
      const annual=code==='chargingService'&&charging.months.length?charging.months.map(amount).reduce((a,b)=>addExact(a,b),Exact.of('0') as Exact|null):amount(charging.total);
      const entry=line(classification==='EXPENSE'?expense:income,year.year,code,classification,annual);
     if(year.year===1)entry.monthly=charging.months.map(m=>({month:m.month,amountCny:amount(m)?.text()??null}));
    }
   }else{
   addFixedPriceLine('chargingElectricity','DIRECT_CASH',year.deliveredKwh,number('income.electricityChargeCnyPerKwh'));
   addFixedPriceLine('chargingService','DIRECT_CASH',year.deliveredKwh,number('income.serviceFeeCnyPerKwh'));
   addEnergyLine('gridPurchase','EXPENSE',year.chargeKwh,price?.purchase);
   }
  }else{
   if(diesel){
    const amounts=dieselAmounts(diesel.total,profile),enabled=get('income.dieselSaleEnabled');
    const fuel=line(expense,year.year,'fuel','EXPENSE',amounts.fuel),sale=line(income,year.year,'dieselSale','DIRECT_CASH',amounts.sale,enabled===false?'NOT_APPLICABLE':undefined);
    if(year.year===1){fuel.monthly=diesel.months.map(m=>({month:m.month,amountCny:dieselAmounts(m,profile).fuel?.text()??null}));sale.monthly=diesel.months.map(m=>({month:m.month,amountCny:dieselAmounts(m,profile).sale?.text()??null}));}
   }else{
   addFixedPriceLine('fuel','EXPENSE',year.fuelLiters,number('expense.fuelPriceCnyPerL'));
   const sale=get('income.dieselSaleEnabled');
   if(sale===false)line(income,year.year,'dieselSale','DIRECT_CASH',Exact.of('0'),'NOT_APPLICABLE');
   else addFixedPriceLine('dieselSale','DIRECT_CASH',year.selfConsumedKwh,sale===true?number('income.dieselSaleCnyPerKwh'):null);
   }
   line(income,year.year,'outageAvoidance','POTENTIAL',null,'POTENTIAL','停电损失避免额未确认，不自动计收入');
  }
  line(expense,year.year,'operation','EXPENSE',mul(capacity,number('expense.operationCnyPerUnitYear')));
  line(expense,year.year,'fixed','EXPENSE',number('expense.annualFixedCny'));
  const free=get('expense.rentFreeYears');
  const rent=free==null?null:year.year<=Number(free)?Exact.of('0'):mul(number('expense.rentAreaM2'),number('expense.rentCnyPerM2Year'));
  line(expense,year.year,'rent','EXPENSE',rent);
  if(basis.replacementYears.includes(year.year))line(expense,year.year,'replacement','EXPENSE',number('expense.replacementCny'));
  if(basis.fullLifecycle&&year.year===basis.operatingYears){
   line(income,year.year,'residual','DIRECT_CASH',null,'MISSING','期末回收须引用财务模型确认的资产净值；不以含税投资额直接乘残值率。');
   line(expense,year.year,'disposal','EXPENSE',number('expense.disposalCny'));
  }
 }
 const relevant=[...income,...expense].filter(r=>r.classification!=='POTENTIAL');
 return {contractVersion:'1.0.0' as const,model:basis.model,physicalIdentity:{...basis.physicalIdentity},currency:'CNY' as const,
  amountUnit:'CNY' as const,pricesTaxInclusive:get('taxParameters.pricesTaxInclusive')??null,
  status:relevant.some(r=>r.status==='MISSING')||investment===null||get('taxParameters')==null||(split?constructionVat===null:get('taxParameters.pricesTaxInclusive')==null)?'INCOMPLETE':'COMPLETE',
  income,expense,allocations,investment:{amountCny:investment?.text()??null,unit:basis.model==='STORAGE'?'Wh':split&&basis.model==='PV'?'Wp':'W',
   ...(split?{mode:'THREE_PART',parts,materialLines:basis.materialQuote?.lines??[],totalBasis:'GROSS',knownQuotedSubtotalCny:economicSum(parts.flatMap(p=>p.amountCny===null?[]:[p.amountCny])).text()}: {})},
  constructionInputVatCny:constructionVat?.text()??null,taxParameters:JSON.parse(JSON.stringify(get('taxParameters')??null)),residualRatio:get('expense.residualRatio')??null,
  priceSources:Object.fromEntries(Object.entries(prices).map(([y,p])=>[y,{source:p.source,taxInclusive:p.taxInclusive}])),
  mechanismSources:mechanisms.map(m=>({year:m.year,month:m.month,source:m.source,status:m.status})),
  note:'实际收益、节省费用和潜在收益不能直接相加；税额仅供参考。'};
}

