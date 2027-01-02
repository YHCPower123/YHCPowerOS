import type { ModelCode } from '../../couplingTypes';
import type { ProjectAiSeed } from '../../projectAi';
import type { Powers } from '../powers';
import { conversationOf } from '../desk';
import { givenBy, monthGiven, ofMonth, spokenOf } from '../given';
import { ActionFault, fact, type Action, type ActionModule, type Card, type Ground } from '../registry';
import { allRecords, oneRecord } from './projects';

const modelNames = { PV: '光伏', STORAGE: '储能', CHARGING: '充电桩', WIND: '风电', DIESEL: '柴油发电' } as const satisfies Record<ModelCode, string>;
const asked = { type: 'string', description: '项目名称或编号；在项目对话里说的是当前项目时不填', maxLength: 60 } as const;
type Inputs = { models?: ModelCode[]; place?: string; annualKwh?: number; monthlyKwh?: number; transformerKva?: number };
/** 元 as people say it: 万元 from ten thousand on. */
export const moneyText = (cny: string) => { const value = Number(cny), large = Math.abs(value) >= 10_000; return `${(large ? value / 10_000 : value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${large ? '万元' : '元'}`; };
const amount = (value: string) => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 4 });
const rowsOf = (seed: ProjectAiSeed): readonly (readonly [string, string])[] => [['做什么', seed.models?.map(model => modelNames[model]).join('、') || '还没有'], ['地点', seed.locationText || '还没有'],
  seed.monthlyKwh ? ['典型月用电量', `${amount(seed.monthlyKwh)} kWh，测算时按各月用电权重推算全年`] : ['年用电量', seed.annualKwh ? `${amount(seed.annualKwh)} kWh` : '还没有'], ['变压器', seed.transformerKva ? `${amount(seed.transformerKva)} kVA` : '没有填，测算时按用电量估算']];
/** What the model is told at the start of every question, so that it need not look first. */
export const draftState = (seed?: ProjectAiSeed) => { const missing = missingFor(seed ?? {}); return { 已填写: seed ? Object.fromEntries(rowsOf(seed)) : '还没有填写', 还缺: missing, 可以开始测算: !missing.length }; };
export const missingFor = (seed: ProjectAiSeed) => [...(seed.models?.length ? [] : ['要做光伏、储能还是一起做']), ...(seed.locationText ? [] : ['项目在哪个省、市']), ...(seed.annualKwh || seed.monthlyKwh ? [] : ['一年大概用多少电，或者一个典型月用多少电'])];
const draftCard = (seed: ProjectAiSeed): Card => { const missing = missingFor(seed); return { type: 'DRAFT', title: '测算资料（草稿）', status: missing.length ? `还缺 ${missing.length} 项` : '可以测算', tone: missing.length ? 'WARN' : 'GOOD', rows: rowsOf(seed),
  note: missing.length ? `还需要：${missing.join('、')}。` : '还没有开始测算。电价、天气和设备按您所在地区的正式资料取用。' }; };

/** The own calculation project that is meant: the linked one, or the only one of that name. */
export const calculationOf = (powers: Powers) => async (given: unknown, ground: Ground) => {
  const text = String(given ?? '').trim(), all = powers.calculations.list();
  if (!text || ground.project && !spokenOf(text, ground.said)) {
    const linked = powers.linked(ground.conversation), found = all.find(row => row.id === linked);
    if (found) return found;
    throw new ActionFault(ground.project ? '这个项目还没有关联测算项目。可以在对话上方选择关联，或者现在开始测算。' : '没有说明是哪个项目。');
  }
  const records = await allRecords(powers).catch(() => null), record = records?.projects.filter(row => row.name === text || row.code === text) ?? [];
  const linked = record.length === 1 ? powers.linked(conversationOf(record[0]!.id)) : undefined;
  const found = all.filter(row => row.id === linked), named = found.length ? found : all.filter(row => row.name === text), rows = named.length ? named : all.filter(row => row.name.includes(text));
  if (rows.length === 1) return rows[0]!;
  throw new ActionFault(rows.length ? `有 ${rows.length} 个测算项目名称里有“${text}”：${rows.slice(0, 5).map(row => row.name).join('、')}。请说明是哪一个。` : `没有找到“${text}”的测算项目。`);
};

