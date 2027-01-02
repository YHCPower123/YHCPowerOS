export const accountSections = [
  ["overview", "账户总览"],
  ["version", "专属版本"],
  ["team", "我的团队"],
  ["promotion", "推广收益"],
  ["consumption", "消费记录"],
  ["memory", "AI 记忆"],
  ["settings", "其他设置"],
] as const;

export type AccountSection = (typeof accountSections)[number][0];
