import type { ProjectReview } from './postReview';
import type { GreenFile, PackList, ProjectGreen } from './financing';
import type { InjectionKey, Ref } from 'vue';
import type { BillDetail, OwnShares, PriceChoice, ProjectSale } from './projectSale';
import type { ProjectKind } from '../../../../../packages/ui-components/src/ledger/types';

/** 工程记录 of a project (server: build_records/routes.py): steps with a form, photos and files. */
export type StepState = 'TODO' | 'DOING' | 'DONE';
export type FieldType = 'TEXT' | 'NUMBER' | 'DATE';
export interface BuildField { label: string; type: FieldType }
export interface BuildFile {
  id: string; kind: 'PHOTO' | 'FILE' | 'SIGNED'; name: string; mime: string; bytes: number; sha256: string; takenAt: string | null; longitude: number | null; latitude: number | null;
  uploadedAt: string; by: string; void: boolean; /** The content is still on the server, until keepUntil; null: for good. */ onServer: boolean; keepUntil: string | null;
}
export interface BuildStep {
  id: string; position: number; name: string; hint: string; mark: 'SIGN' | 'GRID' | null; photos: boolean; fields: readonly BuildField[]; answers: Readonly<Record<string, string>>; note: string;
  state: StepState; doneAt: string | null; doneBy: string; confirmedAt: string | null; confirmedBy: string; files: readonly BuildFile[];
}
export interface BuildRecord {
  started: boolean; /** Read only. */ retired?: boolean; canConfirm: boolean; usedBytes: number; mostBytes: number; mostFileBytes: number; /** Days that a file stays on the server; null: for good. */ keepDays: number | null;
  /** The room is that of this user, who may buy more. */ ownRoom: boolean; steps: readonly BuildStep[];
  /** These are the steps of a work order, not of the 工程记录. */ order?: WorkOrder | null;
}
/** 运维工单: something to do at a running project. How far it is follows from its steps. */
export type OrderKind = 'INSPECT' | 'CLEAN' | 'REPAIR' | 'OTHER';
export type OrderState = 'TODO' | 'DOING' | 'DONE' | 'CONFIRMED';
export interface WorkOrder {
  id: string; kind: OrderKind; title: string; plannedOn: string | null; assignedTo: string | null; person: string; mine: boolean; by: string; createdAt: string;
  state: OrderState; steps: number; done: number; canChange: boolean;
}
export interface WorkOrders { retired?: boolean; orders: readonly WorkOrder[]; people: readonly { id: string; name: string; me: boolean }[] }
export const orderKinds: Readonly<Record<OrderKind, string>> = { INSPECT: '巡检', CLEAN: '清洗', REPAIR: '维修', OTHER: '其他' };
export const orderStates: Readonly<Record<OrderState, string>> = { TODO: '待处理', DOING: '处理中', DONE: '已完成', CONFIRMED: '已确认' };
/** The planned day is over and the order is not done. */
export const overdue = (order: Pick<WorkOrder, 'plannedOn' | 'state'>, now = Date.now()) => (order.state === 'TODO' || order.state === 'DOING') && !!order.plannedOn && order.plannedOn < new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
/** 设备和质保, 到期提醒. The end of a warranty is an entry of `dates` too, under the id of its device. */
export type DeviceKind = 'MODULE' | 'INVERTER' | 'STORAGE' | 'TRANSFORMER' | 'OTHER';
export type DueKind = 'FILING' | 'PERMIT' | 'INSURANCE' | 'WARRANTY' | 'GREEN' | 'CONTRACT' | 'OTHER';
export interface Device { id: string; kind: DeviceKind; name: string; brand: string; model: string; serialCount: number; quantity: number; deliveredOn: string | null; warrantyUntil: string | null; note: string; canChange: boolean }
export interface DueDate { id: string; device: boolean; kind: DueKind; title: string; dueOn: string; daysBefore: number; /** Until the day; below 0 it is over. */ days: number; handledOn: string | null; canChange: boolean; /** The end of a 绿证; dealt with on that page. */ certificate?: boolean }
export interface Upkeep { retired?: boolean; devices: readonly Device[]; dates: readonly DueDate[] }
export const deviceKinds: Readonly<Record<DeviceKind, string>> = { MODULE: '组件', INVERTER: '逆变器', STORAGE: '储能柜', TRANSFORMER: '变压器', OTHER: '其他' };
export const dueKinds: Readonly<Record<DueKind, string>> = { FILING: '备案', PERMIT: '许可证', INSURANCE: '保险', WARRANTY: '质保', GREEN: '绿证', CONTRACT: '合同', OTHER: '其他' };
/** The kind before the title, unless the title begins with it. */
export const dueTitle = (kind: string, title: string) => title.startsWith(kind) ? title : `${kind}：${title}`;
export const daysText = (days: number) => days > 0 ? `还有 ${days} 天` : days === 0 ? '今天到期' : `已过 ${-days} 天`;
/** One serial number a line; a column copied from Excel comes like that, a row with tabs. */
export const serialsFrom = (text: string) => text.split(/[\r\n\t]+/).map(row => row.trim()).filter(Boolean);
/** 工程记录 or work orders. */
export type TemplateUse = 'BUILD' | 'ORDER';
export interface TemplateStep { name: string; hint: string; mark: 'SIGN' | 'GRID' | null; photos: boolean; fields: readonly BuildField[] }
export interface BuildTemplate { id: string; name: string; kind: ProjectKind; use: TemplateUse; steps: readonly TemplateStep[]; own: boolean; updatedAt: string }
export interface BuildTemplates { templates: readonly BuildTemplate[]; canKeepOwn: boolean }
/** Added on this computer and not on the server yet. */
export interface WaitingFile { id: string; step: string; name: string; bytes: number; sha256: string }
export interface NewFile { name: string; mime: string; signed: boolean; data: Blob }
export interface BuildPort {
  epoch: number;
  record(project: string, order?: string): Promise<BuildRecord>;
  orders(project: string, method?: 'GET' | 'POST' | 'PUT', id?: string, body?: Record<string, unknown>): Promise<WorkOrders>;
  /** `tail` begins with /; every change answers with everything as it is afterwards. */
  upkeep(project: string, method?: 'GET' | 'POST' | 'PUT' | 'DELETE', tail?: string, body?: Record<string, unknown>): Promise<Upkeep>;
  serials(project: string, device: string): Promise<{ serials: string[] }>;
  /** 电费结算: every change answers with everything as it is afterwards. */
  sale(project: string, method?: 'GET' | 'POST' | 'PUT' | 'DELETE', tail?: string, body?: Record<string, unknown>): Promise<ProjectSale>;
  saleBill(project: string, bill: string): Promise<{ bill: BillDetail }>;
  /** 后评估: every change answers with everything as it is afterwards. */
  review(project: string, method?: 'GET' | 'POST' | 'PUT', tail?: string, body?: Record<string, unknown>): Promise<ProjectReview>;
  /** 融资资料 and 绿证: every change answers with everything as it is afterwards. */
  packs(project: string, method?: 'GET' | 'POST' | 'DELETE', tail?: string, body?: Record<string, unknown>): Promise<PackList>;
  green(project: string, method?: 'GET' | 'POST' | 'PUT' | 'DELETE', tail?: string, body?: Record<string, unknown>): Promise<ProjectGreen>;
  addGreen(project: string, use: string, file: NewFile): Promise<ProjectGreen>;
  readGreen(project: string, file: GreenFile): Promise<ArrayBuffer>;
  salePrices(project: string, month: string): Promise<{ choices: readonly PriceChoice[] }>;
  ownShares(tail?: '' | '/look' | '/accept', code?: string): Promise<OwnShares>;
  change(project: string, method: 'POST' | 'PUT' | 'DELETE', tail: string, body?: Record<string, unknown>): Promise<BuildRecord>;
  templates(method?: 'GET' | 'POST' | 'PUT' | 'DELETE', id?: string, body?: Record<string, unknown>): Promise<BuildTemplates>;
  add(project: string, step: string, file: NewFile): Promise<BuildRecord>;
  read(project: string, file: BuildFile): Promise<ArrayBuffer>;
  /** The files on this computer; the browser has none. */
  local: null | {
    list(project: string, sha256: readonly string[]): Promise<{ here: readonly string[]; waiting: readonly WaitingFile[] }>;
    keep(project: string, file: BuildFile): Promise<void>;
    send(project: string, id: string): Promise<BuildRecord>;
    drop(project: string, id: string): Promise<void>;
  };
}
/** null: nobody is signed in. */
export const buildPortKey: InjectionKey<Readonly<Ref<BuildPort | null>>> = Symbol('build-records');

