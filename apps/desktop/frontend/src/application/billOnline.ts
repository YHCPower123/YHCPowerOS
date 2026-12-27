import { Exact } from './economicDecimal';
import type { BillZipMeter, BillZipMonth, BillZipReviewData } from './billZipIntake';

/** A page as the online recognition gets it: a picture, or the text a file already holds. */
export type BillPage = { image: string } | { text: string };

/** One bill as the platform returns it. `checks` says in plain words what has to be looked at. */
export interface OnlineBill {
  meterNumber: string | null;
  assetNumber: string | null;
  month: string | null;
  start: string | null;
  end: string | null;
  totalKwh: string | null;
  bandKwh: (string | null)[];
  bandPrices: (string | null)[];
  maxDemandKw: string | null;
  basicChargeMethod: 'CAPACITY' | 'DEMAND' | null;
  billingCapacityKva: string | null;
  pages: number[];
  checks: string[];
}

export interface BillFile { file: string; sha256: string; pages: BillPage[] }

/** Pages sent in one request. */
export const BILL_PAGES_PER_REQUEST = 6;
const HIDDEN = '（已隐去）';
const PRIVATE_LABEL = '(?:结算户名|用户名称|客户名称|单位名称|户名|用电地址|联系地址|邮寄地址|地址|联系人|联系电话|手机号码?|电话|开户银行|开户行|银行账号|银行帐号|纳税人识别号|统一社会信用代码)';
const PRIVATE_VALUE = new RegExp(`(${PRIVATE_LABEL}[ \\t]*(?:[：:][ \\t]*|[ \\t]+))(\\S.*?)(?=[ \\t]{2,}|[ \\t]+[^\\s：:]{2,12}[：:]|$)`, 'gmu');
const COMPANY = /[\u4e00-\u9fffA-Za-z0-9（）()·]{2,40}(?:有限责任公司|股份有限公司|有限公司|集团公司|工厂|加工厂)/gu;
const SUPPLIER = /电力|供电|电网|售电|配电/u;
const ADDRESS = /(?:[\u4e00-\u9fff]{2,8}(?:省|自治区))?[\u4e00-\u9fff]{2,8}市[\u4e00-\u9fff]{1,10}(?:区|县|市|镇|路|街)\S*/gu;

/** Leaves out who the customer is and where, which recognising the numbers does not need. */
export function hideCustomer(text: string): string {
  const found = new Set<string>();
  const labelled = text.replace(PRIVATE_VALUE, (_all, label: string, value: string) => {
    if (value.length >= 4) found.add(value);
    return label + HIDDEN;
  });
  let result = labelled;
  for (const value of found) result = result.replaceAll(value, HIDDEN);
  return result.replace(COMPANY, name => SUPPLIER.test(name) ? name : HIDDEN)
    .replace(ADDRESS, place => SUPPLIER.test(place) ? place : HIDDEN);
}

/** Pages with text a person could read; anything else has to be looked at as a picture. */
export function readableBillText(text: string): boolean {
  return text.replace(/\s/gu, '').length >= 40 && /电/u.test(text) && /\d/u.test(text);
}

function wrong(...bill: OnlineBill[]): string[] {
  return [...new Set(bill.flatMap(row => row.checks))];
}

function sameNumbers(one: BillZipMonth, other: BillZipMonth): boolean {
  const values = (row: BillZipMonth) => [row.totalKwh, ...row.bandKwh].map(value => value == null ? null : Exact.of(value).text());
  return values(one).join() === values(other).join();
}

function overlapping(one: BillZipMonth, other: BillZipMonth): boolean {
  return one.sources.some(a => other.sources.some(b => a.start <= b.end && b.start <= a.end));
}

function agreed<T>(one: T | null | undefined, other: T | null | undefined): T | null {
  return one != null && one === other ? one : null;
}

function samePrice(one: string | null | undefined, other: string | null | undefined): string | null {
  return one != null && other != null && Exact.of(one).compare(other) === 0 ? one : null;
}

/** Two bills for parts of one month. */
function together(one: BillZipMonth, other: BillZipMonth): BillZipMonth {
  const demand = one.maxDemandKw != null && other.maxDemandKw != null
    ? Exact.of(one.maxDemandKw).max(other.maxDemandKw).text() : null;
  const capacity = samePrice(one.billingCapacityKva, other.billingCapacityKva);
  const checks = [...new Set([...one.checks ?? [], ...other.checks ?? []])];
  return {
    month: one.month,
    totalKwh: Exact.of(one.totalKwh).add(other.totalKwh).text(),
    bandKwh: one.bandKwh.map((value, i) => {
      const added = other.bandKwh[i];
      return value != null && added != null ? Exact.of(value).add(added).text() : null;
    }),
    bandPrices: one.bandPrices.map((value, i) => samePrice(value, other.bandPrices[i])),
    sources: [...one.sources, ...other.sources],
    maxDemandKw: demand,
    demandSources: demand === null ? [] : [one, other].filter(row => Exact.of(row.maxDemandKw!).compare(demand) === 0)
      .flatMap(row => row.demandSources ?? []),
    basicChargeMethod: one.basicChargeMethod == null ? other.basicChargeMethod ?? null
      : other.basicChargeMethod == null ? one.basicChargeMethod : agreed(one.basicChargeMethod, other.basicChargeMethod),
    billingCapacityKva: capacity,
    billingCapacitySources: capacity === null ? [] : [...one.billingCapacitySources ?? [], ...other.billingCapacitySources ?? []],
    ...(checks.length ? { checks } : {}),
  };
}

