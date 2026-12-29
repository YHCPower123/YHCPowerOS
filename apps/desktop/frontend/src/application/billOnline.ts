import { economicSum, Exact } from './economicDecimal';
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
  /** Printed beside the prices of the bands and already added to them. */
  includedFundCnyPerKwh?: string | null;
  maxDemandKw: string | null;
  basicChargeMethod: 'CAPACITY' | 'DEMAND' | null;
  billingCapacityKva: string | null;
  /** As printed; only pictures carry it, from texts it is taken on this computer. */
  customerName?: string | null;
  /** Province, city and district of the place of use, never more of the address. */
  region?: string | null;
  pages: number[];
  checks: string[];
  /** What was left out without making the energy doubtful. */
  notes?: string[];
}

/** `customers`: who the texts of the pages name, which is not sent. */
export interface BillFile { file: string; sha256: string; pages: BillPage[]; customers?: (string | null)[] }

/** Pages sent in one request. */
export const BILL_PAGES_PER_REQUEST = 6;
const HIDDEN = '（已隐去）';
const PRIVATE_LABEL = '(?:结算户名|用户名称|客户名称|单位名称|户名|尊敬的|导出人员|抄表员|核算员|用电地址|联系地址|邮寄地址|地址|联系人|联系电话|手机号码?|电话|开户银行|开户行|银行账号|银行帐号|纳税人识别号|统一社会信用代码)';
const PRIVATE_VALUE = new RegExp(`(${PRIVATE_LABEL}[ \\t]*(?:[：:][ \\t]*|[ \\t]+))(\\S.*?)(?=[ \\t]{2,}|[ \\t]+[^\\s：:]{2,12}[：:]|$)`, 'gmu');
const COMPANY = /[\u4e00-\u9fffA-Za-z0-9（）()·]{2,40}(?:有限责任公司|股份有限公司|有限公司|集团公司|工厂|加工厂)/gu;
const SUPPLIER = /电力|供电|电网|售电|配电/u;
const ADDRESS = /(?:[\u4e00-\u9fff]{2,8}(?:省|自治区))?[\u4e00-\u9fff]{2,8}市[\u4e00-\u9fff]{1,10}(?:区|县|市|镇|路|街)\S*/gu;

const REGION = /^(?:[\u4e00-\u9fff]{2,8}?(?:省|自治区))?[\u4e00-\u9fff]{2,10}?(?:市|自治州|地区|盟)(?:[\u4e00-\u9fff](?:(?![镇乡村街路])[\u4e00-\u9fff]){0,4}?(?:区|县|旗|市))?/u;

/** Prices and weather need the district; street and number stay here. */
const withoutStreet = (address: string) => (REGION.exec(address)?.[0] ?? '') + HIDDEN;

/** Leaves out who the customer is and where, which recognising the numbers does not need. */
export function hideCustomer(text: string): string {
  const found = new Set<string>();
  const labelled = text.replace(PRIVATE_VALUE, (_all, label: string, value: string) => {
    if (value.length >= 4) found.add(value);
    return label + (/地址/u.test(label) ? withoutStreet(value) : HIDDEN);
  });
  let result = labelled;
  for (const value of found) result = result.replaceAll(value, HIDDEN);
  return result.replace(COMPANY, name => SUPPLIER.test(name) ? name : HIDDEN)
    .replace(ADDRESS, place => SUPPLIER.test(place) ? place : withoutStreet(place));
}

const CUSTOMER = /(?:结算户名|用户名称|客户名称|单位名称|户名)[ \t]*(?:[：:][ \t]*|[ \t]+)(\S.*?)(?=[ \t]{2,}|[ \t]+[^\s：:]{2,12}[：:]|$)/mu;

/** Who the bill is for, read from its text before that is hidden. */
export function billCustomer(text: string): string | null {
  const name = CUSTOMER.exec(text)?.[1]?.replace(/[：:]$/u, '').trim() ?? '';
  return name.length >= 2 && name.length <= 80 && !/[*＊×：:]|隐去|供电(?:公司|局|所)|电网|^\d+$/u.test(name) ? name : null;
}

