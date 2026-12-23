import {expect,it} from 'vitest';
import {billMaterialInputExport} from './billMaterialInputExport';
import type {BillZipReviewData,BillZipBatchConfirmation} from './billZipIntake';
import {renderProjectInputWorkbook} from './projectInputWorkbook';
import * as XLSX from 'xlsx';

const meter=(number:string)=>({key:number,number,suffix:number,months:[{month:'2026-01',totalKwh:'10.125',bandKwh:[null,'6.125','4','0',null],bandPrices:[null,'1.00123','0.5','0',null],sources:[{pdfSha256:'synthetic',page:1,start:'2026-01-01',end:'2026-01-31'}]}]});
const data=():BillZipReviewData=>({pdfFiles:2,duplicates:0,unreadablePdfs:0,meters:[meter('SYN1'),meter('SYN2')],usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}});
const confirmation=(d:BillZipReviewData):BillZipBatchConfirmation=>({settings:{name:'合成原件导出',businessMonth:'2026-11'},meters:d.meters.map((meter,i)=>({meter,ordinal:i+1,year:'2026'}))});
it('exports original per-meter bills with missing loads, real zeros and no simulated allocation',()=>{
 const d=data(),before=JSON.stringify(d),out=billMaterialInputExport(d,confirmation(d));
 expect(out.weather).toBeNull();expect(out.meters).toHaveLength(2);
 expect(out.meters[0]!.bill.find(r=>r.band==='谷')).toMatchObject({energyKwh:'0',rate:'0'});
 expect(out.meters[0]!.bill.find(r=>r.band==='尖')).toMatchObject({energyKwh:null,rate:null});
 expect(out.meters.every(m=>m.load.length===8760&&m.load.every(r=>r.kw===null&&r.origin==='缺测'))).toBe(true);
 expect(JSON.stringify(d)).toBe(before);
});
it('keeps verified factory hourly data in its own workbook and converts MWh only through the original interval adapter',()=>{
 const d=data();d.hourlyLoad={scope:'FACTORY_AGGREGATE',reviewedSources:[{fileName:'synthetic.xlsx',sheet:'逐时电量',fileSha256:'a'.repeat(64),headerRow:1,startRow:2,endRow:2}],workbookCount:1,sourceRows:1,totalKwh:'125',firstMonth:'2026-01',lastMonth:'2026-01',monthCount:1,matchedMonths:1,meterCount:2};
 d.excelContent={candidates:[{id:'load',kind:'LOAD',source:{fileName:'synthetic.xlsx',sheet:'逐时电量',fileSha256:'a'.repeat(64),headerRow:1,startRow:2,endRow:2,headers:[]},identity:{meterNumbers:[],customerCodes:[],customerNames:[]},scope:'FACTORY_AGGREGATE',issues:[],rows:[],overlaps:[],samples:[{timestamp:'2026-01-01T00:00:00',value:'0.125',row:2,column:1}],load:{dataType:'ENERGY',unit:'MWh',minutes:60,multiplier:'1'}}]};
 const out=billMaterialInputExport(d,confirmation(d));
 expect(out.meters).toHaveLength(3);expect(out.meters.slice(0,2).every(m=>m.load.every(r=>r.kw===null))).toBe(true);
 const factory=out.meters[2]!;expect(factory.identity.scope).toContain('全厂合计');expect(factory.bill).toHaveLength(0);
 expect(factory.load.find(r=>r.time==='2026-01-01T00:00:00')).toMatchObject({kw:'125',origin:'实测'});
 expect(factory.load.filter(r=>r.kw!==null)).toHaveLength(1);
 d.excelContent.candidates[0]!.overlaps=['another'];expect(()=>billMaterialInputExport(d,confirmation(d))).toThrow();
 d.excelContent.candidates[0]!.overlaps=[];d.excelContent.candidates[0]!.scope='METER';expect(()=>billMaterialInputExport(d,confirmation(d))).toThrow();
});
it('retains known billing references and rejects unrepresented mixed blocks or duplicate meters',()=>{
 const d=data();Object.assign(d.meters[0]!.months[0]!,{basicChargeMethod:'CAPACITY',billingCapacityKva:'1250'});
 const out=billMaterialInputExport(d,confirmation(d));expect(out.meters[0]!.identity.billing).toBe('容量计费');expect(out.meters[0]!.identity.transformerKva).toBeUndefined();expect(out.meters[0]!.monthlyReferences).toBeUndefined();expect(out.meters[0]!.originalBillingReferences?.[0]).toEqual({month:'2026-01',method:'CAPACITY',capacityKva:'1250',maxDemandKw:null});
 const book=XLSX.read(renderProjectInputWorkbook(out.meters[0]!),{type:'array'});
 const rows=XLSX.utils.sheet_to_json<unknown[]>(book.Sheets['基础信息']!,{header:1,defval:null});
 expect(rows.some(r=>r[0]==='2026-01'&&r[1]==='容量计费'&&r[2]===1250)).toBe(true);
 expect(rows.some(r=>r[2]==='账单计费容量（kVA）'&&r[3]==='原账单最大需量（kW）')).toBe(true);
 const c=confirmation(d);c.meters.push(c.meters[0]!);expect(()=>billMaterialInputExport(d,c)).toThrow();
 d.excelContent={candidates:[{id:'price',kind:'PRICE',source:{fileName:'price.xlsx',sheet:'价格',headerRow:0,startRow:1,endRow:1,headers:[]},identity:{meterNumbers:[],customerCodes:[],customerNames:[]},issues:[],rows:[],samples:[],overlaps:[]}]};expect(()=>billMaterialInputExport(d,confirmation(d))).toThrow();
});

