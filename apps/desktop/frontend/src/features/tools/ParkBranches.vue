<script setup lang="ts">
import {computed} from 'vue'
import {type Frame} from './energyLab'
import {columns,pointLines,display} from './plantPark'
import ParkChart from './ParkChart.vue'
const props=defineProps<{frames:Frame[];metric:number}>()
const series=computed(()=>pointLines(props.frames,props.metric))
const item=computed(()=>columns[props.metric]!)
</script>
<template>
 <div class="branches" data-comparison>
  <div class="legend"><b>{{item.name}} · {{item.unit}}</b>
   <span v-for="line in series" :key="line.name" :style="{color:line.color}">{{line.name}}　{{display(line.values.at(-1))}}</span>
  </div>
  <ParkChart :frames="frames" :lines="series" :unit="item.unit"/>
 </div>
</template>
<style scoped>
.branches{display:flex;flex-direction:column;gap:10px;min-width:0;min-height:155px;height:100%}
.legend{display:flex;gap:4px 14px;flex-wrap:wrap;color:#d0e8ff;font-size:clamp(12px,.85cqw,18px);align-items:center}
</style>
