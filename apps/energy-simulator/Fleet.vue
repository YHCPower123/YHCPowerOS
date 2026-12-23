<script setup>
import {ref,computed,onMounted,onUnmounted,shallowRef} from 'vue'
import Plant from './Plant.vue'
import Builder from './Builder.vue'
import Trend from './Trend.vue'
import {fmt,api,bjt,download,base} from './io.js'
const modules=ref([]),items=ref([]),id=ref(''),history=shallowRef([]),choice=ref('meter'),point=ref('meter.kw')
const page=ref('main'),guard=ref(''),error=ref(''),busy=ref(false),note=ref(''),search=ref(''),speed=ref(96),upload=ref(false)
const selected=computed(()=>items.value.find(m=>m.id===id.value))
const group=computed(()=>modules.value.find(g=>g.key===choice.value))
const pts=computed(()=>group.value?.points||[])
const measure=computed(()=>pts.value.find(p=>p.key===point.value))
const last=computed(()=>{
 const latest=history.value.at(-1)
 return latest && latest.run>=selected.value?.run ? latest : null
})
const progress=computed(()=>last.value?.cycle?.toLocaleString()??(selected.value?.seq===0?'0':'—'))
const values=computed(()=>last.value?.points||{})
const past=computed(()=>history.value.filter(f=>f.run===last.value?.run))
const shown=computed(()=>past.value.slice(-speed.value))
const style={running:'运行中',paused:'已暂停',ended:'已播完'}
const state=computed(()=>error.value||guard.value?'待核实':style[selected.value?.state]||'连接中')
const now=ref(0)
const parks=computed(()=>[...new Set(items.value.map(m=>m.park).filter(Boolean))])
const machines=computed(()=>items.value.filter(m=>[m.park||'',m.config.name,...(m.meters||[]).map(x=>x.label)].join(' ').toLowerCase().includes(search.value.toLowerCase())))
const branches=computed(()=>[...parks.value,null].map(park=>({park,rows:machines.value.filter(x=>(x.park??null)===park)})).filter(s=>s.rows.length))
const curves=[['load','用电负荷','#008272'],['grid','电网购电','#2d6fc2'],['pv','光伏','#da870d'],['wind','风电','#9859c0'],['storage','储能净放电','#d35b56']]
const chart=computed(()=>({
 labels:shown.value.map(f=>f.interval.replace('T',' ')),
 series:page.value==='points'?[{label:measure.value?.label,values:shown.value.map(f=>f.points?.[point.value]),color:'#087b69'}]:
 curves.filter(([k])=>k!=='wind'||selected.value?.config.wind).map(([k,label,color])=>({label,color,values:shown.value.map(f=>f[k])}))
}))
const count=computed(()=>modules.value.reduce((n,m)=>n+m.points.length,0))
const stamp=computed(()=>last.value?.interval.replace('T',' ')||'暂无播报')
const enabled=computed(()=>Object.values(values.value).filter(x=>x!=null).length)
const path=computed(()=>base+'/'+id.value+'/frames?after='+(history.value.at(-1)?.seq||0))
const titles={main:'运行总览',points:'设备点位',stream:'播报记录'}
let epoch=0,timer
function clearSelection(mid){
 id.value=mid;history.value=[];guard.value='';error.value=''
}
function choose(mid){
 if(busy.value||id.value===mid)return
 clearSelection(mid);page.value='main';note.value='';refresh()
}
function selectGroup(m){
 choice.value=m.key;point.value=m.points[0].key;page.value='points'
}
function create(importing){
 if(busy.value)return
 upload.value=importing;note.value='';page.value='create'
}
function created(ids,plant){
 page.value='main';search.value='';clearSelection(ids[0]);note.value=plant?'已创建工厂，请核对后开始播报。':'已创建 '+ids.length+' 台独立仿真机，等待启动。';refresh()
}
function refresh(){
 clearTimeout(timer)
 const request=++epoch
 return read(request).finally(()=>{
  if(request===epoch)timer=setTimeout(refresh,Math.min(5000,1000*(selected.value?.config.seconds||3)))
 })
}
async function read(request){
 try{
   if(!modules.value.length){
     const schema=await api('/points')
     if(request!==epoch)return
     if(schema.version!==1)throw Error('点位定义版本不匹配')
     modules.value=schema.modules
   }
   const r=await api('?sites=true')
   if(request!==epoch)return
   items.value=r.items
   if(!selected.value)clearSelection(items.value[0]?.id||'')
   if(!selected.value){error.value='';return}
   const packet=await api('/'+id.value+'/frames?after='+(history.value.at(-1)?.seq||0))
   if(request!==epoch)return
   now.value=packet.now
   const previous=history.value.at(-1)
   const batch=packet.frames.filter(f=>f.seq>(previous?.seq||0))
   if(batch.length){
      const gap=previous&&batch[0].seq!==previous.seq+1
      if(gap)note.value='部分历史已超出保留范围，现展示最近连续帧。'
      history.value=[...(gap?[]:history.value),...batch].slice(-384)
   }
   guard.value=packet.now-packet.heartbeat>8?'服务时钟未更新，以下为最后读数':
    selected.value.state==='running'&&last.value&&packet.now-last.value.at>selected.value.config.seconds+8?'播报延迟，保留最后读数':''
   error.value=''
 }catch(e){if(request===epoch)error.value=e.message}
}
async function control(cmd){
 if(busy.value||!selected.value)return
 busy.value=true;clearTimeout(timer);epoch++;note.value=''
 try{await api('/'+id.value+'/'+cmd,{});await refresh()}
 catch(e){note.value='操作未确认 · '+e.message;await refresh()}
 finally{busy.value=false}
}
function exportCSV(){
 const defs=modules.value.flatMap(m=>m.points.map(p=>({...p,group:m.title})))
 download('能源仿真-'+id.value+'.csv',[['仿真机ID','轮次','序号','区间起点 UTC+8','播报时间 UTC+8','点表版本','负荷 kW','购电 kW',...defs.map(p=>p.group+' '+p.label+' ('+p.unit+') '+p.key)],
 ...history.value.map(f=>[id.value,f.run,f.seq,f.interval,bjt(f.at),f.pointVersion,f.load,f.grid,...defs.map(p=>f.points?.[p.key])])])
}
onMounted(refresh)
onUnmounted(()=>{clearTimeout(timer);epoch++})
</script>
<template>
<main v-if="page==='create'" class="create"><Builder :parks="parks" :upload="upload" @close="page='main';refresh()" @created="created"/></main>
<main v-else class="frame">
<aside><div class="sectionbar"><h2>仿真机 <small>{{items.length}}</small></h2><button class="icon" @click="refresh" :disabled="busy" aria-label="刷新仿真机">↻</button></div>
<button class="primary wide" @click="create(false)" :disabled="busy">＋ 新增仿真机</button>
<button class="wide" @click="create(true)" :disabled="busy">上传负荷数据 · 按厂播报</button>
<input type="search" placeholder="园区、工厂或计量点" aria-label="搜索仿真机" v-model="search">
<div class="machines">
<section v-for="branch in branches" :key="branch.park||''"><h3 class="parkname">{{branch.park||'独立仿真机'}} · {{branch.rows.length}}{{branch.park?' 厂':' 台'}}</h3>
<button v-for="m in branch.rows" :key="m.id" :class="{picked:m.id===id}" @click="choose(m.id)" :disabled="busy">
<b>{{m.config.name}}</b><small><i :class="m.state"></i>{{style[m.state]}}　{{m.park?m.meters.length+' 个计量点':m.config.seconds+' 秒 / 段'}}</small></button></section>
<p v-if="search&&!machines.length">没有匹配的仿真机</p></div>
<div class="asidehint">独立仿真环境<br>时间均为北京时间<br>不下发现场控制指令</div></aside>
<article>
<div class="error" v-if="error||guard" role="alert">{{error||guard}}</div><p class="notice" role="status" v-if="note">{{note}}</p>
<template v-if="selected">
<div class="sectionbar"><div><span class="overline">ENERGY SIMULATOR　 /　{{selected.source}}</span>
<h1>{{selected.config.name}} <span class="status"><i :class="!guard&&!error?selected.state:''"></i>{{state}}</span></h1></div>
<div class="tools">
<button v-if="!selected.park" @click="exportCSV" :disabled="!last">导出点位 CSV ↓</button>
<button v-if="selected.state==='running'" :disabled="busy||!!error" @click="control('pause')">暂停播报</button>
<button v-else-if="selected.state==='paused'" class="primary" :disabled="busy||!!error" @click="control('start')">开始播报</button>
<button v-else class="primary" :disabled="busy||!!error" @click="control('replay')">从头重播</button>
</div></div>
<Plant v-if="selected.park" :key="id" :site="selected" :history="history" :now="now" />
<template v-else>
<nav><button v-for="(s,key) in titles" :key="key" :aria-current="page===key?'page':undefined" @click="page=key">{{s}}</button></nav>
<div class="ribbon"><div><small>仿真区间起点 · 15 分钟</small><b>{{stamp}}</b></div><div><small>最近落盘 · 实际时间</small><b>{{bjt(last?.at)}}</b></div><div><small>播报进度 · 第 {{last?.run??selected.run}} 轮</small><b>{{progress}} / {{selected.n.toLocaleString()}}</b></div><div><small>{{selected.config.loop?'循环播报':'单次播报'}}</small><b>{{900/selected.config.seconds}}× · {{selected.config.seconds}} 秒 / 段</b></div></div>
<p class="notice" v-if="!last">{{error?'本次未能读取播报记录':selected.state==='running'||selected.seq>0?'正在同步已落盘的播报帧…':'暂无读数，开始播报后将按输入曲线推进。'}}</p>
<p class="notice" v-else-if="!last.points">本帧来自旧版，未采集的扩展点位保持空白。新帧将在播报时生成。</p>
<template v-if="page==='main'">
<section class="kpis"><div v-for="[key,title,total,unit] of [['load','企业负荷','load','kW'],['pv','光伏出力','pv','kW'],['storage','储能净放电','discharge','kW'],['grid','电网购电','grid','kW']]" :key="key"><span>{{title}}</span><div><strong>{{fmt(last?.[key])}}</strong> {{unit}}</div><small>{{key==='storage'?'累计放电':'本轮累计'}} {{fmt(last?.total[total])}} kWh</small></div></section>
</template>
<div v-if="page==='points'" class="box"><div class="sectionbar"><h2>设备点位</h2><span>本帧有值 {{enabled}} / {{count}}</span></div>
<div class="choice"><button v-for="g in modules" :key="g.key" :class="{selected:choice===g.key}" @click="selectGroup(g)">{{g.title}} · {{g.points.length}}</button></div>
<p>{{group?.note}}。点击点位查看其历史曲线。未配置或缺测显示「—」。</p>
<div class="readings"><button v-for="p in pts" :key="p.key" :class="{selected:p.key===point}" @click="point=p.key">
 <span>{{p.label}}</span><b>{{fmt(values[p.key],p.unit==='把'?0:3)}} <small>{{p.unit}}</small></b>
 <small>{{p.key}} · {{p.kind==='输入'?selected.source:p.kind}}</small></button></div></div>
