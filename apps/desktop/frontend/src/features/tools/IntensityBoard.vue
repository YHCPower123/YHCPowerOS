<script setup lang="ts">
import {countText,readingText} from './energyDisplay'
import {computed,inject,onBeforeUnmount,onMounted,ref,shallowRef,watch} from 'vue';
import {energyKey} from './energyLab';
import {atTime} from './footprintReport';
import {archiveCatalog,archiveTotals,type ArchivedPlant} from './energyHistory';
import {periodOf,type Mode,type Span,type Stats} from './historyTotals';
import {media,type Medium} from './production';
import {metric,compare,comparisonRanges,slices} from './intensity';
import IntensityPlot from './IntensityPlot.vue';

const props=defineProps<{company:string;product:string}>();
defineEmits<{close:[]}>();
const dialog=ref<HTMLDialogElement>(),lab=inject(energyKey,null);
const versions=shallowRef<ArchivedPlant[]>([]),version=ref(0);
const selected=computed(()=>versions.value.find(v=>v.id===version.value));
const product=ref(0),step=ref(-1),kind=ref<Medium>('electric');
const sku=computed(()=>selected.value?.plant.products[product.value]);
const stages=computed(()=>sku.value?.stages??[]);
const kinds=computed(()=>[...new Set(stages.value.flatMap((s,i)=>step.value<0||step.value===i?s.machines.flatMap(m=>m.points.map(p=>p.kind)):[]))]);
watch(kinds,items=>{if(!items.includes(kind.value))kind.value=items[0]??'electric'});
const modes=[['live','最近 15 分钟'],['day','日'],['month','月'],['year','年'],['custom','自定义']] as const;
const mode=ref<Mode|'live'>('live'),day=ref(''),month=ref(''),year=ref(''),from=ref(''),until=ref('');
const date=(t:number)=>atTime(t).replace(' ','T');
function resetTime(){
 const t=selected.value?.last??Math.floor(Date.now()/1000);
 day.value=atTime(t).slice(0,10);month.value=day.value.slice(0,7);year.value=day.value.slice(0,4);
 from.value=date(t-3600);until.value=date(t);
}
function versionChanged(){
 product.value=0;step.value=-1;resetTime();void query();
}
const error=ref(''),busy=ref(false),cursor=ref(0),storage=ref(1);
type Sample={span:Span|null;t:Stats|null};
const snapshot=shallowRef<{current:Sample;prior:Sample;year:Sample;bins:Sample[];at:number}>();
let serial=0,timer=0;
async function query(refresh=false){
 const token=++serial;
 if(!refresh)snapshot.value=undefined;
 busy.value=true;error.value='';
 try{
  await lab?.ensureHistory();
  const catalog=await archiveCatalog();
  if(token!==serial)return;
  versions.value=catalog.versions;storage.value=catalog.recent?.width??1;
  if(!version.value){
   version.value=(versions.value.find(v=>v.plant.name===props.company)??versions.value[0])?.id??0;
   product.value=Math.max(0,selected.value?.plant.products.findIndex(p=>p.name===props.product)??0);resetTime();
  }
  const v=selected.value;
  if(!v)throw Error('暂无这套工艺的历史，请先开启后台采集。');
  const m=mode.value==='live'?'custom':mode.value;
  const end=v.last;
  const r=mode.value==='live'?periodOf('custom',date(end-Math.max(900,storage.value*12)),date(end)):
   periodOf(m,({day:day.value,month:month.value,year:year.value,custom:from.value})[m],until.value);
  const now=Math.floor(Date.now()/1000);
  if(r.start>=now)throw Error('请选择已经开始的时段。');
  const active={...r,end:Math.min(now,r.end)};
  const ranges=comparisonRanges(m,r,now);
  const bins=slices(m,r,mode.value==='live'?storage.value:1);
  const read=async(span:Span|null):Promise<Sample>=>({span,t:span?(await archiveTotals(v,span))?.total??null:null});
  const [current,prior,yearly]=await Promise.all([read(active),read(ranges.prior),read(ranges.year)]);
  const rows=await Promise.all(bins.map(read));
  if(token!==serial)return;
  snapshot.value={current,prior,year:yearly,bins:rows,at:v.last};
  if(!refresh||cursor.value>=rows.length)cursor.value=Math.max(0,rows.map(x=>!!x.t).lastIndexOf(true));
 }catch(e){
  if(token===serial){snapshot.value=undefined;error.value=e instanceof Error?e.message:'本机历史读取失败'}
 }finally{if(token===serial)busy.value=false}
}
function choose(m:typeof mode.value){mode.value=m;void query()}
onMounted(()=>{dialog.value?.showModal();void query();timer=window.setInterval(()=>{if(!busy.value&&mode.value==='live')void query(true)},8000)});
onBeforeUnmount(()=>{serial++;window.clearInterval(timer)});
const get=(t?:Stats|null,i=product.value,s=step.value)=>selected.value&&t?metric(t,selected.value.plant,i,s,kind.value):null;
const actual=computed(()=>get(snapshot.value?.current.t));
const lines=computed(()=>snapshot.value?.bins.map(b=>get(b.t))??[]);
const slots=computed(()=>snapshot.value?.bins.map(b=>b.span!)??[]);
const row=computed(()=>snapshot.value?.bins[cursor.value]);
const fmt=(n:number|undefined|null,_digits?:number)=>readingText(n);
const pct=(s?:Sample)=>!s?.span||!s.t?'无数据':s.t.covered===s.span.end-s.span.start?'完整覆盖':
 '部分覆盖 '+(Math.floor(10000*s.t.covered/(s.span.end-s.span.start))/100||'<0.01')+'%';
