<script setup lang="ts">
import { MAX_PROJECT_FILE_BYTES, MAX_PROJECT_FILE_MIB } from "../../infrastructure/projectFiles";
import { inspectDesktopLoadArchive } from '../../infrastructure/desktopLoadArchive';
import AiLoadRecognition from './AiLoadRecognition.vue';
import {intervalEnabled,receiptSettings,openRecognitionSession,recognitionFileDigest,type RecognitionPort,type RecognitionSession,type RecognitionReceipt} from '../../application/dataRecognitionPlugin';
import {computed,markRaw,nextTick,onBeforeUnmount,ref,shallowRef,useId,watch} from 'vue';
import {decodeHourlyCsv,type HourlyImport,type HourlyImportKind} from '../../application/couplingImports';
import {LoadWorkbookClient,suggestLoadMapping,type WorkbookSummary,type WorkbookPage,type LoadColumnRole,type LoadArchivePreview} from '../../application/loadWorkbookImport';
import type {LoadDetection} from '../../application/loadFormat';
import {formatLoadIssue,loadMinutes,loadUnits,LoadImportError,type LoadDataType,type LoadMinutes,type LoadUnit,type LoadIssue,type LoadConversion} from '../../application/loadIntervalConversion';
import type {ProjectMeteringPoint} from '../../application/couplingTypes';
const props=withDefaults(defineProps<{recognition?:RecognitionPort|undefined;countryCode?:string;projectType?:string;open:boolean;period:{start:string;endExclusive:string};meteringPoint?:ProjectMeteringPoint|null;kind?:HourlyImportKind;preview?:()=>Promise<HourlyImport>;retainFile?:((file:File)=>Promise<void>)|undefined}>(),{kind:'LOAD'});
const emit=defineEmits<{cancel:[];confirm:[value:HourlyImport,confirmedMissing:boolean,receipt?:RecognitionReceipt]}>();
const titleId=useId(),panel=ref<HTMLElement>(),fileInput=ref<HTMLInputElement>(),pending=ref<HourlyImport|null>(null),confirmed=ref(false),busy=ref(false),error=ref('');
const recognition=shallowRef<RecognitionSession|null>(null),recognitionBusy=ref(false),recognitionError=ref('');let recognitionEpoch=0,fileHash:string|null=null;
const climate=computed(()=>props.kind==='CLIMATE'),entry=ref<'MANUAL'|'AI'>('MANUAL');
const meterConfirmed=ref(false);
watch(()=>[props.open,props.meteringPoint?.number,entry.value,pending.value],()=>{meterConfirmed.value=false;});
const needsMeterConfirmation=computed(()=>!climate.value&&!!props.meteringPoint&&!!pending.value&&pending.value.origin!=='GENERATED');
const dataType=ref<LoadDataType>('POWER'),unit=ref<LoadUnit>('kW'),format=ref<'WIDE'|'LONG'>('LONG'),minutes=ref<LoadMinutes>(60),multiplier=ref('1');
const fileName=ref(''),workbook=ref<WorkbookSummary|null>(null),sheet=ref(0),headerLine=ref(1),sourcePageIndex=ref(0),sourcePage=ref<WorkbookPage|null>(null),sourceBusy=ref(false),roles=ref<LoadColumnRole[]>([]),previewPage=ref(0),issues=ref<LoadIssue[]>([]),conversion=ref<LoadConversion|null>(null),busyText=ref('');
const archive=shallowRef<LoadArchivePreview|null>(null);
const notes=ref<string[]>([]);let stated:string|undefined,filling=false;
let generation=0,pageGeneration=0,alive=true,client:LoadWorkbookClient|null=null,timer:ReturnType<typeof setTimeout>|undefined,returnFocus:HTMLElement|null=null;
const missing=computed(()=>Object.values(pending.value?.missingIndexes??{}).reduce((sum,v)=>sum+v.length,0));
const units=computed(()=>loadUnits[dataType.value]);
const intervals=computed(()=>loadMinutes.filter(value=>!recognition.value||intervalEnabled(recognition.value.record.configuration.parameters.load,value)));
const previewRows=computed(()=>pending.value?.timestamps.slice(previewPage.value*50,previewPage.value*50+50).map((stamp,i)=>({stamp,value:pending.value!.series.load_kw?.[previewPage.value*50+i]??null}))??[]);
const previewPages=computed(()=>Math.max(1,Math.ceil((pending.value?.timestamps.length??0)/50)));
const columnRoles=[['IGNORE','不采用'],['DATETIME','日期+时间'],['DATE','日期'],['TIME','时间'],['DATA','数据']] as const;
function stop(){if(timer!==undefined)clearTimeout(timer);timer=undefined;client?.dispose();client=null;pageGeneration++;}
function reset(){recognition.value?.cancel();recognition.value=null;recognitionEpoch++;recognitionBusy.value=false;recognitionError.value='';fileHash=null;generation++;stop();pending.value=null;confirmed.value=false;error.value='';busy.value=false;entry.value='MANUAL';fileName.value='';workbook.value=null;archive.value=null;sourcePage.value=null;roles.value=[];issues.value=[];notes.value=[];conversion.value=null;sourceBusy.value=false;previewPage.value=0;}
watch(()=>[props.open,props.period.start,props.period.endExclusive,props.kind],async()=>{reset();if(props.open){returnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;await nextTick();panel.value?.focus();}else returnFocus?.focus();},{immediate:true});
watch(()=>[props.open,props.countryCode,props.projectType,props.period.start,props.period.endExclusive],async()=>{const ticket=++recognitionEpoch;recognition.value?.cancel();recognition.value=null;recognitionError.value='';if(!props.open||climate.value)return;recognitionBusy.value=true;try{const session=await openRecognitionSession(props.recognition,props.countryCode??'',props.projectType??'','LOAD');if(!alive||!props.open||ticket!==recognitionEpoch){session.cancel();return;}recognition.value=markRaw(session);const r=session.record.configuration.parameters.load;dataType.value=r.defaultType;format.value=r.defaultFormat;minutes.value=r.defaultInterval;}catch(e){if(ticket===recognitionEpoch)recognitionError.value=e instanceof Error?e.message:'暂时无法识别资料。';}finally{if(ticket===recognitionEpoch)recognitionBusy.value=false;}},{immediate:true});
watch(dataType,type=>{if(filling)return;if(!loadUnits[type].includes(unit.value))unit.value=loadUnits[type][0]!;multiplier.value=type==='CUMULATIVE'?stated??'':'1';});
watch(format,()=>{if(!filling&&sourcePage.value)roles.value=suggestLoadMapping(sourcePage.value.header,format.value,recognition.value?.record.configuration.parameters.load.fields);});
watch([dataType,unit,format,minutes,multiplier,roles],()=>scheduleConversion(),{deep:true});
onBeforeUnmount(()=>{alive=false;generation++;stop();returnFocus?.focus();});
function cancel(){reset();emit('cancel');returnFocus?.focus();}
function keydown(e:KeyboardEvent){
 if(e.key==='Escape'){e.preventDefault();cancel();return;}if(e.key!=='Tab')return;
 const items=Array.from(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')??[]),first=items[0],last=items[items.length-1];
 if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.value)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
}
function showError(cause:unknown){issues.value=cause instanceof LoadImportError?cause.issues:[{severity:'ERROR',message:'读取未完成，请核对Excel文件和设置后重试。'}];error.value=issues.value[0]?.message??'';}
async function process(read:()=>Promise<HourlyImport>){
 const ticket=++generation;if(!climate.value){stop();workbook.value=null;archive.value=null;sourcePage.value=null;fileName.value='';issues.value=[];conversion.value=null;}
 pending.value=null;confirmed.value=false;error.value='';busy.value=true;busyText.value='正在读取并核对资料…';
 try{const value=await read();if(alive&&props.open&&ticket===generation)pending.value=value;}
 catch(cause){if(alive&&props.open&&ticket===generation){const raw=cause instanceof Error?cause.message:'';error.value=/业务日期/.test(raw)?'请明确文件中的业务日期和整点小时。':/重复小时/.test(raw)?'文件含重复小时，请核对后重新导入。':'读取未完成，请核对资料与文件格式；原输入已保留。';}}
 finally{if(ticket===generation)busy.value=false;}
}
async function readFile(e:Event){const file=(e.target as HTMLInputElement).files?.[0];if(!file)return;if(climate.value)await process(async()=>{await keepOriginal(file);return decodeHourlyCsv(new Uint8Array(await file.arrayBuffer()),props.kind,props.period);});else await readExcel(file);}
async function keepOriginal(file:File){
 if(file.size>MAX_PROJECT_FILE_BYTES)throw Error(`「${file.name}」超过单个文件 ${MAX_PROJECT_FILE_MIB} MiB 上限。`);
 if(props.retainFile)await props.retainFile(file);
}
async function readExcel(file:File){
 const ticket=++generation;stop();pending.value=null;confirmed.value=false;conversion.value=null;workbook.value=null;archive.value=null;sourcePage.value=null;roles.value=[];issues.value=[];notes.value=[];error.value='';fileName.value=file.name;previewPage.value=0;busy.value=true;busyText.value='正在读取Excel…';
 try{
  const owner=recognition.value;if(!owner)throw Error(recognitionError.value||'资料识别还没有准备好，请稍后重试。');const rules=owner.record.configuration.parameters.load;
  if(/\.zip$/i.test(file.name)) {
   const meter=props.meteringPoint?.number??'';
   const worker=new LoadWorkbookClient(()=>new Worker(new URL('../../application/loadWorkbook.worker.ts',import.meta.url),{type:'module'}),rules);client=worker;
   busyText.value='正在解压，并按表计资产编号转换小时负荷…';
   const {digest,result}=await inspectDesktopLoadArchive(file,meter,props.period,worker);
   if(!alive||!props.open||ticket!==generation||meter!==props.meteringPoint?.number)return;
   await keepOriginal(file);
   if(!alive||!props.open||ticket!==generation||meter!==props.meteringPoint?.number)return;
   fileHash=digest;archive.value=result;conversion.value=result.conversion;pending.value=result.conversion.hourly;issues.value=result.conversion.issues;
   return;
  }
  if(!/\.(xlsx|xls)$/i.test(file.name))throw new LoadImportError([{severity:'ERROR',message:'仅支持Excel（.xlsx、.xls）文件。'}]);
  if(!file.size||file.size>rules.maxFileBytes)throw new LoadImportError([{severity:'ERROR',message:'文件为空或超过32MB。'}]);
  await keepOriginal(file);
  const bytes=await file.arrayBuffer();fileHash=await recognitionFileDigest(bytes);if(!alive||!props.open||ticket!==generation)return;
  const worker=new LoadWorkbookClient(()=>new Worker(new URL('../../application/loadWorkbook.worker.ts',import.meta.url),{type:'module'}),rules);client=worker;
  const value=await worker.read(file.name,bytes);if(!alive||!props.open||ticket!==generation||client!==worker)return;
  workbook.value=value;sheet.value=0;headerLine.value=1;sourcePageIndex.value=0;await readPage(true);
 }catch(cause){if(alive&&props.open&&ticket===generation)showError(cause);}
 finally{if(ticket===generation)busy.value=false;}
}
function drop(e:DragEvent){const files=e.dataTransfer?.files;if(!files?.length)return;if(files.length!==1){generation++;if(timer!==undefined)clearTimeout(timer);timer=undefined;busy.value=false;pending.value=null;confirmed.value=false;showError(new LoadImportError([{severity:'ERROR',message:'每次请选择一个 Excel 或 ZIP 文件。'}]));return;}void readExcel(files[0]!);}
async function fill(found:LoadDetection){
 // One pass: the watchers below would otherwise put the defaults back.
 filling=true;stated=found.multiplier;
 format.value=found.format;roles.value=found.roles;notes.value=found.notes;
 if(found.dataType)dataType.value=found.dataType;
 unit.value=found.unit??(loadUnits[dataType.value].includes(unit.value)?unit.value:loadUnits[dataType.value][0]!);
 if(found.minutes)minutes.value=found.minutes;
 multiplier.value=dataType.value==='CUMULATIVE'?stated??'':'1';
 await nextTick();filling=false;
}
async function readPage(remap=false,findHeader=true){
 const worker=client;if(!worker||!workbook.value)return;const ticket=++pageGeneration;sourceBusy.value=true;
 try{const found=remap?await worker.detect(sheet.value,findHeader?undefined:headerLine.value-1):undefined;if(!alive||!props.open||client!==worker||ticket!==pageGeneration)return;if(found)headerLine.value=found.headerRow+1;const page=await worker.page(sheet.value,sourcePageIndex.value,headerLine.value-1);if(!alive||!props.open||client!==worker||ticket!==pageGeneration)return;sourcePage.value=page;sourcePageIndex.value=page.page;if(remap){stated=undefined;notes.value=[];if(found)await fill(found);else roles.value=suggestLoadMapping(page.header,format.value,recognition.value?.record.configuration.parameters.load.fields);scheduleConversion();}}
 catch(cause){if(alive&&props.open&&client===worker&&ticket===pageGeneration){pending.value=null;busy.value=false;showError(cause);}}
 finally{if(ticket===pageGeneration)sourceBusy.value=false;}
}
function changeSheet(resetHeader=true){generation++;if(timer!==undefined)clearTimeout(timer);timer=undefined;busy.value=false;pending.value=null;confirmed.value=false;conversion.value=null;sourcePage.value=null;sourcePageIndex.value=0;if(resetHeader)headerLine.value=1;void readPage(true,resetHeader);}
function scheduleConversion(){
 if(climate.value||!client||!workbook.value||!sourcePage.value)return;
 const ticket=++generation,worker=client;pending.value=null;conversion.value=null;confirmed.value=false;issues.value=[];error.value='';previewPage.value=0;busy.value=true;busyText.value='正在转换为小时负荷…';if(timer!==undefined)clearTimeout(timer);
 timer=setTimeout(async()=>{timer=undefined;try{
  const result=await worker.convert(sheet.value,{format:format.value,headerRow:headerLine.value-1,roles:[...roles.value]},{dataType:dataType.value,unit:unit.value,minutes:minutes.value,multiplier:multiplier.value},props.period);
  if(alive&&props.open&&client===worker&&ticket===generation){conversion.value=result;pending.value=result.hourly;issues.value=result.issues;}
 }catch(cause){if(alive&&props.open&&client===worker&&ticket===generation)showError(cause);}finally{if(ticket===generation)busy.value=false;}},120);
}
function setRole(index:number,e:Event){roles.value[index]=(e.target as HTMLSelectElement).value as LoadColumnRole;}
function sourcePageMove(offset:number){sourcePageIndex.value+=offset;void readPage();}
function display(value:string|null){if(value===null)return '缺失';const number=Number(value);return Number.isFinite(number)?number.toLocaleString('zh-CN',{maximumFractionDigits:2}):value;}
async function apply(){if(busy.value||error.value||!pending.value||pending.value.requiresConfirmation&&!confirmed.value||needsMeterConfirmation.value&&!meterConfirmed.value)return;const value=pending.value;if(climate.value||value.origin==='GENERATED'){emit('confirm',value,confirmed.value);return;}const session=recognition.value;if(!session)return;const ticket=generation;busy.value=true;try{const receipt=await session.receipt(value,{kind:'FILE',fileName:fileName.value,fileSha256:fileHash,sheetName:workbook.value?.sheets[sheet.value]?.name??null,settings:archive.value?null:receiptSettings({format:format.value,headerRow:headerLine.value-1,roles:[...roles.value],dataType:dataType.value,unit:unit.value,minutes:minutes.value,multiplier:multiplier.value.trim(),period:{...props.period}})});if(alive&&props.open&&ticket===generation)emit('confirm',value,confirmed.value,receipt);}catch(e){if(ticket===generation)error.value=e instanceof Error?e.message:'采用前核对未完成，原输入已保留。';}finally{if(ticket===generation)busy.value=false;}}
</script>
<template>
 <div v-if="open" class="import-backdrop" @keydown="keydown">
  <section ref="panel" class="import-dialog" :class="{'load-dialog':!climate}" role="dialog" aria-modal="true" :aria-labelledby="titleId" tabindex="-1">
   <header><h2 :id="titleId">{{climate?'气候数据导入':'负荷数据录入'}}</h2><div v-if="!climate" class="entry-switch"><button type="button" data-entry-manual :aria-pressed="entry==='MANUAL'" @click="entry='MANUAL'">手动录入</button><button type="button" data-entry-ai data-desktop-only="负荷 AI 识别" :aria-pressed="entry==='AI'" @click="entry='AI'">AI识别</button></div><button type="button" aria-label="关闭" @click="cancel">×</button></header>
   <p v-if="meteringPoint&&!climate">测算计量点 {{meteringPoint.name}} · {{meteringPoint.number}}</p>
   <AiLoadRecognition v-if="!climate && entry==='AI'" :session="recognition" :period="period" :metering-point="meteringPoint??null"
     :key="[countryCode, projectType, recognition?.record.releaseId].join(':')"
     :availability-message="recognitionBusy ? '正在读取负荷导入规则…' : recognitionError"
     :retain-file="keepOriginal" @back="entry='MANUAL'" @adopt="(value, confirmedMissing, receipt) => emit('confirm', value, confirmedMissing, receipt)" />
   <template v-if="climate">
    <p>仅用于本次测算，不修改原项目或个人设置。</p><p>业务期间：{{period.start}} 至 {{period.endExclusive}}（不含结束日）。使用文件中的业务日期和小时。</p>
    <label class="file-label">选择 UTF-8 小时 CSV<input type="file" accept=".csv,text/csv" :disabled="busy" @change="readFile"/></label>
    <details><summary>查看文件列名</summary><p>timestamp,ghi_w_m2,dhi_w_m2,wind_speed_m_s,temperature_c,rh_pct</p><p>气候文件可以只含部分数据列，其余沿用原来的资料。</p><p>时间示例：{{period.start}}T08:00:00。每行一小时，不移动时刻。</p></details>
    <p v-if="busy" role="status">{{busyText}}</p><p v-if="error" role="alert" class="error">{{error}}</p>
    <p v-if="pending">已读取 {{pending.sourceRows}} 个小时的数据行。<span v-if="pending.droppedLeapRows">已按规则略去 {{pending.droppedLeapRows}} 行闰日数据。</span></p>
    <label v-if="pending?.requiresConfirmation" class="confirmation"><input v-model="confirmed" type="checkbox" data-confirm-missing/>已知有 {{missing}} 项小时数据缺失，同意本次测算按 0 处理。</label>
   </template>
   <template v-else>
    <p v-if="recognitionBusy" role="status">正在准备资料识别…</p><p v-if="recognitionError" role="alert" class="error">{{recognitionError}}</p><div v-if="!archive" class="load-options" data-load-options>
     <label>负荷数据类型<select v-model="dataType" data-load-type><option v-if="!recognition||recognition.record.configuration.parameters.load.inputTypes.includes('CUMULATIVE')" value="CUMULATIVE">累计电量读数</option><option v-if="!recognition||recognition.record.configuration.parameters.load.inputTypes.includes('POWER')" value="POWER">实时有功功率</option><option v-if="!recognition||recognition.record.configuration.parameters.load.inputTypes.includes('ENERGY')" value="ENERGY">每段用电量</option></select></label>
     <label>单位<select v-model="unit" data-load-unit><option v-for="u in units" :key="u" :value="u">{{u}}</option></select></label>
     <label>数据格式<select v-model="format" data-load-format><option v-if="!recognition||recognition.record.configuration.parameters.load.formats.includes('WIDE')" value="WIDE">横排格式</option><option v-if="!recognition||recognition.record.configuration.parameters.load.formats.includes('LONG')" value="LONG">竖排格式</option></select></label>
     <label>数据时间<select v-model="minutes" data-load-interval><option v-for="value in intervals" :key="value" :value="value">{{value===60?'1小时':value+'分钟'}}</option></select></label>
     <label>倍率<input v-model="multiplier" data-load-multiplier inputmode="decimal" :disabled="dataType==='ENERGY'"/></label>
    </div>
    <p class="period-note">业务期间：{{period.start}} 至 {{period.endExclusive}}（不含结束日），按区间开始时间归属。</p>
    <div class="load-columns">
     <section class="load-source" aria-label="Excel原始资料">
      <div class="drop-zone" data-load-drop @dragover.prevent @drop.prevent="drop"><span :title="fileName">{{fileName||'将负荷 Excel 或 ZIP 拖到这里'}}</span><button type="button" :disabled="recognitionBusy||!recognition" @click="fileInput?.click()">选择 Excel 或 ZIP</button><input ref="fileInput" hidden type="file" accept=".xlsx,.xls,.zip" aria-label="选择负荷 Excel 或 ZIP" @change="readFile"/></div>
      <div v-if="workbook" class="source-controls"><label>工作表<select v-model="sheet" :disabled="sourceBusy" @change="changeSheet()"><option v-for="(s,i) in workbook.sheets" :key="i" :value="i">{{s.name}}</option></select></label><label>表头行<input v-model.number="headerLine" type="number" min="1" :max="workbook.sheets[sheet]?.rows||1" @change="changeSheet(false)"/></label></div>
      <div v-if="sourcePage" class="table-scroll raw-table"><table><thead><tr><th scope="col">行</th><th v-for="(cell,i) in sourcePage.header" :key="i" scope="col"><select :data-load-column="i" :aria-label="'第'+(i+1)+'列内容'" :value="roles[i]??'IGNORE'" @change="setRole(i,$event)"><option v-for="[id,label] in columnRoles" :key="id" :value="id">{{label}}</option></select><span :title="cell.text">{{cell.text||'第'+(i+1)+'列'}}</span></th></tr></thead><tbody><tr v-for="row in sourcePage.rows" :key="row.rowNumber"><th scope="row">{{row.rowNumber}}</th><td v-for="(cell,i) in row.cells" :key="i" :title="cell.text">{{cell.text}}</td></tr></tbody></table></div>
      <p v-else-if="archive">已解压 {{archive.files}} 份工作簿，识别到 {{archive.meters.length}} 个表计。当前仅采用 {{meteringPoint?.number}} 的 {{archive.source.minutes}} 分钟采样。</p>
      <p v-else class="empty">Excel 可手动选列。含表计资产编号的负荷 ZIP 会自动匹配当前计量点。</p>
      <div v-if="sourcePage" class="paging"><button type="button" :disabled="sourceBusy||sourcePage.page===0" @click="sourcePageMove(-1)">上一页</button><span>{{sourcePage.page+1}} / {{sourcePage.totalPages}}</span><button type="button" :disabled="sourceBusy||sourcePage.page+1>=sourcePage.totalPages" @click="sourcePageMove(1)">下一页</button></div>
      <button v-if="preview" type="button" data-import-preview class="generate-button" :disabled="busy" @click="process(preview!)">按用电信息生成负荷</button>
     </section>
     <section class="load-result" data-load-result aria-label="小时负荷预览">
      <h3>小时负荷预览</h3><p v-if="busy" role="status">{{busyText}}</p><p v-if="error&&!issues.length" role="alert" class="error">{{error}}</p>
      <ul v-if="notes.length" class="issues" role="status" data-load-notes><li v-for="note in notes" :key="note">{{note}}</li></ul>
      <ul v-if="issues.length" class="issues" :class="{error:!!error}" :role="error?'alert':'status'"><li v-for="(issue,i) in issues.slice(0,20)" :key="i">{{formatLoadIssue(issue)}}</li><li v-if="issues.length>20">另有{{issues.length-20}}项，请核对原始记录。</li></ul>
      <template v-if="pending"><div class="result-summary"><span>有效小时：{{pending.timestamps.length-missing}}</span><span>缺失小时：{{missing}}</span><span v-if="conversion">用电量：{{display(conversion.hourlyEnergyKwh)}} kWh</span></div>
       <label v-if="pending.requiresConfirmation" class="confirmation"><input v-model="confirmed" type="checkbox" data-confirm-missing/>已知{{missing}}小时缺失，同意本次测算按 0 处理。</label>
       <p v-if="conversion?.endLabelled" class="period-note">原表写的是每段的结束时间，已换算成开始时间。</p>
       <p v-if="pending.droppedLeapRows">已略去{{pending.droppedLeapRows}}条闰日小时记录，不转移电量。</p>
       <div class="table-scroll result-table"><table><thead><tr><th scope="col">业务日期</th><th scope="col">时间</th><th scope="col">负荷（kW）</th></tr></thead><tbody><tr v-for="row in previewRows" :key="row.stamp"><td>{{row.stamp.slice(0,10)}}</td><td>{{row.stamp.slice(11,16)}}</td><td :class="{missing:row.value===null}">{{display(row.value)}}</td></tr></tbody></table></div>
       <div class="paging"><button type="button" :disabled="previewPage===0" @click="previewPage--">上一页</button><span>{{previewPage+1}} / {{previewPages}}</span><button type="button" :disabled="previewPage+1>=previewPages" @click="previewPage++">下一页</button></div>
      </template><p v-else-if="!busy&&!issues.length&&!error" class="empty">选好文件和对应的列后，在这里预览结果。</p>
     </section>
    </div>
   </template>
   <label v-if="entry==='MANUAL'&&needsMeterConfirmation" class="confirmation"><input v-model="meterConfirmed" type="checkbox" data-load-meter-confirm>已核对负荷曲线属于当前计量点。</label>
   <footer v-if="climate||entry==='MANUAL'"><button type="button" data-import-cancel @click="cancel">取消</button><button type="button" data-import-apply :disabled="busy||!!error||!pending||(pending.requiresConfirmation&&!confirmed)||(needsMeterConfirmation&&!meterConfirmed)" @click="apply">采用本次数据</button></footer>
  </section>
 </div>
