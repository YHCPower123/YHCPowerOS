import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import DataImportView from './DataImportView.vue';

afterEach(() => vi.unstubAllGlobals());

const kind = { key: 'proxy-tariffs', title: '代理购电价', page: 'proxy-tariffs', parameters: [{ name: 'month', label: '月份', example: '2026-09' }] };
const batch = { batchId: 'b1', kind: 'proxy-tariffs', kindTitle: '代理购电价', parameters: { month: '2026-09' }, status: 'PREVIEW', fileName: '九月.xlsx',
  counts: { added: 1, changed: 1, same: 498, errors: 0, untouched: 0 }, uploadedByName: '小王', uploadedAt: '2026-12-01T02:30:00Z',
  publishedByName: null, publishedAt: null, revertOf: null, moreRows: 0, rows: [
    { line: 2, label: '上海电网 / 工商业用电', status: 'CHANGED', message: '', changes: [{ label: '平价', before: '0.65', after: '' }] },
    { line: 9, label: '上海电网 / 新分类', status: 'NEW', message: '', changes: [] },
    { line: 3, label: '上海电网 / 大工业用电', status: 'SAME', message: '', changes: [] }] };

function server(owner: boolean, seen: string[], preview: object = batch) {
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = String(input), method = init?.method ?? 'GET';
    seen.push(`${method} ${path}`);
    if (path.endsWith('/kinds')) return Response.json({ items: [kind] });
    if (path.endsWith('/batches')) return Response.json({ items: [] });
    if (path.endsWith('/admin/me')) return Response.json({ userId: 'u', displayName: '人', owner, roles: ['DATA'] });
    if (path.includes('/preview?')) return Response.json(preview);
    if (path.endsWith('/submit')) return Response.json({ ...batch, status: 'WAITING' });
    if (path.endsWith('/publish')) return Response.json({ ...batch, status: 'PUBLISHED' });
    return Response.json({ detail: 'x' }, { status: 500 });
  });
}
async function uploaded(owner: boolean, seen: string[], preview: object = batch) {
  server(owner, seen, preview);
  const wrapper = mount(DataImportView);
  await flushPromises();
  expect(wrapper.get('[data-upload]').attributes('disabled')).toBeDefined();      // a month comes first
  expect(wrapper.get('[data-upload-hint]').text()).toContain('先在第一步填好月份');
  await wrapper.get('[data-parameter="month"]').setValue('2026-09');
  const input = wrapper.get('[data-upload]');
  Object.defineProperty(input.element, 'files', { value: [new File(['x'], '九月.xlsx')] });
  await input.trigger('change');
  await flushPromises();
  return wrapper;
}

it('shows each changed line before anything is sent, and staff hand it to the owner', async () => {
  const seen: string[] = [];
  const wrapper = await uploaded(false, seen);
  expect(seen).toContain('POST /api/v2/admin/data-imports/proxy-tariffs/preview?month=2026-09&fileName=%E4%B9%9D%E6%9C%88.xlsx');
  expect(wrapper.get('[data-summary]').text()).toContain('新增 1 行，修改 1 行，不变 498 行');
  const lines = wrapper.findAll('tbody tr').map(line => line.findAll('td').map(cell => cell.text()));
  expect(lines).toEqual([['2', '上海电网 / 工商业用电', '修改', '平价：0.65 → 空'], ['9', '上海电网 / 新分类', '新增', '']]);
  expect(wrapper.find('[data-publish]').exists()).toBe(false);
  await wrapper.get('[data-submit]').trigger('click');
  await flushPromises();
  expect(seen).toContain('POST /api/v2/admin/data-imports/batches/b1/submit');
  expect(wrapper.text()).toContain('已提交。负责人发布后才会生效。');
  wrapper.unmount();
});

it('lets the owner publish, and nobody send a sheet that still has problems', async () => {
  const seen: string[] = [];
  const wrapper = await uploaded(true, seen);
  await wrapper.get('[data-publish]').trigger('click');
  await flushPromises();
  expect(seen).toContain('POST /api/v2/admin/data-imports/batches/b1/publish');
  expect(wrapper.text()).toContain('已发布。桌面端会在几分钟内自动更新。');
  wrapper.unmount();

  const broken = { ...batch, counts: { ...batch.counts, errors: 1 },
    rows: [{ line: 4, label: '上海电网', status: 'ERROR', message: '“峰价”填的“abc”不是数字', changes: [] }] };
  const second = await uploaded(true, [], broken);
  expect(second.text()).toContain('1 行需要修改');
  expect(second.text()).toContain('“峰价”填的“abc”不是数字');
  expect(second.find('[data-publish]').exists()).toBe(false);
  second.unmount();
});

it('offers the newest year for a table that goes by year', async () => {
  const seen: string[] = [];
  server(true, seen);
  const fetched = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => String(input).endsWith('/kinds')
    ? Response.json({ items: [kind, { key: 'pv-reference-hours', title: '光伏参考小时数', page: 'weather',
      parameters: [{ name: 'year', label: '气候资料年份', example: '2024', value: '2024' }] }] })
    : fetched(input, init));
  const wrapper = mount(DataImportView);
  await flushPromises();
  await wrapper.get('[data-kind]').setValue('pv-reference-hours');
  expect((wrapper.get('[data-parameter="year"]').element as HTMLInputElement).value).toBe('2024');
  expect(wrapper.get('[data-download-filled]').attributes('disabled')).toBeUndefined();
  wrapper.unmount();
});

it('starts with the data of the page it was opened from', async () => {
  vi.stubGlobal('fetch', async (input: string) => Response.json(String(input).endsWith('/kinds') ? { items: [{ key: 'mechanism', title: '机制电价', page: 'grid-prices', parameters: [] }, kind] } : { items: [] }));
  const wrapper = mount(DataImportView, { global: { provide: { importForPage: ref('proxy-tariffs') } } });
  await flushPromises();
  expect((wrapper.get('[data-kind]').element as HTMLSelectElement).value).toBe('proxy-tariffs');
});
