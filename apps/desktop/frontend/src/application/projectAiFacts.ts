import {billCellOrigin} from './couplingProjection';
import {analysisBandLabels,analysisStatistics,type AnalysisMeasure} from './couplingAnalysisProjection';
import {financialSummary} from './financialSummary';
import {cooperationNames,financingSummary,periodStatement} from './financialOperatingReport';
import {economicDisplay,economicGet,economicUnit} from './modelEconomicDefaults';
import {annualSettlementFields} from './couplingAnnualSettlement';
import {Exact} from './economicDecimal';
import {billTouLabels,billTouPeriods,billTouTiers} from './couplingBillPeriods';
import type {CoupledResult,CouplingParameterField,EnergyBillInput,ModelCode} from './couplingTypes';
import type {EconomicField,EconomicProfile} from './modelEconomicDefaults';
import type {FinancialResult} from './financialTypes';
import {projectAiNumber,projectAiOwnerRatioKey,type ProjectAiFact} from './projectAi';

export function projectAiBillFacts(bill:EnergyBillInput):ProjectAiFact[]{
 const bands=['尖','峰','平','谷','深谷'];
 return bill.months.flatMap(row=>{
  const facts:ProjectAiFact[]=[];
  const add=(label:string,value:string|null|undefined,unit:string,source?:string|null)=>{
   if(value==null)return;
   const display=projectAiNumber(value,unit==='元/kWh'?4:2);
   const origin=source==='USER'?'用户数据':source==='MEASURED'?'实测负荷汇总':source==='SIMULATED'?'模拟数据':source==='PLATFORM'?'平台数据':'';
   if(display!=='需核对'&&display!=='未填写')facts.push({page:'BASICS',label,value:[display+' '+unit,origin].filter(Boolean).join(' · '),period:row.month});
  };
  add('票面总电量',row.reportedTotalKwh,'kWh','USER');
  add('月用电量',row.totalKwh,'kWh',billCellOrigin(row,'totalKwh'));
  add('代理购电单价',row.agencyPurchasePriceCnyPerKwh,'元/kWh',billCellOrigin(row,'agencyPurchasePriceCnyPerKwh'));
  add('最大需量',row.billing?.maximumDemandKw,'kW');
  bands.forEach((band,i)=>{
   add(band+'段用电量',row.bandKwh[i],'kWh',billCellOrigin(row,'bandKwh',i));
   add(band+'段单价',row.bandPrices[i],'元/kWh',billCellOrigin(row,'bandPrices',i));
  });
  if(bill.touPlan){
   const periods=billTouPeriods(bill.touPlan,row.month);
   const clock=(minutes:number)=>String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
   for(const [i,tier] of billTouTiers.entries()){
    const intervals=periods.filter(p=>p.tierCode===tier).map(p=>clock(p.startMinute)+'–'+clock(p.endMinute));
    const source=Object.keys(bill.touPlan.overrides[row.month]??{}).length?'含项目手动调整':bill.touPlan.source?'平台时段':'';
    if(intervals.length)facts.push({page:'BASICS',label:billTouLabels[i]+'段时段',value:[intervals.join('、'),source].filter(Boolean).join(' · '),period:row.month});
   }
  }
  return facts;
 });
}

export function projectAiParameterFacts(model:ModelCode,fields:readonly CouplingParameterField[],values:Record<string,unknown>):ProjectAiFact[]{
 return fields.flatMap(field=>{
  const value=values[field.key];
  if(value==null || value==='' || field.key==='capacityTier')return [];
  const unit=field.kind==='ratio'?'%':field.unit;
  const shown=field.kind==='enum'?field.options?.find(x=>x.value===value)?.label:
   field.kind==='bool'?typeof value==='boolean'?(value?'是':'否'):undefined:
   typeof value==='string'||typeof value==='number'?field.kind==='text'?String(value):economicDisplay(value,field.kind==='ratio'):undefined;
  return shown && shown!=='-' ? [{page:'ASSUMPTIONS',label:field.label,value:[shown,unit].filter(Boolean).join(' '),model,parameterKey:field.key}] : [];
 });
}

