import {expect,it} from 'vitest';
import * as XLSX from 'xlsx';
import {createLoadWorkbookHost} from './loadWorkbook.worker';

const bytes=(sheets:Record<string,unknown[][]>)=>{
 const book=XLSX.utils.book_new();for(const [name,rows]of Object.entries(sheets))XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),name);
 return XLSX.write(book,{type:'array',bookType:'xlsx'}) as ArrayBuffer;
};
const classify=(sheets:Record<string,unknown[][]>,name='任意名字.xlsx')=>{
 const result=createLoadWorkbookHost()({id:1,kind:'CLASSIFY_CONTENT',entries:[{name,bytes:bytes(sheets)}]} as any);
 expect(result.ok).toBe(true);return (result as any).data;
};
const power=[['表计资产编号','日期时间','有功功率（kW）'],['SYN-001','2026-01-01 00:00',0],['SYN-001','2026-01-01 00:15',20],['SYN-001','2026-01-01 00:30',null]];

it('classifies timestamped power from content and retains the raw unit, interval, null and true zero',()=>{
 const review=classify({数据:power},'月度电费.xlsx');const candidate=review.candidates[0];
 expect(candidate).toMatchObject({kind:'LOAD',load:{dataType:'POWER',unit:'kW',minutes:15},identity:{meterNumbers:['SYN-001']}});
 expect(candidate.samples.map((x:any)=>x.value)).toEqual(['0','20',null]);
 expect(candidate.source).toMatchObject({fileName:'月度电费.xlsx',sheet:'数据',headerRow:1,startRow:2,endRow:4});
 expect(candidate.samples[0].timestamp).toBe('2026-01-01T00:00:00');
});
it('recognizes interval MWh with compact dates as load without mistaking a customer account for a meter',()=>{
 const review=classify({逐时:[['电力用户编码','电力用户名称','用电日期','分时','实际用电量（兆瓦时）'],['ACCOUNT','合成企业','20260101','00:00','0.01'],['ACCOUNT','合成企业','20260101','01:00','0.02']]});
 expect(review.candidates[0]).toMatchObject({kind:'LOAD',load:{dataType:'ENERGY',unit:'MWh',minutes:60},identity:{customerCodes:['ACCOUNT'],meterNumbers:[]}});
});
it('separates monthly energy, price-only and billing evidence; prices alone are not a complete bill or hourly load',()=>{
 const review=classify({月电量:[['账期','用电量(kWh)'],['2026-01',100]],月电价:[['账期','峰电价(元/kWh)','谷电价(元/kWh)'],['2026-01','1.1','0.3']],账单:[['账期','计量点编号','用电量(kWh)','应付电费(元)'],['2026-01','SYN-001',100,70]]});
 expect(review.candidates.map((x:any)=>x.kind)).toEqual(['ENERGY','PRICE','BILL']);
 expect(review.candidates[1].rows[0]).toMatchObject({month:'2026-01',bandPrices:[null,'1.1',null,'0.3',null]});
});
it('splits mixed blocks and retains duplicate sources without making them count twice',()=>{
 const review=classify({混合:[...power,[],['账期','用电量(kWh)'],['2026-01',100]],重复:power});
 expect(review.candidates.map((x:any)=>x.kind)).toEqual(['LOAD','ENERGY','LOAD']);
 expect(review.candidates[1].source).toMatchObject({sheet:'混合',headerRow:6,startRow:7,endRow:7});
 expect(review.candidates[2].duplicateOf).toBe(review.candidates[0].id);
 expect(review.candidates[0].overlaps).toContain(review.candidates[1].id);
});
it.each([
 [['日期时间','负荷'],['2026-01-01 00:00',1],['2026-01-01 01:00',2]],
 [['日期时间','功率(kW)'],['2026-01-01 00:00',1],['2026-01-01 00:20',2]],
 [['说明','值'],['不明确',3]],
].map(rows=>({rows})))('keeps unclear units, unsupported intervals and unknown content pending review without guessing',({rows})=>{
 const review=classify({待核:rows});expect(review.candidates[0]).toMatchObject({kind:'UNKNOWN'});expect(review.candidates[0].issues.length).toBeGreaterThan(0);
});
it('uses identical content classification for the same workbook alone and as an unpacked ZIP member',()=>{
 const content=bytes({数据:power});const host=createLoadWorkbookHost();
 const one=host({id:1,kind:'CLASSIFY_CONTENT',entries:[{name:'原表.xlsx',bytes:content}]} as any) as any;
 const zipped=host({id:2,kind:'CLASSIFY_CONTENT',entries:[{name:'资料/原表.xlsx',bytes:content}]} as any) as any;
 expect(one.ok).toBe(true);expect(zipped.ok).toBe(true);
 const strip=(v:any)=>({kind:v.kind,identity:v.identity,samples:v.samples,load:v.load,rows:v.rows});
 expect(strip(one.data.candidates[0])).toEqual(strip(zipped.data.candidates[0]));
});
it('keeps the established two-header load export and groups actual full meter IDs without splitting an aggregate',()=>{
 const c=classify({原表:[['表计资产编号','数据时间','有功功率(kW)'],[null,null,'总'],
 ['0001','2026-01-01 00:00',1],['0002','2026-01-01 00:00',10],['0001','2026-01-01 00:15',2],['0002','2026-01-01 00:15',20]]}).candidates;
 expect(c.map((x:any)=>[x.kind,x.identity.meterNumbers,x.samples.map((s:any)=>s.value)])).toEqual([['LOAD',['0001'],['1','2']],['LOAD',['0002'],['10','20']]]);
 expect(c[0].source.startRow).toBe(3);
});
it.each(['用电量(万kWh)','峰电价(元/万kWh)','费用(万元)','发电量(kWh)','上网电价(元/kWh)'])('does not treat an unsupported scale or energy direction as user consumption: %s',label=>{
 expect(classify({表:[['账期',label],['2026-01',2]]}).candidates[0].kind).toBe('UNKNOWN');
});
it('retains explicit factory scope for monthly totals and rejects a year without a month',()=>{
 expect(classify({表:[['月份','全厂合计用电量(kWh)'],['2026-01',100]]}).candidates[0]).toMatchObject({kind:'ENERGY',scope:'FACTORY_AGGREGATE'});
 expect(classify({表:[['月份','用电量(kWh)'],[2026,100]]}).candidates[0].kind).toBe('UNKNOWN');
});
it('preserves the existing tagged Excel bill handoff for the local native bill reader',()=>{
 const result=classify({账单:[['计量点编号','METER-1'],['用电开始时间','2026-01-01'],['用电结束时间','2026-01-31'],['用电量(kWh)',100]]});
 expect(result.billDocuments[0].pages[0]).toContain('计量点编号：METER-1');
 expect(result.billDocuments[0].pages[0]).toContain('用电开始时间：20260101');
});

