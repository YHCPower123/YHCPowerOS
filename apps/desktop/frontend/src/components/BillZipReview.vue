<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ArchivePlanIntent } from '../application/assistantArchivePlan';
import { assistantArchiveCanStart, assistantExplicitLocation, assistantProjectGoal, nonActionableProposal, parentAssistantModel } from '../application/assistantProjectFlow';
import { billArchiveHighestDemand, billZipBilling, billZipSelection, billZipTotal, billZipYears, rankBillZipMeters, type BillZipConfirmation, type BillZipBatchConfirmation, type BillZipReviewData } from '../application/billZipIntake';
import { reviewText } from '../application/billOnline';
import { billNumber } from '../application/couplingBill';
import { billTouMonths } from '../application/couplingBillPeriods';
import { projectAiSeed } from '../application/projectAi';
import type { ProjectAiSeed } from '../application/projectAi';
import { couplingModelLabels, transformerCapacityForAnnualEnergy } from '../application/couplingProjection';
import type { ModelCode } from '../application/couplingTypes';
import WorkspacePreviewDialog from './WorkspacePreviewDialog.vue';
import ProjectMeterBar from '../features/projects/ProjectMeterBar.vue';
import { newProjectBusinessMonth } from '../application/projectCreationDefaults';
import { assistantProjectName } from '../application/assistantProjectName';
import { readPvAssessmentEnergy } from '../application/pvAssistantIntake';
import { completeSingleMeterArchiveLoad,completePerMeterArchiveLoads,perMeterArchiveLoads,hasArchiveLoad,requiresMeasuredLoad } from '../application/singleMeterArchiveLoad';

const props = defineProps<{ data: BillZipReviewData; project: boolean; busy: boolean; error?: string;
  objective: string; archiveIntent?:ArchivePlanIntent|undefined; automatic?:boolean; adoptedKeys?: readonly string[] | undefined; existingModels?: readonly ModelCode[] | undefined; confirmedSettings?:ProjectAiSeed|undefined; confirmedMeters?:readonly BillZipBatchConfirmation['meters'][number][]|undefined }>();
const emit = defineEmits<{ close: []; confirm: [confirmation: BillZipConfirmation]; confirmBatch: [confirmation: BillZipBatchConfirmation]; exportBase:[confirmation:BillZipBatchConfirmation];autoSingle:[confirmation:BillZipConfirmation];autoBatch:[confirmation:BillZipBatchConfirmation] }>();
const seed = props.confirmedSettings ?? (props.archiveIntent
  ? {...projectAiSeed(props.objective),models:['PV','STORAGE'] as ModelCode[]}
  : projectAiSeed(props.objective));
