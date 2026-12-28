import {Exact} from './economicDecimal';
import {parseHourlyRows,type HourlyImport} from './couplingImports';
export type LoadDataType='CUMULATIVE'|'POWER'|'ENERGY';
export type LoadUnit='kWh'|'kW'|'MWh'|'MW';
/** Sampling intervals that add up to whole hours. */
export const loadMinutes=[5,10,15,20,30,60] as const;
export type LoadMinutes=typeof loadMinutes[number];
export const loadUnits:Record<LoadDataType,readonly LoadUnit[]>={POWER:['kW','MW'],ENERGY:['kWh','MWh'],CUMULATIVE:['kWh','MWh']};
export interface LoadIntervalOptions {dataType:LoadDataType;unit:LoadUnit;minutes:LoadMinutes;multiplier:string}
type LoadLocation = { row: number; column: number; file?: string; sheet?: string };
export interface LoadSample extends LoadLocation {timestamp:string;value:string|null}
export interface LoadIssue extends Partial<LoadLocation> {severity:'ERROR'|'WARNING';message:string}
export interface IntervalEvidence {
 timestamp:string;value:string|null;unit:string;minutes:number;file:string;sheet:string;row:number|null;
 observedKwh:string|null;coveragePercent:number|null;completeKwh:string|null;peakKw:string|null;
}
export interface LoadConversion {intervals:IntervalEvidence[];hourly:HourlyImport;issues:LoadIssue[];sourceSamples:number;hourlyEnergyKwh:string;endLabelled:boolean}
export function formatLoadIssue(issue: LoadIssue): string {
 return [issue.file?`文件“${issue.file}”`:'',issue.sheet?`工作表“${issue.sheet}”`:'',issue.row?`第${issue.row}行`:'',issue.column?`第${issue.column}列`:'',issue.message].filter(Boolean).join(' · ');
}
export class LoadImportError extends Error {constructor(public issues:LoadIssue[]){super(issues[0]?formatLoadIssue(issues[0]):'请核对负荷资料。');this.name='LoadImportError';}}
export function loadError(message:string,at?:LoadLocation):never{throw new LoadImportError([{severity:'ERROR',message,...at}]);}
export function loadBusinessMinute(raw:string,at?:{row:number;column:number}):number{
 const m=/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::00)?$/.exec(raw);
 if(!m)return loadError('请使用明确的业务日期和分钟。',at);
 const [y,mo,d,h,mi]=m.slice(1).map(Number) as [number,number,number,number,number],date=new Date(Date.UTC(y,mo-1,d,h,mi));
 if(y<1000||date.getUTCFullYear()!==y||date.getUTCMonth()!==mo-1||date.getUTCDate()!==d||date.getUTCHours()!==h||date.getUTCMinutes()!==mi)return loadError('业务日期或时间无效。',at);
 return date.getTime()/60000;
}
export function loadMinuteText(minute:number):string{const d=new Date(minute*60000);return d.toISOString().slice(0,16)+':00';}