<section v-if="page!=='stream'&&last" class="box">
<div class="sectionbar"><h2>{{page==='points'?measure?.label+'变化':'供需功率趋势'}}</h2>
<select v-model="speed" aria-label="查看区间"><option :value="24">最近 6 小时</option><option :value="96">最近 24 小时</option><option :value="384">最近 4 天</option></select></div>
<Trend v-if="chart.series.some(s=>s.values.some(Number.isFinite))" v-bind="chart" :unit="page==='points'?measure?.unit:'kW'"/>
<div v-else-if="measure?.key==='ess.mode'||measure?.key==='meter.tier'" class="states"><span v-for="f in shown.slice(-8)" :key="f.seq">{{f.interval.slice(11)}}　{{fmt(f.points?.[point])}}</span></div>
<p v-else>本时段无有效读数。请核对设备是否已配置，或切换点位。</p>
<p v-if="page==='main'">放电为正，充电为负。{{fmt(last.tier)}}时段 · {{fmt(last.price,4)}} 元/kWh　{{last.mode}} · SOC {{fmt(last.soc)}}%　余电上网 {{fmt(last.export)}} kW</p>
</section>
<section class="box" v-if="page==='main'"><div class="sectionbar"><h2>设备模块</h2><small>12 类 · {{count}} 个仿真点位</small></div>
<div class="readings"><button v-for="g in modules" :key="g.key" @click="selectGroup(g)">
<span>{{g.title}} <small>↗</small></span><b>{{fmt(values[g.points[0].key])}} <small>{{g.points[0].unit}}</small></b><small>{{g.points[0].label}}</small></button></div></section>
<section v-if="page==='stream'" class="box"><div class="sectionbar"><h2>已提交的播报帧</h2><small>最近 {{history.length}} 条 · 最多 384 条</small></div>
<p>按序号增量读取，需当前管理员会话。下方为下一批读取路径，导出包含当前保留的各轮数据。旧帧缺失的扩展列留空。</p>
<code>{{path}}</code>
<div class="tablewrap"><table><thead><tr><th>序号</th><th>轮次</th><th>仿真时间</th><th>负荷 kW</th><th>光伏 kW</th><th>储能 kW</th><th>购电 kW</th><th>落盘时间</th></tr></thead>
<tbody><tr v-for="f in [...history].reverse()" :key="f.seq"><td>{{f.seq}}</td><td>{{f.run}}</td><td>{{f.interval.replace('T',' ')}}</td><td>{{fmt(f.load)}}</td><td>{{fmt(f.pv)}}</td><td>{{fmt(f.storage)}}</td><td>{{fmt(f.grid)}}</td><td>{{bjt(f.at)}}</td></tr></tbody></table></div></section>
<section class="box" v-if="page==='main'"><h2>数据与设备参数</h2>
<p>{{selected.start.replace('T',' ')}} 起 · 峰值 {{fmt(selected.peak)}} kW。光伏 {{selected.config.pv}} kWp，风电 {{selected.config.wind}} kW，储能 {{selected.config.kw}} kW / {{selected.config.kwh}} kWh，购电目标 {{selected.config.limit}} kW。</p>
<p v-if="selected.equipment">变压器 {{selected.equipment.kva}} kVA · {{selected.equipment.voltage}} V，充电 {{selected.equipment.chargers}} × {{selected.equipment.gun_kw}} kW。</p>
<p>参考中山 2024 逐时气象和广东工商业两部制电量价。模拟读数不用于结算。充电与车间均为负荷子项，水气及冷热按活动强度估算。</p></section>
</template></template><p v-else-if="!error">正在读取仿真机…</p>
</article></main></template>
