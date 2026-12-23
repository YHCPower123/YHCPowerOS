import { expect, it } from "vitest";
import { emptyBill } from "../../application/couplingProjection";
import { makeProposalDocument, projectProposalData } from "./proposalDocument";
import { emptyProposalSettings, type OpenProposal } from "./proposalModels";
import { proposalProjectFacts } from './proposalProjectFacts';

it.each([
  ['PV', 'STORAGE', 'CHARGING'],
  ['WIND', 'PV', 'STORAGE', 'CHARGING'],
])('uses saved effective energy and transformer facts for %j without mutating saved input', (...models) => {
  const bill = emptyBill('2026-11');
  bill.userEnergyEntered = true;
  bill.months[0]!.reportedTotalKwh = '150000';
  const opened = { proposal: { number: 1, basis: 'INVESTOR', projectVersionId: 'saved' }, archive: {
    content: { projectName: '合成冻结项目', couplingWorkspace: { input: { bill,
      common: { energyInputMode: 'MONTHLY_ENERGY', annualEnergyKwh: null, monthlyEnergyKwh: Array(12).fill(null),
        transformerCapacityKva: null, gridImportLimitKw: null, transformerSafetyRatio: '0.9' },
      load: { origin: 'GENERATED', series: { load_kw: Array(8760).fill('200') } }, models,
    } } }, calculation: { selection: { actual: { financeRequestId: 'finance', physicalRequestId: 'physical' } },
      records: { physical: { boundRequest: { payload: { gridImportLimitKw: '720', baseLoadKwh: Array(8760).fill('200') } } } } },
  } } as unknown as OpenProposal;
  const result = { actual: { models: [], projection: { years: [] } }, finance: { views: [] } } as unknown as ReturnType<typeof projectProposalData>;
  const before = JSON.stringify([opened, result]);
  const document = makeProposalDocument(opened, result, emptyProposalSettings(), { id: 'v6', name: 'V6', version: 1 });
  expect(document.sections[0]!.metrics!.slice(0, 2)).toEqual([
    { label: '模拟年用电量', value: '1,752,000.00 kWh' },
    { label: '变压器', value: '800.00 kVA · 系统预估，待核实' },
  ]);
  expect(JSON.stringify([opened, result])).toBe(before);
});

it('keeps measured zero distinct from missing project energy and transformer facts', () => {
  const opened = { proposal: { number: 1, basis: 'INVESTOR', projectVersionId: 'saved' }, archive: {
    content: { projectName: '合成零值', couplingWorkspace: { input: { bill: emptyBill('2026-11'),
      common: { annualEnergyKwh: '0', monthlyEnergyKwh: [], transformerCapacityKva: '0' } } } },
    calculation: { selection: { actual: { financeRequestId: 'finance' } }, records: {} },
  } } as unknown as OpenProposal;
  const result = { actual: { models: [], projection: { years: [] } }, finance: { views: [] } } as unknown as ReturnType<typeof projectProposalData>;
  const document = makeProposalDocument(opened, result, emptyProposalSettings(), { id: 'v6', name: 'V6', version: 1 });
  expect(document.sections[0]!.metrics!.slice(0, 2)).toEqual([
    { label: '年用电量', value: '0 kWh' }, { label: '变压器', value: '0 kVA' },
  ]);
});

it('reports the adopted generated year rather than typical month times twelve when no bill was entered', () => {
  const opened = { proposal: { number: 1, basis: 'INVESTOR', projectVersionId: 'saved' }, archive: {
    content: { projectName: '合成典型月', couplingWorkspace: { input: { bill: emptyBill('2026-11'),
      common: { energyInputMode: 'MONTHLY_ENERGY', annualEnergyKwh: null, monthlyReferenceEnergyKwh: '150000',
        monthlyEnergyKwh: Array(12).fill(null), transformerCapacityKva: null, gridImportLimitKw: null, transformerSafetyRatio: '0.9' },
      load: { origin: 'GENERATED', series: { load_kw: [] } },
    } } }, calculation: { selection: { actual: { financeRequestId: 'finance', physicalRequestId: 'physical' } },
      records: { physical: { boundRequest: { payload: { gridImportLimitKw: '720', baseLoadKwh: Array(8760).fill('200') } } },
        otherRun: { boundRequest: { payload: { gridImportLimitKw: '9000', baseLoadKwh: Array(8760).fill('999') } } } } },
  } } as unknown as OpenProposal;
  const result = { actual: { models: [], projection: { years: [] } }, finance: { views: [] } } as unknown as ReturnType<typeof projectProposalData>;
  const before = JSON.stringify(opened);
  const document = makeProposalDocument(opened, result, emptyProposalSettings(), { id: 'v6', name: 'V6', version: 1 });
  expect(document.sections[0]!.metrics![0]).toEqual({ label: '模拟年用电量', value: '1,752,000.00 kWh' });
  expect(JSON.stringify(opened)).toBe(before);
});

