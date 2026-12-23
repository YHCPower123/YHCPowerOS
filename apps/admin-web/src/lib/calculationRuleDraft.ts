import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { calculationRuleApi, type CalculationRuleState, type PublishedRule, type RuleContents, type RuleKey } from '../api/calculationRules';

/** One rule being edited: draft, trial, publishing and history work the same for every rule. */
export function useCalculationRule<K extends RuleKey, F>(key: K, toForm: (rule: RuleContents[K]) => F, toRule: (form: F) => RuleContents[K],
  guard: (value: boolean) => void,
  effect = { drafted: '尚未影响新项目。', published: '之后新建的项目按这一版计算，已有项目的结果不变。' }) {
  const api = calculationRuleApi(key);
  const state = shallowRef<CalculationRuleState<RuleContents[K]> | null>(null), history = shallowRef<PublishedRule<RuleContents[K]>[]>([]);
  const form = ref<F | null>(null), busy = ref(false), error = ref(''), message = ref('');
  const saved = computed(() => state.value ? state.value.draft ?? state.value.published : null);
  const dirty = computed(() => !!form.value && !!saved.value && JSON.stringify(form.value) !== JSON.stringify(toForm(saved.value)));
  watch([dirty, busy], () => guard(dirty.value || busy.value), { flush: 'sync' });
  const reset = () => { form.value = (saved.value ? toForm(saved.value) : null) as typeof form.value; };
  const show = (next: CalculationRuleState<RuleContents[K]>) => { state.value = next; reset(); };
  async function run(work: () => Promise<void>) {
    if (busy.value) return;
    busy.value = true; error.value = ''; message.value = '';
    try { await work(); } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作没有完成，请稍后重试。'; }
    finally { busy.value = false; }
  }
  const load = () => run(async () => { const [next, items] = await Promise.all([api.read(), api.history()]); show(next); history.value = items; });
  const save = () => run(async () => { show(await api.save(state.value!.revision, toRule(form.value as F))); message.value = `草稿已保存，${effect.drafted}`; });
  const discard = () => run(async () => { show(await api.discard(state.value!.revision)); message.value = '草稿已放弃，恢复为已发布的内容。'; });
  const publish = (note: string) => run(async () => {
    show(await api.publish(state.value!.revision, note));
    message.value = `已发布第 ${state.value!.publishedRevision} 版。${effect.published}`;
    history.value = await api.history();
  });
  const restore = (row: { publishedRevision: number }) => run(async () => {
    show(await api.restore(state.value!.revision, row.publishedRevision));
    message.value = `第 ${row.publishedRevision} 版已放入草稿，核对后再发布。`;
  });
  onMounted(load);
  return reactive({ state, history, form, busy, error, message, dirty, load, save, discard, publish, restore, reset });
}
