<script setup lang="ts">
import {computed} from 'vue'
import {accept,ask,builder,canFound,demo,found,go,holderProblem,investors,ownListing,projectCompany,withdraw,changed} from './hallDemo'
import {matchOf,needNames,talkNames,type Need} from './hallRules'
import {parties} from './hallSamples'
const groups=computed(()=>(['INVESTOR','BUILDER'] as const).filter(r=>demo.needs[r]).map(role=>({role,list:parties.filter(p=>p.role===role).map(p=>({p,m:matchOf(p,ownListing.value),talk:demo.talks[p.id]??'NONE'})).sort((a,b)=>Number(b.m.fits)-Number(a.m.fits))})))
const text:Partial<Record<Need,string>>={INVESTOR:'可以同时选几家，一起入股',BUILDER:'只选一家总承包'}
const waiting=computed(()=>[demo.needs.INVESTOR&&!investors.value.length?'投资方':'',demo.needs.BUILDER&&!builder.value?'建设方':''].filter(Boolean).join('和'))
</script>
<template>
 <div class="col">
  <div class="g g2 top"><section v-for="g in groups" :key="g.role" class="card"><div class="hd"><h2>{{needNames[g.role]}}</h2><small>{{text[g.role]}}</small></div>
   <article v-for="{p,m,talk} in g.list" :key="p.id" class="who" :data-party="p.id"><div><b>{{p.name}}</b> <span class="pill" :class="m.fits?'':'idle'">{{m.fits?'条件合适':'条件不合'}}</span><p>{{p.about}}</p><p>{{p.done}}；{{p.terms}}</p>
     <p class="checks"><span v-for="c in m.checks" :key="c.text" :class="{no:!c.ok}">{{c.ok?'✓':'✗'}} {{c.text}}</span></p></div>
    <div class="do"><span class="note">{{talkNames[talk]}}</span><template v-if="!demo.founded">
     <button v-if="talk==='NONE'" type="button" class="btn" :disabled="!m.fits||p.role==='BUILDER'&&!!builder" :data-ask="p.id" @click="ask(p.id)">邀请</button>
     <button v-if="talk==='ASKED'" type="button" class="btn main" :data-accept="p.id" @click="accept(p.id)">演示：对方同意</button>
     <button v-if="talk!=='NONE'" type="button" class="link" @click="withdraw(p.id)">{{talk==='ASKED'?'撤回':'不合作了'}}</button></template></div></article>
  </section></div>
  <section class="card"><div class="hd"><h2>项目公司和股东</h2><small>{{projectCompany}}（示例），持有这个电站</small></div>
   <p v-if="!demo.holders.length" class="note">投资方同意以后，在这里商定各占多少。</p>
   <template v-else><div class="sc"><table class="grid-table"><thead><tr><th>股东</th><th class="n">比例（%）</th></tr></thead><tbody><tr v-for="h in demo.holders" :key="h.id"><td>{{h.name}}</td><td class="n"><input class="share" v-model.number="h.share" type="number" min="0" max="100" step="0.01" :aria-label="`${h.name}的比例`" :disabled="demo.founded" :data-share="h.id" @input="changed()"></td></tr></tbody></table></div>
    <p v-if="holderProblem" class="note bad" role="alert">{{holderProblem}}</p></template>
   <div class="filters end"><template v-if="!demo.founded"><span v-if="waiting" class="note">还缺{{waiting}}</span><button type="button" class="btn main" :disabled="!canFound" data-found @click="found()">各方确认合作</button></template>
    <template v-else><span class="pill">合作已确认</span><button type="button" class="btn main" data-next @click="go('build')">下一步：建设到并网</button></template></div>
   <p class="note foot">合同由各方在线下签，平台只留存资料，不收付投资款和工程款。</p>
  </section>
 </div>
</template>
<style scoped>
.who{display:flex;gap:12px;justify-content:space-between;padding:12px 0;border-top:1px solid #edf1f5}.who:first-of-type{border-top:0;padding-top:0}.who b{font-weight:600}.who p{margin:2px 0;color:#5a6b7f;font-size:13px}.checks{display:flex;flex-wrap:wrap;gap:2px 12px}.who .checks span{color:#1a7a42}.who .checks .no{color:#b03030}
.do{display:grid;gap:6px;justify-items:end;align-content:start;flex:none}td .share{width:110px;text-align:right}
</style>
