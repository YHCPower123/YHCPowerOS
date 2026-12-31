import { shallowReactive, type InjectionKey, type Ref } from 'vue';
import type { ProjectKind } from '../../../../../packages/ui-components/src/ledger/types';
import type { NewFile } from './buildRecords';
import { buildFault } from './buildRecords';

/** 项目大厅 for accounts that were let in (server: project_hall/routes.py). The server decides what is masked; the page only shows what it gets. */
export type HallState = 'DRAFT' | 'CHECKING' | 'LISTED' | 'CHOSEN' | 'SIGNED' | 'COMPLETED' | 'ENDED' | 'WITHDRAWN';
export type Sought = 'INVEST' | 'EPC' | 'GOODS' | 'OPERATE' | 'OTHER';
export type MaterialKind = 'REPORT' | 'BILL' | 'PHOTO' | 'CONTRACT' | 'OTHER';
export interface HallCard {
  id: string; no: string; /** Invented. */ sample: boolean; state: HallState; sought: Sought; kind: ProjectKind; size: string; regionCode: string; region: string;
  /** The real name when `clear`, otherwise one made of district, kind and size. */ title: string; clear: boolean; who: 'OWNER' | 'TEAM' | 'OPEN' | 'ROLE' | 'OTHER';
  brokerageFen: number; firstBps: number; firstFen: number; depositFen: number; quoteUntil: string; canQuote: boolean; /** The own quote was chosen. */ chosen: boolean; asked: boolean;
  generated?: string; place?: string; longitude?: number | null; latitude?: number | null; note?: string; owner?: string; pvKw?: number; windKw?: number; storageKwh?: number; projectId?: string | null; /** Why it was sent back. */ answer?: string;
}
export interface HallFile { id: string; kind: MaterialKind | 'QUOTE'; name: string; mime: string; bytes: number; released: boolean; onServer: boolean; keepUntil: string | null }
export interface HallQuote { id: string; person: string; team: string; amountFen: number; days: number; note: string; state: 'OPEN' | 'CHOSEN' | 'REPLACED' | 'TAKEN_BACK'; mine: boolean; at: string; files: readonly HallFile[] }
export interface HallRole { role: string; name: string; us: boolean; holder: string | null; person: string; accepted: boolean; doneAt: string | null; checkedAt: string | null; mine?: boolean }
/** Only its holder gets the ratio and the money. */
export interface HallOwnRole extends HallRole { bps: number; locked: boolean; dueFen: number; paidFen: number; openFen: number; heldFen: number; payBy: string | null; paidOn: string | null }
export interface HallDetail extends HallCard {
  files: readonly HallFile[]; quotes: readonly HallQuote[]; roles: readonly (HallRole | HallOwnRole)[]; gridOn: string | null; signedOn?: string | null;
  money: { receivedFen: number; receipts: readonly { day: string; fen: number }[] } | null; account: { bank: string; name: string; number: string } | null; reference: string | null; heldFen: number;
  people?: readonly { id: string; name: string }[]; events?: readonly { what: string; person: string; staff: boolean; note: string; at: string }[]; access?: readonly { id: string; person: string; way: 'DEPOSIT' | 'INVITE'; open: boolean }[];
  /** Only in the answer that made it. */ code?: { code: string; until: string; role: string | null };
}
export interface HallOverview {
  listings: readonly HallCard[]; roles: readonly (HallOwnRole & { listing: string; receivedFen: number; gridOn: string | null })[]; quotes: readonly (HallQuote & { listing: string })[];
  /** Our staff published the rules; before that nothing can be listed. */ ready: boolean;
}
export type HallPoint = Pick<HallCard, 'id' | 'title' | 'kind' | 'size' | 'state' | 'sought' | 'sample' | 'clear' | 'regionCode' | 'region' | 'longitude' | 'latitude'>;
export interface HallTerms { sought: Sought; brokerageFen: number; firstBps: number; depositFen: number; quoteUntil: string; note: string; noTender: true }
export interface HallPort {
  epoch: number;
  overview(): Promise<HallOverview>;
  points(): Promise<{ points: readonly HallPoint[] }>;
  read(listing: string): Promise<HallDetail>;
  publish(project: string, terms: HallTerms): Promise<HallDetail>;
  accept(code: string): Promise<HallDetail>;
  /** `tail` begins with / or is empty; every change answers with the listing as it is afterwards. */
  change(listing: string, method: 'POST' | 'PUT' | 'DELETE', tail: string, body?: object): Promise<HallDetail>;
  add(listing: string, to: { kind: MaterialKind } | { quote: string }, file: NewFile): Promise<HallDetail>;
  file(listing: string, file: string): Promise<ArrayBuffer>;
}
/** null: nobody is signed in, or there is no hall for this account. */
export const hallPortKey: InjectionKey<Readonly<Ref<HallPort | null>>> = Symbol('project-hall');
/** Leads to the hall, with one listing or with the form for one project. */
export const openHallKey: InjectionKey<(target: { listing?: string; project?: { id: string; name: string } }) => void> = Symbol('open-hall');

