import type { ModelCode } from '../../couplingTypes';
import { Exact } from '../../economicDecimal';
import type { StorageDevice } from '../../storageAssessment';
import type { ProjectAiSeed } from '../../projectAi';
import { materialCapacity, materialRows, type Draft } from '../material';
import type { CalculationReading, Powers, Sizes } from '../powers';
import { conversationOf } from '../desk';
import { givenBy, monthGiven, namedIn, ofMonth, spokenOf } from '../given';
import { ActionFault, fact, type Action, type ActionModule, type Card, type Ground, type Standing } from '../registry';
import { allRecords, createRecord, type NewProject } from './projects';

const modelNames = { PV: '光伏', STORAGE: '储能', CHARGING: '充电桩', WIND: '风电', DIESEL: '柴油发电' } as const satisfies Record<ModelCode, string>;
const asked = { type: 'string', description: '项目名称或编号；在项目对话里说的是当前项目时不填', maxLength: 60 } as const;
type Inputs = { models?: ModelCode[]; place?: string; annualKwh?: number; monthlyKwh?: number; transformerKva?: number; storageUnit?: { powerKw: number; capacityKwh: number; quantity?: number }; dayShift?: boolean };
/** 元 as people say it: 万元 from ten thousand on. */
export const moneyText = (cny: string) => { const value = Number(cny), large = Math.abs(value) >= 10_000; return `${(large ? value / 10_000 : value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${large ? '万元' : '元'}`; };
const amount = (value: string) => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 4 });
const deviceTotal = (device: StorageDevice) => Exact.of(device.capacityKwh).mul(String(device.quantity)).text();
export const rowsOf = (seed: Draft): readonly (readonly [string, string])[] => [['做什么', seed.models?.map(model => modelNames[model]).join('、') || '还没有'], ['地点', seed.locationText || '还没有'],
  ...(seed.material ? materialRows(seed.material) : [seed.monthlyKwh ? ['典型月用电量', `${amount(seed.monthlyKwh)} kWh，测算时按各月用电权重推算全年`] as const : ['年用电量', seed.annualKwh ? `${amount(seed.annualKwh)} kWh` : '还没有'] as const]), ['变压器', seed.transformerKva ? `${amount(seed.transformerKva)} kVA` : seed.material && materialCapacity(seed.material) ? `没有填，电费单的受电容量是 ${amount(materialCapacity(seed.material)!)} kVA` : '没有填，测算时按用电量估算'],
  ...(seed.device ? [['储能设备', `单台 ${amount(seed.device.powerKw)} kW / ${amount(seed.device.capacityKwh)} kWh，${seed.device.quantity} 台，共 ${amount(deviceTotal(seed.device))} kWh`] as const] : []), ...(seed.dayShift ? [['生产班次', '白班'] as const] : [])];
/** What the model is told at the start of every question, so that it need not look first. */
export const draftState = (seed?: Draft) => { const missing = missingFor(seed ?? {}); return { 已填写: seed ? Object.fromEntries(rowsOf(seed)) : '还没有填写', 还缺: missing, 可以开始测算: !missing.length }; };
export const missingFor = (seed: Draft) => [...(seed.models?.length ? [] : ['要做光伏、储能还是一起做']), ...(seed.locationText ? [] : ['项目在哪个省、市']), ...(seed.annualKwh || seed.monthlyKwh || seed.material ? [] : ['一年大概用多少电，或者一个典型月用多少电'])];
export const draftCard = (seed: Draft): Card => { const missing = missingFor(seed); return { type: 'DRAFT', title: '测算资料（草稿）', status: missing.length ? `还缺 ${missing.length} 项` : '可以测算', tone: missing.length ? 'WARN' : 'GOOD', rows: rowsOf(seed),
  note: missing.length ? `还需要：${missing.join('、')}。` : '还没有开始测算。电价、天气和设备按您所在地区的正式资料取用。' }; };

