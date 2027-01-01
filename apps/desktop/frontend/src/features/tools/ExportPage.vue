<script setup lang="ts">
import {computed,ref,toRef} from 'vue'
import {proposalPort} from '../proposals/proposalModels'
import {readingText} from './energyDisplay'
import {daysBack,useRange} from './energyDays'
import {dayStart} from './operations'
import {dayBeside} from './pvForecast'
import {contents,dayText,daysFrom,exportFile,fileName,notesOf,sheetsOf,steps,type Content,type Step} from './runExport'
import type {Company} from './energyScope'
/** 数据导出: which days, which figures and how fine, with a look at the file before it is made. */
const props=defineProps<{companies:Company[];name:string}>()
const emit=defineEmits<{points:[]}>()
const streams=computed(()=>props.companies.filter(c=>c.site.streamPlan!=null)),most=computed(()=>streams.value.length>1?92:366)
const today=dayStart(Date.now()/1000),range=ref<string>('7'),step=ref<Step>('day'),want=ref(new Set<Content>(['energy','inverter'])),from=ref(dayText(dayBeside(today,-7))),to=ref(dayText(dayBeside(today,-1)))
const at=(day:string)=>{const t=day?new Date(day+'T00:00:00').getTime()/1000:NaN;return Number.isFinite(t)?t:null}
const first=(back:number)=>{const d=new Date(today*1000);d.setDate(1);d.setMonth(d.getMonth()-back);return d.getTime()/1000}
const ranges=[['7','最近 7 天'],['30','最近 30 天'],['this','本月'],['last','上月'],['own','自己选']] as const
const wrong=computed(()=>{if(range.value!=='own')return '';const a=at(from.value),b=at(to.value);return a==null||b==null?'请选好开始和结束日期。':a>b?'结束日期不能早于开始日期。':b>today?'结束日期不能晚于今天。':daysFrom(a,b).length>most.value?`一次最多导出 ${most.value} 天，请缩短时间。`:''})
const starts=computed(()=>range.value==='own'?wrong.value?[]:daysFrom(at(from.value)!,at(to.value)!):range.value==='this'?daysFrom(first(0),today):range.value==='last'?daysFrom(first(1),dayBeside(first(0),-1)):daysBack(Number(range.value)+1,today).slice(1))
const {rows,reading}=useRange(toRef(props,'companies'),starts)
const offered=computed(()=>contents.filter(([id])=>id==='inverter'?streams.value.some(c=>c.devices.some(d=>d.type==='PV'&&d.meter!=null)):id==='income'?streams.value.some(c=>Object.values(c.prices).some(Boolean)):id==='carbon'?streams.value.some(c=>c.hasLoad):true)),chosen=computed(()=>new Set(offered.value.map(([id])=>id).filter(id=>want.value.has(id))))
const toggle=(id:Content)=>{const next=new Set(want.value);if(!next.delete(id))next.add(id);want.value=next}
const sheets=computed(()=>reading.value||!rows.value.length?[]:sheetsOf(streams.value,rows.value,chosen.value,step.value,Date.now()/1000)),seen=ref(0),sheet=computed(()=>sheets.value[seen.value]??sheets.value[0]),empty=computed(()=>rows.value.every(r=>[...r.days.values()].every(d=>!d)))
const saving=ref(false),said=ref('')
async function save(){
 if(saving.value||!sheets.value.length)return
 saving.value=true;said.value=''
 try{const path=await proposalPort.saveExport(fileName(props.name,rows.value),await exportFile(sheets.value,notesOf(streams.value,rows.value,chosen.value,Date.now()/1000)));said.value=path?'已保存到 '+path:'没有保存。'}
 catch{said.value='没有保存成功。如果同名的文件正开着，请先关掉再试。'}
 finally{saving.value=false}
}
</script>
<template>
 <div class="col" data-export>
  <p v-if="!streams.length" class="card note">还没有可以导出的读数。接入设备并开始采集后，在这里导出。</p>
  <template v-else>
   <section class="card form"><div><h3>时间</h3><div class="line"><button v-for="[id,text] in ranges" :key="id" type="button" class="btn" data-web-allow :data-range="id" :aria-pressed="range===id" @click="range=id">{{text}}</button>
      <template v-if="range==='own'"><input v-model="from" type="date" aria-label="开始日期" data-from> 至 <input v-model="to" type="date" aria-label="结束日期" data-to></template></div><p v-if="wrong" class="bad" role="alert">{{wrong}}</p></div>
    <div><h3>内容</h3><div class="line"><label v-for="[id,text,about] in offered" :key="id" class="pick" :class="{on:want.has(id)}"><input type="checkbox" :checked="want.has(id)" :data-content="id" @change="toggle(id)"><span><b>{{text}}</b><small>{{about}}</small></span></label></div></div>
    <div><h3>明细</h3><div class="line"><button v-for="[id,text] in steps" :key="id" type="button" class="btn" data-web-allow :data-step="id" :aria-pressed="step===id" @click="step=id">{{text}}</button></div></div>
    <div class="line"><button type="button" class="btn main" :disabled="saving||!sheets.length||!chosen.size||empty" data-save-export @click="save">{{saving?'正在导出…':'导出 Excel'}}</button><span v-if="reading" class="note" role="status">正在读取 {{rows.length}} / {{starts.length}} 天…</span><span v-else-if="said" class="note" role="status" data-said>{{said}}</span>
     <button type="button" class="link more" data-points @click="emit('points')">只查某个设备的某个读数</button></div></section>
   <section v-if="sheet&&!empty" class="card"><div class="hd"><h2>预览</h2><div class="line"><button v-for="(s,i) in sheets" :key="s.name" type="button" class="btn" data-web-allow :data-sheet="s.name" :aria-pressed="s===sheet" @click="seen=i">{{s.name}}</button></div><small class="r">{{sheet.rows.length>12?`共 ${sheet.rows.length} 行，这里显示前 12 行`:`共 ${sheet.rows.length} 行`}}</small></div>
    <div class="sc"><table class="grid-table"><thead><tr><th v-for="(h,i) in sheet.head" :key="i" :class="{n:i>=sheet.text&&typeof sheet.rows[0]?.[i]!=='string'}">{{h}}</th></tr></thead><tbody><tr v-for="(r,i) in sheet.rows.slice(0,12)" :key="i"><td v-for="(v,c) in r" :key="c" :class="{n:typeof v==='number'||v==null&&c>=sheet.text}">{{typeof v==='number'?readingText(v):v??''}}</td></tr></tbody></table></div></section>
   <p v-else-if="!reading&&!wrong" class="card note">这段时间没有记录，请换一段时间。</p>
  </template>
 </div>
</template>
<style scoped>.form{display:grid;gap:16px}h3{margin:0 0 8px;font-size:14px;font-weight:600}.line{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.bad{color:#b42318;margin:8px 0 0}.more{margin-left:auto}
.pick{display:flex;gap:8px;align-items:flex-start;padding:8px 12px;border:1px solid #d3deea;border-radius:8px;cursor:pointer}.pick.on{border-color:#0d64b8;background:#eef5fc}.pick b{font-weight:600;display:block}.pick small{color:#5a6b7f;font-size:12px}.pick input{margin-top:4px}
input[type=date]{height:34px;box-sizing:border-box;border:1px solid #c9dbee;border-radius:6px;background:#fff;color:inherit;font:inherit;padding:0 8px}</style>
