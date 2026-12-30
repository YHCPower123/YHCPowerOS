<script setup lang="ts">
import HelpTip from '../../components/HelpTip.vue';
import { enabledCount } from './deviceAccess';
import {intervals,durationLabel} from './rollup';
import {archiveCatalog} from './energyHistory';
import { computed, inject, ref,watch } from "vue";
import { energyKey, devices, stamp, pointValue, source, protocol, type Config } from "./energyLab";
defineProps<{dirty:boolean;routed?:boolean}>();
const model=defineModel<Config>({required:true});
const lab=inject(energyKey)!;
const {background,checking,actionError,active, busy, warning, issue, probeText, latest}=lab;
const index=ref(0);
const archive=computed({get:()=>model.value.archiveSeconds??1,set:(s:number)=>model.value.archiveSeconds=s});
const stored=ref('');
let revision=0;
watch(()=>latest.value?.at,async()=>{
 if(typeof indexedDB==='undefined')return;
 const id=++revision;
 try{
  const {recent}=await archiveCatalog();
  if(id===revision)stored.value=recent?'最近保存 · '+durationLabel(recent.width)+' 一段 · '+stamp(recent.first)+' 至 '+stamp(recent.last)+' · '+recent.frames+' 条':'尚无记录';
 }catch{if(id===revision)stored.value='暂时无法读取归档状态'}
},{immediate:true});
const processOn=computed({get:()=>model.value.processEnabled!==false,set:(v:boolean)=>model.value.processEnabled=v});
const factor=computed({get:()=>model.value.gasFactor??2,set:(v:number)=>model.value.gasFactor=v});

const device=computed(()=>devices[index.value]!);
const asset=computed(()=>model.value.assets[index.value]!);
const enabled=computed(()=>model.value.assets.filter(a=>a.enabled).length);
const units=(alternate:boolean)=>[0,1].map(j=>pointValue(undefined,index.value,j,alternate)[1]).join(" / ");
</script>

