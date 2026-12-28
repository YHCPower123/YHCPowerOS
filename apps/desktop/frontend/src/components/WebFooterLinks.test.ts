import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AppShell from './AppShell.vue';

beforeEach(() => window.localStorage.clear());
afterEach(() => { vi.unstubAllEnvs(); document.head.querySelector('meta[name=site-icp]')?.remove(); });
const links = (screen: 'start' | 'products') => {
  const page = mount(AppShell, { props: { screen, mode: 'ai' } });
  const found = page.findAll('.web-footer-links a').map(link => [link.text(), link.attributes('href')]);
  page.unmount();
  return found;
};

it('leads from every page of the web edition to the download, the introduction and the filing of this site', () => {
  vi.stubEnv('VITE_WEB_EDITION', '1');
  const always = [['下载桌面端', '/download'], ['产品介绍', '/about']];
  expect(links('start')).toEqual(always);
  document.head.insertAdjacentHTML('beforeend', '<meta name="site-icp" content="京ICP备12345678号-1">');
  expect(links('products')).toEqual([...always, ['京ICP备12345678号-1', 'https://beian.miit.gov.cn/']]);
});

it('stays out of the installed desktop program', () => {
  expect(links('start')).toEqual([]);
});
