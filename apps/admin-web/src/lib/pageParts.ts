import { computed, inject, onUnmounted, ref, shallowRef, toValue, watchEffect, type ComputedRef, type InjectionKey, type MaybeRefOrGetter, type Ref, type ShallowRef } from 'vue';
import type { ModuleIcon } from '../../../../packages/ui-components/src/moduleIcons';

/** One item of a page that holds several. `state` is a short line on the card; `todo` marks it as something to do. */
export type PagePart = Readonly<{ key: string; title: string; icon: ModuleIcon; text: string; section?: string; state?: string; todo?: boolean }>;
export type PagePartShell = Readonly<{ part: Ref<string>; parts: ShallowRef<readonly PagePart[]>; open: (part: string) => void }>;
export const pagePartShell: InjectionKey<PagePartShell> = Symbol('pagePartShell');

function ownShell(): PagePartShell {
  const part = ref('');
  return { part, parts: shallowRef([]), open: key => { part.value = key; } };
}

/**
 * A page with several items shows them as cards (`PageCards`) and opens one at a time (`PagePart`).
 * The address is `#/<page>/<part>`; the page bar shows the part's title and leads back to the cards.
 * `part` is empty while the cards are shown.
 */
export function usePageParts(parts: MaybeRefOrGetter<readonly PagePart[]>): { part: ComputedRef<string>; parts: ComputedRef<readonly PagePart[]>; openPart: (part: string) => void } {
  const shell = inject(pagePartShell, ownShell, true);
  const list = computed(() => toValue(parts));
  watchEffect(() => { shell.parts.value = list.value; });
  onUnmounted(() => { if (shell.parts.value === list.value) shell.parts.value = []; });
  return { part: computed(() => list.value.some(row => row.key === shell.part.value) ? shell.part.value : ''), parts: list, openPart: shell.open };
}
