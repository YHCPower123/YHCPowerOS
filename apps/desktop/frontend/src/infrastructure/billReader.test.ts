import JSZip from 'jszip';
import { beforeEach, expect, it, vi } from 'vitest';
import { billSendRequest } from '../application/billSend';
import type { OnlineBill } from '../application/billOnline';
import { inspectBills, readerProblem } from './billReader';

const api = vi.hoisted(() => ({ invoke: vi.fn(), tell: undefined as ((event: { payload: unknown }) => void) | undefined, stop: vi.fn(), pages: vi.fn(),
  status: { chat: true, bill: false, directoryEpoch: 4, accountEpoch: 7 } }));
vi.mock('./desktopBridge', () => ({ invokeDesktopCommand: (name: string, args?: unknown) =>
  name === 'read_desktop_ai_status' ? Promise.resolve(api.status) : api.invoke(name, args) }));
vi.mock('./billPages', () => ({ billPages: api.pages }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (_name: string, tell: typeof api.tell) => { api.tell = tell; return api.stop; }) }));

beforeEach(() => { api.invoke.mockReset(); api.pages.mockReset(); api.status.bill = false; });

it('tells how far the first download is and says why it stopped', async () => {
  const said: string[] = [];
  api.invoke.mockImplementationOnce(async () => {
    for (const percent of [7, 100]) api.tell!({ payload: { percent, sizeBytes: 109 * 1048576 } });
    return { meters: [] };
  });
  expect(await inspectBills({ archives: [] }, text => said.push(text))).toEqual({ meters: [] });
  expect(said).toEqual(['首次使用，正在下载电费单识别组件 7%（共 109 MB，只需一次）', '']);
  api.invoke.mockRejectedValueOnce('BILL_ZIP_READER_DOWNLOAD');
  expect(readerProblem(await inspectBills({ archives: [] }, () => {}).catch(reason => reason))).toContain('接着下载');
  expect(api.stop).toHaveBeenCalledTimes(2);
  expect(readerProblem('BILL_ZIP_INVALID')).toBe('');
});

const bill = (meterNumber: string, checks: string[] = []): OnlineBill => ({ meterNumber, assetNumber: null, month: '2026-04', start: '2026-04-01', end: '2026-04-30',
  totalKwh: '27', bandKwh: [null, '12', '10', '5', null], bandPrices: Array(5).fill(null), maxDemandKw: null, basicChargeMethod: null, billingCapacityKva: null, pages: [1], checks });
const picture = (name: string) => ({ archives: [], document: { name, data: btoa(name) } });
/** Answers the question before sending as soon as it is asked. */
async function answer(send: boolean) {
  await vi.waitFor(() => expect(billSendRequest.value).not.toBeNull());
  const request = billSendRequest.value!;
  request.answer(send ? request.pages.map(({ page }) => page) : null);
  return request.pages.map(({ label }) => label);
}

it('sends a picture only after a yes, and never fetches the local component', async () => {
  api.status.bill = true;
  api.pages.mockResolvedValue({ pages: [{ image: 'data:one' }] });
  const refused = inspectBills(picture('no.png')).catch(reason => reason);
  expect(await answer(false)).toEqual(['no.png 第 1 页']);
  expect(readerProblem(await refused)).toBe('已取消，没有发送任何内容。');
  expect(api.invoke).not.toHaveBeenCalled();
  api.invoke.mockResolvedValueOnce({ bills: [bill('11238023', ['没有读到电量'])] });
  const reading = inspectBills(picture('yes.png'));
  await answer(true);
  expect((await reading).meters).toMatchObject([{ number: '11238023', months: [{ checks: ['没有读到电量'], sources: [{ file: 'yes.png', method: 'OCR' }] }] }]);
  expect(api.invoke.mock.calls).toEqual([['recognize_desktop_ai_bill', { directoryEpoch: 4, accountEpoch: 7, pages: [{ image: 'data:one' }] }]]);
});

it('reads text in the known layout by the fixed rules, without a question or points', async () => {
  api.status.bill = true;
  api.pages.mockResolvedValue({ pages: [{ text: 'hidden' }], texts: ['full'] });
  api.invoke.mockResolvedValueOnce({ pdfFiles: 1, duplicates: 0, unreadablePdfs: 0, needsReview: [], meters: [{ number: '1', key: '1', suffix: '1', months: [] }] });
  expect((await inspectBills(picture('text.pdf'))).meters).toHaveLength(1);
  expect(api.invoke).toHaveBeenCalledExactlyOnceWith('inspect_desktop_bill_archives', { archives: [], document: { name: 'text.pdf', data: btoa('text.pdf'), pages: ['full'] } });
});

it('keeps what was read of a package when the points run out, and does not send that again', async () => {
  api.status.bill = true;
  api.pages.mockImplementation(async (name: string) => ({ pages: [{ image: name }] }));
  const zip = new JSZip();
  for (const name of ['1.pdf', '2.pdf', '3.pdf']) zip.file(name, name);
  zip.file('copy.pdf', '1.pdf').file('load.xlsx', 'x').file('photo.jpg', 'x');
  const archives = [await zip.generateAsync({ type: 'base64' })];
  api.invoke.mockImplementation(async (_name, { pages }) => {
    if (pages[0].image === '1.pdf') return { bills: [bill('1001')] };
    await new Promise(resolve => setTimeout(resolve, 5));
    throw 'SOURCE_POINTS_INSUFFICIENT';
  });
  const first = inspectBills({ archives });
  await answer(true);
  expect(await first).toMatchObject({ pdfFiles: 4, duplicates: 1, interrupted: '源力点余额不足，请充值后重试。本次未扣点。', meters: [{ number: '1001' }],
    needsReview: [{ file: '2.pdf' }, { file: '3.pdf' }], attachmentMembers: { workbooks: 1, images: 1, other: 0, workbookArchives: [0] } });
  api.invoke.mockReset().mockImplementation(async (_name, { pages }) => ({ bills: [bill(pages[0].image === '2.pdf' ? '1002' : '1003')] }));
  const again = inspectBills({ archives });
  expect(await answer(true)).toEqual(['2.pdf 第 1 页', '3.pdf 第 1 页']);
  expect((await again).meters.map(meter => meter.number).sort()).toEqual(['1001', '1002', '1003']);
});
