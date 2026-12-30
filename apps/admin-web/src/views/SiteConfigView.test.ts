import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import type { SiteConfig } from '../api/siteConfig';
import { pagePartShell } from '../lib/pageParts';
const picture = vi.hoisted(() => ({ text: null as string | null }));
vi.mock('../lib/qrPicture', () => ({ qrText: async () => picture.text }));
import SiteConfigView from './SiteConfigView.vue';

const shell = { part: ref(''), parts: shallowRef([]), open: (part: string) => { shell.part.value = part; } };
afterEach(() => { shell.part.value = ''; vi.unstubAllGlobals(); vi.useRealTimers(); });

const none = { source: 'NONE', values: {}, kept: [] } as const;
const config = (change: Partial<SiteConfig> = {}): SiteConfig => ({ revision: 0, applied: true, origin: 'https://www.example.com', alipaySandbox: false,
  addresses: { wechatPay: 'https://www.example.com/api/v2/payments/wechat/notify' },
  sections: { official: none, mini: none, loginCode: none, miniUpload: none, sms: none, wechatPay: { source: 'SERVER', values: {}, kept: [] }, alipay: none, virtualPay: none, voice: none, render: none, storage: none, signing: none, publish: none, filing: none, map: none, verification: none }, ...change });

it('saves one section, never shows its secret again and waits until it is in use', async () => {
  vi.useFakeTimers();
  let saved = config();
  const sent: [string, unknown][] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)); sent.push([url, body]);
      saved = config({ revision: 1, applied: false, sections: { ...saved.sections, mini: { source: 'ADMIN', values: { appId: body.values.appId }, kept: ['appSecret'] } } });
    }
    return Response.json(saved);
  });
  const page = mount(SiteConfigView, { global: { provide: { [pagePartShell as symbol]: shell } } });
  await flushPromises();
  expect(page.get('[data-first-steps]').text()).toContain('还没有设置：微信小程序（用户扫码登录）、短信验证码（验证手机号）。');
  expect(page.get('[data-part=wechatPay]').text()).toContain('使用服务器上的文件');
  shell.open('mini');
  await flushPromises();
  const mini = page.get('[data-section=mini]');
  await mini.get('[name=appId]').setValue('wxaaaaaaaaaaaaaaaa');
  await mini.get('[name=appSecret]').setValue('SYNTHETIC');
  await mini.get('form').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['/api/v2/admin/system/site-config/mini', { expectedRevision: 0, values: { appId: 'wxaaaaaaaaaaaaaaaa', appSecret: 'SYNTHETIC' } }]]);
  const secret = mini.get('[name=appSecret]').element as HTMLInputElement;
  shell.open('');
  await flushPromises();
  expect(page.get('[data-part=mini]').text()).toContain('已设置');
  expect([secret.value, secret.placeholder, secret.required]).toEqual(['', '已设置，留空保留原来的', false]);
  expect(page.text()).toContain('正在换上新的配置');
  saved = { ...saved, applied: true };
  await vi.advanceTimersByTimeAsync(3000);
  expect(page.text()).not.toContain('正在换上新的配置');
  page.unmount();
});

it('marks the field that the server refuses, and clears a section only after a second click', async () => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if (init?.method === 'PUT') return Response.json({ detail: 'SITE_CONFIG_INPUT:signName' }, { status: 422 });
    if (url.endsWith('/validate')) return Response.json({ result: 'ADDRESS_NOT_ALLOWED' });
    return Response.json(config({ revision: 4, sections: { ...config().sections, official: { source: 'ADMIN', values: { appId: 'wx1' }, kept: ['appSecret'] } } }));
  });
  const page = mount(SiteConfigView, { global: { provide: { [pagePartShell as symbol]: shell } } });
  await flushPromises();
  shell.open('sms');
  await flushPromises();
  const sms = page.get('[data-section=sms]');
  await sms.get('form').trigger('submit');
  await flushPromises();
  expect(sms.get('.wrong').text()).toContain('短信签名');
  shell.open('official');
  await flushPromises();
  const official = page.get('[data-section=official]');
  await official.get('[data-check]').trigger('click');
  await flushPromises();
  expect(official.text()).toContain('IP 白名单');
  await official.get('[data-remove]').trigger('click');
  expect(calls.some(call => call.startsWith('DELETE'))).toBe(false);
  await official.get('[data-confirm]').trigger('click');
  await flushPromises();
  expect(calls).toContain('DELETE /api/v2/admin/system/site-config/official?expectedRevision=4');
  page.unmount();
});

it('asks for the test site only on the public site', async () => {
  for (const alipaySandbox of [false, true]) {
    vi.stubGlobal('fetch', async () => Response.json(config({ alipaySandbox })));
    const page = mount(SiteConfigView, { global: { provide: { [pagePartShell as symbol]: shell } } });
    await flushPromises();
    shell.open('miniUpload');
    await flushPromises();
    expect(page.find('[data-section=miniUpload] [name=testOrigin]').exists()).toBe(!alipaySandbox);
    page.unmount();
    shell.part.value = '';
  }
});

