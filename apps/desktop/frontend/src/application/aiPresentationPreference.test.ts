import { computed, effectScope, ref } from 'vue';
import { afterEach, expect, it } from 'vitest';
import { usePresentationPreference, validAnswerDetail, type PreferencePurpose } from './aiPresentationPreference';

afterEach(() => localStorage.clear());

it('keeps explicit defaults per account and purpose and applies a temporary selection first', () => {
  const scope = effectScope();
  const account = ref<string | null>('a');
  const purpose = ref<PreferencePurpose>('GENERAL_CHAT');
  const preference = scope.run(() => usePresentationPreference(computed(() => account.value),
    computed(() => purpose.value), validAnswerDetail))!;
  preference.save('CONCISE');
  preference.temporary.value = 'DETAILED';
  expect(preference.active.value).toBe('DETAILED');
  purpose.value = 'PROJECT_CHAT';
  expect(preference.active.value).toBe(null);
  preference.save('DETAILED');
  account.value = 'b';
  expect(preference.active.value).toBe(null);
  account.value = 'a';
  expect(preference.active.value).toBe('DETAILED');
  purpose.value = 'GENERAL_CHAT';
  expect(preference.active.value).toBe('CONCISE');
  preference.toggle();
  expect(preference.active.value).toBe(null);
  preference.toggle();
  expect(preference.active.value).toBe('CONCISE');
  scope.stop();
});

it('only suggests repeated adoptions and clears the suggestion along with the default', () => {
  const scope = effectScope();
  const owner = computed(() => 'a');
  const purpose = computed<PreferencePurpose>(() => 'PROJECT_CHAT');
  const preference = scope.run(() => usePresentationPreference(owner, purpose, validAnswerDetail))!;
  preference.recordAdoption('DETAILED');
  preference.recordAdoption('DETAILED');
  expect(preference.suggestion.value).toBe(null);
  preference.recordAdoption('DETAILED');
  expect(preference.suggestion.value).toBe('DETAILED');
  expect(preference.active.value).toBe(null);
  preference.save(preference.suggestion.value);
  expect(preference.active.value).toBe('DETAILED');
  preference.clear();
  expect(preference.active.value).toBe(null);
  scope.stop();
  const reopened = effectScope().run(() => usePresentationPreference(owner, purpose, validAnswerDetail))!;
  expect(reopened.state.value.saved).toBe(null);
  expect(reopened.suggestion.value).toBe(null);
});