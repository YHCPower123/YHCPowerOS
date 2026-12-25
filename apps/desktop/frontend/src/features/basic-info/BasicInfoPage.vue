<script setup lang="ts">
import { readAgencyPrice } from "../../application/billAgencyPrice";
import { ref } from "vue";
import type { SelectedPriceValue } from "../../application/workingDraft";

const props = withDefaults(defineProps<{ projectName: string; draftAvailable: boolean; draftBusy: boolean; draftDirty: boolean; draftPersisted: boolean; draftMessage: string;
  scopeLabel?: string; geoLabel?: string; touLabel?: string; tariffLabel?: string; countryCode?: string;
  tariffSelection?: SelectedPriceValue | null; retailSelection?: SelectedPriceValue | null; attachAvailable?: boolean; attachMessage?: string }>(), {
  scopeLabel: "未放入项目的草稿", geoLabel: "未选择", touLabel: "未选择", tariffLabel: "未选择", countryCode: "CN",
  tariffSelection: null, retailSelection: null, attachAvailable: false, attachMessage: "",
});
const emit = defineEmits<{ "update:projectName": [value: string]; "save-draft": []; "open-info-dialog": []; "attach-draft": [] }>();
const billViews = ["电量信息", "电价信息", "生产排班", "分时时段", "现货实时电价"] as const;
const activeBillView = ref<(typeof billViews)[number]>("电量信息");
function exact(value: unknown): string { return value === null || value === undefined ? "未提供" : value === "" ? "原资料留空" : String(value); }
</script>

<template>
  <section class="basic-info-page" aria-label="基础信息">
    <section class="expert-summary-card" aria-labelledby="project-summary-title">
      <div class="expert-summary-heading">
        <div><small>{{ props.draftDirty || !props.draftPersisted ? '尚未保存' : '已保存' }}</small><h1 id="project-summary-title">项目信息</h1></div>
        <span>{{ props.scopeLabel === '未放入项目的草稿' ? '未进入项目' : '当前项目' }}</span>
      </div>
      <div class="expert-summary-fields">
        <label>项目名称<input aria-label="项目名称" :value="props.projectName" :disabled="props.draftBusy" @input="emit('update:projectName', ($event.target as HTMLInputElement).value)" placeholder="输入项目名称" /></label>
        <p role="status">{{ props.draftMessage }}</p>
        <p>实际电价区域：{{ props.geoLabel }} · 分时时段：{{ props.touLabel }} · {{ props.retailSelection?.schemaVersion === '2.0.0' ? '居民阶梯电价' : props.countryCode === 'VN' ? '零售分时电价' : '代理购电价' }}：{{ props.tariffLabel }}</p>
        <p v-if="props.countryCode === 'CN' && props.tariffSelection">{{ props.tariffSelection.source === 'PERSONAL' ? '我的代理购电价' : '平台代理购电价' }}：{{ exact(readAgencyPrice(props.tariffSelection.data)) }} {{ exact(props.tariffSelection.data.energyUnit) }} · 适用年月 {{ exact(props.tariffSelection.data.billingPeriod) }}</p>
        <p v-if="props.retailSelection?.schemaVersion === '2.0.0'">居民阶梯电价：{{ exact(props.retailSelection.data.displayName) }} · {{ exact(props.retailSelection.source === 'PLATFORM' ? props.retailSelection.selectionContext?.month : null) }} · {{ exact(props.retailSelection.data.energyUnit) }}</p>
        <p v-if="props.countryCode === 'VN' && props.retailSelection?.schemaVersion === '1.0.0'">平台零售分时电价：{{ exact(props.retailSelection.data.voltageBandLabel) }} · {{ exact(props.retailSelection.data.billingPeriod) }} · {{ exact(props.retailSelection.data.energyUnit) }}</p>
        <p>当前可保存资料；全年模拟暂不可用。</p>
      </div>
      <div class="basic-info-actions"><button type="button" data-action="open-project-info" :disabled="props.draftBusy" @click="emit('open-info-dialog')">修改/编辑信息</button><button v-if="props.attachAvailable" type="button" data-action="attach-unassigned" :disabled="props.draftBusy" @click="emit('attach-draft')">关联到当前项目</button></div>
      <p v-if="props.attachMessage" role="status">{{ props.attachMessage }}</p>
      <button type="button" class="primary-action" :disabled="!props.draftAvailable || props.draftBusy" :title="props.draftAvailable ? '当前仅保存资料，不生成模拟' : '当前无法保存草稿'" @click="emit('save-draft')">保存资料</button>
    </section>

    <section class="info-panel bill-overview-panel" aria-labelledby="bill-overview-title">
      <div class="expert-panel-heading"><div><h2 id="bill-overview-title">电费单信息</h2><p>账单资料待录入</p></div><button type="button" class="primary-action" disabled>电费单录入</button></div>
      <div class="bill-overview-tabs approved-tab-strip" role="tablist" aria-label="电费单信息视图">
        <button v-for="tab in billViews" :key="tab" type="button" role="tab" :aria-selected="activeBillView === tab" @click="activeBillView = tab">{{ tab }}</button>
      </div>
      <div class="expert-empty-state" role="status"><b>{{ activeBillView }}</b><span>暂无数据。</span></div>
    </section>

    <section class="info-panel load-overview-panel" aria-labelledby="load-overview-title">
      <div class="expert-panel-heading"><div><h2 id="load-overview-title">负荷概览</h2><p>依据已确认的项目负荷资料展示</p></div></div>
      <div class="expert-empty-state" role="status">未录入负荷数据，不显示模拟曲线。</div>
    </section>
  </section>
</template>
