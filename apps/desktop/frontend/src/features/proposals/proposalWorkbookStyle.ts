import type { ProposalPreviewSheet } from "./proposalPreview";

const INK = "FF152A40";
const MUTED = "FF4C6173";
const ACCENT = "FF88400D";
const ORANGE = "FFF1781B";
const PALE = "FFFFF5EB";
const LINE = "FFE8D9CB";
const WHITE = "FFFFFFFF";

type Zip = typeof import("xlsx")["CFB"];
type CellStyles = (role: "header" | "group" | "unit" | "body", tinted: boolean,
  groupStart: boolean, horizontal: "left" | "center" | "right", numberFormat: string) => number;

function element(parent: Element, name: string, attrs: Record<string, string | number> = {}) {
  const child = parent.ownerDocument.createElementNS(parent.namespaceURI, name);
  for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, String(value));
  return parent.appendChild(child);
}

function indexed(group: Element, name: string, attrs?: Record<string, string | number>) {
  const index = group.children.length;
  const child = element(group, name, attrs);
  group.setAttribute("count", String(index + 1));
  return { index, child };
}

function styleWorkbook(doc: Document): { cellStyle: CellStyles; numberFormats: string[] } {
  const fonts = doc.querySelector("fonts")!;
  const fills = doc.querySelector("fills")!;
  const borders = doc.querySelector("borders")!;
  const formats = doc.querySelector("cellXfs")!;
  const numberFormats = Array.from(formats.children, format => format.getAttribute("numFmtId") ?? "0");

  function font(color: string, bold = false) {
    const { index, child } = indexed(fonts, "font");
    if (bold) element(child, "b");
    element(child, "sz", { val: 11 });
    element(child, "color", { rgb: color });
    element(child, "name", { val: "Microsoft YaHei" });
    return index;
  }
  function fill(color: string) {
    const { index, child } = indexed(fills, "fill");
    const pattern = element(child, "patternFill", { patternType: "solid" });
    element(pattern, "fgColor", { rgb: color });
    element(pattern, "bgColor", { indexed: 64 });
    return index;
  }
  function border(topColor: string | null, bottomColor: string, weight = "thin") {
    const { index, child } = indexed(borders, "border");
    element(child, "left");
    element(child, "right");
    const top = element(child, "top", topColor ? { style: "thin" } : {});
    if (topColor) element(top, "color", { rgb: topColor });
    element(element(child, "bottom", { style: weight }), "color", { rgb: bottomColor });
    element(child, "diagonal");
    return index;
  }

  const fontIds = { header: font(WHITE, true), group: font(ACCENT, true), unit: font(MUTED), body: font(INK) };
  const fillIds = { header: fill(INK), group: fill("FFFFF2E4"), alternate: fill(PALE), plain: fill(WHITE) };
  const borderIds = { header: border(null, ORANGE, "medium"), groupStart: border(ORANGE, LINE), body: border(null, LINE) };
  const cache = new Map<string, number>();
  const cellStyle: CellStyles = (role, tinted, groupStart, horizontal, numberFormat) => {
    const fillId = role === "header" || role === "group" ? fillIds[role] : tinted ? fillIds.alternate : fillIds.plain;
    const borderId = role === "header" ? borderIds.header : groupStart ? borderIds.groupStart : borderIds.body;
    const key = [role, fillId, borderId, horizontal, numberFormat].join(":");
    const existing = cache.get(key);
    if (existing !== undefined) return existing;
    const { index, child } = indexed(formats, "xf", {
      numFmtId: numberFormat, fontId: fontIds[role], fillId, borderId, xfId: 0,
      applyNumberFormat: 1, applyFont: 1, applyFill: 1, applyBorder: 1, applyAlignment: 1,
    });
    element(child, "alignment", { horizontal, vertical: "center", wrapText: 1 });
    cache.set(key, index);
    return index;
  };
  return { cellStyle, numberFormats };
}

export function proposalWorkbookColumnWidths(sheet: ProposalPreviewSheet): number[] {
  if (sheet.name === "参数假设") return [17, 35, 13, 52];
  if (sheet.unitColumn === 1) return sheet.columns.map((_, index) => index === 0 ? 34 : index === 1 ? 10 : 16);
  const labels = sheet.name === "仿真分析" ? [15, 11, 14] : [27, 35, 13];
  return sheet.columns.map((column, index) => labels[index] ?? Math.max(16, Math.min(30, displayWidth(column) + 3)));
}

