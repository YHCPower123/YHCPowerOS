<script setup lang="ts">
import { computed,onBeforeUnmount,ref,watch } from 'vue';
import { errorText } from '../lib/errorText';
import { downloadResidentialTemplate,previewResidentialWorkbook,listResidentialImports,getResidentialImport,confirmResidentialImport,type ImportReceipt,type ImportSummary,type ImportItem } from '../api/residentialImport';
const props=defineProps<{countryCode:string;blocked?:boolean}>();
const emit=defineEmits<{busy:[value:boolean];imported:[]}>();
const receipt=ref<ImportReceipt|null>(null),history=ref<ImportSummary[]>([]),message=ref(''),busy=ref(false);
const selected=ref<string[]>([]),acknowledged=ref<string[]>([]);
let generation=0;const stopped=ref(false);
const labels={ADD:'新增',UPDATE:'更新',SKIP:'同值跳过',HOLD:'待处理'};
const states:Record<string,string>={PREVIEW:'待确认',RUNNING:'已确认，可继续',PARTIAL:'部分完成，可继续',COMPLETED:'所选条目已完成',PENDING:'待导入',VERIFIED:'已导入并核对',SKIPPED:'同值跳过',HOLD:'待处理'};
const chosen=computed(()=>receipt.value?.items.filter(i=>selected.value.includes(i.groupId))??[]);
const canConfirm=computed(()=>!busy.value&&!props.blocked&&receipt.value?.status!=='COMPLETED'&&chosen.value.length>0&&chosen.value.every(i=>i.action!=='UPDATE'||acknowledged.value.includes(i.groupId)));
watch(busy,value=>emit('busy',value),{flush:'sync'});
function adopt(value:ImportReceipt){receipt.value=value;selected.value=value.confirmation?.groupIds??value.items.filter(i=>i.action==='ADD').map(i=>i.groupId);acknowledged.value=value.confirmation?.updateGroupIds??[];}
watch(()=>props.countryCode,async country=>{const token=++generation;stopped.value=true;receipt.value=null;history.value=[];selected.value=[];acknowledged.value=[];message.value='';busy.value=false;
 try{const values=await listResidentialImports(country);if(token===generation)history.value=values;}catch(e){if(token===generation)message.value=errorText(e);}
},{immediate:true});
async function download(){if(busy.value)return;const token=generation;busy.value=true;message.value='';try{const blob=await downloadResidentialTemplate(props.countryCode);if(token!==generation)return;const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='居民电价标准导入模板V1.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){if(token===generation)message.value=errorText(e);}finally{if(token===generation)busy.value=false;}}
async function upload(event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file||busy.value||props.blocked)return;
 if(!/\.xlsx$/i.test(file.name)){message.value='请上传下载模板填写后的.xlsx文件。';return;}
 if(file.size>8*1024*1024){message.value='Excel文件超过8MiB上限。';return;}
 const token=generation;busy.value=true;message.value='';receipt.value=null;
 try{const value=await previewResidentialWorkbook(props.countryCode,file);if(token===generation)adopt(value);}catch(e){if(token===generation)message.value=errorText(e);}finally{if(token===generation)busy.value=false;}
}
async function resume(id:string){if(busy.value||props.blocked)return;const token=generation;busy.value=true;message.value='';try{const value=await getResidentialImport(props.countryCode,id);if(token===generation){adopt(value);if(value.items.some(i=>i.status==='VERIFIED'))emit('imported');}}catch(e){if(token===generation)message.value=errorText(e);}finally{if(token===generation)busy.value=false;}}
async function confirm(){if(!canConfirm.value||!receipt.value)return;const token=generation,country=props.countryCode,id=receipt.value.batchId;
 const approval=receipt.value.confirmation??{previewSha256:receipt.value.previewSha256,groupIds:[...selected.value],updateGroupIds:chosen.value.filter(i=>i.action==='UPDATE').map(i=>i.groupId)};
 stopped.value=false;busy.value=true;message.value='';
 try{do{const value=await confirmResidentialImport(country,id,approval);if(token!==generation)return;adopt(value);
   if(value.status==='COMPLETED')break;
   if(value.status==='PARTIAL'){message.value='部分条目未完成；已完成的数据已保存，可读取进度后继续。';break;}
  }while(!stopped.value);
 }catch(e){if(token===generation)message.value=errorText(e)+' 已确认的进度保存在后台，请读取进度后继续。';}
 finally{if(token===generation){busy.value=false;if(receipt.value?.items.some(i=>i.status==='VERIFIED'))emit('imported');try{const recent=await listResidentialImports(country);if(token===generation)history.value=recent;}catch{/* Receipt remains available. */}}}
}
const fieldNames:Record<string,string>={countryCode:'国家',displayName:'居民方案',effectiveFromMonth:'生效月份',effectiveToMonthExclusive:'结束月份（不含）',cycle:'阶梯周期',kind:'类型',anchorMonthDay:'周期锚点',boundaryDescription:'周期说明',seasons:'季节',seasonId:'季节名称',applicability:'季节范围',months:'月份',startMonthDay:'开始月日',endMonthDayExclusive:'结束月日（不含）',tiers:'阶梯',lowerExclusiveKwh:'下界kWh（不含）',upperInclusiveKwh:'上界kWh（含）',allDayPrice:'不分时价',prices:'时段价格',PEAK:'峰',FLAT:'平',VALLEY:'谷',periods:'时段',intervals:'区间',startMinute:'开始分钟',endMinute:'结束分钟',status:'状态',value:'值',currency:'币种',energyUnit:'价格单位',taxTreatment:'税口径'};
const valueNames:Record<string,string>={KNOWN:'已知',UNKNOWN:'未知',NOT_APPLICABLE:'不适用',ALL_YEAR:'全年',MONTHS:'月份集合',DATE_RANGE:'年内区间',CALENDAR_YEAR:'自然年',METERING_YEAR:'计量年',BILLING_MONTH:'账单月',INCLUDED:'含税',EXCLUDED:'不含税',CN:'中国',VN:'越南'};
function field(path:string){return path.split('/').filter(Boolean).map((v,i)=>/^\d+$/.test(v)?(i===0?`第${Number(v)+1}政策`:`第${Number(v)+1}项`):(fieldNames[v]??v)).join(' / ');}
function value(v:unknown):string{if(v===null||v===undefined)return '—';if(Array.isArray(v))return v.map(value).join('、');if(typeof v==='object')return Object.entries(v as Record<string,unknown>).map(([k,x])=>`${fieldNames[k]??k}：${value(x)}`).join('；');return valueNames[String(v)]??String(v);}
function visibleChanges(item:ImportItem){return item.changes.filter(c=>!/(priceAreaObjectId|priceAreaReleaseId|priceAreaReferences|schemeCode|voltageBand|usePurpose)/.test(c.fieldPath));}
onBeforeUnmount(()=>{stopped.value=true;++generation;emit('busy',false);});
</script>

<template>
<section class="resident-import" aria-label="居民电价Excel导入">
 <h3>导入居民电价表</h3>
 <p>在一张表里填写地区、方案、月份、季节和阶梯价格。上传后先预览，确认后才会保存。</p>
 <div class="import-actions"><button :disabled="busy" @click="download">下载标准Excel模板</button><label>上传.xlsx <input type="file" accept=".xlsx" :disabled="busy||blocked" @change="upload"></label></div>
 <p v-if="blocked">请先保存或处理当前居民表的修改，再导入。</p><p role="status" aria-live="polite">{{ message }}</p>
 <template v-if="receipt">
  <p class="import-counts">新增 {{ receipt.counts.ADD }} 组 · 更新 {{ receipt.counts.UPDATE }} 组 · 同值跳过 {{ receipt.counts.SKIP }} 组 · 待处理 {{ receipt.counts.HOLD }} 组</p>
  <p>{{ states[receipt.status] }}。完成 {{ receipt.items.filter(i=>i.status==='VERIFIED').length }} 组；待处理的不影响其他内容。</p>
  <div class="import-items">
   <article v-for="item in receipt.items" :key="item.groupId" class="import-item">
    <div><label v-if="item.action==='ADD'||item.action==='UPDATE'"><input v-model="selected" type="checkbox" :value="item.groupId" :data-select="item.groupId" :disabled="busy||Boolean(receipt.confirmation)">{{ labels[item.action] }}</label><strong v-else>{{ labels[item.action] }}</strong> {{ item.region }} · {{ item.scheme }} · {{ item.fromMonth }} 至 {{ item.toMonthExclusive??'持续有效' }} <span>{{ states[item.status] }}</span></div>
    <p v-for="(issue,index) in item.issues" :key="index" class="import-issue">{{ issue.sheet }} {{ issue.row?`第${issue.row}行`:'' }} {{ issue.column }}：{{ issue.message }}</p>
    <p v-if="item.error" class="import-issue">{{ item.error.message }}</p>
    <details v-if="visibleChanges(item).length"><summary>{{ item.action==='UPDATE'?'查看现有值与导入值差异':'查看导入内容' }}</summary><table><thead><tr><th>字段</th><th>现有值</th><th>导入值</th></tr></thead><tbody><tr v-for="change in visibleChanges(item)" :key="change.fieldPath"><td>{{ field(change.fieldPath) }}</td><td>{{ value(change.before) }}</td><td>{{ value(change.after) }}</td></tr></tbody></table></details>
    <p v-else-if="item.action==='UPDATE'&&item.changes.length">价区关联已更新，居民价格和政策月份不变。</p>
    <label v-if="item.action==='UPDATE'&&selected.includes(item.groupId)"><input v-model="acknowledged" type="checkbox" :value="item.groupId" :data-ack="item.groupId" :disabled="busy||Boolean(receipt.confirmation)">已核对差异，同意更新这组现有值</label>
   </article>
  </div>
  <div class="import-actions"><button data-confirm-import :disabled="!canConfirm" @click="confirm">{{ receipt.confirmation?'继续已确认的导入':'确认导入所选条目' }}</button><button v-if="busy" @click="stopped=true">完成本组后暂停</button><button :disabled="busy||blocked" @click="resume(receipt.batchId)">读取保存进度</button></div>
 </template>
 <details v-if="history.length"><summary>最近导入记录</summary><ul><li v-for="batch in history" :key="batch.batchId">{{ batch.createdAt.slice(0,10) }} · {{ states[batch.status] }} <button :data-resume="batch.batchId" :disabled="busy||blocked" @click="resume(batch.batchId)">查看或继续</button></li></ul></details>
</section>
</template>

<style scoped>
.resident-import{border:1px solid #cbd5e1;border-radius:8px;padding:16px;margin:12px 0;background:#f8fafc}.import-actions{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.import-counts{font-weight:600}.import-items{max-height:55vh;overflow:auto}.import-item{border-top:1px solid #dbe2ea;padding:12px 0}.import-item span{margin-left:8px;color:#456}.import-issue{color:#9a3412}table{border-collapse:collapse;width:100%;margin:8px 0;font-size:13px}th,td{border:1px solid #dbe2ea;padding:6px;text-align:left;overflow-wrap:anywhere}summary{cursor:pointer;padding:6px 0}button,input{font:inherit}button{padding:6px 10px}h3{margin-top:0}
</style>
