<script setup lang="ts">
import { computed, inject, ref } from 'vue';
import { enquiryHost, enquiryRefusal, phoneValid, submitEnquiry, wantsTitles, type Wants } from '../application/enquiry';

const props = defineProps<{ wants?: Wants | undefined }>();
const emit = defineEmits<{ leave: [] }>();
const host = inject(enquiryHost, null);
const blank = () => ({ key: crypto.randomUUID() as string, name: '', phone: '', wants: props.wants ?? 'OEM', region: '', detail: '' });
const form = ref(blank()), busy = ref(false), sent = ref(false), error = ref('');
const signedIn = computed(() => host?.account.value.connected ?? false);

function signIn() { emit('leave'); host?.signIn(); }
async function submit() {
  if (busy.value || !host) return;
  error.value = '';
  if (!phoneValid(form.value.phone)) { error.value = '请填写正确的电话号码。'; return; }
  busy.value = true;
  // The key stays until the enquiry has arrived, so that a second try does not make a second enquiry.
  try { await submitEnquiry(host.account.value.epoch, { ...form.value, name: form.value.name.trim(), region: form.value.region.trim(), detail: form.value.detail.trim() }); sent.value = true; form.value = blank(); }
  catch (reason) { error.value = enquiryRefusal(reason); }
  finally { busy.value = false; }
}
</script>

<template>
  <section v-if="host" class="enquiry" aria-label="留言咨询">
    <h4>留言咨询</h4>
    <p v-if="sent" role="status" data-enquiry-sent>已收到，我们会尽快联系您。</p>
    <template v-else-if="!signedIn"><p>登录后可以留言，我们会联系您。</p><button type="button" data-enquiry-sign-in @click="signIn">登录</button></template>
    <form v-else data-enquiry @submit.prevent="submit">
      <p>留下电话后，我们会联系您。</p>
      <label>称呼<input v-model="form.name" name="enquiry-name" maxlength="40" pattern=".*\S.*" title="请填写称呼" autocomplete="name" required></label>
      <label>电话<input v-model="form.phone" name="enquiry-phone" type="tel" maxlength="40" autocomplete="tel" required></label>
      <label>想了解什么<select v-model="form.wants" name="enquiry-wants"><option v-for="(title, key) in wantsTitles" :key="key" :value="key">{{ title }}</option></select></label>
      <label>所在地区<input v-model="form.region" name="enquiry-region" maxlength="40" placeholder="例如：江苏苏州，可以不填"></label>
      <label class="wide">说明<textarea v-model="form.detail" name="enquiry-detail" rows="3" maxlength="500" placeholder="项目情况或问题，可以不填" /></label>
      <p v-if="error" class="wide" role="alert">{{ error }}</p>
      <button class="wide" :disabled="busy">{{ busy ? '正在提交…' : '提交' }}</button>
    </form>
  </section>
</template>

<style scoped>
.enquiry { margin-top: 1rem; padding-top: 1rem; text-align: left; border-top: 1px solid var(--approved-line, #dce6ee); }
h4 { margin: 0; font-size: 1rem; }
p { margin: .5rem 0 0; }
form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .7rem; }
form > p, .wide { grid-column: 1 / -1; }
label { display: grid; gap: .3rem; font-size: .9rem; }
:is(input, select, textarea) { box-sizing: border-box; width: 100%; min-width: 0; min-height: 40px; padding: .45rem .6rem; color: inherit; font: inherit; background: #fff; border: 1px solid var(--approved-line, #cbd9e4); border-radius: .5rem; }
textarea { resize: vertical; }
.enquiry button { min-height: 40px; margin-top: .3rem; padding: .45rem 1.1rem; color: #fff; font: inherit; cursor: pointer; background: var(--yhc-blue-action, #176197); border: 0; border-radius: .5rem; }
.enquiry button:disabled { cursor: not-allowed; opacity: .55; }
[role=alert] { color: #a52b36; }
:is(input, select, textarea, button):focus-visible { outline: 3px solid #2581af; outline-offset: 1px; }
@media (max-width: 26rem) { form { grid-template-columns: 1fr; } }
</style>
