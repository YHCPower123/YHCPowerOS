import { proposalSectionDisplay } from './proposalDisplay'
import { proposalBookSections } from './proposalBook'
import type { ProposalDocument, ProposalSection } from './proposalRender'

type Table = NonNullable<ProposalSection['table']>
/** A complete, unambiguous saved year. This validates labels, never computes business values. */
export function proposalCompleteYear(labels: readonly string[]): boolean {
  if (labels.length !== 12 || labels.some(label => !/^\d{4}-(?:0?[1-9]|1[0-2])$/.test(label))) return false
  const sequence = labels.map(label => { const [year, month] = label.split('-').map(Number); return year! * 12 + month! }).sort((a,b) => a-b)
  return sequence.every((value,i) => i === 0 || value === sequence[i-1]! + 1)
}
/** Display orientation only: missing rows are marked, never numerically filled or aggregated. */
export function proposalMonthlyTable(table: Table): (Table & { period: string; totals?: Table }) | undefined {
  if (!/月份|月度/.test(table.columns[0] ?? '')) return
  const match = (value: string) => /^(?:(\d{4})[-/])?(\d{1,2})(?:月)?$/.exec(value)
  const rows = table.rows.filter(row => match(row[0] ?? ''))
  const totals = table.rows.filter(row => /^(?:全年|年度)?(?:总计|合计)$/.test(row[0] ?? ''))
  const explicit = table.periodMonths && proposalCompleteYear(table.periodMonths) ? table.periodMonths : undefined
  if ((!explicit && rows.length !== 12) || rows.length > 12 || rows.length + totals.length !== table.rows.length) return
  const months = rows.map(row => match(row[0] ?? '')!)
  const years = new Set(months.map(month => month![1]).filter(Boolean))
  if (new Set(months.map(month => Number(month[2]))).size !== rows.length || months.some(month => Number(month[2]) < 1 || Number(month[2]) > 12)) return
  if (explicit && months.some(month => !month[1] || !explicit.some(label => Number(label.slice(0,4)) === Number(month[1]) && Number(label.slice(5)) === Number(month[2])))) return
  if (years.size) {
    if (months.some(month => !month[1])) return
    const sequence = months.map(month => Number(month[1]) * 12 + Number(month[2])).sort((a, b) => a - b)
    if (!explicit && sequence.some((value, i) => i > 0 && value !== sequence[i - 1]! + 1)) return
  }
  const labels = rows.map((row, i) => ({ label: row[0]!, order: Number(months[i]![1] ?? 0) * 12 + Number(months[i]![2]) })).sort((a, b) => a.order - b.order).map(row => row.label)
  const displayLabels = explicit ?? labels
  const displayYears = new Set(displayLabels.map(label => match(label)?.[1]).filter(Boolean))
  return { period: (displayYears.size ? `原始月度期间：${displayLabels[0]} 至 ${displayLabels.at(-1)}` : '原始月份：1–12月（来源未提供年份）') + (rows.length < 12 ? `；缺${12-rows.length}个月，待补` : ''),
    columns: ['指标 / 单位', ...Array.from({ length: 12 }, (_, i) => `${i + 1}月`)],
    rows: table.columns.slice(1).map((column, i) => [column, ...Array.from({ length: 12 }, (_, month) =>
      rows[months.findIndex(value => Number(value[2]) === month + 1)]?.[i + 1] ?? '—')]),
    ...(totals.length ? { totals: { columns: table.columns, rows: totals } } : {}) }
}

/** Editable Word can reflow vertically, but shares the same month-to-value mapping. */
export function proposalCustomerMonthRows(table: Table): Table {
  const matrix=proposalMonthlyTable(table)
  if(matrix)return {...table,rows:[...matrix.columns.slice(1).map((month,i)=>[month,...matrix.rows.map(row=>row[i+1]??'—')]),...(matrix.totals?.rows??[])]}
  return {...table,rows:table.rows.map(row=>row.map((value,column)=>column===0&&/月份|月度/.test(table.columns[0]??'')&&/^\d{4}-\d{1,2}$/.test(value)?Number(value.slice(5))+'月':value))}
}

