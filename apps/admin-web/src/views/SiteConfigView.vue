<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { siteConfig, type SiteConfig } from '../api/siteConfig';
import OwnerPassword from '../components/OwnerPassword.vue';
import SiteConfigSection from '../components/SiteConfigSection.vue';
import VerificationFiles from '../components/VerificationFiles.vue';
import { configSections, type ConfigGroup } from '../lib/siteConfigSections';
import SystemSettingsView from './SystemSettingsView.vue';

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

const part = (group: ConfigGroup) => configSections.filter(section => section.group === group);
const set = (key: 'mini' | 'sms' | 'wechatPay' | 'alipay') => config.value!.sections[key].source !== 'NONE';
const missing = computed(() => config.value ? [
  ...(set('mini') ? [] : ['微信小程序（用户扫码登录）']), ...(set('sms') ? [] : ['短信验证码（验证手机号）']),
  ...(set('wechatPay') || set('alipay') ? [] : ['微信支付或支付宝（收款）'])] : []);
</script>

<template>
  <div class="rule-panel" data-site-config>
    <p v-if="error" role="alert">{{ error }} <button type="button" @click="load">重新读取</button></p>
    <template v-if="config">
      <p v-if="late" role="alert" class="card">新的配置还没有换上，原来的配置继续使用。请刷新页面看看，仍然这样时请联系维护人员。</p>
      <p v-else-if="!config.applied" role="status" class="card">正在换上新的配置，大约半分钟，期间可能有几秒打不开。</p>
      <section class="card" data-first-steps>
        <h3>新装的网站按这个顺序设置</h3>
        <ol>
          <li>设置“管理员密码”，微信不能用时也能登录。</li>
          <li>到<button type="button" class="link" @click="openPage('brand')">品牌设置</button>换成自己的名称和 LOGO。</li>
          <li>填写“微信小程序”和“短信验证码”，用户才能扫码注册。</li>
          <li>需要收款时，填写“微信支付”或“支付宝”，再到<button type="button" class="link" @click="openPage('billing')">套餐与收费</button>设价格。</li>
          <li>需要 AI 时，在下面的“AI 模型设置”填写密钥。</li>
        </ol>
        <p v-if="missing.length" class="missing">还没有设置：{{ missing.join('、') }}。</p>
        <p v-else class="missing">登录、短信和收款都已设置。</p>
      </section>
    </template>
    <h3 class="group">登录和通知</h3>
    <OwnerPassword />
    <template v-if="config">
      <SiteConfigSection v-for="section in part('login')" :key="section.key" :section="section" :config="config" @saved="take" />
      <VerificationFiles :config="config" @saved="take" />
      <h3 class="group">收款</h3>
      <SiteConfigSection v-for="section in part('payment')" :key="section.key" :section="section" :config="config" @saved="take" />
    </template>
    <h3 class="group">AI</h3>
    <SystemSettingsView section="ai" />
    <template v-if="config"><SiteConfigSection v-for="section in part('ai')" :key="section.key" :section="section" :config="config" @saved="take" /></template>
    <h3 class="group">更新和同步</h3>
    <SystemSettingsView section="system" />
  </div>
</template>

<style scoped>
.group { margin: .75rem 0 0; }
.settings-view :deep(.settings-panel) { margin: 0; padding: 1.25rem; }
.settings-view :deep(.settings-panel + .settings-panel) { margin-top: 1rem; }
.settings-view :deep(.settings-panel:not([open]) > summary) { margin: 0; }
.settings-view :deep(.settings-panel > summary) { font-size: 1rem; list-style: none; cursor: pointer; }
ol { margin: 0; padding-left: 1.3rem; }
.card button.link { min-height: 0; padding: 0 .2rem; font-size: inherit; color: var(--yhc-blue-action); cursor: pointer; background: none; border: 0; text-decoration: underline; }
.missing { margin: .75rem 0 0; font-weight: 600; }
</style>
