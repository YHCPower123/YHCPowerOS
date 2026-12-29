import {excelBillDocumentPages} from './excelBillDocument';
import { billTouDailyHours, billTouMonths, type BillTouContext, type ProjectBillTou } from './couplingBillPeriods';
import { Exact } from './economicDecimal';
import type { ProjectAiSeed } from './projectAi';
import type { EnergyBillInput,ModelCode } from './couplingTypes';
import { billCellOrigin, billEnteredMonth } from './couplingBill';
import { copyFormal } from './simulationPresets';
import { MAX_RECOGNITION_FILE_BYTES } from '../infrastructure/projectFiles';
import type { BillArchiveLoadReview } from './billArchiveLoad';
import type { LoadArchiveBatch, LoadPeriod } from './loadWorkbookImport';
import type { MeterBatchResult, MeterBillReview } from './meterLoadIntake';
import type { ExcelContentReview } from './excelWorkbookContent';
import type {WorkbookAdoptionReview} from './excelStatisticsStaging';

interface BillSource {
  pdfSha256: string;
  page: number;
  start: string;
  end: string;
  file?: string;
  method?: 'TEXT' | 'OCR';
}

export interface BillZipMonth {
  month: string;
  totalKwh: string;
  bandKwh: (string | null)[];
  bandPrices: (string | null)[];
  /** The government fund the bill charges on its own line, already added to the prices. */
  includedFundCnyPerKwh?: string | null;
  sources: BillSource[];
  maxDemandKw?: string | null;
  demandSources?: BillSource[];
  basicChargeMethod?: 'CAPACITY' | 'DEMAND' | null;
  billingCapacityKva?: string | null;
  billingCapacitySources?: BillSource[];
  /** What the online recognition could not confirm, in plain words. */
  checks?: string[];
  /** What the user may want to know, without a reason to doubt the bill. */
  notes?: string[];
}

export interface BillZipMeter {
  key: string;
  number: string;
  suffix: string;
  assetNumber?: string | null;
  customerName?: string | null;
  locationText?: string | null;
  months: BillZipMonth[];
}

export interface BillZipReviewData {
  pdfFiles: number;
  duplicates: number;
  unreadablePdfs: number;
  /** `reason` says what does not fit; `kept` that the figures are among the meters all the same. */
  needsReview?: { file: string; page: number; reason?: string; kept?: true }[];
  /** Why the rest of the files was not read. */
  interrupted?: string;
  attachmentMembers?: { workbooks: number; images: number; other: number; workbookArchives: number[] };
  hourlyLoad?: BillArchiveLoadReview;
  hourlyLoadIssue?: string;
  excelContent?: ExcelContentReview;
  meters: BillZipMeter[];
  usage: { modelRequests: number; inputTokens: number; outputTokens: number; providerCostCny: string;
    wallSeconds: number; parserCpuSeconds: number };
}

export type BillZipConversationItem = {
  id: number;
  recognitionId?: string;
  exchangeId?: string;
  after: number | null;
  order?: number;
  projectId: string | null;
  fileNames: string[];
  objective: string;
  archiveIntent?: import('./assistantArchivePlan').ArchivePlanIntent;
  ownershipRound?: boolean;
  excelContent?: ExcelContentReview;
  workbookContext?: string;
  workbookAdoptions?:Record<string,WorkbookAdoptionReview>;
} & (
  | { phase: 'reading' | 'parsing' | 'load-parsing' | 'finished' | 'error'; message: string }
  | { phase: 'ready'; data: BillZipReviewData; error: string; adoptedKeys?: readonly string[]; batchSettings?: ProjectAiSeed; batchMeters?: BillZipBatchConfirmation['meters']; existingModels?: ModelCode[] }
  | { phase: 'load-ready'; data: LoadArchiveBatch | null; period: LoadPeriod; loadName?: string;
      bills?: MeterBillReview; suggestedLocation?: string; error: string }
  | { phase: 'load-running'; message: string }
  | { phase: 'load-result'; message: string; result: MeterBatchResult }
);

