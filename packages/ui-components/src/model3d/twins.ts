/** Digital twins: a 3D picture of a project's own site that carries its readings. The admin keeps the examples, every user the twins of their own projects. */
export type TwinSite = 'factory' | 'park' | 'pv' | 'storage' | 'charger';
export type TwinKind = 'load' | 'pv' | 'storage' | 'charger' | 'grid';
export type TwinFocus = '' | 'pv' | 'storage' | 'charger';
/** The sites a twin can be drawn on. They are drawn by `visual-v62/twin-sites.js`; `most` is how many devices have a place there. */
export const twinSites = [
  { id: 'factory', name: '光储充工厂', text: '厂房屋顶光伏、储能柜和充电车位', most: { pv: 8, storage: 8, charger: 5 } },
  { id: 'park', name: '制造业园区', text: '三家企业共用一个园区', most: { company: 3 } },
  { id: 'pv', name: '光伏电站', text: '成片光伏，由箱变升压送出', most: { pv: 12 } },
  { id: 'storage', name: '储能电站', text: '储能柜和箱变', most: { storage: 12 } },
  { id: 'charger', name: '充电站', text: '两排充电车位和箱变', most: { charger: 10 } },
] as const satisfies readonly { id: TwinSite; name: string; text: string; most: Partial<Record<TwinKind | 'company', number>> }[];
export const twinSite = (id: string) => twinSites.find(site => site.id === id);
export const twinPicture = (site: TwinSite) => `/visual-v62/previews/twin-${site}.webp`;

/** `projects`: the projects or the park it is shown for. `units`: which place a device has, counted from 0; the others follow in their own order. */
export interface Twin { id: string; name: string; site: TwinSite; projects: string[]; units?: Record<string, number> }
export interface TwinChange extends Omit<Twin, 'units'> { hidden: boolean }
const PLANT = 'sample:plant-';
export const samplePark = 'samples';
/** The example projects that a published twin can stand for, with the names that users see. */
export const sampleProjects: readonly { id: string; name: string; park?: boolean }[] = [
  { id: samplePark, name: '制造业示范园区', park: true },
  { id: PLANT + '90a65aad47324fb9aa150d4938e1b529', name: '某大型汽车零部件生产厂' },
  { id: PLANT + '27b528982bae4815b4c9c4fc05f50469', name: '中山光储项目' },
  { id: PLANT + 'c5b87ce1a9604e0f8d3a6b7214f0e001', name: '工厂光储充综合示例' },
  ...[['分布式光伏示例', '1'], ['工商业储能示例', '2']].flatMap(([name, no]) => [1, 2, 3, 4, 5].map(n => ({ id: `${PLANT}c5b87ce1a9604e0f8d3a6b7214f0e0${no}${n}`, name: `${name} 0${n}` }))),
  { id: PLANT + 'c5b87ce1a9604e0f8d3a6b7214f0e031', name: '公共充电站示例 01' },
];
/** What is shown until the admin publishes something else; `models3d/models.py` says the same. */
export const shippedTwins: readonly TwinChange[] = [
  { id: 'example-factory', name: '光储充工厂', site: 'factory', projects: sampleProjects.slice(1, 4).map(project => project.id), hidden: false },
  { id: 'example-park', name: '制造业园区', site: 'park', projects: [samplePark], hidden: false },
];
/** A user's own twin comes before the published one. */
export const twinFor = (project: string, own: readonly Twin[], published: readonly TwinChange[] | undefined): Twin | null =>
  own.find(twin => twin.projects.includes(project)) ?? (published ?? shippedTwins).find(twin => !twin.hidden && twin.projects.includes(project) && twinSite(twin.site)) ?? null;

export type TwinState = 'run' | 'idle' | 'warn' | 'offline' | 'fault' | 'waiting' | 'unset';
/** A reading on the picture: at the sum of its kind, or, with `index`, at one device. */
export interface TwinLabel { id: string; kind: TwinKind | 'company'; index?: number; title: string; value: string; state?: TwinState }
/** Kilowatts. Storage counts as positive while it discharges, the grid while it supplies. `c0` to `c2` are the companies of a park. */
export type TwinFlows = Partial<Record<TwinKind | 'c0' | 'c1' | 'c2', number | null>>;
export type TwinCount = Partial<Record<TwinKind, number>>;
export const twinInset = [0, 0, 0, 0] as const;
export const kilowatts = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '等待读数'
  : `${Math.abs(value).toLocaleString('zh-CN', { maximumFractionDigits: Math.abs(value) < 100 ? 1 : 0 })} kW`;
export const kindNames: Record<TwinKind, string> = { load: '工厂用电', pv: '光伏发电', storage: '储能', charger: '充电桩', grid: '电网' };
/** The label of a whole kind says which way the power goes. */
export function sumLabel(kind: TwinKind, value: number | null | undefined): TwinLabel {
  const way = value == null || Math.abs(value) < .05 ? '' : kind === 'storage' ? value > 0 ? '放电' : '充电' : kind === 'grid' ? value > 0 ? '购电' : '上网' : '';
  return { id: kind, kind, title: kindNames[kind] + way, value: kilowatts(value), state: value == null ? 'waiting' : 'run' };
}
const kindsOf: Record<TwinSite, readonly TwinKind[]> = { factory: ['load', 'pv', 'storage', 'charger', 'grid'], park: ['grid'], pv: ['pv', 'grid'], storage: ['storage', 'grid'], charger: ['charger', 'grid'] };
export const sumKinds = (site: TwinSite) => kindsOf[site];
/** Made-up readings for the pages where a twin is only looked at. */
export function exampleReadings(site: TwinSite): { labels: TwinLabel[]; flows: TwinFlows } {
  const flows: TwinFlows = site === 'factory' ? { load: 860, pv: 420, storage: 150, charger: 90, grid: 380 }
    : site === 'park' ? { grid: 2100, c0: 1180, c1: 540, c2: 760 } : site === 'pv' ? { pv: 3200, grid: -3200 }
      : site === 'storage' ? { storage: 600, grid: -600 } : { charger: 480, grid: 480 };
  const sums = sumKinds(site).map(kind => sumLabel(kind, flows[kind]));
  return { flows, labels: site === 'park' ? [...(['c0', 'c1', 'c2'] as const).map((key, index): TwinLabel => ({ id: key, kind: 'company', index, title: `示例企业 ${index + 1}`, value: kilowatts(flows[key]) })), ...sums] : sums };
}
