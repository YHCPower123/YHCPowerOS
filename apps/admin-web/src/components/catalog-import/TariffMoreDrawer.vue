<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import { abandonTariffChange, prepareTariffCreate, prepareTariffEdit, publishTariffChange, setTariffRowStopped, tariffChanges,
  tariffDimensionFields, tariffErrorText, tariffFieldGroups, tariffFormIssue, tariffFormValues, tariffSourceTextFields,
  type NewTariffTarget, type PreparedTariffChange, type TariffFormValues } from "../../lib/tariffRowMaintenance";

type PriceGroup = { row: Record<string, unknown>; sources: Record<string, unknown>[] };
export type TariffDrawerMode = "VIEW" | "EDIT" | "STOP" | "CREATE";
const props = defineProps<{ month: string; groups: PriceGroup[]; mode?: TariffDrawerMode | undefined; countryCode?: string | undefined; actorId?: string | undefined;
  createTarget?: NewTariffTarget | undefined; createSeed?: Readonly<Record<string, unknown>> | undefined }>();
const emit = defineEmits<{ close: []; published: []; stopped: [] }>();

const dimensionOptions: Readonly<Record<string, readonly string[]>> = {
  userCategory: ["工商业用电", "大工业用电"], userType: ["常规代理购电", "1.5倍代理购电"], billingMode: ["单一制", "两部制"], voltageLevel: [],
};
const closeButton = ref<HTMLButtonElement | null>(null);
const mode = ref<TariffDrawerMode>("VIEW");
const active = ref<Record<string, unknown> | null>(null);
const original = ref<TariffFormValues>({});
const form = ref<TariffFormValues>({});
const sourceLocator = ref("");
const areaObjectId = ref(props.createTarget?.areas.length === 1 ? props.createTarget.areas[0]!.objectId : "");
const createArea = computed(() => props.createTarget?.areas.find(area => area.objectId === areaObjectId.value) ?? null);
const prepared = ref<PreparedTariffChange | null>(null);
const busy = ref(false);
const error = ref("");
const status = ref("");

const maintainable = computed(() => Boolean(props.actorId && props.countryCode));
const dirty = computed(() => (mode.value === "EDIT" || mode.value === "CREATE") && tariffChanges(original.value, form.value).length > 0);
const title = computed(() => ({ VIEW: "电价明细", EDIT: "修改电价", STOP: "停用电价", CREATE: "新增电价" })[mode.value]);
const textFields = computed(() => active.value?.sourceWorkbookSha256 ? tariffSourceTextFields : []);

function show(value: unknown) { return value === null || value === undefined || value === "" ? "-" : String(value); }
function publishedAt(value: unknown) {
  const date = new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}
function resetMessages() { error.value = ""; status.value = ""; }
function open(next: TariffDrawerMode, row: Record<string, unknown> | null) {
  resetMessages(); prepared.value = null; mode.value = next; active.value = row;
  if (next === "EDIT" && row) { original.value = tariffFormValues(row); form.value = { ...original.value }; }
  if (next === "CREATE") {
    // Only the classification is carried over. Prices always start empty.
    const { userCategory, userType, billingMode, voltageLevel, taxIncluded } = props.createSeed ?? {};
    original.value = tariffFormValues({ userCategory, userType, billingMode, voltageLevel, taxIncluded }); form.value = { ...original.value };
  }
}
const singleRow = props.groups.length === 1 ? props.groups[0]!.row : null;
if (props.mode === "CREATE" && maintainable.value && props.createTarget) open("CREATE", null);
else if ((props.mode === "EDIT" || props.mode === "STOP") && maintainable.value && singleRow) open(props.mode, singleRow);
onMounted(() => { void nextTick(() => closeButton.value?.focus()); });
function setField(code: string, event: Event) { form.value = { ...form.value, [code]: (event.target as HTMLInputElement).value }; resetMessages(); }
function optionsFor(code: string) {
  const current = original.value[code];
  const options = dimensionOptions[code] ?? [];
  return current && options.length && !options.includes(current) ? [current, ...options] : options;
}

