import type {CouplingMetricProgress} from './couplingResident';
import {Exact} from './economicDecimal';
import type {FinancialResult} from './financialTypes';
import {estimateByRule,monthlyAnnualEnergy,type CapacityEstimate} from './gridCapacity';
/** A current qualified progress value outranks a previous retained full view. */
export function storageAnnualCycleDisplay(progress:Pick<CouplingMetricProgress,'runIdentity'|'storageFirstYearCycles'>|null|undefined,actual:CoupledResult|null|undefined):string|null{
 if(progress?.storageFirstYearCycles!==undefined)return progress.storageFirstYearCycles;
 const value=actual?.projection.years.find(y=>y.year===1)?.storage?.cyclesExact;
 return value?Exact.ratio(value).text():null;
}
/** UI-only cards projected from the existing physical facts and customer ledger. */
export function chargingFirstYearSummary(physical:{projection:Pick<CoupledResult['projection'],'years'>}|null|undefined,finance:Pick<FinancialResult,'operatingAccounts'>|null|undefined):{deliveredKwh:string|null;incomeCny:string|null}{
 const year=physical?.projection.years.find(y=>y.year===1);
 const lines=finance?.operatingAccounts?.find(a=>a.scopeCode==='CHARGING')?.years.find(y=>y.year===1)?.lines;
 const electricity=lines?.find(l=>l.code==='chargingElectricity'&&l.kind==='INCOME');
 const service=lines?.find(l=>l.code==='chargingService'&&l.kind==='INCOME');
 const delivered=year?.months.length?year.months.reduce((sum,m)=>sum.add(Exact.ratio(m.totals.chargingDeliveredKwh)),Exact.of('0')).text():electricity?.quantity??null;
 const income=electricity?.amountCny!=null&&service?.amountCny!=null?Exact.of(electricity.amountCny).add(service.amountCny).text():null;
 return {deliveredKwh:delivered,incomeCny:income};
}
import type {FinancialMetric,CoupledResult,CouplingModelPresentation,ModelCode,CouplingParameterField,EnergyBillInput,BillValueOrigin,CouplingCommon} from './couplingTypes';
import type {PvBandClassification} from './pvGenerationClassification';
import {copyFormal} from './simulationPresets';
import {billTouDailyHours,type ProjectBillTou} from './couplingBillPeriods';
import {billCellOrigin,billEnteredMonth,billSimulationInput} from './couplingBill';
import {couplingPeriods} from './couplingPeriods';
export {billCellOrigin} from './couplingBill';
import {CouplingInputError,couplingIssueMessage} from './couplingValidation';
import type {CouplingFailure} from './couplingWorkflow';
export function couplingFailureMessage(failure:CouplingFailure|null,error:unknown):string{
 const stage=failure?.stage??'PREPARATION';
 const labels={PREPARATION:'参数准备',PHYSICAL:'联合能量测算',FINANCE:'综合财务测算',BASELINE_PHYSICAL:'独立基准能量测算',BASELINE_FINANCE:'独立基准财务测算'};
 const model=failure?.model?modelLabel(failure.model)+'：':'';
 return model+labels[stage]+'未完成：'+businessMessage(error)+(stage==='FINANCE'||stage==='BASELINE_FINANCE'?' 已完成的能量分析仍可查看，尚未形成完整测算记录。':stage==='BASELINE_PHYSICAL'?' 已完成的联合结果仍可查看，独立基准尚未完成。':'');
}
export function couplingImportPower(capacity:string|null,ratio='0.9'):string|null{
 try{if(capacity===null||capacity===''||!/^\d+(?:\.\d+)?$/.test(capacity)||!/^\d+(?:\.\d+)?$/.test(ratio))return null;const r=Exact.of(ratio);if(r.compare('0')<=0||r.compare('1')>0)return null;return Exact.of(capacity).mul(r).text();}catch{return null;}
}
type TransformerEnergy=Pick<CouplingCommon,'projectType'|'businessMonth'|'capacityRule'|'energyInputMode'|'annualEnergyKwh'|'monthlyReferenceEnergyKwh'|'monthlyEnergyKwh'>;
// The sizes that projects without a published rule were made with.
const transformerTiers=['315','500','630','800','1000','1200','2000','2500','3000'];
function projectAnnualEnergy(common:TransformerEnergy,billAnnualKwh?:string|null):string|null{
 const month=common.monthlyReferenceEnergyKwh,monthly=billAnnualKwh==null&&common.energyInputMode==='MONTHLY_ENERGY'&&month!==undefined;
 const values=billAnnualKwh!=null?[billAnnualKwh]:common.energyInputMode==='ANNUAL_ENERGY'?[common.annualEnergyKwh]:
  month!==undefined?[month]:common.monthlyEnergyKwh;
 if(!values.length||values.some(value=>value===null||!/^\d{1,30}(?:\.\d{1,24})?$/.test(value)))return null;
 if(values===common.monthlyEnergyKwh&&values.length!==12)return null;
 return monthly?monthlyAnnualEnergy(common,month!):values.reduce<Exact>((sum,value)=>sum.add(value!),Exact.of('0')).text();
}
export function estimateGridCapacity(common:TransformerEnergy,billAnnualKwh?:string|null,installedKw:string|null=null):CapacityEstimate|null{
 const annual=projectAnnualEnergy(common,billAnnualKwh),rule=common.capacityRule;
 if(rule)return estimateByRule(rule.gridCapacity,common.projectType,annual,installedKw);
 return annual===null?null:{size:transformerCapacityForAnnualEnergy(annual),line:null};
}
export function transformerCapacityForAnnualEnergy(annualKwh:string):string{
 const annual=Exact.of(annualKwh);
 const estimate=annual.div('10000').mul('3.5');
 const tier=transformerTiers.find(value=>estimate.compare(value)<=0);
 if(tier)return tier;
 const step=1000n*estimate.d;
 return (((estimate.n+step-1n)/step)*1000n).toString();
}
export function withEstimatedTransformer<T extends TransformerEnergy & Pick<CouplingCommon,'transformerCapacityKva'|'transformerSafetyRatio'|'gridImportLimitKw'|'gridExportLimitKw'>>(common:T,billAnnualKwh?:string|null,installedKw?:string|null):T{
 const capacity=common.transformerCapacityKva??estimateGridCapacity(common,billAnnualKwh,installedKw)?.size;
 if(capacity===undefined)return common;
 const safetyLimit=couplingImportPower(capacity,common.transformerSafetyRatio);
 return {...common,transformerCapacityKva:capacity,gridImportLimitKw:common.gridImportLimitKw??safetyLimit,gridExportLimitKw:common.gridExportLimitKw??safetyLimit};
}
/** Display only. No frame-dependent normalization or dispatch threshold. */
export function loadHeatColor(value:string|null|undefined,reference:string|null|undefined):string{
 if(value==null||reference==null)return '#d4dbe2';let ratio:number;
 try{if(Exact.of(reference).compare('0')<=0)return '#d4dbe2';ratio=Math.max(0,Math.min(1,Number(Exact.of(value).div(reference).text(12))));}catch{return '#d4dbe2';}
 const palette=[[47,158,68],[242,207,74],[228,68,58]],index=ratio<.5?0:1,t=ratio<.5?ratio*2:(ratio-.5)*2;
 return '#'+palette[index]!.map((v,i)=>Math.round(v+(palette[index+1]![i]!-v)*t).toString(16).padStart(2,'0')).join('');
}
export {smoothLineSegments} from '../../../../../packages/ui-components/src/charts/smoothLineSegments';
export function seriesPeriodIndices(axis:readonly string[],scale:'YEAR'|'MONTH'|'WEEK'|'DAY',selection:string):number[]{
 let start='',end='';if(scale==='WEEK'&&/^\d{4}-\d{2}-\d{2}$/.test(selection)){const date=new Date(selection+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);start=date.toISOString().slice(0,10);date.setUTCDate(date.getUTCDate()+7);end=date.toISOString().slice(0,10);}
 return axis.flatMap((t,i)=>scale==='YEAR'||scale==='MONTH'&&t.startsWith(selection)||scale==='DAY'&&t.startsWith(selection)||scale==='WEEK'&&!!start&&t>=start&&t<end?[i]:[]);
}
/** Project price matrix is the sole active bill price. Origin is presentation/provenance only. */
export function projectBillPrices(row:EnergyBillInput['months'][number],plan?:ProjectBillTou|null){
 const hours=billTouDailyHours(plan,row.month);
 // A complete adopted day proves absence. Unknown/active bands stay missing;
 // explicit project values, including zero, always retain their original value.
 return row.bandPrices.map((value,band)=>value??(hours[band]==='0'?'0':null));
}
export function mergeEnergyBills(adopted:EnergyBillInput,previous:EnergyBillInput):EnergyBillInput{
 const next=copyFormal(adopted);if(previous.projectSpot)next.projectSpot=copyFormal(previous.projectSpot);if(previous.agencyConversion&&!next.agencyConversion)next.agencyConversion=copyFormal(previous.agencyConversion);if(!next.touPlan&&previous.touPlan)next.touPlan=copyFormal(previous.touPlan);if(previous.userEnergyEntered)next.userEnergyEntered=true;for(const row of next.months){const old=previous.months.find(v=>v.month===row.month);if(!old)continue;
  if(old.billing)row.billing=copyFormal(old.billing);
  if(old.includedFundCnyPerKwh)row.includedFundCnyPerKwh=old.includedFundCnyPerKwh;
  row.origins??={totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null)};
  if(billCellOrigin(old,'agencyPurchasePriceCnyPerKwh')==='USER'||old.agencyDerived){row.agencyPurchasePriceCnyPerKwh=old.agencyPurchasePriceCnyPerKwh??null;row.origins.agencyPurchasePrice=billCellOrigin(old,'agencyPurchasePriceCnyPerKwh');if(old.agencyDerived)row.agencyDerived=true;}
  if(!previous.userEnergyEntered&&billCellOrigin(old,'totalKwh')==='USER'){row.totalKwh=old.totalKwh;row.origins.totalKwh='USER';}
  for(const key of ['bandKwh','bandPrices'] as const)for(let b=0;b<5;b++)if(billCellOrigin(old,key,b)==='USER'||key==='bandPrices'&&old.agencyDerived&&billCellOrigin(old,key,b)==='SIMULATED'){row[key][b]=old[key][b]??null;row.origins[key][b]=billCellOrigin(old,key,b);}
  if(old.reportedTotalKwh!==undefined){
   row.reportedTotalKwh=old.reportedTotalKwh;
   const total=old.reportedTotalKwh??(billCellOrigin(old,'totalKwh')==='USER'?old.totalKwh:null);
   if(total!==null){row.totalKwh=total;row.origins.totalKwh='USER';}
  }else if(previous.userEnergyEntered){const entered=billEnteredMonth(old,next.touPlan);if(entered.total!==null){row.totalKwh=entered.total;row.origins.totalKwh='USER';}}
 }
 for(const key of ['Scope','Policy','Node'] as const){const flag=('manual'+key) as 'manualScope'|'manualPolicy'|'manualNode';if(previous[flag]){next[flag]=true;if(key==='Scope')next.tariffScope=copyFormal(previous.tariffScope);if(key==='Policy')next.loadPolicy=copyFormal(previous.loadPolicy);if(key==='Node')next.spotNodeId=previous.spotNodeId;}}
 return next;
}
export function emptyBill(businessMonth:string):EnergyBillInput{
 const start=couplingPeriods(businessMonth).history.start,year=Number(start.slice(0,4)),month=Number(start.slice(5,7));
 return {tariffScope:{voltageLevel:'',userCategory:'',userType:'',billingMode:'',taxIncluded:''},months:Array.from({length:12},(_,i)=>{const v=year*12+month-1+i;return {month:`${Math.floor(v/12)}-${String(v%12+1).padStart(2,'0')}`,totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null)};}),loadPolicy:null,spotNodeId:null};
}
export function visibleSavedBill(current:EnergyBillInput,adopted:EnergyBillInput|null|undefined,load:import('./couplingImports').HourlyImport|null|undefined):EnergyBillInput{
 current=relabelLegacyMeasuredBill(current,load);
 if(!adopted)return current;
 adopted=relabelLegacyMeasuredBill(adopted,load);
 const recognized=current.months.some(row=>row.reportedTotalKwh!==undefined)&&(!current.userEnergyEntered||load);
 const manual=load?.origin==='GENERATED'&&current.userEnergyEntered&&billSimulationInput(current);
 return recognized||manual||load&&adopted.months.some(row=>row.totalKwh!==null)?mergeEnergyBills(adopted,current):current;
}

