<script setup lang="ts">
import { parkNavigationHost } from "../features/tools/parkNavigation";
import { inject, shallowRef, provide, computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { createLab, energyKey } from "../features/tools/energyLab";
import { owner as energyOwner } from "../features/tools/energyOwner";
import { useDesktopFrame, useGlobalRail } from './desktopFrame';
import DesktopWindowControls from './DesktopWindowControls.vue';
import './desktopFrame.css';
import DesktopSettingsPage from "./DesktopSettingsPage.vue";
import { workbench, availableNavigation, savedOrder, withFixedEntries, isToolPanel, fontPreferenceKey, type FontSize } from "../app/desktopNavigation";
import { showsToolMenu } from "../app/toolCategories";
import ToolMenu from "../features/tools/ToolMenu.vue";
import WorkspaceSplitter from "./WorkspaceSplitter.vue";
import PlatformContactDialog from "./PlatformContactDialog.vue";
import { guardDesktopOnly, guardPreview, isWebEdition, webGuideKey } from "../application/webEdition";
import { accessNotice, accountAccessKey, missingAccess, shownAssets, toolEntry, type PaidTier } from "../application/accountAccess";
import WebFooterLinks from "./WebFooterLinks.vue";
import WebPreviewNotice from "./WebPreviewNotice.vue";
import { assetScreens, expertNavigation, expertScreens, screenLabel, type ScreenId, type WorkMode } from "../app/screen";
import { projectLibraryFilters, type ProjectLibraryFilter } from "../application/projectLibrary";
import {siteLogo,siteName,type DesktopBrand} from '../application/desktopBrand';

const props = defineProps<{ screen: ScreenId; mode: WorkMode; activeProjectName?: string | null;
  brand?: DesktopBrand|null; accountName?:string|null; projectLoginRequired?: boolean;
  libraryFilter?: ProjectLibraryFilter; contactContext?: string;
  /** The new conversations take the place of the list of projects. */ assistant?: boolean;
  projects?:readonly {projectId:string;displayName?:string;modelLabels?:string;createdAt?:string;savedAt?:string}[];activeProjectId?:string|null;projectBusy?:boolean;dailyConversationBusy?:boolean;
  priceCountries?: readonly { code: string; label: string }[]; selectedPriceCountryCode?: string;
  priceRegions?: readonly { id: string; label: string }[]; selectedPriceRegionId?: string }>();
const emit = defineEmits<{
  navigate: [screen: ScreenId];
  "access-needed": [need: { feature: string; need: PaidTier | null }];
  "new-project":[];"open-project":[projectId:string];"project-login":[];
  "mode-change": [mode: WorkMode];
  "select-price-region": [regionId: string];
  "select-price-country": [countryCode: string];
  "select-library-filter": [filter: ProjectLibraryFilter];
}>();

const desktopLanguages = [{ code: "zh-CN", label: "中文" }] as const;
const accountAbbreviation = computed(() => {
  const name = props.accountName?.trim();
  if (!name) return "访";
  if (/^[A-Za-z0-9]+(?:[ ._-][A-Za-z0-9]+)*$/.test(name)) {
    const words = name.split(/[ ._-]/);
    return (words.length === 1 ? name.slice(0, 3) : words.slice(0, 3).map(word => word[0]).join("")).toUpperCase();
  }
  return Array.from(name).slice(0, 2).join("");
});

const {enabled: framed, maximized, badge, version, run: windowAction, drag} = useDesktopFrame();
const {mode:railMode, help:railHelp, width:railWidth, hint:railHint, cycle:cycleRail, showHint} = useGlobalRail();
const lab = createLab();
provide(energyKey,lab);
watch(energyOwner,lab.switchAccount,{flush:'sync'});
onUnmounted(lab.dispose);
const destinations = availableNavigation();
const navOrder = ref(savedOrder(destinations));
// Layout navigation never re-enters the business router on return. Keep the editor
// mounted in its original DOM to preserve unsent input, scroll, and embedded canvases.
const surface = ref<"desktop" | "settings">("desktop");
const openWebGuide = inject(webGuideKey, () => {});
const webEdition = isWebEdition();
const access = inject(accountAccessKey, computed(() => null));
const missing = computed(() => missingAccess(access.value, props.screen));
// Nobody can work with this page in a browser; anything else depends on the account.
const webPreview = computed(() => webEdition && missing.value !== null && missing.value.need === null);
const notice = computed(() => missing.value && !webPreview.value ? accessNotice(screenLabel(props.screen), missing.value.need) : null);
function askForAccess(screen: ScreenId = props.screen) {
  const need = missingAccess(access.value, screen)?.need ?? null;
  if (need === "REGISTERED") emit("project-login");
  else emit("access-needed", { feature: screenLabel(screen), need });
}
function guardWorkspace(event: Event) {
  if (webPreview.value) guardPreview(event, () => openWebGuide(screenLabel(props.screen)));
  else if (missing.value) guardPreview(event, () => askForAccess());
  else if (webEdition) guardDesktopOnly(event, openWebGuide);
}
const inSettings = computed(() => surface.value === "settings");
const initialDevices = ref(false);
function openSettings(devices=false){
  railHint.value=null;
  initialDevices.value=devices;
  surface.value="settings";
}
const settingsButton = ref<HTMLButtonElement>();
function saveSettings(order: ScreenId[], size: FontSize) {
  navOrder.value = order;
  fontSize.value = size;
}
async function returnToDesktop(target?: ScreenId) {
  surface.value = "desktop";
  await nextTick();
  if (target && target !== props.screen) openTool(target);
  else settingsButton.value?.focus({preventScroll:true});
}
const shownDestinations = computed(() => destinations.filter(item => toolEntry(access.value, item.id) !== null));
const railItems = computed(() => withFixedEntries(navOrder.value, shownDestinations.value).flatMap(id => shownDestinations.value.filter(item => item.id === id)));
function isCurrent(id: ScreenId) {
  if (id === "start") return inWorkbench.value;
  if (id === "tools" && isToolPanel(props.screen) && !navOrder.value.includes(props.screen)) return true;
  if (id === "rooftop-visual") return onAssets.value;
  return props.screen === id;
}
/** 3D资产 is one tool with three pages. */
/** A page without an entry is not a choice in the settings either, and must not count as a change there. */
const shownOrder = computed(() => withFixedEntries(navOrder.value, shownDestinations.value).filter(id => shownDestinations.value.some(item => item.id === id)));
const onAssets = computed(() => assetScreens.includes(props.screen));
const assetPages = computed(() => shownAssets(access.value));
const parkSidebar = shallowRef<HTMLElement | null>(null);
provide(parkNavigationHost, parkSidebar);
const energyPage = computed(() => props.screen === "iot-operations");
const normalOpen = ref(true), parkOpen = ref(true);
const sidebarOpen = computed({
  get: () => (energyPage.value ? parkOpen : normalOpen).value,
  set: (open: boolean) => { (energyPage.value ? parkOpen : normalOpen).value = open; }
});
const parkContact = ref<InstanceType<typeof PlatformContactDialog> | null>(null);
const wechatSupport = ref<InstanceType<typeof PlatformContactDialog> | null>(null);
function openParkContact() { parkContact.value?.open(); }
const visibleProjectCount=ref(15);
const projectTime=(value:string|undefined)=>{const time=value?Date.parse(value):NaN;return Number.isFinite(time)?time:0;};
const recentProjects=computed(()=>[...(props.projects??[])].sort((a,b)=>(projectTime(b.savedAt)||projectTime(b.createdAt))-(projectTime(a.savedAt)||projectTime(a.createdAt))));
const visibleProjects=computed(()=>recentProjects.value.slice(0,Math.min(45,visibleProjectCount.value)));
const moreProjects=computed(()=>visibleProjectCount.value<45&&recentProjects.value.length>visibleProjects.value.length);
function savedFontSize(): FontSize {
  try {
    const value = window.localStorage.getItem(fontPreferenceKey);
    return value === "small" || value === "medium" || value === "large" ? value : "medium";
  } catch { return "medium"; }
}
const fontSize = ref<FontSize>(savedFontSize());
function setFontSize(size:FontSize) {
  fontSize.value = size;
  try { window.localStorage.setItem(fontPreferenceKey, size); } catch { /* Keep the quick switch usable in memory. */ }
}
const workspace = ref<HTMLElement | null>(null);
function scrollWorkspaceToTop() {
  if (workspace.value) workspace.value.scrollTop = 0;
}
function scrollWorkspaceToBottom() {
  if (workspace.value) workspace.value.scrollTop = workspace.value.scrollHeight;
}
const inWorkbench = computed(() => props.screen === "start" || props.screen === "ai-chat");
function openDailyConversation() {
  if (props.screen === "ai-chat") scrollWorkspaceToBottom();
  else if (props.screen === "start" || props.screen === "project-ai" && !props.dailyConversationBusy) navigate("ai-chat");
}
function leaveSettings(){ surface.value="desktop"; }
defineExpose({ openSettings, leaveSettings, openParkContact, fontSize, setFontSize, scrollWorkspaceToTop, scrollWorkspaceToBottom });
watch(fontSize, (value) => {
  document.documentElement.dataset.uiFontSize = value;
}, { immediate: true });
const expertAiOpen = ref(false);
const assistantPanel = reactive({ open: false, preferredWidth: null as number | null });
const cardsPanel = reactive({ open: true, preferredWidth: null as number | null });
const projectLayout = computed(() => ["start", "ai-chat", "project-workspace", "project-ai"].includes(props.screen));
const projectCards = computed(() => props.screen === "project-ai");
const hasRightPanel = computed(() => projectCards.value || (props.screen === "project-workspace" && props.mode === "expert"));
const rightPanel = computed(() => projectCards.value ? cardsPanel : assistantPanel);
const rightPanelId = computed(() => projectCards.value ? "approved-project-cards" : "approved-project-assistant");
const rightPanelTitle = computed(() => projectCards.value ? "项目板块" : "AI 辅助");
const rightPanelToggleLabel = computed(() => `${rightPanel.value.open ? "收起" : "展开"} ${rightPanelTitle.value}`);
const viewportWidth = ref(window.innerWidth);
const syncViewport = () => { viewportWidth.value = window.innerWidth; };
onMounted(() => window.addEventListener("resize", syncViewport));
onUnmounted(() => window.removeEventListener("resize", syncViewport));

const leftPreference = ref<number | null>(null);
const sidebarBase = computed(() => fontSize.value === "large" ? 300 : 272);
const sidebarMin = computed(() => Math.round(sidebarBase.value * 2 / 3));
const sidebarMax = computed(() => sidebarBase.value * 2);
const sidebarBudget = computed(() => {
  const usable = viewportWidth.value - railWidth.value;
  return usable - Math.min(480, Math.round(usable * 0.42));
});
const leftLimit = computed(() => {
  const rightSpace = hasRightPanel.value && rightPanel.value.open ? sidebarMin.value : 0;
  // The window actions share this row. A wide saved sidebar must not push
  // them outside a smaller window. Keep the user's preferred width intact.
  const captionReserve = viewportWidth.value <= 850 ? 486 : 524;
  const captionLimit = viewportWidth.value - railWidth.value - captionReserve;
  return Math.max(sidebarMin.value, Math.min(sidebarMax.value, sidebarBudget.value - rightSpace, captionLimit));
});
const leftWidth = computed(() => Math.max(sidebarMin.value, Math.min(leftPreference.value ?? sidebarBase.value, leftLimit.value)));
const rightLimit = computed(() =>
  Math.max(sidebarMin.value, Math.min(sidebarMax.value, sidebarBudget.value - (sidebarOpen.value ? leftWidth.value : 0)))
);
const rightWidth = computed(() => Math.max(sidebarMin.value, Math.min(rightPanel.value.preferredWidth ?? sidebarBase.value, rightLimit.value)));
const workspaceLayoutStyle = computed(() => ({
  "--rail-width": railWidth.value+"px",
  "--context-sidebar-width": `${leftWidth.value}px`,
  "--project-side-panel-width": `${rightWidth.value}px`,
}));

const label = computed(() => screenLabel(props.screen));
const sidebarTitle = computed(() => {
  if (energyPage.value) return "园区与项目";
  if (onAssets.value) return "3D资产";
  if (showsToolMenu(props.screen)) return "工具库";
  return props.screen === 'project-workspace' || props.screen === 'project-ai' ? (props.activeProjectName || '项目测算') : props.assistant && inWorkbench.value ? "对话" : props.screen === "start" ? "AI智能工作台" : props.screen === "price-library" ? "地区列表" : props.mode === "expert" && expertScreens.has(props.screen) ? "项目对话" : label.value;
});
const isExpertPage = computed(() => props.mode === "expert" && expertScreens.has(props.screen));
const brandUrl = computed(()=>props.brand?props.brand.logoUrl:siteLogo??"/brand/源和储_注册商标_用户提供原图.png");
const brandName = computed(()=>props.brand?.name??siteName??"源和储注册商标");
const logoFailed = ref(false);
watch(brandUrl,()=>{logoFailed.value=false;});

function navigate(screen: ScreenId) {
  emit("navigate", screen);
}
/** An entry of the navigation; a tool with several pages stays where it is when it is open already. */
function openTool(screen: ScreenId) {
  if (screen !== "rooftop-visual" || !onAssets.value) navigate(toolEntry(access.value, screen) ?? screen);
}
async function selectPriceCountry(event: Event) {
  const selector = event.target as HTMLSelectElement;
  emit("select-price-country", selector.value);
  await nextTick();
  selector.value = props.selectedPriceCountryCode ?? "CN";
}
</script>

<template>
  <DesktopSettingsPage v-if="inSettings" :key="String(energyOwner)" :initial-devices="initialDevices" :items="shownDestinations" :visible="shownOrder" :size="fontSize"
    @access-needed="askForAccess" @save="saveSettings" @leave="returnToDesktop">
    <template v-if="framed" #drag><div class="caption-space" v-on="drag" /></template>
    <template v-if="framed" #caption>
      <DesktopWindowControls :maximized="maximized" @action="windowAction" />
    </template>
  </DesktopSettingsPage>
  <div v-show="!inSettings" :inert="inSettings || undefined" class="product-shell approved-shell compact-desktop" :data-native-frame="framed" :class="[`font-size-${fontSize}`, { 'sidebar-hidden': !sidebarOpen, 'price-library-shell': screen === 'price-library', 'account-shell': screen === 'account', 'knowledge-shell': screen === 'knowledge', 'project-layout': projectLayout }]" :style="workspaceLayoutStyle" :data-mode="mode">
    <header v-if="!inSettings" class="approved-topbar">
      <div class="caption-location">
        <button type="button" data-nav-cycle class="rail-cycle" :aria-label="railHelp" :title="railHelp"
          aria-controls="global-navigation" @click="cycleRail">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
            <rect x="2.7" y="4" width="18.6" height="16" rx="2.5"/>
            <path v-if="railMode==='full'" d="M11 4v16M6 8h1.5M6 12h1.5M6 16h1.5"/>
            <path v-else-if="railMode==='icons'" d="M8 4v16M5.4 8h.1M5.4 12h.1M5.4 16h.1"/>
            <path v-else d="m7 9 3 3-3 3"/>
          </svg>
        </button>
        <div class="caption-context" :data-navigation="railMode">
          <div class="mode-switch" role="group" aria-label="工作模式">
            <button type="button" data-mode="ai" aria-label="AI智能模式" :aria-pressed="mode === 'ai'" @click="emit('mode-change', 'ai')">AI<span>智能模式</span></button>
            <button type="button" data-mode="expert" aria-label="技术专家模式" :aria-pressed="mode === 'expert'" @click="emit('mode-change', 'expert')"><span>技术</span>专家<span>模式</span></button>
          </div>
          <button type="button" class="approved-mobile-projects" @click="navigate('library')">项目库</button>
          <button type="button" class="approved-sidebar-toggle" :aria-expanded="sidebarOpen"
            :aria-label="sidebarOpen ? '隐藏侧栏' : '展开侧栏'" :title="sidebarOpen ? '隐藏侧栏' : '展开侧栏'"
            aria-controls="approved-context-sidebar" @click="sidebarOpen = !sidebarOpen">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
              <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" />
              <path :d="sidebarOpen ? 'm16 9-3 3 3 3' : 'm14 9 3 3-3 3'" />
            </svg>
          </button>
        </div>
        <div class="approved-crumb" v-on="drag"><span :title="label">{{ label }}</span><em>{{ props.activeProjectName || '未进入项目' }}</em></div>
      </div>
      <div class="approved-top-fill caption-space" v-on="drag" />
      <div class="approved-font-switch" role="group" aria-label="全局字体大小">
        <span>字体</span>
        <button v-for="option in ([['small', '小'], ['medium', '中'], ['large', '大']] as const)" :key="option[0]"
          type="button" :aria-pressed="fontSize === option[0]" @click="setFontSize(option[0])">{{ option[1] }}</button>
      </div>
      <div class="caption-space" v-on="drag" />
      <slot name="catalog-updates" />
      <label class="approved-language">
        <span>语言</span>
        <select aria-label="语言" :value="desktopLanguages[0].code">
          <option v-for="language in desktopLanguages" :key="language.code" :value="language.code">{{ language.label }}</option>
        </select>
      </label>
      <button type="button" ref="settingsButton" class="admin-entry" @click="openSettings()">配置管理</button>
      <DesktopWindowControls v-if="framed" :maximized="maximized" @action="windowAction" />
    </header>
    <nav v-if="!inSettings" id="global-navigation" class="approved-global-rail" aria-label="全局导航" :data-rail="railMode"
      @mouseover="showHint" @focusin="showHint" @scroll.capture="railHint=null" @mouseleave="railHint=null" @focusout="railHint=null">
      <div class="approved-rail-logo" role="img" :aria-label="brandName"><img v-if="brandUrl && !logoFailed" :src="brandUrl" :alt="brandName" @error="logoFailed=true" /><span v-else class="approved-rail-mark" aria-hidden="true">LOGO</span></div>
      <div v-if="badge" class="rail-build" :title="badge+' '+version">
        <span>{{ railMode==='icons'?badge.slice(0,2):badge }}</span>
        <small>{{ version }}</small>
      </div>
      <div class="approved-rail-nav">
        <button type="button" :data-screen="workbench.id" :title="railMode==='icons'?undefined:workbench.label" :aria-label="workbench.label"
          :class="{ active: isCurrent(workbench.id) }" :aria-current="isCurrent(workbench.id) ? 'page' : undefined"
          @click="navigate(workbench.id)">
          <span class="approved-rail-icon" aria-hidden="true">{{ workbench.icon }}</span><span>{{ workbench.label }}</span>
        </button>
        <div class="approved-rail-shortcuts">
          <button v-for="item in railItems" :title="railMode==='icons'?undefined:item.label" :aria-label="item.label" :key="item.id" type="button" :data-screen="item.id"
            :class="{ active: isCurrent(item.id) }" :aria-current="isCurrent(item.id) ? 'page' : undefined"
            @click="openTool(item.id)">
            <span class="approved-rail-icon" aria-hidden="true">{{ item.icon }}</span><span>{{ item.short }}</span>
          </button>
        </div>
      </div>
      <button type="button" class="approved-account-entry" data-screen="account"
        :aria-label="props.accountName?'账户 · '+props.accountName:'账户中心'" :title="railMode==='icons'?undefined:(props.accountName || '账户中心')" :aria-current="screen === 'account' ? 'page' : undefined" @click="navigate('account')">
        <span class="approved-account-avatar" aria-hidden="true">{{ accountAbbreviation }}</span><span>账户</span>
      </button>
    </nav>

    <div v-if="railHint && !inSettings" class="rail-hint" role="tooltip" :style="{top:railHint.top+'px'}">{{ railHint.text }}</div>

    <aside v-if="!inSettings && sidebarOpen" id="approved-context-sidebar" class="approved-context-sidebar" :aria-label="`${sidebarTitle}侧栏`">
      <header><h2 :title="sidebarTitle">{{ sidebarTitle }}</h2></header>
      <div v-if="energyPage || screen === 'energy-map'" ref="parkSidebar" class="approved-side-scroll" data-park-directory />
      <nav v-if="onAssets" class="price-region-list" aria-label="3D资产" data-assets-navigation>
        <button v-for="page in assetPages" :key="page" type="button" :aria-pressed="screen === page" :aria-current="screen === page ? 'page' : undefined" :data-asset-page="page" @click="navigate(page)">{{ screenLabel(page) }}</button>
      </nav>
      <ToolMenu v-if="showsToolMenu(screen)" :screen="screen" @navigate="navigate" />
      <slot v-if="screen === 'products'" name="product-categories" />
      <slot v-if="screen === 'project-hall'" name="hall-navigation" />
      <slot v-if="screen === 'account'" name="account-navigation" />
      <slot v-if="screen === 'knowledge'" name="knowledge-navigation" />
      <slot v-if="inWorkbench" name="assistant-navigation" />
      <template v-if="projectLayout && !(assistant && inWorkbench)">
        <div class="approved-sidebar-project-fixed" data-project-list-fixed>
          <div class="approved-project-actions">
            <button v-if="inWorkbench || screen==='project-ai'" type="button" class="approved-conversation-entry" data-daily-conversation
              :disabled="screen==='project-ai'&&dailyConversationBusy" :title="screen==='project-ai'&&dailyConversationBusy?'正在测算或保存，完成后可返回日常对话':undefined"
              :aria-current="screen === 'ai-chat' ? 'page' : undefined" @click="openDailyConversation">日常对话</button>
            <button type="button" class="approved-new-project" data-new-project :disabled="projectBusy" @click="emit('new-project')">新项目</button>
          </div>
          <div class="approved-side-section project-list-switch" role="group" aria-label="项目列表">
            <button type="button" data-project-list-tab aria-pressed="true">项目</button>
            <button type="button" data-zero-carbon-park aria-haspopup="dialog" @click="openParkContact">零碳园区</button>
          </div>
        </div>
        <section class="approved-sidebar-project-list" data-project-list role="region" aria-label="项目列表，可上下滚动" tabindex="0">
          <button v-for="item in visibleProjects" :key="item.projectId" type="button" class="approved-side-item project-entry" :class="{active:item.projectId===activeProjectId}" :aria-current="item.projectId===activeProjectId?'page':undefined" :data-sidebar-project="item.projectId" :disabled="projectBusy" @click="emit('open-project',item.projectId)"><b>{{item.displayName||'未命名项目'}}</b><small v-if="item.modelLabels" data-project-models>{{item.modelLabels.split(/[、,，/\s]+/).filter(Boolean).join('/')}}</small></button>
          <p v-if="!recentProjects.length && !projectLoginRequired" class="approved-side-note">暂无项目</p>
          <button v-if="moreProjects" type="button" class="approved-side-item approved-project-list-more" data-project-list-more @click="visibleProjectCount=Math.min(45,visibleProjectCount+15)">显示更多项目</button>
          <p v-else-if="recentProjects.length>45" class="approved-project-list-limit">已显示最近45个项目，其他项目可在项目库查看。</p>
          <div v-if="projectLoginRequired" class="approved-project-login-area">
            <p v-if="recentProjects.length" class="approved-side-note">登录可新建、保存和查看自己的项目。</p>
            <button type="button" class="approved-project-login" aria-haspopup="dialog" @click="emit('project-login')">登录后查看项目</button>
          </div>
        </section>
      </template>
      <template v-else-if="screen === 'library'">
        <div class="approved-side-scroll">
          <nav class="approved-side-group approved-side-navigation" aria-label="项目分类">
            <button v-for="filter in projectLibraryFilters" :key="filter.id" type="button"
              :aria-pressed="(libraryFilter ?? 'ALL') === filter.id" @click="emit('select-library-filter', filter.id)">
              {{ filter.label }}
            </button>
          </nav>
        </div>
      </template>
      <label v-if="screen === 'price-library'" class="price-country-filter">国家/地区
        <select data-price-country-select :value="props.selectedPriceCountryCode ?? 'CN'" @change="selectPriceCountry">
          <option v-for="country in props.priceCountries ?? []" :key="country.code" :value="country.code">{{ country.label }}</option>
        </select>
      </label>
      <div v-if="screen === 'price-library'" class="price-region-list" role="group" aria-label="地区列表">
        <p v-if="!props.priceRegions?.length" class="approved-side-note">暂无地区数据。</p>
        <button v-for="region in props.priceRegions ?? []" :key="region.id" type="button" :aria-pressed="props.selectedPriceRegionId === region.id" @click="emit('select-price-region', region.id)">{{ region.label }}</button>
      </div>
    </aside>

    <WorkspaceSplitter v-if="!inSettings && sidebarOpen && viewportWidth > 760"
      class="approved-context-splitter" label="调整侧栏宽度" controls="approved-context-sidebar"
      :width="leftWidth" :min="sidebarMin" :max="leftLimit" @resize="leftPreference = $event" />

    <main class="approved-workspace" :aria-label="label">
      <slot name="workspace-notice" />
      <WebPreviewNotice v-if="webPreview" :text="`网页端展示${label}的页面样式，实际使用请到桌面端。`" @open="openWebGuide(label)" />
      <WebPreviewNotice v-if="notice" data-access-notice :text="notice.text" :action="notice.action" @open="askForAccess()" />
      <div v-if="isExpertPage" class="approved-expert-workspace-head">
        <nav class="approved-expert-module-nav" aria-label="专家功能分类">
          <button v-for="item in expertNavigation" :key="item.id" type="button" :aria-current="screen === item.id ? 'page' : undefined" @click="navigate(item.id)">{{ item.label }}</button>
        </nav>
        <button type="button" class="approved-expert-ai-toggle" :aria-expanded="expertAiOpen" @click="expertAiOpen = !expertAiOpen">{{ expertAiOpen ? '收起AI辅助' : '展开AI辅助' }}</button>
      </div>
      <div class="approved-workspace-body" :class="{ 'has-expert-ai': isExpertPage, 'expert-ai-open': isExpertPage && expertAiOpen,
          'has-project-side-panel': hasRightPanel, 'project-side-panel-open': hasRightPanel && rightPanel.open,
          'has-project-cards': projectCards }">
        <div ref="workspace" class="product-workspace" :class="{ 'web-preview': webPreview }" @click.capture="guardWorkspace" @mousedown.capture="guardWorkspace" @keydown.capture="guardWorkspace" :tabindex="screen === 'project-ai' || screen === 'ai-chat' ? 0 : undefined">
        <slot><section class="pending-surface" role="status"><h1>{{ label }}</h1><p>此功能暂不可用。</p></section></slot>
      </div>
        <aside v-if="isExpertPage" class="approved-expert-ai" :class="{ open: expertAiOpen }" aria-label="AI辅助">
          <template v-if="expertAiOpen"><header><h2>AI辅助</h2><button type="button" aria-label="收起AI辅助" @click="expertAiOpen = false">×</button></header><p>AI 辅助暂不可用。</p></template>
          <template v-else><button type="button" aria-label="展开AI辅助" @click="expertAiOpen = true">AI</button><span>AI辅助</span></template>
        </aside>
        <aside v-else-if="hasRightPanel" class="approved-project-side-panel"
          :class="{ open: rightPanel.open, 'project-cards-panel': projectCards }" :aria-label="rightPanelTitle">
          <header>
            <h2 v-if="rightPanel.open">{{ rightPanelTitle }}</h2>
            <button type="button" :aria-expanded="rightPanel.open" :aria-controls="rightPanelId"
              :aria-label="rightPanelToggleLabel" :title="rightPanelToggleLabel"
              @click="rightPanel.open = !rightPanel.open">{{ projectCards ? (rightPanel.open ? '收起' : '卡片') : 'AI' }}</button>
          </header>
          <div v-show="rightPanel.open" :id="rightPanelId">
            <slot v-if="projectCards" name="project-ai-panel"><p class="approved-project-card-placeholder">正在读取项目资料。</p></slot>
            <p v-else>项目 AI 辅助待接入。</p>
          </div>
        </aside>
        <WorkspaceSplitter v-if="hasRightPanel && rightPanel.open && viewportWidth > 760"
          class="approved-project-splitter-right" :label="`调整 ${rightPanelTitle}栏宽度`" :controls="rightPanelId"
          :width="rightWidth" :min="sidebarMin" :max="rightLimit" from-right @resize="rightPanel.preferredWidth = $event" />
      </div>
      <footer v-if="webEdition || screen === 'start'" class="approved-support-dock">
        <WebFooterLinks v-if="webEdition" />
        <button v-if="screen === 'start'" type="button" data-wechat-support-entry aria-haspopup="dialog" @click="wechatSupport?.open()">客服</button>
      </footer>
    </main>
    <PlatformContactDialog v-if="(projectLayout || screen === 'library') && selectedPriceCountryCode" ref="parkContact"
      :country-code="selectedPriceCountryCode" :context-key="contactContext" title="客服二维码"
      description="零碳园区定制系统，请扫码联系客服" wants="ENERGY" />
    <PlatformContactDialog v-if="screen === 'start'" ref="wechatSupport" title="微信客服" variant="wechat-support" />
  </div>
