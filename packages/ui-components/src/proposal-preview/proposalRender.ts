import { BRAND_LOGO, localPhoto, proposalBrand } from './proposalBrand'
export { BRAND_LOGO, localPhoto, proposalBrand } from './proposalBrand'
import { simulationTimelineSvg, type SimulationTimeline } from './simulationTimelineSvg'
import { monthlyAnalysisGeometry, type MonthlyAnalysisChart } from './monthlyAnalysisChart'
import { proposalContentSections, proposalEquipmentRows } from './proposalContent'
import { proposalSectionDisplay } from './proposalDisplay'
import { proposalEditorialSections } from './proposalEditorial'
import { paginateProposal, proposalPagePalette, type ProposalPage } from './proposalPagination'
import { proposalPageSvg } from './proposalPageSvg'
import { renderProposalSlideshow } from './proposalSlideshow'

export interface ProposalDocument {
  title: string
  subtitle?: string
  versionLabel: string
  coverFacts?: string[]
  sections: ProposalSection[]
  footer?: string
  branding?: { name: string; logo?: string }
}

export interface ProposalSection {
  title: string
  paragraphs?: string[]
  metricColumns?: 2|3|4
  metrics?: { label: string; value: string; unit?: string; note?: string }[]
  investmentOverview?: { models: {name:string;capacity:string;price:string}[]; groups: {title:string;items:{label:string;value:string;unit?:string}[]}[] }
  afterMetrics?: { title: string; lines: string[] }
  table?: { columns: string[]; rows: string[][]; /** Explicit saved operating period, presentation metadata only. */ periodMonths?: string[] }
  details?: { title: string; table: NonNullable<ProposalSection['table']> }[]
  photos?: { src: string; caption: string }[]
  equipment?: ProposalEquipment[]
  charts?: { title: string; unit: string; labels: string[]; kind?: 'bar' | 'line'; compact?: boolean; monthlyAnalysis?: MonthlyAnalysisChart; simulationTimeline?: SimulationTimeline; series: { name: string; values: (number | null)[] }[] }[]
}

/** Internal display fields projected from selected archived products; never calculation input. */
export interface ProposalEquipment {
  category?: string
  name: string; brand: string; model: string; specification: string; quantity: string
  totalPower: string; totalCapacity: string; investmentPrice: string; scope?: string; image?: string
  investmentTotal?: string
  investmentScope?: string
  media?: { productId: string; configurationVersion: string; ownership: 'PLATFORM' | 'PERSONAL' }
}

type Chart = NonNullable<ProposalSection['charts']>[number]
type Photo = NonNullable<ProposalSection['photos']>[number]

const INK: string = proposalPagePalette.ink
const MUTED = proposalPagePalette.muted
const ACCENT = proposalPagePalette.accent
const TITLE = proposalPagePalette.title
const ORANGE = proposalPagePalette.green
const COVER = proposalPagePalette.cover
const RING = '#d2ebe2'
const BORDER = proposalPagePalette.border
const PANEL = proposalPagePalette.panel
const TABLE_HEADER = proposalPagePalette.header
const CHART_COLORS = ['#b64a12', '#1b54a1', '#5d721c', '#896111', '#8c426c']
export const proposalColors = {
  ink: INK, muted: MUTED, accent: ACCENT, title: TITLE, orange: ORANGE,
  cover: COVER, ring: RING, border: BORDER, panel: PANEL, tableHeader: TABLE_HEADER, charts: CHART_COLORS,
} as const
const CHART_DASHES = [[], [8, 4], [2, 4], [10, 4, 2, 4], [5, 3, 2, 3]]
const FONT = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", Arial, sans-serif'
const NUMBER_FORMAT = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 5 })
const TWO_DECIMAL_FORMAT = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function numericCell(value: string): boolean {
  return /^[+-]?\d+(?:,\d{3})*(?:\.\d+)?$/.test(value)
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

function chartColor(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length] ?? ACCENT
}

function chartDash(index: number): number[] {
  return CHART_DASHES[index % CHART_DASHES.length] ?? []
}

function sectionNumber(index: number): string {
  return String(index + 1).padStart(2, '0')
}

const PLOT = { width: 626, height: 174, left: 72, right: 598, top: 16, bottom: 140 }

function chartGeometry(chart: Chart, plot = PLOT) {
  const size = chart.labels.length
  let magnitude = 0
  for (const series of chart.series) {
    for (const value of series.values.slice(0, size)) {
      if (typeof value === 'number' && Number.isFinite(value)) magnitude = Math.max(magnitude, Math.abs(value))
    }
  }
  let low = Infinity
  let high = -Infinity
  const normalized = chart.series.map((series) => chart.labels.map((_, index) => {
    const value = series.values[index]
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    const point = value / (magnitude || 1)
    low = Math.min(low, point)
    high = Math.max(high, point)
    return point
  }))
  if (!Number.isFinite(low)) return null
  if (chart.kind === 'bar') {
    low = Math.min(0, low)
    high = Math.max(0, high)
  }
  if (low === high) {
    if (low === 0) high = 1
    else if (low > 0) low = 0
    else high = 0
  }

  const groupWidth = (plot.right - plot.left) / size
  const x = (index: number) => chart.kind === 'bar' ? plot.left + groupWidth * (index + 0.5)
    : size < 2 ? (plot.left + plot.right) / 2
    : plot.left + index * (plot.right - plot.left) / (size - 1)
  const y = (value: number) => plot.bottom - (value - low) * (plot.bottom - plot.top) / (high - low)
  const lines = normalized.map((values, index) => {
    const runs: { x: number; y: number }[][] = []
    let run: { x: number; y: number }[] = []
    values.forEach((value, position) => {
      if (value === null) {
        run = []
      } else {
        if (run.length === 0) runs.push(run)
        run.push({ x: x(position), y: y(value) })
      }
    })
    return { color: chartColor(index), dash: chartDash(index), runs }
  })
  const intervals=plot.bottom-plot.top<110?2:4
  const ticks = Array.from({ length: intervals+1 }, (_, index) => {
    const value = low + (high - low) * (index / intervals)
    const actual = value * (magnitude || 1)
    const label = chart.kind ? TWO_DECIMAL_FORMAT.format(actual)
      : magnitude === 0 ? (index === 0 ? '0' : '') : NUMBER_FORMAT.format(actual)
    return { y: y(value), label }
  })
  const tickCount = Math.min(chart.kind === 'bar' ? 12 : 5, size)
  const labels = Array.from({ length: tickCount }, (_, index) => {
    const position = tickCount === 1 ? 0 : Math.round(index * (size - 1) / (tickCount - 1))
    return { x: x(position), label: chart.labels[position] ?? ' ' }
  })
  const width = groupWidth * 0.72 / chart.series.length
  const bars = chart.kind !== 'bar' ? [] : normalized.flatMap((values, series) => values.flatMap((value, index) => {
    if (value === null) return []
    return [{ x: x(index) + (series - chart.series.length / 2) * width, y: Math.min(y(0), y(value)),
      width: Math.max(1, width - 1), height: Math.max(1, Math.abs(y(0) - y(value))), color: chartColor(series) }]
  }))
  return { lines, ticks, labels, bars }
}

