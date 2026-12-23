<script setup lang="ts">
import { computed } from "vue";
type Period=Record<string,unknown>;
const props=defineProps<{periods:readonly Period[];editable:boolean;selectedMonth?:number|null}>();
const emit=defineEmits<{change:[periods:Period[]]}>();
const visiblePeriods=computed(()=>props.periods.map((row,index)=>({row,index})).filter(entry=>!props.selectedMonth||Number(entry.row.month)===props.selectedMonth));
function set(index:number,key:string,value:string){const next=props.periods.map(row=>({...row}));next[index]![key]=["month","startMinute","endMinute","order"].includes(key)?value===""?null:Number(value):value;emit("change",next)}
</script>
<template><div class="intervals" data-density="compact"><table><thead><tr><th>月</th><th>日类型</th><th>开始分钟</th><th>结束分钟</th><th>档位</th><th>顺序</th><th>条件</th></tr></thead><tbody><tr v-for="entry in visiblePeriods" :key="entry.index"><td v-for="key in ['month','dayTypeCode','startMinute','endMinute','tierCode','order','condition']" :key="key"><input :value="entry.row[key]??''" :readonly="!editable" @change="set(entry.index,key,($event.target as HTMLInputElement).value)"/></td></tr></tbody></table></div></template>
<style scoped>.intervals{overflow:auto;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}table{width:100%;min-width:44rem;border-collapse:collapse;background:var(--yhc-surface);font-size:var(--yhc-density-body-font)}th,td{height:36px;padding:.3rem .4rem;border:1px solid var(--yhc-line)}th{color:#24485f;background:var(--yhc-table-head);font-size:var(--yhc-density-caption-font)}input{width:100%;min-width:4.5rem;min-height:30px;padding:.25rem .35rem;font-size:var(--yhc-density-body-font);border:1px solid transparent;background:transparent}input:not([readonly]){background:var(--yhc-surface);border-color:var(--yhc-control-line);border-radius:var(--yhc-radius-control)}</style>
