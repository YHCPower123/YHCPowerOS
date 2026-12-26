<script setup lang="ts">
import { ref, watch } from 'vue';
import { scenePicture } from '../../../../../../packages/ui-components/src/model3d/scenes';
import { contentArrivals } from '../../infrastructure/siteContent';

const props = defineProps<{ scene: string }>();
const missing = ref(false);
watch(() => [props.scene, contentArrivals.value], () => { missing.value = false; });
</script>
<template>
  <span v-if="missing" class="missing-picture">图片待下载</span>
  <img v-else :src="scenePicture(scene)" alt="" loading="lazy" decoding="async" @error="missing = true">
</template>
<style scoped>
.missing-picture { display: grid; place-items: center; width: 100%; aspect-ratio: 8 / 5; color: var(--approved-muted); background: var(--approved-paper); font-size: var(--desktop-font-small); }
</style>
