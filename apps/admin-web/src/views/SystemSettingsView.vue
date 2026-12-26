<script setup lang="ts">
import { computed } from 'vue';
import HomeInfoSettings from './HomeInfoSettings.vue';
import ServiceAccountReplies from './ServiceAccountReplies.vue';
import LoginAnnouncementSettings from './LoginAnnouncementSettings.vue';
import UpdateNoticeSettings from './UpdateNoticeSettings.vue';
import ConsumptionBillingSettings from './ConsumptionBillingSettings.vue';
import PaymentSettings from './PaymentSettings.vue';
import PlatformContact from './PlatformContact.vue';
import ReferralRewardSettings from './ReferralRewardSettings.vue';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import { acceptanceProfile } from '../lib/acceptanceSession';
import { usePageParts, type PagePart as Part } from '../lib/pageParts';

/** The pages 套餐与收费 and 首页与公告. */
const props = defineProps<{ section: 'billing' | 'notices' }>();

const notices: readonly Part[] = [
  { key: 'home', title: '首页信息', icon: 'home', text: '用户打开桌面端时看到的主题语和三张介绍卡片' },
  { key: 'update', title: '更新公告', icon: 'release', text: '有新版本时，提醒用户更新的内容' },
  { key: 'login', title: '登录公告', icon: 'notice', text: '用户登录后弹出的活动和通知' },
  { key: 'replies', title: '服务号自动回复', icon: 'message', text: '用户关注公众号或发文字时，自动回复什么' },
  { key: 'contact', title: '平台联系方式', icon: 'account', text: '平台电话、客服链接和各个二维码' },
];
/** 收款, 赠送, OEM 价格 and 充值档位 are read and saved together in PaymentSettings. */
const payment: readonly Part[] = [
  { key: 'payment', title: '收款开关', icon: 'finance', text: '是否开放在线付款，AI 对话是否扣点', section: '价格与收款' },
  { key: 'oem', title: 'OEM 价格与推广佣金', icon: 'company', text: '个人、团队 OEM 的价格，月费赠点和推广佣金', section: '价格与收款' },
  { key: 'tiers', title: '源力点充值档位', icon: 'billing', text: '用户充值时可以选的金额和到账点数', section: '价格与收款' },
];
const rewards: Part = { key: 'rewards', title: '注册与推荐奖励', icon: 'account', text: '新用户注册和推荐新用户时送多少源力点', section: '赠送与扣费' };
const billing = computed<readonly Part[]>(() => [...payment, rewards,
  { key: 'usage', title: '扣费规则', icon: 'recognition', text: 'AI 对话和云端数据按用量怎么扣源力点', section: '赠送与扣费' },
  ...(acceptanceProfile.value?.environment === 'local' ? [{ key: 'referral', title: '推荐注册奖励', icon: 'account', text: '本机试用时的推荐奖励', section: '赠送与扣费' } as const] : [])]);
const { part, parts, openPart } = usePageParts(() => props.section === 'billing' ? billing.value : notices);
const inPayment = computed(() => part.value === rewards.key || payment.some(row => row.key === part.value));
</script>

<template>
  <div>
    <PageCards v-if="!part" :parts="parts" @open="openPart" />
    <section v-show="part" class="catalog-view settings-view">
      <template v-if="section === 'billing'">
        <PagePart :active="inPayment"><PaymentSettings :part="part" /></PagePart>
        <PagePart :active="part === 'usage'"><ConsumptionBillingSettings /></PagePart>
        <PagePart :active="part === 'referral'"><ReferralRewardSettings /></PagePart>
      </template>
      <template v-else>
        <PagePart :active="part === 'home'"><HomeInfoSettings /></PagePart>
        <PagePart :active="part === 'update'"><UpdateNoticeSettings /></PagePart>
        <PagePart :active="part === 'login'"><LoginAnnouncementSettings /></PagePart>
        <PagePart :active="part === 'replies'"><ServiceAccountReplies /></PagePart>
        <PagePart :active="part === 'contact'"><PlatformContact /></PagePart>
      </template>
    </section>
  </div>
</template>