export interface BillZipConfirmation {
  meter: BillZipMeter;
  ordinal: number;
  year: string;
  settings: ProjectAiSeed;
}

export interface BillZipBatchConfirmation {
  meters: Omit<BillZipConfirmation, 'settings'>[];
  settings: ProjectAiSeed;
}

export interface BillArchiveAiReceipt {
  runId: string;
  outcome: 'MATCHED' | 'MISMATCH';
}

export function billArchiveAiReview(runId: string, meter: BillZipMeter, ruleVersion?: number | null) {
  return { runId, ruleVersion: ruleVersion ?? null, months: meter.months.map(({ month, totalKwh, bandKwh, maxDemandKw }) =>
    ({ month, totalKwh, bandKwh, maxDemandKw: maxDemandKw ?? null })) };
}

export function billArchiveHighestDemand(meter: BillZipMeter) {
  const readings = meter.months.filter(row => row.maxDemandKw != null && row.demandSources?.length);
  const peak = readings.reduce((highest, row) => {
    const demand = Exact.of(row.maxDemandKw!);
    return demand.compare(highest) > 0 ? demand : highest;
  }, Exact.of('0'));
  if (peak.compare('0') <= 0) return null;
  return {
    peakKw: peak.text(),
    months: readings.filter(row => peak.compare(row.maxDemandKw!) === 0).map(row => row.month),
    coverage: readings.length,
  };
}

export function billZipSelection(meter: BillZipMeter, year: string): BillZipMeter {
  const span=/^(\d{4}-\d{2}) 至 (\d{4}-\d{2})$/u.exec(year);
  return {...meter,months:meter.months.filter(row=>span ? row.month>=span[1]!&&row.month<=span[2]! : row.month.startsWith(year+'-'))};
}

export function billZipYears(meter: BillZipMeter) {
  return [...new Set(meter.months.map(row => row.month.slice(0, 4)))].sort().reverse();
}

export function billZipTotal(meter: BillZipMeter) {
  return meter.months.reduce((sum, row) => sum.add(row.totalKwh), Exact.of('0')).text();
}

export function billZipBilling(rows: readonly BillZipMonth[]) {
  const latest = rows.filter(row => row.basicChargeMethod != null).sort((a, b) => b.month.localeCompare(a.month))[0];
  const defaultBillingMethod = latest?.basicChargeMethod ?? undefined;
  const value = defaultBillingMethod === 'CAPACITY' ? latest?.billingCapacityKva : null;
  const capacity = value != null ? Exact.of(value) : null;
  return { defaultBillingMethod, billingCapacityKva: capacity && capacity.compare('0') > 0 ? capacity.text() : null };
}

export function rankBillZipMeters(meters: readonly BillZipMeter[], period?:string) {
  const years = [...new Set(meters.flatMap(billZipYears))].sort().reverse();
  const count = (year: string, complete: boolean) => meters.filter(meter => {
    const months = billZipSelection(meter, year).months.length;
    return complete ? months === 12 : months > 0;
  }).length;
  const year = period??years.sort((a, b) => count(b, true) - count(a, true) || count(b, false) - count(a, false))[0] ?? '';
  return meters.map(meter => {
    const selected = billZipSelection(meter, year);
    return { meter, year, complete: selected.months.length === 12, totalKwh: billZipTotal(selected) };
  }).sort((a, b) => Number(b.complete) - Number(a.complete) || Exact.of(b.totalKwh).compare(a.totalKwh))
    .map((entry, i) => ({ ...entry, ordinal: i + 1 }));
}

