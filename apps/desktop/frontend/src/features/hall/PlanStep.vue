<script setup lang="ts">
import {ref} from 'vue'
import type {Talk} from './hallRules'
import {demo,go,invest,ownListing,planProblem,publish,unpublish} from './hallDemo'
import ListingView from './ListingView.vue'
const provinces=['浙江省','江苏省','安徽省','上海市','广东省','山东省','河南省','湖北省','福建省','四川省']
const seen=ref<Talk>('NONE')
const numbers=[['kw','光伏','kW'],['kwh','储能','kWh'],['chargerKw','充电桩','kW'],['yearUse','一年用电','万 kWh']] as const
const units=[['unitPv','光伏单价','元/W'],['unitStorage','储能单价','元/Wh'],['unitCharger','充电桩单价','元/W']] as const
</script>
<template>
 <div class="g g2 top">
  <section class="card"><div class="hd"><h2>项目方案</h2><small>可以改成客户熟悉的项目来演示</small></div>
   <fieldset :disabled="demo.published" class="form">
    <label class="wide">项目名称<input v-model="demo.plan.name" maxlength="30" data-plan-name></label>
    <label>省份<select v-model="demo.plan.province"><option v-for="p in provinces" :key="p">{{p}}</option></select></label><label>城市<input v-model="demo.plan.city" maxlength="20"></label>
    <label v-for="[k,n,u] in numbers" :key="k">{{n}}（{{u}}）<input v-model.number="demo.plan[k]" type="number" min="0" :data-plan="k"></label>
    <label v-for="[k,n,u] in units" :key="k">{{n}}（{{u}}）<input v-model.number="demo.plan[k]" type="number" min="0" step="0.1"></label>
    <div class="wide need"><span>这个项目要找</span><label class="tick"><input v-model="demo.needs.INVESTOR" type="checkbox">投资方</label><label class="tick"><input v-model="demo.needs.BUILDER" type="checkbox">建设方</label></div>
   </fieldset>
   <div class="kv sum"><span>预计投资（单价是演示数，不是报价）</span><strong data-invest>{{Number.isFinite(invest)?invest.toLocaleString('zh-CN'):'—'}} 万元</strong></div>
   <p v-if="planProblem" class="note bad" role="alert">{{planProblem}}</p>
   <div class="filters end"><button v-if="!demo.published" type="button" class="btn main" :disabled="!!planProblem" data-publish @click="publish()">发布到大厅</button>
    <template v-else><span class="pill">已发布</span><button v-if="!demo.founded" type="button" class="btn" @click="unpublish()">收回修改</button><button type="button" class="btn main" data-next @click="go('team')">下一步：找投资方和建设方</button></template></div>
  </section>
  <section class="card"><div class="hd"><h2>别人看到什么</h2></div>
   <div class="filters who"><button type="button" class="btn" :aria-pressed="seen==='NONE'" data-seen="NONE" @click="seen='NONE'">大厅里的人</button><button type="button" class="btn" :aria-pressed="seen==='ASKED'" @click="seen='ASKED'">联系了，业主没同意</button><button type="button" class="btn" :aria-pressed="seen==='AGREED'" data-seen="AGREED" @click="seen='AGREED'">业主同意以后</button></div>
   <ListingView :item="ownListing" :talk="seen"/>
   <p class="note foot">公开的只有摘要。电费单、图纸和联系方式由业主决定给谁看。</p>
  </section>
 </div>
</template>
