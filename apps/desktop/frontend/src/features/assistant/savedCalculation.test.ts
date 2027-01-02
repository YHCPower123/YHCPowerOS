import { beforeEach, expect, it, vi } from 'vitest';
const port = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../../infrastructure/projectCouplingBridge', () => ({ createProjectCouplingPort: () => port.value }));
vi.mock('../../application/couplingWorkflow', () => ({ restoreCouplingRun: () => ({ actual: 'A', finance: 'F', baselines: {} }) }));
vi.mock('../../application/couplingProjection', async original => ({ ...await original<object>(), projectKeyMetrics: () => metrics }));
import { readCalculation } from './savedCalculation';

const value = (text: string) => ({ value: text, status: 'COMPLETE' });
const metrics = { values: { totalInvestmentCny: value('1767003.31'), firstGenerationKwh: value('696647.8'), projectIrr: value('0.1714'), projectDynamicPayback: value('6.37'), projectNpv: value('-9000') } };
const draft = { content: { schemaVersion: 4, couplingWorkspace: { input: { models: ['PV', 'STORAGE'] } } } };
const first = [['总投资', '176.70 万元'], ['全投资动态收益率', '17.14%'], ['全投资动态回收期', '6.37 年'], ['首年发电量', '69.66 万kWh']];
beforeEach(() => { port.value = {}; });

it('reads the run that a browser keeps', async () => {
  port.value = { open: async () => ({ draft, archive: { projectVersionId: 'v1', calculation: { selection: { actual: { financeRequestId: 'f' } }, records: {} } } }) };
  const read = await readCalculation('p1');
  expect(read).toMatchObject({ version: 'v1', outdated: false, models: ['光伏', '储能'] });
  expect(read!.metrics.slice(0, 4)).toEqual(first);
  expect(read!.metrics.find(([label]) => label === '项目净现值')).toEqual(['项目净现值', '−9,000.00 元']);
  port.value = { open: async () => ({ draft, archive: null }) };
  expect(await readCalculation('p1')).toBeNull();
});
it('reads the short form on the desktop, tells an older input, and gives back what it opened', async () => {
  const releaseSaved = vi.fn(), disposeInput = vi.fn();
  const saved = { projectVersionId: 'v2', readToken: 't', matchesInput: false, result: { keyMetrics: metrics } };
  port.value = { openSummary: async () => ({ draft, saved }), releaseSaved, disposeInput };
  expect(await readCalculation('p1')).toMatchObject({ version: 'v2', outdated: true });
  expect(releaseSaved).toHaveBeenCalledWith('p1', 't');
  expect(disposeInput).toHaveBeenCalled();
  port.value = { openSummary: async () => ({ draft, saved: { ...saved, result: null } }), releaseSaved, disposeInput };
  await expect(readCalculation('p1')).rejects.toThrow('这次没有读到');
});
