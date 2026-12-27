<script setup lang="ts">
import { computed, ref } from 'vue';
import { siteConfig, type SiteConfig } from '../api/siteConfig';

const props = defineProps<{ config: SiteConfig }>();
const emit = defineEmits<{ saved: [config: SiteConfig]; files: [] }>();
const link = computed(() => props.config.loginLink!);
const own = computed(() => props.config.sections.loginCode.values.way === 'link');
const busy = ref(false), tried = ref(false), message = ref(''), error = ref('');

async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = message.value = '';
  try { await work(); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; }
  finally { busy.value = false; }
}
const copy = (text: string) => run(async () => { await navigator.clipboard.writeText(text); message.value = '已复制。'; });
const use = (way: 'link' | 'mini') => run(async () => {
  emit('saved', await siteConfig.save('loginCode', props.config.revision, { way }));
  message.value = way === 'link' ? '已换成平台二维码，请用手机登录一次试试。' : '已换回小程序码。';
});
</script>

<template>
  <section class="card" data-section="loginCode">
    <p>现在登录页显示的是<b>{{ own ? '平台二维码' : '小程序码' }}</b>。平台二维码由本站自己生成，微信扫码后直接打开小程序，出现得更快。总后台的登录一直使用小程序码。</p>
    <ol>
      <li>先把新版本的小程序上传到微信，审核通过并发布。旧版本不认识平台二维码。</li>
      <li>打开<a href="https://mp.weixin.qq.com/" target="_blank" rel="noopener noreferrer">微信公众平台</a>，在小程序的“开发管理”里找到“扫普通链接二维码打开小程序”，添加规则。
        <p>二维码规则：<code>{{ link.prefix }}</code> <button type="button" class="quiet" :disabled="busy" @click="copy(link.prefix)">复制</button></p>
        <p>小程序功能页面：<code>{{ link.page }}</code> <button type="button" class="quiet" :disabled="busy" @click="copy(link.page)">复制</button></p>
        <p>前缀占用选“不占用”，测试范围选“线上版本”。</p></li>
      <li>下载微信给的校验文件，添加到<button type="button" class="link" @click="emit('files')">域名校验文件</button>，等配置换上后，再回微信保存并发布规则。</li>
      <li>用手机微信扫下面的码，小程序显示“设置正确”就可以换了。
        <img :src="link.trial" alt="试扫码" width="180" height="180" /></li>
    </ol>
    <label v-if="!own" class="tried"><input v-model="tried" type="checkbox" :disabled="busy" /> 我已试扫，小程序显示“设置正确”</label>
    <div class="actions">
      <button v-if="own" type="button" class="quiet" :disabled="busy" data-way="mini" @click="use('mini')">换回小程序码</button>
      <button v-else type="button" class="primary" :disabled="busy || !tried" data-way="link" @click="use('link')">换成平台二维码</button>
    </div>
    <p v-if="error" role="alert" class="error">{{ error }}</p><p v-else-if="message" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
ol { margin: 1rem 0; padding-left: 1.3rem; }
li + li { margin-top: .75rem; }
li p { margin: .35rem 0 0; }
code { word-break: break-all; }
img { display: block; margin-top: .5rem; }
.tried { display: flex; align-items: center; gap: .5rem; margin-bottom: 1rem; }
.tried input { width: auto; }
.error { color: var(--yhc-danger); }
</style>
