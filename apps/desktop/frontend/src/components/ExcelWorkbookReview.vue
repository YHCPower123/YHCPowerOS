<script setup lang="ts">
import {computed,ref} from 'vue';
import type {ExcelContentReview} from '../application/excelWorkbookContent';
import type {WorkbookAdoptionReview} from '../application/excelStatisticsStaging';
import {projectConversationMessage} from '../application/projectConversationPresentation';
const props=defineProps<{review:ExcelContentReview;project:boolean;busy:boolean;factory?:boolean;adoptions?:Record<string,WorkbookAdoptionReview>|undefined}>();
const emit=defineEmits<{stage:[id:string,confirm:boolean];close:[]}>();
const acknowledged=ref<Record<string,boolean>>({});
const dataCandidates=computed(()=>props.review.candidates.filter(c=>c.kind!=='LOAD'));
const loadCandidates=computed(()=>props.review.candidates.filter(c=>c.kind==='LOAD'&&!c.duplicateOf));
const loadCoverage=computed(()=>{
 const months=[...new Set(loadCandidates.value.flatMap(c=>c.samples.map(s=>s.timestamp.slice(0,7))))].sort();
 const label=(value:string)=>value.slice(0,4)+'年'+Number(value.slice(5))+'月';
 return months.length?(months.length===1?label(months[0]!):label(months[0]!)+'至'+label(months.at(-1)!)):'';
});
const loadNotice=computed(()=>{
 const loads=loadCandidates.value,messages:string[]=[];
 if(loads.some(c=>c.scope==='FACTORY_AGGREGATE'))messages.push('负荷属于全厂合计，不能分摊到单个计量点，请核对项目范围。');
 else if(loads.some(c=>c.scope!=='METER'))messages.push('负荷所属项目和计量点尚未确认。');
 if(loads.some(c=>c.overlaps.length))messages.push('存在重复时段，请核对采用哪一份，避免重复计算。');
 const months=[...new Set(loads.flatMap(c=>c.samples.map(s=>s.timestamp.slice(0,7))))].sort();
 const number=(m:string)=>Number(m.slice(0,4))*12+Number(m.slice(5));
 if(months.some((m,i)=>i>0&&number(m)!==number(months[i-1]!)+1))messages.push('负荷月份不连续，缺少的月份尚未补齐。');
 return messages.join('');
});
const labels={LOAD:'实测负荷',ENERGY:'月度电量',PRICE:'分时电价',BILL:'电量与费用',COST:'费用统计',UNKNOWN:'待核对资料'};
function canStage(c:ExcelContentReview['candidates'][number]){
 return props.project&&!props.busy&&!props.factory&&c.scope!=='FACTORY_AGGREGATE'&&['ENERGY','PRICE','BILL'].includes(c.kind)&&!c.duplicateOf&&(!c.overlaps.length||acknowledged.value[c.id])&&props.adoptions?.[c.id]?.status!=='SAVING';
}
</script>
<template>
 <section v-if="dataCandidates.length||loadCandidates.length&&!factory" class="excel-review" aria-label="补充项目资料">
  <header><h2>项目资料</h2><button type="button" class="quiet" data-workbook-close :disabled="busy" @click="emit('close')">收起</button></header>
  <p v-if="factory" class="warning" role="status">负荷为全厂合计，不能分摊到单个计量点。</p>
  <p v-if="loadCandidates.length&&!factory">负荷资料已读取<span v-if="loadCoverage">，覆盖 {{loadCoverage}}</span>。{{loadNotice}}</p>
  <article v-for="c in dataCandidates" :key="c.id" :data-excel-candidate="c.id">
   <div class="heading"><h3>{{labels[c.kind]}}</h3><span v-if="c.duplicateOf" class="tag">重复资料，未重复计入</span><span v-else-if="c.rows.length" class="tag">{{c.rows.length}} 个月</span></div>
   <p v-if="c.scope==='FACTORY_AGGREGATE'&&!factory" class="warning">全厂合计，不能分摊到单个计量点。</p>
   <p v-if="c.identity.meterNumbers.length">计量点 {{c.identity.meterNumbers.join('、')}}</p>
   <p v-if="c.overlaps.length" class="warning">部分月份与其他资料重复，请核对后选用，避免重复计算。</p>
   <details><summary>查看数据</summary>
    <p class="source">{{c.source.fileName}} · {{c.source.sheet}}</p>
    <p v-for="issue in c.issues" :key="issue" class="warning">{{projectConversationMessage(issue)}}</p>
    <div class="preview" v-if="c.samples.length"><table><thead><tr><th>原始时间</th><th>原数值 {{c.originalUnit}}</th></tr></thead>
     <tbody><tr v-for="s in c.samples.slice(0,8)" :key="s.row+':'+s.column"><td>{{s.timestamp}}</td><td>{{s.value??'—'}}</td></tr></tbody></table><p>仅显示前 8 条；缺值保留为「—」，未变成 0。</p></div>
    <div class="preview" v-if="c.rows.length"><table><thead><tr><th>账期</th><th>总量 kWh</th><th v-for="b in ['尖','峰','平','谷','深谷']" :key="b">{{b}} kWh / 元每kWh</th><th>费用 元</th></tr></thead>
     <tbody><tr v-for="r in c.rows.slice(0,12)" :key="r.row"><td>{{r.month}}</td><td>{{r.totalKwh??'—'}}</td><td v-for="(_,i) in r.bandKwh" :key="i">{{r.bandKwh[i]??'—'}} / {{r.bandPrices[i]??'—'}}</td><td>{{r.cost??'—'}}</td></tr></tbody></table><p>预览前 12 条；费用只供核对，不会用于测算。</p></div>
   </details>
   <template v-if="adoptions?.[c.id]">
    <p role="status" :class="{warning:adoptions[c.id]?.status==='ERROR'}">{{projectConversationMessage(adoptions[c.id]?.message??'')}}</p>
    <template v-if="adoptions[c.id]?.status==='REVIEW'">
     <p>以下数据与项目已有内容不同，请确认是否更新。</p>
     <div class="preview"><table><thead><tr><th>月份</th><th>项目</th><th>已有值</th><th>本次值</th><th>单位</th></tr></thead><tbody><tr v-for="(edit,i) in adoptions[c.id]!.edits.filter(e=>e.status==='CONFLICT')" :key="i"><td>{{edit.month}}</td><td>{{edit.label}}</td><td>{{edit.previous??'—'}}</td><td>{{edit.value}}</td><td>{{edit.unit}}</td></tr></tbody></table></div>
     <button type="button" data-workbook-confirm :disabled="!canStage(c)" @click="emit('stage',c.id,true)">确认更新</button>
    </template>
    <button v-if="adoptions[c.id]?.status==='ERROR'" type="button" :disabled="!canStage(c)" @click="emit('stage',c.id,false)">重试</button>
   </template>
   <template v-else-if="!c.duplicateOf&&['ENERGY','PRICE','BILL'].includes(c.kind)&&!factory&&c.scope!=='FACTORY_AGGREGATE'">
    <p v-if="!project">请选择要补充的项目。</p>
    <label v-if="c.overlaps.length"><input type="checkbox" v-model="acknowledged[c.id]" :disabled="busy">已核对重复月份，仅采用这份资料，不相加</label>
    <button type="button" data-workbook-review :disabled="!canStage(c)" @click="canStage(c)&&emit('stage',c.id,false)">补充到当前计量点</button>
   </template>
   <p v-else-if="c.kind==='UNKNOWN'||c.kind==='COST'" class="warning">这份资料还需核对，请补充说明或在电费单中录入已确认的内容。</p>
  </article>
 </section>
