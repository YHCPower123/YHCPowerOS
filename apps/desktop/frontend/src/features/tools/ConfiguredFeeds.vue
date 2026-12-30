<script setup lang="ts">
import {readingText} from './energyDisplay'
import {resolveReading,readingNames,summarize} from './readingTypes';
import {computed,inject,ref} from 'vue';
import {energyKey,devices,stamp} from './energyLab';
import {durationLabel} from './rollup';
import {feedStatus,readTrace,pointRows,type Packet} from './mappedFeeds';

const props=defineProps<{kind:number}>();
defineEmits<{configure:[]}>();
const {pointFeed,background,clock}=inject(energyKey)!;
const open=ref(false);
const number=(v:number|null|undefined)=>readingText(v);
const clockText=(t:number)=>new Date(t*1000).toLocaleTimeString('zh-CN',{hour12:false});
function trace(series:Packet[],i:number,seconds:number){
 const run=readTrace(series,i,seconds).at(-1)??[];
 if(run.length<2||series.at(-1)?.values[i]==null)return '';
 const lo=Math.min(...run),hi=Math.max(...run);
 return run.map((v,k)=>[1+98*k/(run.length-1),hi===lo?15:27-24*(v-lo)/(hi-lo)].join(',')).join(' ');
}
const rows=computed(()=>pointFeed.value.devices.filter(d=>props.kind<0||
  (d.kind===props.kind&&d.kind<9)).map(d=>{
 const series=pointFeed.value.series[d.id]??[],last=series.at(-1);
 const points=d.points.map((p,i)=>{
   const rows=pointRows(series,i),bin=pointFeed.value.windows?.[p.id]?.[0];
   const packet=rows.at(-1)??(bin?{at:bin.at,values:d.points.map((_,j)=>j===i?bin.value:null),code:bin.value!=null?'ok':bin.code}:undefined);
   const status=pointFeed.value.fault?'写入异常':feedStatus(packet,clock.value,p.sampleSeconds,!!background.value?.desired);
   return {...p,status,at:packet?.at,mode:resolveReading(d,p),sample:open.value?summarize(rows,i,p.sampleSeconds,resolveReading(d,p),p.unit):null,
    value:packet?.values[i],line:trace(rows,i,p.sampleSeconds),mapping:'key' in p?p.key:'IR '+p.address};
 });
 const status=points.find(p=>p.status!=='实时')?.status??(points.length?'实时':'点位停用');
 const good=status==='实时';
 const success=[...series].reverse().find(r=>r.values.some(v=>v!=null));
 return {d,last,status,success,good,points};
}));
const live=computed(()=>rows.value.reduce((n,r)=>n+r.points.filter(p=>p.status==='实时'&&p.value!=null).length,0));
const total=computed(()=>rows.value.reduce((n,r)=>n+r.points.length,0));
</script>

