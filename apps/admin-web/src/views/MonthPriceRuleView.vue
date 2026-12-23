<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue';
import { fetchPublishedGeoOptions, type PublishedGeoOptions } from '../api/catalog';
import ProxyTariffRulesPanel from '../components/catalog-import/ProxyTariffRulesPanel.vue';
import RegionFilter from '../components/filters/RegionFilter.vue';
import { openingProvince, rememberProvince } from '../lib/lastProvince';
import { getOrCreateLocalAuditActor } from '../lib/localAuditActor';

const emit = defineEmits<{ guard: [value: boolean] }>();
const actorId = getOrCreateLocalAuditActor();
const provinces = shallowRef<PublishedGeoOptions['regions']>([]), province = ref(''), editing = ref(false), error = ref('');
function guard(value: boolean) { editing.value = value; emit('guard', value); }
function choose(id: string) { province.value = id; rememberProvince(provinces.value.find(row => row.regionObjectId === id)?.regionCode); }
onMounted(async () => {
  try {
    const found = await fetchPublishedGeoOptions('CN', undefined, undefined, undefined, { regionScope: 'PROVINCES' });
    provinces.value = found.regions.filter(row => row.level === 'PROVINCE');
    province.value = openingProvince(provinces.value)?.regionObjectId ?? '';
  } catch { error.value = '省份暂时无法读取，请刷新页面。'; }
});
</script>

<template>
  <section class="rule-panel" data-month-price-rule>
    <details class="card method">
      <summary>计算方法</summary>
      <ol>
        <li>用户填写某个月的代理购电价，或该月的分时电价。只有分时电价时，先按该省规则反算出代理购电价。</li>
        <li>用它除以该月已发布的代理购电价，得到比例。其他月份用各月已发布的代理购电价乘以这个比例；填了多个月时，取各月比例的平均值。</li>
        <li>每个月再加上当月自己的输配电费、线损费、系统运行费和基金附加，按该省的尖、峰、平、谷、深谷比例算出分时电价。哪些费用参与浮动，由该省规则决定。</li>
      </ol>
      <p>某个月缺少其中一项费用时，不会猜测数字，会提示缺少哪一项。各月费用在“代理购电价”页面维护。</p>
    </details>
    <RegionFilter depth="province" all-label="请选择" :provinces="provinces.map(row => ({ value: row.regionObjectId, label: row.displayName }))" :province="province" :disabled="editing" :error="error" @province="choose" />
    <ProxyTariffRulesPanel country-code="CN" :actor-id="actorId" follow-province :province-object-id="province || undefined" @guard-change="guard" />
  </section>
</template>
