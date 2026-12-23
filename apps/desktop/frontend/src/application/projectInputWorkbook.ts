import * as XLSX from 'xlsx';
import { WEATHER_EXPORT_FIELDS } from './weatherResourceWorkflow';
import { billTouLabels } from './couplingBillPeriods';
import { addWorkbookPresentation, type CellStyles, type ChartMonth } from './projectInputWorkbookPresentation';

type Value = string | number | null;
export type WorkbookLoadOrigin = '实测' | '导入（来源待核对）' | '模拟' | '补齐' | '含模拟' | '缺测';
export interface ProjectInputWorkbookData {
 intervals?:readonly import('./loadIntervalConversion').IntervalEvidence[];
 identity: { name:string; region:string; snapshot:string; timescale:string; scope:string; simulationNote?:string;
  meterNumber?:string; transformerKva?:string|null; transformerEstimated?:boolean; capacityWording?:import('./gridCapacity').GridCapacityWording; billing?:string };
 bill: readonly {month:string; meter:string; note:string; band:string; energyKwh:string|null; rate:string|null;
  energyOrigin:string;rateOrigin:string; verifiedCharge?:string|null}[];
 tou?: readonly {month:string;hour:number;bands:string;detail:string;origin:string}[];
 load: readonly {time:string; kw:string|null; origin:WorkbookLoadOrigin}[];
 monthlyReferences?: Readonly<Record<string,{method:'CAPACITY'|'DEMAND'|null;value:string|null}>>;
 originalBillingReferences?: readonly {month:string;method:'CAPACITY'|'DEMAND'|null;capacityKva:string|null;maxDemandKw:string|null}[];
 hourlyPrice?: {source:string; rows:readonly {time:string;rate:string|null}[]};
 weather?: {source:string; columns:readonly {name:string;unit:string}[];
  rows:readonly {time:string;values:readonly (string|null)[]}[]};
}
const hours=Array.from({length:24},(_,hour)=>hour+'时');
const monthLabels=Array.from({length:12},(_,index)=>String(index+1)+'月');
const energyBands=['合计',...billTouLabels];
const priceBands=[...billTouLabels,'代理购电'];
const number=(value:string|null|undefined):number|null=>{
 if(value==null)return null;
 if(!/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/iu.test(value)||!Number.isFinite(Number(value)))throw Error('导出数据含无效数值。');
 return Number(value);
};
function validateTime(time:string){
 if(!/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):00:00$/u.test(time))throw Error('导出的负荷时标不是明确的整小时。');
 const date=new Date(time+'Z');
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,19)!==time)throw Error('导出的负荷时标日期无效。');
}
function daySerial(day:string){
 return Date.parse(day+'T00:00:00Z')/86400000+25569;
}
function add(book:XLSX.WorkBook,name:string,rows:Value[][],widths:number[]){
 const sheet=XLSX.utils.aoa_to_sheet(rows);
 sheet['!cols']=widths.map(wch=>({wch}));
 XLSX.utils.book_append_sheet(book,sheet,name);
 return sheet;
}
function styleRow(styles:CellStyles,row:number,column:number,count:number,style:CellStyles[string]){
 for(let i=column;i<column+count;i++)styles[XLSX.utils.encode_cell({r:row,c:i})]=style;
}
const originStyle=(origin:string)=>origin.includes('模拟')||origin==='补齐'?'simulated':origin==='平台参考'?'platform':'number';
const touColors:Readonly<Record<string,CellStyles[string]>>={'尖':'sharp','峰':'peak','平':'flat','谷':'valley','深谷':'deep'};