const businessMonth = ref(seed.businessMonth ?? newProjectBusinessMonth());
// A complete business year may span two calendar years. Select it only if
// every source has exactly those twelve months and no alternative range.
const period=computed(()=>{
 if(props.project||!props.data.meters.length||!/^\d{4}-(0[1-9]|1[0-2])$/.test(businessMonth.value))return;
 const months=billTouMonths({businessMonth:businessMonth.value,countryCode:'CN',
   provinceObjectId:null,cityObjectId:null,countyObjectId:null}).slice().sort();
 if(months.length!==12||months[0]!.slice(0,4)===months[11]!.slice(0,4))return;
 if(props.data.meters.every(m=>m.months.length===12&&months.every(v=>m.months.some(row=>row.month===v))))
   return months[0]+' 至 '+months[11];
});
const ranked = computed(() => rankBillZipMeters(props.data.meters,period.value));
const multiple = computed(() => ranked.value.length > 1);
const key = ref(multiple.value ? 'TOTAL' : ranked.value.find(entry => !props.adoptedKeys?.includes(entry.meter.key))?.meter.key ?? '');
const aggregate = computed(() => key.value === 'TOTAL');
const reviewPoints = computed(() => ranked.value.map(row => ({workspaceId:row.meter.key,ordinal:row.ordinal,number:row.meter.number})));
const year = ref('');
const entry = computed(() => ranked.value.find(item => item.meter.key === key.value) ?? ranked.value[0]);
const meter = computed(() => entry.value?.meter);
const years = computed(() => period.value?[period.value]:multiple.value ? [...new Set(ranked.value.flatMap(row=>billZipYears(row.meter)))].sort().reverse() : meter.value ? billZipYears(meter.value) : []);
watch(years, () => {
  if(props.confirmedMeters?.[0])year.value=props.confirmedMeters[0].year;
  else if(!years.value.includes(year.value))year.value = entry.value?.year ?? years.value[0] ?? '';
}, { immediate: true });
const selected = computed(() => meter.value && billZipSelection(meter.value, year.value));
const batchMeters = computed(() => props.confirmedMeters ? [...props.confirmedMeters] : ranked.value.map(row => ({meter:billZipSelection(row.meter,year.value),ordinal:row.ordinal,year:year.value})));
const detailSelections = computed(() => aggregate.value ? batchMeters.value : entry.value&&selected.value ? [{...entry.value,meter:selected.value}] : []);
const total = computed(() => !aggregate.value && selected.value ? billZipTotal(selected.value) : null);
const monthCount = computed(() => aggregate.value ? new Set(batchMeters.value.flatMap(row=>row.meter.months.map(month=>month.month))).size : selected.value?.months.length ?? 0);
const demand = computed(() => selected.value && billArchiveHighestDemand(selected.value));
const billing = computed(() => billZipBilling(selected.value?.months ?? []));
const annualEstimate = computed(() => selected.value?.months.length === 12 && total.value !== null
  ? transformerCapacityForAnnualEnergy(total.value) : null);
const models = ref<ModelCode[]>(props.confirmedSettings?.models ?? (props.project&&props.existingModels ? [...props.existingModels] : seed.models ?? (props.existingModels?.length ? [...props.existingModels] : ['STORAGE'])));
const name = ref(seed.name ?? '');
const explicitLocation=assistantExplicitLocation(props.objective);
const location = ref(explicitLocation??'');
const transformer = ref(seed.transformerKva ?? '');
const modelChoices = Object.entries(couplingModelLabels) as [ModelCode, string][];
const detailsOpen = ref(false);
const includesOcr = computed(() => selected.value?.months.some(month =>
  [...month.sources, ...(month.billingCapacitySources ?? [])].some(source => source.method === 'OCR')));
watch(meter,value=>{
  if(!location.value)location.value=value?.locationText??'';
},{immediate:true});
const proposedTransformer = computed(() => transformer.value.trim());
const validBusinessMonth = computed(() => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(businessMonth.value));
const outsideBillWindow = computed(() => {
  if (props.project || !validBusinessMonth.value || !selected.value) return false;
  const months = billTouMonths({businessMonth:businessMonth.value,countryCode:'CN',
    provinceObjectId:null,cityObjectId:null,countyObjectId:null});
  return (multiple.value?batchMeters.value.flatMap(row=>row.meter.months):selected.value.months).some(row => !months.includes(row.month));
});
const batchSubmitted = ref(false);
watch([()=>props.busy,()=>props.error],([busy,error],[previousBusy])=>{if(!busy&&(previousBusy||error))batchSubmitted.value=false;});
const canConfirm = computed(() => !!selected.value?.months.length && !!models.value.length &&
  (!multiple.value||!batchSubmitted.value&&batchMeters.value.every(row=>row.meter.months.length>0)) &&
  (props.project || (!!location.value.trim() && validBusinessMonth.value && !outsideBillWindow.value && (multiple.value||!proposedTransformer.value ||
    (/^\d+(?:\.\d{1,4})?$/.test(proposedTransformer.value) && Number(proposedTransformer.value) > 0)))));

