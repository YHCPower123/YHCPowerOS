<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { parseProductGallery, type ProductImage, type ProductImageSource } from "./productGallery";

const props = defineProps<{
  productId: string;
  configurationVersion: string;
  productName: string;
  source?: ProductImageSource | undefined;
}>();

const images = ref<readonly ProductImage[]>([]);
const selected = ref(0);
const url = ref("");
const state = ref<"empty" | "loading" | "ready" | "error">("empty");
const active = computed(() => images.value[selected.value]);
const labels = {angle: "角度图", "three-view": "三视图", detail: "细节图"};
let generation = 0;

function clearImage() {
  if (url.value) URL.revokeObjectURL(url.value);
  url.value = "";
}

async function selectImage(index: number) {
  const item = images.value[index];
  const source = props.source;
  if (!item || !source) return;
  const ticket = ++generation;
  selected.value = index;
  clearImage();
  state.value = "loading";
  try {
    const blob = await source.read(item);
    if (ticket !== generation) return;
    url.value = URL.createObjectURL(blob);
    state.value = "ready";
  } catch {
    if (ticket === generation) state.value = "error";
  }
}

async function openGallery() {
  const ticket = ++generation;
  const {productId, configurationVersion, source} = props;
  clearImage();
  images.value = [];
  selected.value = 0;
  state.value = source ? "loading" : "empty";
  if (!source) return;
  try {
    const raw = await source.manifest(productId);
    if (ticket !== generation) return;
    images.value = parseProductGallery(raw, productId, configurationVersion);
    if (images.value.length) await selectImage(0);
    else state.value = "empty";
  } catch {
    if (ticket === generation) state.value = "error";
  }
}

watch(() => [props.productId, props.configurationVersion, props.source], openGallery, {immediate: true});
onBeforeUnmount(() => { generation++; clearImage(); });
</script>

<template>
  <section class="product-image-gallery" aria-label="产品图片">
    <header>
      <h3>产品图片</h3>
      <span v-if="images.length" class="product-image-kind">中性示意图</span>
    </header>
    <figure v-if="url && active" class="product-image-stage">
      <img :src="url" :alt="productName + ' · ' + labels[active.kind]" />
    </figure>
    <p v-else-if="state === 'loading'" class="product-image-empty" role="status">正在读取图片…</p>
    <p v-else-if="state === 'error'" class="product-image-empty" role="status">
      暂无法读取图片
      <button type="button" @click="images.length ? selectImage(selected) : openGallery()">重试</button>
    </p>
    <p v-else class="product-image-empty">暂无已发布图片</p>
    <div v-if="images.length" class="product-image-controls">
      <div class="product-image-views" role="group" aria-label="图片视角">
        <button v-for="(item, index) in images" :key="item.sha256" type="button"
          :data-product-image-view="item.kind" :aria-pressed="index === selected" @click="selectImage(index)">
          {{ labels[item.kind] }}{{ item.kind === 'detail' ? ' ' + (index - images.findIndex(i => i.kind === 'detail') + 1) : '' }}
        </button>
      </div>
      <a v-if="url && active" :href="url" :download="`${productId}-${active.kind}.png`">下载 PNG</a>
    </div>
  </section>
</template>

<style scoped>
.product-image-gallery { padding-block-end: 1rem; }
.product-image-gallery header, .product-image-controls, .product-image-views {
  display: flex;
  align-items: center;
  gap: .65rem;
  flex-wrap: wrap;
}
.product-image-gallery header, .product-image-controls { justify-content: space-between; }
.product-image-gallery h3 { margin: 0 0 .55rem; font-size: var(--desktop-font-section, 1rem); }
.product-image-kind, .product-image-empty { color: var(--yhc-text-muted, var(--approved-muted)); }
.product-image-stage, .product-image-empty {
  margin: 0;
  border: 1px solid var(--yhc-line, var(--approved-line, #dce6ee));
  border-radius: var(--yhc-radius-card, .75rem);
  background-color: var(--yhc-paper, #f4f8fb);
}
.product-image-stage {
  display: grid;
  place-items: center;
  height: clamp(12rem, 38vh, 23rem);
  padding: .75rem;
  background-image: conic-gradient(#eaf1f7 25%, transparent 0 50%, #eaf1f7 0 75%, transparent 0);
  background-size: 1.25rem 1.25rem;
}
.product-image-stage img { width: 100%; height: 100%; min-height: 0; object-fit: contain; }
.product-image-empty { min-height: 5rem; display: grid; place-content: center; gap: .5rem; padding: .7rem; text-align: center; }
.product-image-controls { margin-top: .6rem; }
.product-image-gallery button, .product-image-gallery a {
  display: inline-flex;
  align-items: center;
  min-height: 2.75rem;
  padding: .35rem .75rem;
  border: 1px solid var(--yhc-control-line, var(--approved-line, #dce6ee));
  border-radius: var(--yhc-radius-control, .55rem);
  background: var(--yhc-surface, #fff);
  color: var(--yhc-blue-action, #155b93);
  font: inherit;
  cursor: pointer;
}
.product-image-gallery button[aria-pressed=true] {
  background: var(--yhc-blue-action, #155b93);
  color: var(--yhc-on-primary, #fff);
}
.product-image-gallery :is(button, a):focus-visible {
  outline: 2px solid var(--yhc-focus-color, #278acb);
  outline-offset: 2px;
}
</style>