it.each([{ values: Array(8759).fill('200') }, { values: Array(8760).fill(null) }])('does not replace an incomplete adopted year with monthly planning values', ({ values }) => {
  const opened = { proposal: { number: 1, basis: 'INVESTOR', projectVersionId: 'saved' }, archive: {
    content: { projectName: '合成缺小时', couplingWorkspace: { input: { bill: emptyBill('2026-11'),
      common: { annualEnergyKwh: null, monthlyEnergyKwh: Array(12).fill('150000'), transformerCapacityKva: '800' },
      load: { origin: 'GENERATED', series: { load_kw: [] } },
    } } }, calculation: { selection: { actual: { financeRequestId: 'finance', physicalRequestId: 'physical' } },
      records: { physical: { boundRequest: { payload: { baseLoadKwh: values } } } } },
  } } as unknown as OpenProposal;
  const result = { actual: { models: [], projection: { years: [] } }, finance: { views: [] } } as unknown as ReturnType<typeof projectProposalData>;
  const document = makeProposalDocument(opened, result, emptyProposalSettings(), { id: 'v6', name: 'V6', version: 1 });
  expect(document.sections[0]!.metrics![0]).toEqual({ label: '年用电量', value: '待补 kWh' });
});

it('keeps the confirmed full-year bill source when generated load is also saved', () => {
  const bill = emptyBill('2026-11'); bill.userEnergyEntered = true;
  bill.months = bill.months.map(month => ({ ...month, reportedTotalKwh: '125000' }));
  const archive = { content: { couplingWorkspace: { input: { bill,
    common: { annualEnergyKwh: null, monthlyEnergyKwh: [], transformerCapacityKva: '800' },
    load: { origin: 'GENERATED' } } } },
    calculation: { selection: { actual: { physicalRequestId: 'physical' } },
      records: { physical: { boundRequest: { payload: { baseLoadKwh: Array(8760).fill('200') } } } } },
  } as unknown as OpenProposal['archive'];
  expect(proposalProjectFacts(archive).annualKwh).toEqual({ value: '1500000', status: 'MEASURED_INPUT', source: '已采用的完整账单' });
});

it("uses twelve confirmed bill totals in the proposal when the energy starting point is empty", () => {
  const bill = emptyBill("2026-01");
  bill.userEnergyEntered = true;
  bill.months = bill.months.map(row => ({ ...row, reportedTotalKwh: "125000" }));
  const opened = {
    proposal: { number: 1, basis: "INVESTOR", projectVersionId: "saved" },
    archive: {
      content: { projectName: "账单项目", couplingWorkspace: {
        input: { bill, common: { annualEnergyKwh: null, monthlyEnergyKwh: Array(12).fill(null), transformerCapacityKva: "2960" } },
      } },
      calculation: { selection: { actual: { financeRequestId: "finance" } }, records: {} },
    },
  } as unknown as OpenProposal;
  const result = {
    actual: { models: [], projection: { years: [] } },
    finance: { views: [] },
  } as unknown as ReturnType<typeof projectProposalData>;
  const document = makeProposalDocument(opened, result, emptyProposalSettings(),
    { id: "brief-v1", name: "简版方案", version: 1 });
  expect(document.sections[0]?.metrics?.[0]).toEqual({ label: "年用电量", value: "1,500,000.00 kWh" });
  expect(document).toEqual(makeProposalDocument(opened, result, emptyProposalSettings(),
    { id: 'brief-v1', name: '简版方案', version: 1, level: 'DETAILED' }));
});

it('does not label an eleven-month subtotal as a full operating year', () => {
  const months = Array.from({ length: 11 }, (_, i) => ({ month: `2026-${String(i+1).padStart(2,'0')}`,
    generationKwh: { PV: { numerator: i === 0 ? '0' : '123', denominator: '1' } } }));
  const opened = { proposal: { number: 1, basis: 'INVESTOR', projectVersionId: 'saved' }, archive: {
    content: { projectName: '缺月归档', couplingWorkspace: { input: { bill: emptyBill('2026-01'),
      common: { monthlyEnergyKwh: [], transformerCapacityKva: null }, models: [] } } },
    calculation: { selection: { actual: { financeRequestId: 'finance' } }, records: {} } } } as unknown as OpenProposal;
  const result = { actual: { models: [{ modelCode: 'PV', physical: { capacityKw: '100', capacityKwh: null } }],
    period: { start: '2026-01-01T00:00:00', endExclusive: '2027-01-01T00:00:00' },
    projection: { years: [{ year: 1, months }] } }, finance: { views: [] } } as unknown as ReturnType<typeof projectProposalData>;
  const before = JSON.stringify(result);
  const document = makeProposalDocument(opened, result, emptyProposalSettings(), { id: 'v6', name: 'V6', version: 1 });
  expect(document.sections.find(section => section.title === '首年运营')!.metrics![0]!.value).toBe('待补 kWh');
  expect(document.sections.find(section => section.title === '首年月度运营')!.table!.periodMonths).toHaveLength(12);
  expect(document.sections.find(section => /年运营及收益/.test(section.title))!.table!.rows[0]![1]).toBe('待补');
  expect(JSON.stringify(result)).toBe(before);
});
