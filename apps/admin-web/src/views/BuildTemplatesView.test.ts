import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import BuildTemplatesView from './BuildTemplatesView.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

const step = (name: string, mark: string | null = null) => ({ name, hint: '', mark, photos: mark !== 'SIGN', fields: [{ label: '完成日期', type: 'DATE' }, { label: '情况说明', type: 'TEXT' }] });
const template = { id: 't1', name: '工商业光伏', kind: 'CI', use: 'BUILD', steps: [step('合同签署', 'SIGN'), step('组件安装'), step('并网验收', 'GRID')], own: false, updatedAt: '2026-12-31T02:00:00Z' };

it('shows the steps of a template and saves a changed one', async () => {
  const sent: [string, string, unknown][] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    if (init?.method) sent.push([init.method, String(input).split('/admin/')[1]!, init.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json({ templates: [template] });
  });
  const page = mount(BuildTemplatesView);
  await flushPromises();
  expect(page.get('[data-template]').text()).toContain('合同签署 → 组件安装 → 并网验收');
  await page.get('[data-edit]').trigger('click');
  expect(page.findAll('[data-step]')).toHaveLength(3);
  await page.get('[data-add-step]').trigger('click');
  const added = page.findAll('[data-step]')[3]!.findAll('input');
  await added[0]!.setValue('竣工移交');
  await added[2]!.setValue('移交日期、接收人，接收人');
  await page.get('[data-template-form]').trigger('submit');
  await flushPromises();
  const [method, path, body] = sent[0]!;
  expect([method, path]).toEqual(['PUT', 'build-templates/t1']);
  expect((body as { steps: unknown[] }).steps[3]).toEqual({ name: '竣工移交', hint: '', mark: null, photos: true, fields: [{ label: '移交日期', type: 'DATE' }, { label: '接收人', type: 'TEXT' }] });
  expect(page.get('[role="status"]').text()).toContain('已经开工的项目不受影响');
});

it('keeps the templates for work orders apart and saves a new one there', async () => {
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => { if (init?.body) sent.push(JSON.parse(String(init.body))); return Response.json({ templates: [template, { ...template, id: 't2', name: '例行巡检', kind: 'MIXED', use: 'ORDER' }] }); });
  const page = mount(BuildTemplatesView);
  await flushPromises();
  expect(page.findAll('[data-group] h2').map(row => row.text())).toEqual(['工程记录', '运维工单']);
  expect(page.findAll('[data-template] h3').map(row => row.text())).toEqual(['工商业光伏', '例行巡检']);
  await page.get('[data-group=ORDER] [data-new]').trigger('click');
  await page.findAll('input')[0]!.setValue('除草');
  await page.get('[data-step] input').setValue('除草');
  await page.get('[data-template-form]').trigger('submit');
  await flushPromises();
  expect(sent[0]).toMatchObject({ name: '除草', use: 'ORDER', kind: 'MIXED' });
});

it('deletes a template only after a second click', async () => {
  const sent: string[] = [];
  vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => { if (init?.method) sent.push(init.method); return Response.json({ templates: sent.length ? [] : [template] }); });
  const page = mount(BuildTemplatesView);
  await flushPromises();
  await page.findAll('[data-template] button').find(button => button.text() === '删除')!.trigger('click');
  expect(sent).toEqual([]);
  await page.get('[data-sure]').trigger('click');
  await flushPromises();
  expect(sent).toEqual(['DELETE']);
  expect(page.find('[data-template]').exists()).toBe(false);
});