export function inspectLoadSamples(samples: readonly LoadSample[]) {
  const times = samples.map(sample => ({ time: loadBusinessMinute(sample.timestamp, sample), sample })).sort((a, b) => a.time - b.time);
  if (times.length < 2) return loadError('无法从原表核实采样间隔，请返回手动录入。');
  const first = times[0]!.time;
  const last = times[times.length - 1]!.time;
  let minutes = Infinity;
  for (let i = 1; i < times.length; i++) {
    const gap = times[i]!.time - times[i - 1]!.time;
    if (gap === 0) return loadError('同一业务时刻出现重复记录，请核对。', times[i]!.sample);
    minutes = Math.min(minutes, gap);
  }
  const interval = loadMinutes.find(value => value === minutes);
  if (!interval || times.some(({ time }) => time % interval !== 0)) {
    return loadError('无法从原表核实采样间隔。可以识别 5、10、15、20、30 分钟和 1 小时的数据，请返回手动录入。');
  }
  return {
    firstTimestamp: loadMinuteText(first),
    lastTimestamp: loadMinuteText(last),
    minutes: interval,
    blankSamples: samples.filter(sample => sample.value === null).length,
    absentSamples: (last - first) / minutes + 1 - times.length,
  };
}
/** A register only ever climbs; energy per interval falls again within more than a day. */
export function readsLikeMeter(samples: readonly LoadSample[]): boolean {
  const values = samples.filter(sample => sample.value !== null)
    .map(sample => [sample.timestamp, Number(sample.value)] as const).sort((a, b) => a[0] < b[0] ? -1 : 1);
  let rises = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i]![1] < values[i - 1]![1]) return false;
    if (values[i]![1] > values[i - 1]![1]) rises++;
  }
  return rises >= 12 && loadBusinessMinute(values.at(-1)![0]) - loadBusinessMinute(values[0]![0]) > 1440;
}
/** Some tables name each interval by its end: 00:15 to 24:00 instead of 00:00 to 23:45. */
function labelledByEnd(minutes: readonly number[], interval: number): boolean {
  let first = Infinity, last = -Infinity;
  for (const minute of minutes) { first = Math.min(first, minute); last = Math.max(last, minute); }
  return last - first >= 1440 - interval && first % 1440 === interval % 1440 && last % 1440 === 0;
}
/** Thirds of an hour do not end in decimals; 12 places are far below any meter's resolution. */
function kilowattHours(value: Exact): string {
  const text = value.text();
  return (text.split('.')[1]?.length ?? 0) > 24 ? value.text(12) : text;
}
export function decimalLoadValue(raw:string|number,at?:{row:number;column:number}):string{
 let text=String(raw).trim();
 if(text.includes(',')){if(!/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text))return loadError('数字分组不明确，请使用小数点及规范千分符。',at);text=text.replaceAll(',','');}
 if(typeof raw==='number'&&(!Number.isFinite(raw)||Math.abs(raw)>1e29))return loadError('数据必须是有效的非负数。',at);
 const exponent=/^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text);
 if(exponent){const digits=exponent[1]!+(exponent[2]??''),point=exponent[1]!.length+Number(exponent[3]);if(Math.abs(point)>100)return loadError('数值超出支持范围。',at);text=point<=0?'0.'+'0'.repeat(-point)+digits:point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point);}
 if(!/^\d{1,30}(?:\.\d{1,24})?$/.test(text))return loadError('数据必须是非负数，不能包含公式文本或无效数值。',at);
 return Exact.of(text).text();
}
export function convertLoadIntervals(samples:readonly LoadSample[],options:LoadIntervalOptions,period:{start:string;endExclusive:string},includeEvidence=false):LoadConversion{
 const {dataType,unit,minutes}=options;
 if(!loadUnits[dataType]?.includes(unit)||!loadMinutes.includes(minutes))return loadError('请核对数据类型、单位和采样时间。');
 if(!options.multiplier.trim())return loadError('请填写倍率。直接接入的电表填 1。');
 const multiplier=Exact.of(decimalLoadValue(options.multiplier));if(multiplier.compare('0')<=0||dataType==='ENERGY'&&multiplier.compare('1')!==0)return loadError('倍率应大于0；实时用电量直接按所选单位换算。');
 const start=loadBusinessMinute(period.start+'T00:00:00'),end=loadBusinessMinute(period.endExclusive+'T00:00:00');
 if(!samples.length)return loadError('未找到可转换的负荷数据。');
 const recorded=samples.map(sample=>loadBusinessMinute(sample.timestamp,sample));
 const endLabelled=dataType!=='CUMULATIVE'&&labelledByEnd(recorded,minutes);
 const scale=unit==='MW'||unit==='MWh'?'1000':'1';
 const byMinute=new Map<number,{value:Exact|null;at:LoadSample}>();
 for(const [i,sample] of samples.entries()){
  const t=recorded[i]!-(endLabelled?minutes:0);if(t%minutes!==0)return loadError('记录时刻与所选采样时间不吻合。',sample);
  if(t<start||t>end||t===end&&dataType!=='CUMULATIVE')return loadError('记录超出本项目的业务期间。',sample);
  if(byMinute.has(t))return loadError('同一业务时刻出现重复记录，请核对。',sample);
  byMinute.set(t,{value:sample.value===null?null:Exact.of(decimalLoadValue(sample.value,sample)),at:sample});
 }
 const intervals:IntervalEvidence[]=[];
 const rows:string[][]=[],issues:LoadIssue[]=[];let total=Exact.of('0');const count=60/minutes;
 for(let hour=start;hour<end;hour+=60){
  let peak:Exact|null=null;
  let energy=Exact.of('0'),known=0,observed=false,at:LoadSample|undefined;
  for(let offset=0;offset<60;offset+=minutes){
   const now=byMinute.get(hour+offset);if(now){observed=true;at??=now.at;}if(!now||now.value===null)continue;
   const before=energy;
   if(dataType==='CUMULATIVE'){
    const next=byMinute.get(hour+offset+minutes);if(!next||next.value===null)continue;
    const difference=next.value.sub(now.value);if(difference.compare('0')<0)return loadError('累计读数回退或表计复位，请核对相邻记录。',next.at);
    energy=energy.add(difference.mul(multiplier).mul(scale));
   }else if(dataType==='POWER')energy=energy.add(now.value.mul(multiplier).mul(scale).mul(String(minutes)).div('60'));
   else energy=energy.add(now.value.mul(scale));
   if(includeEvidence){
    const power=energy.sub(before).mul(String(count));
    if(peak===null||power.compare(peak)>0)peak=power;
   }
   known++;
  }
  if(!observed)continue;
  const stamp=loadMinuteText(hour),complete=known===count;rows.push([stamp,complete?kilowattHours(energy):'']);
  if(includeEvidence){
   for(let offset=0;offset<60;offset+=minutes){
    const point=byMinute.get(hour+offset)?.at;
    // Write hourly metrics once, even when the first slot itself is missing.
    intervals.push({timestamp:loadMinuteText(hour+offset),value:point?.value??null,unit,minutes,
     file:point?.file??'',sheet:point?.sheet??'',row:point?.row??null,
     observedKwh:offset||!known?null:kilowattHours(energy),coveragePercent:offset?null:known/count*100,
     completeKwh:offset||!complete?null:kilowattHours(energy),peakKw:offset||!peak?null:kilowattHours(peak)});
   }
  }
  if(complete&&stamp.slice(5,10)!=='02-29')total=total.add(energy);
  if(!complete)issues.push({severity:'WARNING',message:stamp.slice(0,16).replace('T',' ')+' 采样不足（'+known+'/'+count+'），该小时按缺失处理。',...(at?{row:at.row,column:at.column,file:at.file,sheet:at.sheet}:{})});
 }
 const hourly=parseHourlyRows(rows,['load_kw'],'LOAD',period);
 return {hourly,intervals,issues,sourceSamples:samples.length,hourlyEnergyKwh:kilowattHours(total),endLabelled};
}
