import { expect, it } from 'vitest';
import { proposalBookSections } from '../../../../../../packages/ui-components/src/proposal-preview/proposalBook';
import { paginateProposal, proposalPageText } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';
import { proposalExportFixtures } from './__fixtures__/proposalExportFixtures';
import type { ProposalDocument } from './proposalRender';
import { renderProposalHtml } from './proposalRender';
import { createHash } from 'node:crypto';

it('uses one deterministic 16:9 page sequence without forcing every project to 17 pages', () => {
  const fixtures = proposalExportFixtures();
  for (const { document } of fixtures) {
    const before = structuredClone(document), pages = paginateProposal(document);
    expect(pages).toEqual(paginateProposal(document));
    expect(pages.every(page => page.width === 1280 && page.height === 720)).toBe(true);
    expect(pages[0]!.kind).toBe('cover'); expect(pages[1]!.kind).toBe('contents');
    expect(pages.some(page => proposalPageText(page).includes('品牌设置与定制'))).toBe(true);
    for (const section of proposalBookSections(document)) expect(pages.some(page => proposalPageText(page).includes(section.title))).toBe(true);
    expect(document).toEqual(before);
    const values = pages.flatMap(page => page.elements.filter(element => element.kind === 'text' && element.role === 'metric-value'));
    expect(values).toHaveLength(document.sections.reduce((sum, section) => sum + (section.metrics?.length ?? 0), 0));
    expect(pages.map(proposalPageText).join('\n')).toContain('-12.3400');
  }
  expect(paginateProposal(fixtures[0]!.document).length).not.toBe(paginateProposal(fixtures[1]!.document).length);
});

it('fits the supplied wide logo with company copy instead of allocating an artificial full-height photo page', () => {
  const document = proposalExportFixtures()[0]!.document;
  const companyIndex = proposalBookSections(document).findIndex(section => section.title === '公司介绍');
  expect(paginateProposal(document).filter(page => page.sectionId === 'section-' + companyIndex)).toHaveLength(1);
});

it('keeps a detail caption with its first table header rather than orphaning it at a page bottom', () => {
  for (const { document } of proposalExportFixtures()) {
    const page = paginateProposal(document).find(page => page.elements.some(element => element.kind === 'text' && element.text === '可编辑明细'))!;
    expect(page.elements.some(element => element.kind === 'text' && element.role === 'table-heading' && element.text === '名称')).toBe(true);
  }
});

it('retains long Chinese, wide tables and real cases without overflow or source mutation', () => {
  const company = '超长中文企业品牌与项目交付能力介绍'.repeat(9);
  const source: ProposalDocument = { title: company, branding: { name: company }, versionLabel: '固定快照', sections: [
    { title: '宽表', table: { columns: Array.from({ length: 13 }, (_, i) => '字段' + i),
      rows: Array.from({ length: 17 }, (_, row) => Array.from({ length: 13 }, (_, column) => `第${row}行第${column}列` + (column === 7 ? '中文长段'.repeat(80) : ''))) } },
    { title: '公司介绍', paragraphs: [company] }, { title: '项目案例', paragraphs: ['已提供的案例文字 <不执行>'] },
  ] };
  const before = structuredClone(source), pages = paginateProposal(source);
  const text = pages.map(proposalPageText).join('\n');
  for (let row = 0; row < 17; row++) for (let column = 0; column < 13; column++) expect(text).toContain(`第${row}行第${column}列`);
  expect(text).toContain('已提供的案例文字 <不执行>');
  for (const page of pages) for (const element of page.elements) {
    expect(element.x).toBeGreaterThanOrEqual(0); expect(element.y).toBeGreaterThanOrEqual(0);
    expect(element.x + element.width).toBeLessThanOrEqual(1280.01);
    expect(element.y + element.height).toBeLessThanOrEqual(720.01);
  }
  expect(source).toEqual(before);
});

it('keeps missing-company/case statements explicit and settings instructions tied to existing product labels', () => {
  const sections = proposalBookSections({ title: '无品牌输入', versionLabel: '', sections: [] });
  const text = JSON.stringify(sections);
  for (const label of ['未提供', '企业信息及名片管理', '我的企业', '出具方与模板', '出具公司']) expect(text).toContain(label);
  for (const invented of ['DEMO-001', '1.5 MWp', '149 万', '已完成现场复核']) expect(text).not.toContain(invented);
});

it('preserves source footer contacts/versions once and prevents long brand/title/contents collisions', () => {
  const company = '合成超长中文企业名称与品牌能力'.repeat(15);
  const footer = '固定测算版本 v-fixture · 合成联系人 · TEST-PHONE';
  const document: ProposalDocument = { title: '合成项目标题'.repeat(20), branding: { name: company }, versionLabel: '固定快照', footer,
    sections: Array.from({ length: 18 }, (_, i) => ({ title: '长章节名称'.repeat(i % 4 ? 1 : 24) + i, paragraphs: ['原文' + i] })) };
  const pages = paginateProposal(document);
  expect(pages.map(proposalPageText).join('\n').split(footer)).toHaveLength(2);
  const cover = pages[0]!, brand = cover.elements.find(element => element.kind === 'text' && element.role === 'brand')!;
  const title = cover.elements.find(element => element.kind === 'text' && element.role === 'heading')!;
  expect(title.y).toBeGreaterThanOrEqual(brand.y + brand.height + 20);
  for (const page of pages) for (const element of page.elements) expect(element.y + element.height).toBeLessThanOrEqual(720);
  for (const page of pages.filter(page => page.kind === 'contents')) {
    const entries = page.elements.filter(element => element.kind === 'text' && element.target);
    for (const [i, entry] of entries.entries()) for (const other of entries.slice(i + 1)) {
      if (entry.x === other.x) expect(Math.min(entry.y + entry.height, other.y + other.height) - Math.max(entry.y, other.y)).toBeLessThanOrEqual(0);
    }
  }
});

it('keeps native sandbox navigation and hashes only the fixed program, escaping document input', () => {
  const document: ProposalDocument = { title: '<script>untrusted()</script>', versionLabel: '',
    sections: [{ title: '重复标题', paragraphs: ['原文'] }, { title: '重复标题', paragraphs: ['第二段'] }] };
  const html = new DOMParser().parseFromString(renderProposalHtml(document), 'text/html');
  const scripts = html.querySelectorAll('script'); expect(scripts).toHaveLength(1);
  const hash = createHash('sha256').update(scripts[0]!.textContent!).digest('base64');
  expect(html.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')).toContain(`script-src 'sha256-${hash}'`);
  expect(scripts[0]!.textContent).not.toContain('untrusted()');
  expect(html.querySelectorAll('.page-canvas .toc-hit').length).toBeGreaterThan(2);
  const repeated = Array.from(html.querySelectorAll('label.toc-hit'), label => label.getAttribute('for'));
  expect(new Set(repeated).size).toBe(repeated.length);
  for (const target of repeated) expect(html.getElementById(target!)).not.toBeNull();
  expect(html.querySelector<HTMLInputElement>('#reading-mode')?.type).toBe('checkbox');
});
