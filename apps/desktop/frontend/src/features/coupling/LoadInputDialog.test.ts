import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { recognitionDigest, recognitionKey, type RecognitionPort } from '../../application/dataRecognitionPlugin';
import { createLoadWorkbookHost } from '../../application/loadWorkbook.worker';
import LoadInputDialog from './LoadInputDialog.vue';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: invoke }));

/** The real worker code, answering in turn as a worker does. */
class InlineWorker {
  onmessage?: (event: { data: unknown }) => void;
  private host = createLoadWorkbookHost();
  postMessage(request: never) { const data = this.host(request); queueMicrotask(() => this.onmessage?.({ data })); }
  terminate() { this.onmessage = undefined as never; }
}
const field = (key: string, aliases: string[] = []) => ({ key, label: key, aliases, required: false });
async function port(): Promise<RecognitionPort> {
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const configuration = {
    category: 'DATA_RECOGNITION_PLUGIN', countryCode: 'CN', presetKey: recognitionKey, name: '负荷与电费单识别',
    projectTypes: ['RESIDENTIAL', 'COMMERCIAL_INDUSTRIAL', 'UTILITY_SCALE'], contractVersion: '1.0.0', methodVersion: 'DATA_RECOGNITION_V1',
    sourceRefs: [{ sourceId: id(9), sourceTypeCode: 'SYSTEM_CONTRACT', locator: '合成', version: null, sha256: null }],
    parameters: {
      pluginCode: recognitionKey,
      load: {
        enabled: true, method: 'LOAD_IMPORT_HOURLY_V1', inputTypes: ['CUMULATIVE', 'POWER', 'ENERGY'], formats: ['WIDE', 'LONG'], intervals: [15, 30, 60],
        defaultType: 'POWER', defaultFormat: 'LONG', defaultInterval: 60, maxFileBytes: 33554432, maxRows: 100000, maxColumns: 128, maxCells: 2000000,
        maxExpandedBytes: 268435456, previewRows: 50, fields: ['DATETIME', 'DATE', 'TIME', 'DATA'].map(key => field(key)),
      },
      bill: { enabled: true, method: 'BILL_ENTRY_NORMALIZATION_V1',
        fields: ['month', 'totalKwh', 'bandKwh', 'bandPrices', 'basicChargeMethod', 'maximumDemandKw', 'tariffScope', 'loadPolicy', 'spotNodeId', 'touPlan'].map(key => field(key)) },
      ai: { state: 'DISCONNECTED', stages: [{ role: 'VISION', provider: 'QWEN', modelVersion: null }, { role: 'STRUCTURE', provider: 'DEEPSEEK', modelVersion: null }],
        loadPrompt: null, billPrompt: null, candidateVersion: '1.0.0', requireConfirmation: true },
    },
  };
  const release = { objectId: id(1), releaseId: id(2), version: 1, countryCode: 'CN', category: 'DATA_RECOGNITION_PLUGIN', presetKey: recognitionKey,
    status: 'PUBLISHED', configuration, contentSha256: await recognitionDigest(configuration), updatedBy: id(3) };
  return { history: vi.fn(), current: async (_country: string, project: string) => ({ countryCode: 'CN', category: 'DATA_RECOGNITION_PLUGIN', projectType: project, revision: 1, status: 'PUBLISHED', items: [release] }) } as unknown as RecognitionPort;
}
function workbook(rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), '数据');
  return new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], '负荷.xlsx');
}
const stamp = (i: number, minutes: number) => new Date(Date.UTC(2026, 0, 1) + i * minutes * 60000).toISOString().slice(0, 16).replace('T', ' ');
async function choose(wrapper: VueWrapper<any>, selector: string, file: File) {
  const input = wrapper.get<HTMLInputElement>(selector);
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
  await input.trigger('change');
}
let wrapper: VueWrapper<any>;
beforeEach(async () => {
  vi.stubGlobal('Worker', InlineWorker);
  invoke.mockReset().mockImplementation(async () => ({ chat: false }));
  wrapper = mount(LoadInputDialog, { props: { open: true, recognition: await port(), countryCode: 'CN', projectType: 'COMMERCIAL_INDUSTRIAL', period: { start: '2026-01-01', endExclusive: '2027-01-01' } } });
  await vi.waitFor(() => expect(wrapper.get('[data-load-drop] button').attributes('disabled')).toBeUndefined());
});
afterEach(() => { wrapper.unmount(); vi.unstubAllGlobals(); });
const value = (name: string) => wrapper.get<HTMLSelectElement>(`[data-load-${name}]`).element.value;

