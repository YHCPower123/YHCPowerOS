// @vitest-environment jsdom
import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { accessTo, asksForSignIn, missingAccess, moduleOf, parseAccountAccess, type AccountAccess } from './accountAccess';
import type { ProductAccountStatus } from './productAccount';
import { useAccountAccess } from './useAccountAccess';
import { editionHighlights } from '../features/account/accountEditionGuide';

const answer = (modules: AccountAccess['modules'], need: AccountAccess['need'] = {}, revision = 2): AccountAccess =>
  ({ revision, tier: 'REGISTERED', modules, need, projects: null });
const user = (userId: string) => ({ userId, loginName: '', displayName: userId });
beforeEach(() => localStorage.clear());

it('keeps every page as it was while the platform has given no answer', () => {
  expect(accessTo(null, 'iot-operations')).toEqual({ level: 'USE', need: null });
  expect(missingAccess(null, 'finance-tool')).toBeNull();
  expect(moduleOf('tools')).toBeNull();
  expect(moduleOf('project-ai')).toBe('project');
  expect(moduleOf('ev-data')).toBe('project');
});

it('follows the rule and leaves the sign-in to pages that ask for it themselves', () => {
  const access = answer({ 'finance-tool': 'VIEW', 'ai-chat': 'VIEW', knowledge: 'VIEW', project: 'VIEW', 'cable-loss': 'HIDE' },
    { 'finance-tool': 'OEM', 'ai-chat': 'REGISTERED', knowledge: 'REGISTERED', project: null, 'cable-loss': null });
  expect(missingAccess(access, 'finance-tool')).toEqual({ level: 'VIEW', need: 'OEM' });
  expect(asksForSignIn('ai-chat') && missingAccess(access, 'ai-chat')).toBeNull();
  expect(missingAccess(access, 'knowledge')).toEqual({ level: 'VIEW', need: 'REGISTERED' });
  expect(missingAccess(access, 'simulation')).toEqual({ level: 'VIEW', need: null });
  expect(accessTo(access, 'cable-loss').level).toBe('HIDE');
  // A page added later than the rule stays open.
  expect(missingAccess(access, 'products')).toBeNull();
});

it('refuses an answer it cannot read', () => {
  expect(parseAccountAccess({ detail: 'x' })).toBeNull();
  expect(parseAccountAccess({ ...answer({ a: 'EVERYTHING' as never }) })).toBeNull();
  expect(parseAccountAccess(answer({ a: 'USE' }))).toMatchObject({ revision: 2 });
});

function run(account: ReturnType<typeof ref<ProductAccountStatus>>, read: (epoch: number | null) => Promise<unknown>) {
  let found!: ReturnType<typeof useAccountAccess>;
  const wrapper = mount(defineComponent({ setup() { found = useAccountAccess(account as never, read); return () => h('i'); } }));
  return { wrapper, get access() { return found.access.value; }, refresh: () => found.refresh() };
}

it('asks again for another account and keeps the last answer of the same person offline', async () => {
  const account = ref<ProductAccountStatus>({ epoch: 0, user: null, connected: false });
  const read = vi.fn(async (epoch: number | null) => answer({ tools: 'USE' }, {}, epoch === null ? 1 : 5));
  const first = run(account, read);
  await flushPromises();
  expect(read).toHaveBeenLastCalledWith(null);
  account.value = { epoch: 1, user: user('a'), connected: true };
  await flushPromises();
  expect(read).toHaveBeenLastCalledWith(1);
  expect(first.access?.revision).toBe(5);
  account.value = { epoch: 2, user: user('b'), connected: false };
  await flushPromises();
  expect(first.access).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  first.wrapper.unmount();

  const offline = run(ref<ProductAccountStatus>({ epoch: 0, user: user('a'), connected: true }), () => Promise.reject(Error('offline')));
  await flushPromises();
  expect(offline.access?.revision).toBe(5);
  offline.wrapper.unmount();
});

it('ignores an answer that arrives after the account changed', async () => {
  const account = ref<ProductAccountStatus>({ epoch: 1, user: user('a'), connected: true });
  const waiting: ((value: unknown) => void)[] = [];
  const page = run(account, () => new Promise(resolve => waiting.push(resolve)));
  account.value = { epoch: 2, user: user('b'), connected: true };
  await flushPromises();
  waiting[1]!(answer({}, {}, 8)); waiting[0]!(answer({}, {}, 7));
  await flushPromises();
  expect(page.access?.revision).toBe(8);
  expect(localStorage.getItem('yhcpoweros.account-access.v1.b')).toContain('"revision":8');
  expect(localStorage.getItem('yhcpoweros.account-access.v1.a')).toBeNull();
  page.wrapper.unmount();
});

it('shows the published number of cloud projects in the edition texts', () => {
  const projects = { REGISTERED: { projects: 20, keepDays: 30 }, OEM: { projects: 200, keepDays: null }, TEAM_OEM: { projects: 200, keepDays: null } };
  expect(editionHighlights('free')).toContain('云端同步 10 个项目');
  expect(editionHighlights('free', projects)[0]).toBe('云端临时保存 20 个项目，每个 30 天');
  expect(editionHighlights('personal', projects)).toContain('云端长期保存 200 个项目');
});
