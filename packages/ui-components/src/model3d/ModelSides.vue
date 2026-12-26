<script setup lang="ts">
/** A model from every side: outside, inside, and what is connected to what. */
import { computed, ref, watch } from 'vue';
import ModelViewer from './ModelViewer.vue';
import TopologyDrawing from './TopologyDrawing.vue';

type Side = 'outside' | 'inside' | 'topology';
const props = withDefaults(defineProps<{
  modelKey: string; label?: string; load: () => Promise<ArrayBuffer | Uint8Array>;
  interior?: string | undefined; loadInterior?: (file: string) => Promise<ArrayBuffer | Uint8Array>;
  topology?: string | undefined; section?: { cores: readonly number[]; armoured?: boolean } | undefined;
  /** What to tell when the inside does not open; empty when the page itself answers. */
  problem?: (error: unknown) => string;
}>(), { label: '产品 3D 模型', problem: () => '内部结构没有打开。只有示例数据的网站没有内部结构，填写授权码后会收到。' });
const emit = defineEmits<{ failed: [] }>();
const side = ref<Side>('outside'), focus = ref<string | null>(null), message = ref('');
watch(() => props.modelKey, () => { asked++; side.value = 'outside'; focus.value = null; message.value = ''; });
const hasInside = computed(() => !!props.interior && !!props.loadInterior);
const sides = computed(() => [['outside', '外观'], ...(hasInside.value ? [['inside', '内部结构']] : []),
  ...(props.topology || props.section ? [['topology', props.section ? '剖面图' : '拓扑图']] : [])] as [Side, string][]);
const key = computed(() => side.value === 'inside' ? `inside-${props.interior}` : props.modelKey);
let inside: { file: string; data: ArrayBuffer | Uint8Array } | null = null, asked = 0;
/** The inside may be refused, so what is shown stays until it has arrived. */
async function choose(next: Side, part: string | null = null) {
  const file = props.interior, ticket = ++asked;
  message.value = '';
  if (next === 'inside' && file && inside?.file !== file) {
    try {
      const data = await props.loadInterior!(file);
      if (ticket !== asked || file !== props.interior) return;
      inside = { file, data };
    } catch (error) {
      if (ticket === asked) message.value = props.problem(error);
      return;
    }
  }
  focus.value = part; side.value = next;
}
const open = async () => side.value === 'inside' ? inside!.data : props.load();
function failed() { if (side.value === 'outside') emit('failed'); else { message.value = props.problem(null); side.value = 'outside'; } }
defineExpose({ choose });
</script>

<template>
  <section class="model-sides">
    <div v-if="sides.length > 1" class="sides" role="group" aria-label="看外观、内部或拓扑图">
      <button v-for="[id, name] in sides" :key="id" type="button" :aria-pressed="side === id" :data-side="id" @click="choose(id)">{{ name }}</button>
    </div>
    <TopologyDrawing v-if="side === 'topology'" :topology="topology" :section="section" :label="label" :pickable="hasInside" @pick="part => choose('inside', part)" />
    <ModelViewer v-else :load="open" :model-key="key" :label="label" :parts="side === 'inside'" :focus="focus" @failed="failed" />
    <p v-if="message" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.model-sides { display: grid; gap: .6rem; min-width: 0; }
.model-sides p { margin: 0; text-align: center; }
.sides { display: flex; flex-wrap: wrap; gap: .4rem; justify-content: center; }
.sides button { min-height: 2.25rem; padding: .3rem 1rem; color: #17597d; font: inherit; background: #fff; border: 1px solid #bfd0da; border-radius: 8px; cursor: pointer; }
.sides button:hover { border-color: #7fa6b8; }
.sides button:focus-visible { outline: 3px solid #195f87; outline-offset: 1px; }
.sides button[aria-pressed=true] { color: #fff; background: #155b93; border-color: #155b93; }
</style>
