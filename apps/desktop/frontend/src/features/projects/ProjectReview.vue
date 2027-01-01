<script setup lang="ts">
import { computed, inject, reactive, ref, shallowRef } from 'vue';
import type { BuildPort } from '../../application/buildRecords';
import type { ProjectRecord } from '../../application/projectRecords';
import { fenOf, typed, yuan } from '../../application/projectSale';
import { causeNames, energy, forecastName, forecastReaderKey, fromNames, handForecast, hoursText, lackText, monthName, reviewFault, reviewPage, share, verdictText, verdictTone, yearName, type CalculatedForecast, type Cause, type Forecast, type ProjectReview, type ReviewMonth } from '../../application/postReview';
import { builtProjectsKey } from '../tools/builtProjects';
import ReviewChart from './ReviewChart.vue';

/** 后评估 of one project. Mounted anew for every project and every account. */
const props = defineProps<{ project: ProjectRecord; port: BuildPort; /** Inside the energy pages there is no way back to the cards. */ inside?: boolean }>();
const emit = defineEmits<{ back: [] }>();
const calculations = inject(builtProjectsKey, null)?.list, readForecast = inject(forecastReaderKey, null);
const answer = shallowRef<ProjectReview | null>(null), busy = ref(false), fault = ref(''), done = ref(''), wrong = ref(''), picked = ref<number | null>(null), chart = ref<InstanceType<typeof ReviewChart>>();

async function run(method: 'GET' | 'POST' | 'PUT' = 'GET', tail = '', body?: object, said = '') {
  if (busy.value) return false;
  busy.value = true; fault.value = done.value = wrong.value = '';
  try { answer.value = await props.port.review(props.project.id, method, tail, body as Record<string, unknown> | undefined); done.value = said; return true; }
  catch (reason) { fault.value = reviewFault(reason); return false; }
  finally { busy.value = false; }
}
const current = computed(() => answer.value?.forecasts.find(row => row.id === answer.value!.forecastId) ?? null), others = computed(() => (answer.value?.forecasts ?? []).filter(row => row !== current.value));
// Opens on the last year that has something in it.
const year = computed(() => { const rows = answer.value?.years ?? []; return rows.find(row => row.year === picked.value) ?? [...rows].reverse().find(row => row.counted) ?? rows.at(-1) ?? null; });
const months = computed(() => (answer.value?.months ?? []).filter(row => row.year === year.value?.year)), waiting = computed(() => months.value.filter(row => !row.counts).length);

// The forecast: out of a calculation project, or one typed figure.
const way = ref<'' | 'CALCULATION' | 'HAND'>(''), chosen = ref(''), found = shallowRef<CalculatedForecast | null>(null), hand = reactive({ yearKwh: '', self: '', revenue: '', decline: '' });
function begin(next: typeof way.value) { way.value = next; chosen.value = ''; found.value = null; wrong.value = fault.value = done.value = ''; }
async function look() {
  found.value = null; fault.value = '';
  const id = chosen.value;
  if (!id || !readForecast) return;
  busy.value = true;
  try { const next = await readForecast(id); if (id === chosen.value) found.value = next; } catch (reason) { if (id === chosen.value) fault.value = reviewFault(reason); } finally { busy.value = false; }
}
async function keep() {
  const body = way.value === 'HAND' ? handForecast(hand, answer.value!.projectWatts) : found.value?.body;
  if (typeof body === 'string') { wrong.value = body; return; }
  if (body && await run('POST', '/forecasts', body, '预测已保存。保存后不能改；要换，再存一版新的。')) way.value = '';
}
const facts = (row: Forecast) => ([['来自', forecastName(row) + (row.calculation ? `，${new Date(row.calculation.savedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })} 保存` : '')], ['第 1 年发电量', energy(row.yearWh)], ['装机容量', row.watts ? `${(row.watts / 1000).toLocaleString('zh-CN')} kW` : ''],
  ['自用比例', row.months.length ? share(Math.round(row.months.reduce((sum, one) => sum + one.selfWh, 0) / row.yearWh * 1_000_000)) : row.selfPpm === null ? '' : share(row.selfPpm)],
  ['第 1 年收入', row.years[0]?.revenueFen == null ? '' : yuan(row.years[0].revenueFen)], ['第 1 年省下的电费', row.years[0]?.savedFen ? `${yuan(row.years[0].savedFen)}（自己用掉的，不算收款）` : ''],
  ['第 2 年相当于第 1 年', row.years.length > 1 ? share(row.years[1]!.ppm) : ''], ['光伏参考小时', row.factors.pvReferenceHours ? `${Number(row.factors.pvReferenceHours)} 小时（资源计算值 ${row.factors.pvResourceHours ? Number(row.factors.pvResourceHours) : '—'} 小时）` : ''],
  ['光伏修正系数', row.factors.pvCorrection ? String(Number(row.factors.pvCorrection)) : ''], ['风切变系数', row.factors.windCoefficient ? String(Number(row.factors.windCoefficient)) : ''], ['测算方法版本', row.calculation?.method ? `${row.calculation.method} · ${row.calculation.contract}` : '']] as const).filter(([, text]) => text);