const goal=props.archiveIntent?'PROPOSAL':assistantProjectGoal(props.objective);
const simple=goal==='PROPOSAL'&&parentAssistantModel(seed.models)&&!props.project;
const missingLocation=ref(!props.data.meters.length||props.data.meters.some(m=>m.locationText?.trim()!==props.data.meters[0]?.locationText?.trim())||
  !props.data.meters[0]?.locationText?.trim()||!!explicitLocation&&explicitLocation!==props.data.meters[0]?.locationText?.trim());
const autoSent=ref(false);
const explicitSeed=projectAiSeed(props.objective);
const exactYear=computed(()=>years.value.length===1&&batchMeters.value.every(row=>new Set(row.meter.months.map(m=>m.month)).size===12));
const resolvedName=computed(()=>{
  const provided=readPvAssessmentEnergy(props.objective);
  const row=batchMeters.value[0];
  const energy=provided?.period ? {period:provided.period,kwh:provided.kwh}
    : !multiple.value&&exactYear.value&&row ? {period:'ANNUAL' as const,kwh:billZipTotal(row.meter)} : null;
  return assistantProjectName({explicit:name.value,customers:batchMeters.value.map(row=>row.meter.customerName),
    location:location.value,energy,fallback:'账单测算'});
});
const billCustomers=computed(()=>[...new Set(batchMeters.value.flatMap(({meter})=>{
  const value=meter.customerName?.trim();return value?[value]:[];
}))]);
const customerConflict=computed(()=>!props.project&&billCustomers.value.length>1);
const sameLocation=computed(()=>!!location.value.trim()&&new Set(batchMeters.value.map(row=>row.meter.locationText?.trim()).filter(Boolean)).size===1
  &&batchMeters.value.every(row=>row.meter.locationText?.trim()===location.value.trim())&&!missingLocation.value);
const measuredReady=computed(()=>!props.project&&!multiple.value&&validBusinessMonth.value&&!!selected.value&&
  !!completeSingleMeterArchiveLoad(props.data,selected.value,businessMonth.value));
// Binding the newly created project does not revoke verified attachment
// evidence. Authorization to auto-adopt remains separately guarded below.
const measuredBatch=computed(()=>(!props.project||!!props.archiveIntent)&&multiple.value&&validBusinessMonth.value
  ?(props.archiveIntent?perMeterArchiveLoads:completePerMeterArchiveLoads)(props.data,businessMonth.value):null);
const perMeterReady=computed(()=>measuredBatch.value?.meters.length===props.data.meters.length);
const anyMeasured=computed(()=>!!measuredBatch.value);
const expectsLoad=computed(()=>hasArchiveLoad(props.data)||requiresMeasuredLoad(props.objective));
const needsMeterLoad=computed(()=>simple&&!multiple.value&&expectsLoad.value&&!measuredReady.value);
const canAutoRun=computed(()=>!props.project&&!props.confirmedSettings&&!props.error&&canConfirm.value&&(props.archiveIntent
 ? !nonActionableProposal(props.objective)&&multiple.value&&years.value.length===1&&sameLocation.value&&billCustomers.value.length===1&&
    !props.data.unreadablePdfs&&!props.data.needsReview?.length&&
    !props.data.attachmentMembers?.images&&!props.data.attachmentMembers?.other&&
    !props.data.excelContent?.candidates.some(c=>!c.duplicateOf&&c.kind!=='LOAD')&&
    (props.archiveIntent==='PRELIMINARY'||props.archiveIntent==='MEASURED_ONLY'&&anyMeasured.value)
 : assistantArchiveCanStart({
 objective:props.objective,models:explicitSeed.models,meterCount:ranked.value.length,
 completePeriods:exactYear.value,verifiedLocation:sameLocation.value,
 unresolvedMaterial:!!(customerConflict.value||props.data.needsReview?.length||props.data.unreadablePdfs||props.data.hourlyLoadIssue
   ||props.data.attachmentMembers?.images||props.data.attachmentMembers?.other
   ||props.data.excelContent?.candidates.some(c=>!c.duplicateOf&&(c.kind!=='LOAD'||c.overlaps.length))),
 loadScope:measuredReady.value||perMeterReady.value?'METER':props.data.hourlyLoad?.scope==='FACTORY_AGGREGATE'?'FACTORY':expectsLoad.value?'UNRESOLVED':'NO_LOAD',
})));
watch([canAutoRun,()=>props.busy,()=>props.automatic],([ready,busy])=>{
 if(!props.automatic||autoSent.value||busy||props.error||props.project)return;
 if(ready){autoSent.value=true;confirm(true);}
 else if(goal==='EXPORT'&&!props.data.needsReview?.length&&validBusinessMonth.value&&!outsideBillWindow.value&&batchMeters.value.length&&year.value&&years.value.length===1){
   autoSent.value=true;exportBase();
 }
},{flush:'post',immediate:true});

