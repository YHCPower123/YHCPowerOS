// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';

const fetcher = vi.hoisted(() => vi.fn());
vi.mock('../lib/acceptanceSession', () => ({ catalogFetch: fetcher }));
import AccountAccessView from './AccountAccessView.vue';
import { adminPages } from '../lib/adminMenu';

const level = (...row: string[]) => Object.fromEntries(['VISITOR', 'REGISTERED', 'OEM', 'TEAM_OEM'].map((tier, index) => [tier, row[index]]));
const content = () => ({
  tiers: { REGISTERED: { projects: 10, keepDays: 15 }, OEM: { projects: 100, keepDays: null }, TEAM_OEM: { projects: 300, keepDays: null } }, addOn: { projects: 100, yearlyPriceFen: 9900 },
  rules: [{ key: 'everyone', name: '所有人可用', levels: level('USE', 'USE', 'USE', 'USE') }, { key: 'signed-in', name: '登录后可用', levels: level('VIEW', 'USE', 'USE', 'USE') },
    { key: 'display', name: '只展示页面', levels: level('VIEW', 'VIEW', 'VIEW', 'VIEW') }],
  modules: { 'ai-chat': { desktop: 'signed-in', web: 'signed-in' }, 'finance-tool': { desktop: 'everyone', web: 'display' } },
});
const catalog = { tiers: [['VISITOR', '游客'], ['REGISTERED', '注册用户'], ['OEM', 'OEM 用户'], ['TEAM_OEM', '团队 OEM 用户']].map(([key, title]) => ({ key, title })),
  clients: [{ key: 'desktop', title: '桌面端' }, { key: 'web', title: '网页端' }],
  modules: [{ key: 'ai-chat', title: 'AI 对话', group: '工作台', signIn: ['desktop', 'web'], displayOnWeb: false },
    { key: 'finance-tool', title: '财务测算', group: '方案与工具', signIn: [], displayOnWeb: true }] };
const user = { userId: 'u-1', displayName: '王工', loginName: 'wang', tier: 'REGISTERED', used: 4, limit: 10, added: 0, ownLimit: null, keepDays: 15, temporary: 4, ending: 1 };
let state: Record<string, unknown>, sent: { url: string; method: string; body: unknown }[];

beforeEach(() => {
  state = { countryCode: 'CN', ruleKey: 'ACCOUNT_ACCESS', revision: 1, draft: null, published: content(), publishedRevision: 1, publishedAt: '2026-12-23T00:00:00Z' };
  sent = [];
  fetcher.mockReset().mockImplementation(async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (init.method && init.method !== 'GET') sent.push({ url, method: init.method, body });
    if (url.endsWith('/account-access/modules')) return Response.json(catalog);
    if (url.includes('/history')) return Response.json({ items: [] });
    if (url.includes('/draft')) state = { ...state, revision: 2, draft: body.content };
    if (url.includes('/publish')) state = { ...state, revision: 3, draft: null, published: state.draft, publishedRevision: 2 };
    return Response.json(url.includes('/cloud-projects') ? { total: 1, items: [user] } : state);
  });
});
async function open(part: string) {
  const wrapper = mount(AccountAccessView);
  await flushPromises();
  await wrapper.get(`[data-part=${part}]`).trigger('click');
  await flushPromises();
  return wrapper;
}

it('gives every module one of the shared rules for each client and offers only rules that can work', async () => {
  const wrapper = await open('modules');
  const web = wrapper.get<HTMLSelectElement>('[data-access="finance-tool:web"]');
  expect(web.element.value).toBe('display');
  expect(web.findAll('option').map(option => (option.element as HTMLOptionElement).disabled)).toEqual([true, true, false]);
  expect(wrapper.get('[data-access="ai-chat:web"]').findAll('option').map(option => (option.element as HTMLOptionElement).disabled)).toEqual([true, false, false]);
  await wrapper.get('[data-access="finance-tool:desktop"]').setValue('signed-in');
  await wrapper.get('[data-save]').trigger('click'); await flushPromises();
  expect(sent[0]).toMatchObject({ method: 'PUT', body: { expectedRevision: 1, content: { modules: { 'finance-tool': { desktop: 'signed-in', web: 'display' } } } } });
  await wrapper.get('[data-publish]').trigger('click');
  expect(wrapper.get('[role=alertdialog]').text()).toContain('桌面端和网页端几分钟内按新规则显示');
  await wrapper.get('[data-confirm-publish]').trigger('click'); await flushPromises();
  expect(sent[1]!.url).toContain('/calculation-rules/ACCOUNT_ACCESS/publish');
  expect(wrapper.text()).not.toContain('新建的项目');
});

