<script setup lang="ts">
import {readingText,countText} from './energyDisplay'
import {unpack,withTotals,type PackedPage} from './historyEnvelope'
import {computed,onMounted,ref,shallowRef} from 'vue';
import {invoke} from '@tauri-apps/api/core';
import {proposalPort} from '../proposals/proposalModels';
import {readingNames} from './readingTypes';
import {historySnapshot,historyWorkbook,stampLocal,describeWindow,recentNote,quality,method,
 type HistoryPage,type HistoryPlan,type Selection,type Snapshot} from './pointHistory';
import HistoryTrend from './HistoryTrend.vue';
import PointComparison from './PointComparison.vue';
import {scopedPlans} from './enterpriseSettings'
import PointTimeComparison from './PointTimeComparison.vue';

const props=defineProps<{requested?:{deviceIds?:string[];plans?:number[];plan?:number|undefined;sitePlan?:number|undefined;meter?:number|undefined}|undefined;deviceId?:string|undefined;pointId?:string|undefined}>();
const emit=defineEmits<{close:[]}>();
const dialog=ref<HTMLDialogElement>(),plans=shallowRef<HistoryPlan[]>([]);
const ends=new Map<number,number>()
const revision=ref(0),deviceId=ref(props.deviceId??''),pointId=ref(props.pointId??'');
const plan=computed(()=>plans.value.find(v=>v.id===revision.value));
const choices=computed(()=>withTotals(plan.value));
const device=computed(()=>choices.value.find(d=>d.id===deviceId.value));
const point=computed(()=>device.value?.points.find(p=>p.id===pointId.value));
const data=shallowRef<Snapshot>(),busy=ref(false),saving=ref(false),error=ref(''),feedback=ref('');
const from=ref(''),to=ref(''),tail=ref(false),page=ref(1),wrap=ref<HTMLElement>();
const tab=ref<'single'|'multi'|'time'|'cross'>('single');
const compare=ref<InstanceType<typeof PointComparison>>(),timeView=ref<InstanceType<typeof PointTimeComparison>>();
const activeCompare=computed(()=>tab.value==='time'?timeView.value:compare.value);
const seed=shallowRef<Selection>();
function openCompare(next:'multi'|'time'|'cross'){
 const d=device.value,p=point.value;
 if(saving.value||!d||!p)return;
 if(!seed.value){
  const start=epoch(from.value),end=epoch(to.value);
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=end){
   error.value='请填写有效的起止时间，结束时间必须晚于开始时间。';return;
  }
  const first=d.id==='@rollup'?plan.value?.devices[0]:d;
  const tag=d.id==='@rollup'?first?.points.find(v=>v.code===p.code):p;
  if(!first||!tag)return;
  seed.value={plan:revision.value,device:first.id,name:first.name,protocol:first.protocol,point:tag,start,end};
 }
 tab.value=next;
}
const limit=25;
const count=computed(()=>data.value?(tail.value?data.value.raw:data.value.rows).length:0);
const lastPage=computed(()=>Math.max(1,Math.ceil(count.value/limit)));
function recent<T>(items:T[]){
 const end=Math.max(0,items.length-(page.value-1)*limit);
 return items.slice(Math.max(0,end-limit),end).reverse();
}
const fmt=(n:number|null|undefined)=>readingText(n);
const local=(n:number)=>stampLocal(n).replace(' ','T');
const epoch=(s:string)=>s?new Date(s).getTime()/1000:NaN;
const call=<T,>(arg:unknown)=>invoke<T>('energy_collector_control',{op:'point_history',arg});
function pageTo(n:number){page.value=n;if(wrap.value)wrap.value.scrollTop=0}
function clear(){
 seed.value=undefined;data.value=undefined;error.value='';feedback.value='';tail.value=false;pageTo(1);
}
function pickDevice(){
 if(!point.value)pointId.value=device.value?.points[0]?.id??'';
 clear();
}
function pickPlan(){
 if(!device.value)deviceId.value=choices.value[0]?.id??'';
 pickDevice();
}
async function load(){
 if(busy.value||saving.value)return;
 clear();
 const start=epoch(from.value),end=epoch(to.value),p=point.value,d=device.value;
 if(!p||!d){error.value='这里没有可查询的点位，请选择已采集的设备。';return}
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=end){
  error.value='请填写有效的起止时间，结束时间必须晚于开始时间。';return;
 }
 const selected:Selection={plan:revision.value,device:d.id,name:d.name,protocol:d.protocol,point:p,start,end};
 busy.value=true;
 try{
  const reply=await call<HistoryPage|PackedPage|{tooMany:true}>({...(selected.plan<0?{compact:true}:{}),plan:selected.plan,device:d.id,point:p.id,start,end});
  if('tooMany' in reply){error.value='超过 50,000 条明细，可切换到多点对比查看统计，或缩短查询时段后分段导出。';return}
  data.value=historySnapshot(selected,unpack(reply));
  tail.value=!data.value.rows.length&&!!data.value.raw.length;
 }catch{error.value='历史读数没有读取完整，请重新打开查询。'}
 finally{busy.value=false}
}
async function range(seconds:number){
 const latest=Math.floor(Date.now()/1000);
  const end=ends.get(revision.value)??latest;
 const day=new Date(end*1000);day.setHours(0,0,0,0);
 from.value=local(seconds?end-seconds:day.getTime()/1000);to.value=local(end);
 await load();
}
async function init(){
 busy.value=true;
 try{
  plans.value=await call<HistoryPlan[]>({catalog:true})??[];
  // Version boundaries come from the full chronology, before narrowing the visible devices.
  const local=plans.value.filter(p=>p.id>0)
  for(let i=1;i<local.length;i++)ends.set(local[i]!.id,local[i-1]!.created)
  const scope=props.requested
  if(scope?.deviceIds)plans.value=scopedPlans(plans.value,scope.deviceIds,scope.plans)
  else if(scope?.plans)plans.value=plans.value.filter(v=>scope.plans!.includes(v.id))
  if(scope?.plan!=null){
   // Keep the same enterprise’s older electricity archive available. Never
   // replace a missing selection with another enterprise or the local plan.
   plans.value=plans.value.filter(v=>v.id===scope.plan||v.id===scope.sitePlan)
   if(!plans.value.some(v=>v.id===scope.plan)){error.value='该项目还没有可查询的点位历史。';return}
  }
  if(!plans.value.length){error.value='还没有点位历史。请在配置管理中保存设备和点位，并启动本机采集。';return}
  const match=plans.value.find(v=>v.id===props.requested?.plan)??plans.value.find(v=>v.devices.some(d=>d.id===props.deviceId&&(!props.pointId||d.points.some(p=>p.id===props.pointId))));
  if(props.deviceId&&!match){error.value='该设备或点位还没有设置，请先保存设置。';return}
  revision.value=(match??plans.value[0]!).id
  if(match&&props.requested?.meter!=null)deviceId.value=match.devices[props.requested.meter]?.id??''
  pickPlan();
 }catch{error.value='无法读取采集设置，请重新打开后重试。';return}
 finally{busy.value=false}
 await range(900);
}
onMounted(()=>{dialog.value?.showModal();void init()});
async function save(){
 const s=data.value;
 if(!s||saving.value||busy.value)return;
 saving.value=true;feedback.value='正在生成 Excel…';
 try{
  const file=await historyWorkbook(s);
  const tag=(at:number)=>stampLocal(at).slice(0,16).replace(/[-:]/g,'').replace(' ','_'),clean=(text:string)=>text.replace(/[\\/:*?"<>|]/g,'').slice(0,30);
  const path=await proposalPort.saveExport(clean(s.selection.name)+'-'+clean(s.selection.point.name)+'-'+tag(s.selection.start)+'至'+tag(s.selection.end)+'.xlsx',file);
  feedback.value=path?'已保存到 '+path:'已取消保存';
 }catch{feedback.value='保存失败，请检查文件占用和可写空间后重试。'}
 finally{saving.value=false}
}
</script>
<template>
<Teleport to="body">
 <dialog ref="dialog" class="ph" aria-label="设备与点位历史查询" data-point-history
   @keydown.esc.stop @cancel="saving&&$event.preventDefault()" @close="emit('close')">
  <header>
   <div><div class="eyebrow">能碳管理　/　{{revision<0?"工厂电表":"本地点位"}}</div><h2>设备与点位历史查询</h2></div>
   <nav aria-label="查询模式">
    <button type="button" :aria-pressed="tab==='single'" :disabled="saving" @click="tab='single'">单点明细</button>
    <button type="button" :aria-pressed="tab==='multi'" :disabled="saving||busy||!point" @click="openCompare('multi')">多点对比</button>
    <button type="button" :aria-pressed="tab==='time'" :disabled="saving||busy||!point" @click="openCompare('time')">单点跨期</button>
    <button type="button" :aria-pressed="tab==='cross'" :disabled="saving||busy||!point" @click="openCompare('cross')">多点跨期</button>
   </nav>
   <button type="button" class="save" :disabled="saving||busy||(tab!=='single'?!activeCompare?.ready:!data||!(data.rows.length||data.raw.length))" @click="tab!=='single'?activeCompare?.save():save()">
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    {{saving?'正在导出':'导出 Excel'}}</button>
   <button type="button" :disabled="saving" @click="dialog?.close()">返回</button>
  </header>
  <PointTimeComparison v-if="seed&&(tab==='time'||timeView)" v-show="tab==='time'" ref="timeView" v-model:saving="saving" :seed="seed" :plans="plans"/>
  <PointComparison :group="deviceId==='@rollup'" v-if="seed&&(tab==='multi'||tab==='cross'||compare)" v-show="tab==='multi'||tab==='cross'" :temporal="tab==='cross'" ref="compare" v-model:saving="saving" :seed="seed" :plans="plans"/>
  <main v-show="tab==='single'">
   <fieldset :disabled="busy||saving">
    <div class="fields">
     <label>设备<select v-model="deviceId" aria-label="查询设备" @change="pickDevice">
      <option v-for="d in choices" :value="d.id" :key="d.id">{{d.name}}{{revision<0?'':' · '+d.protocol}}</option>
     </select></label>
     <label>点位<select v-model="pointId" aria-label="查询点位" @change="clear">
      <option v-for="p in device?.points" :value="p.id" :key="p.id">{{p.name}} · {{p.code}}（{{p.unit}}）</option>
     </select></label>
     <label>开始时间<input type="datetime-local" step="1" aria-label="开始时间" v-model="from" @input="clear"></label>
     <label>结束时间<input type="datetime-local" step="1" aria-label="结束时间" v-model="to" @input="clear"></label>
     <button type="button" class="query" :disabled="!point" @click="load">{{busy?'读取中…':'查询'}}</button>
    </div>
    <div class="opts">
     <select v-if="revision>=0||plans.length>1" v-model="revision" aria-label="历史设置" @change="pickPlan();range(900)">
      <option v-for="(v,i) in plans" :key="v.id" :value="v.id">{{v.id<0?(v.devices[0]?.protocol==='工厂用能'?'分项用能 · ':'工厂电表 · ')+v.devices[0]?.name.split(' · ')[0]:(i?'历史':'最新')+'配置 V'+v.id}} · {{stampLocal(v.created).slice(5)}}</option>
     </select>
     <span v-if="deviceId==='@rollup'">{{point?.mode==='gauge'?'容量加权':'各表合计'}} · 同时段完整读数</span>
     <span v-if="point&&revision<0&&point.sampleSeconds===900">每 15 分钟</span><span v-else-if="point">{{readingNames[point.mode]}}　采集 {{point.sampleSeconds}} 秒　保存 {{point.archiveSeconds}} 秒</span>
     <div class="shortcuts"><span v-if="revision>0&&revision!==plans[0]?.id">该版末段</span>
      <button type="button" @click="range(900)">近 15 分钟</button>
      <button type="button" @click="range(3600)">近 1 小时</button>
      <button type="button" @click="range(86400)">近 24 小时</button>
      <button type="button" @click="range(0)">{{revision<0||revision===plans[0]?.id?'今天':'当日'}}</button>
     </div>
    </div>
   </fieldset>
   <div v-if="feedback" role="status" class="receipt">{{feedback}}</div>
   <div v-if="error" role="alert" class="empty">{{error}}</div>
   <div v-else-if="!data" class="empty">{{busy?'正在读取本机采集记录…':'请选择设备、点位和时间段，再点击查询。'}}</div>
   <template v-else>
    <div v-if="!data.rows.length&&!data.raw.length" class="empty">
     所选时段未留存此点位的读数，未计入用量。
     <p v-if="data.first&&data.last">可查询时段　{{stampLocal(data.first)}} 至 {{stampLocal(data.last)}}</p>
    </div>
    <template v-else>
     <div v-if="data.rows.length" class="stats">
      <div><small>末次读数 · {{stampLocal(data.rows.at(-1)!.at).slice(11)}}</small>
       <strong>{{fmt(data.rows.at(-1)!.value)}} <em>{{data.selection.point.unit}}</em></strong></div>
      <div><small>{{revision<0?(device?.protocol==='工厂用能'?data.label:'用电量（估算）'):data.label+' · 仅有效段'}}</small><strong>{{fmt(data.total)}} <em>{{data.unit}}</em></strong></div>
      <div><small>{{deviceId==='@rollup'?'最低 / 最高合计':'最低 / 最高读数'}} · {{data.selection.point.unit}}</small><strong>{{fmt(data.min)}} <em>/</em> {{fmt(data.max)}}</strong></div>
      <div><small>有效时长 / 查询时长 · 秒</small><strong>{{countText(data.covered)}} <em>/ {{countText(data.selection.end-data.selection.start)}}</em></strong></div>
     </div>
     <HistoryTrend v-if="data.rows.length" :snapshot="data"/>
     <div class="bar">
      <button type="button" :aria-pressed="!tail" @click="tail=false;pageTo(1)">读数明细　{{data.rows.length}}</button>
      <button v-if="revision>=0||data.raw.length" type="button" :aria-pressed="tail" @click="tail=true;pageTo(1)">近期读数　{{data.raw.length}}</button>
      <span v-if="!tail&&revision<0&&(data.breaks||data.edges)" class="quality notice">部分时段缺少完整读数</span><span v-else-if="!tail&&revision>=0" class="quality" :class="{notice:data.breaks||data.edges}">{{data.breaks}} 个断点　{{data.edges}} 个跨界窗口未计</span>
      <div v-if="count>limit" class="pager">
       <button type="button" :disabled="page<=1" @click="pageTo(page-1)">上一页</button>{{page}} / {{lastPage}}
       <button type="button" :disabled="page>=lastPage" @click="pageTo(page+1)">下一页</button>
      </div>
     </div>
     <div ref="wrap" class="records">
      <table v-if="!tail">
       <thead><tr><th>读数时间 ↓</th><th>末次读数 / {{data.selection.point.unit}}</th><th>{{data.label}} / {{data.unit}}</th>
        <th>最低</th><th>最高</th><th>采样次数</th><th>计入秒数</th><th>状态</th></tr></thead>
       <tbody><tr v-for="r in recent(data.rows)" :key="r.slot" :title="revision<0?undefined:'窗口起点 '+stampLocal(r.slot)">
        <td>{{stampLocal(r.at)}}</td><td>{{fmt(r.value)}}</td><td class="aqua">{{fmt(r.amount)}}</td>
        <td>{{fmt(r.lo)}}</td><td>{{fmt(r.hi)}}</td><td>{{countText(r.count)}}</td><td>{{r.seconds}}</td><td :class="{notice:r.status!=='正常'}">{{r.status}}</td>
       </tr></tbody>
      </table>
      <table v-else>
       <thead><tr><th>采集时间 ↓</th><th>读数 / {{data.selection.point.unit}}</th><th>接收时间</th><th>采集状态</th></tr></thead>
       <tbody><tr v-for="r in recent(data.raw)" :key="r.at"><td>{{stampLocal(r.at)}}</td><td class="aqua">{{fmt(r.value)}}</td>
        <td>{{stampLocal(r.written)}}</td><td>{{quality(r)}}</td></tr></tbody>
      </table>
      <p v-if="!count">当前时段没有保留此类记录。</p>
     </div>
     <p v-if="revision>=0">{{tail?recentNote:method(data.selection.point.mode)+'。'+describeWindow}}　导出包含本次查询的全部页。</p>
    </template>
   </template>
  </main>
 </dialog>
</Teleport>
</template>
<style scoped>
.ph{box-sizing:border-box;position:fixed;inset:0;margin:auto;padding:0;width:min(1340px,96vw);height:min(1020px,95vh);max-width:none;max-height:none;overflow:hidden;border:1px solid #b9cadb;border-radius:17px;color-scheme:light;background:#eef2f7;color:#102a43;box-shadow:0 24px 90px #102a4322;font:14px/1.45 "Segoe UI","Microsoft YaHei UI",sans-serif;font-variant-numeric:tabular-nums;text-align:left}
.ph[open]{display:flex;flex-direction:column}.ph::backdrop{background:#eef2f7;backdrop-filter:blur(3px)}
header,.fields,.opts,.shortcuts,.bar,.pager{display:flex;align-items:center;gap:10px}
header{padding:15px 26px;border-bottom:1px solid #dbe5ee;background:#ffffff}header>div{margin-right:auto}
nav{display:flex;gap:4px;background:#ffffff;padding:4px;border-radius:9px;margin-right:10px}
nav button{background:transparent;border:1px solid transparent;padding:6px 15px;color:#566f86}
nav button[aria-pressed=true]{background:#e4edf6;border-color:#b9cadb;color:#047366}
.eyebrow{color:#3264a2;font-size:12px;letter-spacing:1px}h2{margin:2px 0 0;font-size:22px;font-weight:650}
main{flex:1;overflow:auto;padding:16px 26px;display:flex;flex-direction:column;gap:14px;min-height:0}
fieldset{margin:0;padding:0;border:0;min-width:0}.fields{display:grid;grid-template-columns:1fr 1fr minmax(222px,1fr) minmax(222px,1fr) 86px;align-items:end}
label{display:grid;gap:6px;min-width:0;font-size:13px;color:#2b465f}
button,input,select{box-sizing:border-box;font:inherit;min-width:0;line-height:1.35;padding:8px 12px;border:1px solid #b9cadb;border-radius:7px;background:#f3f6fa;color:#102a43}
button,select{cursor:pointer}button:disabled{opacity:.45;cursor:not-allowed}button:hover:not(:disabled){border-color:#0d64b8;filter:brightness(1.1)}
button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #3472be;outline-offset:2px}
input,select{font-size:14px;width:100%;height:38px;padding:6px 9px;background:#ffffff}
.query{background:#0d64b8;color:#fff;border-color:#0d64b8;font-weight:700;height:38px}.save{color:#097365;display:flex;align-items:center;gap:7px;border-color:#2a796f;background:#f3f6fa;white-space:nowrap}
.opts{margin-top:10px;flex-wrap:wrap;font-size:13px;color:#566f86}.opts select{width:auto;max-width:100%;font-size:13px;padding-block:4px;height:32px;color:#3f6595;border-color:#dbe5ee}
.shortcuts,.pager{margin-left:auto;gap:7px}.shortcuts button,.pager button{font-size:13px;padding:5px 10px;background:#ffffff;color:#2b465f;border-color:#dbe5ee}
.stats{display:grid;grid-template-columns:1fr 1fr 1.25fr 1fr;background:linear-gradient(110deg,#f3f6fa,#ffffff 68%);border:1px solid #dbe5ee;border-radius:11px;padding:13px 0}
.stats>div{padding:0 19px;min-width:0;overflow-wrap:anywhere}.stats>div+div{border-left:1px solid #b9cadb}
small{display:block;color:#566f86;font-size:13px}strong{display:block;margin-top:2px;font-size:clamp(19px,1.65vw,26px);line-height:1.3;font-weight:600}
em{font-size:15px;font-style:normal;color:#566f86}.stats>div:nth-child(2) strong,.aqua{color:#0b7463}
.bar{gap:9px;flex-wrap:wrap;font-size:13px;color:#566f86}.bar>button{font-size:14px;padding:6px 12px;background:transparent;border:1px solid transparent;color:#566f86}
.bar>button[aria-pressed=true]{color:#00736a;background:#f3f6fa;border-color:#b9cadb}.notice{color:#7b5100}
.records{flex:1 0 136px;overflow:auto;border:1px solid #dbe5ee;border-radius:9px;margin-top:-5px}
table{width:100%;border-collapse:separate;border-spacing:0;white-space:nowrap;font-size:13px;background:#ffffff}
td,th{text-align:right;padding:8px 14px;border-bottom:1px solid #dbe5ee}
td:first-child,th:first-child,td:last-child,th:last-child{text-align:left}
th{position:sticky;top:0;background:#f3f6fa;font-weight:500;color:#2b465f}
tr:hover{background:#f3f6fa}p{margin:0;color:#566f86;font-size:12px}.records p{text-align:center;padding:20px}
.empty{padding:60px 10px;text-align:center;color:#566f86}.empty p{margin-top:10px}.receipt{color:#007463;overflow-wrap:anywhere}
@media(max-width:1090px){.fields{grid-template-columns:1fr 1fr auto}.fields label:nth-child(2){grid-column:2/-1}.stats{grid-template-columns:1fr 1fr;row-gap:12px}.records{flex-basis:235px}.ph{width:98vw;height:98vh}}
@media(max-width:1050px){nav{order:3;flex-basis:100%}header{flex-wrap:wrap;padding:9px}nav button{flex:1;padding-inline:5px}nav{flex-wrap:wrap;margin-right:0}}
@media(max-width:680px){main,header{padding:12px}.fields{display:flex;flex-wrap:wrap}.fields label{flex:1 1 224px}.shortcuts{flex-wrap:wrap;margin:0}header{flex-wrap:wrap}.stats>div{padding:0 9px}.pager{margin-left:0}h2{font-size:17px}}
</style>
