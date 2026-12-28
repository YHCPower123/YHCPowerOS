import {validateRecognitionLoad,type RecognitionLoadRules} from './dataRecognitionPlugin';
import * as XLSX from 'xlsx';
// Include the official legacy codepage module for .xls text decoding.
import * as codepage from 'xlsx/dist/cpexcel.full.mjs';
import { classifyExcelWorkbook, reconcileExcelCandidates, type ExcelContentCandidate } from './excelWorkbookContent';
import {excelBillDocumentPages,isTaggedExcelBill} from './excelBillDocument';
import {detectLoadSheet,loadMultiplier} from './loadFormat';
import {LoadImportError,loadError,convertLoadIntervals,inspectLoadSamples,readsLikeMeter,type LoadSample,type LoadIntervalOptions} from './loadIntervalConversion';
import {mapLoadWorksheet,type WorkbookData,type WorkbookCell,type WorkbookPage,type LoadWorkbookRequest,type LoadWorkbookResponse,type LoadArchiveBatch,type LoadArchiveEntry,type LoadArchivePreview,type LoadPeriod,type LoadColumnMapping} from './loadWorkbookImport';
XLSX.set_cptable(codepage);
// A year at 5 minutes has 105,120 rows, and a day across has 288 columns. The published limits end at
// 100,000 and 128, so a rule left at its largest value means the limit of this reader.
const rowLimit=(rules?:RecognitionLoadRules)=>rules&&rules.maxRows<100000?rules.maxRows:220001;
const columnLimit=(rules?:RecognitionLoadRules)=>rules&&rules.maxColumns<128?rules.maxColumns:320;
function checkZip(bytes:Uint8Array,maxExpandedBytes=268435456){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let end=-1;
 for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(view.getUint32(p,true)===0x06054b50){end=p;break;}
 if(end<0)return loadError('Excel文件不完整或格式不正确。');
 const count=view.getUint16(end+10,true),offset=view.getUint32(end+16,true);if(count>10000||offset>=bytes.length)return loadError('Excel工作簿内容超出读取范围。');
 let position=offset,expanded=0;
 for(let i=0;i<count;i++){
  if(position+46>bytes.length||view.getUint32(position,true)!==0x02014b50)return loadError('Excel 文件不完整。');
  if(view.getUint16(position+8,true)&1)return loadError('请先解除Excel文件密码保护后再导入。');
  expanded+=view.getUint32(position+24,true);if(expanded>maxExpandedBytes)return loadError('Excel展开内容过大，请缩小工作簿后导入。');
  position+=46+view.getUint16(position+28,true)+view.getUint16(position+30,true)+view.getUint16(position+32,true);
 }
}
export function readLoadWorkbook(fileName:string,bytes:Uint8Array,rules?:RecognitionLoadRules):WorkbookData{
 if(rules)validateRecognitionLoad(rules);
 const lower=fileName.toLowerCase();if(!/\.(xlsx|xls)$/.test(lower))return loadError('仅支持Excel（.xlsx、.xls）文件。');
 if(!bytes.length||bytes.length>(rules?.maxFileBytes??33554432))return loadError('文件为空或超过32MB。');
 const zip=bytes[0]===80&&bytes[1]===75,ole=[208,207,17,224,161,177,26,225].every((b,i)=>bytes[i]===b);
 if(lower.endsWith('.xlsx')?!zip:!ole)return loadError('文件内容不是对应的Excel格式，请重新保存为Excel文件。');if(zip)checkZip(bytes,rules?.maxExpandedBytes);
 let workbook:XLSX.WorkBook;try{workbook=XLSX.read(bytes,{type:'array',cellDates:false,cellFormula:true,cellNF:true,sheetRows:220002});}catch{return loadError('Excel读取未完成，请核对文件是否损坏或受密码保护。');}
 if(!workbook.SheetNames.length||workbook.SheetNames.length>100)return loadError('工作表为空或数量过多。');
 const date1904=!!workbook.Workbook?.WBProps?.date1904;let totalCells=0;
 const sheets=workbook.SheetNames.map(name=>{
  const sheet=workbook.Sheets[name]!,ref=sheet['!fullref']??sheet['!ref'];if(!ref)return {name,date1904,rows:[]};
  const range=XLSX.utils.decode_range(ref);if(range.e.r+1>rowLimit(rules)||range.e.c+1>columnLimit(rules)||!Number.isInteger(range.e.r)||!Number.isInteger(range.e.c))return loadError('工作表的行或列太多，请只保留本次负荷相关的数据。');
  totalCells+=(range.e.r+1)*(range.e.c+1);if(totalCells>(rules?.maxCells??2000000))return loadError('工作簿单元格过多，请仅保留负荷数据。');
  const rows:WorkbookCell[][]=[];
  for(let r=0;r<=range.e.r;r++){
   const row:WorkbookCell[]=[];
   for(let c=0;c<=range.e.c;c++){
    const cell=sheet[XLSX.utils.encode_cell({r,c})],v=cell?.v;
    const value=typeof v==='string'||typeof v==='number'||typeof v==='boolean'?v:null;
    row.push({value,text:cell?XLSX.utils.format_cell(cell):'',...(cell?.f?{formula:true}:{}),...(cell?.t==='e'?{excelError:true}:{})});
   }
   rows.push(row);
  }
  return {name,date1904,rows};
 });
 return {sheets};
}

