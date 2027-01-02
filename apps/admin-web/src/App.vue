<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, provide, ref, shallowRef, type Component } from 'vue';
import { fetchAdminProfile, type AdminProfile } from './api/adminStaff';
import AdminPageLoadState from './components/AdminPageLoadState.vue';
import PageHelp from './components/PageHelp.vue';
import { chooseTrialIdentity, tryingIdentity } from './lib/trialIdentity';
import { adminMenu, adminPages, groupKey, importedPages, mayOpen, movedPages, roleActs, savesDirectly, worksDirectly } from './lib/adminMenu';
import GroupView from './views/GroupView.vue';
import { pagePartShell, type PagePart } from './lib/pageParts';
import { loadSiteName, siteName } from './lib/siteBrand';
import { moduleIcons } from '../../../packages/ui-components/src/moduleIcons';

const page = (loader: () => Promise<unknown>, props: Record<string, unknown> = {}) => ({
  props, view: defineAsyncComponent({ loader: loader as () => Promise<{ default: Component }>, loadingComponent: AdminPageLoadState, errorComponent: AdminPageLoadState }),
});
const review = () => import('./views/NationalCatalogReviewView.vue');
const settings = () => import('./views/SystemSettingsView.vue');
const presets = () => import('./components/tools/SimulationPresetPanel.vue');
const proposals = () => import('./views/ProposalCatalogView.vue');
const pages: Readonly<Record<string, ReturnType<typeof page>>> = {
  home: page(() => import('./views/HomeView.vue')),
  publications: page(() => import('./views/PublicationsView.vue')),
  imports: page(() => import('./views/DataImportView.vue')),
  regions: page(() => import('./views/RegionsView.vue')),
  'region-rule': page(() => import('./views/RegionRuleView.vue')),
  tou: page(review, { initialCatalogType: 'tou-plans', openProvince: true }),
  'proxy-tariffs': page(review, { initialCatalogType: 'proxy-tariffs', openProvince: true }),
  spot: page(review, { initialCatalogType: 'proxy-tariffs', initialSpotView: true }),
  weather: page(() => import('./views/WeatherResourceAdminView.vue')),
  residential: page(() => import('./views/ResidentialPricesView.vue')),
  'grid-prices': page(() => import('./views/EsgBasicDataView.vue'), { section: 'prices' }),
  carbon: page(() => import('./views/EsgBasicDataView.vue'), { section: 'carbon' }),
  'rule-capacity': page(() => import('./components/tools/GridCapacityRulePanel.vue')),
  'rule-month-energy': page(() => import('./components/tools/MonthEnergyRulePanel.vue')),
  'rule-month-price': page(() => import('./views/MonthPriceRuleView.vue')),
  load: page(() => import('./components/tools/LoadPolicyPanel.vue')),
  'rule-measures': page(() => import('./components/tools/MeasureRulePanel.vue')),
  'params-pv': page(presets, { initialCategory: 'PV_FORMAL_DEFAULTS' }),
  'params-cable': page(presets, { initialCategory: 'CABLE_LOSS_PROFILE' }),
  'params-storage': page(() => import('./components/tools/StorageSimulationDefaultsPanel.vue')),
  'params-wind': page(() => import('./components/tools/WindSimulationDefaultsPanel.vue')),
  'params-charging': page(() => import('./components/tools/ChargingSimulationDefaultsPanel.vue')),
  'params-diesel': page(() => import('./components/tools/DieselSimulationDefaultsPanel.vue')),
  'params-coupled': page(presets, { initialCategory: 'COUPLED_SIMULATION_PROFILE' }),
  finance: page(() => import('./components/tools/FinancialCapabilityPanel.vue')),
  optimization: page(() => import('./components/tools/OptimizationPluginPanel.vue')),
  products: page(() => import('./views/ProductManagementView.vue')),
  'scene-products': page(() => import('./views/ProductManagementView.vue'), { view: 'scenes' }),
  scenes: page(() => import('./components/products/ApplicationScenePanel.vue'), { configurationOnly: true }),
  tiers: page(() => import('./views/CapacityTiersView.vue')),
  'proposal-templates': page(proposals, { kind: 'templates' }),
  companies: page(proposals, { kind: 'companies' }),
  knowledge: page(() => import('./views/PlatformKnowledgeView.vue')),
  'ai-rules': page(() => import('./components/tools/AiRuleCapabilityPanel.vue')),
  'ai-flows': page(() => import('./components/tools/AssistantFlowPanel.vue')),
  recognition: page(() => import('./components/tools/DataRecognitionPluginPanel.vue')),
  'visual-3d': page(() => import('./views/Visual3dView.vue')),
  'models-3d': page(() => import('./views/Models3dView.vue')),
  'scenes-3d': page(() => import('./views/Scenes3dView.vue')),
  'twins-3d': page(() => import('./views/Twins3dView.vue')),
  accounts: page(() => import('./views/AccountManagementView.vue')),
  'account-access': page(() => import('./views/AccountAccessView.vue')),
  billing: page(settings, { section: 'billing' }),
  notices: page(settings, { section: 'notices' }),
  'user-messages': page(() => import('./views/UserMessagesView.vue')),
  'work-notices': page(() => import('./views/WorkNoticesView.vue')),
  'customer-today': page(() => import('./views/CustomerTodayView.vue')),
  customers: page(() => import('./views/CustomersView.vue')),
  'customer-deals': page(() => import('./views/CustomerDealsView.vue')),
  'customer-settings': page(() => import('./views/CustomerSettingsView.vue')),
  energy: page(() => import('./views/EnergyManagement')),
  'energy-users': page(() => import('./views/EnergyUsersView.vue')),
  'power-ledger': page(() => import('./views/PowerLedgerView.vue')),
  'device-templates': page(() => import('./views/DeviceTemplatesView.vue')),
  staff: page(() => import('./views/StaffView.vue')),
  logs: page(() => import('./views/LogsView.vue')),
  brand: page(() => import('./views/SiteBrandSettings.vue')),
  'site-config': page(() => import('./views/SiteConfigView.vue')),
  'data-update': page(() => import('./views/DataUpdateView.vue')),
  'data-grants': page(() => import('./views/DataGrantsView.vue')),
  'map-grid': page(() => import('./views/MapItemsView.vue'), { contents: ['STATION', 'LINE'] }),
  'map-plants': page(() => import('./views/MapItemsView.vue'), { contents: ['PLANT'], figures: ['PV_CI_KW', 'PV_HOME_COUNT', 'PV_HOME_KW', 'WIND_DISTRIBUTED_KW', 'NUCLEAR_KW', 'NUCLEAR_PLANNED_KW'] }),
  'map-loads': page(() => import('./views/MapItemsView.vue'), { contents: ['LOAD'], figures: ['POPULATION', 'POWER_USE_KWH', 'HOME_USE_KWH', 'CHARGER_COUNT'] }),
  'map-storage': page(() => import('./views/MapItemsView.vue'), { contents: ['STORAGE'], figures: ['STORAGE_HOME_KWH'] }),
  'map-companies': page(() => import('./views/MapCompaniesView.vue')),
  'map-sections': page(() => import('./views/MapPrivateView.vue')),
  'map-switch': page(() => import('./views/MapSwitchView.vue')),
  'map-release': page(() => import('./views/MapReleaseView.vue')),
  'map-contributions': page(() => import('./views/MapLaterView.vue')),
  hall: page(() => import('./views/ProjectHallView.vue')),
  'hall-projects': page(() => import('./views/HallProjectsView.vue')),
  'hall-money': page(() => import('./views/HallMoneyView.vue')),
  settlement: page(() => import('./views/SettlementView.vue')),
  'data-service': page(() => import('./views/DataServiceView.vue')),
  teams: page(() => import('./views/TeamsView.vue')),
  'build-templates': page(() => import('./views/BuildTemplatesView.vue')),
  'service-fee': page(() => import('./views/ServiceFeeView.vue')),
  clients: page(() => import('./views/MultiClientView.vue')),
  'system-update': page(() => import('./views/SystemUpdateView.vue')),
  versions: page(() => import('./views/VersionStatusView.vue')),
};

