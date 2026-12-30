<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { twinInset, type TwinCount, type TwinFlows, type TwinFocus, type TwinLabel, type TwinSite } from './twins';

/** The 3D picture of a twin and nothing else. `inset`: what panels cover at the top, right, bottom and left, in pixels. */
const props = withDefaults(defineProps<{ site: TwinSite; labels?: readonly TwinLabel[]; flows?: TwinFlows; count?: TwinCount; focus?: TwinFocus; inset?: readonly number[]; night?: boolean; selected?: string }>(),
  { labels: () => [], flows: () => ({}), count: () => ({}), focus: '', inset: () => twinInset, night: false, selected: '' });
const emit = defineEmits<{ pick: [id: string]; shown: [places: Record<string, number>]; failed: [] }>();
const frame = ref<HTMLIFrameElement | null>(null), waiting = ref(true);
let ready = false;
function send() {
  if (!ready) return;
  const { site, labels, flows, count, focus, inset, night, selected } = props;
  frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify({ type: 'yhc-twin', site, labels, flows, count, focus, inset, night, selected })), location.origin);
}
function hear({ source, origin, data }: MessageEvent) {
  if (!frame.value || source !== frame.value.contentWindow || origin !== location.origin) return;
  if (data?.type === 'yhc-twin-ready') { ready = true; send(); }
  if (data?.type === 'yhc-twin-shown') { waiting.value = false; emit('shown', data.places); }
  if (data?.type === 'yhc-twin-pick' && typeof data.id === 'string') emit('pick', data.id);
  if (data?.type === 'yhc-twin-failed') { waiting.value = false; emit('failed'); }
}
watch(() => ({ ...props }), send, { deep: true });
watch(() => props.site, () => { waiting.value = true; });
onMounted(() => addEventListener('message', hear));
onBeforeUnmount(() => removeEventListener('message', hear));
</script>
<template>
  <div class="twin-picture" :data-waiting="waiting || undefined">
    <iframe ref="frame" src="/visual-v62/twin.html" title="孪生图" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer" />
    <p v-if="waiting" role="status">正在打开孪生图…</p>
  </div>
</template>
<style scoped>
.twin-picture { position: relative; width: 100%; height: 100%; min-height: 0; overflow: hidden; }
iframe { display: block; width: 100%; height: 100%; border: 0; color-scheme: normal; background: transparent; }
p { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: #566f86; pointer-events: none; }
</style>