const start = ref('');
const setStart = () => { if (!start.value) wrong.value = '请选择投运日期。'; else if (start.value > answer.value!.today) wrong.value = '投运日期不能晚于今天。'; else void run('PUT', '', { startDay: start.value }, '投运日期已保存。').then(ok => { if (ok) start.value = ''; }); };

// One month by hand.
const edited = ref(''), form = reactive({ generation: '', self: '', money: '', included: false }), plainKwh = (wh: number | null | undefined) => wh == null ? '' : String(wh / 1000);
function edit(row: ReviewMonth) { wrong.value = done.value = ''; edited.value = row.month; Object.assign(form, { generation: plainKwh(row.typed?.wh), self: plainKwh(row.typed?.selfWh), money: row.typed?.fen == null ? '' : (row.typed.fen / 100).toFixed(2), included: row.included }); }
async function saveMonth(row: ReviewMonth) {
  const number = (text: string) => text.trim() ? typed(text, 3, 1e9) : null, generation = number(form.generation), self = number(form.self), money = form.money.trim() ? fenOf(form.money) : null;
  wrong.value = form.generation.trim() && generation === null ? '发电量请填写数字，最多三位小数。' : form.self.trim() && self === null ? '自用电量请填写数字，最多三位小数。' : self !== null && (generation === null || Number(self) > Number(generation)) ? '自用电量不能超过发电量。'
    : form.money.trim() && money === null ? '收款请填写数字，最多两位小数。' : '';
  if (!wrong.value && await run('PUT', `/months/${row.month.slice(0, 7)}`, { generationKwh: generation, selfKwh: self, receivedFen: money, included: form.included }, `${monthName(row.month)}已保存。`)) edited.value = '';
}
const causes = ref<{ year: number; causes: Cause[]; note: string } | null>(null);
const editCauses = () => { causes.value = { year: year.value!.year, causes: [...year.value!.causes], note: year.value!.note }; };
async function saveCauses() { const now = causes.value!; if (await run('PUT', `/years/${now.year}`, { causes: now.causes, note: now.note.trim() }, '原因和说明已保存。')) causes.value = null; }

function print() {
  const page = reviewPage(props.project, answer.value!, year.value!, chart.value?.markup()), url = URL.createObjectURL(new Blob([page], { type: 'text/html;charset=utf-8' })), link = document.createElement('a');
  link.href = url; link.download = `${props.project.name.replace(/[\\/:*?"<>|]/g, '')}-第${year.value!.year}年后评估.html`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  done.value = '后评估已保存到下载文件夹。双击打开后可以打印，或另存为 PDF。';
}
void run();
</script>

