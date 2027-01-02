<script setup lang="ts">
import { onMounted, ref } from "vue";
import ModuleCard from "../../../../packages/ui-components/src/ModuleCard.vue";
import { desktopModules } from "../../../../packages/ui-components/src/desktopModules";
import { fetchDataCapabilities, type CapabilitiesResponse, type CapabilityCountry } from "../api/capabilities";
import OptimizationPluginPanel from '../components/tools/OptimizationPluginPanel.vue';
import ProposalCatalogPanel from '../components/tools/ProposalCatalogPanel.vue';
import type { ProposalCatalogKind } from '../api/proposalCatalog';
import FinancialCapabilityPanel from '../components/tools/FinancialCapabilityPanel.vue';
import DataRecognitionPluginPanel from '../components/tools/DataRecognitionPluginPanel.vue';
import AiRuleCapabilityPanel from '../components/tools/AiRuleCapabilityPanel.vue';
import AssistantFlowPanel from '../components/tools/AssistantFlowPanel.vue';
import LoadPolicyPanel from "../components/tools/LoadPolicyPanel.vue";
import ApplicationScenePanel from '../components/products/ApplicationScenePanel.vue';
import SimulationPresetPanel from '../components/tools/SimulationPresetPanel.vue';
import StorageSimulationDefaultsPanel from '../components/tools/StorageSimulationDefaultsPanel.vue';
import WindSimulationDefaultsPanel from '../components/tools/WindSimulationDefaultsPanel.vue';
import ChargingSimulationDefaultsPanel from '../components/tools/ChargingSimulationDefaultsPanel.vue';
import DieselSimulationDefaultsPanel from '../components/tools/DieselSimulationDefaultsPanel.vue';
import type {PresetCategory} from '../api/simulationPresets';

const capabilityCopy = {
  GEO: {
    icon: "geo", description: "解析行政区与实际电价区域的对应关系，供目录和项目查询使用。",
    versions: { "1.0.0": "支持按行政区解析实际电价区域，供后续分时与电价查询使用。" },
  },
  TOU: {
    icon: "clock", description: "按实际电价区域与业务月份查询普通日分时时段。",
    versions: { "1.0.0": "提供现行月份的分时查询及适用的区域映射。" },
  },
  PROXY_TARIFF: {
    icon: "price", description: "按实际电价区域、账期与分类查询代理购电价。",
    versions: { "1.0.0": "提供代理购电价查询，并保留正式发布的来源与版本信息。" },
  },
} satisfies Record<CapabilitiesResponse["capabilities"][number]["capabilityId"], {
  icon: "geo" | "clock" | "price"; description: string; versions: Readonly<Record<string, string>>;
}>;

function releaseNotes(id: keyof typeof capabilityCopy, version: string): string {
  const notes: Readonly<Record<string, string>> = capabilityCopy[id].versions;
  return Object.hasOwn(notes, version) ? notes[version]! : "此版本暂无更新说明。";
}

const modulesById = Object.fromEntries(desktopModules.map(module => [module.id, module])) as {
  [Module in typeof desktopModules[number] as Module["id"]]: Module;
};
const standaloneTools = desktopModules.filter(module => ["esg", "climate", "price"].some(id => id === module.id));

const state = ref<"loading" | "ready" | "error">("loading");
const payload = ref<CapabilitiesResponse | null>(null);
const showOptimization=ref(false);
const proposalPanel = ref<ProposalCatalogKind | null>(null);
const showFinance=ref(false);
const showRecognition=ref(false);
const showAiRules=ref(false);
const showAiFlows=ref(false);
const showLoad=ref(false);
const showScenes=ref(false);
const presetPage=ref<PresetCategory|null>(null);
const storageDefaultsPage=ref(false);
const windDefaultsPage=ref(false);
const chargingDefaultsPage=ref(false);
const dieselDefaultsPage=ref(false);
const tierPage=ref<'PV'|'STORAGE'|'WIND'|null>(null);
const tierPages=[['PV','光伏档位'],['STORAGE','储能档位'],['WIND','风电档位']] as const;
const emit=defineEmits<{navigate:[page:'formal-geo'|'formal-tou'|'formal-tariff']}>();
function openCapability(id:string){emit('navigate',id==='GEO'?'formal-geo':id==='TOU'?'formal-tou':'formal-tariff');}

