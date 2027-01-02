/** What is saved of a calculation, read for the conversation. Nothing is worked out here. */
import type { CalculationReading } from '../../application/assistant/powers';
import { ActionFault } from '../../application/assistant/registry';
import { projectKeyMetrics, scaledMetric } from '../../application/couplingProjection';
import type { FinancialRequest, FinancialResult } from '../../application/couplingTypes';
import { restoreCouplingRun } from '../../application/couplingWorkflow';
import { qualifyFinancialResult } from '../../application/financialWorkflow';
import { projectAiMetrics } from '../../application/projectAi';
import { createProjectCouplingPort } from '../../infrastructure/projectCouplingBridge';

const modelNames: Record<string, string> = { PV: '光伏', STORAGE: '储能', CHARGING: '充电桩', WIND: '风电', DIESEL: '柴油发电' };
export const calculationPort = createProjectCouplingPort;
type Port = ReturnType<typeof createProjectCouplingPort>;
type Draft = Awaited<ReturnType<Port['open']>>['draft'];
type Kept = { request: unknown; result: unknown } | undefined;

/** 全投资累计净现金流 out of the yearly tables that were saved with the result. */
function gathered(record: Kept) {
  try {
    const views = record ? qualifyFinancialResult(record.result as FinancialResult, (record.request as { payload: FinancialRequest }).payload).views : [];
    const cells = (views.find(view => view.scopeCode === 'COMBINED') ?? (views.length === 1 ? views[0] : undefined))?.tables.flatMap(table => table.rows).find(row => row.lineId === 'project_cf.cumulative_cashflow')?.cells;
    return cells && cells.length > 2 && cells.every(cell => cell.status === 'COMPLETE' && cell.value !== null) ? cells.map((cell, year) => ({ year, cny: cell.value! })) : undefined;
  } catch { return undefined; }
}
const first = ['总投资', '全投资动态收益率', '全投资动态回收期', '首年发电量'];
/** The figures of the page in the order people ask for them, large ones in 万 as the page writes them elsewhere. */
function figures(rows: readonly (readonly [string, string])[]) {
  const rank = ([label]: readonly [string, string]) => { const at = first.indexOf(label); return at < 0 ? first.length : at; };
  return [...rows].sort((a, b) => rank(a) - rank(b)).map(([label, text]): [string, string] => {
    const found = /^(−?)(\d+(?:\.\d+)?) (元|kWh)$/u.exec(text);
    if (!found) return [label, text];
    const scaled = scaledMetric(found[2]!, found[3]!);
    return [label, `${found[1]}${scaled.text} ${scaled.unit}`];
  });
}
function reading(draft: Draft, metrics: Parameters<typeof projectAiMetrics>[0], version: string, outdated: boolean, years: ReturnType<typeof gathered>): CalculationReading {
  const { content } = draft, models = content.schemaVersion === 4 ? content.couplingWorkspace?.input.models ?? [] : [];
  return { metrics: figures(projectAiMetrics(metrics, models)), version, models: models.map(model => modelNames[model] ?? model), outdated, ...(years ? { years } : {}) };
}
/** A browser keeps the run itself, and only the one that belongs to the input as it is now. */
async function kept(port: Port, id: string): Promise<CalculationReading | null> {
  const { draft, archive } = await port.open(id);
  if (!archive) return null;
  const { calculation } = archive, run = restoreCouplingRun(calculation);
  return reading(draft, projectKeyMetrics(run.actual, run.finance, run.baselines, run.confidence), archive.projectVersionId, false,
    gathered(calculation.records[calculation.selection.actual.financeRequestId]));
}
export async function readCalculation(id: string): Promise<CalculationReading | null> {
  const port = calculationPort();
  if (!port.openSummary) return kept(port, id);
  const opened = await port.openSummary(id), { saved } = opened;
  try {
    if (!saved) return null;
    // There is a result, but not in the short form: not to be told as no result.
    if (!saved.result?.keyMetrics) throw new ActionFault('这个项目有保存的测算结果，但这次没有读到。请打开测算页面查看。');
    let record: Kept;
    if (saved.matchesInput && port.readPage) {
      const page = await port.readPage(id, saved, 'FINANCE', opened.draft, 'ACTUAL').catch(() => null);
      record = page?.records[page.selection.actual.financeRequestId];
    }
    return reading(opened.draft, saved.result.keyMetrics, saved.projectVersionId, !saved.matchesInput, gathered(record));
  } finally {
    if (saved) await port.releaseSaved?.(id, saved.readToken);
    await port.disposeInput?.();
  }
}
