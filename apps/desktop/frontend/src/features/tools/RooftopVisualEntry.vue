<script setup lang="ts">
import { isWebEdition } from '../../application/webEdition';
import { inject, nextTick, onBeforeUnmount, onMounted, ref, useId } from "vue";
import { below, country, loadRegions } from "../../../../../../packages/ui-components/src/map/regions";
import { readSiteDesignVersioned,saveSiteDesignIfCurrent, visualScope, type SiteDesign, type SiteEditor } from "../../infrastructure/projectVisuals";
import {createSiteExitSave,acquireSiteExitLease,type ExitSaveSession} from '../../infrastructure/siteExitSave';
import {hasVisualExitHost,registerVisualExitGuard} from '../../infrastructure/visualExitGuards';
import {isNativeDesktop} from '../../infrastructure/desktopBridge';
import { createSiteVisualAiTransport, type SiteVisualAiConsent, type SiteVisualFraming, type SiteVisualSceneDevice, type SiteVisualViewContext } from "../../infrastructure/siteVisualAi";
import type { RooftopProduct } from "../../../../../../packages/ui-components/src/rooftop/design";

import {models3d} from '../../infrastructure/models3dBridge';
import type {ProductModel} from '../../application/models3d';
import {placementProblem,productPlacement,visualCatalog} from '../../application/productPlacement';
import type {ProductRecord} from '../../application/productCatalog';
import ProductLibraryPage from '../products/ProductLibraryPage.vue';
const catalog=inject(visualCatalog,undefined);
const picker=ref<HTMLDialogElement>();
const browsing=ref(false);
const picking=ref(false);
const category=ref<'PV_MODULE'|'PV_INVERTER'|'STORAGE'|'DIESEL'|'CHARGING'|'WIND'>('PV_MODULE');
async function openCatalog(){
  if(!catalog?.value || !ready.value || recoveryRequired.value || !idle())return;
  picking.value=false;
  browsing.value=true;
  await nextTick();
  picker.value?.showModal();
}
async function chooseModel(record:ProductRecord) {
  if(!editor || !active || !ready.value || recoveryRequired.value || !idle() ||
     !browsing.value || record.draft.category!==category.value) return;
  const placement=productPlacement(record,models3d.find(record)),name=record.draft.model||record.draft.name;
  if(!placement){message.value=placementProblem;picker.value?.close();return;}
  try {
    if(placement.kind==='pv'){
      await editor.setModuleProduct!({widthMm:placement.sizeMm[0],lengthMm:placement.sizeMm[2],
        watts:Number((record.draft.parameters as {ratedPowerWp?:unknown}).ratedPowerWp),visual:placement});
      productKey.value='';message.value='已换成 '+name+'。';
    }else{
      editor.placeProduct!(placement);
      message.value=name+'：请在画面里点一下要放的位置，按 Esc 取消。';
    }
  } catch { message.value='没有放进去。请先完成正在画的内容，再选一次。'; }
  picker.value?.close();
}
const webEdition = isWebEdition();
const props = defineProps<{
  projectName?: string | undefined;
  projectId?: string | undefined;
  /** Names of the province, city and county of the project. */
  region?: readonly string[] | undefined;
  inDialog?: boolean;
  accountId?: string | null | undefined;
  accountEpoch?: number | undefined;
  legacyImage?: Blob | undefined;
  referenceImage?: File | undefined;
  products?: readonly RooftopProduct[] | undefined;
  selectedProductKey?: string | undefined;
}>();
const emit = defineEmits<{ back: []; saved: [SiteDesign]; createProject: [SiteDesign] }>();
const title = useId();
const surface = ref<HTMLElement>();
const frame = ref<HTMLIFrameElement>();
const ready = ref(false);
const saving = ref(false);
const creating = ref(false);
const message = ref("");
const productKey = ref("");
const recoveryRequired=ref(false);
const exitBlocked=ref(false);
const scope = visualScope(props.accountId, props.projectId);
let active = true;
let editor: SiteEditor | undefined;
let returnFocus: HTMLElement | null = null;
let exitSave:ExitSaveSession|undefined,stopChange:(()=>void)|undefined,stopClose:(()=>void)|undefined;
let exitClosing=false;
let releaseEdit:(()=>void)|undefined,leavingPending=false;
let lastSavedDesign:SiteDesign|undefined;
const stopExitGuard=registerVisualExitGuard(prepareLeave);
const frameWindow = () => frame.value?.contentWindow as (Window & {
  Event: typeof Event;
  yhcV62Editor?: SiteEditor;
  yhcSiteVisionProvider?: unknown;
  yhcSiteRenderProvider?: unknown;
  yhcModels3d?: { hour: number; find(productId: string): { key: string } | null; load(key: string): Promise<ArrayBuffer> };
}) | null | undefined;

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取所选图片。"));
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("无法读取所选图片。"));
    reader.readAsDataURL(blob);
  });
}

