<script setup lang="ts">
import {readingText} from './energyDisplay'
import PointHistory from './PointHistory.vue';
import {computed,inject,ref} from 'vue';
import {energyKey} from './energyLab';
import {archiveChoices,sampleChoices,type Device,type Point,type Cadence} from './deviceAccess';
import {durationLabel} from './rollup';
import {rateUnit,resolveReading} from './readingTypes';
import {feedStatus,type PointWindow} from './mappedFeeds';

const historyVisible=ref(false);
const props=defineProps<{device:Device;point?:Point|undefined;assigned:boolean;locked:boolean;width:number}>();
const {pointFeed,background,clock}=inject(energyKey)!;
const target=computed<Cadence>(()=>props.point??props.device);
const parent=computed(()=>props.point?'设备':props.assigned?'园区':'原设置');
const base=computed(()=>props.point?(props.device.sampleSeconds??props.device.seconds):props.device.seconds);
const widthBase=computed(()=>props.point?(props.device.archiveSeconds??props.width):props.width);
const step=computed(()=>target.value.sampleSeconds??base.value);
const width=computed(()=>target.value.archiveSeconds??widthBase.value);
const duration=(s:number)=>s>60&&s%60!==0?s+' 秒':durationLabel(s);
const shownTime=(n:number)=>new Date(n*1000).toLocaleTimeString('zh-CN',{hour12:false});
function edit(key:keyof Cadence,event:Event){
 if(props.locked)return;
 const s=(event.target as HTMLSelectElement).value;
 if(s==='')delete target.value[key];else target.value[key]=Number(s);
}
function describe(p:Point,bin?:PointWindow){
 if(!bin)return '等待首个区间';
 const mode=resolveReading(props.device,p),rate=rateUnit(p.unit);
 const value=mode==='counter'?bin.area:mode==='rate'&&rate?bin.area/rate[1]:bin.area/bin.covered;
 const label=mode==='gauge'?'均值':mode==='counter'?'增量':'用量';
 const summary=bin.covered?label+' '+fmt(value)+' '+(mode==='rate'?rate?.[0]??p.unit:p.unit):'缺少连续读数';
 return summary+(bin.gaps?' · 含断点':'');
}
const fmt=(x:number)=>readingText(x);
const entries=computed(()=>props.device.points.map(p=>{
 const s=p.sampleSeconds??props.device.sampleSeconds??props.device.seconds;
 const w=p.archiveSeconds??props.device.archiveSeconds??props.width;
 const [bin,prior]=pointFeed.value.windows?.[p.id]??[];
 const applied=pointFeed.value.devices.find(d=>d.id===props.device.id)?.points.find(t=>t.id===p.id);
 const pending=!applied||s!==applied.sampleSeconds||w!==applied.archiveSeconds||p.unit!==applied.unit||
  p.scale!==applied.scale||p.offset!==applied.offset||resolveReading(props.device,p)!==applied.mode;
 const active=!!background.value?.desired;
 const status=!p.enabled?'已停用':pending?'待应用':pointFeed.value.fault?'写入异常':!bin?'等待读数':
   feedStatus({at:bin.at,code:bin.value!=null?'ok':bin.code,values:[bin.value]},clock.value,s,active);
 const current=p.enabled&&!pending?bin:undefined;
 return {p,s,w,status,bin:current,prior:current?prior:undefined};
}));
</script>
<template>
<section class="cadence" aria-label="采集与保存设置">
 <div class="edit">
  <div><button type="button" class="lookup" @click="historyVisible=true">历史查询</button><h3>{{point?'点位周期 · '+point.name:'设备默认周期'}}</h3>
   <p>{{point?'采集和保存间隔可以跟随设备，也可以单独设置。':'未单独设置的点位沿用此处周期。'}}</p></div>
  <label>采集周期
   <select :aria-label="point?'点位采集周期':'设备采集周期'" :disabled="locked" :value="target.sampleSeconds??''" @change="edit('sampleSeconds',$event)">
    <option value="">跟随{{parent}} · {{duration(base)}}</option>
    <option v-for="s in sampleChoices" :value="s" :key="s">{{duration(s)}}</option>
   </select>
  </label>
  <label>保存间隔
   <select :aria-label="point?'点位保存间隔':'设备保存间隔'" :disabled="locked" :value="target.archiveSeconds??''" @change="edit('archiveSeconds',$event)">
    <option value="">跟随{{point?'设备':'园区'}} · {{duration(widthBase)}}</option>
    <option v-for="s in archiveChoices" :value="s" :key="s">{{duration(s)}}</option>
   </select>
  </label>
 </div>
 <PointHistory v-if="historyVisible" :device-id="device.id" :point-id="point?.id" @close="historyVisible=false"/>
 <div class="readings">
  <div class="head"><span>点位</span><span>采集 / 保存间隔</span><span>最近采集</span><span>当前存储窗口</span><span>上一窗口</span></div>
  <div v-for="{p,s,w,status,bin,prior} in entries" :key="p.id" :class="{picked:p.id===point?.id}">
   <span><strong>{{p.name}}</strong><small :class="{ok:status==='实时'}">{{status}}</small></span>
   <span>{{duration(s)}} / {{duration(w)}}<small>{{p.sampleSeconds||p.archiveSeconds?'点位单独设置':'跟随设备'}}</small></span>
   <span>{{bin?.value!=null?fmt(bin.value)+' '+p.unit:'—'}}<small>{{bin?shownTime(bin.at):'暂无采样'}}</small></span>
   <span>{{bin?shownTime(bin.slot)+' 起':'—'}}<small>{{bin?bin.n+' 次采样 · '+bin.covered+' 秒有效':'等待写入'}}</small></span>
   <span>{{prior?shownTime(prior.slot)+' 起':'—'}}<small>{{describe(p,prior)}}</small></span>
  </div>
 </div>
 <p>读数按时间段汇总并自动保存。{{width<step?'保存间隔比采集间隔短，只记录实际收到的读数。':''}}{{assigned?'园区核算只采用同时采到的读数。':''}}保存更改后生效，历史不重算。</p>
