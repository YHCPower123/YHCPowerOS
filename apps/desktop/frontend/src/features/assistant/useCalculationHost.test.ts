import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Draft } from '../../application/assistant/material';
import { useCalculationHost, type CalculationPage, type HostPorts } from './useCalculationHost';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** A calculation page that answers as the real one does: busy for a while, then with what came of it. */
function fake(points = 1) {
  const calls: string[] = [];
  const state: any = { revision: 1, busy: false, ready: false, issues: [], failure: '', status: '', result: null, resume: null, progress: [], defaultValues: [['光伏容量', '不该出现'], ['测算年限', '25 年']],
    modelCodes: ['PV'], capacityGroups: [], recommendation: { busy: false, message: '' } };
  const after = (ms: number, change: () => void) => { state.busy = true; setTimeout(() => { state.busy = false; change(); }, ms); };
  const page: CalculationPage = {
    assistantState: () => state, assistantMeterState: () => ({ points: Array(points).fill({}) }),
    applyAssistantBillSettings: async confirmation => { calls.push(`bill ${confirmation.year} ${confirmation.meter.number}`); return ''; },
    applyAssistantBillArchive: () => { calls.push('archive'); return { error: '' }; },
    applyAssistantMeterLoad: async number => { calls.push(`load ${number}`); },
    applyAssistantProjectSettings: async (seed, number) => { calls.push(`settings ${seed.name} ${number ?? '-'}`); return ''; },
    applyAssistantStorageInputs: async input => { calls.push(`storage ${JSON.stringify(input)}`); return ''; },
    prepareAssistantRun: async () => { calls.push('prepare'); },
    prepareAssistantRecommendations: () => {
      calls.push('recommend');
      state.recommendation = { busy: true, message: '' };
      setTimeout(() => {
        state.recommendation = { busy: false, message: '' }; state.ready = true;
        state.capacityGroups = [{ model: 'PV', selected: 'FULL', options: [{ value: 'FULL', label: '1,000 kW', available: true }] }];
      }, 1000);
    },
    assistantReview: (revision, tiers, manual) => {
      calls.push(`review ${revision} ${JSON.stringify(tiers)} ${JSON.stringify(manual)}`);
      after(2000, () => { state.result = { version: 'v1' }; state.resume = { usesCurrentInput: true }; });
      return true;
    },
    cancelProjectWork: () => { calls.push('cancel'); },
    canLeave: async () => { calls.push('save'); return true; },
  };
  return { page, state, calls };
}
function host(given: Partial<HostPorts> = {}) {
  const ports = { project: (id: string) => ({ projectId: id }), shown: () => false, saved: vi.fn(async () => undefined), epoch: () => 1, ...given };
  return { own: useCalculationHost(ports), ports };
}
const draft = (more: Partial<Draft> = {}) => ({ name: '一号厂房', businessMonth: '2026-11', models: ['PV'], ...more }) as Draft;
const signal = () => new AbortController().signal;
async function settle<T>(work: Promise<T>, ms = 20_000) {
  const result = work.then(value => ({ value }), (error: Error) => ({ error }));
  await vi.advanceTimersByTimeAsync(ms);
  return result as Promise<{ value?: T; error?: Error & { open?: unknown } }>;
}

it('enters the day shift and then the unit of a storage evaluation', async () => {
  const { own } = host(), { page, calls } = fake(), device = { powerKw: '125', capacityKwh: '261', quantity: 4 };
  own.page.value = page;
  await settle(own.prepare('p1', draft({ models: ['STORAGE'], dayShift: true, device }), { STORAGE: '1044' }, () => undefined, signal()));
  expect(calls.slice(0, 4)).toEqual(['settings 一号厂房 -', 'storage {"shift":"DAY"}', `storage ${JSON.stringify({ device })}`, 'save']);
});
it('fills in, takes the recommendation of the page and calculates once, then saves and lets go', async () => {
  const { own, ports } = host(), { page, calls } = fake();
  own.page.value = page;
  const ready = await settle(own.prepare('p1', draft(), {}, () => undefined, signal()));
  expect(ready.value?.rows).toEqual([['光伏容量', expect.stringContaining('1,000 kW（推荐）')], ['测算年限', '25 年']]);
  expect(calls).toEqual(['settings 一号厂房 -', 'save', 'prepare', 'recommend']);
  const done = await settle(own.run('p1', {}, () => undefined, signal()));
  expect(done.error).toBeUndefined();
  // What was prepared is used as it was shown: no second preparation between the card and the run.
  expect(calls.slice(4)).toEqual([expect.stringMatching(/^review 1 \{"PV":"FULL"\} \{\}$/u), 'save']);
  expect(ports.saved).toHaveBeenCalledTimes(2);
  expect(own.owns('p1')).toBe(false);
});

