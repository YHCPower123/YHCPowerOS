// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { shallowRef } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildFault, buildPortKey, bytesText, daysLeft, fieldsFrom, overdue, serialsFrom, prepare, whereText, type BuildFile, type BuildPort, type BuildRecord as Record_, type BuildStep, type BuildTemplates as Templates, type DueDate, type WorkOrder, type WorkOrders as Orders } from '../../application/buildRecords';
import { projectRecordsKey, type ProjectRecord } from '../../application/projectRecords';
import BuildRecord from './BuildRecord.vue';
import BuildTemplates from './BuildTemplates.vue';
import ProjectUpkeep from './ProjectUpkeep.vue';
import WorkOrders from './WorkOrders.vue';
import ProjectRecords from './ProjectRecords.vue';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: invoke }));
vi.mock('../../application/mapSource', async () => ({ mapSource: (await import('vue')).ref(null), readMapSource: async () => null }));
beforeEach(() => { invoke.mockReset(); URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); });
let open: VueWrapper[] = [];
afterEach(() => { open.forEach(w => w.unmount()); open = []; });

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000 - 60_000).toISOString();
const file = (more: Partial<BuildFile> = {}): BuildFile => ({ id: 'f1', kind: 'PHOTO', name: '东侧.jpg', mime: 'image/jpeg', bytes: 2048, sha256: 'a'.repeat(64), takenAt: null, longitude: null, latitude: null,
  uploadedAt: '2026-12-30T04:00:00+00:00', by: '小王', void: false, onServer: true, keepUntil: inDays(15), ...more });
const step = (more: Partial<BuildStep> = {}): BuildStep => ({ id: 's1', position: 1, name: '合同签署', hint: '上传合同', mark: 'SIGN', photos: false, fields: [{ label: '完成日期', type: 'DATE' }, { label: '负责人', type: 'TEXT' }], answers: {}, note: '',
  state: 'TODO', doneAt: null, doneBy: '', confirmedAt: null, confirmedBy: '', files: [], ...more });
const record = (steps: BuildStep[], more: Partial<Record_> = {}): Record_ => ({ started: steps.length > 0, canConfirm: true, usedBytes: 1024 ** 2, mostBytes: 5 * 1024 ** 2, mostFileBytes: 1024 ** 2, keepDays: 15, ownRoom: true, steps, ...more });
const project = (more: Partial<ProjectRecord> = {}): ProjectRecord => ({ id: 'p1', code: 'YP00000001', name: '一号厂房', kind: 'STORAGE', place: '', regionCode: null, longitude: null, latitude: null, pvKw: 0, windKw: 0, storageKwh: 0,
  shared: false, mine: true, canChange: true, stages: [], createdAt: '', ...more });
const templates: Templates = { canKeepOwn: true, templates: [{ id: 't1', name: '工商业光伏', kind: 'CI', use: 'BUILD', own: false, updatedAt: '', steps: [{ name: '签约', hint: '', mark: 'SIGN', photos: false, fields: [{ label: '块数', type: 'NUMBER' }] }] },
  { id: 't2', name: '储能', kind: 'STORAGE', use: 'BUILD', own: true, updatedAt: '', steps: [{ name: '就位', hint: '', mark: null, photos: true, fields: [] }] },
  ...(['例行巡检', '组件清洗'] as const).map((name, i) => ({ id: `o${i}`, name, kind: 'MIXED' as const, use: 'ORDER' as const, own: false, updatedAt: '', steps: [{ name, hint: '', mark: null, photos: true, fields: [] }] }))] };
