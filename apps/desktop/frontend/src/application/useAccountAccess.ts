import { computed, onMounted, onUnmounted, shallowRef, watch, type Ref } from 'vue';
import type { ProductAccountStatus } from './productAccount';
import { parseAccountAccess, type AccountAccess } from './accountAccess';

const every = 5 * 60_000;
const cacheKey = (owner: string) => `yhcpoweros.account-access.v1.${owner}`;
function remembered(owner: string): AccountAccess | null {
  try { return parseAccountAccess(JSON.parse(localStorage.getItem(cacheKey(owner)) ?? 'null')); } catch { return null; }
}

/**
 * Keeps the platform's answer for the present account: asked after a sign-in or sign-out, every few minutes and
 * when the window comes back. Offline the last answer for the same person stays in force.
 */
export function useAccountAccess(account: Ref<ProductAccountStatus>, read: ((accountEpoch: number | null) => Promise<unknown>) | null) {
  const access = shallowRef<AccountAccess | null>(null);
  let owner = '', asked = 0, timer = 0, ticket = 0;
  async function refresh() {
    if (!read) return;
    const current = ++ticket, { user, connected, epoch } = account.value;
    // Known on this computer but not signed in now: the last answer for this person is all there is.
    if (user && !connected) return;
    asked = Date.now();
    const answer = await read(connected ? epoch : null).then(parseAccountAccess).catch(() => null);
    if (current !== ticket || !answer) return;
    access.value = answer;
    try { localStorage.setItem(cacheKey(owner), JSON.stringify(answer)); } catch { /* Offline use then starts without it. */ }
  }
  const wake = () => { if (document.visibilityState !== 'hidden' && Date.now() - asked > every) void refresh(); };
  if (read) {
    watch(() => [account.value.user?.userId ?? 'visitor', account.value.connected, account.value.epoch] as const, ([next]) => {
      if (next !== owner) { owner = next; access.value = remembered(next); }
      void refresh();
    }, { immediate: true });
    onMounted(() => { timer = window.setInterval(wake, 60_000); window.addEventListener('focus', wake); });
    onUnmounted(() => { ticket++; window.clearInterval(timer); window.removeEventListener('focus', wake); });
  }
  return { access: computed(() => access.value), refresh };
}