const countryCode = ref<CapabilityCountry>("CN");
let requestId = 0;

async function refresh() {
  const id = ++requestId;
  state.value = "loading";
  try {
    const result = await fetchDataCapabilities(countryCode.value);
    if (id !== requestId) return;
    payload.value = result;
    state.value = "ready";
  } catch {
    if (id !== requestId) return;
    payload.value = null;
    state.value = "error";
  }
}

onMounted(refresh);
</script>

<template>
  <section class="capability-page" aria-labelledby="capability-title">
    <header class="capability-header">
      <div>
        <p class="eyebrow">PLATFORM CATALOG · CAPABILITIES</p>
        <h1 id="capability-title">能力包/插件管理</h1>
        <p>查看能力包、插件的版本、功能和更新说明。正式目录和数据包状态单独列示。</p>
      </div>
      <div v-if="!showAiRules" class="capability-actions">
        <label for="capability-country">目录国家</label>
        <select id="capability-country" v-model="countryCode" @change="refresh">
          <option value="CN">中国</option>
          <option value="VN">越南</option>
        </select>
        <button type="button" @click="refresh">刷新状态</button>
      </div>
    </header>
    <template v-if="proposalPanel">
      <button data-proposal-catalog-back type="button" @click="proposalPanel = null">返回能力包/插件管理</button>
      <ProposalCatalogPanel :key="proposalPanel + countryCode" :kind="proposalPanel" :country="countryCode" />
    </template>
    <template v-else-if="showOptimization"><button @click="showOptimization=false">返回能力包/插件管理</button><OptimizationPluginPanel/></template>
    <template v-else-if="showFinance"><button type="button" @click="showFinance=false">返回能力包/插件管理</button><FinancialCapabilityPanel/></template>
    <template v-else-if="showRecognition"><button type="button" @click="showRecognition=false">返回能力包/插件管理</button><DataRecognitionPluginPanel /></template>
    <AiRuleCapabilityPanel v-else-if="showAiRules" @close="showAiRules=false" />
    <template v-else-if="showAiFlows"><button type="button" @click="showAiFlows=false">返回能力包/插件管理</button><AssistantFlowPanel /></template>
    <template v-else-if="showLoad"><button type="button" @click="showLoad=false">返回能力包/插件管理</button><LoadPolicyPanel /></template>
    <template v-else-if="showScenes"><div class="scene-return-row"><button type="button" data-application-scene-back @click="showScenes=false;tierPage=null">返回能力包/插件管理</button><nav data-tier-navigation aria-label="档位页面"><button v-for="[key,label] in tierPages" :key="key" type="button" :data-tier-page="key" :aria-pressed="tierPage===key" @click="tierPage=tierPage===key?null:key">{{label}}</button></nav></div><ApplicationScenePanel configuration-only :tier-page="tierPage" /></template>
    <template v-else-if="presetPage"><button type="button" data-simulation-presets-back @click="presetPage=null">返回能力包/插件管理</button><SimulationPresetPanel :initial-category="presetPage" /></template>
    <template v-else-if="storageDefaultsPage"><button type="button" data-storage-defaults-back @click="storageDefaultsPage=false">返回能力包/插件管理</button><StorageSimulationDefaultsPanel /></template>
    <template v-else-if="windDefaultsPage"><button type="button" data-wind-defaults-back @click="windDefaultsPage=false">返回能力包/插件管理</button><WindSimulationDefaultsPanel /></template>
    <template v-else-if="chargingDefaultsPage"><button type="button" data-charging-defaults-back @click="chargingDefaultsPage=false">返回能力包/插件管理</button><ChargingSimulationDefaultsPanel /></template>
    <template v-else-if="dieselDefaultsPage"><button type="button" data-diesel-defaults-back @click="dieselDefaultsPage=false">返回能力包/插件管理</button><DieselSimulationDefaultsPanel /></template>
    <template v-else>
    <div class="yhc-module-card-grid">
      <ModuleCard data-proposal-templates-card title="方案输出模板" icon="finance" version="1.0.0" version-label="目录合同"
        description="查看随附简版和详细方案，维护模板名称与发布版本。" interactive @click="proposalPanel = 'templates'" />
      <ModuleCard data-proposal-companies-card title="企业信息及名片管理" icon="recognition" version="1.0.0" version-label="目录合同"
        description="维护企业简介、案例、Logo、社交账号二维码及业务员名片，发布后供桌面方案选用。" interactive @click="proposalPanel = 'companies'" />
      <ModuleCard data-optimization-card title="寻优&amp;敏感性分析" icon="optimization" :version="modulesById.optimization.version" :version-label="modulesById.optimization.versionLabel"
        description="维护分析默认步长、适用模型及发布状态。" :release-notes="modulesById.optimization.releaseNotes" interactive @click="showOptimization=true" />
      <ModuleCard data-financial-card title="财务测算" icon="finance" :version="modulesById.finance.version" :version-label="modulesById.finance.versionLabel"
        description="按国家维护税率，统一服务五模型与项目财务分析。" :release-notes="modulesById.finance.releaseNotes" interactive @click="showFinance=true" />
      <ModuleCard data-recognition-card title="负荷数据/电费单识别插件" icon="recognition" :version="modulesById.recognition.version" :version-label="modulesById.recognition.versionLabel"
        description="维护资料字段、转换规则及识别流程，草稿校验后统一发布。" :release-notes="modulesById.recognition.releaseNotes" interactive @click="showRecognition=true" />
      <ModuleCard data-ai-rules-card title="AI 应用规则能力包" icon="recognition" version="平台通用" version-label=""
        description="维护问答角色、知识和专家索引及电费单识别要求，预览草稿后发布。" interactive @click="showAiRules=true" />
      <ModuleCard data-ai-flows-card title="AI 办事流程" icon="recognition" version="1.0.0" version-label="流程合同"
        description="维护 AI 办事的步骤、开始的说法和提问，保存草稿后发布。" interactive @click="showAiFlows=true" />
      <ModuleCard data-charging-defaults-card title="充电桩模拟默认参数" icon="charging" :version="modulesById.charging.version" :version-label="modulesById.charging.versionLabel"
        description="维护场景需求、设备能力与站点接入参数；缺项留空。" :release-notes="modulesById.charging.releaseNotes" interactive @click="chargingDefaultsPage=true" />
      <ModuleCard data-diesel-defaults-card title="柴油发电模拟默认参数" icon="diesel" :version="modulesById.diesel.version" :version-label="modulesById.diesel.versionLabel"
        description="维护机组油耗、运行与场景参数；缺项留空。" :release-notes="modulesById.diesel.releaseNotes" interactive @click="dieselDefaultsPage=true" />
      <ModuleCard data-application-scene-card title="应用场景管理" icon="scene" :version="modulesById.scene.version" :version-label="modulesById.scene.versionLabel"
        description="维护应用场景及匹配产品。" :release-notes="modulesById.scene.releaseNotes" interactive @click="showScenes=true" />
      <ModuleCard data-simulation-presets-card="CABLE_LOSS_PROFILE" title="线损模拟仿真" icon="cable" :version="modulesById.cable.version" :version-label="modulesById.cable.versionLabel"
        description="维护适用工况、专业参数与来源，保存草稿后发布。" :release-notes="modulesById.cable.releaseNotes" interactive @click="presetPage='CABLE_LOSS_PROFILE'" />
      <ModuleCard data-simulation-presets-card="PV_FORMAL_DEFAULTS" title="光伏正式默认" icon="pv" version="1.2.0" version-label="预设合同版本"
        description="分别维护户用、工商业、集中式的默认参数和线缆基准引用，保存草稿后发布。" :release-notes="modulesById.pv.releaseNotes" interactive @click="presetPage='PV_FORMAL_DEFAULTS'" />
      <ModuleCard data-simulation-presets-card="COUPLED_SIMULATION_PROFILE" title="耦合测算默认参数" icon="coupling" :version="modulesById.coupling.version" :version-label="modulesById.coupling.versionLabel"
        description="维护共用测算年限、折现率、风光供能优先方式及营运资本参数，保存草稿后发布。" :release-notes="modulesById.coupling.releaseNotes" interactive @click="presetPage='COUPLED_SIMULATION_PROFILE'" />
      <ModuleCard data-storage-defaults-card title="储能模拟默认参数" icon="storage" :version="modulesById.storage.version" :version-label="modulesById.storage.versionLabel"
        description="维护运营年限、换芯方式、SOH、充放电效率和置信系数，复用现有默认参数记录。" :release-notes="modulesById.storage.releaseNotes" interactive @click="storageDefaultsPage=true" />
      <ModuleCard data-wind-defaults-card title="风电模拟默认参数" icon="wind" :version="modulesById.wind.version" :version-label="modulesById.wind.versionLabel"
        description="维护户用、工商业、集中式综合利用率、年衰减、运营年限及置信系数；六档测算独立。" :release-notes="modulesById.wind.releaseNotes" interactive @click="windDefaultsPage=true" />
      <ModuleCard data-load-plugin-card title="负荷模拟插件" icon="load" :version="modulesById.load.version" :version-label="modulesById.load.versionLabel"
        description="设置生产排班、节假日开休与负荷浮动，预览月度电量及每日负荷曲线。" :release-notes="modulesById.load.releaseNotes" interactive @click="showLoad=true" />
    </div>
    <p v-if="state === 'loading'" class="notice" role="status">正在核验能力与正式目录…</p>
    <p v-else-if="state === 'error'" class="notice notice--error" role="alert">能力状态暂不可核验，请检查中央 API 后重试。</p>
    <template v-else-if="payload">
      <section class="data-status" aria-label="正式数据内容状态">
        <div><small>正式目录修订</small><strong>{{ payload.dataContent.formalRevision }}</strong></div>
        <div><small>数据包就绪修订</small><strong>{{ payload.dataContent.readyRevision ?? "—" }}</strong></div>
        <div><small>数据内容状态</small><strong>{{ payload.dataContent.status === "READY" ? "已就绪" : payload.dataContent.status === "FAILED" ? "构建失败" : "待构建" }}</strong></div>
        <p v-if="payload.dataContent.error" class="diagnostic">诊断：{{ payload.dataContent.error }}</p>
        <p v-if="payload.dataContent.packageId" class="package-id">数据内容包：<code>{{ payload.dataContent.packageId }}</code></p>
        <p v-if="payload.dataContent.coverage?.tariffBillingPeriodMin && payload.dataContent.coverage.tariffBillingPeriodMax" class="coverage">
          {{ payload.dataContent.status === "READY" ? "当前代理电价账期覆盖" : "上次就绪包账期覆盖（不是当前正式数据）" }}：{{ payload.dataContent.coverage.tariffBillingPeriodMin }} 至 {{ payload.dataContent.coverage.tariffBillingPeriodMax }}
        </p>
        <p v-if="payload.dataContent.chunks.length" class="coverage">
          {{ payload.dataContent.status === "READY" ? "当前正式包记录数" : "上次就绪包记录数（不是当前正式数据）" }}：
          <span v-for="(item, index) in payload.capabilities" :key="item.capabilityId">
            {{ index ? " · " : "" }}{{ item.name }}：{{ payload.dataContent.chunks.find(chunk => chunk.catalogType === item.dataRequirement)?.recordCount ?? "—" }} 条
          </span>
        </p>
      </section>
      <section class="module-section" aria-labelledby="catalog-modules">
        <h2 id="catalog-modules">平台数据能力包</h2>
        <div class="yhc-module-card-grid">
          <ModuleCard v-for="item in payload.capabilities" :key="item.capabilityId" data-capability-card
            :title="item.name" :icon="capabilityCopy[item.capabilityId].icon" :version="item.version"
            :description="capabilityCopy[item.capabilityId].description"
            :release-notes="releaseNotes(item.capabilityId, item.version)"
            :status="item.status === 'AVAILABLE' ? '能力可用' : '能力不可用'" :unavailable="item.status !== 'AVAILABLE'">
            <button type="button" @click="openCapability(item.capabilityId)">查看与设置</button>
            <details class="capability-details">
              <summary>合同与接入详情</summary>
              <dl>
                <div><dt>能力版本</dt><dd>{{ item.version }}</dd></div>
                <div><dt>能力标识</dt><dd>{{ item.capabilityId }}</dd></div>
                <div><dt>合同版本</dt><dd>{{ item.contractVersion }}</dd></div>
                <div><dt>输入合同</dt><dd>{{ item.inputContract }}</dd></div>
                <div><dt>输出合同</dt><dd>{{ item.outputContract }}</dd></div>
                <div><dt>所需正式数据</dt><dd>{{ item.dataRequirement }}</dd></div>
                <div><dt>已接入运行位置</dt><dd>{{ item.runtimeTargets.join(" · ") }}</dd></div>
                <div><dt>待接入端</dt><dd>{{ item.plannedRuntimeTargets.join(" · ") }}</dd></div>
              </dl>
            </details>
          </ModuleCard>
        </div>
      </section>
    </template>
    <section class="module-section" aria-labelledby="desktop-modules">
      <h2 id="desktop-modules">其他桌面工具</h2>
      <div class="yhc-module-card-grid">
        <ModuleCard v-for="module in standaloneTools" :key="module.id" data-desktop-module-card
          :title="module.title" :icon="module.id" :version="module.version" :version-label="module.versionLabel"
          :description="module.description" :release-notes="module.releaseNotes" />
      </div>
    </section>
    </template>
  </section>
