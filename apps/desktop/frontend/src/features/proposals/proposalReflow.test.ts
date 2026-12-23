import {proposalTableDisplay,proposalMetricDisplay} from '../../../../../../packages/ui-components/src/proposal-preview/proposalDisplay';
import { expect, it } from 'vitest';
import { paginateProposal, proposalPageText } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';
import { proposalExportFixtures } from './__fixtures__/proposalExportFixtures';
import { proposalEditorialSections, proposalMonthlyTable } from '../../../../../../packages/ui-components/src/proposal-preview/proposalEditorial';
import { proposalChartImage } from './proposalRender';

it('has one business directory with existing targets, no continuation or settings micro-entry', () => {
  for (const { document } of proposalExportFixtures()) {
    const pages = paginateProposal(document), directory = pages.filter(page => page.kind === 'contents');
    expect(directory).toHaveLength(1);
    const entries = directory[0]!.elements.flatMap(element => element.kind === 'text' && element.target ? [element] : []);
    expect(entries.length).toBeLessThanOrEqual(10);
    expect(entries.some(entry => /品牌设置|续页|方案版本/.test(entry.text))).toBe(false);
    for (const entry of entries) expect(pages.some(page => page.kind === 'content' && page.sectionId === entry.target)).toBe(true);
  }
});

it('retains actual cross-year month mapping and an existing annual total without recomputing it', () => {
  const table = { columns: ['月份', '原指标 kWh'], rows: Array.from({ length: 12 }, (_, i) =>
    [i < 2 ? `2026-${11 + i}` : `2027-${String(i - 1).padStart(2, '0')}`, `${i}.123400`]) };
  table.rows.push(['全年合计', '原始合计 999.0000']);
  const before = JSON.stringify(table), display = proposalMonthlyTable(table)!;
  expect(display.columns[1]).toBe('1月'); expect(display.columns[11]).toBe('11月');
  expect(display.rows[0]![1]).toBe('2.123400'); expect(display.rows[0]![11]).toBe('0.123400');
  expect(display.totals?.rows).toEqual([['全年合计', '原始合计 999.0000']]);
  expect(display.period).toContain('2026-11'); expect(display.period).toContain('2027-10');
  expect(JSON.stringify(table)).toBe(before);
  expect(proposalMonthlyTable({ ...table, rows: [...table.rows, ['不明细项', '不能丢弃']] })).toBeUndefined();
  const unpadded = proposalMonthlyTable({ columns: ['月份','值'], rows: Array.from({ length: 12 }, (_, i) => [`2026-${i+1}`,String(i)]) })!;
  expect(unpadded.period).toBe('原始月度期间：2026-1 至 2026-12');
});

it('marks a missing whole month without inventing values when a saved twelve-month period is explicit', () => {
  const periodMonths = Array.from({ length: 12 }, (_, i) => i < 2 ? `2026-${11+i}` : `2027-${String(i-1).padStart(2,'0')}`);
  for (const missing of [0, 5, 11]) {
    const table = { columns: ['月份', '放电 kWh'], periodMonths,
      rows: periodMonths.flatMap((month, i) => i === missing ? [] : [[month, i === 1 ? '0.00' : `${i}.123400`]]) };
    const before = JSON.stringify(table), display = proposalMonthlyTable(table)!;
    expect(display).toBeDefined();
    expect(display.rows[0]![Number(periodMonths[missing]!.slice(5))]).toBe('—');
    expect(display.rows[0]![12]).toBe('0.00');
    expect(display.period).toContain('缺1个月');
    expect(JSON.stringify(table)).toBe(before);
    expect(proposalMonthlyTable({ columns: table.columns, rows: table.rows })).toBeUndefined();
    expect(proposalMonthlyTable({ ...table, rows: [...table.rows, table.rows[0]!] })).toBeUndefined();
  }
});

it('reserves the full energy comparison block after a preceding same-chapter section and falls back for tall tables', () => {
  const document = proposalExportFixtures()[0]!.document;
  document.sections.splice(1, 0, { title: '用电概况', paragraphs: ['段落一','段落二','段落三','段落四'] });
  const assertBounds = () => { for (const page of paginateProposal(document)) for (const element of page.elements) expect(element.y+element.height).toBeLessThanOrEqual(720) };
  assertBounds();
  document.sections.find(section => section.title==='典型月份分时用电')!.table!.rows[1]![1] = '实际分时时段'.repeat(80);
  assertBounds();
});

