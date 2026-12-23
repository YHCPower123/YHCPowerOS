import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import MeterLoadArchiveReview from './MeterLoadArchiveReview.vue';

const archive = {
  fileName: '欧斐.zip',
  files: 10,
  meters: ['2820', '8023', '7815', '8036', '8046'].map(suffix => ({
    number: `03020001${suffix}`,
    firstTimestamp: '2025-11-01T00:00:00',
    lastTimestamp: '2026-10-31T23:45:00',
    minutes: 15 as const,
    missingHours: 24,
    energyKwh: '105000.125',
  })),
  period: { start: '2025-11-01', endExclusive: '2026-11-01' },
  objective: '',
  project: false,
  busy: false,
};

it('reviews all five measured meters and confirms them together once the new project region is supplied', async () => {
  const wrapper = mount(MeterLoadArchiveReview, { props: archive });
  expect(wrapper.text()).toContain('欧斐.zip');
  expect(wrapper.text()).toContain('5 个计量点');
  expect(wrapper.text()).toContain('10 份文件');
  expect(wrapper.text()).toContain('2025-11-01 至 2026-10-31');
  expect(wrapper.text()).toContain('缺失小时将在测算时模拟补齐');
  const rows = wrapper.findAll('tbody tr');
  expect(rows.map(row => row.get('th').text())).toEqual(archive.meters.map(meter => meter.number));
  expect(rows[0]!.text()).toContain('2026-10-31 23:45');
  expect(rows[0]!.text()).toContain('15 分钟');
  expect(rows[0]!.text()).toContain('8,736');
  expect(rows[0]!.text()).toContain('105,000.12');

  const confirm = wrapper.get('button[type="submit"]');
  expect(confirm.text()).toBe('确认并开始测算');
  expect(confirm.attributes()).toHaveProperty('disabled');
  expect(wrapper.get('button[aria-pressed="true"]').text()).toBe('储能');
  await wrapper.get('input[name="location"]').setValue(' 广东省广州市 ');
  expect(confirm.attributes()).not.toHaveProperty('disabled');
  await wrapper.get('form').trigger('submit');
  expect(wrapper.emitted('confirm')).toEqual([[{ name: '欧斐', locationText: '广东省广州市', models: ['STORAGE'] }]]);
});

it('prefills an available catalog region and honors the requested models', async () => {
  const wrapper = mount(MeterLoadArchiveReview, { props: {
    ...archive, objective: '项目名称为欧斐光伏，做光伏测算', suggestedLocation: '广东省广州市',
  } });
  await wrapper.get('form').trigger('submit');
  expect(wrapper.emitted('confirm')).toEqual([[{ name: '欧斐光伏', locationText: '广东省广州市', models: ['PV'] }]]);
});

it('keeps existing project settings out of the form and blocks actions while applying the archive', async () => {
  const wrapper = mount(MeterLoadArchiveReview, { props: { ...archive, project: true, busy: true, error: '计量点编号未匹配' } });
  expect(wrapper.findAll('input, button[aria-pressed]')).toHaveLength(0);
  expect(wrapper.text()).toContain('按完整计量点编号匹配当前项目');
  expect(wrapper.get('[role="alert"]').text()).toBe('计量点编号未匹配');
  expect(wrapper.get('button[type="submit"]').attributes()).toHaveProperty('disabled');
  await wrapper.get('form').trigger('submit');
  expect(wrapper.emitted('confirm')).toBeUndefined();

  await wrapper.setProps({ busy: false, error: undefined });
  await wrapper.get('form').trigger('submit');
  expect(wrapper.emitted('confirm')).toEqual([[{ name: '', locationText: '', models: [] }]]);
  await wrapper.get('button[type="button"]').trigger('click');
  expect(wrapper.emitted('close')).toHaveLength(1);
});

it('shows the project asset beside each matched settlement and confirms the combined batch once', async () => {
  const wrapper = mount(MeterLoadArchiveReview, { props: {
    ...archive,
    suggestedLocation: '广东省广州市番禺区',
    bills: {
      fileCount: 2,
      matches: [{ meterNumber: archive.meters[0]!.number, bill: {
        key: 'invoice-8036', number: '8036', suffix: '8036',
        months: ['2025-11', '2026-01'].map(month => ({month,totalKwh:'100',bandKwh:[],bandPrices:[],sources:[]})),
      } }],
      issues: ['票面尾号 8000 待核对'],
    },
  } });
  const first = wrapper.get('tbody tr');
  expect(first.text()).toContain('8036');
  expect(first.text()).toContain('2/12');
  expect(wrapper.text()).toContain('票面尾号 8000 待核对');
  await wrapper.get('form').trigger('submit');
  expect(wrapper.emitted('confirm')).toHaveLength(1);
});