it('adds a rule, and a rule in use cannot be deleted', async () => {
  const wrapper = await open('rules');
  expect(wrapper.get('[data-rule=signed-in] button').attributes('disabled')).toBeDefined();
  await wrapper.get('[data-add-rule]').trigger('click');
  const row = wrapper.get('[data-rule=custom-1]');
  await row.get('input').setValue('会员先用');
  expect(row.get('button').attributes('disabled')).toBeUndefined();
  await wrapper.get('[data-save]').trigger('click'); await flushPromises();
  expect((sent[0]!.body as { content: ReturnType<typeof content> }).content.rules.at(-1)).toMatchObject({ key: 'custom-1', name: '会员先用' });
});

it('sets how many projects are kept and for how long, and one user may have a number of their own', async () => {
  const wrapper = await open('projects');
  const free = wrapper.get('[data-tier=REGISTERED]');
  await free.findAll('input')[1]!.setValue('30');
  await wrapper.get('[data-tier=OEM] select').setValue('days');
  await wrapper.get('[data-save]').trigger('click'); await flushPromises();
  expect(sent[0]).toMatchObject({ body: { content: { tiers: { REGISTERED: { projects: 10, keepDays: 30 }, OEM: { projects: 100, keepDays: 15 }, TEAM_OEM: { projects: 300, keepDays: null } } } } });
  expect(wrapper.get('[data-project-usage]').text()).toContain('4 / 10');
  await wrapper.get('[data-limit=u-1]').trigger('click');
  await wrapper.get('[data-limit-editor] input[type=checkbox]').setValue(true);
  await wrapper.get('[data-limit-editor] input[type=number]').setValue('25');
  await wrapper.get('[data-limit-editor]').trigger('submit'); await flushPromises();
  expect(sent[1]).toEqual({ url: '/api/v2/admin/cloud-projects/u-1/limit', method: 'PUT', body: { projects: 25 } });
});

it('is declared once in the menu, for the people who look after accounts', () => {
  expect(adminPages.get('account-access')).toMatchObject({ role: 'OPERATIONS', group: { key: 'accounts' } });
});

it('sets how many projects an add-on has and what it costs, also for a version from before add-ons', async () => {
  const { addOn: _none, ...before } = content();
  state = { ...state, published: before };
  const wrapper = await open('projects');
  const [size, price] = wrapper.get('[data-add-on]').findAll<HTMLInputElement>('input');
  expect([size!.element.value, price!.element.value]).toEqual(['100', '99']);
  await size!.setValue(50); await price!.setValue('59.9'); await price!.trigger('change');
  await wrapper.get('[data-save]').trigger('click'); await flushPromises();
  expect(sent[0]).toMatchObject({ method: 'PUT', body: { content: { addOn: { projects: 50, yearlyPriceFen: 5990 } } } });
});

it('sets the room for files of the building record and its price, also for a version without them', async () => {
  const wrapper = await open('files');
  const value = (row: string) => wrapper.get<HTMLInputElement>(`[data-space=${row}] input`).element.value;
  expect([value('REGISTERED'), wrapper.get<HTMLSelectElement>('[data-space=REGISTERED] select').element.value]).toEqual(['100', 'MB']);
  expect(wrapper.get<HTMLSelectElement>('[data-space=TEAM_OEM] select').element.value).toBe('GB');
  await wrapper.get('[data-space=OEM] input').setValue('2.5'); await wrapper.get('[data-space=OEM] input').trigger('change');
  await wrapper.get('[data-space=REGISTERED] select').setValue('GB');
  await wrapper.get('[data-file-mb]').setValue(8);
  const [size, price] = wrapper.get('[data-space-add-on]').findAll<HTMLInputElement>('input');
  await size!.setValue(3); await price!.setValue('7.5'); await price!.trigger('change');
  await wrapper.get('[data-save]').trigger('click'); await flushPromises();
  expect(sent[0]).toMatchObject({ method: 'PUT', body: { content: { buildFiles: { fileMb: 8, spaceMb: { REGISTERED: 102400, OEM: 2560 }, addOn: { gb: 3, yearlyPriceFen: 750 } } } } });
});

it('shows bought projects and leaves them out of the limit of one\'s own', async () => {
  Object.assign(user, { tier: 'OEM', limit: 200, added: 100 });
  try {
    const wrapper = await open('projects');
    expect(wrapper.get('[data-project-usage]').text()).toContain('4 / 200（含加购 100）');
    await wrapper.get('[data-limit="u-1"]').trigger('click');
    await wrapper.get('[data-limit-editor] input[type=checkbox]').setValue(true);
    expect(wrapper.get<HTMLInputElement>('[data-limit-editor] input[type=number]').element.value).toBe('100');
    expect(wrapper.get('[data-limit-editor]').text()).toContain('另加已购买的 100 个');
  } finally { Object.assign(user, { tier: 'REGISTERED', limit: 10, added: 0 }); }
});
