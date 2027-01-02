import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectRecords } from '../projectRecords';
import { answerText, mendDues, numbersIn, readAnswer } from './answer';
import { Desk, mainId, type AnswerEntry, type ModelPort, type StepReply, type StepRequest } from './desk';
import { givenBy, monthGiven, namedIn } from './given';
import { Memories, affectsCalculation, countCorrection, unfit, type Correction } from './memory';
import { createRegistry } from './modules';
import type { Powers } from './powers';
import { Registry, actionId, misfit, type Action } from './registry';
import { memoryStore, type DocumentStore } from './store';
import { powersFor } from './assistant.testkit';

type Say = Partial<StepReply> | ((request: StepRequest) => Partial<StepReply>) | Error;
function desk(replies: Say[], options: { allowed?: (action: Action) => boolean; remember?: ModelPort['remember']; store?: DocumentStore; powers?: Partial<Powers>; client?: 'DESKTOP' | 'BROWSER' } = {}) {
  const store = options.store ?? memoryStore(), made = powersFor(store, options.powers), asked: StepRequest[] = [];
  const model: ModelPort = { remember: options.remember ?? (async () => []), async ask(request, heard, signal) {
    asked.push(structuredClone(request));
    const next = replies.shift() ?? { text: '好的。' };
    if (next instanceof Error) throw next;
    const reply = { text: '', calls: [], ...(typeof next === 'function' ? next(request) : next) };
    for (const part of reply.text.match(/.{1,3}/gsu) ?? []) { await Promise.resolve(); if (signal.aborted) throw signal.reason; heard(part); }
    return reply;
  } };
  const own = new Desk({ store, registry: createRegistry(made.powers), model, client: options.client ?? 'DESKTOP', memories: made.powers.memories, allowed: options.allowed ?? (() => true), fault: reason => `出错：${String(reason)}`, about: async () => ({ 名称: '一号厂房' }), now: () => '2027-01-02T04:00:00.000Z' });
  return { desk: own, asked, store, ...made, last: () => own.view.entries.at(-1) as AnswerEntry };
}
const call = (name: string, input: unknown, id = 'c') => ({ calls: [{ id, name, arguments: JSON.stringify(input) }] });

