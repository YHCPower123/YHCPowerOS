import {gridCapacityWording,installedPowerKw} from './gridCapacity';
import {Exact,economicSum} from './economicDecimal';
import type {BillValueOrigin,CoupledKeyMetrics,CoupledResult,CouplingCommon,EnergyBillInput,EvaluationParameters,ModelCode} from './couplingTypes';
import {emptyBill,projectBillPrices,visibleSavedBill,withEstimatedTransformer} from './couplingProjection';
import {billCellOrigin,billEnteredMonth,monthBilling,simulatedMonthlyPeaks} from './couplingBill';
import {billTouDailyHours} from './couplingBillPeriods';
import {analysisStatistics,analysisTimeline,type AnalysisMeasure,type AnalysisStatistics,type AnalysisTimeline} from './couplingAnalysisProjection';
import type {FinancialCell,FinancialResult,FinancialView} from './financialTypes';
import type {ProjectSavedPartition} from './projectCouplingContract';
import type {HourlyImport} from './couplingImports';
import {loadForCoupling} from './couplingImports';
import type {CouplingWorkspacePorts} from './couplingCatalog';
import {operatingModelName,periodStatement} from './financialOperatingReport';

export interface MeterScope {workspaceId:string;ordinal:number;number:string|null}
export interface MeterRead {
 projectName:string;countryCode?:string;revision:number;common:Omit<CouplingCommon,'projectName'|'countryCode'>;models:ModelCode[];
 months?:EnergyBillInput['months'];load?:HourlyImport|null;billEnergyEntered?:boolean;annualFromLoad?:string|null;regionLabels?:string[];simulatedHours?:number;
 bill?:EnergyBillInput;adoptedBill?:EnergyBillInput|null;displayBill?:EnergyBillInput;hasInputLoad?:boolean;completedLoadIndexes?:number[];
 modelInputs?:Partial<Record<ModelCode,Record<string,unknown>>>;evaluation?:EvaluationParameters;
 analysis?:Pick<CoupledResult,'projection'|'hourly'|'timestamps'|'missingIndexes'> & Partial<Pick<CoupledResult,'models'|'sourceFlows'>>;
 finance?:Pick<FinancialResult,'views'|'cashViews'|'operatingAccounts'|'evaluation'>;
 partition?:ProjectSavedPartition;
 keyMetrics?:CoupledKeyMetrics|null;proposalCount?:number;
}
export const meterLabel=(p:Pick<MeterScope,'ordinal'|'number'>)=>'计量点'+p.ordinal+(p.number?'（'+Array.from(p.number).slice(-4).join('')+'）':'');
export function sumMeterValues(values:readonly (string|null|undefined)[]):string|null {
 if(!values.length||values.some(v=>v==null))return null;
 try{return economicSum(values as readonly string[]).text();}catch{return null;}
}
export function meterBill(point:MeterRead|null):EnergyBillInput|null {
 if(!point)return null;
 if(point.displayBill)return point.displayBill;
 if(point.bill)return visibleSavedBill(point.bill,point.adoptedBill,point.load);
 return point.months?{...emptyBill(point.common.businessMonth),months:point.months}:null;
}
function unbalancedMeterBillMonths(entered:EnergyBillInput,display:EnergyBillInput){
 const originals=new Map(entered.months.map(row=>[row.month,row]));
 return new Set(display.months.flatMap(row=>{
  const original=originals.get(row.month);
  if(!original)return [];
  const {total,missing}=billEnteredMonth(original,display.touPlan);
  if(total===null||!missing.length)return [];
  const sum=meterBillBandSum(row,display.touPlan);
  return sum!==null&&Exact.of(sum).sub(total).text(2)!=='0'?[row.month]:[];
 }));
}
function meterBillBandSum(row:EnergyBillInput['months'][number],plan:EnergyBillInput['touPlan']){
 const hours=billTouDailyHours(plan,row.month);
 return sumMeterValues(row.bandKwh.map((value,i)=>value??(hours[i]==='0'?'0':null)));
}
/** Prepare the same read-only load and bill preview as the individual meter editor. */
export async function prepareMeterBasics<T extends MeterRead>(point:T,ports:CouplingWorkspacePorts):Promise<T>{
 const {bill,countryCode}=point,onFile=point.load??null,existing=meterBill(point);
 if(!ports.prepareBasics||!bill||!countryCode||!existing)return point;
 const hasGaps=!onFile||!!onFile.missingIndexes.load_kw?.length;
 const incompleteBill=existing.months.some(row=>row.totalKwh===null||
  row.bandKwh.some((value,i)=>value===null&&billTouDailyHours(existing.touPlan,row.month)[i]!=='0'));
 const previousImbalance=unbalancedMeterBillMonths(bill,existing);
 if(!hasGaps&&!incompleteBill&&!previousImbalance.size)return point;
 const input={
  common:{...point.common,countryCode,projectName:point.projectName},models:point.models,
  bill,load:onFile,modelInputs:point.modelInputs??{},evaluation:point.evaluation??{operatingYears:null,discountRate:null},
  economicProfiles:{},references:{},climate:null,
 };
 const prepared=await ports.prepareBasics(input,false);
 const load=loadForCoupling(onFile,prepared.load?.requiresConfirmation?null:prepared.load);
 const completed=load&&load!==onFile&&onFile?onFile.missingIndexes.load_kw??[]:point.completedLoadIndexes;
 const projected=prepared.bill;
 const byMonth=new Map(projected?.months.map(row=>[row.month,row]));
 const displayBill={
  ...existing,...(!existing.touPlan&&projected?.touPlan?{touPlan:projected.touPlan}:{}),
  months:existing.months.map(row=>{
   const next=byMonth.get(row.month);
   if(!next)return row;
   return {...row,totalKwh:row.totalKwh??next.totalKwh,
    bandKwh:row.bandKwh.map((value,i)=>value??next.bandKwh[i]??null),
    origins:{...row.origins,totalKwh:billCellOrigin(row.totalKwh===null?next:row,'totalKwh'),
     bandKwh:row.bandKwh.map((value,i)=>billCellOrigin(value===null?next:row,'bandKwh',i)),
     bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i))},
   };
  }),
 };
 const inconsistent=unbalancedMeterBillMonths(bill,displayBill);
 if(inconsistent.size&&onFile){
  // The confirmed bill is the energy anchor. Run the existing bill-based preview
  // for those splits while leaving the measurement-based hourly curve intact.
  const byBill=await ports.prepareBasics({...input,load:null},false,prepared).catch(()=>null);
  if(byBill?.bill){
   const pricedMonths=new Map(byBill.bill.months.map(row=>[row.month,row]));
   displayBill.months=displayBill.months.map(row=>{
    const corrected=pricedMonths.get(row.month);
    if(!inconsistent.has(row.month)||!corrected||row.totalKwh===null)return row;
    const split=meterBillBandSum(corrected,displayBill.touPlan);
    if(split===null||Exact.of(split).sub(row.totalKwh).text(2)!=='0')return row;
    return {...row,bandKwh:corrected.bandKwh,
     origins:{...row.origins,totalKwh:billCellOrigin(row,'totalKwh'),
      bandKwh:corrected.bandKwh.map((_,i)=>billCellOrigin(corrected,'bandKwh',i)),
      bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i))}};
   });
  }
 }
 return {...point,load,displayBill,
  ...(completed?{completedLoadIndexes:completed,simulatedHours:completed.length}:{})};
}
export function sameMeterSetting<T>(values:readonly (T|null|undefined)[]):T|null {
 const first=values[0];
 return first!=null&&values.every(v=>JSON.stringify(v)===JSON.stringify(first))?first:null;
}
function sourceOf(origins:readonly (BillValueOrigin|null)[]):BillValueOrigin|null {
 return origins.includes('SIMULATED')?'SIMULATED':origins.includes('PLATFORM')?'PLATFORM':origins.includes('USER')?'USER':origins.includes('MEASURED')?'MEASURED':null;
}
export function mergeMeterBills(bills:readonly (EnergyBillInput|null)[],businessMonth:string):EnergyBillInput {
 const result=emptyBill(businessMonth);
 const touPlan=sameMeterSetting(bills.map(bill=>bill?.touPlan));
 if(touPlan)result.touPlan=touPlan;
 result.loadPolicy=sameMeterSetting(bills.map(bill=>bill?.loadPolicy));
 const indexes=bills.map(bill=>new Map(bill?.months.map(row=>[row.month,row])));
 for(const target of result.months){
  const rows=indexes.map(index=>index.get(target.month));
  const monthlyOrigins=rows.flatMap(row=>row?[billCellOrigin(row,'totalKwh'),...row.bandKwh.map((_,i)=>billCellOrigin(row,'bandKwh',i))]:[]);
  const simulated=monthlyOrigins.includes('SIMULATED');
  target.totalKwh=sumMeterValues(rows.map(row=>row?.totalKwh));
  target.bandKwh=target.bandKwh.map((_,i)=>{
   const applicable=rows.map((row,p)=>row?.bandKwh[i]==null&&!!row&&billTouDailyHours(bills[p]?.touPlan,target.month)[i]==='0'?false:true);
   return applicable.some(Boolean)?sumMeterValues(rows.map((row,p)=>applicable[p]?row?.bandKwh[i]:'0')):null;
  });
  target.bandPrices=target.bandPrices.map((_,i)=>sameMeterSetting(rows.map((row,p)=>row?projectBillPrices(row,bills[p]?.touPlan)[i]:null)));
  target.agencyPurchasePriceCnyPerKwh=sameMeterSetting(rows.map(row=>row?.agencyPurchasePriceCnyPerKwh));
  const energyOrigin=(value:string|null,origins:(BillValueOrigin|null)[])=>value===null?null:simulated?'SIMULATED':sourceOf(origins);
  target.origins={
   totalKwh:energyOrigin(target.totalKwh,rows.map(row=>row?billCellOrigin(row,'totalKwh'):null)),
   bandKwh:target.bandKwh.map((value,i)=>energyOrigin(value,rows.map(row=>row?billCellOrigin(row,'bandKwh',i):null))),
   bandPrices:target.bandPrices.map((value,i)=>value===null?null:sourceOf(rows.map(row=>row?billCellOrigin(row,'bandPrices',i):null))),
   agencyPurchasePrice:target.agencyPurchasePriceCnyPerKwh===null?null:sourceOf(rows.map(row=>row?billCellOrigin(row,'agencyPurchasePriceCnyPerKwh'):null)),
  };
 }
 return result;
}
export function mergeMeterBillingReferences(points:readonly (MeterRead|null)[],bills:readonly (EnergyBillInput|null)[],months:EnergyBillInput['months']){
 const peaks=points.map(point=>point?.load?simulatedMonthlyPeaks(point.load.timestamps,point.load.series.load_kw??[]):{});
 const commons=points.map(point=>point?meterCommon(point):null);
 return Object.fromEntries(months.map(({month})=>{
  const references=commons.map((common,i)=>{
   const row=bills[i]?.months.find(entry=>entry.month===month);
   return common&&row?monthBilling(row,common,peaks[i]??{}):null;
  });
  const method=sameMeterSetting(references.map(reference=>reference?.method));
  const value=method?sumMeterValues(references.map(reference=>reference?.value)):null;
  return [month,{value,method,origin:value===null?null:sourceOf(references.map(reference=>(reference?.origin??null) as BillValueOrigin|null))}];
 }));
}
export function mergeMeterLoads(points:readonly ({timestamps:readonly string[];values:readonly (string|null)[]}|null)[]){
 // The stored axis is already in project local time. Normalize equivalent hour
 // strings only; do not translate by time zone or align by array index.
 const axis=(key:string)=>key.replace(' ','T').replace(/(T\d\d:\d\d)$/,'$1:00');
 const maps=points.map(point=>new Map(point?.timestamps.map((key,i)=>[axis(key),point.values[i]??null])??[]));
 const timestamps=[...new Set(maps.flatMap(map=>[...map.keys()]))].sort();
 return {timestamps,values:timestamps.map(time=>sumMeterValues(maps.map(map=>map.get(time))))};
}
function fullPhysical(point:MeterRead|null):CoupledResult|null{
 const result=point?.analysis;
 return result?.models&&result.sourceFlows?result as CoupledResult:null;
}
export function mergeMeterAnalysis(points:readonly (MeterRead|null)[]){
 const runs=points.map(fullPhysical);
 const first=runs[0];
 if(!first||!runs.every(run=>run&&run.timestamps.length===first.timestamps.length&&run.timestamps.every((time,i)=>time===first.timestamps[i])&&run.projection.operatingYears===first.projection.operatingYears))return null;
 const physical=runs as CoupledResult[];
 const modes=new Set(physical.map(run=>run.projection.firstYearStatistics?.classification.mode??'TOU'));
 const modelCodes=[...new Set(physical.flatMap(run=>run.models.map(model=>model.modelCode)))];
 const mergeTimeline=():AnalysisTimeline=>{
  const entries=physical.map(run=>({
   timeline:analysisTimeline(run,run.models.map(model=>model.modelCode)),gaps:new Set(run.missingIndexes),
  }));
  const keys=new Map(entries.flatMap(({timeline})=>timeline.lines.map(line=>[line.key,line] as const)));
  const lines=[...keys.values()].map(line=>{
   // A meter without wind or PV still draws its original load after renewables;
   // only generation and storage series are zero for a meter without them.
   const sources=entries.map(({timeline,gaps})=>({line:timeline.lines.find(item=>item.key===line.key)
    ??(line.key==='afterRenewable'?timeline.lines.find(item=>item.key==='original'):undefined),gaps}));
   const values=first.timestamps.map((_,i)=>sumMeterValues(sources.map(({line,gaps})=>gaps.has(i)?null:line?line.values[i]??null:'0')));
   return {...line,values};
  });
  return {timestamps:first.timestamps,lines};
 };
 const mergeMeasures=(rows:readonly (readonly AnalysisMeasure[])[]):AnalysisMeasure[]=>{
  const template=rows.find(row=>row.length)??[];
  return template.map(measure=>{
   const matches=rows.map(row=>row.find(item=>item.key===measure.key));
   const sources=new Map(matches.flatMap(item=>item?.sources?.map(source=>[source.key,source] as const)??[]));
   return {...measure,total:sumMeterValues(matches.map(item=>item?.total)),
    bands:measure.bands.map((_,i)=>modes.size>1?null:sumMeterValues(matches.map(item=>item?.bands[i]))),
    sources:[...sources.values()].map(source=>({...source,value:sumMeterValues(matches.map(item=>item?item.sources?.find(s=>s.key===source.key)?.value??(item.sources?.some(s=>s.key===source.key)?null:'0'):null))})),
   };
  });
 };
 const statistics:AnalysisStatistics[]=modelCodes.map(model=>{
  const parts=physical.filter(run=>run.models.some(item=>item.modelCode===model)).map(run=>analysisStatistics(run,model));
  return {model,months:(parts[0]?.months??[]).map(({month})=>{
   const measures=mergeMeasures(parts.map(part=>part.months.find(row=>row.month===month)?.measures??[]));
   const generation=measures.find(m=>m.key==='generation')?.total;
   const consumption=measures.find(m=>m.key==='consumption')?.total;
   return {month,measures,...(generation&&consumption&&Exact.of(generation).compare('0')>0?{metric:{kind:'CONSUMPTION' as const,value:Exact.of(consumption).div(generation).text()}}:{})};
  }),years:(parts[0]?.years??[]).map(({year})=>({year,measures:mergeMeasures(parts.map(part=>part.years.find(row=>row.year===year)?.measures??[]))}))};
 });
 return {models:modelCodes,statistics,timeline:mergeTimeline(),bandMode:modes.size===1?[...modes][0]:undefined};
}
export function meterAnnualEnergy(point:MeterRead):string|null{
 const months=meterBill(point)?.months??[];
 const totals=months.length===12&&new Set(months.map(m=>m.month.slice(-2))).size===12
  ? sumMeterValues(months.map(m=>m.totalKwh)):null;
 const fullLoad=point.load?.series.load_kw;
 const loadAnnual=fullLoad?.length===8760?sumMeterValues(fullLoad):null;
 return point.billEnergyEntered?(totals??loadAnnual)
  :point.common.energyInputMode==='ANNUAL_ENERGY'?point.common.annualEnergyKwh
    ??totals??loadAnnual:point.common.monthlyReferenceEnergyKwh!==undefined?loadAnnual:sumMeterValues(point.common.monthlyEnergyKwh)??totals??loadAnnual;
}
const meterCommon=(point:MeterRead)=>withEstimatedTransformer(point.common,meterAnnualEnergy(point),installedPowerKw(point.models,point.modelInputs??{}));
/** Shared wording only: meters of different classes keep the general name. */
export function meterCapacityWording(points:readonly (MeterRead|null)[]){
 const all=points.flatMap(point=>point?[gridCapacityWording(point.common)]:[]);
 return all.length&&all.every(row=>row.name===all[0]!.name)?all[0]!:gridCapacityWording(null);
}
export function meterTransformer(point:MeterRead|null){
 if(!point)return {value:null,estimated:false};
 const effective=meterCommon(point);
 return {value:effective.transformerCapacityKva,estimated:point.common.transformerCapacityKva===null&&effective.transformerCapacityKva!==null};
}
// Only additive nameplate settings. Operational and financial assumptions stay local to each meter.
export const meterConfigurationFields=[
 ['PV','capacityKw','光伏装机','kW'],['WIND','capacityKw','风电装机','kW'],
 ['STORAGE','capacityKwh','储能容量','kWh'],['CHARGING','ratedPowerKw','充电设备总额定功率','kW'],
] as const;
function positiveOrZero(value:unknown){
 if(typeof value!=='string'&&typeof value!=='number'||String(value).trim()==='')return null;
 try{const n=Exact.of(String(value));return n.compare('0')>=0?n.text():null;}catch{return null;}
}
export function meterConfigurationValue(point:MeterRead|null,field:typeof meterConfigurationFields[number]){
 const [model,key]=field;
 if(!point||!point.models.includes(model))return null;
 const values=point.modelInputs?.[model],capacity=positiveOrZero(values?.[key]);
 if(capacity===null||model!=='CHARGING')return capacity;
 const count=positiveOrZero(values?.count);
 return count!==null&&/^\d+$/u.test(count)?Exact.of(capacity).mul(count).text():null;
}
export function meterInputOverview(points:readonly (MeterRead|null)[],scopeConfirmed=false){
 const complete=points.length>0&&points.every(p=>p!==null);
 const samePeriod=complete&&points.every(p=>p!.common.businessMonth===points[0]!.common.businessMonth);
 const energy=scopeConfirmed&&samePeriod?sumMeterValues(points.map(p=>meterAnnualEnergy(p!))):null;
 const transformers=points.map(meterTransformer),transformer=scopeConfirmed&&samePeriod?sumMeterValues(transformers.map(row=>row.value)):null;
 const models=[...new Set(points.flatMap(point=>point?.models??[]))];
 const configuration=meterConfigurationFields.filter(([model])=>models.includes(model)).map(field=>{
  const [model,,label,unit]=field;
  return {label,unit,value:scopeConfirmed&&samePeriod?sumMeterValues(points.filter(point=>point!.models.includes(model)).map(point=>meterConfigurationValue(point,field))):null};
 });
 return {energy,transformer,estimatedTransformer:transformer!==null&&transformers.some(value=>value.estimated),
  periodMismatch:complete&&!samePeriod,models,configuration,complete};
}
const cell=(value:string|null,status:FinancialCell['status']=value===null?'MISSING':'COMPLETE'):FinancialCell=>({value,status});
// Only unmarked saved proposals use the original reader. Never used for new totals.
export function historicalMeterCashMetrics(series:readonly (string|null)[],rate:number|null){
 const missing={irr:cell(null),npv:cell(null),payback:cell(null),dynamicPayback:cell(null),undiscounted:cell(null)};
 if(series.length<2||series.some(x=>x===null||!Number.isFinite(Number(x))))return missing;
 const flows=series.map(Number);
 const pv=(r:number)=>flows.reduce((total,c,i)=>total+c/(1+r)**i,0);
 const signs=flows.filter(n=>n!==0).map(Math.sign),changes=signs.slice(1).filter((v,i)=>v!==signs[i]).length;
 const asCell=(n:number)=>cell(Number.isFinite(n)?n.toFixed(10):null);
 let irr=cell(null,changes>1?'MULTIPLE_OR_AMBIGUOUS_IRR':'NO_IRR');
 if(changes===1&&signs[0]===-1){
  let lo=-0.9999,hi=1;
  while(pv(hi)>0&&hi<1e7)hi=hi*2+1;
  if(pv(lo)>0&&pv(hi)<0){
   for(let i=0;i<110;i++){const mid=(lo+hi)/2;if(pv(mid)>0)lo=mid;else hi=mid;}
   irr=asCell((lo+hi)/2);
  }
 }
 const payback=(r:number)=>{
  let balance=flows[0]!;
  if(balance>=0)return cell(null,'NOT_APPLICABLE');
  for(let i=1;i<flows.length;i++){
   const increment=flows[i]!/(1+r)**i;
   if(balance+increment>=0)return asCell(i-1-balance/increment);
   balance+=increment;
  }
  return cell(null,'NOT_RECOVERED_WITHIN_HORIZON');
 };
 const discounted=rate!==null&&Number.isFinite(rate)&&rate>-1;
 return {irr,npv:discounted?asCell(pv(rate)):cell(null),payback:payback(0),dynamicPayback:discounted?payback(rate):cell(null),undiscounted:cell(sumMeterValues(series))};
}

