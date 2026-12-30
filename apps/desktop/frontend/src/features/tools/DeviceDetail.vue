<script setup lang="ts">
import {computed} from 'vue'
import ParkChart from './ParkChart.vue'
import DeviceParts from './DeviceParts.vue'
import HelpTip from '../../components/HelpTip.vue'
import {partNames} from './deviceParts'
import PowerGauge from './PowerGauge.vue'
import {readingText} from './energyDisplay'
import type {Frame} from './energyLab'
import type {Series} from './parkMetrics'
import {attention,guideOf,loadAgainstPeers,stateNames,typeName,type Day,type OpsDevice} from './operations'
/** One device: its readings, today's curve, and what to do when something is wrong. */
const props=defineProps<{device:OpsDevice;devices:OpsDevice[];day:Day|null;today:{name:string;value:number|null;unit:string}[];word:string;reading:boolean;sample?:boolean|undefined;off?:boolean}>()
const emit=defineEmits<{back:[];show:[id:string];history:[]}>()
const peers=computed(()=>props.devices.filter(d=>d.type===props.device.type)),index=computed(()=>peers.value.findIndex(d=>d.id===props.device.id))
const step=(by:number)=>{const to=peers.value[index.value+by];if(to)emit('show',to.id)}
const issue=computed(()=>attention([props.device])[0]),help=computed(()=>issue.value&&guideOf(props.device))
const load=computed(()=>props.device.type==='PV'?loadAgainstPeers(props.device,props.devices):null)
const names={PV:['pv','发电功率','#c77f00'],STORAGE:['battery','放电（充电为负）','#2a78d6'],CHARGER:['ev','充电功率','#d14a7c'],METER:['grid','用电功率','#7d94a8']} as const
const kind=computed(()=>names[props.device.type as keyof typeof names])
const curve=computed(()=>kind.value&&props.device.meter!=null&&props.device.state!=='offline'?props.day?.curves[props.device.meter]??[]:[])
const lines=computed<Series[]>(()=>kind.value?[{name:kind.value[1],color:kind.value[2],values:curve.value.map(t=>{const v=t[kind.value![0]];return v==null?null:v*(props.device.share??1)})}]:[])
const storage=computed(()=>props.device.type==='STORAGE')
// The remaining charge already stands beside these rows.
const values=computed(()=>[...props.today,...props.device.values].filter(v=>!storage.value||v.name!=='剩余电量'))
</script>
<template>
 <div class="detail" :data-device-detail="device.id">
  <nav aria-label="设备"><button type="button" class="act" data-device-back @click="emit('back')">‹ 返回{{typeName(device.type)}}</button>
   <h2>{{device.name}} <span class="state" :class="device.state"><i aria-hidden="true"/>{{stateNames[device.state]}}</span></h2>
   <div v-if="peers.length>1"><button type="button" class="act" :disabled="index<1" @click="step(-1)">上一台</button><button type="button" class="act" :disabled="index>=peers.length-1" @click="step(1)">下一台</button></div></nav>
  <div class="columns" :class="{single:!issue}">
   <div class="main">
    <section class="panel facts" aria-label="当前读数">
     <PowerGauge v-if="device.type==='PV'" :value="device.power" :of="device.capacity" label="当前功率" :off="off"/>
     <div v-else-if="storage" class="soc"><b>{{readingText(device.soc)}} <small>%</small></b><span>剩余电量</span><i aria-hidden="true"><i :style="{width:Math.min(100,Math.max(0,device.soc??0))+'%'}"/></i></div>
     <dl><div v-if="device.type!=='PV'"><dt>当前功率</dt><dd>{{readingText(device.power)}} kW</dd></div>
      <div v-for="v in values" :key="v.name"><dt>{{v.name}}</dt><dd>{{readingText(v.value)}} {{v.unit}}</dd></div>
      <div v-if="load" data-peers><dt>其他逆变器平均负载率</dt><dd>{{readingText(load.peers)}} %</dd></div></dl>
    </section>
    <ul v-if="device.guns?.length" class="guns" aria-label="充电枪"><li v-for="g in device.guns" :key="g.name" :data-state="g.state">{{g.name}}<span>{{g.state}}</span></li></ul>
    <section v-if="device.parts?.length" class="panel" data-parts><h3>{{partNames[device.parts[0]!.kind]}} <small>{{device.parts.length}} {{device.type==='PV'?'路':'个'}}{{sample?' · 示例读数':''}}</small>
      <HelpTip v-if="device.type==='PV'" label="怎么看">同一台逆变器的组串互相比较，电流低于其他组串七成的标黄。朝向不同的组串本来就有差别。</HelpTip>
      <HelpTip v-else label="怎么看">同一个柜的电池簇互相比较，温度高出 5 ℃，或剩余电量相差 8 个百分点以上的标黄。压差是最高和最低单体电压之差。</HelpTip></h3>
     <DeviceParts :rows="device.parts.map(part=>({part}))"/></section>
    <section class="panel" aria-label="当日功率">
     <div class="top"><h3>{{word}}功率 <small v-if="curve.length>1">每 15 分钟平均 · kW</small></h3><button type="button" class="act" data-device-history @click="emit('history')">历史查询</button></div>
     <ParkChart v-if="curve.length>1" class="chart" :frames="curve as unknown as Frame[]" :lines="lines" unit="kW"/>
     <p v-else>{{device.meter==null?'这台设备的曲线在「历史查询」里按点位查看。':device.state==='offline'?'设备离线，没有记录。':reading?'正在读取记录…':word+'还没有记录。'}}</p>
    </section>
   </div>
   <section v-if="issue" class="panel issue" :class="issue.state" aria-label="告警处理" data-guidance>
    <h3>{{issue.text}} <small v-if="sample">示例告警</small></h3>
    <template v-if="help"><h4>可能的原因</h4><ul><li v-for="c in help.causes" :key="c">{{c}}</li></ul><h4>按顺序这样处理</h4><ol><li v-for="s in help.steps" :key="s">{{s}}</li></ol></template>
    <p v-else>{{issue.advice}}</p>
   </section>
  </div>
 </div>
