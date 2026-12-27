<script setup lang="ts">
import { computed, onMounted, nextTick, onUnmounted, ref, watch } from 'vue';
import App from './App.vue';
import PasswordSignIn from './components/PasswordSignIn.vue';
import { minute } from './lib/displayText';
import { discoverAcceptance, loginAcceptance, logoutAcceptance, pollAdminWechat, startAdminWechat,
  type AdminWechatChallenge } from './api/acceptance';
import { acceptSession, acceptanceProfile, acceptanceSession, clearAcceptanceSession } from './lib/acceptanceSession';

const state = ref<'loading' | 'disabled' | 'configured' | 'unavailable'>('loading');
const secret = ref('');
const challenge = ref<AdminWechatChallenge | null>(null);
const scanned = ref(false);
const busy = ref(false);
const drawing = ref(false);
const message = ref('');
const ways = computed(() => acceptanceProfile.value?.mode === 'PLATFORM_ADMIN' ? acceptanceProfile.value.signIn : null);
const isPlatformAdmin = computed(() => acceptanceProfile.value?.mode === 'PLATFORM_ADMIN');
const logo = ref('/workspace/brand.png');  // Of this site; left out where the admin has an address of its own.
const byPassword = ref(false);
const passwordOffered = computed(() => !!ways.value && (ways.value.password || ways.value.setup || !ways.value.wechat));
const showsPassword = computed(() => passwordOffered.value && (byPassword.value || !ways.value?.wechat));
const showsQr = computed(() => state.value === 'configured' && isPlatformAdmin.value && !acceptanceSession.value && !showsPassword.value);
const environmentLabel = computed(() => acceptanceProfile.value?.environment === 'local' ? '本地' : '测试服');
let expiryTimer: ReturnType<typeof setInterval> | undefined;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let qrGeneration = 0, failures = 0;

watch(showsQr, shown => { message.value = ''; if (shown) void startWechat(); else clearQr(); });

