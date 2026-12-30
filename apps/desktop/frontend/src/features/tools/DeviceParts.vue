<script setup lang="ts">
import {computed} from 'vue'
import {countText,readingText} from './energyDisplay'
import {partReadings,type Part} from './deviceParts'
/** Strings as small tiles, battery clusters as rows; `device` names the cabinet when several are listed together. */
const props=defineProps<{rows:{part:Part;device?:string;id?:string}[]}>()
const emit=defineEmits<{open:[id:string]}>()
const strings=computed(()=>props.rows[0]?.part.kind==='string'),named=computed(()=>props.rows.some(r=>r.device))
// Values nobody reads get no column.
const columns=computed(()=>partReadings.cluster.filter(c=>props.rows.some(r=>r.part.values[c.code]!==undefined)&&!['cell_max','cell_min','temp_max','temp_min','soc'].includes(c.code)))
const any=(code:string)=>props.rows.some(r=>r.part.values[code]!==undefined)
const heat=computed(()=>any('temp_max')||any('temp_min')),cells=computed(()=>any('cell_max')||any('cell_min')),odd=computed(()=>props.rows.some(r=>r.part.note))
const spread=(p:Part)=>p.values.cell_max!=null&&p.values.cell_min!=null?p.values.cell_max-p.values.cell_min:null
</script>
<template>
 <ul v-if="strings" class="strings"><li v-for="r in rows" :key="r.part.no" :class="{odd:r.part.note}" :data-part="r.part.no" :title="r.part.note">
  <span>{{r.part.no}} 号</span><b>{{readingText(r.part.values.current)}} <small>A</small></b><small>{{readingText(r.part.values.voltage)}} V</small></li></ul>
 <div v-else class="scroll"><table><thead><tr><th v-if="named">储能柜</th><th>电池簇</th><th v-if="odd">提醒</th><th v-if="any('soc')">剩余电量</th><th v-if="heat" class="n">温度 低 / 高（℃）</th>
   <th v-if="any('cell_max')&&any('cell_min')" class="n">压差（mV）</th><th v-if="cells" class="n">单体电压 低 / 高（mV）</th><th v-for="c in columns" :key="c.code" class="n">{{c.name}}（{{c.unit}}）</th></tr></thead>
  <tbody><tr v-for="(r,i) in rows" :key="i" :class="{odd:r.part.note}" :data-part="r.part.no"><td v-if="named"><button v-if="r.id" type="button" data-web-allow @click="emit('open',r.id)">{{r.device}}</button></td><td>{{r.part.no}} 号</td><td v-if="odd" class="note">{{r.part.note}}</td>
   <td v-if="any('soc')"><span class="soc"><i aria-hidden="true"><i :style="{width:Math.min(100,Math.max(0,r.part.values.soc??0))+'%'}"/></i>{{readingText(r.part.values.soc)}} %</span></td>
   <td v-if="heat" class="n">{{readingText(r.part.values.temp_min)}} / {{readingText(r.part.values.temp_max)}}</td>
   <td v-if="any('cell_max')&&any('cell_min')" class="n">{{countText(spread(r.part))}}</td><td v-if="cells" class="n">{{countText(r.part.values.cell_min)}} / {{countText(r.part.values.cell_max)}}</td>
   <td v-for="c in columns" :key="c.code" class="n">{{readingText(r.part.values[c.code])}}</td></tr></tbody></table></div>
</template>
<style scoped>
.strings{list-style:none;margin:.8em 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:.55em}
.strings li{display:grid;gap:.15em;padding:.5em .7em;border-radius:6px;background:#f3f6fa;border:1px solid transparent;font-variant-numeric:tabular-nums}
.strings span,small{color:#566f86;font-size:.88em;font-weight:400}.strings b{font-size:1.1em;font-weight:600}.strings .odd{background:#fff6e5;border-color:#fab219}
.scroll{overflow-x:auto;margin-top:.5em}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.65em .8em;border-bottom:1px solid #dbe5ee;white-space:nowrap;font-weight:400}th{color:#566f86;font-size:.93em}tr:last-child td{border-bottom:0}
.n{text-align:right;font-variant-numeric:tabular-nums}tbody .odd{background:#fff6e5}.note{color:#755500}
.soc{display:flex;align-items:center;gap:.7em}.soc>i{width:clamp(50px,6cqw,110px);height:8px;border-radius:4px;background:#e4edf6;overflow:hidden}.soc>i>i{display:block;height:100%;background:#3ea6e8;border-radius:4px}
button{background:none;border:0;padding:0;color:inherit;font:inherit;font-weight:600;cursor:pointer;text-decoration:underline;text-underline-offset:4px;text-decoration-color:#b9cadb}
</style>
