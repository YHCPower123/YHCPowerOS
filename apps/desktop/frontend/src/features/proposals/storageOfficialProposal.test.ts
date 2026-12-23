import {proposalTableDisplay} from '../../../../../../packages/ui-components/src/proposal-preview/proposalDisplay';
import { expect, it } from 'vitest';
import { proposalBillEnergy } from './proposalBillEnergy';
import type { ProjectBillTou } from '../../application/couplingBillPeriods';
import { pvClassificationAxis } from '../../application/pvGenerationClassification';
import { emptyBill } from '../../application/couplingProjection';
import type { OpenProposal } from './proposalModels';
import { defaultStorageProposalOrder, makeStorageSnapshotV1, storageProposalDocument, storageProposalWorkbook } from './storageOfficialProposal';
import { renderProposalHtml } from './proposalRender';
import { paginateProposal, proposalPageText } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';

it('renders the same frozen values and qualifications in both formats and both reading orders', () => {
  const opened = {
    settings: { owner: '东莞样本企业', industry: '制造业', introduction: '项目企业介绍', selectedMonth: null, photos: [] },
    proposal: { proposalId: 'proposal-1', number: 1, basis: 'INVESTOR', projectVersionId: 'saved-v1', archiveSha256: 'archive' },
    archive: { projectId: 'project-1', projectVersionId: 'saved-v1', draftRevision: 7, createdAt: '2026-11-22T03:00:00Z',
      content: { projectName: '东莞储能', couplingWorkspace: { input: {
        common: { energyInputMode: 'ANNUAL_ENERGY', annualEnergyKwh: '1000000', monthlyEnergyKwh: [], transformerCapacityKva: null,
          gridImportLimitKw: null, transformerSafetyRatio: '0.9', businessMonth: '2026-11' },
        bill: emptyBill('2026-11'), load: { origin: 'GENERATED', timestamps:[], series:{load_kw:[]} }, models: ['STORAGE'], modelInputs: {}, references: {},
      }}}, calculation: { selection: { actual: { physicalRequestId: 'physical', financeRequestId: 'finance' } }, records: {} },
    },
  } as unknown as OpenProposal;
  const result = {
    actual: { runId: 'run-1', inputSha256: 'input-1', methodVersion: 'COUPLED_FORMAL_FIRST_YEAR_V1',
      models: [{ modelCode: 'STORAGE', physical: { capacityKw: '125', capacityKwh: '261' } }],
      projection: { years: [{ year: 1, months: [], storage: null }] }, warnings: [] },
    finance: { requestId: 'finance', ledgerId: 'ledger', evaluationIdentity: 'evaluation',
      runIdentity: { runId: 'run-1', inputSha256: 'input-1' }, evaluation: { operatingYears: 25, discountRate: '0.08' },
      views: [{ scopeCode: 'COMBINED', tables: [], metrics: { projectNpv: { status: 'COMPLETE', value: '0' } } }] },
  } as unknown as Parameters<typeof makeStorageSnapshotV1>[1];
  const renders = [{ caption: '项目效果图', src: 'example-1' }, { caption: '另一张效果图', src: 'example-2' }];
  const diagrams = [{ caption: '系统拓扑图', src: 'example-3' }, { caption: '系统接线图', src: 'example-4' }];
  const snapshot = makeStorageSnapshotV1(opened, result, { renders, diagrams,
    investor: { name: '示例节能公司', introduction: '方案出具方介绍', cases: [{ name: '案例一', description: '示例案例' }] } });
  const factoryOpened=structuredClone(opened);
  (factoryOpened.archive.content.couplingWorkspace!.editor as unknown)={factoryLoad:{measuredHours:8760,connectedMeterNumbers:['SYN-A','SYN-B','SYN-C']}};
  const factorySnapshot=makeStorageSnapshotV1(factoryOpened,result);
  expect(JSON.stringify(storageProposalDocument(factorySnapshot,'REVIEW'))).toContain('全厂逐时实测（8760 小时；接入 3 个计量点）');
  const brief = storageProposalDocument(snapshot, 'BRIEFING');
  const full = storageProposalDocument(snapshot, 'REVIEW');
  const rounded=structuredClone(opened),roundedResult=structuredClone(result);
  rounded.archive.content.couplingWorkspace!.input.modelInputs.STORAGE={capacityKwh:'1200.5678'};
  rounded.archive.calculation.records.physical={boundRequest:{payload:{models:[{modelCode:'STORAGE',input:{capacityKwh:'1200.5678'}}]}}} as never;
  roundedResult.actual.models[0]!.physical.capacityKwh='1200.5700';
  const review=()=>renderProposalHtml(storageProposalDocument(makeStorageSnapshotV1(rounded,roundedResult),'REVIEW'));
  const exact=review();expect(exact).toContain('1200.5678 kWh');expect(exact).toContain('1200.5700 kWh');
  const rows=()=>storageProposalWorkbook(makeStorageSnapshotV1(rounded,roundedResult))[0]!.rows;
  expect(rows()).toContainEqual(['设备','储能输入容量','kWh',1200.5678]);
  expect(rows()).toContainEqual(['设备','储能计算容量','kWh',1200.57]);
  const pair=structuredClone(roundedResult);
  pair.actual.models.push({modelCode:'PV',physical:{capacityKw:'500.1234'}} as never);
  const pvReport=makeStorageSnapshotV1(rounded,pair);
  expect(renderProposalHtml(storageProposalDocument(pvReport,'REVIEW'))).toContain('500.1234 kW');
  expect(storageProposalWorkbook(pvReport)[0]!.rows).toContainEqual(['设备','光伏装机容量','kW',500.1234]);
  rounded.archive.content.couplingWorkspace!.input.modelInputs.STORAGE.capacityKwh='1999';
  expect(rows().some(row=>row[1]==='储能输入容量')).toBe(false);
  expect(review()).not.toContain('1200.5678 kWh');
  expect(full.sections[0]?.title).toBe('决策摘要');
  expect(brief).toEqual(full);
  const chapters = ['决策摘要', '基本信息与效果图', '用电与电价', '月度用电量', '月度电价', '设备选型与装机配置', '合作模式与双方收益', '关键投资指标',
    '首年运行', '运营期汇总', '系统实现图', '投资方与案例'];
  expect(full.sections.map(section => section.title)).toEqual(chapters);
  expect(brief.sections.map(section => section.title)).toEqual(chapters);
  const reordered = storageProposalDocument(snapshot, 'REVIEW', [...defaultStorageProposalOrder].reverse());
  expect(reordered.sections[0]).toBe(full.sections[0]);
  expect(reordered.sections[2]?.title).toBe('投资方与案例');
  expect(reordered.sections).toHaveLength(full.sections.length);
  expect(reordered.sections).toEqual(expect.arrayContaining(full.sections));
  expect(storageProposalDocument(snapshot, 'REVIEW')).toEqual(full);
  expect(brief.sections[1]?.photos).toEqual(renders);
  expect(brief.sections[0]?.metrics?.some(row => row.label === '储能功率')).toBe(false);
  expect(brief.sections[1]?.afterMetrics?.title).toBe('用电企业简介');
  expect(brief.sections[1]?.afterMetrics?.lines).toEqual(['项目企业名称 东莞样本企业', '所属行业 制造业', '项目企业介绍']);
  expect(full.sections.find(section=>section.title==='设备选型与装机配置')?.equipment?.[0]).toMatchObject({ name: '储能设备', model: '—', totalPower: '125 kW', totalCapacity: '261 kWh', investmentPrice: '—', investmentTotal: '—', quantity: '—' });
  expect(full.sections.find(section => section.title === '系统实现图')?.photos).toEqual(diagrams);
  const xlsx = storageProposalWorkbook(snapshot, 'REVIEW');
  expect(xlsx.slice(0, 3).map(sheet => sheet.name)).toEqual(['测算参数', '首年月度运行', '运营期逐年运行']);
  const transformer = xlsx[0]!.rows.find(row => String(row[1]).startsWith('变压器容量'));
  expect(transformer).toEqual(['基础信息', '变压器容量（系统预估，待核实）', 'kVA', 500]);
  expect(JSON.stringify(brief)).toContain('系统预估，待核实');
  expect(full.sections.find(section=>section.title==='关键投资指标')?.investmentOverview?.groups).toHaveLength(3);
  const html = renderProposalHtml(full);
  expect(html).toContain('100');expect(html).toContain('万 kWh');
  expect(html).toContain('示例节能公司');
  expect(html).not.toContain('源和储 · 项目方案');
  expect(html.indexOf('企业介绍')).toBeGreaterThan(html.indexOf('500'));
  const noCompany = makeStorageSnapshotV1(opened, result, { project: { owner: '', industry: '', introduction: '' } });
  expect(noCompany.sections.find(section => section.module === 'about')?.full.paragraphs?.join('')).toContain('未提供经确认可对外展示的项目案例');
  expect(renderProposalHtml(storageProposalDocument(noCompany, 'BRIEFING'))).not.toContain('企业介绍');
  expect(JSON.stringify([brief, full, xlsx])).not.toMatch(/saved-v1|指标标识|计算口径|财务台账|内核/);
  const imported = structuredClone(opened);
  const importedInput = imported.archive.content.couplingWorkspace!.input;
  importedInput.common.annualEnergyKwh = null;
  importedInput.bill.userEnergyEntered = true;
  importedInput.load = { timestamps: Array(8760).fill('2025-11-01T00:00:00'),
    series: { load_kw: Array(8760).fill('465') }, missingIndexes: { load_kw: [] },
    requiresConfirmation: false, droppedLeapRows: 0, sourceRows: 8760 };
  const importedSnapshot = makeStorageSnapshotV1(imported, result);
  expect(renderProposalHtml(storageProposalDocument(importedSnapshot, 'REVIEW'))).toContain('407.34');
  expect(storageProposalWorkbook(importedSnapshot)[0]?.rows).toContainEqual(['基础信息', '年用电量', 'kWh', 4073400]);
  const workspace = imported.archive.content.couplingWorkspace!;
  const selected = importedInput.bill.months[0]!;
  selected.bandKwh[2] = '0';
  const projected = structuredClone(importedInput.bill);
  projected.months[0]!.totalKwh = '1234.56';
  projected.months[0]!.bandKwh = ['0', '1234.56', '40', null, '0'];
  Object.assign(workspace, { adopted: { preparation: { regions: [], bill: projected } } });
  const report = storageProposalDocument(makeStorageSnapshotV1(imported, result, {}, { month: 11, day: '' }), 'REVIEW');
  const energy = report.sections.find(section => section.title === '用电与电价')!;
  expect(energy.table?.rows.map(row => row[2])).toEqual(['0', '1234.56', '0', '—', '0']);
  expect(report.sections.find(section=>section.title==='月度用电量')?.table?.rows[0]).toEqual([selected.month, '0', '1234.56', '0', '—', '0', '1234.56']);

  const boundary=structuredClone(imported);boundary.archive.content.couplingWorkspace!.input.bill.months[0]!.bandKwh[2]='1.499';
  const boundaryDoc=storageProposalDocument(makeStorageSnapshotV1(boundary,result,{}, {month:11,day:''}),'REVIEW');
  expect(boundaryDoc.sections.find(section=>section.title==='用电与电价')!.table!.rows[2]![2]).toBe('1.499');
  expect(proposalTableDisplay(boundaryDoc.sections.find(section=>section.title==='用电与电价')!.table!).rows[2]![2]).toBe('1');

  const five = structuredClone(result);
  five.actual.models = ['WIND','PV','DIESEL','STORAGE','CHARGING'].map(modelCode=>({modelCode,
    physical:{capacityKw:'100',capacityKwh:modelCode==='STORAGE'?'200':null}})) as typeof five.actual.models;
  five.actual.projection.years[0]!.months = Array.from({length:12},(_,i)=>({
    month: i<2 ? `2026-${11+i}` : `2027-${String(i-1).padStart(2,'0')}`,
    generationKwh:Object.fromEntries(['WIND','PV','DIESEL'].map(key=>[key,{numerator:i===0?'0':'12345678',denominator:'100'}])),
    totals:Object.fromEntries(['storageChargeKwh','storageDischargeKwh','chargingDeliveredKwh'].map(key=>[key,{numerator:i===0?'0':'12345678',denominator:'100'}])),flows:[],
  })) as unknown as typeof five.actual.projection.years[0]['months'];
  const fiveBefore=JSON.stringify(five), fiveDoc=storageProposalDocument(makeStorageSnapshotV1(opened,five),'REVIEW');
  const ops=fiveDoc.sections.find(section=>section.title==='首年运行')!;
  expect(ops.details!.reduce((count,detail)=>count+detail.table.columns.length-1,0)).toBe(12);
  expect(ops.metrics).toHaveLength(3);
  const pages=paginateProposal(fiveDoc),operationPages=pages.filter(page=>page.title==='首年运行');
  expect(operationPages).toHaveLength(1);
  const operationText=proposalPageText(operationPages[0]!);
  for(const detail of ops.details!)for(const row of proposalTableDisplay(detail.table).rows)for(const value of row.slice(1))expect(operationText).toContain(value);
  expect(operationText).toContain('充电桩 · 损耗电量');expect(operationText).toContain('12月');
  expect(operationText).not.toContain('2026');expect(operationText).not.toContain('2027');
  expect(pages.filter(page=>page.title==='首年运行').flatMap(page=>page.elements).filter(element=>element.kind==='text'&&element.role==='table-cell')).toHaveLength(12*13);
  expect(JSON.stringify(five)).toBe(fiveBefore);
  const chargingOpened=structuredClone(opened),chargingResult=structuredClone(five);
  chargingOpened.archive.content.couplingWorkspace!.input.modelInputs={CHARGING:{count:3,ratedPowerKw:'240'}};
  chargingOpened.archive.calculation.records.physical={boundRequest:{payload:{models:[{modelCode:'CHARGING',input:{equipment:[{count:3,ratedPowerKw:'240'}]}}]}}} as any;
  chargingResult.actual.models.find(model=>model.modelCode==='CHARGING')!.physical.capacityKw='191.1';
  const chargingBefore=JSON.stringify([chargingOpened,chargingResult]);
  const chargingDoc=storageProposalDocument(makeStorageSnapshotV1(chargingOpened,chargingResult),'REVIEW');
  expect(chargingDoc.coverFacts?.join(' ')).toContain('充电桩 720.00 kW');
  expect(chargingDoc.sections.find(section=>section.title==='设备选型与装机配置')?.equipment?.find(row=>row.category==='CHARGING')).toMatchObject({quantity:'3 台',totalPower:'720 kW'});
  expect(chargingDoc.sections.find(section=>section.title==='关键投资指标')?.investmentOverview?.models.find(row=>row.name==='充电桩')?.capacity).toBe('720.00 kW');
  expect(JSON.stringify([chargingOpened,chargingResult])).toBe(chargingBefore);
  opened.archive.content.projectName = '更新的项目';
  expect(snapshot.projectName).toBe('东莞储能');
});

