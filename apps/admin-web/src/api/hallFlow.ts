import { catalogFetch } from '../lib/acceptanceSession';

/** 项目大厅: the server is project_hall/admin.py. Money is whole 分, ratios are basis points (500 = 5%). */
export type HallAccount = { bank: string; name: string; number: string };
export type HallRole = { key: string; name: string; bps: number | null };
export type HallRule = { roles: HallRole[]; fallback: string; bands: { upToFen: (number | null)[]; bps: (number | null)[] }; payDays: number | null; account: HallAccount };
export type HallRuleState = Readonly<{ published: HallRule | null; publishedAt: string | null; publishedBy: string; draft: HallRule | null; empty: HallRule; missing: readonly string[]; samples: number }>;
export type HallState = 'DRAFT' | 'CHECKING' | 'LISTED' | 'CHOSEN' | 'SIGNED' | 'COMPLETED' | 'ENDED' | 'WITHDRAWN';
export type HallCard = Readonly<{ id: string; no: string; sample: boolean; state: HallState; sought: string; kind: string; size: string; region: string; title: string; generated: string; place: string; owner: string; note: string;
  longitude: number | null; latitude: number | null; brokerageFen: number; firstBps: number; firstFen: number; depositFen: number; quoteUntil: string }>;
export type HallShare = Readonly<{ role: string; name: string; bps: number; locked: boolean; us: boolean; holder: string | null; userId: string | null; person: string; team: string; accepted: boolean; doneAt: string | null; checkedAt: string | null;
  dueFen: number; paidFen: number; openFen: number; heldFen: number; payBy: string | null; paidOn: string | null }>;
export type HallFile = Readonly<{ id: string; kind: string; name: string; bytes: number; released: boolean; onServer: boolean }>;
export type HallQuote = Readonly<{ id: string; person: string; team: string; amountFen: number; days: number; note: string; state: string; at: string; files: readonly HallFile[] }>;
export type HallDetail = HallCard & Readonly<{ files: readonly HallFile[]; quotes: readonly HallQuote[]; roles: readonly HallShare[]; gridOn: string | null; signedOn: string | null; changedSinceCheck: boolean;
  money: Readonly<{ receivedFen: number }> | null; access: readonly Readonly<{ id: string; person: string; way: 'DEPOSIT' | 'INVITE'; open: boolean; heldFen: number }>[];
  events: readonly Readonly<{ what: string; person: string; staff: boolean; note: string; at: string }>[] }>;
export type HallList = Readonly<{ listings: readonly HallCard[]; people: readonly Readonly<{ id: string; name: string }>[]; ready: boolean }>;
export type HallLine = Readonly<{ id: string; kind: string; fen: number; day: string; person: string; team: string; role: string | null; ofRole: string | null; dueOn: string | null; bankRef: string; note: string; by: string; at: string; back: boolean; gone: boolean; canBack: boolean }>;
export type HallMoneyRow = HallCard & Readonly<{ receivedFen: number; feeFen: number; gridOn: string | null; signedOn: string | null; payer: string; roles: readonly HallShare[]; lines: readonly HallLine[];
  deposits: readonly Readonly<{ id: string; person: string; reference: string; heldFen: number; at: string }>[] }>;
export type HallMoney = Readonly<{ listings: readonly HallMoneyRow[]; today: string }>;
export type HallPayment = Readonly<{ amountFen: number; day: string; bankRef: string; note: string }>;

export const hallStates: Readonly<Record<HallState, string>> = { DRAFT: '草稿', CHECKING: '待核实', LISTED: '已上架', CHOSEN: '已选定', SIGNED: '已签约', COMPLETED: '已完工', ENDED: '已结束', WITHDRAWN: '已撤回' };
export const hallSought: Readonly<Record<string, string>> = { INVEST: '投资', EPC: 'EPC', GOODS: '设备', OPERATE: '运维', OTHER: '其他' };
export const hallFileKinds: Readonly<Record<string, string>> = { REPORT: '测算报告', BILL: '电费单', PHOTO: '照片', CONTRACT: '合同', OTHER: '其他', QUOTE: '报价文件' };
export const hallEvents: Readonly<Record<string, string>> = { DRAFT: '新建草稿', CHECKING: '提交核实', LISTED: '核实通过并上架', SENT_BACK: '退回修改', CHOSEN: '选定报价', CHOICE_BACK: '取消选定', SIGNED: '登记签约', COMPLETED: '登记完工', ENDED: '结束', WITHDRAWN: '撤回' };
export const hallLines: Readonly<Record<string, string>> = { DEPOSIT_IN: '保证金到账', DEPOSIT_BACK: '保证金退回', BROKERAGE_IN: '居间费到账', PLATFORM_FEE: '技术服务费', SHARE_DUE: '应付份额', SHARE_PAID: '已付份额' };
export const hallMissing: Readonly<Record<string, string>> = { ROLES: '角色名称不能重复，而且要有“运营机构”', RATIOS: '每个角色都要填比例，合计正好 100%', FALLBACK: '选一个兜底角色', BANDS: '填好两条分界线（第二条要更大）和三档费率', DAYS: '填写几天内付款', ACCOUNT: '填写收款账户的开户行、户名和账号' };

