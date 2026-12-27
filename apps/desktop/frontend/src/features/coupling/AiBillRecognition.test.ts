import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillZipMeter } from '../../application/billZipIntake';
import type { EnergyBillInput } from '../../application/couplingTypes';
import { projectEnergyBill } from '../../application/couplingProjection';
import { billSendRequest } from '../../application/billSend';
import AiBillRecognition from './AiBillRecognition.vue';
import LoadInputDialog from './LoadInputDialog.vue';
import SpotPriceInputDialog from './SpotPriceInputDialog.vue';

const invoke = vi.hoisted(() => vi.fn());
const online = vi.hoisted(() => ({ value: false }));
vi.mock('../../infrastructure/desktopBridge', () => ({ invokeDesktopCommand: (name: string, args?: unknown) =>
  name === 'read_desktop_ai_status' ? Promise.resolve({ chat: true, bill: online.value }) : invoke(name, args) }));
vi.mock('../../infrastructure/billPages', () => ({ billPages: async () => ({ pages: [{ image: 'data:' }] }) }));
beforeEach(() => invoke.mockReset());

const pdf = () => new File(['%PDF-1.4'], 'synthetic.pdf', { type: 'application/pdf' });
const meter: BillZipMeter = { key: 'meter', number: '1108023', suffix: '8023', months: [{
  month: '2026-03', totalKwh: '1200', bandKwh: [null, '700', '500', null, null],
  bandPrices: [null, '0.8', null, null, null], sources: [],
}] };
const empty = (month: string): EnergyBillInput['months'][number] => ({
  month, totalKwh: null, bandKwh: Array(5).fill(null), bandPrices: Array(5).fill(null),
});
const bill = (...months: EnergyBillInput['months']): EnergyBillInput => ({
  months, tariffScope: { userCategory: '', userType: '', billingMode: '', voltageLevel: '', taxIncluded: 'true' },
  spotNodeId: null, loadPolicy: null,
});

it('pastes a PDF in the shared composer and stages the matching new bill only after confirmation', async () => {
  invoke.mockResolvedValueOnce({ meters: [meter], needsReview: [] });
  const retainFile = vi.fn(async () => {});
  const wrapper = mount(AiBillRecognition, {
    props: { bill: bill(empty('2026-03')), meterNumber: meter.number, retainFile },
  });
  try {
    const file = pdf();
    const input = wrapper.get('textarea');
    await input.trigger('paste', { clipboardData: { files: [file], items: [] } });
    expect(wrapper.get('[aria-label="附件预览"]').text()).toContain(file.name);
    expect(invoke).not.toHaveBeenCalled();
    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('inspect_desktop_bill_archives', {
      archives: [], document: { name: file.name, data: 'JVBERi0xLjQ=' },
    }));
    await vi.waitFor(() => expect(wrapper.get('[aria-label="识别候选"]').text()).toContain('1,200.00'));
    expect(retainFile).not.toHaveBeenCalled();
    expect(wrapper.emitted('apply')).toBeUndefined();
    await wrapper.get('[data-apply-bill-ai]').trigger('click');
    await flushPromises();
    expect(retainFile).toHaveBeenCalledWith(file);
    expect(wrapper.emitted('apply')).toEqual([[meter]]);
  } finally { wrapper.unmount(); }
});

it('reports a repeated meter and month after reopening without staging or retaining a duplicate', async () => {
  invoke.mockResolvedValueOnce({ meters: [meter], needsReview: [] });
  const retainFile = vi.fn(async () => {});
  const saved = { ...empty('2026-03'), totalKwh: '1200', reportedTotalKwh: '1200' };
  const wrapper = mount(AiBillRecognition, { props: { bill: bill(saved), meterNumber: meter.number, retainFile } });
  try {
    const input = wrapper.get<HTMLInputElement>('input[type=file]');
    Object.defineProperty(input.element, 'files', { value: [pdf()] });
    await input.trigger('change');
    await wrapper.get('.send-action').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('2026-03 已录入，无需重复录入'));
    expect(wrapper.find('[data-apply-bill-ai]').exists()).toBe(false);
    expect(retainFile).not.toHaveBeenCalled();
    expect(wrapper.emitted('apply')).toBeUndefined();
  } finally { wrapper.unmount(); }
});

it('offers the first real bill after measured hourly usage in the same month', async () => {
  invoke.mockResolvedValueOnce({ meters: [meter], needsReview: [] });
  const snapshot = projectEnergyBill(bill(empty('2026-03')), ['2026-03-01T00:00:00'], ['1100'], 'MEASURED', null);
  const wrapper = mount(AiBillRecognition, { props: { bill: snapshot, meterNumber: meter.number } });
  try {
    await wrapper.get('textarea').trigger('paste', { clipboardData: { files: [pdf()] } });
    await wrapper.get('.send-action').trigger('click');
    await vi.waitFor(() => expect(wrapper.get('[aria-label="识别候选"]').text()).toContain('1,200.00'));
    await wrapper.get('[data-apply-bill-ai]').trigger('click');
    expect(wrapper.emitted('apply')).toEqual([[meter]]);
  } finally { wrapper.unmount(); }
});