<template>
  <div class="sale" data-review>
    <header class="library-heading"><div><h1>后评估</h1><p>{{ project.name }}　{{ project.code }}</p></div><button v-if="!inside" type="button" data-review-back @click="emit('back')">返回项目档案</button></header>
    <p v-if="fault" class="fault" role="alert">{{ fault }} <button v-if="!answer" type="button" @click="run()">重试</button></p>
    <p v-if="done" class="done" role="status">{{ done }}</p>
    <p v-if="!answer && busy" role="status">正在读取…</p>
    <template v-if="answer">
      <p v-if="answer.retired" class="card">项目已经退役，只能查看。</p>
      <section v-if="year" class="card" data-section="year">
        <header><h2>预测和实际</h2><div class="actions"><select v-if="answer.years.length > 1" :value="year.year" aria-label="运行年" data-review-year @change="picked = Number(($event.target as HTMLSelectElement).value); causes = null; edited = ''"><option v-for="row in answer.years" :key="row.year" :value="row.year">{{ yearName(row) }}</option></select><b v-else>{{ yearName(year) }}</b><button type="button" data-review-print @click="print">保存打印版</button></div></header>
        <p v-if="!current" class="note">还没有预测，先在下面选一个测算项目，或者填写预计的年发电量。</p>
        <p v-else-if="year.full && year.verdict" class="big" data-review-verdict>发电量{{ verdictText[year.verdict] }}<small>　实际是预测的 {{ share(year.ratio) }}</small></p>
        <p v-else data-review-partial>已计入 {{ year.counted }} 个月，满 12 个月后给出这一年的结论。<template v-if="year.ratio !== null">到现在，实际是预测的 {{ share(year.ratio) }}。</template></p>
        <dl class="tiles"><div><dt>实际发电量</dt><dd>{{ energy(year.wh) }}</dd></div><div><dt>预测发电量</dt><dd>{{ energy(year.forecastWh) }}</dd></div><div><dt>等效小时</dt><dd>{{ hoursText(year.hours) }}<small>预测 {{ hoursText(year.forecastHours) }}</small></dd></div>
          <div><dt>自用比例</dt><dd>{{ share(year.self) }}<small>预测 {{ share(year.forecastSelf) }}</small></dd></div><div><dt>已收款</dt><dd>{{ year.fen === null ? '—' : yuan(year.fen) }}<small v-if="year.forecastFen !== null">预测 {{ yuan(year.forecastFen) }}，{{ verdictText[year.moneyVerdict!] }}</small><small v-else-if="year.fen !== null">{{ year.paidMonths }} 个月，满 12 个月再和预测比</small></dd></div></dl>
        <ReviewChart v-if="months.some(row => row.wh !== null || row.forecastWh !== null)" ref="chart" :months="months" />
        <p v-if="current && !current.months.length" class="soft">手工填写的预测只有全年数字，所以没有每月预测，满 12 个月后比较全年。</p>
        <p v-if="waiting" class="soft">有 {{ waiting }} 个月没有计入：没有数据，或者数据不完整。</p>
        <div class="scroll" tabindex="0"><table><thead><tr><th>月份</th><th>实际</th><th>预测</th><th>实际 ÷ 预测</th><th>自用</th><th>收款</th><th>数据来源</th><th v-if="answer.canChange"></th></tr></thead><tbody>
          <template v-for="row in months" :key="row.month"><tr :data-review-month="row.month"><td>{{ monthName(row.month) }}</td><td>{{ energy(row.wh) }}</td><td>{{ energy(row.forecastWh) }}</td><td>{{ share(row.ratio) }} <span v-if="row.verdict" class="tag" :class="verdictTone(row.verdict)">{{ verdictText[row.verdict] }}</span></td><td>{{ energy(row.selfWh) }}</td><td>{{ row.fen === null ? '—' : yuan(row.fen) }}</td>
            <td>{{ row.from ? fromNames[row.from] : '没有数据' }}<small v-if="row.lack" class="lack">{{ lackText(row) }}，{{ row.included ? '已确认计入' : '没有计入' }}</small></td><td v-if="answer.canChange"><button type="button" data-review-edit @click="edited === row.month ? edited = '' : edit(row)">{{ edited === row.month ? '收起' : '填写' }}</button></td></tr>
            <tr v-if="edited === row.month"><td colspan="8" class="open"><form class="form" data-review-month-form novalidate @submit.prevent="saveMonth(row)">
              <p v-if="row.from === 'LEDGER' || row.from === 'BILL'" class="soft">这个月的发电量取自{{ fromNames[row.from] }}。{{ row.lack === 'SURPLUS' || row.lack === 'WIND' ? '它不完整，填写发电量后按填写的算。' : '填写的发电量不会采用，只留作记录。' }}</p>
              <div class="pair"><label>发电量（度）<input v-model="form.generation" inputmode="decimal" data-review-generation></label><label>其中自用（度，可不填）<input v-model="form.self" inputmode="decimal" data-review-self></label><label>收到的钱（元，可不填）<input v-model="form.money" inputmode="decimal" data-review-money><small>包括电网付的上网电费。不填就用电费单里记的收款</small></label></div>
              <label v-if="row.lack" class="choice"><input v-model="form.included" type="checkbox" data-review-include><span>数据不完整，仍然计入比较<small>{{ lackText(row) }}，实际会显得偏低</small></span></label>
              <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p><div class="actions"><button type="submit" class="library-primary" :disabled="busy">保存</button><button type="button" @click="edited = ''">取消</button></div></form></td></tr></template></tbody></table></div>
      </section>

      <section v-if="year" class="card" data-section="causes"><header><h2>可能的原因</h2><button v-if="answer.canChange && !causes" type="button" data-causes-edit @click="editCauses">{{ year.causes.length || year.note ? '修改' : '填写' }}</button></header>
        <form v-if="causes" class="form" data-causes-form @submit.prevent="saveCauses"><fieldset><legend>和预测不一样时，勾选您知道的原因</legend><div class="choices"><label v-for="(name, key) in causeNames" :key="key" class="choice" :class="{ chosen: causes.causes.includes(key) }"><input v-model="causes.causes" type="checkbox" :value="key" :data-cause="key"><span>{{ name }}</span></label></div></fieldset>
          <label>说明（可不填）<input v-model="causes.note" maxlength="500" data-causes-note></label><div class="actions"><button type="submit" class="library-primary" :disabled="busy">保存</button><button type="button" @click="causes = null">取消</button></div></form>
        <p v-else-if="year.causes.length || year.note">{{ year.causes.map(name => causeNames[name]).join('、') }}<template v-if="year.note">{{ year.causes.length ? '。' : '' }}{{ year.note }}</template></p><p v-else class="soft">还没有填写。</p></section>

      <section class="card" data-section="forecast"><header><h2>预测</h2><div v-if="answer.canChange && !way" class="actions"><button v-if="calculations && readForecast" type="button" :class="{ 'library-primary': !current }" data-forecast-pick @click="begin('CALCULATION')">{{ current ? '换一个测算结果' : '从测算项目取预测' }}</button><button type="button" data-forecast-hand @click="begin('HAND')">手工填写年发电量</button></div></header>
        <form v-if="way === 'CALCULATION'" class="form" data-forecast-form @submit.prevent="keep"><p v-if="!calculations?.length">您还没有保存过测算项目。可以先去做项目测算，或者手工填写年发电量。</p>
          <template v-else><label>测算项目<select v-model="chosen" data-forecast-choice @change="look"><option value="">请选择</option><option v-for="row in calculations" :key="row.id" :value="row.id">{{ row.name }}</option></select></label>
            <p v-if="busy && chosen && !found" role="status">正在读取测算结果…</p>
            <template v-if="found"><p v-if="found.changed" class="note">这个项目保存结果后又改过输入。这里用的是上次保存的结果。</p><dl class="facts" data-forecast-facts><div v-for="[name, text] in facts({ ...found.body, id: '', version: 0, createdAt: '' })" :key="name"><dt>{{ name }}</dt><dd>{{ text }}</dd></div></dl></template></template>
          <div class="actions"><button type="submit" class="library-primary" :disabled="busy || !found" data-forecast-keep>用作这个项目的预测</button><button type="button" @click="way = ''">取消</button></div></form>
        <form v-else-if="way === 'HAND'" class="form" data-hand-form novalidate @submit.prevent="keep"><div class="pair"><label>预计第 1 年发电量（度）<input v-model="hand.yearKwh" inputmode="decimal" data-hand-year></label><label>预计自用比例（%，可不填）<input v-model="hand.self" inputmode="decimal" data-hand-self></label><label>预计第 1 年收入（元，可不填）<input v-model="hand.revenue" inputmode="decimal" data-hand-revenue></label><label>每年衰减（%，可不填）<input v-model="hand.decline" inputmode="decimal" data-hand-decline><small>不填就按没有衰减比较</small></label></div>
          <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p><div class="actions"><button type="submit" class="library-primary" :disabled="busy">保存预测</button><button type="button" @click="way = ''">取消</button></div></form>
        <template v-else-if="current"><p class="soft">第 {{ current.version }} 版{{ current.source === 'HAND' ? '，手工填写' : '' }}。保存后不能改，之前的版本都留着。</p><dl class="facts"><div v-for="[name, text] in facts(current)" :key="name"><dt>{{ name }}</dt><dd>{{ text }}</dd></div></dl></template>
        <p v-else class="soft">还没有预测。选一个您做过的测算项目，它的每月发电量、自用比例和收入会作为比较的依据。</p>
        <details v-if="others.length"><summary>其他 {{ others.length }} 版</summary><ul class="list"><li v-for="row in others" :key="row.id" :data-forecast="row.id"><span class="what"><b>第 {{ row.version }} 版</b>　{{ forecastName(row) }}　{{ energy(row.yearWh) }}</span><button v-if="answer.canChange" type="button" :disabled="busy" data-forecast-use @click="run('PUT', '', { forecastId: row.id, startDay: null }, `现在用第 ${row.version} 版预测比较。`)">用这一版</button></li></ul></details></section>

      <section class="card" data-section="start"><h2>投运日期</h2><p v-if="answer.startDay">{{ answer.startDay }}<span class="soft">　从这个月起每 12 个月算一年；第 1 个月按实际运行的天数折算预测。</span></p><p v-else class="soft">还没有填写。填写后才能按月比较。{{ answer.running ? '' : '保存后会开通“运维能碳”阶段。' }}</p>
        <form v-if="answer.canChange" class="ask" data-start-form novalidate @submit.prevent="setStart"><label>{{ answer.startDay ? '改为' : '投运日期' }}<input v-model="start" type="date" :max="answer.today" data-start-day></label><button v-if="answer.proposedStart && !start" type="button" data-start-proposed @click="start = answer.proposedStart!">工程记录里的并网日期 {{ answer.proposedStart }}</button><button type="submit" :disabled="busy">保存日期</button></form>
        <p v-if="wrong && !way && !edited" class="fault" role="alert">{{ wrong }}</p></section>
    </template>
  </div>
</template>

<style scoped src="./sale.css"></style>
<style scoped>.tiles small, .lack { display: block; font-weight: 400; } .open { padding: 0; white-space: normal; text-align: left; } summary { cursor: pointer; color: #245ba7; } header .actions { min-width: 0; max-width: 100%; } select { width: auto; max-width: 100%; } .form select { width: 100%; }</style>
