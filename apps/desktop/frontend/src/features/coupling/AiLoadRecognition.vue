<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { aiRuleVersionKey } from '../../application/aiRules';
import { defaultDesktopBrandName, useConversationNames } from '../../application/desktopBrand';
import { aiFailure, type DesktopAiStatus } from '../../application/homeConversation';
import { receiptSettings, recognitionFileDigest, type RecognitionReceipt, type RecognitionSession } from '../../application/dataRecognitionPlugin';
import type { HourlyImport } from '../../application/couplingImports';
import type { ProjectMeteringPoint } from '../../application/couplingTypes';
import type { LoadDetection } from '../../application/loadFormat';
import { LoadImportError, type LoadIntervalOptions } from '../../application/loadIntervalConversion';
import {
  LoadWorkbookClient, type LoadColumnMapping, type LoadRecognitionPreview, type WorkbookPage, type WorkbookSummary,
} from '../../application/loadWorkbookImport';
import { invokeDesktopCommand } from '../../infrastructure/desktopBridge';
import { inspectDesktopLoadArchive } from '../../infrastructure/desktopLoadArchive';
import AiRecognitionDialog from './AiRecognitionDialog.vue';

type MappingAnswer = Pick<LoadColumnMapping, 'format' | 'roles'> &
  Pick<LoadIntervalOptions, 'dataType' | 'unit'> & { model: string; ruleVersion: number };

const props = defineProps<{
  session: RecognitionSession | null;
  retainFile?: (file: File) => Promise<void>;
  period: { start: string; endExclusive: string };
  availabilityMessage: string;
  meteringPoint?: ProjectMeteringPoint | null;
}>();
const emit = defineEmits<{
  back: [];
  adopt: [value: HourlyImport, confirmedMissing: boolean, receipt: RecognitionReceipt];
}>();
const names = useConversationNames();
const ruleVersion = inject(aiRuleVersionKey, null);
const status = shallowRef<DesktopAiStatus>();
const workbook = shallowRef<WorkbookSummary>();
const sheetPage = shallowRef<WorkbookPage>();
const found = shallowRef<LoadDetection>();
const reading = shallowRef<{ mapping: LoadColumnMapping; options: Pick<LoadIntervalOptions, 'dataType' | 'unit'> }>();
const multiplier = ref('');
const preview = shallowRef<{ result: LoadRecognitionPreview; mapping?: LoadColumnMapping; files?: number; meters?: number }>();
const fileName = ref('');
const sheet = ref(0);
const headerRow = ref(1);
const busy = ref('');
const error = ref('');
const confirmMissing = ref(false);
const confirmMeter = ref(false);
watch(() => props.meteringPoint?.number, () => { confirmMeter.value = false; });
const validHours = computed(() => {
  const hourly = preview.value?.result.conversion.hourly;
  return hourly ? hourly.timestamps.length - (hourly.missingIndexes.load_kw?.length ?? 0) : 0;
});
const hourRows = computed(() => {
  const hourly = preview.value?.result.conversion.hourly;
  if (!hourly) return [];
  const first = preview.value!.result.source.firstTimestamp.slice(0, 13);
  const offset = hourly.timestamps.findIndex(stamp => stamp.startsWith(first));
  if (offset < 0) return [];
  return hourly.timestamps.slice(offset, offset + 6).map((stamp, i) => ({
    stamp, value: hourly.series.load_kw?.[offset + i] ?? null,
  }));
});
const dataTypeLabels = { POWER: '实时有功功率', ENERGY: '每段用电量', CUMULATIVE: '累计电量读数' };
const roleLabels = { DATETIME: '日期时间', DATE: '日期', TIME: '时刻', DATA: '负荷数据', IGNORE: '不采用' };
const shown = (value: string) => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
let worker: LoadWorkbookClient | undefined;
let sha256: string | undefined;
let active = true;

onMounted(async () => {
  try {
    const current = await invokeDesktopCommand<DesktopAiStatus>('read_desktop_ai_status');
    if (active) status.value = current;
  } catch (cause) {
    if (active) error.value = aiFailure(cause);
  }
});
onBeforeUnmount(() => { active = false; worker?.dispose(); });

function clearPreview() {
  reading.value = undefined;
  preview.value = undefined;
  confirmMissing.value = false;
  confirmMeter.value = false;
  error.value = '';
}

function importError(cause: unknown) {
  return cause instanceof LoadImportError ? cause.message : '读取未完成，请核对原表，或返回手动录入。';
}

