import { PRODUCT } from '../../../../../../packages/ui-components/src/proposal-preview/proposalBrand';
import { proposalTableDisplay,isProposalNumericDisplay } from '../../../../../../packages/ui-components/src/proposal-preview/proposalDisplay';
import { proposalContentSections, proposalEquipmentRows } from "../../../../../../packages/ui-components/src/proposal-preview/proposalContent";
import { proposalEditorialSections, proposalCustomerMonthRows } from "../../../../../../packages/ui-components/src/proposal-preview/proposalEditorial";
import {
  AlignmentType, BorderStyle, Document, Footer, HeadingLevel, ImageRun, Packer, PageNumber,
  Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
  type IParagraphOptions,
} from "docx";
import { ChartRun } from "docx/charts";
import { localPhoto, proposalBrand, proposalColors, proposalSimulationImage, type ProposalDocument, type ProposalSection } from "./proposalRender";
import { Exact } from '../../application/economicDecimal';

const PAGE_WIDTH = 11906;
const PAGE_MARGIN = 910;
const CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2;
const FONT = "Microsoft YaHei";
const FONTS = { ascii: FONT, hAnsi: FONT, eastAsia: FONT, cs: FONT };
const hex = (color: string) => color.slice(1);
const border = { style: BorderStyle.SINGLE, size: 4, color: hex(proposalColors.border) };
const orangeLine = { style: BorderStyle.SINGLE, size: 16, color: hex(proposalColors.orange) };

function paragraph(text: string, options: IParagraphOptions = {}): Paragraph {
  return new Paragraph({
    ...options,
    children: text.split(/\r?\n/).map((line, index) => new TextRun({ text: line, ...(index > 0 ? { break: 1 } : {}) })),
  });
}

function tableRow(values: readonly string[], widths: readonly number[], header: boolean, striped: boolean): TableRow {
  const compact = widths.length > 6;
  return new TableRow({
    tableHeader: header, cantSplit: true,
    children: widths.map((size, index) => {
      const text = values[index] ?? "";
      const numeric = isProposalNumericDisplay(text);
      return new TableCell({
        width: { size, type: WidthType.DXA },
        shading: { type: ShadingType.CLEAR, fill: hex(header ? proposalColors.tableHeader : striped ? proposalColors.panel : "#ffffff") },
        children: [new Paragraph({
          alignment: !header && numeric ? AlignmentType.CENTER : AlignmentType.LEFT,
          spacing: { before: 0, after: 0, line: 280 },
          children: text.split(/\r?\n/).map((line,index)=>new TextRun({ text:line,...(index?{break:1}:{}),bold: header,...(numeric?{font:'Consolas'}:{}),size: compact ? 17 : 19, color: hex(header ? proposalColors.accent : proposalColors.ink) })),
        })],
      });
    }),
  });
}

function tableWidths(weights: readonly number[]): number[] {
  const total = weights.reduce((sum, value) => sum + value, 0);
  const widths = weights.map(weight => Math.floor(CONTENT_WIDTH * weight / total));
  const last = widths.length - 1;
  widths[last] = (widths[last] ?? 0) + CONTENT_WIDTH - widths.reduce((sum, value) => sum + value, 0);
  return widths;
}

function makeTable(columns: string[], rows: string[][], weights = columns.map(() => 1), formatNumbers=true): Table {
  const formatted=formatNumbers?proposalTableDisplay({columns,rows}):{columns,rows};
  const widths = tableWidths(weights);
  return new Table({
    width: { size: CONTENT_WIDTH, type: WidthType.DXA },
    columnWidths: widths, layout: TableLayoutType.FIXED,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    margins: { top: 62, bottom: 62, left: 105, right: 105 },
    rows: [tableRow(columns, widths, true, false), ...formatted.rows.map((row, index) => tableRow(row, widths, false, index % 2 === 1))],
  });
}

