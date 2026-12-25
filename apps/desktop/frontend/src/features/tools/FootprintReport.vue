<script setup lang="ts">
import {computed,inject,onMounted,ref,shallowRef,watch} from 'vue';
import {energyKey,type Frame} from './energyLab';
import {productName} from '../../application/desktopBrand';
import {atTime,numberText as n,reportName,type FootprintReport} from './footprintReport';
import {archiveCatalog,archiveTotals,type ArchivedPlant,type ArchiveStatus} from './energyHistory';
import {historicalReport,periodOf,type Mode} from './historyTotals';
import {proposalPort} from '../proposals/proposalModels';
const props=defineProps<{frames:Frame[];product:string;company:string}>();
const emit=defineEmits<{close:[]}>();
const lab=inject(energyKey,null);
const dialog=ref<HTMLDialogElement>(),paper=ref<HTMLElement>();
const company=ref(props.company),product=ref(props.product),version=ref(0);
const storage=shallowRef<ArchiveStatus>();
const catalog=shallowRef<ArchivedPlant[]>([]),doc=shallowRef<FootprintReport|null>(null);
const busy=ref(false),pending=ref(true),updating=ref(false),message=ref(''),issue=ref(''),failed=ref(false);
const choices=[['day','日'],['month','月'],['year','年'],['custom','自定义']] as const;
const mode=ref<Mode>('day'),day=ref(''),month=ref(''),year=ref(''),from=ref(''),until=ref('');
const known=computed(()=>lab?.config.value.production?.plants??[]);
const plants=computed(()=>[...new Set([...catalog.value.map(v=>v.plant.name),...known.value.map(p=>p.name)])]);
const inPlant=computed(()=>catalog.value.filter(v=>v.plant.name===company.value));
const products=computed(()=>[...new Set([...inPlant.value.map(v=>v.plant),...known.value.filter(p=>p.name===company.value)]
 .flatMap(p=>p.products.map(v=>v.name)))]);