const profile = shallowRef<AdminProfile | null>(null);
const blocked = ref(false);
const menu = computed(() => adminMenu.map(group => ({ group, pages: group.pages.filter(item => mayOpen(profile.value, item)) })).filter(row => row.pages.length));
/** A page, or a group's own address, which shows its pages as cards. */
const known = (key: string) => adminPages.has(key) || adminMenu.some(group => groupKey(group) === key);
/** `#/<page>` or `#/<page>/<part>`; a part is one of the cards of a page that holds several items. */
function fromHash() {
  const [address = '', part = ''] = location.hash.replace(/^#\/?/, '').split('/'), key = movedPages[address] ?? address;
  return known(key) ? { key, part } : { key: 'home', part: '' };
}
const address = fromHash();
const current = ref(address.key), part = ref(address.part);
const parts = shallowRef<readonly PagePart[]>([]);
/** The page that 表格导入 was opened from, so that it starts with that page's data. */
const importFor = ref('');
provide('importForPage', importFor);
const info = computed(() => adminPages.get(current.value));
const group = computed(() => info.value?.group ?? adminMenu.find(row => groupKey(row) === current.value)!);
const groupPages = computed(() => menu.value.find(row => row.group.key === group.value.key)?.pages ?? []);
const canImport = computed(() => importedPages.has(current.value) && mayOpen(profile.value, adminPages.get('imports')!));
const openedPart = computed(() => parts.value.find(row => row.key === part.value));
const title = computed(() => openedPart.value?.title ?? info.value?.title ?? group.value.title);
/** A colleague who only follows up customers has no drafts to prepare. */
const onlyCustomers = computed(() => !!profile.value?.roles.length && profile.value.roles.every(role => role === 'CUSTOMERS'));
/** Where the back button leads: from a part to the page's cards, from a page to its group's cards. */
const back = computed(() => openedPart.value && info.value ? { title: info.value.title, key: info.value.key }
  : info.value && groupPages.value.length > 1 ? { title: group.value.title, key: groupKey(group.value) } : null);

/** Unsaved edits hold the page, not its parts: a part keeps what was typed while another one is open. */
function open(key: string, partKey = '') {
  if ((blocked.value && key !== current.value) || !known(key)) return;
  if (key === 'imports') importFor.value = importedPages.has(current.value) ? current.value : '';
  current.value = key;
  part.value = partKey;
  const address = `#/${key}${partKey && `/${partKey}`}`;
  if (location.hash !== address) history.pushState(null, '', address);
  document.documentElement.scrollTop = 0;
}
const openGroup = (row: (typeof menu.value)[number]) => open(row.pages.length > 1 ? groupKey(row.group) : row.pages[0]!.key);
function followHash() {
  const next = fromHash();
  // The address changes before the page does; unsaved edits keep both in place.
  if (blocked.value && next.key !== current.value) history.replaceState(null, '', `#/${current.value}${part.value && `/${part.value}`}`);
  else { current.value = next.key; part.value = next.part; }
}
provide(pagePartShell, { part, parts, open: key => open(current.value, key) });
provide('openAdminPage', open);
provide('adminProfile', profile);

onMounted(loadSiteName);
onMounted(async () => {
  window.addEventListener('popstate', followHash);
  window.addEventListener('hashchange', followHash);
  profile.value = await fetchAdminProfile().catch(() => null);
  if (info.value ? !mayOpen(profile.value, info.value) : !groupPages.value.length) open('home');
});
onUnmounted(() => {
  window.removeEventListener('popstate', followHash);
  window.removeEventListener('hashchange', followHash);
});
</script>

<template>
  <div class="admin-shell" data-admin-shell>
    <aside class="sidebar" aria-label="总后台导航">
      <div class="brand"><span aria-hidden="true"><i /><i /><i /></span><strong>{{ siteName }}总后台</strong></div>
      <nav>
        <button v-for="row in menu" :key="row.group.key" type="button" :data-menu-group="row.group.key" :disabled="blocked && row.group.key !== group.key"
          :aria-current="row.group.key === group.key ? 'page' : undefined" @click="openGroup(row)"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="moduleIcons[row.group.icon]" /></svg>{{ row.group.title }}</button>
      </nav>
    </aside>
    <div class="workspace">
      <header class="page-bar">
        <div><button v-if="back" type="button" class="back" data-back :disabled="blocked && back.key !== current" @click="open(back.key)">‹ {{ back.title }}</button><h1>{{ title }}</h1></div>
        <p v-if="blocked" role="status">有未保存的修改，保存或撤回后才能切换页面。</p>
        <button v-if="canImport" type="button" class="primary" data-open-import :disabled="blocked" @click="open('imports')">表格导入</button>
        <PageHelp v-if="info" :title="info.title" :help="info.help" />
      </header>
      <p v-if="profile && !profile.owner && info" class="identity" role="status">{{ profile.displayName }}，{{ onlyCustomers || worksDirectly.has(current) ? '您看到的是自己负责的和还没有负责人的客户' : roleActs.has(current) ? '您在这一页的操作立即生效，并记入日志' : savesDirectly.has(current) ? '这一页保存后立即生效，由负责人修改，您可以查看' : '您可以修改和试算，发布由负责人操作' }}。<button v-if="tryingIdentity()" type="button" class="link" @click="chooseTrialIdentity('')">结束试用，回到负责人</button></p>
      <main :key="current" class="page-body">
        <GroupView v-if="!info" :pages="groupPages" />
        <component v-else :is="pages[current]!.view" v-bind="pages[current]!.props"
          @guard="blocked = $event" @guard-change="blocked = $event" @residential-guard-change="blocked = $event" />
      </main>
    </div>
  </div>
</template>

<style scoped>
.admin-shell { display: grid; grid-template-columns: 14.5rem minmax(0, 1fr); min-height: 100vh; }
.workspace { min-width: 0; padding: 1.5rem 1.75rem 3rem; }
.sidebar { position: sticky; top: 0; display: flex; flex-direction: column; height: 100vh; color: #f2f7fc; background: linear-gradient(180deg, var(--yhc-navy-950), var(--yhc-navy-800)); }
.brand { display: flex; flex: none; gap: .7rem; align-items: center; padding: 1.1rem 1.25rem; font-size: 1.05rem; }
.brand span { display: flex; gap: .16rem; align-items: end; height: 1.2rem; }
.brand i { width: .28rem; height: 55%; background: #dceafa; border-radius: 99px; }
.brand i:nth-child(2) { height: 100%; }.brand i:nth-child(3) { height: 75%; }
nav { flex: 1; padding: 0 .75rem 1.5rem; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #3a5f82 transparent; }
nav button { display: flex; gap: .75rem; align-items: center; width: 100%; min-height: 2.75rem; margin-top: .25rem; padding: .5rem .85rem; color: #d5e2ef; font-size: .98rem; text-align: left; cursor: pointer; background: transparent; border: 0; border-radius: var(--yhc-radius-control); }
nav svg { flex: none; width: 1.2rem; fill: none; stroke: currentColor; stroke-width: 1.65; stroke-linecap: round; stroke-linejoin: round; }
nav button:hover:not(:disabled) { color: #fff; background: rgb(255 255 255 / 8%); }
nav button[aria-current="page"] { color: #fff; background: var(--yhc-blue-700); box-shadow: inset 3px 0 var(--yhc-nav-accent); }
nav button:disabled { cursor: not-allowed; opacity: .5; }
nav button:focus-visible { outline: 2px solid var(--yhc-nav-accent); outline-offset: -2px; }
.page-bar { display: flex; flex-wrap: wrap; gap: 1rem; align-items: end; width: min(100%, 90rem); margin: 0 auto 1.25rem; }
.page-bar > div:first-child { flex: 1; }
.page-bar .back { min-height: 0; padding: .1rem 0; background: none; border: 0; }
.back:hover:not(:disabled) { text-decoration: underline; }
.page-bar h1 { margin: .15rem 0 0; font-size: 1.5rem; }
.page-bar p { margin: 0; color: var(--yhc-warning); }
.identity { width: min(100%, 90rem); margin: 0 auto 1rem; padding: .6rem 1rem; background: var(--yhc-selected-soft); border-radius: var(--yhc-radius-control); }
.identity button { margin-left: 1rem; }
.page-body { width: min(100%, 90rem); margin: 0 auto; }
@media (max-width: 52rem) { .admin-shell { grid-template-columns: 1fr; }.sidebar { position: static; height: auto; max-height: 50vh; } }
</style>
