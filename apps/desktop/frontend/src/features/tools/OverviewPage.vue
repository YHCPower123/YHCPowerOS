<script setup lang="ts">
import {computed} from 'vue'
import HelpTip from '../../components/HelpTip.vue'
import DayPanel from './DayPanel.vue'
import EnergyIcon from './EnergyIcon.vue'
import LoadBalance from './LoadBalance.vue'
import {countText,readingText} from './energyDisplay'
import {dayOf,flowWord,totalsOf,type Company,type DaySum} from './energyScope'
import {pageOfType,type Kind,type Level,type Page} from './energyMenu'
import {expectedToday,stateNames,type Attention,type Day} from './operations'
/** The main page of a level: present power, today's course, earnings, and what needs attention. */
const props=defineProps<{level:Level;load:boolean;kinds:Kind[];companies:Company[];counted:Company[];groups:{id:string;name:string;companies:Company[]}[];day:DaySum|null;days:Map<number,Day|null>;reading:boolean;now?:number|undefined;word:string}>()
const emit=defineEmits<{page:[page:Page];device:[plan:number,device:Attention];company:[plan:number];group:[id:string]}>()
const all=computed(()=>totalsOf(props.counted)),one=computed(()=>props.level==='company'?props.companies[0]:undefined),sample=computed(()=>props.companies.some(c=>c.org.sample))
const text=(v:number|null|undefined)=>v==null?'—':Math.abs(v)>=100?countText(v):readingText(v)
const peak=computed(()=>props.day?.curve.reduce<number|null>((m,t)=>t.load==null?m:Math.max(m??0,t.load),null)??null)
const issues=computed(()=>props.companies.flatMap(c=>c.state.issues.map(i=>({...i,company:c}))))
const priced=computed(()=>props.companies.some(c=>Object.values(c.prices).some(Boolean)))
const expected=computed(()=>one.value&&props.now?expectedToday(one.value.plant,props.now):null)
const odd=(d:{state:string})=>Number(['warn','fault','offline'].includes(d.state)),listed=computed(()=>[...one.value?.devices??[]].sort((a,b)=>odd(b)-odd(a)).slice(0,8))
const sun=computed(()=>props.day&&props.day.total.pv>0?(1-Math.min(props.day.out,props.day.total.pv)/props.day.total.pv)*100:null)
const rows=computed(()=>[...props.groups.map(g=>({key:'g'+g.id,name:g.name,list:g.companies,open:()=>emit('group',g.id)})),...props.companies.filter(c=>!props.groups.some(g=>g.companies.includes(c))).map(c=>({key:'c'+c.plan,name:c.name,list:[c],open:()=>emit('company',c.plan)}))]
 .map(r=>({...r,t:totalsOf(r.list),day:dayOf(r.list.map(company=>({company,day:props.days.get(company.plan)}))),issues:r.list.reduce((n,c)=>n+c.state.issues.length,0)})))