<template>
  <section class="setup" aria-label="设备接入与本地网关">
    <div class="source">
      <div>
        <strong>本机采集网关 <span :class="{on:active&&!issue}">{{active?(issue?'连接中':'采集中'):'已停止'}}</span></strong>
        <p v-if="routed">园区默认值 · 设备与点位可分别设置采集和保存间隔。</p>
        <p v-else>Modbus TCP · {{source}}</p>
      </div>
      <div class="controls">
        <label>采集间隔 <select aria-label="采集间隔" v-model.number="model.seconds"><option v-for="s in [1,2,5,10]" :key="s" :value="s">{{s}} 秒</option></select></label>
        <label>保存间隔 <select aria-label="历史保存间隔" v-model.number="archive" :disabled="active||checking||background?.desired">
          <option v-for="s in intervals" :key="s" :value="s">{{durationLabel(s)}}</option>
        </select></label>
        <button type="button" data-probe :disabled="busy||active||checking" @click="lab.probe">测试连接</button>
        <button type="button" class="go" data-lab-run :disabled="checking||(!active && (!!warning||busy||dirty||(!routed&&!enabledCount(model))||(background?!background.installed:!!actionError)))" @click="active?lab.stop():lab.start()">{{active?'停止本地采集':'启动本地采集'}}</button>
      </div>
      <div class="retention">
        <strong>历史记录 · 每{{durationLabel(archive)}}汇总一次</strong>　{{stored}} <HelpTip label="统计方法">累计表按两次读数的差值计算用量，功率和流量按时间累计。关闭桌面端期间的读数会先保存，重新打开后自动汇总。</HelpTip>
        <p v-if="archive<model.seconds">保存间隔比采集间隔短，只保存实际收到的读数。</p>
        <p v-if="active||background?.desired">修改保存间隔前，请先停止采集。已保存的历史不变。</p>
      </div>
      <p class="feedback" role="status">{{warning||issue||(!background&&actionError)||probeText||(dirty?'先保存设备设置，再启动采集。':active?'已接收 '+lab.frames.value.length+' 条读数，最近一次 '+(latest?new Date(latest.at*1000).toLocaleTimeString():'等待读数'):background?'点击「启动本地采集」开始。':'当前仅支持桌面窗口内采集。')}}</p>
    </div>
    <section v-if="background" class="collector" aria-label="后台采集">
      <div class="summary">
        <div>
          <h2>后台采集 <span class="badge" :class="{good:active&&!issue}">{{active?(issue?'等待数据':'运行中'):(background.desired?'需检查':'已停止')}}</span></h2>
          <p>{{background.installed?'关闭桌面端后继续采集。':'采集程序不完整，请检查安装。'}}仅供本地网关。</p>
        </div>
        <button class="auto" type="button" role="switch" aria-label="登录 Windows 后自动恢复采集"
            :aria-checked="!!(background.resume&&background.registered)" :disabled="checking||!background.installed"
            @click="lab.loginRestore">
          登录 Windows 后自动恢复采集 <b>{{background.resume&&background.registered?'已开启':'已关闭'}}</b>
        </button>
      </div>
      <div class="stats">
        <div><small>{{routed?'最近一次保存':'最近一次保存'}}</small><strong>{{background.last?stamp(background.last):'尚无记录'}}</strong></div>
        <div><small>后台累计</small><strong>{{background.total.toLocaleString()}} 条</strong></div>
        <div><small>待写入报告历史</small><strong>{{background.pending.toLocaleString()}} 条</strong></div>
        <div><small>采集网关</small><strong>{{!active?'未采集':issue?'等待连接':background.gateway?'运行中':'运行中'}}</strong></div>
      </div>
      <p>重启后登录当前 Windows 用户即可恢复上次运行的采集。手动停止后保持停止。园区来源和接入点位可在线调整。更改园区采集周期或工艺前请先停止采集。</p>
      <p v-if="background.resume!==background.registered||actionError" role="alert">{{actionError||'自动恢复没有设置成功，请重新开关一次。'}}</p>
      <p v-if="background.removed">电脑空间不足，已清理最早的 {{background.removed}} 条读数，报表不含这些时段。</p>
      <button type="button" v-if="background.desired&&!active" :disabled="checking" @click="lab.stop">取消运行请求</button>
    </section>
    <div v-if="!routed" class="grid">
      <div class="devices">
        <h2>设备档案 <small>{{enabled}} / {{devices.length}} 启用</small></h2>
        <button type="button" v-for="(d,i) in devices" :key="d[0]" :data-config-asset="i" :aria-pressed="index===i" @click="index=i">{{d[0]}}<small>{{model.assets[i]!.enabled?'启用':'停用'}}</small></button>
      </div>
      <div class="spec">
        <h2>{{device[0]}} · {{asset.name}}</h2>
        <label class="field">设备名称<input type="text" data-asset-name v-model="asset.name" maxlength="24" autocomplete="off"></label>
        <label class="toggle"><input type="checkbox" v-model="asset.enabled"> 接收该设备读数</label>
        <p>数据源　{{protocol(index)}}</p>
        <h3>点位与单位</h3>
        <label class="field">显示单位<select v-model="asset.alternate" aria-label="显示单位">
          <option :value="false">{{units(false)}}</option><option :value="true">{{units(true)}}</option>
        </select></label>
        <dl v-for="j in [0,1]" :key="j"><dt>{{model.channels?.[2*index+j]?.name||device[j===0?2:3]}} {{model.channels?.[2*index+j]?.enabled===false?' · 停用':''}}</dt><dd>{{pointValue(undefined,index,j,asset.alternate)[1]}}</dd></dl>
        <p>名称、倍率和启停请到「点位管理」修改。</p>
        <p v-if="index<2">进线总表已含车间分表。分表仅作观察，不再累加。</p>
        <p v-if="index===4">充电电量与功率来自充电网关。</p>
        <p v-if="index>=6">演示数据，未接入现场仪表。</p>
      </div>
    </div>
    <div class="aux">
      <label><input type="checkbox" v-model="processOn"> 气汽与工艺统计</label>
      <label>燃气因子 <input type="number" min="0.001" max="10" step=".01" v-model.number="factor"> kg CO₂/Nm³</label>

      <p>燃气因子须大于 0 且不超过 10，只影响之后的读数。<HelpTip label="计算说明">天然气、压缩空气和蒸汽按已选的点位计算。没有接入产量计数的产品，产量按生产节拍估算。各产品的单位和目标在「生产工艺」设置。</HelpTip></p>
    </div>
  </section>