const headerText = (cell?: WorkbookCell) => cell?.text.normalize('NFKC').replace(/\s/g, '').toLowerCase();
function assetNumber(cell?: WorkbookCell) {
 return typeof cell?.value === 'string' ? cell.value.trim() : Number.isSafeInteger(cell?.value) ? String(cell!.value) : '';
}

function readMeterLoadArchive(entries: LoadArchiveEntry[], rules: RecognitionLoadRules, expected?: string) {
 const meters = new Map<string, LoadSample[]>();
 let fileCount = 0;
 let unreadable: LoadImportError | undefined;
 for (const entry of entries) {
  let sheetName: string | undefined;
  let workbookRead = false;
  try {
   const workbook = readLoadWorkbook(entry.name, new Uint8Array(entry.bytes), rules);
   workbookRead = true;
   let found = false;
   for (const sheet of workbook.sheets) {
    if (!sheet.rows.length) continue;
    const header = sheet.rows[0]!;
    const identity = header.findIndex(cell => headerText(cell) === '表计资产编号');
    if (identity < 0) continue;
    sheetName = sheet.name;
    const time = header.map((cell, i) => headerText(cell) === '数据时间' ? i : -1).filter(i => i >= 0);
    const power = header.map((cell, i) => headerText(cell) === '有功功率(kw)' && headerText(sheet.rows[1]?.[i]) === '总' ? i : -1).filter(i => i >= 0);
    if (time.length !== 1 || power.length !== 1 || header.filter(cell => headerText(cell) === '表计资产编号').length !== 1) {
     loadError('无法确定表计资产编号、数据时间或总有功功率（kW）列。');
    }
    found = true;
    const mapping: LoadColumnMapping = { format: 'LONG', headerRow: 1, roles: header.map((_, i) => i === time[0] ? 'DATETIME' : i === power[0] ? 'DATA' : 'IGNORE') };
    validateRecognitionLoad(rules, mapping);
    const mapped = mapLoadWorksheet(sheet, mapping, undefined, (row, line) => {
     const cell = row[identity];
     const id = assetNumber(cell);
     if (cell?.excelError || (!id && [identity, time[0]!, power[0]!].some(i => row[i]?.excelError || !!headerText(row[i])))) {
      loadError('表计资产编号无效，无法确定记录归属。', { row: line, column: identity + 1 });
     }
     if (id && !meters.has(id)) meters.set(id, []);
     return !!id && (expected === undefined || id === expected);
    });
    for (const sample of mapped) {
     const id = expected ?? assetNumber(sheet.rows[sample.row - 1]?.[identity]);
     meters.get(id)!.push({...sample, file: entry.name, sheet: sheet.name});
    }
   }
   if (found) fileCount++;
   else if (expected !== undefined) loadError('未找到含表计资产编号的负荷工作表。请确认压缩包内均为此格式的原始负荷表。');
  } catch (cause) {
   if (!(cause instanceof LoadImportError)) throw cause;
   const error = new LoadImportError(cause.issues.map(issue => ({ ...issue, file: entry.name, ...(sheetName ? {sheet: sheetName} : {}) })));
   if (workbookRead || expected !== undefined) throw error;
   unreadable ??= error;
  }
 }
 if (fileCount && unreadable) throw unreadable;
 return { meters, files: fileCount };
}

