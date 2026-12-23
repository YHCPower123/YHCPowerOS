import { gridCapacityWording } from '../../application/gridCapacity';
import { proposalProjectFacts, proposalPhysicalRequest as pinnedPhysicalRequest } from './proposalProjectFacts';
import {proposalBillingCards} from './proposalBilling';
import { proposalClimateSection } from "./proposalClimate";
import { proposalEquipmentSection,proposalConfigurationModels } from './proposalEquipment';
import { proposalCustomerBill, proposalMonthlyBillTable, proposalBillBandPrice, proposalBillBandEnergy } from './proposalBillEnergy';
import { billTouClassification, billTouPeriods, billTouTiers } from '../../application/couplingBillPeriods';
import { calendarMonthLabel,calendarMonths } from '../../application/couplingPeriods';
import { chartAxisTicks, chartBandCells, chartCalendar } from '../../application/chartTime';
import { analysisBandLabels, analysisStatistics, analysisTimeline, type AnalysisMeasure } from '../../application/couplingAnalysisProjection';
import { financialSummary } from '../../application/financialSummary';
import { cooperationNames, financialNumber, operatingModelName, ownerPrice, ownerRows, periodStatement } from '../../application/financialOperatingReport';
import { couplingRunPriceChart, couplingRunPrices, projectKeyMetrics, seriesPeriodIndices } from '../../application/couplingProjection';
import type { CoupledRequest, KeyMetricName } from '../../application/couplingTypes';
import type { FinancialOperatingAccount, FinancialOperatingLine, FinancialPerspective, FinancialRequest } from '../../application/financialTypes';
import { Exact } from '../../application/economicDecimal';
import type { ProjectCouplingArchive } from '../../application/projectCouplingContract';
import type { projectProposalData } from './proposalDocument';
import { proposalSettings, type OpenProposal, type ProposalProjectCompany } from './proposalModels';
import { proposalFinanceSheet } from './proposalWorkbook';
import type { ProposalPreviewSheet } from './proposalPreview';
import type { ProposalDocument, ProposalSection } from './proposalRender';

const metrics = {
  annualKwh: ['年用电量', 'kWh', '本次采用的年用电起点；已核实的完整账单优先'],
  transformerKva: ['变压器容量', 'kVA', '本项目容量；缺少实录时采用当次测算的系统预估'],
  importLimitKw: ['电力进口上限', 'kW', '计入变压器安全比例后，本次测算采用的最大用电功率'],
  exportLimitKw: ['允许上网功率', 'kW', '本次测算采用的上网功率上限，实际以现场并网条件为准'],
  storageKw: ['储能功率', 'kW', '本次储能实际计算的装机功率'],
  storageKwh: ['储能容量', 'kWh', '本次储能实际计算的装机电量'],
  dailyCycles: ['日均充放次数', '次/日', '首年等效完整循环次数除以 365'],
  storageChargeKwh: ['首年充电量', 'kWh', '联合运行逐月储能充电量合计'],
  storageDischargeKwh: ['首年放电量', 'kWh', '联合运行逐月储能对外放电量合计'],
  totalInvestmentCny: ['总投资', '元', '资方口径的全投资现金流期初总流出'],
  projectIrr: ['全投资 IRR', '%', '资方口径全投资内部收益率'],
  equityIrr: ['资本金 IRR', '%', '资方口径资本金内部收益率'],
  projectNpv: ['全投资净现值', '元', '按本次测算折现率折现的全投资净现值'],
  projectDynamicPayback: ['全投资动态回收期', '年', '折现后的累计净现金流收回初始投资所需年限'],
} as const;

type MetricId = keyof typeof metrics;
type Status = 'MEASURED_INPUT' | 'ESTIMATED' | 'MODEL_RESULT' | 'NOT_CALCULATED' | 'MISSING' | 'NOT_APPLICABLE'
  | 'NOT_RECOVERED_WITHIN_HORIZON' | 'NO_IRR' | 'MULTIPLE_OR_AMBIGUOUS_IRR';
type MetricValue = Readonly<{ value: string | null; status: Status; source: string }>;
const statusLabels: Record<Status, string> = {
  MEASURED_INPUT: '项目录入', ESTIMATED: '系统预估，待核实', MODEL_RESULT: '系统测算',
  NOT_CALCULATED: '未测算', MISSING: '待补资料', NOT_APPLICABLE: '不适用',
  NOT_RECOVERED_WITHIN_HORIZON: '运营期内未回收', NO_IRR: '无有效 IRR', MULTIPLE_OR_AMBIGUOUS_IRR: 'IRR 无唯一值',
};

export type StorageProposalPurpose = 'BRIEFING' | 'REVIEW';
type Photos = NonNullable<ProposalSection['photos']>;
export type StorageProposalPresentation = {
  renders?: Photos;
  diagrams?: Photos;
  investor?: { name: string; logo?: string; introduction: string; cases: { name: string; description: string }[] };
  project?: ProposalProjectCompany;
};
type SavedResult = ReturnType<typeof projectProposalData>;
type StorageResult = Pick<SavedResult, 'actual' | 'finance'>;
export type ProposalReportDay = { month: number | null; day: string };
type StorageSnapshot = Readonly<{
  projectName: string;
  coverFacts: readonly string[];
  basis: FinancialPerspective;
  values: Readonly<Record<MetricId, MetricValue>>;
  sections: readonly { module: StorageProposalModule | 'overview'; full: ProposalSection }[];
  sheets: ProposalPreviewSheet[];
  branding?: NonNullable<ProposalDocument['branding']>;
}>;

