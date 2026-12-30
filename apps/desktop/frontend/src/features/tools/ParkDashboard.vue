<script setup lang="ts">
import { productName } from '../../application/desktopBrand';
import { computed, inject, nextTick, ref, watch } from "vue";
import { devices, energyKey, formatPoint, stamp } from "./energyLab";
import { continuous, palette, timeOf } from "./parkMetrics";
import { isSystem } from "./systemAnalysis";
import AlarmCenter from "./AlarmCenter.vue";
import ParkSystems from "./ParkSystems.vue";
import { isMeter } from "./meterAnalysis";
import MeterBoards from "./MeterBoards.vue";
import IndustryBoard from "./IndustryBoard.vue";
import {utilityMeters,parkWidth} from "./utilityMeters";
import {roleFor} from "./parkSources";
import { utilityNames, defaultTarget, sample } from "./industry";
import ConfiguredFeeds from "./ConfiguredFeeds.vue";
import ParkOverview from "./ParkOverview.vue";
import PointHistory from './PointHistory.vue';
import NewProject from './NewProject.vue'
import {parkNavigationHost} from './parkNavigation'
/** The one park of a computer from before projects existed. With the first project the energy pages take its place. */
const parkHost=inject(parkNavigationHost,null)
const historyVisible=ref(false),creating=ref(false);
const emit=defineEmits<{monitor:[];demo:[];configure:[]}>();
const {routed,pointFeed,sourceFor,boardConfig:config,latest,current,active,boardFrames:frames,issue,warning,configureProduct,configureProduction}=inject(energyKey)!;
const localName=computed(()=>{const production=config.value.production;return production?.plants[production.active]?.name||'本地园区'})
const productIndex=ref(0);
watch(()=>config.value.production,(next,prev)=>{
 const old=prev?.plants[prev.active],plant=next?.plants[next.active];
 const selected=old?.products[productIndex.value]?.name;
 productIndex.value=plant&&plant.name===old?.name?Math.max(0,plant.products.findIndex(p=>p.name===selected)):0;
});
function productionSettings(){full.value=false;
 const saved=latest.value?.production?.plant,r=config.value.production;
 configureProduct.value=saved&&r&&JSON.stringify(saved)===JSON.stringify(r.plants[r.active])?productIndex.value:0;
 configureProduction.value=true
 emit("configure")}
const full=ref(false), focus=ref(-1), limit=ref(30),root=ref<HTMLElement>();
const map=ref(false),expanded=ref(false);
const tabs=[0,2,3,4,5,1,6,7,8]
const titles=["配电房","车间电表","光伏发电","储能系统","充电桩","风力发电","园区用水","供冷系统","供热系统",...utilityNames];

// Live point clocks are independent. The chart and accounting below still
// use the common frames; never substitute this last-value view in a formula.
function observation(k:number,j:number,fallback:number|null,unit:string){
 const device=sourceFor(k);
 const point=device?.points.find(p=>roleFor(device,p)===j);
 const bin=point&&pointFeed.value.windows?.[point.id]?.[0];
 if(!bin)return formatPoint(fallback)+' '+unit;
 const v=bin.value,valid=v!=null&&Math.abs(v)<2147484&&(k===3&&j===0||v>=0)&&!(k===3&&j===1&&v>100);
 const stale=pointFeed.value.fault||!active.value||pointFeed.value.now-bin.at>bin.step+4;
 return formatPoint(valid?v:null)+' '+unit+' · '+timeOf(bin.at)+(stale?' 历史':'');
}
const channel=computed(()=>routed.value?(sourceFor(focus.value)?.protocol??'未接入'):'');
const enabled=computed(()=>config.value.assets.map(a=>a.enabled));
const live=computed(()=>!!current.value);
const status=computed(()=>warning.value||issue.value||(live.value?"采集中":active.value?"等待采样":latest.value?"已停止":"未采集"));
const signal=computed(()=>live.value?'采集中':latest.value?'历史读数':'等待采集')
const windowFrames=computed<import('./energyLab').Frame[]>(()=>continuous(frames.value.slice(-limit.value),config.value.seconds).map(f=>({
  ...f, production:config.value.processEnabled===false?undefined:f.production, process:config.value.processEnabled===false?undefined:f.process, v:f.v.map((v,j)=>enabled.value[j>>1]?v:null)
})));
const last=computed(()=>windowFrames.value.at(-1));
const hubName=computed(()=>config.value.assets[focus.value]?.name??'')
const alt=computed(()=>!!config.value.assets[focus.value]?.alternate)
const V=(i:number,p=0)=>last.value?.v[i*2+p]??null;
const extra=computed(()=>utilityMeters.map((meter,k)=>{
 const d=sourceFor(9+k);
 return meter.tags.map(([name,unit,,key],j)=>({
  name:d?.points.find(p=>roleFor(d,p)===j)?.name||name,unit,
  value:d&&last.value?.process?.metered?sample(last.value,key):null
 }));
}));
const received=computed(()=>devices.filter((_,i)=>V(i)!=null&&V(i,1)!=null).length+
 extra.value.filter(row=>row.every(t=>t.value!=null)).length);
