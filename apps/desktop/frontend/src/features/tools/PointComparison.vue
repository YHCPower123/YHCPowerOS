<script setup lang="ts">
import {countText} from './energyDisplay'
import {computed,onMounted,ref,shallowRef,watch} from 'vue';
import {invoke} from '@tauri-apps/api/core';
import {proposalPort} from '../proposals/proposalModels';
import {stampLocal,type HistoryPlan,type Selection} from './pointHistory';
import {pointKey as key,calendar,comparison,comparisonWorkbook,clock,grains,num,seriesColor,trendNote,
 type Grain,type ComparedPage,type Comparison} from './pointComparison';
import ComparisonPlot from './ComparisonPlot.vue';
import PointTimeComparison from './PointTimeComparison.vue';

const props=defineProps<{plans:HistoryPlan[];seed:Selection;temporal?:boolean;group?:boolean}>();
const saving=defineModel<boolean>('saving',{required:true});
const rev=ref(props.seed.plan);
const cross=ref<InstanceType<typeof PointTimeComparison>>();
const current=computed(()=>props.plans.find(v=>v.id===rev.value));
const choices=ref(props.group&&props.seed.protocol==='工厂用能'?(current.value?.devices??[]).flatMap(d=>
 d.points.filter(p=>p.code===props.seed.point.code&&p.unit===props.seed.point.unit).map(p=>key(d.id,p.id))):
 [key(props.seed.device,props.seed.point.id)]),filter=ref('');
const groups=computed(()=>{
 const text=filter.value.trim().toLocaleLowerCase();
 return (current.value?.devices??[]).map(d=>({...d,points:d.points.filter(p=>
   [d.name,d.protocol,p.name,p.code,p.unit].join(' ').toLocaleLowerCase().includes(text))})).filter(d=>d.points.length);
});
const lookup=computed(()=>new Map((current.value?.devices??[]).flatMap(d=>
 d.points.map(point=>[key(d.id,point.id),{device:d.id,name:d.name,protocol:d.protocol,point}] as const))));
