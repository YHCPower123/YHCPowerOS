import type { InjectionKey } from 'vue';
import { Exact } from './economicDecimal';
import type { CoupledRequest, CoupledResult, Rational } from './couplingTypes';
import type { FinancialResult } from './financialTypes';
import type { ProjectCouplingOpen } from './projectCouplingContract';
import { fenOf, kwh, monthText, typed, yuan } from './projectSale';

/** 后评估: what the calculation of a project forecast, and what the project really makes. The server only keeps and compares. */
export interface ForecastYear { ppm: number; revenueFen: number | null; savedFen: number | null }
export interface ForecastBody {
  source: 'CALCULATION' | 'HAND';
  calculation: { projectId: string; name: string; savedAt: string; method: string; contract: string } | null;
  watts: number | null;
  /** Calendar months of year 1. */
  months: { month: number; pvWh: number; windWh: number; selfWh: number }[];
  yearWh: number; selfPpm: number | null; years: ForecastYear[];
  factors: { pvReferenceHours?: string | null; pvResourceHours?: string | null; pvCorrection?: string | null; windCoefficient?: string | null };
}
export type Forecast = Omit<ForecastBody, 'calculation'> & { id: string; version: number; createdAt: string; calculation: Omit<NonNullable<ForecastBody['calculation']>, 'projectId'> | null };
export type Verdict = 'SAME' | 'HIGH' | 'LOW' | 'MUCH_HIGH' | 'MUCH_LOW';
export type Lack = 'HOURS' | 'SURPLUS' | 'WIND';
export interface ReviewMonth {
  month: string; year: number; from: 'LEDGER' | 'BILL' | 'HAND' | null; wh: number | null; selfWh: number | null; missingMinutes: number; lack: Lack | null; included: boolean; counts: boolean;
  typed: { wh: number | null; selfWh: number | null; fen: number | null; included: boolean } | null; fen: number | null; fenFrom: 'HAND' | 'BILL' | null;
  forecastWh: number | null; forecastSelfWh: number | null; hours: number | null; ratio: number | null; verdict: Verdict | null;
}
export type Cause = 'CURTAILED' | 'FAULT' | 'SHADE' | 'DIRT' | 'WEATHER' | 'DATA';
export interface ReviewYear {
  year: number; from: string; to: string; counted: number; full: boolean; wh: number | null; forecastWh: number | null; ratio: number | null; verdict: Verdict | null; hours: number | null; forecastHours: number | null;
  self: number | null; selfMonths: number; forecastSelf: number | null; fen: number | null; paidMonths: number; forecastFen: number | null; moneyRatio: number | null; moneyVerdict: Verdict | null; causes: Cause[]; note: string;
}
export interface ProjectReview {
  canChange: boolean; retired: boolean; running: boolean; today: string; startDay: string | null; proposedStart: string | null; projectWatts: number | null; bands: { nearBps: number; farBps: number };
  forecasts: Forecast[]; forecastId: string | null; months: ReviewMonth[]; years: ReviewYear[];
}
/** `changed`: the inputs were edited after this result was saved. */
export interface CalculatedForecast { body: ForecastBody; changed: boolean }
export const forecastReaderKey: InjectionKey<(projectId: string) => Promise<CalculatedForecast>> = Symbol('post-review-forecast');

const whole = (value: Exact) => Number(value.text(0)), wh = (kwhValue: Exact) => whole(kwhValue.mul('1000')), million = 1_000_000;
const decimal = (value: unknown, most: number) => typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) && Number(value) > 0 && Number(value) <= most ? value : null;
const short = (value: string | null, places: number) => value === null ? null : Exact.of(value).text(places);

/** Reads the forecast out of the saved result of a calculation project; nothing is calculated again.
 * Generation is what leaves the inverter: curtailed electricity is taken off, because no meter ever sees it. */
