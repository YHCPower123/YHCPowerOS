import {Exact} from './economicDecimal';
import type {CoupledResult,CoupledProjectionMonth,ModelCode,Rational} from './couplingTypes';
export const analysisBands=[{key:'SHARP_PEAK',label:'尖',color:'#e8aa6f'},{key:'PEAK',label:'峰',color:'#e2cb68'},{key:'FLAT',label:'平',color:'#7db79a'},{key:'VALLEY',label:'谷',color:'#7caed2'},{key:'DEEP_VALLEY',label:'深谷',color:'#a393cb'}] as const;
export function analysisBandLabels(mode:string|undefined){return mode==='SPOT'?analysisBands.map((band,i)=>({...band,label:['最高价','高价','中间价','低价','最低价'][i]!})):analysisBands;}
export const analysisChargeSources=[{key:'PV',label:'充光伏电量',color:'#c97e37'},{key:'WIND',label:'充风电电量',color:'#428b99'}] as const;
export interface AnalysisChargeSource{key:'PV'|'WIND';label:string;color:string;value:string|null}
export interface AnalysisMeasure{key:string;label:string;total:string|null;bands:(string|null)[];bandLabel?:string;sources?:AnalysisChargeSource[]}
export interface AnalysisMonth{month:string;measures:AnalysisMeasure[];metric?:{kind:'CONSUMPTION'|'CYCLES';value:string|null}}
export interface AnalysisYear{year:number;measures:AnalysisMeasure[]}
export interface AnalysisStatistics{model:ModelCode;months:AnalysisMonth[];years:AnalysisYear[]}
export interface AnalysisLine{key:string;label:string;color:string;values:readonly(string|null)[]}
export interface AnalysisTimeline{timestamps:readonly string[];lines:AnalysisLine[]}
export interface AnalysisPeriod{scale:'MONTH'|'WEEK'|'DAY';anchor:string}
type Bucket=Pick<CoupledProjectionMonth,'totals'|'generationKwh'|'flows'>;
type StatisticsInput=Pick<CoupledResult,'projection'>&{models:readonly Pick<CoupledResult['models'][number],'modelCode'>[]};
const cache=new WeakMap<StatisticsInput,Map<ModelCode,AnalysisStatistics>>(),timelineCache=new WeakMap<CoupledResult,Map<string,AnalysisTimeline>>();
const zero=()=>Exact.of('0');
function q(value:Rational|undefined):Exact|null{try{return value?Exact.ratio(value):null;}catch{return null;}}
function sum(values:readonly(Exact|null)[]):Exact|null{if(!values.length||values.some(v=>v===null))return null;return values.reduce<Exact>((a,v)=>a.add(v!),zero());}
function decimal(value:unknown):Exact|null{try{return typeof value==='string'?Exact.of(value):null;}catch{return null;}}
function flow(bucket:Bucket,source:ModelCode|'GRID'|null,sinks:readonly string[]):Exact|null{
 if(!Array.isArray(bucket.flows))return null;
 const rows=bucket.flows.filter(f=>(source===null||f.source===source)&&sinks.includes(f.sink));
 return rows.length?sum(rows.map(f=>q(f.energyKwhExact))):zero();
}
function quantities(model:ModelCode):{key:string;label:string;read:(b:Bucket)=>Exact|null}[]{
 if(model==='STORAGE')return [{key:'charge',label:'充电量',read:b=>q(b.totals.storageChargeKwh)},{key:'discharge',label:'放电量',read:b=>q(b.totals.storageDischargeKwh)}];
 if(model==='CHARGING')return [{key:'charging',label:'充电量（对车交付）',read:b=>q(b.totals.chargingDeliveredKwh)},{key:'loss',label:'损耗电量',read:b=>{const incoming=flow(b,null,['CHARGING']),out=q(b.totals.chargingDeliveredKwh);return incoming&&out?incoming.sub(out):null;}}];
 return [{key:'generation',label:'发电量',read:b=>q(b.generationKwh[model])},{key:'consumption',label:'消纳电量',read:b=>flow(b,model,['BASE_LOAD','CHARGING','STORAGE'])}];
}
/** Display projections only: read saved statistics, never rerun dispatch or annual projection. */
export function analysisStatistics(result:StatisticsInput,model:ModelCode):AnalysisStatistics{
 let entries=cache.get(result);if(!entries){entries=new Map();cache.set(result,entries);}const prior=entries.get(model);if(prior)return prior;
 const definitions=quantities(model),years=result.projection.years,first=years.find(y=>y.year===1),firstStats=result.projection.firstYearStatistics?.months;
 const chargeSources=analysisChargeSources.filter(source=>result.models.some(m=>m.modelCode===source.key));
 const measure=(month:CoupledProjectionMonth,definition:ReturnType<typeof quantities>[number],year:number):AnalysisMeasure=>{
  const bands=month.bands??(year===1?firstStats?.find(m=>m.month===month.month)?.bands:undefined);
  const unclassified=bands?.some(b=>['RESIDENTIAL','UNCLASSIFIED'].includes(b.band)&&q(b.hoursExact)?.compare('0')!==0);
  const charging=model==='STORAGE'&&definition.key==='charge';
  return {key:definition.key,label:definition.label,total:definition.read(month)?.text()??null,bands:analysisBands.map(({key})=>{
   if(!bands||unclassified)return null;const rows=bands.filter(b=>b.band===key);return (rows.length?sum(rows.map(b=>charging?flow(b,'GRID',['STORAGE']):definition.read(b))):zero())?.text()??null;
  }),...(charging?{bandLabel:'市电充电量',sources:chargeSources.map(source=>({...source,value:flow(month,source.key,['STORAGE'])?.text()??null}))}:{})};
 };
 const monthlyMetric=(month:CoupledProjectionMonth):AnalysisMonth['metric']=>{
  if(model==='PV'||model==='WIND'){const generation=q(month.generationKwh[model]),consumption=flow(month,model,['BASE_LOAD','CHARGING','STORAGE']);return {kind:'CONSUMPTION',value:generation&&generation.compare('0')>0&&consumption?consumption.div(generation).text():null};}
  if(model==='STORAGE'){const bands=month.bands??firstStats?.find(m=>m.month===month.month)?.bands;return {kind:'CYCLES',value:bands?sum(bands.map(b=>q(b.storageCyclesExact)))?.text()??null:null};}
  return undefined;
 };
 const value:AnalysisStatistics={model,months:(first?.months??[]).map(m=>{const metric=monthlyMetric(m);return {month:m.month,measures:definitions.map(d=>measure(m,d,1)),...(metric?{metric}:{})};}),years:years.map(y=>({year:y.year,measures:definitions.map(d=>{
  const rows=y.months.map(m=>measure(m,d,y.year)),charging=model==='STORAGE'&&d.key==='charge';return {key:d.key,label:d.label,total:sum(rows.map(m=>decimal(m.total)))?.text()??null,bands:analysisBands.map((_,b)=>sum(rows.map(m=>decimal(m.bands[b])))?.text()??null),...(charging?{bandLabel:'市电充电量',sources:chargeSources.map(source=>({...source,value:sum(rows.map(m=>decimal(m.sources?.find(s=>s.key===source.key)?.value)))?.text()??null}))}:{})};
 })}))};
 entries.set(model,value);return value;
}
/** Same-run display facts only. A model focus shares project references and never reads an independent baseline. */
export function analysisTimeline(result:CoupledResult,models:readonly ModelCode[],focus?:ModelCode):AnalysisTimeline{
 if(focus&&!models.includes(focus))throw new Error('Timeline model is not selected');
 let entries=timelineCache.get(result);if(!entries){entries=new Map();timelineCache.set(result,entries);}const key=`${models.join('|')}:${focus??'COUPLED'}`,prior=entries.get(key);if(prior)return prior;
 const reference=focus?analysisTimeline(result,models):undefined,scope=focus?[focus]:models;
 const charging=models.includes('CHARGING')?result.models.find(m=>m.modelCode==='CHARGING')?.actual.inputKwh:undefined;
 const original=reference?.lines.find(l=>l.key==='original')?.values??(charging?result.timestamps.map((_,i)=>{const base=decimal(result.hourly.baseLoadKwh[i]),ch=decimal(charging[i]);return base&&ch?base.add(ch).text():null;}):result.hourly.baseLoadKwh);
 const lines:AnalysisLine[]=[{key:'original',label:'原始负荷',color:'#66788b',values:original}];
 const generators=result.models.filter(m=>scope.includes(m.modelCode)&&['PV','WIND','DIESEL'].includes(m.modelCode));
 if(generators.length)lines.push({key:'generation',label:'发电量',color:'#d29432',values:result.timestamps.map((_,i)=>sum(generators.map(m=>decimal(m.actual.outputKwh[i])))?.text()??null)});
 const renewables=generators.filter(m=>m.modelCode==='PV'||m.modelCode==='WIND');
 if(renewables.length){
  const curtailed=result.sourceFlows.filter(f=>renewables.some(m=>m.modelCode===f.source)&&f.sink==='CURTAILMENT');
  lines.push({key:'afterRenewable',label:'消纳后负荷',color:'#299c9f',values:result.timestamps.map((_,i)=>{const base=decimal(original[i]),generation=sum(renewables.map(m=>decimal(m.actual.outputKwh[i]))),waste=curtailed.length?sum(curtailed.map(f=>q(f.energyKwhExact[i]))):zero();return base&&generation&&waste?base.sub(generation).add(waste).text():null;})});
 }
 if(scope.includes('STORAGE'))lines.push({key:'storage',label:'储能充放电（充正／放负）',color:'#8764ba',values:result.timestamps.map((_,i)=>{const c=decimal(result.hourly.storageChargeKwh[i]),d=decimal(result.hourly.storageDischargeKwh[i]);return c&&d?c.sub(d).text():null;})});
 if(focus==='CHARGING'&&charging)lines.push({key:'charging',label:'充电桩用电',color:'#a07845',values:charging});
 const coupled=reference?.lines.find(l=>l.key==='coupled')?.values??result.timestamps.map((_,i)=>{const incoming=decimal(result.hourly.gridImportKwh[i]),outgoing=decimal(result.hourly.gridExportKwh?.[i]);return incoming&&outgoing?incoming.sub(outgoing).text():null;});
 lines.push({key:'coupled',label:'耦合后负荷',color:'#176197',values:coupled});
 const value={timestamps:result.timestamps,lines};entries.set(key,value);return value;
}
