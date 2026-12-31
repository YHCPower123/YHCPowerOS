<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue';
import type { BuildPort } from '../../application/buildRecords';
import { bpsOf, dayTiers, modeNames, monthBefore, monthText, priceKeyText, sameKey, saleFault, tierNames, typed, type Agreement, type PriceChoice, type PriceKey, type SaleMode, type Tier } from '../../application/projectSale';

/** 结算约定: saving makes a new version, the one before stays. */
const props = defineProps<{ project: string; port: BuildPort; before: Agreement | null; today: string; busy: boolean }>();
const emit = defineEmits<{ save: [body: Record<string, unknown>]; cancel: [] }>();
const old = props.before, about: Readonly<Record<SaleMode, string>> = { DISCOUNT: '光伏电按当地电网电价打折卖给用电方', FIXED: '每度电一个价，不随电网电价变', SAVING: '按用光伏电省下的电网电费，分一定比例' };
const each = !!old && old.mode === 'DISCOUNT' && !old.discounts.ALL;
const form = reactive({ fromDay: old ? props.today : `${props.today.slice(0, 7)}-01`, userName: old?.userName ?? '', userContact: old?.userContact ?? '', mode: old?.mode ?? 'DISCOUNT' as SaleMode, perTier: each,
  all: old?.discounts.ALL ? String(old.discounts.ALL / 100) : '', tiers: Object.fromEntries(dayTiers.map(tier => [tier, each && old!.discounts[tier] ? String(old!.discounts[tier]! / 100) : ''])) as Record<Tier, string>,
  price: old?.fixedPrice ?? '', saving: old?.savingBps ? String(old.savingBps / 100) : '', surplus: old?.surplusPrice ?? '', billDay: old?.billDay ?? 5, payDays: old?.payDays ?? 15, bank: old?.account?.bank ?? '', name: old?.account?.name ?? '', number: old?.account?.number ?? '' });
const wrong = ref('');

// The published prices of the place in the last finished month, to say which of them the user pays.
const month = monthBefore(props.today), choices = shallowRef<readonly PriceChoice[] | null>(null), key = shallowRef<PriceKey | null>(old?.priceKey ?? null), unread = ref('');
const offered = computed(() => key.value && !choices.value?.some(row => sameKey(row.key, key.value)) ? [{ key: key.value, rates: {} }, ...choices.value ?? []] : choices.value ?? []);
const chosen = computed({ get: () => offered.value.findIndex(row => sameKey(row.key, key.value)), set: at => { key.value = offered.value[at]?.key ?? null; } });
const ratesText = computed(() => { const rates = offered.value[chosen.value]?.rates ?? {}; return dayTiers.filter(tier => rates[tier]).map(tier => `${tierNames[tier]} ${rates[tier]}`).join('，'); });
async function readPrices() {
  unread.value = '';
  try { choices.value = (await props.port.salePrices(props.project, month)).choices; } catch (reason) { unread.value = saleFault(reason); }
}
void readPrices();

function save() {
  const discounts: Partial<Record<Tier, number>> = {};
  let badDiscount = false;
  if (form.mode === 'DISCOUNT') for (const tier of form.perTier ? dayTiers : ['ALL'] as const) {
    const text = tier === 'ALL' ? form.all : form.tiers[tier];
    if (!String(text).trim()) continue;
    const bps = bpsOf(text);
    if (bps === null) badDiscount = true; else discounts[tier] = bps;
  }
  const price = typed(form.price, 8, 1000), saving = bpsOf(form.saving), surplus = String(form.surplus).trim() ? typed(form.surplus, 8, 1000) : null, whole = (value: unknown, least: number, most: number) => Number.isInteger(value) && Number(value) >= least && Number(value) <= most;
  wrong.value = !form.userName.trim() ? '请填写用电方名称。' : !form.fromDay ? '请选择从哪天起按这个约定结算。' : badDiscount ? '折扣请填写大于 0、不超过 100 的数字，最多两位小数。' : form.mode === 'DISCOUNT' && !Object.keys(discounts).length ? '请填写折扣。'
    : form.mode === 'FIXED' && !(Number(price) > 0) ? '请填写每度电的单价，例如 0.55。' : form.mode === 'SAVING' && saving === null ? '分成比例请填写大于 0、不超过 100 的数字。' : String(form.surplus).trim() && surplus === null ? '上网电价请填写数字，或者不填。'
    : !whole(form.billDay, 1, 28) ? '出单日请填写 1 到 28。' : !whole(form.payDays, 0, 180) ? '付款天数请填写 0 到 180。' : '';
  if (wrong.value) return;
  emit('save', { fromDay: form.fromDay, userName: form.userName.trim(), userContact: form.userContact.trim(), mode: form.mode, discounts, fixedPrice: form.mode === 'FIXED' ? price : null, savingBps: form.mode === 'SAVING' ? saving : null,
    priceKey: form.mode === 'FIXED' ? null : key.value, surplusPrice: surplus, billDay: form.billDay, payDays: form.payDays, account: { bank: form.bank.trim(), name: form.name.trim(), number: form.number.trim() } });
}
</script>

