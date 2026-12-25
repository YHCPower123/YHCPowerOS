import { proposalBranding, shownDesktopBrand } from '../application/desktopBrand';
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import AppShell from './AppShell.vue';
import StartWorkspace from './StartWorkspace.vue';
import AiConversationWorkspace from './AiConversationWorkspace.vue';
import { proposalPort } from '../features/proposals/proposalModels';

it('keeps projects selected and opens the published park service QR on demand', async () => {
  const qr = 'data:image/png;base64,AAAA';
  const contact = vi.spyOn(proposalPort, 'platformContact').mockResolvedValue({
    revision: 1, phone: '', groupQrCode: null, customerServiceQrCode: qr,
  });
  const view = mount(AppShell, { props: { screen: 'start', mode: 'ai', selectedPriceCountryCode: 'CN' } });
  expect(view.get('[data-project-list-tab]').attributes('aria-pressed')).toBe('true');
  expect(contact).not.toHaveBeenCalled();
  await view.get('[data-zero-carbon-park]').trigger('click');
  await flushPromises();
  expect(contact).toHaveBeenCalledWith('CN');
  expect(view.get('.platform-contact-dialog').text()).toContain('零碳园区定制系统，请扫码联系客服');
  expect(view.get('.platform-contact-dialog img').attributes('src')).toBe(qr);
  expect(view.get('[data-project-list-tab]').attributes('aria-pressed')).toBe('true');
  view.unmount();
  contact.mockRestore();
});

it('opens WeChat support for guests only from the home page', async () => {
  const url = 'https://work.weixin.qq.com/kfid/KfExample';
  let deliver: () => void = () => {};
  const pending = new Promise<Awaited<ReturnType<typeof proposalPort.wechatSupport>>>(resolve => {
    deliver = () => resolve({ url, qrModules: ['01', '10'] });
  });
  const contact = vi.spyOn(proposalPort, 'wechatSupport').mockReturnValue(pending);
  const open = vi.spyOn(proposalPort, 'openWechatSupport').mockResolvedValue(undefined);
  const view = mount(AppShell, { props: { screen: 'start', mode: 'ai', projectLoginRequired: true } });
  try {
    expect(contact).not.toHaveBeenCalled();
    expect(view.findAll('[data-wechat-support-entry]')).toHaveLength(1);
    await view.setProps({ screen: 'account' });
    expect(view.find('[data-wechat-support-entry]').exists()).toBe(false);
    await view.setProps({ screen: 'start' });
    await view.get('[data-wechat-support-entry]').trigger('click');
    expect(view.get('.wechat-support-dialog [role="status"]').text()).toContain('正在读取');
    deliver();
    await flushPromises();
    expect(contact).toHaveBeenCalledWith();
    const dialog = view.get('.wechat-support-dialog');
    expect(dialog.get('svg[aria-label="微信客服二维码"]').get('path').attributes('d')).toBe('M1 0h1v1h-1zM0 1h1v1h-1z');
    await dialog.get('[data-open-wechat-support]').trigger('click');
    expect(open).toHaveBeenCalledWith(url);
    await view.setProps({ screen: 'knowledge' });
    expect(view.find('[data-wechat-support-entry]').exists()).toBe(false);
    expect(view.find('.wechat-support-dialog').exists()).toBe(false);
  } finally {
    view.unmount();
    contact.mockRestore();
    open.mockRestore();
  }
});