const units=computed(()=>({energy:media[kind.value].unit+'/'+sku.value?.unit,carbon:'kgCO₂e/'+sku.value?.unit}));
const fields=['energy','carbon'] as const;
const names={energy:'单位能耗',carbon:'单位碳排放'};
const colors={energy:'#0f957e',carbon:'#c07b09'};
const comparisons=[['year','同比'],['prior','环比']] as const;
const deltas=computed(()=>comparisons.map(([key,label])=>{
 const sample=snapshot.value?.[key],prev=get(sample?.t);
 const values=fields.map(k=>{
  const n=actual.value?.[k],d=prev?.[k],v=compare(n,d);
  return {text:!sample?.span?'无对应日期':!sample.t?'无同期数据':d===0?'基数为零':v==null?'不可比':(v>0?'+':'')+fmt(v,2)+'%',
    base:d,v};
 });
 return {label,values,sample};
}));
const table=computed(()=>selected.value?.plant.products.flatMap((p,i)=>[-1,...p.stages.map((_,k)=>k)].map(s=>({
 i,s,name:s<0?p.name:p.stages[s]!.name,unit:p.unit,info:get(snapshot.value?.current.t,i,s)
})))??[]);
function focus(i:number,s:number){product.value=i;step.value=s}
</script>
<template>
 <dialog class="ib" ref="dialog" aria-label="单位能耗与碳排放分析" @close="$emit('close')">
  <main>
   <header><div class="mark"><svg width="29" height="29" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 26V5M4 26H29M7 21l6-8 6 4 9-12M22 5h6v6"/></svg></div>
    <div><h1>单位能耗与碳排放分析</h1><small>{{selected?.plant?.name}} · 生产工艺核算</small></div>
    <div class="stamp"><b>● 本地采集</b><small>{{busy?'正在读取历史':snapshot?'采集至 '+atTime(snapshot.at):'等待数据'}}</small></div>
    <button type="button" @click="dialog?.close()">返回碳足迹</button>
   </header>
   <div class="filters">
    <label>工艺版本<select v-model="version" @change="versionChanged"><option v-for="v in versions" :key="v.id" :value="v.id">{{v.plant.name}} · V{{v.id}}</option></select></label>
    <label>产品<select v-model="product" @change="step=-1"><option v-for="(p,i) in selected?.plant.products" :key="i" :value="i">{{p.name}}</option></select></label>
    <label>工序<select v-model="step"><option :value="-1">产品整体</option><option v-for="(s,i) in stages" :key="i" :value="i">{{s.name}}</option></select></label>
    <label>能源<select v-model="kind"><option v-for="k in kinds" :key="k" :value="k">{{media[k].name}}</option></select></label>
   </div>
   <div class="toolbar">
    <div class="switch"><button type="button" v-for="[k,n] in modes" :key="k" :aria-pressed="mode===k" @click="choose(k)">{{k==='live'&&storage>60?'近期趋势':n}}</button></div>
    <input v-if="mode==='day'" type="date" aria-label="查看日期" v-model="day" @change="query()"/>
    <input v-if="mode==='month'" type="month" aria-label="查看月份" v-model="month" @change="query()"/>
    <input v-if="mode==='year'" type="number" min="1970" max="9999" aria-label="查看年份" v-model="year" @change="query()"/>
    <template v-if="mode==='custom'"><input v-model="from" aria-label="起始时间" type="datetime-local" step="1" @change="query()"/>至<input v-model="until" aria-label="结束时间" type="datetime-local" step="1" @change="query()"/></template>
    <span v-else-if="mode==='live'">{{snapshot?.current.span?.label}}　·　自动刷新</span>
    <button type="button" class="refresh" :disabled="busy" @click="query()">刷新分析</button>
   </div>
   <div v-if="error" role="alert">{{error}}</div>
   <template v-else-if="snapshot">
    <div class="summary">
     <section v-for="(k,i) in fields" :key="k" :style="{'--ink':colors[k]}">
      <h2>{{names[k]}} <small>{{k==='energy'?media[kind].name:'全部生产用能'}}</small></h2>
      <strong>{{fmt(actual?.[k])}}</strong> {{units[k]}}
      <div class="changes"><span v-for="c in deltas" :key="c.label">{{c.label}} <b :class="{down:(c.values[i]?.v??0)<0,up:(c.values[i]?.v??0)>0}">{{c.values[i]?.text}}</b></span></div>
     </section>
     <section class="basis">
      <h2>{{step<0?'成品产量':'工序产量'}} <small>{{actual?.collected?'计数点差值':'本地采集'}}</small></h2>
      <strong>{{fmt(actual?.quantity,3)}}</strong> {{sku?.unit}}
      <div class="changes">{{pct(snapshot.current)}} · {{countText(snapshot.current.t?.covered)}} 秒　{{actual?.issue}}</div>
     </section>
    </div>
    <div class="charts">
     <IntensityPlot v-for="k in fields" :key="k" :name="names[k]" :color="colors[k]" :unit="units[k]" :field="k"
      :slots="slots" :series="lines.map(r=>r?.[k]??null)" :cursor="cursor" @pick="cursor=$event"/>
    </div>
    <div class="detail" v-if="row?.span"><span>{{atTime(row.span.start)}} — {{atTime(row.span.end).slice(row.span.end-row.span.start>=86400?0:11)}}</span>
      <span>产量 <b>{{fmt(lines[cursor]?.quantity)}}</b> {{sku?.unit}}</span>
      <span>{{media[kind].name}} <b>{{fmt(lines[cursor]?.amount)}}</b> {{media[kind].unit}}</span>
      <span>排放 <b>{{fmt(lines[cursor]?.kg)}}</b> kgCO₂e</span><span>{{pct(row)}} {{lines[cursor]?.issue}}</span></div>
    <section class="ledger">
     <h2>产品与工序对照 <small>点击任一行查看趋势 · {{media[kind].name}}单列，碳排放包含各介质</small></h2>
     <table><thead><tr><th>产品 / 工序</th><th>产量</th><th>{{media[kind].name}} ({{media[kind].unit}})</th><th>单位能耗</th><th>排放 (kgCO₂e)</th><th>单位碳排放</th><th>用能依据</th></tr></thead>
     <tbody><tr v-for="x in table" :key="x.i+'-'+x.s" :class="{total:x.s<0,chosen:x.i===product&&x.s===step}" @click="focus(x.i,x.s)">
      <td><button type="button">{{x.name}}</button></td><td>{{fmt(x.info?.quantity)}} {{x.unit}}</td><td>{{fmt(x.info?.amount)}}</td>
      <td>{{fmt(x.info?.energy)}} {{media[kind].unit}}/{{x.unit}}</td><td>{{fmt(x.info?.kg)}}</td>
      <td>{{fmt(x.info?.carbon)}} kgCO₂e/{{x.unit}}</td><td>{{x.info?.methods||'—'}}</td>
     </tr></tbody></table>
    </section>
    <footer><div v-for="c in deltas" :key="c.label"><b>{{c.label}}基期</b> {{c.sample?.span?.label??'无对应日期'}}　{{pct(c.sample)}}　单位能耗 {{fmt(c.values[0]?.base)}}　单位碳排放 {{fmt(c.values[1]?.base)}}</div>
     <div>同比取上年同期，环比取上一周期；自定义时段与前一段相同长度的时间比较。</div>
     <div>单位能耗 = 时段总用量 ÷ 产量，成品按最后一道工序的产量计算。没有读数或产量时显示 —，读数不完整时结果仅供参考。</div>
    </footer>
   </template>
  </main>
 </dialog>
