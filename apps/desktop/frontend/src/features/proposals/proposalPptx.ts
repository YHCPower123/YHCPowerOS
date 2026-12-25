import { PRODUCT } from '../../../../../../packages/ui-components/src/proposal-preview/proposalBrand';
import type PptxGenJS from 'pptxgenjs';
import { paginateProposal, type ProposalPageElement } from '../../../../../../packages/ui-components/src/proposal-preview/proposalPagination';
import { localPhoto, proposalChartImage, proposalColors, type ProposalDocument } from './proposalRender';

const MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const FONT = 'Microsoft YaHei';
const inches = (pixels: number) => pixels / 96;
const color = (value: string) => value.replace(/^#/, '');
type ChartElement = Extract<ProposalPageElement, { kind: 'chart' }>;

function chart(deck: PptxGenJS, slide: PptxGenJS.Slide, element: ChartElement) {
  const source = element.chart;
  if (source.simulationTimeline || source.monthlyAnalysis) {
    const image = proposalChartImage(source);
    const scale = Math.min(element.width / image.width, element.height / image.height);
    const width = image.width * scale, height = image.height * scale;
    slide.addImage({ data: image.data, x: inches(element.x + (element.width - width) / 2),
      y: inches(element.y + (element.height - height) / 2), w: inches(width), h: inches(height) });
    return;
  }
  if (!source.labels.length || !source.series.some(series => series.values.some(value => value !== null && Number.isFinite(value)))) {
    slide.addText('暂无可绘制数据', { x: inches(element.x + 30), y: inches(element.y + 60), w: inches(element.width - 60), h: .4,
      fontFace: FONT, fontSize: 16, color: color(proposalColors.muted), margin: 0 });
    return;
  }
  const hourly=source.labels.length===24&&source.labels.every(label=>/^\d{2}:00$/.test(label));
  slide.addChart(source.kind === 'bar' ? deck.ChartType.bar : deck.ChartType.line, source.series.map(series => ({
    name: series.name, labels:hourly?source.labels.map(label=>label.slice(0,2)):source.labels, values: source.labels.map((_, index) => series.values[index] ?? Number.NaN),
  })), { x: inches(element.x), y: inches(element.y), w: inches(element.width), h: inches(element.height),
    chartColors: proposalColors.charts.map(color), lineSize: 2.1, lineDataSymbol: 'circle', lineDataSymbolSize: 4,
    displayBlanksAs: 'gap', showLegend: true, legendPos: 'b', legendFontFace: FONT, legendFontSize: 11,
    catAxisLabelFontFace: FONT, catAxisLabelFontSize: 10, valAxisLabelFontFace: FONT, valAxisLabelFontSize: 10,
    catAxisLabelFrequency: String(Math.max(1, Math.ceil(source.labels.length / 12))),
    ...(hourly?{catAxisTitle:'小时',showCatAxisTitle:true,catAxisTitleFontFace:FONT,catAxisTitleFontSize:10}:{}),
    valAxisLabelFormatCode: '#,##0.00',
    ...(source.kind === 'bar' ? { barDir: 'col', barGrouping: 'clustered' } as const : {}),
  });
}

export async function renderProposalPptx(document: ProposalDocument): Promise<Blob> {
  const { default: Pptx } = await import('pptxgenjs');
  const deck = new Pptx(); deck.layout = 'LAYOUT_WIDE'; deck.title = document.title;
  deck.subject = document.versionLabel; deck.author = document.branding?.name ?? PRODUCT;
  deck.theme = { headFontFace: FONT, bodyFontFace: FONT };
  const pages = paginateProposal(document);
  for (const page of pages) {
    const slide = deck.addSlide();
    for (const element of page.elements) {
      const placement = { x: inches(element.x), y: inches(element.y), w: inches(element.width), h: inches(element.height) };
      switch (element.kind) {
        case 'rect': slide.addShape(deck.ShapeType.rect, { ...placement, fill: { color: color(element.fill) },
          line: element.stroke ? { color: color(element.stroke), width: .75 } : { transparency: 100 } }); break;
        case 'text':
          for (const [i, line] of element.lines.entries()) slide.addText(line, { ...placement,
            y: inches(element.y + i * element.lineHeight), h: inches(element.lineHeight),
            objectName: element.role + ':' + element.id + ':' + i, fontFace: element.numeric?'Consolas':FONT, lang: 'zh-CN',
            fontSize: element.size * .75, bold: element.bold, color: color(element.color), margin: 0,
            valign: 'top', align:element.align??'left', wrap:false, breakLine: false, paraSpaceAfter: 0,
            ...(element.target ? { hyperlink: { slide: pages.findIndex(candidate => candidate.sectionId === element.target) + 1 } } : {}),
          });
          break;
        case 'chart': chart(deck, slide, element); break;
        case 'photo': {
          if (!localPhoto(element.src)) break;
          const image = new Image(); image.src = element.src;
          try { await image.decode(); } catch { break; }
          const fit = Math.min(element.width / image.naturalWidth, element.height / image.naturalHeight);
          const width = image.naturalWidth * fit, height = image.naturalHeight * fit;
          slide.addImage({ data: element.src, x: inches(element.x + (element.width - width) / 2),
            y: inches(element.y + (element.height - height) / 2), w: inches(width), h: inches(height), altText: element.caption });
          break;
        }
      }
    }
    slide.addNotes(JSON.stringify({ pageId: page.id, sectionId: page.sectionId, title: page.title,
      metricValues: page.elements.filter(element => element.kind === 'text' && element.role === 'metric-value').map(element => element.kind === 'text' ? element.text : '') }));
  }
  const bytes = await deck.write({ outputType: 'arraybuffer', compression: true });
  if (!(bytes instanceof ArrayBuffer)) throw Error('PROPOSAL_PPTX_SERIALIZE_FAILED');
  return new Blob([bytes], { type: MIME });
}
