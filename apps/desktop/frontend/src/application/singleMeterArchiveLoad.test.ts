import {expect,it} from 'vitest';
import {completeSingleMeterArchiveLoad,completePerMeterArchiveLoads,perMeterArchiveLoads,requiresMeasuredLoad,usesDistinctMeterSources} from './singleMeterArchiveLoad';
import type {BillZipReviewData,BillZipMeter} from './billZipIntake';
import type {ExcelContentCandidate} from './excelWorkbookContent';
import {couplingPeriods} from './couplingPeriods';
import {pvClassificationAxis} from './pvGenerationClassification';

it('uses a complete source explicitly bound to the full meter number, including genuine zeros',()=>{
 const meter:BillZipMeter={key:'synthetic',number:'SYN-METER-5432',suffix:'5432',months:[]};
 const samples=pvClassificationAxis(couplingPeriods('2027-01').history).map((timestamp,i)=>({timestamp,value:String(i%8),row:i+2,column:2}));
 const source:ExcelContentCandidate={id:'s',kind:'LOAD',scope:'METER',identity:{meterNumbers:[meter.number],customerCodes:[],customerNames:[]},source:{fileName:'load.xlsx',fileSha256:'a'.repeat(64),sheet:'load',headerRow:1,startRow:2,endRow:8761,headers:[]},samples,rows:[],issues:[],overlaps:[],
  load:{dataType:'POWER',unit:'kW',minutes:60,multiplier:'1'}};
 const data={meters:[meter],excelContent:{candidates:[source]}} as BillZipReviewData;
 const series=completeSingleMeterArchiveLoad(data,meter,'2027-01');
 expect(series?.origin).not.toBe('GENERATED');
 expect(series?.series.load_kw).toEqual(samples.map(row=>row.value));
 for(const invalid of [
   {...source,scope:'UNCONFIRMED' as const},{...source,scope:'FACTORY_AGGREGATE' as const},
   {...source,identity:{...source.identity,meterNumbers:['5432']}},
   {...source,identity:{...source.identity,meterNumbers:['OTHER-5432']}},
   {...source,samples:samples.slice(0,-1)},{...source,overlaps:['another-sheet']},
   {...source,source:{...source.source,fileSha256:undefined}},
 ])expect(completeSingleMeterArchiveLoad({...data,excelContent:{candidates:[invalid as ExcelContentCandidate]}},meter,'2027-01')).toBeNull();
});

it('keeps two independently identified 8760 curves separate and rejects an unbound or aggregate source',()=>{
 const meters=['SYN-A-1234','SYN-B-5678'].map(number=>({number,key:number,suffix:number.slice(-4),months:[]}));
 const axis=pvClassificationAxis(couplingPeriods('2027-01').history);
 const candidates:ExcelContentCandidate[]=meters.map((meter,index)=>({
  id:meter.number,kind:'LOAD',scope:'METER',identity:{meterNumbers:[meter.number],customerCodes:[],customerNames:[]},
  source:{fileName:'meter-'+index+'.xlsx',fileSha256:String(index+1).repeat(64),sheet:'load',headers:[],headerRow:1,startRow:2,endRow:8761},
  samples:axis.map((timestamp,i)=>({timestamp,row:i+2,column:2,value:i===0?'0':String((index+1)*10+i%8)})),rows:[],issues:[],overlaps:[],
  load:{dataType:'POWER',unit:'kW',minutes:60,multiplier:'1'},
 }));
 const data:BillZipReviewData={meters,excelContent:{candidates},pdfFiles:2,duplicates:0,unreadablePdfs:0,usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}};
 const one={...data,excelContent:{candidates:candidates.slice(0,1)}};
 expect(usesDistinctMeterSources(one)).toBe(true);
 for(const invalid of [undefined,{...candidates[1]!,samples:candidates[1]!.samples.slice(1)},
  {...candidates[1]!,overlaps:['other']},{...candidates[1]!,scope:'FACTORY_AGGREGATE' as const}]){
  const partial=perMeterArchiveLoads({...data,excelContent:{candidates:[candidates[0]!,...(invalid?[invalid]:[])]}},'2027-01');
  expect(partial?.meters.map(m=>m.number)).toEqual(['SYN-A-1234']);
 }
 expect(perMeterArchiveLoads({...one,meters:[meters[0]!,{...meters[1]!,assetNumber:meters[0]!.number}]},'2027-01')).toBeNull();
 const load=completePerMeterArchiveLoads(data,'2027-01');
 expect(load?.meters.map(row=>[row.number,...row.hourly.series.load_kw!.slice(0,3)])).toEqual([['SYN-A-1234','0','11','12'],['SYN-B-5678','0','21','22']]);
 expect(completePerMeterArchiveLoads({...data,excelContent:{candidates:candidates.slice(0,1)}},'2027-01')).toBeNull();
 expect(completePerMeterArchiveLoads({...data,excelContent:{candidates:candidates.map(row=>({...row,scope:'FACTORY_AGGREGATE'}))}},'2027-01')).toBeNull();
});

it('preserves explicit measured only constraints without treating a negation as one',()=>{
 for(const phrase of ['仅实测','只按实测做方案','不用模拟负荷','按逐时负荷测算'])expect(requiresMeasuredLoad(phrase)).toBe(true);
 for(const phrase of ['不用实测负荷，先出方案','不要求用实测负荷','按账单模拟'])expect(requiresMeasuredLoad(phrase)).toBe(false);
});