/** The project that a sentence of the user names, for an action that the program calls itself. */
export const projectNamed = (powers: Powers) => async (said: string): Promise<{ project: string } | undefined> => {
  const records = await allRecords(powers).catch(() => null), project = namedIn(said, [...powers.calculations.list().map(row => row.name), ...records?.projects.map(row => row.name) ?? []]);
  return project ? { project } : undefined;
};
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
  // The record can have another name than its calculation.
  const near = rows.length ? [] : records?.projects.filter(row => row.name.includes(text)) ?? [], other = near.length === 1 ? all.find(row => row.id === powers.linked(conversationOf(near[0]!.id))) : undefined;
  if (other) return other;
  throw new ActionFault(rows.length ? `有 ${rows.length} 个测算项目名称里有“${text}”：${rows.slice(0, 5).map(row => row.name).join('、')}。请说明是哪一个。` : `没有找到“${text}”的测算项目。`);
};

export function calculationModule(powers: Powers): ActionModule {
  const which = calculationOf(powers), linked = (ground: Ground) => powers.calculations.list().find(row => row.id === powers.linked(ground.conversation));
  // Several steps of a flow look at the same result; for one look it is read once.
  const looks = new WeakMap<Ground, Promise<CalculationReading | null>>();
  const resultOf = async (ground: Ground) => { const file = linked(ground); if (!file) return null; const look = looks.get(ground) ?? powers.calculations.read(file.id); looks.set(ground, look); return look; };
  /** There is something newer than the linked calculation that was not calculated yet. */
  const pending = async (ground: Ground) => { const draft = await powers.draft(ground.conversation); return draft && !(draft.made && draft.made === linked(ground)?.id) ? draft : undefined; };
  const read: Action<{ project?: string }> = {
    id: 'calculation_read', module: 'calculation', title: '读取测算结果', doing: '正在读取保存的测算结果', impact: 'READ', where: ['DESKTOP', 'BROWSER'], needs: 'project-workspace', cost: null, card: 'CALCULATION',
    when: '用户问投资、收益率、回收期、发电量等测算结果时用。只能读已经保存的结果', covers: ['open_project_coupling'],
    facts: { name: '测算结果', words: /回本|回收期|收益率|净现金流/u, not: /怎么|如何|怎样|什么是|什么意思|为什么|一般|通常|提高|影响|区别/u, elsewhere: '请用有项目测算权限的账户查看。' }, named: projectNamed(powers), input: { type: 'object', properties: { project: asked } }, output: { type: 'object', properties: { 结果: { type: 'array' } } },
    explained: true,
    async standing(ground) { const reading = await pending(ground) ? null : await resultOf(ground); return reading && !reading.outdated ? { state: 'READY', stamp: reading.version ?? 'saved' } : { state: 'SKIP' }; },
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
    when: '用户说出或要改测算用的资料（做什么、地点、全年或每月用电量、变压器容量，做储能时还有单台设备和白班生产）时直接用，不用先查测算结果。只填用户说过的，没说的不填；先填草稿，还不会测算', covers: [],
    input: { type: 'object', properties: { models: { type: 'array', description: '做什么：PV 光伏，STORAGE 储能，CHARGING 充电桩，WIND 风电，DIESEL 柴油发电', minItems: 1, maxItems: 5, items: { type: 'string', enum: Object.keys(modelNames) } },
      place: { type: 'string', description: '地点，写到市', minLength: 2, maxLength: 80 }, annualKwh: { type: 'number', description: '全年用电量，单位 kWh（一万度是 10000）；用户只说了每月的，填 monthlyKwh，不要自己乘', minimum: 1, maximum: 1e12 },
      monthlyKwh: { type: 'number', description: '一个典型月的用电量，单位 kWh（一万度是 10000）；用户说的是每月用电时填，程序会按各月权重推算全年', minimum: 1, maximum: 1e11 }, transformerKva: { type: 'number', description: '变压器容量，单位 kVA', minimum: 1, maximum: 1e7 },
      storageUnit: { type: 'object', description: '用户指定了储能设备时填，例如 125kW/261kWh 的柜子 4 台', required: ['powerKw', 'capacityKwh'], properties: { powerKw: { type: 'number', description: '单台功率，单位 kW', minimum: 1, maximum: 1e5 }, capacityKwh: { type: 'number', description: '单台电量，单位 kWh', minimum: 1, maximum: 1e6 }, quantity: { type: 'integer', description: '台数；用户没说就不填', minimum: 1, maximum: 9999 } } },
      dayShift: { type: 'boolean', description: '用户明确说只上白班时填 true' } } },
    output: { type: 'object', properties: { 还缺: { type: 'array' } } },
    async standing(ground): Promise<Standing> {
      const draft = await powers.draft(ground.conversation);
      if (!draft && linked(ground)) return { state: 'DONE' };
      const missing = missingFor(draft ?? {});
      return missing.length ? { state: 'ASK', missing, also: { action: 'bill_read', text: '有电费单的，也可以直接添加。' } } : { state: 'DONE' };
    },
    async run(input, ground) {
      if (!Object.keys(input).length) throw new ActionFault('没有要填写的内容。');
      // One month is kept as one month: the calculation has its own rule for making a year of it.
      const month = monthGiven(ground.said), { annualKwh, ...others } = input;
      if (month && annualKwh !== undefined && ofMonth(annualKwh, month)) input = { ...others, monthlyKwh: Number(month) };
      for (const [key, label] of [['annualKwh', '年用电量'], ['monthlyKwh', '每月用电量'], ['transformerKva', '变压器容量']] as const) if (input[key] !== undefined && !givenBy(input[key], ground.said)) throw new ActionFault(`${label}没有依据，用户没有说过这个数。请向用户问清楚。`);
      const before = await powers.draft(ground.conversation), models = input.models ?? before?.models, unit = input.storageUnit;
      if ((unit || input.dayShift) && !models?.includes('STORAGE')) throw new ActionFault('说的是储能的资料，但这次还没有说要做储能。请和 models 一起填写，用户没说要做储能就先问清楚。');
      if (unit) for (const [value, label] of [[unit.powerKw, '单台功率'], [unit.capacityKwh, '单台电量'], [unit.quantity, '台数']] as const) if (value !== undefined && value !== 1 && !givenBy(value, ground.said) && !(label === '台数' && ground.said.some(text => /[二两三四五六七八九十百]+\s*[台套个]/u.test(text)))) throw new ActionFault(`储能设备的${label}没有依据，用户没有说过这个数。请向用户问清楚。`);
      const seed: Draft = { ...before, ...(input.models ? { models: [...new Set(input.models)] } : {}), ...(input.place ? { locationText: input.place.trim() } : {}),
        ...(input.annualKwh ? { annualKwh: String(input.annualKwh), } : input.monthlyKwh ? { monthlyKwh: String(input.monthlyKwh) } : {}), ...(input.transformerKva ? { transformerKva: String(input.transformerKva) } : {}),
        ...(unit ? { device: { powerKw: String(unit.powerKw), capacityKwh: String(unit.capacityKwh), quantity: unit.quantity ?? 1 } } : {}), ...(input.dayShift ? { dayShift: true as const } : {}) };
      if (input.dayShift === false) delete seed.dayShift;
      if (!seed.models?.includes('STORAGE')) { delete seed.device; delete seed.dayShift; }
      // What the user says about the use takes the place of the bill, and a change after the start makes a new calculation.
      if (input.annualKwh) delete seed.monthlyKwh; else if (input.monthlyKwh) delete seed.annualKwh;
      if (input.annualKwh || input.monthlyKwh) { delete seed.material; delete seed.businessMonth; }
      // Until its inputs were written, the calculation that was made can still take the change.
      if (!seed.made || seed.filled) for (const key of ['made', 'filled', 'operation'] as const) delete seed[key];
      await powers.keepDraft(ground.conversation, seed);
      return { cards: [draftCard(seed)], data: { 已填写: Object.fromEntries(rowsOf(seed)), 还缺: missingFor(seed) }, before };
    },
    async undo(_input, outcome, ground) { await powers.keepDraft(ground.conversation, outcome.before as Draft | undefined); },
  };
  const ready = async (ground: Ground) => {
    const seed = await powers.draft(ground.conversation), missing = missingFor(seed ?? {});
    if (!seed || missing.length) throw new ActionFault(`资料还不够，还需要：${missing.join('、')}。请先问用户，再填写测算资料。`);
    return seed;
  };
  /** The record that is made together with a calculation that begins in the main conversation. */
  const recordFor = async (seed: Draft, name: string): Promise<{ record: NewProject; region: string }> => {
    const only = seed.models!.length === 1 ? seed.models![0]! : undefined, region = await powers.region(seed.locationText!);
    if (!region) throw new ActionFault(`没有认出地点“${seed.locationText}”。请写出省和市，例如广东省东莞市。`);
    return { region: region.name, record: { name, kind: only === 'STORAGE' ? 'STORAGE' : only === 'CHARGING' ? 'CHARGING' : only === 'WIND' ? 'WIND' : 'CI', stage: 'PLAN', place: seed.locationText! } };
  };
  const nameFor = async (given: string | undefined, seed: Draft, ground: Ground) => given?.trim() || (ground.project ? powers.titleOf(ground.conversation)
    : `${(await powers.region(seed.locationText!))?.name.replace(/^.*?(?:省|自治区)/u, '') || seed.locationText}${seed.models!.map(model => modelNames[model]).join('')}项目`);
  const start: Action<{ name?: string }> = {
    id: 'calculation_start', module: 'calculation', title: '建立测算', doing: '正在建立测算', impact: 'CONFIRM', where: ['DESKTOP', 'BROWSER'], needs: 'project-workspace', cost: null, card: 'CALCULATION',
    when: '用户要开始测算时直接用，缺什么资料程序会说明；在主对话里会把项目档案一起建好。测算在用户自己的电脑上进行', covers: ['create_local_project'], input: { type: 'object', properties: { name: { type: 'string', description: '用户说的项目名称；没说过不填', minLength: 1, maxLength: 60 } } }, output: { type: 'object', properties: { 状态: { type: 'string' } } },
    async standing(ground): Promise<Standing> { const draft = await pending(ground); return !draft ? linked(ground) ? { state: 'DONE' } : { state: 'SKIP' } : missingFor(draft).length ? { state: 'ASK', missing: missingFor(draft) } : { state: 'READY' }; },
    async review(input, ground) {
      const seed = await ready(ground), before = ground.project ? linked(ground) : undefined, name = await nameFor(input.name, seed, ground);
      // Without 项目档案 in the account there is only the calculation.
      const fresh = ground.project || !powers.records() ? null : await recordFor(seed, name), same = fresh && !seed.record ? (await allRecords(powers)).projects.some(row => row.name === name) : false;
      return { title: fresh ? '建立项目和测算' : '建立测算', button: '确认建立', changes: [{ label: fresh ? '项目名称' : '测算项目', ...(before ? { from: before.name } : {}), to: name }, ...(fresh ? [{ label: '地区', to: fresh.region }] : []), ...rowsOf(seed).map(([label, to]) => ({ label, to }))],
        note: [before ? '会新建一个测算项目并改为关联它，原来的测算项目保留不变。' : fresh ? '会建立一份项目档案（规划阶段，只有您自己能看到）和一个测算项目，后面在这个项目自己的对话里继续。' : '会在您的电脑上新建一个测算项目。', ...(same ? ['已经有同名的项目，请确认不是重复建立。'] : []), '建好以后先给出推荐容量，您确认了才开始计算。'].join('') };
    },
    async run(input, ground) {
      let seed: Draft = { ...await ready(ground) };
      const name = await nameFor(input.name, seed, ground), keep = (more: Partial<Draft>) => powers.keepDraft(ground.conversation, seed = { ...seed, ...more });
      // Every part that is made is noted at once: a second try goes on with it and makes nothing twice.
      if (!seed.operation) await keep({ operation: crypto.randomUUID() });
      let to = ground.conversation;
      if (!ground.project && powers.records()) {
        const record = seed.record ? (await allRecords(powers)).projects.find(row => row.id === seed.record) : undefined, made = record ?? await createRecord(powers, (await recordFor(seed, name)).record);
        if (!record) await keep({ record: made.id });
        to = await powers.opened(made);
      }
      ground.tell('正在建立测算项目');
      const { material: _material, made: _made, filled: _filled, operation, record: _record, device: _device, dayShift: _shift, ...plain } = seed, id = await powers.calculations.create({ ...plain, name, intakeOperationId: operation! });
      await powers.link(to, id);
      const { record: _done, ...rest } = seed;
      await powers.keepDraft(to, { ...rest, name, made: id });
      if (to !== ground.conversation) await powers.keepDraft(ground.conversation, undefined);
      return { data: { 状态: '测算项目已建立，等用户核对推荐容量' }, cards: [{ type: 'CALCULATION', title: name, status: '等您核对容量', rows: rowsOf(seed), open: { to: 'CALCULATION', project: id }, openLabel: '打开测算' }], ...(to !== ground.conversation ? { goTo: to } : {}) };
    },
  };
  const sizesOf = (input: { pvKw?: number; storageKwh?: number }): Sizes => ({ ...(input.pvKw ? { PV: String(input.pvKw) } : {}), ...(input.storageKwh ? { STORAGE: String(input.storageKwh) } : {}) });
  /** The size that the user gives now, else that of the units that the user named. */
  const sizesFor = (input: { pvKw?: number; storageKwh?: number }, draft: Draft | undefined, file: { id: string }): Sizes => ({ ...(draft?.device && draft.made === file.id ? { STORAGE: deviceTotal(draft.device) } : {}), ...sizesOf(input) });
  const calculate: Action<{ pvKw?: number; storageKwh?: number }> = {
    id: 'calculation_run', module: 'calculation', title: '核对容量并测算', doing: '正在测算', preparing: '正在读取电价、天气和设备，算出推荐容量', impact: 'CONFIRM', where: ['DESKTOP', 'BROWSER'], needs: 'project-workspace', cost: null, card: 'CALCULATION',
    when: '测算项目已经建立，用户要开始计算、重新测算，或换一个光伏、储能容量再算时用。容量只填用户说过的，没说就不填，程序会给出推荐容量', covers: ['begin_project_coupling_run', 'save_project_coupling'],
    input: { type: 'object', properties: { pvKw: { type: 'number', description: '用户说的光伏容量，单位 kW（1 MW 是 1000）', minimum: 0.01, maximum: 9999999 }, storageKwh: { type: 'number', description: '用户说的储能容量，单位 kWh（1 MWh 是 1000）', minimum: 0.01, maximum: 9999999 } } }, output: { type: 'object', properties: { 结果: { type: 'array' } } },
    async standing(ground): Promise<Standing> { if (await pending(ground) || !linked(ground)) return { state: 'SKIP' }; const reading = await resultOf(ground); return reading && !reading.outdated ? { state: 'DONE' } : { state: 'READY' }; },
    async review(input, ground) {
      for (const [key, label] of [['pvKw', '光伏容量'], ['storageKwh', '储能容量']] as const) if (input[key] !== undefined && !givenBy(input[key], ground.said)) throw new ActionFault(`${label}没有依据，用户没有说过这个数。请不要填写，或者向用户问清楚。`);
      const file = await which(undefined, ground), draft = await powers.draft(ground.conversation), own = draft?.made === file.id ? draft : undefined;
      const sizing = await powers.calculations.prepare(file.id, own && !own.filled ? own : null, sizesFor(input, draft, file), ground.tell, ground.signal);
      if (own && !own.filled) await powers.keepDraft(ground.conversation, { ...own, filled: true });
      // It has its name only now that it is filled in.
      return { title: '核对容量并测算', button: '确认测算', changes: [{ label: '测算项目', to: (await which(undefined, ground)).name }, ...sizing.rows.map(([label, to]) => ({ label, to }))],
        note: [...(sizing.note ? [sizing.note] : []), '计算在您的电脑上进行，通常要几分钟。想换容量，直接告诉我数值。', ...(ground.flow?.includes('calculation_read') ? ['算完后 AI 会用文字解释结果，按一次 AI 回答计算源力点。'] : [])].join('') };
    },
    async run(input, ground) {
      const file = await which(undefined, ground), draft = await powers.draft(ground.conversation);
      await powers.calculations.run(file.id, sizesFor(input, draft, file), ground.tell, ground.signal);
      // Another size was chosen instead of the units; it stays so the next time.
      if (input.storageKwh && draft?.device && draft.made === file.id) { const { device: _device, ...rest } = draft; await powers.keepDraft(ground.conversation, rest); }
      if (ground.flow) return { data: { 状态: '已经算完并保存' } };
      return read.run!({}, ground);
    },
  };
  return { module: 'calculation', title: '项目测算', actions: [read, fill, start, calculate], notForAi: {
    remove_project_coupling: '删除项目要由用户自己操作',
    execute_project_coupling_input: '计算过程的内部步骤', keep_project_run_records: '计算过程的内部步骤', cancel_formal_calculation: '在测算页面停止' } };
}
