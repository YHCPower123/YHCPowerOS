<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { listV5TariffChoices, publishV5TariffChoice, type V5TariffChoice, type V5TariffChoicePage } from "../../api/catalogImport";

const props = defineProps<{ candidateId: string; actorId: string; year: string; month: string }>();
const emit = defineEmits<{ published: [releaseId: string] }>();
const page = ref(1);
const data = ref<V5TariffChoicePage | null>(null);
const loading = ref(false);
const publishing = ref(false);
const error = ref("");
const success = ref("");
const selected = ref<V5TariffChoice | null>(null);
const selectedRowKey = ref("");
const componentChoices = ref<Record<string, number | "">>({});
const confirming = ref(false);
let requestNumber = 0;
let abortController: AbortController | null = null;

async function load() {
  const current = ++requestNumber;
  abortController?.abort();
  const controller = new AbortController();
  abortController = controller;
  loading.value = true;
  error.value = "";
  try {
    const result = await listV5TariffChoices(props.candidateId, {
      page: page.value, pageSize: 12,
      ...(props.year ? { year: Number(props.year) } : {}),
      ...(props.month ? { month: Number(props.month) } : {}),
    }, props.actorId, fetch, controller.signal);
    if (current === requestNumber) data.value = result;
  } catch (cause) {
    if (current === requestNumber && !(cause instanceof DOMException && cause.name === "AbortError")) {
      error.value = cause instanceof Error ? cause.message : "待选电价读取失败。";
    }
  } finally {
    if (current === requestNumber) loading.value = false;
  }
}

watch(() => [props.candidateId, props.year, props.month], () => {
  page.value = 1;
  selected.value = null;
  confirming.value = false;
  success.value = "";
  void load();
}, { immediate: true });

function select(item: V5TariffChoice) {
  selected.value = item;
  selectedRowKey.value = "";
  componentChoices.value = {};
  confirming.value = false;
  success.value = "";
}

const selectedComponents = computed(() => Object.fromEntries(
  Object.entries(componentChoices.value).filter((entry): entry is [string, number] => typeof entry[1] === "number"),
));
const mainSource = computed(() => selected.value?.rowOptions.find(option => option.rowKey === (
  selected.value?.mainPriceConflict ? selectedRowKey.value : selected.value?.publishedRowKey
)) ?? null);
const chosenComponents = computed(() => selected.value?.pendingComponentCodes.flatMap(code => {
  const index = selectedComponents.value[code];
  const option = selected.value?.componentOptions[code]?.find(item => item.index === index);
  return option ? [{ code, ...option }] : [];
}) ?? []);
const remainingComponents = computed(() => selected.value?.pendingComponentCodes.filter(code => !(code in selectedComponents.value)) ?? []);
const canConfirm = computed(() => !!selected.value &&
  (!selected.value.mainPriceConflict || !!selectedRowKey.value) &&
  (selected.value.mainPriceConflict || Object.keys(selectedComponents.value).length > 0));

function nextPage(value: number) {
  page.value = value;
  selected.value = null;
  confirming.value = false;
  void load();
}

async function publish() {
  if (!selected.value || !data.value || !canConfirm.value || publishing.value) return;
  const choice = selected.value;
  const candidateRevision = data.value.candidateRevision;
  publishing.value = true;
  error.value = "";
  try {
    const result = await publishV5TariffChoice(props.candidateId, {
      candidateRevision, businessKey: choice.businessKey,
      expectedPublicationRevision: choice.publicationRevision,
      selectedRowKey: choice.mainPriceConflict ? selectedRowKey.value : null,
      componentChoices: selectedComponents.value,
    }, props.actorId);
    confirming.value = false;
    selected.value = null;
    success.value = `已发布 ${choice.priceAreaName} · ${choice.billingPeriod}。${result.pendingComponentCodes.length ? `仍有 ${result.pendingComponentCodes.length} 项组成价格待选。` : "这一条已处理完。"}`;
    emit("published", result.releaseId);
    await load();
  } catch (cause) {
    confirming.value = false;
    error.value = cause instanceof Error ? cause.message : "发布失败，请刷新待选项后重试。";
  } finally {
    publishing.value = false;
  }
}

