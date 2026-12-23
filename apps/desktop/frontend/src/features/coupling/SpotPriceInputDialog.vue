<script setup lang="ts">
import {MAX_RECOGNITION_FILE_BYTES} from '../../infrastructure/projectFiles';
import AiRecognitionDialog from './AiRecognitionDialog.vue';
import {computed,nextTick,onBeforeUnmount,ref,watch} from 'vue';
import {parseProjectSpotPrices,type ProjectPriceUnit,type ProjectSpotImportPort,type ProjectSpotPrices} from '../../application/projectSpotPrices';
const props=defineProps<{open:boolean;countryCode:string;period:{start:string;endExclusive:string};importer?:ProjectSpotImportPort|undefined;retainFile?:((file:File)=>Promise<void>)|undefined}>();
const emit=defineEmits<{cancel:[];confirm:[value:ProjectSpotPrices]}>();
const panel=ref<HTMLElement>(),unit=ref<ProjectPriceUnit>('CNY_PER_KWH'),file=ref<File|null>(null),pending=ref<ProjectSpotPrices|null>(null),busy=ref(false),error=ref(''),page=ref(0);let ticket=0,alive=true,returnFocus:HTMLElement|null=null;
const aiOpen=ref(false);
const missing=computed(()=>pending.value?.prices.filter(v=>v===null).length??0),pages=computed(()=>Math.ceil((pending.value?.timestamps.length??0)/24));
const rows=computed(()=>pending.value?.timestamps.slice(page.value*24,(page.value+1)*24).map((timestamp,i)=>({timestamp,price:pending.value!.prices[page.value*24+i],band:pending.value!.bands[page.value*24+i]}))??[]);
const labels=['最低价档','低价档','中间价档','高价档','最高价档'];
watch(()=>props.open,async open=>{ticket++;aiOpen.value=false;pending.value=null;file.value=null;busy.value=false;error.value='';page.value=0;if(open){returnFocus=document.activeElement as HTMLElement;unit.value='CNY_PER_KWH';await nextTick();panel.value?.focus();}},{immediate:true});
watch(unit,()=>{if(props.open&&file.value)void read(file.value);});
onBeforeUnmount(()=>{alive=false;ticket++;});
function cancel(){ticket++;emit('cancel');returnFocus?.focus();}
function message(cause:unknown){const code=String(cause);return /OUTSIDE_PERIOD|OUTSIDE_BUSINESS_PERIOD/.test(code)?'文件日期不在本次业务期间内，请核对日期。':/CONFLICTING_HOUR|DUPLICATE/.test(code)?'文件中存在同一小时的冲突电价，请核对后重新导入。':/INVALID_HEADERS/.test(code)?'请使用“日期、时间、实时电价”三列表头。':/UNIT/.test(code)?'请选择元/kWh或元/MWh。':'导入未完成，请核对Excel文件及单位后重试；原价格已保留。';}
async function read(value:File){const current=++ticket;file.value=value;pending.value=null;busy.value=true;error.value='';page.value=0;try{if(value.size>MAX_RECOGNITION_FILE_BYTES){error.value='单个文件不能超过 5 MiB。';return;}if(!props.importer)throw Error('PROJECT_SPOT_IMPORT_UNAVAILABLE');if(props.retainFile)await props.retainFile(value);const result=await props.importer(value,unit.value,props.period,props.countryCode);if(alive&&props.open&&current===ticket)pending.value=parseProjectSpotPrices(result);}catch(e){if(current===ticket)error.value=message(e);}finally{if(current===ticket)busy.value=false;}}
function choose(e:Event){const value=(e.target as HTMLInputElement).files?.[0];if(value)void read(value);}
function drop(e:DragEvent){if(e.dataTransfer?.files.length!==1){error.value='每次请选择一个Excel文件。';return;}void read(e.dataTransfer.files[0]!);}
function keydown(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();cancel();return;}if(e.key!=='Tab')return;const items=Array.from(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)')??[]);if(e.shiftKey&&(document.activeElement===items[0]||document.activeElement===panel.value)){e.preventDefault();items.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0]?.focus();}}
</script>
<template>
 <div v-if="open" class="price-backdrop" @keydown="keydown"><section ref="panel" class="price-dialog" role="dialog" aria-modal="true" aria-label="实时电价导入" tabindex="-1">
  <header><h2>实时电价导入</h2><div class="entry-switch" aria-label="录入方式"><button type="button" data-entry-manual :aria-pressed="!aiOpen" @click="aiOpen=false">手动导入</button><button type="button" data-entry-ai :aria-pressed="aiOpen" @click="aiOpen=true">AI识别</button></div><button type="button" aria-label="关闭实时电价导入" @click="cancel">×</button></header>
  <AiRecognitionDialog v-if="aiOpen" title="实时电价" back-label="返回手动导入"
    guidance="实时电价的 AI 识别服务暂未开通。可返回手动导入，使用现有 Excel 模板。"
    @back="aiOpen=false" />
  <div class="options"><label>文件电价单位<select v-model="unit" data-price-unit><option value="CNY_PER_KWH">元/kWh</option><option value="CNY_PER_MWH">元/MWh</option></select></label><span>采用后统一按元/kWh测算</span></div>
  <p>业务期间：{{period.start}} 至 {{period.endExclusive}}（不含结束日）。仅用于当前项目。</p>
  <label class="drop-zone" @dragover.prevent @drop.prevent="drop">拖入Excel，或选择文件<input type="file" accept=".xlsx" aria-label="实时电价Excel文件" @change="choose"/><span>表头：日期、时间、实时电价。日期如{{period.start}}，时间如08:00。支持一个工作表，最大64MB。</span></label>
  <p v-if="file" data-price-file>{{file.name}}</p><p v-if="busy" role="status">正在读取、换算并划分五档电价…</p><p v-if="error" role="alert" class="error">{{error}}</p>
  <template v-if="pending"><p data-price-quality :class="{warning:missing}">来源：用户提供。已读取{{pending.sourceRows}}行；有效电价{{8760-missing}}小时。<span v-if="pending.droppedLeapRows">已按全年 365 天去除{{pending.droppedLeapRows}}行闰日数据。</span><span v-if="missing">警告：{{missing}}小时缺价，相关结果保留待补，不补0。</span></p>
   <div class="table-scroll"><table aria-label="实时电价换算预览"><thead><tr><th>业务小时</th><th>电价（元/kWh）</th><th>五档划分</th></tr></thead><tbody><tr v-for="row in rows" :key="row.timestamp"><td>{{row.timestamp.replace('T',' ')}}</td><td>{{row.price??'缺失'}}</td><td>{{row.band==null?'未分档':labels[row.band-1]}}</td></tr></tbody></table></div>
   <nav aria-label="电价预览翻页"><button type="button" :disabled="page===0" @click="page--">上一日</button><span>{{page+1}} / {{pages}}</span><button type="button" :disabled="page+1>=pages" @click="page++">下一日</button></nav>
  </template>
  <footer><button type="button" @click="cancel">取消</button><button type="button" class="primary" data-adopt-project-price :disabled="busy||!pending||!!error" @click="pending&&emit('confirm',parseProjectSpotPrices(pending))">采用本次电价</button></footer>
 </section></div>
