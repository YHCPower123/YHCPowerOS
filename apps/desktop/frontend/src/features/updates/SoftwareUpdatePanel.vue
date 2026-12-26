<script setup lang="ts">
import { shownVersion } from '../../../../../../packages/domain/src/version';
import { computed, onMounted, ref } from 'vue';
import type { SoftwareUpdateWorkflow } from '../../application/softwareUpdateWorkflow';

const props = defineProps<{
  software: Pick<SoftwareUpdateWorkflow, 'currentVersion' | 'candidate' | 'status' | 'lastError'> | null;
  busy: boolean;
  failed: boolean;
  activity: string;
  dataMessage: string;
  appliedCategories: readonly string[];
  methodsUnavailable: boolean;
}>();
const emit = defineEmits<{ close: []; check: []; install: [] }>();
const panel = ref<HTMLElement | null>(null);
const categoryLabels: Record<string, string> = {
  GEO_GRID: '行政区与实际电价区域',
  TOU_PERIOD: '分时时段',
  PROXY_TARIFF: '代理购电价',
  RETAIL_TOU_TARIFF: '零售电价',
  REALTIME_TARIFF: '实时电价',
  WEATHER_RESOURCE: '气象与资源',
  LOAD_POLICY: '负荷配置',
  PRODUCT_CATALOG: '产品',
  COUPLED_PARAMETER_SUITE: '项目测算参数',
  MECHANISM_PRICE: '机制电价',
  ESG_MARKET_REFERENCE: '碳市场参考数据',
  PROXY_TARIFF_RULE: '分时电价算法',
  OPTIMIZATION_ANALYSIS_PLUGIN: '寻优分析',
  FINANCIAL_CALCULATION_PLUGIN: '财务测算',
};
const softwareMessage = computed(() => {
  const software = props.software;
  if (!software) return '当前版本需要手动下载安装包更新。';
  if (software.lastError) return software.lastError;
  if (software.status === 'current') return '当前已是最新版本。';
  if (software.status === 'downloaded') return '已下载，重启后生效。';
  return '';
});
function key(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.software?.status !== 'installing') {
    event.preventDefault();
    emit('close');
  }
  if (event.key === 'Tab') {
    const controls = Array.from(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
}
onMounted(() => panel.value?.querySelector<HTMLElement>('button')?.focus());
</script>

<template>
  <div class="update-backdrop" @click.self="software?.status !== 'installing' && emit('close')">
    <section ref="panel" class="software-update-panel" role="dialog" aria-modal="true" aria-labelledby="software-update-title" @keydown="key">
      <header>
        <h2 id="software-update-title">更新结果</h2>
        <button type="button" aria-label="关闭更新结果" :disabled="software?.status === 'installing'" @click="emit('close')">×</button>
      </header>
      <p v-if="busy" role="status">{{ activity }}</p>
      <section aria-labelledby="data-section-title">
        <h3 id="data-section-title">数据与配置</h3>
        <p v-if="dataMessage" data-data-result role="status">{{ dataMessage }}</p>
        <ul v-if="appliedCategories.length" data-updated-categories aria-label="已更新的数据分类">
          <li v-for="category in appliedCategories" :key="category">{{ categoryLabels[category] ?? category }}</li>
        </ul>
        <p v-if="methodsUnavailable" data-method-support>部分测算方法暂时没有更新。</p>
      </section>
      <section aria-labelledby="software-section-title">
        <h3 id="software-section-title">桌面软件</h3>
        <p v-if="software?.currentVersion">当前版本 {{ shownVersion(software.currentVersion) }}</p>
        <p v-if="software?.candidate && software.status !== 'failed'">新版本 {{ shownVersion(software.candidate.version) }}</p>
        <p v-if="softwareMessage" data-software-result role="status">{{ softwareMessage }}</p>
        <p v-if="software?.candidate?.notes && software.status === 'downloaded'" class="release-notes">{{ software.candidate.notes }}</p>
      </section>
      <footer>
        <button type="button" data-check-updates :disabled="busy" @click="emit('check')">{{ failed ? '重试更新' : '重新检查' }}</button>
        <button v-if="software?.status === 'downloaded' || software?.status === 'installing'" type="button" class="primary"
          data-software-install :disabled="busy" @click="emit('install')">重启升级</button>
      </footer>
    </section>
  </div>
</template>
<style scoped>
.update-backdrop{position:fixed;inset:0;z-index:1000;background:rgb(8 30 49 / .3);display:flex;justify-content:center;align-items:center;padding:24px;}
.software-update-panel{width:min(440px,100%);max-height:calc(100vh - 48px);overflow:auto;background:var(--product-white,white);color:var(--approved-ink);border:1px solid var(--approved-line);border-radius:14px;padding:20px;box-shadow:0 12px 36px rgb(8 30 49 / .18);font-size:var(--desktop-font-body);}
header{display:flex;align-items:center;justify-content:space-between;}h2{font-size:var(--desktop-font-section);margin:0;}h3{font-size:var(--desktop-font-subheading);margin:0 0 12px;}p{margin:8px 0;line-height:1.5;}section section{padding:20px 0;border-bottom:1px solid var(--approved-line);}button{font:inherit;color:var(--approved-blue);background:var(--product-white,white);border:1px solid var(--approved-line);border-radius:9px;padding:10px 14px;min-height:44px;cursor:pointer;}button.primary{background:var(--approved-blue);color:var(--product-white,white);border-color:var(--approved-blue);}button:focus-visible{outline:2px solid var(--approved-blue);outline-offset:3px;}button:disabled{opacity:.6;cursor:default;}.software-update-panel > header > button{width:44px;font-size:var(--desktop-font-metric);}footer{padding-top:16px;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;}.release-notes{white-space:pre-wrap;overflow-wrap:anywhere;}ul{margin:8px 0;padding-left:1.5rem;}li+li{margin-top:4px;}
@media(max-width:760px){.update-backdrop{padding:12px;}.software-update-panel{max-height:calc(100vh - 24px);}}
</style>
