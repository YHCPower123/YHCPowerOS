<script setup lang="ts">
import {computed} from 'vue'
import ParkChart from './ParkChart.vue'
import type {Frame} from './energyLab'
import type {Series} from './parkMetrics'
import type {Tick} from './operations'
/** Sun, storage, chargers and grid as lines; `only` keeps those a station has. */
const props=defineProps<{curve:Tick[];only?:('pv'|'battery'|'ev'|'grid')[]}>()
const all=[['pv','光伏发电','#c77f00'],['battery','储能放电（充电为负）','#2a78d6'],['ev','充电桩','#d14a7c'],['grid','电网购电','#7d94a8']] as const
const frames=computed(()=>props.curve as unknown as Frame[])
const lines=computed<Series[]>(()=>all.filter(([key])=>!props.only||props.only.includes(key)).map(([key,name,color])=>({name,color,values:props.curve.map(t=>t[key])})))
</script>
<template>
 <div>
  <div class="legend"><span v-for="l in lines" :key="l.name"><i :style="{background:l.color}" aria-hidden="true"/>{{l.name}}</span></div>
  <ParkChart class="chart" :frames="frames" :lines="lines" unit="kW"/>
 </div>
</template>
<style scoped>
.legend{display:flex;flex-wrap:wrap;gap:.3em 1.4em;margin:.5em 0 .7em;font-size:.93em;color:#2b465f}.legend i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:.5em;vertical-align:middle}
.chart{height:clamp(180px,20cqw,340px)}
</style>
