import type { InjectionKey, Ref } from 'vue';
import { below, country, regionOf, type Bounds } from '../../../../../packages/ui-components/src/map/regions';
import type { Point } from '../../../../../packages/ui-components/src/map/coordinates';
import type { ProjectKind } from '../../../../../packages/ui-components/src/ledger/types';
import type { DueKind } from './buildRecords';
import type { Place } from '../features/tools/projectPlaces';

/** 项目档案: one record for the whole life of a project (server: projects/routes.py). It may begin at any stage. */
export type Stage = 'PLAN' | 'BUILD' | 'RUN' | 'ASSET';
export interface OpenedStage { stage: Stage; openedAt: string; late: boolean }
export interface ProjectRecord {
  id: string; code: string; name: string; kind: ProjectKind; place: string; regionCode: string | null; longitude: number | null; latitude: number | null;
  pvKw: number; windKw: number; storageKwh: number; shared: boolean; mine: boolean; canChange: boolean; stages: readonly OpenedStage[]; createdAt: string;
  /** Out of service since: everything is read only. */ retiredOn?: string | null; retiredReason?: string;
  /** An open offer to give the project away, for its owner. */ transferUntil?: string | null;
  /** Work orders that are not done. */ openOrders?: number;
}
/** What is about to end, or has ended, in one of the projects. */
export interface Due { id: string; project: string; kind: DueKind | 'BILL'; title: string; dueOn: string; days: number }
/** A project that changed hands; for the one who gave it and the one who got it. */
export interface Transfer { id: string; project: string; code: string; from: string; to: string; given: boolean; at: string }
export interface ProjectRecords {
  transfers?: readonly Transfer[];
  /** Only in the answer that made it: the code is shown this once. */ offer?: { project: string; code: string };
  /** What a code stands for. */ found?: { name: string; place: string; kind: ProjectKind };
  dues?: readonly Due[]; team: { id: string; name: string } | null; stages: readonly Stage[]; projects: readonly ProjectRecord[];
}
/** Every call answers with the whole list as it is afterwards. */
export type RecordsPort = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', tail?: string, body?: Record<string, unknown>) => Promise<ProjectRecords>;
/** null: nobody is signed in. */
export const projectRecordsKey: InjectionKey<Readonly<Ref<RecordsPort | null>>> = Symbol('project-records');

export const stageTitles: readonly { key: Stage; title: string; about: string }[] = [
  { key: 'PLAN', title: '规划', about: '收集资料，做方案' }, { key: 'BUILD', title: '工程建设', about: '设计、施工和验收' },
  { key: 'RUN', title: '运维能碳', about: '已投运，看电量和碳' }, { key: 'ASSET', title: '资产化', about: '作为资产管理' },
];
/** Whether a stage opened now would be marked as added afterwards. */
export const comesLate = (stage: Stage, opened: readonly OpenedStage[]) => {
  const order = stageTitles.map(row => row.key);
  return opened.some(row => order.indexOf(row.stage) > order.indexOf(stage));
};
export const sizeText = (row: Pick<ProjectRecord, 'pvKw' | 'windKw' | 'storageKwh'>) => ([['光伏', row.pvKw, 'kW'], ['风电', row.windKw, 'kW'], ['储能', row.storageKwh, 'kWh']] as const)
  .filter(([, value]) => value > 0).map(([title, value, unit]) => `${title} ${value.toLocaleString('zh-CN', { maximumFractionDigits: 3 })} ${unit}`).join('，');
export const pointOf = (row: Pick<ProjectRecord, 'longitude' | 'latitude'>): Point | undefined => row.longitude === null || row.latitude === null ? undefined : [row.longitude, row.latitude];

const faults: Readonly<Record<string, string>> = {
  PROJECT_NO_TEAM: '您现在不在团队里，不能共享给团队。', PROJECT_TOO_MANY: '项目档案已达到 500 个，不能再新建。',
  PROJECT_UNKNOWN: '没有找到这个项目，可能已不再共享给您。请刷新后再看。', PROJECT_STAGE_OPEN: '这个阶段已经开通了，请刷新后再看。',
  PROJECT_IN_HALL: '项目还在项目大厅里，不能转让或退役。请先在大厅里撤回，或等合作结束。',
  PROJECT_RETIRED: '项目已经退役，只能查看。需要修改时，请项目创建人先重新启用。',
  PROJECT_TRANSFER_UNKNOWN: '转让码不对，或者已经过期、撤回、用过了。请向对方要一个新的。', PROJECT_TRANSFER_SELF: '这是您自己的项目，请把转让码发给接收的人。',
  PROJECT_TRANSFER_NO_ROOM: '您的文件空间不够，放不下这个项目的照片和文件。请先购买空间或清理后再接收，转让码在有效期内仍然可用。',
  SESSION_REQUIRED: '登录已过期，请重新登录。',
};
export const recordFault = (reason: unknown) => Object.entries(faults).find(([key]) => String(reason).includes(key))?.[1] ?? '没有成功，请检查网络后再试。';

/**
 * The county, or else the city or province, that a point most likely lies in. Only extents are known, no borders, and extents overlap:
 * near a border it can name the neighbour, so a person has to confirm it. Needs loadRegions; `counties` is counties.json.
 */
export function regionNear([x, y]: Point, counties: Readonly<Record<string, Bounds>>): string | undefined {
  const nearest = (rows: readonly (readonly [string, Bounds | undefined])[]) => {
    let best: string | undefined, least = Infinity;
    for (const [code, box] of rows) {
      if (!box || x < box[0] || x > box[2] || y < box[1] || y > box[3] || !regionOf(code)) continue;
      const far = ((2 * x - box[0] - box[2]) / (box[2] - box[0])) ** 2 + ((2 * y - box[1] - box[3]) / (box[3] - box[1])) ** 2;
      if (far < least) { least = far; best = code; }
    }
    return best;
  };
  const provinces = below(country), boxes = (rows: typeof provinces) => rows.map(row => [row.code, row.bounds] as const);
  return nearest(Object.entries(counties)) ?? nearest(boxes(provinces.flatMap(row => below(row.code)))) ?? nearest(boxes(provinces));
}
export const placeOf = (row: ProjectRecord): Place | undefined => { const at = pointOf(row); return row.regionCode ? { code: row.regionCode, ...(at ? { at } : {}) } : undefined; };