function toggleModel(code: ModelCode) {
  models.value = models.value.includes(code) ? models.value.filter(model => model !== code) : [...models.value, code];
}
function exportBase(){
 if(props.project||props.busy||!validBusinessMonth.value||outsideBillWindow.value||!batchMeters.value.length)return;
 emit('exportBase',{meters:batchMeters.value,settings:{...seed,name:resolvedName.value.name,locationText:location.value.trim(),businessMonth:businessMonth.value}});
}
function confirm(auto=false) {
  if (!canConfirm.value || !selected.value || !entry.value || props.busy) return;
  if(multiple.value){
    batchSubmitted.value=true;
    const {transformerKva:_transformer,...commonSeed}=seed;
    const confirmation={meters:batchMeters.value,settings:{...commonSeed,name:resolvedName.value.name,temporaryName:resolvedName.value.temporary||seed.temporaryName===true,
      locationText:location.value.trim(),models:[...models.value],businessMonth:businessMonth.value}};
    if(auto)emit('autoBatch',confirmation);else emit('confirmBatch',confirmation);
    return;
  }
  const confirmation={ meter: selected.value, ordinal: entry.value.ordinal, year: year.value, settings: {
    ...seed, name: resolvedName.value.name,temporaryName:resolvedName.value.temporary||seed.temporaryName===true,
    locationText: location.value.trim(), models: [...models.value],
    ...(businessMonth.value ? { businessMonth: businessMonth.value } : {}),
    ...(proposedTransformer.value ? { transformerKva: proposedTransformer.value } : {}),
  } };
  if(auto)emit('autoSingle',confirmation);else emit('confirm',confirmation);
}

</script>

