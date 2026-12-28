import {validateRecognitionLoad,type RecognitionLoadRules} from './dataRecognitionPlugin';
import {LoadImportError,loadError,loadBusinessMinute,loadMinuteText,decimalLoadValue,type LoadIssue,type LoadSample,type LoadMinutes,type LoadIntervalOptions,type LoadConversion,type inspectLoadSamples} from './loadIntervalConversion';
import type { LoadDetection } from './loadFormat';
import type { HourlyImport } from './couplingImports';
import type { ExcelContentReview } from './excelWorkbookContent';
export interface WorkbookCell {value:string|number|boolean|null;text:string;formula?:boolean;excelError?:boolean}
export interface WorkbookSheet {name:string;date1904:boolean;rows:WorkbookCell[][]}
export interface WorkbookData {sheets:WorkbookSheet[]}
export type LoadColumnRole='IGNORE'|'DATETIME'|'DATE'|'TIME'|'DATA';
export interface LoadColumnMapping {format:'WIDE'|'LONG';headerRow:number;roles:LoadColumnRole[]}
export interface WorkbookSummary {sheets:{name:string;rows:number;columns:number}[]}
export interface WorkbookPage {sheetName:string;header:WorkbookCell[];rows:{rowNumber:number;cells:WorkbookCell[]}[];page:number;totalPages:number}
export type LoadPeriod = { start: string; endExclusive: string };
/** Without a multiplier, a meter register uses the one stated in the table. */
type LoadOptionsCandidate = Pick<LoadIntervalOptions, 'dataType' | 'unit'> & { multiplier?: string };
export interface LoadRecognitionPreview {
  conversion: LoadConversion;
  source: ReturnType<typeof inspectLoadSamples>;
  options: LoadIntervalOptions;
}
export interface LoadArchiveEntry { name: string; bytes: ArrayBuffer; fileSha256?:string;containerFileName?:string;attachmentIndex?:number }
export interface LoadArchivePreview extends LoadRecognitionPreview { files: number; meters: string[] }
export interface LoadArchiveBatch {
  period: LoadPeriod;
  files: number;
  meters: {
    number: string;
    firstTimestamp: string;
    lastTimestamp: string;
    minutes: LoadMinutes;
    missingHours: number;
    energyKwh: string;
    hourly: HourlyImport;
  }[];
}
export type LoadWorkbookRequest=({kind:'CLASSIFY_CONTENT';entries:LoadArchiveEntry[]}|{kind:'READ';fileName:string;bytes:ArrayBuffer;rules?:RecognitionLoadRules}|{kind:'PAGE';sheet:number;page:number;headerRow:number}|{kind:'CONVERT';sheet:number;mapping:LoadColumnMapping;options:LoadIntervalOptions;period:LoadPeriod}|{kind:'DETECT';sheet:number;headerRow?:number}|{kind:'RECOGNIZE';sheet:number;mapping:LoadColumnMapping;options:LoadOptionsCandidate;period:LoadPeriod}|{kind:'ARCHIVE';entries:LoadArchiveEntry[];meter:string;period:LoadPeriod;rules?:RecognitionLoadRules}|{kind:'ARCHIVE_BATCH';entries:LoadArchiveEntry[];period?:LoadPeriod;rules?:RecognitionLoadRules})&{id:number};
export type LoadWorkbookResponse={id:number;ok:true;data:WorkbookSummary|WorkbookPage|LoadConversion|LoadDetection|LoadRecognitionPreview|LoadArchivePreview|LoadArchiveBatch|ExcelContentReview|undefined}|{id:number;ok:false;issues:LoadIssue[]};
const blank=(cell:WorkbookCell|undefined)=>cell===undefined||cell.value===null||typeof cell.value==='string'&&cell.value.trim()==='';
function excelMinute(value:number,date1904:boolean,at:{row:number;column:number}):number{
 if(!Number.isFinite(value)||value<0||value>2958465)return loadError('Excel日期数值无效。',at);
 const day=Math.floor(value),fraction=(value-day)*1440,minute=Math.round(fraction);
 if(Math.abs(fraction-minute)>.001||!date1904&&day===60)return loadError('Excel日期或时间不是整分钟。',at);
 return Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:31)/60000+(date1904?day:day-(day>60?1:0))*1440+minute;
}
function dateMinute(cell:WorkbookCell|undefined,date1904:boolean,withTime:boolean,at:{row:number;column:number}):number{
 if(blank(cell))return loadError('缺少业务日期或日期时间。',at);
 const compact=/^(\d{4})(\d{2})(\d{2})$/.exec(String(cell!.value).trim());
 if(compact&&!withTime)return loadBusinessMinute(compact.slice(1).join('-')+'T00:00:00',at);
 if(typeof cell!.value==='number'){
  const value=excelMinute(cell!.value,date1904,at);if(!withTime&&value%1440!==0)return loadError('日期列含有时间，请选择日期+时间列。',at);return value;
 }
 if(typeof cell!.value!=='string')return loadError('日期列不是可识别的业务日期。',at);
 const text=cell!.value.trim(),m=/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
 if(!m||withTime&&m[4]===undefined||!withTime&&m[4]!==undefined&&Number(m[4])+Number(m[5])+Number(m[6]??0)!==0||Number(m?.[6]??0)!==0)return loadError('请使用明确的年、月、日及时间，不能猜测月日顺序。',at);
 const day=`${m[1]}-${m[2]!.padStart(2,'0')}-${m[3]!.padStart(2,'0')}`,base=loadBusinessMinute(day+'T00:00:00',at);
 return base+(m[4]===undefined?0:timeMinute({value:m[4]+':'+m[5],text:''},at));
}
function timeMinute(cell:WorkbookCell|undefined,at:{row:number;column:number}):number{
 if(cell?.excelError)return loadError('所选输入单元格包含Excel计算错误。',at);
 if(blank(cell))return loadError('缺少时间或横排时刻列头。',at);
 if(typeof cell!.value==='number'){
  const n=cell!.value;if(n>=0&&n<1){const minute=n*1440;if(Math.abs(minute-Math.round(minute))>.001)return loadError('时间不是整分钟。',at);return Math.round(minute);}if(Number.isInteger(n)&&n>=0&&n<=24)return n*60;
  return loadError('时间列请使用时刻或Excel时间格式。',at);
 }
 // 00:00-00:15 names the interval by its start.
 const m=/^(\d{1,2})(?:(?::|时|点)(\d{2})?(?:分)?(?::00)?)?(?:\s*[-~～至—]+\s*\d{1,2}(?:(?::|时|点)(?:\d{2})?(?:分)?(?::00)?)?)?$/.exec(String(cell!.value).trim().replace('：',':').replace('：',':'));
 if(!m)return loadError('未识别时刻，请使用0时、08:00或08:15等明确列头。',at);
 const h=Number(m[1]),minute=Number(m[2]??0);if(h>24||minute>59||h===24&&minute!==0)return loadError('时刻超出有效范围。',at);return h*60+minute;
}
/** The minute of the day that a column header names, if it names one. */
export function loadHeaderMinute(cell:WorkbookCell|undefined):number|undefined{
 if(blank(cell)||cell!.excelError)return;
 try{return timeMinute(cell,{row:1,column:1});}catch{return;}
}
export function mapLoadWorksheet(sheet:WorkbookSheet,mapping:LoadColumnMapping,interval?:LoadMinutes,includeRow?:(row:WorkbookCell[],line:number)=>boolean):LoadSample[]{
 const {roles,headerRow,format}=mapping;if(!Number.isInteger(headerRow)||headerRow<0||headerRow>=sheet.rows.length||!['WIDE','LONG'].includes(format)||roles.some(r=>!['IGNORE','DATETIME','DATE','TIME','DATA'].includes(r)))return loadError('请选择表头行和各列的内容。');
 const columns=(role:LoadColumnRole)=>roles.flatMap((r,i)=>r===role?[i]:[]),date=columns('DATE'),time=columns('TIME'),both=columns('DATETIME'),data=columns('DATA');
 if(format==='LONG'?(data.length!==1||!(both.length===1&&!date.length&&!time.length||!both.length&&date.length===1&&time.length===1)):(date.length!==1||time.length>0||both.length>0||!data.length))return loadError(format==='LONG'?'竖排请选择一列数据，以及日期+时间或日期与时间两列。':'横排请选择一个日期列，并选择带明确时刻列头的数据列。');
 const hours=new Map<number,number>();
 if(format==='WIDE')for(const column of data){const minute=timeMinute(sheet.rows[headerRow]?.[column],{row:headerRow+1,column:column+1});if(interval!==undefined&&minute%interval!==0)return loadError('时刻列头与采样时间不吻合。',{row:headerRow+1,column:column+1});if([...hours.values()].includes(minute))return loadError('横排时刻列头重复。',{row:headerRow+1,column:column+1});hours.set(column,minute);}
 const samples:LoadSample[]=[];
 for(let r=headerRow+1;r<sheet.rows.length;r++){
  const row=sheet.rows[r]!;
  if(includeRow&&!includeRow(row,r+1))continue;
  const failed=roles.findIndex((role,c)=>role!=='IGNORE'&&row[c]?.excelError);
  if(failed>=0)return loadError('所选输入单元格包含Excel计算错误。',{row:r+1,column:failed+1});
  if(roles.every((role,c)=>role==='IGNORE'||blank(row[c])))continue;
  const dateColumn=both[0]??date[0]!,base=dateMinute(row[dateColumn],sheet.date1904,both.length===1,{row:r+1,column:dateColumn+1});
  const singleTime=format==='LONG'&&!both.length?timeMinute(row[time[0]!],{row:r+1,column:time[0]!+1}):0;
  for(const column of data){
   const at={row:r+1,column:column+1},cell=row[column];if(cell?.formula&&blank(cell))return loadError('公式没有已保存结果，请先在Excel中计算并保存，或粘贴为数值。',at);
   const value=blank(cell)?null:typeof cell!.value==='string'||typeof cell!.value==='number'?decimalLoadValue(cell!.value,at):loadError('数据列必须是数字。',at);
   samples.push({timestamp:loadMinuteText(base+(format==='WIDE'?hours.get(column)!:singleTime)),value,...at});
  }
 }
 if(!samples.length&&!includeRow)return loadError('所选工作表没有可转换的数据行。');return samples;
}
export function suggestLoadMapping(headers:WorkbookCell[],format:'WIDE'|'LONG',fields?:RecognitionLoadRules['fields']):LoadColumnRole[]{
 return headers.map(cell=>{const text=cell.text.trim().toLowerCase().replaceAll(' ','');if(fields){const field=fields.find(f=>f.aliases.some(a=>a.trim().toLowerCase().replaceAll(' ','')===text));if(field)return field.key as LoadColumnRole;if(format==='WIDE'){try{timeMinute(cell,{row:1,column:1});return 'DATA';}catch{return 'IGNORE';}}return 'IGNORE';}if(/^(日期时间|日期\+时间|时间戳|timestamp|datetime)$/.test(text))return 'DATETIME';if(/^(日期|date)$/.test(text))return 'DATE';if(/^(时间|时刻|time)$/.test(text))return 'TIME';if(format==='WIDE'){try{timeMinute(cell,{row:1,column:1});return 'DATA';}catch{return 'IGNORE';}}return /^(数据|负荷|功率|电量|读数|load_kw|load|power|energy|value)$/.test(text)?'DATA':'IGNORE';});
}
export class LoadWorkbookClient {
 private worker:Worker;private nextId=0;private disposed=false;private pending=new Map<number,{resolve:(value:any)=>void;reject:(reason:unknown)=>void}>();
 constructor(factory:()=>Worker,private readonly rules?:RecognitionLoadRules){
  this.worker=factory();this.worker.onmessage=(e:MessageEvent<LoadWorkbookResponse>)=>{if(this.disposed)return;const p=this.pending.get(e.data.id);if(!p)return;this.pending.delete(e.data.id);e.data.ok?p.resolve(e.data.data):p.reject(new LoadImportError(e.data.issues));};
  this.worker.onerror=()=>this.dispose('读取未完成，请重新选择文件。');
 }
 private request<T>(payload:Omit<LoadWorkbookRequest,'id'>,transfer:Transferable[]=[]):Promise<T>{
  if(this.disposed)return Promise.reject(new LoadImportError([{severity:'ERROR',message:'本次读取已取消。'}]));const id=++this.nextId;
  return new Promise<T>((resolve,reject)=>{this.pending.set(id,{resolve,reject});this.worker.postMessage({...payload,id},transfer);});
 }
 read(fileName:string,bytes:ArrayBuffer){return this.request<WorkbookSummary>({kind:'READ',fileName,bytes,...(this.rules?{rules:this.rules}:{})} as Omit<LoadWorkbookRequest,'id'>,[bytes]);}
 classifyContent(entries:LoadArchiveEntry[]){return this.request<ExcelContentReview>({kind:'CLASSIFY_CONTENT',entries} as Omit<LoadWorkbookRequest,'id'>,entries.map(e=>e.bytes));}
 archive(entries:LoadArchiveEntry[],meter:string,period:LoadPeriod){return this.request<LoadArchivePreview>({kind:'ARCHIVE',entries,meter,period,rules:this.rules} as Omit<LoadWorkbookRequest,'id'>,entries.map(entry=>entry.bytes));}
 archiveBatch(entries: LoadArchiveEntry[], period?: LoadPeriod) {
  return this.request<LoadArchiveBatch | undefined>({kind:'ARCHIVE_BATCH', entries, period, rules:this.rules} as Omit<LoadWorkbookRequest,'id'>, entries.map(entry=>entry.bytes));
 }
 page(sheet:number,page:number,headerRow:number){return this.request<WorkbookPage>({kind:'PAGE',sheet,page,headerRow} as Omit<LoadWorkbookRequest,'id'>);}
 convert(sheet:number,mapping:LoadColumnMapping,options:LoadIntervalOptions,period:{start:string;endExclusive:string}){if(this.rules)validateRecognitionLoad(this.rules,mapping,options);return this.request<LoadConversion>({kind:'CONVERT',sheet,mapping,options,period} as Omit<LoadWorkbookRequest,'id'>);}
 detect(sheet:number,headerRow?:number){return this.request<LoadDetection|undefined>({kind:'DETECT',sheet,...(headerRow===undefined?{}:{headerRow})} as Omit<LoadWorkbookRequest,'id'>);}
 recognize(sheet: number, mapping: LoadColumnMapping, options: LoadOptionsCandidate, period: LoadPeriod) {
  return this.request<LoadRecognitionPreview>({kind:'RECOGNIZE',sheet,mapping,options,period} as Omit<LoadWorkbookRequest,'id'>);
 }
 dispose(message='本次读取已取消。'){if(this.disposed)return;this.disposed=true;this.worker.terminate();for(const p of this.pending.values())p.reject(new LoadImportError([{severity:'ERROR',message}]));this.pending.clear();}
}
