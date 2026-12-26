import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import UserMessagesView from './UserMessagesView.vue';
import WorkNoticesView from './WorkNoticesView.vue';

afterEach(() => vi.unstubAllGlobals());

const work = { revision: 1, enabled: false, kinds: ['DAILY', 'PAYMENT'], dailyTime: '09:00', robotConfigured: false, records: [] as object[] };
const record = { id: 9, at: '2026-12-23T01:00:00Z', user: '小源', topic: 'account', title: '充值已到账', detail: '已存入账户余额', state: 'INBOX', channel: null, reason: 'NO_CONSENT' };
const topic = (key: string, title: string) => ({ topic: key, title, enabled: true, templates: {} });
const user = { users: 3, channels: { account: { mini: 2, off: 1 } }, allowed: { account: 1 }, records: [record], daysBefore: 3, wechatConfigured: true,
  topics: [topic('account', '账户'), topic('project', '项目'), topic('article', '文章与通知'), topic('alarm', '告警')] };

function server(answer: (path: string, body: any) => object) {
  const sent: [string, string, unknown][] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = String(input).replace('/api/v2/admin/', ''), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method && init.method !== 'GET') sent.push([init.method, path, body]);
    return Response.json(answer(path, body));
  });
  return sent;
}

it('saves the robot address once and never shows it again', async () => {
  const address = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-key-0000';
  const sent = server((_, body) => body ? { ...work, revision: 2, enabled: body.enabled, kinds: body.kinds, dailyTime: body.dailyTime, robotConfigured: true } : work);
  const page = mount(WorkNoticesView);
  await flushPromises();
  await page.get('[data-part=settings]').trigger('click');
  expect(page.get('[data-test]').attributes('disabled')).toBeDefined();
  await page.get('input[name=wecom-address]').setValue(address);
  await page.get('input[name=daily-time]').setValue('18:30');
  await page.get('input[name=enabled]').setValue(true);
  expect(page.emitted('guard')?.at(-1)).toEqual([true]);
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['PUT', 'work-notices', { expectedRevision: 1, enabled: true, kinds: ['DAILY', 'PAYMENT'], dailyTime: '18:30', webhook: address }]]);
  expect((page.get('input[name=wecom-address]').element as HTMLInputElement).value).toBe('');
  expect(page.get('[data-test]').attributes('disabled')).toBeUndefined();
  expect(page.emitted('guard')?.at(-1)).toEqual([false]);
});

it('says when the group did not get the trial message', async () => {
  server(path => path.endsWith('/test') ? { ...work, robotConfigured: true, records: [{ id: 1, kind: 'TEST', content: '试', state: 'FAILED', reason: '93000', at: record.at }] }
    : { ...work, robotConfigured: true });
  const page = mount(WorkNoticesView);
  await flushPromises();
  await page.get('[data-part=settings]').trigger('click');
  await page.get('[data-test]').trigger('click');
  await flushPromises();
  expect(page.get('[role=alert]').text()).toContain('核对机器人地址');
});

it('fills a template from the message', async () => {
  const sent = server(path => path === 'user-messages/templates/mini'
    ? { items: [{ templateId: 'mini-template', title: '到账通知', fields: [{ key: 'thing1', label: '内容' }, { key: 'thing2', label: '备注' }], proposal: { thing1: 'title', thing2: 'detail' } }] } : user);
  const page = mount(UserMessagesView);
  await flushPromises();
  await page.get('[data-part=topics]').trigger('click');
  expect(page.find('[data-topic=article] [data-pick=service]').exists()).toBe(false);
  await page.get('[data-topic=account] [data-pick=mini]').trigger('click');
  await flushPromises();
  await page.get('select[name=template]').setValue('mini-template');
  await page.get('select[name=thing2]').setValue('text:');
  expect(page.get('[data-template] button').attributes('disabled')).toBeDefined();
  await page.get('[data-template] input').setValue('源和储');
  await page.get('[data-template]').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['PUT', 'user-messages/templates/mini/account', { templateId: 'mini-template', fields: { thing1: 'title', thing2: 'text:源和储' } }]]);
});

it('shows why a message was not pushed', async () => {
  server(() => user);
  const page = mount(UserMessagesView);
  await flushPromises();
  await page.get('[data-part=records]').trigger('click');
  expect(page.text()).toContain('只在小程序消息里显示：用户没有允许这次通知');
});

it('sends an article to everybody only after a second look', async () => {
  const article = { id: 'a1', publishedVersion: 1, desktop: true, draft: { title: '储能政策更新', summary: '要点' } };
  const sent = server(path => path === 'knowledge' ? { categories: [], articles: [article, { ...article, id: 'a2', desktop: false }] } : { ...user, queued: 3 });
  const page = mount(UserMessagesView);
  await flushPromises();
  await page.get('[data-part=send]').trigger('click');
  await page.get('[data-write]').trigger('click');
  await flushPromises();
  expect(page.findAll('select[name=article] option')).toHaveLength(2);
  await page.get('select[name=article]').setValue('a1');
  await page.get('[data-broadcast]').trigger('submit');
  expect(sent).toEqual([]);
  expect(page.text()).toContain('将发给全部 3 位用户');
  await page.get('[data-broadcast]').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([['POST', 'user-messages/broadcast', { key: expect.any(String), title: '储能政策更新', detail: '要点', articleId: 'a1' }]]);
  expect(page.text()).toContain('共 3 位用户');
});
