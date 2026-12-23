<script setup lang="ts">
import {computed,ref} from 'vue';
import type {Book} from './deviceAccess';
import {newGateway,changeGateway,type Gateway} from './gatewayMap';
const b=defineModel<Book>({required:true});
const props=defineProps<{locked:boolean;enterpriseId?:string|undefined}>();
const gateways=computed(()=>(b.value.gateways??[]).filter(g=>g.enterpriseId===props.enterpriseId));
const emit=defineEmits<{attach:[g:Gateway]}>();
const picked=ref('');
const active=computed(()=>gateways.value.find(g=>g.id===picked.value));
const attached=computed(()=>b.value.devices.filter(d=>d.gatewayId===active.value?.id));
function add(){
 b.value.gateways??=[];
 const list=b.value.gateways;
 const g=newGateway(list.length+1);
 if(props.enterpriseId)g.enterpriseId=props.enterpriseId;
 list.push(g);picked.value=g.id;
}
function protocol(g:Gateway){
 g.port=g.protocol==='MQTT'?1883:502;changeGateway(b.value,g);
}
</script>
<template>
 <section class="access" aria-label="网关台账">
  <div class="lead"><div><h2>网关台账 <span>{{gateways.length}} 台</span></h2>
  <p>多台仪表共用采集网关时，先登记网关并关联设备。单台 Modbus 设备也可以直接接入。</p></div>
  <button type="button" :disabled="locked" data-new-gateway @click="add">＋ 新增网关</button></div>
  <div class="tags" v-if="gateways.length">
   <button v-for="g in gateways" :key="g.id" type="button" :aria-pressed="picked===g.id" @click="picked=g.id===picked?'':g.id">{{g.code}} · {{g.name}} · {{g.protocol}}</button>
  </div>
  <template v-if="active">
   <fieldset :disabled="locked">
    <label>网关编号<input v-model.trim="active.code" maxlength="64"></label>
    <label>网关名称<input v-model.trim="active.name" maxlength="32"></label>
    <label>规格型号<input :value="active.model==='园区仿真'&&active.code==='PARK-LAB'?'园区电表':active.model" @input="active.model=($event.target as HTMLInputElement).value.trim()" maxlength="64"></label>
    <label>安装位置<input v-model.trim="active.location" maxlength="64"></label>
    <label>通信协议<select data-gateway-protocol :disabled="attached.length>0" v-model="active.protocol" @change="protocol(active)"><option>Modbus TCP</option><option>MQTT</option></select></label>
    <label class="wide">{{active.protocol==='MQTT'?'消息服务器':'网关'}}内网 IPv4<input data-gateway-host v-model.trim="active.host" placeholder="例如 192.168.1.17" autocomplete="off" @input="changeGateway(b,active)"></label>
    <label>端口<input type="number" min="1" max="65535" v-model.number="active.port" @input="changeGateway(b,active)"></label>
   </fieldset>
   <div class="line"><button class="cta" type="button" :disabled="locked" data-attach @click="emit('attach',active)">为该网关添加设备</button>
   <p>{{attached.length?'关联 '+attached.length+' 台 · '+attached.map(d=>d.name).join('、')+'。更改地址会同时更新关联设备，改协议需先解除关联。':'未关联设备'}} · 仅本机配置</p></div>
  </template>
 </section>
</template>
<style scoped src="./devicePanels.css"></style>
