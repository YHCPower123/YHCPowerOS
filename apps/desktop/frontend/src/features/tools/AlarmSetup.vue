<script setup lang="ts">
import HelpTip from '../../components/HelpTip.vue';
import {computed,onMounted,onUnmounted,ref} from 'vue';
import {invoke} from '@tauri-apps/api/core';
import {grades} from './alarmReport';
import type {HistoryDevice,HistoryPoint} from './pointHistory';

/** One project shows the rules of its own points, 配置管理 how alarms are announced. Both save the whole. */
const props=defineProps<{part?:'rules'|'notice';devices?:string[]}>();
type Rule={device:string;point:string;unit:string;mode:string;enabled:boolean;high:number|null;low:number|null;n:number;miss:number};
type Policy={offline:number;interrupt:number;points:Rule[]};
type Levels={offline:number;interrupt:number;points:{device:string;point:string;level:number}[]};
type Notice={sound:boolean;popup:boolean;seconds:number};
type Delivery={resident?:{phase:string;bound:boolean;credits:number;age:number;ack:number};enabled:boolean;desired:boolean;live:boolean;fault:string};
type Receiver={id:string;name:string};
type Mobile={eligible:boolean;enabled:boolean;epoch:number;people:Receiver[];routes:string[][];points:number;stale?:boolean};
type Saved={wechat?:Mobile;notices?:Notice[];delivery?:Delivery;grades?:Levels;plan:number;revision:number;devices:HistoryDevice[];settings:Policy};
type Row={level:number;device:HistoryDevice;point:HistoryPoint;rule:Rule};
const defaults=()=>[0,300,60].map(seconds=>({sound:false,popup:false,seconds}));
const intervals=[0,5,10,30,60,180,300,600,900,1800,3600];
const intervalLabel=(n:number)=>n===0?'仅首次':n<60?n+' 秒':n===3600?'1 小时':n/60+' 分钟';
const notices=ref<Notice[]>(defaults()),delivery=ref<Delivery>();
const hint=computed(()=>{
 const s=delivery.value;
 if(!s)return '正在读取通知状态';
 if(s.fault)return ({wechat:'微信通知预览暂不可用',sound:'系统声音不可用',popup:'桌面弹窗不可用',runtime:'通知程序不完整，请重新安装桌面端',launch:'通知没有启动成功',storage:'无法读取通知状态'} as Record<string,string>)[s.fault]||'通知服务不可用';
 if(!s.enabled)return '通知未开启';
 if(!s.desired)return '等待启动采集';
 return s.live?'后台通知运行中':'正在等待通知启动';
});
let timer:number|undefined,reading=false,epoch=0;
async function checkDelivery(){
 if(!saved.value?.notices||saving.value||reading||!delivery.value?.enabled&&!delivery.value?.fault)return;
 const id=epoch;
 reading=true;
 try{
  const state=await invoke<Delivery>('energy_collector_control',{op:'alarm_notice_status',arg:null});
  if(epoch===id)delivery.value=state;
 }catch{if(epoch===id&&delivery.value)delivery.value={...delivery.value,fault:'storage'}}
 finally{reading=false}
}
const saved=ref<Saved>(),loading=ref(true),failed=ref(false),saving=ref(false);
const cloud=ref(false),routes=ref<string[][]>([[],[],[]]),who=ref(''),opening=ref(false),feedback=ref('');
const mobile=computed(()=>saved.value?.wechat);
const phone=computed(()=>mobile.value?.people.some(p=>p.id==='phone'));
const inScope=computed(()=>cloud.value&&routes.value.some(group=>group.includes('phone')));
const syncState=computed(()=>{
 const s=delivery.value?.resident;
 if(!s||!delivery.value?.desired)return '等待后台采集';
 const label=({idle:'等待连接',waiting:'请在手机输入电脑显示的配对码',needs_binding:'等待首次绑定',subscribed:'已有一次订阅',sending:'正在发送',sent:'微信已受理',uncertain:'发送结果未确认，不自动重发',limit:'本次通知次数已用完',revoked:'已撤销',expired:'授权过期',refused:'暂时无法连接提醒服务',overflow:'待同步告警过多',offline:'暂时离线，自动重连',paired:'已连接'} as Record<string,string>)[s.phase]||'未连接';
 return [s.bound?'已绑定':'未绑定',label,s.bound&&!s.credits&&['paired','sent'].includes(s.phase)?'微信一次性通知需在小程序单独订阅':'',s.age>30&&s.bound?'连接待恢复':'',s.ack?'最近手机确认 '+new Date(s.ack*1000).toLocaleString():''].filter(Boolean).join(' · ');
});
async function bindPhone(){
 if(!inScope.value||dirty.value||opening.value||delivery.value?.resident?.bound)return;
 opening.value=true;feedback.value='';
 try{
  await invoke('energy_collector_control',{op:'alarm_wx_bind',arg:null});
  feedback.value='请在电脑上查看配对码。';
 }catch{feedback.value='请核对是否已启动后台采集、保存接收人并连接提醒服务。'}
 finally{opening.value=false}
}
const audience=computed(()=>mobile.value?.people.filter(p=>p.id!=='phone'&&routes.value.some(group=>group.includes(p.id)))??[]);
const recipients=computed(()=>({enabled:cloud.value,routes:cloud.value?routes.value.map(ids=>[...ids]):[[],[],[]]}));
function resetPhone(reset=false){
 const source=!reset&&mobile.value?.enabled?mobile.value:null;
 cloud.value=!!source;
 routes.value=source?source.routes.map(ids=>[...ids]):[[],[],[]];
 who.value=audience.value[0]?.id??'';feedback.value='';
}
async function openPhone(){
 const wx=mobile.value;
 if(!wx?.enabled||opening.value||dirty.value||!audience.value.some(p=>p.id===who.value))return;
 opening.value=true;feedback.value='';
 try{
  const r=await invoke<{opened:boolean}>('energy_collector_control',{op:'alarm_wx_open',arg:{recipient:who.value,epoch:wx.epoch}});
  if(!r?.opened)throw Error();
  feedback.value='已请求在本机浏览器查看手机预览页，15 分钟内有效。';
 }catch{feedback.value='无法打开，请检查接收人和采集是否启动。'}
 finally{opening.value=false}
}
const offline=ref(3),interrupt=ref(30),rows=ref<Row[]>([]),filter=ref(''),device=ref('');
const initial=ref(''),offlineLevel=ref(2),interruptLevel=ref(3);
function rule(d:HistoryDevice,p:HistoryPoint):Rule{
 return {device:d.id,point:p.id,mode:p.mode,unit:p.unit,enabled:true,high:null,low:null,n:2,miss:3};
}
function restore(reset=false){
 const source=saved.value;
 if(!source)return;
 const policy=reset?{offline:3,interrupt:30,points:[]}:source.settings;
 notices.value=(reset?defaults():source.notices??defaults()).map(r=>({...r}));
 resetPhone(reset);
 const levels=reset?undefined:source.grades;
 offlineLevel.value=levels?.offline??2;
 interruptLevel.value=levels?.interrupt??3;
 offline.value=policy.offline;
 interrupt.value=policy.interrupt;
 rows.value=source.devices.flatMap(d=>d.points.map(p=>{
  const found=policy.points.find(r=>r.device===d.id&&r.point===p.id&&r.unit===p.unit&&r.mode===p.mode);
  const level=levels?.points.find(v=>v.device===d.id&&v.point===p.id)?.level??1;
  return {level,device:d,point:p,rule:found?{...found}:rule(d,p)};
 }));
}
const changed=(r:Rule)=>!r.enabled||r.high!==null||r.low!==null||r.n!==2||r.miss!==3;
const policy=computed(()=>({offline:offline.value,interrupt:interrupt.value,points:rows.value.map(r=>r.rule).filter(changed)}));
const levels=computed<Levels>(()=>({offline:offlineLevel.value,interrupt:interruptLevel.value,
 points:rows.value.filter(r=>r.level!==1).map(r=>({device:r.device.id,point:r.point.id,level:r.level}))}));