<template>
  <section class="zip-review" aria-label="电费单识别汇总">
      <h2>{{data.meters.length?'电费单识别汇总':'资料识别汇总'}}</h2>
      <dl aria-label="识别结果">
        <div><dt>账单文件</dt><dd>{{ data.pdfFiles }} 份</dd></div>
        <div><dt>计量点</dt><dd>{{ data.meters.length }} 个</dd></div>

      </dl>
      <p v-if="archiveIntent==='MEASURED_ONLY' && multiple && !perMeterReady" class="zip-review-warning">
        {{anyMeasured?'仅测算已核实独立实测的计量点，其余保留账单。':'暂未核实各表独立实测。本次可保留账单，不会用模拟替代。'}}
      </p>
      <p v-if="data.interrupted" class="zip-review-warning" role="status">{{ data.interrupted }}</p>
      <p v-if="data.unreadablePdfs" class="zip-review-warning" role="status">{{ data.unreadablePdfs }} 份文件未识别到账单，请核对原件。</p>
      <ul v-if="data.needsReview?.length" class="zip-review-warning" aria-label="待人工复核的页面">
        <li v-for="(source, index) in data.needsReview" :key="index">{{ reviewText(source) }}</li>
      </ul>
      <section v-if="data.hourlyLoad" aria-label="逐时负荷核对">
        <dl>
          <div><dt>{{ data.hourlyLoad.scope === 'FACTORY_AGGREGATE' ? '全厂实测负荷' : measuredReady ? '计量点实测负荷' : '逐时实测负荷 · 归属待核对' }}</dt>
            <dd>{{ billNumber(data.hourlyLoad.totalKwh) }} kWh</dd></div>
          <div><dt>覆盖月份</dt><dd>{{ data.hourlyLoad.firstMonth }} 至 {{ data.hourlyLoad.lastMonth }}</dd></div>
        </dl>
        <p v-if="data.hourlyLoad.scope === 'FACTORY_AGGREGATE'" class="zip-review-note">
          {{ data.hourlyLoad.matchedMonths }} 个月逐月与 {{ data.hourlyLoad.meterCount }} 个计量点账单合计一致。
          只用于核对总电量。测算需要每个计量点各自的负荷。
        </p>
        <p v-else-if="!measuredReady" class="zip-review-warning">
          还不能确认这份负荷对应哪个计量点。仅凭电量对得上，不能把它当作该计量点的实测负荷。
          <span v-if="simple">要按实测负荷出方案，请补充有计量点编号的负荷表。</span>
        </p>
      </section>
      <p v-if="needsMeterLoad&&!data.hourlyLoad" class="zip-review-warning">无法确认完整的计量点实测负荷。要按实测出方案，请补充带完整计量点编号的全年负荷表。</p>
      <p v-if="data.hourlyLoadIssue" class="zip-review-warning" role="status">{{ data.hourlyLoadIssue }}</p>
      <p v-if="data.attachmentMembers?.images" class="zip-review-note">另有 {{ data.attachmentMembers.images }} 份图片尚未识别，未计入本次数据或导出。</p>
      <p v-if="data.attachmentMembers?.other" class="zip-review-note">另有 {{ data.attachmentMembers.other }} 份其他附件尚未识别，未计入本次数据或导出。</p>
      <ProjectMeterBar :points="reviewPoints" :scope="key" :busy="busy" :can-manage="false" @select="key=$event"/>
      <p v-if="multiple&&!simple" class="zip-review-note">一次确认全部 {{ranked.length}} 个计量点，归入同一个项目；可切换查看各点，采用后通过计量点管理继续完善。</p>
      <p v-if="ranked.length>1&&!simple&&!period" class="zip-review-note">按 {{ ranked[0]?.year }} 年完整账期的年用电量排序，缺月的计量点排在其后。</p>
      <div v-if="meter && years.length>1" class="zip-review-selectors" role="group" aria-label="账单年份">
        <button v-for="y in years" :key="y" type="button" :aria-pressed="year===y" :disabled="busy||!!confirmedSettings" @click="year=y">{{ y }} 年</button>
      </div>
      <template v-if="selected?.months.length">
        <p v-if="includesOcr" class="zip-review-note">扫描件由 AI 识别，请对照原件核对计量点、账期、电量和计费容量。</p>
        <dl aria-label="所选计量点年度汇总">
          <div><dt>识别账期</dt><dd>{{ year.includes(' 至 ')?year:year+' 年' }} · {{ monthCount }}/12 个月</dd></div>
          <div v-if="aggregate"><dt>用电量合计</dt><dd>未核实各表是否重叠，请分别查看各表电量。</dd></div>
          <div v-else><dt>{{ monthCount === 12 ? '年用电量' : '已识别月份电量' }}</dt><dd>{{ billNumber(total) }} kWh</dd></div>
          <div v-if="!aggregate&&billing.defaultBillingMethod"><dt>计费方式</dt><dd>{{ billing.defaultBillingMethod === 'CAPACITY' ? '容量计费' : '需量计费' }}</dd></div>
          <div v-if="!aggregate&&billing.billingCapacityKva"><dt>账单计费容量</dt><dd>{{ billNumber(billing.billingCapacityKva) }} kVA</dd></div>
          <div v-if="!aggregate&&demand"><dt>最高月度需量</dt><dd>{{ billNumber(demand.peakKw) }} kW</dd>
            <dd class="zip-review-note">{{ demand.months.join('、') }} · 已核实 {{ demand.coverage }}/{{ selected.months.length }} 个月</dd></div>
        </dl>
        <p v-if="confirmedSettings" class="zip-review-note">沿用本批已确认的业务起点 {{businessMonth}} 和模型；重试继续未完成资料，完成后可在项目设置中调整。</p>
        <div v-if="!project" class="zip-project-fields">
          <label v-if="!simple">项目名称<input v-model="name" :disabled="busy" :placeholder="resolvedName.name"></label>
          <label v-if="!simple||missingLocation||error">项目所在地<input v-model="location" :disabled="busy" placeholder="例如：广东省广州市"></label>
          <label v-if="!simple||outsideBillWindow">业务起点<input v-model="businessMonth" type="month" :disabled="busy"></label>
        </div>
        <p v-if="customerConflict" class="zip-review-warning" role="status">
        账单上有不同的用电单位（{{billCustomers.join('、')}}）。若这些计量点确实属于同一个项目，可一起采用；否则请分开提交。
      </p>
      <p v-if="outsideBillWindow" role="alert">业务起点前的 12 个月需覆盖所选账单。</p>
        <div v-if="!simple" class="zip-review-selectors" role="group" aria-label="测算模型">
          <span>测算模型</span>
          <button v-for="[code, label] in modelChoices" :key="code" type="button" :aria-pressed="models.includes(code)"
            :disabled="busy||!!confirmedSettings" @click="toggleModel(code)">{{ label }}</button>
        </div>
        <label v-if="!simple&&!project&&!multiple">已知变压器容量（kVA）<input v-model="transformer" :disabled="busy" inputmode="decimal" :placeholder="billing.billingCapacityKva ? '账单容量 '+billing.billingCapacityKva : '可留空，由年用电量估算'"></label>
        <p v-if="!simple && !project && !multiple && !proposedTransformer && !billing.billingCapacityKva" class="zip-review-note">
          <template v-if="annualEstimate">系统预估 {{ billNumber(annualEstimate) }} kVA，待核实。</template>
          <template v-else>采用账单并模拟全年用电量后自动估算容量。</template>
          估算按年用电量（万 kWh）× 3.5 向上取容量档位。
        </p>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="selected?.months.some(row=>row.bandKwh.some(value=>value!==null))" class="zip-review-note">账单分档按原值保留。</p>
      <footer>
        <button v-if="!project && selected?.months.length" data-material-export type="button" :disabled="busy || !validBusinessMonth || outsideBillWindow" @click="exportBase">导出基础数据</button>
        <button v-if="selected?.months.length" type="button" aria-haspopup="dialog" @click="detailsOpen=true">查看逐月明细</button>
        <div class="zip-review-actions">
        <button type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button v-if="selected?.months.length && goal!=='EXPORT' && !needsMeterLoad && (!autoSent||error)" class="zip-review-primary" type="button" :disabled="busy || !canConfirm" @click="confirm()">
          {{ customerConflict ? '确认属于同一项目并采用' : multiple ? (project?'确认全部计量点账单并采用':archiveIntent==='PRELIMINARY'?'确认账单并继续光储初测':!archiveIntent&&simple&&seed.models?.length===2&&seed.models.includes('PV')&&seed.models.includes('STORAGE')?'确认账单并逐表测算':archiveIntent==='MEASURED_ONLY'&&anyMeasured?'确认账单并按独立实测计算':simple&&!perMeterReady?'仅保存各计量点账单':data.excelContent?'确认全部账单，创建项目':'确认全部资料，创建项目') : project ? '确认资料并采用到计量点' : '确认资料与模型，创建项目' }}
        </button>
        </div>
      </footer>
  </section>
  <WorkspacePreviewDialog :open="detailsOpen" title="逐月账单明细" @request-close="detailsOpen=false">
    <div v-if="detailsOpen && selected?.months.length" class="zip-review-details">
      <section v-for="detail in detailSelections" :key="detail.meter.key">
        <h3>计量点 {{detail.ordinal}} · 尾号 {{ detail.meter.suffix }} · {{ year.includes(' 至 ')?year:year+' 年' }}</h3>
        <p>单价是每度电的到户价；账单单列的基金附加已经加进去。「—」表示未识别或该期不适用。</p>
        <table>
          <thead><tr><th>账单月</th><th>总电量 kWh</th><th v-for="band in ['尖','峰','平','谷','深谷']" :key="band">{{ band }} · kWh / 元每 kWh</th><th>计费方式</th><th>计费容量 kVA</th><th>最大需量 kW</th><th>来源</th></tr></thead>
          <tbody>
            <tr v-for="row in detail.meter.months" :key="row.month">
              <th>{{ row.month }}</th><td>{{ billNumber(row.totalKwh) }}</td>
              <td v-for="(value, index) in row.bandKwh" :key="index">{{ billNumber(value) || '—' }} / {{ row.bandPrices[index] ?? '—' }}</td>
              <td>{{ row.basicChargeMethod === 'CAPACITY' ? '容量计费' : row.basicChargeMethod === 'DEMAND' ? '需量计费' : '—' }}</td>
              <td :title="row.billingCapacitySources?.map(source => (source.file || 'PDF')+' 第 '+source.page+' 页').join('、')">{{ billNumber(row.billingCapacityKva ?? null) || '—' }}</td>
              <td>{{ billNumber(row.maxDemandKw ?? null) || '—' }}</td>
              <td><div v-for="(source, index) in row.sources" :key="index">{{ source.file || 'PDF' }} 第 {{ source.page }} 页<span v-if="source.method === 'OCR'"> · AI 识别</span></div></td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
  </WorkspacePreviewDialog>
