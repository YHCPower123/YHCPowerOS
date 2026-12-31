import { ref } from "vue";
import { desktopModules } from "../../../../../packages/ui-components/src/desktopModules";
import type { ModuleIcon } from "../../../../../packages/ui-components/src/moduleIcons";
import { toolEntry, type AccountAccess } from "../application/accountAccess";
import { moduleScreen } from "./desktopNavigation";
import { assetScreens, type ScreenId } from "./screen";

type ModuleId = (typeof desktopModules)[number]["id"];
export type Tool = Readonly<{ id: string; screen: ScreenId; title: string; description: string; icon: ModuleIcon }>;
export type ToolCategory = Readonly<{ key: string; title: string; icon: ModuleIcon; tools: readonly Tool[] }>;

/** The categories of the admin's menu, in the same order. A new tool needs its place here. */
const plan: readonly { key: string; title: string; icon: ModuleIcon; tools: readonly (ModuleId | "ai-rules")[] }[] = [
  { key: "data", title: "基础数据", icon: "table", tools: ["price", "climate", "esg"] },
  { key: "simulation", title: "模拟测算", icon: "load", tools: ["load", "pv", "storage", "wind", "charging", "diesel", "cable", "coupling"] },
  { key: "returns", title: "收益分析", icon: "finance", tools: ["finance", "optimization"] },
  { key: "output", title: "方案、识别与 AI", icon: "proposal", tools: ["proposal", "company", "recognition", "ai-rules"] },
  { key: "products", title: "产品与 3D", icon: "product", tools: ["scene", "rooftop-visual"] },
  { key: "energy", title: "能碳与电力", icon: "iot", tools: ["iot", "energy-map"] },
];

function toolOf(id: ModuleId | "ai-rules"): Tool {
  if (id === "ai-rules") return { id, screen: "ai-rules", title: "AI 问答规则", description: "更新 AI 问答和资料识别的规则", icon: "message" };
  const module = desktopModules.find(item => item.id === id)!;
  return { id: module.target === null ? "data-recognition" : id, screen: moduleScreen(module), title: module.title, icon: id,
    description: module.target === null ? "查看可以识别哪些负荷表和电费单" : module.description };
}
export const toolCategories: readonly ToolCategory[] = plan.map(category => ({ ...category, tools: category.tools.map(toolOf) }));

/** What this person sees; a category without tools has no entry. */
export const shownCategories = (access: AccountAccess | null): ToolCategory[] => toolCategories
  .map(category => ({ ...category, tools: category.tools.filter(tool => toolEntry(access, tool.screen) !== null) }))
  .filter(category => category.tools.length > 0);

/** The category chosen in the sidebar; null shows all tools. */
export const chosenCategory = ref<string | null>(null);

/** Tools whose own page already fills the sidebar. */
const ownSidebar = new Set<ScreenId>(["price-library", "energy-map", "iot-operations", ...assetScreens]);
const listed = new Set(toolCategories.flatMap(category => category.tools.map(tool => tool.screen)));
export const showsToolMenu = (screen: ScreenId): boolean => screen === "tools" || listed.has(screen) && !ownSidebar.has(screen);
