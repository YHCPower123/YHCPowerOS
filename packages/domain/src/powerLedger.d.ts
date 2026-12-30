export type LedgerFlows = Readonly<Record<'pvLoad' | 'pvCharge' | 'pvOut' | 'disLoad' | 'disOut' | 'gridLoad' | 'gridCharge', number>>;
export type LedgerCheck = Readonly<{ key: 'signature' | 'chain' | 'flows' | 'right' | 'root' | 'factor' | 'amount' | 'days'; title: string; ok: boolean | null; detail: string }>;
export type LedgerVerdict = Readonly<{ ok: boolean | null; project: string; day: string; closed: boolean; devices: readonly string[]; root: string | null; records: number; kwh: number; checks: readonly LedgerCheck[] }>;
export type LedgerProof = Readonly<{ format: string; version: number; project: string; day: string; root: string | null; revision: number;
  keys: readonly Readonly<{ id: string; algorithm: string; publicKey: string }>[]; rights: readonly string[];
  records: readonly Readonly<{ body: string; key: string; signature: string }>[] }>;
export function fingerprint(text: string): Promise<string>;
export function allocate(energy: Readonly<Record<string, number>>, store: readonly [number, number], efficiency: number, capacity: number): { flows: LedgerFlows; load: number; disPv: number; store: [number, number] };
export function rootOf(fingerprints: readonly string[]): Promise<string>;
export function verifyDay(proof: unknown): Promise<LedgerVerdict>;
/** Whole grams of CO2: what was bought by the province's average, the same less green certificates by the market factor, PV used on site, PV sold. */
export type CarbonGrams = Readonly<Record<'use' | 'market' | 'onSite' | 'sold', number>>;
export type CarbonFactor = Readonly<{ area: string; scope: 'AVERAGE' | 'MARKET'; gramsPerMwh: number; year: number | null; source: string; published: string | null; release: string | null }>;
/** A booked month. Days as [day, fingerprint, Wh bought, Wh of PV used on site, Wh of PV sold]. */
export type CarbonBody = Readonly<{ project: string; month: string; revision: number; average: string; market: string; days: readonly (readonly [string, string, number, number, number])[];
  green: readonly (readonly ['CERT_SOLD' | 'CERT_USED', number, string])[]; grams: CarbonGrams }>;
export type CarbonProof = Readonly<{ format: 'yhc-carbon-month'; version: 1; fingerprint: string; body: string; factors: readonly string[] }>;
export function tonneOf(body: CarbonBody, gramsPerMwh: number, amount: 'use' | 'onSite' | 'sold', number: number): Readonly<{ grams: number; wh: number; days: readonly Readonly<{ day: string; wh: number }>[] }> | null;
export function verifyMonth(proof: unknown, days?: readonly LedgerProof[]): Promise<LedgerVerdict>;