</template>

<style scoped>
.capability-page { max-width: 82rem; margin: 0 auto; color: var(--yhc-text); }
.scene-return-row{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}.scene-return-row nav{display:flex;gap:.75rem;flex-wrap:wrap}.scene-return-row button[aria-pressed="true"]{background:var(--yhc-blue-action);color:var(--yhc-on-primary,#fff)}
.capability-header { display: flex; align-items: start; justify-content: space-between; gap: 1rem; margin-bottom: 1.25rem; }
.eyebrow { color: var(--yhc-blue-700); font: 700 .72rem var(--yhc-font-mono); letter-spacing: .1em; }
h1 { margin: .25rem 0 .5rem; font-size: clamp(1.5rem, 3vw, 2rem); }
.capability-header p:last-child { color: var(--yhc-text-muted); line-height: 1.55; }
button { flex: 0 0 auto; min-height: var(--yhc-control-height); padding: .5rem .9rem; color: var(--yhc-blue-action); background: var(--yhc-surface); border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); cursor: pointer; }
button:focus-visible { outline: 3px solid var(--yhc-focus-color); outline-offset: 2px; }
.notice, .data-status, .capability-card { padding: 1rem; background: var(--yhc-surface); border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-card); box-shadow: var(--yhc-shadow-card); }
.notice--error, .diagnostic { color: var(--yhc-danger); }
.data-status { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .8rem; margin-bottom: 1rem; }
.data-status div { display: grid; gap: .3rem; padding: .6rem .75rem; background: var(--yhc-paper); border-radius: var(--yhc-radius-control); }
.data-status small, dt { color: var(--yhc-text-muted); }
.data-status strong { font: 700 1.15rem var(--yhc-font-ui); }
.package-id, .diagnostic, .coverage { grid-column: 1 / -1; margin: 0; overflow-wrap: anywhere; font-size: .8rem; }
dl { display: grid; gap: .65rem; margin: 0; }
dl div { display: grid; gap: .18rem; padding-top: .6rem; border-top: 1px solid var(--yhc-line); }
dt { font-size: .75rem; } dd { margin: 0; overflow-wrap: anywhere; font: 600 .8rem var(--yhc-font-mono); }
@media (max-width: 40rem) { .capability-header { flex-direction: column; } .data-status { grid-template-columns: 1fr; } }
.capability-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.capability-actions select { min-height: var(--yhc-control-height); }
.module-section, .notice, .data-status { margin-top: 1rem; }
.module-section h2 { font-size: 1.15rem; }
.capability-details summary { cursor: pointer; color: var(--yhc-blue-action); }
</style>
