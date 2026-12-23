import { smoothLineSegments } from '../charts/smoothLineSegments'

export interface SimulationTimeline {
  colors: string[]
  keys: string[]
  hourLabels: string[]
  bands: { label: string; parts: { color: string; share: number }[] }[]
  price: { name: string; values: (number | null)[] } | null
}

const dimensions = { width: 1100, height: 350, left: 68, right: 90, top: 26, bottom: 66 }
const number = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const unitPrice = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
const valid = (v: number | null): v is number => v !== null && Number.isFinite(v)
const plotColor = (value: string | undefined) => value && /^#[0-9a-f]{6}$/i.test(value) ? value : '#526d80'

export function simulationTimelineSvg(
  timeline: SimulationTimeline,
  power: { name: string; values: (number | null)[] }[],
  escape: (label: string) => string,
) {
  const { width, height, left, right, top, bottom } = dimensions
  const plotWidth = width - left - right
  const floor = height - bottom
  const x = (index: number) => left + index * plotWidth / Math.max(timeline.hourLabels.length - 1, 1)
  const ticks = Array.from({ length: 9 }, (_, index) => index / 8)
  const scale = (values: number[]) => {
    let min = Math.min(0, ...values), max = Math.max(0, ...values)
    if (min === max) max = min + 1
    const pad = (max - min) * .05
    max += pad
    if (min < 0) min -= pad
    const range = max - min
    const y = (value: number) => top + (max - value) / range * (floor - top)
    return { y, values: ticks.map(tick => min + tick * range) }
  }
  const energy = scale(power.flatMap(series => series.values.filter(valid)))
  const prices = timeline.price?.values.filter(valid) ?? []
  const priceAxis = prices.length ? scale(prices) : null
  const priceColor = '#c05a71'
  const powerGrid = energy.values.map(value => {
    const y = energy.y(value)
    return `<line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" stroke="#dce6ee"/><text x="${left - 9}" y="${y + 4}" text-anchor="end">${number.format(value)}</text>`
  }).join('')
  const priceTicks = priceAxis ? `<g fill="${priceColor}"><text x="${width - 8}" y="14" text-anchor="end">元/kWh</text>${priceAxis.values.map(value =>
    `<text x="${width - right + 10}" y="${priceAxis.y(value) + 4}">${unitPrice.format(value)}</text>`).join('')}</g>` : ''
  const traces = (values: (number | null)[], y: (value: number) => number, connect: (points: { x: number; y: number }[]) => string) => {
    const paths: string[] = []
    let points: { x: number; y: number }[] = []
    for (const [index, value] of values.entries()) {
      if (valid(value)) points.push({ x: x(index), y: y(value) })
      else if (points.length) { paths.push(connect(points)); points = [] }
    }
    if (points.length) paths.push(connect(points))
    return paths.join('')
  }
  const powerLines = power.map((series, index) => {
    const color = plotColor(timeline.colors[index])
    const key = timeline.keys[index]
    const dash = key === 'afterRenewable' ? ' stroke-dasharray="8 5"' : ''
    const stroke = key === 'coupled' ? 3.2 : key === 'original' || key === 'afterRenewable' ? 3 : 1.6
    return traces(series.values, energy.y, points => {
      const first = points[0]!, last = points.at(-1)!
      if (points.length === 1) return `<circle data-power-point="" cx="${first.x}" cy="${first.y}" r="3.5" fill="${color}"/>`
      const curve = 'M' + first.x + ',' + first.y + smoothLineSegments(points).map(({ c1, c2, to }) =>
        `C${c1.x},${c1.y} ${c2.x},${c2.y} ${to.x},${to.y}`).join('')
      return `<path d="${curve}L${last.x},${energy.y(0)}L${first.x},${energy.y(0)}Z" fill="${color}" opacity=".12"/>
        <path d="${curve}" fill="none" stroke="${color}" stroke-width="${stroke}"${dash}/>`
    })
  }).join('')
  const priceLine = timeline.price && priceAxis ? traces(timeline.price.values, priceAxis.y, points => {
    if (points.length === 1) return `<circle data-price-point="" cx="${points[0]!.x}" cy="${points[0]!.y}" r="3.5" fill="${priceColor}"/>`
    const path = points.map(({ x, y }, index) => (index ? 'L' : 'M') + x + ',' + y).join('')
    return `<path data-price-line="" d="${path}" stroke="${priceColor}" stroke-width="3.4" stroke-dasharray="10 6" fill="none"/>`
  }) : ''
  const cellWidth = plotWidth / Math.max(timeline.bands.length, 1)
  const bandTop = height - 44
  const bandStrip = timeline.bands.some(cell => cell.parts.length) ? timeline.bands.map((cell, index) => {
    const start = left + index * cellWidth
    let offset = start
    const parts = cell.parts.map(part => {
      const size = cellWidth * part.share
      const rect = `<rect x="${offset}" y="${bandTop}" width="${size}" height="18" fill="${plotColor(part.color)}"/>`
      offset += size
      return rect
    }).join('')
    return `<g data-tariff-band=""><rect x="${start}" y="${bandTop}" width="${cellWidth}" height="18" fill="#edf1f5"/>${parts}
      <text x="${start + cellWidth / 2}" y="${bandTop + 13}" text-anchor="middle">${escape(cell.label)}</text></g>`
  }).join('') : ''
  const hours = timeline.hourLabels.map((label, index) =>
    `<text x="${x(index)}" y="${height - 8}" text-anchor="middle">${escape(label)}</text>`).join('')
  const image = `<g font-family="sans-serif" font-size="13" fill="#526d80">${powerGrid}${priceTicks}
    <text x="${left - 10}" y="14" text-anchor="end">kW</text>
    <line x1="${left}" x2="${width - right}" y1="${energy.y(0)}" y2="${energy.y(0)}" stroke="#9aafbd"/>
    ${powerLines}${priceLine}${bandStrip}${hours}</g>`
  const legend = power.map(({ name }, index) => ({
    name, color: plotColor(timeline.colors[index]), dashed: timeline.keys[index] === 'afterRenewable',
  }))
  if (priceAxis && timeline.price) legend.push({ name: timeline.price.name + '（元/kWh）', color: priceColor, dashed: true })
  return { width, height, image, legend }
}
