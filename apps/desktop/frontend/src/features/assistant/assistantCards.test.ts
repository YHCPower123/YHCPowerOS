import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { powersFor } from '../../application/assistant/assistant.testkit';
import { cardKinds, homeless } from '../../application/assistant/cards';
import type { AnswerEntry } from '../../application/assistant/desk';
import { createRegistry } from '../../application/assistant/modules';
import type { Card, Ground } from '../../application/assistant/registry';
import { memoryStore } from '../../application/assistant/store';
import AssistantAnswer from './AssistantAnswer.vue';
import AssistantBoard from './AssistantBoard.vue';
import { axisSteps } from './figures';
import { plantReading } from './localDevices';

/** One example for every action. A new action without one does not pass: its card has to be seen in both looks. */
const inputs: Record<string, object> = {
  project_list: { words: '厂房' }, project_read: {}, project_create: { name: '三号厂房', kind: 'CI', stage: 'PLAN' }, calculation_read: { project: '一号厂房' }, calculation_fill: { place: '东莞市' }, calculation_start: {}, calculation_run: {}, bill_use: {},
  proposal_read: { project: '一号厂房' }, proposal_make: { project: '一号厂房' }, device_read: {}, alarm_read: { all: true }, knowledge_ask: { question: '温度对发电有什么影响' }, bill_read: { file: 'b' }, bill_check: {}, proposal_words: { project: '一号厂房' }, memory_save: { text: '方案先写收益再写技术' },
};
const years = Array.from({ length: 11 }, (_, year) => ({ year, cny: String(-3_200_000 + year * 500_000) }));
function setting() {
  const made = powersFor(memoryStore(), { bills: async () => ({ pdfFiles: 1, duplicates: 0, unreadablePdfs: 0, usage: {} as never, meters: [{ key: 'k', number: '1234', suffix: '1234', months: [{ month: '2026-11', totalKwh: '1000', bandKwh: [null, '400', '300', '300', null] }] } as never] }) });
  const read = made.powers.calculations.read;
  made.powers.calculations.read = async id => ({ ...(await read(id))!, years });
  made.drafts.set('p:one', { models: ['PV'], locationText: '东莞市', annualKwh: '1000000' });
  made.links.set('p:one', 'c1'); made.readings.set('p:one', { files: [], materials: [{ file: '账单.pdf', number: '1234', suffix: '1234', businessMonth: '2026-12', meter: { key: 'k', number: '1234', suffix: '1234', months: [{ month: '2026-11', totalKwh: '1000' }] } }] });
  const ground: Ground = { client: 'DESKTOP', source: 'PC', project: 'one', conversation: 'p:one', said: ['所有项目里的一号厂房'], files: [{ id: 'b', name: '账单.pdf', size: 1, file: new File([], '账单.pdf') }], tell: () => undefined, signal: new AbortController().signal };
  return { registry: createRegistry(made.powers), ground };
}
const entry = (cards: readonly Card[]): AnswerEntry => ({ kind: 'ANSWER', id: 'a', at: '2027-01-02T04:00:00.000Z', state: 'DONE', text: '', figures: {}, known: [], habits: {}, steps: [{ id: 's', action: 'x', title: '示例', state: 'DONE', at: '2027-01-02T04:00:00.000Z', text: '示例', source: 'PC', cards }] } as unknown as AnswerEntry);
const looks = {
  SHEET: (cards: readonly Card[]) => mount(AssistantAnswer, { props: { entry: entry(cards), last: true, busy: false, confirm: async () => undefined, undo: async () => undefined } }).find('.as-cards'),
  BOARD: (cards: readonly Card[]) => mount(AssistantBoard, { props: { project: null, projects: [], dues: [], entry: entry(cards), marks: {} } }).find('.as-found'),
};
const flat = (text: string) => text.replace(/[\s,]/gu, '');
/** Every word that the card carries. */
const words = (card: Card) => [card.title, card.status, card.note, ...(card.figures ?? []).flat(), ...(card.rows ?? []).flat(), ...(card.items ?? []).flatMap(item => [item.title, item.text]), ...(card.stages ?? []).flatMap(item => [item.title, item.at ?? '未开通']),
  ...(card.readings ?? []).flatMap(item => [item.device, item.state, ...item.values.flat()]), ...(card.bands ?? []).flatMap(item => [item.label, item.total]), ...(card.years?.length ? ['累计净现金流'] : [])].filter((text): text is string => !!text);

const { registry } = setting();
it.each(registry.all().filter(action => action.run).map(action => [action.id, action] as const))('shows all of the card of %s in both looks', async (id) => {
  expect(inputs, `${id}：请在这里补一个例子，它的卡片要在两种版面里都检查`).toHaveProperty(id);
  const { registry: own, ground } = setting(), action = own.get(id)!, { cards = [] } = await action.run!(inputs[id] as never, ground);
  expect(cards.length, `${id} 没有卡片`).toBeGreaterThan(0);
  expect(cards.map(card => card.type)).toContain(action.card);
  expect(cards.flatMap(homeless), `${id}：这类卡片没有安排这些内容的位置`).toEqual([]);
  for (const [look, draw] of Object.entries(looks)) { const place = draw(cards), shown = flat(place.text()); for (const text of cards.flatMap(words)) expect(shown, `${look} 缺少 ${text}`).toContain(flat(text)); for (const card of cards) if (card.open) expect(shown).toContain(flat(card.openLabel ?? '打开')); }
});
it('has a name for every kind of card and points the others to a page', () => {
  for (const action of registry.all()) { expect(cardKinds[action.card]?.name, action.id).toBeTruthy(); expect(!!action.run || !!action.page?.label, action.id).toBe(true); }
});
it('draws the money of each year in place of the payback scale', () => {
  const card: Card = { type: 'CALCULATION', title: '一号', figures: [['全投资回收期', '6.4 年']] };
  for (const draw of Object.values(looks)) {
    expect(draw([card]).find('.as-back').exists()).toBe(true);
    const drawn = draw([{ ...card, years }]);
    expect(drawn.find('.as-back').exists()).toBe(false); expect(drawn.findAll('.as-years rect')).toHaveLength(11); expect(drawn.find('.as-years').attributes('aria-label')).toContain('第 10 年 180.00 万元');
  }
  expect(axisSteps(-3_200_000, 1_800_000)).toEqual([-4_000_000, -2_000_000, 0, 2_000_000]); expect(axisSteps(0, 0)).toEqual([0, 0.25]);
});
it('tells the last reading of a plant that is stopped with its own time, and says so', () => {
  const org = { id: 'o', name: '一号厂区', source: 'k', record: 'one' }, rows = [[820.5, 0, -30, 55, 0, 0, 0, 0, 0, 0]], station = { plan: 1, park: '', name: '', labels: ['进线总表'], state: 'running', frames: [], siteKey: 'k', collecting: false, streamPlan: 1, live: null, last: { at: 1_798_860_000, ref: 1, rows } };
  const told = plantReading(org as never, station as never, { enabled: true, status: 'connected', pulse: 0, healthy: 0, expires: 0, receiver: '', sites: [] }, null, 1_798_862_000, []);
  expect(told).toMatchObject({ record: 'one', state: '已停止', good: false, devices: [{ name: '进线总表', state: '最后一次读数', at: new Date(1_798_860_000_000).toISOString(), values: [['电网购电', '820.50 kW'], ['储能净放电', '-30.00 kW'], ['荷电状态', '55.00 %']] }] });
  expect(plantReading(org as never, undefined, undefined, null, 0, [])).toMatchObject({ state: '未接设备', devices: [] });
});