it('shows retry after a failed read and no QR or browser action when support is unconfigured', async () => {
  const contact = vi.spyOn(proposalPort, 'wechatSupport').mockRejectedValueOnce(Error('NETWORK'))
    .mockResolvedValue({ url: null, qrModules: null });
  const view = mount(AppShell, { props: { screen: 'start', mode: 'ai' } });
  try {
    await view.get('[data-wechat-support-entry]').trigger('click');
    await flushPromises();
    const dialog = view.get('.wechat-support-dialog');
    await dialog.get('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(dialog.text()).toContain('平台尚未配置微信客服');
    expect(dialog.find('svg').exists()).toBe(false);
    expect(dialog.find('[data-open-wechat-support]').exists()).toBe(false);
  } finally {
    view.unmount();
    contact.mockRestore();
  }
});

it('uses the header for language and keeps the named account entry on the rail', async () => {
  const view = mount(AppShell, { props: { screen: 'start', mode: 'ai', accountName: 'YHC' } });
  const language = view.get<HTMLSelectElement>('header select[aria-label="语言"]');
  expect(Array.from(language.element.options, option => option.text)).toEqual(['中文']);
  expect(view.find('header [aria-label="账户"]').exists()).toBe(false);
  const account = view.get('button[data-screen="account"]');
  expect(account.get('[aria-hidden="true"]').text()).toBe('YHC');
  await account.trigger('click');
  expect(view.emitted('navigate')).toEqual([['account']]);
  await view.setProps({ accountName: '张小明' });
  expect(account.get('[aria-hidden="true"]').text()).toBe('张小');
  view.unmount();
});

it('renders the welcome, themed highlights and three configured cards as text', async () => {
  const view = mount(StartWorkspace, { props: {
    objective: '', draftAvailable: true, draftBusy: false, accountName: '张小明',
  } });
  expect(view.get('h1').text()).toBe('嗨，张小明，我们一起探索新能源');
  expect(view.get('.approved-home-theme').findAll('strong').map(item => item.text()))
    .toEqual(['源和储', 'AI 更懂新能源', '新能源 AI 工作系统']);
  expect(view.find('.approved-home-tools').exists()).toBe(false);
  await view.setProps({ homeInfo: { theme: '**本机首页** <img>', cards: [
    { title: '甲', description: '<script>纯文本</script>' },
    { title: '乙', description: '说明乙' },
    { title: '丙', description: '说明丙' },
  ] }, accountName: null });
  expect(view.get('h1').text()).toBe('嗨，我们一起探索新能源');
  expect(view.get('.approved-home-theme').text()).toBe('本机首页 <img>');
  expect(view.get('.approved-home-theme').find('img').exists()).toBe(false);
  expect(view.findAll('.approved-quick-grid article b').map(item => item.text())).toEqual(['甲', '乙', '丙']);
  view.unmount();
});

it('shows the OEM brand name in the home text and keeps other names', async () => {
  const view = mount(StartWorkspace, { props: { objective: '', draftAvailable: true, draftBusy: false } });
  shownDesktopBrand.value = { name: '样品能源', logoUrl: null };
  await view.vm.$nextTick();
  expect(view.get('.approved-home-theme').text()).toMatch(/^样品能源，让 AI 更懂新能源/);
  await view.setProps({ homeInfo: { theme: '源和储，扫码打开源和储小程序', cards: [
    { title: '源和储方案', description: '用源和储出方案' }, { title: '乙', description: '乙' }, { title: '丙', description: '丙' },
  ] } });
  expect(view.get('.approved-home-theme').text()).toBe('样品能源，扫码打开源和储小程序');
  expect(view.get('.approved-quick-grid article').text()).toBe('样品能源方案用样品能源出方案');
  shownDesktopBrand.value = null;
  await view.vm.$nextTick();
  expect(view.get('.approved-home-theme').text()).toBe('源和储，扫码打开源和储小程序');
  view.unmount();
});

it('names the shown brand as issuer only when no company is chosen', () => {
  const logo = 'data:image/png;base64,iVBORw0KGgo=';
  expect(proposalBranding()).toEqual({});
  shownDesktopBrand.value = { name: '样品能源', logoUrl: logo };
  expect(proposalBranding()).toEqual({ branding: { name: '样品能源', logo } });
  expect(proposalBranding({ name: '甲公司', logo: null })).toEqual({ branding: { name: '甲公司' } });
  shownDesktopBrand.value = null;
});

it('updates the welcome logo when the desktop brand is loaded', async () => {
  const view = mount(StartWorkspace, { props: { objective: '', draftAvailable: true, draftBusy: false } });
  const logo = view.get('.approved-hero-logo img');
  const defaultSrc = logo.attributes('src');
  const logoUrl = 'data:image/png;base64,iVBORw0KGgo=';
  await view.setProps({ brand: { name: '衡阳测试团队', logoUrl } });
  expect(logo.attributes('src')).toBe(logoUrl);
  expect(logo.attributes('alt')).toBe('衡阳测试团队');
  await view.setProps({ brand: { name: '衡阳测试团队', logoUrl: null } });
  expect(logo.attributes('src')).toBe(defaultSrc);
  expect(logo.attributes('alt')).toBe('源和储注册商标');
  view.unmount();
});

it('separates the fixed daily chat from creating a project', async () => {
  const shell = mount(AppShell, { props: { screen: 'start', mode: 'ai' } });
  expect(shell.get('[data-daily-conversation]').text()).toBe('日常对话');
  await shell.get('[data-new-project]').trigger('click');
  expect(shell.emitted('new-project')).toEqual([[]]);
  shell.unmount();
});

it('opens a project only through the action on the latest AI suggestion', async () => {
  const start = mount(AiConversationWorkspace, { props: {
    objective: '', draftAvailable: true, draftBusy: false, projectSuggestion: 2,
    conversationBusy: false, sending: false, conversationMessage: '', aiAvailable: true, retryTurn: null,
    conversation: [{ id: 1, message: '能建光伏吗？' }, { id: 2, message: '请启动项目',
      assistant: { kind: 'CREATE_PROJECT', text: '请确认新建项目', citations: [] } }],
  } });
  expect(start.get('ol').text()).toContain('请确认新建项目');
  expect(start.emitted('createProject')).toBeUndefined();
  await start.get('[data-ai-create-project]').trigger('click');
  expect(start.emitted('createProject')).toEqual([[]]);
  start.unmount();
});

it('shows local messages as plain text and only exposes the requested composer actions', async () => {
  const start = mount(StartWorkspace, { props: {
    objective: '看看峰谷电价', draftAvailable: true, draftBusy: false,
  } });
  expect(start.find('ol').exists()).toBe(false);
  expect(start.get('.approved-composer-actions').findAll('button').map(button =>
    button.attributes('aria-label') || button.text())).toEqual(['＋ 添加资料', '语音输入', '发送']);
  expect(start.get('button[aria-label="语音输入"]').find('svg').exists()).toBe(true);
  expect(start.text()).not.toContain('AI 模型待接入');
  await start.get('.send-action').trigger('click');
  expect(start.emitted('send')).toEqual([[]]);
  await start.setProps({ conversationBusy: true });
  expect(start.get('.send-action').attributes('disabled')).toBeDefined();
  start.unmount();
});