export function forecastFrom({ draft, archive }: Pick<ProjectCouplingOpen, 'draft' | 'archive'>, projectId: string): CalculatedForecast {
  const chosen = archive?.calculation.selection.actual, record = chosen && archive.calculation.records[chosen.physicalRequestId];
  if (!archive || !record) throw Error('POST_REVIEW_NO_RESULT');
  const result = record.result as unknown as CoupledResult, request = record.boundRequest.payload as Partial<CoupledRequest> | undefined;
  const renewable = result.models.filter(model => model.modelCode === 'PV' || model.modelCode === 'WIND');
  if (!renewable.length) throw Error('POST_REVIEW_NO_GENERATION');
  const flow = (month: CoupledResult['projection']['years'][number]['months'][number], source: 'PV' | 'WIND', sinks: readonly string[]) =>
    month.flows.filter(row => row.source === source && sinks.includes(row.sink)).reduce((sum, row) => sum.add(Exact.ratio(row.energyKwhExact)), Exact.of('0'));
  const made = (month: Parameters<typeof flow>[0], source: 'PV' | 'WIND') => Exact.ratio(month.generationKwh[source] as Rational).sub(flow(month, source, ['CURTAILMENT']));
  const first = result.projection.years.find(row => row.year === 1);
  if (first?.months.length !== 12) throw Error('POST_REVIEW_NO_RESULT');
  const months = first.months.map(row => {
    const pvWh = wh(made(row, 'PV')), windWh = wh(made(row, 'WIND')), own = (['PV', 'WIND'] as const).reduce((sum, source) => sum.add(flow(row, source, ['BASE_LOAD', 'CHARGING', 'STORAGE'])), Exact.of('0'));
    return { month: Number(row.month.slice(5, 7)), pvWh, windWh, selfWh: Math.min(pvWh + windWh, wh(own)) };
  }).sort((a, b) => a.month - b.month);
  const total = (rows: typeof first.months) => rows.reduce((sum, row) => sum.add(made(row, 'PV')).add(made(row, 'WIND')), Exact.of('0')), base = total(first.months);
  const yearWh = months.reduce((sum, row) => sum + row.pvWh + row.windWh, 0);
  if (!yearWh) throw Error('POST_REVIEW_NO_GENERATION');
  // Money from outside for solar and wind. avoidedCost is what the owner need not buy, internalSupply_ goes to the own battery and chargers.
  const finance = archive.calculation.records[chosen.financeRequestId]?.result as unknown as FinancialResult | undefined, accounts = (finance?.operatingAccounts ?? []).filter(row => row.scopeCode === 'PV' || row.scopeCode === 'WIND');
  const money = (year: number, saved: boolean) => {
    const lines = accounts.map(row => row.years.find(one => one.year === year)?.lines.filter(line => line.kind === 'INCOME' && (line.code === 'avoidedCost') === saved && !line.code.startsWith('internalSupply_')));
    if (accounts.length !== renewable.length || lines.some(rows => !rows || rows.some(line => line.amountCny === null))) return null;
    const sum = whole(lines.flatMap(rows => rows!).reduce((all, line) => all.add(line.amountCny!), Exact.of('0')).mul('100'));
    return sum >= 0 ? sum : null;
  };
  const years = [...result.projection.years].sort((a, b) => a.year - b.year).slice(0, 60).map(row => ({ ppm: row.year === 1 ? million : whole(total(row.months).div(base).mul(String(million))), revenueFen: money(row.year, false), savedFen: money(row.year, true) }));
  const input = (model: 'PV' | 'WIND') => request?.models?.find(row => row.modelCode === model)?.input as Record<string, any> | undefined;
  let resource: Record<string, any> = {};
  try { resource = JSON.parse(input('PV')?.radiation?.metadataCanonicalJson ?? '{}'); } catch { /* Without it the factor stays empty. */ }
  const reference = resource.pvGenerationReference?.status === 'PUBLISHED' ? resource.pvGenerationReference : null, correction = resource.pvIrradianceCorrection?.status === 'AVAILABLE' ? resource.pvIrradianceCorrection : null;
  const watts = whole(renewable.reduce((sum, model) => sum.add(model.physical.capacityKw ?? '0'), Exact.of('0')).mul('1000'));
  return { changed: archive.draftRevision !== draft.revision, body: { source: 'CALCULATION', watts: watts || null, months, yearWh, selfPpm: null, years,
    calculation: { projectId, name: (archive.content.projectName.trim() || '未命名项目').slice(0, 120), savedAt: archive.createdAt, method: result.methodVersion.slice(0, 80), contract: result.contractVersion },
    factors: { pvReferenceHours: short(decimal(reference?.hours ?? correction?.reference?.hours, 10000), 6), pvResourceHours: short(decimal(reference?.resourceHours ?? correction?.baseline?.generationHours, 10000), 6),
      pvCorrection: short(decimal(reference?.correctionRatio ?? correction?.ratio, 100), 8), windCoefficient: short(decimal(input('WIND')?.equipment?.regionalCoefficient, 100), 8) } } };
}