it('does not discard records whose meter ID is missing while accepting the others',()=>{
 const rows=[...power,['','2026-01-01 00:45',9]];
 expect(classify({数据:rows}).candidates[0].kind).toBe('UNKNOWN');
});

import {recognitionFileDigest} from './dataRecognitionPlugin';
import {billMaterialInputExport} from './billMaterialInputExport';
it('keeps source-only interval workbooks independent all the way through export',async()=>{
 const rows=(n:string,gap:boolean)=>[['表计资产编号','日期时间','实际用电量（kWh）'],
  ...[10,20,gap?null:0,10].map((v,i)=>[n,'2026-01-01 00:'+String(i*15).padStart(2,'0'),v])];
 const content=bytes({'零值':rows('77777001',false),'缺测':rows('77777002',true)});
 const entry={name:'source.xlsx',bytes:content,fileSha256:await recognitionFileDigest(content)};
 const result=createLoadWorkbookHost()({id:1,kind:'CLASSIFY_CONTENT',entries:[entry]} as any);
 expect(result.ok).toBe(true);
 const excelContent=(result as any).data;
 expect(excelContent.candidates).toMatchObject([{scope:'METER',kind:'LOAD',issues:[],overlaps:[]},{scope:'METER',kind:'LOAD',issues:[],overlaps:[]}]);
 const meters=billMaterialInputExport({excelContent,pdfFiles:0,duplicates:0,unreadablePdfs:0,meters:[],
  usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}},{meters:[],settings:{}}).meters;
 expect(meters.map(m=>m.intervals?.[0]?.coveragePercent)).toEqual([100,75]);
 expect(meters.map(m=>m.intervals?.[0]?.completeKwh)).toEqual(['40',null]);
});