const tierLabels: Readonly<Record<string, string>> = { SHARP: "尖", PEAK: "峰", FLAT: "平", VALLEY: "谷", DEEP_VALLEY: "深谷" };
function priceText(prices: Readonly<Record<string, string | null>>): string {
  return Object.entries(tierLabels).map(([key, label]) => `${label} ${prices[key] ?? "空"}`).join(" · ");
}
</script>

<template>
  <section class="v5-review" aria-label="V5 电价冲突待选" data-v5-tariff-disputes>
    <div class="review-head">
      <div><h3>有多份来源的电价</h3><p>不同来源的价格不一致时，在这里选择用哪一份。</p></div>
      <span class="count">{{ loading ? "读取中" : `${data?.total ?? 0} 条待选` }}</span>
    </div>
    <p v-if="error" class="feedback error" role="alert">{{ error }} <button type="button" @click="load">重新读取</button></p>
    <p v-if="success" class="feedback success" role="status">{{ success }}</p>
    <p v-if="!loading && !error && data?.total === 0" class="empty">当前筛选范围没有待选冲突。</p>
    <div v-if="data?.items.length" class="review-grid">
      <div class="choice-list" aria-label="待选业务记录">
        <button v-for="item in data.items" :key="item.businessKey" type="button" class="choice-item"
          :class="{ active: selected?.businessKey === item.businessKey }" :aria-pressed="selected?.businessKey === item.businessKey" @click="select(item)">
          <strong>{{ item.priceAreaName }} · {{ item.billingPeriod }}</strong>
          <small>{{ item.mainPriceConflict ? "主价格待选" : "主价格已确定" }}<span v-if="item.pendingComponentCodes.length"> · 组成项 {{ item.pendingComponentCodes.length }} 项待选</span></small>
        </button>
      </div>
      <div v-if="selected" class="choice-detail">
        <h4>{{ selected.priceAreaName }} · {{ selected.billingPeriod }}</h4>
        <fieldset v-if="selected.mainPriceConflict">
          <legend>选择一份主价格来源</legend>
          <label v-for="option in selected.rowOptions" :key="option.rowKey" class="option">
            <input v-model="selectedRowKey" type="radio" name="v5-main-price" :value="option.rowKey" />
            <span><strong>{{ priceText(option.pricesCnyPerKwh) }}</strong><small>容量 {{ option.capacityPriceCnyPerKvaMonth ?? "空" }} · 需量 {{ option.demandPriceCnyPerKwMonth ?? "空" }}<br/>来源 {{ option.sourceLocator }}</small></span>
          </label>
        </fieldset>
        <div v-else class="determined">主价格已发布，请选择下面还不一致的组成项。<span v-if="mainSource"><br/>当前主价：{{ priceText(mainSource.pricesCnyPerKwh) }}<br/>来源：{{ mainSource.sourceLocator }}</span></div>
        <fieldset v-for="code in selected.pendingComponentCodes" :key="code">
          <legend>组成项 {{ code }}</legend>
          <label class="option"><input v-model="componentChoices[code]" type="radio" :name="`v5-component-${code}`" value=""/>暂不选择，保持待选</label>
          <label v-for="option in selected.componentOptions[code]" :key="`${code}-${option.index}`" class="option">
            <input v-model="componentChoices[code]" type="radio" :name="`v5-component-${code}`" :value="option.index" />
            <span><strong>{{ option.energyPrice }}</strong><small>来源 {{ option.sourceLocator }}</small></span>
          </label>
        </fieldset>
        <button class="primary" type="button" :disabled="!canConfirm || publishing" @click="confirming = true">发布所选价格</button>
      </div>
      <div v-else class="choice-detail empty">请选择左边的一条，再决定用哪个来源。</div>
    </div>
    <div v-if="data && data.total > data.pageSize" class="pagination">
      <button type="button" :disabled="loading || page <= 1" @click="nextPage(page - 1)">上一页</button>
      <span>第 {{ page }} / {{ Math.ceil(data.total / data.pageSize) }} 页</span>
      <button type="button" :disabled="loading || page * data.pageSize >= data.total" @click="nextPage(page + 1)">下一页</button>
    </div>
    <div v-if="confirming && selected" class="confirm-backdrop" @click.self="confirming = false">
      <div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="v5-confirm-title">
        <h4 id="v5-confirm-title">确认发布</h4>
        <p>只发布 {{ selected.priceAreaName }} · {{ selected.billingPeriod }} 这一条的所选价格，不改动其他地区或月份。</p>
        <div v-if="mainSource" class="confirmation-values"><strong>{{ selected.mainPriceConflict ? "本次选定主价" : "保持已发布的主价格" }}</strong><p>{{ priceText(mainSource.pricesCnyPerKwh) }} · 容量 {{ mainSource.capacityPriceCnyPerKvaMonth ?? "空" }} · 需量 {{ mainSource.demandPriceCnyPerKwMonth ?? "空" }}</p><small>来源：{{ mainSource.sourceLocator }}</small></div>
        <div v-for="item in chosenComponents" :key="item.code" class="confirmation-values"><strong>本次选定 {{ item.code }}：{{ item.energyPrice }}</strong><small>来源：{{ item.sourceLocator }}</small></div>
        <p>仍待选组成项：{{ remainingComponents.length ? remainingComponents.join("、") : "无" }}。</p>
        <div class="dialog-actions"><button type="button" :disabled="publishing" @click="confirming = false">取消</button><button type="button" class="primary" :disabled="publishing" @click="publish">{{ publishing ? "正在发布…" : "确认发布" }}</button></div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.v5-review { margin: 12px 0; padding: 14px; border: 1px solid #cddfea; border-radius: 12px; background: #f7fbff; color: #173452; font-size: 13px; }
.review-head { display: flex; align-items: start; justify-content: space-between; gap: 16px; }
h3,h4,p { margin: 0; } h3 { font-size: 16px; } h4 { font-size: 14px; }
.review-head p { margin-top: 4px; color: #61758c; }.count { white-space: nowrap; font-weight: 700; color: #195886; }
.review-grid { display: grid; grid-template-columns: minmax(220px, 26%) minmax(0, 1fr); gap: 12px; margin-top: 12px; }
.choice-list { max-height: 420px; overflow: auto; border: 1px solid #dbe7f0; border-radius: 8px; background: white; }
.choice-item { display: block; width: 100%; padding: 10px 12px; border: 0; border-bottom: 1px solid #e3edf4; background: white; text-align: left; cursor: pointer; color: inherit; }
.choice-item:hover,.choice-item.active { background: #eaf4fb; }.choice-item strong,.choice-item small { display: block; }.choice-item small { margin-top: 3px; color: #61758c; }
.choice-detail { max-height: 560px; overflow: auto; padding: 12px; border: 1px solid #dbe7f0; border-radius: 8px; background: white; }
.identity { margin: 4px 0 10px; color: #6b7d90; font-size: 11px; overflow-wrap: anywhere; }
fieldset { margin: 10px 0; padding: 8px; border: 1px solid #dce8f2; border-radius: 8px; } legend { padding: 0 5px; font-weight: 700; }
.option { display: flex; gap: 8px; align-items: start; padding: 7px; border-bottom: 1px solid #edf2f6; cursor: pointer; }.option:last-child { border: 0; }
.option input { margin-top: 3px; }.option small { display: block; margin-top: 3px; color: #667d91; overflow-wrap: anywhere; }
.determined,.empty { padding: 12px; color: #61758c; }.feedback { margin-top: 8px; padding: 8px; border-radius: 6px; }.feedback.error { background: #fff2ef; color: #a52e2e; }.feedback.success { background: #e7f6ee; color: #11634b; }
button { min-height: 30px; border: 1px solid #c9dce9; border-radius: 6px; background: white; color: #1e547e; cursor: pointer; } button:disabled { opacity: .55; cursor: not-allowed; }
button.primary { padding: 6px 12px; border-color: #165a91; background: #165a91; color: white; }
.pagination,.dialog-actions { display: flex; gap: 8px; align-items: center; justify-content: flex-end; margin-top: 10px; }
.confirm-backdrop { position: fixed; z-index: 200; inset: 0; display: grid; place-items: center; background: #071b3180; }
.confirm-dialog { width: min(520px, calc(100vw - 32px)); padding: 22px; border-radius: 12px; background: white; box-shadow: 0 20px 60px #071b3133; }.confirm-dialog p { margin-top: 10px; line-height: 1.5; }
.confirmation-values { margin-top: 10px; padding: 9px; border: 1px solid #dbe7f0; border-radius: 6px; background: #f7fbff; overflow-wrap: anywhere; }.confirmation-values p { margin-top: 3px; }.confirmation-values small { color: #61758c; }
@media (max-width: 800px) { .review-grid { grid-template-columns: 1fr; }.choice-list { max-height: 190px; } }
</style>
