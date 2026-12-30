<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { tonneOf, verifyDay, verifyMonth, type CarbonBody, type CarbonFactor, type CarbonProof, type LedgerProof, type LedgerVerdict } from '../../../domain/src/powerLedger';
import { checkPage } from './checkPage';
import { capacity, carbonNames, carbonStates, dayOf, dayText, endOf, energy, energyText, gradeNames, gradeTexts, greenNames, kindNames, kwhText, monthText, ownerOf, partsOf, percent, rightNames, roleNames, shareText, timeOf, tonneText } from './format';
import type { LedgerDetail, LedgerPort, LedgerRecord, LedgerTrace, MeterRole, RightKind } from './types';

/** The ledger of one project: where its electricity went, whose it was, and the proof of every day. */
const props = defineProps<{ id: string; port: LedgerPort }>();
const detail = shallowRef<LedgerDetail>(), problem = ref(''), month = ref('');
let turn = 0;
async function load() {
  const key = ++turn;
  problem.value = '';
  try {
    const value = await props.port.project(props.id);
    if (key !== turn) return;
    detail.value = value;
    if (!value.months.some(m => m.month === month.value)) month.value = value.months[0]?.month ?? '';
    if (!value.meters.some(m => m.role === role.value)) role.value = value.meters[0]?.role ?? 'PV';
  } catch { if (key === turn) problem.value = '暂时读取不到台账，请稍后重试。'; }
}
defineExpose({ reload: load });
onBeforeUnmount(() => { turn++; });

const shown = computed(() => detail.value?.months.find(m => m.month === month.value));
const days = computed(() => detail.value?.days.filter(d => d.day.startsWith(month.value)) ?? []);
const older = computed(() => !!shown.value && days.value.length < shown.value.days);
const figures = computed(() => {
  const s = shown.value?.sums;
  return !s ? [] : [
    { name: '发电', wh: s.PV, note: `现场用掉 ${percent(s.pvLoad + s.pvCharge, s.PV)}` },
    { name: '用电', wh: s.load, note: `其中光伏电 ${percent(s.greenLoad, s.load)}` },
    { name: '从电网买入', wh: s.IN, note: s.gridCharge ? `其中存进储能 ${energyText(s.gridCharge)}` : '' },
    { name: '卖给电网', wh: s.OUT, note: s.disOut ? `其中储能放出 ${energyText(s.disOut)}` : '' }];
});
const bars = computed(() => {
  const s = shown.value?.sums;
  return !s ? [] : [
    { name: '发的电去了哪里', total: s.PV, parts: [{ name: '现场直接用', wh: s.pvLoad, color: '#1a8f4c' }, { name: '存进储能', wh: s.pvCharge, color: '#2a78d6' }, { name: '卖给电网', wh: s.pvOut, color: '#c77f00' }] },
    { name: '用的电来自哪里', total: s.load, parts: [{ name: '光伏直接供', wh: s.pvLoad, color: '#1a8f4c' }, { name: '储能供', wh: s.disLoad, color: '#2a78d6' }, { name: '电网供', wh: s.gridLoad, color: '#7d94a8' }] },
  ].filter(b => b.total > 0).map(b => ({ ...b, parts: b.parts.filter(p => p.wh > 0) }));
});
const order: readonly RightKind[] = ['PV', 'STORAGE', 'LOAD'];
const parties = computed(() => [...shown.value?.parties ?? []].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.wh - a.wh));

// One kWh by its number.
const role = ref<MeterRole>('PV'), asked = ref(''), found = shallowRef<LedgerTrace>(), missing = ref(''), looking = ref(false);
const meter = computed(() => detail.value?.meters.find(m => m.role === role.value));
const example = computed(() => meter.value?.readingWh ? String(Math.floor(meter.value.readingWh / 1000) - 1) : '');
const valueOf = (text: string) => Number(text.replace(/[,，\s]/g, ''));
let search = 0;
async function find() {
  const key = ++search, kwh = valueOf(asked.value || example.value);
  found.value = undefined; missing.value = '';
  if (!Number.isFinite(kwh) || kwh < 0 || kwh > 9e12) { missing.value = '请填写电表的累计读数，单位是 kWh。'; return; }
  asked.value = String(kwh); looking.value = true;
  try { const value = await props.port.trace(props.id, role.value, Math.floor(kwh * 1000)); if (key === search) found.value = value; }
  catch (error) { if (key === search) missing.value = String(error).includes('NOT_FOUND') ? '台账里没有这个读数：可能在开始记账以前，或者电表还没有走到。' : '暂时查不到，请稍后重试。'; }
  finally { if (key === search) looking.value = false; }
}
const foundParts = computed(() => found.value ? partsOf(role.value, found.value.record) : []);
const foundRight = computed(() => found.value?.right.energy[ownerOf[role.value]]);
watch(role, () => { search++; found.value = undefined; missing.value = ''; asked.value = ''; looking.value = false; });

