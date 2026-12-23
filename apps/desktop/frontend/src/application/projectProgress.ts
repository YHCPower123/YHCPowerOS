import type { ModelCode } from './couplingTypes';
import { modelLabel } from './couplingProjection';

const phases = {
  READ_ATTACHMENT: ['BASICS', '正在读取附件'],
  RECOGNIZE_ARCHIVE: ['METER', '正在解包并识别电费单'],
  RECOGNIZE_LOAD_ARCHIVE: ['METER', '正在解包并按表计编号归集负荷'],
  RECOGNIZE_BILL: ['METER', '正在识别电费单，核对计量点和账期'],
  ADOPT_SETTINGS: ['BASICS', '正在应用已提交的项目参数'],
  ADOPT_BILL: ['METER', '正在匹配计量点并录入电费单'],
  PREPARE_DATA: ['BASICS', '正在准备项目基础资料'],
  READ_TARIFF: ['BASICS', '正在读取电价和分时时段'],
  SIMULATE_LOAD: ['ASSUMPTIONS', '正在模拟全年小时负荷'],
  COMPLETE_LOAD: ['ASSUMPTIONS', '正在根据实测曲线补齐缺失负荷'],
  PREPARE_MODELS: ['ASSUMPTIONS', '正在准备设备及模型参数'],
  READ_RESOURCE: ['ASSUMPTIONS', '正在读取项目风光资源'],
  RECOMMEND_CAPACITY: ['RECOMMENDATION', '正在测算推荐容量'],
  PREPARE_RUN: ['ANALYSIS', '正在核对本次测算条件'],
  SIMULATE: ['ANALYSIS', '正在进行全年仿真测算'],
  FINANCE: ['FINANCE', '正在进行财务测算'],
  REPORTS: ['FINANCE', '正在汇总指标和生成报表'],
  BASELINE_SIMULATE: ['ANALYSIS', '正在进行独立仿真测算'],
  BASELINE_FINANCE: ['FINANCE', '正在进行独立财务测算'],
  SAVE_INPUT: ['BASICS', '正在保存项目参数'],
  SAVE_RESULT: ['PROPOSAL', '正在保存本次测算结果'],
  OPTIMIZE: ['OPTIMIZATION', '正在运行寻优与敏感性分析'],
  GENERATE_H5: ['PROPOSAL', '正在生成简版 H5 方案'],
  PREPARE_PROPOSAL: ['PROPOSAL', '正在准备方案资料'],
} as const;

export type ProjectPhase = keyof typeof phases;
export interface ProjectProgress {
  phase: ProjectPhase;
  model?: ModelCode;
}
export type BeginProjectPhase = (phase: ProjectPhase) => () => void;

export function projectProgressDisplay({phase,model}: ProjectProgress) {
  const [page,text] = phases[phase];
  return {page, text: model ? modelLabel(model)+' · '+text : text};
}

export async function duringProjectPhase<T>(begin: BeginProjectPhase|undefined, phase: ProjectPhase, run: () => Promise<T>): Promise<T> {
  const end = begin?.(phase);
  try { return await run(); } finally { end?.(); }
}
