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
  expect(wrapper.text().includes('在小程序确认')).toBe('mode' in code);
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
  ['production', 'https://other.yhcpower.com', 'https://other.yhcpower.com', true],
  ['production', 'http://admin.example.com', 'http://admin.example.com', false],
  ['staging', 'https://staging.example.com', 'https://staging.example.com', true],
  ['staging', 'https://admin.example.com', 'https://admin.example.com', true],
  ['production', 'https://staging.example.com', 'https://staging.example.com', true],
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

it.each([
  [{ wechat: false, password: false, setup: true }, true],
  [{ wechat: true, password: true, setup: false }, false],
])('signs in with a password when the site offers %j', async (signIn, setsUp) => {
  const origin = 'https://www.example.com';
  vi.stubGlobal('location', { origin });
  const admin = { ...session, mode: 'PLATFORM_ADMIN', environment: 'production', clientId: 'platform-admin' };
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/acceptance/entry') return Response.json({ mode: admin.mode, environment: admin.environment, origin, clientId: admin.clientId, signIn });
    if (init?.method === 'POST') {
      sent.push([url, JSON.parse(String(init.body))]);
      return sent.length === 1 ? Response.json({ detail: setsUp ? 'ADMIN_SETUP_CODE_WRONG' : 'ADMIN_PASSWORD_WRONG' }, { status: 401 }) : Response.json(admin);
    }
    return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : new Response('{}', { status: 401 });
  }));
  const wrapper = mount(AcceptanceRoot, { global: { stubs: { App: { template: '<div data-original-app />' } } } });
  await flushPromises();
  expect(wrapper.find('[data-admin-wechat-start]').exists()).toBe(signIn.wechat);
  const submit = async () => {
    if (setsUp) { await wrapper.get('[name=code]').setValue('abcde-fghjk'); await wrapper.get('[name=again]').setValue('SYNTHETIC pass'); }
    await wrapper.get('[name=password]').setValue('SYNTHETIC pass');
    await wrapper.get('form').trigger('submit'); await flushPromises();
  };
  await submit();
  expect(wrapper.get('[role=alert]').text()).toContain(setsUp ? '安装码不对' : '密码不对');
  await submit();
  expect(wrapper.find('[data-original-app]').exists()).toBe(true);
  expect(sent[1]).toEqual(setsUp ? ['/api/v2/admin-access/setup', { code: 'abcde-fghjk', password: 'SYNTHETIC pass' }]
    : ['/api/v2/admin-access/password', { password: 'SYNTHETIC pass' }]);
  await wrapper.get('[data-acceptance-logout]').trigger('click'); await flushPromises();
  expect(wrapper.find('[name=code]').exists()).toBe(false);  // the code is used; from now on it is the password
  expect(wrapper.find('[name=password]').exists()).toBe(true);
  wrapper.unmount();
});

it('tells how to get a setup code when nobody can sign in', async () => {
  vi.stubGlobal('location', { origin: 'https://www.example.com' });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/entry') ? Response.json({ mode: 'PLATFORM_ADMIN', environment: 'production',
    origin: 'https://www.example.com', clientId: 'platform-admin', signIn: { wechat: false, password: false, setup: false } }) : new Response('{}', { status: 401 })));
  const wrapper = mount(AcceptanceRoot, { global: { stubs: { App: true } } });
  await flushPromises();
  expect(wrapper.get('[data-no-way]').text()).toContain('setup-code');
  wrapper.unmount();
});
