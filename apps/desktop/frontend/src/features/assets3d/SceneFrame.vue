<script setup lang="ts">
/** One 3D scene. Members also see the inside of the devices in it. */
import { inject, onBeforeUnmount, ref, watch } from 'vue';
import { answerInsides } from '../../../../../../packages/ui-components/src/model3d/insideAnswers';
import { membershipKey, needsMembership } from '../../application/membership';
import { models3d } from '../../infrastructure/models3dBridge';
import { contentArrivals } from '../../infrastructure/siteContent';

const props = defineProps<{ path: string; label: string; accountEpoch?: number | undefined }>();
const frame = ref<HTMLIFrameElement | null>(null), missing = ref(false), ready = ref(false);
const askMembership = inject(membershipKey, null);
let asked = 0;
async function open() {
  const ticket = ++asked;
  missing.value = ready.value = false;
  // The desktop answers with its own start page when a file is not on this computer.
  const page = await fetch(props.path).then(response => response.ok ? response.text() : '').catch(() => '');
  if (ticket !== asked) return;
  ready.value = page.includes('typical-scenes.js');
  missing.value = !ready.value;
}
watch(() => props.path, open, { immediate: true });
watch(contentArrivals, () => { if (missing.value) void open(); });
// Asked about once more after the membership was opened, never in a circle.
let sceneOpened = false;
watch(() => props.accountEpoch, () => { sceneOpened = false; });
const stop = answerInsides(() => frame.value, async product => {
  await models3d.start();
  const file = models3d.library.value.find(model => model.id === product)?.interior;
  if (!file) return null;
  try { return await models3d.interior(file); }
  catch (error) {
    if (!sceneOpened && needsMembership(error)) askMembership?.({ feature: '内部结构', done: () => {
      sceneOpened = true;
      frame.value?.contentWindow?.postMessage({ type: 'yhc-membership' }, location.origin);
    } });
    return null;
  }
});
onBeforeUnmount(() => { asked++; stop(); });
</script>
<template>
  <iframe v-if="ready" ref="frame" :key="path" :src="path" :title="label" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe>
  <div v-else class="scene-wait" role="status">
    <p>{{ missing ? '这个 3D 场景还没有下载到这台电脑，请联网后再试。' : '正在打开场景…' }}</p>
    <button v-if="missing" type="button" @click="open">重新打开</button>
  </div>
</template>
<style scoped>
.scene-wait { display: grid; place-content: center; justify-items: center; gap: .6rem; flex: 1 1 auto; min-height: 16rem; color: var(--approved-muted); background: var(--approved-paper); border-radius: 8px; }
.scene-wait p { margin: 0; }
.scene-wait button { padding: .4rem 1rem; font: inherit; color: #155b93; background: #fff; border: 1px solid var(--approved-line); border-radius: 8px; cursor: pointer; }
</style>