/** What was read of one document, in the form the rest of the app uses. */
export function onlineBillReview(document: BillFile, bills: readonly OnlineBill[]): BillZipReviewData {
  const meters: BillZipMeter[] = [];
  const needsReview: { file: string; page: number }[] = [];
  for (const bill of bills) {
    if (bill.month === null || bill.totalKwh === null) {
      needsReview.push({ file: document.file, page: bill.pages[0]! });
      continue;
    }
    const sources = [{ pdfSha256: document.sha256, page: bill.pages[0]!, start: bill.start ?? `${bill.month}-01`,
      end: bill.end ?? `${bill.month}-28`, file: document.file, method: 'image' in document.pages[bill.pages[0]! - 1]! ? 'OCR' as const : 'TEXT' as const }];
    const number = bill.meterNumber ?? bill.assetNumber ?? '';
    const checks = wrong(bill);
    meters.push({
      key: number || `${document.sha256}:${meters.length}`, number, suffix: number.slice(-4), assetNumber: bill.assetNumber,
      customerName: null, locationText: null,
      months: [{
        month: bill.month, totalKwh: bill.totalKwh, bandKwh: bill.bandKwh, bandPrices: bill.bandPrices, sources,
        maxDemandKw: bill.maxDemandKw, demandSources: bill.maxDemandKw === null ? [] : sources,
        basicChargeMethod: bill.basicChargeMethod, billingCapacityKva: bill.billingCapacityKva,
        billingCapacitySources: bill.billingCapacityKva === null ? [] : sources,
        ...(checks.length ? { checks } : {}),
      }],
    });
  }
  return { ...emptyBillReview(), pdfFiles: 1, unreadablePdfs: meters.length || needsReview.length ? 0 : 1, needsReview, meters };
}

export function emptyBillReview(): BillZipReviewData {
  return { pdfFiles: 0, duplicates: 0, unreadablePdfs: 0, meters: [], usage: { modelRequests: 0, inputTokens: 0,
    outputTokens: 0, providerCostCny: '0', wallSeconds: 0, parserCpuSeconds: 0 } };
}

/** Several documents as one: the same bill counts once, two parts of a month are added. */
export function joinBillReviews(reviews: readonly BillZipReviewData[]): BillZipReviewData {
  const result = { ...emptyBillReview(), needsReview: reviews.flatMap(review => review.needsReview ?? []) };
  const meters = new Map<string, BillZipMeter>();
  for (const review of reviews) {
    result.pdfFiles += review.pdfFiles;
    result.duplicates += review.duplicates;
    result.unreadablePdfs += review.unreadablePdfs;
    for (const meter of review.meters) {
      const id = meter.number || meter.key;
      const known = meters.get(id);
      const months = new Map((known?.months ?? []).map(row => [row.month, row]));
      for (const row of meter.months) {
        const earlier = months.get(row.month);
        if (!earlier) months.set(row.month, row);
        else if (!overlapping(earlier, row)) months.set(row.month, together(earlier, row));
        else if (sameNumbers(earlier, row)) result.duplicates++;
        else months.set(row.month, { ...earlier, checks: [...earlier.checks ?? [], '同一账期有两份账单，电量不一样'] });
      }
      meters.set(id, {
        ...meter, ...known,
        assetNumber: known ? known.assetNumber ?? meter.assetNumber ?? null : meter.assetNumber ?? null,
        customerName: known ? agreed(known.customerName, meter.customerName) : meter.customerName ?? null,
        locationText: known ? agreed(known.locationText, meter.locationText) : meter.locationText ?? null,
        months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
      });
    }
  }
  result.meters = [...meters.values()];
  return result;
}

/** Only what needs no second look; the rest is named so that a person reads the original. */
export function withoutDoubtfulBills(data: BillZipReviewData): BillZipReviewData {
  const needsReview = [...data.needsReview ?? []];
  const meters = data.meters.flatMap(meter => {
    const doubtful = meter.months.filter(row => row.checks?.length || !meter.number);
    needsReview.push(...doubtful.flatMap(row => row.sources.map(source => ({ file: source.file ?? '电费单', page: source.page }))));
    const months = meter.months.filter(row => !doubtful.includes(row));
    return months.length ? [{ ...meter, months }] : [];
  });
  return needsReview.length === (data.needsReview?.length ?? 0) ? data : { ...data, meters, needsReview };
}