function monthlyAnalysisGraphic(data: MonthlyAnalysisChart) {
  const months = [...data.months].sort((a, b) => a.month.slice(5, 7).localeCompare(b.month.slice(5, 7)))
  const plot = monthlyAnalysisGeometry({ months, bands: data.bands })
  const { width, height, left, right, bottom, metricKind, metricColor, metricLabel } = plot
  const formatMetric = (value: number) => metricKind === 'CONSUMPTION'
    ? TWO_DECIMAL_FORMAT.format(value * 100) + '%' : TWO_DECIMAL_FORMAT.format(value) + '次'
  const grid = [0, 1, 2, 3, 4].map(tick => {
    const value = plot.maximum * tick / 4
    const y = plot.y(value)
    const metricValue = plot.metricMaximum * tick / 4
    return `<line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" stroke="#dce6ee"/>
      <text x="${left - 8}" y="${y + 4}" text-anchor="end">${new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0}).format(value)}</text>` +
      (metricKind ? `<text x="${width - right + 8}" y="${plot.metricY(metricValue) + 4}" fill="${metricColor}">${formatMetric(metricValue)}</text>` : '')
  }).join('')
  const grouped = months.map((month, index) => {
    const label = Number(month.month.slice(5, 7)) + '月'
    const columns = month.measures.map((measure, column) => {
      const x = plot.x(index, column, month.measures.length)
      const bars = plot.bars(measure).filter(bar => bar.value > 0).map(bar =>
        `<rect data-band="${escapeHtml(bar.key)}" x="${x}" y="${plot.y(bar.start + bar.value)}" width="${plot.barWidth}"
          height="${bar.value / plot.maximum * plot.plotHeight}" fill="${escapeHtml(bar.color)}" opacity="${column === 0 ? 1 : .68}">
          <title>${label} ${escapeHtml(measure.label)} · ${escapeHtml(bar.label)} ${TWO_DECIMAL_FORMAT.format(bar.value)} kWh</title>
        </rect>`).join('')
      return `<g data-measure="${escapeHtml(measure.key)}">${bars}<text x="${x + plot.barWidth / 2}" y="${height - bottom + 15}" text-anchor="middle">${column + 1}</text></g>`
    }).join('')
    return `<g>${columns}<text x="${plot.center(index)}" y="${height - 10}" text-anchor="middle" font-weight="700">${label}</text></g>`
  }).join('')
  const metric = plot.metricPoints.length ? `<path d="${plot.metricPath}" fill="none" stroke="${metricColor}" stroke-width="2"/>
    ${plot.metricPoints.map(point => `<circle cx="${point.x}" cy="${point.y}" r="3" fill="${metricColor}" stroke="white">
      <title>${Number(months[point.index]!.month.slice(5, 7))}月 ${metricLabel} ${formatMetric(point.value)}</title></circle>`).join('')}` : ''
  const measures = (months[0]?.measures ?? []).map((measure, index) => ({ label: measure.label, index: index + 1 }))
  const sourceLegend = [...new Map(months.flatMap(month => month.measures.flatMap(measure =>
    (measure.sources ?? []).map(source => [source.key, source] as const)))).values()]
  const gridCharging = months.some(month => month.measures.some(measure => measure.bandLabel === '市电充电量'))
  const bands = [...data.bands, ...sourceLegend]
  const image = months.some(month => month.measures.some(measure => measure.total !== null))
    ? `<g font-family="sans-serif" font-size="16" fill="#526d80">${grid}${grouped}</g>${metric}` : ''
  // Axis geometry remains unchanged; reserve viewport space for enlarged right-axis labels.
  const rightLabel=metricKind?formatMetric(plot.metricMaximum):''
  const labelWidth=Array.from(rightLabel).reduce((sum,char)=>sum+(char.charCodeAt(0)>255?18:10),0)
  const viewportWidth=metricKind?Math.max(width,width-right+8+labelWidth+12):width
  return { width:viewportWidth, height, image, metricLabel: metricKind ? metricLabel : '', metricColor, measures, bands, gridCharging }
}

function htmlMonthlyAnalysis(chart: Chart, data: MonthlyAnalysisChart): string {
  const { width, height, image, metricLabel, metricColor, measures, bands, gridCharging } = monthlyAnalysisGraphic(data)
  const measureLegend = measures.map(measure => `<span><b>${measure.index}</b>${escapeHtml(measure.label)}</span>`).join('')
  const bandLegend = bands.map(band => `<span><i style="background:${escapeHtml(band.color)}"></i>${escapeHtml(band.label)}</span>`).join('')
  const graphic = image
    ? `<div class="plot simulation-monthly" tabindex="0" aria-label="${escapeHtml(chart.title)}"><svg viewBox="0 0 ${width} ${height}" role="img"
      aria-label="${escapeHtml(chart.title)}${metricLabel ? '及' + metricLabel : ''}">${image}</svg></div>`
    : '<p class="muted">暂无可绘制数据</p>'
  return `<figure class="chart"><figcaption>${escapeHtml(chart.title)} <span class="muted">（${escapeHtml(chart.unit)}）</span></figcaption>
    <div class="legend simulation-legend">${measureLegend}${metricLabel ? `<span><i class="simulation-metric" style="background:${metricColor}"></i>${metricLabel}</span>` : ''}</div>
    ${graphic}<div class="legend simulation-legend">${bandLegend}${gridCharging ? '<span>五档充电量仅含市电</span>' : ''}</div></figure>`
}

type SvgLegend = { name: string; color?: string; dashed?: boolean }
function legendRows(items: SvgLegend[], width: number): SvgLegend[][] {
  const rows:SvgLegend[][]=[];let row:SvgLegend[]=[],used=0
  for(const item of items){const size=item.name.length*18+(item.color?28:0)+24
    if(row.length&&used+size>width-24){rows.push(row);row=[];used=0}
    row.push(item);used+=size
  }
  if(row.length)rows.push(row)
  return rows
}
function svgLegend(items: SvgLegend[], width: number, y: number): string {
  return legendRows(items,width).map((row,index)=>{
    const sizes=row.map(item=>item.name.length*18+(item.color?28:0)+24)
    let x=Math.max(12,(width-sizes.reduce((a,b)=>a+b,0))/2)
    const top=y+index*28
    return row.map(({name,color,dashed},i)=>{
      const mark=color?`<line x1="${x}" x2="${x+18}" y1="${top-6}" y2="${top-6}" stroke="${escapeHtml(color)}" stroke-width="3"${dashed?' stroke-dasharray="6 4"':''}/>`:''
      const text=mark+`<text x="${x+(color?26:0)}" y="${top}">${escapeHtml(name)}</text>`;x+=sizes[i]!;return text
    }).join('')
  }).join('')
}

