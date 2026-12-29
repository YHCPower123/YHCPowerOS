<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import ConversationComposer from '../../components/ConversationComposer.vue';
import { billFileProblem, billZipMatchesMeter, readBillFiles, recordedBillMonth, type BillZipMeter, type BillZipReviewData } from '../../application/billZipIntake';
import { billFundNote, billNumber } from '../../application/couplingBill';
import type { EnergyBillInput } from '../../application/couplingTypes';
import { defaultDesktopBrandName, useConversationNames } from '../../application/desktopBrand';
import { reviewText } from '../../application/billOnline';
import { inspectBills, readerProblem } from '../../infrastructure/billReader';
import AiRecognitionDialog from './AiRecognitionDialog.vue';

const props = defineProps<{ bill: EnergyBillInput; meterNumber?: string | null; allowFirstMeter?: boolean; retainFile?: ((file: File) => Promise<void>) | undefined }>();
const emit = defineEmits<{ apply: [meter: BillZipMeter]; back: [] }>();
const names = useConversationNames();
const objective = ref('');
const documents = shallowRef<readonly File[]>([]);
const result = shallowRef<BillZipReviewData>();
const busy = ref(false);
const error = ref('');
const download = ref('');
let active = true;
onBeforeUnmount(() => { active = false; });

const maySend = computed(() => !!props.meterNumber || props.allowFirstMeter);
const matching = computed(() => {
  const meters = result.value?.meters ?? [];
  // Without a readable number the user decides whether the bill belongs to this meter.
  if (meters.length === 1 && !meters[0]!.number) return meters;
  return !props.meterNumber && props.allowFirstMeter ? meters : meters.filter(meter => billZipMatchesMeter(meter, props.meterNumber));
});
const meter = computed(() => matching.value.length === 1 ? matching.value[0] : undefined);
const inScope = computed(() => meter.value?.months.filter(row => props.bill.months.some(month => month.month === row.month)) ?? []);
const recorded = computed(() => inScope.value.filter(row => recordedBillMonth(props.bill, row.month)));
const candidate = computed(() => {
  const months = inScope.value.filter(row => !recorded.value.includes(row));
  return meter.value && months.length ? { ...meter.value, months } : undefined;
});
const doubts = computed(() => candidate.value?.months.flatMap(row => (row.checks ?? []).filter(check => meter.value?.number || !check.includes('计量点编号')).map(check => `${row.month} ${check}`)) ?? []);
const notes = computed(() => [...candidate.value?.months.flatMap(row => (row.notes ?? []).map(note => `${row.month} ${note}`)) ?? [],
  billFundNote(candidate.value?.months ?? [])].filter(note => note));
const bands = ['尖', '峰', '平', '谷', '深谷'];

async function recognize(files: File[], accept: () => void) {
  if (busy.value || !maySend.value) return;
  result.value = undefined;
  documents.value = [];
  error.value = billFileProblem(files);
  if (error.value) return;
  busy.value = true;
  documents.value = files;
  accept();
  try {
    const input = await readBillFiles(files);
    if (!active) return;
    const data = await inspectBills(input, text => { download.value = text; });
    if (active) result.value = data;
  } catch (reason) {
    if (active) error.value = readerProblem(reason) || '读取电费单失败。请检查文件格式和内容后重试。';
  } finally {
    download.value = '';
    if (active) busy.value = false;
  }
}

async function apply() {
  if (!candidate.value || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    for (const file of documents.value) {
      if (!active) return;
      await props.retainFile?.(file);
    }
    if (active && candidate.value) emit('apply', candidate.value);
  } catch {
    if (active) error.value = '原件暂未保存，请重试后再填入。';
  } finally {
    if (active) busy.value = false;
  }
}
</script>