it('renders both monthly simulation series with tariff stacks and their saved metric overlays', () => {
  const bands = [{ key: 'VALLEY', label: '谷', color: '#7caed2' }];
  const measure = { key: 'charge', label: '充电量', total: '100', bands: ['80'], bandLabel: '市电充电量',
    sources: [{ key: 'PV', label: '充光伏电量', color: '#c97e37', value: '20' }] };
  const output = { key: 'discharge', label: '放电量', total: '75', bands: ['75'] };
  const html = renderProposalHtml({ title: '光储方案', versionLabel: '',
    sections: [{ title: '首年运行', charts: [
      { title: '储能首年月度电量', unit: 'kWh', labels: ['11月', '1月'], series: [], monthlyAnalysis: {
        bands, months: [
          { month: '2026-11', measures: [measure, output], metric: { kind: 'CYCLES', value: '45.67' } },
          { month: '2027-01', measures: [measure, output], metric: { kind: 'CYCLES', value: '50.5' } },
        ],
      } },
      { title: '光伏首年月度电量', unit: 'kWh', labels: ['11月'], series: [], monthlyAnalysis: {
        bands, months: [{ month: '2026-11', metric: { kind: 'CONSUMPTION', value: '0.9523' }, measures: [
          { key: 'generation', label: '发电量', total: '100', bands: ['100'] },
          { key: 'consumption', label: '消纳电量', total: '95.23', bands: ['95.23'] },
        ] }],
      } },
    ] }] });
  expect(html).toContain('11月 充电量 · 充光伏电量 20.00 kWh');
  expect(html).toContain('11月 放电量 · 谷 75.00 kWh');
  expect(html).toContain('11月 充放次数 45.67次');
  expect(html).toContain('11月 消纳率 95.23%');
  expect(html).toContain('五档充电量仅含市电');
  expect(html.indexOf('<title>1月 充电量 · 谷')).toBeLessThan(html.indexOf('11月 充电量 · 谷'));
  expect(html).not.toMatch(/2026|2027/);
});

it('fills an older saved proposal from the corresponding frozen load and keeps an entered zero', () => {
  const bill = emptyBill('2026-11');
  const month = bill.months[0]!;
  month.bandKwh[0] = '0';
  const context = { countryCode: 'CN', businessMonth: '2026-11', provinceObjectId: null, cityObjectId: null, countyObjectId: null };
  const plan: ProjectBillTou = { schemaVersion: 1, context, source: null, overrides: {
    [month.month]: Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [hour, hour < 8 ? 'VALLEY' : 'PEAK'])),
  } };
  bill.touPlan = plan;
  const timestamps = pvClassificationAxis({ start: '2026-11-01', endExclusive: '2027-11-01' });
  const actual = { timestamps, hourly: { baseLoadKwh: Array(8760).fill('10') } } as unknown as Parameters<typeof proposalBillEnergy>[2];
  const workspace = { input: { bill, common: context, load: null }, adopted: null } as unknown as Parameters<typeof proposalBillEnergy>[0];
  expect(proposalBillEnergy(workspace, month, actual)).toEqual(['0', '4800', '0', '2400', '0']);
});
