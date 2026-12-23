<script setup lang="ts">
import { ref, watchEffect } from 'vue';
import type { ProductModel } from '../../application/models3d';
import { models3d } from '../../infrastructure/models3dBridge';

const props = defineProps<{ model: ProductModel }>();
const url = ref('');
watchEffect(async onCleanup => {
  let active = true;
  onCleanup(() => { active = false; });
  const found = models3d.picture(props.model);
  if (typeof found === 'string') { url.value = found; return; }
  url.value = '';
  const later = await found.catch(() => '');
  if (active) url.value = later;
});
</script>
<template><img v-if="url" :src="url" alt="" width="160" height="120" loading="lazy" decoding="async"></template>
