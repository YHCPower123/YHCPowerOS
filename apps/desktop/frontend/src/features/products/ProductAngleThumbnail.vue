<script setup lang="ts">
import { computed, ref, watchEffect } from "vue";
import type { ProductRecord } from "../../application/productCatalog";
import { drawProductVisual, productVisual } from "../../application/productVisual";
import { models3d } from "../../infrastructure/models3dBridge";
import ModelPicture from "./ModelPicture.vue";
const props = defineProps<{product: ProductRecord}>();
const cover = ref<SVGSVGElement | null>(null);
const shared = computed(() => models3d.find(props.product));
const model = computed(() => shared.value ? null : productVisual(props.product));
const unavailable = ref(false);
watchEffect(() => {
  const visual = model.value, node = cover.value;
  if (!node || shared.value) return;
  node.replaceChildren();
  unavailable.value = !visual;
  if (visual) {
    try { drawProductVisual(node, visual, false); }
    catch { unavailable.value = true; }
  }
});
</script>
<template>
  <span class="product-thumbnail">
    <ModelPicture v-if="shared" :model="shared" />
    <svg v-show="!shared && !unavailable" ref="cover" width="44" height="44" aria-hidden="true" />
    <span v-if="!shared && unavailable">暂无 3D 模型</span>
  </span>
</template>
<style scoped>
.product-thumbnail {
  display: grid;
  place-items: center;
  flex: 0 0 64px;
  min-height: 44px;
  background: var(--approved-paper);
  color: var(--approved-muted);
  border-radius: 8px;
  text-align:center;
  font-size:12px;
  line-height:1.35;
  text-wrap:balance;
}
.product-thumbnail :deep(img) { display: block; width: 64px; height: 48px; object-fit: contain; }
</style>
