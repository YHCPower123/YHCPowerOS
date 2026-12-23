import { expect, it } from 'vitest';
import { adoptBillZipRows, billArchiveAiReview, billArchiveHighestDemand, billZipDestination, billZipSelection, prepareBillZipRows, rankBillZipMeters, type BillZipMeter } from './billZipIntake';
import type { ProjectBillTou } from './couplingBillPeriods';

it('ranks comparable complete annual totals ahead of partial coverage and keeps numbering stable', () => {
  const meter = (suffix: string, kwh: string, count: number): BillZipMeter => ({
    key: suffix, number: suffix, suffix, months: Array.from({ length: count }, (_, i) => ({
      month: `2025-${String(i + 1).padStart(2, '0')}`, totalKwh: kwh, bandKwh: [], bandPrices: [], sources: [],
    })),
  });
  const input = [meter('2820', '10', 12), meter('8023', '11', 12), meter('8046', '500', 1), meter('8036', '10', 12)];
  expect(rankBillZipMeters(input).map(entry => [entry.meter.suffix, entry.ordinal, entry.totalKwh, entry.complete])).toEqual([
    ['8023', 1, '132', true], ['2820', 2, '120', true], ['8036', 3, '120', true], ['8046', 4, '500', false],
  ]);
});

it('prepares reviewed figures and shows sourced demand separately from transformer sizing', () => {
  const origin = { pdfSha256: 'source', page: 2, start: '2025-04-01', end: '2025-04-30' };
  const row = { totalKwh: '100', bandKwh: ['0', '20', '30', '50', null], bandPrices: [],
    sources: [origin], demandSources: [origin] };
  const selected = billZipSelection({ key: 'private-key', suffix: '8023', number: 'private-meter', months: [
    { ...row, month: '2025-04', maxDemandKw: '1480.00' },
    { ...row, month: '2025-05', maxDemandKw: null },
    { ...row, month: '2026-04', maxDemandKw: '2400' },
  ] }, '2025');
  expect(billArchiveHighestDemand(selected)).toEqual({
    peakKw: '1480', months: ['2025-04'], coverage: 1,
  });
  expect(billArchiveAiReview('run', selected, 5)).toEqual({ runId: 'run', ruleVersion: 5, months: [
    { month: '2025-04', totalKwh: '100', bandKwh: ['0', '20', '30', '50', null], maxDemandKw: '1480.00' },
    { month: '2025-05', totalKwh: '100', bandKwh: ['0', '20', '30', '50', null], maxDemandKw: null },
  ] });
});

it('keeps recognized bands in the staged draft and flags TOU conflicts without replacing them with total-only data', () => {
  const sample = { totalKwh: '100', bandKwh: ['10', '20', '30', '40', null],
    bandPrices: ['1', '0.8', '0.5', '0.2', null], sources: [] };
  const meter: BillZipMeter = { key: 'key', number: '12348023', suffix: '8023',
    months: [{ ...sample, month: '2025-06' }, { ...sample, month: '2026-06' }] };
  const plan: ProjectBillTou = { schemaVersion: 1, overrides: {},
    context: { countryCode: 'CN', businessMonth: '2026-01', provinceObjectId: null, cityObjectId: null, countyObjectId: null },
    source: { releaseId: 'id', priceAreaObjectId: 'id', periods: [
      { month: 6, dayTypeCode: 'ALL_DAYS', startMinute: 0, endMinute: 1440, tierCode: 'VALLEY', order: 0 },
    ] } };
  const [candidate] = prepareBillZipRows(billZipSelection(meter, '2025'), ['2025-06', '2026-06'], plan);
  expect(candidate).toMatchObject({ month: '2025-06', requiresTouReview: true, totalKwh: '100',
    bandKwh: sample.bandKwh, bandPrices: sample.bandPrices });
  expect(meter.months[0]?.bandKwh).toEqual(['10', '20', '30', '40', null]);
});

it('matches the complete meter number and only accepts bills in the project window', () => {
  const context: ProjectBillTou['context'] = {
    countryCode: 'CN', businessMonth: '2026-01', provinceObjectId: null, cityObjectId: null, countyObjectId: null,
  };
  const root = { workspaceId: 'root', number: null };
  const other = { workspaceId: 'other', number: '12348023' };
  const sample = { totalKwh: '100', bandKwh: [], bandPrices: [], sources: [] };
  const meter = { key: 'key', suffix: '8023', number: '00018023', months: [{ ...sample, month: '2025-12' }] };
  expect(billZipDestination(meter, context, [root, other], '00018023')).toEqual({ workspaceId: 'root' });
  expect(billZipDestination(meter, context, [root, other], '50018023')).toEqual({ workspaceId: null });
  expect(billZipDestination({ ...meter, number: '12348023' }, context, [root, other], '00018023')).toEqual({ workspaceId: 'other' });
  expect(billZipDestination({ ...meter, assetNumber: '0001SG8023' }, context, [root, other], '0001SG8023')).toEqual({ workspaceId: 'root' });
  expect(billZipDestination({ ...meter, assetNumber: other.number }, context, [root, other], '00018023')).toBeNull();
  expect(billZipDestination({ ...meter, months: [{ ...sample, month: '2026-01' }] }, context, [root], '00018023')).toBeNull();
});