const order = (more: Partial<WorkOrder> = {}): WorkOrder => ({ id: 'w1', kind: 'CLEAN', title: '春季清洗', plannedOn: null, assignedTo: null, person: '', mine: false, by: '老板', createdAt: '2026-12-01T00:00:00Z', state: 'TODO', steps: 1, done: 0, canChange: true, ...more });
const listed = (orders: WorkOrder[]): Orders => ({ orders, people: [{ id: 'u1', name: '老板', me: true }, { id: 'u2', name: '小王', me: false }] });
function port(first: Record_, local = true) {
  return { epoch: 1, record: vi.fn<BuildPort['record']>(async () => first), orders: vi.fn<BuildPort['orders']>(async () => listed([])),
    upkeep: vi.fn<BuildPort['upkeep']>(async () => ({ devices: [], dates: [] })), serials: vi.fn<BuildPort['serials']>(async () => ({ serials: ['SN-1', 'SN-2'] })), sale: vi.fn(), review: vi.fn(), packs: vi.fn(), green: vi.fn(), addGreen: vi.fn(), readGreen: vi.fn(), saleBill: vi.fn(), salePrices: vi.fn(), ownShares: vi.fn(), change: vi.fn<BuildPort['change']>(async () => first), templates: vi.fn(async () => templates), add: vi.fn<BuildPort['add']>(async () => first), read: vi.fn(async () => new ArrayBuffer(3)),
    local: local ? { list: vi.fn(async (_: string, all: readonly string[]) => ({ here: [] as string[], waiting: [] as { id: string; step: string; name: string; bytes: number; sha256: string }[], all })), keep: vi.fn(async () => {}), send: vi.fn(async () => first), drop: vi.fn(async () => {}) } : null } satisfies BuildPort;
}
async function page(asked: BuildPort, more: Partial<ProjectRecord> = {}) {
  const w = mount(BuildRecord, { props: { project: project(more), port: asked }, attachTo: document.body });
  open.push(w); await flushPromises();
  return w;
}
const pick = async (w: VueWrapper, box: string, files: File[]) => {
  const input = w.get(box); Object.defineProperty(input.element, 'files', { value: files, configurable: true });
  await input.trigger('change'); await flushPromises();
};

