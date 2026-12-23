import type { CloudProjectState, TemporaryProject } from '../infrastructure/projectFiles';

const day = 86_400_000;

/** What the saved projects of this account can count on, in words for the page. */
export function keepText(state: CloudProjectState | null): string {
  if (!state?.temporaryRelayEnabled || state.retentionDays === null) return '长期保存';
  return `保存 ${state.retentionDays ?? 15} 天`;
}

/** Time left on the server clock, or null while either clock value is unreadable. */
export function timeLeft(entry: TemporaryProject | undefined, state: CloudProjectState | null, elapsed = 0): number | null {
  const left = Date.parse(entry?.expiresAt ?? '') - Date.parse(state?.serverTime ?? '') - elapsed;
  return Number.isFinite(left) ? left : null;
}

export function expiryText(entry: TemporaryProject | undefined, state: CloudProjectState | null, elapsed = 0): string {
  if (!entry) return state?.temporaryRelayEnabled ? '长期保存' : '';
  if (entry.status === 'ACKED') return '已在桌面端保存';
  const left = timeLeft(entry, state, elapsed);
  if (left === null) return '到期时间暂不可读';
  if (entry.status === 'EXPIRED' || left <= 0) return '已到期，云端正在清除';
  return left < day ? '不足 1 天后清除' : `约 ${Math.ceil(left / day)} 天后清除`;
}

/** Active projects that the cloud clears within three days. */
export function expiringSoon(state: CloudProjectState | null, elapsed = 0): number {
  if (!state?.temporaryRelayEnabled) return 0;
  return (state.temporaryProjects ?? []).filter(entry => {
    const left = timeLeft(entry, state, elapsed);
    return entry.status === 'ACTIVE' && left !== null && left > 0 && left <= 3 * day;
  }).length;
}