/** Older drafts marked complete hourly summaries as USER before the first bill was recorded. */
export function relabelLegacyMeasuredBill(bill:EnergyBillInput,load:import('./couplingImports').HourlyImport|null|undefined):EnergyBillInput{
 const values=load?.series.load_kw;
 if(bill.userEnergyEntered||!load||load.origin==='GENERATED'||!values||!bill.months.some(row=>row.origins?.totalKwh==='USER'&&row.reportedTotalKwh===undefined))return bill;
 const totals=new Map<string,Exact|null>();
 load.timestamps.forEach((time,i)=>{
  const month=time.slice(0,7),total=totals.get(month);
  totals.set(month,values[i]==null||total===null?null:(total??Exact.of('0')).add(values[i]!));
 });
 let changed=false;
 const months=bill.months.map(row=>{
  const {origins,totalKwh,reportedTotalKwh}=row;
  if(reportedTotalKwh!==undefined||totalKwh===null||origins?.totalKwh!=='USER'||totals.get(row.month)?.compare(totalKwh)!==0)return row;
  changed=true;
  return {...row,origins:{...origins,totalKwh:'MEASURED' as const,bandKwh:origins.bandKwh.map(origin=>origin==='USER'?'MEASURED' as const:origin)}};
 });
 return changed?{...bill,months}:bill;
}
/** Read-only monthly display projection; these summaries never feed the engine. */
export function projectEnergyBill(bill:EnergyBillInput,axis:readonly string[],values:readonly(string|null)[],origin:Extract<BillValueOrigin,'MEASURED'|'SIMULATED'>,classification:PvBandClassification|null,prices:Record<string,(string|null)[]>={},bandSeries?:Record<string,(string|null)[]>,agencyPrices:Record<string,string|null>={},completedHours?:ReadonlySet<number>):EnergyBillInput{
 const next=copyFormal(bill),groups=new Map<string,number[]>();axis.forEach((t,i)=>{const key=t.slice(0,7);if(!groups.has(key))groups.set(key,[]);groups.get(key)!.push(i);});
 for(const row of next.months){const indices=groups.get(row.month)??[],complete=indices.length>0&&values.length===axis.length&&!indices.some(i=>values[i]==null),classified=complete&&!!classification&&indices.every(i=>classification.minuteCounts[i]?.reduce((a,b)=>a+b,0)===60);
  row.totalKwh=complete?indices.reduce((s,i)=>s.add(values[i]!),Exact.of('0')).text():null;
  row.bandKwh=Array.from({length:5},(_,b)=>classified?indices.reduce((s,i)=>s.add(bandSeries?.['bill_'+['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY'][b]]?.[i]??Exact.of(values[i]!).mul(String(classification!.minuteCounts[i]![b]!)).div('60')),Exact.of('0')).text():null);
  if(Object.hasOwn(agencyPrices,row.month))row.agencyPurchasePriceCnyPerKwh=agencyPrices[row.month]??null;
  row.bandPrices=Array.from({length:5},(_,b)=>prices[row.month]?.[b]??null);
  const totalOrigin=completedHours?(indices.some(i=>completedHours.has(i))?'SIMULATED':'MEASURED'):origin;
  row.origins={...(Object.hasOwn(agencyPrices,row.month)?{agencyPurchasePrice:row.agencyPurchasePriceCnyPerKwh===null?null:'PLATFORM' as const}:row.origins?.agencyPurchasePrice?{agencyPurchasePrice:row.origins.agencyPurchasePrice}:{}),totalKwh:row.totalKwh===null?null:totalOrigin,bandKwh:row.bandKwh.map((v,band)=>v===null?null:completedHours?(indices.some(i=>completedHours.has(i)&&classification!.minuteCounts[i]![band]!>0)?'SIMULATED':'MEASURED'):origin),bandPrices:row.bandPrices.map(v=>v===null?null:'PLATFORM')};
 }
 return mergeEnergyBills(next,bill);
}
export const commonFinancialFields:CouplingParameterField[]=[
 {key:'expense.insuranceRatio',label:'公共投资年保险费率',unit:'',kind:'ratio'},
 {key:'expense.managementRatio',label:'公共投资年管理费率',unit:'',kind:'ratio'},
 {key:'annualOperatingCostCny',label:'公共年度现金支出（含税）',unit:'元/年',kind:'amount'},
 {key:'investment.grossCny',label:'公共初始投资（含税）',unit:'元',kind:'amount'},{key:'investment.inputVatCny',label:'公共建设进项税额',unit:'元',kind:'amount'},
 {key:'asset.depreciationYears',label:'公共资产折旧年限',unit:'年',kind:'integer',min:'1'},{key:'asset.residualRatio',label:'公共资产残值率',unit:'',kind:'ratio'},
 {key:'disposalCny',label:'公共最终处置费（含税）',unit:'元',kind:'amount'},
 {key:'financing.loanRatio',label:'公共项贷款比例',unit:'',kind:'ratio'},{key:'financing.loanYears',label:'公共项贷款年限',unit:'年',kind:'integer',min:'1'},
 {key:'financing.annualInterestRate',label:'公共项贷款年利率',unit:'',kind:'ratio'},{key:'financing.repaymentMode',label:'公共项还款方式',unit:'',kind:'enum',options:[{value:'EQUAL_PRINCIPAL',label:'等额本金'},{value:'ANNUITY',label:'等额本息'}]},
 {key:'taxes.smallEnterprise',label:'公共项采用小微企业税档',unit:'',kind:'bool'},
 ...(['LOW','MIDDLE','HIGH'] as const).flatMap((tier,i)=>([['vatRatio','增值税'],['localEducationRatio','地方教育附加'],['cityConstructionRatio','城市建设税'],['educationRatio','教育附加'],['propertyRatio','房产税'],['landUseRatio','土地使用税'],['incomeTaxRatio','所得税']] as const).map(([key,label])=>({key:'taxes.tiers.'+tier+'.'+key,label:['低档','中档','高档'][i]!+label,unit:'',kind:'ratio' as const}))),
 ...[['cashTurnoverDays','现金周转天数'],['receivableTurnoverDays','应收账款周转天数'],['inventoryTurnoverDays','库存周转天数'],['payableTurnoverDays','应付账款周转天数'],['workingCapitalDaysPerYear','营运资本年计息天数']].map(([key,label])=>({key:'workingCapital.'+key,label:'公共项'+label,unit:'天',kind:'amount' as const})),
 ...[['cashCny','现金'],['receivableCny','应收账款'],['inventoryCny','库存'],['payableCny','应付账款']].map(([key,label])=>({key:'workingCapitalBases.'+key,label:'公共项'+label+'年度基数',unit:'元/年',kind:'amount' as const}))
];
export function coupledModelPresentation(result:CoupledResult,only?:ModelCode):CouplingModelPresentation[]{
 return result.models.filter(m=>only===undefined||m.modelCode===only).map(m=>{
  const otherRoutes=result.sourceFlows.filter(f=>f.sink==='BASE_LOAD'&&f.source!==m.modelCode&&!(m.modelCode==='STORAGE'&&f.source==='INITIAL_STORAGE'));
  return {modelCode:m.modelCode,timestamps:result.timestamps,originalLoad:result.hourly.baseLoadKwh,output:m.actual.outputKwh,
   remainingLoad:result.timestamps.map((_,i)=>otherRoutes.reduce((v,f)=>v.add(Exact.ratio(f.energyKwhExact[i]!)),Exact.of(result.hourly.unservedBaseKwh[i]!)).text())};
 });
}
export const couplingModelLabels={PV:'光伏',WIND:'风电',STORAGE:'储能',CHARGING:'充电桩',DIESEL:'柴油发电'} as const;
export type CouplingModelCode=keyof typeof couplingModelLabels;
export const modelLabel=(code:CouplingModelCode)=>couplingModelLabels[code];
export function businessValue(value:string|null|undefined,places=2):string{
 if(value===null||value===undefined||value==='')return '未填写';
 try{if(Exact.of(value).compare('0')===0)return '-';const [whole,fraction='']=Exact.of(value).text(places).split('.');return places?`${whole}.${fraction.padEnd(places,'0')}`:whole!;}
 catch{return '需核对';}
}
/** Presentation only; never used for adoption, dispatch or financial inputs. */
export function energyDisplayValue(value:string|null|undefined,missing='未填写'):string{
 if(value===null||value===undefined||value==='')return missing;
 try{
  const exact=Exact.of(value);if(exact.compare('0')===0)return '-';const rounded=Exact.of(exact.text(2)),magnitude=rounded.n<0n?new Exact(-rounded.n,rounded.d):rounded;
  const places=magnitude.compare('100')>=0?0:2,[whole,fraction='']=exact.text(places).split('.'),grouped=whole!.replace(/\B(?=(\d{3})+(?!\d))/g,',');
  return places?`${grouped}.${fraction.padEnd(places,'0')}`:grouped;
 }catch{return '需核对';}
}
export const financialSectionLabels={financing:'融资规划',fixed_asset:'固定资产及折旧',pl:'利润表',wc:'营运资本',project_cf:'全投资现金流量表',equity_cf:'资本金现金流量表',funds:'财务资金预测',bs:'资产负债表'} as const;
export function metricValue(metric:FinancialMetric|undefined,percent=false):string{
 if(!metric||metric.status==='MISSING')return '待补';
 if(metric.status==='NOT_APPLICABLE')return '不适用';
 if(metric.status==='NO_IRR')return '无适用收益率';
 if(metric.status==='MULTIPLE_OR_AMBIGUOUS_IRR')return '收益率不唯一';
 if(metric.status==='NOT_RECOVERED_WITHIN_HORIZON')return '期内未回收';
 if(metric.value===null)return '待补';
 return businessValue(percent?Exact.of(metric.value).mul('100').text():metric.value);
}
export function businessMessage(error:unknown):string{
 if(error instanceof CouplingInputError)return couplingIssueMessage(error.issues);
 const raw=error instanceof Error?error.message:typeof error==='string'?error:'';
 if(raw==='PV_FORMAL_REFERENCE_TILT_REQUIRED')return '当前地区没有参考倾角，请填写实际安装倾角。';
 if(raw==='WEATHER_GOVERNMENT_SEAT_COORDINATES_UNAVAILABLE')return '所选地区缺少坐标资料，暂时不能测算。请改选其他地区后重试。';
 if(raw==='WEATHER_SEAT_UNAVAILABLE')return '暂时取不到这个地区政府所在区县的气候资料。请直接选择区县，或检查网络后重试。';
 if(raw==='WEATHER_COORDINATE_VERSION_CHANGED')return '项目所在地区的坐标资料已更新，项目仍保留原来的。需要使用新的，请重新选择地区。';
 if(raw==='COUPLING_WEATHER_PINNED_UNAVAILABLE')return '项目原来采用的气候资料暂时打不开。请检查网络后重试，或重新选择气候资料。';
 if(raw==='FORMAL_RUNTIME_TIMEOUT'||raw==='LOAD_RUNTIME_TIMEOUT')return '本次测算超时，已保留原输入；请重试，若再次出现请反馈本次操作。';
 if(raw==='COUPLING_HISTORY_PERIOD_INVALID')return '请采用业务月份之前12个完整月的小时负荷；月份不匹配，请重新录入或生成负荷。';
 const required:Record<string,string>={COUPLING_LOAD_BILL_SOURCE_REQUIRED:'请提供完整电费单电量或一张含总用电量的账单，并核对适用分时时段。',COUPLING_LOAD_BILL_TOU_REQUIRED:'已保存票面电量。请先采用适用的分时时段，再按账单生成负荷。',COUPLING_LOAD_BILL_MISMATCH:'生成负荷与录入电量未能对齐，原输入已保留，请重新生成。',FINANCIAL_CAPABILITY_REQUIRED:'财务测算规则还没有准备好，请点“更新采用参数”后重试。',COUPLING_REQUIRED_PROFILE:'默认的测算参数还没有准备好，请点“更新采用参数”。',COUPLING_REQUIRED_YEARS:'请填写测算年限。',COUPLING_REQUIRED_LOAD:'请录入并采用小时负荷，或补齐生成负荷所需的用电量和排班。',COUPLING_REQUIRED_IMPORT:'请在项目设置中填写变压器总容量和有效安全比例，以确定可用进口功率。',COUPLING_REQUIRED_EXPORT:'请在项目设置中填写允许上网功率；不允许上网时请明确填0。'};
 if(required[raw])return required[raw]!;
 if(raw==='COUPLING_SOURCE_CHANGED')return '当前参数与已采用的资料不一致，请核对项目地区及业务月份后重新测算。';
 if(raw==='PROJECT_RUN_STALE')return '项目参数已经改过，这次的结果没有采用，请按当前参数重新测算。';
 if(/CANCELLED|STALE|CHANGED/.test(raw))return '本次计算已中断，请核对当前参数后重新测算。';
 if(/AUTH|CREDENTIAL|HTTP_40[13]/.test(raw))return '请检查网络和登录状态后重试。';
 if(/PRESET|PROFILE|SOURCE|CATALOG/.test(raw))return '适用资料暂不可用，请更新基础数据或补齐对应参数。';
 if(/NUMBER|INPUT|RANGE|PERIOD|LOAN/.test(raw))return '请核对所填数值、测算期间和贷款期限。';
 return '本次处理未完成，原输入已保留，请核对资料与连接后重试。';
}
export function hourlySeriesSummary(timestamps:readonly string[],values:readonly (string|null)[]){
 if(timestamps.length!==8760||values.length!==timestamps.length||new Set(timestamps).size!==8760)throw Error('COUPLING_SERIES_INVALID');
 type Sum={n:Exact;missing:boolean;count:number};
 const make=():Sum=>({n:Exact.of('0'),missing:false,count:0});
 const months=new Map<string,{sum:Sum;hours:Sum[]}>(),days=new Map<string,Sum>(),all=make();let missingHours=0;
 const add=(to:Sum,value:Exact|null)=>{to.count++;if(value===null)to.missing=true;else to.n=to.n.add(value);};
 for(let i=0;i<8760;i++){
  const t=timestamps[i]!;if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00:00$/.test(t)||t.slice(5,10)==='02-29')throw Error('COUPLING_SERIES_INVALID');
  const month=t.slice(0,7),date=t.slice(0,10),h=Number(t.slice(11,13));
  if(!months.has(month))months.set(month,{sum:make(),hours:Array.from({length:24},make)});
  if(!days.has(date))days.set(date,make());const m=months.get(month)!;
  const raw=values[i],value=raw===null?null:Exact.of(raw!);if(value===null)missingHours++;
  for(const s of [all,m.sum,m.hours[h]!,days.get(date)!])add(s,value);
 }
 const energy=(s:Sum)=>s.missing?null:s.n.text();
 return {totalKwh:energy(all),missingHours,
  monthly:[...months].map(([period,m])=>({period,energyKwh:energy(m.sum)})),
  daily:[...days].map(([date,s])=>({date,energyKwh:energy(s)})),
  monthly24:[...months].map(([month,m])=>({month,values:m.hours.map(s=>s.missing||!s.count?null:s.n.div(String(s.count)).text())}))};
}

