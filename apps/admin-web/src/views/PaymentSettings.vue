<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { fetchPaymentSettings, savePaymentSettings, type PaymentSettings } from '../api/paymentSettings';

/** The settings are read and saved together; the page shows one part of them at a time. */
const props = defineProps<{ part: string }>();

type TierDraft = { id: number; code: string; amount: string; points: string };
const settings = ref<PaymentSettings>();
const paymentEnabled = ref(false);
const aiDebitEnabled = ref(false);
const welcomeLoginPoints = ref('');
const referralRewardPoints = ref('');
const personalOemPrice = ref('');
const personalOemMonthlyPrice = ref('');
const personalOemMonthlyBonusPoints = ref('');
const teamOemPrice = ref('');
const teamOemTeamPoints = ref('');
const promotionRate = ref('');
const promotionDays = ref('');
const tiers = ref<TierDraft[]>([]);
const busy = ref(false);
const message = ref('');
const error = ref('');
let nextId = 0;
const maxInteger = 2_147_483_647;
const maxTiers = 50;
const paymentConfigured = computed(() => settings.value?.wechatConfigured || settings.value?.alipayConfigured);

function positiveInteger(text: string): number | null {
  const value = Number(text);
  return /^[1-9]\d*$/.test(text) && value <= maxInteger ? value : null;
}

function amountInFen(text: string, minimum = 1): number | null {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const fen = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return fen >= minimum && fen <= maxInteger ? fen : null;
}

const validation = computed(() => {
  if ((paymentEnabled.value || aiDebitEnabled.value) && !paymentConfigured.value) {
    return '请先到“系统管理”的“系统配置”里填写微信支付或支付宝。';
  }
  if (paymentEnabled.value && !tiers.value.length) return '收款启用前请添加一个充值档位。';
  if (welcomeLoginPoints.value !== '0' && positiveInteger(welcomeLoginPoints.value) === null) {
    return '请输入有效的首登赠送点数，填 0 可停发。';
  }
  if (settings.value?.referralRewardPoints !== undefined
      && referralRewardPoints.value !== '0' && positiveInteger(referralRewardPoints.value) === null) {
    return '请输入有效的推荐奖励点数，填 0 可停发。';
  }
  if ([personalOemPrice.value, personalOemMonthlyPrice.value, teamOemPrice.value].some(price => amountInFen(price) === null)) {
    return '请输入有效的 OEM 价格，金额最多保留两位小数。';
  }
  if (personalOemMonthlyBonusPoints.value !== '0' && positiveInteger(personalOemMonthlyBonusPoints.value) === null) {
    return '请输入有效的个人 OEM 月费赠点，填 0 可停发。';
  }
  if (teamOemTeamPoints.value !== '0' && positiveInteger(teamOemTeamPoints.value) === null) {
    return '请输入有效的团队源力点，填 0 表示不送。';
  }
  const rate = amountInFen(promotionRate.value, 0);
  if (rate === null || rate > 10_000) return '推广佣金比例须在 0% 至 100% 之间，最多两位小数。';
  if (!/^[0-9]{1,3}$/.test(promotionDays.value) || Number(promotionDays.value) > 365) return '推广结算天数须在 0 至 365 之间。';
  const codes = new Set<string>();
  for (const tier of tiers.value) {
    if (!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(tier.code)) return '档位编号请用大写字母或数字开头。';
    if (codes.has(tier.code)) return '充值档位编号不能重复。';
    codes.add(tier.code);
    if (amountInFen(tier.amount) === null || positiveInteger(tier.points) === null) {
      return '请为每个档位填写正金额和到账点数。金额最多保留两位小数。';
    }
  }
  return '';
});

function adopt(value: PaymentSettings) {
  settings.value = value;
  paymentEnabled.value = value.paymentEnabled;
  aiDebitEnabled.value = value.aiDebitEnabled;
  welcomeLoginPoints.value = value.welcomeLoginPoints.toString();
  referralRewardPoints.value = value.referralRewardPoints?.toString() ?? '';
  personalOemPrice.value = (value.personalOemPriceFen / 100).toFixed(2);
  personalOemMonthlyPrice.value = ((value.personalOemMonthlyPriceFen ?? 990) / 100).toFixed(2);
  personalOemMonthlyBonusPoints.value = String(value.personalOemMonthlyBonusPoints ?? 8_000);
  teamOemPrice.value = (value.teamOemPriceFen / 100).toFixed(2);
  teamOemTeamPoints.value = String(value.teamOemTeamPoints ?? 0);
  promotionRate.value = String((value.promotionRateBps ?? 3000) / 100);
  promotionDays.value = String(value.promotionWaitDays ?? 7);
  tiers.value = value.rechargeTiers.map(tier => ({
    id: ++nextId, code: tier.code, amount: (tier.amountFen / 100).toFixed(2), points: String(tier.points),
  }));
}

