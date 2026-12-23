<script setup lang="ts">
import {computed} from 'vue';
import {type Book} from './deviceAccess';
import {primaryCount} from './utilityMeters';
import {installPark,assignSource,roleFor,station} from './parkSources';
const book=defineModel<Book>({required:true});
const props=defineProps<{seconds:number;locked:boolean}>();
defineEmits<{edit:[id:string]}>();
const areas=computed(()=>Array.from({length:primaryCount},(_,i)=>{
 const type=station(i);
 const source=book.value.devices.find(d=>d.kind===i&&d.id===book.value.park?.[i]);
 const options=book.value.devices.filter(d=>d.kind===i);
 const points=type.tags.map((_,j)=>source?.points.find(p=>p.enabled&&roleFor(source,p)===j));
 return {type,source,options,points};
}));
const count=computed(()=>areas.value.reduce((n,a)=>n+a.points.filter(Boolean).length,0));
function choose(i:number,e:Event){assignSource(book.value,i,(e.target as HTMLSelectElement).value,props.seconds)}
</script>
<template>
 <section class="routing" aria-label="园区大屏数据源">
  <div class="top">
   <div>
    <h2>园区设备 <span v-if="book.park">{{book.park.filter(Boolean).length}} / {{primaryCount}} 类 · {{count}} 个点位</span></h2>
    <p>每类选择一台设备，用于总览和统计。</p>
   </div>
   <button v-if="!book.park&&book.devices.length" type="button" class="manual" :disabled="locked" @click="book.park=Array(primaryCount).fill('')">手动选择来源</button>
   <button v-if="!book.park||book.park.includes('')" type="button" :disabled="locked" data-park-install @click="installPark(book,seconds)">{{book.park?'补齐本地点表':'载入本地设备模板'}}</button>
  </div>
  <p v-if="!book.park">接入后按 {{seconds}} 秒采集一次。保存前可以调整设备。</p>
  <template v-else>
   <p>默认每 {{seconds}} 秒采集，可在下方单独设置每台设备。点击「点位」检查倍率和启停。</p>
   <div class="routes">
    <div v-for="({type,options,source,points},i) in areas" :key="type.label" class="row">
     <div class="name"><b>{{type.label}}</b><small>{{source?.protocol??'未接入'}}</small>
      <button type="button" v-if="source" @click="$emit('edit',source.id)">点位 ›</button></div>
     <select :aria-label="type.label+'统计来源'" :value="source?.id??''" :disabled="locked" @change="choose(i,$event)">
      <option value="">不接入</option>
      <option v-for="d in options" :key="d.id" :value="d.id">{{d.name}} · {{d.protocol}}</option>
     </select>
     <div class="tags"><span v-for="(p,j) in points" :key="j" :class="{missing:!p}">{{p?p.name:type.tags[j]?.[0]+' 未设置'}}</span></div>
    </div>
   </div>
  </template>
 </section>
</template>
<style scoped>
.routing{background:white;border:1px solid #d8e3ed;border-radius:12px;padding:18px 22px;margin-bottom:16px;color:#152f48}
.top,.name,.tags{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.top{justify-content:space-between}
.routing h2{font-size:17px;margin:0}.routing h2 span,small{color:#146981;font-size:12px;background:#e5f5f8;padding:3px 7px;border-radius:4px;margin-left:5px}
p{font-size:13px;color:#516981;line-height:1.6;margin:6px 0}
.top button{background:#116cb0;border:1px solid #116cb0;color:white;border-radius:6px;font-size:14px;padding:10px 16px;cursor:pointer}
.top .manual{margin-left:auto;background:#fff;color:#1267a5}.routes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,265px),1fr));gap:10px;margin-top:12px}
.row{border-radius:8px;background:#f5f9fc;padding:10px 12px;border:1px solid #dfeaf3;min-width:0}
.name{font-size:14px}.name button{border:0;background:none;color:#0565a6;font-weight:600;cursor:pointer;margin-left:auto}
select{font:inherit;font-size:13px;max-width:100%;box-sizing:border-box;width:100%;margin:8px 0;padding:7px;border-radius:5px;border:1px solid #c5d5e2;color:#18334d;background:white}
.tags{font-size:12px;color:#41617b}.tags span:before{content:'●';color:#139177;margin-right:5px}.tags .missing:before{color:#cf8a18}
</style>