</section>
</template>
<style scoped>
.cadence{margin:16px 0;border-radius:12px;padding:15px 18px;border:1px solid #cddfe9;background:#f5f9fc;color:#193650;font:14px/1.45 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
.lookup{float:right;border:1px solid #9ac9d1;border-radius:7px;padding:6px 12px;color:#046a74;background:white;font:inherit;cursor:pointer;margin:2px 0 5px 10px}
.lookup:hover{background:#e0f7f5}
.edit{display:flex;gap:12px 18px;flex-wrap:wrap;align-items:center}.edit>div{flex:1 1 220px;overflow-wrap:anywhere}
h3{font-size:16px;margin:0 0 3px}p{font-size:13px;margin:0;color:#506d7e}
label{display:grid;gap:5px;font-size:13px;font-weight:600;flex:0 1 186px}
select{font:14px "Microsoft YaHei";padding:8px;color:inherit;background:white;border:1px solid #b4cbdc;border-radius:6px;min-width:0;width:100%}
.readings{margin:15px 0 10px;overflow:auto;max-height:252px;background:white;border:1px solid #dbe6ed;border-radius:9px}
.readings>div{display:grid;grid-template-columns:1.1fr 1fr 1.2fr 1.2fr 1.4fr;min-width:645px;align-items:center;gap:8px;padding:9px 13px;border-top:1px solid #e3edf3;font-size:13px;overflow-wrap:anywhere}
.readings .head{background:#e8f1f7;border:none;position:sticky;top:0;font-size:12px;color:#445f72}
.picked{box-shadow:inset 3px 0 #078277;background:#edfaf7}small{display:block;margin-top:3px;color:#587186;font-size:12px}.ok{color:#08786c}
@container (max-width:720px){label{flex:1 1 124px}.edit>div{flex-basis:100%}.cadence{padding:12px}.readings>div{min-width:0;grid-template-columns:1fr 1fr}.readings .head{display:none}.readings span:nth-child(1){grid-column:1/-1}.readings span:first-child small{display:inline;margin-left:10px}.readings span:nth-child(2):before{content:"采集 / 保存间隔 · "}.readings span:nth-child(4):before{content:"当前 · "}.readings span:nth-child(5):before{content:"上一窗口 · "}}
</style>