function addTier() {
  tiers.value.push({ id: ++nextId, code: '', amount: '', points: '' });
}

async function load() {
  if (busy.value) return;
  busy.value = true;
  error.value = message.value = '';
  try { adopt(await fetchPaymentSettings()); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '暂时无法读取支付设置。'; }
  finally { busy.value = false; }
}

async function save() {
  if (!settings.value || busy.value || validation.value) return;
  busy.value = true;
  error.value = message.value = '';
  try {
    adopt(await savePaymentSettings({
      expectedRevision: settings.value.revision,
      paymentEnabled: paymentEnabled.value, aiDebitEnabled: aiDebitEnabled.value,
      welcomeLoginPoints: Number(welcomeLoginPoints.value),
      ...(settings.value.referralRewardPoints === undefined ? {} : { referralRewardPoints: Number(referralRewardPoints.value) }),
      personalOemPriceFen: amountInFen(personalOemPrice.value)!,
      personalOemMonthlyPriceFen: amountInFen(personalOemMonthlyPrice.value)!,
      personalOemMonthlyBonusPoints: Number(personalOemMonthlyBonusPoints.value),
      teamOemPriceFen: amountInFen(teamOemPrice.value)!,
      ...(settings.value.teamOemTeamPoints === undefined ? {} : { teamOemTeamPoints: Number(teamOemTeamPoints.value) }),
      ...(settings.value.promotionRateBps === undefined && promotionRate.value === '30' && promotionDays.value === '7' ? {} : {
        promotionRateBps: amountInFen(promotionRate.value, 0)!,
        promotionWaitDays: Number(promotionDays.value),
      }),
      rechargeTiers: tiers.value.map(tier => ({
        code: tier.code, amountFen: amountInFen(tier.amount)!, points: positiveInteger(tier.points)!,
      })),
    }));
    message.value = '已保存。';
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '暂时无法保存支付设置。';
  } finally {
    busy.value = false;
  }
}

onMounted(() => void load());
// Leaving a part takes back what was typed and not saved, so that another part never saves it unseen.
watch(() => props.part, () => { if (settings.value && !busy.value) adopt(settings.value); message.value = ''; });
</script>

