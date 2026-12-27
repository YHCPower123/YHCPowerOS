<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { FieldRefused, siteConfig, type SiteConfig } from '../api/siteConfig';
import { qrText } from '../lib/qrPicture';
import { checkWords, type ConfigSection } from '../lib/siteConfigSections';

const props = defineProps<{ section: ConfigSection; config: SiteConfig }>();
const emit = defineEmits<{ saved: [config: SiteConfig] }>();
const state = computed(() => props.config.sections[props.section.key]);
const fields = computed(() => props.section.fields.filter(field => !field.publicSite || !props.config.alipaySandbox));
const address = computed(() => props.section.address && props.config.addresses[props.section.key]);
const busy = ref(false), asking = ref(false);
const message = ref(''), error = ref(''), wrong = ref('');
const draft = reactive<Record<string, string>>({});

/** Secrets start empty: the server never sends them back. */
function fill() {
  for (const field of fields.value) draft[field.name] = state.value.values[field.name] ?? field.choices?.[0]?.[0] ?? '';
  wrong.value = '';
}
watch(state, fill, { immediate: true });
const kept = (name: string) => state.value.kept.includes(name);

async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = message.value = wrong.value = '';
  try { await work(); }
  catch (reason) {
    if (reason instanceof FieldRefused) wrong.value = reason.field;
    error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。';
  } finally { busy.value = false; }
}
const save = () => run(async () => {
  emit('saved', await siteConfig.save(props.section.key, props.config.revision, { ...draft }));
  message.value = '已保存。';
});
const remove = () => run(async () => {
  emit('saved', await siteConfig.remove(props.section.key, props.config.revision));
  asking.value = false; message.value = '已清除。';
});
const check = () => run(async () => { message.value = checkWords[(await siteConfig.check(props.section.key)).result]; });
/** Fills the secret from the picture; saving is a step of its own. */
const pick = (name: string, event: Event) => run(async () => {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  if (!file) return;
  const text = await qrText(file).catch(() => null);
  input.value = '';
  if (!text?.startsWith('otpauth://')) throw new Error(text ? '这不是 SimplySign 的激活二维码，请重新选择。' : '图片里没有找到清楚的二维码，请换一张完整的截图。');
  draft[name] = text;
  message.value = '已读出二维码里的密钥，请点“保存”。';
});
const checkLabel = computed(() => ({ storage: '试一次读写', signing: '请 Certum 核对', publish: '请 GitHub 核对' } as Record<string, string>)[props.section.key] ?? '请微信核对');
const copy = () => run(async () => { await navigator.clipboard.writeText(address.value!); message.value = '地址已复制。'; });
</script>

<template>
  <section class="card" :data-section="section.key">
    <p>{{ section.use }}</p>
    <form :aria-busy="busy" @submit.prevent="save">
      <p class="hint">在哪里找：{{ section.where }}</p>
      <p v-if="section.link"><a :href="section.link.address" target="_blank" rel="noopener noreferrer">{{ section.link.text }}</a></p>
      <p v-if="state.source === 'SERVER'" class="hint">现在用的是安装时放在服务器上的文件，可以正常使用。在这里填写并保存后，改用这里的内容。</p>
      <p v-if="section.key === 'alipay' && config.alipaySandbox" class="hint">这是测试环境，请填支付宝沙箱应用的信息，不会真的收款。</p>
      <p v-if="address" class="address">{{ section.address }}：<code>{{ address }}</code> <button type="button" class="quiet" :disabled="busy" @click="copy">复制</button></p>
      <div class="fields">
        <label v-for="field in fields" :key="field.name" :class="{ wide: field.long, wrong: wrong === field.name }">
          <span>{{ field.label }}{{ field.optional ? '（选填）' : '' }}</span>
          <select v-if="field.choices" v-model="draft[field.name]" :name="field.name" :disabled="busy"><option v-for="[value, label] in field.choices" :key="value" :value="value">{{ label }}</option></select>
          <textarea v-else-if="field.long" v-model="draft[field.name]" :name="field.name" rows="3" spellcheck="false" autocomplete="off" :disabled="busy"
            :required="!kept(field.name)" :placeholder="kept(field.name) ? '已设置，留空保留原来的' : ''" />
          <input v-else v-model="draft[field.name]" :name="field.name" :type="field.secret ? 'password' : 'text'" :autocomplete="field.secret ? 'new-password' : 'off'" spellcheck="false" :disabled="busy"
            :required="!field.optional && !kept(field.name)" :placeholder="kept(field.name) ? '已设置，留空保留原来的' : ''" />
          <input v-if="field.qr" type="file" accept="image/*" aria-label="选择二维码图片" :disabled="busy" :data-qr="field.name" @change="pick(field.name, $event)" />
          <small v-if="field.hint">{{ field.hint }}</small>
        </label>
      </div>
      <div v-if="asking" class="confirm" role="group" aria-label="确认清除">
        <p>清除后，{{ section.title }}会停用；服务器上原来有文件的，改回使用那份文件。</p>
        <div class="actions"><button type="button" :disabled="busy" data-confirm @click="remove">确认清除</button><button type="button" class="quiet" :disabled="busy" @click="asking = false">取消</button></div>
      </div>
      <div v-else class="actions">
        <button type="submit" :disabled="busy">{{ busy ? '请稍候…' : '保存' }}</button>
        <button v-if="section.check && state.source === 'ADMIN'" type="button" class="quiet" :disabled="busy" data-check @click="check">{{ checkLabel }}</button>
        <button v-if="state.source === 'ADMIN'" type="button" class="quiet" :disabled="busy" data-remove @click="asking = true">清除</button>
      </div>
      <p v-if="error" role="alert" class="error">{{ error }}</p><p v-else-if="message" role="status">{{ message }}</p>
    </form>
  </section>
</template>

<style scoped>
.hint { color: var(--yhc-text-muted); }
.address code { word-break: break-all; }
.fields label { align-content: start; }
.error { color: var(--yhc-danger); }
.actions { margin-top: 1rem; }
form > p:last-child { margin: 1rem 0 0; }
</style>
