<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { catalogFetch } from '../lib/acceptanceSession';
import { siteName } from '../lib/siteBrand';

type Brand = Readonly<{ revision: number; name: string | null; shippedName: string; logoBase64: string | null }>;
const path = '/api/v2/admin/system/site-brand';
const saved = shallowRef<Brand | null>(null);
const name = ref('');
/** undefined keeps the saved logo, null goes back to the shipped one. */
const logo = ref<string | null | undefined>();
const busy = ref(false), error = ref(''), status = ref('');
const shownLogo = computed(() => logo.value === undefined ? saved.value?.logoBase64 ?? null : logo.value);
const nameWrong = computed(() => /[<>&"'`\\]/.test(name.value));

function take(value: Brand) {
  saved.value = value; name.value = value.name ?? value.shippedName; logo.value = undefined;
  siteName.value = value.name ?? value.shippedName;
}
async function run(work: () => Promise<Response>, failed: string, done = '') {
  if (busy.value) return;
  busy.value = true; error.value = ''; status.value = '';
  try {
    const response = await work();
    if (response.status === 409) throw new Error('品牌刚被别人修改过，请重新打开本页再改。');
    if (response.status === 422) throw new Error('请检查名称和图片。');
    if (!response.ok) throw new Error(failed);
    take(await response.json() as Brand);
    status.value = done;
  } catch (reason) { error.value = reason instanceof Error ? reason.message : failed; }
  finally { busy.value = false; }
}
const load = () => run(() => catalogFetch(path), '没有读取到品牌设置，请重试。');
const save = () => run(() => catalogFetch(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
  expectedRevision: saved.value!.revision, name: name.value.trim() === saved.value!.shippedName ? null : name.value.trim(),
  ...(logo.value === undefined ? {} : { logoBase64: logo.value }) }) }), '没有保存成功，请重试。', '已保存，网页约半分钟后更新');

/** Any common picture becomes a PNG of at most 512 pixels, which is enough for pages and proposals. */
async function choose(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (!file) return;
  error.value = ''; status.value = '';
  try {
    const picture = await createImageBitmap(file);
    const scale = Math.min(1, 512 / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale)); canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    logo.value = canvas.toDataURL('image/png').split(',')[1]!;
  } catch { error.value = '这个文件不是能用的图片，请换一张 PNG 或 JPG。'; }
}
onMounted(load);
</script>

<template>
  <section class="settings-panel" data-site-brand>
    <p v-if="error" role="alert" class="wrong">{{ error }} <button v-if="!saved" type="button" :disabled="busy" @click="load">重新读取</button></p>
    <form v-if="saved" class="editor" :aria-busy="busy" @submit.prevent="save">
      <label>名称<input v-model="name" name="siteName" maxlength="40" required :disabled="busy" /></label>
      <small v-if="nameWrong" class="span wrong">名称里不能有引号、尖括号、&amp; 和反斜杠。</small>
      <div class="span logo">
        <img v-if="shownLogo" :src="`data:image/png;base64,${shownLogo}`" alt="现在的 LOGO" />
        <span v-else>正在使用程序自带的 LOGO</span>
        <label>更换 LOGO<input type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy" @change="choose" /></label>
        <button v-if="shownLogo" type="button" :disabled="busy" data-shipped @click="logo = null">用自带的 LOGO</button>
      </div>
      <div class="span"><button type="submit" class="primary" :disabled="busy || nameWrong || !name.trim()">{{ busy ? '正在保存…' : '保存品牌' }}</button> <span role="status">{{ status }}</span></div>
    </form>
  </section>
</template>

<style scoped>
.logo { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; }
.logo img { width: 5rem; height: 5rem; object-fit: contain; border: 1px solid var(--yhc-control-line); border-radius: var(--yhc-radius-control); }
.wrong { color: var(--yhc-danger); }
</style>