function addCells(cells:readonly (FinancialCell|undefined)[]):FinancialCell {
 if(cells.every(c=>c?.status==='NOT_APPLICABLE'))return cell(null,'NOT_APPLICABLE');
 return cell(sumMeterValues(cells.map(c=>c?.status==='NOT_APPLICABLE'?'0':c?.status==='COMPLETE'?c.value:null)));
}
const additiveUnits=new Set(['元','万元','kWh','kW','kVA','L','升','t','吨']);
export interface MeterTotalMetrics {
 method:'yhc_finance.cashflow_metrics/1';
 kernelSha256:string;
 investor:FinancialView['metrics']|null;
 market:FinancialView['metrics']|null;
}
export function frozenMeterMetrics(receipt:MeterTotalMetrics,market:boolean){
 if(receipt.method!=='yhc_finance.cashflow_metrics/1'||!/^[0-9a-f]{64}$/u.test(receipt.kernelSha256))return null;
 return market?receipt.market:receipt.investor;
}

const metricRows:Record<string,keyof FinancialView['metrics']>={
 'cash.project_irr':'projectIrr','cash.equity_irr':'equityIrr','cash.project_npv':'projectNpv',
 'cash.project_payback':'projectPayback','cash.equity_payback':'equityPayback',
 'project_metric.standard_pirr':'projectIrr','equity_metric.standard_eirr':'equityIrr',
 'project_metric.static_payback_period':'projectPayback','equity_metric.static_payback_period':'equityPayback',
 'project_metric.dynamic_payback_period':'projectDynamicPayback','equity_metric.dynamic_payback_period':'equityDynamicPayback',
};
export function mergeMeterFinance(points:readonly MeterRead[],market:boolean,receipt:MeterTotalMetrics|'HISTORICAL'){
 const first=points[0]?.finance?.evaluation;
 if(!first||points.some(p=>p.common.businessMonth!==points[0]!.common.businessMonth||p.finance?.evaluation.operatingYears!==first.operatingYears))return null;
 const views=points.map(p=>(market?p.finance?.cashViews:p.finance?.views)?.find(view=>view.scopeCode==='COMBINED'));
 if(views.some(v=>!v))return null;
 const source=views as FinancialView[];
 const matchingRate=receipt==='HISTORICAL'
  ?points.every(p=>Number(p.finance?.evaluation.discountRate)===Number(first.discountRate))
  :first.discountRate!=null&&points.every(p=>p.finance?.evaluation.discountRate!=null&&Exact.of(p.finance.evaluation.discountRate).compare(first.discountRate!)===0);
 const tables:FinancialView['tables']=source[0]!.tables.map(t=>({...t,rows:t.rows.map(row=>{
  const matches=source.map(v=>v.tables.find(s=>s.sectionId===t.sectionId)?.rows.find(r=>r.lineId===row.lineId&&r.unit===row.unit));
  const values=row.cells.map((_,i)=>additiveUnits.has(row.unit)&&(matchingRate||!row.lineId.endsWith('discounted_cashflow'))?addCells(matches.map(r=>r?.cells[i])):cell(null,'NOT_APPLICABLE'));
  return {...row,cells:values};
 })}));
 if(receipt!=='HISTORICAL'){
  const metrics=frozenMeterMetrics(receipt,market);
  if(!metrics)return null;
  for(const table of tables)for(const row of table.rows){
   const key=metricRows[row.lineId];
   if(key&&row.cells.length)row.cells[row.cells.length-1]=metrics[key];
  }
  return {tables,metrics,matchingRate,evaluation:first};
 }
 const rate=matchingRate?Number(first.discountRate):null;
 const series=(id:string)=>tables.flatMap(t=>t.rows).find(r=>r.lineId===id)?.cells.map(c=>c.value)??[];
 const p=historicalMeterCashMetrics(series(market?'cash.project_cf':'project_cf.net_cashflow'),rate);
 const e=historicalMeterCashMetrics(series(market?'cash.equity_cf':'equity_cf.net_cashflow'),rate);
 const metrics:FinancialView['metrics']={projectIrr:p.irr,equityIrr:e.irr,projectNpv:market?p.undiscounted:p.npv,equityNpv:market?e.undiscounted:e.npv,projectPayback:p.payback,equityPayback:e.payback,projectDynamicPayback:p.dynamicPayback,equityDynamicPayback:e.dynamicPayback};
 return {tables,metrics,matchingRate,evaluation:first};
}

