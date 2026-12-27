<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref, shallowRef } from 'vue';
import { siteConfig, type MiniGoods, type MiniGoodsResult } from '../api/siteConfig';
import { fen } from '../lib/displayText';

const items = shallowRef<readonly MiniGoods[]>([]), sandbox = ref(false), read = ref(false);
const busy = ref(''), error = ref('');
const results = reactive<Record<string, MiniGoodsResult>>({});
let closed = false;
const words: Readonly<Record<MiniGoodsResult, string>> = {
  READY: '已建好', EXISTS: '微信里已有，请核对价格', KEY: '微信不接受应用密钥', BUSY: '微信还在处理，请稍后再点一次',
  FAILED: '微信没有接受，请在微信里手动建立', NO_ANSWER: '没有得到微信的回答，请再试一次',
};

async function load() {
  error.value = '';
  try { const value = await siteConfig.miniGoods(); items.value = value.items; sandbox.value = value.sandbox; read.value = true; }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '没有读取到商品，请重试。'; }
}
/** One after the other: WeChat works on one article at a time. */
async function setUp() {
  if (busy.value) return;
  error.value = '';
  for (const key of Object.keys(results)) delete results[key];
  try {
    for (const item of items.value) {
      if (closed) return;
      busy.value = item.id;
      const result = (await siteConfig.setUpMiniGoods(item.id)).result;
      results[item.id] = result;
      if (result === 'KEY' || result === 'BUSY') break;
    }
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '没有成功，请稍后再试。'; }
  finally { busy.value = ''; }
}
onMounted(load);
onUnmounted(() => { closed = true; });
</script>

<template>
  <section class="card" data-mini-goods>
    <h3>在微信里建立商品</h3>
    <p>小程序里卖的每样东西，都要先在微信里建好，价格和这里一样。改价以后再点一次。</p>
    <p v-if="error" role="alert" class="error">{{ error }} <button v-if="!read" type="button" class="quiet" @click="load">重新读取</button></p>
    <template v-if="read">
      <div class="table-scroll" tabindex="0"><table>
        <thead><tr><th scope="col">商品</th><th scope="col">微信里的编号</th><th scope="col">价格</th><th scope="col">结果</th></tr></thead>
        <tbody><tr v-for="item in items" :key="item.id" :data-goods="item.id"><td>{{ item.name }}</td><td><code>{{ item.id }}</code></td><td>{{ fen(item.amountFen) }}</td>
          <td role="status">{{ busy === item.id ? '正在建立…' : results[item.id] ? words[results[item.id]!] : '' }}</td></tr></tbody>
      </table></div>
      <div class="actions"><button type="button" :disabled="!!busy" data-set-up @click="setUp">{{ busy ? '正在建立，请不要离开' : sandbox ? '在微信沙箱里建立商品' : '在微信里建立商品' }}</button></div>
    </template>
  </section>
</template>

<style scoped>
.error { color: var(--yhc-danger); }
.actions { margin-top: 1rem; }
</style>
