<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, ref, shallowRef, useId, watch } from "vue";
import type { RooftopDesign, RooftopProduct, RooftopView } from "../../../../../../packages/ui-components/src/rooftop/design";
import RooftopPreviewImage from "../../../../../../packages/ui-components/src/rooftop/RooftopPreviewImage.vue";
import { readProjectVisual, readSiteDesign, readSiteRenderImages, visualScope, type SiteDesign, type SiteRenderImage } from "../../infrastructure/projectVisuals";
import { isWebEdition } from "../../application/webEdition";
import { siteSampleAssets } from "./siteSamples";
import WorkspacePanel from "./WorkspacePanel.vue";

const RooftopVisualEntry = defineAsyncComponent(() => import("../tools/RooftopVisualEntry.vue"));
const RooftopSceneView = defineAsyncComponent(() => import("../../../../../../packages/ui-components/src/rooftop/RooftopSceneView.vue"));
const props = defineProps<{ projectId: string; projectName: string; accountId?: string | null | undefined;
  /** Names of the province, city and county of the project. */
  region?: readonly string[] | undefined;
  opening?: boolean; bundledSample?: boolean | undefined;
  accountEpoch?: number | undefined; referenceImage?: File | undefined; openRequest?: number | undefined;
  readProducts?: (() => Promise<{ products: RooftopProduct[]; selectedKey: string }>) | undefined }>();
const emit = defineEmits<{ updated: [SiteDesign]; closed: [] }>();
const titleId = useId();
const scope = visualScope(props.accountId, props.projectId);
const design = shallowRef<RooftopDesign>();
const site = shallowRef<SiteDesign>();
const renderImages = shallowRef<SiteRenderImage[]>();
const imageUrl = ref("");
const previewView = ref<RooftopView>();
const editing = ref(Boolean(props.openRequest));
const preview = ref<HTMLDialogElement>();
const loading = ref(true);
const readError = ref(false);
const threeUnavailable = ref(false);
type GalleryImage = { title: string; url: string; modelUrl?: string };
const gallery = shallowRef<GalleryImage[]>([]);
const activeImage = ref<GalleryImage>();
const galleryDialog = ref<HTMLDialogElement>();
const productSelection = shallowRef<{ products: RooftopProduct[]; selectedKey: string }>();
let previousFocus: HTMLElement | undefined;
let galleryRead = 0;
const views = [{ id: "plan", name: "效果图" }, { id: "three", name: "3D图" }] as const;
const bundledAssets = import.meta.glob<string>("../../assets/bundled-project-visuals/*/*.{jpg,jpeg,png,webp,svg,glb}", { eager: true, query: "?url", import: "default" });
const sampleDirectory = `../../assets/bundled-project-visuals/${props.projectId}/`;
// A website built from the public source keeps these pictures beside its own brand files.
const sampleAssets = Object.keys(bundledAssets).length || !isWebEdition() ? bundledAssets : siteSampleAssets(props.projectId, sampleDirectory);
const sampleGallery: GalleryImage[] = [];
if (props.bundledSample) {
  const cover = sampleAssets[sampleDirectory + "last-view.png"];
  const modelUrl = sampleAssets[sampleDirectory + "model.glb"];
  if (cover) sampleGallery.push(modelUrl ? { title: "3D 模型", url: cover, modelUrl } : { title: "最后视角", url: cover });
  for (const path of Object.keys(sampleAssets).filter(path => path.startsWith(sampleDirectory + "render-")).sort()) {
    sampleGallery.push({ title: "透视图 · AI 效果图", url: sampleAssets[path]! });
  }
  for (const [filename, title] of [["topology.svg", "拓扑图"], ["wiring.svg", "接线图"]] as const) {
    const url = sampleAssets[sampleDirectory + filename];
    if (url) sampleGallery.push({ title, url });
  }
}
const shownGallery = computed(() => gallery.value.length && sampleGallery.length
  ? [...sampleGallery.map(item => ({ ...item, title: `样本 · ${item.title}` })), ...gallery.value]
  : [...sampleGallery, ...gallery.value]);

