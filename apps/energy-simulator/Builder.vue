<script setup>
import {ref,reactive,shallowRef,computed,watch,onUnmounted} from 'vue'
import {readProfile,asSite,roles} from './profile.js'
import {preview,labelTime,unfold} from './loads.js'
import {fmt,download,api} from './io.js'
import Trend from './Trend.vue'
const emit=defineEmits(['created','close'])
const props=defineProps({upload:Boolean,parks:Array})
const siteMode=ref(false),park=ref(''),mode=ref('calendar'),profile=shallowRef(null),kinds=reactive({})
const grouped=computed(()=>source.value==='file'&&siteMode.value)
const whole=computed(()=>profile.value?.meters[0].kw.length??check.value?.count)
async function loadPackage(e){
 const f=e.target.files[0];e.target.value=''
 if(!f)return
 cancelRead();fileError.value='';rows.value=[];selected.value=[];sheets.value=[];profile.value=null;filename.value=''
 const id=ticket
 parsing.value=true
 try{
  if(!f.size||f.size>2500000)throw Error('负荷包上限 2.5 MB')
  const data=readProfile(await f.text())
  if(id!==ticket)return
  profile.value=data;filename.value='已读取园区负荷包';siteMode.value=true;mode.value='calendar'
 }catch(e){if(id===ticket)fileError.value=e instanceof SyntaxError?'文件格式错误':e.message}
 finally{if(id===ticket)parsing.value=false}
}
const config=reactive({name:'',pv:760,wind:100,kw:125,kwh:300,limit:1250,soc:50,eff:.95,pr:.84,water:12,gas:36,seconds:5,loop:false})
const equipment=reactive({kva:1250,voltage:400,chargers:4,gun_kw:60,ev_percent:6.5,air_max:6.5,steam_max:295.2,cold_max:160,heat_max:90})
const groups=[
 ['配电与电表',['kva','变压器容量','kVA'],['voltage','线电压','V'],['limit','购电目标','kW']],
 ['光伏与风电',['pv','光伏装机','kWp'],['pr','系统系数','0.1–1'],['wind','风机额定','kW']],
 ['储能系统',['kw','变流器功率','kW'],['kwh','储能容量','kWh'],['soc','初始 SOC','%'],['eff','单程效率','0.5–1']],
 ['充电桩',['chargers','充电枪数量','把'],['gun_kw','单枪功率','kW'],['ev_percent','总负荷中占比','%']],
 ['水、气与冷热',['water','峰值水量','m³/h'],['gas','天然气','Nm³/h'],['steam_max','蒸汽','kg/h'],['air_max','压缩空气','Nm³/min'],['cold_max','冷负荷上限','kWₜₕ'],['heat_max','热负荷上限','kWₜₕ']]]