export interface HandForecast { yearKwh: string; self: string; revenue: string; decline: string }
/** A yearly figure without a calculation. The decline is the same share of year 1 every year. */
export function handForecast(form: HandForecast, watts: number | null): ForecastBody | string {
  const year = typed(form.yearKwh, 3, 1e9), self = form.self.trim() ? typed(form.self, 2, 100) : null, decline = form.decline.trim() ? typed(form.decline, 2, 5) : '0', revenue = form.revenue.trim() ? fenOf(form.revenue) : null;
  if (!year || !Number(year)) return '请填写预计的年发电量，要大于 0。';
  if (form.self.trim() && self === null) return '自用比例请填写 0 到 100 之间的数字。';
  if (decline === null) return '每年衰减请填写 0 到 5 之间的数字。';
  if (form.revenue.trim() && revenue === null) return '预计年收入请填写数字，最多两位小数。';
  const lost = Math.round(Number(decline) * 10_000);
  return { source: 'HAND', calculation: null, watts, months: [], yearWh: Math.round(Number(year) * 1000), selfPpm: self === null ? null : Math.round(Number(self) * 10_000), factors: {},
    years: Array.from({ length: lost ? 25 : 1 }, (_, at) => { const ppm = Math.max(0, million - lost * at); return { ppm, revenueFen: revenue === null ? null : Math.round(revenue * ppm / million), savedFen: null }; }) };
}

export const verdictText: Readonly<Record<Verdict, string>> = { SAME: '基本一致', HIGH: '偏高', LOW: '偏低', MUCH_HIGH: '明显偏高', MUCH_LOW: '明显偏低' };
export const verdictTone = (value: Verdict | null) => value === null ? '' : value === 'SAME' ? 'good' : value.startsWith('MUCH') ? 'over' : 'near';
export const causeNames: Readonly<Record<Cause, string>> = { CURTAILED: '限电', FAULT: '故障停机', SHADE: '遮挡', DIRT: '清洗不足', WEATHER: '天气', DATA: '数据不全' };
export const fromNames = { LEDGER: '电量台账', BILL: '电费单', HAND: '手工填写' } as const;
export const share = (ppm: number | null) => ppm === null ? '—' : `${(ppm / 10_000).toFixed(1)}%`;
export const hoursText = (value: number | null) => value === null ? '—' : `${(value / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 小时`;
export const energy = (value: number | null) => value === null ? '—' : kwh(Math.round(value / 1000) * 1000);
export const monthName = (day: string) => monthText(day.slice(0, 7));
export const yearName = (row: Pick<ReviewYear, 'year' | 'from' | 'to'>) => `第 ${row.year} 年（${monthName(row.from)}至${monthName(row.to)}）`;
export function lackText(row: ReviewMonth): string {
  if (row.lack === 'HOURS') return `有约 ${Math.max(1, Math.round(row.missingMinutes / 60)).toLocaleString('zh-CN')} 小时没有记录`;
  return row.lack === 'SURPLUS' ? '电费单里没有上网电量' : row.lack === 'WIND' ? '没有包括风电的发电量' : '';
}
const faults: Readonly<Record<string, string>> = {
  BUILD_REVIEW_NOT_ALLOWED: '只有项目业主或团队负责人、管理员可以这样做。', BUILD_REVIEW_UNKNOWN: '没有找到这一条，请刷新后再看。', BUILD_REVIEW_START: '投运日期不能晚于今天。', BUILD_REVIEW_MONTH_OPEN: '这个月还没有结束，下个月才能填写。',
  BUILD_REVIEW_TOO_MANY: '记录已达到上限，不能再添加。', POST_REVIEW_NO_RESULT: '这个项目还没有保存测算结果，或者改过以后还没有重新测算。请先打开项目测算并保存。', POST_REVIEW_NO_GENERATION: '这个项目没有光伏或风电的发电量，不能用来做后评估。',
  WEB_DESKTOP_ONLY: '这个项目只能在桌面端打开，请在桌面端取预测。', PROJECT_RETIRED: '项目已经退役，只能查看。', PROJECT_UNKNOWN: '没有找到这个项目，可能已不再共享给您。', SESSION_REQUIRED: '登录已过期，请重新登录。', SIGN_IN_REQUIRED: '登录已过期，请重新登录。',
};
export const reviewFault = (reason: unknown) => Object.entries(faults).find(([key]) => String(reason).includes(key))?.[1] ?? '没有成功，请检查网络后再试。';