</template>
<style scoped>
.ib{position:fixed;inset:0;max-width:none;max-height:none;width:100vw;height:100vh;box-sizing:border-box;overflow:auto;margin:0;padding:0;border:0;background:radial-gradient(ellipse at 20% -10%,#f3f6fa,transparent 62%),#eef2f7;color:#102a43;--muted:#566f86;--mint:#007461;--line:#dbe5ee;color-scheme:light;font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
.ib *{box-sizing:border-box}.ib main{width:min(100%,2100px);padding:20px clamp(18px,2vw,46px) 30px;margin:auto}
.ib header,.toolbar,.switch,.detail,.filters,.changes{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.ib h1,.ib h2{margin:0;font-weight:600}.ib h1{font-size:clamp(20px,1.55vw,32px);letter-spacing:.05em}.ib h2{font-size:16px;color:#102a43}
.ib small{color:var(--muted);font-size:13px;font-weight:400}.ib h2 small{margin-left:9px}
.ib input,.ib select,.ib button{font:inherit;cursor:pointer;padding:7px 13px;background:#f3f6fa;color:#102a43;border:1px solid #b9cadb;border-radius:7px;max-width:100%}
.ib button:hover{color:#102a43;border-color:var(--mint)}
.mark{background:#e4edf6;width:46px;height:46px;display:grid;place-items:center;border-radius:13px;color:var(--mint)}
.stamp{text-align:right;display:grid;gap:2px;margin-left:auto}.stamp b,.down{color:var(--mint)}.up{color:#834b00}
.filters{margin-top:16px;padding:12px 15px;border:1px solid var(--line);background:#ffffff;border-radius:12px}
.filters label{display:flex;align-items:center;color:var(--muted);gap:11px;flex:1 1 200px;white-space:nowrap}
.filters label:first-child{flex:1.4 1 275px}.filters select{flex:1;min-width:0}
.toolbar{margin:14px 0;color:var(--muted);font-size:13px}.toolbar input[type=number]{width:110px}
.switch{gap:3px;background:#ffffff;padding:3px;border:1px solid var(--line);border-radius:9px}
.switch button{min-width:52px;color:#566f86;background:none;border:none}
.switch button[aria-pressed=true]{background:#d2efec;color:#102a43;font-weight:600}
.toolbar .refresh{margin-left:auto;background:#ddf9f8;border-color:#94d3c3;color:#007369}
.summary,.charts{display:grid;gap:14px;grid-template-columns:repeat(3,minmax(0,1fr))}
.summary section,.ledger{border:1px solid var(--line);border-radius:13px;background:#ffffff;padding:15px 21px;min-width:0}
.summary section{color:#566f86;background:linear-gradient(112deg,#f3f6fa,#ffffff);position:relative;overflow:hidden}
.summary section::before{content:"";position:absolute;top:-75px;right:-36px;border:1px solid var(--ink,#2971c6);opacity:.18;width:158px;height:158px;border-radius:50%;box-shadow:0 0 0 17px #102a4322,0 0 0 34px #102a4322}
.summary strong{display:inline-block;font-size:clamp(28px,2.1vw,48px);color:var(--ink,#2c64a8);font-weight:600;margin:4px 6px 4px 0}
.changes{font-size:13px;gap:6px 21px}.changes b{margin-left:4px;font-weight:500}
.charts{grid-template-columns:1fr 1fr;margin-top:14px}
.detail{color:#566f86;justify-content:space-around;padding:10px 0;font-size:13px}.detail b{color:#102a43}
.ledger{overflow:auto}.ledger table{border-collapse:collapse;width:100%;margin-top:12px;text-align:right;white-space:nowrap;font-size:13px}
.ledger th,.ledger td{border-top:1px solid #dbe5ee;padding:7px 11px}.ledger th{color:#566f86;font-weight:500}.ledger tbody{color:#2b465f}
.ledger td:first-child,.ledger th:first-child{text-align:left}
.ledger .total{font-weight:600;color:#102a43;background:#f3f6fa}.ledger tbody tr{cursor:pointer}
.ledger tbody tr:hover,.ledger .chosen{background:#e4edf6;color:#007368}
.ledger button{background:transparent;color:inherit;padding:0 0 0 18px;border:0}.ledger .total button{padding:0}
.ib footer{font-size:13px;color:var(--muted);line-height:1.9;margin-top:14px}.ib footer b{color:#2b465f}.ib [role=alert]{padding:20px;color:#7d5001}
@media(max-width:980px){.charts{grid-template-columns:1fr}.summary section{padding:12px}.ib h2 small{display:block;margin:0}}
@media(max-width:720px){.summary{grid-template-columns:1fr}.stamp{margin-left:0}.ib main{padding:10px}.filters label{flex-basis:100%}.switch button{min-width:34px;padding:6px 9px}.ib .mark{display:none}}
</style>