/** Standalone vector chart for document outputs which cannot embed the HTML report. */
export function proposalSimulationImage(chart: Chart) {
  const monthly = chart.monthlyAnalysis && monthlyAnalysisGraphic(chart.monthlyAnalysis)
  const timeline = chart.simulationTimeline && simulationTimelineSvg(chart.simulationTimeline, chart.series, escapeHtml)
  const plot = monthly ?? timeline
  if (!plot?.image) return null
  const topLegend: SvgLegend[] = monthly ? [
    ...monthly.measures.map(measure => ({ name: measure.index + ' ' + measure.label })),
    ...(monthly.metricLabel ? [{ name: monthly.metricLabel, color: monthly.metricColor }] : []),
  ] : []
  const bottomLegend: SvgLegend[] = monthly ? [
    ...monthly.bands.map(band => ({ name: band.label, color: band.color })),
    ...(monthly.gridCharging ? [{ name: '五档充电量仅含市电' }] : []),
  ] : timeline?.legend ?? []
  const top = legendRows(topLegend,plot.width).length * 28
  const bottom = legendRows(bottomLegend,plot.width).length * 28
  const height = plot.height + top + bottom + 8
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${plot.width}" height="${height}" viewBox="0 0 ${plot.width} ${height}">
    <rect width="100%" height="100%" fill="white"/><g fill="#526d80" font-family="sans-serif" font-size="18">${svgLegend(topLegend, plot.width, 20)}
    <g transform="translate(0 ${top})">${plot.image}</g>${svgLegend(bottomLegend, plot.width, top + plot.height + 22)}</g></svg>`
  const data = 'data:image/svg+xml;base64,' + btoa(Array.from(new TextEncoder().encode(svg), value => String.fromCharCode(value)).join(''))
  return { width: plot.width, height, data }
}

function htmlChart(chart: Chart): string {
  if (chart.simulationTimeline) {
    const plot = simulationTimelineSvg(chart.simulationTimeline, chart.series, escapeHtml)
    const legend = plot.legend.map(line => `<span><svg viewBox="0 0 24 8" aria-hidden="true">
      <line x1="0" x2="24" y1="4" y2="4" stroke="${line.color}" stroke-width="2.5"${line.dashed ? ' stroke-dasharray="8 5"' : ''}/>
    </svg>${escapeHtml(line.name)}</span>`).join('')
    return `<figure class="chart"><figcaption>${escapeHtml(chart.title)}</figcaption>
      <div class="plot simulation-monthly" tabindex="0" aria-label="${escapeHtml(chart.title)}">
        <svg viewBox="0 0 ${plot.width} ${plot.height}" role="img" aria-label="${escapeHtml(chart.title)}">${plot.image}</svg>
      </div><div class="legend simulation-legend">${legend}</div></figure>`
  }
  if (chart.monthlyAnalysis) return htmlMonthlyAnalysis(chart, chart.monthlyAnalysis)
  const geometry = chartGeometry(chart)
  let graphic = '<p class="muted">暂无可绘制数据</p>'
  if (geometry) {
    const grid = geometry.ticks.map((tick) =>
      '<line x1="72" x2="598" y1="' + tick.y + '" y2="' + tick.y + '" stroke="' + BORDER + '"/>' +
      '<text x="66" y="' + (tick.y + 4) + '" text-anchor="end">' + escapeHtml(tick.label) + '</text>',
    ).join('')
    const labels = geometry.labels.map((tick) =>
      '<text x="' + tick.x + '" y="162" text-anchor="middle">' + escapeHtml(tick.label) + '</text>',
    ).join('')
    const lines = geometry.lines.map(({ color, dash, runs }) => runs.map((run) => {
      const [first] = run
      if (!first) return ''
      return run.length === 1
        ? '<circle cx="' + first.x + '" cy="' + first.y + '" r="3" fill="' + color + '"/>'
        : '<polyline fill="none" stroke="' + color + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"' +
          (dash.length ? ' stroke-dasharray="' + dash.join(' ') + '"' : '') + ' points="' +
          run.map((point) => point.x.toFixed(2) + ',' + point.y.toFixed(2)).join(' ') + '"/>'
    }).join('')).join('')
    const series = chart.kind === 'bar' ? geometry.bars.map(bar =>
      '<rect x="' + bar.x + '" y="' + bar.y + '" width="' + bar.width + '" height="' + bar.height +
      '" fill="' + bar.color + '"/>').join('') : lines
    graphic = '<div class="plot' + (chart.kind === 'bar' ? ' monthly-bars' : '') + '"><svg viewBox="0 0 626 174" role="img" aria-label="' + escapeHtml(chart.title) + '">' +
      '<g fill="' + MUTED + '" font-size="13">' + grid + labels + '</g>' + series + '</svg></div>'
  }
  const legend = chart.series.map((series, index) =>
    '<span><svg viewBox="0 0 24 8" aria-hidden="true"><line x1="0" x2="24" y1="4" y2="4" stroke="' + chartColor(index) +
      '" stroke-width="2.5"' + (chartDash(index).length ? ' stroke-dasharray="' + chartDash(index).join(' ') + '"' : '') +
      '/></svg>' + escapeHtml(series.name) + '</span>',
  ).join('')
  return '<figure class="chart"><figcaption>' + escapeHtml(chart.title) +
    (chart.unit ? ' <span class="muted">（' + escapeHtml(chart.unit) + '）</span>' : '') +
    '</figcaption>' + graphic + '<div class="legend">' + legend + '</div></figure>'
}

export function renderProposalFlowHtml(document: ProposalDocument): string {
  function renderTable(table: ProposalSection['table'], title: string) {
    return table?.columns.length
      ? '<div class="table-wrap" tabindex="0" aria-label="' + escapeHtml(title) + '明细">' +
        '<table><thead><tr>' + table.columns.map(column => '<th scope="col">' + escapeHtml(column) + '</th>').join('') +
        '</tr></thead><tbody>' + table.rows.map(row => '<tr>' +
          table.columns.map((_, column) => {
            const value = row[column] ?? ''
            return (numericCell(value) ? '<td class="number">' : '<td>') + escapeHtml(value) + '</td>'
          }).join('') +
        '</tr>').join('') + '</tbody></table></div>'
      : ''
  }
  const sections = proposalContentSections({ ...document, sections: proposalEditorialSections(document).map(section => section.source) }).map((section, index) => {
    const content = section.blocks.map(block => {
      switch (block.kind) {
        case 'paragraphs': return block.value.map(paragraph => '<p>' + escapeHtml(paragraph) + '</p>').join('')
        case 'investmentOverview': return '<div class="investment-overview">'+block.value.models.map(model=>'<p>'+[model.name,model.capacity,model.price==='未测算'?'—':model.price].map(escapeHtml).join(' · ')+'</p>').join('')+block.value.groups.map(group=>'<h3>'+escapeHtml(group.title)+'</h3>'+renderTable({columns:['指标','值'],rows:group.items.map(item=>[item.label,[item.value,item.unit].filter(Boolean).join(' ')])},group.title)).join('')+'</div>'
        case 'metrics': return '<dl class="metrics">' + block.value.map(({ label, value,unit,note }) =>
          '<div><dt>' + escapeHtml(label) + '</dt><dd><span style="font-size:1.1rem;font-weight:400">' + escapeHtml(value) + '</span>'+(unit?'<small style="margin-left:12px;font-weight:400">'+escapeHtml(unit)+'</small>':'')+'</dd>'+(note?'<p>'+escapeHtml(note)+'</p>':'')+'</div>').join('') + '</dl>'
        case 'notes': return '<div class="section-notes"><h3>' + escapeHtml(block.value.title) + '</h3>' +
          block.value.lines.map(line => '<p>' + escapeHtml(line) + '</p>').join('') + '</div>'
        case 'table': return renderTable(block.value, section.title)
        case 'equipment': return block.value.map(item => '<h3>' + escapeHtml(item.name) + '</h3>' +
          (item.image && localPhoto(item.image) ? '<img style="max-width:220px;max-height:150px;object-fit:contain" src="' + item.image + '" alt="' + escapeHtml(item.name) + '">' : '<p>暂无图片（本版本未归档设备图片）</p>') +
          renderTable({ columns: ['配置项', '归档值'], rows: proposalEquipmentRows(item) }, item.name)).join('')
        case 'charts': return block.value.map(htmlChart).join('')
        case 'details': return block.value.map(detail => '<details><summary>' + escapeHtml(detail.title) +
          '</summary>' + renderTable(detail.table, detail.title) + '</details>').join('')
        case 'photos': return block.value.filter(photo => localPhoto(photo.src)).map(photo =>
          '<figure class="photo"><img src="' + photo.src + '" alt="' + escapeHtml(photo.caption) + '">' +
          (photo.caption ? '<figcaption>' + escapeHtml(photo.caption) + '</figcaption>' : '') + '</figure>').join('')
      }
    }).join('')
    return '<section><h2><span>' + sectionNumber(index) + '</span>' + escapeHtml(section.title) + '</h2>' +
      content + '</section>'
  }).join('')

  const title = escapeHtml(document.title)
  const subtitle = document.subtitle ? '<p class="subtitle">' + escapeHtml(document.subtitle) + '</p>' : ''
  const footer = '' // Source footer is preserved once in the common book body.
  const brand = proposalBrand(document)
  const logo = document.branding && brand.logo ? '<img src="' + brand.logo + '" alt="">' : ''
  const defaultLogo = document.branding ? '' :
    '.brand::before{content:"";flex:none;width:38px;height:38px;border-radius:5px;background:#fff url("' +
    brand.logo + '") center / 100% auto no-repeat}'
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>' + title + '</title><style>' + HTML_CSS + defaultLogo + '</style></head><body><main>' +
    '<header><div class="brand">' + logo + escapeHtml(brand.name) + '</div><div class="version">' +
    escapeHtml(document.versionLabel) + '</div><h1>' + title + '</h1>' + subtitle + '</header>' +
    '<div class="sections">' + sections + '</div><footer>' + escapeHtml(brand.name) + footer + '</footer></main></body></html>'
}

const HTML_CSS = [
  ':root{--proposal-ink:' + INK + ';--proposal-muted:' + MUTED + ';--proposal-accent:' + ACCENT + ';--proposal-title:' + TITLE +
    ';--proposal-orange:' + ORANGE + ';--proposal-cover:' + COVER + ';--proposal-border:' + BORDER + ';--proposal-panel:' + PANEL + '}',
  '*{box-sizing:border-box}body{margin:0;background:#f7f4f0;color:var(--proposal-ink);font:16px/1.65 ' + FONT + ';overflow-wrap:anywhere}',
  'main{max-width:900px;margin:32px auto;background:#fff;border:1px solid var(--proposal-border);border-radius:12px;overflow:hidden}',
  'header{position:relative;isolation:isolate;overflow:hidden;padding:32px 48px 40px;background:var(--proposal-cover);border-left:7px solid var(--proposal-orange)}',
  'header::before{content:"";position:absolute;z-index:-1;right:-54px;top:12px;width:clamp(130px,28vw,240px);aspect-ratio:1;border:clamp(19px,5vw,33px) solid ' + RING + ';border-radius:50%}',
  '.brand{display:flex;align-items:center;gap:10px;color:var(--proposal-ink);font-size:.83rem;font-weight:700;letter-spacing:.08em}',
  '.brand img{flex:none;width:38px;height:38px;object-fit:contain;border-radius:5px;background:#fff}',
  '.version{margin-top:18px;color:var(--proposal-accent);font-size:.83rem;font-weight:700;letter-spacing:.08em}',
  'h1{font-size:clamp(1.8rem,5vw,3.15rem);line-height:1.22;letter-spacing:-.03em;margin:6px 0 0;color:var(--proposal-title)}',
  '.subtitle{margin:9px 0 0;color:var(--proposal-muted)}',
  '.sections{padding:12px 48px 34px}section{padding:23px 0 16px}section+section{border-top:1px solid var(--proposal-border)}',
  '.sections>section:first-child h2{position:relative}.sections>section:first-child h2::before{content:"";position:absolute;left:-14px;top:2px;bottom:2px;width:3px;background:var(--proposal-orange)}',
  'h2{color:var(--proposal-accent);font-size:1.3rem;line-height:1.4;margin:0 0 10px;display:flex;gap:12px;align-items:baseline}',
  'h2 span{color:var(--proposal-accent);font-size:.8rem;letter-spacing:.08em;flex:none}p{margin:0 0 10px;white-space:pre-wrap}',
  '.section-notes{margin-top:16px}.section-notes h3{margin:0 0 6px;color:var(--proposal-accent);font-size:1rem}.section-notes p{margin:0 0 4px}',
  '.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:14px 0 0}',
  '.metrics:has(>div:nth-child(2):last-child){grid-template-columns:repeat(2,minmax(0,1fr))}.metrics:has(>div:only-child){grid-template-columns:1fr}',
  '.metrics div,.chart{border:1px solid var(--proposal-border);border-radius:8px;padding:14px}',
  '.metrics div{background:var(--proposal-panel);border-bottom:2px solid var(--proposal-orange)}',
  'dt,.muted{color:var(--proposal-muted);font-size:.88rem}dd{margin:2px 0 0;color:var(--proposal-ink);font-weight:700;font-size:1.18rem;font-variant-numeric:tabular-nums}',
  '.table-wrap,.plot{overflow:auto}table{width:100%;border-collapse:collapse;font-size:.9rem;margin:8px 0}',
  'td,th{padding:8px 10px;text-align:left;vertical-align:top;border-bottom:1px solid var(--proposal-border);min-width:5rem;white-space:pre-wrap}',
  '.number{white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums}th{background:' + TABLE_HEADER + ';color:var(--proposal-accent);font-weight:700}',
  'details{margin:10px 0;border:1px solid var(--proposal-border);border-radius:8px}summary{cursor:pointer;padding:10px 14px;font-weight:600;background:var(--proposal-panel)}details table{margin:0}details th:first-child{position:sticky;left:0}details td:first-child{position:sticky;left:0;background:#fff}',
  'tbody tr:nth-child(even){background:#fffbf7}figure{margin:14px 0}.chart figcaption{color:var(--proposal-accent);font-weight:700}',
  '.plot svg{display:block;width:100%;max-height:240px}.legend{display:flex;gap:6px 16px;flex-wrap:wrap;color:var(--proposal-muted);font-size:.85rem}',
  '.monthly-bars svg{min-width:470px}',
  '.legend span{display:inline-flex;align-items:center;gap:6px}.legend svg{flex:none;width:20px;height:8px}',
  '.photo{display:grid;gap:6px;color:var(--proposal-muted);font-size:.9rem}.photo img{display:block;max-width:100%;max-height:400px;object-fit:contain;border-radius:8px}',
  'footer{padding:16px 48px 22px;border-top:1px solid var(--proposal-border);background:var(--proposal-panel);color:var(--proposal-muted);font-size:.83rem}footer p{margin:4px 0 0}',
  '.simulation-monthly{overflow-x:auto}.simulation-monthly svg{min-width:630px}.simulation-legend{justify-content:center}.simulation-legend span{display:inline-flex;align-items:center;gap:.3em}.simulation-legend b{min-width:1.3em;border:1px solid #dce6ee;border-radius:4px;text-align:center;font-weight:500}.simulation-legend i{display:inline-block;width:.65em;height:.65em;border-radius:.16em}.simulation-legend i.simulation-metric{width:1.2em;height:2px;position:relative}.simulation-metric:after{content:"";position:absolute;left:40%;top:-2px;width:6px;height:6px;border-radius:50%;background:inherit}',
  '@media(max-width:600px){main{margin:0;border:0;border-radius:0}header{padding:26px 20px 30px}.sections{padding:4px 20px 22px}footer{padding:14px 20px 18px}}',
  '@media(max-width:410px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}',
  '@media print{main{max-width:none;margin:0;border:0}.chart,.photo,header{break-inside:avoid}thead{display:table-header-group}*{print-color-adjust:exact}}',
].join('\n')

const PAGE_WIDTH = 794
const PAGE_HEIGHT = 1123
const MARGIN = 48
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
const PDF_BOTTOM = PAGE_HEIGHT - 56
const PDF_CONTINUED_TOP = 78
const TABLE_GROUP_SIZE = 8
const TABLE_STEP = 21
const TABLE_PADDING = 10

type Context = CanvasRenderingContext2D
type Paint = (context: Context, y: number) => void
type Page = { height: number; paint: ((context: Context) => void)[] }

function font(context: Context, size: number, bold = false): void {
  context.font = (bold ? '700 ' : '400 ') + size + 'px ' + FONT
}

function text(context: Context, value: string, x: number, y: number, size: number, color = INK, bold = false, maxWidth?: number): void {
  font(context, size, bold)
  context.textBaseline = 'top'
  context.fillStyle = color
  if (maxWidth === undefined) context.fillText(value, x, y)
  else context.fillText(value, x, y, maxWidth)
}

const WORDS = new Intl.Segmenter('zh-CN', { granularity: 'word' })
const GRAPHEMES = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })

function wrap(context: Context, value: string, width: number, size: number, bold = false): string[] {
  font(context, size, bold)
  const lines: string[] = []
  for (const paragraph of value.split(/\r\n|\r|\n/)) {
    let line = ''
    const add = (part: string) => {
      if (line && context.measureText(line + part).width > width) {
        const hanging = /^[，。！？；：、）》】」』〉〕％]/u.test(part)
          ? [...GRAPHEMES.segment(line)].at(-1)
          : undefined
        if (hanging && hanging.index > 0) {
          lines.push(line.slice(0, hanging.index).trimEnd())
          line = hanging.segment
        } else {
          lines.push(line.trimEnd())
          line = ''
        }
      }
      line += line ? part : part.trimStart()
    }
    for (const { segment } of WORDS.segment(paragraph)) {
      if (context.measureText(segment).width <= width) add(segment)
      else for (const { segment: character } of GRAPHEMES.segment(segment)) add(character)
    }
    lines.push(line.trimEnd())
  }
  return lines
}

function fill(context: Context, color: string, x: number, y: number, width: number, height: number): void {
  context.fillStyle = color
  context.fillRect(x, y, width, height)
}

class Flow {
  private current: Page = { height: PAGE_HEIGHT, paint: [] }
  readonly pages: Page[] = [this.current]
  private cursor = 0

  constructor(
    private readonly paged: boolean,
    private readonly logo: HTMLImageElement | null,
    private readonly brand: string,
  ) {}

  nextPage(): void {
    this.cursor = PDF_CONTINUED_TOP
    this.current = { height: PAGE_HEIGHT, paint: [] }
    this.pages.push(this.current)
    this.addAt(0, (context, y) => {
      fill(context, COVER, 0, y, PAGE_WIDTH, 54)
      fill(context, ORANGE, 0, y, 7, 54)
      paintBrand(context, this.logo, this.brand, y + 13, 28)
    })
  }

  get available(): number {
    return this.paged ? PDF_BOTTOM - this.cursor : Infinity
  }

  ensure(height: number): void {
    if (height > this.available) this.nextPage()
  }

  private addAt(y: number, paint: Paint): void {
    this.current.paint.push((context) => paint(context, y))
  }

  add(height: number, paint?: Paint): void {
    this.ensure(height)
    if (paint) this.addAt(this.cursor, paint)
    this.cursor += height
  }

  space(height: number, paint?: Paint): void {
    if (height <= this.available) this.add(height, paint)
  }

  finish(): Page[] {
    if (!this.paged) this.current.height = this.cursor + 56
    this.pages.forEach((page, index) => page.paint.push((context) => {
      const y = page.height - 43
      fill(context, BORDER, MARGIN, y, CONTENT_WIDTH, 1)
      text(context, this.brand, MARGIN, y + 12, 13, MUTED)
      if (this.paged) {
        const number = sectionNumber(index) + ' / ' + String(this.pages.length).padStart(2, '0')
        context.textAlign = 'right'
        text(context, number, PAGE_WIDTH - MARGIN, y + 12, 13, MUTED)
        context.textAlign = 'left'
      }
    }))
    return this.pages
  }
}

function addLines(flow: Flow, lines: string[], x: number, size: number, step: number, color = INK, bold = false): void {
  let offset = 0
  while (offset < lines.length) {
    flow.ensure(step)
    const count = Math.min(lines.length - offset, Math.floor(flow.available / step))
    const chunk = lines.slice(offset, offset + count)
    flow.add(chunk.length * step, (context, y) => {
      chunk.forEach((line, index) => text(context, line, x, y + index * step, size, color, bold))
    })
    offset += count
  }
}

function paintBrand(context: Context, logo: HTMLImageElement | null, brand: string, y: number, size: number): void {
  if (logo) {
    fill(context, '#ffffff', MARGIN, y, size, size)
    const scale = size / Math.max(logo.naturalWidth, logo.naturalHeight)
    const width = logo.naturalWidth * scale, height = logo.naturalHeight * scale
    context.drawImage(logo, MARGIN + (size - width) / 2, y + (size - height) / 2, width, height)
  }
  text(context, brand, MARGIN + (logo ? size + 10 : 0), y + (size - 15) / 2, 15, INK, true)
}

function paintCover(context: Context, y: number, height: number): void {
  fill(context, COVER, 0, y, PAGE_WIDTH, height)
  fill(context, ORANGE, 0, y, 7, height)
  context.save()
  context.beginPath()
  context.rect(0, y, PAGE_WIDTH, height)
  context.clip()
  context.beginPath()
  context.arc(PAGE_WIDTH - 48, 122, 115, 0, 2 * Math.PI)
  context.lineWidth = 30
  context.strokeStyle = RING
  context.stroke()
  context.restore()
}

function addHero(flow: Flow, context: Context, document: ProposalDocument, logo: HTMLImageElement | null): void {
  const title = wrap(context, document.title, CONTENT_WIDTH, 40, true)
  const subtitle = document.subtitle ? wrap(context, document.subtitle, CONTENT_WIDTH, 19) : []
  const version = wrap(context, document.versionLabel, CONTENT_WIDTH, 15, true)
  flow.add(68, (canvas, y) => {
    paintCover(canvas, y, 68)
    paintBrand(canvas, logo, proposalBrand(document).name, y + 18, 38)
  })
  const addCoverLines = (lines: string[], size: number, step: number, color: string, bold: boolean) => {
    for (const line of lines) {
      flow.add(step, (canvas, y) => {
        paintCover(canvas, y, step)
        text(canvas, line, MARGIN, y + 1, size, color, bold)
      })
    }
  }
  addCoverLines(version, 15, 24, ACCENT, true)
  addCoverLines(title, 40, 52, TITLE, true)
  addCoverLines(subtitle, 19, 28, MUTED, false)
  flow.space(26, (canvas, y) => paintCover(canvas, y, 26))
}

function addMetrics(flow: Flow, context: Context, metrics: NonNullable<ProposalSection['metrics']>): void {
  const gap = 12
  const columns = Math.min(3, metrics.length)
  const width = (CONTENT_WIDTH - gap * (columns - 1)) / columns
  for (let index = 0; index < metrics.length; index += columns) {
    const group = metrics.slice(index, index + columns).map((metric) => [
      ...wrap(context, metric.label, width - 28, 15).map((value) => ({ value, highlight: false })),
      ...wrap(context, metric.value, width - 28, 20, true).map((value) => ({ value, highlight: true })),
    ])
    const length = Math.max(...group.map((lines) => lines.length))
    for (let offset = 0; offset < length;) {
      flow.ensure(57)
      const count = Math.min(length - offset, Math.floor((flow.available - 31) / 26))
      const rows = group.map((lines) => lines.slice(offset, offset + count))
      const height = count * 26 + 22
      flow.add(height + 9, (canvas, y) => rows.forEach((lines, column) => {
        if (lines.length === 0) return
        const x = MARGIN + column * (width + gap)
        fill(canvas, PANEL, x, y, width, height)
        fill(canvas, ORANGE, x, y + height - 2, width, 2)
        lines.forEach((line, row) => text(canvas, line.value, x + 14, y + 10 + row * 26,
          line.highlight ? 20 : 15, line.highlight ? INK : MUTED, line.highlight))
      }))
      offset += count
    }
  }
}

function addTable(flow: Flow, context: Context, table: NonNullable<ProposalSection['table']>): void {
  const columns = table.columns.length
  if (!columns) return
  // Split very wide tables into consecutive column groups at a readable width.
  for (let start = 0; start < columns; start += TABLE_GROUP_SIZE) {
    const group = table.columns.slice(start, start + TABLE_GROUP_SIZE)
    const width = CONTENT_WIDTH / group.length
    const step = TABLE_STEP
    const padding = TABLE_PADDING
    const cellWidth = width - 2 * padding
    const wrapCells = (cells: string[], bold: boolean) => group.map((_, index) => {
      const value = cells[index] ?? ''
      return !bold && numericCell(value) ? [value] : wrap(context, value, cellWidth, 14, bold)
    })
    const measure = (cells: string[][]) => Math.max(...cells.map((cell) => cell.length))
    const paint = (cells: string[][], height: number, header: boolean, striped = false): Paint => (canvas, y) => {
      fill(canvas, header ? TABLE_HEADER : striped ? '#fffbf7' : '#ffffff', MARGIN, y, CONTENT_WIDTH, height)
      fill(canvas, BORDER, MARGIN, y + height - 1, CONTENT_WIDTH, 1)
      cells.forEach((cell, index) => {
        cell.forEach((line, row) => {
          const numberWidth = !header && numericCell(line) ? cellWidth : undefined
          text(canvas, line, MARGIN + index * width + padding, y + 7 + row * step, 14, header ? ACCENT : INK, header, numberWidth)
        })
      })
    }
    const header = wrapCells(group, true)
    // For unusually long headers, render all header text once and use a short repeated marker.
    const headerLength = measure(header)
    const repeatHeader = headerLength > 8 ? group.map((_, index) => [String(start + index + 1)]) : header
    const repeatHeight = measure(repeatHeader) * step + 14
    if (headerLength > 8) {
      for (let offset = 0; offset < headerLength; offset += 8) {
        const chunk = header.map((cell) => cell.slice(offset, offset + 8))
        const height = measure(chunk) * step + 14
        flow.add(height, paint(chunk, height, true))
      }
    }
    const startTable = () => flow.add(repeatHeight, paint(repeatHeader, repeatHeight, true))
    flow.ensure(repeatHeight + step + 14)
    startTable()
    table.rows.forEach((row, rowIndex) => {
      const cells = wrapCells(row.slice(start, start + group.length), false)
      const length = measure(cells)
      let offset = 0
      while (offset < length) {
        if (flow.available < step + 14) {
          flow.nextPage()
          startTable()
        }
        const count = Math.min(length - offset, Math.floor((flow.available - 14) / step))
        const chunk = cells.map((cell) => cell.slice(offset, offset + count))
        const height = count * step + 14
        flow.add(height, paint(chunk, height, false, rowIndex % 2 === 1))
        offset += count
      }
    })
    flow.space(15)
  }
}

function chartTitle(chart: Chart): string {
  return chart.title + (chart.unit ? '（' + chart.unit + '）' : '')
}

async function addChart(flow: Flow, context: Context, chart: Chart): Promise<void> {
  const graphic = proposalSimulationImage(chart)
  if (graphic) {
    const image = await new Promise<HTMLImageElement | null>(resolve => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => resolve(null)
      element.src = graphic.data
    })
    if (image) {
      const title = wrap(context, chartTitle(chart), CONTENT_WIDTH, 18, true)
      const height = CONTENT_WIDTH * graphic.height / graphic.width
      flow.ensure(title.length * 25 + height + 12)
      addLines(flow, title, MARGIN, 18, 25, ACCENT, true)
      flow.add(height + 9, (canvas, y) => canvas.drawImage(image, MARGIN, y, CONTENT_WIDTH, height))
      return
    }
  }
  const geometry = chartGeometry(chart)
  const title = wrap(context, chartTitle(chart), CONTENT_WIDTH, 18, true)
  const chartHeight = geometry ? PLOT.height : 28
  flow.ensure(Math.min(title.length, 3) * 25 + chartHeight + 14)
  addLines(flow, title, MARGIN, 18, 25, ACCENT, true)
  flow.add(chartHeight + 6, (canvas, y) => {
    if (!geometry) {
      text(canvas, '暂无可绘制数据', MARGIN, y, 14, MUTED)
      return
    }
    canvas.save()
    canvas.translate(MARGIN + (CONTENT_WIDTH - PLOT.width) / 2, y)
    for (const tick of geometry.ticks) {
      fill(canvas, BORDER, PLOT.left, tick.y, PLOT.right - PLOT.left, 1)
      canvas.textAlign = 'right'
      text(canvas, tick.label, PLOT.left - 6, tick.y - 7, 13, MUTED)
    }
    canvas.textAlign = 'center'
    geometry.labels.forEach((tick) => text(canvas, tick.label, tick.x, 150, 13, MUTED))
    canvas.lineWidth = 2.5
    canvas.lineJoin = 'round'
    canvas.lineCap = 'round'
    for (const bar of geometry.bars) fill(canvas, bar.color, bar.x, bar.y, bar.width, bar.height)
    for (const { color, dash, runs } of chart.kind === 'bar' ? [] : geometry.lines) {
      canvas.setLineDash(dash)
      canvas.strokeStyle = color
      canvas.fillStyle = color
      for (const run of runs) {
        const [first, ...rest] = run
        if (!first) continue
        canvas.beginPath()
        if (rest.length === 0) {
          canvas.arc(first.x, first.y, 3, 0, 2 * Math.PI)
          canvas.fill()
        } else {
          canvas.moveTo(first.x, first.y)
          rest.forEach((point) => canvas.lineTo(point.x, point.y))
          canvas.stroke()
        }
      }
    }
    canvas.restore()
  })
  const legend = chart.series.map((series, index) => ({
    lines: wrap(context, series.name, CONTENT_WIDTH - 20, 14),
    color: chartColor(index),
    dash: chartDash(index),
  }))
  let x = MARGIN
  let row: { x: number; label: string; color: string; dash: number[] }[] = []
  const flush = () => {
    const items = row
    if (items.length) flow.add(22, (canvas, y) => items.forEach((item) => {
      canvas.save()
      canvas.strokeStyle = item.color
      canvas.lineWidth = 2.5
      canvas.setLineDash(item.dash)
      canvas.beginPath()
      canvas.moveTo(item.x, y + 9)
      canvas.lineTo(item.x + 20, y + 9)
      canvas.stroke()
      canvas.restore()
      text(canvas, item.label, item.x + 26, y, 14, MUTED)
    }))
    x = MARGIN
    row = []
  }
  font(context, 14)
  legend.forEach(({ lines, color, dash }) => {
    for (const label of lines) {
      const width = context.measureText(label).width + 42
      if (x + width > PAGE_WIDTH - MARGIN) flush()
      row.push({ x, label, color, dash })
      x += width
    }
  })
  flush()
  flow.space(12)
}

function loadPhoto(photo: Photo): Promise<HTMLImageElement | null> {
  if (!localPhoto(photo.src)) return Promise.resolve(null)
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image.naturalWidth && image.naturalHeight ? image : null)
    image.onerror = () => resolve(null)
    image.src = photo.src
  })
}

function sectionLeadHeight(context: Context, section: ProposalSection): number {
  if (section.paragraphs?.length) return 26
  if (section.metrics?.length) return 57
  if (section.table?.columns.length) {
    const group = section.table.columns.slice(0, TABLE_GROUP_SIZE)
    const width = CONTENT_WIDTH / group.length - 2 * TABLE_PADDING
    const lines = Math.max(...group.map((label) => wrap(context, label, width, 14, true).length))
    return Math.min(8, lines) * TABLE_STEP + 14 + (lines <= 8 ? TABLE_STEP + 14 : 0)
  }
  const chart = section.charts?.[0]
  if (chart) {
    const title = wrap(context, chartTitle(chart), CONTENT_WIDTH, 18, true)
    return Math.min(title.length, 3) * 25 + PLOT.height + 14
  }
  return 0
}

function photoDimensions(image: HTMLImageElement) {
  const scale = Math.min(CONTENT_WIDTH / image.naturalWidth, 350 / image.naturalHeight)
  return { width: image.naturalWidth * scale, height: image.naturalHeight * scale }
}

/** The image has one text for a figure and its unit. */
const withUnit = <T extends { value: string; unit?: string }>(metric: T): T => metric.unit ? { ...metric, value: `${metric.value} ${metric.unit}` } : metric

async function proposalPages(document: ProposalDocument, paged: boolean): Promise<Page[]> {
  const measure = window.document.createElement('canvas').getContext('2d')
  if (!measure) throw new Error('当前环境无法生成方案图像。')
  const brand = proposalBrand(document)
  const logo = await loadPhoto({ src: brand.logo, caption: '' })
  const flow = new Flow(paged, logo, brand.name)
  addHero(flow, measure, document, logo)
  for (const [index, content] of proposalContentSections({ ...document, sections: document.sections.map(proposalSectionDisplay) }).entries()) {
    const section = content.source
    const heading = wrap(measure, section.title, CONTENT_WIDTH - 34, 23, true)
    const photos = (section.photos ?? []).map(async (photo) => ({ ...photo, image: await loadPhoto(photo) }))
    let leadHeight = sectionLeadHeight(measure, section)
    if (!leadHeight) {
      for (const photo of photos) {
        const { image, caption } = await photo
        if (image) {
          leadHeight = photoDimensions(image).height + 8 + (caption ? 22 : 0)
          break
        }
      }
    }
    flow.ensure(Math.min(22 + heading.length * 32 + leadHeight, PDF_BOTTOM - PDF_CONTINUED_TOP))
    flow.add(22)
    flow.add(0, (context, y) => {
      if (index === 0) fill(context, ORANGE, MARGIN - 12, y + 2, 3, 25)
      text(context, sectionNumber(index), MARGIN, y + 4, 14, ACCENT, true)
    })
    addLines(flow, heading, MARGIN + 34, 23, 32, ACCENT, true)
    for (const block of content.blocks) {
      switch (block.kind) {
      case 'paragraphs': for (const paragraph of block.value) {
        addLines(flow, wrap(measure, paragraph, CONTENT_WIDTH, 17), MARGIN, 17, 26)
        flow.space(8)
      } break
      case 'metrics': addMetrics(flow, measure, block.value.map(withUnit)); break
      case 'investmentOverview': {
        for (const model of block.value.models) {
          addLines(flow, wrap(measure, [model.name, model.capacity, model.price === '未测算' ? '—' : model.price].join(' · '), CONTENT_WIDTH, 17), MARGIN, 17, 26)
        }
        for (const group of block.value.groups) {
          flow.ensure(120)
          flow.space(8)
          addLines(flow, wrap(measure, group.title, CONTENT_WIDTH, 17, true), MARGIN, 17, 26, ACCENT, true)
          addMetrics(flow, measure, group.items.map(withUnit))
        }
        break
      }
      case 'notes': {
      flow.ensure(58)
      flow.add(10)
      addLines(flow, wrap(measure, block.value.title, CONTENT_WIDTH, 17, true), MARGIN, 17, 24, ACCENT, true)
      for (const paragraph of block.value.lines) {
        addLines(flow, wrap(measure, paragraph, CONTENT_WIDTH, 17), MARGIN, 17, 26)
      }
      break
    }
    case 'table': addTable(flow, measure, block.value); break
    case 'equipment': for (const item of block.value) {
      addLines(flow, wrap(measure, item.name, CONTENT_WIDTH, 18, true), MARGIN, 18, 26, ACCENT, true)
      if (item.image) {
        const image = await loadPhoto({ src: item.image, caption: item.name })
        if (image) {
          const ratio = Math.min(180 / image.naturalWidth, 130 / image.naturalHeight)
          const width = image.naturalWidth * ratio, height = image.naturalHeight * ratio
          flow.ensure(height + 10); flow.add(height + 10, (context, y) => context.drawImage(image, MARGIN, y, width, height))
        }
      }
      addTable(flow, measure, { columns: ['设备配置项', '归档值'], rows: proposalEquipmentRows(item) })
    } break
    case 'charts': for (const chart of block.value) await addChart(flow, measure, chart); break
    case 'details': for (const detail of block.value) {
      const title = wrap(measure, detail.title, CONTENT_WIDTH, 17, true)
      flow.ensure(title.length * 24 + 70)
      addLines(flow, title, MARGIN, 17, 24, ACCENT, true)
      addTable(flow, measure, detail.table)
    } break
    case 'photos': for (const photo of photos) {
      const { image, caption: description } = await photo
      if (!image) continue
      const { width, height } = photoDimensions(image)
      const caption = description ? wrap(measure, description, CONTENT_WIDTH, 14) : []
      flow.ensure(height + 8 + (caption.length ? 22 : 0))
      flow.add(height + 8, (context, y) => context.drawImage(image, MARGIN + (CONTENT_WIDTH - width) / 2, y, width, height))
      addLines(flow, caption, MARGIN, 14, 22, MUTED)
      flow.space(12)
    } break
    }
    }
    flow.space(8, (context, y) => fill(context, BORDER, MARGIN, y + 6, CONTENT_WIDTH, 1))
  }
  if (document.footer) {
    flow.space(16)
    addLines(flow, wrap(measure, document.footer, CONTENT_WIDTH, 14), MARGIN, 14, 22, MUTED)
  }
  return flow.finish()
}

function paintPage(page: Page, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(PAGE_WIDTH * scale)
  canvas.height = Math.round(page.height * scale)
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('当前环境无法生成方案图像。')
  context.scale(canvas.width / PAGE_WIDTH, canvas.height / page.height)
  fill(context, '#ffffff', 0, 0, PAGE_WIDTH, page.height)
  page.paint.forEach((paint) => paint(context))
  return canvas
}

export function proposalChartImage(chart: Chart, box?: { width: number; height: number }) {
  const specialized = proposalSimulationImage(chart)
  if (specialized) return specialized
  const width = box?.width ?? 626, height = box?.height ?? 200 + Math.ceil(chart.series.length / 3) * 22
  const legendRows = Math.ceil(chart.series.length / 3)
  const labelWidth=Math.max(1,...chart.series.flatMap(series=>series.values.filter((value):value is number=>value!==null&&Number.isFinite(value)).map(value=>TWO_DECIMAL_FORMAT.format(value).length)))*(box?8.5:7)+16
  const plot = box ? { width, height, left: Math.min(width*.28,Math.max(90,labelWidth)), right: width - 46, top: 12, bottom: height - 60 - Math.max(0, legendRows - 1) * 22 } : PLOT
  const geometry = chartGeometry(chart, plot)
  const grid = geometry?.ticks.map(tick => `<line x1="${plot.left}" x2="${plot.right}" y1="${tick.y}" y2="${tick.y}" stroke="${BORDER}"/><text x="${plot.left - 8}" y="${tick.y + 4}" text-anchor="end">${escapeHtml(tick.label)}</text>`).join('') ?? ''
  const labels = geometry?.labels.map(tick => `<text x="${tick.x}" y="${plot.bottom + 22}" text-anchor="middle">${escapeHtml(tick.label)}</text>`).join('') ?? ''
  const lines = geometry?.lines.map(({ color, dash, runs }) => runs.map(run => run.length === 1
    ? `<circle cx="${run[0]!.x}" cy="${run[0]!.y}" r="3" fill="${color}"/>`
    : `<polyline fill="none" stroke="${color}" stroke-width="2.5"${dash.length ? ` stroke-dasharray="${dash.join(' ')}"` : ''} points="${run.map(point => point.x + ',' + point.y).join(' ')}"/>`).join('')).join('') ?? ''
  const bars = geometry?.bars.map(bar => `<rect x="${bar.x}" y="${bar.y}" width="${bar.width}" height="${bar.height}" fill="${bar.color}"/>`).join('') ?? ''
  const legend = chart.series.map((series, index) => `<text x="${12 + index % 3 * (width - 24) / 3}" y="${height - 8 - (Math.ceil(chart.series.length / 3) - 1 - Math.floor(index / 3)) * 22}" fill="${chartColor(index)}">${escapeHtml(series.name)}</text>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Microsoft YaHei,sans-serif" font-size="${box ? 15 : 13}" fill="${MUTED}"><rect width="100%" height="100%" fill="white"/>${geometry ? grid + labels + (chart.kind === 'bar' ? bars : lines) : '<text x="30" y="80">暂无可绘制数据</text>'}${legend}</svg>`
  return { width, height, data: svgData(svg) }
}

