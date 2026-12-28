<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { siteConfig, type SiteConfig } from '../api/siteConfig';
import LoginCodeSettings from '../components/LoginCodeSettings.vue';
import OwnerPassword from '../components/OwnerPassword.vue';
import PageCards from '../components/PageCards.vue';
import PagePart from '../components/PagePart.vue';
import SiteConfigSection from '../components/SiteConfigSection.vue';
import VirtualPayGoods from '../components/VirtualPayGoods.vue';
import VerificationFiles from '../components/VerificationFiles.vue';
import { passwordSet } from '../lib/acceptanceSession';
import { usePageParts, type PagePart as Part } from '../lib/pageParts';
import { configSections, type ConfigGroup } from '../lib/siteConfigSections';
import AiModelSettings from './AiModelSettings.vue';
import KnowledgeWechatSyncSettings from './KnowledgeWechatSyncSettings.vue';
import UpdateTimingSettings from './UpdateTimingSettings.vue';

const openPage = inject<(key: string) => void>('openAdminPage', () => {});
const config = shallowRef<SiteConfig | null>(null);
const error = ref(''), late = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined, since = 0;

async function load() {
  error.value = '';
  try { take(await siteConfig.load()); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有读取到配置，请重试。'; }
}
function take(value: SiteConfig) {
  config.value = value; late.value = false; clearTimeout(timer);
  if (!value.applied) { since = Date.now(); timer = setTimeout(follow, 3000); }
}
/** The program starts again with the new settings; it may not answer for some seconds. */
async function follow() {
  const value = await siteConfig.load().catch(() => null);
  if (value) config.value = value;
  if (value?.applied) { late.value = false; return; }
  late.value = Date.now() - since > 120_000;
  timer = setTimeout(follow, late.value ? 15_000 : 3000);
}
onMounted(load);
onUnmounted(() => clearTimeout(timer));

const mark = (isSet: boolean) => isSet ? { state: '已设置' } : { state: '未设置', todo: true };
/** The cards of the accounts in configSections, with how each one stands now. */
const shown = computed(() => configSections.filter(row => row.key !== 'publish' || config.value?.publisher));
const accounts = (group: ConfigGroup, section: string): Part[] => shown.value.filter(row => row.group === group).map(row => {
  const source = config.value?.sections[row.key].source;
  return { key: row.key, title: row.title, icon: row.icon, text: row.use, section,
    ...(source === 'ADMIN' ? { state: '已设置' } : source === 'SERVER' ? { state: '使用服务器上的文件' } : config.value?.sections[row.key].values.number ? { state: '已设置' } : source ? { state: '未设置' } : {}) };
});
const files = computed(() => Object.keys(config.value?.sections.verification.values ?? {}).length);
const { part, parts, openPart } = usePageParts(() => [
  { key: 'password', title: '管理员密码', icon: 'account', text: '微信不能用时，负责人也能用密码登录。', section: '登录和通知', ...mark(passwordSet.value) },
  ...accounts('login', '登录和通知'),
  ...(config.value?.loginLink ? [{ key: 'loginCode', title: '登录二维码', icon: 'recognition', text: '登录页显示小程序码，还是平台自己生成的二维码。', section: '登录和通知',
    state: config.value.sections.loginCode.values.way === 'link' ? '平台二维码' : '小程序码' } as const] : []),
  { key: 'verification', title: '域名校验文件', icon: 'proposal', text: '在微信平台填写网站域名时，微信要求放到网站上的小文件。', section: '登录和通知', ...(files.value ? { state: `${files.value} 个文件` } : {}) },
  ...accounts('payment', '收款'),
  { key: 'ai', title: 'AI 模型', icon: 'recognition', text: 'AI 对话和电费单识别用的模型账号，以及是否启用。', section: 'AI' },
  ...accounts('ai', 'AI'),
  ...accounts('files', '更新和同步'),
  { key: 'update-time', title: '桌面软件检查更新的时间', icon: 'clock', text: '桌面软件启动后多久检查一次更新。', section: '更新和同步' },
  { key: 'articles', title: '公众号文章同步', icon: 'message', text: '把公众号已发布的文章收进知识库。', section: '更新和同步' },
]);
const set = (key: 'mini' | 'sms' | 'wechatPay' | 'alipay') => config.value!.sections[key].source !== 'NONE';
const missing = computed(() => config.value ? [
  ...(set('mini') ? [] : ['微信小程序（用户扫码登录）']), ...(set('sms') ? [] : ['短信验证码（验证手机号）']),
  ...(set('wechatPay') || set('alipay') ? [] : ['微信支付或支付宝（收款）'])] : []);
</script>

<template>
  <div class="rule-panel" data-site-config>
    <p v-if="error" role="alert">{{ error }} <button type="button" @click="load">重新读取</button></p>
    <p v-if="late" role="alert" class="card">新的配置还没有换上，原来的配置继续使用。请刷新页面看看，仍然这样时请联系维护人员。</p>
    <p v-else-if="config && !config.applied" role="status" class="card">正在换上新的配置，大约半分钟，期间可能有几秒打不开。</p>
    <template v-if="!part">
      <section v-if="config" class="card" data-first-steps>
        <h3>新装的网站按这个顺序设置</h3>
        <ol>
          <li>设置<button type="button" class="link" @click="openPart('password')">管理员密码</button>，微信不能用时也能登录。</li>
          <li>到<button type="button" class="link" @click="openPage('brand')">品牌设置</button>换成自己的名称和 LOGO。</li>
          <li>填写<button type="button" class="link" @click="openPart('mini')">微信小程序</button>和<button type="button" class="link" @click="openPart('sms')">短信验证码</button>，用户才能扫码注册。</li>
          <li>需要收款时，填写<button type="button" class="link" @click="openPart('wechatPay')">微信支付</button>或<button type="button" class="link" @click="openPart('alipay')">支付宝</button>，再到<button type="button" class="link" @click="openPage('billing')">套餐与收费</button>设价格。</li>
          <li>需要 AI 时，在<button type="button" class="link" @click="openPart('ai')">AI 模型</button>填写密钥。</li>
        </ol>
        <p v-if="missing.length" class="missing">还没有设置：{{ missing.join('、') }}。</p>
        <p v-else class="missing">登录、短信和收款都已设置。</p>
      </section>
      <PageCards :parts="parts" @open="openPart" />
    </template>
    <PagePart :active="part === 'password'"><OwnerPassword /></PagePart>
    <template v-if="config">
      <PagePart v-for="section in shown" :key="section.key" :active="part === section.key"><SiteConfigSection :section="section" :config="config" @saved="take" />
        <VirtualPayGoods v-if="section.key === 'virtualPay' && part === 'virtualPay' && config.applied && config.sections.virtualPay.source !== 'NONE'" :key="config.revision" /></PagePart>
      <PagePart v-if="config.loginLink" :active="part === 'loginCode'"><LoginCodeSettings :config="config" @saved="take" @files="openPart('verification')" /></PagePart>
      <PagePart :active="part === 'verification'"><VerificationFiles :config="config" @saved="take" /></PagePart>
    </template>
    <div v-show="['ai', 'update-time', 'articles'].includes(part)" class="catalog-view settings-view">
      <PagePart :active="part === 'ai'"><AiModelSettings /></PagePart>
      <PagePart :active="part === 'update-time'"><UpdateTimingSettings /></PagePart>
      <PagePart :active="part === 'articles'"><KnowledgeWechatSyncSettings /></PagePart>
    </div>
  </div>
</template>

<style scoped>
ol { margin: 0; padding-left: 1.3rem; }
.card button.link { text-decoration: underline; }
.missing { margin: .75rem 0 0; font-weight: 600; }
</style>