export function projectAiEconomicFacts(model:ModelCode,fields:readonly EconomicField[],profile:EconomicProfile):ProjectAiFact[]{
 return fields.flatMap(field=>{
  const parameterKey=field.group+'.'+field.key;
  const value=economicGet(profile,parameterKey);
  if(parameterKey===projectAiOwnerRatioKey){
   if(model!=='PV'&&model!=='WIND'&&model!=='STORAGE')return [];
   const activeFields=annualSettlementFields(model,profile);
   const mode=economicGet(profile,model==='STORAGE'?'income.storageCooperationMode':'income.settlementMode');
   const modeName=typeof mode==='string'&&Object.hasOwn(cooperationNames,mode)?cooperationNames[mode]:undefined;
   let shown='合作方式未设置';
   if(activeFields.some(item=>item.key===field.key)){
    shown=value==null||value===''?'未填写':economicDisplay(value,true)+'%';
   }else if(modeName){
    const fixed=activeFields.find(item=>item.key==='fixedPriceCnyPerKwh');
    const price=fixed?economicDisplay(economicGet(profile,'income.'+fixed.key)):'';
    shown=[modeName,price&&fixed?price+' '+fixed.unit:'','EMC 比例不适用'].filter(Boolean).join(' · ');
   }
   return [{page:'ASSUMPTIONS',label:field.label,value:shown,model,parameterKey}];
  }
  if(value==null||value===''||field.kind==='enum')return [];
  const shown=field.kind==='bool'?typeof value==='boolean'?(value?'是':'否'):undefined:economicDisplay(value,field.kind==='ratio');
  const unit=economicUnit(field,model);
  return shown&&shown!=='-' ? [{page:'ASSUMPTIONS',label:field.label,value:[shown,unit].filter(Boolean).join(' '),model,parameterKey}] : [];
 });
}

export function projectAiAnalysisFacts(actual:CoupledResult,models:readonly ModelCode[],independent=false):ProjectAiFact[]{
 const facts:ProjectAiFact[]=[];
 const scope=independent?'INDEPENDENT' as const:undefined;
 const first=actual.projection.years.find(row=>row.year===1);
 if(!independent && first){
  for(const [key,label,unit] of [['gridImportKwh','购电量','kWh'],['gridExportKwh','上网电量','kWh'],['dumpedKwh','弃电量','kWh'],
   ['unservedBaseKwh','未满足用电量','kWh'],['dieselFuelLiters','柴油耗油量','L']] as const){
   const push=(label:string,value:string,period?:string)=>facts.push({page:'ANALYSIS',label,value:projectAiNumber(value)+' '+unit,...(period?{period}:{})});
   for(const year of actual.projection.years){
    const values=year.months.map(row=>row.totals[key]);
    if(values.length===12&&values.every(v=>v!=null)){
     const total=values.reduce((sum,v)=>sum.add(Exact.ratio(v)),Exact.of('0')).text();
     push(label,total,'Y'+year.year);
     if(year.year===1)push('首年'+label,total);
    }
   }
   for(const month of first.months){const value=month.totals[key];if(value!=null)push(label,Exact.ratio(value).text(),month.month);}
  }
 }
 for(const model of models){
  if(!actual.models.some(m=>m.modelCode===model))continue;
  const {months,years}=analysisStatistics(actual,model);
  const modelPrefix=model==='STORAGE'?'储能':model==='CHARGING'?'充电桩':'';
  const add=(label:string,value:string|null,period?:string,unit='kWh')=>{
   if(value!==null)facts.push({page:'ANALYSIS',model,label,value:projectAiNumber(value)+(unit==='%'?'%':' '+unit),...(period?{period}:{}),...(scope?{scope}:{})});
  };
  const measure=(m:AnalysisMeasure,period:string)=>{
   add(modelPrefix+m.label,m.total,period);
   const bands=analysisBandLabels(actual.projection.firstYearStatistics?.classification.mode);
   m.bands.forEach((value,i)=>add(bands[i]!.label+'档'+(m.bandLabel??modelPrefix+m.label),value,period));
   for(const source of m.sources??[])add(source.label,source.value,period);
  };
  for(const row of months){
   for(const m of row.measures)measure(m,row.month);
   if(row.metric?.value!=null){
    const consumption=row.metric.kind==='CONSUMPTION';
    add(consumption?'消纳率':'充放次数',consumption?Exact.of(row.metric.value).mul('100').text():row.metric.value,row.month,consumption?'%':'次');
   }
  }
  for(const row of years) for(const m of row.measures){
   measure(m,'Y'+row.year);
   if(row.year===1)add('首年'+modelPrefix+m.label,m.total);
  }
 }
 return facts;
}