const resultSource = '源和储已保存联合运行及资方财务结果';
const missing = (source: string): MetricValue => ({ value: null, status: 'MISSING', source });
export function storageResultFacts(archive: ProjectCouplingArchive, result: StorageResult, basis: FinancialPerspective = 'INVESTOR') {
  const input = archive.content.couplingWorkspace?.input;
  if (!input) throw Error('PROPOSAL_SNAPSHOT_INVALID');
  const storage = result.actual.models.find(model => model.modelCode === 'STORAGE');
  const savedMetrics = projectKeyMetrics(result.actual, result.finance).values;
  function kernel(id: KeyMetricName): MetricValue {
    const market = result.finance.cashViews?.find(view => view.scopeCode === 'COMBINED');
    const datum = basis !== 'MARKET' ? savedMetrics[id] : id === 'projectDynamicPayback' ? market?.metrics.projectPayback
      : id === 'projectIrr' || id === 'equityIrr' || id === 'projectNpv' ? market?.metrics[id]
      : id === 'totalInvestmentCny' ? market?.tables.flatMap(table => table.rows).find(row => row.lineId === 'cash.total_investment')?.cells[0]
      : savedMetrics[id];
    if (!datum || datum.value === null) {
      const status = datum?.status;
      return { value: null, status: status === 'COMPLETE' || !status ? 'MISSING' : status, source: resultSource };
    }
    return { value: id === 'projectIrr' || id === 'equityIrr' ? Exact.of(datum.value).mul('100').text() : datum.value,
      status: 'MODEL_RESULT', source: resultSource };
  }
  const installed = (value: string | null | undefined): MetricValue =>
    value == null ? missing(resultSource) : { value, status: 'MODEL_RESULT', source: resultSource };
  return {
    ...proposalProjectFacts(archive),
    storageKw: installed(storage?.physical.capacityKw), storageKwh: installed(storage?.physical.capacityKwh),
    dailyCycles: kernel('dailyCycles'), storageChargeKwh: kernel('storageChargeKwh'), storageDischargeKwh: kernel('storageDischargeKwh'),
    totalInvestmentCny: kernel('totalInvestmentCny'), projectIrr: kernel('projectIrr'), equityIrr: kernel('equityIrr'),
    projectNpv: kernel('projectNpv'), projectDynamicPayback: kernel('projectDynamicPayback'),
  } satisfies Record<MetricId, MetricValue>;
}

const textValue = (value: string | null | undefined, places = 2) =>
  value == null ? '未测算' : Exact.of(value).n === 0n ? '0.' + '0'.repeat(places) : financialNumber(value, places);
const numberValue = (value: string | null | undefined) => value == null ? null : Number(value);
function sumValues(values: readonly (string | null)[]): string | null {
  if (!values.length || values.some(value => value === null)) return null;
  return values.reduce<Exact>((sum, value) => sum.add(value!), Exact.of('0')).text();
}

function lineTotal(lines: readonly FinancialOperatingLine[], codes: readonly string[], field: 'amountCny' | 'quantity') {
  return sumValues(lines.filter(line => codes.includes(line.code)).map(line => line[field]));
}

const chargeCosts = ['gridPurchase', 'internalPurchase_PV', 'internalPurchase_WIND'];
const dischargeIncome = ['avoidedCost', 'storageGridSale', 'storageFixedSettlement', 'actualSupplyContract'];

function operatingReport(actual: StorageResult['actual'], accounts: readonly FinancialOperatingAccount[]) {
  return actual.models.map(({ modelCode }) => {
    const name = operatingModelName(modelCode) ?? modelCode;
    const { months, years } = analysisStatistics(actual, modelCode);
    const measures = months[0]?.measures ?? years[0]?.measures ?? [];
    const storage = modelCode === 'STORAGE';
    const account = accounts.find(row => row.scopeCode === modelCode);
    const costs = (month: string) => {
      const lines = account?.firstYearMonths?.find(row => row.month === month)?.lines ?? [];
      const amount = lineTotal(lines, chargeCosts, 'amountCny');
      const quantity = lineTotal(lines, chargeCosts, 'quantity');
      return [amount !== null && quantity !== null && Exact.of(quantity).n !== 0n
        ? Exact.of(amount).div(quantity).text() : '—', lineTotal(lines, dischargeIncome, 'amountCny') ?? '—'];
    };
    return {
      name,
      monthly: { title: name + '首年运行', table: {
        columns: ['月份', ...measures.map(item => item.label + '（kWh）'), ...(storage ? ['充电均价（元/kWh）', '放电收益（元）'] : [])],
        rows: months.map(month => [month.month, ...month.measures.map(item => item.total ?? '—'), ...(storage ? costs(month.month) : [])]),
      } },
      chart: { title: name + '首年月度电量', unit: 'kWh', kind: 'bar' as const,
        labels: months.map(month => calendarMonthLabel(month.month)),
        ...(modelCode === 'PV' || storage ? { monthlyAnalysis: {
          months, bands: analysisBandLabels(actual.projection.firstYearStatistics?.classification.mode),
        } } : {}),
        series: measures.map(item => ({ name: item.label, values: months.map(month =>
          numberValue(month.measures.find(measure => measure.key === item.key)?.total)) })),
      },
      totals: measures.flatMap(item => {
        const total = sumValues(years.map(year => year.measures.find(measure => measure.key === item.key)?.total ?? null));
        return [{ label: name + '累计' + item.label, value: total === null ? '未测算' : total + ' kWh' }];
      }),
    };
  });
}
const tariffBands = ['尖峰', '高峰', '平时', '低谷', '深谷'];
const operatingKinds = { INCOME: '收入', EXPENSE: '支出', POTENTIAL: '潜在收入', OWNER: '业主收益' } as const;
const operatingMeasures = { quantity: '电量', price: '单价', amount: '金额', mode: '合作模式' } as const;