const fingerprint=()=>JSON.stringify([policy.value,levels.value,notices.value,recipients.value]);
const dirty=computed(()=>!!saved.value&&initial.value!==fingerprint());
const own=computed(()=>props.devices?rows.value.filter(r=>props.devices!.includes(r.device.id)):rows.value);
const shown=computed(()=>own.value.filter(({device:d,point:p})=>(!device.value||d.id===device.value)&&
 (d.name+p.name+p.code+p.unit).toLowerCase().includes(filter.value.trim().toLowerCase())));
const count=(v:number)=>Number.isInteger(v)&&v>0&&v<=60;
function why(r:Rule){
 if(!count(r.n)||!count(r.miss))return '次数须为 1–60 的整数';
 if([r.low,r.high].some(n=>n!==null&&!Number.isFinite(n)))return '请填写有效数值';
 if(r.high!==null&&r.low!==null&&r.high<=r.low)return '上限应高于下限';
 return '';
}
function threshold(e:Event){
 const el=e.target as HTMLInputElement;
 return el.validity.badInput?NaN:el.value===''?null:el.valueAsNumber;
}
async function load(){
 loading.value=true;failed.value=false;
 try{
  const v=await invoke<Saved>('energy_collector_control',{op:'alarm_settings',arg:null});
  if(!Array.isArray(v.devices))throw Error();
  saved.value=v;delivery.value=v.delivery;restore();initial.value=fingerprint();
 }catch{failed.value=true}finally{loading.value=false}
}
onMounted(()=>{void load();timer=window.setInterval(checkDelivery,4000)});
onUnmounted(()=>{epoch++;window.clearInterval(timer)});
async function save():Promise<string>{
 const s=saved.value;
 if(!s||saving.value||failed.value)return '告警设置不可用';
 if(!count(offline.value))return '离线判据应为 1–60 次';
 if(!Number.isInteger(interrupt.value)||interrupt.value<15||interrupt.value>86400)return '中断时长应为 15–86400 秒的整数';
 if(s.wechat&&cloud.value&&(!s.wechat.eligible||!routes.value.some(g=>g.length)))return '开启通知联调后，请至少选择一名微信接收人。';
 const bad=rows.value.find(row=>why(row.rule));
 if(bad){device.value=bad.device.id;filter.value=bad.point.code;return bad.point.name+' · '+why(bad.rule)}
 epoch++;saving.value=true;
 try{
  const settings=JSON.parse(JSON.stringify(policy.value)) as Policy;
  const grades=JSON.parse(JSON.stringify(levels.value)) as Levels;
  if(!s.grades&&(grades.points.length||grades.offline!==2||grades.interrupt!==3))return '采集端暂不支持告警等级，未保存。';
  const preferences=notices.value.map(r=>({...r}));
  const result=await invoke<{revision:number;delivery?:Delivery;wechat?:Mobile}>('energy_collector_control',{op:'alarm_save',
   arg:{revision:s.revision,plan:s.plan,settings,...(s.grades?{grades}:{}),...(s.notices?{notices:preferences}:{}),
    ...(s.wechat?{wechat:recipients.value}:{})}});
  if(result.wechat){s.wechat=result.wechat;resetPhone()}
  if(s.notices){s.notices=preferences;delivery.value=result.delivery}
  s.settings=settings;s.grades=grades;s.revision=result.revision;initial.value=fingerprint();return '';
 }catch{return '没有保存成功，请重新打开后再试。'}
 finally{saving.value=false}
}
defineExpose({dirty,saving,save,reset:()=>restore(true),cancel:()=>restore()});
</script>
<template>
 <section class="alarmSetup">
  <p v-if="loading">正在读取告警设置…</p>
  <p v-else-if="failed" role="alert">{{part?'设备开始采集后，才能设置告警。':'没有读取到告警设置。'}}<button @click="load">重新读取</button></p>
  <fieldset v-else :disabled="saving">
   <section v-if="part!=='rules'&&saved?.notices" class="noticeSettings" aria-label="告警通知">
    <header><h3>告警通知 <HelpTip label="通知说明">按告警等级重复提醒，确认或恢复正常后停止，只关闭弹窗不算确认。退出桌面端后，只要 Windows 保持登录并开启后台采集，仍可收到提醒。声音大小跟随系统设置。</HelpTip></h3>
     <span :class="{live:delivery?.live&&delivery.enabled&&!delivery.fault,problem:delivery?.fault}" role="status">{{hint}}</span>
    </header>
    <div class="noticeGrid">
     <article v-for="(rule,i) in notices" :key="i" :class="'level'+(i+1)">
      <strong>{{grades[i+1]}}</strong>
      <div class="checks">
       <label><input type="checkbox" v-model="rule.sound" :aria-label="grades[i+1]+'声音提醒'">声音提醒</label>
       <label><input type="checkbox" v-model="rule.popup" :aria-label="grades[i+1]+'桌面弹窗'">桌面弹窗</label>
      </div>
      <label class="interval">重复间隔
       <select :aria-label="grades[i+1]+'重复间隔'" v-model.number="rule.seconds" :disabled="!rule.sound&&!rule.popup">
        <option v-for="sec in intervals" :value="sec" :key="sec">{{intervalLabel(sec)}}</option>
       </select>
      </label>
     </article>
    </div>
   </section>
   <section v-if="part!=='rules'&&mobile" class="wxPanel" aria-label="微信告警通知">
    <div class="wxHead">
     <h3>微信告警通知 <span>{{phone?'试用':'本地采集'}}</span></h3>
     <label><input aria-label="启用微信通知" type="checkbox" :disabled="!mobile.eligible" v-model="cloud">启用微信通知</label>
    </div>
    <p v-if="!mobile.eligible">需要有效会员和足够的同步点位额度。仅本机模式不发送微信。</p>
    <p v-else-if="mobile.stale">点位或会员资格有变化，通知已暂停。请重新选择接收人并保存。</p>
    <p v-else-if="phone">绑定「我的微信」后，会收到所选等级的告警。关闭通知并保存即可解除绑定。</p>
    <p v-else>目前只能预览，共 {{mobile.points}} 个点位，不会发送微信，也不会扣费。</p>
    <template v-if="cloud">
     <div class="noticeGrid">
      <article v-for="(group,i) in routes" :key="i" :class="'level'+(i+1)">
       <strong>{{grades[i+1]}} <small>{{group.length?group.length+' 人':'不发送'}}</small></strong>
       <div class="wxPeople">
        <label v-for="p in mobile.people" :key="p.id">
         <input type="checkbox" v-model="routes[i]" :value="p.id" :aria-label="grades[i+1]+'微信接收人 '+p.name">{{p.name}}
        </label>
       </div>
      </article>
     </div>
     <p>按告警等级选择接收人。微信每次授权只能收到一条通知，收到后需要再次授权。</p>
     <div v-if="phone&&inScope" class="wxOpen">
      <span role="status">{{dirty?'请先保存选择':syncState}}</span>
      <button v-if="!delivery?.resident?.bound" type="button" :disabled="opening||dirty||!delivery?.desired" @click="bindPhone">首次绑定微信</button>
      <span v-if="!audience.length" role="status">{{feedback}}</span>
     </div>
     <div v-if="mobile.enabled&&!dirty&&audience.length" class="wxOpen">
      <label>接收人视角<select v-model="who" aria-label="预览接收人" :disabled="opening">
       <option v-for="p in audience" :key="p.id" :value="p.id">{{p.name}}</option>
      </select></label>
      <button type="button" :disabled="opening" @click="openPhone" aria-label="查看手机预览">{{opening?'正在打开…':'查看手机预览 ↗'}}</button>
      <span role="status">{{feedback}}</span>
     </div>
     <p v-else class="wxHint">选择接收人并保存后，可查看手机预览查看和确认。</p>
    </template>
   </section>
   <div v-if="part!=='rules'" class="guards">
    <label><b>设备离线</b><select aria-label="设备离线等级" v-model.number="offlineLevel"><option v-for="n in 3" :key="n" :value="n">{{grades[n]}}</option></select><span>连续通信失败 <input v-model.number="offline" type="number" min="1" max="60" aria-label="设备离线次数"> 次</span></label>
    <label><b>采集中断</b><select aria-label="采集中断等级" v-model.number="interruptLevel"><option v-for="n in 3" :key="n" :value="n">{{grades[n]}}</option></select><span>超过 <input v-model.number="interrupt" type="number" min="15" max="86400" aria-label="采集中断秒数"> 秒没有新读数</span></label>
   </div>
   <template v-if="part!=='notice'">
   <div class="tools"><b>点位规则 · {{shown.length}} / {{own.length}}</b><HelpTip label="告警规则说明"><p>连续超出上下限达到设定次数才告警，回到范围内自动恢复。上下限留空表示不限。</p><p>连续没有读数达到设定次数，提示数据异常。累计读数变小会单独告警。</p><p>等级只影响新的告警。手动停止采集会结束当前告警，记录仍保留。</p></HelpTip>
    <select v-model="device" aria-label="筛选设备"><option value="">全部设备</option><option v-for="d in saved?.devices.filter(d=>!devices||devices.includes(d.id))" :key="d.id" :value="d.id">{{d.name}}</option></select>
    <input v-model="filter" type="search" placeholder="设备、点位或编号" aria-label="筛选告警点位">
   </div>
   <div class="grid" v-if="shown.length">
    <div class="row head"><span>启用</span><span>设备 / 点位</span><span>告警等级</span><span>下限</span><span>上限</span><span>越限次数</span><span>缺测次数</span></div>
    <div v-for="row in shown" :key="row.point.id" class="row" :class="{custom:row.level!==1||changed(row.rule),invalid:why(row.rule)}">
     <input type="checkbox" v-model="row.rule.enabled" :aria-label="row.device.name+row.point.name+'启用'">
     <div><strong>{{row.point.name}} · {{row.point.unit}}</strong><small>{{row.device.name}} · {{row.point.code}} · {{row.point.sampleSeconds}} 秒</small>
     <small class="warn" v-if="why(row.rule)">{{why(row.rule)}}</small></div>
     <select v-model.number="row.level" :class="'grade g'+row.level" :aria-label="row.device.name+row.point.name+'告警等级'">
      <option v-for="n in 3" :key="n" :value="n">{{grades[n]}}</option>
     </select>
     <input v-for="key in (['low','high'] as const)" :key="key" type="number" step="any" placeholder="不限" :disabled="!row.rule.enabled" :value="row.rule[key]" @input="row.rule[key]=threshold($event)" :aria-label="row.device.name+row.point.name+(key==='low'?'下限':'上限')">
     <input type="number" v-model.number="row.rule.n" min="1" max="60" :disabled="!row.rule.enabled" :aria-label="row.device.name+row.point.name+'越限次数'">
     <input type="number" v-model.number="row.rule.miss" min="1" max="60" :disabled="!row.rule.enabled" :aria-label="row.device.name+row.point.name+'缺测次数'">
    </div>
   </div>
   <p v-else>{{own.length?'没有符合条件的点位。':'设备开始采集后，这里列出可以设置的点位。'}}</p>
   </template>
  </fieldset>
 </section>