export function svgData(svg: string): string {
  return 'data:image/svg+xml;base64,' + btoa(Array.from(new TextEncoder().encode(svg), value => String.fromCharCode(value)).join(''))
}

export function renderProposalPageSvg(page: ProposalPage): string {
  return proposalPageSvg(page, { photo: localPhoto, chart: element => {
    const image = proposalChartImage(element.chart, element)
    const svg = new TextDecoder().decode(Uint8Array.from(atob(image.data.split(',')[1]!), value => value.charCodeAt(0)))
    const inner = svg.replace(/^<svg\b[^>]*>/, '').replace(/<\/svg>\s*$/, '')
    return `<svg width="${element.width}" height="${element.height}" viewBox="0 0 ${image.width} ${image.height}" preserveAspectRatio="xMidYMid meet">${inner}</svg>`
  } })
}

// Hash of the fixed navigation program only; project strings are XML-escaped markup.
const NAVIGATION_HASH = 'tfxBLDj1BBd8UTeuS35+/EB6Xw7fpQuxy8YeKmG5Y2w='
export function renderProposalHtml(document: ProposalDocument): string {
  const pages = paginateProposal(document)
  return renderProposalSlideshow(document.title, pages, pages.map(renderProposalPageSvg), NAVIGATION_HASH)
}

