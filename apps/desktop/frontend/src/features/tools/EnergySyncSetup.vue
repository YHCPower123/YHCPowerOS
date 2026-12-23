<script setup lang="ts">
import {computed,ref} from 'vue';
import {estimate,selectedCount,type Book} from './deviceAccess';
const b=defineModel<Book>({required:true});
defineProps<{locked:boolean}>();
defineEmits<{go:[]}>();
const points=computed(()=>selectedCount(b.value));
const count=ref<number>(18);
const preview=computed(()=>estimate(count.value));
const bill=computed(()=>estimate(points.value));
const chosenPacks=computed({
 get:()=>b.value.plannedPacks??Math.max(1,bill.value.packs??0),
 set:(n:number)=>{b.value.plannedPacks=n}
});
const validPacks=computed(()=>Number.isSafeInteger(chosenPacks.value)&&chosenPacks.value>0&&Number.isSafeInteger(chosenPacks.value*100));
function local(){delete b.value.plannedPacks;b.value.mode='local';b.value.includeHost=false;b.value.includeSeries=false;b.value.selected=[]}
</script>
<template>
 <section class="access" aria-label="云端同步策略">
  <div class="lead"><div><h2>设备和读数的保存位置 <span>当前仅本机 · 未上传</span></h2><p>先保存在采集电脑。重启登录后可自动恢复，桌面窗口可以关闭。</p></div></div>
  <div class="line">
   <button type="button" :disabled="locked" :aria-pressed="b.mode==='local'" @click="local">仅本机</button>
   <button type="button" :disabled="locked" :aria-pressed="b.mode==='plan'" @click="b.mode='plan'">配置本机 + 云端方案</button>
  </div>
  <div class="hint">设备和读数的云端同步暂未开通，这里先保存方案。开通后，用同一账号可在手机和其他电脑查看数据。</div>
  <p>微信告警请到「告警管理」设置。</p>
  <template v-if="b.mode==='plan'">
   <div class="scope">
    <h2>选择设备与范围</h2>
    <p>只同步选中的设备，不包含演示数据和登录信息。</p>
    <button type="button" v-if="!b.devices.length" @click="$emit('go')">先添加接入设备 →</button>
    <label class="tick" v-for="d in b.devices" :key="d.id"><input v-model="b.selected" type="checkbox" :value="d.id">{{d.name}} · {{d.points.filter(p=>p.enabled).length}} 点</label>
    <label class="tick"><input v-model="b.includeHost" type="checkbox">包含内网地址、MQTT 主题和设备序列号（仅用于还原设置）</label>
    <label class="tick"><input v-model="b.includeSeries" type="checkbox">同步启用后的点位读数和采集时间，供其他设备查看</label>
   </div>
   <div class="line">
    <label>计划购买包数 · 每包 100 点<input type="number" data-pack-count min="1" step="1" v-model.number="chosenPacks"></label>
    <button type="button" @click="delete b.plannedPacks">按已选点位自动计算</button>
   </div>
   <p v-if="!validPacks" class="problem">请输入正整数包数。</p>
   <p v-else-if="chosenPacks*100<points" class="problem">尚缺 {{points-chosenPacks*100}} 个点位，请增加包数或调整设备范围。</p>
   <div class="tiles">
    <div>已选点位<strong>{{points}} 点</strong></div><div>计划容量<strong>{{validPacks?chosenPacks*100+' 点':'—'}}</strong></div>
    <div>年度增购估算<strong>{{validPacks?'¥ '+chosenPacks*99:'—'}}</strong></div>
   </div>
   <p>断网时照常采集，联网后自动补传。会员或点位包到期后暂停同步，这台电脑上的历史仍保留。</p>
  </template>
  <div class="scope">
   <h2>会员资格与点位费用</h2>
   <p>9.9 或 980 个人会员有开通资格。每 100 个点位 99 元/年，不足 100 点按一包计算。可按需增购，不设点位总量上限。试算不包含会员费，不产生订单。</p>
   <div class="try">
    <label>试算点位数<input v-model.number="count" type="number" min="0" step="1"></label>
    <div><strong>{{preview.amount===null?'请输入有效的非负整数':preview.packs+' 包 · ¥ '+preview.amount+' / 年'}}</strong><p>只计算要同步的点位，本机关联的设备数不影响报价。</p></div>
   </div>
  </div>
 </section>
</template>
<style scoped src="./devicePanels.css"></style>
