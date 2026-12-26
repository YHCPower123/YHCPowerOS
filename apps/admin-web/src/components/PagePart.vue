<script setup lang="ts">
import { ref, watch } from 'vue';

/** One item of a page: read when first opened, then kept, so that typed values survive a look at another item. */
const props = defineProps<{ active: boolean }>();
const opened = ref(false);
watch(() => props.active, active => { if (active) opened.value = true; }, { immediate: true });
</script>

<template><div v-if="opened" v-show="active" class="page-part"><slot /></div></template>

<style scoped>
.page-part { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; }
</style>