onMounted(async () => {
  if (props.opening) return;
  const readGallery = refreshGallery();
  try {
    site.value = await readSiteDesign(scope);
    if (!site.value) design.value = await readProjectVisual(props.projectId);
  }
  catch { readError.value = true; }
  finally { await readGallery; loading.value = false; }
});
watch(() => props.openRequest, request => { if (request) edit(); });
watch(editing, async (open, _, clean) => {
  if (!open) return;
  let current = true;
  clean(() => { current = false; });
  try {
    const selection = await props.readProducts?.();
    if (current) productSelection.value = selection;
  } catch { if (current) productSelection.value = undefined; }
}, { immediate: true });
watch([site, renderImages], ([saved, current], _, cleanup) => {
  const outputs = saved?.outputs;
  const urls: { title: string; url: string }[] = [];
  function add(title: string, file: Blob | null) {
    if (file?.size) urls.push({ title, url: URL.createObjectURL(file) });
  }
  const images = current ?? outputs?.images ?? [];
  const savedView = images.find(view => view.label.endsWith(" · 已保存视图"));
  add("最后视角", outputs?.png?.size ? outputs.png : savedView?.image ?? null);
  for (const result of images.filter(view => !view.label.endsWith(" · 已保存视图"))) {
    add(result.label, result.image);
  }
  if (outputs?.topology) add("拓扑图", new Blob([outputs.topology], { type: "image/svg+xml" }));
  if (outputs?.wiring) add("接线图", new Blob([outputs.wiring], { type: "image/svg+xml" }));
  gallery.value = urls;
  cleanup(() => urls.forEach(item => URL.revokeObjectURL(item.url)));
});
watch(design, (value, _, cleanup) => {
  if (!value) return;
  const url = URL.createObjectURL(value.source.image);
  imageUrl.value = url;
  cleanup(() => URL.revokeObjectURL(url));
});

function saved(value: SiteDesign) {
  site.value = value;
  readError.value = false;
  emit("updated", value);
}

async function refreshGallery() {
  const read = ++galleryRead;
  try {
    const images = await readSiteRenderImages(scope);
    if (read === galleryRead) renderImages.value = images;
  } catch {
    if (read === galleryRead) readError.value = true;
  }
}

async function openPreview(view: RooftopView, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) previousFocus = event.currentTarget;
  threeUnavailable.value = false;
  previewView.value = view;
  await nextTick();
  if (typeof preview.value?.showModal === "function") preview.value.showModal();
  else preview.value?.setAttribute("open", "");
}

function closePreview() {
  preview.value?.close?.();
  previewView.value = undefined;
  previousFocus?.focus();
}

function edit() {
  closePreview();
  if (galleryDialog.value?.open) galleryDialog.value.close();
  editing.value = true;
}

function closeEditor() {
  editing.value = false;
  void refreshGallery();
  emit("closed");
}

async function showImage(item: GalleryImage) {
  activeImage.value = item;
  await nextTick();
  galleryDialog.value?.showModal();
}
</script>

<template>
  <WorkspacePanel class="project-rooftop-visual" title="AI效果图" :busy="loading">
    <template #views>
      <div v-if="loading" class="rooftop-thumbnails" data-gallery-placeholder aria-hidden="true">
        <div v-for="tile in 3" :key="tile" class="thumbnail-placeholder" />
      </div>
      <div v-else-if="shownGallery.length" class="rooftop-thumbnails" role="group" aria-label="设计成果">
        <button v-for="item in shownGallery" :key="item.url" type="button" aria-haspopup="dialog" @click="showImage(item)">
          <img :src="item.url" alt="" /><span>{{ item.title }}</span>
        </button>
      </div>
      <div v-else-if="design && !site" class="rooftop-thumbnails" role="group" aria-label="设计成果">
        <button v-for="item in views" :key="item.id" type="button" :data-rooftop-preview="item.id"
          aria-haspopup="dialog" @click="openPreview(item.id, $event)">
          <RooftopPreviewImage :design="design" :image-url="imageUrl" :view="item.id" />
          <span>{{ item.name }}</span>
        </button>
      </div>
      <p v-else-if="readError" role="status">暂时无法读取本机效果图。</p>
    </template>
    <template #settings>
      <button type="button" data-rooftop-project-entry aria-haspopup="dialog" :disabled="loading" @click="edit">场地设计</button>
    </template>
  </WorkspacePanel>
  <dialog v-if="design && previewView" ref="preview" class="rooftop-preview" :aria-labelledby="titleId" @cancel.prevent="closePreview">
    <header>
      <h2 :id="titleId">{{ previewView === 'plan' ? '效果图' : '3D图' }}</h2>
      <div class="rooftop-dialog-actions">
        <button type="button" data-rooftop-edit @click="edit">进入场地设计</button>
        <button type="button" autofocus @click="closePreview">关闭</button>
      </div>
    </header>
    <RooftopSceneView v-if="previewView === 'three' && !threeUnavailable" :scene="design.scene" selected=""
      @fallback="threeUnavailable = true" />
    <RooftopPreviewImage v-else class="rooftop-preview-image" :design="design" :image-url="imageUrl" :view="previewView" />
    <footer>
      <p>{{ design.scene.modules.length }} 块 · {{ design.scene.installedKwp.toFixed(2) }} kWp</p>
    </footer>
  </dialog>
  <dialog ref="galleryDialog" class="rooftop-preview" aria-label="设计成果">
    <header>
      <h2>{{ activeImage?.title }}</h2>
      <div class="rooftop-dialog-actions">
        <a v-if="activeImage?.modelUrl" :href="activeImage.modelUrl" :download="`${projectName}.glb`">下载 3D GLB</a>
        <button type="button" data-rooftop-edit @click="edit">进入场地设计</button>
        <button type="button" autofocus @click="galleryDialog?.close()">关闭</button>
      </div>
    </header>
    <img v-if="activeImage" :src="activeImage.url" :alt="activeImage.title" class="site-gallery-image"/>
  </dialog>
  <RooftopVisualEntry v-if="editing" :project-id="projectId" :region="region" :project-name="projectName" :account-id="accountId"
    :account-epoch="accountEpoch" :legacy-image="site ? undefined : design?.source.image" :reference-image="referenceImage"
    :products="productSelection?.products" :selected-product-key="productSelection?.selectedKey"
    @saved="saved" @back="closeEditor" />
