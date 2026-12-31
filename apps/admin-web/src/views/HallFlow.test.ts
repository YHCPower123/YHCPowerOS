// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';

const fetcher = vi.hoisted(() => vi.fn());
vi.mock('../lib/acceptanceSession', () => ({ catalogFetch: fetcher }));
import HallRuleForm from '../components/hall/HallRuleForm.vue';
import { adminPages, mayOpen } from '../lib/adminMenu';
import HallMoneyView from './HallMoneyView.vue';
import HallProjectsView from './HallProjectsView.vue';

// Invented numbers.
const share = (role: string, name: string, more = {}) => ({ role, name, bps: 5000, locked: true, us: false, holder: 'h-1', userId: 'u-1', person: '示例人员', team: '示例团队', accepted: true, doneAt: null, checkedAt: null, dueFen: 0, paidFen: 0, openFen: 0, heldFen: 0, payBy: null, paidOn: null, ...more });
const card = { id: 'l-1', no: 'H-1', sample: false, state: 'CHECKING', sought: 'EPC', kind: 'PV', size: '1 MW', region: '示例市示例区', title: '示例工厂屋顶', generated: '示例区 工商业光伏 1 MW', place: '示例路', owner: '示例业主', note: '', longitude: 1, latitude: 2, brokerageFen: 1_000_000, firstBps: 5000, firstFen: 500_000, depositFen: 20_000, quoteUntil: '2027-03-01' };
let answers: Record<string, unknown>, sent: [string, string, unknown][];
beforeEach(() => {
  sent = [];
  fetcher.mockReset().mockImplementation(async (url: string, init: RequestInit = {}) => {
    const path = url.replace('/api/v2/admin/project-hall/', ''), method = init.method ?? 'GET';
    if (method !== 'GET') sent.push([method, path, init.body ? JSON.parse(String(init.body)) : null]);
    const value = answers[`${method} ${path}`] ?? answers[path];
    return value instanceof Response ? value : Response.json(value);
  });
});

it('keeps the ratios as basis points and publishes only a complete rule', async () => {
  const empty = { roles: [{ key: 'SURVEY', name: '现场勘察', bps: null }, { key: 'OPERATOR', name: '运营机构', bps: null }], fallback: 'OPERATOR', bands: { upToFen: [null, null], bps: [null, null, null] }, payDays: 15, account: { bank: '', name: '', number: '' } };
  const base = { published: null, publishedAt: null, publishedBy: '', draft: null, empty, missing: [], samples: 0 };
  answers = { 'rule': base };
  const w = mount(HallRuleForm); await flushPromises();
  expect(w.get<HTMLButtonElement>('[data-make-samples]').element.disabled).toBe(true);
  await w.get('[data-edit-hall-rule]').trigger('click');
  const shares = () => w.findAll('[data-role] td:nth-child(2) input');
  await shares()[0]!.setValue('12.5'); await shares()[1]!.setValue('80');
  expect(w.get('[data-sum]').text()).toContain('92.5%，要正好 100%');
  await shares()[1]!.setValue('87.5');
  await w.get('[name=up-1]').setValue('300');
  answers['PUT rule'] = { ...base, draft: { ...empty, roles: [{ ...empty.roles[0], bps: 1250 }, { ...empty.roles[1], bps: 8750 }] }, missing: ['BANDS', 'ACCOUNT'] };
  await w.get('form').trigger('submit'); await flushPromises();
  expect(sent[0]![2]).toMatchObject({ roles: [{ key: 'SURVEY', bps: 1250 }, { key: 'OPERATOR', bps: 8750 }], bands: { upToFen: [30000, null], bps: [null, null, null] }, payDays: 15 });
  expect(w.findAll('[data-missing] li')).toHaveLength(2);
  expect(w.get<HTMLButtonElement>('[data-publish-hall-rule]').element.disabled).toBe(true);
});

it('sends a listing back only with a reason, and verifies it', async () => {
  const detail = { ...card, files: [], quotes: [], roles: [], gridOn: null, signedOn: null, changedSinceCheck: false, money: null, access: [], events: [] };
  answers = { listings: { listings: [card], people: [], ready: true }, 'listings/l-1': detail, 'POST listings/l-1/check': { ...detail, state: 'LISTED' } };
  const w = mount(HallProjectsView); await flushPromises();
  await w.get('[data-listing] button').trigger('click'); await flushPromises();
  await w.get('[data-hall-back]').trigger('click');
  expect(w.emitted('guard')!.at(-1)).toEqual([true]);
  await w.get('[data-hall-ask] input').setValue('缺电费单'); await w.get('[data-hall-ask]').trigger('submit'); await flushPromises();
  expect(sent).toEqual([['POST', 'listings/l-1/check', { ok: false, note: '缺电费单' }]]);
});

it('cannot verify before a rule is published', async () => {
  answers = { listings: { listings: [card], people: [], ready: false }, 'listings/l-1': { ...card, files: [], quotes: [], roles: [], gridOn: null, signedOn: null, changedSinceCheck: false, money: null, access: [], events: [] } };
  const w = mount(HallProjectsView); await flushPromises();
  await w.get('[data-listing] button').trigger('click'); await flushPromises();
  expect(w.get<HTMLButtonElement>('[data-hall-pass]').element.disabled).toBe(true);
});

it('writes down a payout, and offers none for work that is not confirmed', async () => {
  const row = { ...card, state: 'SIGNED', receivedFen: 500_000, feeFen: 10_000, gridOn: null, signedOn: '2026-12-01', payer: '示例买方', deposits: [], lines: [],
    roles: [share('SURVEY', '现场勘察', { openFen: 12_345, dueFen: 12_345, checkedAt: '2026-12-02', payBy: '2026-12-16' }), share('FILING', '手续备案', { heldFen: 999, dueFen: 999, holder: 'h-2' })] };
  answers = { money: { listings: [row], today: '2026-12-31' }, 'POST money/l-1/payouts': new Response(JSON.stringify({ detail: 'PROJECT_HALL_LINE_TWICE' }), { status: 409 }) };
  const w = mount(HallMoneyView); await flushPromises();
  expect(w.text()).toContain('1 笔待付');
  await w.get('[data-part=payouts]').trigger('click');
  expect(w.findAll('[data-payable]')).toHaveLength(2);
  expect(w.findAll('[data-pay]')).toHaveLength(1);
  expect(w.text()).toContain('已超过期限'); expect(w.text()).toContain('工作还没确认');
  await w.get('[data-pay]').trigger('click');
  await w.get('[name=bank-ref]').setValue('REF-1'); await w.get('[data-hall-entry]').trigger('submit'); await flushPromises();
  expect(sent).toEqual([['POST', 'money/l-1/payouts', { amountFen: 12_345, day: '2026-12-31', bankRef: 'REF-1', note: '', holderId: 'h-1' }]]);
  expect(w.get('[role=alert]').text()).toContain('流水号已经登记过了');
  expect(w.find('[data-hall-entry]').exists()).toBe(true);
});

it('gives finance the money page and nothing else of the hall', () => {
  const li = { owner: false, roles: ['FINANCE'] as const };
  expect(['hall', 'hall-projects', 'hall-money'].map(key => mayOpen(li, adminPages.get(key)!))).toEqual([false, false, true]);
});
