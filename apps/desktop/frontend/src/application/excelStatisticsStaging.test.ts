import {it,expect} from 'vitest';
import {stageExcelStatistics,normaliseWorkbookBill} from './excelStatisticsStaging';
import type {ExcelContentCandidate} from './excelWorkbookContent';
import type {EnergyBillInput} from './couplingTypes';
const bill=():EnergyBillInput=>({tariffScope:{voltageLevel:'',userCategory:'',userType:'',billingMode:'',taxIncluded:''},loadPolicy:null,spotNodeId:null,
 months:[{month:'2026-01',totalKwh:'99',bandKwh:[null,'40',null,null,null],bandPrices:[null,'0.8',null,null,null]}]});
const candidate=(kind:ExcelContentCandidate['kind']='PRICE'):ExcelContentCandidate=>({id:'x',kind,identity:{meterNumbers:['METER-1'],customerCodes:[],customerNames:[]},
 source:{fileName:'合成.xlsx',sheet:'数据',headerRow:1,startRow:2,endRow:2,headers:[]},issues:[],samples:[],overlaps:[],
 rows:[{month:'2026-01',totalKwh:null,bandKwh:[null,null,null,null,null],bandPrices:[null,'1.1',null,'0',null],cost:null,row:2}]});
it('stages price-only evidence without creating energy totals, changing unprovided fields or mutating the input',()=>{
 const original=bill();const staged=stageExcelStatistics(original,candidate(),'METER-1');
 expect(staged.bill.months[0]).toMatchObject({totalKwh:'99',bandKwh:[null,'40',null,null,null],bandPrices:[null,'1.1',null,'0',null]});
 expect(staged.changes).toContain('2026-01 峰电价：0.8 → 1.1');expect(original).toEqual(bill());
});
it('requires the selected target to match explicit full-meter identity and rejects unknown/duplicate evidence',()=>{
 expect(()=>stageExcelStatistics(bill(),candidate(),'METER-2')).toThrow('计量点');
 expect(()=>stageExcelStatistics(bill(),{...candidate(),duplicateOf:'other'},'METER-1')).toThrow('重复');
 expect(()=>stageExcelStatistics(bill(),candidate('UNKNOWN'),'METER-1')).toThrow('核对');
 expect(()=>stageExcelStatistics(bill(),{...candidate(),scope:'FACTORY_AGGREGATE'},'METER-1')).toThrow('全厂');
});
it('does not use out-of-window data or derive a total from incomplete bands',()=>{
 const c=candidate('ENERGY');c.rows[0]!.bandKwh=[null,'5',null,null,null];c.rows[0]!.bandPrices.fill(null);
 expect(stageExcelStatistics(bill(),c,'METER-1').bill.months[0]!.totalKwh).toBe('99');
 c.rows[0]!.month='2025-01';expect(()=>stageExcelStatistics(bill(),c,'METER-1')).toThrow('账期');
});
it('separates new values, existing user conflicts and numerically identical values for one clear decision',()=>{
 const original=bill();original.months[0]!.origins={totalKwh:'USER',bandKwh:[null,'USER',null,null,null],bandPrices:[null,'USER',null,null,null]};
 const c=candidate();c.rows[0]!.bandPrices=[null,'0.80','0.6','0',null];
 const staged=stageExcelStatistics(original,c,'METER-1');
 expect(staged.edits.map(e=>[e.label,e.status])).toEqual([['峰电价','SAME'],['平电价','NEW'],['谷电价','NEW']]);
 c.rows[0]!.bandPrices[1]='1.1';expect(stageExcelStatistics(original,c,'METER-1').edits[0]!.status).toBe('CONFLICT');
 expect(original).toMatchObject({months:[{bandPrices:[null,'0.8',null,null,null]}]});
});
it('normalises only imported energy months using the same bill entry rules and preserves real zero',()=>{
 const original=bill(),c=candidate('ENERGY');c.rows[0]!.totalKwh='0';c.rows[0]!.bandKwh.fill(null);c.rows[0]!.bandPrices.fill(null);
 const staged=stageExcelStatistics(original,c,'METER-1');
 expect(normaliseWorkbookBill(staged.bill,new Set(staged.months)).months[0]!.totalKwh).toBe('0');
 c.rows[0]!.totalKwh=null;c.rows[0]!.bandKwh[1]='5';
 expect(()=>normaliseWorkbookBill(stageExcelStatistics(original,c,'METER-1').bill,new Set(staged.months))).toThrow('分时时段');
 expect(normaliseWorkbookBill(original,new Set()).months[0]!.totalKwh).toBe('99');
});
it('protects measured values from unconfirmed replacement',()=>{
 const original=bill();original.months[0]!.origins={totalKwh:'MEASURED',bandKwh:[null,'MEASURED',null,null,null],bandPrices:[null,'USER',null,null,null]};
 const c=candidate('ENERGY');c.rows[0]!.bandKwh[1]='5';
 expect(stageExcelStatistics(original,c,'METER-1').edits.find(e=>e.label==='峰电量')?.status).toBe('CONFLICT');
});
it('new real evidence matching a simulated number remains an adoption rather than a duplicate',()=>{
 const original=bill();original.months[0]!.origins={totalKwh:'SIMULATED',bandKwh:[null,'SIMULATED',null,null,null],bandPrices:[null,'PLATFORM',null,null,null]};
 const c=candidate();c.rows[0]!.bandPrices=[null,'0.80',null,null,null];expect(stageExcelStatistics(original,c,'METER-1').edits[0]!.status).toBe('NEW');
});