const refusals: Readonly<Record<string, string>> = {
  PROJECT_HALL_NO_RULE: '请先由负责人在“大厅规则”里填好并发布规则。', PROJECT_HALL_RULE_OPEN: '规则还没有填完整，不能发布。', PROJECT_HALL_NO_DRAFT: '没有要发布的修改。', PROJECT_HALL_SAMPLES_THERE: '已经有示例项目了，请先删除再重新生成。',
  PROJECT_HALL_UNKNOWN: '没有找到这个项目，请刷新页面。', PROJECT_HALL_STATE: '项目的状态已经变了，请刷新页面再操作。', PROJECT_HALL_NOTE_NEEDED: '退回时请写明原因，业主会看到。', PROJECT_HALL_DAY: '日期不能晚于今天。',
  PROJECT_HALL_NO_GRID: '工程记录里的“并网验收”还没有确认，不能登记完工。', PROJECT_HALL_NOT_SETTLED: '还不能结束：居间费要收齐，每份都要付清，保证金要全部退回。', PROJECT_HALL_MONEY_IN: '已经收到居间费，不能撤回。请先处理好这笔钱。',
  PROJECT_HALL_ROLE_UNKNOWN: '没有找到这个角色，请刷新页面。', PROJECT_HALL_ROLE_TAKEN: '这个角色已经是这个人了。', PROJECT_HALL_PERSON_UNKNOWN: '这个账号没有打开项目大厅，请先在“演示账号”里打开。', PROJECT_HALL_WORK_OPEN: '担任的人还没有说工作做完，不能确认。',
  PROJECT_HALL_SHARE_PAID: '已经付过款，不能这样改。付款录错时，请先冲销那笔付款。', PROJECT_HALL_SHARE_HELD: '这个角色的工作还没有确认，份额先不能付。', PROJECT_HALL_TOO_MUCH: '金额超过了应收或应付的数，请核对。', PROJECT_HALL_LINE_TWICE: '这个银行流水号已经登记过了。',
  PROJECT_HALL_LINE_BACK: '这一笔已经冲销过了。', PROJECT_HALL_LINE_UNKNOWN: '没有找到这一笔，请刷新页面。', PROJECT_HALL_DEPOSIT_GONE: '这笔保证金已经退回，请先冲销退回的那一笔。', PROJECT_HALL_FALLBACK_OPEN: '兜底角色还没有人担任，请先安排人。',
  PROJECT_HALL_QUOTE_UNKNOWN: '这份报价已经不在了，请刷新页面。', PROJECT_HALL_NOT_ALLOWED: '这一步要由业主自己操作。', BUILD_FILE_NOT_ON_SERVER: '这个文件已从云端清理。', BUILD_UNAVAILABLE: '暂时读不到数据库，请稍后再试。',
};
async function send(path: string, method = 'GET', body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await catalogFetch('/api/v2/admin/project-hall/' + path, method === 'GET' ? undefined : { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch (reason) { throw reason instanceof TypeError ? new Error('暂时连不上服务器，请稍后再试。') : reason; }
  if (response.ok) return response;
  const detail = (await response.json().catch(() => null) as { detail?: unknown } | null)?.detail, message = (detail as { message?: unknown } | null)?.message;
  throw new Error((typeof detail === 'string' && refusals[detail]) || (typeof message === 'string' && message) || (response.status === 422 ? '有内容没有填对，请核对后再试。' : '没有成功，请稍后再试。'));
}
const ask = async <T>(path: string, method?: string, body?: unknown) => await (await send(path, method, body)).json() as T;
export const hallFlow = {
  rule: () => ask<HallRuleState>('rule'),
  saveRule: (rule: HallRule) => ask<HallRuleState>('rule', 'PUT', rule),
  publishRule: () => ask<HallRuleState>('rule/publish', 'POST'),
  samples: (make: boolean) => ask<HallRuleState>('samples', make ? 'POST' : 'DELETE'),
  list: () => ask<HallList>('listings'),
  read: (id: string) => ask<HallDetail>(`listings/${id}`),
  /** `step`: check, choose, sign, complete, end, withdraw, operator, roles. */
  act: (id: string, step: string, body?: unknown) => ask<HallDetail>(`listings/${id}/${step}`, 'POST', body),
  role: (id: string, holder: string, step: 'ACCEPT' | 'DONE' | 'CHECK', on = true) => ask<HallDetail>(`listings/${id}/roles/${holder}`, 'PUT', { step, on }),
  removeRole: (id: string, holder: string) => ask<HallDetail>(`listings/${id}/roles/${holder}`, 'DELETE'),
  file: async (id: string, file: string) => await (await send(`listings/${id}/files/${file}`)).blob(),
  money: () => ask<HallMoney>('money'),
  /** `kind`: deposits, deposits/back, receipts, payouts. */
  book: (id: string, kind: string, body: HallPayment & { accessId?: string; holderId?: string | null }) => ask<HallMoney>(`money/${id}/${kind}`, 'POST', body),
  takeBack: (id: string, line: string, note: string) => ask<HallMoney>(`money/${id}/lines/${line}/back`, 'POST', { note }),
};