</template>
<style scoped>
.import-backdrop{position:fixed;inset:0;z-index:120;background:#09203370;display:grid;place-items:center;padding:1rem}.import-dialog{background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);border:1px solid var(--yhc-line,#dce6ee);border-radius:1rem;padding:1.5rem;width:min(42rem,100%);box-sizing:border-box;max-height:90vh;overflow:auto;box-shadow:0 1rem 3rem #06203330}header,footer{display:flex;gap:1rem;align-items:center;justify-content:space-between;flex-shrink:0}h2{margin:0;font-size:var(--desktop-font-section)}h3{margin:0 0 1rem;font-size:var(--desktop-font-subheading)}p{line-height:1.6;color:var(--yhc-text-muted,#526d80)}button,input,select,textarea{font:inherit;color:inherit;box-sizing:border-box}button{padding:.6rem .9rem;border:1px solid var(--yhc-line,#cadce8);border-radius:.6rem;background:var(--yhc-surface,#fff);cursor:pointer;min-height:2.6rem}:is(button,input,select,textarea,summary,.table-scroll):focus-visible{outline:3px solid #237cab;outline-offset:2px}button:disabled{opacity:.5;cursor:not-allowed}footer{margin-top:1rem;justify-content:flex-end}footer button:last-child,.entry-switch button[aria-pressed=true]{background:var(--yhc-blue-action,#176197);color:#fff}.file-label{display:grid;gap:.5rem;margin-block:1rem}.confirmation{display:flex;gap:.6rem;align-items:flex-start;line-height:1.6;padding:.7rem;background:#f0f6fa;border-radius:.6rem;font-size:var(--desktop-font-caption)}.confirmation input{margin-top:.3rem;flex:0 0 auto}.error{color:#b52d36}details{margin-block:1rem}summary{cursor:pointer}
.load-dialog{width:min(78rem,100%);height:90vh;display:flex;flex-direction:column;overflow:hidden}.entry-switch{display:flex;gap:.5rem}.load-options{display:grid;grid-template-columns:2fr 1fr 1.2fr 1.2fr 1fr;gap:1rem;margin-top:1.5rem;flex-shrink:0}.load-options label,.source-controls label{display:grid;gap:.4rem;min-width:0}select,input:not([type=checkbox]){width:100%;min-width:0;border:1px solid var(--yhc-line,#cadce8);border-radius:.5rem;padding:.55rem .65rem;background:var(--yhc-surface,#fff);min-height:2.7rem}.period-note{font-size:var(--desktop-font-caption);margin:.65rem 0 1rem}.load-columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:1rem;min-height:0;flex:1}.load-columns>section{min-width:0;min-height:0;border:1px solid var(--yhc-line,#dce6ee);border-radius:.65rem;padding:1rem;display:flex;flex-direction:column;overflow:auto}.drop-zone{display:flex;align-items:center;justify-content:space-between;gap:.5rem;border:1px dashed var(--yhc-line,#9ab6c9);border-radius:.5rem;padding:.8rem;background:var(--yhc-surface-tint,#f4f8fb)}.drop-zone span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.drop-zone button{flex-shrink:0}.source-controls{display:grid;grid-template-columns:2fr 1fr;gap:.6rem;margin-block:.75rem}.table-scroll{overflow:auto;min-height:0;border:1px solid var(--yhc-line,#dce6ee)}table{border-collapse:collapse;width:100%;font-size:var(--desktop-font-caption);font-variant-numeric:tabular-nums}th,td{border:1px solid var(--yhc-line,#dce6ee);padding:.4rem .55rem;text-align:center;white-space:nowrap}thead{position:sticky;top:0;z-index:1}th{background:#edf4f8}.raw-table{flex:1}.raw-table th span{display:block;max-width:11rem;overflow:hidden;text-overflow:ellipsis;margin-top:.4rem}.raw-table select{min-width:7rem;font-size:inherit}.raw-table td{max-width:14rem;overflow:hidden;text-overflow:ellipsis}.paging{display:flex;align-items:center;justify-content:center;gap:.6rem;margin-top:.65rem;font-size:var(--desktop-font-caption)}.paging button{font-size:inherit;padding:.3rem .6rem;min-height:2rem}.empty{padding:1rem;text-align:center;margin-block:auto}.generate-button{margin-top:1rem;align-self:flex-start}.result-summary{display:flex;gap:.4rem 1rem;flex-wrap:wrap;font-size:var(--desktop-font-caption);margin-bottom:.75rem}.result-table{flex:1;margin-top:.75rem}.missing{color:var(--yhc-text-muted,#526d80);background:#f4f6f8}.issues{padding-left:1.1rem;font-size:var(--desktop-font-caption);line-height:1.5;max-height:8rem;overflow:auto;margin:.3rem 0 1rem;color:#805c16}.issues.error{color:#b52d36}.ai-dialog{min-height:0;flex:1;display:flex;flex-direction:column;gap:1rem;padding-block:1.5rem}.ai-composer{display:flex;gap:.75rem;margin-top:auto}.ai-composer textarea{flex:1;min-height:8rem;resize:none;border:1px solid var(--yhc-line,#cadce8);border-radius:.5rem;padding:1rem}.ai-dialog>button{align-self:flex-end}@media(max-width:55rem){.load-options{grid-template-columns:repeat(3,minmax(0,1fr));gap:.6rem}.load-columns{grid-template-columns:1fr;overflow:auto}.load-columns>section{min-height:22rem;overflow:visible}.table-scroll{max-height:22rem;flex:initial}.entry-switch{gap:.2rem}.entry-switch button{padding:.4rem .5rem}}@media(max-height:40rem){.load-dialog{overflow:auto;display:block}.load-columns{min-height:22rem}}
</style>