it('fills in type, unit, interval and header row, and asks for a multiplier the table does not state', async () => {
  await choose(wrapper, 'input[type=file]', workbook([['某企业抄表记录'], ['数据时间', '正向有功总示数(MWh)'], ...Array.from({ length: 289 }, (_, i) => [stamp(i, 5), (i * 0.001).toFixed(3)])]));
  await vi.waitFor(() => expect(wrapper.text()).toContain('请填写倍率。直接接入的电表填 1。'));
  expect([value('type'), value('unit'), value('format'), value('interval'), value('multiplier')]).toEqual(['CUMULATIVE', 'MWh', 'LONG', '5', '']);
  expect(wrapper.get('[data-import-apply]').attributes('disabled')).toBeDefined();
  await wrapper.get('[data-load-multiplier]').setValue('20');
  await vi.waitFor(() => expect(wrapper.get('[data-load-result]').text()).toContain('240'));
  await wrapper.get('[data-confirm-missing]').setValue(true);
  await wrapper.get('[data-import-apply]').trigger('click');
  await vi.waitFor(() => expect(wrapper.emitted('confirm')).toHaveLength(1));
  const [load, , receipt] = wrapper.emitted('confirm')![0] as any[];
  expect(load.series.load_kw.slice(0, 2)).toEqual(['240', '240']);
  expect(receipt.source).toMatchObject({ fileName: '负荷.xlsx', settings: null });
});
it('keeps what the user changes after the first reading', async () => {
  await choose(wrapper, 'input[type=file]', workbook([['数据时间', '用电量(kWh)'], ...Array.from({ length: 96 }, (_, i) => [stamp(i, 15), 10])]));
  await vi.waitFor(() => expect(wrapper.get('[data-load-result]').text()).toContain('960 kWh'));
  await wrapper.get('[data-load-unit]').setValue('MWh');
  await vi.waitFor(() => expect(wrapper.get('[data-load-result]').text()).toContain('960,000 kWh'));
  await wrapper.get('[data-load-type]').setValue('POWER');
  await vi.waitFor(() => expect(wrapper.get('[data-load-result]').text()).toContain('240 kWh'));
  expect(value('unit')).toBe('kW');
});
it('recognizes a complete table in the AI view without calling the AI', async () => {
  await wrapper.get('[data-entry-ai]').trigger('click');
  await flushPromises();
  const times = Array.from({ length: 48 }, (_, i) => `${Math.floor(i / 2)}:${i % 2 ? '30' : '00'}`);
  await choose(wrapper, 'dialog input[type=file]', workbook([['日期', ...times], ['2026-01-01', ...times.map(() => 5)]]));
  await vi.waitFor(() => expect(wrapper.get('dialog').text()).toContain('请选择'));
  await choose(wrapper, 'dialog input[type=file]', workbook([['每段用电量（单位：kWh）'], ['日期', ...times], ['2026-01-01', ...times.map(() => 5)]]));
  await vi.waitFor(() => expect(wrapper.get('[aria-label="负荷识别预览"]').text()).toContain('30 分钟'));
  const text = wrapper.get('[aria-label="负荷识别预览"]').text();
  expect(text).toContain('每段用电量 · kWh · 倍率 1');
  expect(text).toContain('一天一行，共 48 个时刻');
  expect(text).toContain('完整小时用电量 240 kWh');
  expect(invoke.mock.calls.map(call => call[0])).toEqual(['read_desktop_ai_status']);
});
it('recalculates in the AI view when the user enters the multiplier', async () => {
  await wrapper.get('[data-entry-ai]').trigger('click');
  await flushPromises();
  await choose(wrapper, 'dialog input[type=file]', workbook([['抄表时间', '电表示数(kWh)'], ...Array.from({ length: 73 }, (_, i) => [stamp(i, 20), i])]));
  await vi.waitFor(() => expect(wrapper.get('[role=alert]').text()).toContain('请填写倍率'));
  await wrapper.get('[aria-label="倍率"]').setValue('100');
  await vi.waitFor(() => expect(wrapper.get('[aria-label="负荷识别预览"]').text()).toContain('累计电量读数 · kWh · 倍率 100'));
  expect(wrapper.get('[aria-label="负荷识别预览"]').text()).toContain('完整小时用电量 7,200 kWh');
});
