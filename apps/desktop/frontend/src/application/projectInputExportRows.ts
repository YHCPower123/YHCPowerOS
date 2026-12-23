import {installedPowerKw} from './gridCapacity';
import type {CouplingCommon,EnergyBillInput} from './couplingTypes';
import {billTouLabels,billTouCell} from './couplingBillPeriods';
import {billCellOrigin,emptyBill,projectBillPrices,withEstimatedTransformer} from './couplingProjection';
import {monthBilling,simulatedMonthlyPeaks} from './couplingBill';
import {couplingPeriods} from './couplingPeriods';
import {pvClassificationAxis} from './pvGenerationClassification';
import type {HourlyImport} from './couplingImports';
import {mergeMeterBillingReferences,mergeMeterBills,mergeMeterLoads,meterAnnualEnergy,meterBill,meterCapacityWording,meterTransformer,sameMeterSetting,sumMeterValues,type MeterRead,type MeterScope} from './projectMeterTotals';
import type {WeatherInputWorkbookData,ProjectInputWorkbookData,WorkbookLoadOrigin} from './projectInputWorkbook';
import {WEATHER_EXPORT_FIELDS,type WeatherResourceReference} from './weatherResourceWorkflow';
import type {CouplingWorkspacePorts} from './couplingCatalog';

const origin=(value:string|null)=>value==='USER'?'用户录入／导入':value==='MEASURED'?'实测负荷汇总':value==='SIMULATED'?'模拟':value==='PLATFORM'?'平台参考':'待核';
export function exportBillRows(bill:EnergyBillInput,meter:string):ProjectInputWorkbookData['bill'] {
 return bill.months.flatMap(row=>{
  const total=billCellOrigin(row,'totalKwh');
  const lines:ProjectInputWorkbookData['bill'][number][]=[{
   month:row.month,meter,note:total==='SIMULATED'?'模拟账单（非原件）':'合计',band:'合计',
   energyKwh:row.totalKwh,rate:null,energyOrigin:origin(total),rateOrigin:'—',
  }];
  if(row.agencyPurchasePriceCnyPerKwh!=null)lines.push({
   month:row.month,meter,note:'代理购电价，非用户结算全价',band:'代理购电',
   energyKwh:null,rate:row.agencyPurchasePriceCnyPerKwh,energyOrigin:'—',rateOrigin:origin(billCellOrigin(row,'agencyPurchasePriceCnyPerKwh')),
  });
  const prices=projectBillPrices(row,bill.touPlan);
  return [...lines,...billTouLabels.map((band,i)=>({month:row.month,meter,band,note:'分时明细',
   energyKwh:row.bandKwh[i]??null,rate:prices[i]??null,
   energyOrigin:origin(billCellOrigin(row,'bandKwh',i)),rateOrigin:origin(billCellOrigin(row,'bandPrices',i))}))];
 });
}

export function exportLoadRows(
 businessMonth:string,load:HourlyImport|null,completed:ReadonlySet<number>|null=null,
):ProjectInputWorkbookData['load']{
 const axis=pvClassificationAxis(couplingPeriods(businessMonth).history);
 const positions=new Map(axis.map((time,index)=>[time,index]));
 const values=Array<string|null>(axis.length).fill(null);
 const source=load?.series.load_kw??[];
 const seen=new Set<number>();
 const filled=new Set<number>();
 load?.timestamps.forEach((time,index)=>{
  const slot=positions.get(time);
  if(slot===undefined||seen.has(slot)||index>=source.length)throw Error('负荷时轴与项目业务年度不一致，请重新采用负荷后导出。');
  seen.add(slot);values[slot]=source[index]??null;
  if(completed?.has(index))filled.add(slot);
 });
 const origin=(i:number):WorkbookLoadOrigin=>load?.origin!=='GENERATED'
  ?'导入（来源待核对）':completed===null?'模拟':filled.has(i)?'补齐':'导入（来源待核对）';
 return axis.map((time,i)=>({time,kw:values[i]??null,origin:values[i]==null?'缺测':origin(i)}));
}