</template>

<style scoped>
/* A layout-only page has no data source, so its read errors are expected. The notice above it explains why. */
.web-preview :deep([role=alert]) { display: none; }
.approved-rail-mark {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  color: var(--approved-ink);
  font-size:var(--desktop-font-caption);
  font-weight: 600;
  line-height: 1;
  letter-spacing: 0;
  white-space: nowrap;
}
.approved-support-dock {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  padding: 0 .85rem .45rem;
}
.approved-support-dock button {
  min-height: 2rem;
  padding: .25rem .85rem;
  border: 1px solid var(--approved-line);
  border-radius: 1rem;
  color: var(--approved-ink);
  background: #fff;
  font-weight: 600;
}
.approved-support-dock button:hover {
  color: var(--approved-blue);
  border-color: var(--approved-blue);
}
.approved-shell:has(.system-board.presentation) .approved-support-dock { display: none; }
</style>
<style scoped>
.project-entry{display:flex;flex-direction:row;align-items:flex-start;gap:.5rem;width:100%;text-align:left;font:inherit;color:inherit;border:1px solid transparent;cursor:pointer}.project-entry.active{background:var(--yhc-surface,#fff);border-color:var(--yhc-blue-action,#176197)}.project-entry small{font-size:var(--desktop-font-small)}.project-entry:focus-visible{outline:3px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}
</style>

<style scoped>
.project-entry b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.project-entry [data-project-models]{flex:none;margin-left:auto;padding-top:.2rem;white-space:nowrap;line-height:1.4}
</style>