const immutableCouplingData=new WeakSet<object>();
/** Qualification once per immutable tree, never a caller-provided hash. */
export function isImmutableCouplingData(value:unknown):boolean{
 if(value===null||typeof value!=='object')return true;
 if(immutableCouplingData.has(value))return true;
 if(!Object.isFrozen(value)||!Object.values(value).every(isImmutableCouplingData))return false;
 immutableCouplingData.add(value);return true;
}
const bandProjections=new WeakMap<object,WeakMap<object,{classification:unknown;bands:unknown;result:BandEnergyMonth[]}>>();
export interface BandEnergyMonth{month:string;days:number;energyKwh:(string|null)[];hours:(string|null)[]}
/** Display-only projection of the adopted hourly series and the existing time classification. */
export function bandEnergyAnalysis(axis:readonly string[],values:readonly(string|null)[],classification:Pick<PvBandClassification,'minuteCounts'>|null,bandSeries?:Record<string,(string|null)[]>):BandEnergyMonth[]{
 if(axis.length!==8760||values.length!==axis.length)return [];
 const reusable=isImmutableCouplingData(axis)&&isImmutableCouplingData(values)&&isImmutableCouplingData(classification)&&isImmutableCouplingData(bandSeries);
 const previous=reusable?bandProjections.get(axis)?.get(values):undefined;
 if(previous&&previous.classification===classification&&previous.bands===bandSeries)return previous.result;
 const months=new Map<string,{days:Set<string>;energy:Exact[];hours:Exact[];missing:boolean[];unknown:boolean}>();
 axis.forEach((t,i)=>{
  const month=t.slice(0,7);if(!months.has(month))months.set(month,{days:new Set(),energy:Array.from({length:5},()=>Exact.of('0')),hours:Array.from({length:5},()=>Exact.of('0')),missing:Array(5).fill(false),unknown:false});
  const row=months.get(month)!;row.days.add(t.slice(0,10));const counts=classification?.minuteCounts[i];
  if(!counts||counts.length!==5||counts.some(n=>!Number.isInteger(n)||n<0)||counts.reduce((a,b)=>a+b,0)!==60){row.unknown=true;return;}
  counts.forEach((n,b)=>{const hours=Exact.of(String(n)).div('60');row.hours[b]=row.hours[b]!.add(hours);if(n){if(values[i]==null)row.missing[b]=true;else row.energy[b]=row.energy[b]!.add(bandSeries?.['bill_'+['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY'][b]]?.[i]??Exact.of(values[i]!).mul(hours));}});
 });
 const result=[...months].map(([month,m])=>({month,days:m.days.size,energyKwh:m.energy.map((v,b)=>m.unknown||m.missing[b]?null:v.text()),hours:m.hours.map(v=>m.unknown?null:v.text())}));
 if(reusable){for(const row of result){Object.freeze(row.energyKwh);Object.freeze(row.hours);Object.freeze(row);}Object.freeze(result);let entries=bandProjections.get(axis);if(!entries){entries=new WeakMap();bandProjections.set(axis,entries);}entries.set(values,{classification,bands:bandSeries,result});}
 return result;
}
export function bandEnergyValue(row:BandEnergyMonth,band:number,scale:'HOURLY'|'DAILY'|'MONTHLY'):string|null{
 const value=row.energyKwh[band];if(value==null)return null;
 if(scale==='MONTHLY')return value;
 const divisor=scale==='DAILY'?String(row.days):row.hours[band];if(divisor==null)return null;
 return Exact.of(divisor).compare('0')===0?Exact.of(value).compare('0')===0?'0':null:Exact.of(value).div(divisor).text();
}


