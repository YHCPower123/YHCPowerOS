<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { billSendRequest } from '../application/billSend';
import { maskPicture, type MaskArea } from '../infrastructure/billPages';
import WorkspacePreviewDialog from './WorkspacePreviewDialog.vue';

const masks = ref<MaskArea[][]>([]);
const index = ref(0);
const drawing = ref<MaskArea>();
const sending = ref(false);
const failed = ref(false);
let from = { x: 0, y: 0 };
const pages = computed(() => billSendRequest.value?.pages ?? []);
const current = computed(() => pages.value[index.value]);
const pictures = computed(() => pages.value.filter(({ page }) => 'image' in page).length);

watch(billSendRequest, request => {
  masks.value = request?.pages.map(() => []) ?? [];
  index.value = 0;
  drawing.value = undefined;
  sending.value = failed.value = false;
}, { immediate: true });

function point(event: PointerEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const share = (value: number) => Math.min(1, Math.max(0, value));
  return { x: share((event.clientX - box.left) / box.width), y: share((event.clientY - box.top) / box.height) };
}
function start(event: PointerEvent) {
  if (event.button || sending.value) return;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  from = point(event);
  drawing.value = { ...from, width: 0, height: 0 };
}
function move(event: PointerEvent) {
  if (!drawing.value) return;
  const to = point(event);
  drawing.value = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
}
function finish() {
  const area = drawing.value;
  drawing.value = undefined;
  if (area && area.width > 0.005 && area.height > 0.003) masks.value[index.value]!.push(area);
}
function everywhere() {
  const own = masks.value[index.value]!;
  masks.value = pages.value.map(({ page }) => 'image' in page ? own.map(area => ({ ...area })) : []);
}
const style = (area: MaskArea) => ({ left: `${area.x * 100}%`, top: `${area.y * 100}%`, width: `${area.width * 100}%`, height: `${area.height * 100}%` });

function cancel() { if (!sending.value) billSendRequest.value?.answer(null); }
async function send() {
  const request = billSendRequest.value;
  if (!request || sending.value) return;
  sending.value = true;
  failed.value = false;
  try {
    const ready = [];
    for (const [i, { page }] of request.pages.entries()) ready.push('image' in page ? { image: await maskPicture(page.image, masks.value[i]!) } : page);
    if (billSendRequest.value === request) request.answer(ready);
  } catch {
    failed.value = true;
    sending.value = false;
  }
}
</script>

<template>
  <WorkspacePreviewDialog class="bill-send" :open="billSendRequest !== null" title="发送电费单给 AI 识别" @request-close="cancel">
    <div v-if="current" class="bill-send-body">
      <p>下面的内容会发给 AI 服务识别，按用量扣源力点。<template v-if="pictures">不想发送的户名、地址，可以在图片上按住鼠标拖动来遮住。</template><template v-if="pictures < pages.length">文字里的户名、地址已自动隐去。</template></p>
      <div v-if="pages.length > 1" class="bill-send-pages">
        <button type="button" :disabled="index === 0" @click="index--">上一页</button>
        <span>{{ index + 1 }} / {{ pages.length }}　{{ current.label }}</span>
        <button type="button" :disabled="index === pages.length - 1" @click="index++">下一页</button>
      </div>
      <div class="bill-send-sheet">
        <pre v-if="'text' in current.page">{{ current.page.text }}</pre>
        <div v-else class="bill-send-picture" data-bill-picture @pointerdown.prevent="start" @pointermove="move" @pointerup="finish" @pointercancel="drawing = undefined">
          <img :src="current.page.image" :alt="current.label" draggable="false" />
          <i v-for="(area, i) in masks[index]" :key="i" :style="style(area)" />
          <i v-if="drawing" :style="style(drawing)" />
        </div>
      </div>
      <p v-if="failed" role="alert">图片没有处理好，还没有发送，请重试。</p>
      <div class="bill-send-actions">
        <button v-if="'image' in current.page" type="button" :disabled="sending || !masks[index]?.length" @click="masks[index]!.pop()">撤销遮挡</button>
        <button v-if="'image' in current.page && pictures > 1" type="button" :disabled="sending || !masks[index]?.length" @click="everywhere">其他页遮同样位置</button>
        <span />
        <button type="button" :disabled="sending" @click="cancel">不发送</button>
        <button type="button" class="send" data-bill-send :disabled="sending" @click="send">{{ sending ? '正在处理…' : '发送并识别' }}</button>
      </div>
    </div>
  </WorkspacePreviewDialog>
</template>

<style scoped>
dialog.bill-send { width: min(94vw, 60rem); }
.bill-send-body { display: grid; gap: .75rem; padding-top: .75rem; }
p { margin: 0; line-height: 1.6; }
.bill-send-pages, .bill-send-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .6rem; }
.bill-send-pages span { min-width: 0; overflow-wrap: anywhere; }
.bill-send-actions span { flex: 1; }
.bill-send-sheet { max-height: 56vh; overflow: auto; border: 1px solid var(--approved-line, #dce6ee); border-radius: .6rem; background: #f6f9fc; }
.bill-send-picture { position: relative; cursor: crosshair; touch-action: none; user-select: none; }
.bill-send-picture img { display: block; width: 100%; }
.bill-send-picture i { position: absolute; background: #000; pointer-events: none; }
pre { margin: 0; padding: .9rem; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
button { min-height: 2.5rem; padding: 0 1rem; font: inherit; color: var(--yhc-blue-action, #155b93); background: #fff; border: 1px solid var(--approved-line, #cadce8); border-radius: .6rem; cursor: pointer; }
button:disabled { opacity: .5; cursor: default; }
.send { color: #fff; background: var(--yhc-blue-action, #155b93); border-color: transparent; }
[role="alert"] { color: #963422; }
</style>
