import { desktopModules } from "../../../../../packages/ui-components/src/desktopModules";
import { globalNavigation, type ScreenId } from "./screen";

type Tool = (typeof desktopModules)[number];
export type NavEntry = { id: ScreenId; label: string; short: string; icon: string; tool?: boolean };
export type FontSize = "small" | "medium" | "large";
export const fontPreferenceKey = "yhcpoweros.ui.font-size.v1";
export const preferenceKey = "yhcpoweros.ui.desktop-navigation.v1";
// Persist only the shortcuts between the two permanent desktop controls.
export const workbench = globalNavigation.find(item => item.id === "start")!;
const adjustable = (item: {id: ScreenId}) => item.id !== "start" && item.id !== "account";
export const defaultOrder: readonly ScreenId[] = globalNavigation.filter(adjustable).map(item => item.id);
const shortcuts: Record<Tool["id"], [string, string]> = {
  "rooftop-visual":["3D资产","▱"], recognition:["账单识别","▤"], optimization:["寻优分析","↗"],
  iot:["能碳管理","⌁"], finance:["财务测算","¥"], coupling:["耦合测算","∞"], esg:["碳与ESG","◉"],
  "energy-map":["电力地图","◎"], climate:["气候资源","☀"], price:["电价库","￥"], load:["负荷模拟","∿"], scene:["应用场景","▦"],
  pv:["光伏仿真","☼"], storage:["储能仿真","▥"], wind:["风电仿真","✧"], charging:["充电仿真","ϟ"],
  diesel:["柴油仿真","⚙"], cable:["线损仿真","⌇"], proposal:["方案模板","▧"], company:["企业名片","▣"],
};

export function moduleScreen(tool: Tool): ScreenId { return tool.target ?? "data-recognition"; }

export function availableNavigation(modules: readonly Tool[] = desktopModules): NavEntry[] {
  const tools: NavEntry[] = modules.map(tool => ({
    id: moduleScreen(tool), label: tool.title, short: shortcuts[tool.id][0], icon: shortcuts[tool.id][1], tool: true,
  }));
  const common = globalNavigation.filter(adjustable).filter(item => !["price-library", "energy-map", "iot-operations"].includes(item.id))
    .map(item => ({...item, short: item.label}));
  return [...common,
    {id:"ai-rules",short:"AI 规则",label:"AI 问答规则",icon:"✦",tool:true}, ...tools.filter(adjustable)];
}

// Preferences only determine visibility. Never turn a stored string into a route or capability.
export function normalizeOrder(value: unknown, available: readonly NavEntry[]): ScreenId[] {
  const input = Array.isArray(value) ? value :
    value && typeof value === "object" && "version" in value && value.version === 1 &&
    "visible" in value && Array.isArray(value.visible) ? value.visible : defaultOrder;
  const allowed = new Map<string, ScreenId>(available.filter(adjustable).map(item => [item.id, item.id]));
  for (const tool of desktopModules) {
    const id = moduleScreen(tool);
    if (allowed.has(id)) allowed.set(tool.id, id);
  }
  const ids = new Set<ScreenId>();
  for (const id of input) {
    const target = typeof id === "string" && allowed.get(id);
    if (target) ids.add(target);
  }
  return Array.from(ids);
}
export function savedOrder(available: readonly NavEntry[]): ScreenId[] {
  try { return normalizeOrder(JSON.parse(localStorage.getItem(preferenceKey) ?? "null"), available); }
  catch { return normalizeOrder(null, available); }
}
/** Opened by the owner of the website. While open they always stand in the rail: a user may move them, not hide them. */
export const fixedEntries: ReadonlySet<ScreenId> = new Set<ScreenId>(["energy-map", "project-hall"]);
/** The order with every fixed entry that is on offer; one that was not saved stands before the next entry of the default order. */
export function withFixedEntries(order: readonly ScreenId[], items: readonly NavEntry[]): ScreenId[] {
  const result = [...order];
  for (const id of defaultOrder.filter(id => fixedEntries.has(id) && !result.includes(id) && items.some(item => item.id === id))) {
    const next = defaultOrder.slice(defaultOrder.indexOf(id) + 1).map(later => result.indexOf(later)).find(at => at >= 0);
    result.splice(next ?? result.length, 0, id);
  }
  return result;
}
export type ToolPanel = "ai-rules" | "data-recognition" | "proposal-templates" | "proposal-companies";
export function isToolPanel(id: ScreenId): id is ToolPanel {
  return id === "ai-rules" || id === "data-recognition" || id === "proposal-templates" || id === "proposal-companies";
}