function customerOperatingSheets(actual: StorageResult['actual'], models: readonly ('PV' | 'STORAGE')[]): ProposalPreviewSheet[] {
  const statistics = models.map(model => analysisStatistics(actual, model));
  const bands = analysisBandLabels(actual.projection.firstYearStatistics?.classification.mode);
  function measureRows(columns: readonly { measures: AnalysisMeasure[] }[], prefix: string) {
    return (columns[0]?.measures ?? []).flatMap((measure, index) => [
      [prefix + '总' + measure.label, 'kWh', ...columns.map(col => numberValue(col.measures[index]?.total))],
      ...bands.map((band, bandIndex) => [
        prefix + band.label + (measure.bandLabel ?? measure.label), 'kWh',
        ...columns.map(col => numberValue(col.measures[index]?.bands[bandIndex])),
      ]),
      ...(measure.sources ?? []).map(source => [source.label, 'kWh',
        ...columns.map(col => numberValue(col.measures[index]?.sources?.find(item => item.key === source.key)?.value))]),
    ]);
  }
  const prefix = (model: 'PV' | 'STORAGE') => models.length > 1 ? operatingModelName(model) ?? '' : '';
  const months = statistics[0]?.months ?? [];
  const years = statistics[0]?.years ?? [];
  return [
    { name: '首年月度运行', columns: ['电量', '单位', ...months.map(month => calendarMonthLabel(month.month))], unitColumn: 1,
      rows: statistics.flatMap((stat, i) => measureRows(stat.months, prefix(models[i]!))) },
    { name: '运营期逐年运行', columns: ['电量', '单位', ...years.map(year => '第' + year.year + '年')], unitColumn: 1,
      rows: statistics.flatMap((stat, i) => measureRows(stat.years, prefix(models[i]!))) },
  ];
}

function operatingStatementSheet(statement: ReturnType<typeof periodStatement>, name: string): ProposalPreviewSheet {
  const rows = (Object.keys(operatingKinds) as (keyof typeof operatingKinds)[]).flatMap(kind => {
    const lines = statement.rows.filter(row => row.kind === kind);
    if (!lines.length) return [];
    return [
      ...lines.map(row => [row.label, operatingMeasures[row.measure], row.unit,
        ...row.cells.map(value => row.text ? value : numberValue(value))]),
      [operatingKinds[kind] + '合计', '金额', '元', ...(statement.totals[kind] ?? []).map(numberValue)],
    ];
  });
  return { name, columns: ['项目', '指标', '单位', ...statement.columns.map(col => col.label)], unitColumn: 2, rows };
}

function adoptedBillMonth(opened: OpenProposal) {
  const bill = opened.archive.content.couplingWorkspace?.input.bill.months ?? [];
  const saved = proposalSettings(opened).selectedMonth;
  return bill.find(row => Number(row.month.slice(5, 7)) === saved)
    ?? [...bill].reverse().find(row => row.bandPrices.some(value => value !== null));
}

export function proposalReportPeriod(opened: OpenProposal, actual: StorageResult['actual'], choice?: ProposalReportDay) {
  const bill = opened.archive.content.couplingWorkspace?.input.bill.months ?? [];
  const { days, months } = chartCalendar((actual.timestamps ?? []).filter((_, index) =>
    numberValue(actual.hourly?.baseLoadKwh?.[index]) !== null));
  const monthOf = (value: string) => Number(value.slice(5, 7));
  const monthOptions = [...new Set([...bill.map(row => row.month), ...months].map(monthOf))].sort((a, b) => a - b);
  const adopted = adoptedBillMonth(opened);
  const month = choice?.month != null && monthOptions.includes(choice.month) ? choice.month
    : adopted ? monthOf(adopted.month) : days[0] ? monthOf(days[0]) : monthOptions.at(-1) ?? null;
  const dayOptions = days.filter(date => monthOf(date) === month);
  const day = choice?.day && dayOptions.includes(choice.day) ? choice.day : dayOptions[0] ?? '';
  return { monthOptions, month, dayOptions, day };
}

