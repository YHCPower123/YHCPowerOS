<script setup lang="ts">
import {computed} from 'vue'
import {kindNames,needNames,powerText,rangeText,type Listing,type Talk} from './hallRules'
/** What another person sees of a project. Name, place, exact sizes and documents only after both sides agreed. */
const props=defineProps<{item:Listing;talk:Talk}>()
const open=computed(()=>props.talk==='AGREED')
const size=computed(()=>props.item.kw||props.item.kwh/2||props.item.chargerKw)
const rows=computed(()=>{const x=props.item;return open.value?[
 ['项目名称',x.name],['业主',x.owner],['装机',[x.kw?`${x.kinds.includes('WIND')?'风电':'光伏'} ${powerText(x.kw)}`:'',x.kwh?`储能 ${x.kwh.toLocaleString('zh-CN')} kWh`:'',x.chargerKw?`充电桩 ${x.chargerKw} kW`:''].filter(Boolean).join('，')],...(x.invest?[['预计投资',`约 ${x.invest.toLocaleString('zh-CN')} 万元`]]:[]),...x.detail,['联系方式','示例联系人（正式使用时显示对方电话）']
]:[['项目名称','双方同意后可见'],['业主','双方同意后可见'],['规模范围',rangeText(size.value)],['详细资料和联系方式','双方同意后可见']]})
</script>
<template>
 <div class="col" :data-listing-open="open">
  <p class="sum"><b>{{item.province}} {{item.city}}</b> <span v-for="k in item.kinds" :key="k" class="pill kind">{{kindNames[k]}}</span></p>
  <p class="note">{{item.about}}</p>
  <p v-if="item.needs.length" class="note">正在找：{{item.needs.map(n=>needNames[n]).join('、')}}</p>
  <dl class="rows"><div v-for="[k,v] in rows" :key="k"><dt>{{k}}</dt><dd :class="{shut:v==='双方同意后可见'}">{{v}}</dd></div></dl>
 </div>
</template>
<style scoped>.sum{margin:0;font-size:15px}.kind{background:#0d64b8;margin-left:4px}.rows dd{white-space:normal;text-align:right}.shut{font-weight:400;color:#5a6b7f}</style>
