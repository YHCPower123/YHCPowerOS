import { computed, shallowRef, watch, type ComputedRef } from 'vue';

export type AnswerDetail = 'CONCISE' | 'DETAILED';
export type PreferencePurpose = 'GENERAL_CHAT' | 'PROJECT_CHAT' | 'BRIEFING' | 'REVIEW';
export const answerDetails = [
  ['CONCISE', '简洁'],
  ['DETAILED', '详细'],
] as const;

export const validAnswerDetail = (value: unknown): value is AnswerDetail =>
  value === 'CONCISE' || value === 'DETAILED';

interface Preference<T> {
  enabled: boolean;
  saved: T | null;
  candidate: { value: T; uses: number } | null;
}

const blank = <T>(): Preference<T> => ({ enabled: true, saved: null, candidate: null });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function usePresentationPreference<T>(
  account: ComputedRef<string | null>,
  purpose: ComputedRef<PreferencePurpose>,
  valid: (value: unknown) => value is T,
) {
  const key = computed(() => account.value ? 'yhcpower.presentation.v1:' +
    encodeURIComponent(account.value) + ':' + purpose.value : null);
  const state = shallowRef<Preference<T>>(blank());
  const available = shallowRef(false);
  const temporary = shallowRef<T | null>(null);
  watch(key, id => {
    temporary.value = null;
    state.value = blank();
    available.value = false;
    if (!id) return;
    try {
      const raw = localStorage.getItem(id);
      if (raw) {
        const value = JSON.parse(raw) as Partial<Preference<unknown>> | null;
        if (value && typeof value.enabled === 'boolean') {
          state.value = {
            enabled: value.enabled,
            saved: valid(value.saved) ? value.saved : null,
            candidate: value.candidate && valid(value.candidate.value) && [1, 2, 3].includes(value.candidate.uses)
              ? { value: value.candidate.value, uses: value.candidate.uses } : null,
          };
        }
      }
      available.value = true;
    } catch { /* The one-time controls remain usable without local storage. */ }
  }, { immediate: true, flush: 'sync' });

  const active = computed(() => temporary.value ?? (state.value.enabled ? state.value.saved : null));
  const suggestion = computed(() => state.value.enabled && state.value.candidate &&
    state.value.candidate.uses >= 3 ? state.value.candidate.value : null);
  function store(value: Preference<T>): void {
    if (!key.value || !available.value) return;
    try {
      localStorage.setItem(key.value, JSON.stringify(value));
      state.value = value;
    } catch { available.value = false; }
  }
  function save(value: T | null) {
    if (value !== null && valid(value)) store({ enabled: true, saved: value, candidate: null });
  }
  function clear() {
    temporary.value = null;
    store({ ...state.value, saved: null, candidate: null });
  }
  function toggle() {
    store({ ...state.value, enabled: !state.value.enabled, candidate: null });
  }
  function recordAdoption(value: T | null) {
    if (value === null || !state.value.enabled || same(value, state.value.saved)) return;
    const candidate = state.value.candidate;
    const uses = candidate && same(value, candidate.value) ? Math.min(candidate.uses + 1, 3) : 1;
    store({ ...state.value, candidate: { value, uses } });
  }
  return { key, state, available, active, temporary, suggestion, save, clear, toggle, recordAdoption };
}