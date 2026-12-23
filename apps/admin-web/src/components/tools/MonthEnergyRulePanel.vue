<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { annualFromMonth } from '@yhcpower/domain/grid-capacity';
import { readCalculationRule } from '../../api/calculationRules';

const emit = defineEmits<{ 'open-load': [] }>();
const weights = ref<string[] | null>(null), loaded = ref(false), error = ref(''), month = ref(2), energy = ref('7');
onMounted(load);
async function load() {
  error.value = '';
  try { weights.value = (await readCalculationRule()).monthWeights; loaded.value = true; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '月份权重暂时无法读取。'; }
}
const annual = computed(() => {
  if (!weights.value || !/^\d{1,9}(?:\.\d{1,4})?$/.test(energy.value.trim())) return '请核对输入';
  const value = annualFromMonth(energy.value.trim(), month.value, weights.value);
  return value === null ? '不推算' : `${value} 万度`;
});
</script>

<template>
  <section class="rule-panel" data-month-energy-rule>
    <p v-if="error" class="notice error" role="alert">{{ error }} <button type="button" class="quiet" @click="load">重新读取</button></p>
    <section class="card">
      <p class="formula"><b>计算方法</b>全年用电量 = 该月用电量 × 12 个月权重之和 ÷ 该月权重。不再用“单月 × 12”。</p>
      <p v-if="loaded && !weights" role="status">默认排班还没有发布月份权重，单月用电量暂时不能推全年。</p>
      <div v-if="weights" class="table-scroll" tabindex="0">
        <table><thead><tr><th v-for="value in 12" :key="value">{{ value }}月</th></tr></thead>
          <tbody><tr><td v-for="(value, index) in weights" :key="index" data-weight>{{ value }}</td></tr></tbody></table>
      </div>
      <p>月份权重取自默认排班，也用来生成全年负荷。为避免两处数字不一致，只在“排班与负荷”里修改。<button type="button" class="quiet" data-open-load @click="emit('open-load')">去修改月份权重</button></p>
    </section>
    <section v-if="weights" class="card" aria-label="试算">
      <h3>试算</h3>
      <div class="trial">
        <label>月份<select v-model.number="month"><option v-for="value in 12" :key="value" :value="value">{{ value }}月</option></select></label>
        <label>该月用电量（万度）<input v-model="energy" data-trial inputmode="decimal"></label>
        <dl><div><dt>推算全年</dt><dd data-annual>{{ annual }}</dd></div></dl>
      </div>
    </section>
  </section>
</template>