</template>
<style scoped>
.excel-review{margin-block:.6rem;padding:1rem 1.2rem;border:1px solid var(--approved-line);border-radius:14px;background:white;color:#17374d}.excel-review header,.heading{display:flex;align-items:center;justify-content:space-between;gap:.75rem}.excel-review h2{font-size:1.1em;margin:0}.excel-review h3{font-size:1em;margin:0}.excel-review article{padding:.85rem 0;border-top:1px solid var(--approved-line);margin-top:.65rem}.excel-review p{font-size:.9em;font-weight:400;overflow-wrap:anywhere;margin:.5rem 0}.tag,.source{color:#5b7180;font-size:.82em}.warning{color:#855018}.preview{overflow:auto;max-height:20rem;margin:.65rem 0}.preview table{border-collapse:collapse;font-size:.85em;width:100%}.preview th,.preview td{border:1px solid var(--approved-line);padding:.45rem;white-space:nowrap;text-align:center}label{display:flex;align-items:center;gap:.4rem;margin:.6rem 0}button{font:inherit;background:#155b8d;color:#fff;border:1px solid #155b8d;border-radius:8px;padding:.5rem .75rem;margin-top:.5rem;min-height:40px}button.quiet{background:white;color:#36556a;border:0;margin:0}button:disabled{opacity:.5}summary{cursor:pointer;color:#245d8a;font-size:.9em;padding:.35rem 0}
button[data-workbook-confirm],button[data-workbook-review]{display:block;margin-inline-start:auto}
</style>