it('moves meter details into a contiguous appendix, keeping first-year totals next to the monthly table', () => {
  const document = proposalExportFixtures()[0]!.document;
  const index = document.sections.findIndex(section => section.title === '首年月度运营');
  document.sections.splice(index, 0, { title: '计量点明细', table: { columns: ['计量点', '原值'], rows: [['M-5', '0.0000']] } });
  const editorial = proposalEditorialSections(document).map(section => section.source);
  const annual = editorial.findIndex(section => section.title === '首年运营');
  expect(editorial[annual + 1]!.title).toBe('首年月度运营');
  const appendix = editorial.findIndex(section => section.title === '附录 · 计量点明细');
  expect(appendix).toBeGreaterThan(editorial.findIndex(section => section.title === '结论与下一步'));
  expect(editorial[appendix]!.table!.rows[0]).toEqual(['M-5', '0.0000']);
  const operations = paginateProposal(document).find(page => page.title === '首年运营')!;
  expect(proposalPageText(operations)).toContain('12月');
});

it('reserves multiple legend rows below the horizontal axis without hiding isolated measured points', () => {
  const image = proposalChartImage({ title: '四系列电量', unit: 'kWh', labels: ['A', 'B', 'C'],
    series: Array.from({ length: 6 }, (_, i) => ({ name: '系列' + i, values: [0, null, 100] })) }, { width: 574, height: 200 });
  const svg = new TextDecoder().decode(Uint8Array.from(atob(image.data.split(',')[1]!), byte => byte.charCodeAt(0)));
  const source = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const baseline = (text: string) => Number(Array.from(source.querySelectorAll('text')).find(node => node.textContent === text)!.getAttribute('y'));
  expect(baseline('系列0') - baseline('A')).toBeGreaterThanOrEqual(22);
  expect(source.querySelectorAll('circle')).toHaveLength(12);
});

it('keeps annual totals and exact twelve-month first-year cells on one landscape page', () => {
  for (const { document } of proposalExportFixtures()) {
    const source = document.sections.find(section => section.title === '首年月度运营')!.table!;
    // Deliberately nonuniform, exact decimals, zero, missing and negative distinguish mapping errors.
    source.rows.forEach((row, month) => row[1] = month === 0 ? '0.00' : month === 1 ? '待补' : month === 2 ? '-12.3400' : `${month + 1},123.4500`);
    const before = JSON.stringify(document), pages = paginateProposal(document);
    const page = pages.find(page => page.elements.some(element => element.kind === 'text' && element.role === 'table-cell' && element.text === source.columns[1]) && page.elements.some(element => element.kind === 'text' && element.role === 'table-heading' && element.text === '12月'))!;
    expect(page).toBeDefined();
    const text = proposalPageText(page);
    for (let month = 1; month <= 12; month++) expect(text).toContain(month + '月');
    for (const row of proposalTableDisplay(source).rows) for (const value of row.slice(1)) expect(text).toContain(value);
    for (const metric of document.sections.find(section => section.title === '首年运营')!.metrics!) expect(text).toContain(proposalMetricDisplay(metric).value);
    expect(page.elements.every(element => element.kind !== 'text' || element.role !== 'table-cell' || element.size >= 11)).toBe(true);
    expect(JSON.stringify(document)).toBe(before);
  }
});

it('keeps the normal saved-report monthly details on one first-year page and shows detailed charts beside operating results', () => {
  const document = proposalExportFixtures(false)[0]!.document;
  const monthly = (prefix: string, unit: string) => ({ title: prefix+'首年运行', table: { columns: ['月份', prefix+'原指标（'+unit+'）'],
    rows: Array.from({length:12},(_,i)=>[`${i+1}月`,i===0?'0.00':i===1?'待补':`${i}.123400`]) } });
  document.sections = [{title:'首年运行',metrics:[{label:'原始首年电量',value:'100.0000 kWh'}],
    details:[monthly('光伏','kWh'),monthly('储能','元/kWh')],
    charts:[{title:'光伏首年月度电量',unit:'kWh',labels:['1月'],series:[{name:'发电量',values:[0]}]}]}];
  const before=JSON.stringify(document),pages=paginateProposal(document),main=pages.filter(page=>page.title==='首年运行');
  expect(main).toHaveLength(1);
  const text=proposalPageText(main[0]!);
  for(let i=1;i<=12;i++)expect(text).toContain(i+'月');
  expect(text).toContain('光伏原指标（kWh）'); expect(text).toContain('储能原指标（元/kWh）');
  expect(text).toContain('0');expect(text).toContain('待补');expect(text).toContain('11.1234');
  expect(pages.some(page=>page.title==='光伏首年月度电量'&&page.elements.some(element=>element.kind==='chart'))).toBe(true);
  expect(JSON.stringify(document)).toBe(before);
  document.sections[0]!.details![0]!.table.rows[0]!.pop();
  const retained=proposalEditorialSections(document).find(entry=>entry.source.title==='首年运行')!.source;
  expect(retained.table).toBeUndefined();
  expect(retained.details![1]!.table.rows[0]).toEqual(['1月','0']);
});
