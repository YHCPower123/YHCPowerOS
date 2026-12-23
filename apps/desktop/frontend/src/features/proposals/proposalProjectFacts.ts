import { gridCapacityWording, installedPowerKw, monthlyAnnualEnergy, ruleSafetyRatio } from '../../application/gridCapacity';
import { billAnnualTotal, billAnnualUsage } from '../../application/couplingBill';
import { withEstimatedTransformer } from '../../application/couplingProjection';
import type { CoupledRequest } from '../../application/couplingTypes';
import { Exact } from '../../application/economicDecimal';
import type { ProjectCouplingArchive } from '../../application/projectCouplingContract';

type ProjectFact = Readonly<{ value: string | null; status: 'MISSING' | 'ESTIMATED' | 'MEASURED_INPUT'; source: string }>;
const inputValue = (value: string | null | undefined, source: string, estimated = false): ProjectFact =>
  value == null ? { value: null, status: 'MISSING', source }
    : { value, status: estimated ? 'ESTIMATED' : 'MEASURED_INPUT', source };

export function proposalPhysicalRequest(archive: ProjectCouplingArchive): Partial<CoupledRequest> | undefined {
  return archive.calculation.records[archive.calculation.selection.actual.physicalRequestId]?.boundRequest?.payload as Partial<CoupledRequest> | undefined;
}

function fullYearTotal(values: readonly (string | null)[] | undefined): string | null {
  return values?.length === 8760 && values.every(value => value !== null)
    ? values.reduce<Exact>((sum, value) => sum.add(value!), Exact.of('0')).text() : null;
}

/** Read only the frozen project and the physical request selected by this archive. */
export function proposalProjectFacts(archive: ProjectCouplingArchive) {
  const input = archive.content.couplingWorkspace?.input;
  if (!input) throw Error('PROPOSAL_SNAPSHOT_INVALID');
  const common = input.common;
  const billTotal = input.bill.userEnergyEntered ? billAnnualTotal(input.bill) : null;
  const request = proposalPhysicalRequest(archive);
  const generatedLoad = input.load?.origin === 'GENERATED'
    ? request?.baseLoadKwh ?? input.load.series?.load_kw : undefined;
  const generatedAnnual = fullYearTotal(generatedLoad);
  const billUsage = billAnnualUsage(input.bill, generatedLoad);
  const effective = withEstimatedTransformer(common, billUsage?.kwh, common.capacityRule ? installedPowerKw(input.models, input.modelInputs) : null);
  const adoptedHourlyLoad = input.load && input.load.origin !== 'GENERATED' ? input.load.series?.load_kw : undefined;
  const adoptedHourlyAnnual = fullYearTotal(adoptedHourlyLoad);
  const monthlyInputAnnual = common.monthlyEnergyKwh?.length === 12 && common.monthlyEnergyKwh.every(value => value !== null)
    ? common.monthlyEnergyKwh.reduce<Exact>((sum, value) => sum.add(value!), Exact.of('0')).text() : null;
  const hasGeneratedRequest = input.load?.origin === 'GENERATED' && request?.baseLoadKwh !== undefined;
  const annual = billUsage?.kwh ?? generatedAnnual ?? (hasGeneratedRequest ? null : adoptedHourlyAnnual ?? common.annualEnergyKwh ?? monthlyInputAnnual ??
    (common.monthlyReferenceEnergyKwh != null ? monthlyAnnualEnergy(common, common.monthlyReferenceEnergyKwh) : null));
  const wording = gridCapacityWording(common);
  const estimated = common.transformerCapacityKva === null;
  const estimateAtRun = estimated && common.gridImportLimitKw === null && request?.gridImportLimitKw != null
    ? Exact.of(request.gridImportLimitKw).div(common.transformerSafetyRatio ?? ruleSafetyRatio(common)).text()
    : effective.transformerCapacityKva;
  const transformerSource = estimated ? common.projectType === 'UTILITY_SCALE' && common.capacityRule ? '本次装机容量和升压站档位规则' : `本次用电量和${wording.name}档位规则` : '本次测算保存的项目容量';
  return {
    capacityWording: wording,
    annualKwh: inputValue(annual,
      billUsage?.origin === 'SIMULATED' || (billTotal === null && generatedAnnual !== null) ? '本次测算采用的模拟全年负荷'
        : billTotal !== null ? '已采用的完整账单'
        : adoptedHourlyAnnual !== null ? '本次测算采用的小时负荷' : '本次测算保存的项目用电量',
      billUsage?.origin === 'SIMULATED' || (billTotal === null && generatedAnnual !== null)
        || (billTotal === null && adoptedHourlyAnnual === null && common.annualEnergyKwh === null && monthlyInputAnnual === null)),
    transformerKva: inputValue(estimateAtRun, transformerSource, estimated),
    importLimitKw: inputValue(request?.gridImportLimitKw ?? effective.gridImportLimitKw, '保存的测算输入', estimated),
    exportLimitKw: inputValue(request?.gridExportLimitKw ?? common.gridExportLimitKw, '保存的测算输入'),
  };
}
