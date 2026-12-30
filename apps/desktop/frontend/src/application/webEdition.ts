import type { InjectionKey } from 'vue';
import { isTauri } from '@tauri-apps/api/core';
import type { ScreenId } from '../app/screen';

// The browser edition is the desktop frontend built with VITE_WEB_EDITION=1.
// Without the flag a browser keeps the plain desktop preview, and the installed
// desktop application never enters this branch.
export function isWebEdition(): boolean {
  return import.meta.env.VITE_WEB_EDITION === '1' && !isTauri();
}

/** Simulations that start from published data and keep no project. The page's own browser calculates them. */
export const simulationScreens: ReadonlySet<ScreenId> = new Set<ScreenId>([
  'coupling-workspace', 'pv-simulation-tool', 'storage-simulation-tool', 'wind-simulation-tool',
  'charging-simulation-tool', 'diesel-simulation-tool',
]);

// Every other page, including pages added later, shows its layout only.
const usable = new Set<ScreenId>([
  'start', 'ai-chat', 'library', 'project-workspace', 'project-ai', 'basic-info', 'price-library', 'energy-map', 'knowledge', 'products', 'project-hall', 'tools', 'account', 'team-plan', 'models-3d', 'scenes-3d',
]);
export function usableOnWeb(screen: ScreenId): boolean {
  return usable.has(screen) || simulationScreens.has(screen);
}

export const desktopDownloadUrl = import.meta.env.VITE_DESKTOP_DOWNLOAD_URL || '/download';
export const introductionUrl = '/about';
/** The ICP filing number of this website, when it has one (server: site_brand.py). */
export const filingNumber = () => document.querySelector<HTMLMetaElement>('meta[name=site-icp]')?.content.trim() || null;

/** Opens the "download the desktop app or order a custom edition" dialog. */
export type WebGuide = (feature: string) => void;
export const webGuideKey: InjectionKey<WebGuide> = Symbol('web-edition-guide');

const control = '[data-desktop-only],button,a[href],input,select,textarea,label,summary,canvas,[role=button],[role=slider],[contenteditable=true]';
// Moving around a page stays possible. Everything that would act on it opens the guide.
const browsing = '[data-web-allow],[role=tab],[role=tablist] button,nav button';
function guarded(target: EventTarget | null): HTMLElement | null {
  const item = target instanceof Element ? target.closest<HTMLElement>(control) : null;
  if (!item || item.closest(browsing) || /^[←‹\s]*返回/u.test(item.textContent ?? '')) return null;
  return item;
}

/**
 * On a page the browser may use, `data-desktop-only="功能名"` marks the few
 * controls that need the desktop application.
 */
export function guardDesktopOnly(event: Event, open: WebGuide): void {
  const item = event.type === 'click' && event.target instanceof Element
    ? event.target.closest<HTMLElement>('[data-desktop-only]') : null;
  if (!item) return;
  event.preventDefault();
  event.stopPropagation();
  open(item.dataset.desktopOnly || '此功能');
}

/** Attach to the capture phase of a page that shows its layout only. */
export function guardPreview(event: Event, open: () => void): void {
  const item = guarded(event.target);
  if (!item) return;
  if (event instanceof KeyboardEvent) {
    if (!item.matches('input,select,textarea,[role=slider],[contenteditable=true]')) return;
    if (['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
  }
  event.preventDefault();
  event.stopPropagation();
  // A native select opens on pointer down, before its click arrives.
  if (event.type === 'mousedown') { if (!item.matches('select')) return; }
  open();
}
