import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import ProductOemBrand from './ProductOemBrand.vue';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';

vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: vi.fn() }));
const events = vi.hoisted(() => ({ send: (_: unknown) => {}, stopped: 0 }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async (_: string, callback: (event: unknown) => void) => {
  events.send = payload => callback({ payload });
  return () => { events.stopped++; };
} }));

const invoke = vi.mocked(invokeDesktopCommand);
const brand = { displayName: '衡阳验收', logoBase64: 'iVBORw0KGgo=' };
const scope = { accountEpoch: 3, organizationId: 'oem-1' };
const shortcuts = ['C:/Users/Test/Desktop/源和储.lnk', 'C:/Users/Public/Desktop/源和储.lnk'];

beforeEach(() => invoke.mockReset());

it.each([
  ['OEM_ORGANIZATION_NOT_FOUND', 'OEM 权益已到期或不可用，请续费后重试。'],
  ['ACCOUNT_NETWORK_FAILED', '网络没有连上，请检查网络后重试。'],
  ['OEM_DISK_FULL', '磁盘空间不够，请清理或换一个保存位置后重试。'],
  ['OEM_PACKAGE_KIT_MISSING', '这个软件需要更新，请用最新的安装包重新安装，再生成专属安装包。'],
  ['OEM_PROGRAM_FILES_CHANGED', '软件文件有缺少或改动，请重新安装软件，再生成专属安装包。'],
  ['OEM_INSTALLER_UNAVAILABLE', '专属安装包暂时没有开放，请稍后重试。'],
  ['OEM_BRAND_SIGNATURE_INVALID', '品牌资料没有通过检查，请更新软件后重试。'],
])('explains a failed package and offers another try: %s', async (code, message) => {
  invoke.mockResolvedValueOnce(brand).mockResolvedValueOnce('C:/Downloads').mockRejectedValueOnce(code);
  const wrapper = openBrand();
  await flushPromises();
  await wrapper.findAll('button').find(button => button.text() === '专属安装包')!.trigger('click');
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toBe(message);
  expect(wrapper.find('[role="status"]').exists()).toBe(false);
  expect(wrapper.findAll('button').some(button => button.text() === '重试')).toBe(true);
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    'product_oem_brand', 'select_product_oem_package_directory', 'generate_product_oem_package',
  ]);
  wrapper.unmount();
});

it('shows the steps and the percentage, and a cancelled package is not an error', async () => {
  let fail = (_: unknown) => {};
  invoke.mockResolvedValueOnce(brand).mockResolvedValueOnce('C:/Downloads')
    .mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; })).mockResolvedValueOnce(undefined);
  const wrapper = openBrand();
  await flushPromises();
  await wrapper.findAll('button').find(button => button.text() === '专属安装包')!.trigger('click');
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toBe('正在核对权益…');
  events.send({ step: 'PACKING', percent: 42 });
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toBe('正在打包 42%');
  expect(wrapper.get('progress').attributes('value')).toBe('42');
  await wrapper.findAll('button').find(button => button.text() === '取消')!.trigger('click');
  expect(wrapper.get('[role="status"]').text()).toBe('正在取消…');
  expect(invoke).toHaveBeenLastCalledWith('cancel_product_oem_package');
  const before = events.stopped;
  fail('OEM_PACKAGE_CANCELLED');
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toBe('已取消，没有留下文件。');
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(events.stopped).toBe(before + 1);
  wrapper.unmount();
});

function openBrand() {
  return mount(ProductOemBrand, { props: { epoch: 3, grants: [{ organizationId: 'oem-1', edition: 'PERSONAL' }] } });
}

it('uses the selected directory to generate and open the brand installation archive', async () => {
  const destination = 'C:/Downloads';
  const path = `${destination}/衡阳验收-绿色安装-0.1.26.zip`;
  invoke.mockResolvedValueOnce(brand).mockResolvedValueOnce(destination).mockResolvedValueOnce({ path });
  const wrapper = openBrand();
  await flushPromises();
  await wrapper.get('input[maxlength="80"]').setValue(' 衡阳测试品牌 ');
  await wrapper.findAll('button').find(button => button.text() === '专属安装包')!.trigger('click');
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toContain(path);
  await wrapper.findAll('button').find(button => button.text() === '打开所在文件夹')!.trigger('click');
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
