/** What was read out of a file and can be used for a calculation: the bills of a meter, and its hourly load when that is complete. */
import { economicSum } from '../economicDecimal';
import { billZipBilling, type BillZipMeter, type BillZipReviewData } from '../billZipIntake';
import type { HourlyImport } from '../couplingImports';
import { couplingPeriods } from '../couplingPeriods';
import { newProjectBusinessMonth } from '../projectCreationDefaults';
import type { ProjectAiSeed } from '../projectAi';
import type { StorageDevice } from '../storageAssessment';
import { completeSingleMeterArchiveLoad } from '../singleMeterArchiveLoad';

export interface Material {
  file: string; /** As printed on the bill. Stays on this computer like the file itself. */ number: string; suffix: string; place?: string;
  /** The calculation uses the twelve months before this one. */ businessMonth: string;
  meter?: BillZipMeter; load?: HourlyImport;
}
/** The inputs of a calculation that is not started yet, or that `made` was started with. */
export interface Draft extends ProjectAiSeed {
  material?: Material; /** The calculation that was made from it. */ made?: string; /** Its inputs were written into that calculation. */ filled?: boolean;
  /** For storage: the unit that the user named, and that work goes on by day only. */ device?: StorageDevice; dayShift?: true;
  /** So that a second try makes nothing twice. */ operation?: string; record?: string;
}
export interface Reading { /** The attachments that were read. */ files: readonly string[]; materials: readonly Material[]; /** Why something in the file cannot be used. */ note?: string }

const next = (month: string) => { const at = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)); return at.toISOString().slice(0, 7); };
/** The usual month as long as it covers what was read; otherwise the one after the newest reading. */
export function monthFor(months: readonly string[], usual = newProjectBusinessMonth()): string {
  const { start, endExclusive } = couplingPeriods(usual).history, last = [...months].sort().at(-1);
  return !last || months.every(month => month >= start.slice(0, 7) && month < endExclusive.slice(0, 7)) ? usual : next(last);
}
const within = (businessMonth: string) => { const { start, endExclusive } = couplingPeriods(businessMonth).history; return (row: { month: string }) => row.month >= start.slice(0, 7) && row.month < endExclusive.slice(0, 7); };
/** A bill as it is needed later; names of the customer are not kept a second time. */
const kept = ({ customerName: _name, locationText: _place, ...meter }: BillZipMeter, businessMonth: string): BillZipMeter => ({ ...meter, months: meter.months.filter(within(businessMonth)) });

export function readingOf(file: string, review: BillZipReviewData): Omit<Reading, 'files'> {
  const loads = review.excelContent?.candidates.filter(row => row.kind === 'LOAD' && !row.duplicateOf) ?? [];
  const materials: Material[] = review.meters.filter(meter => meter.months.length).map(meter => {
    const businessMonth = monthFor(meter.months.map(row => row.month)), load = completeSingleMeterArchiveLoad(review, meter, businessMonth), place = meter.locationText?.trim();
    return { file, number: meter.number, suffix: meter.suffix, businessMonth, meter: kept(meter, businessMonth), ...(place ? { place } : {}), ...(load ? { load } : {}) };
  });
  if (materials.length || !loads.length) return { materials };
  const number = loads[0]!.identity.meterNumbers[0];
  if (!number) return { materials, note: '负荷表里没有写电表编号，不能确定是哪块电表的数据。请在测算页面的“负荷录入”里导入。' };
  const months = [...new Set(loads.flatMap(row => row.samples.map(sample => sample.timestamp.slice(0, 7))))], businessMonth = monthFor(months);
  const meter: BillZipMeter = { key: number, number, suffix: number.slice(-4), months: [] }, load = completeSingleMeterArchiveLoad({ ...review, meters: [meter] }, meter, businessMonth);
  return load ? { materials: [{ file, number, suffix: meter.suffix, businessMonth, load }] } : { materials, note: '负荷表不是一块电表完整的全年数据，不能直接用。请补齐后重新添加，或在测算页面的“负荷录入”里处理。' };
}

const amount = (value: string) => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
export const materialRows = (material: Material): readonly (readonly [string, string])[] => [['资料来自', `${material.file}，电表尾号 ${material.suffix}`],
  ...(material.meter?.months.length ? [['电费单', `${material.meter.months.length} 个月，合计 ${amount(economicSum(material.meter.months.map(row => row.totalKwh)).text())} kWh`] as const] : []),
  ...(material.load ? [['逐时负荷', '全年实测'] as const] : [])];
/** 受电容量, when the newest bill is charged by it. */
export const materialCapacity = (material?: Material) => material?.meter ? billZipBilling(material.meter.months).billingCapacityKva : null;
