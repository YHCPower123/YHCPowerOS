import type { CarbonGrams, LedgerFlows, LedgerProof } from '../../../domain/src/powerLedger';

export type MeterRole = 'PV' | 'IN' | 'OUT' | 'CHARGE' | 'DISCHARGE' | 'LOAD';
export type RightKind = 'PV' | 'STORAGE' | 'LOAD';
export type ProjectKind = 'CI' | 'GROUND' | 'WIND' | 'STORAGE' | 'CHARGING' | 'HOUSEHOLD' | 'MIXED';
export type LedgerFacts = Readonly<{ id: string; code: string; name: string; kind: ProjectKind; place: string; pvKw: number; windKw: number; storageKwh: number; sample: boolean }>;
export type LedgerListed = LedgerFacts & Readonly<{ until: number | null; meters: number; hasRight: boolean; pvWh: number; loadWh: number; days: number; owner?: string | null; ownerId?: string | null }>;
export type LedgerSums = LedgerFlows & Readonly<Record<MeterRole | 'load' | 'greenLoad' | 'A' | 'B' | 'C', number>>;
export type LedgerParty = Readonly<{ company: string; name: string; checked: boolean }>;
export type LedgerRight = Readonly<{ from: number; energy: Readonly<Partial<Record<RightKind, Readonly<{ basis: string; parties: readonly (LedgerParty & Readonly<{ share: number }>)[] }>>>> }>;
export type Compared = Readonly<{ measured: number; billed: number; difference: number; fits: boolean }>;
export type GreenUse = Readonly<{ kind: 'CERT_SOLD' | 'CERT_USED'; wh: number; document: string }>;
/** Carbon of a month. Until it is BOOKED `state` says what is still missing, and `grams` are what it comes to so far. */
export type LedgerCarbon = Readonly<{ state: 'BOOKED' | 'OPEN' | 'GAPS' | 'ESTIMATES' | 'BILL' | 'BILL_DIFFERS' | 'GREEN' | 'FACTOR'; revision: number; fingerprint: string | null; body: string | null;
  factors: readonly string[]; grams: CarbonGrams | null; green: readonly GreenUse[]; parties: readonly (LedgerParty & Readonly<{ amount: keyof CarbonGrams; grams: number }>)[] }>;
export type LedgerMonth = Readonly<{ month: string; days: number; sums: LedgerSums; parties: readonly (LedgerParty & Readonly<{ kind: RightKind; wh: number }>)[]; bill: Readonly<{ bought: Compared; sold: Compared }> | null; carbon: LedgerCarbon }>;
export type LedgerDay = Readonly<{ day: string; revision: number; records: number; closed: boolean; outside: boolean; sums: LedgerSums }>;
export type LedgerMeter = Readonly<{ role: MeterRole; name: string; meterNo: string; ratio: number; readingWh: number | null; checkedUntil: string | null }>;
export type LedgerDetail = Readonly<{ project: LedgerFacts; meters: readonly LedgerMeter[]; rights: readonly LedgerRight[]; months: readonly LedgerMonth[]; days: readonly LedgerDay[] }>;
/** The content of one signed record. */
export type LedgerRecord = Readonly<{ seq: number; from: number; to: number; how: 'READ' | 'LATE' | 'GUESS'; grade: 'A' | 'B' | 'C'; load: number; disPv: number; replaces: number | null;
  meters: Readonly<Partial<Record<MeterRole, readonly [number, number]>>>; flows: LedgerFlows }>;
export type LedgerTrace = Readonly<{ project: string; record: LedgerRecord; right: LedgerRight }>;
/** Where the page gets its data: the account's address on the desktop, the admin's in the admin site. */
export type LedgerPort = Readonly<{ project: (id: string) => Promise<LedgerDetail>; day: (id: string, day: string) => Promise<LedgerProof>; trace: (id: string, role: MeterRole, wh: number) => Promise<LedgerTrace> }>;