async function paintPresentationPage(page: ProposalPage, scale: number): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas'); canvas.width = Math.round(1280 * scale); canvas.height = Math.round(720 * scale)
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw Error('当前环境无法生成方案图像。')
  context.scale(scale, scale); context.textBaseline = 'top'
  for (const element of page.elements) {
    if (element.kind === 'rect') {
      context.fillStyle = element.fill; context.fillRect(element.x, element.y, element.width, element.height)
      if (element.stroke) { context.strokeStyle = element.stroke; context.lineWidth = 1; context.strokeRect(element.x, element.y, element.width, element.height) }
    } else if (element.kind === 'text') {
      context.font = `${element.bold ? 700 : 400} ${element.size}px ${element.numeric?'Consolas,monospace':'"Microsoft YaHei",sans-serif'}`; context.fillStyle = element.color
      context.textAlign=element.align??'left'
      const x=element.x+(element.align==='center'?element.width/2:element.align==='right'?element.width:0)
      element.lines.forEach((line, i) => context.fillText(line, x, element.y + i * element.lineHeight))
    } else {
      const src = element.kind === 'chart' ? proposalChartImage(element.chart, element).data : element.src
      if (element.kind === 'photo' && !localPhoto(src)) continue
      const image = new Image(); image.src = src
      try { await image.decode() } catch {
        if (element.kind === 'photo') continue
        throw Error('方案图像无法读取：' + element.chart.title)
      }
      const fit = Math.min(element.width / image.naturalWidth, element.height / image.naturalHeight)
      const width = image.naturalWidth * fit, height = image.naturalHeight * fit
      context.drawImage(image, element.x + (element.width - width) / 2, element.y + (element.height - height) / 2, width, height)
    }
  }
  return canvas
}

