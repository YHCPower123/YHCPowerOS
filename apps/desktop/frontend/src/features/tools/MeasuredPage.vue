<script setup lang="ts">
import {computed,inject,ref,watch} from 'vue'
import EnterpriseResults from './EnterpriseResults.vue'
import IndustryBoard from './IndustryBoard.vue'
import MeterBoards from './MeterBoards.vue'
import ParkMeters from './ParkMeters.vue'
import {isMeter} from './meterAnalysis'
import {defaultTarget} from './industry'
import {energyKey,stamp,type Frame} from './energyLab'
import {blankFrame,plantFrames} from './plantPark'
import {palette} from './parkMetrics'
import {duration} from './plantStream'
import type {Enterprise} from './campusDirectory'
import type {Station} from './plantReceiver'
/** Carbon, process electricity, water and air of the last seconds, worked out from every metering point. */
const props=defineProps<{site:Station;targets:{org:Enterprise;offset:number;site:Station}[];focus:number;name:string;live:boolean;clock:number;hold:boolean}>()
const emit=defineEmits<{open:[focus:number];settings:[]}>()
const {boardConfig:config,configureProduct}=inject(energyKey)!
const meter=ref(-1),seconds=ref(30),product=ref(0)
watch(()=>[props.site.plan,props.site.streamPlan,props.site.labels.join('|')].join(),()=>{meter.value=-1})
const owners=computed(()=>props.targets.flatMap(t=>t.site.labels.map(()=>t.org)))
const frames=computed<Frame[]>(previous=>{
 const s=props.site,before=previous?.at(-1)
 // A busy reader may answer without a packet. The view stays for display only; it never counts as a new reading.
 if(!s.live&&before?.metering&&before.session===s.streamPlan&&before.metering.labels===s.labels&&before.metering.selected===meter.value&&props.hold)return previous!
 return plantFrames(s,meter.value,seconds.value,owners.value)
})
const last=computed(()=>frames.value.at(-1)),shown=computed(()=>last.value?frames.value:[blankFrame(props.site,meter.value,Math.floor(props.clock))])
const cloud=computed(()=>props.targets.some(t=>t.site.cloudProject)),scope=computed(()=>props.site.labels[meter.value]??'计量点合计')
function settings(){configureProduct.value=product.value;emit('settings')}
</script>
<template>
 <div class="col measured" :data-measured="focus" :style="{'--accent':palette[focus]||'#0b9390'}">
  <div class="filters"><span class="note">{{scope}} · {{site.labels.length}} 个计量点{{cloud?' · 光伏按自用计':''}}<template v-if="last"> · {{stamp(last.at)}}</template></span><div class="r"><button v-for="n in [30,60,90]" :key="n" type="button" class="btn" :data-time="n" :aria-pressed="seconds===n" @click="seconds=n">最近 {{duration(n)}}</button></div></div>
  <EnterpriseResults v-if="targets.length" :key="targets.map(t=>t.org.id).join()+meter" :targets="targets" :frames="frames" :focus="focus" :meter="meter" :live="live"/>
  <ParkMeters v-if="shown.at(-1)?.metering" :sample="shown.at(-1)!.metering!" :focus="focus" :seconds="frames.length" @pick="meter=$event" @open="emit('open',$event)"/>
  <MeterBoards v-if="isMeter(focus)" :id="focus" :key="focus" :name="name" :channel="scope" enabled :frames="shown" :alternate="false" :live="live" @open="emit('open',$event)"/>
  <IndustryBoard v-else :id="focus" :key="'i'+focus" v-model:product-index="product" :frames="shown" :target="config.target??defaultTarget" enabled @settings="settings" @open="emit('open',$event)"/>
 </div>
</template>
<style scoped>.measured{--g:14px;--p:16px;--muted:#566f86;--ink:#102a43;--edge:#dbe5ee;line-height:1.4;font-size:clamp(13px,.92cqw,17px)}</style>
