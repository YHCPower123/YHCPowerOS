import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { siteName } from '../lib/siteBrand';
import SiteBrandSettings from './SiteBrandSettings.vue';

afterEach(() => vi.unstubAllGlobals());

it('saves the name alone, and goes back to the shipped name and logo', async () => {
  const sent: unknown[] = [];
  let saved = { revision: 1, name: null as string | null, shippedName: '源和储', logoBase64: 'AAAA' as string | null };
  vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => {
    if (init?.method === 'PUT') { const body = JSON.parse(String(init.body)); sent.push(body); saved = { ...saved, revision: saved.revision + 1, name: body.name, ...('logoBase64' in body ? { logoBase64: body.logoBase64 } : {}) }; }
    return Response.json(saved);
  });
  const page = mount(SiteBrandSettings);
  await flushPromises();
  await page.get('[name=siteName]').setValue('绿能通');
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(siteName.value).toBe('绿能通');
  await page.get('[name=siteName]').setValue('源和储');
  await page.get('[data-shipped]').trigger('click');
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(sent).toEqual([{ expectedRevision: 1, name: '绿能通' }, { expectedRevision: 2, name: null, logoBase64: null }]);
  await page.get('[name=siteName]').setValue('a<b');
  expect(page.get('[type=submit]').attributes('disabled')).toBeDefined();
});
