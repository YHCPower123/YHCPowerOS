<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{ total: number; pageSize?: number; unit?: string; disabled?: boolean }>(), { pageSize: 20, unit: '条' });
/** Zero-based page number. */
const page = defineModel<number>({ required: true });
const last = computed(() => Math.max(0, Math.ceil(props.total / props.pageSize) - 1));
</script>

<template>
  <nav class="list-pager" aria-label="翻页">
    <span>共 {{ total }} {{ unit }}</span>
    <template v-if="last">
      <button type="button" data-page-previous :disabled="disabled || page <= 0" @click="page--">上一页</button>
      <span>{{ page + 1 }} / {{ last + 1 }}</span>
      <button type="button" data-page-next :disabled="disabled || page >= last" @click="page++">下一页</button>
    </template>
  </nav>
</template>