it('allows the first bill to propose a meter for the single unnumbered scope', async () => {
  invoke.mockResolvedValueOnce({ meters: [meter, { ...meter, number: '2208023' }], needsReview: [] })
    .mockResolvedValueOnce({ meters: [meter], needsReview: [] });
  const wrapper = mount(AiBillRecognition, { props: { bill: bill(empty('2026-03')), allowFirstMeter: true } });
  try {
    for (const expected of ['请发送只包含一个计量点的账单', meter.number]) {
      await wrapper.get('textarea').trigger('paste', { clipboardData: { files: [pdf()] } });
      await wrapper.get('.send-action').trigger('click');
      await vi.waitFor(() => expect(wrapper.text()).toContain(expected));
      expect(wrapper.emitted('apply')).toBeUndefined();
    }
    await wrapper.get('[data-apply-bill-ai]').trigger('click');
    expect(wrapper.emitted('apply')).toEqual([[meter]]);
  } finally { wrapper.unmount(); }
});

it('skips already recorded months in a mixed result and never offers to stage a different meter', async () => {
  const fresh = { ...meter.months[0]!, month: '2026-04' };
  invoke.mockResolvedValueOnce({ meters: [{ ...meter, number: '2208023' }], needsReview: [] })
    .mockResolvedValueOnce({ meters: [{ ...meter, months: [...meter.months, fresh] }], needsReview: [] });
  const wrapper = mount(AiBillRecognition, {
    props: { bill: bill({ ...meter.months[0]!, reportedTotalKwh: '1200' }, empty(fresh.month)), meterNumber: meter.number },
  });
  try {
    for (const expected of ['未找到与当前计量点匹配的电费单', '2026-03 已录入，无需重复录入']) {
      await wrapper.get('textarea').trigger('paste', { clipboardData: { files: [pdf()] } });
      await wrapper.get('.send-action').trigger('click');
      await vi.waitFor(() => expect(wrapper.text()).toContain(expected));
      if (expected.startsWith('未找到')) expect(wrapper.find('[data-apply-bill-ai]').exists()).toBe(false);
    }
    await wrapper.get('[data-apply-bill-ai]').trigger('click');
    expect(wrapper.emitted('apply')).toEqual([[{ ...meter, months: [fresh] }]]);
  } finally { wrapper.unmount(); }
});
it.each([
  { component: LoadInputDialog, title: '负荷数据', manual: '[data-load-type]' },
  { component: SpotPriceInputDialog, title: '实时电价', manual: '[data-price-unit]' },
])('opens a separate $title AI dialog and returns to the existing manual form', async ({component, title, manual}) => {
  const wrapper = mount(component as typeof SpotPriceInputDialog, {
    props: { open: true, countryCode: 'CN', period: { start: '2025-12-01', endExclusive: '2026-12-01' } },
  });
  await wrapper.get('[data-entry-ai]').trigger('click');
  const dialog = wrapper.get('dialog[open]');
  expect(dialog.get('h2').text()).toContain(title);
  expect(dialog.get('[role=region]').text()).toContain('源和储');
  expect(dialog.get('.send-action').attributes('disabled')).toBeDefined();
  await dialog.get('[data-ai-return]').trigger('click');
  expect(wrapper.find('dialog[open]').exists()).toBe(false);
  expect(wrapper.find(manual).exists()).toBe(true);
  wrapper.unmount();
});

it('shows what the online recognition could not confirm, and lets the user take the values over', async () => {
  online.value = true;
  try {
    invoke.mockImplementation(async (name: string) => name === 'inspect_desktop_bill_archives' ? { meters: [] } : { bills: [{ meterNumber: null, assetNumber: null,
      month: '2026-03', start: null, end: null, totalKwh: '1200', bandKwh: [null, '700', '500', null, null], bandPrices: Array(5).fill(null), maxDemandKw: null,
      basicChargeMethod: null, billingCapacityKva: null, pages: [1], checks: ['没有读到计量点编号', '总电量没有别的数字可以核对'] }] });
    const wrapper = mount(AiBillRecognition, { props: { bill: bill(empty('2026-03')), meterNumber: meter.number } });
    try {
      await wrapper.get('textarea').trigger('paste', { clipboardData: { files: [pdf()] } });
      await wrapper.get('.send-action').trigger('click');
      await vi.waitFor(() => expect(billSendRequest.value).not.toBeNull());
      billSendRequest.value!.answer([{ image: 'data:' }]);
      await vi.waitFor(() => expect(wrapper.get('[aria-label="需要核对"]').text()).toBe('2026-03 总电量没有别的数字可以核对，请对照原件，填入后可以修改。'));
      expect(wrapper.text()).toContain('没有读到表号');
      await wrapper.get('[data-apply-bill-ai]').trigger('click');
      expect(wrapper.emitted('apply')).toHaveLength(1);
    } finally { wrapper.unmount(); }
  } finally { online.value = false; }
});