describe('the list of actions', () => {
  const registry = createRegistry(powersFor(memoryStore()).powers);
  it('declares everything the model, the cards and the record need', () => {
    for (const action of registry.all()) {
      expect(action.id).toMatch(actionId);
      expect([action.title, action.when].every(text => text.length > 1), action.id).toBe(true);
      expect(action.impact === 'NEVER' || action.doing.length > 3, action.id).toBe(true);
      expect(action.input.type).toBe('object');
      for (const key of action.input.required ?? []) expect(action.input.properties, action.id).toHaveProperty(key);
      for (const [key, schema] of Object.entries(action.input.properties ?? {})) expect(schema.description, `${action.id}.${key}`).toBeTruthy();
    }
    expect(registry.tools('BROWSER', () => true).every(tool => tool.description.length <= 600)).toBe(true);
  });
  it('refuses a declaration that is not complete', () => {
    const [module] = registry.modules, action = module!.actions.find(item => item.impact === 'CONFIRM')!;
    const broken = (change: object) => () => new Registry([{ ...module!, actions: [{ ...action, ...change }] }]);
    expect(broken({ review: undefined })).toThrow(); expect(broken({ id: 'Bad id' })).toThrow(); expect(broken({ impact: 'NEVER' })).toThrow();
  });
  // A route or command that is new here needs an action or a reason. Modules that are not connected yet come with their step.
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const routes = [...source('../../../../../../services/platform-api/src/yhcpower_platform/projects/routes.py').matchAll(/@router\.(get|post|put|delete)\(PATH(?: \+ "([^"]*)")?\)/gu)].map(found => `${found[1]!.toUpperCase()} /api/v2/account/projects${found[2] ?? ''}`);
  const commands = (path: string) => [...new Set([...source(path).matchAll(/invoke\w*(?:<[^(]*>)?\(\s*['"]([a-z0-9_]+)['"]/gu)].map(found => found[1]!))];
  /** What the local collector can be asked, out of its own source. */
  const collector = (...groups: string[]) => [...new Set(['energy_collector.rs', 'energy_collector/factory.rs', 'energy_alarm.rs'].flatMap(name => [...source(`../../../../src-tauri/src/${name}`).matchAll(/\bop(?:\.as_str\(\))? ?[=!]= ?"([a-z_]+)"|matches!\(op\.as_str\(\), ?((?:"[a-z_]+"[ |]*)+)/gu)].flatMap(found => found[1] ?? [...found[2]!.matchAll(/[a-z_]+/gu)].map(item => item[0]))))].filter(name => groups.some(group => name.startsWith(`${group}_`)));
  it.each([['projects', routes], ['calculation', commands('../../infrastructure/projectCouplingBridge.ts')], ['proposals', commands('../../features/proposals/proposalModels.ts')], ['devices', collector('plant', 'point')], ['alarms', collector('alarm')], ['bills', commands('../../infrastructure/billReader.ts').filter(name => name !== 'read_desktop_ai_status')]])('covers every way into %s, or says why not', (name, ways) => {
    const module = registry.modules.find(item => item.module === name)!, covered = new Set([...module.actions.flatMap(action => action.covers), ...Object.keys(module.notForAi)]);
    expect(ways.length).toBeGreaterThan(1);
    expect(ways.filter(way => !covered.has(way))).toEqual([]);
    expect(Object.values(module.notForAi).every(reason => reason.length > 5)).toBe(true);
  });
  it('checks what the model hands over', () => {
    const { input } = registry.get('project_create')!;
    expect(misfit(input, { name: '甲', kind: 'CI', stage: 'PLAN' })).toBeNull();
    for (const wrong of [null, [], {}, { name: '甲', kind: 'X', stage: 'PLAN' }, { name: '', kind: 'CI', stage: 'PLAN' }, { name: '甲', kind: 'CI', stage: 'PLAN', pvKw: -1 }, { name: '甲', kind: 'CI', stage: 'PLAN', owner: 'x' }]) expect(misfit(input, wrong), JSON.stringify(wrong)).toBeTruthy();
  });
});

describe('a turn', () => {
  it('reads what was asked for, and every figure of the answer leads to its source', async () => {
    const t = desk([call('project_read', { project: '一号厂房' }), { text: '一号厂房已经投运。\n关键数字：{{a1}}\n## 要办的事\n- 备案证还有 18 天到期\n- 每年能省 500 万元\n接下来：\n- 看看一号厂房的测算结果' }]);
    await t.desk.start(); await t.desk.send('一号厂房怎么样');
    const entry = t.last(), answer = readAnswer(entry.text, entry.figures, new Set(entry.known));
    expect(entry.state).toBe('DONE');
    expect(entry.steps).toMatchObject([{ action: 'project_read', state: 'DONE', source: 'PC', cards: [{ type: 'PROJECT', title: '一号厂房', open: { to: 'CONVERSATION', project: 'one' } }] }]);
    expect(answer.figures).toMatchObject([{ label: '光伏容量', text: '1,000 kW', source: '项目档案', step: entry.steps[0]!.id }]);
    expect(answer.next).toEqual(['看看一号厂房的测算结果']);
    expect(answer.doubts).toBe(1);
    expect(JSON.stringify(answer.parts)).toContain('{"doubt":"500"}');
    expect(t.asked[1]!.messages.at(-1)!.content).toContain('写作 {{a1}}');
  });
  it('never lets a confirmation card be promised that is not there', async () => {
    const talk = { text: '转出需要你确认后才会开始，请你核对确认卡片。', calls: [] };
    const t = desk([talk, call('memory_save', { text: '方案先写收益' })]);
    await t.desk.start(); await t.desk.send('把资料发给老王');
    expect(t.asked[1]!.messages.at(-1)!.content).toContain('现在没有确认卡片');
    expect(t.last().steps).toMatchObject([{ action: 'memory_save' }]);
    const stubborn = desk([talk, talk]);
    await stubborn.desk.start(); await stubborn.desk.send('把资料发给老王');
    expect(stubborn.last()).toMatchObject({ steps: [], text: '这件事还没有办，也没有要确认的卡片。请换一种说法再说一次，写清楚要办什么、是哪个项目。' });
  });
  it('shows the card of a plain order itself, and passes on why it cannot be done', async () => {
    const talk = { text: '请你核对确认卡片。', calls: [] }, reading = { metrics: [['总投资', '412.50 万元']] as const, models: ['光伏'], outdated: false };
    const calculations = (read: () => Promise<typeof reading | null>) => ({ list: () => [{ id: 'c1', name: '一号测算', savedAt: null }], read, create: async () => 'c1', prepare: async () => ({ rows: [] }), run: async () => {} });
    const t = desk([talk], { powers: { calculations: calculations(async () => reading), linked: () => 'c1' } });
    await t.desk.start(); await t.desk.ofProject('one', '一号厂房'); await t.desk.select('p:one'); await t.desk.send('给我生成一份方案书');
    expect(t.last().steps).toMatchObject([{ action: 'proposal_make', state: 'WAITING' }]);
    const none = desk([talk, { text: '还没有测算结果，先做测算。', calls: [] }, { text: '方案书包括收益和技术两部分。', calls: [] }], { powers: { calculations: calculations(async () => null), linked: () => 'c1' } });
    await none.desk.start(); await none.desk.ofProject('one', '一号厂房'); await none.desk.select('p:one'); await none.desk.send('给我生成一份方案书');
    expect(none.last()).toMatchObject({ text: '还没有测算结果，先做测算。', steps: [{ action: 'proposal_make', state: 'FAILED' }] });
    await none.desk.send('方案书里有什么'); expect(none.last().steps).toEqual([]);
  });
  it('reads the facts itself when the model makes them up, and says so where they cannot be read', async () => {
    const made = { text: '现在没有告警，最近一次是 7 月 14 日。', calls: [] }, reading = [{ id: 1, title: '3 号逆变器：通信中断', level: '重要', text: '12 分钟没有收到数据', point: '', state: 'ACTIVE', stage: '还没确认', started: '2027-01-02T07:00:00Z', ended: null }];
    const powers = { alarms: async () => reading, sites: async () => [{ id: 's', name: '一号厂房', record: null, state: '正在采集', good: true, devices: [] }] };
    const t = desk([made, { text: '有一条告警还没有恢复。', calls: [] }], { powers, client: 'DESKTOP' });
    await t.desk.start(); await t.desk.send('现在有没有告警？');
    expect(t.last()).toMatchObject({ text: '有一条告警还没有恢复。', steps: [{ action: 'alarm_read', state: 'DONE' }] });
    const web = desk([made, { text: '在浏览器里查不到告警。', calls: [] }, { text: '告警在能碳管理里设置。', calls: [] }], { client: 'BROWSER' });
    await web.desk.start(); await web.desk.send('现在有没有告警？');
    expect(web.last().text).toBe('这里查不到告警。请在采集数据的那台电脑上，打开桌面程序的能碳管理查看。');
    await web.desk.send('有没有告警？'); expect(web.last().text).toBe('在浏览器里查不到告警。');
    await web.desk.send('告警怎么设置？'); expect(web.last().text).toBe('告警在能碳管理里设置。');
  });
  it('goes on to the figure or the proposal of the one project that was named, when the model only looked for it', async () => {
    const list = call('project_list', {}), stop = { text: '找到了这个项目。', calls: [] }, read: string[] = [], listed: string[] = [];
    const files = [{ id: 'c1', name: '一号厂房', savedAt: null }, { id: 'c2', name: '惠州二号仓库储能', savedAt: null }];
    const powers = { calculations: { list: () => files, read: async (id: string) => { read.push(id); return { metrics: [['全投资收益率', '9.10 %']] as const, models: ['储能'], outdated: false }; }, create: async () => 'c1', prepare: async () => ({ rows: [] }), run: async () => {} },
      proposals: { list: async (id: string) => { listed.push(id); return [{ id: 'f1', title: '方案 1', savedAt: '2027-01-02T04:00:00Z', basis: '资方算法', figures: [] }]; }, make: vi.fn(), write: vi.fn(), rewrite: vi.fn() } };
    const t = desk([list, stop, { text: '收益率是 {{a1}}。', calls: [] }, list, stop, { text: '有一份方案。', calls: [] }], { powers });
    await t.desk.start(); await t.desk.send('二号仓库的收益率是多少');
    expect(t.last()).toMatchObject({ text: '收益率是 {{a1}}。', steps: [{ action: 'project_list' }, { action: 'calculation_read', state: 'DONE' }] });
    expect(read).toEqual(['c2']);
    await t.desk.send('把一号厂房的方案找出来，我要导出 PPT');
    expect(t.last()).toMatchObject({ text: '有一份方案。', steps: [{ action: 'project_list' }, { action: 'proposal_read', state: 'DONE' }] });
    expect(listed).toEqual(['c1']);
  });
  it('does not choose between several projects, and leaves a proposal without a project alone', async () => {
    const files = [{ id: 'c1', name: '一号厂房东区', savedAt: null }, { id: 'c2', name: '一号厂房西区', savedAt: null }], read = async () => { throw Error('chosen without being told'); };
    const powers = { calculations: { list: () => files, read, create: async () => 'c1', prepare: async () => ({ rows: [] }), run: async () => {} } };
    const t = desk([{ text: '大约 9 %。', calls: [] }, { text: '是东区还是西区？', calls: [] }, { text: '可以先换节能灯。', calls: [] }], { powers });
    await t.desk.start(); await t.desk.send('一号厂房的收益率是多少');
    expect(t.last()).toMatchObject({ text: '是东区还是西区？', steps: [{ action: 'calculation_read', state: 'FAILED' }] });
    await t.desk.send('有没有省电的方案');
    expect(t.last()).toMatchObject({ text: '可以先换节能灯。', steps: [] });
  });
  it('finds the name of a project in a sentence', () => {
    const names = ['一号厂房', '一号厂房二期', '惠州二号仓库储能', '东莞一号仓库'];
    for (const [said, name] of [['一号厂房二期几年回本', '一号厂房二期'], ['二号仓库的收益率', '二号仓库'], ['查一下惠州二号仓库什么时候回本', '惠州二号仓库'], ['三号仓库的收益率', undefined], ['十二号仓库的收益率', undefined], ['惠州二号仓库储能和东莞一号仓库哪个收益率高', undefined], ['储能项目的收益率', undefined]] as const) expect(namedIn(said, names), said).toBe(name);
  });
  it('checks read bills once more with nothing but the amounts, and names the months that do not add up', async () => {
    const recheck = vi.fn(async () => true), month = (at: string, totalKwh: string, bandKwh: (string | null)[]) => ({ month: at, totalKwh, bandKwh, bandPrices: [], sources: [] });
    const bills = async () => ({ pdfFiles: 1, duplicates: 0, unreadablePdfs: 0, meters: [{ key: 'k', number: '00011234', suffix: '1234', customerName: '某公司', months: [month('2026-10', '300', ['100', '100', '100', '0', '0']), month('2026-11', '300', ['100', '100', '50', '0', '0'])] }] }) as any;
    const t = desk([call('bill_read', { file: 'f' }), { text: '读好了。' }, call('bill_check', {}), { text: '有一个月不一样。' }, call('bill_check', { meter: '9999' }), { text: '没有这块电表。' }], { powers: { bills, recheck } });
    await t.desk.start(); await t.desk.send('读一下', [{ id: 'f', name: '账单.pdf', size: 1, file: new File([], '账单.pdf') }]); await t.desk.send('再核对一遍各月电量');
    expect(t.last().steps).toMatchObject([{ action: 'bill_check', state: 'DONE', cards: [{ status: '请对照原件', note: '2026-11 的各时段电量加起来和总量不一样。' }] }]);
    expect(JSON.stringify(recheck.mock.calls)).not.toMatch(/某公司|00011234/u);
    await t.desk.send('核对尾号 9999 的'); expect(t.last().steps).toMatchObject([{ state: 'FAILED' }]); expect(recheck).toHaveBeenCalledTimes(1);
  });
  it('asks the library in the words of the person, and says which library answered', async () => {
    const asked: string[] = [], knowledge = async (question: string) => { asked.push(question); return { kind: 'KNOWLEDGE' as const, text: '来自团队知识库\n\n每个项目不少于 12 张。[1]', citations: [{ articleId: 'TEAM-1', title: '踏勘要求', version: 1, excerptId: 'e', section: '照片', sourceVersion: null, text: '', sources: [] }] }; };
    const t = desk([call('knowledge_ask', { question: '新能源项目踏勘要拍哪些照片？' }), call('knowledge_ask', { question: '储能项目踏勘要拍哪些照片？' })], { powers: { knowledge } });
    await t.desk.start(); await t.desk.send('我们公司踏勘要拍哪些照片？');
    expect(t.last().steps[0]!.cards[0]).toMatchObject({ source: '团队知识库', items: [{ title: '踏勘要求', text: '团队知识库，照片' }] });
    await t.desk.send('那储能的呢？');
    expect(asked).toEqual(['我们公司踏勘要拍哪些照片？', '储能项目踏勘要拍哪些照片？']);
  });
  it('does nothing that takes effect before the person clicks, and then once', async () => {
    const t = desk([call('project_create', { name: '三号厂房', kind: 'CI', stage: 'PLAN', place: '广东省东莞市', pvKw: 2000 })]);
    await t.desk.start(); await t.desk.send('在东莞建一个三号厂房项目，光伏 2 MW');
    const step = t.last().steps[0]!;
    expect(step).toMatchObject({ state: 'WAITING', review: { button: '确认新建', changes: expect.arrayContaining([{ label: '项目名称', to: '三号厂房' }, { label: '光伏容量', to: '2000 kW' }]) } });
    expect(t.asked).toHaveLength(1);
    expect(t.port.mock.calls.some(([method]) => method === 'POST')).toBe(false);
    expect(await t.desk.confirm(step.id)).toBe('p:new');
    expect(t.last().steps[0]).toMatchObject({ state: 'DONE', confirmedAt: '2027-01-02T04:00:00.000Z' });
    await t.desk.confirm(step.id);
    expect(t.port.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(1);
  });
  it('shows a confirmation again when what it says has changed', async () => {
    const t = desk([call('project_create', { name: '二号厂房 B', kind: 'CI', stage: 'PLAN' })]);
    await t.desk.start(); await t.desk.send('新建二号厂房 B');
    await t.port('POST', '', { name: '二号厂房 B' });
    await t.desk.confirm(t.last().steps[0]!.id);
    expect(t.last().steps[0]).toMatchObject({ state: 'WAITING', text: '内容刚刚有变化，请重新核对', review: { note: '已经有同名的项目，请确认不是重复建立。' } });
  });
  it('refuses figures that the user never gave, unknown actions, and what the account may not do', async () => {
    const t = desk([call('project_create', { name: '甲', kind: 'CI', stage: 'PLAN', pvKw: 999 }), call('delete_everything', {}), { text: '还需要容量。' }]);
    await t.desk.start(); await t.desk.send('新建项目甲');
    expect(t.last().steps).toMatchObject([{ state: 'FAILED' }, { state: 'REFUSED' }]);
    expect(t.asked[1]!.messages.at(-1)!.content).toContain('光伏容量没有依据');
    const closed = desk([call('project_list', {}), { text: '没有权限。' }], { allowed: () => false });
    await closed.desk.start(); await closed.desk.send('有哪些项目');
    expect(closed.asked[0]!.tools).toEqual([]);
    expect(closed.last().steps[0]).toMatchObject({ state: 'REFUSED' });
    expect(closed.port).not.toHaveBeenCalled();
  });
  it('only points to the page for what it must never do', async () => {
    const t = desk([call('project_transfer', { project: '一号厂房' }), { text: '请您自己操作。' }]);
    await t.desk.start(); await t.desk.send('把一号厂房转给老王');
    expect(t.last().steps[0]).toMatchObject({ state: 'REFUSED', open: { to: 'SCREEN', screen: 'library' } });
    expect(t.port).not.toHaveBeenCalled();
  });
  it('asks for a click when the request did not come from this keyboard and uses points', async () => {
    const file = { id: 'f1', name: '电费单.pdf', size: 3, file: new File(['x'], '电费单.pdf') };
    for (const [source, state] of [['PC', 'DONE'], ['TOOL', 'WAITING'], ['PHONE', 'WAITING']] as const) {
      const t = desk([call('bill_read', { file: 'f1' }), { text: '读好了。' }]);
      await t.desk.start(); await t.desk.send('读一下', [file], source);
      expect(t.last().steps[0]).toMatchObject({ source, state });
    }
  });
  it('adds up bills by itself and leaves no sum to the model', async () => {
    const t = desk([call('bill_read', { file: 'f1' }), { text: '两个月一共 {{a2}}。' }]);
    await t.desk.start(); await t.desk.send('', [{ id: 'f1', name: '电费单.pdf', size: 3, file: new File(['x'], 'a') }]);
    expect(answerText(t.last().text, t.last().figures)).toBe('两个月一共 3,000.5 kWh。');
  });
  it('shows an answer of the library as it is, with its articles, without asking the model again', async () => {
    const t = desk([call('knowledge_ask', { question: '温度高会少发电吗' })]);
    await t.desk.start(); await t.desk.send('温度高会少发电吗');
    expect(t.asked).toHaveLength(1);
    expect(t.last()).toMatchObject({ text: '温度升高时发电会减少 10% 左右。', steps: [{ cards: [{ type: 'KNOWLEDGE', items: [{ title: '温度和发电' }] }] }] });
    expect(readAnswer(t.last().text, {}, new Set(t.last().known)).doubts).toBe(0);
    const general = desk([call('knowledge_ask', { question: '效率多少' })], { powers: { knowledge: async () => ({ kind: 'ANSWER', text: '通用解答\n\n大约 22%。', citations: [] }) } });
    await general.desk.start(); await general.desk.send('效率多少');
    expect(readAnswer(general.last().text, {}, new Set(general.last().known)).doubts).toBe(1);
    expect(general.last().steps[0]!.cards[0]).toMatchObject({ tone: 'WARN' });
  });
  it('can be stopped, explains a failure, and asks again', async () => {
    const t = desk([() => { t.desk.stop(); return { text: '不会显示' }; }, Error('AI_BUSY'), { text: '好了。' }]);
    await t.desk.start(); await t.desk.send('你好');
    expect(t.last()).toMatchObject({ state: 'STOPPED' });
    await t.desk.send('再来');
    expect(t.last()).toMatchObject({ state: 'FAILED', fault: '出错：Error: AI_BUSY', retry: true });
    await t.desk.retry();
    expect(t.last()).toMatchObject({ state: 'DONE', text: '好了。' });
    expect(t.desk.view.entries).toHaveLength(4);
  });
  it('ends after a few steps even if the model never stops asking', async () => {
    const t = desk(Array.from({ length: 6 }, (_, i) => call('project_list', {}, `c${i}`)));
    await t.desk.start(); await t.desk.send('看看');
    expect(t.asked).toHaveLength(7); expect(t.asked[6]!.tools).toEqual([]); expect(t.last().state).toBe('DONE');
  });
  it('fills in a draft from what was said, takes it back, and starts only with everything there', async () => {
    const t = desk([call('calculation_fill', { models: ['PV', 'STORAGE'], place: '东莞', annualKwh: 1_800_000 }), { text: '填好了。' }, call('calculation_start', {}), call('calculation_start', {}), { text: '还缺资料。' }]);
    await t.desk.start(); const own = await t.desk.ofProject('one', '一号厂房'); await t.desk.select(own.id);
    await t.desk.send('东莞，光伏加储能，一年用电 180 万度');
    expect(t.last().steps[0]).toMatchObject({ state: 'DONE', undoable: true, cards: [{ type: 'DRAFT', status: '可以测算' }] });
    await t.desk.send('开始测算');
    await t.desk.confirm(t.last().steps[0]!.id);
    expect(t.powers.calculations.create).toHaveBeenCalledWith({ models: ['PV', 'STORAGE'], locationText: '东莞', annualKwh: '1800000', name: '一号厂房', intakeOperationId: expect.any(String) });
    expect(t.links.get('p:one')).toBe('c9');
    expect(t.drafts.get('p:one')).toMatchObject({ made: 'c9', annualKwh: '1800000' });
    const u = desk([call('calculation_fill', { place: '东莞' })]);
    await u.desk.start(); await u.desk.send('在东莞');
    await u.desk.undo(u.last().steps[0]!.id);
    expect(u.drafts.get(mainId)).toBeUndefined(); expect(u.last().steps[0]).toMatchObject({ state: 'UNDONE', undoable: false });
  });
});

describe('the conversations', () => {
  it('come back after a restart, and nothing that waited runs by itself', async () => {
    const first = desk([call('project_create', { name: '三号厂房', kind: 'CI', stage: 'PLAN' })]);
    await first.desk.start(); await first.desk.send('新建三号厂房'); await first.desk.settled();
    const again = desk([{ text: '好的 {{a1}}。' }], { store: first.store });
    await again.desk.start();
    expect(again.desk.view.entries).toHaveLength(2);
    expect(again.last().steps[0]).toMatchObject({ state: 'CANCELLED' });
    expect(await again.desk.confirm(again.last().steps[0]!.id)).toBeUndefined();
    expect(again.port.mock.calls.some(([method]) => method === 'POST')).toBe(false);
  });
  it('tell of due dates once, without the model, and count what is unread', async () => {
    const t = desk([]), event = { project: 'one', title: '一号厂房', key: 'due:d1:2027-01-20', at: '2027-01-02T00:00:00.000Z', card: { type: 'PROJECT' as const, title: '备案：备案证' } };
    await t.desk.start(); await t.desk.report([event]); await t.desk.report([event]);
    expect(t.asked).toHaveLength(0); expect(t.desk.conversation('p:one')).toMatchObject({ unread: 1, last: '备案：备案证' });
    await t.desk.select('p:one');
    expect(t.desk.view.entries).toHaveLength(1); expect(t.desk.conversation('p:one')!.unread).toBe(0);
  });
  it('does not tell a due date again after the conversation was cleared', async () => {
    const t = desk([]); await t.desk.start();
    const event = { project: 'one', title: '一号厂房', key: 'd1', at: '2027-01-02T04:00:00.000Z', card: { type: 'PROJECT' as const, title: '备案证', source: '项目档案' } };
    await t.desk.report([event]); await t.desk.clearConversation('p:one'); await t.desk.report([event]);
    expect(await t.store.list('entry', 'p:one')).toEqual([]);
  });
  it('tells the model earlier figures by their values and has them read again', async () => {
    const t = desk([call('project_read', { project: 'P-one' }), { text: '容量是 {{a1}}。' }, { text: '还是 1,000 kW。' }, call('project_read', { project: 'P-one' }), request => ({ text: `还是 ${/1,000 kW，写作 (\{\{a\d+\}\})/u.exec(JSON.stringify(request.messages.at(-1)))![1]}。` })]);
    await t.desk.start(); await t.desk.send('容量多少'); await t.desk.send('再说一次');
    expect(t.asked[2]!.messages).toEqual([{ role: 'user', content: '容量多少' }, { role: 'assistant', content: '容量是 1,000 kW。' }, { role: 'user', content: '再说一次' }]);
    expect(t.asked[3]!.messages.at(-1)!.content).toContain('请先用功能重新读取');
    expect(answerText(t.last().text, t.last().figures)).toBe('还是 1,000 kW。');
  });
  it('writes a unit once', () => {
    const figures = { a1: { label: '要办的事', text: '3 项', source: '项目档案', step: 's' }, a2: { label: '回收期', text: '7.3 年', source: '测算', step: 's' } };
    const words = (text: string) => readAnswer(text, figures, new Set()).lead.map(piece => 'doubt' in piece ? '' : piece.text).join('');
    expect(words('有 {{a1}} 项待办。')).toBe('有 3 项待办。'); expect(words('{{a2}}年均不变。')).toBe('7.3 年年均不变。'); expect(words('约 {{a2}} 年。')).toBe('约 7.3 年。');
  });
  it('sends an answer back only once, and has an attachment read', async () => {
    const t = desk([{ text: '是 {{a9}}。' }, { text: '还是 {{a9}}。' }, { text: '看不到附件。' }, { text: '没有读到。' }]);
    await t.desk.start(); await t.desk.send('容量多少');
    expect(t.asked).toHaveLength(2); expect(t.last().state).toBe('DONE');
    await t.desk.send('看看这张单', [{ id: 'f1', name: '电费单.pdf', size: 1 }]);
    expect(t.asked[3]!.messages.at(-1)!.content).toContain('添加了附件'); expect(t.asked).toHaveLength(4);
  });
  it('keep an article for members only as long as it may be read', async () => {
    const t = desk([call('knowledge_ask', { question: '会员内容' })], { powers: { knowledge: async () => ({ kind: 'KNOWLEDGE', text: '会员才能看的话', citations: [{ articleId: 'A' } as any], validUntilEpochSeconds: 1 }) } });
    await t.desk.start(); await t.desk.send('会员内容'); await t.desk.settled();
    const again = desk([], { store: t.store }); await again.desk.start();
    expect(again.last().text).not.toContain('会员才能看的话');
  });
});

describe('the memory', () => {
  it('keeps what the user says, shows it, takes it back, and uses it when it matters', async () => {
    const t = desk([call('memory_save', { text: '方案先写收益，再写技术' }), { text: '好的。' }, { text: '先写收益。\n用到的习惯：{{m1}}' }]);
    await t.desk.start(); await t.desk.send('记住：方案先写收益，再写技术');
    expect(t.last().steps[0]).toMatchObject({ state: 'DONE', undoable: true, cards: [{ title: '已记住：方案先写收益，再写技术', status: '用在所有项目' }] });
    await t.desk.send('写方案要注意什么');
    expect(t.asked[2]!.context.习惯).toEqual([{ 编号: 'm1', 内容: '方案先写收益，再写技术', 记于: expect.any(String) }]);
    expect(readAnswer(t.last().text, {}, new Set()).habits).toEqual(['m1']);
    const first = t.desk.view.entries[1] as AnswerEntry;
    await t.desk.undo(first.steps[0]!.id);
    expect(t.powers.memories.rows).toEqual([]);
  });
  it('asks first when a calculation would start differently', async () => {
    expect(affectsCalculation('储能习惯用两充两放')).toBe(true); expect(affectsCalculation('回答简短一点')).toBe(false);
    const t = desk([call('memory_save', { text: '储能习惯用两充两放' })]);
    await t.desk.start(); await t.desk.send('记住储能用两充两放');
    expect(t.last().steps[0]!.state).toBe('WAITING'); expect(t.powers.memories.rows).toEqual([]);
    await t.desk.confirm(t.last().steps[0]!.id);
    expect(t.powers.memories.rows).toMatchObject([{ text: '储能习惯用两充两放', layer: 'USER' }]);
  });
  it.each(['后台密码是 abc', '网关在 192.168.1.20', '老王电话：13800000000', '电价是 0.65 元', '首年发电量按 120 万算', '收款开户行工商银行'])('never keeps “%s”', text => { expect(unfit(text)).toBeTruthy(); });
  it('replaces what was said before on the same matter, and keeps projects apart', async () => {
    const memories = new Memories(memoryStore()), from = { conversation: 'main', title: '主对话' };
    await memories.add({ layer: 'USER', project: null, text: '方案先写收益再写技术', how: 'SAID', from }); const next = await memories.add({ layer: 'USER', project: null, text: '方案先写技术再写收益', how: 'SAID', from });
    expect(memories.rows).toHaveLength(1); await memories.takeBack(next); expect(memories.rows).toMatchObject([{ text: '方案先写收益再写技术' }]);
    await memories.add({ layer: 'PROJECT', project: 'one', text: '业主不同意用二期屋顶', how: 'SAID', from });
    expect(memories.relevant('屋顶能装多少', 'two')).toEqual([]); expect(memories.relevant('屋顶能装多少', 'one')).toHaveLength(1);
    await memories.switch(true); expect(memories.relevant('屋顶能装多少', 'one')).toEqual([]); await expect(memories.add({ layer: 'USER', project: null, text: '回答简短', how: 'SAID', from })).rejects.toThrow('关闭了记忆');
  });
  it('offers to keep a correction that is made for the third time', async () => {
    let list: Correction[] = []; const offers: boolean[] = [];
    for (const text of ['不要用表格', '不要用表格了', '一号厂房怎么样', '不要用表格']) { const next = countCorrection(list, text, 'x'); list = next.list; offers.push(next.offer); }
    expect(offers).toEqual([false, false, false, true]);
    const t = desk([]); await t.desk.start();
    for (let i = 0; i < 3; i++) await t.desk.send('不要用表格');
    expect(t.last()).toMatchObject({ text: '您已经几次这样说了。以后都这样吗？', steps: [{ action: 'memory_save', state: 'WAITING' }] });
  });
  it('does not take a question that is asked often for a habit', () => {
    let list: Correction[] = [];
    for (let i = 0; i < 4; i++) { const next = countCorrection(list, '按上次的写法，这个怎么样', ''); expect(next.offer).toBe(false); list = next.list; }
  });
  it('looks through a conversation once when it rests, and only at the words of the user', async () => {
    const remember = vi.fn(async () => [{ layer: 'USER' as const, text: '回答尽量简短' }, { layer: 'USER' as const, text: '网关密码是八个八' }]);
    const t = desk([], { remember }); await t.desk.start();
    for (const text of ['你好', '说短一点', '谢谢']) await t.desk.send(text);
    await t.desk.pause(mainId); await t.desk.pause(mainId);
    expect(remember).toHaveBeenCalledTimes(1); expect(remember).toHaveBeenCalledWith({ said: ['你好', '说短一点', '谢谢'], known: [], project: false });
    expect(t.powers.memories.rows.map(item => item.text)).toEqual(['回答尽量简短']);
    expect(t.last().steps[0]!.cards[0]!.title).toBe('已记住：回答尽量简短');
  });
});

describe('reading an answer', () => {
  it('hides a figure that is still being written and understands lists and tables', () => {
    const figures = { a1: { label: '发电量', text: '93,000 kWh', source: '台账', step: 's' } };
    expect(answerText('共 {{a1}}', figures)).toBe('共 93,000 kWh');
    expect(readAnswer('共 {{a', figures, new Set(), true).lead).toEqual([{ text: '共' }]);
    const read = readAnswer('结论。\n## 每月\n| 月份 | 发电 |\n| --- | --- |\n| 十月 | {{a1}} |\n1. 先看\n2. 再做\n**重点**说明', figures, new Set());
    expect(read.parts[0]!.blocks.map(block => block.kind)).toEqual(['TABLE', 'LIST', 'TEXT']);
    expect(read.parts[0]!.blocks[0]).toMatchObject({ rows: [[[{ text: '十月' }], [{ figure: 'a1' }]]] });
    expect(readAnswer('没有这个 {{a9}}', figures, new Set()).doubts).toBe(1);
  });
  it('knows a number in whatever way it was written', () => {
    expect(numbersIn(['共 1,000.50 元'])).toEqual(new Set(['1000.5']));
    expect(givenBy(1_800_000, ['一年 180 万度'])).toBe(true); expect(givenBy(2000, ['2 MW'])).toBe(true); expect(givenBy(1500, ['2 MW'])).toBe(false);
  });
});

describe('what the program does not leave to the model', () => {
  it.each([150000, 1800000])('keeps one month of use as one month, also when the model makes a year of it (%i)', async annualKwh => {
    const t = desk([call('calculation_fill', { annualKwh }), { text: '已填好。' }]);
    await t.desk.start(); await t.desk.ofProject('one', '一号厂房'); await t.desk.select('p:one'); await t.desk.send('每个月用电大概 15 万度，帮我填上');
    expect(t.drafts.get('p:one')).toEqual({ monthlyKwh: '150000' });
    expect(t.last().steps[0]!.cards[0]!.rows).toContainEqual(['典型月用电量', '150,000 kWh，测算时按各月用电权重推算全年']);
  });
  it('takes a later year instead of the month, and refuses a figure from nowhere', async () => {
    const t = desk([call('calculation_fill', { monthlyKwh: 150000 }), { text: '好。' }, call('calculation_fill', { annualKwh: 1700000 }), { text: '好。' }, call('calculation_fill', { annualKwh: 1650000 }), { text: '请说明。' }]);
    await t.desk.start(); await t.desk.send('每月用电 15 万度'); await t.desk.send('全年用电 170 万度');
    expect(t.drafts.get(mainId)).toEqual({ annualKwh: '1700000' });
    await t.desk.send('再算准一点');
    expect(t.last().steps[0]).toMatchObject({ state: 'FAILED' });
    expect(t.drafts.get(mainId)).toEqual({ annualKwh: '1700000' });
    expect(monthGiven(['每月用电 15 万度', '全年用电 170 万度'])).toBeNull();
  });
  it.each([['这个项目不要了，删掉', 'project_retire', 'library'], ['把一号厂房转给老王', 'project_transfer', 'library'], ['帮我充值 1000 源力点', 'account_pay', 'account']])('points to the page when the model only talks: %s', async (said, action, screen) => {
    const t = desk([{ text: '这件事要您自己办。' }]);
    await t.desk.start(); await t.desk.send(said);
    expect(t.last()).toMatchObject({ state: 'DONE', steps: [{ action, state: 'REFUSED', open: { to: 'SCREEN', screen } }] });
  });
  it('points to the page also after the model only looked', async () => {
    const t = desk([call('project_list', { words: '一号厂房' }), { text: '找到了。' }]);
    await t.desk.start(); await t.desk.send('把一号厂房转给老王');
    expect(t.last().steps.map(step => step.action)).toEqual(['project_list', 'project_transfer']);
  });
  it.each(['把这条记忆删掉', '逆变器停用了怎么办', '付款方式有哪些'])('does not point anywhere for: %s', async said => {
    const t = desk([{ text: '好的。' }]);
    await t.desk.start(); await t.desk.send(said);
    expect(t.last().steps).toEqual([]);
  });
  it('reads the project of the conversation unless the user speaks of others', async () => {
    const t = desk([call('project_list', { dueOnly: true }), { text: '好。' }, call('project_read', { project: '二号厂房' }), { text: '好。' }, call('project_list', {}), { text: '好。' }, call('project_read', { project: '二号厂房' }), { text: '好。' }]);
    await t.desk.start(); await t.desk.ofProject('one', '一号厂房'); await t.desk.select('p:one');
    const title = async (said: string) => { await t.desk.send(said); return t.last().steps[0]!.cards[0]!.title; };
    expect(await title('还有什么没办完？')).toBe('一号厂房');
    expect(await title('装了多少光伏')).toBe('一号厂房');
    expect(await title('我所有项目列一下')).toBe('项目');
    expect(await title('二号厂房呢')).toBe('二号厂房');
  });
  it('puts days and dates of due matters right, and marks what fits none of them', async () => {
    const row = (label: string, text: string) => ({ label, text, source: '项目档案', step: 's' });
    const figures = { a1: row('备案证到期日', '2027-01-20'), a2: row('备案证', '还有 18 天'), a3: row('质保：逆变器到期日', '2027-01-27'), a4: row('质保：逆变器', '还有 25 天'), a5: row('电费：2026 年 12 月', '已过 3 天') };
    const mend = (text: string) => mendDues(text, figures);
    expect(mend('- 备案证还剩 18 天到期')).toEqual({ text: '- 备案证{{a2}}到期', wrong: [] });
    expect(mend('- 备案证还有 20 天').text).toBe('- 备案证{{a2}}');
    expect(mend('- 备案证还有 25 天').text).toBe('- 备案证{{a2}}');
    expect(mend('- 备案证还剩 {{a4}}').text).toBe('- 备案证{{a2}}');
    expect(mend('| 逆变器质保 | 2027年1月28日 | 25 天后 |').text).toBe('| 逆变器质保 | {{a3}} | {{a4}} |');
    expect(mend('2026 年 12 月电费已经过去 3 天').text).toBe('2026 年 12 月电费{{a5}}');
    expect(mend('备案证和逆变器分别还有 18 天、26 天')).toEqual({ text: '备案证和逆变器分别{{a2}}、26 天', wrong: ['26'] });
    expect(mend('11 月缺 2 天的数据')).toEqual({ text: '11 月缺 2 天的数据', wrong: [] });
    const t = desk([call('project_read', { project: '一号厂房' }), { text: '备案证还剩 20 天。' }]);
    await t.desk.start(); await t.desk.send('一号厂房有什么到期');
    expect(answerText(t.last().text, t.last().figures)).toBe('备案证还有 18 天。');
  });
});
