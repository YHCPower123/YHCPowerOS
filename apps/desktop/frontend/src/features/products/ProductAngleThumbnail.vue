<script setup lang="ts">
import { computed } from "vue";
import type { ProductRecord } from "../../application/productCatalog";
import { models3d } from "../../infrastructure/models3dBridge";
import ModelPicture from "./ModelPicture.vue";
const props = defineProps<{product: ProductRecord}>();
const shared = computed(() => models3d.find(props.product));
</script>
<template>
  <span class="product-thumbnail">
    <ModelPicture v-if="shared" :model="shared" />
    <span v-else-if="models3d.ready.value">暂无 3D 模型</span>
  </span>
</template>
<style scoped>
.product-thumbnail {
  display: grid;
  place-items: center;
  flex: 0 0 64px;
  min-height: 48px;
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
