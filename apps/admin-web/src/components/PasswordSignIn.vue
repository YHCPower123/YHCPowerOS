<script setup lang="ts">
import { computed, ref } from 'vue';
import { passwordSignIn } from '../api/acceptance';
import type { SignInWays } from '../lib/acceptanceSession';

const props = defineProps<{ ways: SignInWays }>();
const settingUp = ref(props.ways.setup && !props.ways.password);
const code = ref(''), password = ref(''), again = ref('');
const busy = ref(false), message = ref('');
const different = computed(() => settingUp.value && again.value !== '' && again.value !== password.value);
const nobody = computed(() => !props.ways.wechat && !props.ways.password && !props.ways.setup);

function turn(to: boolean) { settingUp.value = to; password.value = again.value = message.value = ''; }
async function submit() {
  if (busy.value || different.value) return;
  busy.value = true; message.value = '';
  try { await passwordSignIn(password.value, settingUp.value ? code.value : undefined); }
  catch (reason) { message.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; }
  finally { password.value = again.value = ''; busy.value = false; }
}
</script>

<template>
  <p v-if="nobody" data-no-way>还没有设置管理员。请在服务器上运行 <code>bash /srv/yhcpower/current/site.sh setup-code</code>，用显示的安装码设置密码，然后刷新本页。</p>
  <form v-else-if="settingUp || ways.password" class="password" :aria-busy="busy" @submit.prevent="submit">
    <template v-if="settingUp">
      <p>{{ ways.password ? '用服务器上取得的安装码重新设置密码。' : '第一次使用，请先设置管理员密码。' }}</p>
      <label>安装码<input v-model="code" name="code" autocomplete="off" spellcheck="false" maxlength="64" required :disabled="busy" /></label>
      <label>新密码<input v-model="password" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required :disabled="busy" /></label>
      <label>再输入一次<input v-model="again" name="again" type="password" autocomplete="new-password" maxlength="128" required :disabled="busy" /></label>
      <small>至少 10 个字符，不能只有数字。</small>
      <p v-if="different" role="alert">两次输入的密码不一样。</p>
    </template>
    <label v-else>管理员密码<input v-model="password" name="password" type="password" autocomplete="current-password" maxlength="128" required :disabled="busy" /></label>
    <button type="submit" :disabled="busy || different">{{ busy ? '请稍候…' : settingUp ? '设置密码并进入' : '登录' }}</button>
    <button v-if="ways.password && ways.setup" type="button" class="link" :disabled="busy" data-turn @click="turn(!settingUp)">{{ settingUp ? '返回登录' : '用安装码重设密码' }}</button>
    <p v-if="message" role="alert">{{ message }}</p>
  </form>
  <button v-else-if="ways.setup" type="button" class="link" data-turn @click="turn(true)">用安装码设置密码</button>
</template>

<style scoped>
.password { text-align: left; }
.password > p:first-child { margin: 0; }
label { display: block; margin-top: .9rem; }
input { box-sizing: border-box; width: 100%; min-height: 2.75rem; margin-top: .35rem; padding: .5rem .75rem; border: 1px solid #b4c7d7; border-radius: .6rem; color: inherit; font: inherit; }
input:focus-visible, button:focus-visible { outline: 2px solid #155b93; outline-offset: 2px; }
small { display: block; margin-top: .5rem; color: #526f89; }
button { width: 100%; min-height: 2.75rem; margin-top: 1.25rem; padding: .5rem 1rem; border: 0; border-radius: .6rem; color: white; background: #155b93; font: inherit; cursor: pointer; }
button:disabled { opacity: .55; cursor: default; }
.link { margin-top: .25rem; color: #155b93; background: none; text-decoration: underline; }
p[role=alert] { margin: 1rem 0 0; color: #b3261e; }
code { word-break: break-all; }
</style>
