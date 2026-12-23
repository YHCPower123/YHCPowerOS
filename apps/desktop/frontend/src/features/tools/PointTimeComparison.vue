<script setup lang="ts">
import {countText} from './energyDisplay'
import {computed,onMounted,ref,shallowRef,watch} from 'vue';
import {invoke} from '@tauri-apps/api/core';
import {proposalPort} from '../proposals/proposalModels';
import {stampLocal,type HistoryPlan,type Selection} from './pointHistory';
import {num,seriesColor,type ComparedPage} from './pointComparison';
import {analyseTime,cycleNames,periodSet,rollingPair,timeBook,windowRequest,type QuerySpec,type TimeReport} from './timeCompare';
import TimeTrend from './TimeTrend.vue';
import PeriodMatrix from './PeriodMatrix.vue';
import {collectPeriods,multiBook} from './multiPeriod';

const props=defineProps<{plans:HistoryPlan[];seed:Selection;batch?:Selection[];revision?:number;active?:boolean}>();
const emit=defineEmits<{revision:[value:number]}>();
const reports=shallowRef<TimeReport[]>([]);
const saving=defineModel<boolean>('saving',{required:true});
const version=ref(props.revision??props.seed.plan),device=ref(props.seed.device),point=ref(props.seed.point.id);
const plan=computed(()=>props.plans.find(v=>v.id===version.value));
const meter=computed(()=>plan.value?.devices.find(d=>d.id===device.value));
const tag=computed(()=>meter.value?.points.find(p=>p.id===point.value));
const data=shallowRef<TimeReport>(),error=ref(''),feedback=ref(''),busy=ref(false);
const ready=computed(()=>!busy.value&&(props.batch?reports.value.some(r=>r.lines.some(l=>l.series?.windows)):!!data.value?.lines.some(l=>l.series?.windows)));
const width=computed(()=>props.batch?.length?Math.max(...props.batch.map(x=>x.point.archiveSeconds)):tag.value?.archiveSeconds??1);
const query=ref<QuerySpec>(rollingPair(props.seed.end,props.seed.point.archiveSeconds));
const table=ref<HTMLElement>();
const modes=['day','month','year','custom'] as const;
const signed=(n:number|null)=>n==null?'—':(n>0?'+':'')+num(n);
const pct=(n:number|null)=>n==null?'—':(n>0?'+':'')+(n*100).toFixed(2)+'%';
const tone=(n:number|null)=>n==null||!n?'neutral':n>0?'plus':'minus';
const spanLabel=(v:{start:number;end:number})=>{
 const a=stampLocal(v.start),b=stampLocal(v.end);
 return a+' → '+(a.slice(0,10)===b.slice(0,10)?b.slice(11):b);
};
let seq=0;
function clear(){++seq;error.value='';feedback.value='';data.value=undefined;reports.value=[];busy.value=false}
function endTime(){
 const upper=props.plans[props.plans.findIndex(p=>p.id===version.value)-1];
 return upper?.created??Math.floor(Date.now()/1000);
}
async function load(){
 if(saving.value)return;
 clear();
 if(props.batch){
  if(!props.active)return;
  if(!props.batch.length){error.value='从左侧勾选设备点位，可跨设备同时对比。';return}
  const id=seq,now=Math.floor(Date.now()/1000);
  if(props.batch.length>64){error.value='一次最多查询 64 个点位。';return}
  if(props.batch.some(s=>s.plan!==version.value)){error.value='请重新选择点位。';return}
  try{periodSet(query.value,now,width.value)}catch(e){error.value=(e as Error).message;return}
  busy.value=true;
  try{
   const rows=await collectPeriods(props.batch,query.value,now,arg=>invoke<ComparedPage[]>('energy_collector_control',{op:'point_history',arg}));
   if(seq===id)reports.value=rows;
  }catch{if(seq===id)error.value='所选时段没有读取完整，请重试。'}
  finally{if(seq===id)busy.value=false}
  return;
 }
 const d=meter.value,p=tag.value;
 if(!d||!p){error.value='请选择设备和点位。';return}
 const q={...query.value},token=seq;
 let periods:ReturnType<typeof periodSet>;
 try{periods=periodSet(q,Math.floor(Date.now()/1000),p.archiveSeconds)}
 catch(e){error.value=(e as Error).message;return}
 const selection={plan:version.value,device:d.id,name:d.name,protocol:d.protocol,point:p,start:periods[0].start,end:periods[0].end};
 busy.value=true;
 try{
  const cache=new Map<string,Promise<ComparedPage>>();
  const replies=await Promise.all(periods.map(r=>{
   if(!r)return null;
   const id=r.start+'-'+r.end;
   if(!cache.has(id)){
    const arg=windowRequest(selection,r);
    cache.set(id,invoke<ComparedPage[]>('energy_collector_control',{op:'point_history',arg}).then(rows=>{
     if(rows.length!==1||!rows[0])throw Error('point scope');
     return rows[0];
    }));
   }
   return cache.get(id)!;
  }));
  if(token===seq){data.value=analyseTime(selection,q,periods,replies);if(table.value)table.value.scrollTop=0}
 }catch{if(token===seq)error.value='所选时段没有读取完整，请重试。'}
 finally{if(token===seq)busy.value=false}
}
function recent(duration=900){
 if(!tag.value&&!props.batch)return;
 query.value=rollingPair(endTime(),width.value,duration);void load();
}
function chooseMode(mode:QuerySpec['mode']){
 if(mode==='custom'){recent();return}
 const date=stampLocal(endTime()-1);
 query.value={mode,value:date.slice(0,mode==='year'?4:mode==='month'?7:10),until:'',base:''};void load();
}
function chooseVersion(){
 if(props.batch){clear();emit('revision',version.value);return}
 if(!meter.value)device.value=plan.value?.devices[0]?.id??'';
 if(!tag.value)point.value=meter.value?.points[0]?.id??'';
 if(!tag.value){clear();return}
 chooseMode(query.value.mode);
}
function chooseDevice(){
 point.value=meter.value?.points[0]?.id??'';void load();
}
async function save(){
 const result=props.batch?reports.value[0]:data.value;
 if(!ready.value||!result||saving.value)return;
 saving.value=true;feedback.value='正在生成跨期分析表…';
 try{
  const file=props.batch?await multiBook(reports.value):await timeBook(result);
  const code=stampLocal(result.current.end).replace(/[-: ]/g,'');
  const path=await proposalPort.saveExport((props.batch?'多点跨期-':'单点跨期-')+cycleNames[result.q.mode]+'-V'+result.p.plan+'-'+code+'.xlsx',file);
  feedback.value=path?'已保存到 '+path:'已取消保存';
 }catch{feedback.value='文件未保存，请检查写入位置、文件占用与可用空间。'}
 finally{saving.value=false}
}
defineExpose({ready,save});
function resetScope(){
 version.value=props.revision??props.seed.plan;
 if(query.value.mode!=='custom')chooseMode(query.value.mode);
 else recent(Math.max(900,width.value*4));
}
watch(()=>[props.batch,props.revision,props.active] as const,(next,old)=>{
 if(!props.batch)return;
 if(!props.active){if(next[0]!==old[0]||next[1]!==old[1])clear();return}
 if(next[1]!==old[1]||version.value!==props.revision)resetScope();
 else if(next[0]!==old[0]||!reports.value.length)void load();
});
onMounted(()=>props.batch?resetScope():void load());
</script>
<template>
 <section class="time-compare" :class="{batch}" :aria-label="batch?'多点跨期对比':'单点跨期对比'">
  <fieldset :disabled="saving">
   <div class="picks">
    <label>历史设置<select v-model.number="version" @change="chooseVersion" :aria-label="batch?'多点跨期设置':'跨期设置'">
     <option v-for="v in plans" :key="v.id" :value="v.id">{{v.id===plans[0]?.id?'最新 ':''}}V{{v.id}} · {{stampLocal(v.created).slice(5,16)}}</option>
    </select></label>
    <label v-if="!batch">设备<select v-model="device" @change="chooseDevice" aria-label="跨期设备">
     <option v-for="d in plan?.devices" :key="d.id" :value="d.id">{{d.name}} · {{d.protocol}}</option>
    </select></label>
    <label v-if="!batch">采集点位<select v-model="point" @change="load" aria-label="跨期点位">
     <option v-for="p in meter?.points" :key="p.id" :value="p.id">{{p.name}} · {{p.code}}（{{p.unit}}）</option>
    </select></label>
    <div v-if="batch" class="batch-label">已选 {{batch.length}} 个点位 · 各点独立统计</div>
    <div class="modes">
     <button type="button" v-for="m in modes" :key="m" :aria-pressed="query.mode===m" @click="chooseMode(m)">{{m==='custom'?'自定义':'按'+cycleNames[m]}}</button>
    </div>
   </div>
   <div class="ranges" v-if="query.mode==='custom'">
    <label>本期开始<input type="datetime-local" step="1" v-model="query.value" @input="clear" aria-label="本期开始"></label>
    <label>本期截止<input type="datetime-local" step="1" v-model="query.until" @input="clear" aria-label="本期截止"></label>
    <label>对比起点 <span>留空取前一等长时段</span><input type="datetime-local" step="1" v-model="query.base" @input="clear" aria-label="指定对比起点"></label>
    <button type="button" class="run" @click="load" :disabled="busy">查询</button>
    <button type="button" @click="recent()">近 15 分钟</button>
    <button type="button" @click="recent(3600)">近 1 小时</button>
   </div>
   <div class="ranges natural" v-else>
    <label v-if="query.mode==='day'">选择日期<input type="date" aria-label="跨期日期" v-model="query.value" @input="clear"></label>
    <label v-else-if="query.mode==='month'">选择月份<input type="month" aria-label="跨期月份" v-model="query.value" @input="clear"></label>
    <label v-else>选择年份<input type="number" aria-label="跨期年份" min="1971" max="9998" :value="query.value" @input="query.value=($event.target as HTMLInputElement).value;clear()"></label>
    <button type="button" class="run" @click="load" :disabled="busy">查询</button>
    <span>{{query.mode==='day'?'分小时对比去年同日与前一日':query.mode==='month'?'按日期对比去年同月与上月，保留各月实际天数':'按月对比上年，年同比和年环比基期相同'}}　·　当前周期按截至时间对齐</span>
   </div>
  </fieldset>
  <p v-if="feedback" role="status" class="feedback">{{feedback}}</p>
  <PeriodMatrix v-if="batch&&reports.length" :reports="reports"/>
  <div class="empty" v-else-if="!data" role="status">{{error||(busy?'正在读取本机采集记录…':'时间已修改，点击查询更新对比。')}}</div>
  <template v-else>
   <div class="cards">
    <div v-for="(l,i) in data.lines" :key="l.name" class="card" :style="{'--accent':seriesColor(i)}">
     <div class="meta"><b>{{l.name}} · {{data.metric}}</b><small :class="{warn:l.quality!=='完整'}">{{l.quality}}<span v-if="l.covered"> · {{countText(l.covered)}} 秒</span></small></div>
     <div class="amount"><strong>{{num(l.total)}}</strong> {{data.unit}}
      <div class="change" v-if="i&&data.changes[i-1]">
       {{l.kind}} <span :class="tone(data.changes[i-1]!.delta)">{{signed(data.changes[i-1]!.delta)}} {{data.diffUnit}}</span>
       <b :class="tone(data.changes[i-1]!.ratio)">{{pct(data.changes[i-1]!.ratio)}}</b>
      </div>
      <span v-else class="meter">{{data.p.name}} · {{data.p.point.name}}</span>
     </div>
     <div class="meta"><small>{{l.range?spanLabel(l.range):'历法无对应日'}}</small><small v-if="i&&data.changes[i-1]?.note" class="warn">{{data.changes[i-1]?.note}}</small></div>
    </div>
   </div>
   <TimeTrend :result="data"/>
   <div class="title"><b>分段对比</b><small>{{data.metric}} / {{data.unit}}　·　差值按本期减对比期计算</small><span class="warn" v-if="data.partial">部分覆盖，仅比较已记录数据</span></div>
   <div ref="table" class="grid">
    <table>
     <thead><tr><th>{{data.sliceName}}</th><th>本期{{data.metric}}</th>
      <template v-for="l in data.lines.slice(1)" :key="l.name"><th>{{l.name}}</th><th>{{l.kind}}差值{{data.unit==='%'?'（百分点）':''}}</th><th>{{l.kind}}增减</th></template>
      <th>本期覆盖</th></tr></thead>
     <tbody><tr v-for="(row,i) in data.rows" :key="i">
      <td>{{row.label}}</td><td class="active">{{num(row.values[0])}}</td>
      <template v-for="(c,j) in row.changes" :key="j">
       <td :title="row.cells[j+1]?.status??'无对应时段'">{{num(row.values[j+1])}}</td>
       <td :class="tone(c.delta)">{{signed(c.delta)}}</td>
       <td :class="tone(c.ratio)" :title="c.note">{{pct(c.ratio)}}</td>
      </template>
      <td :class="{warn:row.cells[0]?.status!=='完整'}">{{row.cells[0]?.status??'无对应时段'}}</td>
     </tr></tbody>
    </table>
   </div>
   <small class="note"><span v-if="data.q.mode==='custom'&&data.current.end-data.current.start<data.p.point.archiveSeconds*2">所选时间较短，建议扩大查询范围。</span><span v-if="data.unassigned">部分用量仅计入总量。</span><span v-if="data.q.mode==='custom'">横轴显示本期时间。</span></small>
  </template>
 </section>
