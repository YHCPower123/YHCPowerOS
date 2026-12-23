export const accountSections = [
  ["overview", "账户总览"],
  ["version", "专属版本"],
  ["promotion", "推广收益"],
  ["consumption", "消费记录"],
  ["settings", "其他设置"],
] as const;

export type AccountSection = (typeof accountSections)[number][0];
