<script setup lang="ts">
/** What is connected to what inside a device, or the cross-section of a cable. */
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { drawTopology, layoutDevice, layoutSection, LINE_KINDS, type Topology } from './topology';

const props = defineProps<{ topology?: string | undefined; section?: { cores: readonly number[]; armoured?: boolean } | undefined; label: string; pickable?: boolean }>();
const emit = defineEmits<{ pick: [part: string] }>();
const holder = ref<HTMLElement | null>(null), graph = shallowRef<Topology | null>(null), failed = ref(false);
const kinds = computed(() => [...new Set(graph.value?.lines.map(line => line[2]) ?? [])].map(kind => LINE_KINDS[kind]!));
async function show() {
  failed.value = false; graph.value = null;
  try {
    const title = `${props.label}的${props.section ? '剖面图' : '拓扑图'}`;
    if (props.section) { if (holder.value) drawTopology(holder.value, layoutSection(props.section), { title }); return; }
    const key = props.topology!, all = (await import('./topologies.json')).default as unknown as Record<string, Topology>, found = all[key];
    if (key !== props.topology || !holder.value) return;
    if (!found) throw new Error('NO_TOPOLOGY');
    graph.value = found;
    drawTopology(holder.value, layoutDevice(found), { title, ...(props.pickable && { pick: (part: string) => emit('pick', part) }) });
  } catch { failed.value = true; }
}
onMounted(show);
watch(() => [props.topology, props.section, props.pickable], show);
</script>

<template>
  <figure class="topology-figure">
    <div ref="holder" class="drawing" />
    <p v-if="failed" role="status">拓扑图没有打开，请稍后重试。</p>
    <ul v-if="kinds.length"><li v-for="[name, colour] in kinds" :key="name"><i :style="{ background: colour }" />{{ name }}</li></ul>
    <figcaption>{{ section ? `${section.cores.length} 芯，数字越大的芯画得越粗。颜色只作区分，不代表相序。` : pickable ? '点一个部件，看它在里面的位置。' : '原理示意，不作为接线依据。' }}</figcaption>
  </figure>
</template>

<style scoped>
.topology-figure { display: grid; gap: .6rem; justify-items: center; min-width: 0; margin: 0; padding: 1rem; background: #f7fafb; border-radius: 10px; }
.drawing { width: 100%; }
.drawing :deep(svg) { max-height: 38rem; margin: 0 auto; }
ul { display: flex; flex-wrap: wrap; gap: .3rem 1rem; margin: 0; padding: 0; color: #435b69; font-size: .8125rem; list-style: none; }
li { display: flex; gap: .35rem; align-items: center; }
i { width: 1.1rem; height: .2rem; border-radius: 2px; }
figcaption, p { margin: 0; color: #50636f; font-size: .8125rem; text-align: center; }
</style>
