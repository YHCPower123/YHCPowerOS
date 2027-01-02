import type { Powers, ProposalReading } from '../powers';
import { ActionFault, fact, type Action, type ActionModule, type Card, type Ground, type Standing } from '../registry';
import { calculationOf, projectNamed } from './calculation';

const project = { type: 'string', description: '项目名称或编号；在项目对话里说的是当前项目时不填', maxLength: 60 } as const;
const day = (at: string) => new Date(at).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replaceAll('/', '-');
/** One card for the newest proposal; earlier ones stand below it. */
const proposalCard = (name: string, calculation: string, rows: readonly ProposalReading[]): Card => { const [first, ...older] = rows, open = (row: ProposalReading) => ({ to: 'PROPOSAL', project: calculation, proposal: row.id }) as const;
  return { type: 'PROPOSAL', title: `${name}，${first!.title}`, status: '已保存', tone: 'GOOD', figures: first!.figures.slice(0, 4), rows: [...first!.figures.slice(4), ...(first!.words ? [['开头导语', first!.words] as const] : []), ['收益算法', first!.basis], ['保存日期', day(first!.savedAt)]],
    ...(older.length ? { items: older.slice(0, 8).map(row => ({ title: row.title, text: [day(row.savedAt), ...row.figures.slice(-2).map(([label, text]) => `${label} ${text}`)].join('，'), open: open(row) })) } : {}),
    source: '方案输出', open: open(first!), openLabel: '打开方案，导出文件' }; };

