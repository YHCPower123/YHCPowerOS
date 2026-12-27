import { listen } from '@tauri-apps/api/event';
import { askToSendBills } from '../application/billSend';
import { BILL_PAGES_PER_REQUEST, emptyBillReview, hideCustomer, joinBillReviews, onlineBillReview,
  type BillFile, type BillPage, type OnlineBill } from '../application/billOnline';
import type { readBillFiles, BillZipReviewData } from '../application/billZipIntake';
import { aiFailure, type DesktopAiStatus } from '../application/homeConversation';
import { invokeDesktopCommand } from './desktopBridge';

type Input = Awaited<ReturnType<typeof readBillFiles>>;
type Progress = Readonly<{ percent: number; sizeBytes: number }>;
type Tell = (text: string) => void;
type Attachments = NonNullable<BillZipReviewData['attachmentMembers']>;
interface Statement { name: string; data: string; bytes: Uint8Array<ArrayBuffer>; pages?: string[] }

const MIB = 1024 * 1024;
const BUSY_WAITS = [3000, 8000, 15000];
// A bill read well is not paid for again when the rest of a package has to be retried.
const finished = new Map<string, BillZipReviewData>();

/** Reads the bills: online with the AI once the platform has switched that on, otherwise on this computer. */
export async function inspectBills(input: Input, progress?: Tell): Promise<BillZipReviewData> {
  const status = await invokeDesktopCommand<DesktopAiStatus>('read_desktop_ai_status').catch(() => null);
  return status?.bill === true ? inspectOnline(input, status, progress) : inspectHere(input, progress);
}

/** The first time, what recognises the bills is downloaded; `progress` tells how far that is. */
async function inspectHere(input: Input, progress?: Tell): Promise<BillZipReviewData> {
  const stop = progress && await listen<Progress>('bill-reader-progress', ({ payload }) => progress(payload.percent < 100
    ? `首次使用，正在下载电费单识别组件 ${payload.percent}%（共 ${Math.round(payload.sizeBytes / 1048576)} MB，只需一次）` : '')).catch(() => undefined);
  try { return await invokeDesktopCommand<BillZipReviewData>('inspect_desktop_bill_archives', input); }
  finally { stop?.(); }
}

function decode(data: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(data), char => char.charCodeAt(0));
}

function encode(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return btoa(text);
}

/** The PDF bills of the packages; workbooks and pictures in them are only counted. */
async function unpack(archives: readonly string[]): Promise<{ statements: Statement[]; attachments: Attachments }> {
  const { default: JSZip } = await import('jszip');
  const statements: Statement[] = [];
  const attachments: Attachments = { workbooks: 0, images: 0, other: 0, workbookArchives: [] };
  let count = 0, size = 0;
  for (const [index, archive] of archives.entries()) {
    const zip = await JSZip.loadAsync(decode(archive)).catch(() => { throw Error('BILL_ZIP_INVALID'); });
    const before = attachments.workbooks;
    for (const member of Object.values(zip.files)) {
      if (member.dir) continue;
      // The size a package states for itself is read before anything is unpacked.
      const stated = (member as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
      size += stated;
      if (++count > 32 || stated > 8 * MIB || size > 40 * MIB) throw Error('BILL_ZIP_LIMIT');
      const name = member.name.replaceAll('\\', '/').split('/').at(-1)!;
      if (/\.pdf$/iu.test(name)) {
        const bytes = new Uint8Array(await member.async('arraybuffer'));
        statements.push({ name, bytes, data: encode(bytes) });
      } else if (/\.xlsx?$/iu.test(name)) attachments.workbooks++;
      else if (/\.(?:png|jpe?g|webp)$/iu.test(name)) attachments.images++;
      else attachments.other++;
    }
    if (attachments.workbooks > before) attachments.workbookArchives.push(index);
  }
  return { statements, attachments };
}

async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Text in the known layout is read by the fixed rules on this computer, without AI and without points. */
async function readByRules(statement: Statement, texts: readonly string[]): Promise<BillZipReviewData | null> {
  if (texts.length > 20) return null;
  const review = await invokeDesktopCommand<BillZipReviewData>('inspect_desktop_bill_archives',
    { archives: [], document: { name: statement.name, data: statement.data, pages: texts } }).catch(() => null);
  return review?.meters.length && !review.needsReview?.length ? review : null;
}

async function ask(pages: BillPage[], status: DesktopAiStatus): Promise<OnlineBill[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      return (await invokeDesktopCommand<{ bills: OnlineBill[] }>('recognize_desktop_ai_bill',
        { directoryEpoch: status.directoryEpoch, accountEpoch: status.accountEpoch, pages })).bills;
    } catch (reason) {
      const wait = String(reason).includes('AI_BUSY') ? BUSY_WAITS[attempt] : undefined;
      if (wait === undefined) throw reason;
      await new Promise(resolve => setTimeout(resolve, wait));
    }
  }
}

