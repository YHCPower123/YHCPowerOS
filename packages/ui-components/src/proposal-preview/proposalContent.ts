import type { ProposalDocument, ProposalSection, ProposalEquipment } from './proposalRender'

export function proposalEquipmentRows(item: ProposalEquipment): string[][] {
  return [...(item.scope ? [['计量点', item.scope]] : []), ['设备名称', item.name], ['品牌', item.brand], ['型号', item.model],
    ['单台规格（产品铭牌）', item.specification], ['采用数量', item.quantity], ['合计功率', item.totalPower], ...(item.totalCapacity?[['合计储能容量', item.totalCapacity]]:[]),
    ...(item.investmentPrice?[[(item.investmentScope ?? '') + '投资单价', item.investmentPrice]]:[]), ...(item.investmentTotal ? [[(item.investmentScope ?? '') + '投资总价', item.investmentTotal]] : [])]
}

// Internal presentation projection. Values remain owned by the saved ProposalDocument.
// Every renderer consumes this order; pagination and geometry remain format-specific.
export type ProposalContentBlock =
  | { kind: 'paragraphs'; value: NonNullable<ProposalSection['paragraphs']> }
  | { kind: 'investmentOverview'; value: NonNullable<ProposalSection['investmentOverview']> }
  | { kind: 'metrics'; value: NonNullable<ProposalSection['metrics']> }
  | { kind: 'notes'; value: NonNullable<ProposalSection['afterMetrics']> }
  | { kind: 'table'; value: NonNullable<ProposalSection['table']> }
  | { kind: 'charts'; value: NonNullable<ProposalSection['charts']> }
  | { kind: 'details'; value: NonNullable<ProposalSection['details']> }
  | { kind: 'photos'; value: NonNullable<ProposalSection['photos']> }
  | { kind: 'equipment'; value: NonNullable<ProposalSection['equipment']> }

export function proposalContentSections(document: ProposalDocument) {
  return document.sections.map(source => {
    const blocks: ProposalContentBlock[] = []
    if (source.paragraphs?.length) blocks.push({ kind: 'paragraphs', value: source.paragraphs })
    if(source.investmentOverview)blocks.push({kind:'investmentOverview',value:source.investmentOverview})
    if (source.metrics?.length) blocks.push({ kind: 'metrics', value: source.metrics })
    if (source.afterMetrics) blocks.push({ kind: 'notes', value: source.afterMetrics })
    if (source.equipment?.length) blocks.push({ kind: 'equipment', value: source.equipment })
    if (source.table) blocks.push({ kind: 'table', value: source.table })
    if (source.charts?.length) blocks.push({ kind: 'charts', value: source.charts })
    if (source.details?.length) blocks.push({ kind: 'details', value: source.details })
    if (source.photos?.length) blocks.push({ kind: 'photos', value: source.photos })
    return { title: source.title, source, blocks }
  })
}
