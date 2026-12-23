<script setup lang="ts">
import { computed } from 'vue';

/** Where the numbers come from. The list travels as text because the panels compare and save it that way. */
const props = defineProps<{ modelValue: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
type Source = Record<string, unknown> & { locator?: unknown; version?: unknown };
const rows = computed<Source[]>(() => { try { const value: unknown = JSON.parse(props.modelValue); return Array.isArray(value) ? value : []; } catch { return []; } });
const save = (next: Source[]) => emit('update:modelValue', JSON.stringify(next, null, 2));
function edit(index: number, key: 'locator' | 'version', event: Event) {
  const value = (event.target as HTMLInputElement).value;
  save(rows.value.map((row, position) => {
    if (position !== index) return row;
    const { [key]: _, ...rest } = row;
    return value || key === 'locator' ? { ...rest, [key]: value } : rest;
  }));
}
const add = () => save([...rows.value, { sourceId: crypto.randomUUID(), sourceTypeCode: 'ADMIN_CONFIRMED', locator: '' }]);
</script>

<template>
  <details data-source-notes><summary>数据来源（{{ rows.length }}）</summary><div class="source-notes">
    <div v-for="(row, index) in rows" :key="String(row.sourceId ?? index)">
      <label>文件名称、文号或网址<input :value="row.locator ?? ''" :disabled="disabled" @input="edit(index, 'locator', $event)"></label>
      <label>版本或日期<input :value="row.version ?? ''" :disabled="disabled" @input="edit(index, 'version', $event)"></label>
      <button type="button" :disabled="disabled" @click="save(rows.filter((_, position) => position !== index))">移除</button>
    </div>
    <button type="button" :disabled="disabled" @click="add">添加来源</button>
  </div></details>
</template>

<style scoped>
summary { cursor: pointer; }
.source-notes { margin-top: .75rem; display: grid; gap: .6rem; justify-items: start; }
.source-notes > div { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 1fr) auto; gap: .75rem; align-items: end; width: 100%; }
.source-notes label { display: grid; gap: .3rem; font-size: .85rem; }
.source-notes input { box-sizing: border-box; width: 100%; padding: .55rem .7rem; border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.source-notes button { padding: .5rem .9rem; color: var(--yhc-blue-action); cursor: pointer; background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
</style>
