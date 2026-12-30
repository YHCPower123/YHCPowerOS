export type ScreenId =
  | "start"
  | "ai-chat"
  | "library"
  | "price-library"
  | "energy-map"
  | "esg-basic-data"
  | "climate-resource"
  | "knowledge"
  | "products"
  | "tools"
  | "ai-rules"
  | "data-recognition"
  | "rooftop-visual"
  | "models-3d"
  | "scenes-3d"
  | "proposal-templates"
  | "proposal-companies"
  | "finance-tool"
  | "optimization-tool"
  | "iot-operations"
  | "project-hall"
  | "coupling-workspace"
  | "project-workspace"
  | "project-ai"
  | "scene-tools"
  | "cable-loss"
  | "pv-simulation-tool"
  | "storage-simulation-tool"
  | "wind-simulation-tool"
  | "charging-simulation-tool"
  | "diesel-simulation-tool"
  | "load-configuration"
  | "local"
  | "account"
  | "team-plan"
  | "basic-info"
  | "simulation"
  | "pv-data"
  | "wind-data"
  | "diesel-data"
  | "ess-data"
  | "ev-data"
  | "hybrid-data"
  | "load-analysis"
  | "output-config"
  | "export";

export type WorkMode = "ai" | "expert";

export const expertNavigation: ReadonlyArray<{ id: ScreenId; label: string }> = [
  { id: "basic-info", label: "基础信息" },
  { id: "simulation", label: "模拟假设" },
  { id: "load-analysis", label: "负荷分析" },
  { id: "output-config", label: "方案输出配置" },
  { id: "export", label: "方案/数据导出" },
];

export const expertScreens = new Set<ScreenId>([
  ...expertNavigation.map((item) => item.id),
  "pv-data", "wind-data", "diesel-data", "ess-data", "ev-data", "hybrid-data",
]);

export const globalNavigation: ReadonlyArray<{ id: ScreenId; icon: string; label: string }> = [
  { id: "start", icon: "＋", label: "工作台" },
  { id: "library", icon: "▣", label: "项目库" },
  { id: "price-library", icon: "￥", label: "电价库" },
  { id: "energy-map", icon: "◎", label: "新能源地图" },
  { id: "knowledge", icon: "⌕", label: "知识库" },
  { id: "products", icon: "◇", label: "产品库" },
  { id: "iot-operations", icon: "⌁", label: "能碳管理" },
  { id: "project-hall", icon: "◫", label: "项目大厅" },
  { id: "tools", icon: "⊞", label: "工具库" },
];

/** The three parts of the tool 3D资产, in the order of the admin. */
export const assetScreens: readonly ScreenId[] = ["rooftop-visual", "models-3d", "scenes-3d"];

export function screenLabel(screen: ScreenId): string {
  if (screen === "ai-rules") return "AI 问答规则";
  if (screen === "data-recognition") return "负荷与电费单识别";
  if (screen === "proposal-templates") return "方案输出模板";
  if (screen === "proposal-companies") return "企业信息及名片管理";
  if (screen === "rooftop-visual") return "AI效果图";
  if (screen === "models-3d") return "3D模型库";
  if (screen === "scenes-3d") return "3D场景";
  if (screen === 'ai-chat') return 'AI 对话';
  if(screen==='optimization-tool')return '寻优&敏感性分析';
  if(screen==='iot-operations')return '能碳管理';
  if(screen==='finance-tool')return '财务测算';
  if(screen==='project-workspace')return '项目测算';
  if(screen==='project-ai')return '项目 AI';
  if(screen==="coupling-workspace")return "多模型耦合测算";
  if(screen==="esg-basic-data")return "碳排放及ESG基础数据";
  if (screen === "cable-loss") return "线损模拟仿真";
  if (screen === "pv-simulation-tool") return "光伏模拟仿真";
  if (screen === "storage-simulation-tool") return "储能模拟仿真";
  if (screen === "wind-simulation-tool") return "风电模拟仿真";
  if (screen === "diesel-simulation-tool") return "柴油发电模拟仿真";
  if (screen === "charging-simulation-tool") return "充电桩模拟仿真";
  if (screen === "scene-tools") return "应用场景";
  if (screen === "load-configuration") return "负荷数据模拟";
  if (screen === "climate-resource") return "气候资源数据";
  if (screen === "account") return "账户中心";
  if (screen === "team-plan") return "团队定制版开通";
  const expert = expertNavigation.find((item) => item.id === screen);
  if (expert) return expert.label;
  const moduleLabels: Partial<Record<ScreenId, string>> = {
    "pv-data": "光伏模拟数据", "wind-data": "风电模拟数据", "diesel-data": "柴油模拟数据",
    "ess-data": "储能模拟数据", "ev-data": "充电桩模拟数据", "hybrid-data": "组合模拟数据",
  };
  if (moduleLabels[screen]) return moduleLabels[screen];
  return globalNavigation.find((item) => item.id === screen)?.label ?? "当前页面";
}