/** From this many days before the end on, the page reminds. */
export const remindDays = 3;
const dayMs = 86_400_000;
export const daysLeft = (file: Pick<BuildFile, 'keepUntil'>, now = Date.now()) => file.keepUntil === null ? Infinity : Math.max(0, Math.ceil((Date.parse(file.keepUntil) - now) / dayMs));
export const shortDay = (value: string) => new Date(value).toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'Asia/Shanghai' });
/** Where the content is. `here`: on this computer; null in the browser, which keeps nothing. */
export function whereText(file: BuildFile, here: boolean | null, now = Date.now()): string {
  const server = !file.onServer ? '云端已清理' : file.keepUntil === null ? '云端长期保存' : `云端保存到 ${shortDay(file.keepUntil)}（还剩 ${daysLeft(file, now)} 天）`;
  if (here === null) return server;
  if (here) return `已保存到本机，${server}`;
  return file.onServer ? `还没有保存到本机，${server}` : '云端已清理，本机没有';
}
/** Contents that go soon and that this computer does not have. */
export const endingSoon = (record: BuildRecord, here: ReadonlySet<string> | null, now = Date.now()) => record.steps.flatMap(step => step.files)
  .filter(file => file.onServer && !file.void && !here?.has(file.sha256) && daysLeft(file, now) <= remindDays);

