import {pvClassificationAxis} from './pvGenerationClassification';
import {economicSum,Exact} from './economicDecimal';
export type HourlyImportKind='LOAD'|'CLIMATE';
export interface HourlyImport {
 origin?:'GENERATED';
 timestamps:string[];series:Record<string,(string|null)[]>;missingIndexes:Record<string,number[]>;
 requiresConfirmation:boolean;droppedLeapRows:number;sourceRows:number;
}
export interface MeasuredBillConflict {month:string;measuredKwh:string;billedKwh:string}

function measuredLoadMonths(load:HourlyImport,targets:Readonly<Record<string,string>>){
 const monthly=new Map(Object.keys(targets).map(month=>[month,{measured:Exact.of('0'),missing:[] as number[],hours:0}]));
 const values=load.series.load_kw??[];
 load.timestamps.forEach((time,index)=>{
  const row=monthly.get(time.slice(0,7));if(!row)return;
  row.hours++;
  const value=values[index];if(value==null)row.missing.push(index);else row.measured=row.measured.add(value);
 });
 return monthly;
}

export function measuredBillConflicts(load:HourlyImport,targets:Readonly<Record<string,string>>):MeasuredBillConflict[]{
 return [...measuredLoadMonths(load,targets)].flatMap(([month,{measured,missing,hours}])=>{
  const billedKwh=targets[month]!,difference=measured.compare(billedKwh);
  return hours&&(difference>0||(!missing.length&&difference<0))?[{month,measuredKwh:measured.text(),billedKwh}]:[];
 });
}

function allocateLoadBalance(completed:(string|null)[],simulated:readonly(string|null)[],indexes:number[],balance:Exact,weight:Exact){
 let share=Exact.of('0'),allocated=Exact.of('0');
 const shaped=weight.compare('0')>0,totalWeight=shaped?weight:Exact.of(String(indexes.length));
 for(const [position,index] of indexes.entries()){
  share=share.add(shaped?simulated[index]??'0':'1');
  const next=position===indexes.length-1?balance:Exact.of(balance.mul(share).div(totalWeight).text(12)).min(balance);
  completed[index]=next.sub(allocated).text();allocated=next;
 }
}

/** Keep the imported evidence intact and build a separate load for calculation. */
export function completeMeterLoad(measured:HourlyImport, generated:HourlyImport, annualTarget?:string, monthlyTargets:Readonly<Record<string,string>>={}):HourlyImport {
 const actual=measured.series.load_kw, simulated=generated.series.load_kw;
 if(!actual||!simulated||actual.length!==simulated.length||measured.timestamps.length!==generated.timestamps.length||
    generated.timestamps.some((time,i)=>time!==measured.timestamps[i]))throw Error('COUPLING_HISTORY_PERIOD_INVALID');
 const completed=simulated.map((value,i)=>actual[i]??value);
 for(const [month,row] of measuredLoadMonths(measured,monthlyTargets)){
  if(!row.missing.length)continue;
  const balance=Exact.of(monthlyTargets[month]!).sub(row.measured).max('0');
  const weight=economicSum(row.missing.map(i=>simulated[i]??'0'));
  allocateLoadBalance(completed,simulated,row.missing,balance,weight);
 }
 if(annualTarget!==undefined){
  const adjustable=generated.timestamps.flatMap((time,i)=>actual[i]==null&&!Object.hasOwn(monthlyTargets,time.slice(0,7))?[i]:[]);
  const available=economicSum(adjustable.map(i=>simulated[i]??'0'));
  const balance=Exact.of(annualTarget).sub(economicSum(completed.map(value=>value??'0'))).add(available);
  if(balance.compare('0')>=0&&available.compare('0')>0)allocateLoadBalance(completed,simulated,adjustable,balance,available);
 }
 return {...generated,series:{load_kw:completed}};
}

