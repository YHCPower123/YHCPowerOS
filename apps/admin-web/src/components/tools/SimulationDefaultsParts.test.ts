import { flushPromises, mount } from '@vue/test-utils';
import { ref, shallowRef } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { pagePartShell } from '../../lib/pageParts';
import StorageSimulationDefaultsPanel from './StorageSimulationDefaultsPanel.vue';

afterEach(() => vi.unstubAllGlobals());

it('takes back what was typed when a part is left, so that another part never saves it unseen', async () => {
  const writes: Record<string, unknown>[] = [];
  let row = { modelCode: 'STORAGE', revision: 1, threshold: { revision: 1, defaultRatio: '0.6' }, defaults: { chargeEfficiency: '0.95', operatingYears: '20' } as Record<string, unknown> };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!url.includes('simulation-preview-defaults')) return new Response('{}', { status: 404 });
    if (init?.method === 'PUT') { const body = JSON.parse(String(init.body)); writes.push(body.defaults); row = { ...row, revision: row.revision + 1, defaults: body.defaults }; }
    return Response.json(row);
  });
  const part = ref('basis'), shell = { part, parts: shallowRef([]), open: (key: string) => { part.value = key; } };
  const wrapper = mount(StorageSimulationDefaultsPanel, { global: { provide: { [pagePartShell as symbol]: shell } } });
  try {
    await flushPromises();
    const efficiency = () => wrapper.get<HTMLInputElement>('[data-storage-default=chargeEfficiency]');
    await efficiency().setValue('90');
    part.value = 'finance';
    await flushPromises();
    expect(efficiency().element.value).toBe('95');
    part.value = 'basis';
    await flushPromises();
    await efficiency().setValue('91');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(writes).toEqual([expect.objectContaining({ chargeEfficiency: '0.91', operatingYears: '20' })]);
  } finally { wrapper.unmount(); }
});
