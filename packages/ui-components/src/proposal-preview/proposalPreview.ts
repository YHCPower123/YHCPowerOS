import {
  renderProposalHtml,
  renderProposalFlowHtml,
  renderProposalPdfPreviewPages,
  renderProposalPng,
  type ProposalDocument,
} from './proposalRender'

export type ProposalPreviewFormat = 'H5' | 'PNG' | 'PDF' | 'PPT' | 'WORD' | 'EXCEL'

export interface ProposalPreviewSheet {
  name: string
  columns: readonly string[]
  rows: readonly (readonly (string | number | null)[])[]
  unitColumn?: number
}

export type ProposalPreview =
  | { kind: 'HTML'; html: string }
  | { kind: 'IMAGES'; images: Blob[] }

const OFFICE_STRIP = [
  '.office-strip{padding:9px 18px;color:var(--proposal-title);background:var(--proposal-panel);font-size:.8rem;font-weight:700}',
  '.office-strip span{margin-left:12px;font-weight:400;color:var(--proposal-muted)}',
].join('\n')

const WORD_STYLE = [
  'body{background:#eaf3f1}',
  'main{max-width:790px;margin:18px auto;border-radius:0;border:1px solid var(--proposal-border);box-shadow:0 2px 8px #71330e20}',
  'header{padding:30px 56px 28px;border-bottom:1px solid var(--proposal-border)}',
  'header::before{width:170px;border-width:24px}',
  'h1{font-size:clamp(1.45rem,3.4vw,2.2rem)}',
  '.sections{padding:6px 56px 28px}',
  '.sections>section{padding-top:18px}',
  'h2{font-size:1.17rem}',
  'footer{background:#fff;padding:14px 56px 24px}',
  '@media(max-width:560px){main{margin:0}header,.sections,footer{padding-left:22px;padding-right:22px}}',
].join('\n')

function renderOfficeDocument(document: ProposalDocument, format: 'PPT' | 'WORD'): string {
  const presentation = format === 'PPT'
  const label = presentation ? 'PPT 版式预览' : 'Word 版式预览'
  const description = presentation ? '按方案章节展示演示版式' : '按方案章节展示文档版式'
  return (presentation ? renderProposalHtml(document) : renderProposalFlowHtml(document))
    .replace('</style>', '\n' + OFFICE_STRIP + '\n' + (presentation ? '' : WORD_STYLE) + '</style>')
    .replace(presentation ? '<header class="toolbar">' : '<main>',
      '<aside class="office-strip" data-office-preview="' + format + '">' + label + '<span>' + description + '</span></aside>' +
      (presentation ? '<header class="toolbar">' : '<main>'))
}

const MAX_SHEET_PREVIEW_ROWS = 200

const WORKBOOK_STYLE = [
  '*{box-sizing:border-box}',
  'body{margin:0;background:#fffaf5;color:#152a40;font:14px/1.5 "Microsoft YaHei",Arial,sans-serif}',
  'header{padding:18px 24px;background:#152a40;color:#fff;overflow-wrap:anywhere}',
  'header p{margin:0;font-size:.8rem;color:#ffe6cd}h1{margin:4px 0;font-size:1.4rem}',
  'nav{position:sticky;top:0;z-index:2;display:flex;gap:8px;overflow-x:auto;padding:10px 16px;background:#fff2e4;border-bottom:1px solid #e8d9cb}',
  'nav a{padding:5px 10px;border:1px solid #e8d9cb;background:#fff;border-radius:4px;color:#152a40;text-decoration:none;white-space:nowrap}',
  'nav a:hover,nav a:focus-visible{border-color:#152a40;text-decoration:underline}',
  'main{padding:12px 16px 22px}section{min-width:0;margin:0 0 18px;scroll-margin-top:64px}',
  'h2{margin:0 0 4px;font-size:1.08rem;overflow-wrap:anywhere}section p{margin:0 0 6px;color:#4c6173}',
  '.sheet-grid{overflow:auto;background:#fff;border:1px solid #e8d9cb}',
  'table{border-collapse:collapse;min-width:100%;font-size:.88rem}',
  'td,th{padding:5px 8px;border-right:1px solid #e8d9cb;border-bottom:1px solid #e8d9cb;vertical-align:top}',
  'thead th,tbody th{background:#fff5eb;color:#4c6173;font-size:.8rem;font-weight:400;text-align:center}',
  'tbody th{width:3em;min-width:3em}td{min-width:7rem;max-width:28rem;white-space:pre-wrap;overflow-wrap:anywhere}',
  'td.number{text-align:right;font-variant-numeric:tabular-nums}',
  'tbody tr:first-child td{background:#152a40;color:#fff;border-bottom:2px solid #f1781b;font-weight:700}tbody tr:nth-child(odd):not(:first-child) td{background:#fff5eb}',
].join('\n')

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

