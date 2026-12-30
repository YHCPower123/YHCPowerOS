<script setup lang="ts">
import {computed,defineAsyncComponent,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import DayChart,{type Line} from './DayChart.vue'
import SchematicStage,{type Mark} from './SchematicStage.vue'
import SampleMap,{type Pin} from './SampleMap.vue'
import {countText,readingText} from './energyDisplay'
import {balanceOf,flowWord,totalsOf,typeOf,type Company,type DaySum} from './energyScope'
import {boardsOf,kindNames,pageOfType,type Board,type Kind,type Level,type Page} from './energyMenu'
import {expectedToday,stateNames,type Attention,type OpsDevice} from './operations'
import type {PictureLoad} from './schematic'
import {hasTwin} from '../twins/twins'
import {refusal} from '../../../../../../packages/ui-components/src/map/refusal'
import {mapSource,readMapSource} from '../../application/mapSource'
import type {Campus} from './campusDirectory'
import type {Placed} from './AreaMap.vue'
const AreaMap=defineAsyncComponent(()=>import('./AreaMap.vue'))
const TwinStage=defineAsyncComponent(()=>import('../twins/TwinStage.vue'))
/** The big screen of all projects, a park or one project, for everything together or one kind of equipment. */
const props=defineProps<{level:Level;place:string;name:string;board:Board;page:Page;load:boolean;kinds:Kind[];companies:Company[];counted:Company[];parks:Campus[];groups:{id:string;name:string;companies:Company[]}[];day:DaySum|null;now?:number|undefined;word:string}>()
const emit=defineEmits<{page:[page:Page];device:[plan:number,device:OpsDevice|Attention];company:[plan:number,kind:Kind|null];group:[id:string];place:[id:string]}>()
const one=computed(()=>props.level==='company'?props.companies[0]:undefined)
const kind=computed(()=>props.board==='mix'?null:props.board),part=computed(()=>kind.value?props.counted.filter(c=>c.kinds.includes(kind.value!)):props.counted),all=computed(()=>totalsOf(part.value))
const boards=computed(()=>boardsOf(props)),title=computed(()=>props.name+(kind.value?` ${kindNames[kind.value]}大屏`:' 能源总览'))
const units=computed(()=>one.value&&kind.value?one.value.devices.filter(d=>d.type===typeOf[kind.value!]):[])
const colours={load:'#16263a',pv:'#c77f00',bat:'#2a78d6',ev:'#d14a7c',grid:'#7d94a8'} as Record<string,string>
const text=(v:number|null|undefined)=>v==null?'—':Math.abs(v)>=100?countText(v):readingText(v)
const kw=(v:number|null|undefined)=>text(v)+' kW'

// The picture, remembered for each level: a twin where there is one, the map for places far apart, else the schematic. Without a base map of this website there is only the invented town of the examples.
type Mode='twin'|'draw'|'map'
const modeNames:Record<Mode,string>={twin:'3D 孪生',draw:'3D 示意',map:'地图'}
const key='yhcpower.energy.screen-picture.v2',wanted=ref<Partial<Record<Level,Mode>>>((()=>{try{return JSON.parse(localStorage.getItem(key)??'{}')??{}}catch{return {}}})()),broken=ref('')
const mapFault=ref(false),realMap=computed(()=>!!mapSource.value&&!mapFault.value)
onMounted(()=>void readMapSource())
const modes=computed<Mode[]>(()=>[...(props.place&&broken.value!==props.place&&hasTwin(props.place)?['twin'] as const:[]),'draw',...(props.companies.length&&(realMap.value||props.companies.every(c=>c.org.sample))?['map'] as const:[])])
const mode=computed<Mode>(()=>[wanted.value[props.level],'twin',...(props.level!=='company'&&(props.level==='all'||!props.load)&&(props.companies.some(c=>c.org.sample||c.org.place)||props.parks.some(p=>p.place&&p.members.some(id=>props.companies.some(c=>c.id===id))))?['map'] as const:[])].find((m):m is Mode=>!!m&&modes.value.includes(m as Mode))??'draw')
function pick(m:Mode){wanted.value={...wanted.value,[props.level]:m};try{localStorage.setItem(key,JSON.stringify(wanted.value))}catch{/* Lasts until the page is left. */}}
const powerOf=(c:{row:Company['row'];load:number|null},k:Kind|null):string=>k==='pv'?'发电 '+kw(c.row.pv):k==='bat'?flowWord(c.row.battery)+' '+kw(c.row.battery==null?null:Math.abs(c.row.battery)):k==='ev'?'充电 '+kw(c.row.ev):c.load!=null?'用电 '+kw(c.load):''
const mainOf=(list:Company[])=>{const t=totalsOf(list),k=kind.value??(t.load!=null?null:(['pv','bat','ev'] as const).find(k=>list.some(c=>c.kinds.includes(k)))??null);return powerOf(t,k)||'等待读数'}
const troubled=(c:Company)=>c.state.issues.length>0
const names={pv:'pv',bat:'storage',ev:'charger'} as const
/** On top of everything, parks stand for their projects; where there are many projects, each kind of project stands for its own. */
const places=computed(()=>{
 const inside=new Set(props.groups.flatMap(g=>g.companies.map(c=>c.id)))
 const own=(list:Company[])=>kind.value?[names[kind.value]]:[...(list.some(c=>c.hasLoad&&c.load!=null)?['load']:[]),...(['pv','bat','ev'] as const).filter(k=>list.some(c=>c.kinds.includes(k))).map(k=>names[k])]
 const single=part.value.filter(c=>!inside.has(c.id)),sort=(c:Company)=>c.hasLoad?'load':c.kinds[0]??'load',sorts=[...new Set(single.map(sort))]
 const alone=!kind.value&&single.length>6&&sorts.length>1?sorts.map(k=>{const list=single.filter(c=>sort(c)===k);return {id:'k'+k,name:(k==='load'?'企业':kindNames[k as Kind]+(k==='ev'?'站':'电站'))+` ${list.length} 个`,list}}):single.map(c=>({id:'c'+c.plan,name:c.name,list:[c]}))
 return [...props.groups.flatMap(g=>{const list=g.companies.filter(c=>part.value.includes(c));return list.length?[{id:'g'+g.id,name:g.name,list}]:[]}),...alone]
  .map(p=>({...p,has:own(p.list),value:mainOf(p.list),bad:p.list.some(troubled)}))
})
const picture=computed<PictureLoad>(()=>{
 const c=one.value,odd=(d:OpsDevice)=>['warn','fault','offline'].includes(d.state)
 if(!c)return {kind:'many',data:{list:places.value.map(p=>({id:p.id,has:p.has}))}}
 const cabinets=c.devices.filter(d=>d.type==='STORAGE').map(d=>({soc:Math.round((d.soc??0)/5)*5,warn:odd(d)})),piles=c.devices.filter(d=>d.type==='CHARGER').map(d=>({on:d.guns?.filter(g=>g.state==='充电中').length??(d.state==='run'?1:0),off:odd(d)}))
 if(kind.value)return {kind:'units',data:{kind:names[kind.value],list:kind.value==='pv'?units.value.map(d=>({off:d.state==='offline',warn:odd(d)})):kind.value==='bat'?cabinets:piles}}
 return {kind:'company',data:{load:c.hasLoad,pv:c.kinds.includes('pv'),bat:cabinets.length?cabinets:null,ev:piles.length?piles:null}}
})
const unitValue=(d:OpsDevice)=>d.state==='offline'?'离线':d.type==='STORAGE'&&d.soc!=null?countText(d.soc)+'%':d.type==='CHARGER'&&d.power===0?'空闲':d.power!=null&&d.power<100?Math.round(d.power*10)/10+' kW':kw(d.power)
const short=(d:OpsDevice)=>d.name.replace(/(逆变器|储能柜|充电桩)$/,'').trim()||d.name
const marks=computed<Mark[]>(()=>{
 const c=one.value,t=all.value
 if(!c)return places.value.filter(p=>places.value.length<=10||p.bad).map(p=>({id:p.id,name:p.name,value:p.value,bad:p.bad}))
 if(kind.value)return units.value.map((d,i)=>({id:String(i),name:short(d),value:unitValue(d),bad:['warn','fault','offline'].includes(d.state)}))
 const grid=t.row.grid,out=grid!=null&&grid<-.05
 return [{id:'grid',name:out?'上网':'电网购电',value:kw(grid==null?null:Math.abs(grid))},...(c.hasLoad?[{id:'load',name:'工厂用电',value:kw(t.load)}]:[]),...(c.kinds.includes('pv')?[{id:'pv',name:'光伏发电',value:kw(t.row.pv)}]:[]),
  ...(c.kinds.includes('bat')?[{id:'storage',name:'储能'+flowWord(t.row.battery),value:kw(t.row.battery==null?null:Math.abs(t.row.battery))}]:[]),...(c.kinds.includes('ev')?[{id:'charger',name:'充电桩',value:kw(t.row.ev)}]:[])]
})
const flows=computed(()=>({pv:all.value.row.pv??0,bat:all.value.row.battery??0,ev:all.value.row.ev??0,grid:all.value.row.grid??0,load:all.value.load??0}))
// What the twin needs: the devices or companies, and only the kinds of power that are there.
const twinFlows=computed(()=>{const r=all.value.row;return {...(props.load?{load:all.value.load}:{}),...(props.kinds.includes('pv')?{pv:r.pv}:{}),...(props.kinds.includes('bat')?{storage:r.battery}:{}),...(props.kinds.includes('ev')?{charger:r.ev}:{}),grid:r.grid}})
const twinCompanies=computed(()=>one.value?[]:part.value.map(c=>({id:c.id,name:c.name,power:kind.value==='pv'?c.row.pv:kind.value==='bat'?c.row.battery:kind.value==='ev'?c.row.ev:c.load??c.row.pv})))
function touchedTwin(id:string){
 const c=one.value,d=c?.devices.find(d=>d.id===id),of=part.value.find(c=>c.id===id)
 if(c&&d)emit('device',c.plan,d);else if(of&&!c)emit('company',of.plan,kind.value);else if(c)emit('page',({grid:'meter',load:'load',pv:'inverter',storage:'cabinet',charger:'charger'} as Record<string,Page>)[id]??'overview')
}
function touched(id:string){
 const c=one.value
 if(!c){if(id[0]==='k')emit('page',id==='kload'?'sites':`screen-${id.slice(1) as Kind}`);else if(id[0]==='g')emit('group',id.slice(1));else emit('company',Number(id.slice(1)),kind.value);return}
 if(kind.value){const d=units.value[Number(id)];if(d)emit('device',c.plan,d);return}
 emit('page',({grid:'meter',load:'load',pv:'inverter',storage:'cabinet',charger:'charger'} as Record<string,Page>)[id]??'overview')
}
const pins=computed<Pin[]>(()=>part.value.map(c=>({id:'c'+c.plan,source:c.org.source,name:c.name,value:mainOf([c]),bad:troubled(c),icon:kind.value??(c.hasLoad?'load':c.kinds[0]??'load'),group:props.groups.find(g=>g.companies.includes(c))?.id})))

const placed=computed<Placed[]>(()=>part.value.map(c=>({id:c.id,org:c.org,park:props.parks.find(p=>p.members.includes(c.id)),name:c.name,value:mainOf([c]),bad:troubled(c),icon:kind.value??(c.hasLoad?'load':c.kinds[0]??'load')})))
function enter(id:string){const c=part.value.find(c=>c.id===id);if(c)emit('company',c.plan,kind.value)}

// Panels lie over the picture; it is framed in what they leave free.
const root=ref<HTMLElement>(),inset=ref([70,300,220,320]),full=ref(false)
let watcher:ResizeObserver|undefined
function measure(){
 const box=root.value,q=(s:string)=>box!.querySelector(s)?.getBoundingClientRect()
 if(!box)return
 const v=q('.view'),now=q('.now'),res=q('.res'),band=q('.band')
 if(!v?.width||!now||!res||!band)return
 inset.value=getComputedStyle(box.querySelector('.now')!).position==='absolute'?[70,v.right-res.left+10,v.bottom-band.top+8,now.right-v.left+10].map(Math.round):[20,12,12,12]
}
onMounted(()=>{if(typeof ResizeObserver==='undefined'||!root.value)return;watcher=new ResizeObserver(measure);watcher.observe(root.value);measure()})
onBeforeUnmount(()=>watcher?.disconnect())
watch([()=>props.board,full],()=>void nextTick(measure))
function leave(e:KeyboardEvent){if(e.key==='Escape'&&full.value)full.value=false}
onMounted(()=>addEventListener('keydown',leave));onBeforeUnmount(()=>removeEventListener('keydown',leave))

const flow=computed(()=>balanceOf(all.value)),sum=(l:[string,string,number][])=>l.reduce((s,x)=>s+x[2],0)
const used=computed(()=>{const d=props.day;if(!d)return [];const out=Math.min(d.out,d.total.pv);return ([['自己用','load',d.total.pv-out],['上网','grid',out]] as [string,string,number][]).filter(x=>x[2]>.05)})
const share=(v:number|null,of:number)=>v==null||!of?0:Math.min(100,Math.max(0,v/of*100))
const stored=computed(()=>all.value.soc==null||!all.value.storageKwh?null:all.value.storageKwh*all.value.soc/100)
const lasts=computed(()=>{const p=all.value.row.battery;return p!=null&&p>1&&stored.value!=null?stored.value/p:null})
const reached=computed(()=>{const c=one.value,e=c&&props.now?expectedToday(c.plant,props.now):null;return e&&props.day?props.day.total.pv/e*100:null})
const issues=computed(()=>part.value.flatMap(c=>c.state.issues.map(i=>({...i,company:c}))))
const curve=computed(()=>props.day?.curve??[]),at=computed(()=>curve.value.map(t=>t.at+450))
const lines=computed<Line[]>(()=>{
 const c=curve.value,line=(name:string,k:'grid'|'pv'|'battery'|'ev',colour:string,raw=false):Line=>({name,color:colours[colour]!,values:c.map(t=>t[k]==null?null:raw?t[k]:Math.max(0,t[k]!))})
 if(!kind.value&&props.load)return [line('电网购电','grid','grid'),line('储能放电','battery','bat'),line('光伏发电','pv','pv')]
 return [...(kind.value===null&&props.kinds.includes('pv')||kind.value==='pv'?[line('光伏发电','pv','pv')]:[]),...(kind.value===null&&props.kinds.includes('bat')||kind.value==='bat'?[line('储能（充电为负）','battery','bat',true)]:[]),...(kind.value===null&&props.kinds.includes('ev')||kind.value==='ev'?[line('充电桩','ev','ev')]:[])]
})
const over=computed<Line|undefined>(()=>!kind.value&&props.load?{name:'工厂用电',color:colours.load!,values:curve.value.map(t=>t.load)}:undefined)
const chartName=computed(()=>props.word+(kind.value==='pv'?'光伏功率':kind.value==='bat'?'储能功率，0 线以上是放电':kind.value==='ev'?'充电功率':props.load?'负荷和供电':'功率'))
</script>
<template>
 <section ref="root" class="screen" :class="{full}" :data-screen="board" :aria-label="title">
  <div class="view"><AreaMap v-if="mode==='map'&&realMap" :key="place" :source="mapSource!" :list="placed" :single="!!one" :inset="inset" :sum="ids=>mainOf(part.filter(c=>ids.includes(c.id)))" @pick="enter" @place="emit('place',$event)" @failed="mapFault=true"/>
   <SampleMap v-else-if="mode==='map'" :pins="pins" :groups="places.filter(p=>p.id[0]==='g').map(p=>({id:p.id.slice(1),name:p.name,value:p.value}))" :inset="inset" @pick="emit('company',Number($event.slice(1)),kind)" @group="emit('group',$event)"/>
   <TwinStage v-else-if="mode==='twin'" class="twin" :project="place" :devices="one?.devices??[]" :companies="twinCompanies" :flows="twinFlows" :focus="kind?names[kind]:''" :inset="inset" @pick="touchedTwin" @failed="broken=place"/>
   <SchematicStage v-else :picture="picture" :marks="marks" :flows="flows" :inset="inset" @pick="touched"/>
   <p v-if="mapFault&&refusal" class="refused" role="status" data-map-refused :style="{left:inset[3]!+8+'px',bottom:inset[2]!+8+'px'}">{{refusal.sure?'地图今日用量已满，通常第二天恢复。':'地图暂时打不开，可能是今日用量已满，通常第二天恢复。'}}</p></div>
  <header><h1>{{title}}</h1>
   <nav v-if="boards.length>1" class="seg" aria-label="大屏类型"><button v-for="[id,label] in boards" :key="id" type="button" data-web-allow :data-board="id" :aria-current="id===page?'page':undefined" @click="emit('page',id)">{{label}}</button></nav>
   <div class="end"><div v-if="modes.length>1" class="seg" role="group" aria-label="画面"><button v-for="m in modes" :key="m" type="button" data-web-allow :data-picture="m" :aria-pressed="mode===m" @click="pick(m)">{{modeNames[m]}}</button></div>
    <button type="button" class="btn" data-web-allow data-full @click="full=!full">{{full?'退出全屏':'全屏'}}</button></div></header>
  <section class="pan now" aria-label="此刻">
   <template v-if="kind==='pv'"><span>此刻光伏发电</span><strong>{{text(all.row.pv)}} <em>kW</em></strong><template v-if="all.pvKw"><div class="load"><i :style="{width:share(all.row.pv,all.pvKw)+'%',background:colours.pv}"/></div><p>装机 {{countText(all.pvKw)}} kWp，正在发出 {{countText(share(all.row.pv,all.pvKw))}}%</p></template>
    <template v-if="used.length"><h2>{{word}}发的电去了哪里</h2><div class="split"><i v-for="u in used" :key="u[0]" :style="{flex:u[2],background:colours[u[1]]}"/></div><ul><li v-for="u in used" :key="u[0]"><i :style="{background:colours[u[1]]}"/>{{u[0]}}<b>{{text(u[2])}} kWh</b><span>{{countText(u[2]/sum(used)*100)}}%</span></li></ul></template></template>
   <template v-else-if="kind==='bat'"><span>此刻储能{{flowWord(all.row.battery)}}</span><strong>{{text(all.row.battery==null?null:Math.abs(all.row.battery))}} <em>kW</em></strong><h2>剩余电量</h2><div class="soc"><i :style="{width:(all.soc??0)+'%'}"/><b>{{readingText(all.soc)}}%</b></div>
    <p v-if="stored!=null">还有 {{countText(stored)}} kWh，总容量 {{countText(all.storageKwh)}} kWh</p><p v-if="lasts!=null">按现在的功率还能放 {{readingText(lasts)}} 小时</p><dl class="two"><div><dt>{{word}}充电</dt><dd>{{text(day?.total.charge)}} <em>kWh</em></dd></div><div><dt>{{word}}放电</dt><dd>{{text(day?.total.discharge)}} <em>kWh</em></dd></div></dl></template>
   <template v-else-if="kind==='ev'"><span>此刻充电功率</span><strong>{{text(all.row.ev)}} <em>kW</em></strong><template v-if="all.guns.total"><h2>充电枪</h2><div class="load"><i :style="{width:share(all.guns.busy,all.guns.total)+'%',background:colours.ev}"/></div><p>{{all.guns.total}} 把枪，{{all.guns.busy}} 把正在充电，{{all.guns.total-all.guns.busy-all.guns.off}} 把空闲</p></template>
    <dl class="two"><div><dt>{{word}}充电</dt><dd>{{text(day?.total.ev)}} <em>kWh</em></dd></div><div><dt>{{word}}服务费</dt><dd>{{text(day?.revenue.charging)}} <em>元</em></dd></div></dl></template>
   <template v-else><span>{{load?'此刻工厂用电':'此刻光伏发电'}}</span><strong>{{text(load?all.load:all.row.pv)}} <em>kW</em></strong>
    <template v-for="side in ([['电从哪里来',flow.from],['用到哪里去',flow.to]] as const)" :key="side[0]"><template v-if="side[1].length"><h2>{{side[0]}}</h2><div class="split"><i v-for="u in side[1]" :key="u[0]" :style="{flex:u[2],background:colours[u[1]]}"/></div><ul><li v-for="u in side[1]" :key="u[0]"><i :style="{background:colours[u[1]]}"/>{{u[0]}}<b>{{kw(u[2])}}</b><span>{{countText(u[2]/sum(side[1])*100)}}%</span></li></ul></template></template></template>
  </section>
  <section class="pan res" :aria-label="word">
   <dl v-if="kind!=='ev'" :class="{tight:one&&units.length>6}"><div v-if="kind==='pv'||!kind&&kinds.includes('pv')"><dt>{{word}}光伏发电</dt><dd>{{text(day?.total.pv)}} <em>kWh</em></dd></div><div v-if="kind==='pv'&&all.pvKw"><dt>等效小时</dt><dd>{{readingText(day?day.total.pv/all.pvKw:null)}} <em>小时</em></dd></div><div v-if="kind==='pv'&&reached!=null"><dt>达到测算</dt><dd>{{countText(reached)}} <em>%</em></dd></div>
    <div><dt>{{word}}{{kind==='pv'?'光伏':kind==='bat'?'储能':''}}收益</dt><dd>{{text(kind==='pv'?day?.revenue.pv:kind==='bat'?day?.revenue.storage:day?.revenue.total)}} <em>元</em></dd></div><div v-if="kinds.includes('pv')&&!kind&&day?.saved!=null"><dt>光伏减排</dt><dd>{{readingText(day.saved/1000)}} <em>吨 CO₂</em></dd></div></dl>
   <template v-if="!kind"><h2>需要处理 {{issues.length}} 条<button type="button" data-web-allow @click="emit('page','alarm')">全部告警</button></h2>
    <button v-for="i in issues.slice(0,3)" :key="i.company.plan+i.id" type="button" class="sal" data-web-allow :class="i.state" @click="emit('device',i.company.plan,i)"><span>{{i.device}}：{{i.text.split('，')[0]}}<small v-if="!one">{{i.company.name}}</small></span></button><p v-if="!issues.length">目前没有需要处理的设备。</p></template>
   <template v-else-if="one"><h2>{{{pv:'逆变器',bat:'储能柜',ev:'充电桩'}[kind]}} {{units.length}} 台</h2>
    <button v-for="d in units" :key="d.id" type="button" class="un" data-web-allow :class="d.state" :title="d.note??stateNames[d.state]" @click="emit('device',one.plan,d)"><span>{{d.name}}</span><b>{{unitValue(d)}}</b><em v-if="d.guns?.length"><u v-for="g in d.guns" :key="g.name" :data-state="g.state" :title="g.name+' '+g.state"/></em><i v-else><u :style="{width:(kind==='bat'?d.soc??0:share(d.power,d.capacity??0))+'%',background:colours[kind]}"/></i></button>
    <p v-if="kind==='ev'" class="key"><u data-state="充电中"/>充电中<u/>空闲<u data-state="离线"/>离线</p></template>
   <template v-else><h2>{{part.length}} 个项目</h2><button v-for="c in part" :key="c.plan" type="button" class="un" data-web-allow :class="{warn:troubled(c)}" @click="emit('company',c.plan,kind)"><span>{{c.name}}</span><b>{{kind==='bat'?readingText(totalsOf([c]).soc)+'%':kind==='pv'?kw(c.row.pv):totalsOf([c]).guns.busy+' / '+totalsOf([c]).guns.total+' 把'}}</b><i><u :style="{width:(kind==='bat'?totalsOf([c]).soc??0:kind==='pv'?share(c.row.pv,c.plant.pvKw??0):share(totalsOf([c]).guns.busy,totalsOf([c]).guns.total))+'%',background:colours[kind]}"/></i></button></template>
  </section>
  <section class="pan band"><header><h2>{{chartName}}</h2><div v-if="over||lines.length>1" class="lg"><span v-if="over"><i class="l" :style="{background:over.color}"/>{{over.name}}</span><span v-for="l in [...lines].reverse()" :key="l.name"><i :style="{background:l.color}"/>{{l.name}}</span></div><small>单位 kW</small></header>
   <DayChart v-if="curve.length>1" class="ch" :type="over?'stack':'line'" :lines="lines" :over="over" :at="at" unit="kW" :now="now" :label="chartName"/><p v-else>{{word}}还没有记录。</p></section>
 </section>
</template>
<style scoped>
.refused{position:absolute;z-index:2;margin:0;border:1px solid #ecd9a8;border-radius:8px;background:#fff8e6;color:#6b4a00;padding:6px 12px;font-size:13px}
.screen{position:relative;height:100%;min-height:720px;overflow:hidden;background:#eef4fb;color:#16263a;font-size:14px;line-height:1.5;font-variant-numeric:tabular-nums}.screen.full{position:fixed;inset:0;z-index:2000;height:100vh}
.view{position:absolute;inset:0;background:linear-gradient(#dfeaf6,#f1f6fb)}h1,h2,p,dl,dd,ul{margin:0;padding:0}ul{list-style:none}button{font:inherit;color:inherit;border:0;background:none;cursor:pointer;padding:0;text-align:left}button:focus-visible{outline:2px solid #0d64b8;outline-offset:2px}
.screen>header{position:absolute;left:20px;right:20px;top:16px;display:flex;align-items:center;gap:16px;z-index:3;pointer-events:none}.screen>header>*{pointer-events:auto}h1{font-size:19px;line-height:38px;font-weight:700;background:#ffffffeb;border-radius:8px;padding:0 16px;box-shadow:0 3px 12px #1b365d14;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.end{margin-left:auto;display:flex;gap:10px}
.seg{display:flex;flex:none;background:#fffffff2;border:1px solid #c9dbee;border-radius:8px;padding:3px}.seg button{border-radius:6px;padding:0 14px;line-height:30px;white-space:nowrap;color:#33465b}.seg button:hover{background:#e8f2fc}.seg [aria-current],.seg [aria-pressed=true],.seg [aria-current]:hover,.seg [aria-pressed=true]:hover{background:#0d64b8;color:#fff}
.btn{border:1px solid #b9cde2;background:#fff;color:#0d64b8;border-radius:8px;min-height:38px;padding:0 14px;white-space:nowrap}
.pan{position:absolute;z-index:2;background:#ffffffeb;border:1px solid #fff;border-radius:12px;box-shadow:0 6px 24px #1b365d1f;padding:16px 18px;backdrop-filter:blur(8px)}.now{left:20px;top:72px;width:288px;max-height:calc(100% - 290px);overflow:auto}.res{right:20px;top:72px;width:258px;max-height:calc(100% - 290px);overflow:auto}.band{left:20px;right:20px;bottom:16px;padding:12px 18px 8px}
.now>span,.pan dt,.pan p,.pan small,.pan em{color:#4a617d}.now>strong{display:block;font-size:50px;line-height:1.1;font-weight:600;letter-spacing:-.02em;white-space:nowrap}.pan em{font-style:normal;font-weight:400;font-size:13px}.now>strong em{font-size:18px;letter-spacing:0}.pan p{font-size:13px;margin-top:6px}
.pan h2{font-size:14px;font-weight:600;margin:16px 0 8px;display:flex;justify-content:space-between}.pan h2 button{font-weight:400;color:#0d64b8}.res>h2:first-child{margin-top:0}.pan dl{display:grid;gap:10px}.pan dl.two{grid-template-columns:1fr 1fr;margin-top:18px}.pan dl.tight{grid-template-columns:1fr 1fr}.pan .tight dd{font-size:18px}.pan dd{font-size:22px;line-height:1.25;font-weight:600;white-space:nowrap}
.split,.load{display:flex;gap:2px;height:10px;margin:0 0 6px;border-radius:5px;overflow:hidden}.split i{min-width:3px}.load{background:#dfe8f1;margin-top:10px}
.now li{display:grid;grid-template-columns:10px 1fr auto 40px;gap:8px;align-items:center;line-height:1.8}.now li i{width:10px;height:10px;border-radius:3px}.now li b{font-weight:600}.now li span{color:#4a617d;text-align:right}
.soc{position:relative;height:38px;border:2px solid #9fb6cd;border-radius:8px;padding:3px;background:#f1f6fb}.soc i{display:block;height:100%;background:#2a78d6;border-radius:4px}.soc b{position:absolute;right:8px;top:4px;padding:0 6px;border-radius:4px;background:#ffffffd9;font-size:15px}
.un{display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:4px 6px;margin:0 -6px;width:calc(100% + 12px);border-radius:6px;font-size:13px}.un:hover{background:#e8f2fc}.un b{font-weight:600}.un>i{grid-column:1/-1;height:4px;border-radius:2px;background:#dfe8f1;overflow:hidden}.un i u{display:block;height:100%}.un.warn{background:#fff1d9}.un.fault,.un.offline{background:#fde6e4}.un em{grid-column:1/-1;display:flex;gap:4px;flex-wrap:wrap}.un em u,.key u{width:22px;height:7px;border-radius:2px;background:#d3dde8}u[data-state=充电中]{background:#d14a7c!important}u[data-state=离线]{background:#5f7186!important}
.pan .key{display:flex;gap:6px;align-items:center;font-size:12px;margin-top:8px}.key u:not(:first-child){margin-left:8px}
.sal{display:flex;gap:10px;align-items:baseline;padding:5px 0;font-size:13px;width:100%}.sal:hover{color:#0d64b8}.sal small{font-size:12px;display:block}.sal::before{content:"";width:9px;height:9px;border-radius:50%;background:#e04848;flex:none}.sal.warn::before{background:#e09a1f}
.band header{display:flex;gap:20px;align-items:baseline;flex-wrap:wrap}.band h2{margin:0}.band header small{margin-left:auto;font-size:13px}.ch{height:132px;margin-top:4px}
.lg{display:flex;gap:16px;flex-wrap:wrap;color:#4a617d;font-size:13px}.lg i{display:inline-block;width:14px;height:8px;border-radius:2px;margin-right:6px}.lg i.l{height:3px;vertical-align:3px}
@container(max-width:980px){.screen:not(.full){height:auto;display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:14px;overflow:visible}.screen:not(.full)>header{position:static;grid-column:1/-1;flex-wrap:wrap;gap:10px}.screen:not(.full)>.view{position:relative;inset:auto;height:420px;grid-column:1/-1;border-radius:12px;overflow:hidden;order:0}.screen:not(.full)>header{order:-1}.screen:not(.full)>.pan{position:static;width:auto;max-height:none;order:1}.screen:not(.full)>.band{grid-column:1/-1}}
@container(max-width:560px){.screen:not(.full){grid-template-columns:minmax(0,1fr)}.end{margin:0}}
</style>
