import { Exact } from "../../application/economicDecimal";
import { analysisBandLabels, analysisStatistics, type AnalysisMeasure } from "../../application/couplingAnalysisProjection";
import { coupledEconomicFields, economicGet, economicUnit, investmentFieldVisible } from "../../application/modelEconomicDefaults";
import { proposalBasisLabel } from "./proposalModels";
import type { CoupledProjectionMonth, CouplingParameterField, Rational } from "../../application/couplingTypes";
import { proposalFinanceView, type projectProposalData } from "./proposalDocument";
import type { FinancialPerspective } from "../../application/financialTypes";
import type { OpenProposal } from "./proposalModels";
import type { ProposalPreviewSheet } from "./proposalPreview";
import { proposalWorkbookColumnWidths, styleProposalWorkbook } from "./proposalWorkbookStyle";

type WorkbookCell = string | number | null;
const modelNames = { PV: "光伏", WIND: "风电", STORAGE: "储能", CHARGING: "充电桩", DIESEL: "柴油发电" };
const bandNames = ["尖", "峰", "平", "谷", "深谷"];

function numeric(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value)
    ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function fieldValue(field: CouplingParameterField, data?: Record<string, unknown>): WorkbookCell {
  const value = data && Object.hasOwn(data, field.key) ? data[field.key] : field.key.split(".").reduce<unknown>((current, key) => {
    return current && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined;
  }, data);
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (field.kind === "enum" || field.kind === "text") {
    return field.options?.find(option => option.value === value)?.label ?? value;
  }
  return numeric(value);
}

export const simulations: { label: string; value: (month: CoupledProjectionMonth) => Rational | undefined; model?: keyof typeof modelNames }[] = [
  { label: "光伏发电 kWh", model: "PV", value: m => m.generationKwh.PV },
  { label: "风电发电 kWh", model: "WIND", value: m => m.generationKwh.WIND },
  { label: "柴油发电 kWh", model: "DIESEL", value: m => m.generationKwh.DIESEL },
  { label: "储能充电 kWh", model: "STORAGE", value: m => m.totals.storageChargeKwh },
  { label: "储能放电 kWh", model: "STORAGE", value: m => m.totals.storageDischargeKwh },
  { label: "充电桩充电 kWh", model: "CHARGING", value: m => m.totals.chargingDeliveredKwh },
  { label: "电网购电 kWh", value: m => m.totals.gridImportKwh },
  { label: "上网电量 kWh", value: m => m.totals.gridExportKwh },
];
export function sumSavedText(months: readonly CoupledProjectionMonth[], read: (month: CoupledProjectionMonth) => Rational | undefined) {
  if (!months.length) return null;
  let total = Exact.of("0");
  for (const month of months) {
    const value = read(month);
    if (!value) return null;
    total = total.add(Exact.ratio(value));
  }
  return total.text();
}
const sumSaved = (...args: Parameters<typeof sumSavedText>) => numeric(sumSavedText(...args));

type SavedResult = ReturnType<typeof projectProposalData>;

export function modelStatistics(result: Parameters<typeof analysisStatistics>[0]) {
  const bands = analysisBandLabels(result.projection.firstYearStatistics?.classification.mode);
  return (result.models ?? []).map(({ modelCode }) => {
    const stat = analysisStatistics(result, modelCode);
    const measures = stat.years[0]?.measures ?? stat.months[0]?.measures ?? [];
    const columns = measures.flatMap(measure => {
      const column = (label: string, read: (m: AnalysisMeasure) => string | null | undefined) => ({
        label: modelNames[modelCode] + " · " + label + " kWh",
        read: (period: readonly AnalysisMeasure[]) => {
          const value = period.find(item => item.key === measure.key);
          return value && read(value);
        },
      });
      return [
        column("总" + measure.label, item => item.total),
        ...bands.map((band, index) => column(band.label + (measure.bandLabel ?? measure.label), item => item.bands[index])),
        ...(measure.sources ?? []).map(source => column(source.label, item => item.sources?.find(s => s.key === source.key)?.value)),
      ];
    });
    return { stat, columns };
  });
}

export function proposalAssumptions(content: OpenProposal['archive']['content'], operatingYears: number) {
  const workspace = content.couplingWorkspace;
  if (!workspace) throw Error("PROPOSAL_SNAPSHOT_INVALID");
  const { input } = workspace;
  const { common } = input;
  const assumptionRows: WorkbookCell[][] = [
    ["基础信息", "项目名称", null, content.projectName],
    ["基础信息", "业务月份", null, common.businessMonth],
    ["基础信息", "年用电量", "kWh", numeric(common.annualEnergyKwh)],
    ["基础信息", "变压器容量", "kVA", numeric(common.transformerCapacityKva)],
    ["基础信息", "电网购电功率上限", "kW", numeric(common.gridImportLimitKw)],
    ["基础信息", "电网上网功率上限", "kW", numeric(common.gridExportLimitKw)],
    ["测算设置", "运营年限", "年", numeric(operatingYears ?? input.evaluation.operatingYears)],
    ["测算设置", "折现率", "%", numeric(input.evaluation.discountRate)],
  ];
  const prep = workspace.adopted?.preparation;
  for (const model of input.models) {
    for (const field of prep?.physicalFields?.[model] ?? []) {
      assumptionRows.push([modelNames[model], field.label, field.kind === "ratio" ? "%" : field.unit, fieldValue(field, input.modelInputs[model])]);
    }
    for (const field of prep?.referenceFields?.[model] ?? []) {
      assumptionRows.push([modelNames[model], field.label, field.kind === "ratio" ? "%" : field.unit, fieldValue(field, input.references[model])]);
    }
    const profile = input.economicProfiles?.[model];
    if (profile) {
      for (const field of coupledEconomicFields) {
        const value = economicGet(profile, field.group + "." + field.key);
        if (value === undefined || !investmentFieldVisible(field, profile)) continue;
        const cell = typeof value === "boolean" ? (value ? "是" : "否")
          : field.kind === "enum" && typeof value === "string" ? value : numeric(value);
        assumptionRows.push([modelNames[model] + "财务", field.label, economicUnit(field, model), cell]);
      }
    }
  }
  for (const bill of input.bill.months) {
    assumptionRows.push(["电费单", bill.month + " 总用电量", "kWh", numeric(bill.totalKwh)]);
    bandNames.forEach((band, index) => {
      assumptionRows.push(["电费单", bill.month + " " + band + "时用电量", "kWh", numeric(bill.bandKwh[index])]);
      assumptionRows.push(["电费单", bill.month + " " + band + "时单价", "元/kWh", numeric(bill.bandPrices[index])]);
    });
  }
  return assumptionRows;
}

