// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, expect, it, vi } from 'vitest';
import { allocate, fingerprint, rootOf, type LedgerProof } from '../../../../packages/domain/src/powerLedger';
import { checkPage } from '../../../../packages/ui-components/src/ledger/checkPage';
import { energyText, endOf, partsOf } from '../../../../packages/ui-components/src/ledger/format';
import LedgerProject from '../../../../packages/ui-components/src/ledger/LedgerProject.vue';
import type { LedgerDetail, LedgerPort, LedgerRecord } from '../../../../packages/ui-components/src/ledger/types';

beforeAll(() => { Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true }); });
const start = Date.parse('2026-12-01T00:00:00+08:00') / 1000, hex = (b: ArrayBuffer) => Buffer.from(b).toString('hex');
/** A whole day of one PV meter in two records, signed here. */
async function proof(): Promise<LedgerProof> {
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as CryptoKeyPair, publicKey = hex(await crypto.subtle.exportKey('raw', pair.publicKey));
  const id = hex(await crypto.subtle.digest('SHA-256', Buffer.from(publicKey, 'hex'))).slice(0, 16);
  const right = JSON.stringify({ v: 1, project: 'SL00000009', from: start, energy: { PV: { basis: '协议', parties: [['a', 10000]] } } });
  const records = []; let previous = '0'.repeat(64);
  for (const [seq, from, to, a, b] of [[1, start, start + 43200, 0, 5000], [2, start + 43200, start + 86400, 5000, 9000]] as const) {
    const s = allocate({ PV: b - a, OUT: 1000 }, [0, 0], 1000, 0);
    const body = JSON.stringify({ v: 1, project: 'SL00000009', seq, from, to, how: 'READ', grade: 'A', meters: { PV: [a, b], OUT: [seq * 1000, seq * 1000 + 1000] }, rule: 'R1', efficiency: 1000, capacity: 0,
      storeBefore: [0, 0], storeAfter: s.store, flows: s.flows, load: s.load, disPv: s.disPv, right: await fingerprint(right), replaces: null, previous });
    previous = await fingerprint(body);
    records.push({ body, key: id, signature: hex(await crypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode('YHC-POWER-LEDGER-1\n' + body))) });
  }
  return { format: 'yhc-power-ledger-day', version: 1, project: 'SL00000009', day: '2026-12-01', revision: 1, root: await rootOf(await Promise.all(records.map(r => fingerprint(r.body)))), keys: [{ id, algorithm: 'Ed25519', publicKey }], rights: [right], records };
}
const sums = { PV: 9000, IN: 0, OUT: 2000, CHARGE: 0, DISCHARGE: 0, LOAD: 0, load: 7000, greenLoad: 7000, pvLoad: 7000, pvCharge: 0, pvOut: 2000, disLoad: 0, disOut: 0, gridLoad: 0, gridCharge: 0, A: 96, B: 0, C: 0 };
const noCarbon = { state: 'OPEN' as const, revision: 0, fingerprint: null, body: null, factors: [], grams: null, green: [], parties: [] };
const party = { company: 'a', name: '甲公司', checked: true };
const detail = (more: Partial<LedgerDetail> = {}): LedgerDetail => ({ project: { id: 'p', code: 'SL00000009', name: '示例站', kind: 'CI', place: '', pvKw: 100, windKw: 0, storageKwh: 0, sample: true },
  meters: [{ role: 'PV', name: '光伏表', meterNo: 'A-0001', ratio: 1, readingWh: 9000, checkedUntil: null }, { role: 'OUT', name: '卖出表', meterNo: 'A-0002', ratio: 1, readingWh: 3000, checkedUntil: null }],
  rights: [{ from: start, energy: { PV: { basis: '协议', parties: [{ ...party, share: 10000 }] } } }],
  months: [{ month: '2026-12', days: 1, sums, parties: [{ ...party, kind: 'PV', wh: 9000 }], bill: { bought: { measured: 0, billed: 0, difference: 0, fits: true }, sold: { measured: 2000, billed: 2100, difference: -100, fits: false } }, carbon: noCarbon }],
  days: [{ day: '2026-12-01', revision: 1, records: 2, closed: true, outside: false, sums }], ...more });

it('checks a day in the page and says so when a record was changed', async () => {
  const good = await proof(), bad = { ...good, records: good.records.map((r, i) => i ? r : { ...r, body: r.body.replace('"grade":"A"', '"grade":"B"') }) };
  const day = vi.fn<LedgerPort['day']>().mockResolvedValue(good), port: LedgerPort = { project: async () => detail(), day, trace: vi.fn() };
  const view = mount(LedgerProject, { props: { id: 'p', port } }); await flushPromises();
  expect(view.text()).toContain('相差超过 0.5%');
  await view.get('[data-ledger-check]').trigger('click'); await vi.waitFor(() => expect(view.find('[data-ledger-verdict]').exists()).toBe(true));
  expect(view.get('[data-ledger-days]').text()).toContain('核对通过');
  expect(view.findAll('[data-ledger-verdict] .no')).toHaveLength(0);
  day.mockResolvedValue(bad); await view.setProps({ id: 'q' }); await flushPromises();
  await view.get('[data-ledger-check]').trigger('click'); await vi.waitFor(() => expect(view.get('[data-ledger-days]').text()).toContain('核对不通过'));
});

