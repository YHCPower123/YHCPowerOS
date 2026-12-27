import { listen } from '@tauri-apps/api/event';
import type { readBillFiles, BillZipReviewData } from '../application/billZipIntake';
import { invokeDesktopCommand } from './desktopBridge';

type Progress = Readonly<{ percent: number; sizeBytes: number }>;

/** Reads the bills on this computer. The first time, what recognises them is downloaded; `progress` tells how far that is. */
export async function inspectBills(input: Awaited<ReturnType<typeof readBillFiles>>, progress?: (text: string) => void): Promise<BillZipReviewData> {
  const stop = progress && await listen<Progress>('bill-reader-progress', ({ payload }) => progress(payload.percent < 100
    ? `首次使用，正在下载电费单识别组件 ${payload.percent}%（共 ${Math.round(payload.sizeBytes / 1048576)} MB，只需一次）` : '')).catch(() => undefined);
  try { return await invokeDesktopCommand<BillZipReviewData>('inspect_desktop_bill_archives', input); }
  finally { stop?.(); }
}

/** Why the bills could not be read, when that has nothing to do with the files. */
export function readerProblem(reason: unknown): string {
  const text = String(reason);
  return text.includes('BILL_ZIP_READER_DOWNLOAD') ? '电费单识别组件没有下载完，请检查网络后重试，会接着下载。'
    : text.includes('BILL_ZIP_READER_LIMIT') ? '今天的下载量已经用完，请明天再试。'
    : text.includes('BILL_ZIP_READER_SPACE') ? '电脑硬盘空间不够，请清理后重试。'
    : text.includes('BILL_ZIP_READER_UNAVAILABLE') ? '暂时无法读取电费单，请重启桌面端后再试。' : '';
}
