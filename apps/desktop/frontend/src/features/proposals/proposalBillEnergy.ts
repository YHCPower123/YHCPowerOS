import { billTouClassification, billTouDailyHours } from '../../application/couplingBillPeriods';
import type { ProposalSection } from './proposalRender';
import { bandEnergyAnalysis, visibleSavedBill } from '../../application/couplingProjection';
import type { ProjectCouplingArchive } from '../../application/projectCouplingContract';
import type { CoupledResult, EnergyBillInput } from '../../application/couplingTypes';

type Workspace = NonNullable<ProjectCouplingArchive['content']['couplingWorkspace']>;
type BillMonth = EnergyBillInput['months'][number];

/** Existing qualified saved-bill projection, also used by the base Excel entry. */
export function proposalCustomerBill(workspace: Workspace): EnergyBillInput {
  return visibleSavedBill(workspace.input.bill,workspace.adopted?.preparation.bill,workspace.input.load);
}

/** Applicability is the saved project's TOU plan, never a global voltage/type guess. */
export function proposalBillBandPrice(bill: EnergyBillInput, month: BillMonth, band: number): string | null {
  return billTouDailyHours(bill.touPlan,month.month)[band] === '0' ? null : month.bandPrices[band] ?? null;
}
export function proposalBillBandEnergy(bill: EnergyBillInput, month: BillMonth, band: number): string | null {
  return billTouDailyHours(bill.touPlan,month.month)[band] === '0' ? null : month.bandKwh[band] ?? null;
}

/** Same frozen bill/load projection as the existing Excel. No distribution or new simulation. */
export function proposalMonthlyBillTable(workspace: Workspace, _actual: CoupledResult): NonNullable<ProposalSection['table']> {
  const display = (value: string | null | undefined) => value == null ? '—' : value;
  const bill=proposalCustomerBill(workspace);
  return { columns: ['月份', ...['尖峰','高峰','平时','低谷','深谷'].map(label=>label+' kWh'), '合计 kWh'],
    rows: bill.months.map(month=>[month.month, ...month.bandKwh.map((_,band)=>display(proposalBillBandEnergy(bill,month,band))), display(month.totalKwh)]) };
}

/** Report historical bill values in preference to the corresponding saved simulation. */
export function proposalBillEnergy(workspace: Workspace, month: BillMonth, actual: CoupledResult): (string | null)[] {
  const { input, adopted } = workspace;
  const prepared = adopted?.preparation;
  const adoptedMonth = prepared?.bill?.months.find(row => row.month === month.month);
  const savedBands = prepared?.energyBands?.find(row => row.month === month.month)?.energyKwh;
  const known = month.bandKwh.map((value, index) => value ?? adoptedMonth?.bandKwh[index] ?? savedBands?.[index] ?? null);
  if (known.every(value => value !== null)) return known;
  const plan = input.bill.touPlan ?? prepared?.bill?.touPlan;
  if (!plan) return known;
  const load = input.load ?? prepared?.load;
  const axis = load?.timestamps ?? actual.timestamps ?? [];
  const values = load?.series.load_kw ?? actual.hourly?.baseLoadKwh ?? [];
  const computed = bandEnergyAnalysis(axis, values, billTouClassification(plan, { ...input.common, countryCode: plan.context.countryCode }, axis),
    load?.origin === 'GENERATED' ? load.series : undefined);
  const savedMonth = load ? computed.find(row => row.month === month.month)
    : computed.find(row => row.month.slice(5) === month.month.slice(5));
  return known.map((value, index) => value ?? savedMonth?.energyKwh[index] ?? null);
}