// Carbon: the electricity of the month times a factor that stays with it.
const carbon = computed(() => shown.value?.carbon), body = computed(() => carbon.value?.body ? JSON.parse(carbon.value.body) as CarbonBody : null);
const factors = computed(() => carbon.value?.factors.map(text => JSON.parse(text) as CarbonFactor) ?? []);
const factorText = (f: CarbonFactor) => (f.gramsPerMwh / 1e6).toFixed(4);
const carbonRows = computed(() => {
  const c = carbon.value, s = shown.value?.sums, [average, market] = factors.value;
  if (!c?.grams || !s || !average || !market) return [];
  const cut = (kind: 'CERT_SOLD' | 'CERT_USED') => c.green.filter(g => g.kind === kind).reduce((n, g) => n + g.wh, 0);
  const rows = [['use', s.IN, average], ...(cut('CERT_USED') ? [['market', Math.max(0, s.IN - cut('CERT_USED')), market] as const] : []), ['onSite', s.greenLoad, average], ['sold', Math.max(0, s.pvOut - cut('CERT_SOLD')), average]] as const;
  return rows.filter(([, wh]) => wh > 0).map(([key, wh, factor]) => ({ key, wh, factor, grams: c.grams![key], owners: c.parties.filter(p => p.amount === key) }));
});
const tonneKinds = computed(() => carbonRows.value.map(r => r.key).filter((k): k is 'use' | 'onSite' | 'sold' => k !== 'market'));
const tonneKind = ref<'use' | 'onSite' | 'sold'>('use'), tonneNumber = ref('1'), tonneCount = computed(() => Math.ceil((body.value?.grams[tonneKind.value] ?? 0) / 1e6));
const tonne = computed(() => body.value && factors.value[0] ? tonneOf(body.value, factors.value[0].gramsPerMwh, tonneKind.value, valueOf(tonneNumber.value)) : null);
const tonneOwner = computed(() => {
  const at = tonne.value ? Date.parse(tonne.value.days[0]!.day + 'T00:00:00+08:00') / 1000 : 0, valid = detail.value?.rights.filter(r => r.from <= at).at(-1);
  return valid?.energy[tonneKind.value === 'sold' ? 'PV' : 'LOAD']?.parties.map(p => p.share < 10000 ? `${p.name} ${shareText(p.share)}` : p.name).join('，') ?? '没有登记';
});
watch(tonneKinds, kinds => { if (kinds.length && !kinds.includes(tonneKind.value)) tonneKind.value = kinds[0]!; });
const carbonProof = computed<CarbonProof | null>(() => carbon.value?.body && carbon.value.fingerprint ? { format: 'yhc-carbon-month', version: 1, fingerprint: carbon.value.fingerprint, body: carbon.value.body, factors: carbon.value.factors } : null);
const carbonVerdict = shallowRef<LedgerVerdict>();
watch(carbonProof, () => { carbonVerdict.value = undefined; });
async function checkCarbon() { const proof = carbonProof.value, verdict = proof && await verifyMonth(proof); if (verdict && proof === carbonProof.value) carbonVerdict.value = verdict; }
const downloadCarbon = () => save(`碳量凭证-${detail.value!.project.code}-${month.value}.json`, JSON.stringify(carbonProof.value), 'application/json');