export function loadForCoupling(input:HourlyImport|null|undefined, prepared:HourlyImport|null|undefined):HourlyImport|null {
 return input?.origin!=='GENERATED'&&input?.missingIndexes.load_kw?.length&&prepared?.origin==='GENERATED'
  ? prepared : input??prepared??null;
}
const invalid=():never=>{throw Error('请核对小时CSV的列名、数值和文件格式，原输入已保留。');};
function rows(text:string):string[][]{
 if(text.length>32*1024*1024)invalid();
 const out:string[][]=[];let row:string[]=[],cell='',quoted=false,closed=false;
 const flush=()=>{row.push(cell);cell='';closed=false;};
 for(let i=0;i<text.length;i++){
  const c=text[i]!;
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;continue;}
  if(c==='"'){if(cell||closed)invalid();quoted=true;continue;}
  if(c===','){flush();continue;}
  if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;flush();if(row.some(v=>v.trim()!==''))out.push(row);row=[];continue;}
  if(closed)invalid();cell+=c;
 }
 if(quoted)invalid();flush();if(row.some(v=>v.trim()!==''))out.push(row);
 return out;
}
function businessHour(raw:string):string{
 const m=/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):00(?::00)?$/.exec(raw);
 const error=()=>{throw Error('请明确文件中的业务日期和整点小时；按文件中的时间读取。');};
 if(!m)return error();
 const [y,month,d,h]=m.slice(1).map(Number) as [number,number,number,number];
 const date=new Date(Date.UTC(y,month-1,d,h));
 if(y<1000||date.getUTCFullYear()!==y||date.getUTCMonth()!==month-1||date.getUTCDate()!==d||date.getUTCHours()!==h)return error();
 return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:00:00`;
}
export function decodeHourlyCsv(bytes:Uint8Array,kind:HourlyImportKind,period:{start:string;endExclusive:string}):HourlyImport{
 let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return invalid();}
 return parseHourlyCsv(text,kind,period);
}
export function parseHourlyCsv(text:string,kind:HourlyImportKind,period:{start:string;endExclusive:string}):HourlyImport{
 if(!['LOAD','CLIMATE'].includes(kind))invalid();
 const input=rows(text.replace(/^\uFEFF/,'')),head=input.shift()?.map(v=>v.trim())??[];
 const allowed=kind==='LOAD'?['load_kw']:['ghi_w_m2','dhi_w_m2','wind_speed_m_s','temperature_c','rh_pct'];
 if(!head||head[0]!=='timestamp'||head.length<2||new Set(head).size!==head.length||head.slice(1).some(k=>!allowed.includes(k))||kind==='LOAD'&&head.length!==2||!input.length)invalid();
 return parseHourlyRows(input,head.slice(1),kind,period);
}
export function parseHourlyRows(input:Iterable<readonly string[]>,fields:readonly string[],kind:HourlyImportKind,period:{start:string;endExclusive:string}):HourlyImport{
 const allowed=kind==='LOAD'?['load_kw']:['ghi_w_m2','dhi_w_m2','wind_speed_m_s','temperature_c','rh_pct'];
 if(!['LOAD','CLIMATE'].includes(kind)||!fields.length||new Set(fields).size!==fields.length||fields.some(k=>!allowed.includes(k))||kind==='LOAD'&&fields.length!==1)invalid();
 const head=['timestamp',...fields];
 const timestamps=pvClassificationAxis(period),index=new Map(timestamps.map((t,i)=>[t,i]));
 if(timestamps.length!==8760)invalid();
 const series:HourlyImport['series']=Object.fromEntries(head.slice(1).map(k=>[k,Array<string|null>(8760).fill(null)]));
 const seen=new Set<string>();let droppedLeapRows=0,sourceRows=0;
 for(const row of input){
  if(row.length!==head.length)invalid();const stamp=businessHour(row[0]!.trim());
  if(seen.has(stamp))throw Error('文件含重复小时，请核对后重新导入；原输入已保留。');seen.add(stamp);
  if(stamp<period.start+'T00:00:00'||stamp>=period.endExclusive+'T00:00:00')invalid();
  const values=row.slice(1).map(v=>v.trim());
  if(values.some(v=>v!==''&&(!/^-?(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,24})?$/.test(v)||kind==='LOAD'&&v.startsWith('-'))))invalid();
  if(stamp.slice(5,10)==='02-29'){droppedLeapRows++;continue;}
  const slot=index.get(stamp);if(slot===undefined)return invalid();sourceRows++;
  for(let j=1;j<head.length;j++)series[head[j]!]![slot]=values[j-1]===''?null:values[j-1]!;
 }
 if(!sourceRows)invalid();
 const missingIndexes=Object.fromEntries(Object.entries(series).map(([k,v])=>[k,v.flatMap((x,i)=>x===null?[i]:[])]));
 return {timestamps,series,missingIndexes,requiresConfirmation:Object.values(missingIndexes).some(v=>v.length>0),droppedLeapRows,sourceRows};
}