const versions=computed(()=>inPlant.value.filter(v=>v.plant.products.some(p=>p.name===product.value)));
const current=computed(()=>versions.value.find(v=>v.id===version.value));
const local=(t:number)=>atTime(t).replace(' ','T');
function latestDate(){
 const last=current.value?.last??Math.floor(Date.now()/1000);
 day.value=atTime(last).slice(0,10);month.value=day.value.slice(0,7);year.value=day.value.slice(0,4);
 from.value=day.value+'T00:00:00';until.value=local(last);
}
function chooseProduct(){
 version.value=versions.value[0]?.id??0;
}
function choosePlant(){
 if(!products.value.includes(product.value))product.value=products.value[0]??'';
 chooseProduct();
}
let requestId=0;
async function refresh(first=false){
 ++requestId;updating.value=true;pending.value=true;doc.value=null;message.value='';
 try{
  await lab?.ensureHistory();
  const localHistory=await archiveCatalog();
  catalog.value=localHistory.versions;storage.value=localHistory.status;
  if(!plants.value.includes(company.value))company.value=plants.value[0]??'';
  if(!current.value||first)choosePlant();
  if(first)latestDate();
  updating.value=false;
  await query();
 }catch{issue.value='本机历史读取失败，请检查本机存储后再试。';pending.value=false;updating.value=false}
}
async function query(){
 if(updating.value)return;
 const id=++requestId;
 message.value='';failed.value=false;pending.value=true;doc.value=null;issue.value='';
 if(paper.value)paper.value.scrollTop=0;
 try{
  const v=current.value;
  if(!v)throw Error('没有该企业或产品的历史读数。请在配置管理中启用该企业并开始采集。');
  const i=v.plant.products.findIndex(p=>p.name===product.value);
  const span=periodOf(mode.value,({day:day.value,month:month.value,year:String(year.value),custom:from.value})[mode.value],until.value);
  const others=versions.value.some(x=>x.id!==v.id&&x.last>span.start&&x.first<span.end);
  const result=await archiveTotals(v,span);
  if(id!==requestId)return;
  if(!result?.total&&storage.value?.cut&&span.end<=storage.value.cut)throw Error('所选时段的读数已清理，请选择较近的时段。');
  if(!result?.total)throw Error('所选周期没有可核算的连续数据。'+(others?'该时段还有其他设置下的记录可选。':'请核对采集日期，或选择最近采集日。'));
  doc.value=historicalReport(result.total,v.plant,i,span,v.id,others,span.start<result.cut);
 }catch(e){if(id===requestId)issue.value=e instanceof Error&&!(e instanceof DOMException)?e.message:'无法读取本机历史，请重新打开报告。'}
 finally{if(id===requestId)pending.value=false}
}
watch([company,product,version,mode,day,month,year,from,until],()=>void query());
onMounted(()=>{dialog.value?.showModal();void refresh(true)});
function close(){if(!busy.value)dialog.value?.close()}
async function save(kind:'pdf'|'docx'){
 const r=doc.value;if(!r||busy.value)return;
 busy.value=true;message.value='正在生成文件…';failed.value=false;
 try{
  const {footprintFile}=await import('./footprintExport');
  const file=await footprintFile(r,kind);
  const path=await proposalPort.saveExport(reportName(r,kind),file,'footprint');
  message.value=path?'已保存到 '+path:'已取消保存';
 }catch{failed.value=true;message.value='没有保存成功。请关闭正在打开的同名文件，或换一个文件夹。'}
 finally{busy.value=false}
}
</script>
<template>
 <dialog ref="dialog" class="report" data-report aria-label="产品全生命周期碳足迹分析报告"
  @keydown.esc.stop @cancel="busy&&$event.preventDefault()" @close="emit('close')">
  <header><div><small>{{ productName() }}　/　能碳管理　/　本地采集</small><h2>产品全生命周期碳足迹分析报告</h2></div>
   <button type="button" :disabled="busy" @click="close">返回大屏</button></header>
  <fieldset :disabled="busy||updating">
   <label>企业<select v-model="company" data-report-company @change="choosePlant">
    <option v-for="c in plants" :key="c">{{c}}</option></select></label>
   <label>产品<select v-model="product" data-report-product @change="chooseProduct">
    <option v-for="p in products" :key="p">{{p}}</option></select></label>
   <label>工艺与因子<select v-model.number="version" data-report-version :disabled="versions.length<2">
    <option v-for="v in versions" :key="v.id" :value="v.id">V{{v.id}} · {{atTime(v.first).slice(0,10)}} 至 {{atTime(v.last).slice(0,10)}}</option>
    <option v-if="!versions.length" :value="0">暂无采集记录</option></select></label>
   <button type="button" data-refresh @click="refresh()">更新读数</button>
   <div class="timeframe">
    <div><span>核算周期</span><div role="group" aria-label="核算周期" class="modes">
     <button v-for="[id,title] in choices" :key="id" type="button" :data-period="id" :aria-pressed="mode===id" @click="mode=id">{{title}}</button>
    </div></div>
    <label v-if="mode==='day'">日期<input v-model="day" type="date" data-day></label>
    <label v-else-if="mode==='month'">月份<input v-model="month" type="month" data-month></label>
    <label v-else-if="mode==='year'">年份<input v-model="year" type="number" min="1970" max="9999" step="1" data-year></label>
    <template v-else>
     <label>开始时间<input v-model="from" type="datetime-local" step="1" data-report-from></label>
     <label>结束时间<input v-model="until" type="datetime-local" step="1" data-report-until></label>
    </template>
    <button type="button" v-if="current" @click="latestDate();mode='day'">最近采集日</button>
    <small v-if="current&&mode!=='custom'">采集截至 {{atTime(current.last)}} · 本机时间</small>
   </div>
   <div v-if="storage?.first" class="retention" data-retention>
    <span>本机历史始于 {{atTime(storage.first)}}</span>
    <span>{{storage.blocks?'已压缩 '+storage.blocks+' 个小时块':'按小时压缩'}} · 空间不足时优先清理最早的采样</span>
    <strong v-if="storage.removed">已清理 {{storage.removed}} 条</strong>
   </div>
  </fieldset>
  <div ref="paper" class="paper">
   <p v-if="!doc" class="empty" role="status">{{pending?'正在读取本机采集历史…':issue}}</p>
   <article v-else data-report-body>
    <h3>{{doc.company}}　/　{{doc.product}}　·　{{doc.selection}}</h3>
    <p>{{doc.count}} 帧 · {{doc.covered}} 秒　｜　{{doc.scope}}　｜　本地采集</p>
    <p class="quality" data-coverage>{{doc.quality}}</p>
    <div class="kpis">
     <div>单位碳足迹<strong data-report-intensity>{{n(doc.intensity)}} <small>kg CO₂/{{doc.unit}}</small></strong></div>
     <div>本批合计<strong data-report-total>{{n(doc.total,5)}} <small>kg CO₂</small></strong></div>
     <div>末道合格产量 · {{doc.meter}}<strong>{{n(doc.quantity)}} <small>{{doc.unit}}</small></strong></div>
    </div>
    <div class="summary"><div>
     <div v-for="s in doc.parts" :key="s.name" class="bar" data-contribution>
      <span>{{s.name}}</span><div><i :style="{background:s.color,width:s.percent+'%'}"/></div>
      <b>{{n(s.percent,1)}}%</b><span>{{n(s.kg,5)}} kg CO₂</span>
     </div>
    </div><aside><h4>排放分析</h4><p>{{doc.finding}}</p><p>{{doc.comparison}}</p></aside></div>
    <p class="note">{{doc.note}}</p>
    <section v-for="(s,i) in doc.sections" :key="s.title">
     <h4 :style="{borderColor:doc.parts[i]!.color}">{{s.title}} <span>{{n(doc.parts[i]!.each)}} kg CO₂/{{doc.unit}}</span></h4>
     <p>{{s.method}}</p>
     <div class="scroller"><table><thead><tr><th v-for="(v,k) in s.columns" :key="k">{{v}}</th></tr></thead>
     <tbody><tr v-for="(row,j) in s.rows" :key="j"><td v-for="(v,k) in row" :key="k">{{v}}</td></tr></tbody></table></div>
    </section>
    <p>单位足迹按五环节排放之和除以末道合格产量计算。分项按显示精度舍入。</p>
   </article>
  </div>
  <footer><span role="status" :class="{failed}">{{message||'采集历史保存在这台电脑上。点击「更新读数」可加入最新记录。'}}</span>
    <button type="button" :disabled="busy||!doc" data-docx @click="save('docx')">导出 Word</button>
    <button type="button" class="primary" :disabled="busy||!doc" data-pdf @click="save('pdf')">导出 PDF</button>
  </footer>
 </dialog>