it.each(['0',null])('roundtrips observed energy, peak, source and gaps to the delivered workbook with sample %s',value=>{
 const d=data();
 const source={fileName:'synthetic.xlsx',sheet:'15分钟',fileSha256:'b'.repeat(64),headerRow:1,startRow:2,endRow:5};
 d.hourlyLoad={scope:'FACTORY_AGGREGATE',reviewedSources:[source],workbookCount:1,sourceRows:4,totalKwh:value===null?'0':'40',firstMonth:'2026-01',lastMonth:'2026-01',monthCount:1,matchedMonths:1,meterCount:2};
 d.excelContent={candidates:[{id:'load',kind:'LOAD',source:{...source,headers:[]},identity:{meterNumbers:[],customerCodes:[],customerNames:[]},scope:'FACTORY_AGGREGATE',issues:[],rows:[],overlaps:[],
 samples:['10','20',value,'10'].map((v,i)=>({timestamp:'2026-01-01T00:'+String(i*15).padStart(2,'0')+':00',value:v,row:i+2,column:2})),load:{dataType:'ENERGY',unit:'kWh',minutes:15,multiplier:'1'}}]};
 const factory=billMaterialInputExport(d,confirmation(d)).meters[2]!;
 const book=XLSX.read(renderProjectInputWorkbook(factory),{type:'array'});
 const rows=XLSX.utils.sheet_to_json<unknown[]>(book.Sheets['原始采样']!,{header:1,defval:null});
 expect(rows).toHaveLength(5);
 expect(rows[3]!.slice(1,7)).toEqual([value===null?null:0,'kWh',15,'synthetic.xlsx','15分钟',4]);
 expect(rows[1]!.slice(7,11)).toEqual([40,value===null?75:100,value===null?null:40,80]);
 expect(factory.load.find(r=>r.time==='2026-01-01T00:00:00')?.kw).toBe(value===null?null:'40');
});

it('exports independently identified meter samples without inference across the batch',()=>{
 const d=data();
 d.excelContent={candidates:d.meters.map((m,index)=>({id:m.number,kind:'LOAD' as const,
  source:{fileName:m.number+'.xlsx',sheet:'合成',fileSha256:'e'.repeat(64),headerRow:1,startRow:2,endRow:2,headers:[]},
  identity:{meterNumbers:[m.number],customerCodes:[],customerNames:[]},scope:'METER' as const,
  issues:[],rows:[],overlaps:[],samples:[{timestamp:'2026-01-01T00:00:00',value:String(7+index),row:2,column:2}],
  load:{dataType:'ENERGY' as const,unit:'kWh' as const,minutes:60 as const,multiplier:'1'}}))};
 const rows=billMaterialInputExport(d,confirmation(d)).meters;
 expect(rows.map(r=>r.load.find(h=>h.time==='2026-01-01T00:00:00')?.kw)).toEqual(['7','8']);
 d.excelContent.candidates[1]!.identity.meterNumbers=['unknown'];
 expect(()=>billMaterialInputExport(d,confirmation(d))).toThrow();
});
it.each(['0',null])('exports without any bill and roundtrips energy, peak, source and gaps to the delivered workbook with sample %s',value=>{
 const d=data();
 const source={fileName:'synthetic.xlsx',sheet:'15分钟',fileSha256:'b'.repeat(64),headerRow:1,startRow:2,endRow:5};
 d.meters=[];d.pdfFiles=0;
 d.excelContent={candidates:[{id:'load',kind:'LOAD',source:{...source,headers:[]},identity:{meterNumbers:['77777001'],customerCodes:[],customerNames:[]},scope:'METER',issues:[],rows:[],overlaps:[],
 samples:['10','20',value,'10'].map((v,i)=>({timestamp:'2026-01-01T00:'+String(i*15).padStart(2,'0')+':00',value:v,row:i+2,column:2})),load:{dataType:'ENERGY',unit:'kWh',minutes:15,multiplier:'1'}}]};
 const factory=billMaterialInputExport(d,{settings:{},meters:[]}).meters[0]!;
 expect(factory.bill).toEqual([]);
 const book=XLSX.read(renderProjectInputWorkbook(factory),{type:'array'});
 const rows=XLSX.utils.sheet_to_json<unknown[]>(book.Sheets['原始采样']!,{header:1,defval:null});
 expect(rows).toHaveLength(5);
 expect(rows[3]!.slice(1,7)).toEqual([value===null?null:0,'kWh',15,'synthetic.xlsx','15分钟',4]);
 expect(rows[1]!.slice(7,11)).toEqual([40,value===null?75:100,value===null?null:40,80]);
 expect(factory.load.find(r=>r.time==='2026-01-01T00:00:00')?.kw).toBe(value===null?null:'40');
 d.excelContent.candidates[0]!.identity.meterNumbers=[];
 expect(()=>billMaterialInputExport(d,{meters:[],settings:{}})).toThrow();
});
