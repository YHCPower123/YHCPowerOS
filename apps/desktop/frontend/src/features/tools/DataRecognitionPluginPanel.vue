<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref} from 'vue';
import {loadMinutes} from '../../application/loadIntervalConversion';
import {intervalEnabled,recognitionStatus,type RecognitionLoadRules,type RecognitionPort,type RecognitionCurrent} from '../../application/dataRecognitionPlugin';
const props=defineProps<{port?:RecognitionPort|undefined;countryCode:string}>();const tab=ref<'LOAD'|'BILL'>('LOAD'),current=ref<RecognitionCurrent|null>(null),busy=ref(false),error=ref('');let epoch=0;
async function refresh(){const ticket=++epoch;busy.value=true;error.value='';current.value=null;try{if(!props.port)throw Error('请先登录并保持联网。');const v=await props.port.current(props.countryCode,'COMMERCIAL_INDUSTRIAL',true);if(ticket===epoch)current.value=v;}catch(e){if(ticket===epoch)error.value=e instanceof Error?e.message:'暂时无法读取，请重试。';}finally{if(ticket===epoch)busy.value=false;}}
const intervals=(rules:RecognitionLoadRules)=>loadMinutes.filter(m=>intervalEnabled(rules,m)).map(m=>m===60?'1小时':m+'分钟').join('、');
onMounted(refresh);onBeforeUnmount(()=>epoch++);
</script>
<template>
  <section class="recognition-tools">
    <header><div><h2>负荷与电费单识别</h2><p>查看可以识别的文件和内容。</p></div><button :disabled="busy" @click="refresh">更新</button></header>
    <p v-if="busy" role="status">正在读取…</p>
    <p v-if="error" role="alert">{{error}}</p>
    <template v-if="current">
      <p v-if="!current.items[0]" role="status">{{recognitionStatus(current.status)}}</p>
      <nav aria-label="识别能力"><button :aria-pressed="tab==='LOAD'" @click="tab='LOAD'">负荷数据识别</button><button :aria-pressed="tab==='BILL'" @click="tab='BILL'">电费单识别</button></nav>
      <div v-if="current.items[0]" class="rules">
        <template v-if="tab==='LOAD'">
          <h3>负荷 Excel</h3>
          <p>{{current.items[0].configuration.parameters.load.enabled?'可以导入':'暂未开放导入'}}负荷表。选好文件后自动认出表头、数据类型、单位和数据间隔，导入前可以预览和核对。</p>
          <ul>
            <li>实时功率：kW、MW。</li>
            <li>每段用电量：kWh、MWh。</li>
            <li>电表读数：kWh、MWh，按前后两次读数的差乘倍率计算。表里没有写倍率时，由您填写。</li>
            <li>一行一个时刻，或者一天一行、时刻横排，都可以识别。</li>
          </ul>
          <p>最大文件 {{(current.items[0].configuration.parameters.load.maxFileBytes/1024/1024).toFixed(0)}} MB；数据间隔：{{intervals(current.items[0].configuration.parameters.load)}}。</p>
          <ul><li v-for="f in current.items[0].configuration.parameters.load.fields" :key="f.key">{{f.label}} · {{f.aliases.join('、')}}</li></ul>
          <p>请在项目的“负荷数据录入”中选择文件。认不出来的表，可以手动选择列。</p>
        </template>
        <template v-else>
          <h3>电费单</h3>
          <p>{{current.items[0].configuration.parameters.bill.enabled?'可以录入':'暂未开放录入'}}以下内容，采用前请核对。</p>
          <ul><li v-for="f in current.items[0].configuration.parameters.bill.fields" :key="f.key">{{f.label}}</li></ul>
        </template>
      </div>
    </template>
  </section>
</template>
<style scoped>.recognition-tools{display:grid;gap:1rem;padding:1.5rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:1rem;background:var(--yhc-surface,#fff)}header{display:flex;justify-content:space-between;align-items:center;gap:1rem}h2,h3,p{margin:.4rem 0}h2{font-size:var(--desktop-font-section)}h3{font-size:var(--desktop-font-subheading)}p,li{line-height:1.7;color:var(--yhc-text-muted,#526d80)}button{font:inherit;color:inherit;background:var(--yhc-surface,#fff);border:1px solid var(--yhc-line,#dce6ee);border-radius:.5rem;padding:.65rem .9rem;cursor:pointer}button:disabled{opacity:.5}nav{display:flex;width:fit-content;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.5rem .5rem 0 0}nav button{border:0;border-radius:0;background:transparent}nav button[aria-pressed=true]{background:var(--yhc-surface,#fff);box-shadow:inset 0 -2px var(--yhc-blue-action,#176197)}[role=alert]{color:var(--yhc-danger,#b52d36)}button:focus-visible{outline:3px solid #237cab;outline-offset:2px}</style>