/** Imported months are already explicitly confirmed and carry an authoritative bill total. */
export function adoptBillZipRows(bill: EnergyBillInput, meter: BillZipMeter) {
  const rows = prepareBillZipRows(meter, bill.months.map(row => row.month), bill.touPlan);
  if (!rows.length) return null;
  const next = copyFormal(bill);
  const changes: string[] = [];
  const bands = ['尖', '峰', '平', '谷', '深谷'];
  const { defaultBillingMethod, billingCapacityKva } = billZipBilling(rows);
  for (const candidate of rows) {
    const row = next.months.find(month => month.month === candidate.month)!;
    row.origins ??= { totalKwh: billCellOrigin(row, 'totalKwh'),
      bandKwh: row.bandKwh.map((_, i) => billCellOrigin(row, 'bandKwh', i)),
      bandPrices: row.bandPrices.map((_, i) => billCellOrigin(row, 'bandPrices', i)) };
    const compare = (label: string, previous: string | null | undefined, value: string | null) => {
      if (previous == null || (value !== null && Exact.of(previous).compare(value) === 0)) return;
      changes.push(`${candidate.month} ${label}：${previous} → ${value ?? '清空'}`);
    };
    if (row.origins.totalKwh === 'USER') compare('总电量', row.totalKwh, candidate.totalKwh);
    row.reportedTotalKwh = row.totalKwh = candidate.totalKwh;
    row.origins.totalKwh = 'USER';
    for (let i = 0; i < 5; i++) {
      const energy = candidate.bandKwh[i] ?? null;
      const price = candidate.bandPrices[i] ?? null;
      if (energy !== null || row.origins.bandKwh[i] !== 'USER') {
        if (row.origins.bandKwh[i] === 'USER') compare(`${bands[i]}段电量`, row.bandKwh[i], energy);
        row.bandKwh[i] = energy;
        row.origins.bandKwh[i] = energy === null ? null : 'USER';
      }
      if (price !== null || row.origins.bandPrices[i] !== 'USER') {
        if (row.origins.bandPrices[i] === 'USER') compare(`${bands[i]}段单价`, row.bandPrices[i], price);
        row.bandPrices[i] = price;
        row.origins.bandPrices[i] = price === null ? null : 'USER';
      }
    }
    if (candidate.includedFundCnyPerKwh) row.includedFundCnyPerKwh = candidate.includedFundCnyPerKwh;
    else if (candidate.bandPrices.some(price => price !== null)) delete row.includedFundCnyPerKwh;
    const method = candidate.basicChargeMethod === undefined
      ? (candidate.maxDemandKw != null ? 'DEMAND' : null)
      : candidate.basicChargeMethod;
    if (method === 'CAPACITY') row.billing = { basicChargeMethod: 'CAPACITY' };
    if (method === 'DEMAND') {
      const maximumDemandKw = candidate.maxDemandKw ?? row.billing?.maximumDemandKw ?? null;
      compare('最大需量', row.billing?.maximumDemandKw, maximumDemandKw);
      row.billing = { basicChargeMethod: 'DEMAND', maximumDemandKw };
    }
  }
  next.userEnergyEntered = true;
  return { bill: next, rows, changes, billingCapacityKva, defaultBillingMethod: defaultBillingMethod ??
    (next.months.every(row => row.billing?.basicChargeMethod === 'DEMAND') ? 'DEMAND' : undefined) };
}

export function billZipDestination(meter: BillZipMeter, context: BillTouContext,
  points: readonly { workspaceId: string; number: string | null }[], rootNumber?: string | null) {
  const months = billTouMonths(context);
  if (!meter.months.length || meter.months.some(row => !months.includes(row.month))) return null;
  const matches = points.filter((point, index) =>
    billZipMatchesMeter(meter, point.number ?? (index === 0 ? rootNumber : null)));
  if (matches.length > 1) return null;
  const match = matches[0];
  return { workspaceId: match?.workspaceId ?? null };
}

export function billZipMatchesMeter(meter: BillZipMeter, number?: string | null) {
  return !!number && (meter.number === number || meter.assetNumber === number);
}

export function recordedBillMonth(bill: EnergyBillInput, month: string) {
  const row = bill.months.find(item => item.month === month);
  return !!row && (row.reportedTotalKwh != null || (!!bill.userEnergyEntered || !row.origins) && (
    billCellOrigin(row, 'totalKwh') === 'USER' && row.totalKwh != null || billEnteredMonth(row, bill.touPlan).total !== null));
}