export function meterOperatingTotals(points:readonly MeterRead[],lifecycle:boolean,years:number){
 const accounts=points.map(point=>point.finance?.operatingAccounts);
 if(accounts.some(a=>!a?.length))return null;
 const statements=accounts.map(a=>periodStatement(a!,'COMBINED',lifecycle,years));
 if(!lifecycle&&statements.some(statement=>!statement.monthlyAvailable))return null;
 const columns=statements[0]?.columns??[];
 const labels={INCOME:'收入合计',EXPENSE:'支出合计',POTENTIAL:'潜在收益合计',OWNER:'业主收益合计'};
 const amounts=statements.map(s=>new Map(s.rows.filter(row=>row.measure==='amount').map(row=>[row.kind+':'+row.model+':'+row.code,row])));
 const distinct=new Map(amounts.flatMap(rows=>[...rows]));
 const detail=[...distinct].map(([key,row])=>({
  key,kind:row.kind,label:operatingModelName(row.model)+' · '+row.label,
  cells:columns.map((_,i)=>sumMeterValues(amounts.map(rows=>rows.has(key)?rows.get(key)?.cells[i]:'0'))),
 }));
 return {columns,rows:Object.entries(labels).map(([id,label])=>({label,cells:columns.map((_,i)=>sumMeterValues(statements.map(s=>s.totals[id]?.[i])))})),detail};
}
