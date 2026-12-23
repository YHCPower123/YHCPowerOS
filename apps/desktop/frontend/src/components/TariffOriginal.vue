<script setup lang="ts">
import {ref} from 'vue';
import type {CatalogContentScope} from '../application/catalogTypes';
import {implementationCandidate,type TariffOriginalRef} from '../application/tariffSource';
import {invokeDesktopCommand} from '../infrastructure/desktopBridge';

const props=defineProps<{source:TariffOriginalRef;month:string;scope:CatalogContentScope|null|undefined}>();
const busy=ref(false),failed=ref(false);
async function open(){
  if(!props.scope||busy.value)return;
  busy.value=true;failed.value=false;
  try{
    await invokeDesktopCommand('open_tariff_original',{source:props.source,month:props.month,scope:props.scope});
  }catch{failed.value=true;}finally{busy.value=false;}
}
</script>
<template>
  <button type="button" class="tariff-original" :disabled="!scope||busy" @click="open">
    {{implementationCandidate(source) ? '打开实施公告' : '打开'+(source.kind==='TOU'?'分时时段':'电价')+'原文'}}
  </button>
  <span v-if="failed" role="status">未能打开这版原文。链接可能已撤回，请检查网络和登录状态。</span>
</template>
<style scoped>
.tariff-original{margin-inline-start:6px;background:none;border:0;color:var(--color-primary,#155e91);font:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.tariff-original:disabled{opacity:.6;cursor:default}
</style>
