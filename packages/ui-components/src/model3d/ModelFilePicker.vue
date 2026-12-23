<script setup lang="ts">
/** Chooses a GLB, makes it small on this computer, and shows it before it is kept. */
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import type { Object3D } from 'three';
import { bytesText, sizeText } from './library';
import ModelViewer from './ModelViewer.vue';

export interface PickedModel { data: Uint8Array; thumb: Uint8Array; size: number[]; floor: number; name: string }
const props = defineProps<{ busy?: boolean }>();
const emit = defineEmits<{ picked: [value: PickedModel | null] }>();

const units = { m: ['米', 1], cm: ['厘米', .01], mm: ['毫米', .001] } as const;
const unit = ref<keyof typeof units>('m'), turnY = ref(0), turnX = ref(0);
const working = ref(false), error = ref(''), name = ref(''), before = ref(0), round = ref(0);
const result = shallowRef<PickedModel | null>(null);
let root: Object3D | null = null, ticket = 0;
const saved = computed(() => result.value ? Math.max(0, Math.round((1 - result.value.data.length / before.value) * 100)) : 0);
const tools = () => import('./packModel.js');

function report(reason: unknown) { error.value = reason instanceof Error && /[一-龥]/.test(reason.message) ? reason.message : '模型没有处理成功，请换一个文件重试。'; }
async function drop() { const old = root; root = null; if (old) (await import('./modelFile.js')).disposeModel(old); }
async function pack() {
  const own = ++ticket;
  working.value = true; error.value = ''; emit('picked', null);
  try {
    const [{ packModel }, { drawThumbnail }] = await Promise.all([tools(), import('./openStage')]);
    const packed = await packModel(root!, { scale: units[unit.value][1], turnY: turnY.value, turnX: turnX.value });
    const thumb = await drawThumbnail(packed.data);
    if (own !== ticket) return;
    result.value = { ...packed, thumb, name: name.value }; round.value++;
    emit('picked', result.value);
  } catch (reason) { if (own === ticket) { result.value = null; report(reason); } }
  finally { if (own === ticket) working.value = false; }
}
async function choose(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (!file) return;
  result.value = null; error.value = ''; working.value = true; emit('picked', null);
  try {
    const { MAX_SOURCE, openModel } = await tools();
    if (file.size > MAX_SOURCE) throw new Error('文件超过 100 MB，请先简化模型。');
    const opened = await openModel(await file.arrayBuffer());
    await drop();
    root = opened.root; unit.value = opened.unit; turnY.value = turnX.value = 0;
    name.value = file.name.replace(/\.[^.]*$/, '').slice(0, 60); before.value = file.size;
    await pack();
  } catch (reason) { report(reason); working.value = false; }
}
function turn(axis: 'x' | 'y') { const value = axis === 'x' ? turnX : turnY; value.value = (value.value + 1) % 4; void pack(); }
onBeforeUnmount(() => { ticket++; void drop(); });
</script>

<template>
  <section class="model-picker" :aria-busy="working">
    <label class="pick"><input type="file" accept=".glb,model/gltf-binary" :disabled="working || props.busy" data-model-file @change="choose"><span>{{ result ? '换一个文件' : '选择模型文件' }}</span></label>
    <p v-if="!result && !working && !error" class="hint">支持 GLB 格式。选好后先在这台电脑上缩小，核对样子和尺寸再保存。</p>
    <p v-if="working" role="status">正在缩小模型并生成预览图…</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template v-if="result">
      <p class="saving" data-model-saving>原来 {{ bytesText(before) }}，缩小后 <b>{{ bytesText(result.data.length) }}</b><template v-if="saved > 0">，省了 {{ saved }}%</template></p>
      <ModelViewer :load="async () => result!.data" :model-key="String(round)" height="260px" />
      <div class="adjust">
        <span>宽 × 高 × 深：<b>{{ sizeText(result.size) }}</b></span>
        <label>尺寸不对？文件的单位是 <select v-model="unit" :disabled="working" @change="pack"><option v-for="([label], key) in units" :key="key" :value="key">{{ label }}</option></select></label>
        <button type="button" :disabled="working" @click="turn('y')">左右转 90°</button>
        <button type="button" :disabled="working" @click="turn('x')">前后翻 90°</button>
      </div>
      <p class="hint">正面应朝向您，底部在下面。</p>
    </template>
  </section>
</template>

<style scoped>
.model-picker { display: grid; gap: .6rem; min-width: 0; }
.model-picker p { margin: 0; }
.pick { width: fit-content; cursor: pointer; }
.pick input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.pick span, .adjust button { display: inline-block; padding: .4rem .9rem; color: #17597d; background: #fff; border: 1px solid #7fa6b8; border-radius: 8px; font: inherit; cursor: pointer; }
.pick input:focus-visible + span { outline: 3px solid #195f87; outline-offset: 1px; }
.pick input:disabled + span { opacity: .55; cursor: not-allowed; }
.adjust { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; }
.adjust label { display: inline-flex; gap: .4rem; align-items: center; }
.adjust select { width: auto; }
.hint { color: #5b7180; font-size: .875rem; }
.error { color: #a4291f; }
</style>