function columnLetter(index: number): string {
  let letter = ''
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    letter = String.fromCharCode(65 + (value - 1) % 26) + letter
  }
  return letter
}

function renderSheet(sheet: ProposalPreviewSheet, index: number): string {
  const visibleRows = sheet.rows.slice(0, MAX_SHEET_PREVIEW_ROWS)
  const columnCount = visibleRows.reduce((count, row) => Math.max(count, row.length), sheet.columns.length)
  const columns = Array.from({ length: columnCount }, (_, column) => column)
  const headers = columns.map((column) => '<th scope="col">' + columnLetter(column) + '</th>').join('')
  const rows = [sheet.columns, ...visibleRows].map((row, rowIndex) =>
    '<tr><th scope="row">' + (rowIndex + 1) + '</th>' + columns.map((column) => {
      const cell = row[column]
      const className = typeof cell === 'number' ? ' class="number"' : ''
      return '<td' + className + '>' + escapeHtml(String(cell ?? '')) + '</td>'
    }).join('') + '</tr>',
  ).join('')
  const rowCount = visibleRows.length < sheet.rows.length
    ? '共 ' + sheet.rows.length + ' 条数据，预览显示前 ' + visibleRows.length + ' 条。'
    : sheet.rows.length ? '共 ' + sheet.rows.length + ' 条数据。' : '暂无已保存数据。'
  const name = escapeHtml(sheet.name)
  return '<section id="sheet-' + index + '"><h2>' + name + '</h2><p>' + rowCount + '</p>' +
    (columns.length ? '<div class="sheet-grid" tabindex="0" aria-label="' + name + '">' +
      '<table><thead><tr><th></th>' + headers + '</tr></thead><tbody>' + rows + '</tbody></table></div>' : '') +
    '</section>'
}

function renderWorkbook(document: ProposalDocument, sheets: readonly ProposalPreviewSheet[]): string {
  const tabs = sheets.map((sheet, index) =>
    '<a href="about:srcdoc#sheet-' + index + '">' + escapeHtml(sheet.name) + '</a>',
  ).join('')
  const title = escapeHtml(document.title)
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>' + title + '</title><style>' + WORKBOOK_STYLE + '</style></head><body>' +
    '<header data-office-preview="EXCEL"><p>Excel 工作簿预览</p><h1>' + title + '</h1>' +
    '<p>' + escapeHtml(document.versionLabel) + '</p></header>' +
    (tabs ? '<nav aria-label="工作表">' + tabs + '</nav>' : '') +
    '<main>' + (sheets.length ? sheets.map(renderSheet).join('') : '<p>暂无已保存数据。</p>') + '</main></body></html>'
}

export async function buildProposalPreview(
  document: ProposalDocument,
  format: ProposalPreviewFormat,
  workbookSheets: readonly ProposalPreviewSheet[] = [],
): Promise<ProposalPreview> {
  switch (format) {
    case 'H5':
      return { kind: 'HTML', html: renderProposalHtml(document) }
    case 'PNG':
      return { kind: 'IMAGES', images: [await renderProposalPng(document)] }
    case 'PDF':
      return { kind: 'IMAGES', images: await renderProposalPdfPreviewPages(document) }
    case 'PPT':
    case 'WORD':
      return { kind: 'HTML', html: renderOfficeDocument(document, format) }
    case 'EXCEL':
      return { kind: 'HTML', html: renderWorkbook(document, workbookSheets) }
  }
}

