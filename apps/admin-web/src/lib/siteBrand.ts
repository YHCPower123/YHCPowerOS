import { ref } from 'vue';

/** The name of this site as its pages show it; set under 系统管理 → 品牌设置. */
export const siteName = ref('源和储');

export async function loadSiteName(): Promise<void> {
  try {
    const response = await fetch('/api/v2/system/site-name');
    const value = response.ok ? await response.json() as { name?: unknown } : null;
    if (typeof value?.name === 'string' && value.name.trim()) siteName.value = value.name.trim();
  } catch { /* The shipped name stays. */ }
}