type ConfidenceValues=Pick<import('./couplingTypes').CoupledConfidenceProjection,'confidenceRatio'|'pvIndependentConfidenceRatio'|'windIndependentConfidenceRatio'>;
type ConfidenceMonth={hours:Exact;pv:Exact;storage:Exact;complete:boolean};
// Published PV contracts 1.3+ already use zero generation for missing radiation.
// Confidence uses those exact generation facts and the full highest-price window.
function confidenceNeedsCompleteResource(model:ModelCode,contract:unknown):boolean{
 return model!=='PV'||!['1.3.0','1.4.0','1.5.0'].includes(String(contract));
}
const unknownConfidence=():ConfidenceValues=>({confidenceRatio:{value:null,status:'NOT_CALCULATED'},pvIndependentConfidenceRatio:{value:null,status:'NOT_CALCULATED'}});
function confidenceCapacityFactor(inputs:readonly{model:{modelCode:ModelCode};row:any}[]):Exact|null{
 let factor=Exact.of('0');
 for(const {model,row}of inputs){const capacity=Exact.of(model.modelCode==='PV'?row.installedCapacityKw:row.capacityKw),coefficient=Exact.of(model.modelCode==='PV'?(row.projection.confidenceRatio??row.defaults?.configuration?.parameters?.confidenceRatio):row.lifecycle.confidenceRatio);
  if(capacity.compare('0')<0||coefficient.compare('0')<=0||coefficient.compare('1')>0)return null;factor=factor.add(capacity.mul(coefficient));}
 return factor.compare('0')>0?factor:null;
}
function confidenceMonthlyValues(months:readonly ConfidenceMonth[],factor:Exact,codes:readonly ModelCode[]):ConfidenceValues{
 if(months.length!==12||months.some(m=>!m.complete||m.hours.compare('0')<=0))return unknownConfidence();
 let base=Exact.of('0'),combined=Exact.of('0');for(const m of months){const divisor=m.hours.mul(factor);base=base.add(m.pv.div(divisor));combined=combined.add(m.pv.add(m.storage).div(divisor));}
 const independent={value:base.div('12').text(4),status:'COMPLETE'}as const,confidenceRatio={value:combined.div('12').text(4),status:'COMPLETE'}as const;
 if(codes.length>1)return {confidenceRatio,pvIndependentConfidenceRatio:{value:null,status:'NOT_APPLICABLE'}};
 return codes[0]==='WIND'?{confidenceRatio,pvIndependentConfidenceRatio:{value:null,status:'NOT_APPLICABLE'},windIndependentConfidenceRatio:independent}:{confidenceRatio,pvIndependentConfidenceRatio:independent};
}
/** Read-only confidence formula. Uses this run's bound input, never current edits. */
export function confidenceKeyMetrics(actual:import('./couplingTypes').CoupledResult,request?:import('./couplingTypes').CoupledRequest):Pick<import('./couplingTypes').CoupledConfidenceProjection,'confidenceRatio'|'pvIndependentConfidenceRatio'|'windIndependentConfidenceRatio'>{
 type Datum=import('./couplingTypes').KeyMetricDatum;
 const unknown=():Datum=>({value:null,status:'NOT_CALCULATED'}),empty=()=>({confidenceRatio:unknown(),pvIndependentConfidenceRatio:unknown()});
 const renewable=actual.models.filter(m=>m.modelCode==='PV'||m.modelCode==='WIND');const pv=renewable[0];if(!pv)return {confidenceRatio:{value:null,status:'NOT_APPLICABLE'},pvIndependentConfidenceRatio:{value:null,status:'NOT_APPLICABLE'}};
 if(!request)return empty();if(request.requestId!==actual.runId)throw Error('KEY_METRICS_IDENTITY_INVALID');
 try{
  const inputs=renewable.map(model=>{const row=request.models.find(m=>m.modelCode===model.modelCode)?.input as any;return {model,row,classification:model.modelCode==='PV'?row?.projection?.confidenceClassification:row?.confidenceClassification};});
  const classification=inputs[0]!.classification;
  if(!classification||actual.timestamps.length!==8760||inputs.some(v=>v.classification?.minuteCounts?.length!==8760))return empty();
  const capacityFactor=confidenceCapacityFactor(inputs);if(!capacityFactor)return empty();
  const months=new Map<string,{hours:Exact;pv:Exact;storage:Exact;complete:boolean}>(),zero=()=>Exact.of('0');
  // Mixed wind/PV uses local consumed supply; the single-generator rule stays intact.
  const supplied=(sink:string)=>renewable.length===1||['BASE_LOAD','CHARGING','STORAGE'].includes(sink);
  const generation=actual.sourceFlows.filter(f=>renewable.some(m=>m.modelCode===f.source)&&supplied(f.sink)),storage=actual.sourceFlows.filter(f=>(f.source==='STORAGE'||f.source==='INITIAL_STORAGE')&&supplied(f.sink));
  const missing=new Set(inputs.filter(v=>confidenceNeedsCompleteResource(v.model.modelCode,v.row?.contractVersion)).flatMap(v=>v.model.physical?.missingIndexes??[]));
  for(let h=0;h<8760;h++){
   const month=actual.timestamps[h]!.slice(0,7);if(!months.has(month))months.set(month,{hours:zero(),pv:zero(),storage:zero(),complete:true});const m=months.get(month)!,counts=classification.minuteCounts[h];
   if(!Array.isArray(counts)||counts.length!==5||counts.some((n:unknown)=>!Number.isInteger(n)||Number(n)<0)||counts.reduce((a:number,b:number)=>a+b,0)!==60||inputs.some(v=>!Array.isArray(v.classification.minuteCounts[h])||v.classification.minuteCounts[h].length!==5||v.classification.minuteCounts[h].some((n:number,b:number)=>n!==counts[b]))){m.complete=false;continue;}
   if(!counts[0])continue;if(missing.has(h)){m.complete=false;continue;}const weight=Exact.of(String(counts[0])).div('60');m.hours=m.hours.add(weight);
   const g=generation.reduce((a,f)=>a.add(Exact.ratio(f.energyKwhExact[h]!)),zero());
   const d=storage.length?storage.reduce((a,f)=>a.add(Exact.ratio(f.energyKwhExact[h]!)),zero()):renewable.length===1&&actual.models.some(m=>m.modelCode==='STORAGE')?Exact.of(actual.hourly.storageDischargeKwh[h]!):zero();
   m.pv=m.pv.add(g.mul(weight));m.storage=m.storage.add(d.mul(weight));
  }
  return confidenceMonthlyValues([...months.values()],capacityFactor,renewable.map(m=>m.modelCode));
 }catch{return empty();}
}