function metricsTable(metrics: NonNullable<ProposalSection["metrics"]>,columns=3): Table {
  const widths = tableWidths(Array(columns).fill(1));
  const rows: TableRow[] = [];
  for (let start = 0; start < metrics.length; start += widths.length) {
    rows.push(new TableRow({
      cantSplit: true,
      children: widths.map((size, offset) => {
        const metric = metrics[start + offset];
        return new TableCell({
          width: { size, type: WidthType.DXA },
          shading: { type: ShadingType.CLEAR, fill: hex(metric ? proposalColors.panel : "#ffffff") },
          children: metric ? [
            new Paragraph({ spacing: { after: 55 }, children: [new TextRun({ text: metric.label, size: 19, color: hex(proposalColors.muted) })] }),
            new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: metric.value, size: 22, bold: false }), ...(metric.unit?[new TextRun({text:"  "+metric.unit,size:18,color:hex(proposalColors.muted)})]:[])] }),
            ...(metric.note?[paragraph(metric.note,{spacing:{before:55,after:0}})]:[]),
          ] : [new Paragraph("")],
        });
      }),
    }));
  }
  return new Table({
    width: { size: CONTENT_WIDTH, type: WidthType.DXA },
    columnWidths: widths, layout: TableLayoutType.FIXED,
    borders: { top: border, bottom: orangeLine, left: border, right: border, insideHorizontal: border, insideVertical: border },
    margins: { top: 115, bottom: 115, left: 160, right: 160 }, rows,
  });
}

async function chartParagraphs(chart: NonNullable<ProposalSection["charts"]>[number],showHeading=true): Promise<(Paragraph | Table)[]> {
  const heading = paragraph(chart.title, { heading: HeadingLevel.HEADING_2, keepNext: true });
  const headings=showHeading?[heading]:[];
  const special: (Paragraph | Table)[] = [];
  const cell = (value: string | number | null | undefined, _places=2) => value == null ? '—' : String(value);
  if (chart.simulationTimeline) {
    const timeline = chart.simulationTimeline;
    special.push(makeTable(['时刻', ...chart.series.map(series => series.name + ' ' + chart.unit),
      ...(timeline.price ? [timeline.price.name + ' 元/kWh'] : []), '分时时段'],
    timeline.hourLabels.map((hour, index) => [hour, ...chart.series.map(series => cell(series.values[index])),
      ...(timeline.price ? [cell(timeline.price.values[index],4)] : []), (() => {
        const band = timeline.bands[index];
        if (!band) return '—';
        const labels = band.label.split('/');
        return band.parts.length ? band.parts.map((part, position) =>
          `${labels[position] ?? '分段' + (position + 1)} ${Exact.of(String(part.share)).mul('100').text(4)}%`).join(' / ') : band.label;
      })()])));
  }
  if (chart.monthlyAnalysis) {
    const monthly = chart.monthlyAnalysis;
    const months=[...monthly.months].sort((a,b)=>Number(a.month.slice(5))-Number(b.month.slice(5)));
    const monthLabel=(month:string)=>/^\d{4}-\d{2}$/.test(month)?Number(month.slice(5))+'月':month;
    const labels = [...new Set(monthly.months.flatMap(month => month.measures.flatMap(measure => measure.bandLabel ? [measure.bandLabel] : [])))];
    if (labels.length) special.push(paragraph('分档口径：' + labels.join('、')));
    special.push(makeTable(['月份', '指标', '合计 kWh', ...monthly.bands.map(band => band.label + ' kWh')],
      months.flatMap(month => month.measures.map(measure => [monthLabel(month.month), measure.label, cell(measure.total),
        ...monthly.bands.map((_, index) => cell(measure.bands[index]))]))));
    const sources = months.flatMap(month => month.measures.flatMap(measure => (measure.sources ?? []).map(source =>
      [monthLabel(month.month), measure.label, source.label, cell(source.value)])));
    if (sources.length) special.push(makeTable(['月份', '指标', '来源分项', '电量 kWh'], sources));
    const metrics = months.flatMap(month => month.metric ? [[monthLabel(month.month),
      month.metric.kind === 'CONSUMPTION' ? '消纳率 %' : '充放次数 次',
      month.metric.kind === 'CONSUMPTION' && month.metric.value !== null ? cell(Exact.of(month.metric.value).mul('100').text()) : cell(month.metric.value)]] : []);
    if (metrics.length) special.push(makeTable(['月份', '叠加指标', '值'], metrics));
  }
  if (special.length) {
    const graphic = proposalSimulationImage(chart);
    const output: (Paragraph | Table)[] = [...headings];
    if (graphic) {
      try {
        const image = new Image(); image.src = graphic.data; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = 1250; canvas.height = Math.round(1250 * graphic.height / graphic.width);
        const context = canvas.getContext('2d');
        if (context) {
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          output.push(new Paragraph({ children: [imageRun(canvas.toDataURL('image/png'), chart.title, 660, 660 * graphic.height / graphic.width)] }));
        }
      } catch { /* The editable source tables still retain every value if rasterization is unavailable. */ }
    }
    return [...output, ...special];
  }
  const hasValues = chart.labels.length > 0 && chart.series.some(series => series.values.some(value => value !== null));
  if (!hasValues) return [...headings, paragraph("当前方案没有可绘制的已保存数据。") ];
  return [...headings, new Paragraph({
    alignment: AlignmentType.CENTER, keepLines: true, spacing: { after: 160 },
    children: [new ChartRun({
      type: "line",
      transformation: { width: 625, height: 318 },
      categories: chart.labels,
      series: chart.series.map((series, index) => ({ ...series, color: hex(proposalColors.charts[index % proposalColors.charts.length] ?? proposalColors.orange) })),
      emptyValues: "gap",
      categoryAxis: { labelRotation: chart.labels.length > 10 ? -45 : 0 },
      valueAxis: { title: chart.unit, numberFormat: "#,##0.##" },
    })],
  })];
}

