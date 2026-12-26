<script setup lang="ts">
import { ref, watch, watchEffect } from 'vue';
import type { ProductModel } from '../../application/models3d';
import { models3d } from '../../infrastructure/models3dBridge';
import { contentArrivals } from '../../infrastructure/siteContent';

const props = defineProps<{ model: ProductModel }>();
const url = ref(''), missing = ref(false), attempt = ref(0);
watch(contentArrivals, () => { if (missing.value) attempt.value++; });
watchEffect(async onCleanup => {
  let active = true;
  onCleanup(() => { active = false; });
  void attempt.value;
  missing.value = false;
  const found = models3d.picture(props.model);
  if (typeof found === 'string') { url.value = found; return; }
  url.value = '';
  const later = await found.catch(() => '');
  if (active) { url.value = later; missing.value = !later; }
});
</script>
<template>
  <img v-if="url && !missing" :src="url" alt="" width="160" height="120" loading="lazy" decoding="async" @error="missing = true">
  <span v-else-if="missing" class="missing-picture">图片待下载</span>
</template>
<style scoped>.missing-picture { color: var(--approved-muted); font-size: 12px; }</style>