async function run(task: () => Promise<void>, fallback: string) {
  busy.value = true; resetMessages();
  try { await task(); } catch (cause) { error.value = tariffErrorText(cause, fallback); } finally { busy.value = false; }
}
const withoutTimePrices = computed(() => ["SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY"].every(code => !form.value[code]?.trim()));
async function review() {
  const actorId = props.actorId;
  if (!actorId || !props.countryCode || busy.value) return;
  const issue = tariffFormIssue(form.value);
  if (issue) { error.value = issue; return; }
  if (mode.value === "CREATE" && !createArea.value) { error.value = "请选择实际电价区域。"; return; }
  if (mode.value === "CREATE" && !sourceLocator.value.trim()) { error.value = "请填写依据，例如电网公告名称或链接。"; return; }
  const row = active.value, area = createArea.value, countryCode = props.countryCode;
  await run(async () => {
    if (mode.value === "CREATE" && area) prepared.value = await prepareTariffCreate(countryCode, props.month, area, form.value, sourceLocator.value, actorId);
    else if (row) prepared.value = await prepareTariffEdit(countryCode, row, form.value, actorId);
  }, "没有保存成功，原来的电价没有改变。请稍后重试。");
}
async function backToForm() {
  const change = prepared.value;
  if (!change || !props.actorId) return;
  await run(async () => { await abandonTariffChange(change, props.actorId!); prepared.value = null; }, "草稿没有清除成功，原来的电价没有改变。请重试。");
}
async function publish() {
  const change = prepared.value;
  if (!change || !props.actorId || busy.value) return;
  await run(async () => { await publishTariffChange(change, props.actorId!); prepared.value = null; original.value = { ...form.value }; emit("published"); },
    "发布没有成功，原来的电价没有改变。请返回后重试。");
}
async function stop() {
  const row = active.value;
  if (!row || !props.actorId || !props.countryCode || busy.value) return;
  await run(async () => { await setTariffRowStopped(props.countryCode!, row, true, props.actorId!); emit("stopped"); }, "停用没有成功，原来的电价没有改变。");
}
async function requestClose() {
  if (busy.value) return;
  if (prepared.value) { status.value = "改动还没有发布。请先发布，或点“返回修改”。"; return; }
  if (dirty.value) { status.value = "有未保存的修改。请先核对发布，或点“放弃修改”。"; return; }
  emit("close");
}
function discard() { form.value = { ...original.value }; emit("close"); }
</script>