<template>
  <form class="form" data-terms-form novalidate @submit.prevent="save">
    <h3>{{ old ? '改约定：新增一版，原来的保留' : '填写结算约定' }}</h3>
    <div class="pair"><label>用电方名称<input v-model="form.userName" maxlength="80" placeholder="例如：某某工厂" data-terms-user></label><label>联系人和电话<input v-model="form.userContact" maxlength="80" placeholder="可以不填"></label>
      <label>从哪天起<input v-model="form.fromDay" type="date" data-terms-from><small>{{ old ? '一个月按月初那天的约定结算' : '电量从这一天开始计' }}</small></label></div>
    <fieldset><legend>电费怎么算</legend>
      <div class="choices"><label v-for="(title, mode) in modeNames" :key="mode" class="choice" :class="{ chosen: form.mode === mode }"><input v-model="form.mode" type="radio" name="sale-mode" :value="mode"><span><b>{{ title }}</b><small>{{ about[mode] }}</small></span></label></div>
      <template v-if="form.mode === 'DISCOUNT'">
        <div class="pair"><label v-if="!form.perTier">按电网电价的百分之几<input v-model="form.all" inputmode="decimal" placeholder="例如 85，就是八五折" data-terms-all></label>
          <template v-else><label v-for="tier in dayTiers" :key="tier">{{ tierNames[tier] }}（%）<input v-model="form.tiers[tier]" inputmode="decimal" placeholder="没有就不填" :data-terms-tier="tier"></label></template></div>
        <button type="button" class="plain" data-terms-each @click="form.perTier = !form.perTier">{{ form.perTier ? '各时段用同一个折扣' : '各时段折扣不同' }}</button></template>
      <div v-else class="pair"><label v-if="form.mode === 'FIXED'">单价（元/度）<input v-model="form.price" inputmode="decimal" placeholder="例如 0.55" data-terms-price></label><label v-else>业主分得（%）<input v-model="form.saving" inputmode="decimal" placeholder="例如 80" data-terms-saving></label></div>
      <template v-if="form.mode !== 'FIXED'">
        <p v-if="unread" class="fault" role="alert">{{ unread }} <button type="button" @click="readPrices">重试</button></p>
        <p v-else-if="!choices" class="soft" role="status">正在读取当地电价…</p>
        <label v-if="offered.length">用电方执行哪种电网电价<select v-model="chosen" data-terms-key><option :value="-1">先不选，出单时手工填写电价</option><option v-for="(row, at) in offered" :key="at" :value="at">{{ priceKeyText(row.key) }}</option></select><small>{{ ratesText ? `${monthText(month)}：${ratesText}（元/度）` : '可以对照用电方的电费账单来选' }}</small></label>
        <p v-else-if="choices" class="note" data-terms-none>当地还没有查到已公布的电价，或者项目没有选地区。可以先保存约定，出单时手工填写电价。</p></template>
      <div class="pair"><label>上网电价（元/度）<input v-model="form.surplus" inputmode="decimal" placeholder="没有就不填" data-terms-surplus><small>只在用电方代收上网电费、再付给业主时填写</small></label></div></fieldset>
    <fieldset><legend>什么时候付</legend><div class="pair"><label>每月几号出上月的单<input v-model.number="form.billDay" type="number" min="1" max="28" data-terms-day></label><label>出单后几天内付款<input v-model.number="form.payDays" type="number" min="0" max="180" data-terms-pay></label></div></fieldset>
    <fieldset><legend>付到哪个账户</legend><p class="soft">写在电费单上，用电方直接付到这个账户，钱不经过平台。约定里只有业主和团队负责人、管理员看得到；出单后写在电费单上。</p>
      <div class="pair"><label>户名<input v-model="form.name" maxlength="80" autocomplete="off" data-terms-name></label><label>账号<input v-model="form.number" maxlength="60" autocomplete="off" data-terms-number></label><label>开户行<input v-model="form.bank" maxlength="80" autocomplete="off"></label></div></fieldset>
    <p v-if="wrong" class="fault" role="alert">{{ wrong }}</p>
    <div class="actions"><button type="submit" class="library-primary" :disabled="busy">{{ busy ? '正在保存…' : '保存约定' }}</button><button type="button" :disabled="busy" @click="emit('cancel')">取消</button></div>
  </form>
</template>

<style scoped src="./sale.css"></style>
