import type { ProposalSection } from './proposalRender'

type Metric = NonNullable<ProposalSection['metrics']>[number]
type Table = NonNullable<ProposalSection['table']>
const numeric = /^([+-]?\d[\d,]*(?:\.\d+)?)(?:\s*(亿元|万元|万\s*kWh|元\/kWh|元\/Wp|元\/Wh|元\/W|kWh\/m²|kWh|kWp|kVA|kW|Wp|m\/s|元|%|年|次\/日|次|台|套|块|个))?$/
const parsed = (value: string) => numeric.exec(value.trim())

/** Decimal presentation only, half-even rounding. Never mutates or replaces saved values. */
function display(value: string, places: number, shift = 0, protectSmall = false): string {
  const clean = value.replaceAll(',', ''), negative = clean.startsWith('-')
  const [whole = '0', fraction = ''] = clean.replace(/^[+-]/, '').split('.')
  let scale = fraction.length + shift, digits = BigInt(whole + fraction)
  if (protectSmall && digits !== 0n) {
    const first = (whole + fraction).search(/[1-9]/)
    const leading = first - whole.length
    places = Math.max(places, leading >= 0 ? leading + 2 : 0)
  }
  if (scale > places) {
    const divisor = 10n ** BigInt(scale - places), remainder = digits % divisor
    digits /= divisor
    if (remainder * 2n > divisor || remainder * 2n === divisor && digits % 2n === 1n) digits++
    scale = places
  }
  if(scale<0){digits*=10n**BigInt(-scale);scale=0}
  let text = digits.toString().padStart(scale + 1, '0')
  let integer = scale ? text.slice(0, -scale) : text
  const decimal = scale ? text.slice(-scale).replace(/0+$/, '') : ''
  integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return (negative && digits !== 0n ? '-' : '') + integer + (decimal ? '.' + decimal : '')
}

function precision(context: string): { places: number; protect: boolean } | undefined {
  if (/元\s*\/|单价|电价|均价/.test(context)) return { places: 4, protect: true }
  if (/%|百分|消纳率|IRR|回收期|\b年\b|次数|次\/日|\b次\b/.test(context)) return { places: 2, protect: true }
  if (/kWh\/m²|m\/s/.test(context)) return { places: 2, protect: true }
  if (/规格|容量|额定|kWp|kVA|\bkW\b|\bWp\b/.test(context)) return { places: 4, protect: true }
  if (/kWh|万元|元|数量|\b台\b|\b套\b|\b块\b|\b个\b/.test(context)) return { places: 0, protect: false }
  return undefined
}

export function proposalMetricDisplay(metric: Metric): Metric {
  if (metric.unit) { const {unit,...rest}=metric;return proposalMetricDisplay({...rest,value:metric.value+' '+unit}) }
  const [value, note] = metric.value.split(/(?=（系统预估)/)
  const match = parsed(value ?? '')
  if (!match?.[2]) return { ...metric }
  let unit = match[2].replace(/^万\s*kWh$/, '万 kWh'), shift = 0
  const abs = match[1]!.replace(/[,+-]/g, '').split('.')[0]!.replace(/^0+/, '')
  if ((unit === '元' || unit === 'kWh') && abs.length >= 5) {
    unit = unit === '元' ? '万元' : '万 kWh'; shift = 4
  }
  if(unit==='亿元'){unit='万元';shift=-4}
  const places = /元\/|kWp|kW|kVA|Wp/.test(unit) && !/万 kWh/.test(unit) ? 4 : 2
  return { ...metric, value: display(match[1]!, places, shift, true), unit, ...(note ? { note } : {}) }
}

export function isProposalNumericDisplay(value: string): boolean { return !!parsed(value) }

function tableCell(value: string, context: string): string {
  const match = parsed(value)
  if (!match) return value
  const rule = precision((match[2] ?? '') + ' ' + context)
  return rule ? display(match[1]!, rule.places, 0, rule.protect) + (match[2] ? ' ' + match[2] : '') : value
}

export function proposalTableDisplay(table: Table): Table {
  return { ...table, columns: [...table.columns], rows: table.rows.map(row => row.map((value, index) =>
    tableCell(value, table.columns[index] + (/^(值|配置值)$/.test(table.columns[index] ?? '') ? ' ' + row.slice(0,index).join(' ') : '')))) }
}

export function proposalSectionDisplay(section: ProposalSection): ProposalSection {
  return { ...section,
    ...(section.investmentOverview?{investmentOverview:{...section.investmentOverview,models:section.investmentOverview.models.map(model=>({...model,price:tableCell(model.price,'单价')})),groups:section.investmentOverview.groups.map(group=>({...group,items:group.items.map(proposalMetricDisplay)}))}}:{}),
    ...(section.metrics ? { metrics: section.metrics.map(proposalMetricDisplay) } : {}),
    ...(section.table ? { table: proposalTableDisplay(section.table) } : {}),
    ...(section.details ? { details: section.details.map(detail => ({ ...detail, table: proposalTableDisplay(detail.table) })) } : {}),
    ...(section.equipment ? { equipment: section.equipment.map(item => ({ ...item,
      quantity: tableCell(item.quantity, '数量'), totalPower: tableCell(item.totalPower, '规格'), totalCapacity: tableCell(item.totalCapacity, '容量'),
      investmentPrice: tableCell(item.investmentPrice, '单价'), ...(item.investmentTotal ? { investmentTotal: tableCell(item.investmentTotal, '金额 元') } : {}),
    })) } : {}),
  }
}