async function connectAi(host: NonNullable<ReturnType<typeof frameWindow>>, bridge: SiteEditor) {
  const accountEpoch = props.accountEpoch;
  const current = () => active && frameWindow() === host && host.yhcV62Editor === bridge
    && props.accountEpoch === accountEpoch;
  const transport = accountEpoch === undefined ? undefined : createSiteVisualAiTransport(accountEpoch);
  const status = await transport?.status().catch(() => {
    if (current()) message.value = "现在连不上 AI，暂时不能出效果图，场地可以照常画。";
    return undefined;
  });
  if (!current()) return;
  if (transport && status?.recognizeDestination) host.yhcSiteVisionProvider = {
    destination: status.recognizeDestination,
    ...(status.billing && {billing: {ruleRevision: status.billing.ruleRevision, points: status.billing.recognizeMaxPoints}}),
    async recognize(request: { images: { view: string; file: File }[]; billing?: SiteVisualAiConsent }) {
      const selected = request.images.find(item => item.view === "top");
      if (!selected) throw new Error("请选择顶视平面参考图。");
      const result = await transport.recognize({ view: "top", image: await dataUrl(selected.file),
        ...(request.billing && {billing: request.billing}) });
      if (active && frameWindow() === host && result.deductedPoints !== undefined) {
        message.value = `AI 底图识别扣除 ${result.deductedPoints} 源力点。`;
      }
      if (result.status !== "candidate") throw new Error(result.unknowns?.join("、") || "当前图片没有可靠轮廓。");
      return result.sceneVision;
    },
  };
  const geometryReferences = status?.renderGeometryReferences === true;
  const sceneFacts = geometryReferences && status?.renderSceneFacts === true;
  host.yhcSiteRenderProvider = transport && status?.renderDestination ? {
    destination: status.renderDestination,
    confirm: () => true,
    sceneDevices: status.renderSceneDevices === true,
    viewContext: status.renderViewContext === true,
    geometryReferences,
    sceneFacts,
    ...(status.billing && {billing: {ruleRevision: status.billing.ruleRevision, points: status.billing.renderMaxPoints}}),
    async render(request: { image: Blob; billing?: SiteVisualAiConsent; sceneDevices?: SiteVisualSceneDevice[];
      viewContext?: SiteVisualViewContext; framing?: SiteVisualFraming<Blob> },
      onSubmitted?: () => void) {
      if (!current()) throw new Error("已切换设计。");
      const references = geometryReferences ? request.framing : undefined;
      const [image, standardView, regions, photo] = await Promise.all([
        dataUrl(request.image),
        references && dataUrl(references.standardView),
        references && dataUrl(references.regions),
        references?.photo && dataUrl(references.photo),
      ]);
      if (!current()) throw new Error("已切换设计。");
      const modelFacts = sceneFacts ? references?.sceneFacts : undefined;
      const framing = standardView && regions ? { standardView, regions, ...(photo && {photo}),
        ...(modelFacts && {sceneFacts: modelFacts}) } : undefined;
      onSubmitted?.();
      const result = await transport.render({
        image,
        ...(request.billing && {billing: request.billing}),
        ...(request.sceneDevices && {sceneDevices: request.sceneDevices}),
        ...(request.viewContext && {viewContext: request.viewContext}),
        ...(framing && {framing}),
      });
      if (!current()) throw new Error("已切换设计。");
      if (result.deductedPoints !== undefined) {
        message.value = `AI 效果图扣除 ${result.deductedPoints} 源力点。`;
      }
      return (await fetch(result.image)).blob();
    },
  } : undefined;
  host.dispatchEvent(new host.Event("yhc-v62-render-provider-ready"));
}