function imageRun(src: string, caption: string, width: number, height: number): ImageRun {
  const data = Uint8Array.from(atob(src.slice(src.indexOf(",") + 1)), char => char.charCodeAt(0));
  return new ImageRun({
    type: src.startsWith("data:image/png;") ? "png" : "jpg", data,
    transformation: { width, height }, altText: { name: caption, description: caption, title: caption },
  });
}

const PNG_CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function validPngLogo(src: string): boolean {
  const bytes = Uint8Array.from(atob(src.slice(src.indexOf(",") + 1)), character => character.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  // PNG chunk CRCs include the type and data: https://www.w3.org/TR/PNG-CRCAppendix.html
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length) return false;
    let crc = 0xffffffff;
    for (let index = offset + 4; index < end; index++) crc = PNG_CRC_TABLE[(crc ^ bytes[index]!) & 255]! ^ (crc >>> 8);
    if (((crc ^ 0xffffffff) >>> 0) !== view.getUint32(end)) return false;
    if (view.getUint32(offset + 4) === 0x49454e44) return length === 0 && end + 4 === bytes.length;
    offset = end + 4;
  }
  return false;
}

async function photoParagraphs(photo: NonNullable<ProposalSection["photos"]>[number]): Promise<Paragraph[]> {
  if (!localPhoto(photo.src)) return [];
  const image = new Image();
  image.src = photo.src;
  try {
    await image.decode();
  } catch {
    return [];
  }
  const scale = Math.min(1, 580 / image.naturalWidth, 340 / image.naturalHeight);
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER, keepNext: !!photo.caption, keepLines: true,
      children: [imageRun(photo.src, photo.caption, Math.max(1, Math.round(image.naturalWidth * scale)), Math.max(1, Math.round(image.naturalHeight * scale)))],
    }),
    ...(photo.caption ? [paragraph(photo.caption, { alignment: AlignmentType.CENTER })] : []),
  ];
}