// The proof of a day: read once, checked on this computer.
const opened = ref(''), proofs = shallowRef(new Map<string, LedgerProof>()), verdicts = shallowRef(new Map<string, LedgerVerdict>()), busy = ref(''), dayProblem = ref('');
async function proofOf(day: string) {
  const kept = proofs.value.get(day);
  if (kept) return kept;
  const id = props.id, value = await props.port.day(id, day);
  if (id === props.id) proofs.value = new Map(proofs.value).set(day, value);
  return value;
}
async function act(day: string, action: (proof: LedgerProof) => unknown) {
  if (busy.value) return;
  busy.value = day; dayProblem.value = '';
  const id = props.id;
  try { const proof = await proofOf(day); if (id === props.id) await action(proof); }
  catch { if (id === props.id) dayProblem.value = '没有读到这一天的记录，请稍后重试。'; }
  finally { busy.value = ''; }
}
const open = (day: string) => opened.value === day ? void (opened.value = '') : act(day, () => { opened.value = day; });
const check = (day: string) => act(day, async proof => { verdicts.value = new Map(verdicts.value).set(day, await verifyDay(proof)); opened.value = day; });
function save(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type })), link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const download = (day: string) => act(day, proof => save(`台账凭证-${proof.project}-${day}.json`, JSON.stringify(proof), 'application/json'));
const tool = () => save('电量和碳量核对工具.html', checkPage(), 'text/html');
const rows = computed(() => {
  const list = proofs.value.get(opened.value)?.records.map(r => JSON.parse(r.body) as LedgerRecord) ?? [], replaced = new Set(list.map(r => r.replaces));
  return list.map(r => ({ r, old: replaced.has(r.seq) })).sort((a, b) => a.r.from - b.r.from || a.r.seq - b.r.seq);
});
const used = (r: LedgerRecord, of: MeterRole) => r.meters[of] ? kwhText(r.meters[of][1] - r.meters[of][0]) : '—';
const has = (of: MeterRole) => !!detail.value?.meters.some(m => m.role === of);

watch(() => props.id, () => {
  detail.value = undefined; month.value = ''; opened.value = ''; found.value = undefined; missing.value = ''; asked.value = ''; dayProblem.value = '';
  proofs.value = new Map(); verdicts.value = new Map(); search++; looking.value = false;
  void load();
}, { immediate: true });
watch(month, () => { opened.value = ''; });
</script>

