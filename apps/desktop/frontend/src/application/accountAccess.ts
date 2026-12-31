import type { ComputedRef, InjectionKey } from 'vue';
import { assetScreens, expertScreens, type ScreenId } from '../app/screen';
import { isWebEdition, simulationScreens, usableOnWeb } from './webEdition';

export type AccessTier = 'VISITOR' | 'REGISTERED' | 'OEM' | 'TEAM_OEM';
/** USE: open and work. VIEW: the page shows, working on it asks for what is missing. HIDE: no entry at all. */
export type AccessLevel = 'USE' | 'VIEW' | 'HIDE';
export type PaidTier = Exclude<AccessTier, 'VISITOR'>;
export interface ProjectTerms { projects: number; keepDays: number | null }
/** The platform's answer for this person on this client. */
export interface AccountAccess {
  revision: number;
  tier: AccessTier;
  modules: Record<string, AccessLevel>;
  /** The first kind of user that may work with the module; null when nobody can on this client. */
  need: Record<string, PaidTier | null>;
  projects: Record<PaidTier, ProjectTerms> | null;
}
export interface ModuleAccess { level: AccessLevel; need: PaidTier | null }

export const accountAccessKey: InjectionKey<ComputedRef<AccountAccess | null>> = Symbol('account-access');

/** Pages that everyone needs: the start page, the tool list and the account itself. */
const always = new Set<ScreenId>(['start', 'tools', 'account', 'team-plan', 'local']);
/** Models belong to the products and scenes to the knowledge base; they open for the same users. */
const shared: Partial<Record<ScreenId, string>> = { 'models-3d': 'products', 'scenes-3d': 'knowledge' };
export function moduleOf(screen: ScreenId): string | null {
  if (always.has(screen)) return null;
  return screen === 'project-workspace' || screen === 'project-ai' || expertScreens.has(screen) ? 'project' : shared[screen] ?? screen;
}

/** Opened by the owner of a website when they are ready to be shown; until the website says so there is no entry. */
const opened = new Set<ScreenId>(['energy-map', 'project-hall']);
/** Without an answer nothing changes: desktop pages stay open, the browser shows what it can run. */
export function accessTo(access: AccountAccess | null, screen: ScreenId): ModuleAccess {
  const module = moduleOf(screen), level = module ? access?.modules[module] : undefined;
  if (level) return { level, need: access!.need[module!] ?? null };
  if (opened.has(screen)) return { level: 'HIDE', need: null };
  return { level: isWebEdition() && !usableOnWeb(screen) ? 'VIEW' : 'USE', need: null };
}

/** The parts of 3D资产 that this person sees; the tool opens the first one. */
export const shownAssets = (access: AccountAccess | null): ScreenId[] => assetScreens.filter(screen => accessTo(access, screen).level !== 'HIDE');
/** Whether a tool has an entry, and the page it opens. */
export function toolEntry(access: AccountAccess | null, screen: ScreenId): ScreenId | null {
  if (screen === 'rooftop-visual') return shownAssets(access)[0] ?? null;
  return accessTo(access, screen).level === 'HIDE' ? null : screen;
}

/** These pages ask for the sign-in themselves, at the step that needs it, and keep what was typed. */
export const asksForSignIn = (screen: ScreenId): boolean => screen === 'ai-chat' || screen === 'library' || simulationScreens.has(screen);

/** The page may be looked at only; `null` means that nothing on it is stopped. */
export function missingAccess(access: AccountAccess | null, screen: ScreenId): ModuleAccess | null {
  const found = accessTo(access, screen);
  return found.level === 'USE' || found.need === 'REGISTERED' && asksForSignIn(screen) ? null : found;
}

/** What to say above something that may only be looked at, and the button that leads on; no button when nothing opens it. */
export function accessNotice(name: string, need: PaidTier | null): { text: string; action: string } {
  if (need === 'REGISTERED') return { text: `登录后可以使用${name}。`, action: '微信登录' };
  if (!need) return { text: `${name}目前只能查看。`, action: '' };
  return { text: `${name}需要开通${need === 'TEAM_OEM' ? '团队定制版后' : ' OEM 后'}使用，现在可以先查看。`, action: '查看开通方式' };
}

const levels = new Set(['USE', 'VIEW', 'HIDE']), tiers = new Set(['REGISTERED', 'OEM', 'TEAM_OEM']);
/** An answer that cannot be read counts as none. */
export function parseAccountAccess(value: unknown): AccountAccess | null {
  const answer = value as Partial<AccountAccess> | null;
  if (!answer || typeof answer !== 'object' || typeof answer.revision !== 'number' || !answer.modules || !answer.need) return null;
  if (!Object.values(answer.modules).every(level => levels.has(level))
    || !Object.values(answer.need).every(tier => tier === null || tiers.has(tier))) return null;
  return { revision: answer.revision, tier: answer.tier ?? 'VISITOR', modules: answer.modules, need: answer.need, projects: answer.projects ?? null };
}
