export interface UpdateNotice { currentVersion: string; version: string; notes: string; sizeBytes: number }

const versionPattern = /^\d{1,6}(?:\.\d{1,6}){2}$/;

export function isNewerVersion(version: string, current: string): boolean {
  if (!versionPattern.test(version) || !versionPattern.test(current)) return false;
  const [left, right] = [version.split('.').map(Number), current.split('.').map(Number)];
  const index = left.findIndex((part, position) => part !== right[position]);
  return index >= 0 && left[index]! > right[index]!;
}

/** The notice to show, or null when this program is already the published version or newer. */
export function parseUpdateNotice(value: unknown): UpdateNotice | null {
  const answer = value as { currentVersion?: unknown; notice?: Record<string, unknown> | null } | null | undefined;
  const notice = answer?.notice;
  if (!notice || typeof answer?.currentVersion !== 'string' || typeof notice.version !== 'string'
    || !isNewerVersion(notice.version, answer.currentVersion)) return null;
  return {
    currentVersion: answer.currentVersion, version: notice.version,
    notes: typeof notice.notes === 'string' ? notice.notes : '',
    sizeBytes: typeof notice.sizeBytes === 'number' && notice.sizeBytes > 0 ? notice.sizeBytes : 0,
  };
}

/** `page`: this build cannot update itself. `failed`: it can, but the new version could not be reached now. */
export type UpdateInsideResult = 'started' | 'signIn' | 'failed' | 'page';