it('uses the latest confirmed billing method as the default while preserving explicit monthly methods', () => {
  const sources: BillZipMeter['months'][number]['sources'] = [];
  const row = { totalKwh: '100', bandKwh: ['0', '20', '30', '50', null], bandPrices: [], sources };
  const original = { ...row, month: '2026-08', billing: { basicChargeMethod: 'CAPACITY' as const } };
  const target = { ...row, month: '2026-09' };
  const meter: BillZipMeter = { key: 'meter', number: '0001', suffix: '0001',
    months: [{ ...target, basicChargeMethod: 'DEMAND', maxDemandKw: '960.80' }] };
  const bill = { months: [original, target], tariffScope: {} } as unknown as Parameters<typeof adoptBillZipRows>[0];
  const accepted = adoptBillZipRows(bill, meter)!;
  expect(accepted.defaultBillingMethod).toBe('DEMAND');
  expect(accepted.bill.months.map(month => month.billing)).toEqual([
    { basicChargeMethod: 'CAPACITY' }, { basicChargeMethod: 'DEMAND', maximumDemandKw: '960.80' },
  ]);
  const capacity = adoptBillZipRows(bill, { ...meter, months: [{ ...target, basicChargeMethod: 'CAPACITY', maxDemandKw: '960.80' }] })!;
  expect(capacity.defaultBillingMethod).toBe('CAPACITY');
  expect(capacity.bill.months[1]?.billing).toEqual({ basicChargeMethod: 'CAPACITY' });

  const ambiguous = adoptBillZipRows(bill, { ...meter, months: [{ ...target, basicChargeMethod: null, maxDemandKw: '960.80' }] })!;
  expect(ambiguous.defaultBillingMethod).toBeUndefined();
  expect(ambiguous.bill.months[1]?.billing).toBeUndefined();
});

it('adopts billed kVA from the selected meter and uses no transformer value for demand billing', () => {
  const row = { totalKwh: '100', bandKwh: ['0', '20', '30', '50', null], bandPrices: [], sources: [] };
  const august = { ...row, month: '2026-08', basicChargeMethod: 'CAPACITY' as const, billingCapacityKva: '1250.00' };
  const september = { ...row, month: '2026-09', basicChargeMethod: 'DEMAND' as const, maxDemandKw: '950.55' };
  const meter: BillZipMeter = { key: 'meter', number: '0001', suffix: '0001', months: [august] };
  const bill = { months: [august, september], tariffScope: {} } as unknown as Parameters<typeof adoptBillZipRows>[0];
  expect(adoptBillZipRows(bill, meter)).toMatchObject({ defaultBillingMethod: 'CAPACITY', billingCapacityKva: '1250' });
  expect(adoptBillZipRows(bill, { ...meter, months: [august, september] })).toMatchObject({
    defaultBillingMethod: 'DEMAND', billingCapacityKva: null,
  });
});

it('keeps similar meter suffixes and different prices paired after reversing intake order', () => {
 const month='2025-06';
 const context: ProjectBillTou['context'] = {
  countryCode:'CN',businessMonth:'2026-01',provinceObjectId:null,cityObjectId:null,countyObjectId:null,
 };
 const touPlan:ProjectBillTou={schemaVersion:1,context,overrides:{},source:{
  releaseId:'source',priceAreaObjectId:'area',periods:[
   {month:6,dayTypeCode:'ALL_DAYS',startMinute:0,endMinute:1440,tierCode:'VALLEY',order:0},
  ],
 }};
 const meters:BillZipMeter[]=[
  {key:'a',number:'10108023',suffix:'8023',months:[{month,totalKwh:'100',bandKwh:[null,null,null,'100',null],bandPrices:[null,null,null,'0.40',null],sources:[]}]},
  {key:'b',number:'20208023',suffix:'8023',months:[{month,totalKwh:'200',bandKwh:[null,null,null,'200',null],bandPrices:[null,null,null,'0.85',null],sources:[]}]},
 ];
 const targets=meters.map(m=>({number:m.number,workspaceId:m.key}));
 const bill={months:[{month,totalKwh:null,bandKwh:Array(5).fill(null),bandPrices:Array(5).fill(null)}],touPlan} as unknown as Parameters<typeof adoptBillZipRows>[0];
 const rows=meters.slice().reverse().map(m=>{
  const key=billZipDestination(m,context,targets,null)?.workspaceId;
  const result=adoptBillZipRows(bill,m)!.bill.months[0]!;
  return [key,result.totalKwh,result.bandPrices[3],Number(result.bandKwh[3])*Number(result.bandPrices[3])];
 });
 expect(rows).toEqual([['b','200','0.85',170],['a','100','0.40',40]]);
 expect(rows.reduce((sum,item)=>sum+Number(item[3]),0)).toBe(210);
 expect(bill.months[0]!.totalKwh).toBeNull();
});
