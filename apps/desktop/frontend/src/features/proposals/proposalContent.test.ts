import { afterEach, expect, it, vi } from 'vitest';
import { CFB } from 'xlsx';
import { proposalContentSections } from '../../../../../../packages/ui-components/src/proposal-preview/proposalContent';
import { paginateProposal } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';
import { renderProposalHtml, renderProposalPdf, renderProposalPng, type ProposalDocument } from './proposalRender';
import { renderProposalPptx } from './proposalPptx';
import { renderProposalDocx } from './proposalDocx';

const source: ProposalDocument = {
  title: '合成快照 · 不含母版示例值', versionLabel: '固定方案 0', branding: { name: '合成出具方' },
  sections: [{ title: '同一业务章节', paragraphs: ['原始说明'], metrics: [{ label: '零值指标', value: '0.00 元' }],
    afterMetrics: { title: '口径说明', lines: ['保留精确文本'] },
    table: { columns: ['原始表格', '数值'], rows: [['=合成字面文本', '-12.3400']] },
    charts: [{ title: '断点图表', unit: 'kWh', labels: ['1', '2', '3'], series: [{ name: '合成序列', values: [0, null, -2] }] }],
    details: [{ title: '原始明细', table: { columns: ['明细字段'], rows: [['空值后一项'], ['']] } }],
  }, { title: '保留空章节' }, { title: '同一业务章节', paragraphs: ['同名章节也保留'] }],
};
function readBlob(blob: Blob) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error); reader.readAsArrayBuffer(blob);
  });
}
function expectOrder(text: string, values: string[]) {
  let position = -1;
  for (const value of values) { const next = text.indexOf(value, position + 1); expect(next, value).toBeGreaterThan(position); position = next; }
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('keeps timeline prices and tariff bands and monthly breakdowns as editable Word data with their units', async () => {
  const document: ProposalDocument = { title: '合成运行', versionLabel: '', sections: [{ title: '运行', charts: [
    { title: '合成单日', unit: 'kW', labels: ['00:00', '01:00'], series: [{ name: '负荷', values: [0, null] }],
      simulationTimeline: { colors: ['#123456'], keys: ['load'], hourLabels: ['00:00', '01:00'],
        bands: [{ label: '峰/谷', parts: [{ color: '#123456', share: 0.25 }, { color: '#654321', share: 0.75 }] }, { label: '峰', parts: [] }], price: { name: '购电价格', values: [0.25, 0.75] } } },
    { title: '合成月度', unit: 'kWh', labels: ['2026-01'], series: [], monthlyAnalysis: { bands: [{ key: 'VALLEY', label: '谷', color: '#123456' }],
      months: [{ month: '2026-01', measures: [{ key: 'charge', label: '充电', total: '100', bands: ['80'], bandLabel: '市电充电量',
        sources: [{ key: 'PV', label: '充光伏电量', color: '#123456', value: '20' }] }], metric: { kind: 'CYCLES', value: '1.2345' } }] } },
  ] }] };
  const before=JSON.stringify(document);
  const archive = CFB.read(new Uint8Array(await readBlob(await renderProposalDocx(document))), { type: 'array' });
  const markup = new TextDecoder().decode(CFB.find(archive, '/word/document.xml').content);
  for (const text of ['购电价格 元/kWh', '0.75', '分时时段', '峰 25%', '谷 75%', '市电充电量', '充光伏电量', '20', '充放次数 次', '1.23']) expect(markup).toContain(text);
  expect(JSON.stringify(document)).toBe(before);
  expect(markup).toContain('<w:tbl>');
});

it('writes the same ordered content, notes and detail tables into editable Word', async () => {
  const archive = CFB.read(new Uint8Array(await readBlob(await renderProposalDocx(source))), { type: 'array' });
  const markup = new TextDecoder().decode(CFB.find(archive, '/word/document.xml').content);
  expectOrder(markup, ['原始说明', '零值指标', '口径说明', '原始表格', '断点图表', '原始明细', '保留空章节', '同名章节也保留']);
  expect(markup).toContain('-12.3400'); expect(markup).toContain('>0<'); expect(markup).toContain('元');
  expect(markup).not.toContain('当前出具方暂无可用案例资料');
  expect(markup).not.toContain('当前方案尚未选择出具公司');
  expect(markup).not.toContain('w:altChunk');
});

it('projects the saved content without adding company/case data, mutating values or dropping empty/duplicate sections', () => {
  const snapshot = structuredClone(source);
  const content = proposalContentSections(source);
  expect(content.map(section => section.title)).toEqual(source.sections.map(section => section.title));
  expect(content[0]!.blocks.map(block => block.kind)).toEqual(['paragraphs', 'metrics', 'notes', 'table', 'charts', 'details']);
  expect(content[0]!.source).toBe(source.sections[0]);
  expect(source).toEqual(snapshot);
  expect(proposalContentSections({ ...source, sections: [] })).toEqual([]);
});

it('renders H5 with the shared source order and escaped, unchanged numeric/text values', () => {
  const page = new DOMParser().parseFromString(renderProposalHtml(source), 'text/html');
  expect(Array.from(page.querySelectorAll('[data-page-title]'), section => section.getAttribute('data-page-title')))
    .toEqual(paginateProposal(source).map(section => section.title));
  expectOrder(page.querySelector('main')!.textContent!, ['原始说明', '零值指标', '口径说明', '原始表格', '断点图表', '原始明细']);
  expect(page.body.textContent).toContain('-12.3400');
  expect(page.body.textContent).toContain('=合成字面文本');
  expect(page.querySelector('[data-role="metric-value"]')?.textContent).toBe('0'); expect(page.body.textContent).toContain('元');
  expect(page.body.textContent).not.toContain('当前出具方暂无');
});

it('writes the same section and block order into editable PPT without inventing company/case slides', async () => {
  const archive = CFB.read(new Uint8Array(await readBlob(await renderProposalPptx(source))), { type: 'array' });
  const read = (name: string) => new TextDecoder().decode(CFB.find(archive, '/' + name).content);
  const slides = (archive as { FullPaths: string[] }).FullPaths.filter(path => /\/ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((left, right) => Number(/slide(\d+)/.exec(left)![1]) - Number(/slide(\d+)/.exec(right)![1]));
  const markup = slides.map(path => read(path.split('/').slice(1).join('/'))).join('\n');
  expectOrder(markup, ['原始说明', '零值指标', '口径说明', '原始表格', '断点图表', '原始明细', '保留空章节', '同名章节也保留']);
  expect(markup).toContain('-12.3400'); expect(markup).toContain('>0<'); expect(markup).toContain('元');
  expect(markup).not.toContain('当前出具方暂无可用案例资料');
  expect(markup).not.toContain('当前方案尚未选择出具公司');
  const chart = read('ppt/charts/chart1.xml');
  expect(chart).toContain('<c:pt idx="0"><c:v>0</c:v></c:pt>');
  expect(chart).toContain('<c:pt idx="1"><c:v></c:v></c:pt>');
  expect(chart).toContain('<c:pt idx="2"><c:v>-2</c:v></c:pt>');
});

it('paints PDF from the same ordered content without rewriting the input snapshot', async () => {
  const painted: string[] = [];
  const context = new Proxy({
    measureText: (value: string) => ({ width: value.length * 8 }),
    fillText: (value: string) => painted.push(value),
  } as unknown as CanvasRenderingContext2D, { get: (target, property) => Reflect.get(target, property) ?? (() => {}) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['synthetic-image'], { type: 'image/jpeg' })));
  vi.stubGlobal('Image', class { src = ''; naturalWidth = 626; naturalHeight = 220; async decode() {} });
  const snapshot = structuredClone(source);
  const file = await renderProposalPdf(source);
  expect(file.type).toBe('application/pdf');
  const pdf = new TextDecoder().decode(await readBlob(file));
  expect(pdf.match(/\/MediaBox \[0 0 960 540\]/g)).toHaveLength(paginateProposal(source).length);
  expect(pdf).toContain('960 0 0 540 0 0 cm');
  expect(pdf).toContain('/Subtype /Link');
  for (const destination of pdf.matchAll(/\/Dest \[(\d+) 0 R \/Fit\]/g)) {
    expect(pdf).toContain(destination[1] + ' 0 obj\n<< /Type /Page /Parent');
  }
  expectOrder(painted.join('\n'), ['原始说明', '零值指标', '口径说明', '原始表格', '断点图表', '原始明细', '保留空章节', '同名章节也保留']);
  expect(painted).toContain('-12.3400'); expect(painted).toContain('0');expect(painted).toContain('元');
  expect(source).toEqual(snapshot);
});

it('retains selected equipment and investment fields in the existing long PNG export', async () => {
  const painted: string[] = [];
  const context = new Proxy({ measureText: (value: string) => ({ width: value.length * 8 }), fillText: (value: string) => painted.push(value) } as unknown as CanvasRenderingContext2D,
    { get: (target, property) => Reflect.get(target, property) ?? (() => {}) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['synthetic-image'], { type: 'image/png' })));
  const document: ProposalDocument = { title: '设备导出', branding: { name: '验收品牌' }, versionLabel: '', sections: [{ title: '设备选型与装机配置', equipment: [{
    name: '归档设备', brand: '品牌', model: 'MODEL-X', specification: '单台125 kW', quantity: '待补（台）', totalPower: '250 kW', totalCapacity: '522 kWh', investmentPrice: '0.99 元/Wh',
  }] }] };
  expect((await renderProposalPng(document)).type).toBe('image/png');
  for (const value of ['MODEL-X', '250 kW', '522 kWh', '0.99 元/Wh']) expect(painted).toContain(value);
  // Rounded like the other formats, and with the overview of the investment.
  painted.length = 0;
  await renderProposalPng({ title: '一张图', branding: { name: '验收品牌' }, versionLabel: '', sections: [{ title: '摘要', metrics: [{ label: '全投资 IRR', value: '16.0041361675882 %' }, { label: '总投资', value: '1697944.3344 元' }] },
    { title: '关键投资指标', investmentOverview: { models: [{ name: '光伏', capacity: '742.3 kWp', price: '2.25316179442274 元/Wp' }], groups: [{ title: '全投资', items: [{ label: '净现值', value: '238.7612345 万元' }] }] } }] });
  const all = painted.join('\n');
  expect(all).not.toMatch(/\d\.\d{5,}/u); for (const value of ['16 %', '169.79 万元', '光伏 · 742.3 kWp · 2.2532 元/Wp', '全投资', '238.76 万元']) expect(all).toContain(value);
});

it('keeps PDF text when an optional company logo cannot decode', async () => {
  const context = new Proxy({} as CanvasRenderingContext2D, { get: () => () => {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['synthetic-image'], { type: 'image/jpeg' })));
  vi.stubGlobal('Image', class { src = ''; async decode() { throw Error('Invalid optional image'); } });
  const document: ProposalDocument = { title: '品牌原文', versionLabel: '固定版本',
    branding: { name: '企业原文', logo: 'data:image/png;base64,iVBORw0KGgo=' }, sections: [{ title: '正文', paragraphs: ['保留原文'] }] };
  expect((await renderProposalPdf(document)).type).toBe('application/pdf');
});
