import { expect, it, vi } from 'vitest';
import { inspectBills, readerProblem } from './billReader';

const api = vi.hoisted(() => ({ invoke: vi.fn(), tell: undefined as ((event: { payload: unknown }) => void) | undefined, stop: vi.fn() }));
vi.mock('./desktopBridge', () => ({ invokeDesktopCommand: api.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (_name: string, tell: typeof api.tell) => { api.tell = tell; return api.stop; }) }));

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