<template>
  <div class="ledger" data-ledger-project data-web-allow>
    <p v-if="problem" class="box" role="alert">{{ problem }} <button type="button" class="quiet" @click="load">重试</button></p>
    <p v-else-if="!detail" class="box" role="status">正在读取…</p>
    <template v-else>
      <section class="box head">
        <div><h2>{{ detail.project.name }} <span v-if="detail.project.sample" class="tag">示例</span></h2>
          <p>项目编号 <b>{{ detail.project.code }}</b><span>{{ kindNames[detail.project.kind] }}</span><span v-if="detail.project.place">{{ detail.project.place }}</span><span>{{ capacity(detail.project) }}</span></p></div>
        <select v-if="detail.months.length" v-model="month" aria-label="月份"><option v-for="m in detail.months" :key="m.month" :value="m.month">{{ monthText(m.month) }}</option></select>
      </section>
      <p v-if="!detail.months.length" class="box" data-ledger-empty>已经有项目编号，还没有记账。电表接入以后，每 15 分钟自动记一笔。</p>
      <template v-if="shown">
        <div class="figures"><article v-for="f in figures" :key="f.name" class="box"><span>{{ f.name }}</span><strong>{{ energy(f.wh)[0] }} <em>{{ energy(f.wh)[1] }}</em></strong><p>{{ f.note }}</p></article></div>
        <section class="box"><h3>每度电的去向</h3>
          <div v-for="b in bars" :key="b.name" class="flow"><h4>{{ b.name }}</h4>
            <div class="bar" aria-hidden="true"><i v-for="p in b.parts" :key="p.name" :style="{ flexGrow: p.wh, background: p.color }" /></div>
            <p><span v-for="p in b.parts" :key="p.name"><i :style="{ background: p.color }" />{{ p.name }} {{ energyText(p.wh) }}（{{ percent(p.wh, b.total) }}）</span></p></div></section>
        <section class="box"><h3>这个月的电属于谁</h3>
          <div class="scroll"><table><thead><tr><th>电量</th><th>权属方</th><th class="n">本月电量（kWh）</th><th class="n">占比</th></tr></thead>
            <tbody><tr v-for="p in parties" :key="p.kind + p.company"><td>{{ rightNames[p.kind] }}</td><td>{{ p.name }}</td><td class="n">{{ kwhText(p.wh) }}</td>
              <td class="n">{{ percent(p.wh, parties.filter(q => q.kind === p.kind).reduce((n, q) => n + q.wh, 0)) }}</td></tr></tbody></table></div>
          <p v-if="!parties.length">还没有登记权属。</p></section>
        <section class="box"><h3>查一度电</h3>
          <form class="line" @submit.prevent="find"><label>电表<select v-model="role"><option v-for="m in detail.meters" :key="m.role" :value="m.role">{{ m.name }}</option></select></label>
            <label>累计读数（kWh）<input v-model="asked" inputmode="decimal" maxlength="20" :placeholder="example" data-ledger-kwh></label><button type="submit" class="main" :disabled="looking" data-ledger-find>{{ looking ? '正在查…' : '查这度电' }}</button></form>
          <p v-if="missing" role="alert">{{ missing }}</p>
          <dl v-if="found" class="found" data-ledger-found>
            <div><dt>编号</dt><dd>{{ found.project }}-{{ meter?.meterNo }}-{{ roleNames[role] }}-{{ asked }}</dd></div>
            <div><dt>{{ roleNames[role] }}时间</dt><dd>{{ dayText(dayOf(found.record.from)) }} {{ timeOf(found.record.from) }} 至 {{ endOf(found.record.to) }}</dd></div>
            <div><dt>这段时间</dt><dd><template v-if="foundParts.length">{{ foundParts.map(p => `${p.name} ${percent(p.wh, foundParts.reduce((n, q) => n + q.wh, 0))}`).join('，') }}</template><template v-else>—</template></dd></div>
            <div><dt>属于</dt><dd v-if="foundRight">{{ foundRight.parties.map(p => foundRight!.parties.length > 1 ? `${p.name} ${shareText(p.share)}` : p.name).join('，') }}<small>依据：{{ foundRight.basis }}</small></dd><dd v-else>没有登记</dd></div>
            <div><dt>数据等级</dt><dd>{{ gradeNames[found.record.grade] }}（{{ gradeTexts[found.record.grade] }}）</dd></div></dl></section>
        <section v-if="carbon" class="box" data-ledger-carbon><div class="title"><h3>每吨碳</h3><span v-if="carbonProof" class="acts"><button type="button" data-carbon-check @click="checkCarbon">核对</button><button type="button" @click="downloadCarbon">下载凭证</button></span></div>
          <p class="state">{{ carbonStates[carbon.state] }}<template v-if="carbon.revision > 1">（更正过 {{ carbon.revision - 1 }} 次）</template></p>
          <ul v-if="carbonVerdict" class="checks" data-carbon-verdict><li v-for="c in carbonVerdict.checks" :key="c.key" :class="{ no: !c.ok }"><b>{{ c.ok ? '✓' : '✗' }} {{ c.title }}</b>{{ c.detail }}</li><li class="print">当月指纹 {{ carbonVerdict.root }}</li></ul>
          <div v-if="carbonRows.length" class="scroll"><table><thead><tr><th>碳量</th><th class="n">电量（kWh）</th><th class="n">排放因子（kgCO₂/kWh）</th><th class="n">碳量（吨）</th><th>属于</th></tr></thead>
            <tbody><tr v-for="r in carbonRows" :key="r.key"><td>{{ carbonNames[r.key] }}</td><td class="n">{{ kwhText(r.wh) }}</td><td class="n">{{ factorText(r.factor) }}</td><td class="n">{{ tonneText(r.grams) }}</td>
              <td><template v-if="r.owners.length">{{ r.owners.map(p => r.owners.length > 1 ? `${p.name} ${tonneText(p.grams)} 吨` : p.name).join('，') }}</template><template v-else>没有登记</template></td></tr></tbody></table></div>
          <p v-for="g in carbon.green" :key="g.kind + g.document">{{ greenNames[g.kind] }}：{{ kwhText(g.wh) }} kWh（{{ g.document }}）</p>
          <form v-if="body && tonneKinds.length" class="line tonne" @submit.prevent><label>查一吨碳<select v-model="tonneKind"><option v-for="k in tonneKinds" :key="k" :value="k">{{ carbonNames[k] }}</option></select></label>
            <label>第几吨（共 {{ tonneCount }}）<input v-model="tonneNumber" inputmode="numeric" maxlength="9" data-ledger-tonne></label></form>
          <dl v-if="tonne" class="found" data-ledger-tonne-found><div><dt>编号</dt><dd>{{ body!.project }}-{{ body!.month }}-{{ carbonNames[tonneKind] }}-{{ valueOf(tonneNumber) }}</dd></div>
            <div><dt>来自</dt><dd>{{ tonne.days.map(d => `${dayText(d.day)} ${kwhText(d.wh)} kWh`).join('，') }}<small v-if="tonne.grams < 1e6">最后一份不满一吨：{{ tonneText(tonne.grams) }} 吨</small></dd></div><div><dt>属于</dt><dd>{{ tonneOwner }}</dd></div></dl>
          <p v-else-if="body && tonneKinds.length" role="alert">请填写 1 到 {{ tonneCount }} 之间的整数。</p>
          <p>光伏电在现场用掉，已经少买了电，用电排放里不能再减一次。绿证卖出或转出的电，不再算作自己少排的碳。</p>
          <p>这里是核算结果，用于碳盘查和核对，不是可以买卖的碳资产。</p>
          <p v-for="f in factors" :key="f.scope">{{ f.area }}{{ f.scope === 'MARKET' ? '（扣除已交易的绿电）' : '平均' }}排放因子：{{ f.year ? `${f.year} 年，` : '' }}{{ f.source }}</p></section>
        <section class="box"><div class="title"><h3>每日台账</h3><button type="button" class="quiet" data-ledger-tool @click="tool">下载核对工具</button></div>
          <p v-if="dayProblem" role="alert">{{ dayProblem }}</p>
          <div class="scroll"><table data-ledger-days><thead><tr><th>日期</th><th class="n">发电（kWh）</th><th class="n">用电</th><th class="n">买入</th><th class="n">卖出</th><th>数据等级</th><th>状态</th><th></th></tr></thead>
            <tbody><template v-for="d in days" :key="d.day"><tr :class="{ on: opened === d.day }"><td>{{ dayText(d.day) }}</td><td class="n">{{ kwhText(d.sums.PV) }}</td><td class="n">{{ kwhText(d.sums.load) }}</td><td class="n">{{ kwhText(d.sums.IN) }}</td><td class="n">{{ kwhText(d.sums.OUT) }}</td>
              <td>{{ (['A', 'B', 'C'] as const).filter(g => d.sums[g]).map(g => `${gradeNames[g]} ${percent(d.sums[g], d.sums.A + d.sums.B + d.sums.C)}`).join('　') }}</td>
              <td>{{ !d.closed ? '正在记账' : verdicts.get(d.day) ? verdicts.get(d.day)!.ok ? '核对通过' : verdicts.get(d.day)!.ok === null ? '有一项没能核对' : '核对不通过' : d.revision > 1 ? '已封存（更正过）' : '已封存' }}</td>
              <td class="acts"><button type="button" :disabled="!!busy" :data-ledger-check="d.day" @click="check(d.day)">核对</button><button type="button" :disabled="!!busy" @click="open(d.day)">{{ opened === d.day ? '收起' : '明细' }}</button><button type="button" :disabled="!!busy" @click="download(d.day)">下载凭证</button></td></tr>
              <tr v-if="opened === d.day" class="inner"><td colspan="8">
                <ul v-if="verdicts.get(d.day)" class="checks" data-ledger-verdict><li v-for="c in verdicts.get(d.day)!.checks" :key="c.key" :class="{ no: c.ok === false, un: c.ok === null }"><b>{{ c.ok ? '✓' : c.ok === null ? '？' : '✗' }} {{ c.title }}</b>{{ c.detail }}</li>
                  <li class="print">签名设备 {{ verdicts.get(d.day)!.devices.join('、') }}<template v-if="verdicts.get(d.day)!.root">，当日指纹 {{ verdicts.get(d.day)!.root }}</template></li></ul>
                <div class="scroll tall" tabindex="0"><table><thead><tr><th>时间</th><th v-if="has('PV')" class="n">发电累计读数（kWh）</th><th v-if="has('PV')" class="n">发电</th><th class="n">用电</th><th v-if="has('IN')" class="n">买入</th><th v-if="has('OUT')" class="n">卖出</th><th v-if="has('CHARGE')" class="n">充电</th><th v-if="has('DISCHARGE')" class="n">放电</th><th>等级</th></tr></thead>
                  <tbody><tr v-for="{ r, old } in rows" :key="r.seq" :class="{ old }"><td>{{ timeOf(r.from) }}–{{ endOf(r.to) }}</td><td v-if="has('PV')" class="n">{{ r.meters.PV ? kwhText(r.meters.PV[1]) : '—' }}</td><td v-if="has('PV')" class="n">{{ used(r, 'PV') }}</td><td class="n">{{ kwhText(r.load) }}</td>
                    <td v-if="has('IN')" class="n">{{ used(r, 'IN') }}</td><td v-if="has('OUT')" class="n">{{ used(r, 'OUT') }}</td><td v-if="has('CHARGE')" class="n">{{ used(r, 'CHARGE') }}</td><td v-if="has('DISCHARGE')" class="n">{{ used(r, 'DISCHARGE') }}</td>
                    <td>{{ gradeNames[r.grade] }}{{ old ? '（已被更正）' : r.replaces ? '（更正）' : '' }}</td></tr></tbody></table></div></td></tr></template></tbody></table></div>
          <p v-if="older">只列出最近的日期，合计包含整个月。</p>
          <p>甲：按时直接读表。乙：断线后补读，或者事后更正。丙：估算，等待更正。记录只能增加更正，不能修改或删除。</p></section>
        <section class="box"><h3>和电网账单核对</h3>
          <div v-if="shown.bill" class="scroll"><table><thead><tr><th></th><th class="n">电表合计（kWh）</th><th class="n">账单（kWh）</th><th class="n">相差</th><th>结果</th></tr></thead>
            <tbody><tr v-for="[name, c] in ([['从电网买入', shown.bill.bought], ['卖给电网', shown.bill.sold]] as const)" :key="name"><td>{{ name }}</td><td class="n">{{ kwhText(c.measured) }}</td><td class="n">{{ kwhText(c.billed) }}</td><td class="n">{{ percent(Math.abs(c.difference), c.billed) }}</td><td :class="{ bad: !c.fits }">{{ c.fits ? '一致' : '相差超过 0.5%，请核对' }}</td></tr></tbody></table></div>
          <p v-else>这个月还没有电网账单。</p></section>
      </template>
      <div class="two">
        <section class="box"><h3>电表</h3><div class="scroll"><table><thead><tr><th>名称</th><th>表号</th><th class="n">倍率</th><th class="n">累计读数（kWh）</th><th>检定有效期</th></tr></thead>
          <tbody><tr v-for="m in detail.meters" :key="m.role"><td>{{ m.name }}</td><td>{{ m.meterNo }}</td><td class="n">{{ m.ratio }}</td><td class="n">{{ m.readingWh == null ? '—' : kwhText(m.readingWh) }}</td><td>{{ m.checkedUntil ?? '未填写' }}</td></tr></tbody></table></div><p v-if="!detail.meters.length">还没有登记电表。</p></section>
        <section class="box"><h3>权属登记</h3><article v-for="(r, i) in [...detail.rights].reverse()" :key="r.from" class="right"><h4>{{ dayOf(r.from) }} 起{{ i ? '（以前）' : '' }}</h4>
          <p v-for="kind in order.filter(k => r.energy[k])" :key="kind"><b>{{ rightNames[kind] }}</b>{{ r.energy[kind]!.parties.map(p => `${p.name} ${shareText(p.share)}`).join('，') }}<small>{{ r.energy[kind]!.basis }}</small></p></article><p v-if="!detail.rights.length">还没有登记权属。</p></section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.ledger { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; color: #16263a; font-size: 14px; line-height: 1.5; font-variant-numeric: tabular-nums; }
.box { margin: 0; min-width: 0; padding: 16px; background: #fff; border-radius: 10px; box-shadow: 0 1px 3px #1b365d14; }
h2, h3, h4 { margin: 0; font-weight: 600; } h2 { font-size: 18px; } h3 { margin-bottom: 12px; font-size: 16px; } h4 { font-size: 14px; }
p { margin: 8px 0 0; color: #5a6b7f; } .ledger > p.box { margin: 0; }
small { display: block; color: #5a6b7f; font-size: 13px; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; } .head p { display: flex; gap: 4px 16px; flex-wrap: wrap; margin-top: 4px; } .head p b { color: #16263a; font-weight: 600; margin-left: -10px; }
.tag { display: inline-block; vertical-align: 2px; padding: 1px 10px; border-radius: 11px; color: #fff; background: #6d7d90; font-size: 12px; font-weight: 400; }
.figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 14px; } .figures span { color: #5a6b7f; } .figures strong { display: block; font-size: 24px; line-height: 1.35; font-weight: 600; white-space: nowrap; } .figures em { font-size: 13px; font-style: normal; font-weight: 400; color: #5a6b7f; } .figures p { margin: 0; font-size: 13px; }
.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 14px; align-items: start; }
.flow + .flow { margin-top: 16px; } .bar { display: flex; gap: 2px; height: 18px; margin-top: 6px; } .bar i { min-width: 3px; flex-basis: 0; } .bar i:first-child { border-radius: 5px 0 0 5px; } .bar i:last-child { border-radius: 0 5px 5px 0; }
.flow p { display: flex; gap: 4px 20px; flex-wrap: wrap; color: #16263a; } .flow span i { display: inline-block; width: 10px; height: 10px; margin-right: 6px; border-radius: 2px; }
.scroll { overflow-x: auto; } .tall { max-height: 420px; overflow: auto; }
table { width: 100%; border-collapse: collapse; } th, td { padding: 9px 12px; text-align: left; white-space: nowrap; font-size: 14px; } th { color: #5a6b7f; background: #eef5fc; font-size: 13px; font-weight: 500; } td { border-bottom: 1px solid #edf1f5; } .n { text-align: right; }
.tall th { position: sticky; top: 0; } .on > td { background: #f5f9fd; } .inner > td { padding: 12px; background: #f5f9fd; white-space: normal; } .inner table { background: #fff; } .old td { color: #7b8794; text-decoration: line-through; }
.acts { display: flex; gap: 14px; } .acts button { padding: 0; border: 0; background: none; color: #0d64b8; font: inherit; cursor: pointer; } .acts button:hover { text-decoration: underline; }
.state { margin: 0 0 12px; } .tonne { margin-top: 16px; }
.title { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.line { display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap; } .line label { display: grid; gap: 4px; color: #5a6b7f; font-size: 13px; }
select, input { box-sizing: border-box; height: 36px; min-height: 0; padding: 0 10px; border: 1px solid #c3d0dd; border-radius: 6px; background: #fff; color: #16263a; font: inherit; font-size: 14px; }
.main, .quiet { min-height: 36px; padding: 0 16px; border: 1px solid #0d64b8; border-radius: 6px; background: #0d64b8; color: #fff; font: inherit; white-space: nowrap; cursor: pointer; } .quiet { border-color: #b9cde2; background: #fff; color: #0d64b8; }
button:disabled { opacity: .55; cursor: default; } button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid #0d64b8; outline-offset: 1px; }
.found { display: grid; gap: 8px; margin: 14px 0 0; } .found > div { display: grid; grid-template-columns: 6em minmax(0, 1fr); gap: 12px; padding: 9px 12px; background: #f4f7fa; border-radius: 7px; } .found dt { color: #5a6b7f; } .found dd { margin: 0; overflow-wrap: anywhere; }
.checks { display: grid; gap: 6px; margin: 0 0 12px; padding: 0; list-style: none; } .checks b { display: inline-block; min-width: 6.5em; color: #1a7f43; font-weight: 600; } .checks .no b, .bad { color: #c22f2f; } .checks .un b { color: #8a5a00; } .checks .print { color: #5a6b7f; font-size: 13px; overflow-wrap: anywhere; }
.right + .right { margin-top: 14px; padding-top: 14px; border-top: 1px solid #edf1f5; } .right p b { margin-right: 10px; color: #16263a; font-weight: 600; }
</style>
