<script setup lang="ts">
import {computed} from 'vue'
import {demo,go,market,marketTalks,view} from './hallDemo'
import {needNames,talkNames,type Talk} from './hallRules'
import {partyOf} from './hallSamples'
const rows=computed(()=>[
 ...Object.entries(demo.talks).map(([id,talk])=>({id,talk,name:partyOf(id)!.name,what:`${needNames[partyOf(id)!.role]}，为“${demo.plan.name}”`,own:true})),
 ...Object.entries(marketTalks).map(([id,talk])=>{const p=partyOf(id),l=market.value.find(x=>x.id===id);return {id,talk,name:p?.name??(l?talk==='AGREED'?l.name:`${l.province} ${l.city}的项目`:''),what:p?needNames[p.role]:'项目',own:false}}),
].filter(r=>r.talk!=='NONE'&&r.name))
const tone:Record<Talk,string>={NONE:'idle',ASKED:'warn',AGREED:''}
</script>
<template>
 <section class="card"><div class="hd"><h2>我的联系</h2></div>
  <p v-if="!rows.length" class="note">还没有联系任何人。<button type="button" class="link" @click="view='market'">去大厅看看</button></p>
  <div v-else class="sc"><table class="grid-table"><thead><tr><th>对方</th><th>是什么</th><th>状态</th><th>可以做什么</th></tr></thead><tbody><tr v-for="r in rows" :key="`${r.own}${r.id}`"><td>{{r.name}}</td><td>{{r.what}}</td><td><span class="pill" :class="tone[r.talk]">{{talkNames[r.talk]}}</span></td>
   <td><button v-if="r.own" type="button" class="link" @click="go('team')">去项目里看</button><button v-else-if="r.talk==='ASKED'" type="button" class="link" @click="marketTalks[r.id]='AGREED'">演示：对方同意</button><template v-else>资料已打开</template></td></tr></tbody></table></div>
 </section>
</template>