const selected=computed(()=>choices.value.flatMap(id=>{
 const hit=lookup.value.get(id);
 return hit?[hit]:[];
}));
const batch=computed(()=>selected.value.map(x=>({...x,start:0,end:0,plan:rev.value})));
const from=ref(clock(props.seed.start)),to=ref(clock(props.seed.end));
const grain=ref<Grain>('hour'),stats=ref(false),busy=ref(false),error=ref(''),receipt=ref('');
const data=shallowRef<Comparison>(),table=ref<HTMLElement>(),page=ref(1),size=24;
const pages=computed(()=>Math.max(1,Math.ceil(((data.value?.cuts.length??1)-1)/size)));
const pageRows=computed(()=>{
 const r=data.value;
 if(!r)return [];
 const end=r.cuts.length-1-(page.value-1)*size;
 return Array.from({length:Math.max(0,Math.min(end,size))},(_,j)=>end-1-j);
});
function pageTo(i:number){page.value=i;if(table.value)table.value.scrollTop=0}
const sparse=computed(()=>data.value?.series.some(s=>s.windows>s.trend.length));
const ready=computed(()=>!busy.value&&!!data.value?.series.some(s=>s.windows));
let request=0;
function clear(){
 ++request;data.value=undefined;receipt.value='';error.value='';busy.value=false;pageTo(1);
}
function validate(){
 const start=from.value?new Date(from.value).getTime()/1000:NaN;
 const end=to.value?new Date(to.value).getTime()/1000:NaN;
 const cuts=calendar(start,end,grain.value);
 if((cuts.length-1)*choices.value.length>100000)throw Error('点位和时段合计超过 10 万行，请选择更大的周期或缩短时间段。');
 return {start,end,cuts};
}
async function load(){
 if(saving.value)return;
 clear();
 if(props.temporal||!choices.value.length)return;
 if(choices.value.length>64||choices.value.length!==selected.value.length){error.value='请选择 1 至 64 个点位。';return}
 let period:ReturnType<typeof validate>;
 try{period=validate()}catch(e){error.value=(e as Error).message;return}
 const {start,end,cuts}=period,mode=grain.value,plan=rev.value,id=request;
 const selection=selected.value.map(s=>({...s,plan,start,end}));
 const picks=selection.map(s=>({device:s.device,point:s.point.id}));
 busy.value=true;
 try{
  const pages=await invoke<ComparedPage[]>('energy_collector_control',{op:'point_history',arg:{plan,start,end,cuts,picks}});
  if(id===request)data.value=comparison(selection,mode,pages);
 }catch{if(id===request)error.value='历史读数没有读取完整，请重新查询。'}
 finally{if(id===request)busy.value=false}
}
function choose(id:string){
 if(saving.value)return;
 const at=choices.value.indexOf(id);
 if(at<0)choices.value.push(id);else choices.value.splice(at,1);
 void load();
}
function quick(scope:number|'day'|'month'|'year'){
 const next=props.plans[props.plans.findIndex(p=>p.id===rev.value)-1];
 const end=next?.created??Math.floor(Date.now()/1000);
 const anchor=new Date((end-1)*1000);
 anchor.setHours(0,0,0,0);
 if(scope==='month')anchor.setDate(1);
 if(scope==='year')anchor.setMonth(0,1);
 from.value=clock(typeof scope==='number'?end-scope:anchor.getTime()/1000);
 to.value=clock(end);
 void load();
}
function switchPlan(){
 const ids=selected.value.map(s=>key(s.device,s.point.id));
 choices.value=ids;
 quick(3600);
}
function periodMode(k:Grain){
 stats.value=true;
 if(grain.value===k&&data.value)return;
 grain.value=k;void load();
}
async function save(){
 const r=data.value;if(!ready.value||!r||saving.value)return;
 saving.value=true;receipt.value='正在生成全部点位的统计与对比…';
 try{
  const file=await comparisonWorkbook(r);
  const tag=stampLocal(r.end).replace(/[-: ]/g,'');
  const path=await proposalPort.saveExport('多点历史-按'+grains[r.grain]+'-V'+r.plan+'-'+tag+'.xlsx',file);
  receipt.value=path?'已保存到 '+path:'已取消保存';
 }catch{receipt.value='文件未保存，请检查可用空间与文件占用后重试。'}
 finally{saving.value=false}
}
const canExport=computed(()=>props.temporal?!!cross.value?.ready:ready.value);
defineExpose({ready:canExport,save:()=>props.temporal?cross.value?.save():save()});
watch(()=>props.temporal,active=>{if(!active&&!data.value&&!busy.value&&choices.value.length)void load()});
onMounted(()=>void load());
</script>
<template>
 <section class="compare" aria-label="跨设备点位对比">
  <aside>
   <div class="choose"><b>设备与点位</b><span>已选 {{choices.length}}</span><button type="button" :disabled="saving||!choices.length" @click="choices=[];clear()">清空</button></div>
   <input type="search" v-model="filter" placeholder="搜索设备、点名或编码" aria-label="筛选对比点位">
   <div class="tree">
    <div class="device" v-for="d in groups" :key="d.id">
     <h4>{{d.name}}<small>{{d.protocol}}</small></h4>
     <label v-for="p in d.points" :key="p.id" :class="{picked:choices.includes(key(d.id,p.id))}" :title="p.name+' · '+p.code+' · 采集 '+p.sampleSeconds+' 秒 / 保存 '+p.archiveSeconds+' 秒'">
      <input type="checkbox" :disabled="saving" :aria-label="d.name+' '+p.name+' '+p.code" :checked="choices.includes(key(d.id,p.id))" @change="choose(key(d.id,p.id))">
      <span>{{p.name}}</span><small>{{p.unit}}</small>
     </label>
    </div>
    <p v-if="!groups.length">没有匹配的设备或点位</p>
   </div>
  </aside>
  <PointTimeComparison v-if="temporal||cross" v-show="temporal" ref="cross" :plans="plans" :seed="seed"
    :batch="batch" :revision="rev" :active="!!temporal" v-model:saving="saving" @revision="rev=$event;switchPlan()"/>
  <div v-show="!temporal" class="analysis">
   <fieldset :disabled="saving">
    <div class="period">
     <label>历史设置<select v-model="rev" aria-label="对比设置" @change="switchPlan">
      <option v-for="(v,i) in plans" :key="v.id" :value="v.id">{{i?'历史':'最新'}} V{{v.id}} · {{stampLocal(v.created).slice(5,16)}}</option>
     </select></label>
     <label>开始时间<input type="datetime-local" step="1" v-model="from" aria-label="对比开始时间" @input="clear"></label>
     <label>结束时间<input type="datetime-local" step="1" v-model="to" aria-label="对比结束时间" @input="clear"></label>
     <button type="button" class="load" :disabled="busy||!choices.length" @click="load">{{busy?'读取中':'查询'}}</button>
    </div>
    <div class="tools">
     <button v-for="(name,k) in grains" :key="k" type="button" :aria-pressed="grain===k" @click="periodMode(k)">按{{name}}</button>
     <div class="quick">
      <button type="button" @click="quick(900)">近 15 分钟</button>
      <button type="button" @click="quick(3600)">近 1 小时</button>
      <button type="button" @click="quick('day')">{{rev===plans[0]?.id?'今天':'当日'}}</button>
      <button type="button" @click="quick('month')">{{rev===plans[0]?.id?'本月':'当月'}}</button>
      <button type="button" @click="quick('year')">{{rev===plans[0]?.id?'今年':'当年'}}</button>
     </div>
    </div>
   </fieldset>
   <div role="status" class="receipt" v-if="receipt">{{receipt}}</div>
   <p v-if="!data" class="empty">{{error||(busy?'正在读取同一时段的历史…':!choices.length?'请勾选要对比的点位，可同时选择不同设备。':'请点击查询，查看所选点位的记录。')}}</p>
   <template v-else>
    <div class="plot-box">
     <div class="title">
      <h3>{{stats?'按'+grains[grain]+'统计':'变化趋势'}}<small>{{data.series.length}} 个点位</small></h3>
      <div class="buttons">
       <button type="button" :aria-pressed="!stats" @click="stats=false">读数趋势</button>
       <button type="button" :aria-pressed="stats" @click="stats=true">周期统计</button>
      </div>
     </div>
     <div class="legend" aria-label="区间汇总">
      <div v-for="(s,i) in data.series" :key="key(s.sel.device,s.sel.point.id)" :style="{'--c':seriesColor(i)}">
       <span :title="s.name+' · '+s.sel.point.code">{{s.name}}</span>
       <strong>{{num(s.total)}} <small>{{s.unit}}</small></strong>
       <small>{{!s.windows?'无记录':s.label+' · 有效 '+countText(s.covered)+' 秒'}}{{s.breaks?' · '+s.breaks+' 个断点':''}}</small>
       <small class="warn" v-if="s.unassignedSeconds">其中未分配 {{num(s.unassigned)}} {{s.unit}} · {{s.unassignedSeconds}} 秒</small>
      </div>
     </div>
     <ComparisonPlot :result="data" :stats="stats"/>
    </div>
    <div class="title">
     <h3>按{{grains[grain]}}对比<small>各点独立统计 · 下行显示有效时长</small></h3>
     <div v-if="pages>1" class="buttons"><button type="button" :disabled="page<=1" @click="pageTo(page-1)">上一页</button>{{page}} / {{pages}}<button type="button" :disabled="page>=pages" @click="pageTo(page+1)">下一页</button></div>
    </div>
    <div class="records" ref="table">
     <table>
      <thead><tr><th>统计周期 ↓</th><th v-for="(s,i) in data.series" :key="key(s.sel.device,s.sel.point.id)" :style="{'--c':seriesColor(i)}"><span>{{s.name}}</span><small>{{s.label}} / {{s.unit}} · {{s.sel.point.code}}</small></th></tr></thead>
      <tbody><tr v-for="j in pageRows" :key="j">
       <td :title="stampLocal(data.cuts[j]!)+' 至 '+stampLocal(data.cuts[j+1]!)">{{data.series[0]!.periods[j]!.name}}<small>查询 {{countText(data.cuts[j+1]!-data.cuts[j]!)}} 秒</small></td>
       <td v-for="s in data.series" :key="key(s.sel.device,s.sel.point.id)">
        <template v-for="q in [s.periods[j]!]" :key="q.from">
         <b>{{num(q.amount)}}</b>
         <small :class="{warn:q.seconds<q.span}">{{q.seconds?countText(q.seconds)+' 秒 · ':''}}{{q.status}}{{q.edge?' · 跨界 '+q.edge:''}}{{q.gaps?' · 断点 '+q.gaps:''}}</small>
        </template>
       </td>
      </tr></tbody>
     </table>
    </div>
    <p v-if="sparse">{{trendNote}}</p>
   </template>
  </div>
 </section>
