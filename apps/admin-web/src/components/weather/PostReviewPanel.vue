<script setup lang="ts">
import { computed, inject, ref, shallowRef, type Ref } from 'vue';
import { postReview, type ReviewSummary } from '../../api/postReview';
import { useMapPlace } from '../../lib/mapPlace';
import { regionOf } from '../../../../../packages/ui-components/src/map/regions';
import FilterRow from '../filters/FilterRow.vue';
import RegionFilter from '../filters/RegionFilter.vue';

/** 后评估汇总: a reference for whoever maintains 参考值 and 修正系数. It only reads; nothing here goes into the resource data. */
const summary = shallowRef<ReviewSummary | null>(null), busy = ref(false), error = ref(''), done = ref(''), kind = ref('PV');
const place = useMapPlace(() => void load()), { ready, province, city, provinces, cities } = place;
const owner = computed(() => profile?.value?.owner ?? true), profile = inject<Ref<{ owner: boolean } | null> | null>('adminProfile', null);
let turn = 0;
async function load() {
  const own = ++turn;
  busy.value = true; error.value = '';
  try { const found = await postReview.load(city.value || province.value, !!province.value && ready.value && !cities.value.length, kind.value); if (own === turn) summary.value = found; }
  catch (reason) { if (own === turn) { summary.value = null; error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; } }
  finally { if (own === turn) busy.value = false; }
}
const share = (ppm: number) => `${(ppm / 10_000).toFixed(1)}%`, factor = (ppm: number) => (ppm / 1_000_000).toFixed(4);
// A project that only names its province or city has no smaller region.
const nameOf = (code: string) => (ready.value && code !== summary.value?.region && regionOf(code)?.name) || (code === summary.value?.region ? '没有写明下一级地区' : `地区 ${code}`);
const deeper = (code: string) => !city.value && code !== summary.value?.region && regionOf(code)?.level !== 'county';
const open = (code: string) => regionOf(code)?.level === 'city' ? place.pickCity(code) : place.pickProvince(code);

const form = ref<{ near: number; far: number; projects: number } | null>(null), wrong = ref('');
const edit = () => { const { nearBps, farBps, minProjects } = summary.value!.setting; done.value = wrong.value = ''; form.value = { near: nearBps / 100, far: farBps / 100, projects: minProjects }; };
async function save() {
  const now = form.value!, setting = { nearBps: Math.round(now.near * 100), farBps: Math.round(now.far * 100), minProjects: now.projects };
  wrong.value = !(setting.nearBps >= 100 && setting.nearBps <= 5000) ? '“基本一致”请填写 1 到 50 之间的数字。' : !(setting.farBps > setting.nearBps && setting.farBps <= 9000) ? '“明显偏高或偏低”要大于“基本一致”，不超过 90。'
    : !(Number.isInteger(setting.minProjects) && setting.minProjects >= 2 && setting.minProjects <= 100) ? '最少项目数请填写 2 到 100 之间的整数。' : '';
  if (wrong.value) return;
  busy.value = true;
  try { await postReview.save(setting); form.value = null; done.value = '已保存，马上生效。'; await load(); } catch (reason) { wrong.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; } finally { busy.value = false; }
}
void load();
</script>

<template>
  <div class="rule-panel" data-post-review>
    <RegionFilter depth="city" :provinces="provinces" :province="province" :cities="cities" :city="city" :city-placeholder="cities.length || !province ? '全省' : '直接看区县'" @province="place.pickProvince" @city="place.pickCity">
      <FilterRow label="类型" :options="[{ value: 'PV', label: '光伏' }, { value: 'WIND', label: '风电' }]" :model-value="kind" @update:model-value="kind = $event; load()" />
    </RegionFilter>
    <p class="notice" data-only-reference>这里只作参考。系统不会把这些数字写进资源计算值、参考值或修正系数；是否调整，由业务人员在“光伏参考小时与修正系数”里手工修改草稿，再由负责人发布。</p>
    <p v-if="done" class="notice" role="status">{{ done }}</p>
    <section class="card">
      <div class="toolbar-line"><h3>实际发电和预测的比较</h3><button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button></div>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <template v-else-if="summary">
        <div v-if="summary.rows.length" class="table-scroll" tabindex="0" :aria-busy="busy"><table>
          <thead><tr><th>地区</th><th>项目数</th><th>实际 ÷ 预测（中位数）</th><th>中间一半项目的范围</th><th>{{ kind === 'PV' ? '测算用的修正系数' : '测算用的风切变系数' }}（中位数）</th><th v-if="kind === 'PV'">按实际推算的系数（参考）</th><th>操作</th></tr></thead>
          <tbody><tr v-for="row in summary.rows" :key="row.region" :data-region="row.region"><td>{{ nameOf(row.region) }}</td><td>{{ row.projects }}</td><td>{{ share(row.ratio) }}</td><td>{{ row.low === undefined ? '—' : `${share(row.low)} ～ ${share(row.high!)}` }}</td><td>{{ row.factor === undefined ? '—' : factor(row.factor) }}</td><td v-if="kind === 'PV'"><template v-if="row.suggested !== undefined">{{ factor(row.suggested) }}<small>{{ row.projects }} 个项目</small></template><template v-else>—</template></td>
            <td><button v-if="deeper(row.region)" type="button" class="quiet" data-open @click="open(row.region)">看下一级</button></td></tr></tbody></table></div>
        <p v-else class="empty" data-empty>还没有项目数够的地区。</p>
        <p v-if="summary.tooFew" class="muted" data-too-few>另有 {{ summary.tooFew }} 个地区有数据，但项目不到 {{ summary.setting.minProjects }} 个，不显示。</p>
        <p v-if="summary.rows.some(row => row.low === undefined)" class="muted" data-few>不到 5 个项目的地区只显示中位数，避免看出单个项目的数据。</p>
        <p class="muted">只算满 12 个月数据、用平台资源数据测算过、并且只有光伏或只有风电的项目；示例项目不算。每个项目按最近一次打开后评估时的结果计算。看不到项目名称、业主和位置。</p>
      </template><p v-else role="status">正在读取…</p>
    </section>
    <section v-if="summary" class="card">
      <div class="toolbar-line"><h3>判断标准</h3><button v-if="owner && !form" type="button" class="quiet" data-setting-edit @click="edit">修改</button></div>
      <form v-if="form" data-setting-form novalidate @submit.prevent="save"><div class="fields">
        <label>相差多少以内算“基本一致”（%）<input v-model.number="form.near" type="number" min="1" max="50" step="0.5" data-near></label>
        <label>相差多少起算“明显偏高或偏低”（%）<input v-model.number="form.far" type="number" min="1" max="90" step="0.5" data-far></label>
        <label>一个地区至少几个项目才显示<input v-model.number="form.projects" type="number" min="2" max="100" step="1" data-projects><small>避免看出单个项目的情况</small></label></div>
        <p v-if="wrong" role="alert">{{ wrong }}</p><div class="actions"><button class="primary" :disabled="busy">保存</button><button type="button" class="quiet" @click="form = null">取消</button></div></form>
      <p v-else data-setting>±{{ summary.setting.nearBps / 100 }}% 以内为基本一致，相差 {{ summary.setting.farBps / 100 }}% 及以上为明显偏高或明显偏低。用户的后评估页面用同样的标准。一个地区至少 {{ summary.setting.minProjects }} 个项目才显示。</p>
    </section>
  </div>
</template>

<style scoped>small { display: block; color: var(--yhc-text-muted); }</style>