export const keyMetricNames=['totalInvestmentCny','firstGenerationKwh','pvConsumptionRatio','dailyCycles','storageChargeKwh','storageDischargeKwh','confidenceRatio','projectIrr','equityIrr','projectNpv','projectDynamicPayback'] as const;
export const projectMetricDefinitions={
 totalInvestmentCny:{label:'总投资',unit:'元'},firstGenerationKwh:{label:'首年发电量',unit:'kWh'},
 pvConsumptionRatio:{label:'首年消纳率',unit:'%'},dailyCycles:{label:'日均充放次数',unit:'次/日'},
 storageChargeKwh:{label:'首年充电量',unit:'kWh'},storageDischargeKwh:{label:'首年放电量',unit:'kWh'},
 confidenceRatio:{label:'置信出力',unit:'%'},projectIrr:{label:'全投资动态收益率',unit:'%'},
 equityIrr:{label:'资本金动态收益率',unit:'%'},projectNpv:{label:'全投资净现值',unit:'元'},projectDynamicPayback:{label:'全投资动态回收期',unit:'年'},
};
const metricModels:Partial<Record<typeof keyMetricNames[number],readonly ModelCode[]>>={
 firstGenerationKwh:['PV','WIND','DIESEL'],pvConsumptionRatio:['PV','WIND'],confidenceRatio:['PV','WIND'],
 dailyCycles:['STORAGE'],storageChargeKwh:['STORAGE'],storageDischargeKwh:['STORAGE'],
};
export function projectMetricKeys(models:readonly ModelCode[]){
 return keyMetricNames.filter(key=>metricModels[key]?.some(model=>models.includes(model))??true);
}
export function fixedMetric(value:string,places:number){
 const [whole,tail='']=Exact.of(value).text(places).split('.');
 return whole!.replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+tail.padEnd(places,'0');
}
export function scaledMetric(value:string,unit:string){
 const n=Exact.of(value),a=n.compare('0')<0?Exact.of('0').sub(n):n;
 const scale=a.compare('100000000')>=0?['100000000','亿',3] as const:a.compare('10000')>=0?['10000','万',2] as const:['1','',2] as const;
 return {text:fixedMetric(n.div(scale[0]).text(),scale[2]),unit:scale[1]+unit};
}
type KeyMetricFacts=Pick<CoupledResult,'requestId'|'runId'|'inputSha256'>&{models:readonly{modelCode:ModelCode}[];projection:Pick<CoupledResult['projection'],'years'>};
/** Existing exact band totals can replace hourly reads only for identical classifications. */
export function confidenceKeyMetricsFromStatistics(facts:KeyMetricFacts,request:import('./couplingTypes').CoupledRequest,missing:Partial<Record<ModelCode,readonly number[]>>):ConfidenceValues{
 const renewable=facts.models.filter(m=>m.modelCode==='PV'||m.modelCode==='WIND');if(!renewable.length)return {confidenceRatio:{value:null,status:'NOT_APPLICABLE'},pvIndependentConfidenceRatio:{value:null,status:'NOT_APPLICABLE'}};
 if(request.requestId!==facts.runId)throw Error('KEY_METRICS_IDENTITY_INVALID');
 try{
  const inputs=renewable.map(model=>{const row=request.models.find(m=>m.modelCode===model.modelCode)?.input as any;return {model,row,classification:model.modelCode==='PV'?row?.projection?.confidenceClassification:row?.confidenceClassification};});
  const classification=request.statisticalBasis?.classification,counts=classification?.minuteCounts,factor=confidenceCapacityFactor(inputs),months=facts.projection.years.find(y=>y.year===1)?.months;
  if(!factor||!counts||counts.length!==8760||request.timestamps.length!==8760||!months||months.length!==12||inputs.some(v=>v.classification?.minuteCounts?.length!==8760||!Array.isArray(missing[v.model.modelCode])))return unknownConfidence();
  const minutes=new Map<string,number>(),gaps=new Set(inputs.filter(v=>confidenceNeedsCompleteResource(v.model.modelCode,v.row?.contractVersion)).flatMap(v=>[...missing[v.model.modelCode]!]));
  for(let h=0;h<8760;h++){
   const row=counts[h];if(!Array.isArray(row)||row.length!==5||row.some(n=>!Number.isInteger(n)||n<0)||row.reduce((a,b)=>a+b,0)!==60||inputs.some(v=>!Array.isArray(v.classification.minuteCounts[h])||v.classification.minuteCounts[h].length!==5||v.classification.minuteCounts[h].some((n:number,b:number)=>n!==row[b])))return unknownConfidence();
   if(row[0]&&gaps.has(h))return unknownConfidence();const month=request.timestamps[h]!.slice(0,7);minutes.set(month,(minutes.get(month)??0)+row[0]!);
  }
  if(minutes.size!==12)return unknownConfidence();
  const supplied=(sink:string)=>renewable.length===1||['BASE_LOAD','CHARGING','STORAGE'].includes(sink);
  const values=months.map(month=>{const high=month.bands?.[0];if(!high||high.band!=='SHARP_PEAK'||!minutes.has(month.month))throw Error();
   const hours=Exact.ratio(high.hoursExact);if(hours.compare(Exact.of(String(minutes.get(month.month)!)).div('60'))!==0)throw Error();
   const pv=high.flows.filter(f=>renewable.some(m=>m.modelCode===f.source)&&supplied(f.sink)).reduce((a,f)=>a.add(Exact.ratio(f.energyKwhExact)),Exact.of('0'));
    const storageFlows=high.flows.filter(f=>(f.source==='STORAGE'||f.source==='INITIAL_STORAGE')&&supplied(f.sink));
    const storage=storageFlows.length?storageFlows.reduce((a,f)=>a.add(Exact.ratio(f.energyKwhExact)),Exact.of('0')):renewable.length===1?Exact.ratio(high.totals.storageDischargeKwh):Exact.of('0');
   return {hours,pv,storage,complete:true};});
  return confidenceMonthlyValues(values,factor,renewable.map(m=>m.modelCode));
 }catch{return unknownConfidence();}
}
export function projectKeyMetrics(actual:KeyMetricFacts,finance:import('./couplingTypes').FinancialResult|null,baselines:Partial<Record<ModelCode,{physical:import('./couplingTypes').CoupledResult}>>={},confidence?:import('./couplingTypes').CoupledConfidenceProjection):import('./couplingTypes').CoupledKeyMetrics{
 type Datum=import('./couplingTypes').KeyMetricDatum;
 const state=(status:Datum['status']):Datum=>({value:null,status}),missing=()=>state('MISSING'),na=()=>state('NOT_APPLICABLE'),pending=()=>state('NOT_CALCULATED');
 const cell=(n:Exact|null):Datum=>n===null?missing():{value:n.text(4),status:'COMPLETE'};
 const ratio=(n:Exact|null,d:Exact|null):Datum=>n===null||d===null?missing():d.compare('0')===0?na():cell(n.div(d));
 const sum=(months:any[]|undefined,read:(m:any)=>unknown):Exact|null=>{if(!months?.length)return null;try{return months.reduce((a,m)=>a.add(Exact.ratio(read(m) as any)),Exact.of('0'));}catch{return null;}};
 const months=actual.projection.years[0]?.months,has=(code:ModelCode)=>actual.models.some(m=>m.modelCode===code),renewable=has('PV')?'PV':has('WIND')?'WIND':null,pv=renewable?sum(months,m=>m.generationKwh[renewable]):null;
 const pvLocal=(r:Pick<KeyMetricFacts,'projection'>):Exact|null=>{const rows=r.projection.years[0]?.months;if(!rows?.length)return null;try{return rows.reduce((a,m)=>m.flows.filter(f=>f.source===renewable&&['BASE_LOAD','CHARGING','STORAGE'].includes(f.sink)).reduce((a,f)=>a.add(Exact.ratio(f.energyKwhExact)),a),Exact.of('0'));}catch{return null;}};
 let generation:Exact|null=Exact.of('0');for(const code of ['WIND','PV','DIESEL'] as const){if(has(code)){const amount=sum(months,m=>m.generationKwh[code]);generation=amount&&generation?generation.add(amount):null;}}
 let cycles:Exact|null=null;try{if(actual.projection.years[0]?.storage)cycles=Exact.ratio(actual.projection.years[0].storage!.cyclesExact);}catch{}
 if(finance&&(finance.runIdentity.runId!==actual.runId||finance.runIdentity.inputSha256!==actual.inputSha256))throw Error('KEY_METRICS_IDENTITY_INVALID');
 const combined=finance?.views.find(v=>v.scopeCode==='COMBINED'),investment=combined?.tables.flatMap(s=>s.rows).find(r=>r.lineId==='project_cf.total_outflow')?.cells[0];
 if(confidence&&(confidence.physicalIdentity.runId!==actual.runId||confidence.physicalIdentity.inputSha256!==actual.inputSha256))throw Error('KEY_METRICS_IDENTITY_INVALID');
 const baseline=renewable?baselines[renewable]?.physical:undefined;
 if(baseline&&(baseline.models.length!==1||baseline.models[0]!.modelCode!==renewable))throw Error('KEY_METRICS_BASELINE_INVALID');
 return {kind:'COUPLED_KEY_METRICS_V1',physicalIdentity:{runId:actual.runId,inputSha256:actual.inputSha256},physicalGeneration:null,adoptionSha256:null,financialIdentity:finance?{requestId:finance.requestId,ledgerId:finance.ledgerId,evaluationIdentity:finance.evaluationIdentity}:null,
  values:{totalInvestmentCny:investment??missing(),firstGenerationKwh:cell(generation),pvConsumptionRatio:renewable?ratio(pvLocal(actual),pv):na(),dailyCycles:has('STORAGE')?cell(cycles?.div('365')??null):na(),storageChargeKwh:has('STORAGE')?cell(sum(months,m=>m.totals.storageChargeKwh)):na(),storageDischargeKwh:has('STORAGE')?cell(sum(months,m=>m.totals.storageDischargeKwh)):na(),confidenceRatio:confidence?.confidenceRatio??pending(),projectIrr:combined?.metrics.projectIrr??missing(),equityIrr:combined?.metrics.equityIrr??missing(),projectNpv:combined?.metrics.projectNpv??missing(),projectDynamicPayback:combined?.metrics.projectDynamicPayback??missing()},
  comparisons:{pvIndependentConsumptionRatio:!renewable?na():baseline?ratio(pvLocal(baseline),sum(baseline.projection.years[0]?.months,m=>m.generationKwh[renewable])):missing(),pvIndependentConfidenceRatio:confidence?.pvIndependentConfidenceRatio??pending(),...(confidence?.windIndependentConfidenceRatio?{windIndependentConfidenceRatio:confidence.windIndependentConfidenceRatio}:{})}};
}

