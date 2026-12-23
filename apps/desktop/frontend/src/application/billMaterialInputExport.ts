import {billZipSelection} from './billZipIntake';
import {distinctMeterSources} from './singleMeterArchiveLoad';
import {convertLoadIntervals} from './loadIntervalConversion';
import {couplingPeriods} from './couplingPeriods';
import type {BillZipReviewData,BillZipBatchConfirmation} from './billZipIntake';
import type {ProjectInputPackageData,ProjectInputWorkbookData} from './projectInputWorkbook';
import {exportLoadRows} from './projectInputExportRows';
import {billTouLabels} from './couplingBillPeriods';
import {verifiedFactoryLoad} from './factoryLoadMaterial';

/** Use the last source month for a rolling history. No project location,
 * bill, allocation, weather or simulation is inferred from a workbook. */
function meterLoadInputExport(data:BillZipReviewData):ProjectInputPackageData{
 const rows=data.excelContent?.candidates.filter(c=>!c.duplicateOf)??[];
 if(!rows.length||data.pdfFiles||data.needsReview?.length||data.unreadablePdfs||
    data.hourlyLoad?.scope==='FACTORY_AGGREGATE'||rows.some(c=>c.kind!=='LOAD'||
    c.scope!=='METER'||c.identity.meterNumbers.length!==1||!c.identity.meterNumbers[0]?.trim()||
    !c.samples.length||!c.load||c.overlaps.length||c.issues.length||!/^[a-f0-9]{64}$/u.test(c.source.fileSha256??'')))
   throw Error('请先核对负荷表的完整表号、采样口径和来源。');
 const numbers=[...new Set(rows.map(c=>c.identity.meterNumbers[0]!))];
 const meters=numbers.map((number,i)=>{
  const sources=rows.filter(c=>c.identity.meterNumbers[0]===number);
  const options=sources[0]!.load!;
  const names=new Set(sources.flatMap(c=>c.identity.customerNames));
  if(names.size>1||sources.some(s=>JSON.stringify(s.load)!==JSON.stringify(options)))
    throw Error('同一表号有不同的户名或采样口径，请核对后再导出。');
  const samples=sources.flatMap(s=>s.samples.map(sample=>({...sample,file:s.source.fileName,sheet:s.source.sheet})));
  const last=samples.reduce((end,s)=>s.timestamp>end?s.timestamp:end,'');
  const date=new Date(last.slice(0,7)+'-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+1);
  const month=date.toISOString().slice(0,7);
  const measured=convertLoadIntervals(samples,options,couplingPeriods(month).history,true);
  return {identity:{name:[...names][0]||'负荷资料',region:'',scope:'计量点'+(i+1)+'（'+number+'）',
   snapshot:'原始采样',timescale:'以最后采样月为止的十二个月',simulationNote:'仅含原始负荷，未补齐缺测，未提供账单。'},
   bill:[],intervals:measured.intervals,load:exportLoadRows(month,measured.hourly).map(r=>({...r,origin:r.kw===null?'缺测' as const:'实测' as const}))};
 });
 return {meters,weather:null};
}

/** Read-only projection of reviewed originals; never creates a project or completes missing data. */
export function billMaterialInputExport(data:BillZipReviewData,confirmation:BillZipBatchConfirmation):ProjectInputPackageData{
 if(!confirmation.meters.length&&!data.meters.length)return meterLoadInputExport(data);
 const month=confirmation.settings.businessMonth;
 if(!month||!confirmation.meters.length)throw Error('请先核对资料的业务起点和计量点。');
 if(data.unreadablePdfs||data.needsReview?.length||data.excelContent?.candidates.some(c=>!c.duplicateOf&&c.kind!=='LOAD'))throw Error('还有尚未核对的资料，请先查看后再导出。');
 if(new Set(confirmation.meters.map(row=>row.meter.key)).size!==confirmation.meters.length)throw Error('计量点重复，请重新核对资料。');
 const emptyLoad=exportLoadRows(month,null);
 const identified=distinctMeterSources(data,true);
 if(identified&&(!identified.exclusive||data.hourlyLoad?.scope==='FACTORY_AGGREGATE'||
    [...identified.byMeter.keys()].some(id=>!confirmation.meters.some(m=>m.meter.number===id))))
   throw Error('表计归属或覆盖范围未核清，未导出混合来源。');
 const excluded=(data.attachmentMembers?.images??0)+(data.attachmentMembers?.other??0);
 const excludedNote=excluded?'另有 '+excluded+' 份图片或其他附件尚未识别，未计入本次导出。':'';
 const months=new Set(emptyLoad.map(r=>r.time.slice(0,7)));
 const meters:ProjectInputWorkbookData[]=confirmation.meters.map(row=>{
  const original=data.meters.find(m=>m.key===row.meter.key&&m.number===row.meter.number);
  const selected=original&&billZipSelection(original,row.year).months;
  if(!selected?.length||JSON.stringify(selected)!==JSON.stringify(row.meter.months)||selected.some(m=>!months.has(m.month)))throw Error('计量点或账期已变化，请重新核对资料。');
  const sources=identified?.byMeter.get(row.meter.number);
  const options=sources?.[0]?.load;
  if(sources?.some(s=>JSON.stringify(s.load)!==JSON.stringify(options)))throw Error('同一表的采样口径需要核对。');
  const measured=options&&sources?convertLoadIntervals(sources.flatMap(s=>s.samples.map(sample=>({...sample,
    file:s.source.fileName,sheet:s.source.sheet}))),options,couplingPeriods(month).history,true):null;
  const methods=new Set(selected.map(m=>m.basicChargeMethod));
  const billing=methods.size===1&&methods.has('CAPACITY')?'容量计费':methods.size===1&&methods.has('DEMAND')?'需量计费':selected.some(m=>m.basicChargeMethod)?'按账期分别核对':undefined;
  return {identity:{name:confirmation.settings.name||'账单资料',region:confirmation.settings.locationText||original?.locationText||'',scope:'计量点'+row.ordinal,meterNumber:row.meter.number,...(billing?{billing}:{}),snapshot:'原始资料识别，尚未建项或测算',timescale:'原始业务年月',simulationNote:'缺测留空；账单分档保留原值，尚未与地区时段校核。账单计费容量不代表实物变压器容量；需量参考为原账单最大需量，不代表计费需量。'+excludedNote},
   bill:selected.flatMap(m=>[{month:m.month,meter:row.meter.number,note:'原始账单合计',band:'合计',energyKwh:m.totalKwh,rate:null,energyOrigin:'用户录入／导入',rateOrigin:'—'},
    ...billTouLabels.map((band,i)=>({month:m.month,meter:row.meter.number,note:'原始账单分档',band,energyKwh:m.bandKwh[i]??null,rate:m.bandPrices[i]??null,energyOrigin:'用户录入／导入',rateOrigin:'用户录入／导入'}))]),
   originalBillingReferences:selected.map(m=>({month:m.month,method:m.basicChargeMethod??null,capacityKva:m.billingCapacityKva??null,maxDemandKw:m.maxDemandKw??null})),load:measured?exportLoadRows(month,measured.hourly).map(r=>({...r,origin:r.kw===null?'缺测' as const:'实测' as const})):emptyLoad,
   ...(measured?{intervals:measured.intervals}:{})};
 });
 const factory=identified?null:verifiedFactoryLoad(data,month,confirmation.meters.map(row=>row.meter.number));
 if(factory){
  const rows=exportLoadRows(month,factory.load).map(r=>({...r,origin:r.kw===null?'缺测' as const:'实测' as const}));
  meters.push({identity:{name:confirmation.settings.name||'账单资料',region:confirmation.settings.locationText||'',scope:'全厂合计负荷',snapshot:'原始逐时负荷',timescale:'原始业务年月',simulationNote:'全厂范围，未分摊至单表。尚未确认拟建光储接入范围，不能据此推算单表收益。'},bill:[],load:rows,intervals:factory.intervals});
 }
 return {meters,weather:null};
}
