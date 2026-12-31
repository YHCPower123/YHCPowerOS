import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BuildPort } from '../../application/buildRecords';
import { financingFault, gather, mixText, packPage, type GreenItem, type PackList, type PackRow, type ProjectGreen as Green } from '../../application/financing';
import { projectRecordsKey, type ProjectRecord } from '../../application/projectRecords';
import { canonicalText, monthsBetween, packSections, packText, sha256Of, type PackAnswers } from '../../../../../../packages/domain/src/financingPack';
import example from '../../../../../../services/platform-api/tests/financing_pack.json';
import { powerLedgerKey } from '../tools/powerLedgerPort';
import ProjectGreen from './ProjectGreen.vue';
import ProjectPack from './ProjectPack.vue';

const seen = example.seen as unknown as PackAnswers, project = { ...example.seen.project, mine: true } as unknown as ProjectRecord;
const files: { name: string; text: Promise<string> }[] = [];
let last: Blob;
beforeEach(() => {
  files.length = 0;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => { last = blob; return 'blob:x'; }, revokeObjectURL: () => {} }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { files.push({ name: this.download, text: last.text() }); });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('gives the text that the server works out, whatever the order of the keys', async () => {
  const mix = (value: unknown): unknown => Array.isArray(value) ? value.map(mix) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, part]) => [key, mix(part)])) : value;
  for (const answers of [seen, mix(seen) as PackAnswers]) {
    const text = packText(example.first, example.last, packSections(answers, example.first, example.last));
    expect(text).toBe(example.text);
    expect(await sha256Of(text)).toBe(example.sha256);
  }
  expect(() => canonicalText({ a: 1.5 })).toThrow('PACK_NUMBER');
  expect(monthsBetween('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  // More than numbers can hold exactly on the way.
  const large = { ...seen, sale: { ...seen.sale, bills: [{ month: '2026-03', state: 'ISSUED', totalFen: 9_007_199_254_740_991, receivedFen: 9_007_199_254_740_990, byHand: false, issuedOn: null, dueOn: null }] } };
  expect(packSections(large, '2026-03', '2026-03').bills.collected).toBe(1_000_000);
});

it('prints every section with where its figures come from, and names nothing as measured that was typed', () => {
  const sections = packSections(seen, example.first, example.last), pack = { from: example.first, to: example.last, text: example.text, sha256: example.sha256, sections, code: 'ABCDE-FGHJK-MNPQR-23456', createdAt: '2026-08-01T01:00:00Z' };
  const page = packPage(pack, 'https://web.example.test/workspace/check'), text = page.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]+>/g, ' ');
  for (const part of ['ABCDE-FGHJK-MNPQR-23456', example.sha256, 'https://web.example.test/workspace/check', '电表（电量台账） 2 个月，电费单 1 个月，手工填写 1 个月，没有数据 1 个月', '其中 1 张的电量或电价有手工填写', '没有核实', '不承诺收益', '71.4%', '甲公司', '验收单.pdf', 'GEC-001', '90 兆瓦时']) expect(text).toContain(part);
  expect(page).toContain("default-src 'none'"); expect(page).not.toContain('"厂房"'); expect(page).not.toMatch(/src=|href=|内部备注|内部说明/);
  expect(text).toMatch(/2026年4月\s+90,000\S* kWh\s+电费单（有手工填写）/); expect(text).toMatch(/2026年5月\s+88,000\S* kWh\s+手工填写/);
  expect(packPage({ ...pack, sections: { ...sections, ledger: null } })).toContain('电量台账只有项目业主能看');
  expect(mixText({ ...sections.sources, LEDGER: 0, BILL: 0, NONE: 0 })).toBe('手工填写 1 个月');
});

const row = (more: Partial<PackRow> = {}): PackRow => ({ id: 'k', from: '2026-01', to: '2026-07', sha256: example.sha256, sources: packSections(seen, example.first, example.last).sources, codeEnd: '3456', createdAt: '2026-08-01T01:00:00Z', revokedAt: null, checks: 0, different: 0, checkedAt: null, ...more });
const list = (more: Partial<PackList> = {}): PackList => ({ canMake: true, retired: false, lastMonth: '2026-07', mostMonths: 36, open: true, packs: [], ...more });
async function packs(answers: PackList[], who = project) {
  const reply = vi.fn<BuildPort['packs']>();
  answers.forEach(one => reply.mockResolvedValueOnce(one));
  const same = <T>(value: T) => vi.fn(async () => value);
  const port = { packs: reply, record: same(seen.build), upkeep: same(seen.upkeep), sale: same(seen.sale), review: same(seen.review), green: same(seen.green) }, ledger = vi.fn(async () => seen.ledger);
  const w = mount(ProjectPack, { props: { project: who, port: port as unknown as BuildPort }, global: { provide: { [projectRecordsKey as symbol]: ref(async () => ({ projects: [seen.project] })), [powerLedgerKey as symbol]: ref(ledger) } } });
  await flushPromises();
  return { w, reply, ledger };
}
const settle = async () => { for (let at = 0; at < 5; at++) { await flushPromises(); await new Promise(done => setTimeout(done)); } };

