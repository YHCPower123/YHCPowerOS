<script setup lang="ts">
/** The 3D scenes, also used by the knowledge base. */
import { computed, ref } from 'vue';
import { scenePage, shownScenes, type Scene } from '../../../../../../packages/ui-components/src/model3d/scenes';
import { models3d } from '../../infrastructure/models3dBridge';
import SceneFrame from './SceneFrame.vue';
import ScenePicture from './ScenePicture.vue';

defineProps<{ accountEpoch?: number | undefined }>();
void models3d.start();
const scenes = computed(() => shownScenes(models3d.scenes.value)), opened = ref<Scene | null>(null);
</script>

<template>
  <section class="assets-page" :class="{ 'scene-open': opened }" data-scenes-3d>
    <template v-if="opened">
      <header><h1>{{ opened.name }}</h1><button type="button" @click="opened = null">返回场景列表</button></header>
      <SceneFrame :path="scenePage(opened.id)" :label="opened.name" :account-epoch="accountEpoch" />
    </template>
    <template v-else>
      <header><h1>3D场景</h1></header>
      <ul class="cards">
        <li v-for="scene in scenes" :key="scene.id"><button type="button" data-web-allow :data-scene="scene.id" @click="opened = scene"><ScenePicture :scene="scene.id" /><b>{{ scene.name }}</b></button></li>
      </ul>
    </template>
  </section>
</template>
<style scoped src="./assets.css"></style>
<style scoped>
.cards { grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); }
.cards :deep(img) { display: block; width: 100%; height: auto; aspect-ratio: 8 / 5; object-fit: cover; border-radius: 8px; }
.scene-open { display: flex; flex-direction: column; box-sizing: border-box; height: 100%; min-height: 34rem; }
.scene-open :deep(iframe) { flex: 1 1 auto; width: 100%; min-height: 0; border: 1px solid var(--approved-line); border-radius: 10px; }
</style>
