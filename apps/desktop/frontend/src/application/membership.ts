import type { InjectionKey } from 'vue';

/** Something only members may open. */
export interface MembershipRequest {
  /** What was asked for, as the user knows it: 内部结构, a page name. */
  feature: string;
  /** Only the team edition opens it. */
  team?: boolean;
  /** Opens it, once the account may. */
  done?: () => void;
}
/** Shows the editions to choose from and pay for. */
export const membershipKey: InjectionKey<(request: MembershipRequest) => void> = Symbol('membership');

/** The server refused because the reader is not a member, or is not signed in yet. */
export function needsMembership(error: unknown): boolean {
  const code = error instanceof Error ? error.message : String(error);
  return code.includes('MEMBERSHIP') || code.includes('SESSION_REQUIRED');
}
