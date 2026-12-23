<script setup lang="ts">
import {computed,ref} from 'vue';
import {stampLocal} from './pointHistory';
import {num,pointKey,seriesColor} from './pointComparison';
import {periodGraph,type PlotMetric} from './multiPeriod';
import type {TimeReport} from './timeCompare';
import ComparisonPlot from './ComparisonPlot.vue';
import TimeTrend from './TimeTrend.vue';

const props=defineProps<{reports:TimeReport[]}>();
const first=computed(()=>props.reports[0]!);
const identity=(r:TimeReport)=>pointKey(r.p.device,r.p.point.id);
const focus=ref(''),metric=ref<PlotMetric>('total');
const baseline=ref(Math.max(0,first.value.cols.findIndex((_,j)=>props.reports.some(r=>r.changes[j]?.delta!=null))));
const chosen=computed(()=>props.reports.find(r=>identity(r)===focus.value));
const graph=computed(()=>periodGraph(props.reports,metric.value,baseline.value));
const metricOptions={total:'本期趋势',delta:'用量差值',ratio:'增减比例'} as const;
const pct=(x:number|null)=>x==null?'—':(x>0?'+':'')+(100*x).toFixed(2)+'%';
const signed=(x:number|null)=>x==null?'—':(x>0?'+':'')+num(x);
const tone=(x:number|null)=>x==null||x===0?'':x>0?'up':'down';
function range(l:TimeReport['lines'][number]){
 if(!l.range)return '无对应日期';
 const a=stampLocal(l.range.start),b=stampLocal(l.range.end);
 return a+' 至 '+(a.slice(0,10)===b.slice(0,10)?b.slice(11):b);
}
</script>
<template>
 <section class="matrix" aria-label="各点位跨期统计">
  <div class="caption"><strong>点位对比</strong><span>{{reports.length}} 个点位 · 选择点位名称查看各期曲线</span>
   <span v-if="reports.some(r=>r.partial)" class="alert">部分覆盖仅比较已记录数据</span>
  </div>
  <div class="scroll">
   <table>
    <thead><tr>
     <th>设备 · 点位</th><th :title="range(first.lines[0]!)">本期</th>
     <template v-for="l in first.lines.slice(1)" :key="l.kind">
      <th :title="range(l)">{{l.name}}</th><th>{{l.kind}}差值</th><th>{{l.kind}}增减</th>
     </template>
    </tr></thead>
    <tbody>
     <tr v-for="(r,i) in reports" :key="identity(r)" :class="{selected:focus===identity(r)}">
      <td>
       <button class="name" type="button" :aria-pressed="focus===identity(r)" @click="focus=focus===identity(r)?'':identity(r)" :style="{'--tone':seriesColor(i)}">
        <b>{{r.p.name}}</b><small>{{r.p.point.name}} · {{r.p.point.code}} · {{r.metric}} / {{r.unit}}</small>
       </button>
      </td>
      <td :title="range(r.lines[0]!)"><b>{{num(r.lines[0]!.total)}}</b>
       <small :class="{alert:r.lines[0]!.quality!=='完整'}">{{r.lines[0]!.quality}}</small></td>
      <template v-for="(l,j) in r.lines.slice(1)" :key="l.name">
       <td :title="range(l)">{{num(l.total)}}<small :class="{alert:l.quality!=='完整'}">{{l.quality}}</small></td>
       <td :class="tone(r.changes[j]!.delta)">{{signed(r.changes[j]!.delta)}}<small>{{r.diffUnit}}</small></td>
       <td :class="tone(r.changes[j]!.ratio)"><b>{{pct(r.changes[j]!.ratio)}}</b><small>{{r.changes[j]!.note}}</small></td>
      </template>
     </tr>
    </tbody>
   </table>
  </div>
  <div class="times">
   <span v-for="(l,i) in first.lines" :key="i" :title="range(l)"><b>{{l.name}}</b> {{range(l)}}</span>
  </div>
  <div class="drill" v-if="chosen">
   <div class="caption"><strong>{{chosen.p.name}} · {{chosen.p.point.name}} · {{chosen.p.point.code}}</strong>
    <button type="button" @click="focus=''">返回全部点位</button></div>
   <TimeTrend :result="chosen"/>
  </div>
  <div v-else class="graph">
   <div class="caption">
    <strong>多点趋势</strong>
    <select v-if="metric!=='total'" v-model.number="baseline" aria-label="趋势比较基准">
     <option v-for="(name,j) in first.cols" :key="j" :value="j">{{name}} · {{first.lines[j+1]!.name}}</option>
    </select>
    <div class="modes">
     <button v-for="(name,m) in metricOptions" :key="m" type="button" :aria-pressed="metric===m" @click="metric=m">{{m==='delta'?'差值':name}}</button>
    </div>
   </div>
   <ComparisonPlot :result="graph" :stats="true" aligned/>
  </div>
  <small class="note">各点分别统计，没有读数的时段留空。对比期为零或负数时，不计算增减比例。<span v-if="first.q.mode==='custom'">自定义同比按去年同一起点取等长时段。</span></small>
 </section>
</template>
<style scoped>
.matrix{display:flex;flex-direction:column;gap:9px;min-width:0;flex:1}
.caption,.times,.modes{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
strong{font-size:15px}.caption span,small,.times{font-size:12px;color:#a7c2d7}
.caption .alert,.alert,.up{color:#ffbe79}.caption .alert,.modes,.drill button{margin-left:auto}.down{color:#66dfc8}
.scroll{overflow:auto;border:1px solid #29455d;border-radius:10px;max-height:clamp(171px,27vh,340px);scrollbar-color:#41627c transparent;scrollbar-width:thin}
table{width:100%;border-spacing:0;text-align:right;white-space:nowrap;background:#0b2034;font-size:13px}
th,td{padding:6px 10px;border-bottom:1px solid #1d3850}td:nth-child(3n){border-left:1px solid #244058}
th{position:sticky;top:0;background:#143550;font-weight:500;color:#d0e5f5;z-index:1}
td:first-child,th:first-child{position:sticky;left:0;text-align:left}td:first-child{background:#0e263d}th:first-child{z-index:2}
tr:hover td,tr.selected td{background-color:#11384b}tbody tr:last-child td{border-bottom:none}
td small{display:block;line-height:1.5}td b{font-weight:600;font-size:14px}
button,select{color:#c7dfef;font:inherit;font-size:13px;background:#102941;border-radius:7px;border:1px solid #2c4b64;padding:5px 10px;cursor:pointer}
button:hover,select:hover,button[aria-pressed=true]{background:#133f49;color:#7cf3dd;border-color:#367f7e}
.name{display:block;padding:0 5px 0 9px;white-space:normal;overflow-wrap:anywhere;min-width:165px;text-align:left;border:0;border-left:3px solid var(--tone);border-radius:0;color:var(--tone);background:transparent}
.name:hover b{text-decoration:underline}.name small{margin-top:1px}
.times{justify-content:space-between;gap:4px 9px}.times b{font-weight:500;color:#e1f1fb;margin-right:3px}
.drill,.graph{margin-top:3px}.graph{border:1px solid #27435d;background:linear-gradient(115deg,#0e2a42,#0a1c31);border-radius:11px;padding:10px 16px}
.graph .caption,.drill .caption{margin-bottom:9px}.modes{gap:4px}.note{line-height:1.5}
@media(max-height:850px){.graph :deep(.plot){height:132px}.matrix{gap:7px}.graph{padding-block:7px}}
</style>