</template>
<style scoped>
.report{border:0;border-radius:15px;width:min(1150px,96vw);max-width:96vw;height:94vh;max-height:94vh;background:#fff;color:#183750;padding:0;margin:auto;font:14px/1.55 'Microsoft YaHei',sans-serif;font-variant-numeric:tabular-nums;box-shadow:0 25px 100px #0115287a}
.report::backdrop{background:#031426c9}
.report[open]{display:grid;grid-template-rows:auto auto minmax(0,1fr) auto}
.report header,.report footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 26px}
.report header{background:#0b2c47;color:white}.report header small{color:#88ded5}.report h2{font-size:21px;letter-spacing:.04em;margin:1px 0 0}
.report button,.report select{font:inherit;height:36px;color:#143d58;background:white;border:1px solid #c0cfdb;border-radius:6px;padding:0 11px;text-align:left;white-space:nowrap;cursor:pointer}
.report button:hover{background:#edf6fa}.report .primary,.report .primary:hover{background:#007965;color:white;border-color:#007965}
.report button:disabled{opacity:.45;cursor:default}
.report fieldset{min-width:0;margin:0;border:0;border-bottom:1px solid #dce5ee;padding:12px 26px;display:grid;grid-template-columns:1.1fr 1fr 2.8fr 1.25fr auto;align-items:end;gap:8px;max-height:26vh;overflow:auto;background:#f4f8fa}
.report label{display:grid;gap:3px;min-width:0;color:#456479;font-size:13px}.report select{width:100%;min-width:0;padding:0 5px}
.custom{grid-column:span 2}
.paper{overflow:auto;min-height:0;overscroll-behavior:contain;scrollbar-gutter:stable}
.paper article{padding:20px clamp(15px,4vw,56px) 36px;overflow-wrap:anywhere}
.report h3,.report h4{margin:0;display:block;color:#10334d;font-weight:bold}
.report h3{font-size:21px}.report h4{font-size:16px}
.report p{color:#49647a;margin:5px 0 10px}
.kpis{display:grid;grid-template-columns:1.2fr 1fr 1fr;margin:15px 0;padding:15px 18px;background:#edf7f6;gap:12px;color:#396462;border-radius:8px}
.kpis strong{display:block;color:#113c4e;font-size:24px}.kpis>div:first-child strong{color:#007967}.kpis small{font-size:14px}
.summary{display:grid;align-items:center;grid-template-columns:1.52fr 1fr;gap:24px}
.bar{display:grid;grid-template-columns:4.5em 1fr 4em 8.4em;text-align:right;align-items:center;gap:10px;min-height:31px;font-size:13px}
.bar span:first-child{text-align:left}.bar div,.bar i{display:block;height:9px;border-radius:2px;background:#e6edf2}
.report aside{display:block;background:#f5f8fb;padding:13px 16px;border-radius:6px}
.report aside p{margin:6px 0;font-size:13px}
.report .note{font-size:13px;margin:13px 0}
.report section{margin:22px 0}.report section h4{padding-left:10px;border-left:4px solid}.report section h4 span{float:right;font-size:14px}
.scroller{overflow:auto}.report table{border-collapse:collapse;table-layout:fixed;width:100%;min-width:600px;font-size:13px}
.report :is(th,td){text-align:right;color:#183750;border-bottom:1px solid #dce5ee;padding:8px}.report th{background:#eff4f8}
.report :is(th,td):first-child{text-align:left;width:24%}
.report footer{border-top:1px solid #dce5ee;font-size:13px;color:#43647f;flex-wrap:wrap}.report footer span{flex:1;min-width:120px;overflow-wrap:anywhere;max-height:5em;overflow:auto}.report .failed{color:#983b2b}
.report .empty{margin:3em;background:#fff7e8;padding:20px;border-left:4px solid #ce8e1b}
.report fieldset{grid-template-columns:1fr 1fr 1.5fr auto;gap:10px 14px;max-height:39vh}
.report fieldset label{display:grid;grid-template-columns:minmax(0,1fr)}
.retention{grid-column:1/-1;display:flex;align-items:center;flex-wrap:wrap;gap:2px 18px;color:#456479;font-size:12px}
.retention strong{color:#95460e}
.timeframe{grid-column:1/-1;display:flex;align-items:flex-end;gap:14px;font-size:13px;color:#456479;flex-wrap:wrap}
.timeframe input{height:36px;padding:3px 7px;min-width:165px;border-radius:6px;border:1px solid #c0cfdb;color:#143d58;background:#fff;font:inherit;box-sizing:border-box}
.timeframe small{font-size:12px;align-self:end;padding:7px;margin-left:auto}
.modes{display:flex;margin-top:3px}
.modes button{border-radius:0;text-align:center;min-width:48px;margin-left:-1px}
.modes button:first-child{border-radius:6px 0 0 6px;margin:0}
.modes button:last-child{border-radius:0 6px 6px 0}
.modes [aria-pressed=true],.modes [aria-pressed=true]:hover{background:#007965;color:#fff;border-color:#007965;z-index:1}
.report .quality{border-left:3px solid #ab7723;padding:5px 10px;background:#fff9ed;font-size:13px;color:#6f4e1d}
@media(max-width:950px){.report fieldset{grid-template-columns:repeat(2,minmax(0,1fr));max-height:45vh}.timeframe{gap:7px;align-items:end}.report .timeframe small{display:none}.summary{grid-template-columns:1fr}.kpis strong{font-size:18px}.report h2{font-size:16px}}
@media(max-width:600px){.kpis{grid-template-columns:1fr}.report header,.report footer,.report fieldset{padding:8px 12px}.bar{gap:4px}.report section h4 span{float:none;display:block}}
</style>
