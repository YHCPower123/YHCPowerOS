import { expect, it } from 'vitest';
import { adoptBillBatch, explicitArchivePvInputs, savedBillBatchPoint } from './billBatchAdoption';
import { adoptBillZipRows, recordedBillArchiveConflicts, type BillZipConfirmation } from './billZipIntake';
import { emptyBill } from './couplingProjection';

const rows = (): BillZipConfirmation[] => ['110001','220001'].map((number,index)=>({
  meter:{key:number,number,suffix:'0001',months:[{month:'2026-10',totalKwh:String(index+1),bandKwh:[],bandPrices:[],sources:[]}]},
  ordinal:index+1,year:'2026',settings:{name:'合成验收',businessMonth:'2026-11',models:['PV']},
}));
it('resumes a failed batch without rewriting a previously saved distinct full meter number',async()=>{
  const saved=new Set<string>(),writes:string[]=[];let fail=true;
  const port={current:()=>true,persisted:async(row:BillZipConfirmation)=>saved.has(row.meter.number),
    adopt:async(row:BillZipConfirmation)=>{if(row.ordinal===2&&fail)throw Error('第二点失败');writes.push(row.meter.number);saved.add(row.meter.number);},
    completed:()=>{}};
  await expect(adoptBillBatch(rows(),port)).rejects.toThrow('第二点失败');
  expect([...saved]).toEqual(['110001']);
  fail=false;await adoptBillBatch(rows(),port);
  expect([...saved]).toEqual(['110001','220001']);expect(writes).toEqual(['110001','220001']);
});
it('does not write after the account or project changes during a read',async()=>{
  const saved=new Set<string>();let current=true;
  await expect(adoptBillBatch(rows(),{current:()=>current,persisted:async()=>{current=false;return false;},
    adopt:async row=>{saved.add(row.meter.number);},completed:()=>{}})).rejects.toThrow('项目或资料已变化');
  expect(saved.size).toBe(0);
});
it('rejects duplicate full meter numbers before any read or write',async()=>{
  const input=rows();input[1]!.meter.number=input[0]!.meter.number;let reads=0,writes=0;
  await expect(adoptBillBatch(input,{current:()=>true,persisted:async()=>{reads++;return false;},
    adopt:async()=>{writes++;},completed:()=>{}})).rejects.toThrow('计量点清单');
  expect([reads,writes]).toEqual([0,0]);
});
it('does not mark a point complete until its actual saved bill reads back',async()=>{
  const completed:string[]=[];
  await expect(adoptBillBatch(rows(),{current:()=>true,persisted:async()=>false,adopt:async()=>{},
    completed:row=>{completed.push(row.meter.number);}})).rejects.toThrow('保存读回未完成');
  expect(completed).toEqual([]);
});

it('checks saved billing settings while preserving an explicit transformer and complete asset-number identity',()=>{
  const row=rows()[0]!;row.meter.assetNumber='990001';
  Object.assign(row.meter.months[0]!,{basicChargeMethod:'CAPACITY',billingCapacityKva:'1250'});
  const adopted=adoptBillZipRows(emptyBill('2026-11'),row.meter)!;
  const saved={bill:adopted.bill,common:{businessMonth:'2026-11',meteringPoint:{name:'计量点1',number:'990001'},basicChargeMethod:'CAPACITY' as const,transformerCapacityKva:'800'}};
  expect(savedBillBatchPoint(saved,row)).toBe(true);
  expect(savedBillBatchPoint({...saved,common:{...saved.common,transformerCapacityKva:null}},row)).toBe(false);
  expect(savedBillBatchPoint({...saved,common:{...saved.common,basicChargeMethod:'DEMAND'}},row)).toBe(false);
  expect(savedBillBatchPoint({...saved,common:{...saved.common,businessMonth:'2026-12'}},row)).toBe(false);
  saved.bill.months.find(month=>month.month==='2026-10')!.totalKwh='500';
  expect(savedBillBatchPoint(saved,row)).toBe(false);
});

