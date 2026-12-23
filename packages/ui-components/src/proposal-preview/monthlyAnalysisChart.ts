interface MonthlyMeasure {
  key: string
  label: string
  total: string | null
  bands: (string | null)[]
  bandLabel?: string
  sources?: { key: string; label: string; color: string; value: string | null }[]
}

export interface MonthlyAnalysisChart {
  bands: readonly { key: string; label: string; color: string }[]
  months: readonly {
    month: string
    measures: MonthlyMeasure[]
    metric?: { kind: 'CONSUMPTION' | 'CYCLES'; value: string | null }
  }[]
}

export function monthlyAnalysisGeometry({ months, bands }: MonthlyAnalysisChart) {
  const number = (value: string | null | undefined) =>
    value != null && Number.isFinite(Number(value)) ? Number(value) : null
  const maximum = Math.max(1, ...months.flatMap(month => month.measures.map(measure => number(measure.total) ?? 0))) * 1.08
  const metricKind = months.find(month => month.metric)?.metric?.kind
  const metricLabel = metricKind === 'CONSUMPTION' ? '消纳率' : '充放次数'
  const metricColor = '#a34270'
  const raw = Math.max(1, ...months.map(month => number(month.metric?.value) ?? 0)) / 4
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const metricMaximum = metricKind === 'CONSUMPTION' ? 1
    : [1, 2, 2.5, 5, 10].find(step => step * magnitude >= raw)! * magnitude * 4
  const width = 1000, height = 310, left = 76, top = 14, bottom = 47
  const right = metricKind ? 64 : 12
  const plotHeight = height - top - bottom
  const groupWidth = (width - left - right) / Math.max(months.length, 1)
  const barWidth = Math.min(23, groupWidth * .25)
  const y = (value: number) => top + plotHeight - value / maximum * plotHeight
  const metricY = (value: number) => top + plotHeight - value / metricMaximum * plotHeight
  const center = (index: number) => left + (index + .5) * groupWidth
  const x = (month: number, column: number, columns: number) =>
    center(month) + (column - (columns - 1) / 2) * (barWidth + 4) - barWidth / 2
  const metricPoints = months.flatMap((month, index) => {
    const value = number(month.metric?.value)
    return value === null ? [] : [{ index, value, x: center(index), y: metricY(value) }]
  })
  let prior = -2
  const metricPath = metricPoints.map(point => {
    const command = point.index === prior + 1 ? 'L' : 'M'
    prior = point.index
    return command + point.x + ',' + point.y
  }).join(' ')
  function bars(measure: MonthlyMeasure) {
    const parts = [
      ...bands.map((band, index) => ({ ...band, value: measure.bands[index] })),
      ...(measure.sources ?? []),
    ]
    if (parts.some(part => number(part.value) === null))
      return [{ value: number(measure.total) ?? 0, start: 0, color: '#9bb0bd', key: 'UNCLASSIFIED', label: '未分档' }]
    let cumulative = 0
    return parts.map(part => {
      const value = number(part.value) ?? 0, start = cumulative
      cumulative += value
      return { ...part, value, start }
    })
  }
  return { width, height, left, top, right, bottom, plotHeight, groupWidth, barWidth,
    maximum, metricMaximum, metricKind, metricLabel, metricColor, metricPoints, metricPath, y, metricY, center, x, bars }
}
