import {isProposalNumericDisplay} from './proposalDisplay'
import { proposalContentSections, proposalEquipmentRows } from './proposalContent'
import { proposalChapterLabel } from './proposalBook'
import { proposalEditorialSections, proposalMonthlyTable } from './proposalEditorial'
import { PRODUCT, proposalBrand, localPhoto, localPhotoDimensions } from './proposalBrand'
import type { ProposalDocument, ProposalSection } from './proposalRender'

export const proposalPageSize = { width: 1280, height: 720 } as const
export const proposalPagePalette = { ink: '#183b37', muted: '#476259', accent: '#176958', title: '#12453c',
  green: '#62b8a0', border: '#d6e7e4', panel: '#f2f9f6', header: '#e8f4ee', cover: '#eef8f4' } as const
type Rect = { x: number; y: number; width: number; height: number }
export type ProposalPageElement = Rect & (
  | { kind: 'rect'; fill: string; stroke?: string }
  | { kind: 'text'; id: string; text: string; lines: string[]; size: number; lineHeight: number; color: string; bold: boolean;
      role: 'heading' | 'paragraph' | 'metric-label' | 'metric-value' | 'metric-unit' | 'table-heading' | 'table-cell' | 'caption' | 'brand' | 'footer' | 'toc'; target?: string; align?: 'left' | 'center' | 'right'; numeric?: boolean }
  | { kind: 'chart'; chart: NonNullable<ProposalSection['charts']>[number] }
  | { kind: 'photo'; src: string; caption: string }
)
export interface ProposalPage {
  id: string; sectionId: string; title: string; kind: 'cover' | 'contents' | 'content'; width: 1280; height: 720
  elements: ProposalPageElement[]
}

const LEFT = 56, WIDTH = 1168, BOTTOM = 646
const glyphs = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
const glyphWeight = (value: string) => /^[\x00-\x7f]+$/.test(value) ? (/[MW@%]/.test(value) ? .9 : /[.,:; ]/.test(value) ? .32 : /\d/.test(value) ? .6 : .62) : 1.04
// Deterministic wrapping is shared by every export, independent of renderer/font APIs.
export function proposalTextLines(value: string, width: number, size: number): string[] {
  return value.split(/\r\n|\r|\n/).flatMap(paragraph => {
    const lines: string[] = []; let line = '', used = 0
    for (const { segment } of glyphs.segment(paragraph)) {
      const weight = glyphWeight(segment)
      if (line && used + weight * size > width) {
        const prior = [...glyphs.segment(line)].map(value => value.segment)
        if (/[，。；：、？！）》」』】]/u.test(segment) && prior.length > 1) {
          line = prior.pop()!; lines.push(prior.join('')); used = glyphWeight(line) * size
        } else { lines.push(line); line = ''; used = 0 }
      }
      line += segment; used += weight * size
    }
    return [...lines, line]
  })
}
export function proposalPageText(page: ProposalPage): string {
  return page.elements.filter((element): element is ProposalPageElement & { kind: 'text' } => element.kind === 'text')
    .map(element => element.text).join('\n')
}

