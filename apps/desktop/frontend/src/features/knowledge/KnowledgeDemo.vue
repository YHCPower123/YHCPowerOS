<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { isWebEdition } from "../../application/webEdition";
import { knowledgeDemoPath } from "../../../../../../packages/domain/src/platformKnowledge";

const props = defineProps<{ path: string; clip?: string; caption: string; active: boolean;articleId?:string;articleVersion?:number;protectedMedia?:boolean;memberMedia?:boolean;accountEpoch?:number|undefined }>();
const emit = defineEmits<{ ratio: [value: number] }>();
const host = ref<HTMLElement>();
const frame = ref<HTMLIFrameElement>();
const height = ref(540);
// A browser signs its requests with the cookie of this site, which a page without an origin does not send. The demo is
// this site's own released file and its policy lets it load nothing else, so in the browser it keeps its origin.
const web = isWebEdition();
const source = computed(() => {
  const path = knowledgeDemoPath(props.path);
  const controlled=props.protectedMedia&&props.articleId&&Number.isSafeInteger(props.articleVersion)&&/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(props.articleId)
    ?`http://knowledge-basic.localhost/${props.memberMedia?(Number.isSafeInteger(props.accountEpoch)?`member/${props.accountEpoch}`:'invalid'):'reader'}/${props.articleId}/${props.articleVersion}/${path?.replace('/knowledge-v2/','')}`:undefined;
  return path && (!props.clip || /^[a-z][a-z0-9-]{0,31}$/.test(props.clip))
    ? (props.protectedMedia&&!web?controlled:path)?.concat(props.clip ? "?clip=" + props.clip : "") : undefined;
});
let observer: IntersectionObserver | undefined;
function resize(event: MessageEvent) {
  if (event.source !== frame.value?.contentWindow) return;
  if (event.data?.lessonSample && event.data.type === "clip-ready") notify();
  const measured = event.data?.kbStructureHost && event.data.type === "height"
    || event.data?.lessonSample && event.data.type === "clip-height";
  if (measured && Number.isFinite(event.data.height)) height.value = Math.round(Math.max(250, Math.min(1800, event.data.height)));
}
function notify() {
  frame.value?.contentWindow?.postMessage({ lessonSample: true, type: "visibility", value: !document.hidden }, "*");
}
onMounted(() => {
  window.addEventListener("message", resize);
  document.addEventListener("visibilitychange", notify);
  if (host.value && typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(([entry]) => {
      emit("ratio", entry?.isIntersecting ? entry.intersectionRatio : 0);
    }, { threshold: [0, 0.15, 0.35, 0.65] });
    observer.observe(host.value);
  } else emit("ratio", 1);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  emit("ratio", 0);
  window.removeEventListener("message", resize);
  document.removeEventListener("visibilitychange", notify);
});
</script>

<template>
  <figure v-if="source" ref="host" class="knowledge-demo" :style="{ height: height + 'px' }">
    <iframe v-if="active" ref="frame" :src="source" :title="caption" :sandbox="web ? 'allow-scripts allow-same-origin' : 'allow-scripts'" @load="notify" />
  </figure>
</template>

<style scoped>
.knowledge-demo { margin: 12px 0; width: 100%; min-height: 250px; }
iframe { display: block; width: 100%; height: 100%; border: 0; }
</style>