<template>
  <div class="drawer-overlay" @click.self="requestClose" @keydown.esc="requestClose">
    <aside role="dialog" aria-modal="true" :aria-label="`${month}${title}`" class="drawer" tabindex="-1">
      <header class="drawer-head"><div><small>{{ month }}<template v-if="mode === 'CREATE' && createArea"> · {{ createArea.label }}</template></small><h3>{{ title }}</h3></div><button ref="closeButton" type="button" aria-label="关闭电价明细" @click="requestClose">关闭</button></header>
      <div class="drawer-body">
        <template v-if="mode === 'VIEW'">
          <p class="drawer-note">“-”表示没有填写，0 表示价格就是 0。</p>
          <section v-for="(group,index) in groups" :key="index" class="price-group">
            <header class="group-head"><h4>{{ groups.length > 1 ? `价格选项 ${index + 1}` : show(group.row.sourcePriceAreaName ?? group.row.priceAreaName) }}<span v-if="group.sources.length > 1"> · {{ group.sources.length }} 条相同来源</span></h4>
              <div v-if="maintainable && group.sources.length === 1" class="source-actions"><button type="button" data-action="edit" @click="open('EDIT',group.row)">修改</button><button type="button" data-action="stop" @click="open('STOP',group.row)">停用</button></div></header>
            <dl><template v-for="field in tariffDimensionFields" :key="field.code"><dt>{{ field.label }}</dt><dd :data-v22-field="field.code">{{ show(group.row[field.code]) }}</dd></template>
              <dt>含税状态</dt><dd>{{ group.row.taxIncluded === false ? "不含税" : "含税" }}</dd></dl>
            <template v-for="section in tariffFieldGroups" :key="section.title">
              <h5>{{ section.title }}<small v-if="section.unit">{{ section.unit }}</small></h5>
              <dl><template v-for="field in section.fields" :key="field.code"><dt>{{ field.label }}</dt><dd :data-v22-field="field.code">{{ show(tariffFormValues(group.row)[field.code]) }}</dd></template></dl>
            </template>
            <details class="source-list"><summary>来源和发布记录</summary>
              <dl><dt>账期</dt><dd>{{ show(group.row.billingPeriod) }}</dd><dt>实际电价区域</dt><dd>{{ show(group.row.sourcePriceAreaName) }}</dd><dt>省代码</dt><dd>{{ show(group.row.provinceCode) }}</dd>
                <template v-for="field in tariffSourceTextFields" :key="field.code"><dt>{{ field.label }}</dt><dd :data-v22-field="field.code" class="source-text">{{ show(group.row[field.code]) }}</dd></template></dl>
              <div v-for="source in group.sources" :key="String(source.__releaseId)" class="source-entry">
                <span v-if="source.sourceSheetRow">V22 原始来源第 {{ show(source.sourceSheetRow) }} 行 · {{ show(source.sourceLocator) }}</span>
                <span v-if="source.dataStatus === 'V22_ADMIN_CORRECTION' || source.baseReleaseId">这个价格在后台修改过，与原表格不同。</span>
                <span>最近发布：{{ publishedAt(source.__publishedAt) }}</span>
              </div></details>
          </section>
        </template>

        <section v-else-if="prepared" class="review" aria-label="核对改动">
          <h4>请核对改动，确认后立即生效</h4>
          <table data-tariff-changes><thead><tr><th scope="col">项目</th><th scope="col">原值</th><th scope="col">新值</th></tr></thead>
            <tbody><tr v-for="change in prepared.changes" :key="change.code"><th scope="row">{{ change.label }}</th><td>{{ change.before }}</td><td class="new-value">{{ change.after }}</td></tr></tbody></table>
          <p class="drawer-note">只影响 {{ month }} 的这一条电价。已保存在项目里的电价不会变。发布后旧值会被新值替换，请先确认旧值已不需要。</p>
          <p v-if="withoutTimePrices" class="drawer-note" data-tariff-incomplete>这条电价还没有尖、峰、平、谷价，暂时不能用于测算。发布后可以在列表里点“修改”补齐。</p>
        </section>

        <form v-else-if="mode === 'EDIT' || mode === 'CREATE'" class="edit-panel" @submit.prevent="review">
          <p v-if="mode === 'EDIT' && active" class="drawer-note">{{ tariffDimensionFields.map(field => show(active![field.code])).join(" · ") }}</p>
          <label v-if="mode === 'CREATE' && createTarget && createTarget.areas.length > 1" class="edit-field">实际电价区域<select v-model="areaObjectId" data-create-area :disabled="busy"><option value="" disabled>请选择</option><option v-for="area in createTarget.areas" :key="area.objectId" :value="area.objectId">{{ area.label }}</option></select></label>
          <label v-if="mode === 'CREATE'" class="edit-field">依据（公告名称或链接）<input v-model="sourceLocator" data-edit-source :disabled="busy" placeholder="例如：国网河北 2027 年 1 月代理购电价格公告"/></label>
          <component :is="mode === 'CREATE' ? 'fieldset' : 'details'" class="dimension-fields">
            <summary v-if="mode === 'EDIT'">分类填错了？修改分类和含税状态</summary><legend v-else>分类</legend>
            <div class="edit-grid">
              <label v-for="field in tariffDimensionFields" :key="field.code" class="edit-field" :data-edit-field="field.code">{{ field.label }}
                <select v-if="optionsFor(field.code).length" :value="form[field.code]" :disabled="busy" @change="setField(field.code,$event)"><option value="" disabled>请选择</option><option v-for="option in optionsFor(field.code)" :key="option" :value="option">{{ option }}</option></select>
                <input v-else :value="form[field.code]" :disabled="busy" placeholder="例如：1-10（20）千伏" @input="setField(field.code,$event)"/></label>
              <label class="edit-field" data-edit-field="taxIncluded">含税状态<select :value="form.taxIncluded" :disabled="busy" @change="setField('taxIncluded',$event)"><option value="true">含税</option><option value="false">不含税</option></select></label>
            </div>
          </component>
          <fieldset v-for="section in tariffFieldGroups" :key="section.title"><legend>{{ section.title }}<small v-if="section.unit">{{ section.unit }}</small></legend>
            <div class="edit-grid"><label v-for="field in section.fields" :key="field.code" class="edit-field" :class="{ changed: (form[field.code] ?? '').trim() !== original[field.code] }" :data-edit-field="field.code">{{ field.label }}<input :value="form[field.code]" :disabled="busy" inputmode="decimal" autocomplete="off" placeholder="空" @input="setField(field.code,$event)"/></label></div>
          </fieldset>
          <fieldset v-if="textFields.length"><legend>来源文字</legend><label v-for="field in textFields" :key="field.code" class="edit-field" :data-edit-field="field.code">{{ field.label }}<textarea :value="form[field.code]" :disabled="busy" rows="2" @input="setField(field.code,$event)"/></label></fieldset>
        </form>

        <section v-else-if="mode === 'STOP' && active" class="stop-confirmation" aria-label="确认停用">
          <h4>停用 {{ month }} 的这条电价</h4>
          <p>{{ tariffDimensionFields.map(field => show(active![field.code])).join(" · ") }}</p>
          <p>停用后，新项目查询这个月时会显示没有电价，不会改用其他月份的数值。已保存在项目里的电价不会变。需要时可以在“已停用的电价”里恢复，价格保持原值。</p>
        </section>
      </div>

      <footer v-if="mode !== 'VIEW' || status || error" class="drawer-footer" data-edit-action-footer>
        <p v-if="error" class="edit-error" role="alert">{{ error }}</p><p v-else-if="busy || status" role="status">{{ busy ? "正在处理，请稍候…" : status }}</p>
        <div v-if="prepared" class="edit-actions"><button type="button" data-action="back" :disabled="busy" @click="backToForm">返回修改</button><button type="button" class="primary" data-action="publish" :disabled="busy || !prepared.changes.length" @click="publish">确认发布</button></div>
        <div v-else-if="mode === 'EDIT' || mode === 'CREATE'" class="edit-actions"><button v-if="dirty" type="button" data-action="discard" :disabled="busy" @click="discard">放弃修改</button><button type="button" class="primary" data-action="review" :disabled="busy || !dirty" @click="review">下一步：核对改动</button></div>
        <div v-else-if="mode === 'STOP'" class="edit-actions"><button type="button" :disabled="busy" @click="emit('close')">取消</button><button type="button" class="danger" data-action="confirm-stop" :disabled="busy" @click="stop">确认停用</button></div>
      </footer>
    </aside>
  </div>
