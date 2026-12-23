<script setup lang="ts">
import {computed,inject,shallowRef,ref} from 'vue'
import {energyKey,type Frame,stamp} from './energyLab'
import type {Enterprise} from './campusDirectory'
import type {Station} from './plantReceiver'
import {siteQuantities,enterpriseReport,resolveLifePower,resolveFactor,factorLabel,gridSource,isDemo} from './enterpriseCarbon'
import {localPoints,activeReading} from './enterpriseSettings'
import {readBook} from './deviceAccess'
import {proposalPort} from '../proposals/proposalModels'
import {reportName,type FootprintReport} from './footprintReport'
const props=defineProps<{targets:{org:Enterprise;offset:number;site:Station}[];frames:Frame[];meter:number;focus:number;live:boolean}>()
const lab=inject(energyKey)!
const doc=shallowRef<FootprintReport>(),notice=ref(''),busy=ref(false)
const fmt=(n?:number|null)=>n!=null&&Number.isFinite(n)?n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'
const accounts=computed(()=>{
 const list=props.targets.flatMap(({org,offset,site})=>{
  const all=props.meter<0
  if(!all&&(props.meter<offset||props.meter>=offset+site.labels.length))return []
  const q=siteQuantities(props.frames,all?offset:props.meter,all?site.labels.length:1)
  const factor=resolveFactor(org,props.frames.at(-1)?.at??Date.now()/1000)
  let report:FootprintReport|null=null
  if(q&&all)try{report=enterpriseReport(org,q)}catch{ /* incomplete quantities cannot be published */ }
  return [{org,factor,q,report}]
 })
 return list
})
const points=computed(()=>{
 const feed=lab.pointFeed?.value
 if(!feed)return []
 const book=readBook()
 return props.targets.flatMap(({org})=>{
  const devices=localPoints(book,org.id)
  const gas=org.accounting?.basis==='gas'?org.accounting:org.gas
  return devices.flatMap(d=>d.points.filter(p=>p.enabled).map(p=>{
   const r=activeReading(feed,devices,d.id,p.id)
   const factor=gas?.link===p.id&&p.unit==='Nm³/h'?gas.factor:gridSource(org)?.link===p.id&&p.unit==='kW'&&r?resolveFactor(org,r.at).value:null
   return {org:org.name,label:d.name+' · '+p.name,unit:p.unit,r,kg:r&&factor!=null?r.value*factor:null}
  }))
 })
})
async function save(kind:'pdf'|'docx'){
 const r=doc.value
 if(!r||busy.value)return
 busy.value=true;notice.value='正在生成文件，请在保存窗口选择位置。'
 try{
  const {footprintFile}=await import('./footprintExport')
  const path=await proposalPort.saveExport(reportName(r,kind),await footprintFile(r,kind),'footprint')
  notice.value=path?'已保存至 '+path:'已取消'
 }catch{notice.value='未保存，请检查保存路径后重试。'}finally{busy.value=false}
}
</script>
<template>
 <section v-if="points.length" class="org-box">
  <strong>企业设备 · 最近读数</strong>
  <div class="org-line" v-for="p in points" :key="p.org+p.label"><span>{{p.org}} · {{p.label}}</span>
   <b>{{fmt(p.r?.value)}} {{p.unit}}</b><span v-if="p.kg!=null">{{fmt(p.kg)}} kg CO₂/h</span><span>{{p.r?stamp(p.r.at):'等待读数'}}</span>
  </div>
 </section>
 <section v-if="focus===13||focus===12" class="org-box" data-enterprise-results>
  <div class="org-line"><strong>企业碳足迹</strong><span>{{live?'当前时段':'最近时段'}} · {{frames.length}} 秒 · {{meter<0?'按企业核算':'分表查看，切回合计后可生成产品报告'}}</span></div>
  <article v-for="a in accounts" :key="a.org.id">
   <div class="org-line"><b>{{a.org.name}}</b><span>{{a.q?.source??factorLabel(a.factor)}}</span>
    <button v-if="a.report" :disabled="busy" type="button" data-carbon-report @click="doc=a.report;notice=''">生成碳报告</button></div>
   <div v-if="a.q" class="org-stats">
    <span>购电量<b>{{fmt(a.q.grid)}} kWh</b></span><span>购电排放<b>{{fmt(a.q.kg)}} kg CO₂</b></span>
    <span>工艺用电<b>{{fmt(a.q.process)}} kWh</b></span><span>工艺分摊排放<b>{{fmt(a.q.processKg)}} kg CO₂</b></span>
    <span v-if="a.report">{{a.report.product}} · 单位足迹<b>{{fmt(a.report.intensity)}} kg CO₂e/{{a.report.unit}}</b></span>
    <span v-else-if="meter<0&&isDemo(a.org)">产品碳足迹<b>{{resolveLifePower(a.org,a.q.start)&&resolveLifePower(a.org,a.q.end-1)?'等待完整生产周期':'生命周期因子不可用'}}</b></span>
   </div>
   <span v-else>等待同一时段的完整读数</span>
   <small v-if="a.factor.value==null||a.q&&a.q.kg==null">购电因子不可用，购电排放暂不核算。</small>
  </article>
  <small v-if="accounts.some(a=>a.report)">生产用电来自企业计量点，产量按演示节拍估算，其余四环节采用演示配置。</small>
  <article class="org-doc" v-if="doc" data-carbon-snapshot>
   <div class="org-line"><strong>{{doc.company}} · {{doc.product}}全生命周期碳足迹报告</strong>
    <span>{{doc.period}}</span><button :disabled="busy" @click="save('docx')">导出 Word</button><button :disabled="busy" @click="save('pdf')">导出 PDF</button><button :disabled="busy" @click="doc=undefined">收起</button></div>
   <p>演示估算产量 {{doc.quantity}} {{doc.unit}}　总排放 {{fmt(doc.total)}} kg CO₂e　单位足迹 {{fmt(doc.intensity)}} kg CO₂e/{{doc.unit}}</p>
   <div class="org-stats"><span v-for="p in doc.parts" :key="p.name">{{p.name}} · {{fmt(p.percent)}}%<b>{{fmt(p.kg)}} kg CO₂e</b></span></div>
   <p>{{doc.note}}</p><span role="status">{{notice}}</span>
  </article>
 </section>
</template>
<style scoped>
.org-box{border:1px solid #28526b;border-radius:9px;background:#102841;color:#aecade;padding:14px 18px;font-size:13px;margin:10px 0}
.org-box article{border-top:1px solid #32516a;margin-top:10px;padding:10px 0}
.org-box strong,.org-box b{color:#edf8ff;font-size:15px}
.org-line,.org-stats{display:flex;align-items:center;gap:10px 20px;flex-wrap:wrap}
.org-line>:first-child{margin-right:auto}
.org-box button{background:#135071;border:1px solid #287995;color:#a9f9ef;padding:5px 12px;border-radius:5px;cursor:pointer}
.org-stats{margin:10px 0;justify-content:space-between}
.org-stats b{display:block;color:#55e4cb;font-variant-numeric:tabular-nums;margin-top:4px}
.org-box small{font-size:12px;color:#ffce82}
.org-box .org-doc{padding:12px 18px;background:#0b2034;line-height:1.6}
</style>