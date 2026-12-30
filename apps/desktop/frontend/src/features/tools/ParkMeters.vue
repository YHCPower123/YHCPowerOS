<script setup lang="ts">
import {computed,ref} from 'vue'
import {columns,volume,display,pointColors,type MeterFrame} from './plantPark'

const props=defineProps<{sample:MeterFrame;seconds:number;focus:number}>()
const emit=defineEmits<{pick:[index:number];open:[id:number]}>()
const interval=ref(false),expanded=ref(true)
const keys=computed(()=>interval.value?[0,1,10,11,4,5,6,7,8,9]:[0,1,2,3,4,5,6,7,8,9])
const links=[1,2,3,3,4,6,10,10,12,12,3,3]
const lines=computed(()=>{
 const s=props.sample
 const rows=interval.value?s.pointAmounts:s.rows
 return [{i:-1,label:'计量点合计',values:interval.value?s.totals:s.all},...rows.map((values,i)=>({i,label:s.labels[i]!,values}))]
})
</script>
<template>
 <div class="meter-rollup" data-rollup>
  <div class="rail">
   <div class="choices">
    <button v-for="l in lines" type="button" :key="l.i" :data-pick="l.i" :aria-pressed="l.i===sample.selected" @click="emit('pick',l.i)">
     <i :style="{background:l.i<0?'#0c957c':pointColors[l.i%pointColors.length]}"/>{{l.label}}
    </button>
   </div>
   <div class="actions">
    <button type="button" data-instant :aria-pressed="!interval" @click="interval=false">即时读数</button>
    <button type="button" data-amount :aria-pressed="interval" @click="interval=true">区间用量 · {{seconds}} 秒</button>
    <button type="button" :aria-expanded="expanded" @click="expanded=!expanded">{{expanded?'收起分表 ⌃':'展开分表 ⌄'}}</button>
   </div>
  </div>
  <div class="scroll">
   <table aria-label="分项用能与合计">
    <colgroup><col class="name-col"><col v-for="k in keys" :key="k"></colgroup>
    <thead><tr><th>计量范围</th>
     <th v-for="k in keys" :key="k" :class="{hot:links[k]===focus}"><button type="button" @click="emit('open',links[k]!)">{{columns[k]!.name}}<small>{{interval?volume(k):columns[k]!.unit}}</small></button></th>
    </tr></thead>
    <tbody>
     <tr v-for="l in lines" v-show="l.i<0||expanded||sample.selected===l.i" :key="l.i" :class="{total:l.i<0,chosen:l.i===sample.selected}" :data-meter-row="l.i" @click="emit('pick',l.i)">
      <th><button type="button" :title="l.label" :aria-pressed="l.i===sample.selected">{{l.label}}</button></th>
      <td v-for="k in keys" :key="k" :data-quantity="k" :class="{hot:links[k]===focus}">{{display(l.values[k])}}</td>
     </tr>
    </tbody>
   </table>
  </div>
 </div>
</template>
<style scoped>
.meter-rollup{min-width:0;border:1px solid #dbe5ee;border-radius:10px;background:linear-gradient(100deg,#f3f6fa,#ffffff);overflow:hidden;color:#2b465f;font-size:clamp(12px,.86cqw,16px)}
.rail,.choices,.actions{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.rail{justify-content:space-between;padding:6px 10px;border-bottom:1px solid #dbe5ee}
.meter-rollup button{font:inherit;cursor:pointer;border:0;background:none;color:inherit;white-space:nowrap;padding:0}
.rail button{padding:4px 10px;border-radius:5px}
.rail button[aria-pressed=true]{background:#e4edf6;color:#077368;box-shadow:inset 0 0 0 1px #227a81}
.rail button:hover,tbody tr:hover{background:#e4edf6}
.choices i{display:inline-block;width:6px;height:6px;border-radius:50%;margin:0 6px 2px 0}
.scroll{overflow:auto;max-height:280px;scrollbar-width:thin;scrollbar-gutter:stable}
.name-col{width:8.4em}
table{table-layout:fixed;min-width:82em;border-collapse:separate;border-spacing:0;width:100%;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;line-height:1.32}
td{font-family:Consolas,"Courier New",monospace;font-variant-numeric:tabular-nums;letter-spacing:0}
td,th{padding:.28em .42em;border-bottom:1px solid #dbe5ee;font-weight:500}
th:first-child{position:sticky;z-index:1;left:0;background:#ffffff;text-align:left;padding-left:14px}
thead th{font-size:.93em;color:#566f86}
thead th button{width:100%;text-align:right}
tbody th button{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis}
thead th button:hover{color:#102a43}
thead small{display:block;font-size:.94em;color:#48658b}
tbody tr{cursor:pointer}
tbody tr:last-child>*{border-bottom:0}
.total>*{background:#f3f6fa!important;color:#017368;font-weight:700;font-size:1.08em}
.chosen:not(.total)>*{color:#102a43;background:#f3f6fa}
.chosen th{box-shadow:inset 3px 0 #0d64b8}
.hot{background:#e3effb;color:#0d64b8!important}
</style>