export function proposalFinanceSheet(tables: NonNullable<ReturnType<typeof proposalFinanceView>>['tables'], basis: FinancialPerspective): ProposalPreviewSheet {
  const width = tables.reduce((max, table) => table.rows.reduce((n, row) => Math.max(n, row.cells.length), max), 0);
  return {
    name: "财务分析",
    columns: ["报表（" + proposalBasisLabel(basis) + "）", "科目", "单位", ...Array.from({ length: width }, (_, i) => i === 0 ? "建设期" : "第 " + i + " 年")],
    rows: tables.flatMap(table => table.rows.map(row => [table.label, row.label, row.unit,
      ...row.cells.map(cell => cell.status === "COMPLETE" ? numeric(cell.value) : null),
    ])),
  };
}

/** Project the accepted snapshot into worksheets without requesting current project or catalog data. */
export function makeProposalWorkbook(opened: OpenProposal, saved: SavedResult,
  basis: FinancialPerspective = opened.proposal.basis): ProposalPreviewSheet[] {
  const years = saved.actual.projection.years;
  const first = years.find(year => year.year === 1);
  const stats = modelStatistics(saved.actual);
  const monthly: WorkbookCell[][] = (first?.months ?? []).map(month => [
    "首年月度", 1, month.month, ...simulations.map(field => sumSaved([month], field.value)),
    ...stats.flatMap(({ stat, columns }) => {
      const measures = stat.months.find(item => item.month === month.month)?.measures ?? [];
      return columns.map(column => numeric(column.read(measures)));
    }),
  ]);
  const annual: WorkbookCell[][] = years.map(year => ["运营年度", year.year, null,
    ...simulations.map(field => sumSaved(year.months, field.value)),
    ...stats.flatMap(({ stat, columns }) => {
      const measures = stat.years.find(item => item.year === year.year)?.measures ?? [];
      return columns.map(column => numeric(column.read(measures)));
    }),
  ]);
  return [
    { name: "参数假设", columns: ["类别", "参数", "单位", "保存值"], rows: proposalAssumptions(opened.archive.content, saved.actual.projection.operatingYears) },
    { name: "仿真分析", columns: ["统计范围", "运营年", "月份", ...simulations.map(field => field.label),
      ...stats.flatMap(({ columns }) => columns.map(column => column.label))], rows: [...monthly, ...annual] },
    proposalFinanceSheet(proposalFinanceView(saved, basis)?.tables ?? [], basis),
  ];
}

const previewPercent = new Intl.NumberFormat("zh-CN", {
  style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2,
});

export function formatProposalWorkbookPreview(sheets: readonly ProposalPreviewSheet[]): ProposalPreviewSheet[] {
  return sheets.map(sheet => ({
    ...sheet,
    rows: sheet.rows.map(row => row[2] === "%" ? row.map((cell, column) =>
      column >= 3 && typeof cell === "number" ? previewPercent.format(cell) : cell,
    ) : row),
  }));
}

/** Serialize the same sheets shown in preview using the bundled spreadsheet library. */
export async function renderProposalWorkbook(sheets: readonly ProposalPreviewSheet[]): Promise<Blob> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  for (const source of sheets) {
    const { name, columns, rows } = source;
    const unitColumn = source.unitColumn ?? 2;
    const sheet = XLSX.utils.aoa_to_sheet([[...columns], ...rows.map(row => [...row])]);
    sheet["!cols"] = proposalWorkbookColumnWidths(source).map(wch => ({ wch }));
    if (sheet["!ref"]) sheet["!autofilter"] = { ref: sheet["!ref"] };
    rows.forEach((row, rowIndex) => {
      for (let column = unitColumn + 1; column < row.length; column++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex + 1, c: column })];
        if (cell?.t === "n") {
          cell.z = row[unitColumn] === "%" ? "0.00%"
            : row[0] === "设备" && (row[unitColumn] === "kW" || row[unitColumn] === "kWh") ? "#,##0.0000"
            : source.unitColumn !== undefined && String(row[unitColumn]).startsWith("元/") ? "#,##0.0000" : "#,##0.00";
        }
      }
    });
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  }
  const bytes: ArrayBuffer = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
  const styled = styleProposalWorkbook(XLSX.CFB, bytes, sheets, XLSX.utils.encode_col);
  return new Blob([styled], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
