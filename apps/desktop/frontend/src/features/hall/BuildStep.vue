<script setup lang="ts">
import {computed} from 'vue'
import {builder,demo,finish,go,nextTask,projectCompany,running,siteOwner,tasks} from './hallDemo'
const metersDone=computed(()=>demo.done.includes('meters')),rightsDone=computed(()=>demo.done.includes('rights'))
const meters=computed(()=>[
 ...(demo.plan.kw?[['光伏发电表','光伏发了多少电',projectCompany]]:[]),...(demo.plan.kwh?[['储能充放电表','存进多少、放出多少',projectCompany]]:[]),
 ['并网点关口表','从电网买、卖给电网','买电归用电方，卖电归项目公司'],...(demo.plan.chargerKw?[['充电桩总表','充电用了多少',projectCompany]]:[]),['工厂用电','由上面几块表算出',siteOwner]])
</script>
<template>
 <div class="g g2 top">
  <section class="card"><div class="hd"><h2>建设进度</h2><small>已完成 {{demo.done.length}} / {{tasks.length}}</small></div>
   <progress :value="demo.done.length" :max="tasks.length" aria-label="建设进度"/>
   <ol class="line"><li v-for="t in tasks" :key="t.id" :class="{ok:demo.done.includes(t.id),now:nextTask?.id===t.id}"><i aria-hidden="true">{{demo.done.includes(t.id)?'✓':''}}</i><div><b>{{t.name}}</b><p>{{t.who}}　留存：{{t.file}}</p></div><button v-if="nextTask?.id===t.id" type="button" class="btn main" :data-finish="t.id" @click="finish(t.id)">完成</button><span v-else-if="demo.done.includes(t.id)" class="note">已完成</span></li></ol>
   <div v-if="running" class="filters end"><span class="pill">已并网运行</span><button type="button" class="btn main" data-next @click="go('run')">下一步：委托运维和虚拟电厂</button></div>
  </section>
  <section class="card"><div class="hd"><h2>电表和归属</h2><small>从并网第一天就记清楚</small></div>
   <div class="sc"><table class="grid-table"><thead><tr><th>电表</th><th>记什么</th><th>电量归谁</th></tr></thead><tbody><tr v-for="[n,w,o] in meters" :key="n"><td>{{n}}</td><td>{{w}}</td><td>{{rightsDone?o:'待登记'}}</td></tr></tbody></table></div>
   <p class="note foot">{{!metersDone?'“登记电表”完成后，记下编号、倍率和起始读数，往后每一度电都从这里算起。':!rightsDone?'电表已登记，还差归属确认。':'归属已由双方确认，写进台账。以后换了持有方，从换的那天起另记一段，以前的不改。'}}</p>
   <p v-if="builder" class="note foot">建设方：{{builder.name}}</p>
  </section>
 </div>
</template>
<style scoped>
progress{width:100%;height:8px;accent-color:#1a8f4c}.line{list-style:none;margin:12px 0 0;padding:0}.line li{display:flex;gap:12px;align-items:center;padding:9px 0;border-top:1px solid #edf1f5}.line li:first-child{border-top:0}.line div{flex:1;min-width:0}.line b{font-weight:600}.line p{margin:0;color:#5a6b7f;font-size:13px}.line i{flex:none;width:24px;height:24px;border-radius:50%;border:2px solid #b9cde2;display:grid;place-items:center;font-style:normal;font-size:13px;color:#fff}.ok i{background:#1a8f4c;border-color:#1a8f4c}.now i{border-color:#0d64b8}
</style>
