<script setup lang="ts">
import {computed,inject,ref,shallowRef,watch} from 'vue'
import {sampleCare} from './sampleCare'
import {daysText,dueKinds,dueTitle} from '../../application/buildRecords'
import {projectRecordsKey,recordFault,type ProjectRecords} from '../../application/projectRecords'
import type {Company} from './energyScope'
/** What has to be done at all projects shown: alarms, work orders that are not done, and dates that come up. */
const props=defineProps<{companies:Company[]}>()
const emit=defineEmits<{open:[plan:number,page:'orders'|'upkeep'|'alarm']}>()
const records=inject(projectRecordsKey,null),answer=shallowRef<ProjectRecords|null>(null),fault=ref(''),own=computed(()=>props.companies.some(c=>!c.org.sample)),samples=shallowRef(new Map<number,{orders:number;dues:Due[]}>())
type Due={title:string;days:number}
async function load(){
 const ask=records?.value
 answer.value=null;fault.value=''
 if(own.value&&ask)try{const next=await ask('GET');if(ask===records?.value)answer.value=next}catch(reason){fault.value=recordFault(reason)}
 const found=new Map<number,{orders:number;dues:Due[]}>()
 for(const c of props.companies)if(c.org.sample){const {project,port}=sampleCare(c),[o,u]=await Promise.all([port.orders(project.id),port.upkeep(project.id)]);found.set(c.plan,{orders:o.orders.filter(r=>r.state==='TODO'||r.state==='DOING').length,dues:u.dates.filter(d=>!d.handledOn&&d.days<=d.daysBefore).map(d=>({title:dueTitle(dueKinds[d.kind],d.title),days:d.days}))})}
 samples.value=found
}
watch(()=>[records?.value,...props.companies.map(c=>c.plan)],(now,old)=>{if(!old||now.some((v,i)=>v!==old[i])||now.length!==old.length)void load()},{immediate:true})
const words={...dueKinds,BILL:'电费'}
const rows=computed(()=>props.companies.map(company=>{
 const project=answer.value?.projects.find(p=>p.id===company.org.record),sample=samples.value.get(company.plan)
 return {company,linked:!!project||!!company.org.sample,orders:sample?.orders??project?.openOrders??0,dues:sample?.dues??(answer.value?.dues??[]).filter(d=>d.project===project?.id).map((d):Due=>({title:dueTitle(words[d.kind],d.title),days:d.days})),issues:company.state.issues.length}
}))
const total=(of:'orders'|'issues')=>rows.value.reduce((s,r)=>s+r[of],0),dues=computed(()=>rows.value.reduce((s,r)=>s+r.dues.length,0))
</script>
<template>
 <div class="col" data-care-overview>
  <div class="g g4"><article class="card kv"><span>没做完的工单</span><strong>{{total('orders')}} <em>个</em></strong></article><article class="card kv"><span>快到期的事项</span><strong>{{dues}} <em>项</em></strong></article><article class="card kv"><span>需要处理的告警</span><strong>{{total('issues')}} <em>条</em></strong></article></div>
  <p v-if="fault" class="card" role="alert">{{fault}} <button type="button" class="btn" @click="load">重试</button></p>
  <section class="card"><div class="hd"><h2>各项目</h2><small v-if="!own&&rows.length">示例内容</small></div><p v-if="!rows.length" class="note">还没有项目。</p>
   <div v-else class="sc"><table class="grid-table"><thead><tr><th>项目</th><th class="n">告警</th><th class="n">没做完的工单</th><th>最近到期</th><th></th></tr></thead>
    <tbody><tr v-for="r in rows" :key="r.company.plan" :data-care-row="r.company.plan"><td>{{r.company.name}}</td><td class="n"><button v-if="r.issues" type="button" class="link" data-web-allow @click="emit('open',r.company.plan,'alarm')">{{r.issues}}</button><template v-else>0</template></td>
     <template v-if="r.linked"><td class="n">{{r.orders}}</td><td>{{r.dues[0]?`${r.dues[0].title}，${daysText(r.dues[0].days)}`:'—'}}{{r.dues.length>1?` 等 ${r.dues.length} 项`:''}}</td></template><td v-else colspan="2" class="note">还没有选项目档案</td>
     <td><button type="button" class="link" data-web-allow @click="emit('open',r.company.plan,'orders')">工单</button>　<button type="button" class="link" data-web-allow @click="emit('open',r.company.plan,'upkeep')">设备和到期</button></td></tr></tbody></table></div></section>
 </div>
</template>