</template>
<style scoped>
.time-compare{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:15px 24px 12px;color:#e3f2fb}
fieldset{border:0;min-width:0;margin:0;padding:0;display:grid;gap:10px}
.picks,.ranges,.meta,.modes,.amount,.change,.title{display:flex;align-items:center;gap:10px}
.picks,.ranges{align-items:flex-end;flex-wrap:wrap}
label{min-width:0;display:block;flex:1 1 212px;font-size:13px;color:#c0d7e9}
label span,small,.natural span,.meter{font-size:12px;color:#9fbdd2}
input,select,button{font:inherit;color:#e7f5fb;background:#10283f;border:1px solid #31516a;border-radius:7px;line-height:1.25;box-sizing:border-box;height:34px;padding:5px 10px}
input,select{margin-top:4px;display:block;width:100%;min-width:0;font-size:14px}
button,select{cursor:pointer}button{font-size:13px;white-space:nowrap}
button:hover:not(:disabled),select:hover{border-color:#61d7c9}button:disabled{opacity:.5}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid #71efd9}
.modes{background:#0b2135;border-radius:7px;gap:4px}.modes button{background:transparent;border-color:transparent;color:#bacfe0;padding-inline:15px}
.modes button[aria-pressed=true]{border-color:#377778;color:#77f4de;background:#113e4c}
.run{background:#58dcc9;border-color:#6edfc8;color:#062433;font-weight:600;padding-inline:25px}
.natural label{flex:0 1 230px}.natural span{line-height:34px;padding-left:8px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(330px,100%),1fr));gap:12px}
.card{background:linear-gradient(110deg,#102d44,#0c2034);border:1px solid #253e55;border-left:3px solid var(--accent);border-radius:10px;padding:10px 14px;min-width:0}
.meta{justify-content:space-between;flex-wrap:wrap;gap:5px}.meta b{font-weight:500;color:var(--accent)}
.amount{margin:5px 0;gap:5px;flex-wrap:wrap;font-size:13px;color:#aecade}
strong{font-size:clamp(18px,1.55vw,26px);color:#edf8ff;line-height:1.23;font-weight:600}
.change,.meter{margin-left:auto}.change{flex-wrap:wrap;gap:7px}.change b{border-radius:5px;background:#051726a1;padding:3px 7px;font-size:14px}
.empty{padding:65px 10px;text-align:center;color:#bfd9ea}.feedback{color:#80efdb;overflow-wrap:anywhere;margin:0}
.title{gap:12px;flex-wrap:wrap}.title b{font-size:15px}.title span{margin-left:auto;font-size:12px}
.grid{flex:1 0 140px;overflow:auto;border:1px solid #284761;border-radius:9px;margin-top:-4px}
table{width:100%;font-size:13px;border-spacing:0;white-space:nowrap;background:#0a1e32}
td,th{text-align:right;padding:7px 16px;border-bottom:1px solid #1b364e}
td:first-child,th:first-child{text-align:left}th{position:sticky;top:0;color:#c1d9ef;background:#17344d;font-weight:500}
tr:hover{background:#12314a}
.plus{color:#ffbb7b}.minus,.active{color:#5de7ce}.neutral{color:#adc6da}.warn{color:#f3be7a}
.note{line-height:1.5}
@media(max-width:1120px){.time-compare{padding:10px 14px}.cards{grid-template-columns:repeat(auto-fit,minmax(255px,1fr))}.card{padding:9px}.amount{flex-wrap:wrap}.change,.meter{margin:0;flex-basis:100%}.grid{flex-basis:200px}}
@media(max-height:820px){.time-compare{gap:9px;padding-block:9px}.card{padding-block:8px}.grid{flex-basis:165px}}
.batch{padding-inline:18px;min-width:0;gap:10px}.batch .picks label{max-width:235px}
.batch-label{align-self:flex-end;line-height:34px;font-size:13px;color:#a1c4d7}.batch .modes{margin-left:auto}
.batch .ranges label{flex-basis:210px}.batch .ranges.natural label{flex:0 1 230px}
@media(max-width:795px){.batch{overflow:visible}.batch .modes{margin-left:0}.batch .ranges label{flex-basis:225px}}
</style>