<template>
  <section class="settings-panel" data-payment-settings :aria-busy="busy">
    <p v-if="busy && !settings" role="status">正在读取支付设置…</p>
    <p v-if="error" class="notice error" role="alert">{{ error }}
      <button v-if="!settings" type="button" :disabled="busy" @click="load">重新读取</button>
    </p>
    <form v-if="settings" class="editor" @submit.prevent="save">
      <template v-if="part === 'payment'">
        <div id="payment-channel-status" class="span payment-channel-status">
          <p>微信支付商户{{ settings.wechatConfigured ? '已配置' : '未配置' }}</p>
          <p>支付宝商户{{ settings.alipayConfigured ? '已配置' : '未配置' }}</p>
        </div>
        <label class="payment-option">
          <input v-model="paymentEnabled" name="paymentEnabled" type="checkbox" aria-describedby="payment-channel-status"
            :disabled="busy || (!paymentConfigured && !paymentEnabled)">
          <span>启用在线收款<small>控制源力点充值和 OEM 新订单。</small></span>
        </label>
        <label class="payment-option">
          <input v-model="aiDebitEnabled" name="aiDebitEnabled" type="checkbox" aria-describedby="payment-channel-status"
            :disabled="busy || (!paymentConfigured && !aiDebitEnabled)">
          <span>启用联网 AI 实际扣点<small>按模型实际用量扣点，余额低于 1,000 点时提示充值。</small></span>
        </label>
      </template>
      <template v-if="part === 'rewards'">
        <label>新用户注册赠送（源力点）
          <input v-model.trim="welcomeLoginPoints" name="welcomeLoginPoints" inputmode="numeric" maxlength="10" required :disabled="busy">
          <small>新账号首次登录时到账，填 0 停发。</small>
        </label>
        <template v-if="settings.referralRewardPoints !== undefined">
          <label>每位有效推荐奖励（源力点）
            <input v-model.trim="referralRewardPoints" name="referralRewardPoints" inputmode="numeric" maxlength="10" required :disabled="busy">
            <small>受邀新用户确认注册后，向推荐人发放一次，填 0 停发。</small>
          </label>
        </template>
      </template>
      <template v-if="part === 'oem'">
        <label>个人 OEM 价格（元）
          <input v-model.trim="personalOemPrice" name="personalOemPrice" inputmode="decimal" maxlength="11" required :disabled="busy">
        </label>
        <label>团队 OEM 价格（元）
          <input v-model.trim="teamOemPrice" name="teamOemPrice" inputmode="decimal" maxlength="11" required :disabled="busy">
        </label>
        <label v-if="settings.teamOemTeamPoints !== undefined">团队版送的团队源力点
          <input v-model.trim="teamOemTeamPoints" name="teamOemTeamPoints" inputmode="numeric" maxlength="10" required :disabled="busy" aria-describedby="team-points-hint">
          <small id="team-points-hint">每次购买或续费团队版后，进入团队钱包，不进购买人的个人余额。填 0 不送，价格页面也不写。只对以后的付款有效。</small>
        </label>
        <label>个人 OEM 月费（元）
          <input v-model.trim="personalOemMonthlyPrice" name="personalOemMonthlyPrice" inputmode="decimal" maxlength="11" required :disabled="busy">
        </label>
        <label>个人 OEM 月费每次赠送点数
          <input v-model.trim="personalOemMonthlyBonusPoints" name="personalOemMonthlyBonusPoints" inputmode="numeric"
            maxlength="10" required :disabled="busy" aria-describedby="monthly-oem-bonus-hint">
          <small id="monthly-oem-bonus-hint">开通或续费成功后到账，填 0 停发。</small>
        </label>
        <label>推广佣金比例（%）
          <input v-model.trim="promotionRate" name="promotionRate" inputmode="decimal" maxlength="6" required :disabled="busy">
        </label>
        <label>推广收益结算等待（天）
          <input v-model.trim="promotionDays" name="promotionDays" inputmode="numeric" maxlength="3" required :disabled="busy">
        </label>
      </template>
      <div v-if="part === 'tiers'" class="span recharge-tiers">
        <p class="hint">充值折扣按 ¥10／10,000 点计算。小程序里也能付款时，改价后请到“系统配置”的“小程序内付款”重新建立商品。</p>
        <div v-for="(tier, index) in tiers" :key="tier.id" class="recharge-tier" role="group" :aria-label="'充值档位 ' + (index + 1)">
          <label>档位编号
            <input v-model.trim="tier.code" name="tierCode" maxlength="32" autocapitalize="characters" required :disabled="busy">
          </label>
          <label>金额（元）
            <input v-model.trim="tier.amount" name="tierAmount" inputmode="decimal" maxlength="11" required :disabled="busy">
          </label>
          <label>到账点数
            <input v-model.trim="tier.points" name="tierPoints" inputmode="numeric" maxlength="10" required :disabled="busy">
          </label>
          <button type="button" class="quiet" :disabled="busy" @click="tiers.splice(index, 1)">移除档位</button>
        </div>
        <button type="button" class="quiet" data-add-recharge-tier :disabled="busy || tiers.length >= maxTiers" @click="addTier">添加充值档位</button>
      </div>
      <p v-if="validation" class="span field-error" role="status">{{ validation }}</p>
      <div class="span actions">
        <button type="submit" class="primary" :disabled="busy || Boolean(validation)">保存</button>
        <button type="button" class="quiet" :disabled="busy" @click="load">重新读取</button>
        <span role="status">{{ message }}</span>
      </div>
    </form>
  </section>
</template>

<style scoped>
.editor .payment-option { display: flex; align-items: center; gap: 8px; align-self: end; }
.payment-channel-status { display: flex; flex-wrap: wrap; gap: 6px 20px; }
.payment-channel-status p { margin: 0; }
.field-error { color: var(--yhc-danger); }
.recharge-tiers { display: grid; gap: 12px; }
.recharge-tiers > button { justify-self: start; }
.recharge-tier { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) auto; gap: 10px; align-items: end; }
.recharge-tier input { width: 100%; min-width: 0; }
@media (max-width: 720px) {
  .recharge-tier { grid-template-columns: 1fr; }
  .recharge-tier > button { justify-self: start; }
}
</style>
