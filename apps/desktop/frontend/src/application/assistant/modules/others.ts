import { economicSum } from '../../economicDecimal';
import { reviewText } from '../../billOnline';
import { materialRows, readingOf, type Draft, type Reading } from '../material';
import type { Powers } from '../powers';
import { ActionFault, fact, type Action, type ActionModule, type Card, type Standing } from '../registry';
import { draftCard, missingFor, rowsOf } from './calculation';
import { isTeamArticle } from '../../../infrastructure/teamLibrary';
import { standsAlone } from '../given';
import { affectsCalculation, unfit, type Memory } from '../memory';

export function knowledgeModule(powers: Powers): ActionModule {
  const ask: Action<{ question: string }> = {
    id: 'knowledge_ask', module: 'knowledge', title: '查知识库', doing: '正在查知识库', impact: 'READ', where: ['DESKTOP', 'BROWSER'], needs: 'knowledge', cost: '按用量多算一次问答', card: 'KNOWLEDGE',
    when: '用户问技术、政策、电价知识、收益怎么算或软件怎么用、公司的规定和做法时用，不要凭自己知道的回答。question 用完整的一句话写清楚用户要问什么', covers: ['ask_home_ai'], input: { type: 'object', required: ['question'], properties: { question: { type: 'string', description: '要问的问题', minLength: 2, maxLength: 300 } } },
    output: { type: 'object', properties: { 回答: { type: 'string' } } },
    async run({ question }, ground) {
      const own = ground.said.at(-1)?.trim() ?? '';
      const answer = await powers.knowledge(standsAlone(own) ? own : question.trim(), ground.signal), found = answer.kind === 'KNOWLEDGE' && answer.citations.length > 0;
      const lead = /^(?:#{1,6}\s*)?(通用解答|知识库资料|来自团队知识库(?:和平台知识库)?|知识库摘录)[^\n]*\n+/u, text = answer.text.replace(lead, '').trim();
      const articles = [...new Map(answer.citations.map(row => [`${row.articleId}:${row.version}`, row])).values()];
      const card: Card = found ? { type: 'KNOWLEDGE', title: '依据的文章', status: `${articles.length} 篇`, source: articles.every(row => isTeamArticle(row.articleId)) ? '团队知识库' : articles.some(row => isTeamArticle(row.articleId)) ? '团队知识库和平台知识库' : '平台知识库',
        items: articles.map(row => ({ title: row.title, text: isTeamArticle(row.articleId) ? `团队知识库，${row.section}` : row.section, open: { to: 'ARTICLE', citation: row } })) }
        : { type: 'KNOWLEDGE', title: answer.kind === 'INSUFFICIENT' ? '知识库里没有足够的资料' : '知识库里没有对应的文章', status: '请核实', tone: 'WARN', note: answer.kind === 'INSUFFICIENT' ? '可以换一种说法再问。' : '上面是一般性的说明，不是知识库的内容，用到项目里之前请核实。' };
      // Figures of an answer that rests on articles were checked against them by the platform.
      return { data: found ? { 回答: text } : { 回答: text.replace(/\d/gu, '□') }, cards: [card], answer: { text, ...(answer.validUntilEpochSeconds ? { until: answer.validUntilEpochSeconds } : {}) } };
    },
  };
  return { module: 'knowledge', title: '知识库', actions: [ask], notForAi: { read_platform_knowledge: '整库下载供知识库页面使用，对话里只查需要的部分' } };
}

const kwh = (value: string) => `${Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} kWh`;
export function billModule(powers: Powers): ActionModule {
  const needsClick = (_input: unknown, ground: { source: string }) => ground.source !== 'PC';
  const read: Action<{ file: string }> = {
    id: 'bill_read', module: 'bills', title: '识别电费单', doing: '正在识别电费单', impact: 'READ', where: ['DESKTOP', 'BROWSER'], needs: 'data-recognition', cost: '按用量计算源力点', card: 'BILL',
    when: '用户添加了电费单文件，要读出用电量时用。file 填附件的编号，一次一份', covers: ['recognize_desktop_ai_bill'], input: { type: 'object', required: ['file'], properties: { file: { type: 'string', description: '附件编号', minLength: 1, maxLength: 64 } } },
    output: { type: 'object', properties: { 电表: { type: 'array' } } }, careful: needsClick,
    async standing(ground): Promise<Standing> {
      const known = (await powers.reading(ground.conversation))?.files ?? [], next = ground.files.find(row => !known.includes(row.id));
      return next ? { state: 'READY', input: { file: next.id } } : { state: 'SKIP' };
    },
    async review({ file }, ground) { return { title: '识别电费单', button: '确认识别', cost: '按用量计算源力点', changes: [{ label: '文件', to: ground.files.find(row => row.id === file)?.name ?? '没有找到文件' }] }; },
    async run({ file }, ground) {
      const given = ground.files.find(row => row.id === file);
      if (!given?.file) throw new ActionFault('没有找到这份文件，请重新添加后再发送。');
      const review = await powers.bills(given, ground.tell);
      if (review.interrupted && !review.meters.length) throw new ActionFault(review.interrupted);
      // Kept on this computer, so that it can be taken into a calculation without reading it again.
      const before = await powers.reading(ground.conversation), now = readingOf(given.name, review), numbers = new Set(now.materials.map(row => row.number));
      await powers.keepReading(ground.conversation, { ...now, files: [...before?.files ?? [], file], materials: [...(before?.materials ?? []).filter(row => !numbers.has(row.number)), ...now.materials] });
      const doubts = [...(now.note ? [now.note] : []), ...(review.needsReview ?? []).map(reviewText), ...review.meters.flatMap(meter => meter.months.flatMap(row => (row.checks ?? []).map(text => `${row.month}：${text}`)))];
      if (!review.meters.length && now.materials[0]) return { data: { 文件: given.name, 读到: Object.fromEntries(materialRows(now.materials[0])) }, cards: [{ type: 'BILL', title: `电表尾号 ${now.materials[0].suffix}`, status: '全年负荷', tone: 'GOOD', rows: materialRows(now.materials[0]), source: given.name }] };
      if (!review.meters.length) return { data: { 结果: '没有读到可以用的电量', 要核对: doubts }, cards: [{ type: 'BILL', title: given.name, status: '没有读到电量', tone: 'WARN', note: doubts[0] ?? '请换一份清楚、完整的文件。' }] };
      return { data: { 文件: given.name, 电表: review.meters.map((meter, i) => { const source = `${given.name}，电表 ${meter.suffix || i + 1}`; return { 电表: meter.suffix ? `尾号 ${meter.suffix}` : `第 ${i + 1} 块`, 月数: fact('账单月数', `${meter.months.length} 个月`, source),
        合计用电: fact('合计用电量', kwh(economicSum(meter.months.map(row => row.totalKwh)).text()), source), 各月: meter.months.map(row => ({ 月份: row.month, 用电: fact(`${row.month} 用电量`, kwh(row.totalKwh), source) })) }; }), 要核对: doubts.slice(0, 10) },
      cards: review.meters.slice(0, 6).map((meter, i) => ({ type: 'BILL' as const, title: meter.suffix ? `电表尾号 ${meter.suffix}` : `第 ${i + 1} 块电表`, status: doubts.length ? '有几处要核对' : `${meter.months.length} 个月`, tone: doubts.length ? 'WARN' as const : 'GOOD' as const,
        figures: [['合计用电量', kwh(economicSum(meter.months.map(row => row.totalKwh)).text())]] as const, bands: meter.months.map(row => ({ label: row.month, total: row.totalKwh, parts: row.bandKwh ?? [] })),
        ...(doubts.length ? { note: doubts.slice(0, 3).join('\n') } : {}), source: given.name })) };
    },
  };
  const use: Action<{ meter?: string }> = {
    id: 'bill_use', module: 'bills', title: '采用识别结果', doing: '正在采用识别结果', impact: 'DRAFT', where: ['DESKTOP', 'BROWSER'], needs: 'project-workspace', cost: null, card: 'DRAFT',
    when: '电费单或负荷表已经识别，要用到测算里时用。有几块电表时，meter 填用户说的电表尾号；用户没说就先问', covers: [], input: { type: 'object', properties: { meter: { type: 'string', description: '电表尾号或编号', minLength: 2, maxLength: 40 } } }, output: { type: 'object', properties: { 还缺: { type: 'array' } } },
    async standing(ground): Promise<Standing> {
      const rows = (await powers.reading(ground.conversation))?.materials ?? [];
      return !rows.length ? { state: 'SKIP' } : rows.length === 1 ? { state: 'READY' } : { state: 'ASK', missing: rows.slice(0, 20).map(row => materialRows(row).map(([, text]) => text).join('，')) };
    },
    async run(input, ground) {
      const reading = await powers.reading(ground.conversation), rows = reading?.materials ?? [], asked = input.meter?.replace(/\D/gu, '') ?? '';
      if (!rows.length) throw new ActionFault(reading?.note ?? '还没有识别过可以用的电费单或负荷表。');
      const fit = asked ? rows.filter(row => row.number.endsWith(asked) || row.suffix === asked) : rows;
      if (fit.length !== 1) throw new ActionFault(fit.length ? `读到了 ${fit.length} 块电表，请说明用哪一块：${fit.slice(0, 20).map(row => `尾号 ${row.suffix}`).join('、')}。` : `没有读到尾号 ${asked} 的电表。`);
      if (rows.length > 1 && !ground.said.some(text => text.includes(asked))) throw new ActionFault('有几块电表，用户还没有说用哪一块。请先问清楚。');
      const material = fit[0]!, before = await powers.draft(ground.conversation), known = before?.locationText || !material.place ? null : await powers.region(material.place);
      const { annualKwh: _year, monthlyKwh: _month, made, filled, operation, ...rest } = before ?? {};
      const seed: Draft = { ...rest, ...(made && !filled ? { made, ...(operation ? { operation } : {}) } : {}), material, businessMonth: material.businessMonth, ...(known ? { locationText: material.place! } : {}) };
      await powers.keepDraft(ground.conversation, seed);
      await powers.keepReading(ground.conversation, undefined);
      return { cards: [draftCard(seed)], data: { 已填写: Object.fromEntries(rowsOf(seed)), 还缺: missingFor(seed) }, before: { draft: before, reading } };
    },
    async undo(_input, outcome, ground) { const old = outcome.before as { draft?: Draft; reading?: Reading }; await powers.keepDraft(ground.conversation, old.draft); await powers.keepReading(ground.conversation, old.reading); },
  };
  const check: Action<{ meter?: string }> = {
    id: 'bill_check', module: 'bills', title: '核对电费单', doing: '正在核对各月电量', impact: 'READ', where: ['DESKTOP'], needs: 'data-recognition', cost: '按用量计算源力点', card: 'BILL',
    when: '电费单已经识别，用户要再核对、复核一遍各月电量时用。只送各月的电量和需量，不送户名、户号和地址', covers: ['review_desktop_bill_archive'], careful: needsClick,
    input: { type: 'object', properties: { meter: { type: 'string', description: '电表尾号或编号；只有一块电表时不填', minLength: 2, maxLength: 40 } } }, output: { type: 'object', properties: { 核对: { type: 'string' } } },
    async review() { return { title: '核对电费单', button: '确认核对', cost: '按用量计算源力点', changes: [{ label: '核对内容', to: '已识别的各月电量和最大需量' }] }; },
    async run(input, ground) {
      const used = (await powers.draft(ground.conversation))?.material, all = [...(await powers.reading(ground.conversation))?.materials ?? [], ...(used ? [used] : [])].filter(row => row.meter?.months.length);
      const asked = input.meter?.replace(/\D/gu, '') ?? '', rows = [...new Map(all.map(row => [row.number, row])).values()].filter(row => !asked || row.number.endsWith(asked) || row.suffix === asked);
      if (!all.length) throw new ActionFault('这个对话里还没有识别过电费单。请先添加电费单。');
      if (rows.length !== 1) throw new ActionFault(rows.length ? `有 ${rows.length} 块电表，请说明核对哪一块：${rows.slice(0, 20).map(row => `尾号 ${row.suffix}`).join('、')}。` : `没有读到尾号 ${asked} 的电表。`);
      const { months } = rows[0]!.meter!, { suffix, file } = rows[0]!, agree = await powers.recheck(months);
      // What the bill itself says twice is compared here, without asking anybody.
      const off = months.filter(row => row.bandKwh?.length && row.bandKwh.every(part => part !== null) && Math.abs(Number(economicSum(row.bandKwh as string[]).sub(row.totalKwh).text())) > 1).map(row => row.month);
      const total = kwh(economicSum(months.map(row => row.totalKwh)).text());
      return { data: { 电表: `尾号 ${suffix}`, 核对: agree ? '两次计算一致' : '两次计算不一致，请对照原件', 合计用电: fact('合计用电量', total, `${file}，电表 ${suffix}`), ...(off.length ? { 分时合计和总量不符: off } : {}) },
        cards: [{ type: 'BILL', title: `电表尾号 ${suffix}`, status: agree && !off.length ? '核对一致' : '请对照原件', tone: agree && !off.length ? 'GOOD' : 'WARN', figures: [['合计用电量', total]], rows: [['核对了', `${months.length} 个月`]],
          ...(off.length ? { note: `${off.join('、')} 的各时段电量加起来和总量不一样。` } : agree ? {} : { note: '再算一遍的结果和识别出来的不一样，请对照电费单原件。' }), source: file }] };
    },
  };
  return { module: 'bills', title: '电费单识别', actions: [read, use, check], notForAi: { inspect_desktop_bill_archives: '是同一项识别在本机上的做法，由识别电费单自动选用' } };
}

/** Money is only ever moved by the person, on the page for it. */
export const accountModule = (): ActionModule => ({ module: 'account', title: '账户', notForAi: {}, actions: [{
  id: 'account_pay', module: 'account', title: '充值、购买和付款', doing: '', when: '用户要充值源力点、买会员或空间、付款缴费时用', impact: 'NEVER', where: ['DESKTOP', 'BROWSER'], needs: null, cost: null, card: 'NOTICE', covers: [],
  input: { type: 'object', properties: {} }, output: { type: 'object' },
  page: { label: '请到账户页面自己办理，付款前核对金额。', open: { to: 'SCREEN', screen: 'account' }, words: /(?:帮我|替我|给我|直接|马上).{0,12}(?:付款|支付|充值|续费|缴费|购买)|充值.{0,8}源力点/u } }] });

export function memoryModule(powers: Powers): ActionModule {
  const { memories } = powers;
  const save: Action<{ text: string; scope?: 'USER' | 'PROJECT'; how?: Memory['how'] }> = {
    id: 'memory_save', module: 'memory', title: '记住', doing: '正在记下', impact: 'DRAFT', where: ['DESKTOP', 'BROWSER'], needs: null, cost: null, card: 'MEMORY',
    when: '用户说“记住”“以后都这样”“以后回答……”，或者明确说了长期的习惯、对这个项目的约定时用。不记密码、地址、账号、联系方式和电价、电量、收益的数字', covers: [],
    input: { type: 'object', required: ['text'], properties: { text: { type: 'string', description: '要记的内容，一句话', minLength: 4, maxLength: 120 }, scope: { type: 'string', description: 'USER 对所有项目都适用，PROJECT 只对当前项目', enum: ['USER', 'PROJECT'] }, how: { type: 'string', description: '不用填写', enum: ['SAID', 'SUMMARY', 'REPEATED'] } } },
    output: { type: 'object', properties: { 已记住: { type: 'string' } } },
    careful: ({ text, how }) => how === 'REPEATED' || affectsCalculation(text),
    async review({ text, scope }, ground) {
      const wrong = unfit(text);
      if (wrong) throw new ActionFault(wrong);
      return { title: '要记住吗？', button: '记住', changes: [{ label: '内容', to: text.trim() }, { label: '用在', to: scope === 'PROJECT' && ground.project ? '只用在这个项目' : '所有项目' }],
        ...(affectsCalculation(text) ? { note: '以后新的测算会用它作为建议值，已经保存的项目和结果不会改。' } : {}) };
    },
    async run({ text, scope, how = 'SAID' }, ground) {
      const project = scope === 'PROJECT' ? ground.project : null, row = await memories.add({ layer: project ? 'PROJECT' : 'USER', project, text, how, from: { conversation: ground.conversation, title: ground.project ? powers.titleOf(ground.conversation) : '主对话' } });
      return { data: { 已记住: row.text }, before: row, cards: [{ type: 'MEMORY', title: `已记住：${row.text}`, status: project ? '只用在这个项目' : '用在所有项目', ...(row.before ? { note: `代替了原来的：${row.before}` } : {}) }] };
    },
    async undo(_input, outcome) { await memories.takeBack(outcome.before as Memory); },
  };
  return { module: 'memory', title: 'AI 记忆', actions: [save], notForAi: {} };
}
