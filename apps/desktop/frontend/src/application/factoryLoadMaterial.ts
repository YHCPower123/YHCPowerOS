import type {BillZipReviewData} from './billZipIntake';
import type {HourlyImport} from './couplingImports';
import {convertLoadIntervals} from './loadIntervalConversion';
import {couplingPeriods} from './couplingPeriods';
import {Exact} from './economicDecimal';
export interface FactoryLoadMaterial {
 load:HourlyImport;
 coveredMeterNumbers:string[];
 sources:{fileName:string;sheet:string;headerRow:number;startRow:number;endRow:number;fileSha256:string}[];
 measuredHours:number;
 missingHours:number;
}
export function verifiedFactoryLoad(data:BillZipReviewData,businessMonth:string,meters:readonly string[]):(FactoryLoadMaterial&{intervals:import('./loadIntervalConversion').IntervalEvidence[]})|null{
 const loads=data.excelContent?.candidates.filter(c=>c.kind==='LOAD'&&!c.duplicateOf)??[];
 if(!loads.length){if(data.hourlyLoad)throw Error('逐时负荷原始记录尚未读入，请核对后再采用。');return null;}
 const review=data.hourlyLoad,verified=review?.reviewedSources;
 const unique=new Set(meters),original=new Set(data.meters.map(m=>m.number));
 if(!meters.length||unique.size!==meters.length||unique.size!==original.size||meters.some(m=>!original.has(m)))throw Error('全厂负荷的数据覆盖计量点已变化，请重新核对。');
 if(review?.scope!=='FACTORY_AGGREGATE'||!verified?.length||loads.some(c=>!c.load||c.overlaps.length||c.scope==='METER'||!verified.some(s=>s.fileSha256&&s.fileSha256===c.source.fileSha256&&s.fileName===c.source.fileName&&s.sheet===c.source.sheet&&s.headerRow===c.source.headerRow&&s.startRow<=c.source.startRow&&s.endRow>=c.source.endRow)))throw Error('负荷范围或重复时段尚未核清，请先核对后再采用。');
 const options=loads[0]!.load!;
 if(loads.some(c=>JSON.stringify(c.load)!==JSON.stringify(options)))throw Error('负荷的时段或单位不同，请先分别核对。');
 const samples=loads.flatMap(c=>c.samples.map(row=>({...row,file:c.source.fileName,sheet:c.source.sheet})));
 if(samples.length!==review.sourceRows)throw Error('负荷记录与已核对范围不一致，请重新核对。');
 const {hourly,intervals,hourlyEnergyKwh}=convertLoadIntervals(samples,options,couplingPeriods(businessMonth).history,true);
 if(Exact.of(hourlyEnergyKwh).compare(review.totalKwh)!==0)throw Error('负荷合计与已核对资料不一致，请重新核对。');
 const measuredHours=hourly.series.load_kw!.filter(v=>v!==null).length;
 return {load:hourly,intervals,coveredMeterNumbers:[...meters],sources:loads.map(({source:s})=>({fileName:s.fileName,sheet:s.sheet,headerRow:s.headerRow,startRow:s.startRow,endRow:s.endRow,fileSha256:s.fileSha256!})),measuredHours,missingHours:hourly.timestamps.length-measuredHours};
}
