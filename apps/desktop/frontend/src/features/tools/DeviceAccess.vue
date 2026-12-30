<script setup lang="ts">
import {category,hasKind,type Carrier} from './enterpriseSettings';
import {readingText} from './energyDisplay';
import {readingNames,describeReading,resolveReading,readingProblem,type Reading} from './readingTypes';
import {station} from './parkSources';
import {lines,outputLine} from './outputLines';
import {energyLine,energyLines} from './processMeters';
import {primaryCount} from './utilityMeters';
import PointCadence from './PointCadence.vue';

import ParkSources from './ParkSources.vue';
import {watchEffect} from 'vue';
import GatewayLedger from './GatewayLedger.vue';
import MqttPanel from './MqttPanel.vue';
import {bindGateway,fieldCode,type Gateway} from './gatewayMap';
import {virtualSN,virtualTopic,virtualFields} from './mappedFeeds';
import {ref,computed,watch,inject} from 'vue';
import {devices,energyKey,stamp,formatPoint,type Config} from './energyLab';
import {invoke} from '@tauri-apps/api/core';
import {readSimulationPoint,newDevice,newPoint,connectionProblem,formats,orders,width,pointValueFromWords,channelsFor,enabledCount,type Book,type Channel} from './deviceAccess';
import {addParts,partCount,partLimit,partNames,partOfKind} from './deviceParts';
import {applyTemplate,templateChoices} from './templateDevice';
const book=defineModel<Book>({required:true});
const chosen=defineModel<string>('chosen',{required:true});
const config=defineModel<Config>('config',{required:true});
const props=defineProps<{points:boolean;locked:boolean;enterpriseId?:string|undefined;carrier?:Carrier|undefined}>();
defineEmits<{go:[target:'points'|'devices']}>();
const lab=inject(energyKey)!;
const list=computed(()=>book.value.devices.filter(d=>d.enterpriseId===props.enterpriseId&&(!props.carrier||hasKind(props.carrier,d.kind))));
const gateways=computed(()=>(book.value.gateways??[]).filter(g=>g.enterpriseId===props.enterpriseId));
watch(()=>[props.enterpriseId,props.carrier] as const,()=>{if(props.enterpriseId&&!list.value.some(d=>d.id===chosen.value))chosen.value=list.value[0]?.id??''},{immediate:true});
const assigned=computed(()=>!!book.value.park&&(book.value.park.includes(chosen.value)||!!outputLine(current.value?.kind??-1)||!!energyLine(current.value?.kind??-1))&&!!chosen.value);
watchEffect(()=>{
 if(props.enterpriseId||props.locked)return;
 for(const d of list.value)if(book.value.park&&(book.value.park[d.kind]===d.id||outputLine(d.kind)||energyLine(d.kind))&&d.seconds!==config.value.seconds){
  d.seconds=config.value.seconds;d.timeout=Math.min(d.timeout,d.seconds*1000);
 }
});
function isParkCode(d:{assetCode?:string|undefined;model?:string|undefined;kind:number}){
 return d.assetCode==='PARK-SIM-'+(d.kind+1)&&['园区电表','园区仿真'].includes(d.model||'')
}
const current=computed(()=>list.value.find(d=>d.id===chosen.value));
const types=[...devices.map(d=>d[0]),'天然气表','压缩空气','蒸汽表','其他',...lines.map(l=>l.name),...energyLines.map(l=>l.name)];
const item=ref(''),words=ref(''),search=ref('');
const interpretation=computed<Reading|''>({
 get:()=>point.value?.reading??'',
 set:value=>{if(point.value&&!props.locked){if(value)point.value.reading=value;else delete point.value.reading}}
});
const guide=computed(()=>{
 const p=point.value,d=current.value;
 if(!d||!p)return '';
 const problem=readingProblem(d,p),mode=resolveReading(d,p);
 return problem||readingNames[mode]+' · '+describeReading(mode,p.unit);
});
const point=computed(()=>current.value?.points.find(p=>p.id===item.value)??current.value?.points[0]);
watch(chosen,()=>{item.value='';words.value='';search.value=''});
watch(point,()=>{words.value=''});
const error=computed(()=>connectionProblem(list.value,gateways.value));
const simDevice=ref(0);
const channels=computed(()=>channelsFor(config.value));
const sample=computed(()=>lab.current.value);
function setChannel(i:number,field:keyof Channel,e:Event){
 const next=channelsFor(config.value),el=e.target as HTMLInputElement,c=next[i]!;
 if(field==='gain')c.gain=el.value===''?0:Number(el.value);
 if(field==='name')c.name=el.value;
 if(field==='enabled')c.enabled=el.checked;
 config.value.channels=next;
}
const mqtt=computed(()=>current.value?.protocol==='MQTT');
function assign(g?:Gateway){
 const d=current.value;if(!d)return;
 bindGateway(d,g);
}
const template=ref(''),templateNote=ref('');
const choices=computed(()=>templateChoices(k=>!props.carrier||hasKind(props.carrier,k)));
watch(chosen,()=>{templateNote.value=''},{flush:'sync'});
function addDevice(g?:Gateway){
 if(props.locked)return;
 const k=props.carrier?category(props.carrier).kinds[0]:0;
  if(k==null)return;
  const d=newDevice(k);
  if(props.enterpriseId){
    d.enterpriseId=props.enterpriseId;
    const tag=station(k).tags[0]!;
    Object.assign(d.points[0]!,{name:tag[0],unit:tag[1]});
  }
 d.name='新设备 '+(list.value.length+1);
 bindGateway(d,g);
 const used=choices.value.some(t=>t.templates.some(x=>x.id===template.value))?applyTemplate(d,template.value):undefined;
 if(used)d.name=(used.points.length?used.brand+' ':'')+choices.value.find(t=>t.id===used.type)!.name+' '+(list.value.length+1);
 book.value.devices.push(d);chosen.value=d.id;
 templateNote.value=used?.note??'';template.value='';
}
function addTag(){
 if(!current.value)return;
 const d=current.value;
 const end=d.points.reduce((max,p)=>p.fc===4?Math.max(max,p.address+width(p)):max,0);
 const p=newPoint(end);p.name='点位 '+(d.points.length+1);
 d.points.push(p);item.value=p.id;search.value='';
}
const partKind=computed(()=>current.value&&partOfKind(current.value.kind)),parts=ref(1),partsAdded=ref('');
watch(current,d=>{parts.value=Math.max(1,d?partCount(d):1);partsAdded.value=''},{immediate:true});
function listParts(){
 const d=current.value;if(!d||props.locked||!partKind.value)return;
 const n=addParts(d,parts.value);
 partsAdded.value=n?`已列出 ${n} 个读数，请逐个填写地址并启用。`:'这些读数已经列出。';
}
const diagnostic=ref(''),testing=ref(false);
let checkId=0;
watch([point,current,words],()=>{checkId++;diagnostic.value=''}, {deep:true,flush:"sync"});
function example(){
 const p=point.value,d=current.value;
 if(!p||!d||d.kind>=primaryCount||(!mqtt.value&&d.kind>=9))return;
 if(mqtt.value){
   d.sn=virtualSN(d.kind);d.topic=virtualTopic(d.kind);
   const j=d.points.indexOf(p),tag=station(d.kind).tags[j];
   if(!tag)return;
   delete p.reading;
   Object.assign(p,{key:virtualFields(d.kind)[j],unit:tag[1],name:tag[0],scale:1,offset:0});
   return;
 }
 const t=devices[d.kind]!;
 const j=d.points.indexOf(p)===1?1:0;
 delete p.reading;
 Object.assign(p,{name:t[j?3:2],unit:t[j?5:4],fc:4,address:6+4*d.kind+2*j,format:'int32',order:'ABCD',scale:0.001,offset:0});
 words.value='';
}
async function testPoint(){
 const p=point.value,d=current.value;
 if(!p||!d||testing.value)return;
 words.value='';const token=++checkId;
 testing.value=true;
 try{
   const v=await readSimulationPoint(d,p,()=>invoke<number[]>('read_energy_lab',{probe:false}));
   if(token!==checkId)return;
   words.value=v.join(' ');
   diagnostic.value='已读取本机网关 · IR '+p.address+' · '+new Date().toLocaleTimeString();
 }catch{if(token===checkId)diagnostic.value='没有读到有效数据，请检查网关、设备类别和地址。'}
 finally{testing.value=false}
}
const conversion=computed(()=>{
 const p=point.value;if(!p||!words.value.trim())return '';
 const chunks=words.value.trim().split(/[\s,，]+/);
 if(chunks.length!==width(p)||chunks.some(s=>!/^\d{1,5}$/.test(s)))return '请输入 '+width(p)+' 个十进制寄存器值';
 try{const value=pointValueFromWords(p,chunks.map(Number));return (props.enterpriseId?readingText(value):value)+' '+p.unit}catch{return '原始值或解码结果无效'}
});
const rows=computed(()=>current.value?.points.filter((p,i)=>(p.name+p.unit+' '+fieldCode(p,i)+' '+(mqtt.value?(p.key??''):p.address)).includes(search.value.trim()))??[]);
</script>
<template>

 <ParkSources v-if="!points&&!enterpriseId" v-model="book" :seconds="config.seconds" :locked="locked" @edit="chosen=$event;$emit('go','points')" />
 <GatewayLedger v-if="!points" :enterprise-id="enterpriseId" v-model="book" :locked="locked" @attach="addDevice" />
 <section class="access" :aria-label="points?'点位管理':'接入参数'">
  <div class="lead">
   <div><h2>{{points?'点位设置':'现场设备接入'}} <span>{{points?(enterpriseId?list.length+' 台设备':book.park?'园区数据源':enabledCount(config)+' 个本地点位'):list.length+' 台已建档'}}</span></h2>
    <p>{{points?'设置每个点位的名称、单位和换算方式。停用的点位不再记录。':enterpriseId?'填写设备的连接参数，再到「设置点位」试读。试读不会改动设备。':'保存后自动采集，在能碳管理查看。'}}</p>
   </div>
   <div v-if="!points" class="new">
    <select v-if="enterpriseId" data-template v-model="template" aria-label="设备品牌和型号" :disabled="locked"><option value="">不选品牌，手动填写</option>
     <optgroup v-for="t in choices" :key="t.id" :label="t.name"><option v-for="x in t.templates" :key="x.id" :value="x.id">{{x.name}}</option></optgroup></select>
    <button class="cta" type="button" data-add-link @click="addDevice()" :disabled="locked">＋ 新增接入设备</button>
   </div>
   <button v-else type="button" @click="$emit('go','devices')">接入设备</button>
  </div>
  <div class="line" v-if="list.length||points">
   <label>选择设备<select aria-label="选择接入设备" v-model="chosen">
    <option value="">{{points?(enterpriseId||book.park?'请选择设备':'本机网关 · 9 台设备'):'查看接入说明'}}</option>
    <option v-for="(d,i) in list" :key="d.id" :value="d.id">{{book.park?.includes(d.id)?'园区 · ':''}}{{i+1}} · {{d.name}} / {{types[d.kind]}} · {{d.points.length}} 点</option>
   </select></label>
   <label v-if="!enterpriseId&&points&&!current&&!book.park">本地设备<select v-model="simDevice" aria-label="本地设备"><option v-for="(d,i) in devices" :value="i" :key="d[0]">{{d[0]}} · {{config.assets[i]?.name}}</option></select></label>
   <button v-if="current&&!points" data-edit-points type="button" @click="$emit('go','points')">设置点位 →</button>
   <span v-if="current">本机网关 · {{current.kind>=primaryCount&&!outputLine(current.kind)&&!energyLine(current.kind)||current.kind>=9&&!mqtt?'暂无对应本地源':lab.background.value?.desired?'保存后自动采集':'请启动后台采集'}}</span>
  </div>
  <p v-if="!points&&current&&templateNote" class="hint" role="status">{{templateNote}}<template v-if="current.points.some(p=>!p.enabled)">读数已列好，请到「设置点位」填写地址并启用。</template></p>
  <div v-if="!points&&!current" class="hint">直接添加设备可配置 Modbus TCP 寄存器。使用 MQTT 的设备，请先新增 MQTT 网关，再关联设备。</div>
  <PointCadence v-if="current&&!points" :device="current" :assigned="assigned" :width="config.archiveSeconds??1" :locked="locked" />
  <fieldset v-if="current&&!points" :disabled="locked">
   <label class="wide">设备名称<input data-link-name v-model.trim="current.name" maxlength="32"></label>
   <label>设备类别<select :disabled="!!book.park?.includes(current.id)" v-model="current.kind"><template v-for="(name,i) in types" :key="name"><option v-if="!carrier||hasKind(carrier,i)" :value="i">{{name}}</option></template></select></label>
   <label>设备编码<input :value="isParkCode(current)?'PARK-'+(current.kind+1):current.assetCode" @input="current.assetCode=($event.target as HTMLInputElement).value.trim()" maxlength="64" placeholder="可选，唯一编码"></label>
   <label class="wide">关联网关<select :value="current.gatewayId??''" @change="assign(gateways.find(g=>g.id===($event.target as HTMLSelectElement).value))"><option value="">直接接入 · Modbus TCP</option><option v-for="g in gateways" :key="g.id" :value="g.id">{{g.code}} · {{g.name}} · {{g.protocol}}</option></select></label>
   <label>协议<input readonly :value="current.protocol"></label>
   <label class="wide">网关或设备 IPv4<input data-link-host :readonly="!!current.gatewayId" v-model.trim="current.host" placeholder="例如 192.168.1.40" autocomplete="off"></label>
   <label>端口<input :readonly="!!current.gatewayId" v-model.number="current.port" type="number" min="1" max="65535"></label>
   <label v-if="!mqtt">站号 · Unit ID<input type="number" min="1" max="247" v-model.number="current.unitId"></label>
   <template v-else>
    <label class="wide">精确订阅主题<input data-mqtt-topic v-model.trim="current.topic" placeholder="例如 factory/meter" maxlength="160"></label>
    <label>设备序列号 SN<input data-mqtt-sn v-model.trim="current.sn" maxlength="64" placeholder="例如 M01"></label>
   </template>
   <label v-if="!assigned&&!current.sampleSeconds">基础采集间隔（秒）<input type="number" min="1" max="86400" v-model.number="current.seconds"></label>
   <label>读取超时（毫秒）<input type="number" min="100" max="30000" v-model.number="current.timeout"></label>
   <label>规格型号<input :value="current.model==='园区仿真'&&isParkCode(current)?'园区电表':current.model" @input="current.model=($event.target as HTMLInputElement).value.trim()" maxlength="64"></label>
   <label>生产厂商<input v-model.trim="current.manufacturer" maxlength="64"></label>
   <label>安装位置<input v-model.trim="current.location" maxlength="64"></label>
   <label>测量范围<input v-model.trim="current.range" maxlength="64"></label>
  </fieldset>
  <template v-if="points&&current">
    <div class="line">
     <label>查找点位<input type="search" v-model="search" placeholder="点名、编码、单位或地址"></label>
     <button class="cta" type="button" data-new-tag :disabled="locked" @click="addTag">＋ 新增点位</button>
     <template v-if="partKind"><label>{{partNames[partKind]}}数量<input data-parts-count type="number" min="1" :max="partLimit" v-model.number="parts" :disabled="locked"></label>
      <button type="button" data-add-parts :disabled="locked||!Number.isInteger(parts)||parts<1||parts>partLimit" @click="listParts">列出{{partNames[partKind]}}读数</button><span role="status">{{partsAdded}}</span></template>
    </div>
    <div class="tags">
      <button v-for="p in rows" type="button" :key="p.id" :aria-pressed="point===p" @click="item=p.id">{{p.name}} · {{mqtt?(p.key||'待设置'):(p.fc===4?'IR ':'HR ')+p.address}} {{p.enabled?'':'· 停用'}}</button>
      <p v-if="!rows.length">没有相符点位</p>
    </div>
    <PointCadence v-if="point&&rows.includes(point)" :device="current" :point="point" :assigned="assigned" :width="config.archiveSeconds??1" :locked="locked" />
    <fieldset v-if="point&&rows.includes(point)" :disabled="locked">
     <label class="wide">点位名称<input data-tag-name v-model.trim="point.name" maxlength="32"></label>
     <label>工程单位<input v-model.trim="point.unit" maxlength="16"></label>
     <label class="wide">读数类型<select data-interpret aria-label="读数类型" v-model="interpretation">
      <option value="">按本地通道与单位匹配</option>
      <option v-for="(name,value) in readingNames" :key="value" :value="value">{{name}}</option>
     </select></label>
     <label class="tick"><input type="checkbox" v-model="point.enabled">启用此点位</label>
     <label>参数编码<input data-code :value="fieldCode(point,current.points.indexOf(point))" maxlength="64" @input="point.code=($event.target as HTMLInputElement).value.trim()"></label>
     <label v-if="mqtt" class="wide">网关字段（JSON 键）<input data-mqtt-key v-model.trim="point.key" maxlength="64" placeholder="例如 power"></label>
     <template v-else>
     <label class="wide">只读功能码<select v-model="point.fc"><option :value="4">FC04 · 输入寄存器</option><option :value="3">FC03 · 保持寄存器</option></select></label>
     <label>起始地址（从 0 起）<input data-reg type="number" v-model.number="point.address" min="0" max="65535"></label>
     <label>数据类型<select v-model="point.format" @change="point.order='ABCD'"><option v-for="fmt in formats" :key="fmt">{{fmt}}</option></select></label>
     <label>字节序<select v-model="point.order"><option v-for="o in orders.filter(o=>width(point!)===2||o==='ABCD'||o==='BADC')" :value="o" :key="o">{{o.slice(0,width(point)*2)}}</option></select></label>
     </template>
     <label>倍率<input v-model.number="point.scale" step="any" type="number"></label>
     <label>偏移量<input v-model.number="point.offset" step="any" type="number"></label>
     <div class="meaning" style="grid-column:1/-1;padding:10px 14px;background:#edf6fa;border-left:3px solid #24868e;border-radius:6px;color:#195875;line-height:1.65">
       <b>{{guide}}</b><br>修改只影响之后的读数，中断期间不补数。
     </div>
    </fieldset>
    <div v-if="point&&rows.includes(point)&&current.kind<9&&!mqtt" class="line">
     <button type="button" :disabled="locked||testing" data-example @click="example">填入同类本地示例</button>
     <button type="button" data-test-point :disabled="testing" @click="testPoint">{{testing?'试读中…':'测试连接并预览读数'}}</button>
     <p>本地固定站号 61，FC04 · IR {{6+4*current.kind}} / {{8+4*current.kind}}，int32 · ABCD。试读不写入历史。</p>
    </div>
    <div v-if="mqtt&&point&&rows.includes(point)">
     <div class="line" v-if="current.kind<primaryCount&&current.points.indexOf(point)<station(current.kind).tags.length"><button type="button" :disabled="locked" @click="example">填入{{current.kind===0?'进线':types[current.kind]}}本地示例</button><p>会填入示例设置，取消更改可还原。</p></div>
     <MqttPanel v-if="current.kind===0" :book="book" :device="current" />
     <p v-else-if="energyLine(current.kind)">工序用能 · {{virtualTopic(current.kind)}} · {{virtualSN(current.kind)}} · {{energyLine(current.kind)?.tags.map(t=>t.field+' '+t.unit).join(' / ')}}。e101 原始单位 Wh，倍率 0.001。请在生产工艺选择独立计量。</p>
     <p v-else-if="outputLine(current.kind)">产量累计脉冲 · {{virtualTopic(current.kind)}} · {{virtualSN(current.kind)}} · {{outputLine(current.kind)?.fields.join(' / ')}}。倍率表示每脉冲产量，设置对应产品单位后前往生产工艺绑定。</p>
     <p v-else-if="current.kind<primaryCount">本地主题 {{virtualTopic(current.kind)}} · {{virtualSN(current.kind)}} · {{virtualFields(current.kind).join(' / ')}}。保存后查看大屏读数。</p>
    </div>
    <p v-if="!mqtt&&diagnostic" role="status">{{diagnostic}}</p>
    <div v-if="!mqtt&&point&&rows.includes(point)" class="try">
     <label>换算试算 · {{width(point)}} 个原始字（0–65535）<input v-model="words" :placeholder="width(point)===1?'例如 120':'例如 0 120'"></label>
     <div><strong data-preview>{{conversion||'等待读数'}}</strong><p>工程值 = 解码值 × 倍率 + 偏移量。试算结果不会保存。</p></div>
    </div>
  </template>
  <template v-if="!enterpriseId&&points&&!current&&!book.park">
   <p class="hint">本地网关 v1 · 127.0.0.1:15502 · 站号 61 · FC04 · 有符号 32 位大端。读数 = 原始值 ÷ 1000。修改只影响之后的读数。</p>
   <div class="sim" v-for="i in [2*simDevice,2*simDevice+1]" :key="i">
    <div><strong>{{devices[simDevice]?.[i%2?3:2]}} · IR {{6+2*i}}–{{7+2*i}}</strong>
     <p>{{sample?stamp(sample.at)+' · 当前已保存配置':'等待读数'}}</p></div>
    <b>{{formatPoint(sample?.v[i]??null)}} {{devices[simDevice]?.[i%2?5:4]}}</b>
    <label>点位别名<input data-sim-name maxlength="32" :value="channels[i]?.name" :placeholder="devices[simDevice]?.[i%2?3:2]" @input="setChannel(i,'name',$event)"></label>
    <label>工程倍率<input type="number" data-gain min="0.000001" max="1000" step="any" :disabled="i===7" :value="channels[i]?.gain" @input="setChannel(i,'gain',$event)"></label>
    <label class="tick"><input type="checkbox" :checked="channels[i]?.enabled" @change="setChannel(i,'enabled',$event)">启用采集</label>
   </div>
   <p v-if="lab.background.value?.desired">保存前，请先到「设备接入」停止采集。</p>
  </template>
  <p v-if="error" class="problem" role="status">{{error}}</p>
 </section>
</template>
<style scoped src="./devicePanels.css"></style>
<style scoped>.new{display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:flex-end}.new select{max-width:260px}</style>
