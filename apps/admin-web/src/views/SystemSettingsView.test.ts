import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { pagePartShell } from '../lib/pageParts';
import KnowledgeWechatSyncSettings from './KnowledgeWechatSyncSettings.vue';
import PlatformContact from './PlatformContact.vue';
import UpdateTimingSettings from './UpdateTimingSettings.vue';

afterEach(() => vi.unstubAllGlobals());

const emptyPlatformContact = { revision: 1, phone: '', groupQrCode: null, customerServiceQrCode: null };

it('edits the payment settings from the live system settings view', async () => {
  const View = (await import('./SystemSettingsView.vue')).default;
  const update = { revision: 1, startupDelayMinutes: 10, checkMode: 'EVERY_STARTUP', intervalDays: null };
  const route = '/api/v2/admin/system/payment';
  let initial = { revision: 1, wechatConfigured: true, paymentEnabled: false, aiDebitEnabled: false,
    rechargeTiers: [], maxAiPoints: null, welcomeLoginPoints: 3_000, referralRewardPoints: 2_000,
    personalOemPriceFen: 98_000, teamOemPriceFen: 398_000, teamOemTeamPoints: 0 };
  const saves: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === route) {
      if (init?.method === 'PUT') {
        const { expectedRevision, ...settings } = JSON.parse(String(init.body));
        saves.push({ expectedRevision, ...settings });
        initial = { ...initial, ...settings, revision: initial.revision + 1 };
      }
      return Response.json(initial);
    }
    return Response.json(url.endsWith('/platform-contact') ? emptyPlatformContact : update);
  });
  const shell = { part: ref(''), parts: shallowRef([]), open: (part: string) => { shell.part.value = part; } };
  const wrapper = mount(View, { props: { section: 'billing' }, global: { provide: { [pagePartShell as symbol]: shell } } });
  try {
    const card = async (part: string) => { await wrapper.get(`[data-part="${part}"]`).trigger('click'); await flushPromises(); };
    const cards = async () => { shell.part.value = ''; await flushPromises(); };
    const save = async () => { await wrapper.get('[data-payment-settings] form').trigger('submit'); await flushPromises(); };
    const field = (name: string) => wrapper.get<HTMLInputElement>(`[data-payment-settings] [name="${name}"]`);
    const refused = () => wrapper.get<HTMLButtonElement>('[data-payment-settings] button[type="submit"]').element.disabled;

    await card('rewards');
    expect([field('welcomeLoginPoints').element.value, field('referralRewardPoints').element.value]).toEqual(['3000', '2000']);
    expect(wrapper.find('[name="personalOemPrice"]').exists()).toBe(false);
    await field('welcomeLoginPoints').setValue('2300');
    await field('referralRewardPoints').setValue('1900');
    await save();
    // Not saved, so the next part leaves it alone.
    await field('welcomeLoginPoints').setValue('9');
    await cards();

    await card('oem');
    expect(['personalOemPrice', 'personalOemMonthlyPrice', 'personalOemMonthlyBonusPoints', 'teamOemPrice'].map(name => field(name).element.value))
      .toEqual(['980.00', '9.90', '8000', '3980.00']);
    await field('personalOemPrice').setValue('981.23');
    await field('teamOemPrice').setValue('3982.34');
    await field('personalOemMonthlyPrice').setValue('12.345');
    expect(refused()).toBe(true);
    await field('personalOemMonthlyPrice').setValue('12.34');
    await field('personalOemMonthlyBonusPoints').setValue('-1');
    expect(refused()).toBe(true);
    await field('personalOemMonthlyBonusPoints').setValue('0');
    await field('teamOemTeamPoints').setValue('1.5');
    expect(refused()).toBe(true);
    await field('teamOemTeamPoints').setValue('1234');
    await save();
    await cards();

    await card('tiers');
    await wrapper.get('[data-add-recharge-tier]').trigger('click');
    await field('tierCode').setValue('TIER_1');
    await field('tierAmount').setValue('12.34');
    await field('tierPoints').setValue('100');
    await save();
    await cards();

    await card('payment');
    expect(wrapper.text()).toContain('微信支付商户已配置');
    await field('paymentEnabled').setValue(true);
    await field('aiDebitEnabled').setValue(true);
    await save();
    expect(saves).toHaveLength(4);
    expect(saves.at(-1)).toEqual({ expectedRevision: 4, paymentEnabled: true, aiDebitEnabled: true,
      welcomeLoginPoints: 2300, referralRewardPoints: 1900, personalOemPriceFen: 98123, teamOemPriceFen: 398234, teamOemTeamPoints: 1234,
      personalOemMonthlyPriceFen: 1234, personalOemMonthlyBonusPoints: 0,
      rechargeTiers: [{ code: 'TIER_1', amountFen: 1234, points: 100 }] });
    expect(wrapper.text()).toContain('已保存');
  } finally {
    wrapper.unmount();
  }
});