function convertMeterSamples(samples: LoadSample[], source: ReturnType<typeof inspectLoadSamples>, period: LoadPeriod, rules: RecognitionLoadRules) {
 const options: LoadIntervalOptions = { dataType: 'POWER', unit: 'kW', minutes: source.minutes, multiplier: '1' };
 validateRecognitionLoad(rules, undefined, options);
 return { options, conversion: convertLoadIntervals(samples, options, period) };
}

/** Archives in the other styles: meter readings, energy per interval, one day across. */
function convertClassifiedMeter(entries: LoadArchiveEntry[], meter: string, period: LoadPeriod, rules: RecognitionLoadRules): LoadArchivePreview | undefined {
 const candidates = reconcileExcelCandidates(entries.flatMap((entry, index) =>
  classifyExcelWorkbook(entry.name, readLoadWorkbook(entry.name, new Uint8Array(entry.bytes), rules), index * 1000))).candidates;
 const own = candidates.filter(c => c.kind === 'LOAD' && c.scope === 'METER' && !c.duplicateOf && c.identity.meterNumbers[0] === meter);
 const options = own[0]?.load;
 if (!options) return undefined;
 if (own.some(c => JSON.stringify(c.load) !== JSON.stringify(options))) return loadError('同一计量点的单位、倍率或采样间隔不同，请分别核对。');
 const samples = own.flatMap(c => c.samples.map(sample => ({ ...sample, file: c.source.fileName, sheet: c.source.sheet })));
 const source = inspectLoadSamples(samples);
 validateRecognitionLoad(rules, undefined, options);
 return { options, conversion: convertLoadIntervals(samples, options, period), source, files: entries.length,
  meters: [...new Set(candidates.flatMap(c => c.kind === 'LOAD' ? c.identity.meterNumbers : []))].sort() };
}

export function convertMeterLoadArchive(entries: LoadArchiveEntry[], meter: string, period: LoadPeriod, rules: RecognitionLoadRules): LoadArchivePreview {
 const expected = meter.trim();
 if (!expected) return loadError('请先为当前计量点填写与原表一致的表计资产编号。');
 let read: ReturnType<typeof readMeterLoadArchive>;
 try {
  read = readMeterLoadArchive(entries, rules, expected);
 } catch (cause) {
  const other = cause instanceof LoadImportError ? convertClassifiedMeter(entries, expected, period, rules) : undefined;
  if (other) return other;
  throw cause;
 }
 const { meters, files } = read;
 const samples = meters.get(expected) ?? [];
 if (!samples.length) return loadError(`原表未找到表计资产编号「${expected}」。请核对当前计量点。`);
 const source = inspectLoadSamples(samples);
 return { ...convertMeterSamples(samples, source, period, rules), source, files, meters: [...meters.keys()].sort() };
}

