<script setup lang="ts">
import {computed} from 'vue'
import DayChart,{type Line} from './DayChart.vue'
import type {DaySum} from './energyScope'
import type {Kind} from './energyMenu'
/** Today's supply under the load, or the power of what a station has. */
const props=defineProps<{day:DaySum|null;load:boolean;kinds:Kind[];now?:number|undefined;reading:boolean;word:string}>()
const curve=computed(()=>props.day?.curve??[])
const line=(name:string,k:'grid'|'pv'|'battery'|'ev',color:string,raw=false):Line=>({name,color,values:curve.value.map(t=>t[k]==null?null:raw?t[k]:Math.max(0,t[k]!))})
const lines=computed(()=>props.load?[line('电网购电','grid','#7d94a8'),line('储能放电','battery','#2a78d6'),line('光伏发电','pv','#c77f00')]:
 [...(props.kinds.includes('pv')?[line('光伏发电','pv','#c77f00')]:[]),...(props.kinds.includes('bat')?[line('储能（充电为负）','battery','#2a78d6',true)]:[]),...(props.kinds.includes('ev')?[line('充电桩','ev','#d14a7c')]:[])])
const over=computed<Line|undefined>(()=>props.load?{name:'工厂用电',color:'#16263a',values:curve.value.map(t=>t.load)}:undefined)
</script>
<template>
 <template v-if="curve.length>1"><div class="lg"><span v-if="over"><i class="l" :style="{background:over.color}"/>{{over.name}}</span><span v-for="l in [...lines].reverse()" :key="l.name"><i :style="{background:l.color}"/>{{l.name}}</span></div>
  <DayChart :type="over?'stack':'line'" :lines="lines" :over="over" :at="curve.map(t=>t.at+450)" unit="kW" :now="now" :label="word+(load?'负荷和供电':'功率')"/></template>
 <p v-else class="note">{{reading?'正在读取记录…':word+'还没有记录。'}}</p>
</template>
