import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import ProductOemBrand from './ProductOemBrand.vue';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';

vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: vi.fn() }));

const invoke = vi.mocked(invokeDesktopCommand);
const brand = { displayName: '衡阳验收', logoBase64: 'iVBORw0KGgo=' };
const scope = { accountEpoch: 3, organizationId: 'oem-1' };
const shortcuts = ['C:/Users/Test/Desktop/源和储.lnk', 'C:/Users/Public/Desktop/源和储.lnk'];

beforeEach(() => invoke.mockReset());

it.each([
  ['OEM_INSTALLER_VERSION_MISMATCH', '安装文件与当前软件不匹配，请更新软件后重试。'],
  ['OEM_INSTALLER_UNAVAILABLE', '安装文件还没有准备好，请稍后重试。'],
  ['OEM_BRAND_SIGNATURE_INVALID', '安装文件不完整，请重新下载。'],
])('explains a refused package without blaming membership or bypassing verification: %s', async (code, message) => {
  invoke.mockResolvedValueOnce(brand).mockResolvedValueOnce('C:/Downloads').mockRejectedValueOnce(code);
  const wrapper = openBrand();
  await flushPromises();
  await wrapper.findAll('button').find(button => button.text() === '专属安装包')!.trigger('click');
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toBe(message);
  expect(wrapper.find('[role="status"]').exists()).toBe(false);
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    'product_oem_brand', 'select_product_oem_package_directory', 'generate_product_oem_package',
  ]);
  wrapper.unmount();
});

function openBrand() {
  return mount(ProductOemBrand, { props: { epoch: 3, grants: [{ organizationId: 'oem-1', edition: 'PERSONAL' }] } });
}

it('uses the selected directory to generate and open the brand installation folder', async () => {
  const destination = 'C:/Downloads';
  const path = `${destination}/衡阳验收-绿色安装-0.1.26`;
  invoke.mockResolvedValueOnce(brand).mockResolvedValueOnce(destination).mockResolvedValueOnce({ path });
  const wrapper = openBrand();
  await flushPromises();
  await wrapper.get('input[maxlength="80"]').setValue(' 衡阳测试品牌 ');
  await wrapper.findAll('button').find(button => button.text() === '专属安装包')!.trigger('click');
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toContain(path);
  await wrapper.findAll('button').find(button => button.text() === '打开安装文件夹')!.trigger('click');
  await flushPromises();
  expect(invoke.mock.calls).toEqual([
    ['product_oem_brand', scope],
    ['select_product_oem_package_directory'],
    ['generate_product_oem_package', { ...scope, destination, brand: { ...brand, displayName: '衡阳测试品牌' } }],
    ['open_product_oem_package_directory', { path }],
  ]);
  wrapper.unmount();
});

it('requires an explicit shortcut choice before deploying when several match the installation', async () => {
  invoke.mockResolvedValueOnce(brand).mockResolvedValueOnce({ deployed: false, shortcuts }).mockResolvedValueOnce({ deployed: true });
  const wrapper = openBrand();
  await flushPromises();
  expect(wrapper.get('button[type="submit"]').text()).toBe('部署专属品牌');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(wrapper.findAll('option').map(option => option.text()).slice(1)).toEqual(shortcuts);
  expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
  await wrapper.get('select').setValue(shortcuts[1]);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(invoke.mock.calls).toEqual([
    ['product_oem_brand', scope],
    ['deploy_product_oem_brand', { ...scope, brand }],
    ['deploy_product_oem_brand', { ...scope, brand, shortcutPath: shortcuts[1] }],
  ]);
  expect(wrapper.get('[role="status"]').text()).toContain('专属品牌已部署');
  expect(wrapper.emitted('deployed')).toHaveLength(1);
  wrapper.unmount();
});


it('shows one editable brand even with several paid editions, using the permanent team entitlement', async () => {
  invoke.mockResolvedValue(brand);
  const wrapper = mount(ProductOemBrand, { props: { epoch: 3, grants: [
    { organizationId: 'monthly', edition: 'PERSONAL_MONTHLY' },
    { organizationId: 'personal', edition: 'PERSONAL' },
    { organizationId: 'team', edition: 'TEAM' },
  ] }});
  await flushPromises();
  expect(wrapper.findAll('input[maxlength="80"]')).toHaveLength(1);
  expect(wrapper.find('select').exists()).toBe(false);
  expect(invoke).toHaveBeenCalledExactlyOnceWith('product_oem_brand', { accountEpoch: 3, organizationId: 'team' });
  wrapper.unmount();
});