export function calculationModule(powers: Powers): ActionModule {
  const which = calculationOf(powers);
  const read: Action<{ project?: string }> = {
    id: 'calculation_read', module: 'calculation', title: '读取测算结果', doing: '正在读取保存的测算结果', impact: 'READ', where: ['DESKTOP', 'BROWSER'], needs: 'project-workspace', cost: null, card: 'CALCULATION',
    when: '用户问投资、收益率、回收期、发电量等测算结果时用。只能读已经保存的结果', covers: ['open_project_coupling'],
    facts: { name: '测算结果', words: /回本|回收期|收益率|净现金流/u, not: /怎么|如何|怎样|什么是|什么意思|为什么|一般|通常|提高|影响|区别/u, elsewhere: '请用有项目测算权限的账户查看。' }, input: { type: 'object', properties: { project: asked } }, output: { type: 'object', properties: { 结果: { type: 'array' } } },
    async run({ project }, ground) {
      const file = await which(project, ground), reading = await powers.calculations.read(file.id), open = { to: 'CALCULATION', project: file.id } as const;
      if (!reading) return { data: { 测算项目: file.name, 结果: '还没有保存过测算结果' }, cards: [{ type: 'CALCULATION', title: file.name, status: '还没有结果', tone: 'WARN', note: '打开测算页面，核对资料后就可以测算。', open, openLabel: '打开测算' }] };
      const rows = reading.metrics.filter(([, value]) => /\d/u.test(value)), source = `${file.name}的测算结果`;
      const { years = [] } = reading, last = years.at(-1), turned = years.find((row, i) => Number(row.cny) >= 0 && years.slice(i).every(next => Number(next.cny) >= 0));
      const gathered: (readonly [string, string])[] = last ? [['累计净现金流转正', turned ? `第 ${turned.year} 年` : `${last.year} 年内没有转正`], [`第 ${last.year} 年末累计净现金流`, moneyText(last.cny)]] : [];
      return { data: { 测算项目: file.name, 包含: reading.models, 结果: [...rows, ...gathered].map(([label, value]) => fact(label, value, source)), ...(last ? { 各年累计净现金流: '卡片里已经画出每一年的数，不用再列' } : {}), ...(reading.outdated ? { 提醒: '资料后来改过，这是改之前的结果，需要重新测算' } : {}) },
        cards: [{ type: 'CALCULATION', title: file.name, status: reading.outdated ? '资料改过，需要重新测算' : '已保存', tone: reading.outdated ? 'WARN' : 'GOOD', figures: rows.slice(0, 4), rows: [...(reading.models.length ? [['包含', reading.models.join('、')] as const] : []), ...rows.slice(4), ...gathered], ...(last ? { years } : {}), source: '项目测算', open, openLabel: '打开测算' }] };
    },
  };
  const fill: Action<Inputs> = {
    id: 'calculation_fill', module: 'calculation', title: '填写测算资料', doing: '正在填写测算资料', impact: 'DRAFT', where: ['DESKTOP', 'BROWSER'], needs: 'project-workspace', cost: null, card: 'DRAFT',
    when: '用户说出或要改测算用的资料（做什么、地点、全年或每月用电量、变压器容量）时直接用，不用先查测算结果。只填用户说过的，没说的不填；先填草稿，还不会测算', covers: [],
    input: { type: 'object', properties: { models: { type: 'array', description: '做什么：PV 光伏，STORAGE 储能，CHARGING 充电桩，WIND 风电，DIESEL 柴油发电', minItems: 1, maxItems: 5, items: { type: 'string', enum: Object.keys(modelNames) } },
      place: { type: 'string', description: '地点，写到市', minLength: 2, maxLength: 80 }, annualKwh: { type: 'number', description: '全年用电量，单位 kWh（一万度是 10000）；用户只说了每月的，填 monthlyKwh，不要自己乘', minimum: 1, maximum: 1e12 },
      monthlyKwh: { type: 'number', description: '一个典型月的用电量，单位 kWh（一万度是 10000）；用户说的是每月用电时填，程序会按各月权重推算全年', minimum: 1, maximum: 1e11 }, transformerKva: { type: 'number', description: '变压器容量，单位 kVA', minimum: 1, maximum: 1e7 } } },
    output: { type: 'object', properties: { 还缺: { type: 'array' } } },
    async run(input, ground) {
      if (!Object.keys(input).length) throw new ActionFault('没有要填写的内容。');
      // One month is kept as one month: the calculation has its own rule for making a year of it.
      const month = monthGiven(ground.said), { annualKwh, ...others } = input;
      if (month && annualKwh !== undefined && ofMonth(annualKwh, month)) input = { ...others, monthlyKwh: Number(month) };
      for (const [key, label] of [['annualKwh', '年用电量'], ['monthlyKwh', '每月用电量'], ['transformerKva', '变压器容量']] as const) if (input[key] !== undefined && !givenBy(input[key], ground.said)) throw new ActionFault(`${label}没有依据，用户没有说过这个数。请向用户问清楚。`);
      const before = await powers.draft(ground.conversation), seed: ProjectAiSeed = { ...before, ...(input.models ? { models: [...new Set(input.models)] } : {}), ...(input.place ? { locationText: input.place.trim() } : {}),
        ...(input.annualKwh ? { annualKwh: String(input.annualKwh), } : input.monthlyKwh ? { monthlyKwh: String(input.monthlyKwh) } : {}), ...(input.transformerKva ? { transformerKva: String(input.transformerKva) } : {}) };
      if (input.annualKwh) delete seed.monthlyKwh; else if (input.monthlyKwh) delete seed.annualKwh;
      await powers.keepDraft(ground.conversation, seed);
      return { cards: [draftCard(seed)], data: { 已填写: Object.fromEntries(rowsOf(seed)), 还缺: missingFor(seed) }, before };
    },
    async undo(_input, outcome, ground) { await powers.keepDraft(ground.conversation, outcome.before as ProjectAiSeed | undefined); },
  };
  const ready = async (ground: Ground) => {
    const seed = await powers.draft(ground.conversation), missing = missingFor(seed ?? {});
    if (!seed || missing.length) throw new ActionFault(`资料还不够，还需要：${missing.join('、')}。请先问用户，再填写测算资料。`);
    return seed;
  };
  const start: Action<{ name?: string }> = {
    id: 'calculation_start', module: 'calculation', title: '开始测算', doing: '正在建立测算项目', impact: 'CONFIRM', where: ['DESKTOP', 'BROWSER'], needs: 'project-workspace', cost: null, card: 'CALCULATION',
    when: '用户要开始测算时直接用，缺什么资料程序会说明。测算在用户自己的电脑上进行', covers: ['create_local_project'], input: { type: 'object', properties: { name: { type: 'string', description: '测算项目的名称', minLength: 1, maxLength: 60 } } }, output: { type: 'object', properties: { 状态: { type: 'string' } } },
    async review(input, ground) {
      const seed = await ready(ground), linked = powers.calculations.list().find(row => row.id === powers.linked(ground.conversation));
      return { title: '开始测算', button: '确认并打开测算', changes: [{ label: '测算项目', ...(linked ? { from: linked.name } : {}), to: input.name?.trim() || powers.titleOf(ground.conversation) }, ...rowsOf(seed).map(([label, to]) => ({ label, to }))],
        note: linked ? '会新建一个测算项目并改为关联它，原来的测算项目保留不变。' : '会在您的电脑上新建一个测算项目。打开后核对推荐的容量，再开始计算。' };
    },
    async run(input, ground) {
      const seed = await ready(ground), name = input.name?.trim() || powers.titleOf(ground.conversation);
      const id = await powers.calculations.create({ ...seed, name });
      if (ground.project) await powers.link(ground.conversation, id);
      await powers.keepDraft(ground.conversation, undefined);
      return { data: { 状态: '测算项目已建立，等用户核对推荐容量' }, cards: [{ type: 'CALCULATION', title: name, status: '等您核对容量', rows: rowsOf(seed), open: { to: 'CALCULATION', project: id }, openLabel: '打开测算' }] };
    },
  };
  return { module: 'calculation', title: '项目测算', actions: [read, fill, start], notForAi: {
    save_project_coupling: '测算项目里的参数在测算页面修改，第 2 步再接入', remove_project_coupling: '删除项目要由用户自己操作', begin_project_coupling_run: '计算由测算页面在用户核对容量后开始',
    execute_project_coupling_input: '计算过程的内部步骤', keep_project_run_records: '计算过程的内部步骤', cancel_formal_calculation: '在测算页面停止' } };
}
