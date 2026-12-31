// The content of a 融资资料包 in its canonical form, built from the answers of the project's pages. The server builds the same text
// from its own records (services/platform-api/src/yhcpower_platform/financing/pack.py) and gives out a code only when both are equal.
// services/platform-api/tests/financing_pack.json holds one invented example that both sides must turn into the same text.
// Whole numbers only: Wh, W, 分, millionths, basis points; days as YYYY-MM-DD in Beijing time.

type Row = Readonly<Record<string, any>>;
/** The answers of the pages; `ledger` is null when whoever asks may not read it. */
export type PackAnswers = Readonly<{ project: Row; build: Row; upkeep: Row; sale: Row; review: Row; ledger: Row | null; green: Row }>;
export type PackSource = 'LEDGER' | 'BILL' | 'HAND' | 'NONE';
export type PackSections = Readonly<{
  project: Readonly<{ code: string; name: string; kind: string; place: string; regionCode: string | null; pvW: number; windW: number; storageWh: number }>;
  stages: readonly Readonly<{ stage: string; day: string; late: boolean }>[];
  build: Readonly<{ steps: readonly Readonly<{ name: string; mark: string | null; state: string; done: string | null; confirmed: string | null; files: number }>[];
    grid: readonly Readonly<{ name: string; confirmed: string; files: readonly Readonly<{ name: string; bytes: number; sha256: string }>[] }>[] }>;
  devices: readonly Readonly<{ kind: string; name: string; brand: string; model: string; quantity: number; serials: number; delivered: string | null; warranty: string | null }>[];
  bills: Readonly<{ months: readonly Readonly<{ month: string; state: string; billedFen: number; receivedFen: number; byHand: boolean; issued: string; due: string }>[]; billedFen: number; receivedFen: number; collected: number | null }>;
  shares: readonly Readonly<{ from: string; parties: readonly Readonly<{ name: string; bps: number }>[]; before: readonly Readonly<{ name: string; fen: number | null; bps: number | null }>[] }>[];
  review: Readonly<{ start: string | null; forecast: Readonly<{ version: number; source: string; yearWh: number; watts: number | null }> | null;
    months: readonly Readonly<{ month: string; from: 'LEDGER' | 'BILL' | 'HAND' | null; wh: number | null; selfWh: number | null; missingMinutes: number; lack: string | null; included: boolean; counts: boolean;
      forecastWh: number | null; ratio: number | null; verdict: string | null; fen: number | null; fenFrom: string | null }>[];
    years: readonly Readonly<{ year: number; from: string; to: string; counted: number; full: boolean; wh: number | null; forecastWh: number | null; ratio: number | null; verdict: string | null; causes: readonly string[] }>[] }>;
  ledger: readonly Readonly<{ month: string; days: number; pvWh: number; loadWh: number; boughtWh: number; soldWh: number; estimated: number;
    carbon: Readonly<{ state: string; revision: number; fingerprint: string | null; grams: Readonly<Record<string, number>> | null }> }>[] | null;
  green: readonly Readonly<{ month: string; kind: string; document: string; wh: number; valid: string | null }>[];
  sources: Readonly<Record<PackSource | 'bills' | 'billsByHand', number>>;
}>;

export const packFormat = 'yhc-financing-pack';
const day = (moment: string | null) => moment ? new Date(Date.parse(moment) + 8 * 3600_000).toISOString().slice(0, 10) : null;
const milli = (value: number | null) => Math.floor((value ?? 0) * 1000 + .5);
const pick = (row: Row, ...names: string[]) => Object.fromEntries(names.map(name => [name, row[name]]));

export function monthsBetween(first: string, last: string): string[] {
  const at = (month: string) => +month.slice(0, 4) * 12 + +month.slice(5) - 1;
  return Array.from({ length: Math.max(0, at(last) - at(first) + 1) }, (_, index) => { const month = at(first) + index; return `${Math.floor(month / 12)}-${String(month % 12 + 1).padStart(2, '0')}`; });
}

