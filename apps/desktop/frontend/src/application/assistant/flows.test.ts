import { expect, it, vi } from 'vitest';
import { powersFor } from './assistant.testkit';
import { Desk, mainId, type AnswerEntry, type ModelPort, type StepRequest } from './desk';
import { begun, flowsFrom, goesOn, ownFlows, type Flow } from './flows';
import { createRegistry } from './modules';
import type { CalculationReading, Powers } from './powers';
import { memoryStore } from './store';

type Say = { text?: string; calls?: { id: string; name: string; arguments: string }[] } | Error;
const call = (name: string, input: unknown = {}) => ({ calls: [{ id: 'c', name, arguments: JSON.stringify(input) }] });
const inputs = { models: ['PV'], place: '广东省东莞市', annualKwh: 2_000_000 }, told = '帮我测算一下，东莞做光伏，一年用电 200 万度';

/** A computer on which calculations can be made, run and read again. */
function setting(replies: Say[], more: { flows?: () => readonly Flow[]; powers?: Partial<Powers>; allowed?: (id: string) => boolean; client?: 'BROWSER' } = {}) {
  const store = memoryStore(), files: { id: string; name: string; savedAt: null }[] = [], saved = new Map<string, CalculationReading>(), proposals: any[] = [], asked: StepRequest[] = [];
  let version = 0;
  const calculations: Powers['calculations'] = { list: () => files, read: async id => saved.get(id) ?? null,
    create: vi.fn(async seed => { const id = `c${files.length + 1}`; files.push({ id, name: seed.name!, savedAt: null }); return id; }),
    prepare: vi.fn(async (_id, _draft, sizes) => ({ rows: [['光伏容量', sizes.PV ? `${sizes.PV} kW（您指定的）` : '1,200 kW（推荐）'] as const] })),
    run: vi.fn(async id => { saved.set(id, { metrics: [['总投资', '320.00 万元'], ['全投资动态收益率', '11.2%']], models: ['光伏'], outdated: false, version: `v${++version}` }); }) };
  const made = powersFor(store, { calculations, proposals: { list: async () => proposals, make: vi.fn(async id => { const row = { id: 'f1', title: '方案 1', savedAt: '2027-01-02T04:00:00.000Z', basis: '资方算法', figures: [], version: saved.get(id)!.version! }; proposals.push(row); return row; }),
    write: vi.fn(async (_id, which) => { proposals.find(row => row.id === which).words = '本方案介绍光伏项目。'; return { words: '本方案介绍光伏项目。', stress: ['关键投资指标'], before: null }; }), rewrite: vi.fn(async (_id, which) => { delete proposals.find(row => row.id === which).words; }) },
    opened: async record => (await own.ofProject(record.id, record.name)).id, linked: id => own.conversation(id)?.calculation, link: (id, to) => own.link(id, to), titleOf: id => own.conversation(id)!.title, ...more.powers });
  const model: ModelPort = { remember: async () => [], async ask(request, heard, signal) { asked.push(structuredClone(request)); const next = replies.shift() ?? { text: '好的。' }; if (signal.aborted) throw signal.reason; if (next instanceof Error) throw next; const reply = { text: '', calls: [], ...next }; heard(reply.text); return reply; } };
  const own: Desk = new Desk({ store, registry: createRegistry(made.powers), model, client: more.client ?? 'DESKTOP', memories: made.powers.memories, allowed: action => more.allowed?.(action.id) ?? true, fault: reason => `出错：${String(reason)}`, about: async () => null, flows: more.flows ?? (() => ownFlows), now: () => '2027-01-02T04:00:00.000Z' });
  const last = () => own.view.entries.at(-1) as AnswerEntry, flow = () => own.current().flow;
  /** The click on the card that waits, and everything that follows by itself. */
  const click = async () => { const to = await own.confirm(last().steps.find(step => step.state === 'WAITING')!.id); if (to) await own.select(to); await own.rested(); };
  return { ...made, desk: own, files, calculations, proposals, saved, asked, last, flow, click };
}

