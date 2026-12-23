import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import SystemSettingsView from './SystemSettingsView.vue';

afterEach(() => vi.unstubAllGlobals());

it('opens the home editor in system settings and saves the theme and three cards with their revision', async () => {
  const start = { revision: 7, theme: '旧主题', cards: Array.from({ length: 3 }, (_, index) => ({
    title: `卡片 ${index + 1}`, description: '说明',
  })) };
  let saved: Record<string, unknown> | undefined;
  vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
    if (url.endsWith('/desktop-home-info')) {
      if (options?.method === 'PUT') {
        saved = JSON.parse(String(options.body));
        return Response.json({ ...start, revision: 8, theme: saved!.theme, cards: saved!.cards });
      }
      return Response.json(start);
    }
    if (url.endsWith('/platform-contact')) {
      return Response.json({ revision: 1, phone: '', groupQrCode: null, customerServiceQrCode: null });
    }
    return Response.json({ revision: 1, startupDelayMinutes: 0, checkMode: 'EVERY_STARTUP', intervalDays: null });
  });
  const view = mount(SystemSettingsView, { props: { section: 'notices' } });
  try {
    const details = view.get<HTMLDetailsElement>('details[data-home-info]');
    details.element.open = true;
    await details.trigger('toggle');
    await flushPromises();
    await view.get('textarea[name="homeTheme"]').setValue('**新主题**');
    const titles = view.findAll('input[name="homeCardTitle"]');
    expect(titles).toHaveLength(3);
    await titles[0]!.setValue('第一张');
    await view.get('form[data-home-info-form]').trigger('submit');
    await flushPromises();
    expect(saved).toEqual({ expectedRevision: 7, theme: '**新主题**', cards: [
      { title: '第一张', description: '说明' }, ...start.cards.slice(1),
    ] });
    expect(details.text()).toContain('首页信息已保存');
  } finally {
    view.unmount();
  }
});