it('finds the record of one kWh, and drops an answer that comes after the meter was changed', async () => {
  const record = { ...JSON.parse((await proof()).records[1]!.body) as LedgerRecord };
  let answer = (_: unknown) => {};
  const trace = vi.fn<LedgerPort['trace']>().mockResolvedValueOnce({ project: 'SL00000009', record, right: detail().rights[0]! })
    .mockRejectedValueOnce(Error('POWER_READING_NOT_FOUND')).mockImplementationOnce(() => new Promise(resolve => { answer = resolve as typeof answer; }));
  const view = mount(LedgerProject, { props: { id: 'p', port: { project: async () => detail(), day: vi.fn(), trace } } }); await flushPromises();
  const ask = async (kwh: string) => { await view.get('[data-ledger-kwh]').setValue(kwh); await view.get('form').trigger('submit'); await flushPromises(); };
  await ask('8.5'); expect(trace).toHaveBeenLastCalledWith('p', 'PV', 8500);
  expect(view.get('[data-ledger-found]').text()).toMatch(/12:00 至 24:00.*甲公司/s);
  await ask('99'); expect(view.text()).toContain('台账里没有这个读数');
  await ask('abc'); expect(trace).toHaveBeenCalledTimes(2);
  await ask('1'); await view.get('form select').setValue('OUT'); answer({ project: 'SL00000009', record, right: detail().rights[0]! }); await flushPromises();
  expect(view.find('[data-ledger-found]').exists()).toBe(false);
});

it('shows the carbon of a month, checks it here and finds one tonne', async () => {
  const factors = [{ area: '浙江省', scope: 'AVERAGE', gramsPerMwh: 500_000, year: 2023, source: '公告' }, { area: '全国', scope: 'MARKET', gramsPerMwh: 600_000, year: 2023, source: '公告' }].map(f => JSON.stringify(f));
  const list = Array.from({ length: 31 }, (_, i) => [`2026-12-${String(i + 1).padStart(2, '0')}`, 'a'.repeat(64), 3_000_000, 0, 0]);
  const text = JSON.stringify({ v: 1, project: 'SL00000009', month: '2026-12', revision: 1, replaces: null, rule: 'C1', average: await fingerprint(factors[0]!), market: await fingerprint(factors[1]!), days: list, green: [], grams: { use: 46_500_000, market: 55_800_000, onSite: 0, sold: 0 } });
  const carbon = { state: 'BOOKED' as const, revision: 1, fingerprint: await fingerprint(text), body: text, factors, grams: { use: 46_500_000, market: 55_800_000, onSite: 0, sold: 0 }, green: [], parties: [{ amount: 'use' as const, grams: 46_500_000, ...party }] };
  const base = detail(), one = { ...base.months[0]!, sums: { ...sums, IN: 93_000_000, greenLoad: 0, pvOut: 0 }, carbon };
  const project = vi.fn<LedgerPort['project']>().mockResolvedValue({ ...base, rights: [{ from: start, energy: { LOAD: { basis: '合同', parties: [{ ...party, share: 10000 }] } } }], months: [one] });
  const view = mount(LedgerProject, { props: { id: 'p', port: { project, day: vi.fn(), trace: vi.fn() } } }); await flushPromises();
  const box = view.get('[data-ledger-carbon]');
  expect(box.text()).toMatch(/已记账.*0\.5000.*46\.500.*甲公司/s); expect(box.text()).not.toContain('扣除绿证后');
  await box.get('[data-ledger-tonne]').setValue('2'); expect(box.get('[data-ledger-tonne-found]').text()).toMatch(/用电排放-2.*12月1日 1,000\.00 kWh，12月2日 1,000\.00 kWh/s);
  await box.get('[data-ledger-tonne]').setValue('47'); expect(box.text()).toContain('0.500 吨');
  await box.get('[data-ledger-tonne]').setValue('48'); expect(box.text()).toContain('1 到 47');
  await box.get('[data-carbon-check]').trigger('click'); await vi.waitFor(() => expect(box.findAll('[data-carbon-verdict] li')).toHaveLength(4)); expect(box.findAll('.no')).toHaveLength(0);
  project.mockResolvedValue({ ...base, months: [{ ...one, carbon: { ...carbon, state: 'BILL', body: null, fingerprint: null } }] }); await view.setProps({ id: 'q' }); await flushPromises();
  expect(view.get('[data-ledger-carbon]').text()).toContain('等电网账单'); expect(view.find('[data-carbon-check]').exists()).toBe(false);
});

it('shows a project that has no records yet', async () => {
  const view = mount(LedgerProject, { props: { id: 'p', port: { project: async () => detail({ months: [], days: [], meters: [], rights: [] }), day: vi.fn(), trace: vi.fn() } } }); await flushPromises();
  expect(view.get('[data-ledger-empty]').text()).toContain('还没有记账'); expect(view.text()).toContain('还没有登记权属');
});

it('makes a check page that stands alone', () => {
  const page = checkPage(), code = page.match(/<script type="module">([\s\S]*)<\/script>/)![1]!;
  expect(code).not.toMatch(/^\s*(?:export|import) /m); expect(code).toContain('verifyDay'); expect(page.match(/<\/script>/g)).toHaveLength(1); expect(page).not.toMatch(/https?:\/\//);
});

it('writes amounts and times the way people read them', () => {
  expect([energyText(1234), energyText(12_345_000), energyText(1_234_500_000)]).toEqual(['1.23 kWh', '12,345 kWh', '123.45 万 kWh']);
  expect([endOf(start), endOf(start + 900)]).toEqual(['24:00', '00:15']);
  expect(partsOf('DISCHARGE', { flows: { disLoad: 60, disOut: 40 }, disPv: 25 } as LedgerRecord)).toEqual([{ name: '原来是光伏电', wh: 25 }, { name: '原来是电网电', wh: 75 }]);
});