</template>

<style scoped>
:global(.project-rooftop-visual.workspace-panel .panel-header) {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: clamp(.5rem, 1.5vw, 1rem);
}
:global(.project-rooftop-visual.workspace-panel .panel-heading) { min-width: 0; }
:global(.project-rooftop-visual.workspace-panel .panel-views) { display: block; min-width: 0; background: none; }
:global(.project-rooftop-visual.workspace-panel .panel-views) { min-block-size: calc(clamp(4rem, 7.333vw, 6.667rem) * .625 + 6px + 1rem); }
[data-rooftop-project-entry] { white-space: nowrap; }
[data-rooftop-project-entry]:disabled { opacity: .55; cursor: wait; }
.rooftop-thumbnails { display: flex; gap: .55rem; box-sizing: border-box; width: 100%; overflow-x: auto; padding: 3px; }
.rooftop-thumbnails button, .thumbnail-placeholder {
  position: relative; flex: 0 0 clamp(4rem, 7.333vw, 6.667rem); aspect-ratio: 16 / 10; overflow: hidden;
  padding: 0; border: 1px solid var(--yhc-line, #dce6ee); border-radius: .55rem;
  background: #e8f0f4;
}
[data-gallery-placeholder] { overflow: hidden; }
.rooftop-thumbnails button { color: #fff; font: inherit; cursor: pointer; }
.rooftop-thumbnails button:hover { border-color: var(--yhc-blue-action, #176197); }
.rooftop-thumbnails svg, .rooftop-thumbnails img { display: block; width: 100%; height: 100%; object-fit: contain; }
.rooftop-thumbnails span {
  position: absolute; inset: auto 0 0; padding: .85rem .35rem .28rem; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; font-size: .8em;
  background: linear-gradient(transparent, rgb(13 35 53 / 92%));
}
.site-gallery-image { display: block; width: 100%; height: auto; max-height: 75vh; object-fit: contain; }
.rooftop-preview {
  width: min(92vw, 960px); max-height: 90vh; overflow: auto;
  padding: 1.1rem; border: 1px solid var(--yhc-line, #dce6ee); border-radius: .9rem;
  background: var(--yhc-surface, #fff); color: var(--yhc-text, #17394f);
}
.rooftop-preview::backdrop { background: #16364d80; }
.rooftop-preview header, .rooftop-preview footer { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
.rooftop-preview header { margin-bottom: .85rem; }
.rooftop-preview footer { margin-top: .85rem; }
.rooftop-preview h2, .rooftop-preview p { margin: 0; }
.rooftop-preview button {
  font: inherit; color: var(--yhc-blue-action, #176197); padding: .48rem .7rem;
  border: 1px solid var(--yhc-line, #dce6ee); border-radius: .5rem; background: var(--yhc-surface, white); cursor: pointer;
}
.rooftop-dialog-actions { display: flex; align-items: center; flex: none; gap: .5rem; }
.rooftop-dialog-actions [data-rooftop-edit] { background: var(--yhc-blue-action, #176197); color: var(--yhc-on-primary, #fff); }
.rooftop-preview-image { height: min(55vh, 36rem); border-radius: .55rem; }
</style>
