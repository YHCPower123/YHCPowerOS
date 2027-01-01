<script setup lang="ts">
import {ref} from 'vue'
import RecordGate from './RecordGate.vue'
import WorkOrders from '../projects/WorkOrders.vue'
import BuildRecord from '../projects/BuildRecord.vue'
import BuildTemplates from '../projects/BuildTemplates.vue'
import ProjectUpkeep from '../projects/ProjectUpkeep.vue'
import ProjectReview from '../projects/ProjectReview.vue'
import type {OrderKind} from '../../application/buildRecords'
import type {Company} from './energyScope'
/** 运维工单, 设备和到期 and 后评估 of one project, the same pages as in 项目档案. */
defineProps<{company:Company;about:'orders'|'upkeep'|'review';start?:{kind:OrderKind;title:string}|undefined}>()
const emit=defineEmits<{started:[]}>()
const order=ref(''),templates=ref(false),what={orders:'运维工单',upkeep:'设备、质保和到期提醒',review:'后评估'}
</script>
<template>
 <RecordGate v-slot="{project,port}" :company="company" :what="what[about]" :data-care="about">
  <ProjectUpkeep v-if="about==='upkeep'" :key="port.epoch+project.id" inside :project="project" :port="port"/>
  <ProjectReview v-else-if="about==='review'" :key="port.epoch+project.id" inside :project="project" :port="port"/>
  <BuildTemplates v-else-if="templates" :key="'t'+port.epoch" :port="port" @back="templates=false"/>
  <BuildRecord v-else-if="order" :key="port.epoch+order" :project="project" :port="port" :order="order" @back="order=''" @templates="templates=true"/>
  <WorkOrders v-else :key="port.epoch+project.id" inside :project="project" :port="port" :start="start" @started="emit('started')" @open="order=$event" @templates="templates=true"/>
 </RecordGate>
</template>
