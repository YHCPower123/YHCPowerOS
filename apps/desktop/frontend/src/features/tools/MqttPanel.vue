<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import type {Book,Device} from './deviceAccess';
import {connectionProblem} from './deviceAccess';
import {routePublication} from './gatewayMap';
import {labSerial,labTopic,samplePublication} from './mqttLab';
const props=defineProps<{device:Device;book:Book}>();
const body=ref(''),status=ref(''),busy=ref(false);
let action:AbortController|undefined;
function clear(){
 action?.abort();action=undefined;busy.value=false;body.value='';status.value='';
}
watch(()=>props.device,clear,{deep:true,flush:'sync'});
onBeforeUnmount(clear);
const decode=computed(()=>{
 if(!body.value.trim())return;
 if(connectionProblem(props.book.devices,props.book.gateways))return '请先检查接入参数。';
 try{
  const d=props.device,r=routePublication(props.book,d.gatewayId!,d.topic!,body.value);
  if(r.deviceId!==d.id)throw Error();
  return r.points.map(x=>x.code+' · '+x.name+'  '+(x.value===null?'缺测':Number(x.value.toPrecision(12))+' '+x.unit)).join('  /  ')||'无启用点位';
 }catch{return '无法匹配。请检查 JSON 格式、重复字段和设备 SN。'}
});
async function read(){
 clear();
 const c=action=new AbortController();
 busy.value=true;
 try{
  const data=await samplePublication(c.signal);
  if(!c.signal.aborted){
   body.value=data;
   status.value='已接收本机 MQTT 采集 · '+new Date().toLocaleTimeString();
  }
 }catch{if(!c.signal.aborted)status.value='没有收到有效数据，请核对本地网关。'}
 finally{if(!c.signal.aborted)busy.value=false}
}
</script>
<template>
 <div class="hint">
  <strong>MQTT · 数据试读</strong>
  <p>按网关、主题和设备序列号匹配。请勿粘贴密码。</p>
  <div class="line">
   <button type="button" :disabled="busy" @click="clear();body=JSON.stringify({SN:device.sn,...Object.fromEntries(device.points.filter(p=>p.key).map((p,i)=>[p.key!,120+i]))})">生成离线样例</button>
   <button type="button" :disabled="busy||device.sn!==labSerial||device.topic!==labTopic" data-mqtt-test @click="read">{{busy?'等待本机消息…':'订阅一次本地采集'}}</button>
   <p>接入范围 {{labTopic}} · {{labSerial}} · power / total，不会访问所填内网地址。</p>
  </div>
  <label>收到的数据<input data-json maxlength="65536" v-model="body" :disabled="busy" autocomplete="off" @input="status=''" placeholder='{"SN":"M01","power":58.6}'></label>
  <p role="status">{{status}}</p><strong style="overflow-wrap:anywhere">{{decode}}</strong>
 </div>
</template>
<style scoped src="./devicePanels.css"></style>
