import { describe, expect, it } from 'vitest';
import { loadBatchDestinations, matchMeterBills, splitMeterInputAttachments } from './meterLoadIntake';
import type { BillZipMeter } from './billZipIntake';

describe('AI meter load intake', () => {
  const imported = [{number:'0004276'}, {number:'0004280'}];
  it('maps the entire archive by exact asset number, regardless of list order', () => {
    expect(loadBatchDestinations(imported, [
      {number:'0004280',workspaceId:'main'}, {number:'0004276',workspaceId:'second'},
    ])).toEqual(['second','main']);
  });
  it('rejects the entire mapping when a meter is missing or matches only a suffix', () => {
    expect(loadBatchDestinations(imported, [
      {number:'0004280',workspaceId:'main'}, {number:'4276',workspaceId:'other'},
    ])).toBeNull();
  });
  it('rejects an incomplete or ambiguous project scope', () => {
    expect(loadBatchDestinations(imported, [
      {number:'0004280',workspaceId:'main'}, {number:'0004280',workspaceId:'other'},
    ])).toBeNull();
    expect(loadBatchDestinations(imported, [{number:'0004276',workspaceId:'main'}])).toBeNull();
  });
});

it('keeps the load ZIP out of the bill attachment limits when the bill ZIP comes first', async () => {
  const load = new File([new Uint8Array(6 * 1024 * 1024)], '欧斐.zip');
  const bill = new File(['bill'], '原始电费单.zip');
  expect(await splitMeterInputAttachments([bill, load], async file => file === load))
    .toEqual({ load, bills: [bill] });
});

it('consults content evidence for a standalone workbook instead of deciding load from its filename or ZIP suffix',async()=>{
  const load=new File(['power sequence'],'电费统计.xlsx');
  const price=new File(['monthly prices'],'逐时负荷.xlsx');
  const seen:File[]=[];
  const result=await splitMeterInputAttachments([price,load],async file=>{seen.push(file);return file===load;});
  expect(seen).toEqual([price,load]);
  expect(result).toEqual({load,bills:[price]});
});

const invoice = (suffix: string, assetNumber: string, months: string[]): BillZipMeter => ({
  key: suffix, number: 'settlement-' + suffix, suffix, assetNumber,
  months: months.map(month => ({ month, totalKwh: '100', bandKwh: [], bandPrices: [], sources: [] })),
});

it('matches bill asset numbers and carries both years within the same project window', () => {
  const batch = matchMeterBills([
    invoice('8036', '0004280', ['2025-10', '2025-11', '2026-01', '2026-07']),
    invoice('8046', '0004247', ['2025-12', '2026-06']),
  ], ['0004247', '0004280'], { start: '2025-11-01', endExclusive: '2026-11-01' });
  expect(batch.matches.map(({ meterNumber, bill }) => [meterNumber, bill.suffix, bill.months.map(row => row.month)]))
    .toEqual([['0004247', '8046', ['2025-12', '2026-06']], ['0004280', '8036', ['2025-11', '2026-01', '2026-07']]]);
  expect(batch.issues).toEqual([expect.stringContaining('2025-10')]);
});

it('does not pair suffix-only bills or choose between two settlements on one asset', () => {
  const batch = matchMeterBills([
    invoice('8036', '0004280', ['2026-06']),
    invoice('8046', '0004280', ['2026-07']),
    invoice('8023', '4247', ['2026-07']),
  ], ['0004247', '0004280'], { start: '2025-11-01', endExclusive: '2026-11-01' });
  expect(batch.matches).toEqual([]);
  expect(batch.issues).toEqual(expect.arrayContaining([expect.stringContaining('8023'), expect.stringContaining('4280')]));
});