const plain = (text: string) => text.replace(/[&<>"']/g, sign => `&#${sign.charCodeAt(0)};`);
export const forecastName = (row: Forecast) => row.calculation ? `测算项目「${row.calculation.name}」` : '手工填写';
/** One year of the review as a page to print. Made on this computer; nothing in it is loaded from elsewhere. */
export function reviewPage(project: { name: string; code: string }, review: ProjectReview, year: ReviewYear, chart = ''): string {
  const cells = (tag: string, ...texts: string[]) => `<tr>${texts.map(text => `<${tag}>${plain(text)}</${tag}>`).join('')}</tr>`, fact = (name: string, text: string) => `<div><dt>${plain(name)}</dt><dd>${plain(text)}</dd></div>`;
  const forecast = review.forecasts.find(row => row.id === review.forecastId), months = review.months.filter(row => row.year === year.year);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><title>${plain(project.name)} 后评估</title><style>
@page{size:A4;margin:14mm}*{box-sizing:border-box}body{max-width:860px;margin:0 auto;padding:24px;font:14px/1.6 "Microsoft YaHei","PingFang SC",sans-serif;color:#16263a}h1{margin:0;font-size:22px;text-align:center}.sub{margin:4px 0 16px;text-align:center;color:#5a6b7f}
dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 24px;margin:0 0 14px}dl div{display:flex;gap:10px}dt{flex:none;color:#5a6b7f}dd{margin:0;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}th,td{padding:5px 8px;border:1px solid #c9d5e2;text-align:right}th:first-child,td:first-child{text-align:left}th{background:#f2f6fa}svg{display:block;width:100%;height:auto;margin:10px 0}.note{color:#5a6b7f;font-size:12px}
button{display:block;margin:0 auto 20px;padding:8px 24px;font:inherit;color:#fff;background:#245ba7;border:0;border-radius:8px;cursor:pointer}@media print{body{padding:0}button{display:none}}</style></head><body>
<button type="button" onclick="print()">打印或另存为 PDF</button><h1>项目后评估</h1><p class="sub">${plain(project.name)}（${plain(project.code)}）　${plain(yearName(year))}</p>
<dl>${fact('预测来自', forecast ? `${forecastName(forecast)}，第 ${forecast.version} 版` : '没有选择')}${fact('投运日期', review.startDay ?? '—')}${fact('计入的月份', `${year.counted} 个月`)}${fact('发电结论', year.verdict ? verdictText[year.verdict] : '满 12 个月后给出')}
${fact('实际发电量', energy(year.wh))}${fact('预测发电量', energy(year.forecastWh))}${fact('实际 ÷ 预测', share(year.ratio))}${fact('等效小时（实际 / 预测）', `${hoursText(year.hours)} / ${hoursText(year.forecastHours)}`)}
${fact('自用比例（实际 / 预测）', `${share(year.self)} / ${share(year.forecastSelf)}`)}${fact('已收款', year.fen === null ? '—' : `${yuan(year.fen)}（${year.paidMonths} 个月）`)}${fact('预测收入', year.forecastFen === null ? '—' : yuan(year.forecastFen))}${year.causes.length ? fact('可能的原因', year.causes.map(name => causeNames[name]).join('、')) : ''}${year.note ? fact('说明', year.note) : ''}</dl>${chart && '<p class="note"><span style="color:#9bb0bd">■</span> 预测　<span style="color:#1f6fb5">■</span> 实际（颜色浅的没有计入）　单位：度</p>'}${chart}
<table><thead>${cells('th', '月份', '实际发电量', '预测发电量', '实际 ÷ 预测', '数据来源', '备注')}</thead><tbody>${months.map(row => cells('td', monthName(row.month), energy(row.wh), energy(row.forecastWh), share(row.ratio), row.from ? fromNames[row.from] : '没有数据', [lackText(row), row.lack ? row.included ? '已确认计入' : '没有计入' : ''].filter(Boolean).join('，'))).join('')}</tbody></table>
<p class="note">±${review.bands.nearBps / 100}% 以内为基本一致，相差 ${review.bands.farBps / 100}% 及以上为明显偏高或明显偏低。只比较计入的月份。生成日期 ${review.today}。</p></body></html>`;
}
