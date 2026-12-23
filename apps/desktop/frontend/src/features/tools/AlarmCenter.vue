<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,shallowRef} from 'vue';
import {invoke} from '@tauri-apps/api/core';
import {proposalPort} from '../proposals/proposalModels';
import {stampLocal} from './pointHistory';
import {analyse,alarmWorkbook,names,grades,evidence,levelName,phases,state,type Entry,type Page} from './alarmReport';
import AlarmRecord from './AlarmRecord.vue';

const status=shallowRef<Page>(),data=shallowRef<Page>(),dialog=ref<HTMLDialogElement>();
const visible=ref(false),history=ref(false),kind=ref(''),search=ref(''),start=ref(''),end=ref(''),offset=ref(0);
const level=ref(-1),stage=ref<keyof typeof phases|''>(''),selected=shallowRef<Entry>();
const loading=ref(false),error=ref(''),unavailable=ref(false),saving=ref(false),feedback=ref(''),applied=ref('');
const count=computed(()=>status.value?.active??0);
const latest=computed(()=>status.value?.events[0]);
const issue=computed(()=>{
 const p=status.value;
 if(unavailable.value)return '告警服务暂不可用';
 if(!p)return '正在读取';
 if(!p.desired)return '采集已停止';
 if(p.pending)return '采集中断 · 等待后台恢复';
 if(!p.stamp||p.now-p.stamp>6)return '等待告警检测';
 return '';
});
const rows=computed(()=>data.value?.events??[]);
const shown=computed(()=>history.value?rows.value.slice(offset.value,offset.value+20):rows.value);
const total=computed(()=>data.value?.total??rows.value.length);
const stats=computed(()=>analyse(history.value?rows.value:[]));
const metrics=computed(()=>{
 const s=stats.value;
 return [['告警总数',s.total],['告警中',s.active],['自然恢复',s.recovered],['待确认',s.pending],['已处理',s.done],
 ['平均确认耗时',s.meanAck==null?'—':s.meanAck+' 秒']];
});
const mode=ref<'ranking'|'types'|'daily'>('ranking');
const bars=computed(()=>mode.value==='daily'?stats.value.daily.slice(-7):stats.value[mode.value].slice(0,5));
const max=computed(()=>Math.max(1,...bars.value.map(b=>b.count)));
const filters=computed(()=>[start.value||'不限',end.value||'不限',search.value.trim()||'全部设备和点位',
 names[kind.value]||'全部类型',grades[level.value]||'全部等级',stage.value?phases[stage.value]:'全部进度'].join(' · '));