export function convertMeterLoadBatch(entries: LoadArchiveEntry[], rules: RecognitionLoadRules, period?: LoadPeriod): LoadArchiveBatch | undefined {
 const content=entries.flatMap((entry,index)=>classifyExcelWorkbook(entry.name,readLoadWorkbook(entry.name,new Uint8Array(entry.bytes),rules),index*1000));
 if(content.some(c=>c.scope==='FACTORY_AGGREGATE'))return undefined;
 const generic=content.length&&content.every(c=>c.kind==='LOAD'&&c.scope!=='FACTORY_AGGREGATE'&&c.identity.meterNumbers.length===1);
 let { meters, files } = generic?{meters:new Map<string,LoadSample[]>(),files:0}:readMeterLoadArchive(entries, rules);
 if(!files){
  const candidates=reconcileExcelCandidates(entries.flatMap((entry,index)=>classifyExcelWorkbook(entry.name,readLoadWorkbook(entry.name,new Uint8Array(entry.bytes),rules),index*1000))).candidates;
  // Only a pure, unambiguous full-meter load group may use the existing batch action.
  if(!candidates.length||candidates.some(c=>c.kind!=='LOAD'||c.scope==='FACTORY_AGGREGATE'||c.identity.meterNumbers.length!==1||c.overlaps.length))return undefined;
  const options=new Map<string,LoadIntervalOptions>();meters=new Map();files=entries.length;
  for(const c of candidates){if(c.duplicateOf)continue;const number=c.identity.meterNumbers[0]!;
   const previous=options.get(number);if(previous&&JSON.stringify(previous)!==JSON.stringify(c.load))return loadError('同一计量点的单位、倍率或采样间隔不同，请分别核对。');
   options.set(number,c.load!);meters.set(number,[...(meters.get(number)??[]),...c.samples.map(s=>({...s,file:c.source.fileName,sheet:c.source.sheet}))]);
  }
  const sources=[...meters.keys()].sort().map(number=>({number,samples:meters.get(number)!,source:inspectLoadSamples(meters.get(number)!)}));
  if(!sources.length)return;
  if(!period){const latest=sources.map(s=>s.source.lastTimestamp).sort().at(-1)!,year=Number(latest.slice(0,4)),month=Number(latest.slice(5,7));period={start:new Date(Date.UTC(year-1,month,1)).toISOString().slice(0,10),endExclusive:new Date(Date.UTC(year,month,1)).toISOString().slice(0,10)};}
  const target=period;
  return {period:target,files,meters:sources.map(({number,samples,source})=>{
   const opts=options.get(number)!;validateRecognitionLoad(rules,undefined,opts);const conversion=convertLoadIntervals(samples,opts,target);
   return {number,firstTimestamp:source.firstTimestamp,lastTimestamp:source.lastTimestamp,minutes:source.minutes,missingHours:conversion.hourly.missingIndexes.load_kw?.length??0,energyKwh:conversion.hourlyEnergyKwh,hourly:conversion.hourly};
  })};
 }
 if (!files) return undefined;
 if (!meters.size) return loadError('原表未找到可转换的分表负荷数据。');
 const sources = [...meters.keys()].sort().map(number => {
  const samples = meters.get(number)!;
  return { number, samples, source: inspectLoadSamples(samples) };
 });
 if (!period) {
  const latest = sources.map(({ source }) => source.lastTimestamp).sort().at(-1)!;
  const year = Number(latest.slice(0, 4));
  const month = Number(latest.slice(5, 7));
  period = {
   start: new Date(Date.UTC(year - 1, month, 1)).toISOString().slice(0, 10),
   endExclusive: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
  };
 }
 const batchPeriod = period;
 return {
  period: batchPeriod,
  files,
  meters: sources.map(({ number, samples, source }) => {
   const { conversion } = convertMeterSamples(samples, source, batchPeriod, rules);
   const { hourly, hourlyEnergyKwh } = conversion;
   const { firstTimestamp, lastTimestamp, minutes } = source;
   return { number, firstTimestamp, lastTimestamp, minutes, missingHours: hourly.missingIndexes.load_kw?.length ?? 0, energyKwh: hourlyEnergyKwh, hourly };
  }),
 };
}