it('makes a pack here, sends only fingerprints, and hands over two files', async () => {
  const { w, reply, ledger } = await packs([list(), list({ packs: [row()], code: 'ABCDE-FGHJK-MNPQR-23456', differs: [] })]);
  expect([(w.get('[data-pack-from]').element as HTMLSelectElement).value, (w.get('[data-pack-to]').element as HTMLSelectElement).value]).toEqual(['2025-08', '2026-07']);
  await w.get('[data-pack-from]').setValue('2023-07');
  expect(w.text()).toContain('最多 36 个月，现在选了 37 个月'); expect(w.get('[data-pack-make]').attributes('disabled')).toBeDefined();
  await w.get('[data-pack-from]').setValue(example.first);
  await w.get('[data-pack-form]').trigger('submit'); await settle();
  const [, method, tail, body] = reply.mock.calls[1]!;
  expect([method, tail, body!.first, body!.last, body!.sha256]).toEqual(['POST', '', example.first, example.last, example.sha256]);
  expect(Object.values(body!.sections as object).every(value => /^[0-9a-f]{64}$/.test(value))).toBe(true);
  expect(ledger).toHaveBeenCalledWith('/p');
  expect(w.get('[data-pack-code]').text()).toBe('ABCDE-FGHJK-MNPQR-23456');
  // Leaving before both files are kept asks first.
  await w.get('[data-pack-data]').trigger('click'); await w.get('[data-pack-back]').trigger('click');
  expect(w.emitted('back')).toBeUndefined(); expect(w.text()).toContain('还没有保存打印版');
  await w.get('[data-pack-page]').trigger('click'); await w.get('[data-pack-back]').trigger('click');
  expect(w.emitted('back')).toHaveLength(1);
  expect(await files[0]!.text).toBe(example.text); expect(files.map(file => file.name.split('.').pop())).toEqual(['json', 'html']);
});

it('says which part differs, and revokes a code only after asking', async () => {
  const { w, reply } = await packs([list({ packs: [row({ checks: 3, different: 1, checkedAt: '2026-08-02T01:00:00Z' })], open: false }), list({ packs: [row()], code: null, differs: ['devices', 'bills'] }), list({ packs: [row({ revokedAt: '2026-08-03T01:00:00Z' })] })]);
  expect(w.text()).toContain('核对过 3 次，1 次不一致'); expect(w.text()).toContain('对方要先登录');
  await w.get('[data-pack-form]').trigger('submit'); await settle();
  expect(w.get('[role=alert]').text()).toContain('设备和质保、电费单和平台现在的记录不一样'); expect(w.find('[data-pack-code]').exists()).toBe(false);
  await w.get('[data-pack-revoke]').trigger('click');
  expect(reply).toHaveBeenCalledTimes(2);
  await w.get('[data-pack-revoke-sure]').trigger('click'); await flushPromises();
  expect(reply.mock.calls[2]!.slice(1, 3)).toEqual(['DELETE', '/k']); expect(w.text()).toContain('已作废');
});

it('leaves the ledger out for whoever manages the team, and stops when the project is gone', async () => {
  const ledger = vi.fn(), port = Object.fromEntries(['record', 'upkeep', 'sale', 'review', 'green'].map(name => [name, async () => ({})])) as unknown as BuildPort;
  const records = async () => ({ projects: [seen.project] }) as never;
  expect((await gather({ ...project, mine: false }, records, port, ledger)).ledger).toBeNull();
  expect(ledger).not.toHaveBeenCalled();
  await expect(gather(project, async () => ({ projects: [] }) as never, port, null)).rejects.toThrow('PROJECT_UNKNOWN');
  expect([financingFault(Error('BUILD_GREEN_TAKEN')), financingFault(Error('PROJECT_RETIRED')), financingFault(Error('x'))].map(text => text.slice(0, 8))).toEqual(['这个编号已经登记', '项目已经退役，只', '没有成功，请检查']);
  const { w } = await packs([list()], { ...project, mine: false });
  expect(w.text()).toContain('电量台账只有项目业主能看');
});