export function paginateProposal(document: ProposalDocument): ProposalPage[] {
  const palette = proposalPagePalette, pages: ProposalPage[] = [], sections = proposalEditorialSections(document)
  let page!: ProposalPage, y = 0, serial = 0, bodyTitle = '', bodyId = ''
  const rect = (x: number, top: number, width: number, height: number, fill: string, stroke?: string) =>
    page.elements.push({ kind: 'rect', x, y: top, width, height, fill, ...(stroke ? { stroke } : {}) })
  const label = (value: string, x: number, top: number, width: number, size = 20, role: Extract<ProposalPageElement, { kind: 'text' }>['role'] = 'paragraph', bold = false,
    color: string = palette.ink, id = 'text-' + serial++, target?: string) => {
    const lines = proposalTextLines(value, width, size), lineHeight = Math.ceil(size * 1.4)
    page.elements.push({ kind: 'text', id, text: value, lines, x, y: top, width, height: lines.length * lineHeight,
      size, lineHeight, role, bold, color, ...(target ? { target } : {}) })
    return lines.length * lineHeight
  }
  const start = (title: string, sectionId: string, kind: ProposalPage['kind'] = 'content') => {
    const continuation = pages.filter(candidate => candidate.sectionId === sectionId).length
    page = { id: `${sectionId}-${continuation + 1}`, sectionId, title, kind, ...proposalPageSize, elements: [] }
    pages.push(page); rect(0, 0, 1280, 720, kind === 'cover' ? palette.cover : '#ffffff')
    rect(0, 0, 1280, 6, palette.green)
    if (kind !== 'cover') {
      label(kind === 'contents' ? '阅读导航' : proposalChapterLabel(title), LEFT, 30, WIDTH, 15, 'caption', true, palette.accent)
      let size = 36
      while (size > 18 && proposalTextLines(title, WIDTH, size).length * Math.ceil(size * 1.4) > 110) size -= 2
      const height = label(title, LEFT, 65, WIDTH, size, 'heading', true, palette.title)
      y = 65 + height + 24
      if (continuation) label('续页 ' + (continuation + 1), 1104, 31, 120, 13, 'caption', false, palette.muted)
    }
    return page
  }
  const continueBody = () => start(bodyTitle || page.title, bodyId || page.sectionId)
  const ensure = (height: number) => { if (y + height > BOTTOM) continueBody() }
  const paragraphs = (value: string, role: 'paragraph' | 'caption' = 'paragraph', size = 20, bold = false) => {
    const lines = proposalTextLines(value, WIDTH, size), step = Math.ceil(size * 1.4)
    let offset = 0
    do {
      ensure(step); const count = Math.max(1, Math.floor((BOTTOM - y) / step))
      const chunk = lines.slice(offset, offset + count)
      // Explicit lines preserve all source characters; wrapping never changes a business value.
      page.elements.push({ kind: 'text', id: 'text-' + serial++, text: chunk.join(''), lines: chunk, x: LEFT, y,
        width: WIDTH, height: chunk.length * step, size, lineHeight: step, color: palette.ink, bold, role })
      y += chunk.length * step + 14; offset += chunk.length
    } while (offset < lines.length)
  }
  const table = (original: NonNullable<ProposalSection['table']>, title?: string, frame?: { x: number; width: number; compact?: boolean }) => {
    const tableLeft = frame?.x ?? LEFT, tableWidth = frame?.width ?? WIDTH
    const monthly = proposalMonthlyTable(original), source = monthly ?? { ...original, rows:original.rows.map(row=>row.map((value,column)=>column===0&&/月份|月度/.test(original.columns[0]??'')&&/^\d{4}-\d{1,2}$/.test(value)?Number(value.slice(5))+'月':value)) }
    const denseMonthly = !!monthly && source.rows.length > 8
    if (!source.columns.length) return
    if (monthly) {
      // One customer matrix. The saved year remains internal to mapping; labels are months only.
      const identifierWidth = denseMonthly ? 220 : 160, columnWidth=(tableWidth-identifierWidth)/12
      const labelSize=denseMonthly?12:15, labelStep=denseMonthly?14:20
      const cellLines=(value:string)=>{
        const lines=proposalTextLines(value,identifierWidth-14,labelSize)
        const unit=/^(.*?)(（[^（）]+）|\([^()]+\)| (?:kWh|kW|kWp|元\/kWh|元|kWh\/m²|m\/s))$/.exec(value)
        return lines.length>1&&unit?[...proposalTextLines(unit[1]!.trimEnd(),identifierWidth-14,labelSize),unit[2]!.trim()]:lines
      }
      const rowHeights=source.rows.map(row=>Math.max(denseMonthly?29:32,cellLines(row[0]??'').length*labelStep+8))
      const headingHeight=34, titleHeight=title?36:0
      ensure(titleHeight+headingHeight+rowHeights.reduce((sum,height)=>sum+height,0)+8)
      if(title)y+=label(title,tableLeft,y,tableWidth,22,'caption',true,palette.accent)+8
      const paint=(values:string[],height:number,header:boolean,index:number)=>{
        let x=tableLeft
        values.forEach((value,column)=>{
          const width=column===0?identifierWidth:columnWidth
          rect(x,y,width,height,header?palette.header:index%2?palette.panel:'#ffffff',palette.border)
          let size=header?15:column===0?labelSize:14
                    // No numeric line break: fit exact characters, including sign and decimals.
          const measured=[...glyphs.segment(value)].reduce((sum,g)=>sum+glyphWeight(g.segment),0)
          if(column>0)size=Math.min(size,(width-6)/Math.max(1,measured))
          const lines=column===0&&!header?cellLines(value):[value],step=column===0&&!header?labelStep:Math.ceil(size*1.25)
          page.elements.push({kind:'text',id:'table-'+serial++,text:value,lines,x:x+4,y:y+(height-lines.length*step)/2,
            width:width-8,height:lines.length*step,size,lineHeight:step,role:header?'table-heading':'table-cell',
            bold:header,color:header?palette.accent:palette.ink,align:column===0&&!header?'left':'center',numeric:column>0&&!header&&/^[+-]?\d+(?:,\d{3})*(?:\.\d+)?$/.test(value)})
          x+=width
        }); y+=height
      }
      paint(source.columns,headingHeight,true,0)
      source.rows.forEach((row,index)=>paint(row,rowHeights[index]!,false,index))
      y+=16
      if(monthly.totals)table(monthly.totals,'全年合计')
      return
    }
    // Wide tables repeat their identifier column. No columns or rows are discarded.
    const columnGroups = monthly || source.columns.length <= 6 ? [source.columns.map((_, i) => i)]
      : Array.from({ length: Math.ceil((source.columns.length - 1) / 4) }, (_, group) => [0,
        ...source.columns.map((_, i) => i).slice(1 + group * 4, 5 + group * 4)])
    for (const [groupIndex, columns] of columnGroups.entries()) {
      if (groupIndex) continueBody()
      const size = frame?.compact ? 16 : columns.length > 4 ? 16 : 18, step = Math.ceil(size * 1.4), padding = frame?.compact ? 7 : 9
      const weights = columns.map(column => Math.min(38, Math.max(10, ...[source.columns[column]!, ...source.rows.map(row => row[column] ?? '')].map(value => Math.min(value.length, 38)))))
      const total = weights.reduce((sum, value) => sum + value, 0)
      const identifierWidth = denseMonthly ? 220 : 156
      const widths = monthly ? [identifierWidth, ...Array(12).fill((tableWidth - identifierWidth) / 12)] : weights.map(weight => tableWidth * weight / total)
      const headerLines = columns.map((column, i) => proposalTextLines(source.columns[column]!, widths[i]! - padding * 2, size))
      const headerHeight = Math.max(...headerLines.map(lines => lines.length)) * step + padding * 2
      const titleHeight = title ? proposalTextLines(title, tableWidth, 22).length * 31 + 10 : 0
      ensure(titleHeight + (columnGroups.length > 1 ? 32 : 0) + headerHeight + (source.rows.length ? step * 3 + padding * 2 : 0))
      if (title) y += label(title, tableLeft, y, tableWidth, 22, 'caption', true, palette.accent) + 10
      if (columnGroups.length > 1) y += label('分列 ' + (groupIndex + 1) + '/' + columnGroups.length + ' · 首列为同一原始行标识', LEFT, y, WIDTH, 15, 'caption', false, palette.muted) + 8
      const paintRow = (cells: string[][], height: number, header: boolean, rowIndex: number) => {
        let x = tableLeft
        for (const [i, lines] of cells.entries()) {
          const width = widths[i]!
          rect(x, y, width, height, header ? palette.header : rowIndex % 2 ? palette.panel : '#ffffff', palette.border)
          const value=lines.join(''),numeric=!header&&isProposalNumericDisplay(value)
          const weight=[...glyphs.segment(value)].reduce((sum,g)=>sum+glyphWeight(g.segment),0)
          const cellSize=numeric?Math.min(size,(width-padding*2)/Math.max(1,weight)):size
          page.elements.push({ kind: 'text', id: `table-${serial++}`, text: value, lines, x: x + padding, y: y + (height-lines.length*step)/2,
            width: width - padding * 2, height: lines.length * step, size:cellSize, lineHeight: step,
            role: header ? 'table-heading' : 'table-cell', color: header ? palette.accent : palette.ink, bold: header,align:numeric?'center':'left',numeric })
          x += width
        }
        y += height
      }
      ensure(headerHeight + step + padding * 2); paintRow(headerLines, headerHeight, true, 0)
      for (const [rowIndex, row] of source.rows.entries()) {
        const cells = columns.map((column, i) => {
          const value = row[column] ?? '', lines = isProposalNumericDisplay(value)?[value]:proposalTextLines(value, widths[i]! - padding * 2, size)
          const unit = monthly && column === 0 && lines.length > 1 ? /^(.*?)( (?:kWh|kW|元|次|%)[^ ]*)$/.exec(value) : null
          return unit ? [...proposalTextLines(unit[1]!, widths[i]! - padding * 2, size), ...proposalTextLines(unit[2]!, widths[i]! - padding * 2, size)] : lines
        })
        let offset = 0, count = Math.max(...cells.map(lines => lines.length))
        while (offset < count) {
          const needed = Math.min(count - offset, 3) * step + padding * 2
          if (y + needed > BOTTOM) { continueBody(); paintRow(headerLines, headerHeight, true, 0) }
          const available = Math.max(1, Math.floor((BOTTOM - y - padding * 2) / step))
          const take = Math.min(count - offset, available)
          const chunk = cells.map((lines, column) => offset && column === 0 && lines.length <= take
            ? lines : lines.slice(offset, offset + take))
          paintRow(chunk, take * step + padding * 2, false, rowIndex)
          offset += take
          if (offset < count) {
            continueBody()
            y += label('原始表格第 ' + (rowIndex + 1) + ' 行（续）', LEFT, y, WIDTH, 15, 'caption', false, palette.muted) + 8
            paintRow(headerLines, headerHeight, true, 0)
          }
        }
      }
      y += 18
    }
  }
  start(document.title, 'cover', 'cover')
  label('综合能源项目方案', LEFT, 55, WIDTH, 19, 'caption', true, palette.accent)
  const selectedBrand = proposalBrand(document)
  const brand = document.branding ? selectedBrand.name : PRODUCT
  const brandHeight = label(brand, LEFT, 103, WIDTH, 22, 'brand', true, palette.accent)
  const titleTop = Math.max(212, 103 + brandHeight + 24)
  const metadata = [document.subtitle, document.versionLabel].filter(Boolean).join(' · ')
  const metadataHeight = proposalTextLines(metadata, WIDTH, 20).length * 28
  const factsHeight=(document.coverFacts??[]).reduce((sum,fact)=>sum+proposalTextLines(fact,WIDTH,19).length*27+10,0)
  let coverSize = 56
  while (coverSize > 24 && (titleTop + proposalTextLines(document.title, WIDTH, coverSize).length * Math.ceil(coverSize * 1.4) + factsHeight + metadataHeight + 50 > BOTTOM
    || proposalTextLines(document.title,WIDTH,coverSize).length>1&&proposalTextLines(document.title,WIDTH,coverSize).at(-1)!.length<4)) coverSize -= 2
  const coverHeight = label(document.title, LEFT, titleTop, WIDTH, coverSize, 'heading', true, palette.title)
  let factAt=Math.max(titleTop+coverHeight+24,Math.min(380,BOTTOM-factsHeight-metadataHeight-24))
  for(const fact of document.coverFacts??[])factAt+=label(fact,LEFT,factAt,WIDTH,19,'caption',false,palette.muted)+10
  label(metadata, LEFT, Math.min(BOTTOM - metadataHeight, Math.max(510, factAt + 14)), WIDTH, 20, 'caption', false, palette.muted)
  // Actual assets only; image renderers preserve aspect ratio inside this reserved frame.
  if (selectedBrand.logo && localPhoto(selectedBrand.logo)) page.elements.push({ kind: 'photo', src: selectedBrand.logo, caption: brand, x: 1030, y: 36, width: 194, height: 54 })
  const directory = start('方案目录', 'contents', 'contents')
  // A bounded business chapter index, never a list of physical continuation pages.
  const chapters = [...new Set(sections.map(section => section.chapter))]
  chapters.forEach((chapter, index) => {
    const column = index % 2, row = Math.floor(index / 2), x = LEFT + column * 594, top = 158 + row * 86
    rect(x, top, 574, 72, palette.panel, palette.border)
    label(String(index + 1).padStart(2, '0'), x + 18, top + 20, 42, 20, 'toc', true, palette.accent)
    label(chapter, x + 72, top + 18, 460, 22, 'toc', true, palette.ink, 'toc-' + index, sections.find(section => section.chapter === chapter)!.id)
  })
  let previousChapter = ''
  for (const entry of sections) {
    const section = proposalContentSections({ ...document, sections: [entry.source] })[0]!
    bodyTitle = section.title; bodyId = entry.id
    let energyHeight: number | undefined
    const candidate = section.source.table
    if (entry.chapter === '用能与价格' && candidate?.columns.length === 4 && candidate.rows.length <= 6 && section.source.charts?.length && section.source.charts.length<=2) {
      const size = 17, padding = 7, step = 24
      const weights = candidate.columns.map((header, column) => Math.min(38, Math.max(10, header.length, ...candidate.rows.map(row => Math.min((row[column] ?? '').length, 38)))))
      const widths = weights.map(weight => 574 * weight / weights.reduce((sum, value) => sum + value, 0))
      const rowHeight = (row: string[]) => Math.max(...candidate.columns.map((_, column) => /^[+-]?\d+(?:,\d{3})*(?:\.\d+)?$/.test(row[column]??'')?1:proposalTextLines(row[column] ?? '', widths[column]! - padding * 2, size).length)) * step + padding * 2
      const leftHeight = rowHeight(candidate.columns) + candidate.rows.reduce((sum, row) => sum + rowHeight(row), 0) + 18
      const paragraphsHeight = (section.source.paragraphs ?? []).reduce((sum, value) => sum + proposalTextLines(value, WIDTH, 20).length * 28 + 14, 0)
      const metricHeight=(section.source.metrics??[]).reduce((sum,_metric,index,all)=>index%3?sum:sum+Math.max(...all.slice(index,index+3).map(metric=>proposalTextLines(metric.label,(WIDTH-28)/3-32,17).length*24+proposalTextLines(metric.value,(WIDTH-28)/3-32,22).length*31+28+(metric.note?22:0)))+12,0)
      if (leftHeight <= 428) energyHeight = paragraphsHeight + metricHeight + Math.max(leftHeight,section.source.charts.length===1?300:428)
    }
    const merge = entry.chapter === previousChapter && y < (entry.chapter === '企业与项目案例' ? 570 : 470) && page.kind === 'content'
      && !section.source.investmentOverview && !(entry.chapter==='运行表现'&&section.source.charts?.length&&!section.source.table&&!section.source.metrics?.length&&!section.source.details?.length)
      && section.title !== '品牌设置与定制' && !/宽表/.test(section.title)
      && page.title!=='决策摘要' && section.title!=='决策摘要'
      && (!section.source.table || energyHeight !== undefined || !!proposalMonthlyTable(section.source.table)&&/^首年/.test(page.title)&&/^首年/.test(section.title))
      && (energyHeight === undefined || y + 36 + energyHeight <= BOTTOM)
    if (!merge) start(section.title, entry.id)
    else { ensure(80); y += label(section.title, LEFT, y, WIDTH, 20, 'caption', true, palette.accent) + 8 }
    previousChapter = entry.chapter
    const energyColumns = energyHeight !== undefined && y + energyHeight <= BOTTOM
    const paintEnergyColumns=()=>{
      const top = y
      table(section.source.table!, undefined, { x: LEFT, width: 574,compact:true })
      const tableBottom = y
      section.source.charts!.forEach((chart, index) => {
        const chartY = top + index * 214
        label(chart.title + '（' + chart.unit + '）', 650, chartY, 574, 19, 'caption', true, palette.accent)
        page.elements.push({ kind: 'chart', chart, x: 650, y: chartY + 30, width: 574, height: section.source.charts!.length===1?270:172 })
      })
      y = Math.max(tableBottom, top + (section.source.charts!.length===1?300:428))
    }
    for (const block of section.blocks) switch (block.kind) {
      case 'paragraphs': for (const value of block.value) paragraphs(value); break
      case 'notes': paragraphs(block.value.title, 'caption', 21, true); for (const value of block.value.lines) paragraphs(value); break
      case 'investmentOverview': {
        const data=block.value, gap=14, stripHeight=56, stripColumns=Math.min(3,Math.max(1,data.models.length))
        const columnWidth=WIDTH/3, rows=Math.max(...data.groups.map(group=>group.items.length))
        const stripRows=Math.ceil(data.models.length/stripColumns),rowHeight=stripRows>1?40:46,height=68+rows*rowHeight
        ensure(stripRows*stripHeight+gap+height+12)
        data.models.forEach((model,index)=>{
          const width=(WIDTH-(stripColumns-1)*12)/stripColumns,x=LEFT+(index%stripColumns)*(width+12),top=y+Math.floor(index/stripColumns)*stripHeight
          rect(x,top,width,stripHeight-6,'#f2f7fb','#cbdde9')
          label(model.name+'  '+model.capacity,x+14,top+5,width-28,16,'caption',false,palette.ink)
          label('投资单价  '+(model.price==='未测算'?'—':model.price),x+14,top+28,width-28,14,'paragraph',false,palette.muted)
        });y+=stripRows*stripHeight
        y+=gap;rect(LEFT,y,WIDTH,height,'#f2f7fb','#d9e5ed')
        data.groups.forEach((group,index)=>{
          const x=LEFT+index*columnWidth
          if(index)rect(x,y+20,1,height-40,'#ccdae5')
          label(group.title,x+20,y+16,columnWidth-40,19,'caption',true,'#2876aa')
          group.items.forEach((item,row)=>{
            const at=y+62+row*rowHeight
            label(item.label,x+20,at,180,14,'metric-label',false,palette.muted)
            const unitWidth=item.unit?Math.max(22,[...glyphs.segment(item.unit)].reduce((n,g)=>n+glyphWeight(g.segment)*12,0)):0
            const right=x+columnWidth-20
            if(item.unit)label(item.unit,right-unitWidth,at+3,unitWidth+1,12,'metric-unit',false,palette.muted)
            const valueWidth=100,weight=[...glyphs.segment(item.value)].reduce((sum,g)=>sum+glyphWeight(g.segment),0)
            const size=Math.min(17,(valueWidth-2)/Math.max(1,weight))
            label(item.value,right-unitWidth-(unitWidth?10:0)-valueWidth,at-1,valueWidth,size,'metric-value',true,palette.ink)
            const element=page.elements.at(-1)!;if(element.kind==='text')element.align='right'
          })
        });y+=height+18
      } break
      case 'metrics': {
        const columns=section.source.metricColumns??(section.title==='决策摘要'?2:3)
        for (let i = 0; i < block.value.length; i += columns) {
          const metrics = block.value.slice(i, i + columns), width = (WIDTH - (columns-1)*14) / columns
          const heights = metrics.map(metric => proposalTextLines(metric.label, width - 32, 17).length * 24 + proposalTextLines(metric.value, width - 32, 22).length * 31 + 28 + (metric.note ? 22 : 0))
          const height = Math.max(...heights); ensure(height + 16)
          metrics.forEach((metric, column) => {
            const x = LEFT + column * (width + 14); rect(x, y, width, height, palette.panel, palette.border); rect(x, y, width, 3, palette.green)
            const h = label(metric.label, x + 16, y + 10, width - 32, 17, 'metric-label', false, palette.muted)
            const at=y+h+16
            const unitWidth=metric.unit?[...glyphs.segment(metric.unit)].reduce((sum,g)=>sum+glyphWeight(g.segment)*14,0):0
            const valueWidth=metric.unit?Math.min(width-44-unitWidth,Math.max(30,[...glyphs.segment(metric.value)].reduce((sum,g)=>sum+glyphWeight(g.segment)*22,0)+2)):width-32
            label(metric.value,x+16,at,valueWidth,22,'metric-value',false,palette.accent)
            if(metric.unit)label(metric.unit,x+16+valueWidth+12,at+7,Math.max(unitWidth+2,width-44-valueWidth),14,'metric-unit',false,palette.muted)
            if(metric.note)label(metric.note,x+16,at+33,width-32,13,'caption',false,palette.muted)
          }); y += height + 12
        }
        break
      }
      case 'table': if (energyColumns)paintEnergyColumns();else table(block.value); break
      case 'equipment': {
        // Three applicable devices compare side by side. More models keep the same cards in groups.
        for(let offset=0;offset<block.value.length;offset+=3){
          const items=block.value.slice(offset,offset+3),width=(WIDTH-32)/3
          const cards=items.map(item=>{
            const lines=[...(item.scope?[item.scope]:[]),...(item.brand&&item.brand!=='—'?['品牌：'+item.brand]:[]),
              '型号：'+item.model,'单台规格：'+item.specification,'数量：'+item.quantity,
              ...(item.totalPower?['合计功率：'+item.totalPower]:[]),...(item.totalCapacity?['储能容量：'+item.totalCapacity]:[])]
            const cost=[item.investmentPrice&&item.investmentPrice!=='—'?'投资单价：'+item.investmentPrice:'',item.investmentTotal&&item.investmentTotal!=='—'?'投资总价：'+item.investmentTotal:''].filter(Boolean)
            const height=166+proposalTextLines(item.name,width-32,22).length*31+lines.reduce((h,line)=>h+proposalTextLines(line,width-32,17).length*24+3,0)+cost.reduce((h,line)=>h+proposalTextLines(line,width-32,14).length*20,0)
            return {item,lines,cost,height}
          })
          const height=Math.max(...cards.map(card=>card.height))
          if(height>BOTTOM-153){
            for(const item of items){paragraphs(item.name,'caption',21,true);table({columns:['设备配置项','配置值'],rows:proposalEquipmentRows(item)})}
            continue
          }
          ensure(height+12)
          cards.forEach(({item,lines,cost},index)=>{
            const x=LEFT+index*(width+16),top=y
            rect(x,top,width,height,palette.panel,palette.border);rect(x,top,width,3,palette.green)
            if(item.image&&localPhoto(item.image))page.elements.push({kind:'photo',src:item.image,caption:item.name,x:x+24,y:top+14,width:width-48,height:112})
            else label('暂无图片',x+24,top+54,width-48,16,'caption',false,palette.muted)
            let at=top+136;at+=label(item.name,x+16,at,width-32,22,'caption',true,palette.accent)+9
            for(const line of lines)at+=label(line,x+16,at,width-32,17,'paragraph')+3
            for(const line of cost)at+=label(line,x+16,at,width-32,14,'caption',false,palette.muted)+3
          });y+=height+16
        }
      } break

      case 'details': for (const detail of block.value) table(detail.table, detail.title); break
      case 'charts': {
        if (energyColumns) break
        const paired = block.value.length === 2 && block.value.every(chart => !chart.simulationTimeline && !chart.monthlyAnalysis)
        if (paired) {
          const titleHeight = Math.max(...block.value.map(chart => proposalTextLines(chart.title + (chart.unit ? '（' + chart.unit + '）' : ''), 574, 19).length * 27))
          const chartHeight = block.value.some(chart => chart.series.length > 3) ? 200 : 168
          ensure(titleHeight + chartHeight + 22)
          block.value.forEach((chart, index) => {
            const x = LEFT + index * 594
            label(chart.title + (chart.unit ? '（' + chart.unit + '）' : ''), x, y, 574, 19, 'caption', true, palette.accent)
            page.elements.push({ kind: 'chart', chart, x, y: y + titleHeight + 8, width: 574, height: chartHeight })
          }); y += titleHeight + chartHeight + 22
        } else for (const chart of block.value) {
          const operatingPlot=entry.chapter==='运行表现'&&!section.source.table&&!section.source.metrics?.length&&!section.source.details?.length
          const height = operatingPlot || section.title==='投资现金流' ? 448 : chart.simulationTimeline || chart.monthlyAnalysis ? 360 : chart.compact?128:section.source.table && proposalMonthlyTable(section.source.table) ? 144 : 168
          const ownTitle=section.title===chart.title
          ensure(height + (ownTitle?40:46)); if(ownTitle&&chart.unit)y+=label('单位：'+chart.unit,LEFT,y,WIDTH,14,'caption',false,palette.muted)+8; if(!ownTitle)y += label(chart.title + (chart.unit ? '（' + chart.unit + '）' : ''), LEFT, y, WIDTH, 21, 'caption', true, palette.accent) + 8
          page.elements.push({ kind: 'chart', chart, x: LEFT, y, width: WIDTH, height }); y += height + 12
        }
      } break
      case 'photos': for (const photo of block.value) {
        if (!localPhoto(photo.src)) continue
        const dimensions = localPhotoDimensions(photo.src)
        const wide = dimensions && dimensions.width / dimensions.height >= 3
        const photoWidth = wide ? Math.min(420, WIDTH) : WIDTH
        const height = dimensions ? Math.min(wide ? 100 : 350, photoWidth * dimensions.height / dimensions.width) : 350
        const captionHeight = proposalTextLines(photo.caption, WIDTH, 17).length * 24
        ensure(height + captionHeight + 24)
        page.elements.push({ kind: 'photo', src: photo.src, caption: photo.caption, x: LEFT, y, width: photoWidth, height }); y += height + 10
        paragraphs(photo.caption, 'caption', 17)
      } break
    }
  }
  const decision=pages.filter(candidate=>candidate.title==='决策摘要')
  if(decision.length){for(const candidate of decision)pages.splice(pages.indexOf(candidate),1);pages.splice(1,0,...decision)}
  // Resolve page numbers after layout; every chapter links to its actual first page.
  page = directory
  for (const element of directory.elements) if (element.kind === 'text' && element.target) {
    const targetIndex = pages.findIndex(candidate => candidate.sectionId === element.target)
    const top = element.y
    label(String(targetIndex + 1).padStart(2, '0'), element.x + 420, top + 3, 40, 17, 'toc', false, palette.muted)
  }
  for (const [i, current] of pages.entries()) {
    page = current; rect(LEFT, 672, WIDTH, 1, palette.border)
    let footerSize = 12
    while (footerSize > 8 && proposalTextLines(brand, 1020, footerSize).length * Math.ceil(footerSize * 1.4) > 30) footerSize--
    const footerBrand = proposalTextLines(brand, 1020, footerSize).length * Math.ceil(footerSize * 1.4) > 30 ? '企业名称见封面与出具资料' : brand
    label(footerBrand, LEFT, 682, 1020, footerSize, 'footer', false, palette.muted)
    label(String(i + 1).padStart(2, '0') + ' / ' + pages.length, 1130, 681, 94, 14, 'footer', false, palette.muted)
  }
  return pages
}