async function readOnline(document: BillFile, status: DesktopAiStatus): Promise<BillZipReviewData> {
  const bills: OnlineBill[] = [];
  for (let first = 0; first < document.pages.length; first += BILL_PAGES_PER_REQUEST) {
    const part = await ask(document.pages.slice(first, first + BILL_PAGES_PER_REQUEST), status);
    const last = document.pages.length;
    bills.push(...part.map(bill => ({ ...bill, pages: bill.pages.map(page => Math.min(page + first, last)) })));
  }
  return joinBillReviews([onlineBillReview(document, bills)]);
}

async function inspectOnline(input: Input, status: DesktopAiStatus, progress?: Tell): Promise<BillZipReviewData> {
  const { statements, attachments } = input.document
    ? { statements: [{ ...input.document, bytes: decode(input.document.data) }] as Statement[], attachments: undefined }
    : await unpack(input.archives);
  const { billPages } = await import('./billPages');
  const reviews: BillZipReviewData[] = [];
  const documents: BillFile[] = [];
  const seen = new Set<string>();
  for (const [index, statement] of statements.entries()) {
    if (statements.length > 1) progress?.(`正在打开第 ${index + 1} 份，共 ${statements.length} 份…`);
    const sha256 = await digest(statement.bytes);
    if (seen.has(sha256)) { reviews.push({ ...emptyBillReview(), pdfFiles: 1, duplicates: 1 }); continue; }
    seen.add(sha256);
    const read = finished.get(sha256);
    if (read) { reviews.push(read); continue; }
    const { pages, texts } = statement.pages
      ? { pages: statement.pages.map(text => ({ text: hideCustomer(text) })), texts: statement.pages }
      : await billPages(statement.name, statement.bytes);
    const known = texts && await readByRules(statement, texts);
    if (known) reviews.push(known);
    else documents.push({ file: statement.name, sha256, pages });
  }
  if (documents.length) {
    progress?.('请核对要发送的内容…');
    const allowed = await askToSendBills(documents.flatMap(document => document.pages.map((page, i) =>
      ({ label: `${document.file} 第 ${i + 1} 页`, page }))));
    if (!allowed) throw Error('BILL_SEND_DECLINED');
    let at = 0, done = 0, failure: unknown;
    const waiting = documents.map(document => ({ ...document, pages: allowed.slice(at, at += document.pages.length) }));
    const tell = () => progress?.(documents.length > 1 ? `AI 正在识别，已完成 ${done} 份，共 ${documents.length} 份…` : 'AI 正在识别电费单，通常需要十几秒…');
    tell();
    const online: BillZipReviewData[] = [];
    // One after the other: the platform refuses a second request of the same account while it answers the first.
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try {
        const review = await readOnline(next, status);
        online.push(review);
        if (review.meters.length && !review.needsReview?.length && review.meters.every(meter => meter.number && meter.months.every(row => !row.checks?.length)))
          finished.set(next.sha256, review);
        done++;
        tell();
      } catch (reason) {
        failure = reason;
        // The others would meet the same obstacle; name them instead of trying each.
        for (const left of [next, ...waiting.splice(0)]) online.push({ ...emptyBillReview(), pdfFiles: 1, needsReview: [{ file: left.file, page: 1 }] });
      }
    }
    if (failure !== undefined && !done) throw failure;
    reviews.push(...online);
    if (failure !== undefined) reviews.push({ ...emptyBillReview(), interrupted: aiFailure(failure) });
  }
  const interrupted = reviews.find(review => review.interrupted)?.interrupted;
  return { ...joinBillReviews(reviews), ...(attachments && (attachments.workbooks || attachments.images || attachments.other) ? { attachmentMembers: attachments } : {}),
    ...(interrupted ? { interrupted } : {}) };
}

/** Why the bills could not be read, when that has nothing to do with the files. */
export function readerProblem(reason: unknown): string {
  const text = String(reason);
  return text.includes('BILL_SEND_DECLINED') ? '已取消，没有发送任何内容。'
    : text.includes('BILL_ZIP_LIMIT') ? '电费单页数或文件太多，请分几次添加。'
    : text.includes('BILL_ZIP_READER_DOWNLOAD') ? '电费单识别组件没有下载完，请检查网络后重试，会接着下载。'
    : text.includes('BILL_ZIP_READER_LIMIT') ? '今天的下载量已经用完，请明天再试。'
    : text.includes('BILL_ZIP_READER_SPACE') ? '电脑硬盘空间不够，请清理后重试。'
    : text.includes('BILL_ZIP_READER_UNAVAILABLE') ? '暂时无法读取电费单，请重启桌面端后再试。'
    : /BILL_ZIP_/.test(text) ? ''
    : /AI_|ACCOUNT_|SOURCE_POINTS|BILLING_|CREDENTIAL|HTTP_4|STALE_OPERATION/.test(text) ? aiFailure(reason) : '';
}
