<script setup lang="ts">
import {computed} from 'vue'
import HelpTip from '../../components/HelpTip.vue'
import DayPanel from './DayPanel.vue'
import {countText,readingText} from './energyDisplay'
import {timeOf} from './parkMetrics'
import type {Company,DaySum} from './energyScope'
import {loadOf,meterRows,peakLoad,usedOf,type Day} from './operations'
/** What the factory uses, in total and per metering point. */
const props=defineProps<{company:Company;day:DaySum|null;raw:Day|null;now?:number|undefined;reading:boolean;word:string}>()
const meters=computed(()=>meterRows(props.company.site)),clock=(at:number)=>timeOf(at).slice(0,5)
const peak=computed(()=>props.raw?peakLoad(props.raw.curve):null),used=computed(()=>props.day?.load??null)
const solar=computed(()=>{const t=props.day?.total;return t&&t.pv+t.grid>0?t.pv/(t.pv+t.grid)*100:null})
const workshops=computed(()=>props.company.site.labels.map((name,i)=>({name,now:meters.value[i]?loadOf(meters.value[i]!):null,used:props.raw?.meters[i]?usedOf(props.raw.meters[i]!):null,grid:props.raw?.meters[i]?.grid??null,peak:props.raw?peakLoad(props.raw.curves[i]??[]):null})))
</script>
<template>
 <div class="col" data-load-page>
  <div class="g g4">
   <article class="card kv"><span>当前负荷{{company.org.sample?' · 示例负荷':''}}</span><strong>{{readingText(company.load)}} <em>kW</em></strong></article>
   <article class="card kv"><span>{{word}}最大负荷</span><strong>{{readingText(peak?.kw)}} <em>kW</em></strong><p>{{peak?clock(peak.at)+' 起 15 分钟平均':''}}</p></article>
   <article class="card kv"><span>{{word}}用电</span><strong>{{readingText(used)}} <em>kWh</em></strong></article>
   <article class="card kv"><span>光伏占比</span><strong>{{readingText(solar)}} <em>%</em></strong></article></div>
  <section class="card"><div class="hd"><h2>{{word}}负荷和供电 <HelpTip label="怎么看">深色线是工厂用电，色块是各来源供的电。色块高出这条线的部分，用于储能充电和充电桩。</HelpTip></h2><small>每 15 分钟平均，单位 kW{{raw&&raw.covered<((now??0)-raw.start)*.9?'，有一段时间没有记录':''}}</small></div><DayPanel :day="day" load :kinds="company.kinds" :now="now" :reading="reading" :word="word"/></section>
  <section v-if="workshops.length" class="card" data-workshops><div class="hd"><h2>各计量点用电</h2></div><div class="sc"><table class="grid-table"><thead><tr><th>计量点</th><th class="n">当前负荷（kW）</th><th class="n">{{word}}用电（kWh）</th><th class="n">占全厂</th><th class="n">最大负荷（kW）</th><th class="n">出现时间</th><th class="n">电网购电（kWh）</th></tr></thead>
   <tbody><tr v-for="w in workshops" :key="w.name"><td>{{w.name}}</td><td class="n">{{readingText(w.now)}}</td><td class="n">{{readingText(w.used)}}</td><td class="n">{{used&&w.used!=null?countText(w.used/used*100)+'%':'—'}}</td><td class="n">{{readingText(w.peak?.kw)}}</td><td class="n">{{w.peak?clock(w.peak.at):'—'}}</td><td class="n">{{readingText(w.grid)}}</td></tr></tbody></table></div></section>
  <p v-if="company.load==null" class="card note">接入进线总表并开始采集后，这里显示工厂用电。</p>
 </div>
</template>
