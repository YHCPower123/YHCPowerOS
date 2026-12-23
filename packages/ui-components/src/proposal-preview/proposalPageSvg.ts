import type { ProposalPage, ProposalPageElement } from './proposalPagination'

export const proposalXml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')
const FONT = 'Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif'
export interface ProposalPageGraphics {
  chart: (element: Extract<ProposalPageElement, { kind: 'chart' }>) => string
  photo: (src: string) => boolean
}
export function proposalPageSvg(page: ProposalPage, graphics: ProposalPageGraphics): string {
  const elements = page.elements.map(element => {
    const { x, y, width, height } = element
    switch (element.kind) {
      case 'rect': return `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${element.fill}"${element.stroke ? ` stroke="${element.stroke}"` : ''}/>`
      case 'text': {
        const align=element.align??'left',anchor=align==='center'?'middle':align==='right'?'end':'start',textX=x+(align==='center'?width/2:align==='right'?width:0)
        const text = `<text data-text-id="${element.id}" data-role="${element.role}" data-layout-box="${x} ${y} ${width} ${height}" text-anchor="${anchor}"${element.numeric?' font-family="Consolas, monospace"':''} style="font-variant-numeric:tabular-nums" font-size="${element.size}" font-weight="${element.bold ? 700 : 400}" fill="${element.color}">${element.lines.map((line, i) =>
          `<tspan x="${textX}" y="${y + element.size + i * element.lineHeight}">${proposalXml(line)}</tspan>`).join('')}</text>`
        return element.target ? `<g data-target="${element.target}" role="link" tabindex="0" aria-label="${proposalXml(element.text)}">${text}</g>` : text
      }
      case 'chart': return `<svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet">${graphics.chart(element)}</svg>`
      case 'photo': return graphics.photo(element.src) ? `<image x="${x}" y="${y}" width="${width}" height="${height}" href="${element.src}" preserveAspectRatio="xMidYMid meet"><title>${proposalXml(element.caption)}</title></image>` : ''
    }
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720" role="img" aria-label="${proposalXml(page.title)}" font-family="${FONT}">${elements}</svg>`
}
