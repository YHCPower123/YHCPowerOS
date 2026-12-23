<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {assistantExplicitLocation,assistantProjectGoal,parentAssistantModel} from '../application/assistantProjectFlow';
import { billNumber } from '../application/couplingBill';
import { couplingModelLabels } from '../application/couplingProjection';
import type { ModelCode } from '../application/couplingTypes';
import type { MeterBillReview } from '../application/meterLoadIntake';
import { projectAiSeed } from '../application/projectAi';

const props = defineProps<{
  fileName: string;
  files: number;
  meters: readonly {
    number: string;
    firstTimestamp: string;
    lastTimestamp: string;
    minutes: 15 | 30 | 60;
    missingHours: number;
    energyKwh: string;
  }[];
  period: { start: string; endExclusive: string };
  project: boolean;
  busy: boolean;
  error?: string | undefined;
  objective: string;
  automatic?: boolean;
  suggestedLocation?: string | undefined;
  bills?: MeterBillReview | undefined;
}>();
const emit = defineEmits<{
  confirm: [settings: { name: string; locationText: string; models: ModelCode[] }];
  autoConfirm: [settings: { name: string; locationText: string; models: ModelCode[] }];
  close: [];
}>();

const seed = projectAiSeed(props.objective);
const name = ref(seed.name ?? props.fileName.replace(/\.zip$/iu, ''));
const explicitLocation=assistantExplicitLocation(props.objective);
const location = ref(explicitLocation ?? props.suggestedLocation ?? '');
const models = ref<ModelCode[]>(seed.models ?? ['STORAGE']);
const modelChoices = Object.entries(couplingModelLabels) as [ModelCode, string][];
const lastDay = computed(() => {
  const end = new Date(`${props.period.endExclusive}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
});
const matchedBills = computed(() => new Map(props.bills?.matches.map(match => [match.meterNumber, match.bill])));
const canConfirm = computed(() => !props.busy && (props.bills ? props.bills.matches.length > 0 : props.meters.length > 0) &&
  (props.project || (!!name.value.trim() && !!location.value.trim() && models.value.length > 0)));

const wantsPlan=assistantProjectGoal(props.objective)==='PROPOSAL'&&parentAssistantModel(seed.models);
const notFullYear=computed(()=>props.meters.some(meter=>meter.missingHours>0));
const automated=ref(false);
const canAutoRun=computed(()=>props.automatic&&!props.project&&!props.error&&wantsPlan&&canConfirm.value&&props.meters.length>0&&
  (!explicitLocation||!props.suggestedLocation||explicitLocation===props.suggestedLocation)&&!notFullYear.value&&props.bills?.matches.length===props.meters.length&&!props.bills.issues.length&&props.bills.matches.every(row=>row.bill.months.length===12));
watch(canAutoRun,run=>{
 if(!run||automated.value)return;
 automated.value=true;
 emit('autoConfirm',{name:name.value.trim(),locationText:location.value.trim(),models:[...models.value]});
},{immediate:true,flush:'post'});

function displayTimestamp(value: string) {
  return value.replace('T', ' ').slice(0, 16);
}

function toggleModel(code: ModelCode) {
  models.value = models.value.includes(code) ? models.value.filter(model => model !== code) : [...models.value, code];
}

function confirm() {
  if (!canConfirm.value || wantsPlan&&notFullYear.value) return;
  emit('confirm', props.project
    ? { name: '', locationText: '', models: [] }
    : { name: name.value.trim(), locationText: location.value.trim(), models: [...models.value] });
}
</script>

<template>
  <section class="load-archive-review" :aria-label="bills ? '负荷与电费单核对' : '负荷识别汇总'">
    <h2>{{ bills ? (meters.length ? '负荷与电费单核对' : '补录电费单核对') : '负荷识别汇总' }}</h2>
    <p v-if="meters.length">{{ fileName }} · {{ files }} 份文件 · {{ meters.length }} 个计量点</p>
    <p v-if="bills">电费单 {{ bills.fileCount }} 份，已匹配 {{ bills.matches.length }} 个计量点。</p>
    <p class="load-archive-note">测算周期 {{ period.start }} 至 {{ lastDay }}<template v-if="meters.length">，共 8,760 小时</template>。</p>
    <div v-if="meters.length" class="load-archive-table">
      <table aria-label="计量点负荷汇总">
        <thead>
          <tr>
            <th scope="col">计量点编号</th>
            <th scope="col">实测时间范围</th>
            <th scope="col">采样间隔</th>
            <th scope="col">实测小时</th>
            <th scope="col">缺失小时</th>
            <th scope="col">实测电量（kWh）</th>
            <th v-if="bills" scope="col">票面尾号与账期覆盖</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="meter in meters" :key="meter.number">
            <th scope="row">{{ meter.number }}</th>
            <td>{{ displayTimestamp(meter.firstTimestamp) }} 至 {{ displayTimestamp(meter.lastTimestamp) }}</td>
            <td>{{ meter.minutes }} 分钟</td>
            <td>{{ (8760 - meter.missingHours).toLocaleString('zh-CN') }}</td>
            <td>{{ meter.missingHours.toLocaleString('zh-CN') }}</td>
            <td>{{ billNumber(meter.energyKwh) }}</td>
            <td v-if="bills">
              <template v-if="matchedBills.has(meter.number)">
                {{ matchedBills.get(meter.number)?.suffix }} · {{ matchedBills.get(meter.number)?.months.length }}/12 个月
              </template>
              <template v-else>暂无匹配账单</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else-if="bills" class="load-archive-table">
      <table aria-label="已匹配的补录账单">
        <thead><tr><th scope="col">计量点编号</th><th scope="col">票面尾号</th><th scope="col">本次账单月份</th></tr></thead>
        <tbody><tr v-for="{meterNumber, bill} in bills.matches" :key="meterNumber">
          <th scope="row">{{ meterNumber }}</th><td>{{ bill.suffix }}</td>
          <td>{{ bill.months.map(row => row.month).join('、') }}</td>
        </tr></tbody>
      </table>
    </div>
    <ul v-if="bills?.issues.length" class="load-archive-note" aria-label="待核对的账单">
      <li v-for="(issue,index) in bills.issues" :key="index">{{ issue }}</li>
    </ul>
    <p v-if="notFullYear&&wantsPlan" class="load-archive-note">这份实测负荷缺少部分时段，暂不能输出全年实测方案。</p>
    <p v-else-if="meters.length" class="load-archive-note">优先采用压缩包内的实测负荷。<template v-if="notFullYear">缺失小时将在测算时模拟补齐，并单独标注。</template></p>
    <p v-if="project && bills" class="load-archive-note">确认后采用已匹配的账单，按计量点重新测算。合计前需核实各表用电范围无重叠。原方案仍可在历史方案中查看。</p>
    <p v-else-if="project" class="load-archive-note">按完整计量点编号匹配当前项目，电价沿用当前项目设置。</p>
    <p v-else class="load-archive-note">有账单的月份采用识别数据，其余电价按确认的项目地区读取。</p>
    <form @submit.prevent="confirm">
      <template v-if="!project">
        <div class="load-archive-fields">
          <label>项目名称<input v-model="name" name="projectName" :disabled="busy" required></label>
          <label>项目地区<input v-model="location" name="location" :disabled="busy" placeholder="填写省、市，如广东省广州市" required></label>
        </div>
        <div class="load-archive-models" role="group" aria-label="测算模型">
          <span>测算模型</span>
          <button v-for="[code, label] in modelChoices" :key="code" type="button" :aria-pressed="models.includes(code)"
            :disabled="busy" @click="toggleModel(code)">{{ label }}</button>
        </div>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <button type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button class="load-archive-primary" type="submit" :disabled="!canConfirm||wantsPlan&&notFullYear">
          {{ busy ? '正在处理资料…' : project && bills ? '确认并按计量点重新测算' : '确认并开始测算' }}
        </button>
      </footer>
    </form>
  </section>
</template>

<style scoped>
.load-archive-review { margin-block-start: .4rem; padding: 1rem; border: 1px solid var(--approved-line); border-radius: 14px; background: #fff; }
.load-archive-review h2 { margin: 0 0 .75rem; font-size: 1.15em; }
.load-archive-review p { margin: .55rem 0; }
.load-archive-note { font-size: .88em; color: #47647b; }
.load-archive-table { overflow-x: auto; }
.load-archive-table table { width: 100%; border-collapse: collapse; font-size: .88em; }
.load-archive-table th, .load-archive-table td { padding: .5rem; border: 1px solid var(--approved-line); text-align: right; white-space: nowrap; }
.load-archive-table thead { background: var(--yhc-surface-tint, #eff5f9); }
.load-archive-table th:first-child { text-align: left; }
.load-archive-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .6rem; margin-block: .75rem; }
.load-archive-fields label { display: flex; flex-direction: column; gap: .35rem; }
.load-archive-models, .load-archive-review footer { display: flex; flex-wrap: wrap; gap: .55rem .75rem; align-items: center; }
.load-archive-review button, .load-archive-review input { font: inherit; color: inherit; background: #fff; border: 1px solid var(--approved-line); border-radius: 8px; padding: .45rem .65rem; }
.load-archive-models button[aria-pressed=true] { background: #e4f0f9; border-color: #6ca0c6; color: #174e79; font-weight: 650; }
.load-archive-review footer { margin-top: .85rem; justify-content:flex-end; }
.load-archive-review .load-archive-primary { background: #155b8d; color: #fff; border-color: #155b8d; }
.load-archive-review button:disabled { opacity: .55; }
.load-archive-review [role="alert"] { color: #a32625; }
</style>
