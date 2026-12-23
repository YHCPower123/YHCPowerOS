import { expect, it } from "vitest";
import type { OpenProposal } from "./proposalModels";
import type { projectProposalData } from "./proposalDocument";
import { makeProposalWorkbook } from "./proposalWorkbook";

const exact = (numerator: string) => ({ numerator, denominator: "1" });
const opened = {
  proposal: { basis: "INVESTOR" },
  archive: { content: { projectName: "归档项目", couplingWorkspace: {
    input: { common: { annualEnergyKwh: "3150000", transformerCapacityKva: "1200", businessMonth: "2026-10" },
      models: ["PV"], modelInputs: { PV: { capacityKw: "1188.85" } }, references: {}, evaluation: {}, bill: { months: [] } },
    adopted: { preparation: { physicalFields: { PV: [{ key: "capacityKw", label: "光伏装机容量", unit: "kW", kind: "amount" }] }, referenceFields: {} } },
  } } },
} as unknown as OpenProposal;
const saved = {
  actual: { projection: { years: [{ year: 1, months: [{ month: "2026-11", generationKwh: { PV: exact("1200") }, totals: { gridImportKwh: exact("0") } }] }] } },
  finance: { views: [{ scopeCode: "COMBINED", tables: [{ label: "项目投资现金流量表", rows: [
    { label: "净现金流", unit: "元", cells: [{ status: "COMPLETE", value: "-100" }, { status: "MISSING", value: null }] },
  ] }] }] },
} as unknown as ReturnType<typeof projectProposalData>;

it("builds separate worksheets from the adopted assumptions, simulation and financial tables", () => {
  const sheets = makeProposalWorkbook(opened, saved);
  expect(sheets.map(sheet => sheet.name)).toEqual(["参数假设", "仿真分析", "财务分析"]);
  expect(sheets[0]?.rows).toContainEqual(["光伏", "光伏装机容量", "kW", 1188.85]);
  expect(sheets[1]?.rows[0]?.slice(0, 4)).toEqual(["首年月度", 1, "2026-11", 1200]);
  expect(sheets[2]?.rows).toContainEqual(["项目投资现金流量表", "净现金流", "元", -100, null]);
});

it("reads the selected market workbook from the same archive without falling back to investor rows", () => {
  const withMarket = { ...saved, finance: { ...saved.finance, cashViews: [{
    scopeCode: "COMBINED", tables: [{ label: "市场现金流", rows: [{
      label: "市场现金收入", unit: "元", cells: [{ status: "COMPLETE", value: "250" }],
    }] }],
  }] } } as unknown as ReturnType<typeof projectProposalData>;
  expect(makeProposalWorkbook(opened, withMarket, "MARKET")[2]?.rows).toEqual([["市场现金流", "市场现金收入", "元", 250]]);
  expect(makeProposalWorkbook(opened, saved, "MARKET")[2]?.rows).toEqual([]);
  expect(opened.proposal.basis).toBe("INVESTOR");
});

it("writes a genuine workbook with numeric data, formatted percentages, blank missing cells and literal text", async () => {
  const { renderProposalWorkbook } = await import("./proposalWorkbook");
  const XLSX = await import("xlsx");
  const [assumptionSheet, simulationSheet, financeSheet] = makeProposalWorkbook(opened, saved);
  const sheets = [
    { ...assumptionSheet!, rows: [...assumptionSheet!.rows, ["基础信息", "自定义文本", null, "=1+1"], ["设备", "光伏装机容量", "kW", 500.1234], ["设备", "储能输入容量", "kWh", 1200.5678], ["设备", "储能计算容量", "kWh", 1200.57]] },
    { ...simulationSheet!, rows: [
      ["首年月度", 1, "2026-11", 123326.21374709411, 0],
    ] },
    { ...financeSheet!, rows: [...financeSheet!.rows, ["投资回报", "全投资 IRR", "%", 0.0954, null]] },
  ];
  const file = await renderProposalWorkbook(sheets);
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
  const xlsx = XLSX.read(buffer, { type: "array", cellNF: true });
  const zip = XLSX.CFB.read(new Uint8Array(buffer), { type: "array" });
  const xml = (name: string) => new DOMParser().parseFromString(
    new TextDecoder().decode(XLSX.CFB.find(zip, "/" + name).content), "application/xml",
  );
  const styles = xml("xl/styles.xml");
  const header = xml("xl/worksheets/sheet1.xml").querySelector('c[r="A1"]')!;
  const headerStyle = styles.querySelector("cellXfs")!.children[Number(header.getAttribute("s"))]!;
  const headerFont = styles.querySelector("fonts")!.children[Number(headerStyle.getAttribute("fontId"))]!;
  const headerFill = styles.querySelector("fills")!.children[Number(headerStyle.getAttribute("fillId"))]!;
  expect(headerFont.querySelector("b")).not.toBeNull();
  expect(headerFill.querySelector("fgColor")?.getAttribute("rgb")).toBe("FF152A40");
  expect(xml("xl/worksheets/sheet1.xml").querySelector("pane")?.getAttribute("topLeftCell")).toBe("A2");
  expect(xml("xl/worksheets/sheet3.xml").querySelector("pane")?.getAttribute("topLeftCell")).toBe("D2");
  expect(xlsx.SheetNames).toEqual(["参数假设", "仿真分析", "财务分析"]);
  const assumptions = xlsx.Sheets["参数假设"]!;
  for (const [i,v] of [500.1234,1200.5678,1200.57].entries()) {
    expect(assumptions["D"+(assumptionSheet!.rows.length+3+i)]).toMatchObject({t:"n", v, z:"#,##0.0000"});
  }
  expect(assumptions.D4).toMatchObject({ t: "n", v: 3150000, z: "#,##0.00", w: "3,150,000.00" });
  const simulation = xlsx.Sheets["仿真分析"]!;
  expect(simulation.B2).toMatchObject({ t: "n", v: 1, w: "1" });
  expect(simulation.D2).toMatchObject({ t: "n", v: 123326.21374709411, z: "#,##0.00", w: "123,326.21" });
  expect(simulation.E2).toMatchObject({ t: "n", v: 0, z: "#,##0.00", w: "0.00" });
  expect(assumptions.D11).toMatchObject({ t: "s", v: "=1+1" });
  expect(assumptions.D11?.f).toBeUndefined();
  const finance = xlsx.Sheets["财务分析"]!;
  expect(finance.D2).toMatchObject({ t: "n", v: -100, z: "#,##0.00", w: "-100.00" });
  expect(finance.E2).toBeUndefined();
  expect(finance.D3).toMatchObject({ t: "n", v: 0.0954, z: "0.00%" });
});

it("displays percentages in Excel preview at the same scale as the workbook", async () => {
  const { formatProposalWorkbookPreview } = await import("./proposalWorkbook");
  const sheets = [{ name: "财务分析", columns: ["报表", "科目", "单位", "第20年"],
    rows: [["财务收支表", "全投资收益率", "%", 0.1218], ["财务收支表", "净收入", "元", 123]] }];
  expect(formatProposalWorkbookPreview(sheets)[0]?.rows).toEqual([
    ["财务收支表", "全投资收益率", "%", "12.18%"],
    ["财务收支表", "净收入", "元", 123],
  ]);
  expect(sheets[0]?.rows[0]?.[3]).toBe(0.1218);
});