it('can enable payments and AI point debits with only Alipay configured', async () => {
  const View = (await import('./PaymentSettings.vue')).default;
  const initial = { revision: 1, wechatConfigured: false, alipayConfigured: true, paymentEnabled: false,
    aiDebitEnabled: false, rechargeTiers: [{ code: 'TIER_1', amountFen: 1234, points: 100 }],
    welcomeLoginPoints: 2_000, personalOemPriceFen: 98_000, teamOemPriceFen: 398_000,
    personalOemMonthlyPriceFen: 1500, personalOemMonthlyBonusPoints: 0 };
  const saves: unknown[] = [];
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'PUT') return Response.json(initial);
    const { expectedRevision, ...settings } = JSON.parse(String(init.body));
    saves.push({ expectedRevision, ...settings });
    return Response.json({ ...initial, ...settings, revision: 2 });
  });
  const panel = mount(View, { props: { part: 'payment' } });
  try {
    await flushPromises();
    expect(panel.text()).toContain('微信支付商户未配置');
    expect(panel.text()).toContain('支付宝商户已配置');
    for (const name of ['paymentEnabled', 'aiDebitEnabled']) {
      const checkbox = panel.get<HTMLInputElement>(`[name="${name}"]`);
      expect(checkbox.element.disabled).toBe(false);
      await checkbox.setValue(true);
    }
    await panel.get('form').trigger('submit');
    await flushPromises();
    expect(saves).toEqual([expect.objectContaining({ expectedRevision: 1, paymentEnabled: true, aiDebitEnabled: true,
      personalOemMonthlyPriceFen: 1500, personalOemMonthlyBonusPoints: 0 })]);
  } finally {
    panel.unmount();
  }
});

it('saves the WeChat defaults and starts a manual sync from system settings', async () => {
  const route = '/api/v2/admin/knowledge/wechat-sync';
  const update = { revision: 1, startupDelayMinutes: 10, checkMode: 'EVERY_STARTUP', intervalDays: null };
  const categories = [{ id: 'CH-01', label: '基础知识', position: 0 }];
  let settings = { revision: 1, account: '', categoryId: '', visibility: 'LOGIN', enabled: false,
    credentialsConfigured: true, categories, lastAttemptAt: '', lastResult: null as unknown };
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/platform-contact')) return Response.json(emptyPlatformContact);
    if (url === route + '/run') {
      calls.push('run');
      const result = { state: 'SUCCEEDED', added: 2, updated: 1, unchanged: 0, needsReview: 0, skipped: 0 };
      settings = { ...settings, lastResult: result };
      return Response.json(result);
    }
    if (url === route) {
      if (init?.method === 'PUT') {
        const { expectedRevision, ...body } = JSON.parse(String(init.body));
        expect(expectedRevision).toBe(1);
        expect(body).toEqual({ account: '自有公众号', categoryId: 'CH-01', visibility: 'OEM', enabled: true });
        settings = { ...settings, ...body, revision: 2 };
        calls.push('save');
      } else {
        calls.push('load');
      }
      return Response.json(settings);
    }
    return Response.json(update);
  });
  const wrapper = mount(KnowledgeWechatSyncSettings);
  try {
    await flushPromises();
    const section = wrapper.get('[data-wechat-sync]');
    await section.get('input[maxlength]').setValue('自有公众号');
    await section.findAll('select')[0]!.setValue('CH-01');
    await section.findAll('select')[1]!.setValue('OEM');
    await section.get('input[type="checkbox"]').setValue(true);
    await section.get('form').trigger('submit');
    await flushPromises();
    await section.get('button[type="button"]').trigger('click');
    await flushPromises();
    expect(calls).toEqual(['load', 'save', 'run', 'load']);
    expect(section.text()).toContain('新增 2 篇，更新草稿 1 篇');
  } finally {
    wrapper.unmount();
  }
});