async function readHeader(findHeader = false) {
  const reader = worker;
  if (!reader || !workbook.value) return;
  clearPreview();
  sheetPage.value = undefined;
  busy.value = '正在读取表头…';
  try {
    const layout = await reader.detect(sheet.value, findHeader ? undefined : headerRow.value - 1);
    if (!active) return;
    found.value = layout;
    if (layout) headerRow.value = layout.headerRow + 1;
    const page = await reader.page(sheet.value, 0, headerRow.value - 1);
    if (!active) return;
    sheetPage.value = page;
    // A table that says everything itself needs no AI and costs nothing.
    if (layout?.dataType && layout.unit && layout.roles.includes('DATA')) {
      await convert({ format: layout.format, roles: layout.roles, headerRow: layout.headerRow }, { dataType: layout.dataType, unit: layout.unit }, layout.multiplier);
    }
  } catch (cause) {
    if (active) error.value = importError(cause);
  } finally {
    if (active) busy.value = '';
  }
}

async function select(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  const session = props.session;
  if (!file || !session || busy.value) return;
  clearPreview();
  worker?.dispose();
  worker = undefined;
  workbook.value = undefined;
  sheetPage.value = undefined;
  sha256 = undefined;
  fileName.value = file.name;
  const rules = session.record.configuration.parameters.load;
  const isArchive = /\.zip$/i.test(file.name);
  if (!isArchive && (!/\.(xlsx|xls)$/i.test(file.name) || !file.size || file.size > rules.maxFileBytes)) {
    error.value = '请选择符合大小限制的非空 Excel（.xlsx、.xls）文件。';
    return;
  }
  busy.value = '正在读取 Excel…';
  try {
    if (isArchive) {
      busy.value = '正在解压，并按表计资产编号转换小时负荷…';
      const meter = props.meteringPoint?.number ?? '';
      const reader = new LoadWorkbookClient(
        () => new Worker(new URL('../../application/loadWorkbook.worker.ts', import.meta.url), { type: 'module' }), rules,
      );
      worker = reader;
      const { digest, result } = await inspectDesktopLoadArchive(file, meter, props.period, reader);
      if (!active || meter !== props.meteringPoint?.number) return;
      await props.retainFile?.(file);
      if (!active || meter !== props.meteringPoint?.number) return;
      sha256 = digest;
      preview.value = { result, files: result.files, meters: result.meters.length };
      return;
    }
    if (props.retainFile) await props.retainFile(file);
    const bytes = await file.arrayBuffer();
    const digest = await recognitionFileDigest(bytes);
    if (!active) return;
    const reader = new LoadWorkbookClient(
      () => new Worker(new URL('../../application/loadWorkbook.worker.ts', import.meta.url), { type: 'module' }), rules,
    );
    worker = reader;
    const summary = await reader.read(file.name, bytes);
    if (!active) return;
    sha256 = digest;
    workbook.value = summary;
    sheet.value = 0;
    headerRow.value = 1;
    await readHeader(true);
  } catch (cause) {
    if (active) error.value = importError(cause);
  } finally {
    if (active) busy.value = '';
  }
}

async function convert(mapping: LoadColumnMapping, options: Pick<LoadIntervalOptions, 'dataType' | 'unit'>, stated?: string) {
  const reader = worker;
  if (!reader) return;
  reading.value = { mapping, options };
  multiplier.value = stated ?? '';
  preview.value = undefined;
  busy.value = '正在检查数据是否完整…';
  const result = await reader.recognize(sheet.value, mapping, { ...options, ...(stated ? { multiplier: stated } : {}) }, props.period);
  if (!active) return;
  multiplier.value = result.options.multiplier;
  preview.value = { result, mapping };
}

async function changeMultiplier() {
  const current = reading.value;
  if (!current || busy.value) return;
  error.value = '';
  confirmMissing.value = false;
  confirmMeter.value = false;
  try {
    await convert(current.mapping, current.options, multiplier.value.trim());
  } catch (cause) {
    if (active) error.value = importError(cause);
  } finally {
    if (active) busy.value = '';
  }
}