/** Display-only daily effective energy and power from saved statistics and the project's daily TOU cells. */
export function effectiveBandEnergy(row:BandEnergyMonth,band:number,scale:'HOURLY'|'DAILY'|'MONTHLY',effectiveDays:string|null|undefined,dailyHours:readonly(string|null)[]|undefined):string|null{
 const energy=row.energyKwh[band];if(energy==null||scale==='MONTHLY')return energy??null;
 if(effectiveDays==null||Exact.of(effectiveDays).compare('0')<=0)return null;
 const daily=Exact.of(energy).div(effectiveDays);if(scale==='DAILY')return daily.text();
 const hours=dailyHours?.[band];if(hours==null)return null;if(Exact.of(hours).compare('0')===0)return daily.compare('0')===0?'0':null;return daily.div(hours).text();
}

/** Internal display facts bound to one qualified Run, never a catalog reread. */
export interface CouplingRunPrices{
 physicalIdentity:{runId:string;inputSha256:string};sourceIdentity:string;timestamps:readonly string[];
 prices:readonly(string|import('./couplingTypes').Rational|null)[];
}
export function couplingRunPrices(result:CoupledResult,request:import('./couplingTypes').CoupledRequest):CouplingRunPrices|null{
 if(result.requestId!==request.requestId||!request.valuation||request.timestamps.length!==8760||request.valuation.priceCnyPerKwh.length!==8760||result.timestamps.some((t,i)=>t!==request.timestamps[i]))return null;
 return {physicalIdentity:{runId:result.runId,inputSha256:result.inputSha256},sourceIdentity:request.valuation.sourceIdentity,timestamps:[...request.timestamps],prices:request.valuation.priceCnyPerKwh.map(v=>v&&typeof v==='object'?{...v}:v)};
}
export function couplingRunPriceChart(value:CouplingRunPrices|null|undefined,sources:readonly(import('./couplingAdapters').CouplingValuationSnapshot|null)[]){
 if(!value)return null;
 const source=sources.find(v=>v?.sourceIdentity===value.sourceIdentity),kind=(source?.source as {kind?:string}|undefined)?.kind;
 const label=kind==='PROJECT_USER_SPOT'?'用户导入电价':source?.kind==='SPOT'?'实时电价':source?.kind==='TARIFF'?(kind==='RESIDENTIAL_NORMAL_NO_TOU'?'居民电价':'分时电价'):'测算电价';
 return {timestamps:value.timestamps,prices:value.prices.map(v=>v===null?null:typeof v==='string'?v:Exact.ratio(v).text()),label};
}
