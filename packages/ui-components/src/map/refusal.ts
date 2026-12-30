import { ref } from 'vue';

/**
 * 天地图 answers only so many requests a day for one key and turns down the rest until the next day. Several maps can be
 * open and a page may swap a failed map for a drawing, so what is known about it stands here, once for the program.
 * `sure` when the answer itself speaks of the limit; a wrong key or a blocked address looks much the same.
 */
export const refusal = ref<{ sure: boolean } | null>(null);
const NEEDED = 4, HEALED = 12;
let bad = 0, good = 0;
const aboutLimit = (text: string) => /配额|超限|超出|上限|次数|用量|quota|limit/i.test(text);

/** A map picture did not come. Without an answer from the server it is the network, and 404 is a gap in the map. */
export async function pictureFailed(error: { status?: number; body?: Blob } | undefined) {
  const status = error?.status ?? 0;
  if (status < 400 || status >= 500 || status === 404) return;
  good = 0;
  if (++bad < NEEDED || refusal.value?.sure) return;
  refusal.value ??= { sure: false };
  if (status === 429 || error?.body && aboutLimit(await error.body.text().catch(() => ''))) refusal.value = { sure: true };
}
/** Pictures that were kept on this computer still come, so a few of them prove nothing. */
export function pictureCame() {
  if (bad && ++good >= HEALED) { bad = good = 0; refusal.value = null; }
}
export const refusalText = (sure: boolean) => sure ? '地图今日用量已满，部分区域暂时不显示，通常第二天恢复。' : '地图暂时显示不全，可能是今日用量已满，通常第二天恢复。';