it('protects recorded changes without treating an unrecorded simulated maximum demand as an overwrite',()=>{
  const row=rows()[0]!;
  Object.assign(row.meter.months[0]!,{basicChargeMethod:'DEMAND',maxDemandKw:'20'});
  const bill=emptyBill('2026-11');delete bill.userEnergyEntered;
  bill.months.find(month=>month.month==='2026-10')!.billing={basicChargeMethod:'DEMAND',maximumDemandKw:'10'};
  expect(recordedBillArchiveConflicts(bill,row.meter,adoptBillZipRows(bill,row.meter)!)).toEqual([]);
  const actual=bill.months.find(month=>month.month==='2026-10')!;actual.totalKwh=actual.reportedTotalKwh='100';
  expect(recordedBillArchiveConflicts(bill,row.meter,adoptBillZipRows(bill,row.meter)!).length).toBeGreaterThan(0);
});

it('cannot treat a saved bill as complete if the explicit angle was dropped or replaced by a recommendation',()=>{
 const row=rows()[1]!;
 row.settings.modelInputs={PV:{tiltDeg:'0'}};
 const explicit=explicitArchivePvInputs(row.settings,['PV']);
 const bill=adoptBillZipRows(emptyBill('2026-11'),row.meter)!.bill;
 const saved={bill,common:{businessMonth:'2026-11',meteringPoint:{name:'计量点2',number:row.meter.number},
  basicChargeMethod:'DEMAND' as const,transformerCapacityKva:null}};
 expect(savedBillBatchPoint(saved,row,explicit)).toBe(false);
 expect(savedBillBatchPoint({...saved,modelInputs:{PV:{tiltDeg:'20.76'}}},row,explicit)).toBe(false);
 expect(savedBillBatchPoint({...saved,modelInputs:{PV:{tiltDeg:null}}},row,explicit)).toBe(false);
 expect(savedBillBatchPoint({...saved,modelInputs:{PV:{tiltDeg:0}}},row,explicit)).toBe(true);
 expect(savedBillBatchPoint({...saved,modelInputs:{PV:{tiltDeg:'0.00'}}},row,explicit)).toBe(true);
 expect(savedBillBatchPoint({...saved,modelInputs:{PV:{tiltDeg:'20.76'}}},row)).toBe(true);
});

it('accepts generated prices only in unprinted cells and checks the full ticket after load preparation',()=>{
 const row=rows()[0]!;
 Object.assign(row.meter.months[0]!,{totalKwh:'44640',bandKwh:['0','14880','14880','14880',null],
  bandPrices:[null,'1.12','0.73','0.36',null],basicChargeMethod:'CAPACITY',billingCapacityKva:'1250'});
 const bill=adoptBillZipRows(emptyBill('2026-11'),row.meter)!.bill;
 const saved={bill,common:{businessMonth:'2026-11',meteringPoint:{name:'计量点1',number:'110001'},basicChargeMethod:'CAPACITY' as const,transformerCapacityKva:'1250'}};
 const m=bill.months.find(v=>v.month==='2026-10')!;
 m.bandPrices[0]='0';m.origins!.bandPrices[0]='SIMULATED';
 m.bandPrices[4]='0';m.origins!.bandPrices[4]='SIMULATED';
 expect(savedBillBatchPoint(saved,row)).toBe(true);
 expect(m.origins!.bandPrices[0]).toBe('SIMULATED');
 m.bandPrices[1]='1.1201';expect(savedBillBatchPoint(saved,row)).toBe(false);
 m.bandPrices[1]='1.12';m.origins!.bandPrices[1]='SIMULATED';expect(savedBillBatchPoint(saved,row)).toBe(false);
 m.origins!.bandPrices[1]='USER';m.bandKwh[0]=null;expect(savedBillBatchPoint(saved,row)).toBe(false);
 m.bandKwh[0]='0';m.reportedTotalKwh='44641';expect(savedBillBatchPoint(saved,row)).toBe(false);
});