</template>
<style scoped>
.compare{display:grid;grid-template-columns:250px minmax(0,1fr);min-height:0;flex:1;--border:#294661;--muted:#a5bfd6;--teal:#5ce7cb}
aside,.analysis{display:flex;flex-direction:column;min-height:0;min-width:0}
aside{background:#0a1e32;border-right:1px solid var(--border);padding:17px 13px 0;gap:11px}
.choose,.tools,.buttons,.title,h4,.quick{display:flex;align-items:center;gap:7px}
.choose b{font-size:16px}.choose span{font-size:13px;color:var(--teal);margin-left:auto}
button,input,select{font:inherit;color:#e3f1fd;background:#102940;box-sizing:border-box;border:1px solid #335371;border-radius:7px;line-height:1.4;min-width:0}
input:not([type=checkbox]),select{width:100%;height:36px;padding:6px 8px;font-size:14px;color:#edf7ff}input::placeholder{color:#89a6bf}
button{padding:6px 11px;font-size:13px;color:#bcd6e9;cursor:pointer;white-space:nowrap}
button:disabled{opacity:.5;cursor:not-allowed}button[aria-pressed=true]{color:#71f0d8;border-color:#328379;background:#0e3a42}
button:not(:disabled):hover{border-color:#70d4de;color:white}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #6cd2da;outline-offset:1px}
.choose button{background:transparent;border-color:transparent;padding:3px 5px}
.tree,.records,.legend,.analysis{overflow:auto;scrollbar-width:thin;scrollbar-color:#3a5973 transparent}
.tree{flex:1;padding-bottom:20px}.device{border-top:1px solid #203b54;padding:10px 0 8px}.device:first-child{border-top:0;padding-top:3px}
h4{margin:0 6px 5px;font-size:14px;font-weight:600;justify-content:space-between;overflow-wrap:anywhere}
small{font-size:12px;font-weight:400;color:var(--muted);display:block}.device small{white-space:nowrap}
.device label{cursor:pointer;display:flex;align-items:center;gap:9px;padding:6px 8px;border-radius:6px;color:#cbe1f4;font-size:13px}
.device label:hover{background:#173954}.device .picked{color:#71f3d7;background:#103d47}
.device label span{margin-right:auto;overflow-wrap:anywhere}input[type=checkbox]{margin:0;width:15px;height:15px;flex:none;accent-color:#58e3c2;cursor:pointer}
.analysis{padding:15px 21px;gap:12px}
fieldset{margin:0;min-width:0;padding:0;border:none}
.period{display:grid;grid-template-columns:minmax(172px,1fr) repeat(2,minmax(221px,1.15fr)) 84px;gap:11px;align-items:end}
.period label{color:#b6cde2;display:grid;gap:5px;font-size:13px;min-width:0}
.load{background:#52e2c8;color:#052535;border-color:transparent;height:36px;font-weight:700}
.tools{margin-top:10px;flex-wrap:wrap}.quick{margin-left:auto;flex-wrap:wrap}.quick button{background:transparent;border-color:#294660}
.title{justify-content:space-between;flex-wrap:wrap}h3{margin:0;font-size:16px;font-weight:600}h3 small{display:inline;margin-left:12px}
.buttons{font-size:13px;color:#adcee6}.buttons button{padding:5px 12px}
.plot-box{background:linear-gradient(135deg,#0f2a43,#0a1d30);border:1px solid var(--border);padding:11px 16px 16px;border-radius:12px}
.legend{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(205px,100%),1fr));margin:10px 0 13px;gap:8px;max-height:132px}
.legend>div{border-radius:6px;padding:7px 12px 8px;border-left:3px solid var(--c);background:#071929ad;min-width:0}
.legend span,th span{display:block;color:#dceefa;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.legend strong{display:block;font-size:20px;font-weight:600;color:var(--c);overflow-wrap:anywhere}
.legend strong small{display:inline;color:var(--c);font-size:14px}
.records{border:1px solid var(--border);border-radius:9px;background:#0a1b2e;min-height:125px;flex:1 0 125px}
table{border-spacing:0;text-align:right;width:100%;font-size:13px}td,th{white-space:nowrap;padding:8px 13px;border-bottom:1px solid #223e55}th{background:#163550;font-weight:500;position:sticky;top:0;z-index:1}
th span{color:var(--c)}td{background:#0d2439;font-size:14px}td:first-child,th:first-child{position:sticky;left:0;text-align:left}th:first-child{z-index:2}tr:hover td{background:#143550}
.receipt{color:var(--teal);overflow-wrap:anywhere}.warn{color:#ffca85}p{margin:0;color:var(--muted);font-size:12px}.empty{margin:auto 0;font-size:15px;text-align:center}
@media(max-width:1120px){.period{grid-template-columns:1fr 1fr}.compare{grid-template-columns:213px minmax(0,1fr)}.analysis{padding:12px}.quick{margin-left:0}}
@media(max-width:795px){.compare{display:block;overflow:auto}aside{height:245px;border-bottom:1px solid var(--border)}.tree{display:grid;grid-template-columns:repeat(auto-fit,minmax(205px,1fr));gap:6px}.analysis{overflow:visible}.records{max-height:260px;min-height:175px}.period{grid-template-columns:repeat(auto-fit,minmax(222px,1fr))}}
</style>
