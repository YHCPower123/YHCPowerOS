import type { InjectionKey, Ref } from 'vue';
import type { WorkspacePage } from '../application/couplingTypes';

const sections = {
  BASICS: [['project-summary','项目概况'],['energy-bill','电费单信息'],['load-preview','负荷预览'],['project-prices','电价信息']],
  ASSUMPTIONS: [['key-metrics','关键指标'],['model-assumptions','测算参数假设'],['energy-analysis','电量分析'],['climate','资源与气候']],
  ANALYSIS: [['first-year-monthly','首年月运营情况统计'],['first-year-timeline','运行时序图（首年）'],['lifecycle-operation','运营期内运行情况']],
  FINANCE: [['investment-metrics','关键投资指标'],['finance-report','财务报表']],
  OPTIMIZATION: [['capacity-load','装机量与年用电量'],['investment-settlement','投资单价与合作结算']],
  PROPOSAL: [['adopted-proposal','已采用的模拟'],['proposal-details','业主与项目资料'],['proposal-template','出具方与模板']],
} as const satisfies Record<WorkspacePage, readonly (readonly [string,string])[]>;

export type WorkspacePreviewSection = typeof sections[WorkspacePage][number][0];

export function previewSections(page: WorkspacePage, hasAdoptedProposal = false) {
  return sections[page].filter(([id]) => id !== 'adopted-proposal' || hasAdoptedProposal);
}

export function previewSectionPage(id: WorkspacePreviewSection): WorkspacePage | undefined {
  return (Object.keys(sections) as WorkspacePage[]).find(page => sections[page].some(([key]) => key === id));
}

export const workspaceSectionPreviewKey: InjectionKey<{
  overlayTarget: Ref<HTMLElement | null>;
  assistantSection: Readonly<Ref<WorkspacePreviewSection | null>>;
  assistantDialogTarget: Ref<HTMLElement | null>;
  closeAssistant: () => void;
}> = Symbol('workspaceSectionPreview');