async function recognize() {
  const reader = worker;
  const context = status.value;
  const header = sheetPage.value;
  if (!active || busy.value || !reader || !context?.chat || !header) return;
  clearPreview();
  const headers = header.header.map(cell => Array.from(cell.text.trim()).slice(0, 160).join(''));
  if (headers.filter(Boolean).length < 2) {
    error.value = '表头至少需要日期时间和负荷两列，请核对表头行。';
    return;
  }
  if (headers.length > 128) {
    error.value = '表格的列太多，请返回手动录入选择列。';
    return;
  }
  busy.value = 'AI 正在识别表头…';
  try {
    const answer = await invokeDesktopCommand<MappingAnswer>('recognize_desktop_ai_load', {
      headers, directoryEpoch: context.directoryEpoch, accountEpoch: context.accountEpoch,
      ...(ruleVersion?.value == null ? {} : { ruleVersion: ruleVersion.value }),
    });
    if (!active) return;
    const stated = found.value?.multiplier;
    found.value = undefined;
    await convert({ format: answer.format, roles: answer.roles, headerRow: headerRow.value - 1 },
      { dataType: answer.dataType, unit: answer.unit }, stated);
  } catch (cause) {
    if (!active) return;
    error.value = cause instanceof LoadImportError ? cause.message
      : String(cause).includes('AI_LOAD_MAPPING_UNCERTAIN')
        ? '无法确认负荷列、数据类型或单位，请检查表头或返回手动录入。'
        : aiFailure(cause);
  } finally {
    if (active) busy.value = '';
  }
}

async function adopt() {
  const selected = preview.value;
  const page = sheetPage.value;
  const session = props.session;
  if (!active || busy.value || !selected || !session || !sha256 || !validHours.value) return;
  const value = selected.result.conversion.hourly;
  if (value.requiresConfirmation && !confirmMissing.value) return;
  if (props.meteringPoint && !confirmMeter.value) return;
  busy.value = '正在确认采用…';
  error.value = '';
  try {
    const receipt = await session.receipt(value, {
      kind: 'FILE', fileName: fileName.value, fileSha256: sha256, sheetName: page?.sheetName ?? null,
      settings: selected.mapping ? receiptSettings({ ...selected.mapping, ...selected.result.options, period: { ...props.period } }) : null,
    });
    if (active) emit('adopt', value, confirmMissing.value, receipt);
  } catch (cause) {
    if (active) error.value = cause instanceof Error ? cause.message : '采用未完成，请重试。';
  } finally {
    if (active) busy.value = '';
  }
}
</script>

