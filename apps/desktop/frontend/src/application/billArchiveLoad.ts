import type { BillZipMonth, BillZipReviewData } from './billZipIntake';
import { Exact } from './economicDecimal';
import { inspectLoadSamples, loadBusinessMinute, loadError, type LoadSample } from './loadIntervalConversion';
import { mapLoadWorksheet, type LoadArchiveEntry, type WorkbookCell } from './loadWorkbookImport';
import { readLoadWorkbook } from './loadWorkbook.worker';

export interface BillArchiveLoadReview {
  reviewedSources?: {fileName:string;sheet:string;headerRow:number;startRow:number;endRow:number;fileSha256?:string}[];
  scope: 'FACTORY_AGGREGATE' | 'UNCONFIRMED';
  workbookCount: number;
  sourceRows: number;
  totalKwh: string;
  firstMonth: string;
  lastMonth: string;
  monthCount: number;
  matchedMonths: number;
  meterCount: number;
}

const clean = (value: string) => value.normalize('NFKC').replace(/\s+/gu, '');
const cellText = (cell: WorkbookCell | undefined) => clean(String(cell?.value ?? ''));
const columns = ['电力用户编码', '电力用户名称', '用电日期', '分时', '实际用电量(兆瓦时)'];

function completeBillMonth(row: BillZipMonth, lastDay: string) {
  const first = row.sources[0];
  const last = row.sources.at(-1);
  return first?.start === row.month + '-01' && last?.end === lastDay &&
    row.sources.slice(1).every((part, index) =>
      loadBusinessMinute(part.start + 'T00:00:00') - loadBusinessMinute(row.sources[index]!.end + 'T00:00:00') <= 1440);
}

export function reviewBillArchiveLoad(entries: LoadArchiveEntry[], bills: Pick<BillZipReviewData, 'meters' | 'unreadablePdfs'>): BillArchiveLoadReview | undefined {
  const reviewedSources:NonNullable<BillArchiveLoadReview['reviewedSources']>=[];
  const samples: LoadSample[] = [];
  const accounts = new Set<string>();
  const names = new Set<string>();
  let workbookCount = 0;
  for (const entry of entries) {
    const workbook = readLoadWorkbook(entry.name, new Uint8Array(entry.bytes));
    let recognized = false;
    for (const sheet of workbook.sheets) {
      const header = sheet.rows[0]?.map(cellText) ?? [];
      if (!header.includes(columns[4]!)) continue;
      if (columns.some(label => header.filter(value => label === value).length !== 1)) {
        return loadError('逐时电量表缺少唯一的电力用户、日期、时刻或用电量列。');
      }
      recognized = true;
      const [account, name, date, time, energy] = columns.map(label => header.indexOf(label)) as [number, number, number, number, number];
      const rows = sheet.rows.map((row, index) => {
        if (!index || !row.slice(0, header.length).some(cell => cell.excelError || cellText(cell))) return row;
        const accountId = cellText(row[account]);
        const customerName = cellText(row[name]);
        if (!accountId || !customerName || row[account]?.excelError || row[name]?.excelError) {
          return loadError('逐时电量表的电力用户资料不完整。', { file: entry.name, sheet: sheet.name, row: index + 1, column: account + 1 });
        }
        accounts.add(accountId);
        names.add(customerName);
        const cell = row[date];
        const compact = cellText(cell).match(/^(\d{4})(\d{2})(\d{2})$/u);
        if (!cell || !compact) return row;
        const normalized = row.slice();
        normalized[date] = { ...cell, value: compact.slice(1).join('-') };
        return normalized;
      });
      const mapped = mapLoadWorksheet({ ...sheet, rows }, {
        format: 'LONG', headerRow: 0,
        roles: header.map((_, i) => i === date ? 'DATE' : i === time ? 'TIME' : i === energy ? 'DATA' : 'IGNORE'),
      }, 60);
      reviewedSources.push({fileName:entry.name,sheet:sheet.name,headerRow:1,startRow:2,endRow:sheet.rows.length,...(entry.fileSha256?{fileSha256:entry.fileSha256}:{})});
      for (const sample of mapped) samples.push({ ...sample, file: entry.name, sheet: sheet.name });
    }
    if (recognized) workbookCount++;
  }
  if (!workbookCount) return undefined;
  const source = inspectLoadSamples(samples);
  if (source.minutes !== 60) return loadError('逐时电量表应使用整点记录，发现其他采样间隔。');

  const monthly = new Map<string, { hours: number; energy: Exact }>();
  for (const sample of samples) {
    const month = sample.timestamp.slice(0, 7);
    const row = monthly.get(month) ?? { hours: 0, energy: Exact.of('0') };
    if (sample.value !== null) {
      row.hours++;
      row.energy = row.energy.add(Exact.of(sample.value).mul('1000'));
    }
    monthly.set(month, row);
  }
  const { meters } = bills;
  const sameCustomer = meters.length > 0 && accounts.size === 1 && names.size === 1 &&
    meters.every(meter => names.has(clean(meter.customerName ?? '')));
  const contributingMeters = meters.every(meter => meter.months.some(row =>
    monthly.has(row.month) && Exact.of(row.totalKwh).compare('0') > 0));
  let matchedMonths = 0;
  let total = Exact.of('0');
  for (const [month, row] of monthly) {
    total = total.add(row.energy);
    if (!sameCustomer || bills.unreadablePdfs) continue;
    const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    if (row.hours !== days * 24) continue;
    const lastDay = month + '-' + days;
    const billsForMonth = meters.map(meter => meter.months.find(bill => bill.month === month));
    if (!billsForMonth.every(bill => bill && completeBillMonth(bill, lastDay))) continue;
    const billTotal = billsForMonth.reduce((subtotal, bill) => subtotal.add(bill!.totalKwh), Exact.of('0'));
    if (row.energy.compare(billTotal) === 0) matchedMonths++;
  }
  const scope = meters.length > 1 && contributingMeters && !source.absentSamples && matchedMonths === monthly.size
    ? 'FACTORY_AGGREGATE' : 'UNCONFIRMED';
  return {
    scope, reviewedSources, workbookCount, sourceRows: samples.length, totalKwh: total.text(), meterCount: meters.length,
    firstMonth: source.firstTimestamp.slice(0, 7), lastMonth: source.lastTimestamp.slice(0, 7),
    matchedMonths, monthCount: monthly.size,
  };
}