export function proposalModule(powers: Powers): ActionModule {
  const which = calculationOf(powers), newest = (rows: readonly ProposalReading[]) => [...rows].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  const told = (name: string, rows: readonly ProposalReading[]) => ({ 测算项目: name, 方案: rows.slice(0, 8).map(row => ({ 名称: row.title, 收益算法: row.basis, 内容: row.figures.map(([label, text]) => fact(label, text, `${name}，${row.title}`)), 开头导语: row.words ?? '没有写，用模板的' })) });
  const read: Action<{ project?: string }> = {
    id: 'proposal_read', module: 'proposals', title: '查看方案', doing: '正在查看保存的方案', impact: 'READ', where: ['DESKTOP'], needs: 'project-workspace', cost: null, card: 'PROPOSAL',
    when: '用户问有没有方案、方案里写了什么、要打开或导出方案时用。导出文件在方案页面进行', covers: ['list_project_proposals', 'read_project_proposal'], named: projectNamed(powers),
    facts: { name: '保存的方案', words: /(?:找|看|查|打开|导出|下载|发)[^，。？?]{0,14}方案|方案[^。？?]{0,10}(?:找|打开|导出|下载|看看|PPT|PDF|Word|在哪)|有没有[^，。？?]{0,10}方案|方案(?:呢|好了|有了)/iu, not: /怎么|如何|怎样|什么是|设计|预算|推荐/u, ofProject: true, elsewhere: '方案要在电脑版里查看和导出。' }, input: { type: 'object', properties: { project } }, output: { type: 'object', properties: { 方案: { type: 'array' } } },
    async run(input, ground) {
      const file = await which(input.project, ground), rows = newest(await powers.proposals.list(file.id));
      return rows.length ? { data: told(file.name, rows), cards: [proposalCard(file.name, file.id, rows)] }
        : { data: { 测算项目: file.name, 方案: '还没有保存过方案' }, cards: [{ type: 'PROPOSAL', title: file.name, status: '还没有方案', tone: 'WARN', note: '有了测算结果以后就可以生成方案。' }] };
    },
  };
  /** The proposal that was made from the result as it stands now. */
  const current = async (ground: Ground) => {
    const id = powers.linked(ground.conversation), draft = await powers.draft(ground.conversation), reading = id && !(draft && draft.made !== id) ? await powers.calculations.read(id) : null;
    return reading && !reading.outdated ? { rows: newest(await powers.proposals.list(id!)).filter(row => row.version && row.version === reading.version) } : null;
  };
  const words: Action<{ project?: string }> = {
    id: 'proposal_words', module: 'proposals', title: '写方案导语', doing: '正在写方案开头的导语', impact: 'DRAFT', where: ['DESKTOP'], needs: 'project-workspace', cost: '按一次 AI 回答计算源力点', card: 'PROPOSAL',
    when: '用户要给已经生成的方案写或重写开头的导语、介绍语时用。只写文字，不改方案里的数字', covers: ['ask_official_proposal_ai'], named: projectNamed(powers),
    order: { words: /(?:写|改|换|重写|加)[^，。？?]{0,10}(?:导语|开场白|开头的?(?:话|介绍|文字|一段))/u, not: /怎么|如何|怎样|什么|吗/u }, input: { type: 'object', properties: { project } }, output: { type: 'object', properties: { 导语: { type: 'string' } } },
    async standing(ground): Promise<Standing> { const rows = (await current(ground))?.rows; return !rows?.length ? { state: 'SKIP' } : rows[0]!.words ? { state: 'DONE' } : { state: 'READY', stamp: rows[0]!.id }; }, optional: true,
    async run(input, ground) {
      const file = await which(input.project, ground), first = newest(await powers.proposals.list(file.id))[0];
      if (!first) throw new ActionFault('这个项目还没有方案。请先生成方案，再写导语。');
      const made = await powers.proposals.write(file.id, first.id), open = { to: 'PROPOSAL', project: file.id, proposal: first.id } as const;
      return { data: { 导语: made.words, 突出: made.stress }, before: { file: file.id, proposal: first.id, before: made.before }, cards: [{ type: 'PROPOSAL', title: `${file.name}，${first.title}`, status: '导语已写好', tone: 'GOOD', rows: [['开头导语', made.words], ['先讲', made.stress.join('、')]],
        note: '以后从这份方案保存的文件会带上这段话。不合适可以撤回，或在方案页面去掉。', source: '方案输出', open, openLabel: '打开方案，导出文件' }] };
    },
    async undo(_input, outcome) { const old = outcome.before as { file: string; proposal: string; before?: unknown }; await powers.proposals.rewrite(old.file, old.proposal, old.before); },
  };
  const make: Action<{ project?: string }> = {
    id: 'proposal_make', module: 'proposals', title: '生成方案', doing: '正在生成方案', impact: 'CONFIRM', where: ['DESKTOP'], needs: 'project-workspace', cost: null, card: 'PROPOSAL',
    when: '用户要出方案、生成方案书时直接用，不用先读测算结果；没有结果时程序会说明', covers: ['adopt_project_proposal'], named: projectNamed(powers),
    order: { words: /(?:生成|(?<![导找拿列给])出|写|做)(?:一?[份个]|[^，。？?]{0,6})方案/u, not: /怎么|如何|怎样|什么|哪些|吗|没有|测算|设计|预算|导语|开场白|开头/u }, input: { type: 'object', properties: { project } }, output: { type: 'object', properties: { 方案: { type: 'array' } } },
    async standing(ground): Promise<Standing> {
      const now = await current(ground);
      return !now ? { state: 'SKIP' } : now.rows.length ? { state: 'DONE' } : { state: 'READY' };
    },
    async review(input, ground) {
      const file = await which(input.project, ground), reading = await powers.calculations.read(file.id);
      if (!reading) throw new ActionFault('这个项目还没有测算结果。请先打开测算，核对容量后开始测算。');
      if (reading.outdated) throw new ActionFault('资料在测算以后改过。请先重新测算，再生成方案。');
      return { title: '生成方案', button: '确认生成', changes: [{ label: '测算项目', to: file.name }, ...reading.metrics.filter(([, value]) => /\d/u.test(value)).slice(0, 4).map(([label, to]) => ({ label, to }))], note: '按现在保存的测算结果生成一份方案，保存在您的电脑上。以后再改资料，这份方案不会变。' + (ground.flow?.includes('proposal_words') ? '接着 AI 会写方案开头的两句导语，按一次 AI 回答计算源力点。' : '') };
    },
    async run(input, ground) {
      const file = await which(input.project, ground), made = await powers.proposals.make(file.id);
      return { data: told(file.name, [made]), cards: [proposalCard(file.name, file.id, [made])], said: `${made.title}已经生成。` };
    },
  };
  return { module: 'proposals', title: '方案输出', actions: [read, make, words], notForAi: {
    lookup_proposal_company: '会联网查询并计费，在方案页面由用户点“查询企业”', save_proposal_export: '保存文件要由用户在方案页面选择格式和位置',
    edit_from_project_proposal: '会用旧方案覆盖现在的资料，由用户在方案页面操作', read_project_proposal_settings: '业主名称、照片等在方案页面填写', save_project_proposal_settings: '业主名称、照片等在方案页面填写',
    read_proposal_catalog: '模板由方案页面选用', read_platform_contact: '平台联系方式由方案页面显示', read_wechat_support: '客服入口由页面显示', open_wechat_support: '打开微信客服要由用户点击', product_account_status: '登录状态由程序自己检查' } };
}