const expected=computed(()=>enabled.value.filter(Boolean).length+utilityMeters.filter((_,k)=>sourceFor(9+k)).length);
const pointCount=computed(()=>(last.value?.v.filter(v=>v!=null).length??0)+extra.value.flat().filter(p=>p.value!=null).length);
const meterStatus=computed(()=>{
 const batch=last.value?.production;
 if(!batch)return '等待工序用能';
 const points=batch.plant.products.flatMap(p=>p.stages.flatMap(s=>s.machines.flatMap(m=>m.points)));
 const direct=points.flatMap((pt,i)=>pt.source==='direct'?[i]:[]);
 const shared=points.filter(pt=>pt.source==='branch').length;
 const mains=points.length-direct.length-shared;
 return '独立用能 '+direct.filter(i=>batch.points[i]!=null).length+'/'+direct.length+' · 分摊 '+shared+(mains?' · 总表 '+mains:'');
});
const outputStatus=computed(()=>{
 const batch=last.value?.production;
 if(!batch)return '';
 const stages=batch.plant.products.flatMap(p=>p.stages);
 if(!stages.some(s=>s.counter!==undefined))return '产量按节拍估算';
 const ok=stages.filter((s,i)=>s.counter&&batch.outputs[i]!=null).length;
 return '产量点 '+ok+' / '+stages.length+' · 同步采样';
});
const duration=computed(()=>last.value?last.value.at-windowFrames.value[0]!.at:0);
async function select(i:number){
 focus.value=i;
 await nextTick();
 if(root.value){root.value.scrollTop=0;root.value.focus({preventScroll:true});}
}
function toggle(){full.value=!full.value;void select(focus.value)}
</script>