/** What the page and its sidebar share. ASKING and CLOSED: the six-step story shows, as for everybody who was not let in. */
export type HallPageKey = 'market' | 'own' | 'quotes' | 'roles' | 'story';
export const hall = shallowReactive({ epoch: null as number | null, state: 'ASKING' as 'ASKING' | 'CLOSED' | 'OPEN' | 'FAILED', overview: null as HallOverview | null, page: 'market' as HallPageKey,
  listing: '', project: null as { id: string; name: string } | null });
let turn = 0;
/** Asks who one is here. Another account starts from nothing. */
export async function readHall(port: HallPort | null) {
  const own = ++turn;
  if (hall.epoch !== (port?.epoch ?? null)) Object.assign(hall, { epoch: port?.epoch ?? null, state: 'ASKING', overview: null, page: 'market', listing: '', project: null });
  if (!port) { hall.state = 'CLOSED'; return; }
  try {
    const overview = await port.overview();
    if (own === turn) Object.assign(hall, { overview, state: 'OPEN' });
  } catch (reason) {
    if (own !== turn) return;
    if (String(reason).includes('PROJECT_HALL_CLOSED')) Object.assign(hall, { overview: null, state: 'CLOSED', listing: '', project: null });
    else hall.state = 'FAILED';
  }
}

export const hallStates: Readonly<Record<HallState, string>> = { DRAFT: '草稿', CHECKING: '平台核实中', LISTED: '报价中', CHOSEN: '已选定，待签约', SIGNED: '已签约', COMPLETED: '已完工', ENDED: '已结束', WITHDRAWN: '已撤回' };
export const soughtNames: Readonly<Record<Sought, string>> = { INVEST: '投资方', EPC: 'EPC 总包', GOODS: '设备供应', OPERATE: '运维服务', OTHER: '其他合作' };
export const materialNames: Readonly<Record<MaterialKind, string>> = { REPORT: '测算报告', BILL: '电费单', PHOTO: '现场照片', CONTRACT: '合同', OTHER: '其他资料' };
export const hallEventNames: Readonly<Record<string, string>> = { DRAFT: '新建草稿', CHECKING: '提交核实', LISTED: '核实通过并上架', SENT_BACK: '平台退回', CHOSEN: '选定报价', CHOICE_BACK: '取消选定', SIGNED: '登记签约', COMPLETED: '登记完工', ENDED: '结束', WITHDRAWN: '撤回' };
export const roleText = (role: Pick<HallRole, 'us' | 'holder' | 'accepted' | 'doneAt' | 'checkedAt'>) => role.us ? '平台公司' : !role.holder ? '还没有人' : !role.accepted ? '等本人确认' : role.checkedAt ? '工作已确认' : role.doneAt ? '说做完了，等确认' : '进行中';

const faults: Readonly<Record<string, string>> = {
  PROJECT_HALL_CLOSED: '这个账号没有打开项目大厅，请联系平台。', PROJECT_HALL_UNKNOWN: '没有找到这个项目，可能已经不在大厅里了。', PROJECT_HALL_STATE: '项目的状态已经变了，请返回列表后再看。',
  PROJECT_HALL_NOT_ALLOWED: '只有项目创建人或团队负责人、管理员可以这样做；自己的工作也要由别人确认。', PROJECT_HALL_ALREADY: '这个项目已经在大厅里了。', PROJECT_HALL_NO_RULE: '平台还没有发布大厅规则，请稍后再试。',
  PROJECT_HALL_NO_PLACE: '请先在项目档案里选好区县和地图上的位置。', PROJECT_HALL_NO_SIZE: '请先在项目档案里填写容量。', PROJECT_HALL_NO_REPORT: '请先上传一份测算报告，并选择对外公开。', PROJECT_HALL_LATE: '报价截止日已经过了。',
  PROJECT_HALL_OWN: '这是您自己的项目。', PROJECT_HALL_CODE_UNKNOWN: '邀请码不对，或者已经过期、用过了。请向业主要一个新的。', PROJECT_HALL_NO_ACCESS: '保证金到账或接受业主邀请后才能报价。',
  PROJECT_HALL_QUOTE_UNKNOWN: '这份报价已经变了，请返回列表后再看。', PROJECT_HALL_ROLE_UNKNOWN: '没有找到这个角色，请返回列表后再看。', PROJECT_HALL_ROLE_TAKEN: '这个角色已经有人担任了。', PROJECT_HALL_PERSON_UNKNOWN: '这个人现在不能选，请生成邀请码发给对方。',
  PROJECT_HALL_ROLE_NOT_ACCEPTED: '请先确认担任这个角色。', PROJECT_HALL_WORK_OPEN: '担任的人还没有说工作做完，不能确认。', PROJECT_HALL_WORK_CHECKED: '工作已经确认，不能再改。', PROJECT_HALL_SHARES_BOOKED: '这个角色已经有应付的份额，换人请联系平台。',
  PROJECT_HALL_SHARE_PAID: '已经付过款，不能再改。', PROJECT_HALL_TOO_MANY: '数量已达到上限，不能再加。', PROJECT_RETIRED: '项目已经退役，不能进入大厅。', ACCOUNT_SIGN_IN_REQUIRED: '登录已过期，请重新登录。',
};
export const hallFault = (reason: unknown) => Object.entries(faults).find(([key]) => String(reason).includes(key))?.[1] ?? buildFault(reason);