export const stateText = (step: Pick<BuildStep, 'state' | 'confirmedAt'>) => step.confirmedAt ? '已确认' : ({ TODO: '未开始', DOING: '进行中', DONE: '已完成' } as const)[step.state];
export function bytesText(value: number): string {
  const [size, unit] = value >= 1024 ** 3 ? [value / 1024 ** 3, 'GB'] : value >= 1024 ** 2 ? [value / 1024 ** 2, 'MB'] : [Math.max(value && .1, value / 1024), 'KB'];
  return `${size.toLocaleString('zh-CN', { maximumFractionDigits: size < 10 ? 1 : 0 })} ${unit}`;
}
/** 顿号 between the names. What was a number stays one; a name with 日期 in it is a date. */
export function fieldsFrom(text: string, before: readonly BuildField[] = []): BuildField[] {
  return [...new Set(text.split(/[、，,]/).map(label => label.trim().slice(0, 30)).filter(Boolean))].slice(0, 20)
    .map(label => ({ label, type: before.find(field => field.label === label)?.type ?? (label.includes('日期') ? 'DATE' : 'TEXT') }));
}

const kinds: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', doc: 'application/msword', xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
export const photoKinds = 'image/*', fileKinds = Object.keys(kinds).map(end => `.${end}`).join(',');
const longest = 2000;
/** What is sent for a chosen file. Photos become smaller first; the name keeps its beginning and gets the right ending. */
export async function prepare(file: File, signed: boolean): Promise<NewFile> {
  const end = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '', mime = kinds[end] ?? (Object.values(kinds).includes(file.type) ? file.type : '');
  const named = (name: string) => name.length <= 120 ? name : `${name.slice(0, 110 - end.length)}.${end}`;
  if (!file.type.startsWith('image/') && !mime.startsWith('image/')) {
    if (!mime) throw Error('BUILD_FILE_KIND');
    return { name: named(file.name), mime, signed, data: file };
  }
  let picture: ImageBitmap;
  try { picture = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw Error('BUILD_PHOTO_UNREADABLE'); }
  try {
    const scale = Math.min(1, longest / Math.max(picture.width, picture.height));
    if (scale === 1 && mime && file.size <= 1024 ** 2) return { name: named(file.name), mime, signed, data: file };
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale);
    const pen = canvas.getContext('2d')!;
    pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const data = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .85));
    if (!data) throw Error('BUILD_PHOTO_UNREADABLE');
    return { name: `${file.name.replace(/\.[^.]*$/, '').slice(0, 110) || '照片'}.jpg`, mime: 'image/jpeg', signed, data };
  } finally { picture.close(); }
}