const changed=computed(()=>history.value&&applied.value!==filters.value);
let poll:number|undefined,busy=false,serial=0;
async function request(arg:unknown){
 const p=await invoke<Page>('energy_collector_control',{op:'alarm_query',arg});
 if(!Array.isArray(p?.events))throw Error();
 return p;
}
async function refresh(){
 if(busy)return;
 busy=true;
 try{status.value=await request({});unavailable.value=false}
 catch{unavailable.value=true}
 finally{busy=false}
 if(visible.value&&!history.value&&!loading.value&&!selected.value)void query(offset.value,true);
}
async function query(pos=0,auto=false){
 const id=++serial;
 const from=history.value&&start.value?Math.floor(Date.parse(start.value+'T00:00:00')/1000):0;
 const until=history.value&&end.value?new Date(end.value+'T00:00:00'):null;
 if(until)until.setDate(until.getDate()+1);
 const to=until?Math.floor(until.getTime()/1000):null;
 const description=filters.value;
 if(!auto){data.value=undefined;feedback.value=''}
 error.value='';
 if(to&&to<=from){error.value='结束日期不能早于开始日期';loading.value=false;return}
 loading.value=true;
 try{
  const page=await request({open:true,history:history.value,snapshot:history.value,offset:history.value?0:pos,
   kind:kind.value,level:level.value,stage:stage.value,search:search.value,start:from,end:to});
  if(id!==serial)return;
  if(page.oversize){error.value='共 '+page.total+' 条告警。请缩小筛选范围，每次最多查询 20,000 条告警、50,000 条处理记录。';return}
  if(!history.value&&!page.events.length&&pos>0){void query(0);return}
  offset.value=history.value?Math.min(pos,20*Math.max(0,Math.ceil(page.events.length/20)-1)):pos;
  data.value=page;applied.value=description;
 }catch{if(id===serial)error.value='没有读取到告警，请重新查询。'}
 finally{if(id===serial)loading.value=false}
}
function open(showHistory=false){
 history.value=showHistory;kind.value='';search.value='';start.value='';end.value='';
 level.value=-1;stage.value='';visible.value=true;
 if(!dialog.value?.open)dialog.value?.showModal();
 void query();
}
function turn(delta:number){
 const next=offset.value+delta;
 if(history.value)offset.value=next;else void query(next);
}
async function recordSaved(id:number){
 selected.value=undefined;
 await query(offset.value);
 feedback.value='告警 #'+id+' 的处理记录已保存';
 void refresh();
}
async function save(){
 const snapshot=data.value;
 if(!snapshot?.events.length||!history.value||changed.value||saving.value||loading.value)return;
 saving.value=true;feedback.value='正在生成 Excel…';
 try{
  const file=await alarmWorkbook(snapshot.events,snapshot.now,applied.value);
  const tag=stampLocal(snapshot.now).replace(/[-: ]/g,'');
  const path=await proposalPort.saveExport('历史告警-'+tag+'.xlsx',file);
  feedback.value=path?'已保存到 '+path:'已取消保存';
 }catch{feedback.value='保存失败，请检查文件占用和可写空间后重试。'}
 finally{saving.value=false}
}
onMounted(()=>{void refresh();poll=window.setInterval(refresh,2000)});
onUnmounted(()=>{++serial;window.clearInterval(poll)});
</script>
<template>
 <div class="alarm" :class="{urgent:count||status?.pending,waiting:issue&&!status?.pending}">
  <button class="strip" type="button" @click="open()" data-live-alarms>
   <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4zM9 20q3 4 6 0M12 1v2"/></svg>
   <b>实时告警</b><em>{{unavailable?'—':count}}</em>
   <span v-if="issue">{{issue}}</span>
   <template v-else-if="latest"><b :class="'level l'+latest.level">{{levelName(latest)}}</b><b>{{names[latest.kind]}}</b>
    <span>{{latest.label}}　{{evidence(latest)}}</span><time>{{phases[latest.stage]}}　{{stampLocal(latest.started).slice(11)}} 触发</time></template>
   <span v-else>暂无活动告警</span>
  </button>
  <button class="past" type="button" data-alarm-history @click="open(true)">历史告警　›</button>
 </div>
 <dialog class="events" ref="dialog" aria-label="告警管理" @keydown.esc.stop @cancel="saving&&$event.preventDefault()" @close="visible=false">
  <div class="top"><h2>告警管理</h2><span>本地采集 · 按触发时间查询</span><button :disabled="saving" aria-label="关闭告警" @click="dialog?.close()">×</button></div>
  <div class="tabs">
   <button :disabled="saving" :aria-pressed="!history" @click="open()">实时告警　{{count}}</button>
   <button :disabled="saving" :aria-pressed="history" @click="open(true)">历史告警</button>
   <span>{{issue||'后台检测中'}} · 规则在「配置管理 → 告警管理」设置</span>
   <button class="excel" v-if="history" :disabled="!total||!!error||saving||loading||changed" @click="save">导出 Excel</button>
  </div>
  <form class="filters" @submit.prevent="!saving&&query()">
   <input v-model="search" type="search" placeholder="设备 / 点位 / 编号" aria-label="查询告警点位" maxlength="60">
   <select v-model="kind" aria-label="告警类型" @change="query()"><option value="">全部类型</option><option v-for="(label,id) in names" :key="id" :value="id">{{label}}</option></select>
   <select v-model.number="level" aria-label="筛选告警等级" @change="query()"><option :value="-1">全部等级</option><option v-for="n in [3,2,1,0]" :key="n" :value="n">{{grades[n]}}</option></select>
   <select v-model="stage" aria-label="处理进度" @change="query()"><option value="">全部进度</option><option v-for="(label,id) in phases" :key="id" :value="id">{{label}}</option></select>
   <template v-if="history"><input v-model="start" type="date" aria-label="告警开始日期">至<input v-model="end" type="date" aria-label="告警结束日期"></template>
   <button type="submit" :disabled="saving">查询</button><button type="button" :disabled="saving" @click="open(history)">重置</button>
  </form>
  <div v-if="history&&data" class="overview">
   <div class="metrics">
    <div v-for="(pair,i) in metrics" :key="i"><small>{{pair[0]}}</small><b>{{pair[1]}}</b></div>
   </div>
   <div v-if="total" class="charts">
    <section>
     <h3>等级分布 <small>按触发时等级</small></h3>
     <div class="stack"><i v-for="g in stats.levels" :key="g.level" :class="'l'+g.level" :style="{width:g.count*100/total+'%'}"/></div>
     <div class="legend"><span v-for="g in stats.levels" :key="g.level" :class="'l'+g.level">{{g.name}} <b>{{g.count}}</b></span></div>
    </section>
    <section>
     <div class="switch">
      <button :aria-pressed="mode==='ranking'" @click="mode='ranking'">设备排行</button>
      <button :aria-pressed="mode==='types'" @click="mode='types'">类型分布</button>
      <button :aria-pressed="mode==='daily'" @click="mode='daily'">按日趋势</button>
      <small>{{mode==='daily'?'最近 7 个有告警日':'前 5 项'}} · 次</small>
     </div>
     <div class="bars">
      <div v-for="(b,i) in bars" :key="i" :title="b.name+' · '+b.count+' 次'">
       <b>{{b.count}}</b><i :style="{width:b.count*100/max+'%'}"/><small>{{b.name}}</small>
      </div>
     </div>
    </section>
   </div>
  </div>
  <p v-if="error" role="alert">{{error}}</p>
  <p v-else-if="!shown.length">{{loading?'读取中…':history?'暂无匹配的历史记录':'暂无匹配的活动告警'}}</p>
  <div v-else class="scroll">
   <table>
    <thead><tr><th>等级 / 类型</th><th>设备与点位</th><th>触发读数与判据</th><th>触发 / 结束时间</th><th>运行 / 处理</th><th>处理记录</th></tr></thead>
    <tbody><tr v-for="e in shown" :key="e.id">
     <td><b :class="'level l'+e.level">{{levelName(e)}}</b><small>{{names[e.kind]}}</small></td>
     <td>{{e.label}}<small>#{{e.id}}</small></td>
     <td>{{evidence(e)}}</td>
     <td>{{stampLocal(e.started)}}<small>{{e.ended?stampLocal(e.ended):'持续中'}}</small></td>
     <td><b :class="e.ended?'done':'hot'">{{state(e)}}</b><small>{{phases[e.stage]}}</small></td>
     <td><button @click="selected=e" :aria-label="'告警 '+e.id+' '+(e.stage==='new'?'确认告警':'处理记录')">{{e.stage==='new'?'确认告警':e.stage==='done'?'查看记录':'跟进处理'}} ›</button></td>
    </tr></tbody>
   </table>
  </div>
  <div class="pages">
   <span>{{loading&&!data?'查询中':'共 '+total+' 条 · 第 '+(1+offset/20)+' 页'}}{{history&&data?'　快照 '+stampLocal(data.now):''}}</span>
   <button :disabled="!offset" @click="turn(-20)">上一页</button><button :disabled="offset+20>=total" @click="turn(20)">下一页</button>
   <button :disabled="saving" @click="dialog?.close()">返回大屏</button>
  </div>
  <div v-if="feedback||(changed&&data)" class="feedback" role="status">{{changed&&data?'筛选已更改，请查询后再导出。':feedback}}</div>
  <AlarmRecord v-if="selected" :entry="selected" @close="selected=undefined" @saved="recordSaved"/>
 </dialog>
