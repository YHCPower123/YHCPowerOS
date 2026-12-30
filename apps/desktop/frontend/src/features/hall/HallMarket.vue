<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {demo,go,market,marketTalks,ownListing} from './hallDemo'
import {kindNames,matchOf,needNames,powerText,rangeText,talkNames,type Kind,type Listing,type Need} from './hallRules'
import {parties} from './hallSamples'
import ListingView from './ListingView.vue'
/** Both directions: projects look for companies, companies look for projects. */
const side=ref<'project'|'company'>('project'),need=ref<Need|''>(''),province=ref(''),kind=ref<Kind|''>(''),chosen=ref('')
const provinces=computed(()=>[...new Set([...market.value.map(l=>l.province),...parties.flatMap(p=>p.provinces)])])
const projects=computed(()=>market.value.filter(l=>(!need.value||l.needs.includes(need.value))&&(!province.value||l.province===province.value)&&(!kind.value||l.kinds.includes(kind.value))))
const companies=computed(()=>parties.filter(p=>(!need.value||p.role===need.value)&&(!province.value||!p.provinces.length||p.provinces.includes(province.value))&&(!kind.value||p.kinds.includes(kind.value))))
const item=computed(()=>side.value==='project'?projects.value.find(l=>l.id===chosen.value):undefined)
const company=computed(()=>side.value==='company'?companies.value.find(p=>p.id===chosen.value):undefined)
const talk=computed(()=>marketTalks[chosen.value]??'NONE')
const fits=computed(()=>item.value?parties.filter(p=>item.value!.needs.includes(p.role)&&matchOf(p,item.value!).fits):[])
const wanted=computed(()=>company.value?market.value.filter(l=>l.needs.includes(company.value!.role)&&matchOf(company.value!,l).fits):[])
watch(side,()=>{chosen.value=''})
const size=(l:Listing)=>rangeText(l.kw||l.kwh/2||l.chargerKw)
const stage={PLAN:'方案阶段',BUILD:'准备建设',RUN:'已经运行'} as const
function show(to:'project'|'company',id:string){side.value=to;need.value='';province.value='';kind.value='';queueMicrotask(()=>{chosen.value=id})}
</script>
<template>
 <div class="col" data-hall-market>
  <section class="card">
   <div class="filters">
    <button type="button" class="btn" :aria-pressed="side==='project'" data-side="project" @click="side='project'">看项目</button><button type="button" class="btn" :aria-pressed="side==='company'" data-side="company" @click="side='company'">看合作方</button>
    <span class="gap" aria-hidden="true"/>
    <select v-model="need" :aria-label="side==='project'?'项目在找谁':'公司类别'"><option value="">{{side==='project'?'找谁：不限':'公司类别：不限'}}</option><option v-for="(n,k) in needNames" :key="k" :value="k">{{side==='project'?`找${n}`:n}}</option></select>
    <select v-model="province" aria-label="地区"><option value="">地区：全国</option><option v-for="p in provinces" :key="p">{{p}}</option></select>
    <select v-model="kind" aria-label="类型"><option value="">类型：不限</option><option v-for="(n,k) in kindNames" :key="k" :value="k">{{n}}</option></select>
    <span class="r"><button type="button" class="btn main" data-hall-publish @click="go('plan')">发布项目</button></span>
   </div>
  </section>
  <div class="g" :class="{g21:item||company}">
   <div class="g cards">
    <template v-if="side==='project'"><button v-for="l in projects" :key="l.id" type="button" class="card pick" :aria-pressed="chosen===l.id" :data-listing="l.id" @click="chosen=chosen===l.id?'':l.id">
     <b>{{l.province}} {{l.city}}　{{l.kinds.map(k=>kindNames[k]).join('、')}} <span class="pill" :class="l.id==='own'?'':'idle'">{{l.id==='own'?'我发布的':'示例'}}</span></b><span>{{size(l)}}　{{stage[l.stage]}}</span><span>{{l.about}}</span>
     <em>{{l.needs.length?`找${l.needs.map(n=>needNames[n]).join('、')}`:'已找到合作方'}}<i v-if="marketTalks[l.id]&&marketTalks[l.id]!=='NONE'">{{talkNames[marketTalks[l.id]!]}}</i></em></button></template>
    <template v-else><button v-for="p in companies" :key="p.id" type="button" class="card pick" :aria-pressed="chosen===p.id" :data-party="p.id" @click="chosen=chosen===p.id?'':p.id">
     <b>{{p.name}} <span class="pill idle">示例</span></b><span>{{needNames[p.role]}}　{{p.provinces.join('、')||'全国'}}</span><span>{{p.about}}</span><em>{{p.kinds.map(k=>kindNames[k]).join('、')}}<i v-if="marketTalks[p.id]&&marketTalks[p.id]!=='NONE'">{{talkNames[marketTalks[p.id]!]}}</i></em></button></template>
    <p v-if="!(side==='project'?projects:companies).length" class="card note">没有符合条件的{{side==='project'?'项目':'公司'}}，请换一个条件。</p>
   </div>
   <aside v-if="item||company" class="card side" data-hall-detail>
    <template v-if="item">
     <div class="hd"><h2>{{item.id==='own'?'我发布的项目':'项目资料'}}</h2><span class="r"><button type="button" class="link" @click="chosen=''">关闭</button></span></div>
     <ListingView :item="item" :talk="talk"/>
     <button v-if="item.id==='own'" type="button" class="btn main act" @click="go('team')">去看合适的合作方</button>
     <template v-else><h3>条件合适的合作方</h3><p v-if="!fits.length" class="note">暂时没有。</p><p v-for="p in fits" :key="p.id" class="fit"><button type="button" class="link" @click="show('company',p.id)">{{p.name}}</button><small>{{needNames[p.role]}}</small></p></template>
    </template>
    <template v-else-if="company">
     <div class="hd"><h2>{{company.name}}</h2><span class="r"><button type="button" class="link" @click="chosen=''">关闭</button></span></div>
     <p class="note">{{company.about}}</p>
     <dl class="rows"><div><dt>类别</dt><dd>{{needNames[company.role]}}</dd></div><div><dt>地区</dt><dd>{{company.provinces.join('、')||'全国'}}</dd></div><div><dt>单个项目规模</dt><dd>{{powerText(company.min)}} 到 {{powerText(company.max)}}</dd></div><div><dt>已做过</dt><dd>{{company.done}}</dd></div><div><dt>合作条件</dt><dd>{{company.terms}}</dd></div><div><dt>联系方式</dt><dd :class="{shut:talk!=='AGREED'}">{{talk==='AGREED'?'示例联系人（正式使用时显示对方电话）':'双方同意后可见'}}</dd></div></dl>
     <h3>条件合适的项目</h3><p v-if="!wanted.length" class="note">暂时没有。</p><p v-for="l in wanted" :key="l.id" class="fit"><button type="button" class="link" @click="show('project',l.id)">{{l.province}} {{l.city}}　{{l.kinds.map(k=>kindNames[k]).join('、')}}</button><small>{{size(l)}}</small></p>
    </template>
    <div v-if="chosen!=='own'" class="act" aria-live="polite">
     <button v-if="talk==='NONE'" type="button" class="btn main" data-talk-ask @click="marketTalks[chosen]='ASKED'">我有意向，联系对方</button>
     <template v-else-if="talk==='ASKED'"><p class="note">已告诉对方。对方同意以前，双方都看不到详细资料。</p><button type="button" class="btn" data-talk-accept @click="marketTalks[chosen]='AGREED'">演示：对方同意</button> <button type="button" class="btn" @click="marketTalks[chosen]='NONE'">撤回</button></template>
     <p v-else class="note">双方已同意，详细资料和联系方式已打开。</p>
    </div>
   </aside>
  </div>
  <p v-if="!demo.published" class="note">要演示一个项目从发布到收益分配，请点“发布项目”。</p>
  <p v-else class="note">“{{ownListing.name}}”已经在大厅里，别人只看得到摘要。</p>
 </div>
</template>
<style scoped>
select{height:34px;border:1px solid #b9cde2;border-radius:6px;background:#fff;color:inherit;font:inherit;padding:0 8px}
.cards{grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr));align-content:start}
.pick{display:grid;gap:4px;align-content:start;border:2px solid transparent;font:inherit;color:#5a6b7f;cursor:pointer}.pick b{color:#16263a;font-weight:600}.pick em{font-style:normal;color:#0d64b8;display:flex;justify-content:space-between;gap:8px}.pick i{font-style:normal;color:#1a7a42}.pick[aria-pressed=true]{border-color:#0d64b8}.pick:focus-visible{outline:2px solid #0d64b8;outline-offset:2px}
.side{align-self:start;position:sticky;top:0}.side h3{font-size:14px;font-weight:600;margin:16px 0 6px}.rows{margin-top:12px}.rows dt{white-space:nowrap}.rows dd{white-space:normal;text-align:right}.shut{font-weight:400!important;color:#5a6b7f}
.fit{display:flex;justify-content:space-between;gap:8px;margin:4px 0}.fit small{color:#5a6b7f;white-space:nowrap}.act{margin-top:14px}.act .note{margin-bottom:8px}
</style>