/** The editor draws every product with its model from the shared library. */
function productModels() {
  const known = new Map<string, ProductModel>();
  return {
    hour: models3d.visual.value.hour,
    find(productId: string) {
      const model = models3d.find({ productId, draft: { model: productId } });
      if (model) known.set(model.key, model);
      return model && { key: model.key };
    },
    load: (key: string) => models3d.load(known.get(key)!),
  };
}

/** The middle of the project's city, so that the editor can offer the real sun of the place. */
async function centreOf(names: readonly string[] | undefined) {
  if (!names?.length) return null;
  await loadRegions();
  let code = country, at: readonly [number, number] | undefined;
  for (const name of names) {
    const next = below(code).find(row => row.name === name || row.name.startsWith(name));
    if (!next) break;
    code = next.code; at = next.center ?? at;
  }
  return at ? { lon: at[0], lat: at[1] } : null;
}

async function load() {
  const host = frameWindow();
  const bridge = host?.yhcV62Editor;
  if (!host || !bridge) {
    message.value = "无法打开场地编辑器，请关闭后重试。";
    return;
  }
  ready.value = false;
  try {
    await models3d.start();
    if (!active || frameWindow() !== host) return;
    host.yhcModels3d = productModels();
    const release=await acquireSiteExitLease(scope);if(!active){release();return;}releaseEdit=release;
    const saved = await readSiteDesignVersioned(scope);
    const place = await centreOf(props.region).catch(() => null);
    await bridge.loadDesign({ scope, fallbackDesign: saved.design, ...(place ? { place } : {}) });
    if (!active || frameWindow() !== host) return;
    editor = bridge;
    const epoch=props.accountEpoch;
    const current=()=>active&&frameWindow()===host&&props.accountEpoch===epoch&&visualScope(props.accountId,props.projectId)===scope;
    exitSave=await createSiteExitSave({scope,revision:saved.revision,
      capture:async()=>{await bridge.flushDraft?.();return bridge.getDesign();},
      current,
      persist:async(design,revision)=>{const next=await saveSiteDesignIfCurrent(scope,design,revision,current);lastSavedDesign=design;if(current())emit('saved',design);return next;},
      status:text=>{if(active)message.value=text;},
    });
    if(!active||frameWindow()!==host)return;
    recoveryRequired.value=exitSave.editingBlocked;
    if(recoveryRequired.value)message.value='发现没有保存的设计，要恢复吗？项目内容没有改变。';
    const changed=(event:Event)=>{exitSave?.mark({draftSaved:(event as CustomEvent<{draftSaved?:boolean}>).detail?.draftSaved!==false});recoveryRequired.value=exitSave?.editingBlocked??false;};host.addEventListener('yhc-v62-change',changed);
    stopChange=()=>host.removeEventListener('yhc-v62-change',changed);
    if (props.referenceImage&&!recoveryRequired.value) await bridge.setReferenceImage(props.referenceImage);
    ready.value = true;
    void connectAi(host, bridge);
  } catch (error) {
    if (active) message.value = String(error).includes('ALREADY_OPEN')?'此项目已在另一编辑窗口打开，请先退出该窗口。':
      String(error).includes('MODEL_SNAPSHOT_INVALID')?'图纸内容不完整，暂时打不开，原图纸仍保留。':'无法读取设计草稿，请关闭后重试。';
  }
}

