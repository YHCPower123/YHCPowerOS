<script setup lang="ts">
import {ref} from 'vue'
import {allConfirmed,changed,confirm,demo,fromLedger,holderProblem,income,incomeProblem,measured,payouts,projectCompany,result} from './hallDemo'
import {csvCell,yuan} from './hallRules'
const editing=ref(false)
const priceFields=[['self','自用电价','元/kWh'],['sold','上网电价','元/kWh'],['storage','峰谷差价','元/kWh'],['charging','充电服务费','元/kWh'],['green','绿证','元/张']] as const
const costFields=[['operation','运维费'],['rent','屋顶租金'],['insurance','保险'],['tax','税费'],['loan','贷款本息'],['reserve','检修预留']] as const
const month=()=>fromLedger.value?`${measured.value!.month.slice(0,4)} 年 ${Number(measured.value!.month.slice(5))} 月`:'示例月份'
function download(){
 const rows=[['示例分配单，只用于演示'],['项目',demo.plan.name],['付款方',projectCompany],['月份',month()],[],['项目','说明','金额（元）'],...income.value.incomes.map(e=>[e.name,e.note,yuan(e.fen)]),...income.value.costs.map(e=>[e.name,e.note,`-${yuan(e.fen)}`]),['可以分配','',yuan(result.value.payable)],[],['股东','比例','分到（元）','确认'],...payouts.value.map(p=>[p.name,`${p.share}%`,yuan(p.fen),p.ok?'已确认':'未确认'])]
 const url=URL.createObjectURL(new Blob([`\uFEFF${rows.map(r=>r.map(csvCell).join(',')).join('\r\n')}`],{type:'text/csv;charset=utf-8'})),link=document.createElement('a')
 link.href=url;link.download='示例收益分配单.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
</script>
<template>
 <div class="col">
  <div class="g g4"><section class="card kv"><span>本月收入</span><strong>{{yuan(result.earned)}}</strong><p>元</p></section><section class="card kv"><span>先扣除</span><strong>{{yuan(result.spent)}}</strong><p>元</p></section><section class="card kv"><span>可以分配</span><strong data-payable>{{yuan(result.payable)}}</strong><p>{{result.left<0?`本月不够扣，差 ${yuan(-result.left)} 元，不分配`:'元'}}</p></section></div>
  <div class="g g2 top">
   <section class="card"><div class="hd"><h2>钱从哪里来，先扣什么</h2><small>{{month()}}{{fromLedger?'，电量来自电碳台账':'，电量是示例数'}}</small><span class="r"><button type="button" class="btn" :aria-pressed="editing" data-edit-income @click="editing=!editing">改单价和扣除</button></span></div>
    <div v-if="editing" class="form edit" @input="changed()"><label v-for="[k,n,u] in priceFields" :key="k">{{n}}（{{u}}）<input v-model.number="demo.prices[k]" type="number" min="0" step="0.01"></label><label v-for="[k,n] in costFields" :key="k">{{n}}（元）<input v-model.number="demo.costs[k]" type="number" min="0" step="100" :data-cost="k"></label></div>
    <p v-if="incomeProblem" class="note bad" role="alert">{{incomeProblem}}</p>
    <table class="grid-table lines"><tbody><tr v-for="e in income.incomes" :key="e.id" :data-line="e.id"><td>{{e.name}}<small>{{e.note}}</small></td><td class="n">{{yuan(e.fen)}}</td></tr><tr v-for="e in income.costs" :key="e.id" class="cost"><td>{{e.name}}<small>{{e.note}}</small></td><td class="n">−{{yuan(e.fen)}}</td></tr><tr class="all"><td>可以分配</td><td class="n">{{yuan(result.payable)}}</td></tr></tbody></table>
   </section>
   <section class="card"><div class="hd"><h2>每个股东分多少</h2><span v-if="allConfirmed" class="pill">全部已确认</span></div>
    <div class="sc"><table class="grid-table"><thead><tr><th>股东</th><th class="n">比例</th><th class="n">分到（元）</th><th>确认</th></tr></thead><tbody><tr v-for="p in payouts" :key="p.id"><td class="wrap">{{p.name}}</td><td class="n">{{p.share}}%</td><td class="n" :data-payout="p.id">{{yuan(p.fen)}}</td><td><span v-if="p.ok" class="pill">已确认</span><button v-else type="button" class="btn" :disabled="!!incomeProblem||!!holderProblem" :data-confirm="p.id" @click="confirm(p.id)">演示：确认</button></td></tr></tbody></table></div>
    <p class="note foot">比例来自股东约定，按分计算，合计和可分配金额完全一致。任何金额改动以后，所有股东要重新确认。</p>
    <div class="filters end"><button type="button" class="btn main" :disabled="!allConfirmed" data-sheet @click="download()">下载分配单</button><span v-if="!allConfirmed" class="note">全部股东确认后可以下载</span></div>
    <p class="note foot">钱由{{projectCompany}}按分配单从自己的账户付给股东。平台不经手，也不承诺收益。</p>
   </section>
  </div>
 </div>
</template>
<style scoped>
.lines small{display:block;color:#5a6b7f;font-size:12px}.lines td{white-space:normal}.lines .n{white-space:nowrap}.cost{color:#5a6b7f}.all td{font-weight:600;border-top:2px solid #b9cde2}.edit{margin-bottom:14px}.wrap{white-space:normal!important}
</style>
