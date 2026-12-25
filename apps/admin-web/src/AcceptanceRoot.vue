<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import App from './App.vue';
import PasswordSignIn from './components/PasswordSignIn.vue';
import { minute } from './lib/displayText';
import { cancelAdminWechat, discoverAcceptance, loginAcceptance, logoutAcceptance, pollAdminWechat, startAdminWechat,
  type AdminWechatChallenge } from './api/acceptance';
import { acceptSession, acceptanceProfile, acceptanceSession, clearAcceptanceSession } from './lib/acceptanceSession';

const state = ref<'loading' | 'disabled' | 'configured' | 'unavailable'>('loading');
const secret = ref('');
const challenge = ref<AdminWechatChallenge | null>(null);
const scanned = ref(false);
const busy = ref(false);
const message = ref('');
const ways = computed(() => acceptanceProfile.value?.mode === 'PLATFORM_ADMIN' ? acceptanceProfile.value.signIn : null);
const isPlatformAdmin = computed(() => acceptanceProfile.value?.mode === 'PLATFORM_ADMIN');
const environmentLabel = computed(() => acceptanceProfile.value?.environment === 'local' ? '本地' : '测试服');
let expiryTimer: ReturnType<typeof setInterval> | undefined;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let qrGeneration = 0;

onMounted(async () => {
  try { state.value = await discoverAcceptance() === 'DISABLED' ? 'disabled' : 'configured'; }
  catch { state.value = 'unavailable'; message.value = '后台访问配置不可用，请联系部署负责人。'; }
  expiryTimer = setInterval(() => {
    if (acceptanceSession.value && Date.parse(acceptanceSession.value.expiresAt) <= Date.now()) {
      clearAcceptanceSession();
      message.value = '后台会话已结束，请重新登录。';
    }
  }, 15000);
});
onUnmounted(() => { clearInterval(expiryTimer); clearQr(); secret.value = ''; });

async function login() {
  if (busy.value || !secret.value) return;
  busy.value = true;
  message.value = '';
  const supplied = secret.value;
  secret.value = '';
  try { await loginAcceptance(supplied); }
  catch { message.value = '登录失败，请核对验收凭据和当前入口。'; }
  finally { busy.value = false; }
}

function clearQr() {
  qrGeneration++;
  clearTimeout(pollTimer);
  challenge.value = null;
  scanned.value = false;
}

async function checkWechat(generation: number) {
  if (generation !== qrGeneration || !challenge.value) return;
  try {
    const result = Date.parse(challenge.value.expiresAt) > Date.now()
      ? await pollAdminWechat() : { state: 'expired' as const };
    if (generation !== qrGeneration) return;
    if (result.state === 'confirmed') {
      acceptSession(result.session);
      clearQr();
    } else if (result.state === 'expired') {
      clearQr();
      message.value = '二维码已过期，请重新获取。';
    } else {
      scanned.value = result.state === 'scanned';
      pollTimer = setTimeout(() => void checkWechat(generation), 1000);
    }
  } catch {
    if (generation !== qrGeneration) return;
    clearQr();
    message.value = '登录未完成，请核对管理员微信账号后重新扫码。';
  }
}

async function startWechat() {
  if (busy.value) return;
  clearQr();
  const generation = qrGeneration;
  busy.value = true;
  message.value = '';
  try {
    const qr = await startAdminWechat();
    if (generation !== qrGeneration) return;
    challenge.value = qr;
    pollTimer = setTimeout(() => void checkWechat(generation), 1000);
  } catch {
    message.value = '二维码暂不可用，请重试。';
  } finally {
    busy.value = false;
  }
}

async function cancelWechat() {
  clearQr();
  busy.value = true;
  message.value = '';
  try { await cancelAdminWechat(); }
  catch { message.value = '取消尚未确认，二维码将自动失效。'; }
  finally { busy.value = false; }
}

async function logout() {
  busy.value = true;
  message.value = '';
  try { await logoutAcceptance(); }
  catch { message.value = '退出尚未确认，请重试。'; }
  finally { busy.value = false; }
}
</script>

<template>
  <template v-if="state === 'disabled'"><App /></template>
  <template v-else-if="state === 'configured' && acceptanceSession">
    <header class="acceptance-banner" aria-label="后台会话状态">
      <span>{{ isPlatformAdmin ? '平台管理员' : environmentLabel + '验收' }} · {{ acceptanceSession.displayName }}</span>
      <span>登录有效至 {{ minute(acceptanceSession.expiresAt) }}</span>
      <button type="button" data-acceptance-logout :disabled="busy" @click="logout">退出登录</button>
      <span v-if="message" role="alert">{{ message }}</span>
    </header>
    <App />
  </template>
  <main v-else class="acceptance-entry">
    <p v-if="state === 'loading'" role="status">正在核验访问配置…</p>
    <section v-else-if="state === 'configured' && isPlatformAdmin" class="admin-wechat" aria-labelledby="admin-login-title">
      <h1 id="admin-login-title">平台管理员登录</h1>
      <PasswordSignIn v-if="ways && !challenge" :ways="ways" />
      <template v-if="challenge">
        <img :src="challenge.qrImage" alt="微信管理员登录二维码" width="220" height="220" />
        <p role="status">{{ scanned ? '已扫码，请在手机上确认管理员登录。' : challenge.mode ? '请用已授权的管理员微信扫一扫，在小程序确认。' : '请用已授权的管理员微信扫一扫。' }}</p>
        <button type="button" :disabled="busy" @click="cancelWechat">取消扫码</button>
      </template>
      <button v-else-if="ways?.wechat" type="button" :disabled="busy" data-admin-wechat-start @click="startWechat">
        {{ busy ? '正在获取…' : '获取微信登录二维码' }}
      </button>
      <p v-if="message" role="alert">{{ message }}</p>
    </section>
    <form v-else-if="state === 'configured'" @submit.prevent="login">
      <h1>{{ environmentLabel }}后台验收</h1>
      <label>验收凭据<input v-model="secret" type="password" autocomplete="off" spellcheck="false" :disabled="busy" required /></label>
      <button type="submit" :disabled="busy || !secret">{{ busy ? '正在验证…' : '进入后台' }}</button>
      <p v-if="message" role="alert">{{ message }}</p>
    </form>
    <p v-else role="alert">{{ message }}</p>
  </main>
</template>

<style scoped>
.acceptance-entry { min-height: 100vh; display: grid; place-items: center; background: #f4f7f8; color: #173338; font-family: sans-serif; }
.acceptance-entry > form, .admin-wechat { width: min(420px, 90vw); padding: 32px; border: 1px solid #d3dfdf; border-radius: 12px; background: white; }
.admin-wechat img { display: block; margin-inline: auto; max-width: 100%; height: auto; }
.acceptance-entry label, .acceptance-entry input { display: block; width: 100%; }
.acceptance-entry input { box-sizing: border-box; margin: 8px 0 20px; padding: 10px; }
.acceptance-entry button, .acceptance-banner button { padding: 8px 16px; cursor: pointer; }
.acceptance-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; padding: 8px 20px; border-bottom: 1px solid #d3dfdf; background: white; }
</style>
