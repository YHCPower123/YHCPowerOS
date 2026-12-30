<script setup lang="ts">
import {computed,reactive} from 'vue'
import {active,answerCall,delegate,demo,go,response,revoke,takeOn,today} from './hallDemo'
import {mandateActive,mandateProblem,matchOf,operatorScopes,vppScopes,yuan} from './hallRules'
import {ownListing} from './hallDemo'
import {parties,partyOf} from './hallSamples'
const next=()=>{const d=today();return `${Number(d.slice(0,4))+1}${d.slice(4)}`.replace('-02-29','-02-28')}
const roles=[{role:'OPERATOR',name:'委托运维',scopes:operatorScopes,cannot:'不能远程启停设备，也看不到收益和股东资料。'},{role:'VPP',name:'委托虚拟电厂调度',scopes:vppScopes,cannot:'每次邀约都要项目方同意，平台不会直接控制设备。同一个电站同时只能委托一家。'}] as const
const fits=(role:'OPERATOR'|'VPP')=>parties.filter(p=>p.role===role&&matchOf(p,ownListing.value).fits)
const forms=reactive({OPERATOR:{party:fits('OPERATOR')[0]?.id??'',from:today(),to:next(),scopes:[...operatorScopes] as string[]},VPP:{party:fits('VPP')[0]?.id??'',from:today(),to:next(),scopes:[...vppScopes] as string[]}})
const flexible=computed(()=>response.value.power>0),top=computed(()=>Math.max(...response.value.quarters,response.value.power/4))
const times=['18:00','18:15','18:30','18:45','19:00','19:15','19:30','19:45']
const stateOf=(role:'OPERATOR'|'VPP')=>{const m=demo.mandates[role]!;return m.state==='ASKED'?['warn','等待对方接受']:m.state==='REVOKED'?['idle','已收回']:mandateActive(m,today())?['','委托中']:m.from>today()?['warn','还没到开始日期']:['idle','已到期']}
</script>
<template>
 <div class="col">
  <div class="g g2 top"><section v-for="r in roles" :key="r.role" class="card" :data-mandate="r.role"><div class="hd"><h2>{{r.name}}</h2><span v-if="demo.mandates[r.role]" class="pill" :class="stateOf(r.role)[0]">{{stateOf(r.role)[1]}}</span></div>
   <template v-if="demo.mandates[r.role]&&demo.mandates[r.role]!.state!=='REVOKED'"><dl class="rows"><div><dt>受托方</dt><dd>{{partyOf(demo.mandates[r.role]!.party)?.name}}</dd></div><div><dt>期限</dt><dd>{{demo.mandates[r.role]!.from}} 到 {{demo.mandates[r.role]!.to}}</dd></div></dl>
    <ul class="can"><li v-for="s in r.scopes" :key="s" :class="{no:!demo.mandates[r.role]!.scopes.includes(s)||!active(r.role)}">{{demo.mandates[r.role]!.scopes.includes(s)&&active(r.role)?'✓':'✗'}} {{s}}</li></ul>
    <div class="filters end"><button v-if="demo.mandates[r.role]!.state==='ASKED'" type="button" class="btn main" :data-take="r.role" @click="takeOn(r.role)">演示：对方接受</button><button type="button" class="btn" :data-revoke="r.role" @click="revoke(r.role)">收回委托</button></div></template>
   <template v-else><p v-if="demo.mandates[r.role]" class="note back">已收回，对方马上看不到任何数据，以前的记录还在。可以重新委托。</p>
    <p v-if="!fits(r.role).length" class="note">示例里没有适合这个地区和规模的公司。</p>
    <div v-else class="form"><label class="wide">公司<select v-model="forms[r.role].party" :data-company="r.role"><option v-for="p in fits(r.role)" :key="p.id" :value="p.id">{{p.name}}（{{p.terms}}）</option></select></label>
     <label>开始<input v-model="forms[r.role].from" type="date"></label><label>结束<input v-model="forms[r.role].to" type="date"></label>
     <div class="wide need"><span>给对方的权限</span><label v-for="s in r.scopes" :key="s" class="tick"><input v-model="forms[r.role].scopes" type="checkbox" :value="s">{{s}}</label></div></div>
    <p v-if="fits(r.role).length&&mandateProblem(forms[r.role])" class="note bad" role="alert">{{mandateProblem(forms[r.role])}}</p>
    <div class="filters end"><button type="button" class="btn main" :disabled="!!mandateProblem(forms[r.role])" :data-delegate="r.role" @click="delegate(r.role,forms[r.role])">发出委托</button></div></template>
   <p class="note foot">{{r.cannot}}</p>
  </section></div>
  <section class="card" data-call><div class="hd"><h2>虚拟电厂的一次邀约</h2><small>示例：傍晚用电高峰，请少用电网的电</small></div>
   <p v-if="!active('VPP')&&demo.call!=='JOINED'" class="note">委托虚拟电厂并被接受以后，这里会收到邀约。</p>
   <p v-else-if="!flexible&&demo.call!=='JOINED'" class="note">这个方案没有储能和充电桩，没有可以调节的余量。</p>
   <template v-else><dl class="rows four"><div><dt>时段</dt><dd>18:00 到 20:00</dd></div><div><dt>请减少</dt><dd>{{response.power}} kW</dd></div><div><dt>补偿</dt><dd>3 元/kWh</dd></div><div><dt>怎么做</dt><dd>储能放电，充电桩降功率</dd></div></dl>
    <div v-if="demo.call==='NONE'" class="filters end"><button type="button" class="btn main" data-join @click="answerCall(true)">同意参加</button><button type="button" class="btn" @click="answerCall(false)">这次不参加</button></div>
    <p v-else-if="demo.call==='REFUSED'" class="note foot">这次没有参加，不影响委托。</p>
    <div v-else class="g g21 done"><figure><figcaption class="note">每 15 分钟实际减少（kWh），按电表记录计算</figcaption><div class="bars"><div v-for="(q,i) in response.quarters" :key="i"><b>{{Math.round(q)}}</b><i :style="{height:`${q/top*96}px`}"/><span>{{times[i]}}</span></div></div></figure>
     <dl class="rows"><div><dt>共减少</dt><dd>{{Math.round(response.kwh)}} kWh</dd></div><div><dt>补偿</dt><dd>{{yuan(response.fen)}} 元</dd></div><div><dt>项目得到（{{response.share*100}}%）</dt><dd data-call-income>{{yuan(response.ours)}} 元</dd></div></dl></div></template>
   <div class="filters end"><button type="button" class="btn main" data-next @click="go('ledger')">下一步：电碳台账</button></div>
  </section>
 </div>
</template>
<style scoped>
.can{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:4px;color:#1a7a42}.can .no{color:#6d7d90}.back{margin-bottom:12px}.four{grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}.done{margin-top:14px;align-items:center}
figure{margin:0}.bars{display:flex;gap:10px;align-items:flex-end;margin-top:8px}.bars div{flex:1;display:grid;justify-items:center;gap:4px;font-size:12px;color:#5a6b7f}.bars b{font-weight:600;color:#16263a}.bars i{width:100%;max-width:44px;background:#0d64b8;border-radius:4px 4px 0 0}.rows dd{white-space:normal;text-align:right}
</style>