</template>
<style scoped>
.detail{display:flex;flex-direction:column;gap:var(--g)}
nav{display:flex;align-items:center;gap:1em;flex-wrap:wrap}nav h2{flex:1;margin:0;font-size:clamp(16px,1.25cqw,24px);font-weight:600;display:flex;align-items:center;gap:.8em}nav>div{display:flex;gap:.6em}
.detail .act{background:none;color:#102a43;font:inherit;cursor:pointer;border:1px solid #b9cadb;border-radius:6px;padding:.4em .95em;white-space:nowrap}.detail .act:hover:enabled{background:#e4edf6}.detail .act:disabled{opacity:.45;cursor:default}
.state{display:flex;align-items:center;gap:.45em;font-size:.72em;font-weight:400}.state i{width:9px;height:9px;border-radius:50%;background:#8ea6b8}
.run i{background:#0ca30c}.warn i{background:#fab219}.fault i,.offline i{background:#e66767}
.panel{background:#ffffff;border:1px solid #dbe5ee;border-radius:9px;padding:clamp(12px,1.1cqw,22px);min-width:0}
.columns{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(0,1fr);gap:var(--g);align-items:start}.columns.single{grid-template-columns:1fr}
.main{display:flex;flex-direction:column;gap:var(--g);min-width:0}
.facts{display:flex;align-items:center;gap:clamp(16px,2cqw,40px);flex-wrap:wrap}
dl{flex:1 1 320px;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:.5em .8em}
dl div{display:flex;justify-content:space-between;gap:1em;padding:.45em .8em;border-radius:5px;background:#f3f6fa}dt{color:#566f86}dd{margin:0;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}
.soc{width:clamp(130px,11cqw,190px)}.soc b{display:block;font-size:1.7em;font-weight:650}.soc small{font-size:.55em;color:#566f86;font-weight:400}.soc span{color:#566f86;font-size:.9em}
.soc>i{display:block;height:9px;margin-top:.5em;border-radius:5px;background:#e4edf6;overflow:hidden}.soc>i>i{display:block;height:100%;background:#3ea6e8;border-radius:5px}
.top{display:flex;justify-content:space-between;align-items:center;gap:1em}
h3{display:flex;align-items:center;flex-wrap:wrap;margin:0;font-size:1.1em;font-weight:600}h3 small{color:#566f86;font-weight:400;margin-left:.6em}h4{margin:1.1em 0 .4em;font-size:1em;font-weight:600;color:#755500}
.chart{height:clamp(190px,19cqw,360px);margin-top:.6em}
.issue{border-color:#8d6d2a;background:#f3f6fa}.issue.fault{border-color:#a8574c;background:#fdeeee}
.issue ul,.issue ol{margin:0;padding-left:1.5em;line-height:1.75}.issue li+li{margin-top:.25em}
.guns{list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:.5em;margin:0;padding:0}
.guns li{display:flex;justify-content:space-between;padding:.55em .8em;background:#f3f6fa;border-radius:5px;border-left:3px solid #b9cadb}
.guns li[data-state=充电中]{border-color:#2971c6}.guns li[data-state=离线]{border-color:#e66767;background:#fdeeee}
@container(max-width:900px){.columns{grid-template-columns:1fr}}
</style>
