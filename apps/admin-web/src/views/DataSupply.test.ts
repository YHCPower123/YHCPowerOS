import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import DataGrantsView from './DataGrantsView.vue';
import DataUpdateView from './DataUpdateView.vue';

enableAutoUnmount(afterEach);
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const kinds = [{ key: 'prices', title: '电价', text: '分时时段', regional: true }, { key: 'knowledge', title: '知识库', text: '知识文章', regional: false }];
const sample = { id: 's', name: '示例数据', sample: true, hint: '', kinds: ['prices'], provinces: ['CN_P_37'], expiresOn: null, active: true, expired: false, note: '', revision: 1, bytes: 9_000_000, monthBytes: 0, last: null };
const grants = { builtAt: '2026-12-26T08:00:00Z', kinds, countries: [{ code: 'CN', name: '中国', ready: true, provinces: [{ code: 'CN_P_37', name: '山东省' }, { code: 'CN_P_44', name: '广东省' }] },
  { code: 'VN', name: '越南', ready: false, provinces: [{ code: 'VN_P_01', name: '河内市' }] }], grants: [sample] };
const counts = { added: 12, changed: 3, same: 0, removed: 0, kept: 2 };
const job = { state: 'RUNNING', step: 'DOWNLOAD', by: '负责人', startedAt: '2026-12-26T08:11:00Z', received: 1048576, total: 4194304, put: 0, parts: 2, message: null, counts: null };
const site = { issuing: false, address: 'https://yhcpower.com', hint: null, auto: true, succeededAt: null, checkedAt: null, grant: null, job: null, kinds, received: [] };

function server(answers: object[]) {
  const sent: [string, string, unknown][] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (init?.method) sent.push([init.method, String(input).split('/admin/')[1]!, init.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json(answers.length > 1 ? answers.shift() : answers[0]);
  });
  return sent;
}

it('gives a site chosen provinces and shows its code once', async () => {
  const sent = server([grants, { ...grants, code: 'YHC-ABCD' }]);
  const page = mount(DataGrantsView);
  await flushPromises();
  expect(page.get('[data-grant="s"]').text()).toContain('中国（山东省）');
  await page.get('[data-new]').trigger('click');
  await page.get('[data-form] input').setValue('某某能源');
  await page.get('[data-some]').setValue(true);
  expect(page.get('[data-save]').attributes('disabled')).toBeDefined();
  await page.get('input[value="CN_P_44"]').setValue(true);
  expect(page.get('[data-country="VN"]').text()).toContain('还没有电价和气候数据');
  await page.get('[data-country="VN"] input').setValue(true);
  await page.get('[data-form]').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['POST', 'data-grants', { name: '某某能源', kinds: ['prices', 'knowledge'], provinces: ['CN_P_44', 'VN'], expiresOn: null, active: true, note: '' }]]);
  expect(page.get('[data-code]').text()).toContain('YHC-ABCD');
});

it('loads data, follows the progress and names what was kept', async () => {
  const done = { ...site, succeededAt: '2026-12-26T08:12:00Z', job: { ...job, state: 'DONE', counts }, received: [{ key: 'prices', title: '电价', places: [{ name: '中国', provinces: ['山东省'] }], kept: 2, receivedAt: '2026-12-26T08:12:00Z' }] };
  const sent = server([site, { ...site, job }, done]);
  const page = mount(DataUpdateView);
  await flushPromises();
  expect(page.text()).toContain('没有填写，使用示例数据');
  await page.get('[data-run]').trigger('click');
  await flushPromises();
  expect(page.get('[data-running]').text()).toContain('已完成 1.0 MB，共 4.0 MB');
  await vi.advanceTimersByTimeAsync(1500);
  await flushPromises();
  expect(page.get('[data-result]').text()).toBe('数据已更新：新增 12 条，更新 3 条，您改过的 2 条没有动。');
  expect(page.text()).toContain('中国（山东省）');
  await page.get('[data-restore="prices"]').trigger('click');
  await page.get('[data-restore-confirm]').trigger('click');
  await flushPromises();
  expect(sent).toEqual([['POST', 'data-updates/run', { overwrite: [] }], ['POST', 'data-updates/run', { overwrite: ['prices'] }]]);
});

it('sends the licence code only when one was typed', async () => {
  const sent = server([{ ...site, hint: 'WXYZ' }]);
  const page = mount(DataUpdateView);
  await flushPromises();
  await page.get('[data-change]').trigger('click');
  await page.get('[data-source]').trigger('submit');
  await flushPromises();
  await page.get('[data-change]').trigger('click');
  await page.get('[data-source] input').setValue(' YHC-NEW ');
  await page.get('[data-source]').trigger('submit');
  await flushPromises();
  expect(sent.map(row => row[2])).toEqual([{ address: 'https://yhcpower.com' }, { address: 'https://yhcpower.com', code: 'YHC-NEW' }]);
});