</template>
<style scoped>
.alarmSetup{color:#203650;font-size:14px}
fieldset{margin:0;padding:0;border:0;min-width:0}
.guards,.tools,.guards label,.guards span{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.guards label{flex:1 1 275px;justify-content:space-between;background:#f1f6ff;border:1px solid #d8e7fc;border-radius:10px;padding:14px 16px}
.tools{margin-top:24px}.tools b{margin-right:auto;font-size:16px}
select,input{font:inherit;background:white;color:#203650;border-radius:6px;padding:7px;border:1px solid #c2d1e1;min-width:0;max-width:100%;box-sizing:border-box}
input[type=number]{width:100%;font-variant-numeric:tabular-nums}.guards input[type=number]{width:84px}
input[type=checkbox]{width:17px;height:17px;margin:0;accent-color:#2368de;cursor:pointer}
input:disabled{background:#eef1f5;color:#8698ab}
.alarmSetup p,.row small{display:block;color:#56718b;margin:7px 0;font-size:13px;line-height:1.6}
.grid{overflow:auto;max-height:56vh;border:1px solid #d8e4ef;border-radius:10px;margin-top:16px}
.row{display:grid;grid-template-columns:38px minmax(168px,2.4fr) minmax(82px,1fr) repeat(2,minmax(80px,1fr)) repeat(2,minmax(65px,.7fr));align-items:center;gap:10px;padding:10px 15px;border-bottom:1px solid #e6edf4;min-width:698px}
.row small{margin:2px 0 0}.head{position:sticky;top:0;background:#edf4fb;color:#475f7b;font-weight:600;font-size:13px}
.custom{background:#f3f9ff;box-shadow:inset 3px 0 #387bdd}.invalid{background:#fff3e9}.row .warn{color:#b04216}
.grade{color:#215790;font-weight:600}.grade.g2{color:#995400;background:#fff8e6}.grade.g3{color:#b72830;background:#fff2f3}
.noticeSettings{margin:16px 0 22px}
.noticeSettings header,.checks,.interval,.checks label{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.noticeSettings h3{font-size:16px;margin:0}.noticeSettings header span{font-size:12px;padding:3px 9px;background:#edf2f8;color:#51657a;border-radius:12px}
.noticeSettings header span.live{background:#dcf8ef;color:#056747}.noticeSettings header span.problem{background:#ffebea;color:#ac2831}
.noticeGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:10px;margin:10px 0}
.noticeGrid article{padding:12px 16px;border:1px solid #dce5f4;border-radius:10px;background:white}
.noticeGrid strong{display:flex;align-items:center;gap:8px;color:var(--ink)}
.noticeGrid strong:before{content:'';width:8px;height:8px;border-radius:50%;background:currentColor}
.level1{--ink:#2161b0}.level2{--ink:#965200}.level3{--ink:#ba293d}
.checks,.interval{justify-content:space-between}.checks{margin:12px 0;gap:10px}.checks label{cursor:pointer;gap:6px}
.interval{color:#526880}.interval select{min-width:110px;color:#1b385b}.interval select:disabled{color:#71849b;background:#f2f5fa}
.wxPanel{padding:14px 16px;background:#f3fbf9;border:1px solid #bedfd6;border-radius:12px;margin-bottom:18px}
.wxHead,.wxHead h3,.wxOpen,.wxPeople,.wxPanel label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.wxHead{justify-content:space-between}.wxHead h3{margin:0;font-size:16px}.wxHead h3 span{font-size:12px;padding:3px 8px;color:#11634e;background:#ddf2eb;border-radius:8px}
.wxPanel input{accent-color:#00755d}.wxPanel label{cursor:pointer;font-size:14px;gap:5px}
.wxPanel small{font-size:12px;color:#64768a;font-weight:400;margin-left:auto}.wxPeople{margin-top:11px;gap:10px 16px}
.wxPanel .noticeGrid article{padding:12px}.wxOpen{gap:12px;font-size:13px;color:#27635a;margin-top:8px}
.wxPanel .wxOpen button{background:#086e5c;color:white;border:0;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer;border-radius:7px}
.wxPanel .wxOpen button:disabled{opacity:.6}.wxPanel .wxHint{color:#06654f}
</style>
