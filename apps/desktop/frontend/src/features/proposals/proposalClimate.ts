import type { CoupledRequest } from '../../application/couplingTypes';
import { Exact } from '../../application/economicDecimal';
import { financialNumber } from '../../application/financialOperatingReport';
import type { ProposalSection } from './proposalRender';

function decimal(value: unknown): Exact | null {
  if (typeof value !== 'string' && typeof value !== 'number' || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0) return null;
  let text = String(value);
  const scientific = /^(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(text);
  if (scientific) {
    const digits = scientific[1]! + (scientific[2] ?? ''), point = scientific[1]!.length + Number(scientific[3]);
    text = point <= 0 ? '0.' + '0'.repeat(-point) + digits : point >= digits.length
      ? digits + '0'.repeat(point - digits.length) : digits.slice(0, point) + '.' + digits.slice(point);
  }
  try { return Exact.of(text); } catch { return null; }
}

/** Presentation only: read the frozen effective request, never fetch/guess a climate source. */
export function proposalClimateSection(request: Partial<CoupledRequest> | undefined): ProposalSection | undefined {
  const solar = request?.models?.find(model => model.modelCode === 'PV');
  const wind = request?.models?.find(model => model.modelCode === 'WIND');
  if (!solar && !wind) return;
  const references = [
    ...(solar?.input.radiation?.reference ? [{ name: '光伏', reference: solar.input.radiation.reference }] : []),
    ...(wind?.input.sources?.weather ? [{ name: '风电', reference: wind.input.sources.weather }] : []),
  ];
  if (!references.length) return;
  const override = solar ? request?.climateOverride?.series.ghi_w_m2 : undefined;
  const paragraphs: string[] = [];
  const overrides = request?.climateOverride?.series;
  const overriddenFields = [override ? '水平面辐照' : '', wind && overrides?.wind_speed_m_s ? '风速' : ''].filter(Boolean);
  if (overriddenFields.length) paragraphs.push(`用户录入覆盖：${overriddenFields.join('、')}。`);
  if (overrides?.temperature_c) paragraphs.push('气温：用户录入并存档，本次光伏/风电计算未采用。');
  const radiation = solar?.input.radiation, timestamps = solar?.input.timestamps;
  const values = override ?? radiation?.ghi;
  if (!timestamps?.length || !values || timestamps.length !== values.length || radiation?.unit !== 'W/m2') {
    return paragraphs.length ? { title: '气候资源', paragraphs } : undefined;
  }
  const months = new Map<string, { sum: Exact; valid: number; stamps: Set<string> }>();
  timestamps.forEach((stamp, index) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:00:00$/.test(stamp)) return;
    const monthNumber = Number(stamp.slice(5, 7)), day = Number(stamp.slice(8, 10)), hour = Number(stamp.slice(11, 13));
    const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][monthNumber - 1];
    if (!days || day < 1 || day > days || hour > 23) return;
    const month = stamp.slice(0, 7), row = months.get(month) ?? { sum: Exact.of('0'), valid: 0, stamps: new Set<string>() };
    if (row.stamps.has(stamp)) return;
    row.stamps.add(stamp);
    const value = decimal(values[index]);
    if (value !== null) { row.sum = row.sum.add(value); row.valid++; }
    months.set(month, row);
  });
  const rows = [...months].sort(([left], [right]) => left.localeCompare(right)).map(([month, row]) => {
    // The saved business axis is 365 × 24, including in leap-numbered years.
    const expected = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(month.slice(5, 7)) - 1]! * 24;
    const value = row.valid === expected && row.stamps.size === expected ? row.sum.div('1000') : null;
    return { month, value, coverage: `${row.valid}/${expected}` };
  });
  paragraphs.push('月度水平面总辐照量反映各月可利用的太阳能资源；资料不足的月份以破折号表示。');
  const chartRows=[...rows].sort((a,b)=>Number(a.month.slice(5))-Number(b.month.slice(5)));
  return { title: '气候资源', paragraphs,
    table: { columns: ['月份', '水平面辐照 kWh/m²'], rows: rows.map(row => [row.month, row.value === null ? '—' : row.value.n===0n?'0.00':financialNumber(row.value.text(), 2)]) },
    charts: [{ title: '月度水平面总辐照量', unit: 'kWh/m²', labels: chartRows.map(row => Number(row.month.slice(5))+'月'),
      series: [{ name: override ? '用户提供辐照' : '水平面辐照', values: chartRows.map(row => row.value === null ? null : Number(row.value.text())) }] }],
  };
}