export function packSections(seen: PackAnswers, first: string, last: string): PackSections {
  const { project, sale, review } = seen, period = monthsBetween(first, last);
  const inside = (month: string) => first <= month && month <= last;
  const within = (rows: readonly Row[]) => rows.filter(row => inside(row.month)).sort((a, b) => a.month < b.month ? -1 : a.month > b.month ? 1 : 0);
  const live = (row: Row) => (row.files as Row[]).filter(file => !file.void);
  const bills = within(sale.bills).filter(row => ['ISSUED', 'CONFIRMED', 'DISPUTED'].includes(row.state))
    .map(row => ({ ...pick(row, 'month', 'state', 'receivedFen', 'byHand'), billedFen: row.totalFen as number, issued: row.issuedOn, due: row.dueOn })) as Row[];
  const sum = (key: string) => bills.reduce((total, row) => total + row[key], 0) as number;
  const billed = sum('billedFen'), received = sum('receivedFen');
  const names = new Map((sale.parties as Row[]).map(row => [row.id, row.name]));
  const versions = [...sale.shares as Row[]].sort((a, b) => a.fromDay < b.fromDay ? -1 : a.fromDay > b.fromDay ? 1 : 0);
  const held = versions.filter((row, at) => row.fromDay.slice(0, 7) <= last && (at + 1 === versions.length || versions[at + 1]!.fromDay > first + '-01'));
  const forecast = (review.forecasts as Row[]).find(row => row.id === review.forecastId) ?? null;
  const reviewed = (review.months as Row[]).filter(row => inside(row.month.slice(0, 7)))
    .map(row => ({ ...pick(row, 'from', 'wh', 'selfWh', 'missingMinutes', 'lack', 'included', 'counts', 'forecastWh', 'ratio', 'verdict', 'fen', 'fenFrom'), month: row.month.slice(0, 7) })) as Row[];
  const ledger = seen.ledger && within(seen.ledger.months).map(row => ({
    month: row.month, days: row.days, pvWh: row.sums.PV, loadWh: row.sums.load, boughtWh: row.sums.IN, soldWh: row.sums.OUT, estimated: row.sums.C,
    carbon: { ...pick(row.carbon, 'state', 'revision', 'fingerprint'), grams: row.carbon.state === 'BOOKED' ? row.carbon.grams : null },
  }));
  const source = new Map<string, string>(reviewed.filter(row => row.from).map(row => [row.month, row.from]));
  for (const row of ledger ?? []) if (!source.has(row.month)) source.set(row.month, 'LEDGER');
  const count = (name: string) => period.filter(month => source.get(month) === name).length;
  const [LEDGER, BILL, HAND] = [count('LEDGER'), count('BILL'), count('HAND')];
  const steps = seen.build.steps as Row[];
  return {
    project: { ...pick(project, 'code', 'name', 'kind', 'place', 'regionCode'), pvW: milli(project.pvKw), windW: milli(project.windKw), storageWh: milli(project.storageKwh) },
    stages: (project.stages as Row[]).map(row => ({ stage: row.stage, day: day(row.openedAt), late: row.late })),
    build: { steps: steps.map(row => ({ name: row.name, mark: row.mark, state: row.state, done: day(row.doneAt), confirmed: day(row.confirmedAt), files: live(row).length })),
      grid: steps.filter(row => row.mark === 'GRID' && row.confirmedAt).map(row => ({ name: row.name, confirmed: day(row.confirmedAt), files: live(row).map(file => pick(file, 'name', 'bytes', 'sha256')) })) },
    devices: (seen.upkeep.devices as Row[]).map(row => ({ ...pick(row, 'kind', 'name', 'brand', 'model', 'quantity'), serials: row.serialCount, delivered: row.deliveredOn, warranty: row.warrantyUntil })),
    // Two large counts multiplied leave the exact range of numbers.
    bills: { months: bills, billedFen: billed, receivedFen: received, collected: billed ? Number((2n * BigInt(received) * 1_000_000n + BigInt(billed)) / (2n * BigInt(billed))) : null },
    shares: held.map(row => ({ from: row.fromDay, parties: (row.parties as Row[]).map(part => ({ name: names.get(part.party) ?? '', bps: part.bps })),
      before: (row.deductions as Row[]).map(part => ({ name: part.name, fen: part.fen ?? null, bps: part.bps ?? null })) })),
    review: { start: review.startDay, forecast: forecast && pick(forecast, 'version', 'source', 'yearWh', 'watts'), months: reviewed,
      years: (review.years as Row[]).filter(row => row.from.slice(0, 7) <= last && row.to.slice(0, 7) >= first)
        .map(row => ({ ...pick(row, 'year', 'counted', 'full', 'wh', 'forecastWh', 'ratio', 'verdict', 'causes'), from: row.from.slice(0, 7), to: row.to.slice(0, 7) })) },
    ledger,
    green: within(seen.green.items).filter(row => !row.void).map(row => ({ ...pick(row, 'month', 'kind', 'document', 'wh'), valid: row.validUntil })),
    sources: { LEDGER, BILL, HAND, NONE: period.length - LEDGER - BILL - HAND, bills: bills.length, billsByHand: bills.filter(row => row.byHand).length },
  } as unknown as PackSections;
}

/** JSON with sorted keys and no spaces: the same content always gives the same text. */
export function canonicalText(value: unknown): string {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw Error('PACK_NUMBER');
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalText).join(',')}]`;
  return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, part]) => `${JSON.stringify(key)}:${canonicalText(part)}`).join(',')}}`;
}
export const packText = (first: string, last: string, sections: PackSections) => canonicalText({ format: packFormat, v: 1, from: first, to: last, sections });
export async function sha256Of(text: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