it('goes from one sentence to the proposal with three clicks', async () => {
  const t = setting([call('calculation_fill', inputs), { text: '值得做，收益率 {{a2}}。' }]);
  await t.desk.start(); await t.desk.send(told);
  // The model is asked once; the card for the next step comes from the program.
  expect(t.asked).toHaveLength(1);
  expect(t.last()).toMatchObject({ state: 'DONE', text: '请核对下面的内容。您点确认以后才会执行。', steps: [{ action: 'calculation_fill', state: 'DONE' }, { action: 'calculation_start', state: 'WAITING', review: { title: '建立项目和测算' } }] });
  expect(t.last().steps[1]!.review!.changes).toContainEqual({ label: '项目名称', to: '东莞市光伏项目' });
  await t.click();
  // The work goes on in the conversation of the new project, and the main one is free again.
  expect(t.desk.view.open).toBe('p:new'); expect(t.desk.conversation(mainId)!.flow).toMatchObject({ state: 'ENDED', note: '已转到“东莞市光伏项目”的对话里继续' });
  expect(t.drafts.get(mainId)).toBeUndefined(); expect(t.drafts.get('p:new')).toMatchObject({ made: 'c1', filled: true });
  expect(t.calculations.prepare).toHaveBeenCalledWith('c1', expect.objectContaining({ annualKwh: '2000000' }), {}, expect.any(Function), expect.anything());
  expect(t.last().steps).toMatchObject([{ action: 'calculation_run', state: 'WAITING' }]); expect(t.calculations.run).not.toHaveBeenCalled();
  expect(t.last().steps[0]!.review!.note).toContain('按一次 AI 回答计算源力点');
  await t.click();
  expect(t.last().steps).toMatchObject([{ action: 'calculation_read', state: 'DONE' }, { action: 'proposal_make', state: 'WAITING' }]);
  expect(t.last().text).toBe('值得做，收益率 {{a2}}。\n\n请核对下面的内容。您点确认以后才会执行。');
  expect(t.asked[1]).toMatchObject({ tools: [], context: { 流程: { 要求: ownFlows[0]!.steps[5]!.ask } } }); expect(t.proposals).toEqual([]);
  await t.click();
  // The opening words follow by themselves, and the card before has said what they cost.
  expect(t.proposals).toMatchObject([{ words: '本方案介绍光伏项目。' }]); expect(t.flow()).toMatchObject({ state: 'ENDED' }); expect(t.last()).toMatchObject({ text: '“项目测算和方案”已经办完。', steps: [{ action: 'proposal_words', state: 'DONE' }] });
  expect(t.asked).toHaveLength(2);
  await t.desk.undo(t.last().steps[0]!.id); expect(t.proposals[0]).not.toHaveProperty('words');
});
it('goes without the opening words when they cannot be written, and writes them later when asked', async () => {
  const t = setting([call('calculation_fill', inputs), { text: '收益率 {{a2}}。' }, { text: '好的，我来写。' }, { text: '写好了。' }]), write = t.powers.proposals.write as ReturnType<typeof vi.fn>, real = write.getMockImplementation()!;
  write.mockRejectedValueOnce(new Error('AI_BUSY'));
  await t.desk.start(); await t.desk.send(told); await t.click(); await t.click();
  expect(t.last().steps.at(-1)!.review!.note).toContain('两句导语，按一次 AI 回答计算源力点');
  await t.click();
  expect(t.last().text).toContain('“写方案导语”这次没有完成'); expect(t.flow()).toMatchObject({ state: 'ENDED' }); expect(write).toHaveBeenCalledTimes(1);
  write.mockImplementation(real); await t.desk.send('再写一段方案开头的导语');
  expect(t.last().steps).toMatchObject([{ action: 'proposal_words', state: 'DONE' }]); expect(t.proposals[0].words).toBeTruthy(); expect(t.proposals).toHaveLength(1);
});
it('evaluates storage in the same flow, with the units and the day shift that the user named', async () => {
  const given = { models: ['STORAGE'], place: '广东省东莞市', monthlyKwh: 300_000, dayShift: true, storageUnit: { powerKw: 125, capacityKwh: 261, quantity: 4 } };
  const t = setting([call('calculation_fill', given)]);
  await t.desk.start(); await t.desk.send('算一下储能，东莞，每月用电 30 万度，只上白班，用 125kW/261kWh 的柜子 4 台');
  expect(t.last().steps[1]!.review!.changes).toEqual(expect.arrayContaining([{ label: '储能设备', to: '单台 125 kW / 261 kWh，4 台，共 1,044 kWh' }, { label: '生产班次', to: '白班' }]));
  await t.click();
  expect(t.calculations.create).toHaveBeenCalledWith(expect.not.objectContaining({ device: expect.anything() }));
  expect(t.calculations.prepare).toHaveBeenCalledWith('c1', expect.objectContaining({ dayShift: true, device: { powerKw: '125', capacityKwh: '261', quantity: 4 } }), { STORAGE: '1044' }, expect.any(Function), expect.anything());
  await t.click(); expect(t.calculations.run).toHaveBeenCalledWith('c1', { STORAGE: '1044' }, expect.any(Function), expect.anything());
  // Without storage, and with a number that nobody said, nothing is entered.
  const none = setting([call('calculation_fill', { ...given, models: ['PV'] }), { text: '要做储能吗？' }, call('calculation_fill', { ...given, storageUnit: { powerKw: 100, capacityKwh: 261 } }), { text: '单台功率是多少？' }]);
  await none.desk.start(); await none.desk.send('东莞光伏，用 125kW/261kWh 的柜子'); expect(none.drafts.size).toBe(0);
  await none.desk.send('做储能，柜子 261kWh'); expect(none.drafts.size).toBe(0);
});
it('asks for what is missing, and goes on when it was said', async () => {
  const t = setting([{ text: '要测算需要一些资料。' }, call('calculation_fill', { models: ['PV'], place: '广东省东莞市' }), { text: '好。' }, { text: '变压器容量可以不填。' }, call('calculation_fill', { annualKwh: 2_000_000 })]);
  await t.desk.start(); await t.desk.send('帮我测算一下');
  expect(t.last().text).toContain('- 项目在哪个省、市\n- 一年大概用多少电'); expect(t.last().text).not.toContain('要测算需要一些资料'); expect(t.flow()).toMatchObject({ state: 'ON', at: 2, skipped: [0, 1], missing: expect.any(Array) });
  await t.desk.send('东莞，光伏'); expect(t.flow()!.missing).toEqual(['一年大概用多少电，或者一个典型月用多少电']);
  // A question on the side is answered, and nothing is pushed.
  await t.desk.send('变压器容量要填吗？'); expect(t.last()).toMatchObject({ text: '变压器容量可以不填。', steps: [] });
  expect(t.asked.at(-1)!.context).toMatchObject({ 流程: { 办到: '补齐测算资料' } });
  await t.desk.send('一年 200 万度'); expect(t.last().steps.at(-1)).toMatchObject({ action: 'calculation_start', state: 'WAITING' });
});
it('takes a bill into the calculation, and asks which meter when there are several', async () => {
  const months = (kwh: string) => [{ month: '2026-11', totalKwh: kwh }, { month: '2026-12', totalKwh: kwh }], meter = (number: string) => ({ key: number, number, suffix: number.slice(-4), months: months('1000') });
  const bill = (numbers: string[]) => async () => ({ pdfFiles: 1, duplicates: 0, unreadablePdfs: 0, usage: {} as never, meters: numbers.map(meter) as never }), file = { id: 'f', name: '账单.pdf', size: 1, file: new File([], '账单.pdf') };
  const one = setting([{ text: '好的。' }], { powers: { bills: bill(['00011234']) } });
  await one.desk.start(); await one.desk.send('用这份电费单测算一下', [file]);
  expect(one.last().steps.map(step => step.action)).toEqual(['bill_read', 'bill_use']); expect(one.last().text).not.toContain('一年大概用多少电');
  expect(one.drafts.get(mainId)).toMatchObject({ material: { number: '00011234' }, businessMonth: expect.any(String) }); expect(one.readings.get(mainId)).toBeUndefined();
  const two = setting([{ text: '好的。' }, call('bill_use', { meter: '5678' }), { text: '好。' }], { powers: { bills: bill(['00011234', '00025678']) } });
  await two.desk.start(); await two.desk.send('用这份电费单测算一下', [file]);
  expect(two.last().text).toContain('尾号 1234'); expect(two.drafts.get(mainId)).toBeUndefined();
  await two.desk.send('用尾号 5678 的'); expect(two.drafts.get(mainId)).toMatchObject({ material: { suffix: '5678' } }); expect(two.flow()).toMatchObject({ at: 2, skipped: [] });
});
it('stops when it is told to, and goes on from the same place', async () => {
  const t = setting([call('calculation_fill', inputs)]);
  await t.desk.start(); await t.desk.send(told);
  t.desk.cancel(t.last().steps[1]!.id); expect(t.flow()).toMatchObject({ state: 'STOPPED', note: '您取消了“建立项目和测算”。说“继续”就从这里接着办。' });
  await t.desk.send('继续'); expect(t.last().steps).toMatchObject([{ action: 'calculation_start', state: 'WAITING' }]); expect(t.asked).toHaveLength(1); expect(t.flow()!.state).toBe('ON');
  await t.desk.send('继续'); // The older card cannot be clicked any more.
  expect((t.desk.view.entries.at(-3) as AnswerEntry).steps[0]).toMatchObject({ state: 'CANCELLED', text: '已换成下面新的卡片' });
  await t.desk.stopFlow(); await t.desk.send('好的'); expect(t.last().steps).toEqual([]);
});
it('keeps what was made when a later part fails, and makes nothing twice', async () => {
  const t = setting([call('calculation_fill', inputs)]), create = vi.mocked(t.calculations.create), good = create.getMockImplementation()!;
  create.mockImplementation(async () => { throw Error('offline'); });
  await t.desk.start(); await t.desk.send(told); await t.click();
  expect(t.last().steps[1]).toMatchObject({ state: 'FAILED' }); expect(t.flow()).toMatchObject({ state: 'ON', note: '这一步没有完成' });
  create.mockImplementation(good);
  await t.desk.send('继续'); await t.click();
  expect(t.port.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(1); expect(new Set(create.mock.calls.map(([seed]) => seed.intakeOperationId)).size).toBe(1); expect(t.desk.view.open).toBe('p:new');
});
it('says why a step cannot be done, and stops there', async () => {
  const t = setting([call('calculation_fill', inputs)]);
  vi.mocked(t.calculations.prepare).mockRejectedValue(Error('没有电价'));
  await t.desk.start(); await t.desk.send(told); await t.click();
  expect(t.last()).toMatchObject({ state: 'DONE', text: '出错：Error: 没有电价。处理好以后，说“继续”就从这里接着办。' });
  const closed = setting([call('calculation_fill', inputs)], { allowed: id => id !== 'calculation_start' });
  await closed.desk.start(); await closed.desk.send(told); expect(closed.last().text).toBe('下一步是“建立项目和测算”。您的账号还没有开通这项功能。');
});
it('lets 停止 end a calculation that runs', async () => {
  const t = setting([call('calculation_fill', inputs)]);
  vi.mocked(t.calculations.run).mockImplementation((_id, _sizes, _tell, signal) => new Promise((_, refuse) => { signal.addEventListener('abort', () => refuse(signal.reason)); }));
  await t.desk.start(); await t.desk.send(told); await t.click();
  const waiting = t.desk.confirm(t.last().steps[0]!.id); await vi.waitFor(() => expect(t.calculations.run).toHaveBeenCalled()); expect(t.desk.view.busy).toBe(true);
  t.desk.stop(); await waiting; expect(t.last().steps[0]).toMatchObject({ state: 'CANCELLED' }); expect(t.flow()!.state).toBe('STOPPED'); expect(t.desk.view.busy).toBe(false);
});
it('goes on without the words when the model cannot explain, and calculates again with another size', async () => {
  const t = setting([call('calculation_fill', inputs), Error('offline'), call('calculation_run', { pvKw: 800 }), { text: '小一些，更稳妥。' }]);
  await t.desk.start(); await t.desk.send(told); await t.click(); await t.click();
  expect(t.last()).toMatchObject({ steps: [{ action: 'calculation_read', state: 'DONE' }, { action: 'proposal_make', state: 'WAITING' }] }); expect(t.last().text).toContain('这次没有写出文字说明');
  await t.desk.send('改成 800 kW 再算一次'); expect(t.last().steps[0]!.review!.changes).toContainEqual({ label: '光伏容量', to: '800 kW（您指定的）' });
  await t.click(); expect(t.last().text).toContain('小一些，更稳妥。'); expect(t.saved.get('c1')!.version).toBe('v2');
});
it('follows what the platform published, and only what this program can do', async () => {
  const registry = createRegistry(powersFor(memoryStore()).powers), [own] = ownFlows as [Flow], published = (flows: unknown) => flowsFrom({ status: 'PUBLISHED', flows }, registry);
  expect(flowsFrom({ status: 'MISSING', flows: [] }, registry)).toBe(ownFlows); expect(flowsFrom(null, registry)).toBe(ownFlows); expect(flowsFrom({ status: 'STOPPED', flows: [] }, registry)).toEqual([]);
  expect(published([own])).toHaveLength(1); expect(published([{ ...own, enabled: false }])).toEqual([]); expect(published([{ ...own, steps: [{ action: 'account_pay', title: '', ask: '' }] }])).toEqual([]);
  // A later edition has one step more: the flow stays. The server sends programs up to 0.2.86 a shorter list beside the complete one.
  expect(published([{ ...own, steps: [...own.steps, { action: 'not_yet_known', title: '', ask: '' }] }])[0]!.steps).toEqual(own.steps);
  expect(flowsFrom({ status: 'PUBLISHED', flows: [{ ...own, steps: own.steps.slice(0, 7) }], complete: [own] }, registry)[0]!.steps).toHaveLength(8);
  // Every step of the built-in flow can say how far it is.
  for (const step of own.steps) expect(registry.get(step.action)?.standing, step.action).toBeTruthy();
  const short = { ...own, steps: own.steps.filter(step => step.action !== 'proposal_make') }, t = setting([call('calculation_fill', inputs), { text: '好。' }], { flows: () => [short] });
  await t.desk.start(); await t.desk.send(told); await t.click(); await t.click(); expect(t.flow()!.state).toBe('ENDED'); expect(t.proposals).toEqual([]);
  const off = setting([{ text: '好的。' }], { flows: () => [] }); await off.desk.start(); await off.desk.send('帮我测算一下'); expect(off.last().text).toBe('好的。'); expect(off.flow()).toBeUndefined();
});
it('keeps the explanation when the next step is not there in a browser, or cannot be read', async () => {
  const unread = { list: async () => { throw new Error('WEB_DESKTOP_ONLY'); }, make: vi.fn(), write: vi.fn(), rewrite: vi.fn() };
  const web = setting([call('calculation_fill', inputs), { text: '收益率 {{a2}}。' }], { client: 'BROWSER', powers: { proposals: unread } });
  await web.desk.start(); await web.desk.send(told); await web.click(); await web.click();
  expect(web.last()).toMatchObject({ state: 'DONE' }); expect(web.last().text).toBe('收益率 {{a2}}。\n\n下一步是“生成方案”。这一步要在电脑版里做。');
  const pc = setting([call('calculation_fill', inputs), { text: '收益率 {{a2}}。' }], { powers: { proposals: unread } });
  await pc.desk.start(); await pc.desk.send(told); await pc.click(); await pc.click();
  expect(pc.last()).toMatchObject({ state: 'DONE' }); expect(pc.last().text).toContain('收益率 {{a2}}。\n\n下一步没有办成');
});
it('mentions bills only to those who can have them read', async () => {
  const has = setting([{ text: '好。' }]), lacks = setting([{ text: '好。' }], { allowed: id => id !== 'bill_read' });
  await has.desk.start(); await has.desk.send('帮我测算一下'); expect(has.last().text).toContain('有电费单的，也可以直接添加。');
  await lacks.desk.start(); await lacks.desk.send('帮我测算一下'); expect(lacks.last().text).not.toContain('电费单');
});
it('shows the name that the calculation gets when it is filled in, and one click is enough', async () => {
  const t = setting([call('calculation_fill', inputs), { text: '好。' }]), prepare = t.calculations.prepare;
  t.calculations.create = vi.fn(async () => { t.files.push({ id: 'c1', name: '未命名项目', savedAt: null }); return 'c1'; });
  t.calculations.prepare = vi.fn(async (...given: Parameters<typeof prepare>) => { t.files[0]!.name = '东莞市光伏项目'; return prepare(...given); });
  await t.desk.start(); await t.desk.send(told); await t.click();
  expect(t.last().steps[0]!.review!.changes[0]).toEqual({ label: '测算项目', to: '东莞市光伏项目' });
  await t.click(); expect(t.calculations.run).toHaveBeenCalledOnce();
});
it('never goes on with the old amount when the user gave a new one', async () => {
  const change = '年用电量改成 110 万度，再算一次', more = { annualKwh: 1_100_000 };
  const start = [call('calculation_fill', inputs), { text: '好。' }];
  // The model reads the result instead, is told once, and takes the amount up.
  const t = setting([...start, call('calculation_read'), { text: '结果如上。' }, call('calculation_fill', more)]);
  await t.desk.start(); await t.desk.send(told); await t.click(); await t.click(); await t.desk.send(change);
  expect(t.last().steps.at(-1)).toMatchObject({ action: 'calculation_start', state: 'WAITING' });
  expect(t.last().steps.at(-1)!.review!.changes).toContainEqual({ label: '年用电量', to: '1,100,000 kWh' });
  // It wants to calculate at once: that is not even prepared.
  const s = setting([...start, call('calculation_run'), { text: '请确认。' }, { text: '请确认。' }]);
  await s.desk.start(); await s.desk.send(told); await s.click(); await s.click();
  const prepared = vi.mocked(s.calculations.prepare).mock.calls.length;
  await s.desk.send(change);
  expect(s.last().steps).toEqual([]); expect(s.last().text).toContain('您说的数量还没有用到测算里');
  expect(s.calculations.prepare).toHaveBeenCalledTimes(prepared);
  // A new size is an amount as well, and is taken up by the calculation itself.
  const u = setting([...start, call('calculation_run', { pvKw: 400 })]);
  await u.desk.start(); await u.desk.send(told); await u.click(); await u.desk.send('光伏改成 400 千瓦');
  expect(u.last().steps).toMatchObject([{ action: 'calculation_run', state: 'WAITING' }]);
});
it('tells an order from a question', () => {
  for (const said of ['帮我测算一下', '东莞的厂房，帮我做个 测算', '给我出一份方案']) expect(begun(ownFlows, said)?.key).toBe('calculation_proposal');
  for (const said of ['测算一下要多久？', '怎么做测算', '做方案要哪些资料', '今天天气']) expect(begun(ownFlows, said)).toBeUndefined();
  for (const said of ['继续', '下一步。', '请继续']) expect(goesOn(said)).toBe(true); for (const said of ['继续讲讲储能', '先不继续']) expect(goesOn(said)).toBe(false);
});
