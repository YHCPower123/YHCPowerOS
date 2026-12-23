import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { flushPromises, mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { markRaw } from 'vue';
import * as Xlsx from 'xlsx';
import { analysisTimeline } from '../../application/couplingAnalysisProjection';
import { makeStorageSnapshotV1, storageProposalDocument, storageProposalWorkbook } from './storageOfficialProposal';
import { projectProposalData } from './proposalDocument';
import { renderProposalWorkbook } from './proposalWorkbook';
import { renderProposalHtml } from './proposalRender';
import { renderProposalPptx } from './proposalPptx';
import ProposalOutputPage from './ProposalOutputPage.vue';
import StorageOfficialProposal from './StorageOfficialProposal.vue';
import { proposalPort, proposalSettings, type OpenProposal } from './proposalModels';

const evidence = process.env.YHC_STORAGE_REPORT_EVIDENCE;
const examples = [
  { name: 'dongguan-100', kva: 500, years: 25, irr: 29.54, estimated: true },
  { name: 'dongguan-300', kva: 2000, years: 25, irr: 30.67, estimated: false },
] as const;

test.runIf(!!evidence).each(examples)('exports all formats for the saved $name project', async ({ name, kva, years, irr, estimated }) => {
  const opened = JSON.parse(readFileSync(evidence + '/' + name + '.snapshot.json', 'utf8')) as OpenProposal;
  const result = projectProposalData(opened);
  const project = estimated ? undefined : { owner: '东莞隔离验收企业', industry: '制造业', introduction: '企业资料展示验收样例。' };
  const snapshot = makeStorageSnapshotV1(opened, result, project ? { project } : {});
  const sheets = storageProposalWorkbook(snapshot);
  const out = evidence + '/public-report-customer-typical-day';
  mkdirSync(out, { recursive: true });
  expect(Number(snapshot.values.transformerKva.value)).toBe(kva);
  expect(Number(snapshot.values.projectIrr.value)).toBeCloseTo(irr, 2);
  expect(sheets[1]!.columns).toHaveLength(14);
  expect(sheets[2]!.columns).toHaveLength(years + 2);
  expect(sheets.slice(5).map(sheet => sheet.name)).toEqual(result.finance.views.find(view => view.scopeCode === 'COMBINED')!.tables.map(table => table.label));
  expect(sheets[0]!.rows.length).toBeLessThan(25);
  expect(sheets[0]!.rows.find(row => String(row[1]).startsWith('变压器容量'))?.[3]).toBe(kva);
  const forbidden = [opened.proposal.projectVersionId, opened.archive.inputFingerprint, result.actual.runId, result.finance.ledgerId,
    '指标标识', '计算口径', '财务台账', '系统测算', '输入修订', '估值数据'].filter(Boolean);
  const day = result.actual.timestamps.find(timestamp => timestamp.slice(5, 10) === '10-01')!.slice(0, 10);
  const otherDay = day.slice(0, 5) + '08-16';
  const timeline = analysisTimeline(result.actual, ['STORAGE']);
  const picked = makeStorageSnapshotV1(opened, result, {}, { month: 8, day: otherDay });
  const pickedSections = storageProposalDocument(picked, 'REVIEW').sections;
  const load = pickedSections.find(section => section.title === '用电与电价')?.charts?.[0];
  const coupled = pickedSections.find(section => section.title === '单日耦合运行')?.charts?.[0];
  expect(load?.title).toBe('8月16日 用电负荷');
  expect(coupled?.title).toBe('8月16日 单日耦合运行');
  const indexes = timeline.timestamps.flatMap((timestamp, i) => timestamp.startsWith(otherDay) ? [i] : []);
  expect(indexes).toHaveLength(24);
  expect(coupled?.series).toEqual(timeline.lines.map(line => ({ name: line.label,
    values: indexes.map(i => line.values[i] == null ? null : Number(line.values[i])) })));
  expect(storageProposalWorkbook(picked)).toEqual(sheets);
  for (const [purpose, suffix] of [['BRIEFING', 'brief'], ['REVIEW', 'full']] as const) {
    const html = renderProposalHtml(storageProposalDocument(snapshot, purpose));
    const document = new DOMParser().parseFromString(html, 'text/html');
    const sections = Array.from(document.querySelectorAll('main section'));
    expect(sections).toHaveLength(10);
    const operation = sections.findIndex(section => section.querySelector('h2')?.textContent?.endsWith('首年运行'));
    expect(sections[operation + 1]?.querySelector('h2')?.textContent).toContain('单日耦合运行');
    expect(document.querySelector('svg[aria-label="10月1日 用电负荷"]')).toBeTruthy();
    const simulation = document.querySelector('svg[aria-label="10月1日 单日耦合运行"]');
    expect(simulation?.querySelector('[data-price-line]')).toBeTruthy();
    expect(simulation?.querySelectorAll('[data-tariff-band]')).toHaveLength(24);
    expect(document.querySelector('main')?.textContent).not.toMatch(/\b20\d{2}[-年](?:0?[1-9]|1[0-2])/);
    const notes = document.querySelector('main section .section-notes');
    if (project) {
      expect(notes?.textContent).toContain(project.industry);
      expect(notes?.previousElementSibling?.className).toBe('metrics');
    } else {
      expect(notes).toBeNull();
    }
    expect(document.querySelectorAll('details').length).toBe(3);
    const storageChart = document.querySelector('svg[aria-label="储能首年月度电量及充放次数"]');
    expect(storageChart?.querySelectorAll('[data-measure]').length).toBe(24);
    expect(storageChart?.querySelectorAll('rect[data-band]').length).toBeGreaterThan(24);
    expect(storageChart?.querySelectorAll('circle').length).toBe(12);
    const storedMonths = Array.from(document.querySelectorAll('details')).find(detail => detail.querySelector('summary')?.textContent === '储能首年运行');
    {
      expect(storedMonths?.querySelectorAll('tbody tr').length).toBe(12);
      expect(storedMonths?.textContent).toContain('放电收益');
      expect(storedMonths?.textContent).toMatch(/\d\.\d{4}/);
    }
    expect(html).toContain(sampleAnnual(name));
    expect(html).not.toContain('运营期逐年运行');
    expect(html.includes('系统预估，待核实')).toBe(estimated);
    expect(html).toContain(irr.toString());
    for (const value of forbidden) expect(html).not.toContain(value);
    writeFileSync(out + '/' + name + '-' + suffix + '.html', html);
  }
  const blob = await renderProposalWorkbook(sheets);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const workbook = Xlsx.read(bytes);
  expect(workbook.SheetNames).toEqual(sheets.map(sheet => sheet.name));
  const acceptedExcel = Xlsx.read(readFileSync(evidence + '/public-report-delivery/' + name + '.xlsx'));
  for (const sheet of workbook.SheetNames) {
    expect(Xlsx.utils.sheet_to_json(workbook.Sheets[sheet]!, { header: 1, raw: true }))
      .toEqual(Xlsx.utils.sheet_to_json<unknown[]>(acceptedExcel.Sheets[sheet]!, { header: 1, raw: true }).map(row => row.map(value =>
        typeof value === 'string' ? value.replace(/^20\d{2}-(0[1-9]|1[0-2])(?= |$)/, (_, month) => Number(month) + '月') : value)));
  }
  const cells = Object.values(workbook.Sheets).flatMap(sheet => Xlsx.utils.sheet_to_json<string[]>(sheet, { header: 1 }).flat());
  for (const value of forbidden) expect(cells.join('\n')).not.toContain(value);
  writeFileSync(out + '/' + name + '.xlsx', bytes);
  const pptx = await renderProposalPptx(storageProposalDocument(snapshot, 'REVIEW'));
  const deck = Xlsx.CFB.read(new Uint8Array(await pptx.arrayBuffer()), { type: 'array' });
  expect(deck.FullPaths.some((path: string) => path.endsWith('/ppt/presentation.xml'))).toBe(true);
  const charts = deck.FullPaths.filter((path: string) => /\/ppt\/charts\/chart\d+\.xml$/.test(path));
  expect(charts.length).toBeGreaterThan(0);
  const chartsAsImages = deck.FullPaths.filter((path: string) => path.endsWith('.svg'));
  const svgText = chartsAsImages.map((path: string) => new TextDecoder().decode(Xlsx.CFB.find(deck, path.slice(path.indexOf('/'))).content));
  expect(svgText.some((svg: string) => svg.includes('data-measure'))).toBe(true);
  expect(svgText.some((svg: string) => svg.includes('data-tariff-band'))).toBe(true);
  writeFileSync(out + '/' + name + '.pptx', new Uint8Array(await pptx.arrayBuffer()));
}, 60_000);

const sampleAnnual = (name: typeof examples[number]['name']) => name === 'dongguan-100' ? '1,000,000.00 kWh' : '3,000,000.00 kWh';

test.runIf(!!evidence)('opens the saved proposal on its adopted month and switches both report charts to a selected day', async () => {
  const opened = markRaw(JSON.parse(readFileSync(evidence + '/dongguan-300.snapshot.json', 'utf8')) as OpenProposal);
  const saved = { ...proposalSettings(opened), selectedMonth: 6 };
  opened.settings = saved;
  vi.spyOn(proposalPort, 'catalog').mockResolvedValue({ companies: [], templates: [] });
  vi.spyOn(proposalPort, 'settings').mockResolvedValue({ revision: 1, content: saved });
  const view = mount(ProposalOutputPage, { props: {
    projectId: opened.archive.projectId, projectName: opened.archive.content.projectName, countryCode: 'CN',
    draftMonths: [], candidate: null, opened, history: true, pending: false, basis: 'INVESTOR', backToDraft: vi.fn(),
  } });
  try {
    await flushPromises();
    const output = view.findAll('.proposal-card').find(card => card.get('h3').text() === '出具方与模板')!;
    expect(output.text()).toContain('方案内容');
    expect(output.text()).toContain('输出格式');
    expect(output.text()).not.toMatch(/模板组|档位/);
    expect(view.findAll('[data-proposal-export="H5"]')).toHaveLength(1);
    expect(view.findAll('iframe')).toHaveLength(0);
    const month = view.get<HTMLSelectElement>('[data-proposal-month]');
    const day = view.get<HTMLSelectElement>('[data-proposal-day]');
    expect(month.element.value).toBe('6');
    expect(day.element.value.slice(5)).toBe('06-01');
    await month.setValue('2');
    expect(day.element.value.slice(5)).toBe('02-01');
    expect(day.element.options).toHaveLength(28);
    const chosen = day.element.value.slice(0, 5) + '02-16';
    await day.setValue(chosen);
    expect(view.getComponent(StorageOfficialProposal).props('reportDay')).toMatchObject({ month: 2, day: chosen });
    expect(proposalSettings(opened).selectedMonth).toBe(6);
  } finally {
    view.unmount();
    vi.restoreAllMocks();
  }
});

test.runIf(!!process.env.YHC_PV_STORAGE_REPORT_SNAPSHOT)('exports a customer workbook from the saved Dongguan PV and storage proposal', async () => {
  const opened = markRaw(JSON.parse(readFileSync(process.env.YHC_PV_STORAGE_REPORT_SNAPSHOT!, 'utf8')) as OpenProposal);
  const result = projectProposalData(opened);
  const save = vi.spyOn(proposalPort, 'saveExport').mockResolvedValue('customer.xlsx');
  const view = mount(StorageOfficialProposal, { props: {
    opened, result, issuerLoading: false, verifyIssuer: async () => {}, projectCompany: proposalSettings(opened),
  } });
  try {
    await view.get('[data-proposal-format]').setValue('EXCEL');
    await view.get('[data-proposal-export="EXCEL"]').trigger('click');
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const bytes = new Uint8Array(await save.mock.calls[0]![1].arrayBuffer());
    const workbook = Xlsx.read(bytes);
    expect(workbook.SheetNames).toEqual(['测算参数', '首年月度运行', '运营期逐年运行', '财务分析']);
    const rows = (sheet: string) => Xlsx.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet]!, { header: 1, raw: true });
    expect(rows('测算参数').length).toBeLessThan(28);
    expect(rows('测算参数')).toContainEqual(['设备', '光伏装机容量', 'kW', 500]);
    expect(rows('测算参数')).toContainEqual(['设备', '储能容量', 'kWh', 233]);
    const first = rows('首年月度运行');
    const annual = rows('运营期逐年运行');
    expect(first[0]!.slice(2)).toHaveLength(12);
    expect(annual[0]!.slice(2)).toHaveLength(25);
    for (const table of [first, annual]) {
      expect(table.some(row => row[0] === '光伏总发电量')).toBe(true);
      expect(table.some(row => row[0] === '储能总放电量')).toBe(true);
    }
    expect(rows('财务分析').some(row => row[1] === '建设期资金需求' && row[3] === 1517724)).toBe(true);
    const cells = workbook.SheetNames.flatMap(sheet => rows(sheet).flat().filter(value => typeof value === 'string'));
    expect(cells.join('\n')).not.toMatch(/\b20\d{2}[-年]|输入修订|财务台账|空间方位|直流线缆/);
    expect(cells).not.toContain(opened.archive.inputFingerprint);
    const out = process.env.YHC_PV_STORAGE_REPORT_OUTPUT;
    if (out) writeFileSync(out, bytes);
  } finally {
    view.unmount();
    save.mockRestore();
  }
}, 60_000);