export interface ExportMeterRead extends MeterRead {
 projectAddress?:string;
 importedClimate?:HourlyImport|null;
 referenceClimate?:Record<string,(string|null)[]>|null;
 weatherReference?:WeatherResourceReference|null;
}
export async function projectWeatherWorkbook(
 ports:CouplingWorkspacePorts,common:CouplingCommon,region:string,imported?:HourlyImport|null,
 pinned?:WeatherResourceReference|null,adopted?:Record<string,(string|null)[]>|null,
):Promise<WeatherInputWorkbookData|null>{
 const axis=pvClassificationAxis(couplingPeriods(common.businessMonth).simulation);
 const empty={region,longitude:null,latitude:null,axis};
 if(imported){
  const indexes=new Map(imported.timestamps.map((time,i)=>[time,i]));
  const series=Object.fromEntries(WEATHER_EXPORT_FIELDS.map(([key])=>[key,axis.map(time=>{
   const i=indexes.get(time);
   return i===undefined?null:imported.series[key]?.[i]??null;
  })]));
  if(Object.values(series).some(values=>values.some(value=>value!==null)))return {...empty,source:'用户导入资源',series};
 }
 const resource=await ports.readExportWeather?.(common,pinned).catch(()=>null);
 if(resource)return {...resource,region:resource.region||region};
 if(pinned&&adopted&&WEATHER_EXPORT_FIELDS.some(([key])=>adopted[key]?.length===axis.length&&adopted[key]!.some(value=>value!==null))){
  const series=Object.fromEntries(WEATHER_EXPORT_FIELDS.map(([key])=>[key,adopted[key]?.length===axis.length?adopted[key]:[]]));
  return {...empty,source:`项目采用的平台气候资料 · ${pinned.sourceYear} 年 · ${pinned.resourceVersion}`,series};
 }
 return null;
}
export function meterInputWorkbook(
 scopes:readonly MeterScope[],points:readonly ExportMeterRead[],aggregate:boolean,scopeConfirmed=false,
):ProjectInputWorkbookData{
 if(aggregate&&!scopeConfirmed)throw Error('未核实计量范围，不导出合计。');
 const first=points[0];
 if(!first||scopes.length!==points.length||(!aggregate&&points.length!==1))throw Error('未能读取所选计量点资料。');
 const businessMonth=first.common.businessMonth;
 if(points.some(point=>point.common.businessMonth!==businessMonth))throw Error('各计量点业务年度不一致，无法导出合计。');
 const bills=points.map(point=>meterBill(point));
 const bill=aggregate?mergeMeterBills(bills,businessMonth):bills[0]??emptyBill(businessMonth);
 const transformers=points.map(meterTransformer);
 const transformerKva=sumMeterValues(transformers.map(item=>item.value));
 const meterNumbers=points.map((point,i)=>scopes[i]?.number??point.common.meteringPoint?.number??null);
 const meterName=aggregate?'计量点合计':first.common.meteringPoint?.name||'计量点'+scopes[0]!.ordinal;
 const allMethods=new Set(points.flatMap((point,i)=>{
  const method=point.common.basicChargeMethod??'CAPACITY';
  return bills[i]?.months.map(row=>row.billing?.basicChargeMethod??method)??[method];
 }));
 const billing=allMethods.size>1?'容量／需量（按各点、各月设置）':allMethods.has('DEMAND')?'需量计费':'容量计费';
 const loads=points.map(point=>exportLoadRows(businessMonth,point.load??null,point.completedLoadIndexes?new Set(point.completedLoadIndexes):null));
 const merged=aggregate?mergeMeterLoads(loads.map(rows=>({timestamps:rows.map(row=>row.time),values:rows.map(row=>row.kw)}))):null;
 const load:ProjectInputWorkbookData['load']=merged?merged.timestamps.map((time,i)=>{
  const kw=merged.values[i]??null;
  const origins=loads.map(rows=>rows[i]!.origin);
  const origin:WorkbookLoadOrigin=kw===null?'缺测':sameMeterSetting(origins)??'含模拟';
  return {time,kw,origin};
 }):loads[0]!;
 const common=withEstimatedTransformer(first.common,meterAnnualEnergy(first),installedPowerKw(first.models,first.modelInputs??{}));
 const peaks=simulatedMonthlyPeaks(load.map(hour=>hour.time),load.map(hour=>hour.kw));
 const references=aggregate?mergeMeterBillingReferences(points,bills,bill.months):Object.fromEntries(bill.months.map(row=>[
  row.month,monthBilling(row,common,peaks),
 ]));
 const identity={
  name:first.projectName,region:[...(first.regionLabels??[]),first.projectAddress].filter(Boolean).join(' / '),
  snapshot:points.map((_,i)=>'计量点'+scopes[i]!.ordinal).join(' / '),
  timescale:'项目业务时轴（当地日期）',scope:meterName,
  meterNumber:aggregate?meterNumbers.map((value,i)=>value??'计量点'+scopes[i]!.ordinal+'未设置').join('、'):meterNumbers[0]??'未设置',
  capacityWording:meterCapacityWording(points),transformerKva,transformerEstimated:transformers.some(item=>item.estimated),billing,
  ...(aggregate?{simulationNote:'电价与时段仅列各点一致值。负荷按同一小时相加，任一点缺测则留空。'}:{}),
 };
 return {identity,bill:exportBillRows(bill,identity.meterNumber),tou:exportTouRows(bill),load,
  monthlyReferences:references};
}
export function exportTouRows(bill:EnergyBillInput):NonNullable<ProjectInputWorkbookData['tou']> {
 if(!bill.touPlan)return [];
 return bill.months.flatMap(row=>Array.from({length:24},(_,h)=>{
  const cell=billTouCell(bill.touPlan,row.month,h);
  return {month:row.month,hour:h,bands:cell.label,detail:cell.title,origin:origin(cell.origin)};
 }));
}
