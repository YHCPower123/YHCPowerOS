<script setup lang="ts">
import { computed, ref } from 'vue';
import { changePassword } from '../api/acceptance';
import { acceptanceProfile } from '../lib/acceptanceSession';

const isSet = computed(() => acceptanceProfile.value?.mode === 'PLATFORM_ADMIN' && acceptanceProfile.value.signIn.password);
const current = ref(''), password = ref(''), again = ref('');
const busy = ref(false), message = ref(''), error = ref('');
async function save() {
  if (busy.value) return;
  error.value = message.value = '';
  if (password.value !== again.value) { error.value = '两次输入的新密码不一样。'; return; }
  busy.value = true;
  try { await changePassword(password.value, current.value); message.value = '密码已保存，下次可以用它登录。'; current.value = password.value = again.value = ''; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; }
  finally { busy.value = false; }
}
</script>

<template>
  <details class="card" data-owner-password>
    <summary><b>管理员密码</b><span class="use">微信不能用时，负责人也能用密码登录。</span><span :class="['mark', isSet && 'set']">{{ isSet ? '已设置' : '未设置' }}</span></summary>
    <form :aria-busy="busy" @submit.prevent="save">
      <div class="fields">
        <label v-if="isSet">现在的密码<input v-model="current" name="current" type="password" autocomplete="current-password" maxlength="128" required :disabled="busy" /></label>
        <label>新密码<input v-model="password" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required :disabled="busy" /><small>至少 10 个字符，不能只有数字</small></label>
        <label>再输入一次<input v-model="again" name="again" type="password" autocomplete="new-password" maxlength="128" required :disabled="busy" /></label>
      </div>
      <p v-if="isSet" class="hint">保存后，用旧密码登录的地方都要重新登录。忘记密码时，在服务器上运行 <code>site.sh setup-code</code> 取得安装码重设。</p>
      <div class="actions"><button type="submit" :disabled="busy">{{ busy ? '请稍候…' : '保存密码' }}</button></div>
      <p v-if="error" role="alert" class="error">{{ error }}</p><p v-else-if="message" role="status">{{ message }}</p>
    </form>
  </details>
</template>

<style scoped>
summary { display: flex; flex-wrap: wrap; gap: .4rem 1rem; align-items: baseline; cursor: pointer; }
summary b { min-width: 7rem; }
.use { flex: 1; min-width: 12rem; }
.use, .hint, small, .mark { color: var(--yhc-text-muted); font-size: .9rem; }
.mark.set { color: var(--yhc-blue-action); font-weight: 600; }
.fields label { align-content: start; }
form { margin-top: 1rem; }
.error { color: var(--yhc-danger); }
.hint, .actions { margin: 1rem 0 0; }
form > p:last-child { margin: 1rem 0 0; }
</style>
