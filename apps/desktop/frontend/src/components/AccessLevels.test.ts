import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import AppShell from './AppShell.vue';
import AccessGuide from './AccessGuide.vue';
import TemporaryProjects from './TemporaryProjects.vue';
import ToolsPage from '../features/tools/ToolsPage.vue';
import { accountAccessKey, type AccountAccess } from '../application/accountAccess';
import type { ScreenId } from '../app/screen';

const access: AccountAccess = { revision: 2, tier: 'VISITOR', projects: null,
  modules: { products: 'HIDE', knowledge: 'VIEW', 'finance-tool': 'VIEW', 'optimization-tool': 'VIEW', 'cable-loss': 'HIDE', 'ai-rules': 'HIDE', 'price-library': 'USE', 'iot-operations': 'VIEW' },
  need: { knowledge: 'REGISTERED', 'finance-tool': 'OEM', 'optimization-tool': 'TEAM_OEM', products: null, 'iot-operations': null } };
const provide = { [accountAccessKey as symbol]: computed(() => access) };
const shell = (screen: ScreenId, act = vi.fn()) => ({ act, page: mount(AppShell, { props: { screen, mode: 'ai' }, slots: { default: '<button id="act">保存</button>' }, global: { provide } }) });
beforeEach(() => localStorage.clear());
afterEach(() => { vi.unstubAllEnvs(); localStorage.clear(); });

it('leaves hidden modules out of the navigation and the tool list', () => {
  const { page } = shell('start');
  expect(page.find('[data-screen=products]').exists()).toBe(false);
  expect(page.find('[data-screen=knowledge]').exists()).toBe(true);
  const tools = mount(ToolsPage, { props: { panel: null }, global: { provide } });
  expect(tools.text()).not.toContain('线损模拟仿真');
  expect(tools.text()).not.toContain('AI 问答规则');
  expect(tools.text()).toContain('财务测算');
});

it('opens 3D资产 at the first part this person sees and lists only those parts', async () => {
  const seen = (modules: AccountAccess['modules']) => ({ [accountAccessKey as symbol]: computed(() => ({ ...access, modules: { ...access.modules, ...modules } })) });
  const parts = (page: ReturnType<typeof shell>['page']) => page.findAll('[data-asset-page]').map(button => button.text());
  const open = (modules: AccountAccess['modules'], screen: ScreenId) => mount(AppShell, { props: { screen, mode: 'ai' }, global: { provide: seen(modules) } });
  const all = open({ products: 'USE', 'rooftop-visual': 'USE' }, 'models-3d');
  expect(all.get('.approved-context-sidebar h2').text()).toBe('3D资产');
  expect(parts(all)).toEqual(['AI效果图', '3D模型库', '3D场景']);
  expect(all.get('[aria-current=page][data-asset-page]').text()).toBe('3D模型库');
  await all.get('[data-asset-page=scenes-3d]').trigger('click');
  expect(all.emitted('navigate')).toEqual([['scenes-3d']]);

  const some = { products: 'HIDE', 'rooftop-visual': 'HIDE' } as const;
  expect(parts(open(some, 'scenes-3d'))).toEqual(['3D场景']);
  const tools = mount(ToolsPage, { props: { panel: null }, global: { provide: seen(some) } });
  await tools.get('[data-tool=rooftop-visual]').trigger('click');
  expect(tools.emitted('navigate')).toEqual([['scenes-3d']]);
  expect(mount(ToolsPage, { props: { panel: null }, global: { provide: seen({ ...some, knowledge: 'HIDE' }) } }).find('[data-tool=rooftop-visual]').exists()).toBe(false);
});