export function makeStorageSnapshotV1(
  opened: OpenProposal, result: StorageResult, presentation: StorageProposalPresentation = {}, choice?: ProposalReportDay,
  basis: FinancialPerspective = 'INVESTOR',
): StorageSnapshot {
  const archive = opened.archive;
  if (opened.proposal.projectVersionId !== archive.projectVersionId) throw Error('PROPOSAL_SNAPSHOT_INVALID');
  const values = storageResultFacts(archive, result, basis);
  const workspace = archive.content.couplingWorkspace!;
  const { input } = workspace;
  const configuredModels=proposalConfigurationModels(archive.content,result.actual.models,pinnedPhysicalRequest(archive));
  const common = input.common;
  const settings = proposalSettings(opened);
  const project = presentation.project ?? settings;
  const regions = workspace.adopted?.preparation.regions ?? [];
  const location = [...new Set([common.provinceObjectId, common.cityObjectId, common.countyObjectId]
    .flatMap(id => regions.find(region => region.regionObjectId === id)?.displayName ?? []))].join(' / ');
  const loadSource = workspace.editor?.factoryLoad ? `全厂逐时实测（${workspace.editor.factoryLoad.measuredHours} 小时；接入 ${workspace.editor.factoryLoad.connectedMeterNumbers?.length??0} 个计量点）`
    : input.load?.origin === 'GENERATED' ? '按用电量与排班估算'
    : input.load ? '项目录入' : '待补';
  const schedule = input.bill.loadPolicy?.defaultParameters?.productionSettings?.shiftType;
  const evaluation = result.finance.evaluation;
  const years = result.actual.projection.operatingYears ?? evaluation?.operatingYears ?? 0;
  const customerBill=proposalCustomerBill(workspace);
  const bill = customerBill.months;
  const referenceMonth = adoptedBillMonth(opened);
  const period = proposalReportPeriod(opened, result.actual, choice);
  const selectedMonth = bill.find(row => Number(row.month.slice(5, 7)) === period.month);
  const adoptedBill = workspace.adopted?.preparation.bill;
  const energyBands = selectedMonth?.bandKwh.map((_,band)=>proposalBillBandEnergy(customerBill,selectedMonth,band)) ?? [];
  const peak = selectedMonth && proposalBillBandPrice(customerBill,selectedMonth,1), valley = selectedMonth && proposalBillBandPrice(customerBill,selectedMonth,3);
  const spread = peak != null && valley != null ? Exact.of(peak).sub(valley).text() : null;
  const capacityWording = gridCapacityWording(archive.content.couplingWorkspace?.input.common);
  const metricText = (id: MetricId): readonly [string, string, ...string[]] => id === 'transformerKva' ? [capacityWording.size, capacityWording.unit] : metrics[id];
  const metric = (id: MetricId) => {
    const [defaultLabel, unit] = metricText(id), entry = values[id];
    const label = basis !== 'MARKET' ? defaultLabel : id === 'projectDynamicPayback' ? '全投资回收期'
      : id === 'projectNpv' ? '全投资净收入' : defaultLabel;
    const suffix = entry.status === 'ESTIMATED' ? '（系统预估，待核实）' : '';
    return { label, value: entry.value === null ? statusLabels[entry.status] : entry.value + ' ' + unit + suffix };
  };
  const finance = (basis === 'MARKET' ? result.finance.cashViews : result.finance.views)?.find(view => view.scopeCode === 'COMBINED');
  const summary = financialSummary(finance, evaluation, undefined, false, basis === 'MARKET');
  const financeCard = (id: string) => {
    const datum = summary.find(item => item.key === id)!;
    const value = datum.value === '-' ? (datum.unit ? '0.00' : '不适用') : datum.value === '待补' ? '未测算' : datum.value;
    return { label: datum.label, value: [value, datum.unit].filter(Boolean).join(' ') };
  };
  const accounts = result.finance.operatingAccounts ?? [];
  const first = periodStatement(accounts, 'COMBINED', false, years);
  const lifetime = periodStatement(accounts, 'COMBINED', true, years);
  const owners = ownerRows(accounts, 'COMBINED', true);
  const currency = (value: string | null | undefined) => value == null ? '未测算' : value + ' 元';
  const ownerAmount = (statement: typeof first) =>
    currency(statement.rows.some(row => row.kind === 'OWNER') ? statement.totals.OWNER?.at(-1) : null);
  const ownerLines = owners.map(row => [row.fromYear === row.toYear ? '第' + row.fromYear + '年' :
    '第' + row.fromYear + '–' + row.toYear + '年', cooperationNames[row.mode] ?? '待确认',
    ownerPrice(row), currency(row.amountCny)]);
  const cooperationCards = [
    { label: '合作模式', value: [...new Set(owners.map(row => cooperationNames[row.mode] ?? '待确认'))].join(' / ') || '待确认' },
    { label: '结算条件', value: [...new Set(owners.map(ownerPrice).filter(value => value !== '-'))].join(' / ') || '待确认' },
    financeCard('firstRevenue'), financeCard('firstProfit'), { label: '用电方首年收益', value: ownerAmount(first) },
  ];
  const hasStorage = result.actual.models.some(model => model.modelCode === 'STORAGE');
  const pv = result.actual.models.find(model => model.modelCode === 'PV');
  const pvStorage = hasStorage && pv !== undefined && result.actual.models.length === 2;
  const operations = hasStorage ? customerOperatingSheets(result.actual, pvStorage ? ['PV', 'STORAGE'] : ['STORAGE']) : [];
  const operationReports = operatingReport(result.actual, accounts);
  const requestId = archive.calculation.selection.actual.financeRequestId;
  const request = archive.calculation.records[requestId]?.request?.payload as FinancialRequest | undefined;
  const configurationFinancial = { title: '模块参数配置', table: {
    columns: ['模块', '产品选型', '配置容量', '投资单价', '投资总价'],
    rows: configuredModels.map(({ modelCode, physical }) => {
      const fields = workspace.adopted?.preparation.physicalFields?.[modelCode] ?? [];
      const labels = fields.filter(field => /productId$/i.test(field.key)).flatMap(field =>
        field.options?.find(option => option.value === input.modelInputs[modelCode]?.[field.key])?.label ?? []);
      const storage = modelCode === 'STORAGE';
      const investment = request?.ledger.accounts.find(account => account.scopeCode === modelCode)?.investment.grossCny;
      const capacity = storage ? physical.capacityKwh : physical.capacityKw;
      const unitPrice = investment != null && capacity != null && Exact.of(capacity).n !== 0n
        ? Exact.of(investment).div(Exact.of(capacity).mul('1000')).text() + (storage ? ' 元/Wh' : modelCode === 'PV' ? ' 元/Wp' : ' 元/W') : '未测算';
      return [operatingModelName(modelCode) ?? modelCode, [...new Set(labels)].join(' / ') || '待补资料',
        physical.capacityKw != null ? textValue(physical.capacityKw) + (modelCode === 'PV' ? ' kWp' : ' kW') +
          (physical.capacityKwh == null ? '' : ' / ' + textValue(physical.capacityKwh) + ' kWh') : '未测算',
        unitPrice, currency(investment)];
    }),
  } };
  const configuration = proposalEquipmentSection(archive.content, result.actual.models,
    Object.fromEntries(result.actual.models.map((model,index)=>[model.modelCode,configurationFinancial.table.rows[index]![3]!])), undefined,
    Object.fromEntries(result.actual.models.map((model,index)=>[model.modelCode,configurationFinancial.table.rows[index]![4]!])),pinnedPhysicalRequest(archive));
  const cashSheets = [
    ...(first.monthlyAvailable ? [operatingStatementSheet(first, '首年收支')] : []),
    ...(lifetime.rows.length ? [operatingStatementSheet(lifetime, '运营期收支')] : []),
    ...(finance?.tables ?? []).map(table => ({
      name: table.label, columns: ['科目', '单位', '建设期', ...Array.from({ length: years }, (_, i) => '第' + (i + 1) + '年')], unitColumn: 1,
      rows: table.rows.map(row => [row.label, row.unit, ...Array.from({ length: years + 1 }, (_, i) => {
        const cell = row.cells[i];
        return cell?.status === 'COMPLETE' ? numberValue(cell.value) : cell?.status === 'NOT_APPLICABLE' ? '不适用' : null;
      })]),
    })),
  ];
  const monthTable = selectedMonth ? {
    columns: ['档位', '时段', '用电量\nkWh', '电价\n元/kWh'],
    rows: tariffBands.map((name, i) => [name, (customerBill.touPlan ? billTouPeriods(customerBill.touPlan, selectedMonth.month) : [])
      .filter(period => period.tierCode === billTouTiers[i]).map(period => {
        const hour = (minute: number) => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
        return hour(period.startMinute) + '–' + hour(period.endMinute);
      }).join('\n') || '—', energyBands[i] ?? '—',
      proposalBillBandPrice(customerBill,selectedMonth,i) == null ? '—' : proposalBillBandPrice(customerBill,selectedMonth,i)!]),
  } : undefined;
  const charts: NonNullable<ProposalSection['charts']> = [];
  const daily: ProposalSection = { title: '单日耦合运行' };
  if (period.day) {
    const timeline = analysisTimeline(result.actual, result.actual.models.map(model => model.modelCode));
    const indexes = seriesPeriodIndices(timeline.timestamps, 'DAY', period.day);
    const labels = indexes.map(i => timeline.timestamps[i]!.slice(11, 16));
    const series = timeline.lines.map(line => ({ name: line.label, values: indexes.map(i => numberValue(line.values[i])) }));
    const dayLabel = calendarMonthLabel(period.day.slice(0, 7)) + Number(period.day.slice(8, 10)) + '日';
    charts.push({ title: dayLabel + ' 用电负荷', unit: 'kW', kind: 'line', labels,
      series: [{ name: '用电负荷', values: indexes.map(i => numberValue(result.actual.hourly.baseLoadKwh[i])) }] });
    if (series.slice(1).some(line => line.values.some(value => value !== null))) {
      const request = pinnedPhysicalRequest(archive);
      const sources = Object.values(workspace.adopted?.sources?.valuations ?? {});
      const prices = request?.valuation && request.timestamps && request.requestId
        ? couplingRunPriceChart(couplingRunPrices(result.actual, request as CoupledRequest), sources) : null;
      const plan = input.bill.touPlan ?? adoptedBill?.touPlan;
      const classification = request?.statisticalBasis?.classification
        ?? (plan ? billTouClassification(plan, { ...common, countryCode: plan.context.countryCode }, timeline.timestamps) : null);
      daily.charts = [{ title: dayLabel + ' 单日耦合运行', unit: 'kW', kind: 'line', labels, series,
        simulationTimeline: {
          colors: timeline.lines.map(line => line.color),
          keys: timeline.lines.map(line => line.key),
          hourLabels: chartAxisTicks(timeline.timestamps, indexes, 1100, true).map(tick => tick.label),
          bands: chartBandCells(timeline.timestamps, indexes, { timestamps: timeline.timestamps, classification }, true),
          price: prices ? { name: prices.label, values: indexes.map(i => numberValue(prices.prices[i])) } : null,
        },
      }];
    }
  }
  const renders = presentation.renders ?? [];
  const diagrams = presentation.diagrams ?? [];
  const investor = presentation.investor;
  const companyLines = [
    project.owner.trim() && '项目企业名称 ' + project.owner.trim(),
    project.industry?.trim() && '所属行业 ' + project.industry.trim(),
    project.introduction.trim(),
  ].filter((line): line is string => !!line);
  const overview = { title: '基本信息与效果图', metricColumns:4 as const, metrics: [
    { label: '项目地点', value: location || '待补资料' }, metric('transformerKva'), ...proposalBillingCards(customerBill,input.common),
  ], ...(companyLines.length ? { afterMetrics: { title: '用电企业简介', lines: companyLines } } : {}) };
  const energy = { title: '用电与电价', metrics: [metric('annualKwh'),
    { label: '典型月份', value: period.month == null ? '待补' : period.month + '月' },
    { label: '峰谷价差', value: spread == null ? '未测算' : spread + ' 元/kWh' },
  ], ...(workspace.editor?.factoryLoad ? {paragraphs:['负荷来源：'+loadSource+'。']} : {}), ...(monthTable ? { table: monthTable } : {}) };
  const operationCharts = operationReports.map(report => report.chart).filter(chart => chart.labels.length);
  const operation = { title: '首年运行', metrics: hasStorage
    ? [metric('storageChargeKwh'), metric('storageDischargeKwh'), metric('dailyCycles')] : [] };
  const lifecycle = { title: '运营期汇总', metrics: [
    { label: '运营期', value: years ? textValue(String(years)) + ' 年' : '未测算' },
    financeCard('totalRevenue'), financeCard('totalProfit'), { label: '用电方运营期收益', value: ownerAmount(lifetime) },
  ] };
  const cooperation = { title: '合作模式与双方收益', metrics: cooperationCards };
  const investment = { title: '关键投资指标',
    ...(values.projectIrr.value!==null&&values.projectDynamicPayback.value!==null?{paragraphs:[
      (basis==='MARKET'?'市场口径':'资方口径')+'下，全投资 IRR 为 '+textValue(values.projectIrr.value)+'%，'+
      (basis==='MARKET'?'回收期':'动态回收期')+'为 '+textValue(values.projectDynamicPayback.value)+' 年。',
    ]}:{}),metrics: [metric('totalInvestmentCny'), metric('projectIrr'), metric('projectDynamicPayback')] };
  const systems = { title: '系统实现图' };
  const about = { title: '投资方与案例' };
  const frozenRequest=pinnedPhysicalRequest(archive);
  const climate = proposalClimateSection(frozenRequest);
  // Input and result are different facts. Only compare matching frozen sources.
  const storage=frozenRequest?.models?.find(m=>m.modelCode==='STORAGE');
  const specified=storage?.modelCode==='STORAGE'?storage.input?.capacityKwh:null;
  const calculated=result.actual.models.find(m=>m.modelCode==='STORAGE')?.physical.capacityKwh;
  const distinctStorageInput=specified&&specified===input.modelInputs.STORAGE?.capacityKwh&&calculated&&
    /^\d{1,24}(?:\.\d{1,4})?$/.test(specified)&&Exact.of(specified).compare(calculated)!==0
    ?specified:null;
  const pvKw=pv?.physical.capacityKw;
  const capacityNotes=[
    ...(pvKw&&/\.\d{2}\d*[1-9]/.test(pvKw)?['光伏装机容量 '+pvKw+' kW。']:[]),
    ...(distinctStorageInput?['储能输入容量 '+distinctStorageInput+' kWh，专业测算采用 '+calculated+' kWh。']:[]),
  ];
  const configurationSummary=configuredModels.map(model=>(operatingModelName(model.modelCode)??model.modelCode)+' '+
    (model.physical.capacityKw==null?'—':textValue(model.physical.capacityKw)+(model.modelCode==='PV'?' kWp':' kW'))+
    (model.modelCode==='STORAGE'&&model.physical.capacityKwh!=null?' / '+textValue(model.physical.capacityKwh)+' kWh':'')).join('；');
  const coverFacts=[configurationSummary,...(cooperationCards[0]!.value!=='待确认'?['合作模式：'+cooperationCards[0]!.value]:[]),...(location?['项目地点：'+location]:[])];
  const chartMonths=calendarMonths(bill);
  const financeRows=finance?.tables.flatMap(table=>table.rows)??[];
  const cashflowRow=financeRows.find(row=>row.lineId===(basis==='MARKET'?'cash.net_cashflow':'project_cf.net_cashflow')&&row.unit==='元');
  const cashflowCharts:NonNullable<ProposalSection['charts']>=cashflowRow?.cells.some(cell=>cell.status==='COMPLETE'&&cell.value!==null)?[{
    title:'项目净现金流',unit:'元',kind:'line',compact:true,labels:cashflowRow.cells.map((_,i)=>i===0?'建设期':'第'+i+'年'),
    series:[{name:'全投资净现金流',values:cashflowRow.cells.map(cell=>cell.status==='COMPLETE'?numberValue(cell.value):null)}],
  }]:[];
  const annualFinanceSeries=[
    [basis==='MARKET'?'cash.income':'pl.operating_revenue_tax_inclusive','年度收入及节省电费'],
    [basis==='MARKET'?'cash.operating_net':'pl.net_profit',basis==='MARKET'?'年度经营净现金收入':'年度净利润'],
  ].flatMap(([id,name])=>{const row=financeRows.find(row=>row.lineId===id&&row.unit==='元');return row?[{name:name!,values:Array.from({length:years},(_,i)=>row.cells[i+1]?.status==='COMPLETE'?numberValue(row.cells[i+1]!.value):null)}]:[]}).filter(series=>series.values.some(value=>value!==null));
  const sections: StorageSnapshot['sections'] = [
    { module: 'overview', full: { title:'决策摘要', metrics:[metric('totalInvestmentCny'),metric('projectIrr'),financeCard('firstRevenue'),{label:'用电方首年收益',value:ownerAmount(first)}],
      paragraphs:[
        '项目概况：'+(project.owner.trim()||archive.content.projectName)+(location?'，位于'+location:'')+'。',
        '配置要点：'+configurationSummary+'。',
        ...capacityNotes,
        '实施建议：结合现场接入条件复核设备布置与合同边界，确认投资报价和用能条件后推进设计。',
      ] } },
    { module: 'overview', full: { ...overview, photos: renders } },
    { module: 'configuration', full: configuration },
    ...(climate ? [{ module: 'configuration' as const, full: climate }] : []),
    { module: 'energy', full: { ...energy, charts } },
    { module: 'energy', full: { title:'月度用电量',table:proposalMonthlyBillTable(workspace,result.actual),
      paragraphs:['破折号表示该月未适用或资料不足的档位，保留有效的零用电量。'],
      charts:[{title:'月度分时用电构成',unit:'kWh',kind:'bar',labels:chartMonths.map(month=>calendarMonthLabel(month.month)),
        series:tariffBands.map((name,i)=>({name,values:chartMonths.map(month=>numberValue(proposalBillBandEnergy(customerBill,month,i)))}))}] } },
    { module: 'energy', full: { title: '月度电价', table: { columns: ['月份', ...tariffBands.map(name => name + ' 元/kWh')],
      rows: bill.map(month => [month.month, ...month.bandPrices.map((_,i) => {const price=proposalBillBandPrice(customerBill,month,i);return price == null ? '—' : price})]) },
      paragraphs:['各月峰谷价差与用电时段共同影响项目运行收益。'],
      charts:[{title:'月度峰谷价差',unit:'元/kWh',kind:'line',labels:chartMonths.map(month=>calendarMonthLabel(month.month)),series:[{name:'峰谷价差',values:chartMonths.map(month=>{
        const peak=proposalBillBandPrice(customerBill,month,1),valley=proposalBillBandPrice(customerBill,month,3);
        return peak==null||valley==null?null:numberValue(Exact.of(peak).sub(valley).text());
      })}]}] } },
    { module: 'cooperation', full: { ...cooperation,
      ...(ownerLines.length ? { table: { columns: ['适用期', '合作模式', '结算条件', '用电方收益'], rows: ownerLines } } : {}) } },
    { module: 'investment', full: { title:investment.title, investmentOverview:{
      models:configurationFinancial.table.rows.map(row=>({name:row[0]!,capacity:row[2]!,price:row[3]!})),
      groups:[
        {title:'投资与融资',keys:['constructionInvestment','constructionInterest','constructionFunding','equityFunding','loan']},
        {title:'运营收支',keys:['firstRevenue','firstCost','firstProfit','firstInterest','totalRevenue','totalProfit']},
        {title:'投资回报',keys:['projectNpv','projectIrr','equityIrr','projectDynamicPayback','equityDynamicPayback','operatingYears','discount']},
      ].map(group=>({title:group.title,items:group.keys.flatMap(key=>{
        const item=summary.find(item=>item.key===key);return item?[{label:item.label,value:item.value==='-'?'—':item.value,unit:item.unit}]:[];
      })})),
    }} },
    ...(cashflowCharts.length?[{module:'investment' as const,full:{title:'投资现金流',charts:cashflowCharts}}]:[]),
    { module: 'operations', full: { ...operation, details: operationReports.map(report => report.monthly).filter(detail => detail.table.rows.length),
        charts: operationCharts } },
    ...(daily.charts ? [{ module: 'operations' as const, full: daily }] : []),
    { module: 'lifecycle', full: { ...lifecycle, metrics: [...lifecycle.metrics, ...operationReports.flatMap(report => report.totals)],
      ...(annualFinanceSeries.length?{charts:[{title:'年度经营表现',unit:'元',kind:'line' as const,compact:true,labels:Array.from({length:years},(_,i)=>'第'+(i+1)+'年'),series:annualFinanceSeries}]}:{}) } },
    ...(diagrams.length ? [{ module: 'systems' as const, full: { ...systems, photos: diagrams } }] : []),
    { module: 'about', full: { ...about, paragraphs: [
        ...(investor ? [investor.name, investor.introduction, ...investor.cases.map(item => item.name + ' · ' + item.description)].filter(Boolean) : ['投资方待确认']),
        ...(!investor?.cases.length ? ['未提供经确认可对外展示的项目案例，本方案不引用样例案例或图片。'] : []),
      ] } },
  ];

  const parameter = (group: string, id: MetricId) => {
    const [name, unit] = metricText(id), { value, status } = values[id];
    return [group, name + (status === 'ESTIMATED' ? '（系统预估，待核实）' : ''), unit, numberValue(value)];
  };
  const params: ProposalPreviewSheet = { name: '测算参数', columns: ['类目', '名称', '单位', '值'], unitColumn: 2, rows: [
    ['基础信息', '项目名称', '', archive.content.projectName], ['基础信息', '项目地点', '', location || '待补'],
    parameter('基础信息', 'annualKwh'), parameter('基础信息', 'transformerKva'),
    ...(pvStorage ? [['设备', '光伏装机容量', 'kW', numberValue(pv.physical.capacityKw)]] : []),
    parameter('设备', 'storageKw'),
    ...(distinctStorageInput ? [
      ['设备', '储能输入容量', 'kWh', numberValue(distinctStorageInput)],
      ['设备', '储能计算容量', 'kWh', numberValue(calculated)],
    ] : [parameter('设备', 'storageKwh')]),
    ...(referenceMonth ? referenceMonth.bandPrices.flatMap((price, i) => price == null ? [] : [
      ['电价', calendarMonthLabel(referenceMonth.month) + ' ' + tariffBands[i], '元/kWh', numberValue(price)],
    ]) : []),
    ['负荷', '负荷数据', '', loadSource], ...(schedule ? [['负荷', '生产排班', '', schedule]] : []),
    ...cooperationCards.slice(0, 2).map(card => ['合作', card.label, '', card.value]),
    parameter('投资', 'totalInvestmentCny'), ['投资', '运营年限', '年', years || null],
    ['投资', '折现率', '%', numberValue(evaluation?.discountRate)],
  ] };
  const workbookFinance = pvStorage ? [proposalFinanceSheet(finance?.tables ?? [], basis)] : cashSheets;
  return { projectName: archive.content.projectName, coverFacts,basis, values, sections, sheets: [params, ...operations, ...workbookFinance],
    ...(investor ? { branding: { name: investor.name, ...(investor.logo ? { logo: investor.logo } : {}) } } : {}) };
}


