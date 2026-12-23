import type { ModelCode } from './couplingTypes';
import { billZipMatchesMeter, type BillZipMeter } from './billZipIntake';
import type { LoadPeriod } from './loadWorkbookImport';

export interface MeterLoadConfirmation {
  name: string;
  locationText: string;
  models: ModelCode[];
}

export interface MeterBillMatch {
  meterNumber: string;
  bill: BillZipMeter;
}

export interface MeterBillReview {
  fileCount: number;
  matches: MeterBillMatch[];
  issues: string[];
}

export interface MeterBatchResult {
  proposalId?: string;
  individualOnly?: boolean;
  blocked?: { label:string; reason:string }[];
  proposalNumber?: number;
  rows: readonly (readonly [string, string])[];
  meters: {
    number: string;
    label: string;
    version: string;
    proposalId?: string;
    ordinal?: number;
    source?: 'MEASURED'|'GENERATED';
    billMonths: string[];
    rows: readonly (readonly [string, string])[];
  }[];
}

export async function splitMeterInputAttachments(files: readonly File[], isMeterLoad: (file: File) => Promise<boolean>) {
  let load: File | null = null;
  const bills: File[] = [];
  for (const file of files) {
    if (await isMeterLoad(file)) {
      if (load) throw Error('一次请选择一份负荷资料，可同时添加电费单。');
      load = file;
    } else {
      bills.push(file);
    }
  }
  return { load, bills };
}

export function matchMeterBills(bills: readonly BillZipMeter[], meterNumbers: readonly string[], period: LoadPeriod) {
  const matched = new Map<string, BillZipMeter[]>();
  const issues: string[] = [];
  for (const bill of bills) {
    const inPeriod = bill.months.filter(row => row.month >= period.start.slice(0, 7) && row.month < period.endExclusive.slice(0, 7));
    const outside = bill.months.filter(row => !inPeriod.includes(row));
    if (outside.length) issues.push(`票面尾号 ${bill.suffix} 的 ${outside.map(row => row.month).join('、')} 不在本次账期内。`);
    if (!inPeriod.length) continue;
    const candidates = meterNumbers.filter(number => billZipMatchesMeter(bill, number));
    if (candidates.length !== 1) {
      issues.push(`票面尾号 ${bill.suffix} 无法唯一匹配计量点，请核对完整表计编号。`);
      continue;
    }
    const number = candidates[0]!;
    matched.set(number, [...(matched.get(number) ?? []), { ...bill, months: inPeriod }]);
  }
  const matches: MeterBillMatch[] = [];
  for (const meterNumber of meterNumbers) {
    const billsForMeter = matched.get(meterNumber);
    if (!billsForMeter?.length) continue;
    const bill = billsForMeter[0]!;
    if (billsForMeter.length > 1 || new Set(bill.months.map(row => row.month)).size !== bill.months.length) {
      issues.push(`计量点尾号 ${meterNumber.slice(-4)} 有多份互相冲突的账单，请核对原件。`);
      continue;
    }
    matches.push({ meterNumber, bill });
  }
  return { matches, issues };
}

export function loadBatchDestinations(
  meters: readonly {number: string}[],
  points: readonly {number?: string | null; workspaceId: string}[],
): string[] | null {
  const indexed = new Map(points.map(point => [point.number, point.workspaceId]));
  if (points.length !== meters.length || indexed.size !== points.length) return null;
  const ids = meters.map(meter => indexed.get(meter.number));
  return ids.every(id => id !== undefined) && new Set(ids).size === ids.length ? ids : null;
}
