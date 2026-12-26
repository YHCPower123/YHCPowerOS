<script setup lang="ts">
import { computed, ref } from 'vue';
import { siteConfig, type SiteConfig } from '../api/siteConfig';

const props = defineProps<{ config: SiteConfig }>();
const emit = defineEmits<{ saved: [config: SiteConfig] }>();
const files = computed(() => props.config.sections.verification.values);
const busy = ref(false), error = ref('');

async function save(values: Record<string, string>) {
  busy.value = true; error.value = '';
  try { emit('saved', await siteConfig.save('verification', props.config.revision, values)); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; }
  finally { busy.value = false; }
}
async function choose(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!/^[A-Za-z0-9_-]{4,64}\.txt$/.test(file.name) || file.size > 600) { error.value = '请选择从微信平台下载的校验文件，不要改文件名。'; return; }
  await save({ ...files.value, [file.name]: await file.text() });
}
const remove = (name: string) => save(Object.fromEntries(Object.entries(files.value).filter(([key]) => key !== name)));
</script>

<template>
  <section class="card" data-section="verification">
    <p>在微信平台填写网站域名时，微信要求放到网站上的小文件。</p>
    <ul v-if="Object.keys(files).length"><li v-for="(_, name) in files" :key="name"><a :href="`${config.origin}/${name}`" target="_blank" rel="noopener">{{ name }}</a>
      <button type="button" class="quiet" :disabled="busy" @click="remove(String(name))">删除</button></li></ul>
    <label>添加文件<input type="file" accept=".txt,text/plain" :disabled="busy" @change="choose" /></label>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
  </section>
</template>

<style scoped>
label { display: block; margin-top: 1rem; }
li button { margin-left: .75rem; }
.error { margin: 1rem 0 0; color: var(--yhc-danger); }
</style>