/** Where to cut a long document: before a page with energy on it, so that a bill stays in one request. */
export function billRequests(pages: readonly BillPage[]): BillPage[][] {
  const requests: BillPage[][] = [];
  const opens = (page: BillPage) => 'image' in page || /有功|用电量/u.test(page.text);
  for (let first = 0; first < pages.length;) {
    let end = Math.min(first + BILL_PAGES_PER_REQUEST, pages.length);
    if (end < pages.length) for (let cut = end; cut > first + BILL_PAGES_PER_REQUEST / 2; cut--) if (opens(pages[cut]!)) { end = cut; break; }
    requests.push(pages.slice(first, end));
    first = end;
  }
  return requests;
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
  return one.sources.some(a => other.sources.some(b => a.start === b.start || a.start < b.end && b.start < a.end));
}

function agreed<T>(one: T | null | undefined, other: T | null | undefined): T | null {
  return one != null && one === other ? one : null;
}

function samePrice(one: string | null | undefined, other: string | null | undefined): string | null {
  return one != null && other != null && Exact.of(one).compare(other) === 0 ? one : null;
}

/** A band that is not on a bill had no energy, as long as the others make up its total. */
function bandEnergy(row: BillZipMonth): (string | null)[] {
  const known = row.bandKwh.filter(value => value != null);
  return known.length && economicSum(known).compare(row.totalKwh) === 0 ? row.bandKwh.map(value => value ?? '0') : row.bandKwh;
}

/** What a kWh of a band cost over both parts. */
function averagePrice(one: BillZipMonth, other: BillZipMonth, band: number): string | null {
  const parts = [one, other].map(row => ({ energy: Exact.of(bandEnergy(row)[band] ?? '0'), price: row.bandPrices[band] ?? null }))
    .filter(part => part.energy.compare('0') > 0);
  if (!parts.length || parts.some(part => part.price === null)) return null;
  return parts.reduce((sum, part) => sum.add(part.energy.mul(part.price!)), Exact.of('0')).div(parts.reduce((sum, part) => sum.add(part.energy), Exact.of('0'))).text(8);
}

/** Two bills for parts of one month. */
function together(one: BillZipMonth, other: BillZipMonth): BillZipMonth {
  const demand = one.maxDemandKw != null && other.maxDemandKw != null
    ? Exact.of(one.maxDemandKw).max(other.maxDemandKw).text() : null;
  const capacity = samePrice(one.billingCapacityKva, other.billingCapacityKva);
  const checks = [...new Set([...one.checks ?? [], ...other.checks ?? []])];
  const prices = one.bandPrices.map((_, i) => averagePrice(one, other, i));
  const averaged = prices.some((price, i) => price !== null && [one, other].some(row => row.bandPrices[i] != null && Exact.of(row.bandPrices[i]!).compare(price) !== 0));
  const notes = [...new Set([...one.notes ?? [], ...other.notes ?? [], ...(averaged ? ['分几次结算，单价按电量平均'] : [])])];
  const fund = samePrice(one.includedFundCnyPerKwh, other.includedFundCnyPerKwh);
  const bands = [bandEnergy(one), bandEnergy(other)] as const;
  return {
    month: one.month,
    totalKwh: Exact.of(one.totalKwh).add(other.totalKwh).text(),
    bandKwh: bands[0].map((value, i) => {
      const added = bands[1][i];
      return value != null && added != null ? Exact.of(value).add(added).text() : null;
    }),
    bandPrices: prices,
    ...(fund ? { includedFundCnyPerKwh: fund } : {}),
    sources: [...one.sources, ...other.sources],
    maxDemandKw: demand,
    demandSources: demand === null ? [] : [one, other].filter(row => Exact.of(row.maxDemandKw!).compare(demand) === 0)
      .flatMap(row => row.demandSources ?? []),
    basicChargeMethod: one.basicChargeMethod == null ? other.basicChargeMethod ?? null
      : other.basicChargeMethod == null ? one.basicChargeMethod : agreed(one.basicChargeMethod, other.basicChargeMethod),
    billingCapacityKva: capacity,
    billingCapacitySources: capacity === null ? [] : [...one.billingCapacitySources ?? [], ...other.billingCapacitySources ?? []],
    ...(checks.length ? { checks } : {}),
    ...(notes.length ? { notes } : {}),
  };
}

