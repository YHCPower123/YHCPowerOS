import {assistantBoundary} from './assistantIntent';
import type {BillZipReviewData,BillZipMeter} from './billZipIntake';
import type {HourlyImport} from './couplingImports';
import {couplingPeriods} from './couplingPeriods';
import {convertLoadIntervals} from './loadIntervalConversion';
import type {LoadArchiveBatch} from './loadWorkbookImport';
import type {ExcelContentCandidate} from './excelWorkbookContent';

export function requiresMeasuredLoad(objective:string){
 return assistantBoundary(objective,'ATTACHMENT').measuredOnly||objective.split(/[，。；,;\n]/u).some(clause=>{
  if(/(?:不(?:用|必|要求|需要|采用|使用|按)|无需)[^，]{0,8}(?:实测|逐时)/u.test(clause))return false;
  return /(?:只|仅)(?:能|允许|采用|使用|按|用|接受)?(?:各表|独立)?实测|(?:禁止|不要|不用|不得|不允许|不能)(?:使用|采用|用)?模拟|(?:用|采用|使用|基于|按)[^，]{0,25}(?:实测|逐时)(?:用电)?负荷|(?:实测|逐时)(?:用电)?负荷.{0,15}(?:出方案|测算)/u.test(clause);
 });
}

export function hasArchiveLoad(data:BillZipReviewData){
 return !!data.hourlyLoad||!!data.hourlyLoadIssue||!!data.excelContent?.candidates.some(row=>!row.duplicateOf&&row.kind==='LOAD');
}

/** An equal energy total, a file name or a suffix cannot prove meter identity. */
export function completeSingleMeterArchiveLoad(data:BillZipReviewData,meter:BillZipMeter,businessMonth:string):HourlyImport|null{
 if(data.meters.length!==1||data.meters[0]?.number!==meter.number||data.hourlyLoadIssue||data.hourlyLoad?.scope==='FACTORY_AGGREGATE')return null;
 const rows=data.excelContent?.candidates.filter(row=>row.kind==='LOAD'&&!row.duplicateOf)??[];
 const first=rows[0];
 if(!first?.load||rows.some(row=>row.scope!=='METER'||row.identity.meterNumbers.length!==1||
    ![meter.number,meter.assetNumber].includes(row.identity.meterNumbers[0]!)||!!row.overlaps.length||
    !row.source.fileSha256||!/^[a-f0-9]{64}$/u.test(row.source.fileSha256)||JSON.stringify(row.load)!==JSON.stringify(first.load)))return null;
 try{
  const {hourly}=convertLoadIntervals(rows.flatMap(row=>row.samples),first.load,couplingPeriods(businessMonth).history);
  if(hourly.origin==='GENERATED'||hourly.requiresConfirmation||hourly.timestamps.length!==8760||
     hourly.series.load_kw?.length!==8760||hourly.series.load_kw.some(value=>value===null))return null;
  return hourly;
 }catch{return null;}
}


// A regional or whole-site source never establishes ownership of a meter.
// A suspect region invalidates only the owners it could actually belong to.
export function distinctMeterSources(data:BillZipReviewData,allowSingle=false){
 const meters=data.meters;
 if(meters.length<(allowSingle?1:2)||meters.some(m=>!m.number||m.number!==m.number.trim())||
    new Set(meters.map(m=>m.number)).size!==meters.length)return null;
 const rows=data.excelContent?.candidates.filter(row=>!row.duplicateOf)??[];
 const byMeter=new Map<string,ExcelContentCandidate[]>(),excluded=new Set<string>();
 let exclusive=true;
 for(const row of rows){
  if(row.kind!=='LOAD'||row.scope!=='METER'){exclusive=false;continue;}
  const ids=row.identity.meterNumbers;
  const matches=meters.filter(m=>ids.some(n=>!!n&&(m.number===n||m.assetNumber===n)));
  if(matches.length!==1||ids.length!==1||row.overlaps.length||!row.load||
     !row.source.fileSha256||!/^[a-f0-9]{64}$/u.test(row.source.fileSha256)){
   matches.forEach(m=>excluded.add(m.number));exclusive=false;continue;
  }
  const owner=matches[0]!.number;
  byMeter.set(owner,[...(byMeter.get(owner)??[]),row]);
 }
 for(const number of excluded)byMeter.delete(number);
 return byMeter.size?{exclusive,byMeter}:null;
}
export function usesDistinctMeterSources(data:BillZipReviewData){
 return !!distinctMeterSources(data);
}
export function perMeterArchiveLoads(data:BillZipReviewData,businessMonth:string,allRequired=false):LoadArchiveBatch|null{
 const scoped=distinctMeterSources(data);
 if(!scoped||allRequired&&(!scoped.exclusive||data.hourlyLoadIssue||data.hourlyLoad?.scope==='FACTORY_AGGREGATE'))return null;
 const period=couplingPeriods(businessMonth).history;
 const batch:LoadArchiveBatch={period,files:0,meters:[]},files=new Set<string>();
 for(const [number,sources] of scoped.byMeter){
  const options=sources[0]!.load!;
  if(sources.some(src=>JSON.stringify(src.load)!==JSON.stringify(options)))continue;
  try{
   const {hourly,hourlyEnergyKwh}=convertLoadIntervals(sources.flatMap(src=>src.samples),options,period);
   if(hourly.origin==='GENERATED'||hourly.requiresConfirmation||hourly.timestamps.length!==8760||
      hourly.series.load_kw?.length!==8760||hourly.series.load_kw.some(value=>value===null))continue;
   batch.meters.push({number,hourly,minutes:options.minutes,missingHours:0,energyKwh:hourlyEnergyKwh,
     firstTimestamp:hourly.timestamps[0]!,lastTimestamp:hourly.timestamps.at(-1)!});
   sources.forEach(row=>files.add(row.source.fileSha256!));
  }catch{/* An incomplete source is never adopted as a measured curve. */}
 }
 batch.files=files.size;
 return !batch.meters.length||allRequired&&batch.meters.length!==data.meters.length?null:batch;
}
// Whole-project consumers still require a closed, complete set.
export function completePerMeterArchiveLoads(data:BillZipReviewData,businessMonth:string){
 return perMeterArchiveLoads(data,businessMonth,true);
}
