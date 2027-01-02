import type { Powers, ProposalReading } from '../powers';
import { ActionFault, fact, type Action, type ActionModule, type Card, type Standing } from '../registry';
import { calculationOf } from './calculation';

const project = { type: 'string', description: '项目名称或编号；在项目对话里说的是当前项目时不填', maxLength: 60 } as const;
const day = (at: string) => new Date(at).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replaceAll('/', '-');
/** One card for the newest proposal; earlier ones stand below it. */
const proposalCard = (name: string, calculation: string, rows: readonly ProposalReading[]): Card => { const [first, ...older] = rows, open = (row: ProposalReading) => ({ to: 'PROPOSAL', project: calculation, proposal: row.id }) as const;
  return { type: 'PROPOSAL', title: `${name}，${first!.title}`, status: '已保存', tone: 'GOOD', figures: first!.figures.slice(0, 4), rows: [...first!.figures.slice(4), ['收益算法', first!.basis], ['保存日期', day(first!.savedAt)]],
    ...(older.length ? { items: older.slice(0, 8).map(row => ({ title: row.title, text: [day(row.savedAt), ...row.figures.slice(-2).map(([label, text]) => `${label} ${text}`)].join('，'), open: open(row) })) } : {}),
    source: '方案输出', open: open(first!), openLabel: '打开方案，导出文件' }; };

export function proposalModule(powers: Powers): ActionModule {
  const which = calculationOf(powers), newest = (rows: readonly ProposalReading[]) => [...rows].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  const told = (name: string, rows: readonly ProposalReading[]) => ({ 测算项目: name, 方案: rows.slice(0, 8).map(row => ({ 名称: row.title, 收益算法: row.basis, 内容: row.figures.map(([label, text]) => fact(label, text, `${name}，${row.title}`)) })) });
  const read: Action<{ project?: string }> = {
    id: 'proposal_read', module: 'proposals', title: '查看方案', doing: '正在查看保存的方案', impact: 'READ', where: ['DESKTOP'], needs: 'project-workspace', cost: null, card: 'PROPOSAL',
    when: '用户问有没有方案、方案里写了什么、要打开或导出方案时用。导出文件在方案页面进行', covers: ['list_project_proposals', 'read_project_proposal'], input: { type: 'object', properties: { project } }, output: { type: 'object', properties: { 方案: { type: 'array' } } },
    async run(input, ground) {
      const file = await which(input.project, ground), rows = newest(await powers.proposals.list(file.id));
      return rows.length ? { data: told(file.name, rows), cards: [proposalCard(file.name, file.id, rows)] }
        : { data: { 测算项目: file.name, 方案: '还没有保存过方案' }, cards: [{ type: 'PROPOSAL', title: file.name, status: '还没有方案', tone: 'WARN', note: '有了测算结果以后就可以生成方案。' }] };
    },
  };
  const make: Action<{ project?: string }> = {
    id: 'proposal_make', module: 'proposals', title: '生成方案', doing: '正在生成方案', impact: 'CONFIRM', where: ['DESKTOP'], needs: 'project-workspace', cost: null, card: 'PROPOSAL',
    when: '用户要出方案、生成方案书时直接用，不用先读测算结果；没有结果时程序会说明', covers: ['adopt_project_proposal'],
    order: { words: /(?:生成|出|写|做)(?:一?[份个]|[^，。？?]{0,6})方案/u, not: /怎么|如何|怎样|什么|哪些|吗|没有|测算|设计|预算/u }, input: { type: 'object', properties: { project } }, output: { type: 'object', properties: { 方案: { type: 'array' } } },
    async standing(ground): Promise<Standing> {
      const id = powers.linked(ground.conversation), draft = await powers.draft(ground.conversation), reading = id && !(draft && draft.made !== id) ? await powers.calculations.read(id) : null;
      if (!reading || reading.outdated) return { state: 'SKIP' };
      return (await powers.proposals.list(id!)).some(row => row.version && row.version === reading.version) ? { state: 'DONE' } : { state: 'READY' };
    },
    async review(input, ground) {
      const file = await which(input.project, ground), reading = await powers.calculations.read(file.id);
      if (!reading) throw new ActionFault('这个项目还没有测算结果。请先打开测算，核对容量后开始测算。');
      if (reading.outdated) throw new ActionFault('资料在测算以后改过。请先重新测算，再生成方案。');
      return { title: '生成方案', button: '确认生成', changes: [{ label: '测算项目', to: file.name }, ...reading.metrics.filter(([, value]) => /\d/u.test(value)).slice(0, 4).map(([label, to]) => ({ label, to }))], note: '按现在保存的测算结果生成一份方案，保存在您的电脑上。以后再改资料，这份方案不会变。' };
    },
    async run(input, ground) {
      const file = await which(input.project, ground), made = await powers.proposals.make(file.id);
      return { data: told(file.name, [made]), cards: [proposalCard(file.name, file.id, [made])], said: `${made.title}已经生成。` };
    },
  };
  return { module: 'proposals', title: '方案输出', actions: [read, make], notForAi: {
    lookup_proposal_company: '会联网查询并计费，在方案页面由用户点“查询企业”', ask_official_proposal_ai: '方案开头的导语在打开方案时自动编写', save_proposal_export: '保存文件要由用户在方案页面选择格式和位置',
    edit_from_project_proposal: '会用旧方案覆盖现在的资料，由用户在方案页面操作', read_project_proposal_settings: '业主名称、照片等在方案页面填写', save_project_proposal_settings: '业主名称、照片等在方案页面填写',
    read_proposal_catalog: '模板由方案页面选用', read_platform_contact: '平台联系方式由方案页面显示', read_wechat_support: '客服入口由页面显示', open_wechat_support: '打开微信客服要由用户点击', product_account_status: '登录状态由程序自己检查' } };
}
