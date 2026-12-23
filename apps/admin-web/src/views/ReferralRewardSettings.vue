<script setup lang="ts">
import { computed, ref } from 'vue';
import { catalogFetch } from '../lib/acceptanceSession';

const endpoint = '/api/v2/admin/product-accounts/wechat-demo/referral-policy';
const points = ref('');
const loaded = ref(false);
const busy = ref(false);
const message = ref('');
const error = ref('');
const valid = computed(() => points.value.trim() === '' || /^[1-9][0-9]{0,5}$|^1000000$/.test(points.value.trim()));

async function run(save: boolean) {
  if (busy.value || (save && (!loaded.value || !valid.value))) return;
  busy.value = true;
  message.value = error.value = '';
  try {
    const input = points.value.trim();
    const response = await catalogFetch(endpoint, save ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points: input === '' ? null : Number(input) }),
    } : undefined);
    if (!response.ok) throw Error();
    const policy = await response.json() as { points: number | null };
    points.value = policy.points === null ? '' : String(policy.points);
    loaded.value = true;
    if (save) message.value = policy.points === null ? '已停发新注册奖励。' : '已保存，仅对之后完成的有效注册生效。';
  } catch {
    error.value = save ? '未能保存推荐奖励，请重试。' : '暂时无法读取推荐奖励设置。';
  } finally {
    busy.value = false;
  }
}

function open(event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open && !loaded.value) void run(false);
}
</script>

<template>
  <details class="settings-panel" :aria-busy="busy" @toggle="open">
    <summary>推荐注册奖励</summary>
    <form class="settings-form" @submit.prevent="run(true)">
      <p>受邀新用户关注公众号并首次注册成功后，为推荐人发放一次源力点。旧账号绑定和重复登录不发放。</p>
      <label>每位有效新用户奖励（源力点）
        <input v-model="points" inputmode="numeric" :disabled="busy || !loaded" placeholder="留空不发放" />
      </label>
      <p v-if="!valid" role="alert">请输入 1 至 1,000,000 的整数，或留空停发。</p>
      <div class="settings-actions">
        <button type="submit" :disabled="busy || !loaded || !valid">保存</button>
        <button v-if="error && !loaded" type="button" :disabled="busy" @click="run(false)">重新读取</button>
      </div>
      <p v-if="message" role="status">{{ message }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </form>
  </details>
</template>