const faults: Readonly<Record<string, string>> = {
  BUILD_SITE_STORAGE_FULL: '网站存放文件的空间用完了，请联系管理员。', BUILD_STORAGE_FULL: '文件空间用完了，不能再上传。已有的文件都还在。',
  BUILD_FILE_NOT_KEPT: '网站现在存不了文件，请稍后再传。', BUILD_FILE_UNREADABLE: '这个文件现在读不出来，请稍后再试。', BUILD_FILE_NOT_ON_SERVER: '这个文件已从云端清理，请在保存过它的电脑上打开。',
  BUILD_FILE_TOO_LARGE: '文件太大，请压缩后再传。', BUILD_FILE_KIND: '只能上传照片、PDF、Word 和 Excel 文件。', BUILD_FILE_EMPTY: '这个文件是空的。', BUILD_FILE_NAME: '文件名不能用，请改名后再传。',
  BUILD_FILE_UNKNOWN: '没有找到这个文件，请刷新后再看。', BUILD_PHOTO_UNREADABLE: '这张照片打不开，请换成 JPG 或 PNG 格式。', BUILD_LOCAL_FAILED: '没能保存到本机，请检查硬盘空间。',
  PROJECT_RETIRED: '项目已经退役，只能查看。', BUILD_UPKEEP_UNKNOWN: '这一条已经不在了，请刷新后再看。', BUILD_UPKEEP_TOO_MANY: '这个项目的记录已达到上限（设备 500 条，日期 300 条），不能再添加。',
  BUILD_ORDER_CONFIRMED: '工单已经确认，不能再修改。需要改时，请负责人先取消确认。', BUILD_ORDER_UNKNOWN: '没有找到这个工单，请刷新后再看。', BUILD_ORDER_PERSON: '这个人已不在项目的团队里，请另选一人。', BUILD_ORDER_TOO_MANY: '这个项目的工单已达到 2000 个，不能再新建。',
  BUILD_STEP_CONFIRMED: '这个环节已经确认，取消确认后才能修改。', BUILD_NOT_ALLOWED: '只有项目创建人或团队负责人、管理员可以这样做。', BUILD_STARTED: '这个项目已经开工，请刷新后再看。',
  BUILD_TEMPLATE_NAME_TAKEN: '已经有同名的模板，请换一个名称。', BUILD_TEMPLATE_TOO_MANY: '团队的模板已达到 30 个，请先删除不用的。', BUILD_TEMPLATE_NOT_ALLOWED: '只有团队负责人和管理员可以修改团队模板。',
  BUILD_TEMPLATE_UNKNOWN: '没有找到这个模板，请刷新后再看。', BUILD_STEP_UNKNOWN: '没有找到这个环节，请刷新后再看。', BUILD_STEP_PLACE: '不能再加环节了。',
  PROJECT_UNKNOWN: '没有找到这个项目，可能已不再共享给您。', SESSION_REQUIRED: '登录已过期，请重新登录。', SIGN_IN_REQUIRED: '登录已过期，请重新登录。',
};
export const buildFault = (reason: unknown) => Object.entries(faults).find(([key]) => String(reason).includes(key))?.[1] ?? '没有成功，请检查网络后再试。';