export async function renderProposalDocx(source: ProposalDocument): Promise<Blob> {
  const brand = proposalBrand(source);
  let logoWidth = 37, logoHeight = 34;
  if (source.branding && brand.logo) {
    try {
      if (brand.logo.startsWith("data:image/png;") && !validPngLogo(brand.logo)) {
        brand.logo = "";
      } else {
        const image = new Image();
        image.src = brand.logo;
        await image.decode();
        if (!(image.naturalWidth > 0 && image.naturalHeight > 0)) brand.logo = "";
        else {
          const fit = Math.min(132 / image.naturalWidth, 38 / image.naturalHeight);
          logoWidth = Math.max(1, Math.round(image.naturalWidth * fit));
          logoHeight = Math.max(1, Math.round(image.naturalHeight * fit));
        }
      }
    } catch {
      brand.logo = "";
    }
  }
  const displayName = source.branding ? brand.name : PRODUCT;
  const cover = {
    shading: { type: ShadingType.CLEAR, fill: hex(proposalColors.cover) },
    border: { left: orangeLine }, indent: { left: 240 }, keepNext: true,
  };
  const children: (Paragraph | Table)[] = [
    new Paragraph({
      ...cover, spacing: { before: 140, after: 55 },
      children: [
        ...(brand.logo ? [imageRun(brand.logo, source.branding ? brand.name : PRODUCT, logoWidth, logoHeight)] : []),
        new TextRun({ text: (brand.logo ? "  " : "") + displayName, bold: true, color: hex(proposalColors.accent) }),
      ],
    }),
    new Paragraph({
      ...cover, heading: HeadingLevel.TITLE, spacing: { before: 65, after: 95 },
      children: [new TextRun({ text: source.title, size: 52, bold: true, color: hex(proposalColors.title) })],
    }),
    ...(source.coverFacts??[]).map(fact=>paragraph(fact,{...cover,spacing:{after:80}})),
    paragraph([source.subtitle, source.versionLabel].filter(Boolean).join("  ·  "), { ...cover, spacing: { after: 170 } }),
  ];
  const appendTable = (table: NonNullable<ProposalSection['table']>) => {
    if (!table.columns.length) return;
    const {columns,rows}=proposalCustomerMonthRows(table);
    const weights = /^(分时时段|时段)$/.test(columns[1]??'') ? [1, 3, 1.45, 1.4]
      : columns.length > 6 ? columns.map((_, index) => index === 0 ? 0.6 : index >= columns.length - 2 ? 1.2 : 1) : undefined;
    children.push(makeTable(columns, rows, weights));
  };
  for (const section of proposalContentSections({ ...source, sections: proposalEditorialSections(source).map(section => section.source) })) {
    children.push(paragraph(section.title, { heading: HeadingLevel.HEADING_1, keepNext: true }));
    for (const block of section.blocks) {
      switch (block.kind) {
        case 'paragraphs': children.push(...block.value.map(text => paragraph(text))); break;
        case 'investmentOverview':
          for(const model of block.value.models)children.push(paragraph(model.name+'  '+model.capacity+'  '+(model.price==='未测算'?'—':model.price)));
          for(const group of block.value.groups){children.push(paragraph(group.title,{heading:HeadingLevel.HEADING_2,keepNext:true}));children.push(makeTable(['指标','值'],group.items.map(item=>[item.label,[item.value,item.unit].filter(Boolean).join(' ')]),[2,1],false));}
          break;
        case 'metrics': children.push(metricsTable(block.value,section.source.metricColumns)); break;
        case 'notes':
          children.push(paragraph(block.value.title, { heading: HeadingLevel.HEADING_2, keepNext: true }));
          children.push(...block.value.lines.map(text => paragraph(text))); break;
        case 'table': appendTable(block.value); break;
        case 'equipment': for (const item of block.value) {
          children.push(paragraph(item.name, { heading: HeadingLevel.HEADING_2, keepNext: true }));
          if (item.image) children.push(...await photoParagraphs({ src: item.image, caption: item.name }));
          appendTable({ columns: ['设备配置项', '配置值'], rows: proposalEquipmentRows(item) });
        } break;
        case 'charts': for (const chart of block.value) children.push(...await chartParagraphs(chart,chart.title!==section.title)); break;
        case 'details': for (const detail of block.value) {
          children.push(paragraph(detail.title, { heading: HeadingLevel.HEADING_2, keepNext: true }));
          appendTable(detail.table);
        } break;
        case 'photos': for (const photo of block.value) children.push(...await photoParagraphs(photo)); break;
      }
    }
  }
  // Word/LibreOffice merge adjacent tables unless separated by a real paragraph.
  const flowChildren:(Paragraph|Table)[]=[];
  for(const child of children){
    if(child instanceof Table && flowChildren.at(-1) instanceof Table)flowChildren.push(new Paragraph({spacing:{before:0,after:100},children:[]}));
    flowChildren.push(child);
  }
  const document = new Document({
    title: source.title, creator: source.branding ? brand.name : PRODUCT, description: source.versionLabel,
    styles: {
      default: {
        document: {
          run: { font: FONTS, size: 21, color: hex(proposalColors.ink) },
          paragraph: { spacing: { after: 95, line: 305 } },
        },
        heading1: {
          run: { font: FONTS, color: hex(proposalColors.accent), size: 32, bold: true },
          paragraph: { spacing: { before: 260, after: 110 }, border: { bottom: border }, keepNext: true },
        },
        heading2: {
          run: { font: FONTS, color: hex(proposalColors.ink), size: 24, bold: true },
          paragraph: { spacing: { before: 155, after: 85 }, keepNext: true },
        },
      },
    },
    sections: [{
      properties: { page: { size: { width: PAGE_WIDTH, height: 16838 }, margin: { top: 880, bottom: 880, left: PAGE_MARGIN, right: PAGE_MARGIN, footer: 460 } } },
      footers: { default: new Footer({
        children: [new Paragraph({
          alignment: AlignmentType.RIGHT, border: { top: border },
          children: [new TextRun({ children: [displayName + "   ", PageNumber.CURRENT], size: 17, color: hex(proposalColors.muted) })],
        })],
      }) },
      children:flowChildren,
    }],
  });
  return Packer.toBlob(document);
}