</script>
<template>
 <div class="col" data-overview>
  <div class="tiles">
   <article v-if="load" class="load" data-load-now><EnergyIcon name="load"/><span>工厂用电{{sample?' · 示例负荷':''}}</span><strong>{{text(all.load)}} <em>kW</em></strong><p>{{word}} {{text(day?.load)}} kWh<template v-if="peak!=null">　最大 {{text(peak)}} kW</template></p></article>
   <article v-if="kinds.includes('pv')" class="pv"><EnergyIcon name="pv"/><span>光伏发电</span><strong>{{text(all.row.pv)}} <em>kW</em></strong><p>{{word}} {{text(day?.total.pv)}} kWh<template v-if="all.pvKw&&day">　等效 {{readingText(day.total.pv/all.pvKw)}} 小时</template></p></article>
   <article v-if="kinds.includes('bat')" class="bat"><EnergyIcon name="bat"/><span>储能{{flowWord(all.row.battery)}}</span><strong>{{text(all.row.battery==null?null:Math.abs(all.row.battery))}} <em>kW</em></strong><p>剩余 {{all.soc==null?'—':countText(all.soc)}}%　充 {{text(day?.total.charge)}} / 放 {{text(day?.total.discharge)}} kWh</p></article>
   <article v-if="kinds.includes('ev')" class="ev"><EnergyIcon name="ev"/><span>充电桩</span><strong>{{text(all.row.ev)}} <em>kW</em></strong><p><template v-if="all.guns.total">{{all.guns.busy}} / {{all.guns.total}} 把枪在充电　</template>{{word}} {{text(day?.total.ev)}} kWh</p></article>
   <article v-if="!load" class="load"><EnergyIcon name="live"/><span>{{(all.row.grid??0)<0?'上网':'电网购电'}}</span><strong>{{text(all.row.grid==null?null:Math.abs(all.row.grid))}} <em>kW</em></strong><p><template v-if="all.pvKw">光伏装机 {{countText(all.pvKw)}} kWp　</template><template v-if="all.storageKwh">储能容量 {{countText(all.storageKwh)}} kWh</template><template v-if="!all.pvKw&&!all.storageKwh">充电枪 {{all.guns.total||'—'}} 把</template></p></article>
  </div>
  <div class="g g21">
   <section class="card"><div class="hd"><h2>{{word}}{{load?'负荷和供电':'功率'}}</h2><small>每 15 分钟平均，单位 kW{{day?.partial?'，有项目没有记录':''}}</small></div><DayPanel :day="day" :load="load" :kinds="kinds" :now="now" :reading="reading" :word="word"/></section>
   <section class="card"><div class="hd"><h2>{{word}}收益 <HelpTip label="怎么算">光伏发电量 × 平均电价（按全部自用估算），加上储能放电收入减去充电电费，再加充电服务费。只用已填写的电价，不含设备折旧和运维费用。</HelpTip></h2><small v-if="sample">按示例电价估算</small></div>
    <dl v-if="priced" class="rows"><div v-if="kinds.includes('pv')"><dt>光伏</dt><dd>{{text(day?.revenue.pv)}} <em>元</em></dd></div><div v-if="kinds.includes('bat')"><dt>储能</dt><dd>{{text(day?.revenue.storage)}} <em>元</em></dd></div><div v-if="kinds.includes('ev')"><dt>充电服务</dt><dd>{{text(day?.revenue.charging)}} <em>元</em></dd></div><div><dt>合计</dt><dd>{{text(day?.revenue.total)}} <em>元</em></dd></div></dl>
    <p v-else class="note">在「收益管理 → 装机和电价」里填写电价后显示。</p></section>
  </div>
  <div class="g g21">
   <section v-if="one&&load" class="card"><div class="hd"><h2>此刻的用电和来源 <HelpTip label="怎么算">工厂用电 ＝ 电网购电 ＋ 光伏 ＋ 储能放电 − 储能充电 − 充电桩。各来源按比例分到各处用电，用来看大致去向。</HelpTip></h2></div>
    <LoadBalance v-if="one.load!=null" :row="one.row"/><p v-else class="note">接入进线总表并开始采集后，这里显示工厂用电，以及光伏、储能和电网各供了多少。</p></section>
   <section v-else-if="one" class="card"><div class="hd"><h2>设备</h2><small>{{one.devices.length}} 台</small></div><div class="sc"><table class="grid-table"><thead><tr><th>设备</th><th>状态</th><th class="n">当前功率（kW）</th><th v-if="one.devices.some(d=>d.soc!=null)" class="n">剩余电量</th></tr></thead><tbody><tr v-for="d in listed" :key="d.id"><td>{{d.name}}</td><td><i class="pill" :class="d.state">{{stateNames[d.state]}}</i></td><td class="n">{{text(d.power==null?null:Math.abs(d.power))}}</td><td v-if="one.devices.some(d=>d.soc!=null)" class="n">{{d.soc==null?'—':countText(d.soc)+'%'}}</td></tr></tbody></table></div><p v-if="one.devices.length>8" class="note" style="margin-top:10px"><button type="button" class="link" data-web-allow @click="emit('page',pageOfType(one.devices[0]!.type))">查看全部 {{one.devices.length}} 台</button></p></section>
   <section v-else class="card"><div class="hd"><h2>{{level==='all'?'各园区和企业':'园区企业'}}</h2></div><div class="sc"><table class="grid-table"><thead><tr><th>名称</th><th v-if="load" class="n">工厂用电（kW）</th><th v-if="kinds.includes('pv')" class="n">光伏（kW）</th><th v-if="kinds.includes('pv')" class="n">{{word}}发电（kWh）</th><th v-if="kinds.includes('bat')" class="n">储能电量</th><th class="n">{{word}}收益（元）</th><th class="n">告警</th></tr></thead>
     <tbody><tr v-for="r in rows" :key="r.key"><td><button type="button" class="link" data-web-allow @click="r.open">{{r.name}}</button></td><td v-if="load" class="n">{{text(r.t.load)}}</td><td v-if="kinds.includes('pv')" class="n">{{text(r.t.row.pv)}}</td><td v-if="kinds.includes('pv')" class="n">{{r.t.row.pv==null?'—':text(r.day?.total.pv)}}</td><td v-if="kinds.includes('bat')" class="n">{{r.t.soc==null?'—':readingText(r.t.soc)+'%'}}</td><td class="n">{{text(r.day?.revenue.total)}}</td><td class="n">{{r.issues||'无'}}</td></tr></tbody></table></div></section>
   <div class="col"><section class="card"><div class="hd"><h2>需要处理</h2><small v-if="sample&&issues.length">示例告警</small><div class="r"><button type="button" class="link" data-web-allow @click="emit('page','alarm')">全部 {{issues.length}} 条</button></div></div>
     <div v-for="i in issues.slice(0,4)" :key="i.company.plan+i.id" class="al" :class="i.state"><div><b>{{one?'':i.company.name+' · '}}{{i.device}}：{{i.text}}</b><p>{{i.advice}}</p></div><button type="button" class="btn" data-web-allow :data-issue-device="i.id" @click="emit('device',i.company.plan,i)">怎么处理</button></div>
     <p v-if="!issues.length" class="note">{{companies.some(c=>c.devices.some(d=>d.power!=null))?'目前没有需要处理的设备。':'还没有收到读数，暂时无法判断设备是否正常。'}}</p></section>
    <section v-if="kinds.includes('pv')" class="card"><div class="hd"><h2>节能减排</h2></div><dl class="rows"><div><dt>光伏减排</dt><dd>{{day?.saved==null?'—':readingText(day.saved/1000)}} <em>吨 CO₂</em></dd></div><div><dt>光伏自用</dt><dd>{{sun==null?'—':countText(sun)}} <em>%</em></dd></div><div v-if="load"><dt>购电排放</dt><dd>{{day?.kg==null?'—':readingText(day.kg/1000)}} <em>吨 CO₂</em></dd></div>
     <div v-if="expected!=null&&day" data-compare><dt>发电达到测算 <HelpTip label="怎么比">把测算的全年发电量平均到每天，再按日出到日落的时间折算到现在。阴雨天偏低、晴天偏高都正常，要连续多天看。</HelpTip></dt><dd>{{countText(day.total.pv/expected*100)}} <em>%</em></dd></div></dl></section></div>
  </div>
 </div>
</template>
<style scoped>
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,195px),1fr));gap:14px}article{position:relative;overflow:hidden;border-radius:10px;padding:16px;color:#fff;display:grid;gap:2px}article svg{position:absolute;right:14px;top:14px;width:34px;height:34px;opacity:.5}
strong{font-size:28px;line-height:1.25;font-weight:600;white-space:nowrap}i{font-style:normal}em{font-style:normal;font-size:14px;font-weight:400}article p{margin:6px 0 0;font-size:13px}
.load{background:linear-gradient(135deg,#33506f,#16304c)}.pv{background:linear-gradient(135deg,#b86f00,#965700)}.bat{background:linear-gradient(135deg,#2a75cf,#1559ad)}.ev{background:linear-gradient(135deg,#c44372,#a02b57)}
</style>