const source=ref(props.upload?'file':'demo')
const error=ref(''),fileError=ref(''),busy=ref(false),parsing=ref(false),filename=ref(''),rows=shallowRef([]),sheets=ref([]),sheetNo=ref(0)
const daily=ref(false)
const time=ref(0),selected=ref([]),kind=ref(''),stamp=ref('start'),aliases=reactive({}),sample=ref(0)
const head=computed(()=>rows.value[0]||[])
const labels=computed(()=>selected.value.map(i=>String(aliases[i]||'').trim()))
const check=computed(()=>{
 if(!rows.value.length||!kind.value||!selected.value.length)return null
 try{
   if(daily.value&&kind.value==='counter')throw Error('累计表底请用逐时刻纵表，保留起始表底')
   return preview(daily.value?unfold(rows.value,stamp.value):rows.value,time.value,selected.value,kind.value,kind.value==='counter'?'reading':stamp.value)}
 catch(e){return {error:e.message}}
})
const valid=computed(()=>check.value&&!check.value.error)
const graph=computed(()=>{
 if(!valid.value)return null
 const idx=sample.value<check.value.series.length?sample.value:0
 const values=check.value.series[idx].data.slice(0,96)
 const begin=Date.parse(check.value.start.replace(' ','T')+'Z')
 return {series:[{label:labels.value[idx]||'负荷',values,color:'#008574'}],labels:values.map((_,i)=>labelTime(begin+i*900000))}
})
watch(daily,yes=>{
 time.value=0;selected.value=yes?[1]:[];aliases[1]='表01'
 if(yes&&kind.value==='counter')kind.value=''
})
watch(time,()=>{selected.value=selected.value.filter(x=>x!==time.value)})
watch(selected,()=>{sample.value=0},{deep:true})
let file,worker,timer,ticket=0
function cancelRead(){ticket++;worker?.terminate();clearTimeout(timer);parsing.value=false}
onUnmounted(cancelRead)
async function readFile(no){
 cancelRead();const id=ticket
 fileError.value='';rows.value=[];daily.value=false;selected.value=[];time.value=0;kind.value='';stamp.value='start';sample.value=0;parsing.value=true
 try{
  if(!file||!file.size||file.size>16777216||!/[.](csv|xlsx)$/i.test(file.name))throw Error('请选择不超过 16 MB 的 CSV 或 XLSX 文件')
  const bytes=await file.arrayBuffer()
  if(id!==ticket)return
  worker=new Worker(new URL('./sheet-worker.js',import.meta.url),{type:'module'})
  function fail(info){if(ticket===id){cancelRead();fileError.value=info}}
  worker.onerror=()=>fail('读取失败，请检查文件和浏览器版本')
  timer=setTimeout(()=>fail('文件解析时间过长，请只保留需要的工作表'),30000)
  worker.onmessage=({data})=>{
   if(ticket!==id)return
   if(data.error){fail(data.error);return}
   cancelRead()
   sheets.value=data.names;rows.value=data.rows
   time.value=Math.max(0,head.value.findIndex(x=>/时间|日期|time/i.test(x)))
   head.value.forEach((_,i)=>{aliases[i]='表'+String(i+1).padStart(2,'0')})
   if(head.value.length===2)selected.value=[1-time.value]
  }
  worker.postMessage({bytes,format:file.name.split('.').pop().toLowerCase(),no},[bytes])
 }catch(e){if(ticket===id){cancelRead();fileError.value=e.message}}
}
function choose(e){file=e.target.files[0];if(!file)return;profile.value=null;Object.keys(kinds).forEach(k=>delete kinds[k]);filename.value=file.name;sheets.value=[];sheetNo.value=0;readFile(0);e.target.value=''}
function template(){
 download('仿真负荷模板-平均功率-区间起点.csv',[['时间','计量点A(kW)','计量点B(kW)'],...Array.from({length:96},(_,i)=>[labelTime(Date.UTC(2024,6,1)+i*900000),Math.round((i<26||i>83?85:414)+32*Math.cos(i*.28)),Math.round(90+27*Math.sin(i*.21))])])
}
async function submit(){
 if(busy.value)return
 error.value=''
 try{
   config.name=config.name.trim()
   if(!config.name)throw Error('请填写仿真机名称')
   let packet={config,equipment,csv:null}
   if(grouped.value){
     if(!park.value.trim()||!(profile.value||valid.value))throw Error('请填写园区并选择负荷数据')
     const input=profile.value??{format:'yhc.park-meters.v1',start:check.value.start.replace(' ','T'),meters:check.value.series.map((s,j)=>({
      label:labels.value[j],role:kinds[selected.value[j]]||'unverified',kw:s.data,quality:'S'.repeat(s.data.length)}))}
     packet=asSite(park.value,config.name,mode.value,config.seconds,config.loop,input)
   }else if(source.value==='file'){
     if(!valid.value)throw Error('请先选择有效的时间、负荷列和读数类型')
     if(new Set(labels.value).size!==labels.value.length||labels.value.some(x=>!x||x.length+config.name.length+3>42))throw Error('别名不可重复或为空，组合名称最长 42 字')
     packet={config,equipment,table:{csv:check.value.csv,labels:labels.value,kind:kind.value,stamp:kind.value==='counter'?'reading':stamp.value}}
   }
   busy.value=true
   const res=await api('',packet)
   if(grouped.value)emit('created',res.ids,true);else emit('created',res.ids)
 }catch(e){error.value=e.message}
 finally{busy.value=false}
}
</script>
<template>
<form @submit.prevent="submit" class="builder">
<div class="sectionbar"><div><span class="overline">CREATE SIMULATOR</span><h1>新增仿真机</h1></div><button type="button" @click="emit('close')" :disabled="busy">取消</button></div>
<fieldset :disabled="busy">
<section class="box"><h2>01　负荷来源</h2>
<div class="choice"><button type="button" :class="{selected:source==='file'}" @click="source='file'">上传负荷数据</button><button type="button" :class="{selected:source==='demo'}" @click="source='demo'">双班制合成曲线</button></div>
<template v-if="source==='file'">
<div class="drop"><label class="file">选择 Excel 或 CSV<input type="file" accept=".xlsx,.csv" @change="choose"></label><span>{{parsing?'正在浏览器中校验…':filename||'XLSX / UTF-8 CSV · 16 MB 以内'}}</span><button type="button" class="link" @click="template">下载 96 点模板 ↓</button></div>
<div class="choice"><label class="file">导入园区负荷包<input aria-label="导入园区负荷包" type="file" accept=".json" @change="loadPackage"></label><small>保留每个计量点的原值、插补和补月标记</small></div>
<div v-if="profile" class="preview"><h3>{{profile.meters.length}} 个计量点 · 每表 {{whole.toLocaleString()}} 段</h3>
<p>{{profile.start.replace('T',' ')}} 起 · 15 分钟 · 导入后由同一个时钟播报。</p>
<div class="tablewrap"><table><thead><tr><th>计量点</th><th>口径</th><th>原值</th><th>补值</th><th>起始功率 kW</th></tr></thead><tbody><tr v-for="m in profile.meters"><td>{{m.label}}</td><td>{{roles[m.role]}}</td><td>{{m.quality.split('S').length-1}}</td><td>{{m.quality.replaceAll('S','').length}}</td><td>{{fmt(m.kw[0])}}</td></tr></tbody></table></div></div>
<p v-else>首行列名，每行一个北京时间整刻，或首列日期加 96 个整刻的横表。仅提交选中的时间、读数和别名，原文件保留在本机。测试服请只用脱敏资料。</p>
<p v-if="fileError" class="error" role="alert">{{fileError}}</p>
<div v-if="sheets.length>1"><label>工作表<select v-model="sheetNo" @change="readFile(sheetNo)"><option v-for="(s,i) in sheets" :key="i" :value="i">{{s}}</option></select></label></div>
<template v-if="rows.length">
<div class="inputs">
<label v-if="head.length===97">排列方式<select v-model="daily"><option :value="false">每行一时刻</option><option :value="true">每日 96 点横表</option></select></label>
<label v-if="!daily">时间列<select v-model="time"><option v-for="(s,i) in head" :key="i" :value="i">{{i+1}} · {{s}}</option></select></label>
<label>读数类型<select v-model="kind" required><option value="">请选择数据口径</option><option value="kw">平均功率 kW</option><option value="kwh">区间电量 kWh</option><option v-if="!daily" value="counter">累计表底 kWh</option></select></label>
<label v-if="kind!=='counter'">时间标记<select v-model="stamp"><option value="start">区间起点</option><option value="end">区间终点</option></select></label>
<p v-else>首行只作基准，后续按相邻读数差值计算。</p>
</div>
<h3>负荷列与仿真别名</h3>
<p v-if="grouped">每列对应同一工厂下的一个计量点，不重复创建整套设备。</p>
<p v-else>每个计量点创建一台独立仿真机，各自使用下方参数。总表与分表不相加。不同装机容量请分批创建。</p>
<label v-if="daily">横表计量点别名<input v-model="aliases[1]" maxlength="24"></label>
<div v-else class="columns"><template v-for="(s,i) in head" :key="i"><div v-if="i!==time"><label><input type="checkbox" v-model="selected" :value="i"> {{i+1}} · {{s||'未命名列'}} <small>首值 {{rows[1]?.[i]||'空'}}</small></label>
<input v-if="selected.includes(i)" v-model="aliases[i]" :aria-label="'列 '+(i+1)+' 别名'" maxlength="24"></div></template></div>
<p class="error" role="alert" v-if="check?.error">{{check.error}}</p>
<div v-if="valid" class="preview">
<h3>校验通过 · 每表 {{check.count.toLocaleString()}} 段</h3><p>{{check.start}} 至 {{check.end}}（不含终点）</p>
<div class="tablewrap"><table><thead><tr><th>计量点 · 点击预览</th><th>最小 kW</th><th>峰值 kW</th><th>累计 kWh</th></tr></thead><tbody><tr v-for="(s,i) in check.series" :key="i"><td><button type="button" class="link" @click="sample=i">{{labels[i]}}</button></td><td>{{fmt(s.min)}}</td><td>{{fmt(s.peak)}}</td><td>{{fmt(s.kwh)}}</td></tr></tbody></table></div>
<h3>起始 24 小时内的负荷</h3><Trend v-bind="graph" unit="kW"/></div>
</template>
</template>
<p v-else>2024 年双班制 · 35,136 段，含班次、周末和季节波动。仿真与实际计量无关。</p>
</section>
<section class="box"><h2>02　运行配置</h2>
<div v-if="source==='file'&&!profile" class="choice"><button type="button" :class="{selected:!siteMode}" @click="siteMode=false">独立仿真机</button><button type="button" :class="{selected:siteMode}" @click="siteMode=true">园区 / 工厂 / 多计量点</button></div>
<template v-if="grouped">
<div class="inputs"><label>所属园区<input list="park-options" aria-label="所属园区" required maxlength="40" v-model.trim="park" placeholder="选择已有园区或输入新名称"></label>
<datalist id="park-options"><option v-for="item in parks" :value="item" /></datalist>
<label>工厂名称<input required maxlength="40" aria-label="工厂名称" v-model="config.name" placeholder="例如 一厂"></label>
<label>播报方式<select v-model="mode"><option value="calendar">同期日期 · 北京时间</option><option value="sequence">按顺序回放</option></select></label></div>
<p v-if="mode==='calendar'">需要从零时开始的完整一年。按北京时间相同月日与整刻循环播报，不补写停机时段。源年没有闰日时跳过该日。</p>
<div v-if="!profile" class="inputs"><label v-for="(i,j) in selected">{{labels[j]}} · 口径<select :value="kinds[i]||'unverified'" @change="kinds[i]=$event.target.value"><option v-for="(title,key) in roles" :value="key">{{title}}</option></select></label></div>
<p>口径未核实不合计。叠加表的光伏参考仅适用于广州地区完整日，按夜间基线估算，不能作为实测。</p>
</template>
<div v-if="!grouped||mode==='sequence'" class="inputs">
<label v-if="!grouped">仿真机名称<input placeholder="例如 一厂 · 产线 A" maxlength="42" v-model="config.name" required></label>
<label>播报速度<select v-model="config.seconds"><option v-for="s in [1,5,15,30,60,300,900]" :value="s" :key="s">{{s}} 秒 / 段 · {{900/s}}×</option></select></label>
<label>结束行为<select v-model="config.loop"><option :value="false">播完暂停</option><option :value="true">循环 · 延续累计和 SOC</option></select></label></div>
<template v-if="!grouped"><p>每段对应 15 分钟。中山 2024 年逐时气象与广东工商业两部制参考价按月日时匹配。停用储能时功率和容量同时设为 0。</p>
<div class="group" v-for="[title,...fields] in groups" :key="title"><h3>{{title}}</h3><div class="inputs">
<label v-for="[key,caption,unit] in fields" :key="key">{{caption}} <small>{{unit}}</small>
<input required type="number" min="0" :step="key==='chargers'?1:'any'" v-if="key in config" v-model.number="config[key]">
<input required type="number" min="0" :step="key==='chargers'?1:'any'" v-else v-model.number="equipment[key]"></label></div></div>
</template></section>
</fieldset>
<div class="footer"><span v-if="error" class="error" role="alert">{{error}}</span><span v-else>创建后保持暂停，点「开始播报」才写入仿真帧。</span><button class="primary" type="submit" :disabled="busy||parsing||(source==='file'&&!profile&&!valid)">{{busy?'正在创建…':grouped?'确认创建工厂':'确认创建 '+(source==='file'?selected.length:1)+' 台'}}</button></div>
</form>
</template>