async function addLegacyImage() {
  if (!editor || !props.legacyImage || recoveryRequired.value || !idle()) return;
  try {
    const file = new File([props.legacyImage], "原项目底图", { type: props.legacyImage.type });
    await editor.setReferenceImage(file);
    message.value = "已带入原底图。";
  } catch { message.value = "暂时无法读取原底图。"; }
}

async function save(create = false) {
  if (!create||!editor||!idle()||!exitSave) return;
  if(!exitSave.dirty)exitSave.mark();
  if(!await prepareLeave()||!active||!lastSavedDesign)return;
  creating.value=true;emit('createProject',lastSavedDesign);
}

function creationSettled(messageText: string) {
  creating.value = false;
  message.value = messageText;
}

async function close() {
  if (!await prepareLeave()) return;
  if (surface.value instanceof HTMLDialogElement) surface.value.close?.();
  emit("back");
  void nextTick(() => returnFocus?.focus());
}

function idle() { return !saving.value && !creating.value && !editor?.isRendering?.(); }
async function prepareLeave(){
 if(leavingPending)return true;
 if(!idle())return false;
 if(!ready.value)return !exitSave?.dirty;
 saving.value=true;
 try{const ok=await exitSave?.flush()??true;exitBlocked.value=!ok;recoveryRequired.value=exitSave?.editingBlocked??false;return ok;}finally{saving.value=false;}
}
async function recoverDraft(){if(exitSave?.recover()){recoveryRequired.value=false;if(props.referenceImage)await editor?.setReferenceImage(props.referenceImage);}}
function keepPendingAndClose(){
 if(!exitSave?.canKeepPending||saving.value)return;
 leavingPending=true;if(surface.value instanceof HTMLDialogElement)surface.value.close?.();emit('back');
}
function beforeUnload(event:BeforeUnloadEvent){if(exitSave?.dirty||saving.value){event.preventDefault();event.returnValue='';}}
defineExpose({ canLeave:prepareLeave, creationSettled });

async function updateModule() {
  const selected = props.products?.find(item => item.key === productKey.value);
  if (!editor?.setModuleProduct || !selected || recoveryRequired.value || !idle()) return;
  try {
    await editor.setModuleProduct({
      widthMm: Number(selected.widthMm), lengthMm: Number(selected.lengthMm), watts: Number(selected.watts), ...(selected.visual ? {visual:selected.visual}:{}),
    });
    message.value = "已换成所选组件。";
  } catch { message.value = "这款组件缺少尺寸或功率，暂时用不了。"; }
}

onMounted(async () => {
  window.addEventListener('beforeunload',beforeUnload);
  if(isNativeDesktop()&&!hasVisualExitHost()){
    try{const {getCurrentWindow}=await import('@tauri-apps/api/window');if(!active)return;
      const win=getCurrentWindow(),unlisten=await win.onCloseRequested(event=>{
        if(exitClosing)return;event.preventDefault();void prepareLeave().then(async ok=>{if(ok&&active){exitClosing=true;await win.close();}});
      });if(active)stopClose=unlisten;else unlisten();
    }catch{message.value='请使用返回按钮退出编辑器，待保存后再关闭窗口。';}
  }
  if (document.activeElement instanceof HTMLElement) returnFocus = document.activeElement;
  if (surface.value instanceof HTMLDialogElement) {
    if (typeof surface.value.showModal === "function") surface.value.showModal();
    else surface.value.setAttribute("open", "");
  }
});
onBeforeUnmount(() => { active = false;stopChange?.();stopClose?.();stopExitGuard();releaseEdit?.();window.removeEventListener('beforeunload',beforeUnload); editor = undefined; });
</script>