it('reads the signing secret from the picture of the QR code and saves it only on request', async () => {
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/validate')) return Response.json({ result: 'SIGN_OK' });
    if (init?.method === 'PUT') { sent.push(JSON.parse(String(init.body)).values); return Response.json(config({ revision: 5, sections: { ...config().sections, signing: { source: 'ADMIN', values: { email: 'a@b.cn' }, kept: ['secret'] } } })); }
    return Response.json(config());
  });
  const page = mount(SiteConfigView, { global: { provide: { [pagePartShell as symbol]: shell } } });
  await flushPromises();
  shell.open('signing');
  await flushPromises();
  const part = page.get('[data-section=signing]'), input = part.get<HTMLInputElement>('[data-qr=secret]');
  Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'qr.png', { type: 'image/png' })] });
  Object.defineProperty(input.element, 'value', { value: '', writable: true });
  const choose = async (text: string | null) => { picture.text = text; await input.trigger('change'); await flushPromises(); };
  await choose(null);
  expect(part.text()).toContain('没有找到清楚的二维码');
  await choose('https://example.com');
  expect(part.text()).toContain('不是 SimplySign 的激活二维码');
  await choose('otpauth://totp/x?secret=ABC');
  expect(part.get<HTMLInputElement>('[name=secret]').element.value).toBe('otpauth://totp/x?secret=ABC');
  expect(sent).toEqual([]);
  await part.get('[name=email]').setValue('a@b.cn');
  await part.get('form').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([{ email: 'a@b.cn', secret: 'otpauth://totp/x?secret=ABC' }]);
  expect(part.get<HTMLInputElement>('[name=secret]').element.value).toBe('');
  await part.get('[data-check]').trigger('click');
  await flushPromises();
  expect(part.text()).toContain('自动签名');
  page.unmount();
  shell.part.value = '';
});

it('switches the sign-in code only after a trial scan, and back at any time', async () => {
  const sent: unknown[] = [];
  let saved = config({ loginLink: { prefix: 'https://www.example.com/auth/wechat/go/main/', page: 'pages/workspace/index', trial: 'data:image/png;base64,AA==' } });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const { values } = JSON.parse(String(init.body)); sent.push([url, values]);
      saved = { ...saved, sections: { ...saved.sections, loginCode: { source: 'ADMIN', values, kept: [] } } };
    }
    return Response.json(saved);
  });
  const page = mount(SiteConfigView, { global: { provide: { [pagePartShell as symbol]: shell } } });
  await flushPromises();
  expect(page.get('[data-part=loginCode]').text()).toContain('小程序码');
  shell.open('loginCode');
  await flushPromises();
  const card = page.get('[data-section=loginCode]');
  expect(card.text()).toContain('https://www.example.com/auth/wechat/go/main/');
  expect((card.get('[data-way=link]').element as HTMLButtonElement).disabled).toBe(true);
  await card.get('input[type=checkbox]').setValue(true);
  await card.get('[data-way=link]').trigger('click');
  await flushPromises();
  await card.get('[data-way=mini]').trigger('click');
  await flushPromises();
  const address = '/api/v2/admin/system/site-config/loginCode';
  expect(sent).toEqual([[address, { way: 'link' }], [address, { way: 'mini' }]]);
  page.unmount();
});

it('offers no other sign-in code on a test site', async () => {
  vi.stubGlobal('fetch', async () => Response.json(config({ alipaySandbox: true, loginLink: null })));
  const page = mount(SiteConfigView, { global: { provide: { [pagePartShell as symbol]: shell } } });
  await flushPromises();
  expect(page.find('[data-part=loginCode]').exists()).toBe(false);
  page.unmount();
});

it('sets up the articles of the mini program one after the other and stops when WeChat refuses the key', async () => {
  const items = [{ id: 'POINTS-A', name: '300 源力点', amountFen: 200 }, { id: 'TEAM', name: '团队 OEM', amountFen: 298000 }, { id: 'CASH', name: '账户充值 1 元', amountFen: 100 }];
  const asked: string[] = [];
  let answers = ['READY', 'EXISTS', 'READY'];
  let saved = config();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/virtualPay/goods')) return Response.json({ sandbox: true, items });
    if (url.includes('/virtualPay/goods/')) { asked.push(`${init?.method} ${url.split('/').pop()}`); return Response.json({ result: answers.shift() }); }
    if (url.endsWith('/virtualPay/validate')) return Response.json({ result: 'VIRTUAL_KEY' });
    return Response.json(saved);
  });
  const open = async () => {
    const page = mount(SiteConfigView, { global: { provide: { [pagePartShell as symbol]: shell } } });
    await flushPromises(); shell.open('virtualPay'); await flushPromises();
    return page;
  };
  const before = await open();
  expect(before.find('[data-mini-goods]').exists()).toBe(false);
  before.unmount();
  saved = config({ sections: { ...config().sections, virtualPay: { source: 'ADMIN', values: { offerId: '1', environment: 'sandbox' }, kept: ['appKey'] } } });
  const page = await open();
  await page.get('[data-section=virtualPay] [data-check]').trigger('click');
  await flushPromises();
  expect(page.text()).toContain('现网还是沙箱的 AppKey');
  const goods = page.get('[data-mini-goods]');
  expect(goods.get('[data-goods=TEAM]').text()).toContain('2,980');
  await goods.get('[data-set-up]').trigger('click');
  await flushPromises();
  expect(asked).toEqual(['POST POINTS-A', 'POST TEAM', 'POST CASH']);
  expect(goods.get('[data-goods=TEAM]').text()).toContain('请核对价格');
  answers = ['KEY']; asked.length = 0;
  await goods.get('[data-set-up]').trigger('click');
  await flushPromises();
  expect(asked).toEqual(['POST POINTS-A']);
  expect(goods.get('[data-goods=TEAM]').text()).not.toContain('请核对价格');
  page.unmount();
});
