<script setup lang="ts">
import { computed, inject, ref, watch, type Ref } from 'vue';
import type { AdminProfile } from '../../api/adminStaff';

interface RuleDraft {
  state: { draft: unknown; publishedRevision: number } | null; dirty: boolean; busy: boolean;
  history: readonly { publishedRevision: number; publishedAt: string; note: string }[];
  save(): unknown; reset(): void; discard(): unknown; publish(note: string): unknown; restore(row: { publishedRevision: number }): unknown;
}
const props = withDefaults(defineProps<{ rule: RuleDraft; effect?: string }>(), {
  effect: '发布后，新建的项目马上按新规则计算。已有项目的结果不变，打开项目设置时会提示有新规则。' });
const profile = inject<Ref<AdminProfile | null> | null>('adminProfile', null);
const owner = computed(() => profile?.value?.owner ?? true);
const publishing = ref(false), note = ref('');
watch(() => props.rule.state, () => { publishing.value = false; note.value = ''; });
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });
</script>

<template>
  <footer v-if="rule.state" class="actions">
    <button type="button" data-save :disabled="rule.busy || !rule.dirty" @click="rule.save()">保存草稿</button>
    <button type="button" class="quiet" :disabled="rule.busy || !rule.dirty" @click="rule.reset()">撤回未保存的修改</button>
    <button v-if="rule.state.draft" type="button" class="quiet" data-discard :disabled="rule.busy || rule.dirty" @click="rule.discard()">放弃草稿</button>
    <button v-if="rule.state.draft && owner" type="button" data-publish :disabled="rule.busy || rule.dirty" @click="publishing = true">发布…</button>
    <span v-else-if="rule.state.draft" class="muted">草稿等负责人发布</span>
  </footer>
  <section v-if="publishing" class="card confirm" role="alertdialog" aria-label="确认发布">
    <p><strong>确认发布？</strong>{{ effect }}</p>
    <label>这次改了什么（选填）<input v-model="note" data-note maxlength="500"></label>
    <div class="actions"><button type="button" data-confirm-publish :disabled="rule.busy" @click="rule.publish(note.trim())">确认发布</button><button type="button" class="quiet" :disabled="rule.busy" @click="publishing = false">取消</button></div>
  </section>
  <details v-if="rule.state" class="card">
    <summary>以前发布的内容（{{ rule.history.length }}）</summary>
    <ul class="history">
      <li v-for="row in rule.history" :key="row.publishedRevision"><span><strong>{{ time(row.publishedAt) }}</strong><small>{{ row.note || '没有填写说明' }}</small></span>
        <button v-if="row.publishedRevision !== rule.state.publishedRevision" type="button" class="quiet" :data-restore="row.publishedRevision" :disabled="rule.busy || rule.dirty" @click="rule.restore(row)">放入草稿</button><em v-else>当前使用</em></li>
    </ul>
  </details>
</template>