it('shows a page that may only be looked at and asks for exactly what is missing', async () => {
  const signIn = shell('knowledge').page;
  expect(signIn.get('[data-access-notice]').text()).toContain('登录后可以使用知识库');
  await signIn.get('#act').trigger('click');
  expect(signIn.emitted('project-login')).toHaveLength(1);

  const paid = shell('finance-tool').page;
  expect(paid.get('[data-access-notice]').text()).toContain('财务测算需要开通 OEM 后使用');
  await paid.get('#act').trigger('click');
  expect(paid.emitted('access-needed')).toEqual([[{ feature: '财务测算', need: 'OEM' }]]);
  expect(shell('optimization-tool').page.get('[data-access-notice]').text()).toContain('需要开通团队定制版后使用');

  const nobody = shell('iot-operations').page;
  expect(nobody.get('[data-access-notice]').text()).toBe('能碳管理目前只能查看。');
  await nobody.get('#act').trigger('click');
  expect(nobody.emitted('access-needed')).toEqual([[{ feature: '能碳管理', need: null }]]);
});

it('holds the settings of energy management to the same rule', async () => {
  const rule = (level: 'USE' | 'VIEW' | 'HIDE') => ({ [accountAccessKey as symbol]: computed(() => ({ ...access, modules: { ...access.modules, 'iot-operations': level }, need: { ...access.need, 'iot-operations': 'OEM' as const } })) });
  const open = async (level: 'USE' | 'VIEW' | 'HIDE') => {
    const page = mount(AppShell, { props: { screen: 'start', mode: 'ai' }, global: { provide: rule(level) } });
    await page.get('.admin-entry').trigger('click');
    return page;
  };
  const looking = await open('VIEW');
  await looking.get('[data-category=companies]').trigger('click');
  expect(looking.get('[data-access-notice]').text()).toContain('能碳管理需要开通 OEM 后使用');
  await looking.get('[data-access-notice] button').trigger('click');
  expect(looking.emitted('access-needed')).toEqual([[{ feature: '能碳管理', need: 'OEM' }]]);
  const hidden = await open('HIDE');
  expect(hidden.find('[data-category=companies]').exists()).toBe(false);
  expect(hidden.find('[data-category=display]').exists()).toBe(true);
  const free = await open('USE');
  await free.get('[data-category=companies]').trigger('click');
  expect(free.find('[data-access-notice]').exists()).toBe(false);
});

it('stops nothing on a page that may be used', async () => {
  const page = shell('price-library').page;
  await page.get('#act').trigger('click');
  expect(page.find('[data-access-notice]').exists()).toBe(false);
  expect(page.emitted('access-needed')).toBeUndefined();
});

it('keeps the browser message for pages that only the desktop runs', () => {
  vi.stubEnv('VITE_WEB_EDITION', '1');
  expect(shell('iot-operations').page.text()).toContain('网页端展示能碳管理的页面样式');
  const paid = shell('finance-tool').page;
  expect(paid.text()).toContain('需要开通 OEM 后使用');
  expect(paid.text()).not.toContain('网页端展示');
});

it('says what nobody may use yet', async () => {
  const guide = mount(AccessGuide, { props: { request: { feature: '能碳管理' } }, attachTo: document.body });
  expect(document.body.textContent).toContain('能碳管理目前只能查看');
  guide.unmount();
});

it('does not ask to save what this computer uploaded itself', () => {
  const row = { versionId: 'v', sha256: 'a'.repeat(64), expiresAt: '2026-12-15T00:00:00Z', status: 'ACTIVE' as const, visualSha256: null };
  const page = mount(TemporaryProjects, { props: { state: { limit: 10, used: 2, uploadedProjectIds: [], temporaryRelayEnabled: true, retentionDays: 30, serverTime: '2026-11-30T00:00:00Z',
    temporaryProjects: [{ ...row, projectId: 'project-from-here', source: 'DESKTOP' }, { ...row, versionId: 'w', projectId: 'project-from-web', source: 'H5' }] } } });
  expect(page.findAll('li')).toHaveLength(1);
  expect(page.text()).toContain('from-web');
  expect(page.text()).toContain('云端临时保存 30 天');
  expect(page.emitted('pending-count')).toEqual([[1]]);
});
