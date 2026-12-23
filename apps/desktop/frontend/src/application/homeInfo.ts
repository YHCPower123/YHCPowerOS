import { invokeDesktopCommand, isNativeDesktop } from '../infrastructure/desktopBridge';

export interface HomeInfo {
  theme: string;
  cards: readonly { title: string; description: string }[];
}

export const defaultHomeInfo: HomeInfo = {
  theme: '**源和储**，让 **AI 更懂新能源**，让每一位新能源人，都能拥有一套属于自己的 **新能源 AI 工作系统**。',
  cards: [
    { title: '快速出方案', description: '通过对话整理项目资料，形成可继续完善的项目工作区。' },
    { title: '专业的新能源行业知识库', description: '围绕光伏、风电、储能、充电桩与柴油发电提供项目知识支持。' },
    { title: '全自动的自媒体营销', description: '复用项目内容生成营销素材；发布前仍由用户确认。' },
  ],
};

export async function readDesktopHomeInfo(countryCode: string): Promise<HomeInfo> {
  const data = isNativeDesktop()
    ? await invokeDesktopCommand<unknown>('read_desktop_home_info', { countryCode })
    : await fetchHomeInfo(countryCode);
  const result = data as (Partial<HomeInfo> & { revision?: number }) | null;
  const valid = (value: unknown, limit: number) =>
    typeof value === 'string' && !!value.trim() && Array.from(value).length <= limit;
  if (!result || !Number.isSafeInteger(result.revision) || Number(result.revision) < 1
      || !valid(result.theme, 240) || !Array.isArray(result.cards) || result.cards.length !== 3
      || !result.cards.every(card => card && valid(card.title, 60) && valid(card.description, 240))) {
    throw new Error('首页信息响应无效。');
  }
  return { theme: result.theme!, cards: result.cards.map(({ title, description }) => ({ title, description })) };
}

async function fetchHomeInfo(countryCode: string): Promise<unknown> {
  const query = new URLSearchParams({ countryCode });
  const response = await fetch(`/api/v2/system/desktop-home-info?${query}`, {
    credentials: 'omit', cache: 'no-store',
  });
  if (!response.ok) throw new Error('首页信息暂时无法读取。');
  return response.json();
}