<template>
  <component :is="projectId || inDialog ? 'dialog' : 'section'" ref="surface"
    class="site-visual-entry" data-desktop-only="AI效果图" :aria-labelledby="title" @cancel.prevent="close">
    <header>
      <h2 :id="title">{{ projectName ? projectName + ' · AI效果图' : 'AI效果图' }}</h2>
      <div class="site-actions">
        <button v-if="catalog" type="button" :disabled="!ready || recoveryRequired || saving || creating" @click="openCatalog">从产品库布置</button>
        <select v-if="products?.length" v-model="productKey" aria-label="选择光伏组件用于设计" :disabled="!ready || recoveryRequired || saving || creating" @change="updateModule">
          <option value="">选用产品库组件</option>
          <option v-for="product in products" :key="product.key" :value="product.key">{{product.label}}{{product.key === selectedProductKey ? ' · 本项目已选' : ''}}</option>
        </select>
        <button v-if="legacyImage" type="button" :disabled="!ready || recoveryRequired || saving || creating" @click="addLegacyImage">带入原底图</button>
        <button v-if="exitSave?.recoveryRequired" type="button" :disabled="!ready || saving" @click="recoverDraft">恢复没有保存的设计</button>
        <button v-if="(recoveryRequired || exitBlocked) && exitSave?.canKeepPending" type="button" :disabled="saving" @click="keepPendingAndClose">保留设计并返回</button>
        <button v-if="!projectId" type="button" :disabled="!ready || recoveryRequired || saving || creating" @click="save(true)">用此设计创建项目</button>
        <button type="button" :disabled="saving || creating" @click="close">{{ projectId ? '返回项目' : '返回工具库' }}</button>
      </div>
    </header>
    <p v-if="message || saving" role="status">{{ saving ? '正在保存设计与成果…' : message }}</p>
    <dialog v-if="browsing && catalog" ref="picker" class="visual-picker" aria-label="选择布置产品"
      @cancel.stop="picking && $event.preventDefault()" @close="browsing=false">
      <header><label>布置产品　<select v-model="category" :disabled="picking" aria-label="布置类别">
        <option value="PV_MODULE">光伏组件</option><option value="PV_INVERTER">光伏逆变器</option><option value="STORAGE">储能设备</option><option value="DIESEL">柴油发电机组</option><option value="CHARGING">充电设备</option><option value="WIND">风力发电机组</option>
      </select></label><button type="button" :disabled="picking" @click="picker?.close()">返回布置</button></header>
      <small>选好后回到画面，点一下要放的位置。</small>
      <ProductLibraryPage :key="category" :workflow="catalog" :category="category" for-visual @busy="picking=$event" @select="chooseModel" />
    </dialog>
    <iframe ref="frame" :inert="webEdition || !ready || recoveryRequired || saving || creating" title="场地设计编辑器" src="/visual-v62/site-canvas.html?host=1&amp;current-view=1" @load="load"></iframe>
  </component>
</template>

<style scoped>
.visual-picker{width:min(1180px,91vw);max-height:86vh;border:0;border-radius:14px;padding:22px;color:inherit}
.visual-picker::backdrop{background:#10263580}
.visual-picker header button,.visual-picker header select{padding:.5rem;border:1px solid #c2d1db;border-radius:.4rem;background:white;color:#1b445d}
.site-visual-entry { color: var(--yhc-text); padding: 1rem; }
dialog.site-visual-entry { width: min(98vw, 1600px); max-width: 98vw; max-height: 96vh; border: 1px solid var(--yhc-line); border-radius: .8rem; padding: .8rem; }
dialog.site-visual-entry::backdrop { background: #18364680; }
.site-visual-entry header { display: flex; align-items: center; justify-content: space-between; gap: .7rem; margin-bottom: .6rem; flex-wrap: wrap; }
.site-visual-entry h2 { font-size: 1.2rem; margin: 0; }
.site-actions { display: flex; flex-wrap: wrap; gap: .45rem; }
.site-actions button { padding: .45rem .7rem; border: 1px solid var(--yhc-line); border-radius: .45rem; background: var(--yhc-surface, #fff); color: var(--yhc-blue-action, #176197); font: inherit; }
.site-actions button:disabled { opacity: .55; }
.site-visual-entry iframe { display: block; width: 100%; height: min(78vh, 1050px); border: 1px solid var(--yhc-line); border-radius: .55rem; }
</style>