</template>
<style scoped>
.alarm,.strip,.top,.tabs,.filters,.pages{display:flex;align-items:center;gap:12px;min-width:0}
.alarm{--tone:#6ce9ce;color:var(--tone);border:1px solid #22526a;background:#0c273b;border-radius:7px;padding:0 13px}
.alarm.waiting{--tone:#ffd084}.alarm.urgent{--tone:#ff9686;background:linear-gradient(90deg,#422533,#211e2e);border-color:#82404a}
.alarm .strip{flex:1;text-align:left;padding:8px 0;white-space:nowrap;min-width:0;overflow:hidden}
.strip svg{flex:none}.strip span{overflow:hidden;text-overflow:ellipsis;color:#daeaf8}.strip time{margin-left:auto;color:#bfccda;font-size:.9em}
.strip em{border-radius:6px;font:700 15px/1.5 "Segoe UI";min-width:26px;text-align:center;color:#101821;background:var(--tone)}
.alarm .past{padding:6px 0 6px 15px;border-left:1px solid #486076;border-radius:0;color:#c0dfff;white-space:nowrap}
.events{background:#0b1d32;color:#e0efff;box-sizing:border-box;border:1px solid #355573;border-radius:14px;width:min(1060px,96vw);max-height:90vh;padding:22px;margin:auto;color-scheme:dark;font:14px/1.5 "Microsoft YaHei UI",sans-serif}
.events[open]{display:flex;flex-direction:column;gap:16px}.events::backdrop{background:#010915b8}
.events button,.filters input,.filters select{background:#102d48;border:1px solid #30516e;border-radius:6px;color:#d7e8fa;min-width:0;padding:7px 12px;font:inherit}
.filters,.tabs,.pages{flex-wrap:wrap}.events .top h2{font-size:20px}
.events button[aria-pressed=true],.filters button[type=submit]{background:#105760;border-color:#4aced6;color:#b0fff1}
.events button:hover{background:#24506c}.events button:disabled{opacity:.45;cursor:default}
.tabs span,.top span,.pages span{font-size:13px;color:#9ebcd7}
.top button{margin-left:auto;font-size:22px;line-height:1}.pages span{margin-right:auto}
.events p{padding:50px 0;text-align:center;color:#bed6ec}
.scroll{overflow:auto;min-height:94px}
.events table{width:100%;border-collapse:collapse;min-width:690px}
.events th,.events td{padding:12px;text-align:left;border-bottom:1px solid #203c57;font-size:14px}
.events th{position:sticky;top:0;background:#122d46;color:#a9c4de;font-size:13px}
.events td:last-child{white-space:nowrap}.events td small{display:block;color:#93b2ca;margin-top:4px;font-size:12px}
.hot{color:#ff9c87}.done{color:#5de5c2}
@container(max-width:780px){.strip time{display:none}.strip{gap:7px}}
.alarm button{background:none;border:none;color:inherit;cursor:pointer;font:inherit}
.events{width:min(1190px,96vw);padding:18px 22px;overflow:auto;max-height:93vh}
.events[open]{gap:10px}.events h2,.events h3{margin:0;line-height:1.3}
.events button{cursor:pointer}.tabs .excel{margin-left:auto;background:#117062;border-color:#25a391;color:#ebfffc}
.events .filters{gap:7px}.filters input,.filters select{padding:7px 8px}.filters input[type=search]{flex:1;min-width:144px;max-width:250px}
.events .scroll{min-height:148px;scrollbar-color:#305470 #0c2238}
.events table{min-width:920px}.events td,.events th{padding:8px 10px;line-height:1.4}
.events td:nth-child(4){white-space:nowrap;font-variant-numeric:tabular-nums}
.events td button{font-size:13px;color:#96edf3;border-color:#21576c;padding:6px 9px}
.level{padding:2px 7px;border:1px solid currentColor;display:inline-block;font-size:12px;border-radius:5px;white-space:nowrap}
.l3{color:#ff948c}.l2{color:#ffd288}.l1{color:#72dcec}.l0{color:#9bafca}
.feedback{font-size:12px;color:#7fdfd1;overflow-wrap:anywhere}.events p[role=alert]{color:#ffb29e}
.overview{display:grid;gap:9px}.metrics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.metrics div,.charts section{border:1px solid #223f5c;background:#0e263e;border-radius:8px;min-width:0;padding:8px 14px}
.metrics b{display:block;font:600 22px/1.3 "Segoe UI",sans-serif;white-space:nowrap}.metrics div:nth-child(2){color:#ff9b8e}.metrics div:nth-child(3),.metrics div:nth-child(5){color:#76dfcf}.metrics div:nth-child(4){color:#ffd288}
.overview small{font-weight:400;color:#a2bad2;font-size:12px}
.charts{display:grid;grid-template-columns:1fr 1.35fr;gap:9px}
.charts h3{font-size:14px;margin-top:4px}.charts h3 small{margin-left:6px}
.stack,.legend,.switch{display:flex;align-items:center}.stack{margin:20px 0 11px;overflow:hidden;border-radius:4px}
.stack i{background:currentColor;height:10px}.legend{gap:10px;flex-wrap:wrap;font-size:13px;justify-content:space-between}
.switch{gap:5px;flex-wrap:wrap}.switch small{margin-left:auto}.switch button{font-size:12px;padding:2px 7px}
.bars{display:grid;gap:3px;margin-top:8px}
.bars>div{display:grid;grid-template-columns: minmax(72px,28%) 1fr 44px;align-items:center;gap:12px;font-size:12px;line-height:1.3}
.bars i{min-width:2px;background:linear-gradient(90deg,#347fcb,#52d9cf);height:7px;border-radius:2px}
.bars b{order:2;text-align:right}.bars small{order:-1;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
@media(max-width:860px){.charts{grid-template-columns:1fr}.metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.events{padding:12px}.events .tabs span{display:none}.legend{justify-content:flex-start}}
</style>