/** What was read of one document, in the form the rest of the app uses. */
export function onlineBillReview(document: BillFile, bills: readonly OnlineBill[]): BillZipReviewData {
  const meters: BillZipMeter[] = [];
  const needsReview: NonNullable<BillZipReviewData['needsReview']> = [];
  const named = bills.map(bill => bill.customerName ?? bill.pages.map(page => document.customers?.[page - 1]).find(name => name) ?? null);
  const names = new Set([...named, ...document.customers ?? []].filter(name => name));
  // A page without a name belongs to the only customer the document names.
  const only = names.size === 1 ? [...names][0]! : null;
  for (const [index, bill] of bills.entries()) {
    if (bill.month === null || bill.totalKwh === null) {
      needsReview.push({ file: document.file, page: bill.pages[0]!, reason: wrong(bill).join('，') });
      continue;
    }
    const sources = [{ pdfSha256: document.sha256, page: bill.pages[0]!, start: bill.start ?? `${bill.month}-01`,
      end: bill.end ?? `${bill.month}-28`, file: document.file, method: 'image' in document.pages[bill.pages[0]! - 1]! ? 'OCR' as const : 'TEXT' as const }];
    const number = bill.meterNumber ?? bill.assetNumber ?? '';
    const checks = wrong(bill);
    meters.push({
      key: number || `${document.sha256}:${meters.length}`, number, suffix: number.slice(-4), assetNumber: bill.assetNumber,
      customerName: named[index] ?? only, locationText: bill.region ?? null,
      months: [{
        month: bill.month, totalKwh: bill.totalKwh, bandKwh: bill.bandKwh, bandPrices: bill.bandPrices, sources,
        maxDemandKw: bill.maxDemandKw, demandSources: bill.maxDemandKw === null ? [] : sources,
        basicChargeMethod: bill.basicChargeMethod, billingCapacityKva: bill.billingCapacityKva,
        billingCapacitySources: bill.billingCapacityKva === null ? [] : sources,
        ...(bill.includedFundCnyPerKwh ? { includedFundCnyPerKwh: bill.includedFundCnyPerKwh } : {}),
        ...(checks.length ? { checks } : {}),
        ...(bill.notes?.length ? { notes: bill.notes } : {}),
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
        customerName: known?.customerName && meter.customerName ? agreed(known.customerName, meter.customerName) : known?.customerName ?? meter.customerName ?? null,
        locationText: known ? agreed(known.locationText, meter.locationText) : meter.locationText ?? null,
        months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
      });
    }
  }
  result.meters = [...meters.values()];
  return result;
}

/** Names what a person has to compare with the original. Those figures stay, so that the work can go on after a look;
 * only a bill that belongs to no meter is left out. */
export function withDoubtsNamed(data: BillZipReviewData): BillZipReviewData {
  const needsReview = [...data.needsReview ?? []];
  const meters = data.meters.filter(meter => {
    for (const row of meter.months) if (row.checks?.length || !meter.number) {
      const reason = row.checks?.join('，') || '没有读到计量点编号';
      needsReview.push(...row.sources.map(source => ({ file: source.file ?? '电费单', page: source.page, reason, ...(meter.number ? { kept: true as const } : {}) })));
    }
    return !!meter.number;
  });
  return needsReview.length === (data.needsReview?.length ?? 0) ? data : { ...data, meters, needsReview };
}

/** One page to compare with the original, in a sentence. */
export function reviewText(page: NonNullable<BillZipReviewData['needsReview']>[number]): string {
  return `${page.file} 第 ${page.page} 页${page.reason ? `：${page.reason}` : ''}。${page.kept ? '请对照原件核对后再确认。' : '没有计入，请核对原件。'}`;
}
