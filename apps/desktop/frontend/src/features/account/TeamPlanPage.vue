<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { accountEditions, editionHighlights, formatYuan, teamOptions } from "./accountEditionGuide";
import type { PermanentOemStatus } from "./ProductPayment.vue";

const props = withDefaults(defineProps<{
  backLabel?: string;
  modal?: boolean;
  paymentStatus?: PermanentOemStatus;
  loginRequired?: boolean;
  /** Comes with the edition, as set in the admin. */ teamPoints?: number | undefined;
}>(), { backLabel: "返回项目库" });
const emit = defineEmits<{ back: []; purchase: []; login: [] }>();
const plan = accountEditions.team;
const dialog = ref<HTMLDialogElement | null>(null);
const selected = ref<string[]>([]);
const basePrice = plan.amountFen / 100;
const advance = computed(() => teamOptions
  .filter(option => selected.value.includes(option.id))
  .reduce((sum, option) => sum + (option.price ?? 0) * 30 / 100, 0));

onMounted(() => { if (props.modal) dialog.value?.showModal?.(); });
</script>

<template>
  <component :is="modal ? 'dialog' : 'section'" ref="dialog" class="team-plan" :class="{ 'team-plan-modal': modal }"
    aria-labelledby="team-plan-title" @cancel.prevent="emit('back')">
    <button type="button" class="team-plan-back" @click="emit('back')">{{ backLabel }}</button>
    <div class="team-plan-card">
      <header>
        <h1 id="team-plan-title">{{ plan.title }}</h1>
        <p class="team-plan-price"><strong>{{ formatYuan(basePrice) }}</strong><span>一次性开通</span></p>
      </header>
      <ul><li v-for="item in editionHighlights('team', null, teamPoints)" :key="item">{{ item }}</li></ul>
      <fieldset class="team-options">
        <legend>选配服务</legend>
        <label v-for="option in teamOptions" :key="option.id">
          <input v-model="selected" type="checkbox" :value="option.id" />
          <span>{{ option.label }}</span>
          <small v-if="option.price !== null">{{ formatYuan(option.price) }} · 预付 {{ formatYuan(option.price * 30 / 100) }}</small>
          <small v-else>{{ option.quote }}</small>
        </label>
        <dl>
          <div><dt>选配预付款（30%）</dt><dd>{{ formatYuan(advance) }}</dd></div>
          <div><dt>基础版 + 选配预付试算</dt><dd>{{ formatYuan(basePrice + advance) }}</dd></div>
        </dl>
        <p v-if="selected.includes('custom') || selected.includes('private')">需要报价的服务暂未计入试算。</p>
        <p>本次支付基础价 {{ formatYuan(basePrice) }}，选配金额用于试算。</p>
      </fieldset>
      <p v-if="paymentStatus === 'owned'" class="team-plan-status">此版本已开通。</p>
      <button v-else-if="paymentStatus === 'available'" type="button" class="team-purchase" @click="emit('purchase')">
        支付 {{ formatYuan(basePrice) }} 开通团队基础版
      </button>
      <button v-else-if="loginRequired" type="button" class="team-purchase" @click="emit('login')">登录后开通</button>
      <p v-else-if="paymentStatus === 'loading'" class="team-plan-status" role="status">正在读取支付状态…</p>
      <p v-else class="team-plan-status">当前无法按此报价在线开通。</p>
    </div>
  </component>
</template>

<style scoped>
.team-plan { max-width: 42rem; }
.team-plan-modal { box-sizing: border-box; width: min(42rem, calc(100% - 32px)); max-height: calc(100% - 32px); padding: 16px; border: 1px solid var(--approved-line); border-radius: 16px; color: var(--approved-ink); background: #fff; }
.team-plan-modal::backdrop { background: #102c4377; }
.team-plan-back, .team-purchase { min-height: 40px; padding: 0 12px; border: 1px solid var(--approved-line); border-radius: 8px; color: var(--approved-blue); background: #fff; font: inherit; cursor: pointer; }
.team-purchase { margin-top: 14px; background: #155b93; color: white; border-color: #155b93; }
.team-plan-card { margin-top: 12px; padding: clamp(12px, 3vw, 24px); border: 1px solid var(--approved-line); border-radius: 14px; color: var(--approved-ink); background: #fff; }
.team-plan h1 { margin: 0; font-size: var(--desktop-font-title); }
.team-plan-price { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; margin: 8px 0 0; }
.team-plan-price strong { color: var(--approved-blue); font-size: clamp(1.6rem, 4vw, 2.2rem); }
.team-plan-price span, .team-plan-status, small, .team-options p { color: var(--approved-muted); }
.team-plan ul { padding-inline-start: 1.25rem; line-height: 1.8; }
.team-options { padding: 0; border: none; border-top: 1px solid var(--approved-line); }
.team-options legend { padding: 0 8px 0 0; font-weight: 650; }
.team-options label, .team-options dl div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; padding: 6px 0; }
.team-options small, .team-options dd { margin: 0 0 0 auto; }
.team-options dl { margin: 8px 0; padding: 8px; background: #f0f5f9; border-radius: 8px; }
.team-options dd { font-weight: 650; font-variant-numeric: tabular-nums; }
.team-options p, .team-plan-status { margin: 8px 0 0; }
</style>
