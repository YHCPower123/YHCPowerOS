import type { AccountAccess } from "../../application/accountAccess";

export const oemPersonalBonus = 50_000;

export const accountEditions = {
  free: {
    name: "普通账号", title: "普通账号", price: "免费", amountFen: 0,
    highlights: ["云端同步 10 个项目", "本地项目不限"],
  },
  monthly: {
    name: "个人OEM 月付版", title: "个人OEM 月付版", price: "¥9.90／月", amountFen: 990, points: 8_000,
    description: "按月使用专属品牌，手动续费。",
    highlights: [
      "自有品牌桌面端及安装包",
      "云端同步 100 个项目",
      "高级知识库，持续更新",
      "多套方案输出模板",
      "多语言选择",
      "真实 IoT 接入单独开通",
    ],
  },
  personal: {
    name: "个人OEM 买断版", title: "个人OEM 买断版", price: "¥980", amountFen: 98_000,
    description: "一次付费，开通长期个人 OEM 权益。",
    highlights: [
      "自有品牌桌面端及安装包",
      "云端同步 100 个项目",
      "一次性赠送 5 万源力点（价值 ¥500）",
      "高级知识库，持续更新",
      "接入 1 个运维 IoT 项目（单独接入 ¥300／项目）",
      "多套方案输出模板",
      "多语言选择",
    ],
  },
  team: {
    name: "团队定制版", title: "团队定制版", price: "¥2,980 起", amountFen: 298_000,
    description: "开通团队基础服务，可按需要选择增配服务。",
    highlights: [
      "包含个人OEM 买断版核心权益，含 5 万个人源力点",
      "云端同步 300 个项目",
      "20 人团队协作，成员在团队期间都能用团队版功能",
      "团队知识库，只有本团队看得到，AI 回答时也会用",
      "团队钱包，成员用源力点先扣团队的",
    ],
  },
} as const;

type EditionId = keyof typeof accountEditions;
/** The sales points with the number of cloud projects that the platform has set. */
export function editionHighlights(id: EditionId, projects: AccountAccess["projects"] = null, teamPoints = 0): string[] {
  const terms = projects?.[id === "free" ? "REGISTERED" : id === "team" ? "TEAM_OEM" : "OEM"];
  // How many points a team gets is set in the admin; while nothing is set, nothing is promised.
  const added = id === "team" && teamPoints > 0 ? [`另含 ${teamPoints.toLocaleString("zh-CN")} 团队源力点，进入团队钱包`] : [];
  return [...accountEditions[id].highlights, ...added].map(item => terms && /^云端同步 \d+ 个项目$/.test(item)
    ? `云端${terms.keepDays === null ? "长期保存" : "临时保存"} ${terms.projects} 个项目${terms.keepDays === null ? "" : `，每个 ${terms.keepDays} 天`}` : item);
}

export type AccountPaidEdition = "personal" | "team";
export const oemSkus = { monthly: "PERSONAL_MONTHLY", personal: "PERSONAL", team: "TEAM" } as const;

export const teamOptions = [
  { id: "wechat", label: "部署公众号和小程序", price: 1_000 },
  { id: "template", label: "定制方案模板（每套）", price: 3_000 },
  { id: "park", label: "开通零碳园区功能", price: 20_000 },
  // The licence for an own site has several tiers, set in the admin's 结算中心; none of them is fixed here.
  { id: "private", label: "自己部署网站（源码商业授权）", price: null, quote: "分档位，按合同报价" },
  { id: "custom", label: "VPP／虚拟电厂等定制服务", price: null, quote: "¥100,000 起 · 报价后计入预付" },
] as const;

export const formatYuan = (value: number) => `¥${value.toLocaleString("zh-CN")}`;