<template>
 <section data-park data-energy-overview ref="root" tabindex="-1" aria-label="园区能碳管理" class="park" :class="{wide:full}" @keydown.esc="full=false">
  <Teleport v-if="parkHost" :to="parkHost"><div class="local"><b>{{localName}}</b><p>新建项目后，用新的能碳页面。</p><button type="button" data-create-own @click="creating=true;full=false">＋ 新建项目或园区</button></div></Teleport>
  <div class="board" :style="{'--accent':palette[focus]||'#0b9390'}">
    <header class="mast">
     <div class="brand"><svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true"><path d="M18 2L33 10V26L18 34L3 26V10Z" stroke="#118fa7" fill="#e4edf6" stroke-width="2"/><path d="M20 4L9 21H17L15 32L28 14H19Z" fill="#00967e"/></svg><div><b>{{ productName() }}</b><small>园区 01</small></div></div>
     <h1 v-if="!creating">{{focus<0?'园区能碳管理中心':titles[focus]+'运行大屏'}}</h1>
     <div class="signal"><span role="status" :class="{ok:live}" :title="status"><i aria-hidden="true"/>{{signal}}</span>
       <time>{{last?timeOf(last.at):'--:--:--'}}</time><button v-if="!creating" type="button" class="expand" @click="toggle">{{full?'退出全屏':'全屏展示'}}</button>
     </div>
    </header>
    <NewProject v-if="creating" @done="creating=false" @cancel="creating=false"/>
    <template v-else>
    <nav class="systems" aria-label="园区分系统">
      <button type="button" data-back-park :aria-pressed="focus<0" @click="select(-1)">{{focus<0?'园区总览':'‹ 园区总览'}}</button>
      <button type="button" v-for="i in tabs" :key="i" :data-metric="i>=9?i:undefined" :data-park-link="i" :aria-pressed="focus===i" @click="select(i)">{{devices[i]![0]}}</button>
      <div class="more">
       <button type="button" data-history @click="historyVisible=true">历史查询</button>
       <button type="button" data-monitor @click="emit('monitor')">设备监测</button>
       <button type="button" data-sample @click="emit('demo')">示例分析</button>
       <button type="button" data-configure-devices @click="full=false;emit('configure')">配置设备</button>
      </div>
    </nav>
    <AlarmCenter/>
    <PointHistory v-if="historyVisible" :requested="{}" @close="historyVisible=false"/>
    <div class="scopebar">
      <span>{{last?stamp(last.at):'暂无采样'}}　·　{{live?'已接收':'历史可读'}} {{received}} / {{expected}} 台　·　{{config.seconds}} 秒{{routed?'联合采样':'采样'}}</span>
      <div class="sector" aria-label="公用工程与碳管理">
       <button v-for="(name,j) in utilityNames" type="button" :key="name" :data-metric="j+9" :aria-pressed="focus===j+9" @click="select(j+9)">{{name}}</button>
      </div>
      <div><span>{{windowFrames.length}} 次读数 · {{duration}} 秒</span><button type="button" v-for="n in [30,90,180]" :key="n" :data-time="n" :aria-pressed="limit===n" @click="limit=n">最近 {{n}} 次</button></div>
    </div>

    <div v-if="routed" data-park-input class="origin">
     <span class="key">设备接入</span>
     <template v-if="focus<0">
      <b>{{pointCount}} / {{parkWidth}} 能源点</b><span v-if="outputStatus">{{outputStatus}}</span>
      <span>{{pointFeed.devices.filter(d=>d.parkSource&&d.protocol==='Modbus TCP').length}} 台 Modbus TCP</span>
      <span>{{pointFeed.devices.filter(d=>d.parkSource&&d.protocol==='MQTT').length}} 台 MQTT</span>

     </template>
     <template v-else-if="focus<9">
      <b>{{config.assets[focus]?.name}}</b><span>{{sourceFor(focus)?.protocol}}</span>
      <span v-for="j in [0,1]" :key="j">{{config.channels?.[focus*2+j]?.name||devices[focus]?.[j?3:2]}} <b>{{observation(focus,j,V(focus,j),devices[focus]?.[j?5:4]??'')}}</b></span>
     </template>
     <template v-else-if="focus<12">
      <b>{{sourceFor(focus)?.name??'未指定设备'}}</b><span>{{channel}}</span>
      <span v-for="(tag,j) in extra[focus-9]" :key="j">{{tag.name}} <b>{{observation(focus,j,tag.value,tag.unit)}}</b></span>
     </template>
     <span v-else>{{last?.process?.metered?'按接入点位统计 · '+meterStatus+' · '+outputStatus:'等待工艺计量数据'}}</span>
     <span class="rev">{{last?'更新于 '+timeOf(last.at):'等待更新'}}</span>
    </div>
    <ConfiguredFeeds v-else :kind="focus" @configure="full=false;emit('configure')"/>
    <ParkOverview v-if="focus<0" :product-index="productIndex" v-model:map="map" v-model:expanded="expanded" :frames="windowFrames" :enabled="enabled" :live="live" :immersive="full" :alternate="config.assets.map(a=>a.alternate)" @open="select"/>
    <ParkSystems v-else-if="isSystem(focus)" :class="{immersive:full}" :key="focus" :id="focus" :name="hubName" :channel="channel"
      :enabled="enabled[focus]!" :frames="windowFrames" :alternate="alt" :live="live" @open="select"/>
    <MeterBoards v-else-if="isMeter(focus)" :class="{immersive:full}" :key="focus" :id="focus" :name="hubName" :channel="channel"
      :enabled="enabled[focus]!" :frames="windowFrames" :alternate="alt" :live="live" @open="select"/>
    <IndustryBoard v-else-if="focus>=9" v-model:product-index="productIndex" @settings="productionSettings" :key="focus" :id="focus" :frames="windowFrames" :target="config.target??defaultTarget"
      :enabled="config.processEnabled!==false" @open="select"/>

    </template>
  </div>
 </section>
</template>
<style scoped src="./parkBoard.css"></style>

<style scoped>
@container(max-width:590px){.mast .brand{display:flex}.brand>svg{display:none}}
.origin{display:flex;align-items:center;gap:8px 19px;flex-wrap:wrap;padding:8px 14px;font-size:clamp(12px,.85cqw,16px);color:#566f86;background:#ffffff;border:1px solid #dbe5ee;border-radius:8px}
.origin b{color:#102a43}.origin .key{color:#007460;font-weight:600}.origin .rev{margin-left:auto}
.local{padding:8px 10px;color:#16263a;font-size:14px}.local p{color:#5a6b7f;font-size:13px;margin:4px 0 8px}.local button{border:0;background:none;padding:6px 0;color:#0d64b8;font:inherit;cursor:pointer}
</style>