<template>
  <AiRecognitionDialog title="负荷数据" back-label="返回手动录入"
    guidance="常见的负荷表选好文件就能识别，不用 AI。认不出来时，可以把表头发送给 AI 识别。"
    @back="emit('back')">
    <p v-if="availabilityMessage" role="status">{{ availabilityMessage }}</p>
    <p v-if="status && !status.chat && workbook">Excel 表头的 AI 识别暂未开通，可以手动选择列。</p>
    <div v-if="fileName" class="load-ai-file">
      <b>{{ names?.user ?? '访客' }}</b>
      <p>{{ fileName }}</p>
    </div>
    <p v-if="busy" role="status">{{ busy }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <label v-if="reading?.options.dataType === 'CUMULATIVE'" class="load-ai-confirm">
      电表读数要乘倍率。直接接入的电表填 1。
      <input v-model="multiplier" class="load-ai-multiplier" inputmode="decimal" aria-label="倍率" :disabled="!!busy" @change="changeMultiplier" />
    </label>
    <p v-for="note in found?.notes ?? []" :key="note" role="status">{{ note }}</p>
    <div v-if="preview" class="approved-conversation-reply load-ai-preview" aria-label="负荷识别预览">
      <b>{{ names?.assistant ?? defaultDesktopBrandName }}</b>
      <p v-if="!preview.mapping">已读取 {{ preview.files }} 份工作簿，共识别 {{ preview.meters }} 个表计，已匹配 {{ meteringPoint?.number }}。</p>
      <dl>
        <div><dt>原表时间范围</dt><dd>{{ preview.result.source.firstTimestamp.slice(0, 16).replace('T', ' ') }} 至 {{ preview.result.source.lastTimestamp.slice(0, 16).replace('T', ' ') }}</dd></div>
        <div><dt>采样间隔</dt><dd>{{ preview.result.source.minutes }} 分钟</dd></div>
        <div><dt>数据类型和原始单位</dt><dd>{{ dataTypeLabels[preview.result.options.dataType] }} · {{ preview.result.options.unit }} · 倍率 {{ preview.result.options.multiplier }}</dd></div>
        <div><dt>原表缺失</dt><dd>空值 {{ preview.result.source.blankSamples }} 个 · 缺少时间记录 {{ preview.result.source.absentSamples }} 个</dd></div>
        <div><dt>项目期间的小时数据</dt><dd>有效 {{ validHours }} 小时 · 缺失 {{ preview.result.conversion.hourly.missingIndexes.load_kw?.length ?? 0 }} 小时</dd></div>
      </dl>
      <p v-if="preview.result.conversion.endLabelled">原表写的是每段的结束时间，已换算成开始时间。</p>
      <p v-if="preview.mapping?.format === 'WIDE'">一天一行，共 {{ preview.mapping.roles.filter(role => role === 'DATA').length }} 个时刻。</p>
      <p v-else-if="preview.mapping">已识别列：<template v-for="(role, i) in preview.mapping.roles" :key="i"><span v-if="role !== 'IGNORE'" class="load-ai-column">{{ sheetPage?.header[i]?.text }}（{{ roleLabels[role] }}）</span></template></p>
      <p>完整小时用电量 {{ shown(preview.result.conversion.hourlyEnergyKwh) }} kWh</p>
      <table v-if="hourRows.length">
        <thead><tr><th scope="col">业务小时</th><th scope="col">小时负荷（kW）</th></tr></thead>
        <tbody><tr v-for="row in hourRows" :key="row.stamp"><td>{{ row.stamp.slice(0, 16).replace('T', ' ') }}</td><td>{{ row.value === null ? '缺失' : shown(row.value) }}</td></tr></tbody>
      </table>
      <p v-if="!validHours">没有可采用的完整小时，请补充原表数据后重试。</p>
      <label v-else-if="preview.result.conversion.hourly.requiresConfirmation" class="load-ai-confirm">
        <input v-model="confirmMissing" type="checkbox" :disabled="!!busy" />
        我已核对缺失小时，同意测算时按 0 处理。
      </label>
      <label v-if="meteringPoint && validHours" class="load-ai-confirm">
        <input v-model="confirmMeter" type="checkbox" :disabled="!!busy" />
        已核对负荷曲线属于 {{ meteringPoint.name }} · {{ meteringPoint.number }}。
      </label>
      <button type="button" :disabled="!!busy || !validHours || (preview.result.conversion.hourly.requiresConfirmation && !confirmMissing) || (!!meteringPoint && !confirmMeter)"
        @click="adopt">确认并采用负荷</button>
    </div>
    <template #composer>
      <div class="approved-composer">
        <div class="approved-composer-actions load-ai-composer">
          <label>选择负荷 Excel 或 ZIP<input type="file" accept=".xlsx,.xls,.zip" :disabled="!!busy || !session" @change="select" /></label>
          <label v-if="workbook">工作表<select v-model.number="sheet" :disabled="!!busy" @change="headerRow=1; readHeader(true)">
            <option v-for="(item, index) in workbook.sheets" :key="item.name" :value="index">{{ item.name }}</option>
          </select></label>
          <label v-if="workbook">表头行<input v-model.number="headerRow" type="number" min="1"
            :max="workbook.sheets[sheet]?.rows || 1" :disabled="!!busy" @change="readHeader()" /></label>
          <button type="button" class="send-action" :disabled="!!busy || !sheetPage || !status?.chat" @click="recognize">发送并识别</button>
        </div>
      </div>
    </template>
  </AiRecognitionDialog>
</template>

<style scoped>
.load-ai-file { margin: 8px 0 8px auto; padding: 8px 12px; width: fit-content; max-width: 100%; overflow-wrap: anywhere; border: 1px solid var(--approved-line); border-radius: 10px; }
.load-ai-preview p, .load-ai-file p { margin: 6px 0; }
.load-ai-preview dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 8px; margin-block: 10px; }
.load-ai-preview dl div { padding: 8px 10px; background: #fff; border: 1px solid var(--approved-line); border-radius: 8px; }
.load-ai-preview dt { color: var(--yhc-text-muted, #526d80); }
.load-ai-preview dd { margin: 4px 0 0; font-weight: 600; }
.load-ai-column { display: inline-block; margin-inline-end: 8px; overflow-wrap: anywhere; }
.load-ai-preview table { width: 100%; margin-block: 10px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: 6px 8px; border: 1px solid var(--approved-line); text-align: start; }
.load-ai-preview button { margin-block-start: 8px; padding: 7px 12px; background: #fff; color: var(--approved-blue); border: 1px solid var(--approved-line); border-radius: 8px; }
.load-ai-preview button:disabled { opacity: .55; }
.load-ai-confirm { display: flex; align-items: baseline; gap: 8px; }
.load-ai-multiplier { width: 7rem; }
.load-ai-composer { justify-content: space-between; flex-wrap: wrap; }
.load-ai-composer label { display: grid; gap: 4px; min-width: 0; }
.load-ai-composer input, .load-ai-composer select { max-width: 100%; }
.load-ai-composer input[type="number"] { width: 5rem; }
[role="alert"] { color: #963422; }
</style>