export const storageProposalModules = [
  ['energy', '用电与电价'], ['configuration', '模块配置'], ['cooperation', '合作模式与双方收益'],
  ['investment', '关键投资指标'], ['operations', '首年运行与单日耦合'], ['lifecycle', '运营期汇总'],
  ['systems', '系统实现图'], ['about', '投资方与案例'],
] as const;

export type StorageProposalModule = typeof storageProposalModules[number][0];
export const defaultStorageProposalOrder = storageProposalModules.map(([id]) => id);

export function validStorageProposalOrder(value: unknown): value is StorageProposalModule[] {
  return Array.isArray(value) && value.length === defaultStorageProposalOrder.length &&
    new Set(value).size === value.length && value.every(item => defaultStorageProposalOrder.includes(item));
}

export function storageProposalDocument(
  snapshot: StorageSnapshot, _purpose: StorageProposalPurpose, order?: readonly StorageProposalModule[],
): ProposalDocument {
  const rank = (module: StorageProposalModule | 'overview') => module === 'overview'
    ? -1 : (order ?? defaultStorageProposalOrder).indexOf(module);
  const sections = [...snapshot.sections].sort((a, b) => rank(a.module) - rank(b.module));
  return {
    title: snapshot.projectName + ' · 项目方案',
    versionLabel: '项目方案' + ' · ' + (snapshot.basis === 'MARKET' ? '市场口径' : '资方口径'),
    coverFacts:[...snapshot.coverFacts],
    sections: sections.map(section => section.full),
    ...(snapshot.branding ? { branding: snapshot.branding } : {}),
  };
}

export function storageProposalWorkbook(snapshot: StorageSnapshot, _purpose?: StorageProposalPurpose): ProposalPreviewSheet[] {
  return snapshot.sheets;
}