</template>

<style scoped>
.collector{border:1px solid #cbdde9;border-radius:12px;margin:0 0 14px;background:#fff;padding:16px 20px}
.collector h2{display:block}.collector .badge{margin-left:6px;font-size:.76rem;color:#596981;background:#eef2f6;padding:3px 9px;border-radius:10px}
.collector .good{color:#07624c;background:#e1f6ee}
.summary{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));background:#f3f7fa;padding:12px 14px;gap:12px;border-radius:8px;margin:14px 0 8px}
.stats small,.stats strong{display:block}.stats small{color:#526b80}.stats strong{margin-top:5px;font-size:.91rem;font-variant-numeric:tabular-nums;color:#173650}
.auto b{display:inline-block;margin-left:9px;font-weight:600}
.auto[aria-checked=true]{background:#e6f6f0;color:#05634b;border-color:#a1d0c0}
.collector [role=alert]{color:#a03a19}
.aux{display:flex;align-items:center;flex-wrap:wrap;gap:10px 20px;padding:14px;border:1px solid #cedeeb;border-radius:10px;margin:14px 0 8px;font-size:13px}
.aux input[type=number]{width:85px;padding:6px;border:1px solid #b9cadb;border-radius:5px}
.aux p{flex-basis:100%;margin:0;color:#50697e}
.setup{container-type:inline-size;font-size:.92rem;line-height:1.55;color:#183751}
.source,.grid{background:white;border:1px solid #d9e5f1;border-radius:12px;overflow:hidden}
.source,.controls,h2,dl,.devices button{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.source{padding:18px 20px;margin-bottom:18px;border-top:3px solid #1074b7}
.source span,.devices small{font-size:.79rem;color:#546e83;font-weight:400}
.source span{margin-left:8px;padding:3px 9px;background:#eef3f9;border-radius:5px}.source span.on{color:#007354;background:#ddf6ed}
p{font-size:.87rem;color:#506b82;margin:9px 0 0;overflow-wrap:anywhere}
.retention{flex:1 0 100%;box-sizing:border-box;padding:10px 13px;border-radius:8px;background:#f0f7fc;color:#236188;font-size:.85rem}
.retention p{margin-top:4px}.retention strong{color:#0f536c}
.feedback{flex-basis:100%;margin:0;color:#165d93}
button,input,select{font:inherit;color:inherit;background:white;border:1px solid #c8d8e5;border-radius:7px;padding:8px;min-width:0;max-width:100%;box-sizing:border-box}
button{cursor:pointer}button:hover:enabled,.devices button[aria-pressed=true]{background:#e9f4ff;color:#075aab}
button:disabled{opacity:.53;cursor:default}button.go{background:#0964ae;color:white}button.go:hover:enabled{background:#e4edf6;color:#102a43}
.grid{display:grid;grid-template-columns: minmax(155px,28%) minmax(0,1fr)}
.devices,.spec{padding:20px;min-width:0}.devices{border-right:1px solid #dce5ed;background:#fbfdff;padding:20px 12px}
.devices button{width:100%;background:none;border:0;border-radius:6px;margin-top:3px}
h2,h3{font-size:1rem;color:#183751;margin:0 0 14px}h3{margin:20px 0 10px}
.field{display:grid;gap:6px;margin:14px 0}.toggle{display:flex;align-items:center;gap:7px}
dl{padding:10px 0;margin:0;border-bottom:1px solid #e0e9ef}dd{margin:0;font-variant-numeric:tabular-nums}
@container(max-width:540px){.grid{grid-template-columns:1fr}.devices{display:flex;flex-wrap:wrap;gap:5px}.devices h2{flex-basis:100%}.devices button{width:auto}.devices button small{display:none}.spec{padding:14px}.controls{justify-content:flex-start}}
</style>