it('hands over the bill of the chosen meter with its load curve', async () => {
  const { own } = host(), { page, calls } = fake();
  own.page.value = page;
  await settle(own.prepare('p1', draft({ material: { number: 'SYN-1', businessMonth: '2026-11', meter: { number: 'SYN-1', months: [{}] }, load: {} } as never }), {}, () => undefined, signal()));
  expect(calls.slice(0, 3)).toEqual(['bill 2026 SYN-1', 'archive', 'save']);
});

it('shows a capacity as the one the user named', async () => {
  const { own } = host(), { page } = fake();
  own.page.value = page;
  const ready = await settle(own.prepare('p1', null, { PV: '800' }, () => undefined, signal()));
  expect(ready.value?.rows[0]).toEqual(['光伏容量', '800 kW（您指定的）']);
});

it('refuses what only the page can settle, and says where', async () => {
  const several = host(), many = fake(2);
  several.own.page.value = many.page;
  const first = await settle(several.own.prepare('p1', null, {}, () => undefined, signal()));
  expect(first.error?.message).toContain('多个计量点');
  expect(first.error?.open).toEqual({ to: 'CALCULATION', project: 'p1' });
  expect(many.calls).toEqual([]);

  const missing = host(), page = fake();
  page.state.issues = ['项目所在地'];
  missing.own.page.value = page.page;
  expect((await settle(missing.own.prepare('p1', null, {}, () => undefined, signal()))).error?.message).toContain('测算还缺资料：项目所在地');
});

it('leaves a project alone that the user has open, and stops when the user opens it meanwhile', async () => {
  const shown = host({ shown: () => true });
  expect((await settle(shown.own.prepare('p1', null, {}, () => undefined, signal()))).error?.message).toContain('正在测算页面打开');
  expect(shown.own.job.value).toBeNull();

  const { own } = host(), { page, state } = fake();
  own.page.value = page; state.busy = true;
  const work = own.prepare('p1', null, {}, () => undefined, signal()).catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(500);
  await own.close();
  await vi.advanceTimersByTimeAsync(500);
  expect(String(await work)).toContain('已经在测算页面打开');
});

it('cancels the calculation itself when the user stops it', async () => {
  const { own, ports } = host(), { page, calls } = fake(), stop = new AbortController();
  own.page.value = page;
  await settle(own.prepare('p1', null, {}, () => undefined, signal()));
  const work = own.run('p1', {}, () => undefined, stop.signal).catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(600);
  stop.abort(new Error('停下'));
  await vi.advanceTimersByTimeAsync(600);
  expect(String(await work)).toContain('停下');
  expect(calls).toContain('cancel');
  expect(ports.saved).not.toHaveBeenCalled();
});

it('does not go on for another account, and lets go of a project that nobody uses', async () => {
  let epoch = 1;
  const { own } = host({ epoch: () => epoch }), { page, state } = fake();
  own.page.value = page; state.busy = true;
  const work = own.prepare('p1', null, {}, () => undefined, signal()).catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(300);
  epoch = 2;
  await vi.advanceTimersByTimeAsync(300);
  expect(String(await work)).toContain('登录状态变了');
  expect(own.owns('p1')).toBe(true);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(own.owns('p1')).toBe(false);
});