export function createLoadWorkbookHost(){
 let workbook:WorkbookData|null=null,activeRules:RecognitionLoadRules|null=null;
 return (request:LoadWorkbookRequest):LoadWorkbookResponse=>{
  try{
   if(request.kind==='CLASSIFY_CONTENT'){
    if(request.entries.length>128||request.entries.reduce((n,e)=>n+e.bytes.byteLength,0)>67108864)return loadError('这批 Excel 太大，请分批核对。');
    const candidates:ExcelContentCandidate[]=[];const billDocuments=[];let cells=0;
    for(const entry of request.entries){
     const data=readLoadWorkbook(entry.name,new Uint8Array(entry.bytes));
     cells+=data.sheets.reduce((n,s)=>n+s.rows.reduce((m,r)=>m+r.length,0),0);
     if(cells>2000000)return loadError('这批 Excel 内容太多，请分批核对。');
     // Preserve the already supported vertical bill form, without a second main-thread workbook parse.
     const labels=new Set<string>();for(const sheet of data.sheets)for(const row of sheet.rows)for(const cell of row){const tag=/^(计量点编号|用电开始时间|用电结束时间)(?:\s|[：:]|$)/u.exec(cell.text.normalize('NFKC'));if(tag)labels.add(tag[1]!);}
     const tagged=labels.size===3;
     if(tagged&&data.sheets.length<=20){const pages=excelBillDocumentPages(data);if(isTaggedExcelBill(pages))billDocuments.push({fileName:entry.name,pages,...(entry.attachmentIndex!==undefined?{attachmentIndex:entry.attachmentIndex}:{})});}
     candidates.push(...classifyExcelWorkbook(entry.name,data,candidates.length).map(c=>({...c,source:{...c.source,...(entry.fileSha256?{fileSha256:entry.fileSha256}:{}),...(entry.containerFileName?{containerFileName:entry.containerFileName}:{}),...(entry.attachmentIndex!==undefined?{attachmentIndex:entry.attachmentIndex}:{})}})));
     if(candidates.length>256||candidates.reduce((n,c)=>n+c.samples.length+c.rows.length,0)>250000)return loadError('这批资料内容太多，请分批核对。');
    }
    return {id:request.id,ok:true,data:{...reconcileExcelCandidates(candidates),billDocuments}};
   }
   if(request.kind==='ARCHIVE'){
    if(!request.rules)return loadError('资料识别还没有准备好，请稍后重试。');
    return {id:request.id,ok:true,data:convertMeterLoadArchive(request.entries,request.meter,request.period,request.rules)};
   }
   if (request.kind === 'ARCHIVE_BATCH') {
    if (!request.rules) return loadError('资料识别还没有准备好，请稍后重试。');
    return { id: request.id, ok: true, data: convertMeterLoadBatch(request.entries, request.rules, request.period) };
   }
   if(request.kind==='READ'){
    workbook=null;activeRules=null;if(!request.rules)return loadError('资料识别还没有准备好，请稍后重试。');validateRecognitionLoad(request.rules);activeRules=request.rules;workbook=readLoadWorkbook(request.fileName,new Uint8Array(request.bytes),activeRules);
    return {id:request.id,ok:true,data:{sheets:workbook.sheets.map(s=>({name:s.name,rows:s.rows.length,columns:Math.max(0,...s.rows.slice(0,100).map(r=>r.length))}))}};
   }
   if(!workbook||!Number.isInteger(request.sheet)||!workbook.sheets[request.sheet])return loadError('请先选择Excel文件和工作表。');
   const sheet=workbook.sheets[request.sheet]!;
   if(request.kind==='PAGE'){
    if(!Number.isInteger(request.headerRow)||request.headerRow<0||request.headerRow>=sheet.rows.length||!Number.isInteger(request.page)||request.page<0)return loadError('请核对表头行和预览页码。');
    const totalPages=Math.max(1,Math.ceil((sheet.rows.length-request.headerRow-1)/50)),page=Math.min(request.page,totalPages-1),start=request.headerRow+1+page*50;
    const data:WorkbookPage={sheetName:sheet.name,header:sheet.rows[request.headerRow]!,rows:sheet.rows.slice(start,start+50).map((cells,i)=>({rowNumber:start+i+1,cells})),page,totalPages};return {id:request.id,ok:true,data};
   }
   if(!activeRules)return loadError('识别设置已更新，请重新读取文件。');
   if (request.kind === 'DETECT') {
    return { id: request.id, ok: true, data: detectLoadSheet(sheet, activeRules.fields, request.headerRow) };
   }
   if (request.kind === 'RECOGNIZE') {
    const samples = mapLoadWorksheet(sheet, request.mapping);
    const source = inspectLoadSamples(samples);
    if (request.options.dataType === 'ENERGY' && readsLikeMeter(samples)) return loadError('这列数字一直在增加，像是电表读数，请返回手动录入，核对数据类型和倍率。');
    const start = request.mapping.headerRow;
    const multiplier = request.options.dataType === 'CUMULATIVE'
     ? request.options.multiplier ?? loadMultiplier(sheet, start, sheet.rows.slice(start + 1)) ?? '' : '1';
    const options = { ...request.options, minutes: source.minutes, multiplier };
    validateRecognitionLoad(activeRules, request.mapping, options);
    const conversion = convertLoadIntervals(samples, options, request.period);
    return { id: request.id, ok: true, data: { conversion, source, options } };
   }
   validateRecognitionLoad(activeRules,request.mapping,request.options);
   const samples=mapLoadWorksheet(sheet,request.mapping,request.options.minutes),data=convertLoadIntervals(samples,request.options,request.period);return {id:request.id,ok:true,data:{...data,issues:data.issues.map(i=>({...i,sheet:sheet.name}))}};
  }catch(error){return {id:request.id,ok:false,issues:error instanceof LoadImportError?error.issues.map(i=>({...i,...(workbook&&'sheet' in request&&workbook.sheets[request.sheet]?{sheet:workbook.sheets[request.sheet]!.name}:{})})):[{severity:'ERROR',message:'读取未完成，请核对 Excel 文件和所选的列后重试。'}]};}
 };
}
const host=globalThis as unknown as {document?:unknown;postMessage?:(data:LoadWorkbookResponse)=>void;onmessage?:((event:MessageEvent<LoadWorkbookRequest>)=>void)};
if(typeof host.document==='undefined'&&typeof host.postMessage==='function'){const execute=createLoadWorkbookHost();host.onmessage=event=>host.postMessage!(execute(event.data));}