function displayWidth(text: string): number {
  return Array.from(text, char => char.charCodeAt(0) <= 255 ? 1 : 2).reduce((sum, width) => sum + width, 0);
}

function styleSheet(doc: Document, sheet: ProposalPreviewSheet, style: ReturnType<typeof styleWorkbook>, encodeColumn: (column: number) => string) {
  const wide = sheet.name !== "参数假设" && sheet.columns.length > 3;
  const fixed = (sheet.unitColumn ?? 2) + 1;
  const corner = wide ? encodeColumn(fixed) + "2" : "A2";
  const activePane = wide ? "bottomRight" : "bottomLeft";
  const view = doc.querySelector("sheetView")!;
  view.setAttribute("showGridLines", "0");
  const pane = element(view, "pane", {
    ...(wide ? { xSplit: fixed } : {}), ySplit: 1, topLeftCell: corner, activePane, state: "frozen",
  });
  view.prepend(pane);
  view.querySelector("selection")?.remove();
  element(view, "selection", { pane: activePane, activeCell: corner, sqref: corner });

  const widths = proposalWorkbookColumnWidths(sheet);
  const body = doc.querySelector("sheetData")!;
  for (const row of Array.from(body.children)) {
    const number = Number(row.getAttribute("r"));
    const header = number === 1;
    const values = header ? sheet.columns : sheet.rows[number - 2] ?? [];
    const groupStart = number > 2 && values[0] !== sheet.rows[number - 3]?.[0];
    const cells = new Map(Array.from(row.children, cell => [cell.getAttribute("r"), cell]));
    let lines = 1;
    sheet.columns.forEach((_, column) => {
      const address = encodeColumn(column) + number;
      const cell = cells.get(address) ?? element(row, "c", { r: address });
      const value = values[column];
      const role = header ? "header" : column === 0 ? "group" : column === fixed - 1 ? "unit" : "body";
      const horizontal = header || column === fixed - 1 || sheet.name === "仿真分析" && column === 1
        ? "center" : typeof value === "number" ? "right" : "left";
      const numberFormat = style.numberFormats[Number(cell.getAttribute("s"))] ?? "0";
      cell.setAttribute("s", String(style.cellStyle(role, number % 2 === 1, groupStart, horizontal, numberFormat)));
      row.appendChild(cell);
      if (typeof value === "string") {
        const available = Math.max(4, (widths[column] ?? 16) - (header ? 4 : 2));
        const wrapped = value.split(/\r?\n/).reduce((total, line) =>
          total + Math.max(1, Math.ceil(displayWidth(line) / available)), 0);
        lines = Math.max(lines, wrapped);
      }
    });
    row.setAttribute("ht", String(Math.min(120, Math.max(header ? 31 : 21, lines * 15 + 6))));
    row.setAttribute("customHeight", "1");
  }
}

/** SheetJS serializes the data and number formats. Add presentation to those generated OOXML parts. */
export function styleProposalWorkbook(CFB: Zip, bytes: ArrayBuffer, sheets: readonly ProposalPreviewSheet[],
  encodeColumn: (column: number) => string): Uint8Array<ArrayBuffer> {
  const archive = CFB.read(new Uint8Array(bytes), { type: "array" });
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  function read(part: string) {
    const entry = CFB.find(archive, "/" + part);
    if (!entry?.content) throw Error("PROPOSAL_WORKBOOK_PART_MISSING");
    const doc = parser.parseFromString(decoder.decode(entry.content), "application/xml");
    if (doc.querySelector("parsererror")) throw Error("PROPOSAL_WORKBOOK_PART_INVALID");
    return doc;
  }
  function write(part: string, doc: Document) {
    CFB.utils.cfb_add(archive, "/" + part, encoder.encode(serializer.serializeToString(doc)));
  }

  const stylesPart = "xl/styles.xml";
  const stylesDoc = read(stylesPart);
  const styles = styleWorkbook(stylesDoc);
  sheets.forEach((sheet, index) => {
    const part = "xl/worksheets/sheet" + (index + 1) + ".xml";
    const doc = read(part);
    styleSheet(doc, sheet, styles, encodeColumn);
    write(part, doc);
  });
  write(stylesPart, stylesDoc);
  return Uint8Array.from(CFB.write(archive, { fileType: "zip", type: "array", compression: true }));
}