export function renderProjectInputWorkbook(data:ProjectInputWorkbookData):Uint8Array {
 const names=['基础信息','电量与电价','全年负荷','月度曲线与热力图'];
 const book=XLSX.utils.book_new(),styles=names.map(()=>({} as CellStyles));
 const [basicsStyle,billStyle,loadStyle,monthlyStyle]=styles as [CellStyles,CellStyles,CellStyles,CellStyles];
 const {identity,weather,hourlyPrice}=data;
 if(data.load.length!==8760)throw Error('全年负荷须使用项目标准 8,760 小时时轴。');
 const months=new Map<string,Map<string,(number|null)[]>>();
 const origins=new Map<string,number>();
 const loadRows:Value[][]=[['日期','时间','负荷（kW）']];
 styleRow(loadStyle,0,0,3,'heading');
 let prior='';
 for(const [i,row] of data.load.entries()){
  validateTime(row.time);
  if(row.time<=prior)throw Error('负荷时间存在倒序或重复。');
  const day=row.time.slice(0,10),hour=Number(row.time.slice(11,13)),month=day.slice(0,7),kw=number(row.kw);
  if(prior){
   const next=new Date(Date.parse(prior+'Z')+3600000).toISOString().slice(0,19).replace(/-02-29T/u,'-03-01T');
   if(next!==row.time)throw Error('负荷时轴不是连续的 8,760 个业务小时。');
  }
  if((kw===null)!==(row.origin==='缺测'))throw Error('负荷数值与缺测标记不一致。');
  prior=row.time;
  const days=months.get(month)??new Map<string,(number|null)[]>();
  const values=days.get(day)??Array<number|null>(24).fill(null);
  values[hour]=kw;days.set(day,values);months.set(month,days);
  origins.set(row.origin,(origins.get(row.origin)??0)+1);
  loadRows.push([daySerial(day),hour/24,kw]);
  styleRow(loadStyle,i+1,0,1,'date');
  styleRow(loadStyle,i+1,1,1,'time');
  styleRow(loadStyle,i+1,2,1,originStyle(row.origin));
 }
 if(months.size!==12||data.load[0]?.time.slice(8)!=='01T00:00:00')throw Error('全年负荷须从业务月起点对齐。');
 const monthKeys=[...months.keys()].sort((a,b)=>a.slice(5).localeCompare(b.slice(5)));
 const tou=new Map(data.tou?.map(cell=>[cell.month+':'+cell.hour,cell.bands]));
 const basics:Value[][]=[
  ['项目基础信息'],['项目名称',identity.name],['项目地点',identity.region||'未填写'],['计量点',identity.scope],
  ['计量点编号',identity.meterNumber??'未设置'],[`${identity.capacityWording?.size??'变压器容量'}（${identity.capacityWording?.unit??'kVA'}）`,number(identity.transformerKva),identity.transformerEstimated?'含系统估算':null],
  ['计费方式',identity.billing??'未填写'],['负荷起止',data.load[0]!.time.slice(0,16).replace('T',' ')+' 至 '+prior.slice(0,16).replace('T',' ')],
  ['负荷小时来源',[...origins].map(([key,value])=>key+' '+value+' 小时').join(' / ')],
  ['负荷颜色','浅灰为模拟或补齐。空白为缺测。'],['数据范围',[identity.snapshot,identity.timescale,identity.simulationNote].filter(Boolean).join(' · ')],
  ['分时时段（0–23 时）'],['账期',...hours],
  ...monthKeys.map((month,i)=>{
   const cells=hours.map((_,hour)=>tou.get(month+':'+hour)??null);
   cells.forEach((label,h)=>{if(label)styleRow(basicsStyle,13+i,h+1,1,touColors[label]??'label');});
   return [month,...cells];
  }),
  ['说明','分时时段或电价不一致时，请查看各计量点工作簿。'],
 ];
 for(const i of [0,11])styleRow(basicsStyle,i,0,1,'title');
 styleRow(basicsStyle,12,0,25,'heading');
 for(let i=1;i<11;i++)styleRow(basicsStyle,i,0,1,'label');
 if(data.originalBillingReferences?.length){
  const row=basics.length+1;
  basics.push([],['原账单计费资料'],['账期','计费方式','账单计费容量（kVA）','原账单最大需量（kW）'],...data.originalBillingReferences.map(r=>[r.month,r.method==='CAPACITY'?'容量计费':r.method==='DEMAND'?'需量计费':null,number(r.capacityKva),number(r.maxDemandKw)]));
  styleRow(basicsStyle,row,0,1,'title');styleRow(basicsStyle,row+1,0,4,'heading');
 }
 if(weather?.rows.length){
  const row=basics.length+1;
  basics.push([],['风光资源',weather.source],['业务时间',...weather.columns.map(c=>c.name+'（'+c.unit+'）')]);
  styleRow(basicsStyle,row,0,1,'title');
  styleRow(basicsStyle,row+1,0,weather.columns.length+1,'heading');
  for(const item of weather.rows){
   validateTime(item.time);
   if(item.values.length!==weather.columns.length)throw Error('风光资源值与字段数不符。');
   basics.push([item.time,...item.values.map(number)]);
  }
 }
 if(hourlyPrice?.rows.length){
  const row=basics.length+1;
  basics.push([],['逐时测算电价',hourlyPrice.source],['业务时间','电价（元/kWh）']);
  styleRow(basicsStyle,row,0,1,'title');
  styleRow(basicsStyle,row+1,0,2,'heading');
  for(const item of hourlyPrice.rows){validateTime(item.time);basics.push([item.time,number(item.rate)]);}
 }
 const basicsSheet=add(book,names[0]!,basics,[28,...hours.map(()=>8)]);
 for(const row of [2,3,5,7,8,9,10,26]) (basicsSheet['!merges']??=[]).push(XLSX.utils.decode_range('B'+row+':I'+row));
 (basicsSheet['!merges']??=[]).push(XLSX.utils.decode_range('B11:Y11'));
 for(const row of [0,11]) (basicsSheet['!merges']??=[]).push({s:{r:row,c:0},e:{r:row,c:24}});
 const billByBand=new Map(data.bill.map(row=>[row.month+':'+row.band,row]));
 const billRows:Value[][]=[['月度电量与电价'],['颜色','浅灰为模拟，浅蓝为平台参考，白底为用户资料。空白为缺失、未适用或各计量点不一致。'],[]];
 styleRow(billStyle,0,0,13,'title');
 for(const [field,labels,section] of [['energyKwh',energyBands,'用电量（kWh）'],['rate',priceBands,'电价（元/kWh）']] as const){
  styleRow(billStyle,billRows.length,0,13,'heading');
  billRows.push([section,...monthLabels]);
  for(const label of labels){
   const index=billRows.length;
   styleRow(billStyle,index,0,1,'label');
   billRows.push([label==='合计'?'总用电量':label==='代理购电'?'代理购电价':label,...monthKeys.map((month,i)=>{
    const entry=billByBand.get(month+':'+label);
    if(entry?.[field]==null)return null;
    const style=originStyle(field==='rate'?entry.rateOrigin:entry.energyOrigin);
    styleRow(billStyle,index,i+1,1,field==='rate'?style==='platform'?'platformRate':style==='simulated'?'simulatedRate':'rate':style);
    return number(entry[field]);
   })]);
  }
  billRows.push([]);
 }
 const billSheet=add(book,names[1]!,billRows,[25,...monthLabels.map(()=>14)]);
 billSheet['!merges']=[XLSX.utils.decode_range('A1:M1'),XLSX.utils.decode_range('B2:M2')];
 const loadSheet=add(book,names[2]!,loadRows,[17,13,20]);
 loadSheet['!autofilter']={ref:'A1:C8761'};
 const charts=addMonthlySheet(book,names[3]!,monthlyStyle,months,{
  title:'月度负荷曲线群与热力图',note:'每天一条曲线。热力表按变压器安全值、最大需量值或月内峰值着色，空白为缺测。',
  metric:'负荷',unit:'kW',heatmap:true,references:data.monthlyReferences,
 });
 if(data.intervals?.length){
  const samples:Value[][]=[['业务时刻','原值','单位','间隔（分钟）','文件','工作表','行号','该小时已观测电量（kWh）','覆盖率（%）','完整小时电量（kWh）','已观测最大区间平均功率（kW）']];
  for(const row of data.intervals)samples.push([row.timestamp,row.value===null?null:number(row.value.replaceAll(',','')),row.unit,row.minutes,row.file,row.sheet,row.row,
   number(row.observedKwh),row.coveragePercent,number(row.completeKwh),number(row.peakKw)]);
  add(book,'原始采样',samples,[25,15,10,15,35,22,10,30,16,28,36]);
  styles.push({});
 }
 return addWorkbookPresentation(new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx',compression:true})),styles,[{sheet:3,name:names[3]!,months:charts}],hours,2);
}
type MonthValues=Map<string,Map<string,(number|null)[]>>;

function addMonthlySheet(book:XLSX.WorkBook,name:string,styles:CellStyles,months:MonthValues,options:{
 title:string;note:string;metric:string;unit:string;heatmap?:boolean|undefined;references?:ProjectInputWorkbookData['monthlyReferences'];
}):ChartMonth[]{
 const rows:Value[][]=[[options.title],[options.note],[]];
 const dataColumn=14, indent=Array<Value>(dataColumn).fill(null);
 const charts:ChartMonth[]=[];
 for(const [month,days] of months){
  const start=rows.length;
  const rule=options.references?.[month],value=number(rule?.value);
  const reference=rule?.method&&value!==null&&value>0
   ?{value,label:rule.method==='CAPACITY'?'变压器安全值':'最大需量值'}:null;
  const daySeries=[...days].map(([date,values])=>({date,values}));
  const readings=daySeries.flatMap(day=>day.values.flatMap(v=>v===null?[]:[v]));
  const max=reference?.value??Math.max(1,...readings);
  rows.push([month+'｜日'+options.metric+'曲线群（'+options.unit+'）',...indent.slice(1),
   month+'｜'+options.metric+(options.heatmap?'热力图':'逐日小时数据')+'（'+options.unit+'）']);
  styleRow(styles,start,0,1,'title');styleRow(styles,start,dataColumn,1,'title');
  rows.push([...indent,'日期',...hours]);
  styleRow(styles,start+1,dataColumn,25,'heading');
  for(const {date,values} of daySeries){
   styleRow(styles,rows.length,dataColumn,1,'date');
   styleRow(styles,rows.length,dataColumn+1,24,options.heatmap?'heat':'number');
   rows.push([...indent,daySerial(date),...values]);
  }
  const heatEnd=rows.length;
  if(reference){
   styleRow(styles,heatEnd,dataColumn,1,'label');
   styleRow(styles,heatEnd,dataColumn+1,24,'heat');
   rows.push([...indent,reference.label,...hours.map(()=>reference.value)]);
  }
  rows.push([],[]);
  charts.push({start,heatEnd,daySeries,max,reference,min:Math.min(0,...readings),colorScale:options.heatmap===true});
 }
 const sheet=add(book,name,rows,[...Array<number>(13).fill(7),2,options.heatmap?17:15,...hours.map(()=>7)]);
 styleRow(styles,0,0,1,'title');
 sheet['!merges']=[XLSX.utils.decode_range('A1:M1'),XLSX.utils.decode_range('A2:M2'),
  ...charts.flatMap(({start})=>[{s:{r:start,c:0},e:{r:start,c:12}},{s:{r:start,c:14},e:{r:start,c:38}}])];
 return charts;
}

export interface ProjectInputPackageResult {saved:boolean;weatherIncluded:boolean;deductedPoints?:number}
export type ProjectInputExportPoints=0|300;
export type ProjectInputPackageExport=(data:ProjectInputPackageData,current:()=>boolean,maxPoints:ProjectInputExportPoints)=>Promise<ProjectInputPackageResult>;
export interface ProjectInputPackageData {
 meters:readonly ProjectInputWorkbookData[];weather:WeatherInputWorkbookData|null;
}
export interface WeatherInputWorkbookData {
 region:string; longitude:number|null; latitude:number|null; source:string;
 axis:readonly string[]; series:Readonly<Record<string,readonly (string|null)[]>>;
}
export function renderWeatherInputWorkbook(data:WeatherInputWorkbookData):Uint8Array{
 if(data.axis.length!==8760)throw Error('风光资源须使用 8,760 小时的业务时轴。');
 const book=XLSX.utils.book_new();
 const styles=Array.from({length:7},()=>({} as CellStyles));
 const plots: {sheet:number;name:string;months:ChartMonth[]}[]=[];
 styleRow(styles[0]!,0,0,2,'heading');
 for(let row=1;row<7;row++)styleRow(styles[0]!,row,0,1,'label');
 add(book,'资源信息',[
  ['风光资源','项目采用资料'],['地区',data.region],['经度',data.longitude],['纬度',data.latitude],
  ['数据来源',data.source],['风速口径','10 米高度'],['湿度口径','相对湿度'],
 ],[19,70]);
 const hourly:Value[][]=[['日期','时间',...WEATHER_EXPORT_FIELDS.map(([,name,unit])=>name+'（'+unit+'）')]];
 const grouped=WEATHER_EXPORT_FIELDS.map(()=>new Map() as MonthValues);
 styleRow(styles[1]!,0,0,7,'heading');
 for(const [i,time] of data.axis.entries()){
  validateTime(time);
  if(i>0){
   const prior=data.axis[i-1]!;
   const next=new Date(Date.parse(prior+'Z')+3600000).toISOString().slice(0,19).replace(/-02-29T/u,'-03-01T');
   if(next!==time)throw Error('风光资源时轴有缺口、倒序或重复。');
  }
  const day=time.slice(0,10),month=day.slice(0,7),hour=Number(time.slice(11,13));
  const values=WEATHER_EXPORT_FIELDS.map(([key],j)=>{
   const value=number(data.series[key]?.[i]),months=grouped[j]!;
   if(!months.has(month))months.set(month,new Map());
   const days=months.get(month)!;
   if(!days.has(day))days.set(day,Array<number|null>(24).fill(null));
   days.get(day)![hour]=value;
   return value;
  });
  hourly.push([daySerial(day),hour/24,...values]);
  styleRow(styles[1]!,i+1,0,1,'date');styleRow(styles[1]!,i+1,1,1,'time');styleRow(styles[1]!,i+1,2,5,'number');
 }
 if(grouped[0]!.size!==12||data.axis[0]?.slice(8)!=='01T00:00:00')throw Error('风光资源须从业务月起点对齐。');
 add(book,'全年风光资源',hourly,[16,12,19,19,18,16,16])['!autofilter']={ref:'A1:G8761'};
 WEATHER_EXPORT_FIELDS.forEach(([,name,unit],i)=>{
  const months=addMonthlySheet(book,name,styles[i+2]!,grouped[i]!,{
   title:'月度'+name+'曲线群与逐时数据',note:'每天一条曲线，右侧为逐日 24 小时数值。空白为缺测。',metric:name,unit,
  });
  plots.push({sheet:i+2,name,months});
 });
 return addWorkbookPresentation(new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx',compression:true})),styles,plots,hours,1);
}

export async function renderProjectInputPackage(data:ProjectInputPackageData):Promise<Uint8Array>{
 const {default:JSZip}=await import('jszip');
 const zip=new JSZip();
 for(const [i,meter] of data.meters.entries()){
  const label=meter.identity.scope.replace(/[<>:"/\\|?*\u0000-\u001f]/gu,'-').slice(0,32).trim().replace(/[ .]+$/u,'');
  zip.file(String(i+1).padStart(2,'0')+'-'+(label||'计量点')+'.xlsx',renderProjectInputWorkbook(meter));
 }
 if(data.weather)zip.file('风光资源数据.xlsx',renderWeatherInputWorkbook(data.weather));
 return zip.generateAsync({type:'uint8array'});
}
