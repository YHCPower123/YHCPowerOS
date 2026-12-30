<script setup lang="ts">
import {computed,inject,nextTick,ref,watch} from 'vue'
import '../tools/energyDesk.css'
import './hall.css'
import {powerLedgerKey} from '../tools/powerLedgerPort'
import type {LedgerDetail,LedgerListed} from '../../../../../../packages/ui-components/src/ledger/types'
import {changed,demo,go,measured,reached,restart,steps,view} from './hallDemo'
import HallMarket from './HallMarket.vue'
import HallTalks from './HallTalks.vue'
import PlanStep from './PlanStep.vue'
import TeamStep from './TeamStep.vue'
import BuildStep from './BuildStep.vue'
import RunStep from './RunStep.vue'
import LedgerStep from './LedgerStep.vue'
import IncomeStep from './IncomeStep.vue'
const pages={market:HallMarket,talks:HallTalks,plan:PlanStep,team:TeamStep,build:BuildStep,run:RunStep,ledger:LedgerStep,income:IncomeStep}
const root=ref<HTMLElement>(),step=computed(()=>steps.findIndex(s=>s.id===view.value)),again=ref(0)
watch(view,()=>void nextTick(()=>{root.value?.scrollIntoView?.({block:'start'})}))
// The month's electricity comes from the ledger's first example station when it can be read.
const access=inject(powerLedgerKey,null)
let turn=0
watch(()=>access?.value??null,async read=>{
 const key=++turn;if(!read){if(measured.value){measured.value=null;changed()}return}
 try{
  const own=(await read<{items:LedgerListed[]}>('')).items.find(p=>p.sample&&p.code==='SL00000001');if(!own)return
  const month=(await read<LedgerDetail>(`/${own.id}`)).months.find(m=>m.carbon.state==='BOOKED');if(!month||key!==turn)return
  const s=month.sums
  measured.value={month:month.month,self:s.pvLoad/1000,sold:s.pvOut/1000,discharge:s.DISCHARGE/1000};changed()
 }catch{/* the sample figures stay */}
},{immediate:true})
function fresh(){restart();again.value++}
</script>
<template>
 <div ref="root" class="desk hall" tabindex="-1" data-hall data-web-allow>
  <header class="top-line"><h1>{{step<0?(view==='market'?'找项目、找合作方':'我的联系'):demo.plan.name}}</h1><span class="pill warn">演示</span><p>项目、公司和金额都是示例。平台提供信息和流程，不收付项目资金，不承诺收益。</p><button v-if="step>=0" type="button" class="btn" data-hall-restart @click="fresh()">重新开始</button></header>
  <ol v-if="step>=0" class="steps"><li v-for="(s,i) in steps" :key="s.id"><button type="button" :aria-current="view===s.id?'step':undefined" :class="{open:reached(s.id)}" :data-step="s.id" @click="go(s.id)"><b>{{i+1}} {{s.name}}</b><span>{{s.text}}</span></button></li></ol>
  <component :is="pages[view]" :key="`${view}${again}`"/>
 </div>
</template>