it('configuration-only settings retain update save without reading or showing storage thresholds', async () => {
  const paths: string[] = [];
  let value = { revision: 1, startupDelayMinutes: 10, checkMode: 'EVERY_STARTUP', intervalDays: null as number | null };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    paths.push(url);
    if (url.endsWith('/platform-contact')) return Response.json(emptyPlatformContact);
    if (url.endsWith('/storage-threshold-settings')) return new Response(JSON.stringify({ revision: 1, defaultRatio: '0.6' }));
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      value = { revision: 2, startupDelayMinutes: body.startupDelayMinutes, checkMode: body.checkMode, intervalDays: body.intervalDays };
    }
    return new Response(JSON.stringify(value));
  });
  const wrapper = mount(UpdateTimingSettings);
  await flushPromises();
  expect(paths.filter(path => path.endsWith('/storage-threshold-settings'))).toEqual([]);
  expect(wrapper.text()).not.toContain('储能设置');
  expect(wrapper.find('[data-storage-settings]').exists()).toBe(false);
  await wrapper.get('[name="startupDelayMinutes"]').setValue('7');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(value.startupDelayMinutes).toBe(7);
  expect(wrapper.text()).toContain('已保存');
  expect(paths).toEqual(['/api/v2/admin/system/update-settings', '/api/v2/admin/system/update-settings']);
  wrapper.unmount();
});

it('configuration-only settings retry the original update read without a threshold request', async () => {
  const paths: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    paths.push(url);
    if (url.endsWith('/platform-contact')) return Response.json(emptyPlatformContact);
    return paths.length === 1 ? new Response('{}', { status: 503 }) : new Response(JSON.stringify({ revision: 1,
      startupDelayMinutes: 10, checkMode: 'EVERY_STARTUP', intervalDays: null }));
  });
  const wrapper = mount(UpdateTimingSettings);
  await flushPromises();
  expect(wrapper.find('[name="startupDelayMinutes"]').exists()).toBe(false);
  await wrapper.get('.settings-panel > [role="alert"] button').trigger('click');
  await flushPromises();
  expect(wrapper.get('[name="startupDelayMinutes"]').element).toHaveProperty('value', '10');
  expect(paths).toEqual(['/api/v2/admin/system/update-settings', '/api/v2/admin/system/update-settings']);
  wrapper.unmount();
});

it('lets administrator save arbitrary positive days and displays saved result', async () => {
  let value = { revision: 1, startupDelayMinutes: 10, checkMode: 'EVERY_STARTUP', intervalDays: null as number | null };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/platform-contact')) return Response.json(emptyPlatformContact);
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      value = { revision: 2, startupDelayMinutes: body.startupDelayMinutes,
        checkMode: body.checkMode, intervalDays: body.intervalDays };
    }
    return new Response(JSON.stringify(value));
  });
  const wrapper = mount(UpdateTimingSettings);
  await flushPromises();
  expect(wrapper.get('[name="startupDelayMinutes"]').element).toHaveProperty('value', '10');
  await wrapper.get('[name="checkMode"]').setValue('INTERVAL_DAYS');
  await wrapper.get('[name="intervalDays"]').setValue('13');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(value.intervalDays).toBe(13);
  expect(wrapper.text()).toContain('已保存');
  wrapper.unmount();
});

it('shows retry feedback instead of an editable made-up default', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
  const wrapper = mount(UpdateTimingSettings);
  await flushPromises();
  expect(wrapper.find('form').exists()).toBe(false);
  expect(wrapper.get('.settings-panel > [role="alert"]').text()).toContain('重试');
  wrapper.unmount();
});

it('shows the settings of a page as cards and reads one only when it is opened', async () => {
  const View = (await import('./SystemSettingsView.vue')).default;
  const paths: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => { paths.push(url); return Response.json(emptyPlatformContact); });
  for (const [section, titles] of [['billing', ['收款开关', 'OEM 价格与推广佣金', '源力点充值档位', '注册与推荐奖励', '扣费规则']],
    ['notices', ['首页信息', '更新公告', '登录公告', '服务号自动回复', '平台联系方式']]] as const) {
    const wrapper = mount(View, { props: { section } });
    await flushPromises();
    expect(wrapper.findAll('[data-part] .yhc-module-card__title').map(title => title.text())).toEqual(titles);
    expect(paths).toEqual([]);
    wrapper.unmount();
  }
  const wrapper = mount(View, { props: { section: 'notices' } });
  await wrapper.get('[data-part="contact"]').trigger('click');
  await flushPromises();
  expect(paths).toEqual(['/api/v2/admin/system/platform-contact']);
  expect(wrapper.find('[data-page-cards]').exists()).toBe(false);
  wrapper.unmount();
});