it('begins with a template, the one for this kind of project first', async () => {
  const asked = port(record([]));
  const w = await page(asked);
  expect(w.findAll('.choice b').map(row => row.text())).toEqual(['储能', '工商业光伏']);
  asked.change.mockResolvedValueOnce(record([step()]));
  await w.get('[data-build-begin]').trigger('click'); await flushPromises();
  expect(asked.change).toHaveBeenCalledWith('p1', 'POST', '', { templateId: 't2' });
  expect(w.find('[data-step=合同签署] .inside').exists()).toBe(true);
  const other = await page(port(record([], { canConfirm: false })), { canChange: false, mine: false });
  expect(other.find('[data-build-begin]').exists()).toBe(false);
});
it('fills in a step, marks it done and confirms it', async () => {
  const asked = port(record([step()]));
  const w = await page(asked);
  await w.get('.line').trigger('click');
  await w.get('[data-answer=负责人]').setValue(' 小王 '); await w.get('[data-note]').setValue('已签');
  await w.get('[data-save]').trigger('click'); await flushPromises();
  expect(asked.change).toHaveBeenLastCalledWith('p1', 'PUT', '/steps/s1', { answers: { 负责人: '小王' }, note: '已签', state: 'DOING' });
  asked.change.mockResolvedValueOnce(record([step({ state: 'DONE', doneAt: inDays(0), doneBy: '小王' })]));
  await w.get('[data-done]').trigger('click'); await flushPromises();
  expect(asked.change.mock.lastCall![3]).toMatchObject({ state: 'DONE' });
  asked.change.mockResolvedValueOnce(record([step({ state: 'DONE', doneAt: inDays(0), confirmedAt: inDays(0), confirmedBy: '老板' })]));
  await w.get('[data-confirm]').trigger('click'); await flushPromises();
  expect(asked.change.mock.lastCall![3]).toMatchObject({ state: 'DONE', confirmed: true });
  expect(w.get('.state').text()).toBe('已确认');
  expect(w.find('[data-save]').exists() || w.find('[data-pick-photo]').exists()).toBe(false);
  await w.get('[data-unconfirm]').trigger('click'); await flushPromises();
  expect(asked.change.mock.lastCall![3]).toMatchObject({ confirmed: false });
});
it('brings every file that this computer lacks here, and says where each one is', async () => {
  const lost = file({ id: 'f2', name: '旧.pdf', mime: 'application/pdf', kind: 'FILE', sha256: 'b'.repeat(64), onServer: false }), mine = file({ id: 'f3', name: '已有.pdf', mime: 'application/pdf', sha256: 'c'.repeat(64), onServer: false });
  const asked = port(record([step({ files: [file(), lost, mine] })]));
  asked.local!.list.mockResolvedValue({ here: [mine.sha256], waiting: [{ id: 'w1', step: 's1', name: '没发出.jpg', bytes: 5, sha256: 'd'.repeat(64) }], all: [] });
  const w = await page(asked);
  expect(asked.local!.keep.mock.calls).toEqual([['p1', expect.objectContaining({ id: 'f1' })]]);
  await w.get('.line').trigger('click'); await flushPromises();
  const where = (name: string) => w.get(`[data-file="${name}"] [data-where]`).text();
  expect(where('东侧.jpg')).toMatch(/^已保存到本机，云端保存到 .*还剩 15 天/);
  expect(where('旧.pdf')).toBe('云端已清理，本机没有');
  expect(where('已有.pdf')).toBe('已保存到本机，云端已清理');
  expect(w.find('[data-file="旧.pdf"] [data-download]').exists()).toBe(false);
  expect(w.find('[data-file="已有.pdf"] [data-download]').exists()).toBe(true);
  await w.get('[data-waiting] button').trigger('click'); await flushPromises();
  expect(asked.local!.send).toHaveBeenCalledWith('p1', 'w1');
});
it('reminds in the browser three days before the end, and only about what would be lost', async () => {
  const w = await page(port(record([step({ files: [file({ keepUntil: inDays(3) }), file({ id: 'f2', name: '还早.jpg', keepUntil: inDays(4) }), file({ id: 'f4', name: '作废.jpg', void: true, keepUntil: inDays(1) }), file({ id: 'f5', name: '长期.jpg', keepUntil: null })] })]), false));
  expect(w.get('[data-build-ending]').text()).toContain('有 1 个文件将在 3 天内从云端清理：东侧.jpg');
  expect(w.get('[data-build-keep]').text()).toContain('请在电脑上打开项目，文件会自动保存到本机');
  const saved = await page(port(record([step({ files: [file({ keepUntil: inDays(1) })] })])));
  expect(saved.find('[data-build-ending]').exists()).toBe(false);   // It was fetched at opening.
});
it('uploads several, keeps the signed copy apart, and names each refusal', async () => {
  const asked = port(record([step()]));
  const w = await page(asked);
  await w.get('.line').trigger('click');
  asked.add.mockRejectedValueOnce(Error('BUILD_STORAGE_FULL'));
  await pick(w, '[data-pick-signed]', [new File(['1'], '合同.pdf', { type: 'application/pdf' }), new File(['2'], '附件.docx'), new File(['3'], '程序.exe')]);
  expect(asked.add.mock.calls.map(call => call[2])).toEqual([
    expect.objectContaining({ name: '合同.pdf', mime: 'application/pdf', signed: true }), expect.objectContaining({ name: '附件.docx', mime: expect.stringContaining('wordprocessingml') })]);
  expect(w.get('[role=alert]').text()).toMatch(/「合同.pdf」文件空间用完了.*「程序.exe」只能上传/);
  expect(w.text()).toContain('已上传 1 个');
});
it('marks a file void only after a second click', async () => {
  const asked = port(record([step({ files: [file()] })]));
  const w = await page(asked);
  await w.get('.line').trigger('click');
  await w.get('[data-void]').trigger('click');
  expect(asked.change).not.toHaveBeenCalled();
  await w.get('[data-void-sure]').trigger('click'); await flushPromises();
  expect(asked.change).toHaveBeenCalledWith('p1', 'DELETE', '/files/f1');
});
it('keeps what was typed when another step is opened, and stays when that fails', async () => {
  const asked = port(record([step(), step({ id: 's2', position: 2, name: '复勘' })]));
  const w = await page(asked), lines = w.findAll('.line');
  await lines[0]!.trigger('click'); await flushPromises();
  await w.get('[data-note]').setValue('写了一半');
  asked.change.mockRejectedValueOnce(Error('offline'));
  await lines[1]!.trigger('click'); await flushPromises();
  expect(w.find('[data-step=合同签署] .inside').exists()).toBe(true);
  asked.change.mockResolvedValueOnce(record([step({ note: '写了一半', state: 'DOING' }), step({ id: 's2', position: 2, name: '复勘' })]));
  await lines[1]!.trigger('click'); await flushPromises();
  expect(asked.change.mock.lastCall![3]).toMatchObject({ note: '写了一半', state: 'DOING' });
  expect(w.find('[data-step=复勘] .inside').exists()).toBe(true);
  await w.get('[data-build-back]').trigger('click'); await flushPromises();
  expect(w.emitted('back')).toHaveLength(1);
});
it('adds a step at its place', async () => {
  const asked = port(record([step()]));
  const w = await page(asked);
  await w.get('[data-extra]').trigger('click');
  await w.get('[data-extra-name]').setValue('围栏');
  await w.get('[data-extra-form]').trigger('submit'); await flushPromises();
  expect(asked.change).toHaveBeenCalledWith('p1', 'POST', '/steps', expect.objectContaining({ name: '围栏', after: 1, fields: expect.arrayContaining([{ label: '完成日期', type: 'DATE' }]) }));
});
it('buys room through the checkout of the account, and only for the own room', async () => {
  const offer = { sku: 'SPACE-3', kind: 'SPACE_PACK', amountFen: 700, points: 0 };
  invoke.mockResolvedValue({ enabled: true, channels: { WECHAT: true, ALIPAY: false }, balance: 0, offers: [offer], orders: [], grants: [], buildSpace: { usedBytes: 0, mostBytes: 1024 ** 2, addedBytes: 0, keepDays: 15, packs: [] } });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  const w = await page(port(record([step()])));
  await w.get('[data-build-buy]').trigger('click'); await flushPromises();
  expect(w.get('[data-add-space]').text()).toBe('购买 3 GB ¥7／年');
  await w.get('[data-add-space]').trigger('click'); await flushPromises();
  expect(w.get('.checkout-dialog').text()).toContain('工程记录空间一年');
  const other = await page(port(record([step()], { ownRoom: false })), { shared: true, mine: false });
  expect(other.find('[data-build-buy]').exists()).toBe(false);
  expect(other.get('[data-build-room]').text()).toContain('团队负责人');
});
it('lets a team copy a template of the platform and keeps the kind of its fields', async () => {
  const asked = port(record([]));
  const w = mount(BuildTemplates, { props: { port: asked } }); open.push(w);
  await flushPromises();
  await w.get('[data-template=t1] [data-template-copy]').trigger('click');
  await w.get('[data-template-step] input:nth-of-type(1)').setValue('签约');
  await w.get('[data-template-form]').trigger('submit'); await flushPromises();
  expect(asked.templates).toHaveBeenLastCalledWith('POST', undefined, { name: '我们的工商业光伏', kind: 'CI', use: 'BUILD', steps: [{ name: '签约', hint: '', mark: 'SIGN', photos: false, fields: [{ label: '块数', type: 'NUMBER' }] }] });
  expect(w.text()).toContain('Word、Excel、PDF');
  expect(w.findAll('[data-template-group=ORDER] h3').map(row => row.text())).toEqual(['例行巡检', '组件清洗']);
});
it('opens from the card of a project and closes when another account signs in', async () => {
  const records = shallowRef(async () => ({ team: null, stages: [], projects: [project()] })), builds = shallowRef<BuildPort | null>(port(record([step()])));
  const w = mount(ProjectRecords, { global: { provide: { [projectRecordsKey as symbol]: records, [buildPortKey as symbol]: builds } } }); open.push(w);
  await flushPromises();
  await w.get('[data-record-build]').trigger('click'); await flushPromises();
  expect(w.find('[data-build-record]').exists()).toBe(true);
  records.value = async () => ({ team: null, stages: [], projects: [] });
  await flushPromises();
  expect(w.find('[data-build-record]').exists()).toBe(false);
});
it('says sizes, days and reasons in plain words', async () => {
  expect([bytesText(1536), bytesText(6 * 1024 ** 2), bytesText(2.5 * 1024 ** 3)]).toEqual(['1.5 KB', '6 MB', '2.5 GB']);
  expect(daysLeft({ keepUntil: inDays(-1) })).toBe(0);
  expect(whereText(file({ keepUntil: null }), null)).toBe('云端长期保存');
  expect(buildFault('BUILD_SITE_STORAGE_FULL')).toContain('联系管理员');
  expect(fieldsFrom('块数、并网日期，块数', [{ label: '块数', type: 'NUMBER' }])).toEqual([{ label: '块数', type: 'NUMBER' }, { label: '并网日期', type: 'DATE' }]);
  await expect(prepare(new File(['x'], '照片.heic', { type: 'image/heic' }), false)).rejects.toThrow('BUILD_PHOTO_UNREADABLE');
});
it('writes a work order down with the template that fits, and changes it', async () => {
  const asked = port(record([]));
  const w = mount(WorkOrders, { props: { project: project(), port: asked } }); open.push(w);
  await flushPromises();
  expect(w.text()).toContain('还没有工单');
  await w.get('[data-order-new]').trigger('click'); await flushPromises();
  expect(w.findAll('.choice b').map(row => row.text())).toEqual(['例行巡检', '组件清洗']);
  await w.get('[data-order-kind]').setValue('CLEAN');
  await w.get('[data-order-title]').setValue(' 春季清洗 '); await w.get('[data-order-person]').setValue('u2');
  asked.orders.mockResolvedValue(listed([order({ assignedTo: 'u2', person: '小王' }), order({ id: 'w2', title: '旧的', state: 'CONFIRMED', canChange: false })]));
  await w.get('[data-order-form]').trigger('submit'); await flushPromises();
  expect(asked.orders).toHaveBeenLastCalledWith('p1', 'POST', undefined, { kind: 'CLEAN', title: '春季清洗', plannedOn: null, assignedTo: 'u2', templateId: 'o1' });
  expect(w.get('[data-order=w1]').text()).toContain('交给 小王');
  expect(w.find('[data-order=w2] [data-order-edit]').exists()).toBe(false);
  await w.get('[data-order-filter=CONFIRMED]').trigger('click');
  expect(w.findAll('[data-order]').map(row => row.attributes('data-order'))).toEqual(['w2']);
  await w.get('[data-order-open]').trigger('click');
  expect(w.emitted('open')).toEqual([['w2']]);
  await w.get('[data-order-filter=TODO]').trigger('click'); await w.get('[data-order-edit]').trigger('click');
  await w.get('[data-order-day]').setValue('2027-01-02'); await w.get('[data-order-form]').trigger('submit'); await flushPromises();
  expect(asked.orders).toHaveBeenLastCalledWith('p1', 'PUT', 'w1', { kind: 'CLEAN', title: '春季清洗', plannedOn: '2027-01-02', assignedTo: 'u2' });
});
it('opens a work order at the step that is next, without the ways of the 工程记录', async () => {
  const asked = port(record([step({ state: 'DONE' }), step({ id: 's2', position: 2, name: '清洗后' })], { order: order({ plannedOn: '2027-01-02' }) }));
  const w = mount(BuildRecord, { props: { project: project(), port: asked, order: 'w1' }, attachTo: document.body }); open.push(w);
  await flushPromises();
  expect(asked.record).toHaveBeenCalledWith('p1', 'w1');
  expect(w.get('h1').text()).toBe('春季清洗');
  expect(w.find('[data-step=清洗后] .inside').exists()).toBe(true);
  expect(w.find('[data-extra]').exists()).toBe(false);
  expect(w.get('[data-build-back]').text()).toBe('返回工单列表');
});
it('goes from the card to the work orders, into one and back again', async () => {
  const asked = port(record([step()], { order: order() }));
  asked.orders.mockResolvedValue(listed([order()]));
  const records = shallowRef(async () => ({ team: null, stages: [], projects: [{ ...project(), openOrders: 2 }] })), builds = shallowRef<BuildPort | null>(asked);
  const w = mount(ProjectRecords, { global: { provide: { [projectRecordsKey as symbol]: records, [buildPortKey as symbol]: builds } } }); open.push(w);
  await flushPromises();
  expect(w.get('[data-record-orders]').text()).toBe('运维工单2');
  await w.get('[data-record-orders]').trigger('click'); await flushPromises();
  await w.get('[data-order-open]').trigger('click'); await flushPromises();
  expect(w.find('[data-build-record]').exists()).toBe(true);
  await w.get('[data-build-back]').trigger('click'); await flushPromises();
  expect(w.find('[data-work-orders]').exists()).toBe(true);
  await w.get('[data-orders-back]').trigger('click'); await flushPromises();
  expect(w.find('[data-record-orders]').exists()).toBe(true);
});
it('is late only after the planned day, by the clock of China', () => {
  const noon = Date.parse('2027-01-02T12:00:00+08:00');
  expect([overdue({ plannedOn: '2027-01-02', state: 'TODO' }, noon), overdue({ plannedOn: '2027-01-01', state: 'DOING' }, noon), overdue({ plannedOn: '2027-01-01', state: 'DONE' }, noon), overdue({ plannedOn: '2027-01-01', state: 'TODO' }, Date.parse('2027-01-02T00:30:00+08:00'))]).toEqual([false, true, false, true]);
});
it('keeps the devices with their serial numbers from a column of Excel, and asks before removing one', async () => {
  expect(serialsFrom(' A1\r\nA2\t A3 \n\n')).toEqual(['A1', 'A2', 'A3']);
  const asked = port(record([])), w = mount(ProjectUpkeep, { props: { project: project(), port: asked } }); open.push(w);
  await flushPromises();
  await w.get('[data-device-new]').trigger('click'); await flushPromises();
  await w.get('[data-device-kind]').setValue('INVERTER'); await w.get('[data-device-serials]').setValue('SN-1\nSN-2\n');
  await w.get('[data-same]').trigger('click');
  await w.get('[data-device-delivered]').setValue('2026-01-02'); await w.get('[data-device-warranty]').setValue('2026-01-01');
  await w.get('[data-device-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('不能早于交付日期'); expect(asked.upkeep).toHaveBeenCalledTimes(1);
  await w.get('[data-device-warranty]').setValue('2031-01-01');
  asked.upkeep.mockResolvedValue({ devices: [{ id: 'd1', kind: 'INVERTER', name: '逆变器', brand: '', model: '', serialCount: 2, quantity: 2, deliveredOn: '2026-01-02', warrantyUntil: '2031-01-01', note: '', canChange: true }], dates: [] });
  await w.get('[data-device-form]').trigger('submit'); await flushPromises();
  expect(asked.upkeep).toHaveBeenLastCalledWith('p1', 'POST', '/devices', { kind: 'INVERTER', name: '逆变器', brand: '', model: '', serials: ['SN-1', 'SN-2'], quantity: 2, deliveredOn: '2026-01-02', warrantyUntil: '2031-01-01', note: '' });
  await w.get('[data-serials]').trigger('click'); await flushPromises();
  expect(w.get('.serials').text()).toContain('SN-2');
  await w.get('[data-device-edit]').trigger('click'); await flushPromises();
  expect((w.get('[data-device-serials]').element as HTMLTextAreaElement).value).toBe('SN-1\nSN-2');
  await w.get('[data-device=d1] [data-drop]').trigger('click');
  expect(asked.upkeep).toHaveBeenCalledTimes(2);
  await w.get('[data-drop-sure]').trigger('click'); await flushPromises();
  expect(asked.upkeep).toHaveBeenLastCalledWith('p1', 'DELETE', '/devices/d1', undefined);
});
it('shows the days to watch, marks one as dealt with, and leaves the end of a warranty to the device', async () => {
  const asked = port(record([])), row = (more: Partial<DueDate>): DueDate => ({ id: 'a', device: false, kind: 'INSURANCE', title: '财产险', dueOn: '2027-01-10', daysBefore: 30, days: 10, handledOn: null, canChange: true, ...more });
  asked.upkeep.mockResolvedValue({ devices: [], dates: [row({}), row({ id: 'd1', device: true, kind: 'WARRANTY', title: '逆变器', days: -2 }), row({ id: 'c', title: '旧保单', handledOn: '2026-12-01', canChange: false })] });
  const w = mount(ProjectUpkeep, { props: { project: project(), port: asked } }); open.push(w);
  await flushPromises();
  expect(w.findAll('[data-due] .tag').map(item => [item.text(), item.classes().slice(1)])).toEqual([['还有 10 天', ['near']], ['已过 2 天', ['over']]]);
  expect(w.find('[data-due=d1] [data-drop]').exists()).toBe(false);
  await w.get('[data-due=d1] [data-handled]').trigger('click'); await flushPromises();
  expect(asked.upkeep).toHaveBeenLastCalledWith('p1', 'PUT', '/devices/d1/handled', { handled: true });
  await w.get('[data-old]').trigger('click');
  expect(w.get('[data-due=c]').text()).toContain('已处理'); expect(w.find('[data-due=c] button').exists()).toBe(false);
  await w.get('[data-date-new]').trigger('click'); await w.get('[data-date-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toBe('请选择到期日期。');
});
it('lists above the cards what is about to end in all projects', async () => {
  const asked = port(record([]));
  const dues = Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, project: 'p1', kind: 'INSURANCE' as const, title: `保单${i}`, dueOn: '2027-01-10', days: i }));
  const records = shallowRef(async () => ({ team: null, stages: [], projects: [project()], dues })), builds = shallowRef<BuildPort | null>(asked);
  const w = mount(ProjectRecords, { global: { provide: { [projectRecordsKey as symbol]: records, [buildPortKey as symbol]: builds } } }); open.push(w);
  await flushPromises();
  expect(w.findAll('[data-dues] li')).toHaveLength(5); expect(w.get('[data-dues] li').text()).toContain('今天到期');
  await w.get('[data-dues] .more').trigger('click'); expect(w.findAll('[data-dues] li')).toHaveLength(6);
  expect(w.get('[data-record-upkeep]').text()).toBe('设备和到期6');
  await w.get('[data-dues] li button').trigger('click'); await flushPromises();
  expect(w.find('[data-upkeep]').exists()).toBe(true);
  await w.get('[data-upkeep-back]').trigger('click'); await flushPromises();
  expect(w.find('[data-dues]').exists()).toBe(true);
});
it('only shows a project that is out of service', async () => {
  const asked = port(record([step({ files: [] })], { retired: true, canConfirm: false }));
  asked.orders.mockResolvedValue({ retired: true, orders: [order({ canChange: false })], people: [] }); asked.upkeep.mockResolvedValue({ retired: true, devices: [], dates: [] });
  const w = mount(BuildRecord, { props: { project: project({ canChange: false }), port: asked } }); open.push(w);
  await flushPromises(); if (!w.find('.inside').exists()) await w.get('.steps .line').trigger('click'); await flushPromises();
  expect(w.find('[data-retired]').exists()).toBe(true);
  expect(w.get('fieldset').attributes('disabled')).toBeDefined();
  expect(w.find('[data-pick-photo], [data-save], [data-done], [data-extra]').exists()).toBe(false);
  const orders = mount(WorkOrders, { props: { project: project(), port: asked } }), kept = mount(ProjectUpkeep, { props: { project: project(), port: asked } }); open.push(orders, kept);
  await flushPromises();
  expect(orders.find('[data-order-new], [data-order-edit]').exists()).toBe(false); expect(orders.find('[data-order-open]').exists()).toBe(true);
  expect(kept.find('[data-date-new], [data-device-new]').exists()).toBe(false);
});
