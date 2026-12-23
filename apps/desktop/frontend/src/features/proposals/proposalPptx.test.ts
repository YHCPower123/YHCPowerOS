import { afterEach, expect, it, vi } from "vitest";
import { CFB } from "xlsx";
import { renderProposalPptx } from "./proposalPptx";
import type { ProposalDocument } from "./proposalRender";
import { paginateProposal } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';
import { proposalExportFixtures } from './__fixtures__/proposalExportFixtures';

afterEach(() => vi.unstubAllGlobals());
const imageDecoder = () => vi.stubGlobal('Image', class { src = ''; naturalWidth = 360; naturalHeight = 60; async decode() {} });

function readBlob(blob: Blob) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

it("writes editable slides, tables and charts from the proposal data and retains chart gaps", async () => {
  imageDecoder();
  const document: ProposalDocument = {
    title: "广东项目样本 · 项目详细方案", versionLabel: "方案 1 · 资方算法 · 20 年",
    sections: [
      { title: "项目概况", paragraphs: ["业主：示例企业"], metrics: [{ label: "全投资 IRR", value: "9.54" }] },
      { title: "装机规模及投资单价", table: { columns: ["设备", "装机规模", "投资单价"], rows: [["光伏", "1,207.7", "待补"]] } },
      { title: "首年月度运营", charts: [{ title: "首年月度电量", unit: "kWh", labels: ["2026-11", "2026-12", "2027-01"],
        series: [{ name: "光伏发电", values: [123326.21, null, 0] }] }] },
      { title: "20 年运营及收益", charts: [{ title: "运营期收入与业主收益", unit: "元", labels: ["1", "2"],
        series: [{ name: "业主收益", values: [-100, 200] }] }] },
      { title: "公司介绍", paragraphs: ["源和储", "企业简介"] },
      { title: "项目案例", paragraphs: ["案例 A · 已发布说明"] },
    ],
  };
  const file = await renderProposalPptx(document);
  expect(file.type).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
  const archive: { FullPaths: string[] } = CFB.read(new Uint8Array(await readBlob(file)), { type: "array" });
  const read = (name: string) => new TextDecoder().decode(CFB.find(archive, "/" + name).content);
  const presentation = read("ppt/presentation.xml");
  expect(presentation).toContain('cx="12192000" cy="6858000"');
  const slides = archive.FullPaths.filter(path => /\/ppt\/slides\/slide\d+\.xml$/.test(path));
  const markup = slides.map(path => read(path.split("/").slice(1).join("/"))).join("\n");
  for (const text of ["源和储", "项目概况", "9.54", "1,207.7", "首年月度电量", "运营期收入与业主收益", "公司介绍", "案例 A"]) {
    expect(markup).toContain(text);
  }
  expect(markup).toContain('name="table-cell:');
  const chart = read("ppt/charts/chart1.xml");
  expect(chart).toContain('<c:dispBlanksAs val="gap"/>');
  expect(chart).toContain('<c:pt idx="0"><c:v>123326.21</c:v></c:pt>');
  expect(chart).toContain('<c:pt idx="1"><c:v></c:v></c:pt>');
  expect(chart).toContain('<c:pt idx="2"><c:v>0</c:v></c:pt>');
  expect(read("ppt/charts/chart2.xml")).toContain("<c:v>-100</c:v>");
  expect(archive.FullPaths.filter(path => /\/ppt\/embeddings\/.*\.xlsx$/.test(path))).toHaveLength(2);
});

it('writes the exact common page sequence and every metric as native slide text for both real document fixtures', async () => {
  imageDecoder();
  for (const fixture of proposalExportFixtures()) {
    const pages = paginateProposal(fixture.document);
    const archive = CFB.read(new Uint8Array(await readBlob(await renderProposalPptx(fixture.document))), { type: 'array' });
    const slides = (archive as { FullPaths: string[] }).FullPaths.filter(path => /\/ppt\/slides\/slide\d+\.xml$/.test(path))
      .sort((a, b) => Number(/slide(\d+)/.exec(a)![1]) - Number(/slide(\d+)/.exec(b)![1]));
    expect(slides).toHaveLength(pages.length);
    for (const [i, path] of slides.entries()) {
      const xml = new DOMParser().parseFromString(new TextDecoder().decode(CFB.find(archive, path).content), 'application/xml');
      const shapes = Array.from(xml.getElementsByTagNameNS('http://schemas.openxmlformats.org/presentationml/2006/main', 'sp'));
      const roleText = (role: string) => shapes.filter(shape => shape.getElementsByTagNameNS('http://schemas.openxmlformats.org/presentationml/2006/main', 'cNvPr')[0]?.getAttribute('name')?.startsWith(role + ':'))
        .map(shape => Array.from(shape.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main', 't'), node => node.textContent).join(''));
      expect(roleText('heading').join('')).toBe(pages[i]!.title);
      expect(roleText('metric-value')).toEqual(pages[i]!.elements.flatMap(element => element.kind === 'text' && element.role === 'metric-value' ? element.lines : []));
      for(const shape of shapes.filter(shape=>shape.getElementsByTagNameNS('http://schemas.openxmlformats.org/presentationml/2006/main','cNvPr')[0]?.getAttribute('name')?.includes(':'))) {
        expect(shape.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main','bodyPr')[0]?.getAttribute('wrap')).toBe('none');
      }
    }
  }
});