</template>

<style scoped>
.zip-review { margin-block-start: .4rem; padding: 1rem; border: 1px solid var(--approved-line); border-radius: 14px; background: #fff; }
.zip-review h2 { margin: 0 0 .75rem; font-size: 1.15em; }
.zip-review dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); gap: .5rem; margin: .75rem 0; }
.zip-review dl div { padding: .55rem .7rem; background: var(--yhc-surface-tint, #edf4f8); border-radius: 8px; }
.zip-review dt, .zip-review-note { font-size: .88em; color: #47647b; }
.zip-review dd { margin: .15rem 0 0; font-weight: 650; }
.zip-review dd.zip-review-note { font-weight: 400; }
.zip-review-selectors, .zip-review footer { display: flex; flex-wrap: wrap; gap: .55rem .75rem; align-items: center; }
.zip-review label { display: inline-flex; align-items: center; gap: .5rem; }
.zip-review-selectors button, .zip-review footer button, .zip-review input:not([type=checkbox]) { font: inherit; color: inherit; background: #fff; border: 1px solid var(--approved-line); border-radius: 8px; padding: .45rem .65rem; }
.zip-review-selectors button[aria-pressed=true] { background:#e4f0f9; border-color:#6ca0c6; color:#174e79; font-weight:650; }
.zip-review-selectors button:disabled { opacity:.55; }
.zip-project-fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr)); gap:.6rem; margin-block:.75rem; }
.zip-project-fields label { align-items:stretch; flex-direction:column; }
.zip-review-selectors + label { margin-block:.65rem; }
.zip-review footer { margin-top: .85rem; }
.zip-review footer .zip-review-primary { background: #155b8d; color: #fff; border-color: #155b8d; }
.zip-review footer button:disabled { opacity: .55; }
.zip-review-warning { color: #855018; }
.zip-review [role="alert"] { color: #a32625; }
.zip-review-details { overflow-x: auto; }
.zip-review-details table { width: 100%; border-collapse: collapse; }
.zip-review-details th, .zip-review-details td { padding: .5rem; border: 1px solid var(--approved-line); text-align: right; white-space: nowrap; }
.zip-review-details thead { background: var(--yhc-surface-tint, #eff5f9); }
.zip-review-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:.55rem;margin-inline-start:auto;max-width:100%}
.zip-review-actions .zip-review-primary{background:#155b8d;color:white}
</style>