export function projectAiFinanceFacts(finance:FinancialResult,model?:ModelCode,independent=false):ProjectAiFact[]{
 const facts:ProjectAiFact[]=[];
 for(const [basis,views] of [['INVESTOR',finance.views],['MARKET',finance.cashViews??[]]] as const){
  const view=views.find(v=>v.scopeCode===(model??'COMBINED'));
  if(!view)continue;
  const add=(label:string,value:string,period?:string)=>{
   if(value&&value!=='-'&&value!=='待补'&&value!=='待计算')facts.push({page:'FINANCE',label,value,basis,...(period?{period}:{}),...(model?{model}:{}),...(independent?{scope:'INDEPENDENT'}:{})});
  };
  const accounts=finance.operatingAccounts??[],scope=model??'COMBINED';
  for(const item of [...financialSummary(view,finance.evaluation,null,false,basis==='MARKET'),...financingSummary(accounts,scope)])
   add(item.label,[item.value,item.unit].filter(Boolean).join(' '));
  for(const table of view.tables) for(const row of table.rows) row.cells.forEach((cell,i)=>{
   if(cell.status!=='COMPLETE'||cell.value===null)return;
   const value=row.unit==='%'?Exact.of(cell.value).mul('100').text():cell.value;
   add(row.label,[projectAiNumber(value),row.unit].filter(Boolean).join(' '),'Y'+i);
  });
  if(accounts.some(a=>scope==='COMBINED'||a.scopeCode===scope)){
   const monthly=periodStatement(accounts,scope,false,finance.evaluation.operatingYears);
   const annual=periodStatement(accounts,scope,true,finance.evaluation.operatingYears);
   const months=accounts.find(a=>(scope==='COMBINED'||a.scopeCode===scope)&&a.firstYearMonths?.length===12)?.firstYearMonths??[];
   const sections=[['INCOME','收入合计'],['EXPENSE','支出合计'],['POTENTIAL','潜在收入合计'],['OWNER','业主收益']] as const;
   for(const [code,label] of sections){
    const first=monthly.totals[code]?.at(-1),total=annual.totals[code]?.at(-1);
    if(first!=null&&monthly.rows.some(r=>r.kind===code))add('首年'+label,projectAiNumber(first)+' 元');
    if(total!=null&&annual.rows.some(r=>r.kind===code))add('运营期'+label,projectAiNumber(total)+' 元');
    if(monthly.monthlyAvailable&&monthly.rows.some(r=>r.kind===code))for(const {month} of months){
     const amount=monthly.totals[code]?.[Number(month.slice(5))-1];
     if(amount!=null)add(label,projectAiNumber(amount)+' 元',month);
    }
    if(annual.rows.some(r=>r.kind===code))for(let year=1;year<=finance.evaluation.operatingYears;year++){
     const amount=annual.totals[code]?.[year-1];
     if(amount!=null)add(label,projectAiNumber(amount)+' 元','Y'+year);
    }
   }
  }
 }
 return facts;
}