export function proposalBusinessChapter(title: string): string {
  if (/附录|明细|核验|宽表/.test(title)) return '附录与数据口径'
  if (/公司|案例|出具方|投资方/.test(title)) return '企业与项目案例'
  if (/版本与出具/.test(title)) return '企业与项目案例'
  if (/品牌设置|定制/.test(title)) return '服务与品牌'
  if (/气候|资源/.test(title)) return '气候与资源'
  if (/装机|配置|系统实现/.test(title)) return '技术配置'
  if (/用电|负荷|电价|计费/.test(title)) return '用能与价格'
  if (/概况|基本信息|摘要|背景/.test(title)) return '项目概况'
  if (/实施|风险|结论|下一步/.test(title)) return '实施与下一步'
  if (/首年|单日|典型日|运行结果|运营期汇总/.test(title)) return '运行表现'
  if (/投资|收益|合作|运营期|年运营|全生命周期/.test(title)) return '经营与财务'
  return '方案补充内容'
}

/** Presentation-only source selection. Original snapshot and editable Word remain intact. */
export function proposalEditorialSections(document: ProposalDocument) {
  const appendix: ProposalSection[] = []
  const versions: ProposalSection[] = []
  const sections = proposalBookSections(document).flatMap<ProposalSection>(section => {
    // Normal saved reports store one monthly detail per model. Project those exact
    // cells into one matrix, then show each unchanged chart next to its operating results.
    if (section.title === '首年运行' && section.details?.length && !section.table) {
      const details = section.details
      const labels = details[0]!.table.rows.map(row=>row[0]!)
      if (details.every(detail => proposalMonthlyTable(detail.table) && detail.table.rows.length === 12
        && detail.table.columns.length>1
        && detail.table.rows.every((row,i)=>row[0]===labels[i] && row.length===detail.table.columns.length && Array.from(row).every(value=>typeof value==='string')))) {
        const { details: _details, charts, ...main } = section
        return [{ ...main, table: {
          columns:['月份',...details.flatMap(detail=>{
            const model=detail.title.replace(/首年.*$/,'').trim()
            return detail.table.columns.slice(1).map(column=>model && !column.startsWith(model) ? model+' · '+column : column)
          })],
          rows:labels.map((month,i)=>[month,...details.flatMap(detail=>detail.table.rows[i]!.slice(1)).map(value=>
            // Dense five-model display omits grouping punctuation only, never precision.
            details.reduce((count,detail)=>count+detail.table.columns.length-1,0)>8 && /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value)
              ? value.replaceAll(',','') : value)]),
        } }, ...(charts??[]).map(chart=>({title:chart.title,charts:[chart]}))]
      }
    }
    if (section.title === '方案版本与出具信息') { versions.push(section); return [] }
    if (/附录|明细|核验|宽表/.test(section.title)) {
      appendix.push({ ...section, title: /^附录/.test(section.title) ? section.title : '附录 · ' + section.title })
      return []
    }
    if (/典型月份分时用电/.test(section.title) && section.table?.columns.length === 4 && !section.charts?.length
      && /kWh/.test(section.table.columns[2]!) && /元\/kWh/.test(section.table.columns[3]!)) {
      const rows = section.table.rows
      const value = (cell: string | undefined) => cell && /^[+-]?\d+(?:,\d{3})*(?:\.\d+)?$/.test(cell) && Number.isFinite(Number(cell.replaceAll(',', '')))
        ? Number(cell.replaceAll(',', '')) : null
      return { ...section, charts: [
        { title: '分档用电量', unit: 'kWh', kind: 'bar' as const, labels: rows.map(row => row[0] ?? ''), series: [{ name: '用电量', values: rows.map(row => value(row[2])) }] },
        { title: '分档购电单价', unit: '元/kWh', kind: 'bar' as const, labels: rows.map(row => row[0] ?? ''), series: [{ name: '购电单价', values: rows.map(row => value(row[3])) }] },
      ] }
    }
    return section
  })
  const serviceAt = sections.findIndex(section => section.title === '方案版本与出具信息' || section.title === '品牌设置与定制')
  sections.splice(serviceAt < 0 ? sections.length : serviceAt, 0, ...versions, ...appendix)
  return sections.map((source, index) => ({ source:proposalSectionDisplay(source), id: `section-${index}`, chapter: proposalBusinessChapter(source.title) }))
}
