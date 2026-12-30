import type { ModuleIcon } from "./moduleIcons";

type DesktopModule = Readonly<{
  id: ModuleIcon;
  target: string | null;
  title: string;
  description: string;
  version: string;
  versionLabel: string;
  releaseNotes: string;
}>;

// Contract labels refer to the corresponding workflow request or result contract.
// Load uses its runtime algorithm version. Tools without a separate module
// release are identified by the accepted desktop stage they shipped with.
export const desktopModules = [
  { id: "rooftop-visual", target: "rooftop-visual", title: "3D资产", description: "生成效果图，查看 3D 模型和典型场景", version: "0.1.0", versionLabel: "开发预览", releaseNotes: "支持场地设计、多视角图片和从设计新建项目，可查看 3D模型库 和 3D场景。" },
  { id: "recognition", target: null, title: "负荷与电费单识别", description: "查看可以识别哪些负荷表和电费单", version: "1.0.0", versionLabel: "合同版本", releaseNotes: "负荷数据和电费单共用已发布识别规则，支持按国家查看配置。" },
  { id: "optimization", target: "optimization-tool", title: "寻优&敏感性分析", description: "选择项目，分析装机、用电和投资变化对收益的影响", version: "1.0.0", versionLabel: "合同版本", releaseNotes: "可从已保存项目或方案选取基准，对比参数变化对收益的影响。" },
  { id: "iot", target: "iot-operations", title: "能碳管理", description: "查看能耗及碳排放演示、系统看板和电表历史明细", version: "1.0.0", versionLabel: "演示版本", releaseNotes: "可离线切换电表、日期和测点指标。" },
  { id: "finance", target: "finance-tool", title: "财务测算", description: "选择已完成的测算，查看年度收支与财务指标", version: "1.0.0", versionLabel: "合同版本", releaseNotes: "可选择已有测算资料，查看财务指标及分期报表。" },
  { id: "coupling", target: "coupling-workspace", title: "多模型耦合测算", description: "光伏、储能、风电等一起测算，并与单独运行对比", version: "1.5.0", versionLabel: "支持合同版本", releaseNotes: "可恢复已保存的耦合指标、置信出力、仿真和财务结果。" },
  { id: "energy-map", target: "energy-map", title: "新能源地图", description: "查看全国电网、电站、储能和产业链公司", version: "1.0.0", versionLabel: "数据版本", releaseNotes: "地图按省加载，能看到多少由账号版本决定。位置为大致位置，不能用于施工和接入设计。" },
  { id: "esg", target: "esg-basic-data", title: "碳排放及ESG基础数据", description: "查询碳因子、碳交易参考、机制结算和上网交易参考", version: "2026.11.07", versionLabel: "随附版本", releaseNotes: "按已发布目录查看碳排放和交易参考资料。" },
  { id: "climate", target: "climate-resource", title: "气候资源数据", description: "查看地区的太阳辐射、风速、温度与气象曲线", version: "2026.11.07", versionLabel: "随附版本", releaseNotes: "提供地区气象资源与逐日曲线的浏览入口。" },
  { id: "price", target: "price-library", title: "电价库", description: "查看各地电价，管理我的电价", version: "2026.11.07", versionLabel: "随附版本", releaseNotes: "可按地区查看现有电价基础数据及适用时段。" },
  { id: "load", target: "load-configuration", title: "负荷数据模拟", description: "设置生产配置，预览各月负荷曲线与电量", version: "5.0.0", versionLabel: "算法版本", releaseNotes: "提供生产配置与月度负荷预览。" },
  { id: "scene", target: "scene-tools", title: "应用场景", description: "选择场景和产品，查看计算建议", version: "2026.11.07", versionLabel: "随附版本", releaseNotes: "可在应用场景中选用产品与已有参数建议。" },
  { id: "pv", target: "pv-simulation-tool", title: "光伏模拟仿真", description: "选择地区、产品和参数，测算光伏发电量", version: "1.5.0", versionLabel: "支持合同版本", releaseNotes: "提供独立光伏测算与首年发电量查看。" },
  { id: "storage", target: "storage-simulation-tool", title: "储能模拟仿真", description: "首年充放电、全周期电量与电芯更换年份", version: "1.2.0", versionLabel: "支持合同版本", releaseNotes: "显示充放电及电芯更换年份的测算结果。" },
  { id: "wind", target: "wind-simulation-tool", title: "风电模拟仿真", description: "首年发电、各年各月发电量及置信出力", version: "1.0.0", versionLabel: "合同版本", releaseNotes: "可核对首年发电量与置信出力。" },
  { id: "charging", target: "charging-simulation-tool", title: "充电桩模拟仿真", description: "即时充电、低价优先、削峰充电的首年运行", version: "1.0.0", versionLabel: "合同版本", releaseNotes: "可查看现有三类充电策略的首年运行。" },
  { id: "diesel", target: "diesel-simulation-tool", title: "柴油发电模拟仿真", description: "应急备用、削峰运行及首年逐时油耗", version: "1.0.0", versionLabel: "合同版本", releaseNotes: "支持现有应急备用与削峰工况的油耗展示。" },
  { id: "cable", target: "cable-loss", title: "线损模拟仿真", description: "选择线缆和长度，查看线路损耗", version: "1.0.0", versionLabel: "合同版本", releaseNotes: "可结合工况与单程长度查看线路损耗。" },
  { id: "proposal", target: "proposal-templates", title: "方案输出模板", description: "查看简版 H5、PNG 与详细 PDF 模板", version: "1.0.0", versionLabel: "功能版本", releaseNotes: "从项目已采用的方案生成可离线交付的文件。" },
  { id: "company", target: "proposal-companies", title: "企业信息及名片管理", description: "查看方案可采用的公司、案例和业务人员资料", version: "1.0.0", versionLabel: "功能版本", releaseNotes: "按后台发布版本查看企业资料和名片。" },
] as const satisfies readonly DesktopModule[];