const item = (more: Partial<GreenItem> = {}): GreenItem => ({ id: 'a', kind: 'CERT_ISSUED', month: '2026-06', document: 'GEC-1', wh: 5e6, day: '2026-07-01', validUntil: '2028-06-30', handledOn: null, void: false, byOwner: true, createdAt: null, files: [], ...more });
const green = (more: Partial<Green> = {}): Green => ({ canChange: true, retired: false, today: '2026-08-05', months: [{ month: '2026-06', pvWh: 9e7, outWh: 2e7, boughtWh: 3e7, revision: 2 }], items: [item()], ...more });
async function certificates(first: Green) {
  const reply = vi.fn<BuildPort['green']>().mockResolvedValue(first), addGreen = vi.fn(async () => first), readGreen = vi.fn(async () => new ArrayBuffer(3));
  const w = mount(ProjectGreen, { props: { project, port: { green: reply, addGreen, readGreen } as unknown as BuildPort } });
  await flushPromises();
  return { w, reply, addGreen, readGreen };
}
it('registers a certificate and says when a booked month gets a new version', async () => {
  const { w, reply, addGreen } = await certificates(green());
  await w.get('[data-green-new]').trigger('click');
  expect((w.get('[data-green-month]').element as HTMLSelectElement).value).toBe('2026-07');
  await w.get('[data-green-month]').setValue('2026-06');
  expect(w.find('[data-green-renews]').exists()).toBe(false);
  await w.get('[data-green-kind=CERT_SOLD]').setValue();
  expect(w.get('[data-green-renews]').text()).toContain('第 2 版'); expect(w.find('[data-green-until]').exists()).toBe(false);
  await w.get('[data-green-document]').setValue('gec 1'); await w.get('[data-green-count]').setValue('1.5');
  await w.get('[data-green-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('编号请填写');
  await w.get('[data-green-document]').setValue(' gec-1 '); await w.get('[data-green-form]').trigger('submit');
  expect(w.get('[role=alert]').text()).toContain('1 或更大的整数'); expect(reply).toHaveBeenCalledTimes(1);
  await w.get('[data-green-count]').setValue('3'); await w.get('[data-green-form]').trigger('submit'); await flushPromises();
  expect(reply.mock.calls[1]!.slice(1)).toEqual(['POST', '', { kind: 'CERT_SOLD', month: '2026-06', document: 'GEC-1', count: 3, day: '2026-08-05', validUntil: null }]);
  const input = w.get<HTMLInputElement>('[data-green-add]');
  Object.defineProperty(input.element, 'files', { value: [new File(['x'], '凭证.pdf', { type: 'application/pdf' })] });
  await input.trigger('change'); await flushPromises();
  expect(addGreen).toHaveBeenCalledWith('p', 'a', expect.objectContaining({ name: '凭证.pdf', mime: 'application/pdf' }));
});
it('keeps what was taken back out of the sums and leaves the lines of the platform alone', async () => {
  const { w, reply, readGreen } = await certificates(green({ items: [item(), item({ id: 'b', kind: 'CERT_SOLD', files: [{ id: 'f', name: '交割单.pdf', mime: 'application/pdf', bytes: 9, sha256: 'x', onServer: false }] }), item({ id: 'c', kind: 'CERT_USED', byOwner: false, wh: 1e6 }), item({ id: 'd', kind: 'CERT_SOLD', void: true })] }));
  expect(w.findAll('.tiles dd').map(one => one.text())).toEqual(['5 个', '5 个', '0 个', '1 个']);
  expect(w.findAll('[data-green-row]')).toHaveLength(3); expect(w.get('[data-green-row=c]').find('button').exists()).toBe(false);
  expect(w.get('[data-green-row=a]').text()).toContain('已卖出或用掉'); expect(w.get('[data-green-row=a]').find('[data-green-handled]').exists()).toBe(false);
  await w.get('[data-green-file]').trigger('click'); await flushPromises();
  expect(readGreen).toHaveBeenCalled(); expect(files[0]!.name).toBe('交割单.pdf');
  await w.get('[data-green-row=b] [data-green-void]').trigger('click');
  expect(w.get('[data-green-row=b]').text()).toContain('另出一个新版本');
  await w.get('[data-green-void-sure]').trigger('click'); await flushPromises();
  expect(reply.mock.calls.at(-1)!.slice(1, 3)).toEqual(['DELETE', '/b']);
  const { w: shut } = await certificates(green({ canChange: false, retired: true }));
  expect(shut.findAll('[data-green-new],[data-green-add],[data-green-void]')).toHaveLength(0);
});
