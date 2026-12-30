import type { LedgerRecord, MeterRole, ProjectKind, RightKind } from './types';

export const kindNames: Readonly<Record<ProjectKind, string>> = { CI: '工商业', GROUND: '集中式光伏', WIND: '风电', STORAGE: '储能电站', CHARGING: '充电站', HOUSEHOLD: '户用', MIXED: '综合能源' };
export const rightNames: Readonly<Record<RightKind, string>> = { PV: '发电', STORAGE: '储能放电', LOAD: '用电' };
export const roleNames: Readonly<Record<MeterRole, string>> = { PV: '发电', IN: '从电网买入', OUT: '卖给电网', CHARGE: '储能充电', DISCHARGE: '储能放电', LOAD: '用电' };
export const gradeNames = { A: '甲', B: '乙', C: '丙' } as const;
export const gradeTexts = { A: '按时直接读表', B: '事后补读或更正', C: '估算，等待更正' } as const;

const whole = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }), two = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Wh as [number, unit]; large amounts in 万 kWh. */
export function energy(wh: number): [string, string] {
  const kwh = wh / 1000;
  return Math.abs(kwh) >= 100_000 ? [two.format(kwh / 10_000), '万 kWh'] : [Math.abs(kwh) >= 1000 ? whole.format(kwh) : two.format(kwh), 'kWh'];
}
export const energyText = (wh: number) => energy(wh).join(' ');
export const kwhText = (wh: number) => two.format(wh / 1000);
export const percent = (part: number, all: number) => all ? `${(part / all * 100).toFixed(1)}%` : '—';
export const shareText = (share: number) => `${share / 100}%`;
export const timeOf = (at: number) => new Date((at + 8 * 3600) * 1000).toISOString().slice(11, 16);
/** The end of a day reads 24:00, not 00:00. */
export const endOf = (at: number) => timeOf(at) === '00:00' ? '24:00' : timeOf(at);
export const dayOf = (at: number) => new Date((at + 8 * 3600) * 1000).toISOString().slice(0, 10);
export const dayText = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;
export const monthText = (month: string) => `${month.slice(0, 4)}年${Number(month.slice(5, 7))}月`;
export const capacity = (p: { pvKw: number; windKw: number; storageKwh: number }) => [[p.pvKw, '光伏', 'kW', '兆瓦'], [p.windKw, '风电', 'kW', '兆瓦'], [p.storageKwh, '储能', 'kWh', '兆瓦时']]
  .flatMap(([value, name, small, large]) => value ? [`${name} ${Number(value) >= 10_000 ? `${Number(value) / 1000} ${large}` : `${value} ${small}`}`] : []).join('，');

/** What the meter that is asked about did in this record, and where that electricity went or came from. */
export function partsOf(role: MeterRole, record: LedgerRecord): { name: string; wh: number }[] {
  const f = record.flows, given = f.disLoad + f.disOut, green = given ? record.disPv : 0;
  const parts = { PV: [['现场直接用掉', f.pvLoad], ['存进储能', f.pvCharge], ['卖给电网', f.pvOut]], IN: [['现场用掉', f.gridLoad], ['存进储能', f.gridCharge]],
    OUT: [['来自光伏', f.pvOut], ['来自储能', f.disOut]], CHARGE: [['来自光伏', f.pvCharge], ['来自电网', f.gridCharge]],
    DISCHARGE: [['原来是光伏电', green], ['原来是电网电', given - green]], LOAD: [['来自光伏', f.pvLoad], ['来自储能', f.disLoad], ['来自电网', f.gridLoad]] }[role] as [string, number][];
  return parts.map(([name, wh]) => ({ name, wh })).filter(p => p.wh > 0);
}
/** Whose electricity a meter counts. What is bought belongs to the user, what is sold to the owner of the plant. */
export const ownerOf: Readonly<Record<MeterRole, RightKind>> = { PV: 'PV', IN: 'LOAD', OUT: 'PV', CHARGE: 'STORAGE', DISCHARGE: 'STORAGE', LOAD: 'LOAD' };

const three = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const tonneText = (grams: number) => (grams >= 1e9 ? two : three).format(grams / 1e6);
export const carbonNames = { use: '用电排放', market: '用电排放（扣除绿证后）', onSite: '光伏现场用掉，少排的碳', sold: '光伏卖给电网，少排的碳' } as const;
export const greenNames = { CERT_SOLD: '绿证已卖出或转出', CERT_USED: '买入绿证并已使用' } as const;
export const carbonStates = { BOOKED: '已记账', OPEN: '这个月还没有结束，下面是到目前为止的估算', GAPS: '电量记录有缺口，补齐以后记账', ESTIMATES: '还有估算的电量，更正以后记账', BILL: '等电网账单核对以后记账',
  BILL_DIFFERS: '电量和电网账单相差超过 0.5%，核对清楚以后记账', GREEN: '绿证对应的电量比实际电量还多，请核对', FACTOR: '还没有所在省份的排放因子' } as const;