/** Same recorded-input protection for individual and batch bill adoption. */
export function recordedBillArchiveConflicts(bill:EnergyBillInput,archive:BillZipMeter,adoption:NonNullable<ReturnType<typeof adoptBillZipRows>>){
  const saved=adoptBillZipRows({...bill,...(adoption.bill.touPlan?{touPlan:adoption.bill.touPlan}:{})},archive);
  const conflicts=saved?.changes.filter(change=>!change.includes('最大需量')||recordedBillMonth(bill,change.slice(0,7)))??[];
  for(const row of adoption.rows){
    const previous=bill.months.find(month=>month.month===row.month)?.billing?.basicChargeMethod;
    const next=row.basicChargeMethod??(row.basicChargeMethod===undefined&&row.maxDemandKw!=null?'DEMAND':null);
    if(previous&&next&&previous!==next&&recordedBillMonth(bill,row.month))conflicts.push(`${row.month} 计费方式不同`);
  }
  return conflicts;
}

export function prepareBillZipRows(meter: BillZipMeter, months: readonly string[], plan?: ProjectBillTou) {
  return meter.months.filter(row => months.includes(row.month)).map(row => {
    const hours = billTouDailyHours(plan, row.month);
    const requiresTouReview = row.bandKwh.some((amount, index) =>
      amount != null && Exact.of(amount).compare('0') > 0 && hours[index] === '0');
    return { ...row, requiresTouReview, bandKwh: row.bandKwh.slice() };
  });
}

export function readBillZipFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string' || !result.includes(',')) reject(Error('BILL_ZIP_INVALID'));
      else resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(Error('BILL_ZIP_INVALID'));
    reader.readAsDataURL(file);
  });
}

export const isBillArchive = (file: File) => /\.zip$/iu.test(file.name);
const billDocumentExtensions: Record<string, string> = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'application/pdf': '.pdf',
};
export const isBillDocument = (file: File) => /\.(?:pdf|png|jpe?g|webp|xlsx?)$/iu.test(file.name)
  || Object.hasOwn(billDocumentExtensions, file.type);

export function billFileProblem(files: readonly File[]) {
  const oversized = files.find(file => file.size > MAX_RECOGNITION_FILE_BYTES);
  if (oversized) return `「${oversized.name}」超过单个文件 5 MiB 上限。`;
  if (!files.length || files.some(file => !file.size)) return '请选择非空的电费单附件。';
  if (files.length === 1 && isBillDocument(files[0]!)) return '';
  if (!files.every(isBillArchive)) return '请发送一份图片、PDF、Excel 电费单，或一组 ZIP 电费单。';
  if (files.length > 4 || files.reduce((sum, file) => sum + file.size, 0) > 10 * 1024 * 1024)
    return '一次最多读取 4 个 ZIP，合计不超过 10 MiB。';
  return '';
}

export async function readBillFiles(files: readonly File[]) {
  return files.length === 1 && !isBillArchive(files[0]!)
    ? { archives: [], document: await readBillDocument(files[0]!) }
    : { archives: await Promise.all(files.map(readBillZipFile)) };
}

export async function readBillDocument(file: File) {
  const data = await readBillZipFile(file);
  if (!/\.xlsx?$/iu.test(file.name)) {
    const extension = billDocumentExtensions[file.type];
    const name = extension && !/\.(?:pdf|png|jpe?g|webp)$/iu.test(file.name)
      ? (file.name || '电费单') + extension : file.name;
    return { name, data };
  }
  const { readLoadWorkbook } = await import('./loadWorkbook.worker');
  const workbook = readLoadWorkbook(file.name, new Uint8Array(await file.arrayBuffer()));
  if (workbook.sheets.length > 20) throw Error('BILL_ZIP_LIMIT');
  const pages=excelBillDocumentPages(workbook);
  return { name: file.name, data, pages };
}