<template>
 <section v-if="rows.length||pointFeed.fault" class="connections" data-configured aria-label="已接入设备实时读数">
  <div class="feedhead">
   <b>接入点位</b><span class="signal-count">{{live}} / {{total}} 实时</span>
   <span>{{pointFeed.fault?(pointFeed.fault==='config'?'设置没有生效，请重新启动采集':'保存异常，以下为之前的读数'): '独立计量'}}</span>
   <button type="button" @click="$emit('configure')">管理设备</button>
   <button v-if="rows.length" type="button" :aria-expanded="open" @click="open=!open">{{open?'收起明细':'点位明细'}} {{open?'⌃':'⌄'}}</button>
  </div>
  <div class="instruments" v-if="rows.length">
   <article v-for="{d,status,last,points,success,good} in rows" :key="d.id" :data-feed="d.protocol">
    <div class="identity"><b>{{d.name}}</b><span>{{d.protocol}}</span>
     <span :class="good?'good':'dim'">{{status}}</span><time>{{last?clockText(last.at):'--:--:--'}}</time>
    </div>
    <div class="channels" :class="{details:open}">
     <div v-for="p in (open?points:points.slice(0,2))" :key="p.id" class="channel">
      <div class="value"><span>{{p.name}}</span><div><em :class="{muted:p.status!=='实时'}">{{number(p.value)}}</em> {{p.unit}}</div></div>
      <svg v-if="p.line" viewBox="0 0 100 30" preserveAspectRatio="none" aria-label="最近连续采样趋势">
       <path d="M0 28H100" stroke="#dbe5ee"/><polyline :points="p.line" fill="none" stroke="currentColor" vector-effect="non-scaling-stroke" stroke-width="1.7"/>
      </svg>
      <span class="rule">{{p.at?clockText(p.at):'—'}} · {{p.status}} · 采集 {{p.sampleSeconds}} 秒 / 保存 {{durationLabel(p.archiveSeconds)}}</span>
      <span v-if="open" class="rule">{{readingNames[p.mode]}} · <template v-if="p.sample">近 {{p.sample.covered}} 秒{{p.mode==='gauge'?'加权均值':'用量'}} {{number(p.sample.value)}} {{p.sample.unit}} {{p.sample.breaks?'· 已排除断点':''}}</template><template v-else>等待连续读数</template></span>
      <span v-if="open" class="rule">{{p.code}} · {{p.mapping}} × {{p.scale}} {{p.offset<0?'−':'+'}} {{Math.abs(p.offset)}} {{p.value==null?'· 缺测':''}}</span>
     </div>
    </div>
    <span v-if="points.length>2&&!open">另有 {{points.length-2}} 个点位</span>
    <div v-if="open" class="detail">{{devices[d.kind]?.[0]??'其他设备'}} · 每 {{d.sampleSeconds}} 秒采集 · {{success?.written?'更新于 '+stamp(success.written):'暂无读数'}}
     <div v-if="status==='设置不符'||status==='点位缺测'">请核对设备类别和点位设置。</div>
    </div>
   </article>
  </div>
 </section>
</template>

<style scoped>
.connections{min-width:0;background:#ffffff;border:1px solid #dbe5ee;border-radius:10px;color:#566f86;font:12px/1.4 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
.feedhead,.identity,.channel{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.feedhead{padding:7px 13px}.feedhead b,.identity b{font-size:14px;color:#102a43;overflow-wrap:anywhere}
.feedhead span:nth-of-type(2){margin-right:auto}
.feedhead button{font:inherit;border-radius:5px;cursor:pointer;padding:4px 10px;border:1px solid #b9cadb;color:#47658b;background:#f3f6fa}
.feedhead button:hover{color:#102a43;background:#e4edf6}.signal-count,.good{color:#0b745d}
.instruments{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(355px,100%),1fr));gap:1px;max-height:clamp(183px,32vh,420px);overflow:auto;background:#e4edf6;border-radius:0 0 10px 10px;border-top:1px solid #dbe5ee}
.instruments article{padding:10px 14px;background:linear-gradient(115deg,#f3f6fa,#ffffff);min-width:0}
.identity span:first-of-type{margin-right:auto;color:#3d6597}.identity time{color:#2b465f}.dim{color:#7c5101}
.channels{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(168px,100%),1fr));gap:10px;margin-top:7px}
.channels.details{grid-template-columns:repeat(auto-fit,minmax(min(245px,100%),1fr))}
.channel{gap:4px;min-width:0;color:#007462}.channel:nth-child(even){color:#1762b6}
.value{min-width:0;color:#566f86;overflow-wrap:anywhere}.value em{font:600 20px/1.25 "Segoe UI",sans-serif;color:#102a43}.value .muted{color:#566f86}
.channel svg{width:55px;height:28px;flex:1;max-width:135px;margin-left:auto}.rule,.detail{width:100%;color:#566f86;overflow-wrap:anywhere}.detail{margin-top:8px;border-top:1px solid #b9cadb;padding-top:7px}
</style>