it('maintains platform contact from the installed configuration-only page independently of update settings', async () => {
  let contact = { revision: 1, phone: '', groupQrCode: null, customerServiceQrCode: null };
  const update = { revision: 1, startupDelayMinutes: 10, checkMode: 'EVERY_STARTUP', intervalDays: null };
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      calls.push(url);
      const body = JSON.parse(String(init.body));
      expect(body).toEqual({ expectedRevision: 1, phone: '0755-1234 5678', groupQrCode: null, customerServiceQrCode: null });
      contact = { revision: 2, phone: body.phone, groupQrCode: null, customerServiceQrCode: null };
    }
    return new Response(JSON.stringify(url.endsWith('/platform-contact') ? contact : update));
  });
  const wrapper = mount(PlatformContact);
  try {
    await flushPromises();
    const form = wrapper.get('[data-platform-contact-settings]');
    expect(form.get('input[name="platformContactPhone"]').element).toHaveProperty('value', '');
    expect(form.findAll('input[type="file"]')).toHaveLength(4);
    expect(form.get('label[for="platform-contact-officialAccountQrCode"]').text()).toContain('公众号二维码');
    expect(form.get('label[for="platform-contact-miniProgramQrCode"]').text()).toContain('小程序二维码');
    await form.get('input[name="platformContactPhone"]').setValue('0755-1234 5678');
    await form.trigger('submit');
    await flushPromises();
    expect(calls).toEqual(['/api/v2/admin/system/platform-contact']);
    expect(contact.revision).toBe(2);
  } finally {
    wrapper.unmount();
  }
});


it('saves and clears the public WeChat support link alongside the existing contact assets', async () => {
  const link = 'https://work.weixin.qq.com/kfid/KfExample';
  let contact = { ...emptyPlatformContact, customerServiceQrCode: 'data:image/png;base64,AAAA',
    wechatCustomerServiceUrl: null as string | null };
  const writes: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!url.endsWith('/platform-contact')) {
      return Response.json({ revision: 1, startupDelayMinutes: 10, checkMode: 'EVERY_STARTUP', intervalDays: null });
    }
    if (init?.method === 'PUT') {
      const { expectedRevision, ...fields } = JSON.parse(String(init.body));
      writes.push(fields);
      contact = { revision: expectedRevision + 1, ...fields };
    }
    return Response.json(contact);
  });
  const wrapper = mount(PlatformContact);
  try {
    await flushPromises();
    const form = wrapper.get('[data-platform-contact-settings]');
    const input = form.get('input[name="wechatCustomerServiceUrl"]');
    await input.setValue(link);
    await form.trigger('submit');
    await flushPromises();
    expect(writes[0]).toEqual({ phone: '', groupQrCode: null, customerServiceQrCode: 'data:image/png;base64,AAAA',
      wechatCustomerServiceUrl: link });
    await input.setValue('');
    await form.trigger('submit');
    await flushPromises();
    expect(writes[1]).toEqual({ phone: '', groupQrCode: null, customerServiceQrCode: 'data:image/png;base64,AAAA',
      wechatCustomerServiceUrl: null });
  } finally {
    wrapper.unmount();
  }
});

it('uploads the selected QR image and clears it only after saving', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const image = 'data:image/png;base64,' + png;
  let contact = { ...emptyPlatformContact, groupQrCode: null as string | null };
  const contactWrites: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/platform-contact')) {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        contactWrites.push(body);
        contact = { revision: body.expectedRevision + 1, phone: body.phone,
          groupQrCode: body.groupQrCode, customerServiceQrCode: body.customerServiceQrCode };
      }
      return Response.json(contact);
    }
    return Response.json({ revision: 1, startupDelayMinutes: 10, checkMode: 'EVERY_STARTUP', intervalDays: null });
  });
  const wrapper = mount(PlatformContact);
  try {
    await flushPromises();
    const form = wrapper.get('[data-platform-contact-settings]');
    const input = form.get('input[name="groupQrCode"]');
    const file = new File([Uint8Array.from(atob(png), character => character.charCodeAt(0))], 'qr.png', { type: 'image/png' });
    Object.defineProperty(input.element, 'files', { configurable: true, value: [file] });
    await input.trigger('change');
    await vi.waitFor(() => expect(form.get('img[alt="群二维码"]').attributes('src')).toBe(image));
    expect(contactWrites).toEqual([]);
    await form.trigger('submit');
    await flushPromises();
    expect(contactWrites[0]).toEqual({ expectedRevision: 1, phone: '', groupQrCode: image, customerServiceQrCode: null });
    const remove = form.findAll('button').find(button => button.text() === '移除群二维码');
    expect(remove).toBeDefined();
    await remove!.trigger('click');
    expect(form.find('img[alt="群二维码"]').exists()).toBe(false);
    await form.trigger('submit');
    await flushPromises();
    expect(contactWrites[1]).toEqual({ expectedRevision: 2, phone: '', groupQrCode: null, customerServiceQrCode: null });
  } finally {
    wrapper.unmount();
  }
});