async function encodeCanvas(canvas: HTMLCanvasElement, type: 'image/jpeg' | 'image/png'): Promise<Blob> {
  try {
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob?.type === type ? resolve(blob) : reject(new Error('无法编码方案图像。')), type, 0.9)
    })
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

export async function renderProposalPng(document: ProposalDocument): Promise<Blob> {
  const [page] = await proposalPages(document, false)
  if (!page) throw new Error('无法生成简版方案。')
  const scale = Math.min(2, 12_000 / page.height, Math.sqrt(18_000_000 / (PAGE_WIDTH * page.height)))
  if (scale < 0.75) throw new Error('简版内容过长，无法生成清晰的单张图片。')
  return encodeCanvas(paintPage(page, scale), 'image/png')
}

export async function renderProposalPdfPreviewPages(document: ProposalDocument): Promise<Blob[]> {
  const pages = paginateProposal(document)
  const previews: Blob[] = []
  for (const page of pages) {
    previews.push(await encodeCanvas(await paintPresentationPage(page, 1.25), 'image/png'))
  }
  return previews
}

export async function renderProposalPdf(document: ProposalDocument): Promise<Blob> {
  const pages = paginateProposal(document)
  const parts: BlobPart[] = []
  const offsets: number[] = [0]
  const encoder = new TextEncoder()
  let position = 0
  function append(part: string | Blob): void {
    const data = typeof part === 'string' ? encoder.encode(part) : part
    parts.push(data)
    position += typeof part === 'string' ? (data as Uint8Array).byteLength : part.size
  }
  function object(id: number, content: string, stream?: Blob): void {
    offsets[id] = position
    append(id + ' 0 obj\n' + content)
    if (stream) {
      append('\nstream\n')
      append(stream)
      append('\nendstream')
    }
    append('\nendobj\n')
  }

  // Image-only PDF keeps local CJK fonts and chart/photo rendering faithful in PDF readers.
  append('%PDF-1.4\n')
  append(new Blob([new Uint8Array([37, 226, 227, 207, 211, 10])]))
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  const children = pages.map((_, index) => (3 + index * 3) + ' 0 R').join(' ')
  object(2, '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + children + '] >>')
  const paint = 'q\n960 0 0 540 0 0 cm\n/Im0 Do\nQ\n'
  for (const [index, page] of pages.entries()) {
    const id = 3 + index * 3
    const canvas = await paintPresentationPage(page, 1.5)
    const { width, height } = canvas
    const jpeg = await encodeCanvas(canvas, 'image/jpeg')
    const links = page.elements.flatMap(element => {
      if (element.kind !== 'text' || !element.target) return []
      const destination = pages.findIndex(target => target.sectionId === element.target)
      if (destination < 0) return []
      const box = [element.x * .75, 540 - (element.y + element.height) * .75, (element.x + element.width) * .75, 540 - element.y * .75]
      return ['<< /Type /Annot /Subtype /Link /Rect [' + box.join(' ') + '] /Border [0 0 0] /Dest [' + (3 + destination * 3) + ' 0 R /Fit] >>']
    })
    object(id, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540]' +
      ' /Resources << /XObject << /Im0 ' + (id + 1) + ' 0 R >> >> /Contents ' + (id + 2) + ' 0 R' + (links.length ? ' /Annots [' + links.join(' ') + ']' : '') + ' >>')
    object(id + 1, '<< /Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.size + ' >>', jpeg)
    object(id + 2, '<< /Length ' + paint.length + ' >>', new Blob([paint]))
  }
  const xref = position
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n')
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n')
  append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')
  return new Blob(parts, { type: 'application/pdf' })
}