</template>
<style scoped>
.price-backdrop{position:fixed;inset:0;z-index:120;background:#17394f66;display:grid;place-items:center;padding:1rem}.price-dialog{background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);border-radius:1rem;padding:1.5rem;width:min(74rem,96vw);max-height:92vh;overflow:auto;box-shadow:0 1rem 3rem #17394f33}header,footer,.options,nav{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}header{justify-content:space-between}.entry-switch{display:flex;gap:.5rem}button[aria-pressed=true]{background:var(--yhc-blue-action,#176197);color:#fff}h2{margin:0;font-size:var(--desktop-font-heading)}p{line-height:1.6}.options{margin-top:1rem}.options label{display:flex;align-items:center;gap:.75rem}button,select,input{font:inherit;color:inherit}button,select{min-height:2.75rem;padding:.55rem .9rem;border:1px solid var(--yhc-line,#cadce8);border-radius:.55rem;background:var(--yhc-surface,#fff)}button{cursor:pointer}button:disabled{cursor:default;opacity:.5}button:focus-visible,select:focus-visible,input:focus-visible{outline:3px solid #237cab;outline-offset:2px}.primary{background:var(--yhc-blue-action,#176197);color:white}.drop-zone{display:grid;gap:.75rem;padding:1rem;border:1px dashed #86abc5;border-radius:.65rem;background:#f5f9fc}.drop-zone span{font-size:var(--desktop-font-small);color:var(--yhc-text-muted,#526d80)}.table-scroll{overflow:auto;max-height:23rem}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:.55rem;border:1px solid var(--yhc-line,#dce6ee);text-align:right}th{background:#edf4f8;position:sticky;top:0}td:first-child{text-align:left}.error{color:#ad3030}.warning{color:#94620a}nav{justify-content:center;margin-top:.75rem}footer{justify-content:flex-end;margin-top:1rem}
</style>
