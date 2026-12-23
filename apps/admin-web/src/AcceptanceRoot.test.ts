import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AcceptanceRoot from './AcceptanceRoot.vue';
import { configureAcceptance } from './lib/acceptanceSession';

const profile = { mode: 'LOOPBACK_ACCEPTANCE', environment: 'local', origin: 'http://127.0.0.1:18205',
  clientId: 'admin-local-acceptance', credentialId: 'accept-20261003-local-admin' };
const session = { mode: 'LOOPBACK_ACCEPTANCE', environment: 'local', clientId: profile.clientId,
  userId: 'ec6fca6f-708b-4192-a2d4-a530cb06fca5', displayName: 'SYNTHETIC operator',
  csrfToken: 'a'.repeat(64), expiresAt: '2032-06-04T20:00:00Z', credentialExpiresAt: '2032-06-11T12:00:00Z' };

beforeEach(() => { configureAcceptance(null); vi.stubGlobal('location', { origin: profile.origin }); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); configureAcceptance(null); });

it('mounts existing App only after verified login and clears the secret input', async () => {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/entry')) return new Response(JSON.stringify(profile));
    if (init?.method === 'POST') return new Response(JSON.stringify(session));
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return new Response('{}', { status: 401 });
  });
  vi.stubGlobal('fetch', fetcher);
  const wrapper = mount(AcceptanceRoot, { global: { stubs: { App: { template: '<div data-original-app>original classification</div>' } } } });
  await flushPromises();
  expect(wrapper.find('[data-original-app]').exists()).toBe(false);
  await wrapper.get('input[type=password]').setValue('SYNTHETIC-only');
  await wrapper.get('form').trigger('submit'); await flushPromises();
  expect(wrapper.find('[data-original-app]').exists()).toBe(true);
  expect(wrapper.html()).not.toContain('SYNTHETIC-only');
  expect(wrapper.text()).toContain('SYNTHETIC operator');
  await wrapper.get('[data-acceptance-logout]').trigger('click'); await flushPromises();
  expect(wrapper.find('[data-original-app]').exists()).toBe(false);
  expect((wrapper.get('input[type=password]').element as HTMLInputElement).value).toBe('');
  const logout = fetcher.mock.calls.find(([, init]) => init?.method === 'DELETE');
  expect(new Headers(logout?.[1]?.headers).get('X-CSRF-Token')).toBe(session.csrfToken);
  wrapper.unmount();
});

it('fails closed on discovery failure and never renders backend error text containing secrets', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('SYNTHETIC-secret-error', { status: 503 })));
  const wrapper = mount(AcceptanceRoot, { global: { stubs: { App: { template: '<div data-original-app />' } } } });
  await flushPromises();
  expect(wrapper.find('[data-original-app]').exists()).toBe(false);
  expect(wrapper.text()).toContain('访问配置');
  expect(wrapper.text()).not.toContain('SYNTHETIC-secret-error');
  wrapper.unmount();
});

it('keeps the original App when acceptance is explicitly disabled', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ mode: 'DISABLED' }))));
  const wrapper = mount(AcceptanceRoot, { global: { stubs: { App: { template: '<div data-original-app />' } } } });
  await flushPromises();
  expect(wrapper.find('[data-original-app]').exists()).toBe(true);
  wrapper.unmount();
});

it.each([
  ['http://admin-production.yhcpower.localhost:18443', {}],
  ['https://admin.example.com', {}],
  ['https://admin.example.com', { mode: 'mini-program', qrImage: 'data:image/jpeg;base64,/9j/4AAQ' }],
])('opens Admin at %s only after the configured WeChat scan completes %j', async (origin, code) => {
  vi.stubGlobal('location', { origin });
  const admin = { ...session, mode: 'PLATFORM_ADMIN', environment: 'production', clientId: 'platform-admin' };
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/acceptance/entry') return new Response(JSON.stringify({
      mode: admin.mode, environment: admin.environment, origin, clientId: admin.clientId,
    }));
    if (url === '/api/v2/admin-access/wechat/start')
      return new Response(JSON.stringify({ qrImage: 'data:image/svg+xml;base64,AAAA', expiresAt: '2032-06-04T20:00:00Z', ...code }));
    if (url === '/api/v2/admin-access/wechat/poll')
      return new Response(JSON.stringify({ state: 'confirmed', session: admin }));
    if (url === '/api/v2/admin-access/session' && init?.method === 'DELETE')
      return new Response(null, { status: 204 });
    return new Response('{}', { status: 401 });
  });
  vi.stubGlobal('fetch', fetcher);
  const wrapper = mount(AcceptanceRoot, { global: { stubs: { App: { template: '<div data-original-app />' } } } });
  await flushPromises();
  expect(wrapper.find('[data-original-app]').exists()).toBe(false);
  expect(wrapper.find('input[type=password]').exists()).toBe(false);
  await wrapper.get('[data-admin-wechat-start]').trigger('click');
  await flushPromises();
  expect(wrapper.get('img').attributes('alt')).toBe('微信管理员登录二维码');
  expect(wrapper.text().includes('在源和储小程序确认')).toBe('mode' in code);
  await vi.waitFor(() => expect(wrapper.find('[data-original-app]').exists()).toBe(true), { timeout: 3000 });
  expect(fetcher.mock.calls.some(([url]) => url === '/api/v2/admin-access/wechat/poll')).toBe(true);
  await wrapper.get('[data-acceptance-logout]').trigger('click');
  await flushPromises();
  expect(wrapper.find('[data-original-app]').exists()).toBe(false);
  wrapper.unmount();
});

it.each([
  ['production', 'https://admin.example.com', 'https://admin.example.com', true],
  ['production', 'https://admin.example.com', 'https://other.yhcpower.com', false],
  ['production', 'https://other.yhcpower.com', 'https://other.yhcpower.com', false],
  ['production', 'http://admin.example.com', 'http://admin.example.com', false],
  ['staging', 'https://staging.example.com', 'https://staging.example.com', true],
  ['staging', 'https://admin.example.com', 'https://admin.example.com', false],
  ['production', 'https://staging.example.com', 'https://staging.example.com', false],
])('validates the %s Admin origin %s against %s', async (environment, origin, browserOrigin, allowed) => {
  vi.stubGlobal('location', { origin: browserOrigin });
  const admin = { ...session, mode: 'PLATFORM_ADMIN', environment, clientId: 'platform-admin' };
  const fetcher = vi.fn(async (url: string) => url === '/api/v1/acceptance/entry'
    ? Response.json({ mode: admin.mode, environment: admin.environment, origin, clientId: admin.clientId })
    : Response.json(admin));
  vi.stubGlobal('fetch', fetcher);
  const wrapper = mount(AcceptanceRoot, { global: { stubs: { App: { template: '<div data-original-app />' } } } });
  await flushPromises();
  expect(wrapper.find('[data-original-app]').exists()).toBe(allowed);
  expect(fetcher.mock.calls.some(([url]) => url === '/api/v2/admin-access/session')).toBe(allowed);
  wrapper.unmount();
});