<template>
  <AiRecognitionDialog title="电费单" back-label="返回手动输入"
    guidance="粘贴电费单，或点击「添加资料」。支持图片、PDF、Excel 和 ZIP，单件最大 5 MiB。点击「发送并识别」后，图片会发给 AI 识别；不想发送的内容请先遮住。"
    @back="emit('back')">
    <p v-if="!maySend">请先选择具体计量点。</p>
    <div v-if="documents.length" class="bill-ai-attachment">
      <b>{{ names?.user ?? '访客' }}</b>
      <p v-for="(file, index) in documents" :key="index">{{ file.name || '粘贴的附件' }}</p>
    </div>
    <p v-if="busy" role="status">{{ download || '正在处理电费单…' }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="result" class="approved-conversation-reply bill-ai-candidate" aria-label="识别结果">
      <b>{{ names?.assistant ?? defaultDesktopBrandName }}</b>
      <p v-if="result.interrupted" role="alert">{{ result.interrupted }}</p>
      <ul v-if="result.needsReview?.length">
        <li v-for="(page, index) in result.needsReview" :key="index">{{ reviewText(page) }}</li>
      </ul>
      <p v-if="!result.meters.length">未识别到账单，请核对原件中的计量点、账期和电量。</p>
      <p v-else-if="!meter">{{ !meterNumber && allowFirstMeter ? '请发送只包含一个计量点的账单。' : matching.length ? '无法唯一匹配当前计量点，请核对表号。' : '未找到与当前计量点匹配的电费单，请核对表号或切换计量点。' }}</p>
      <template v-else>
        <p v-if="!meter.number">没有读到表号，请核对这份电费单属于当前计量点。</p>
        <p v-else-if="!meterNumber">识别表号 {{ meter.number }}。请核对其属于本项目，采用后将绑定为计量点1。</p>
        <p v-else>当前计量点尾号 {{ meter.suffix }}</p>
        <p v-if="result.meters.length > 1">其余计量点可切换后分别录入。</p>
        <p v-if="meter.months.length !== inScope.length">当前账单窗口以外的月份请核对业务起点。</p>
        <p v-if="recorded.length" role="status">{{ recorded.map(row => row.month).join('、') }} 已录入，无需重复录入。如为更正账单，请核对后手动修改。</p>
        <div v-if="candidate" aria-label="识别候选">
          <table>
            <thead><tr><th scope="col">账期</th><th scope="col">总用电量（kWh）</th><th scope="col">分档电量（kWh）／单价（元/kWh）</th></tr></thead>
            <tbody><tr v-for="row in candidate.months" :key="row.month">
              <th scope="row">{{ row.month }}</th><td>{{ billNumber(row.totalKwh) }}</td>
              <td><div v-for="(band, i) in bands" :key="band">{{ band }} {{ billNumber(row.bandKwh[i]) || '—' }} ／ {{ row.bandPrices[i] ?? '—' }}</div></td>
            </tr></tbody>
          </table>
          <ul v-if="doubts.length" class="bill-ai-doubts" role="status" aria-label="需要核对">
            <li v-for="doubt in doubts" :key="doubt">{{ doubt }}，请对照原件，填入后可以修改。</li>
          </ul>
          <p v-for="note in notes" :key="note">{{ note }}。</p>
          <button type="button" data-apply-bill-ai :disabled="busy" @click="apply">填入录入表单</button>
        </div>
      </template>
    </div>
    <template #composer>
      <ConversationComposer v-model:objective="objective" :draft-available="!!maySend" :draft-busy="busy" bill-only
        label="粘贴电费单附件" placeholder="在这里粘贴电费单，或点击添加资料" @inspect-archives="recognize" />
    </template>
  </AiRecognitionDialog>
</template>

<style scoped>
.bill-ai-attachment { margin: 8px 0 8px auto; padding: 8px 12px; width: fit-content; max-width: 100%; overflow-wrap: anywhere; border-radius: 10px; background: #fff; border: 1px solid var(--approved-line); }
.bill-ai-attachment p, .bill-ai-candidate p { margin: 5px 0; }
.bill-ai-candidate button { min-height: 32px; padding-inline: 10px; color: var(--approved-blue); border: 1px solid var(--approved-line); border-radius: 8px; background: #fff; font: inherit; }
.bill-ai-candidate table { width: 100%; margin-block: 8px; border-collapse: collapse; }
th, td { padding: 6px 8px; border: 1px solid #d9e6ee; text-align: start; }
thead { background: #f6f9fc; }

.bill-ai-doubts { margin: 0 0 8px; padding-inline-start: 1.2rem; color: #8a5a12; }
[role="alert"] { color: #963422; }
</style>
