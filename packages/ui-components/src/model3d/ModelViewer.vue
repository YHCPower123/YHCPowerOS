<script setup lang="ts">
/** One product model: turn it with the mouse, look closer, look inside. */
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { ModelStage } from './openStage';

const props = withDefaults(defineProps<{
  /** Fetches the file; called again when `modelKey` changes. */
  load: () => Promise<ArrayBuffer | Uint8Array>; modelKey: string; label?: string;
  parts?: boolean; height?: string;
  /** The part that is marked when the model opens. */
  focus?: string | null;
}>(), { label: '产品 3D 模型', parts: false, height: '320px', focus: null });
const emit = defineEmits<{ failed: [] }>();

const canvas = ref<HTMLCanvasElement | null>(null), box = ref<HTMLElement | null>(null);
const state = ref<'loading' | 'ready' | 'error'>('loading'), part = ref<string | null>(null);
const found = shallowRef<{ id: string; label: string }[]>([]);
const hasLeads = ref(false), leads = ref(false);
const stage = shallowRef<ModelStage | null>(null);
let observer: ResizeObserver | null = null, ticket = 0;

async function show() {
  const own = ++ticket;
  state.value = 'loading'; part.value = null; leads.value = false;
  try {
    const [three, data] = await Promise.all([import('./openStage'), props.load()]);
    const root = await three.readLibraryModel(data);
    if (own !== ticket || !canvas.value || !box.value) return;
    if (!stage.value) {
      stage.value = three.openStage(canvas.value);
      observer = new ResizeObserver(() => stage.value?.resize(box.value!.clientWidth, box.value!.clientHeight));
      observer.observe(box.value);
    }
    stage.value.resize(box.value.clientWidth, box.value.clientHeight);
    const parts = new Map<string, string>();
    hasLeads.value = false;
    root.traverse((node: { userData: Record<string, unknown> }) => {
      const { id, label } = node.userData as { id?: string; label?: string };
      if (id === 'lead') hasLeads.value = true; else if (id) parts.set(id, label ?? id);
    });
    // Single wires are many and alike; the topology names them.
    found.value = [...parts].filter(([id]) => !/^W\d+$/.test(id)).map(([id, label]) => ({ id, label }));
    stage.value.show(root);
    if (props.focus && parts.has(props.focus)) { part.value = props.focus; stage.value.highlight(part.value); }
    state.value = 'ready';
  } catch {
    if (own === ticket) { state.value = 'error'; emit('failed'); }
  }
}
function choose(id: string | null) { part.value = part.value === id ? null : id; stage.value?.highlight(part.value); }
function toggleLeads() { leads.value = !leads.value; stage.value?.setLeads(leads.value); }
onMounted(show);
watch(() => props.modelKey, show);
onBeforeUnmount(() => { ticket++; observer?.disconnect(); stage.value?.dispose(); stage.value = null; });
</script>

<template>
  <section class="model-viewer" :data-state="state">
    <div ref="box" class="model-stage" :style="{ height }">
      <canvas ref="canvas" role="img" :aria-label="label + '，拖动旋转，滚轮缩放'" />
      <p v-if="state !== 'ready'" role="status">{{ state === 'loading' ? '正在打开 3D 模型…' : '3D 模型没有打开，请稍后重试。' }}</p>
    </div>
    <div v-if="state === 'ready'" class="model-tools">
      <button type="button" @click="stage?.turn(-45)">向左转</button><button type="button" @click="stage?.turn(45)">向右转</button>
      <button type="button" @click="stage?.zoom(.8)">放大</button><button type="button" @click="stage?.zoom(1.25)">缩小</button>
      <button type="button" @click="stage?.reset()">复位</button>
      <button v-if="hasLeads" type="button" :aria-pressed="leads" @click="toggleLeads">外接线缆</button>
    </div>
    <div v-if="parts && state === 'ready' && found.length" class="model-tools" aria-label="看其中一部分">
      <button v-for="item in found" :key="item.id" type="button" :aria-pressed="part === item.id" @click="choose(item.id)">{{ item.label }}</button>
    </div>
  </section>
</template>

<style scoped>
.model-viewer { display: grid; gap: .6rem; min-width: 0; }
.model-stage { position: relative; min-width: 0; overflow: hidden; background: #eef3f5; border-radius: 10px; }
.model-stage canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; }
.model-stage canvas:active { cursor: grabbing; }
.model-stage p { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: #50636f; background: #eef3f5; }
.model-tools { display: flex; flex-wrap: wrap; gap: .4rem; justify-content: center; }
.model-tools button { min-height: 2rem; padding: .25rem .75rem; color: #243247; font: inherit; font-size: .875rem; background: #fff; border: 1px solid #cbd8de; border-radius: 8px; cursor: pointer; }
.model-tools button:hover { border-color: #7fa6b8; }
.model-tools button:focus-visible { outline: 3px solid #195f87; outline-offset: 1px; }
.model-tools button[aria-pressed="true"] { color: #fff; background: #17597d; border-color: #17597d; }
</style>