</template>

<style scoped>
.drawer-overlay{position:fixed;inset:0;z-index:1000;background:rgb(11 31 49 / 35%);display:flex;justify-content:flex-end}.drawer{display:flex;flex-direction:column;width:min(38rem,100%);height:100%;background:var(--yhc-surface);box-shadow:-12px 0 32px rgb(11 31 49 / 18%);color:var(--yhc-text)}
.drawer-head{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.9rem 1.3rem;border-bottom:1px solid var(--yhc-line)}.drawer-head small{color:var(--yhc-text-muted)}.drawer-head h3{margin:.15rem 0 0;color:var(--yhc-text-strong)}.drawer-body{flex:1;min-height:0;overflow:auto;padding:1rem 1.3rem}
button{min-height:36px;padding:0 .9rem;background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);color:var(--yhc-text-strong);font:inherit;cursor:pointer}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:1px}button:disabled{cursor:not-allowed;opacity:.55}.primary{background:var(--yhc-blue-action);border-color:var(--yhc-blue-action);color:#fff}.danger{background:var(--yhc-danger);border-color:var(--yhc-danger);color:#fff}
.drawer-note{margin:0 0 .8rem;line-height:1.6;color:var(--yhc-text-muted)}.price-group{margin-bottom:1rem;padding:.9rem 1rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}.group-head{display:flex;align-items:center;justify-content:space-between;gap:.75rem;margin-bottom:.6rem}.group-head h4,.review h4,.stop-confirmation h4{margin:0}.group-head span{font-weight:400;color:var(--yhc-text-muted)}h5{margin:1rem 0 .45rem;padding-top:.75rem;border-top:1px solid var(--yhc-line);font-size:.875rem;color:var(--yhc-text-strong)}h5 small,legend small{margin-left:.5rem;font-weight:400;color:var(--yhc-text-muted)}
dl{display:grid;grid-template-columns:minmax(9rem,1fr) minmax(6rem,1fr);gap:.4rem .8rem;margin:0;font-size:.875rem}dt{color:var(--yhc-text-muted)}dd{margin:0;text-align:right;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.source-text{white-space:pre-wrap}.source-list{margin-top:.9rem;padding-top:.75rem;border-top:1px solid var(--yhc-line);font-size:.8125rem}summary{cursor:pointer;color:var(--yhc-blue-action)}.source-list dl{margin-top:.6rem;font-size:.8125rem}.source-entry{display:grid;gap:.25rem;margin-top:.6rem;color:var(--yhc-text-muted);overflow-wrap:anywhere}.source-actions,.edit-actions{display:flex;gap:.5rem;flex-wrap:wrap}
.edit-panel{display:grid;gap:1rem}fieldset{min-width:0;margin:0;padding:0;border:0}legend{padding:0;margin-bottom:.5rem;font-size:.875rem;font-weight:700;color:var(--yhc-text-strong)}.edit-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.7rem .9rem}.dimension-fields .edit-grid{margin-top:.6rem}.edit-field{display:grid;gap:.3rem;font-size:.8125rem;color:var(--yhc-text-strong)}.edit-field input,.edit-field select,.edit-field textarea{box-sizing:border-box;width:100%;min-width:0;min-height:2.4rem;padding:.4rem .6rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);background:var(--yhc-surface);color:var(--yhc-text-strong);font:inherit;font-size:.9375rem}.changed input{border-color:var(--yhc-blue-action);background:var(--yhc-selected-soft)}
.review table{width:100%;margin:.8rem 0;border-collapse:collapse;font-size:.875rem}.review th,.review td{padding:.55rem .6rem;border-bottom:1px solid var(--yhc-line);text-align:left;overflow-wrap:anywhere}.review thead th{background:var(--yhc-table-head)}.review tbody th{font-weight:400}.review td{font-variant-numeric:tabular-nums}.new-value{font-weight:700;color:var(--yhc-blue-action)}.stop-confirmation{padding:1rem;border:1px solid var(--yhc-danger-line);border-radius:var(--yhc-radius-card);background:var(--yhc-danger-bg)}.stop-confirmation p{line-height:1.6}
.drawer-footer{padding:.8rem 1.3rem;border-top:1px solid var(--yhc-line);background:var(--yhc-surface)}.drawer-footer p{margin:0 0 .6rem}.edit-actions{justify-content:flex-end}.edit-error{color:var(--yhc-danger)}
</style>
