<script setup lang="ts">
/** How automatic renewal of the monthly edition works and how to end it. Automatic charging itself is not offered yet. */
import { ref } from 'vue';
import PlatformContactDialog from '../../components/PlatformContactDialog.vue';
import WorkspacePreviewDialog from '../../components/WorkspacePreviewDialog.vue';
import { accountEditions } from './accountEditionGuide';

defineProps<{ open: boolean; price: string }>();
const emit = defineEmits<{ close: [] }>();
const support = ref<InstanceType<typeof PlatformContactDialog> | null>(null);
</script>

<template>
  <WorkspacePreviewDialog compact :open="open" title="自动续费和退订" @request-close="emit('close')">
    <div class="renewal" data-auto-renewal>
      <p class="state"><strong>{{ accountEditions.monthly.name }}　{{ price }}／月</strong>
        <span>自动续费还没有开放。现在到期不会自动扣款，想继续用时自己续费。</span></p>
      <h3>自动续费开放后，怎样退订</h3>
      <ol>
        <li><b>在源和储里：</b>打开“账户”→“专属版本”→“自动续费和退订”，点“关闭自动续费”。</li>
        <li><b>在微信里：</b>打开“我”→“服务”→“钱包”→“支付设置”→“自动续费”，选“源和储”，点“关闭扣费服务”。</li>
        <li><b>找客服：</b>点下面的“联系客服”，由客服帮您关闭。</li>
      </ol>
      <h3>扣款和退款</h3>
      <ul>
        <li>只有您自己同意开通后才会扣款，每月一次，扣款前提醒日期和金额。</li>
        <li>随时可以退订。退订后不再扣款，已经付款的这一个月可以用到到期。</li>
        <li>对扣款有疑问，或者要申请退款，请联系客服。</li>
      </ul>
      <button type="button" data-renewal-support @click="support?.open()">联系客服</button>
    </div>
    <template #overlays><PlatformContactDialog ref="support" title="微信客服" variant="wechat-support" /></template>
  </WorkspacePreviewDialog>
</template>

<style scoped>
.renewal { display: grid; gap: .75rem; padding-top: .75rem; line-height: 1.75; }
p, h3, ol, ul { margin: 0; }
h3 { font-size: 1rem; }
ol, ul { display: grid; gap: .35rem; padding-inline-start: 1.4rem; }
.state { display: grid; gap: .2rem; padding: .8rem 1rem; border: 1px solid var(--approved-line, #dce6ee); border-inline-start: 3px solid #327387; border-radius: .7rem; }
button { justify-self: start; min-height: 2.75rem; padding: 0 1.2rem; font: inherit; color: #fff; background: var(--yhc-blue-action, #155b93); border: 0; border-radius: .6rem; cursor: pointer; }
button:focus-visible { outline: 3px solid #2581af; outline-offset: 2px; }
</style>