onMounted(async () => {
  try { state.value = await discoverAcceptance() === 'DISABLED' ? 'disabled' : 'configured'; }
  catch { state.value = 'unavailable'; message.value = '后台访问配置不可用，请联系部署负责人。'; }
  expiryTimer = setInterval(() => {
    if (acceptanceSession.value && Date.parse(acceptanceSession.value.expiresAt) <= Date.now()) {
      clearAcceptanceSession();
      void nextTick(() => { message.value = '后台会话已结束，请重新登录。'; });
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
  scanned.value = drawing.value = false;
}

async function checkWechat(generation: number) {
  if (generation !== qrGeneration || !challenge.value) return;
  try {
    const result = Date.parse(challenge.value.expiresAt) > Date.now()
      ? await pollAdminWechat() : { state: 'expired' as const };
    if (generation !== qrGeneration) return;
    failures = 0;
    if (result.state === 'confirmed') {
      acceptSession(result.session);
      clearQr();
    } else if (result.state === 'expired') {
      clearQr();
      message.value = '二维码已过期，请刷新。';
    } else {
      scanned.value = result.state === 'scanned';
      // Quick once somebody is about to confirm on the phone.
      pollTimer = setTimeout(() => void checkWechat(generation), scanned.value ? 400 : 1000);
    }
  } catch (reason) {
    if (generation !== qrGeneration) return;
    if (reason instanceof TypeError && ++failures <= 3) {  // The network, not an answer of the server.
      pollTimer = setTimeout(() => void checkWechat(generation), 1000);
      return;
    }
    clearQr();
    message.value = '登录未完成，请核对管理员微信账号后重新扫码。';
  }
}

async function startWechat() {
  clearQr();
  const generation = qrGeneration;
  failures = 0;
  drawing.value = true;
  message.value = '';
  try {
    const qr = await startAdminWechat();
    if (generation !== qrGeneration) return;
    challenge.value = qr;
    pollTimer = setTimeout(() => void checkWechat(generation), 1000);
  } catch {
    if (generation === qrGeneration) message.value = '二维码暂不可用，请重试。';
  } finally {
    if (generation === qrGeneration) drawing.value = false;
  }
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
      <img v-if="logo" class="logo" :src="logo" alt="" @error="logo = ''" />
      <h1 id="admin-login-title">登录总后台</h1>
      <div v-if="ways?.wechat && passwordOffered" class="ways" role="group" aria-label="登录方式">
        <button type="button" :aria-pressed="!showsPassword" @click="byPassword = false">微信扫码</button>
        <button type="button" :aria-pressed="showsPassword" data-by-password @click="byPassword = true">密码</button>
      </div>
      <PasswordSignIn v-if="ways && showsPassword" :ways="ways" />
      <template v-else>
        <div class="code">
          <img v-if="challenge" :src="challenge.qrImage" alt="微信管理员登录二维码" />
          <span v-if="scanned" class="cover"><span class="done" aria-hidden="true">✓</span></span>
          <span v-else-if="!challenge && drawing" class="cover"><span class="spin" aria-hidden="true"></span></span>
          <span v-else-if="!challenge" class="cover"><button type="button" data-admin-wechat-start @click="startWechat">刷新二维码</button></span>
        </div>
        <p v-if="message" class="status" role="alert">{{ message }}</p>
        <p v-else class="status" role="status">{{ !challenge ? '正在准备二维码…' : scanned ? '已扫码，请在手机上确认登录。' : '请用管理员微信扫一扫' }}</p>
      </template>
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
.acceptance-entry { box-sizing: border-box; min-height: 100vh; display: grid; place-items: center; padding: 1rem; color: #142d46; background: linear-gradient(#d7e3ef32 1px, transparent 1px) 0 0 / 32px 32px, linear-gradient(90deg, #d7e3ef32 1px, transparent 1px) 0 0 / 32px 32px, #f4f8fb; font-family: "Microsoft YaHei", system-ui, sans-serif; line-height: 1.6; }
.acceptance-entry > form, .admin-wechat { box-sizing: border-box; width: min(24rem, 100%); padding: 2rem 1.5rem 1.5rem; border: 1px solid #d3e0ed; border-radius: 1.15rem; background: white; box-shadow: 0 18px 48px rgb(24 60 100 / .1); }
.admin-wechat { text-align: center; }
.logo { width: 3.25rem; height: 3.25rem; object-fit: contain; }
h1 { margin: .5rem 0 1.25rem; font-size: var(--yhc-text-figure); line-height: 1.3; }
.ways { display: grid; grid-template-columns: 1fr 1fr; gap: .25rem; margin-bottom: 1.25rem; padding: .25rem; border-radius: .7rem; background: #eef4f9; }
.ways button { min-height: 2.5rem; border: 0; border-radius: .5rem; color: #526f89; background: none; font: inherit; cursor: pointer; }
.ways button[aria-pressed=true] { color: #155b93; background: white; font-weight: 600; box-shadow: 0 1px 4px rgb(24 60 100 / .15); }
.code { position: relative; box-sizing: border-box; display: grid; place-items: center; width: 13rem; height: 13rem; margin: auto; padding: .5rem; border: 1px solid #d3e0ed; border-radius: 1rem; }
.code img { display: block; width: 100%; height: 100%; object-fit: contain; }
.cover { position: absolute; inset: 0; display: grid; place-content: center; border-radius: inherit; background: rgb(255 255 255 / .94); }
.cover button, form button { min-height: 2.75rem; padding: .5rem 1.1rem; border: 0; border-radius: .6rem; color: white; background: #155b93; font: inherit; cursor: pointer; }
.spin { width: 2rem; height: 2rem; border: 3px solid #d3e0ed; border-top-color: #155b93; border-radius: 50%; animation: turn .8s linear infinite; }
.done { display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: 50%; color: white; background: #1f9d5c; font-size: var(--yhc-text-figure); line-height: 1; }
@keyframes turn { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) { .spin { animation-duration: 3s; } }
.status { min-height: 1.6em; margin: 1rem 0 0; color: #526f89; }
button:disabled { opacity: .55; cursor: default; }
button:focus-visible { outline: 2px solid #155b93; outline-offset: 3px; }
.acceptance-entry label, .acceptance-entry input { display: block; width: 100%; }
.acceptance-entry input { box-sizing: border-box; margin: 8px 0 20px; padding: 10px; }
.acceptance-banner button { padding: 8px 16px; cursor: pointer; }
.acceptance-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; padding: 8px 20px; border-bottom: 1px solid #d3dfdf; background: white; }
</style>
