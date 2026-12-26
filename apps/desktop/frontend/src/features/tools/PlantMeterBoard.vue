<script setup lang="ts">
import {readingText} from './energyDisplay'
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {periods,duration} from './plantStream'
import {invoke} from '@tauri-apps/api/core'
import {observeReceipt,status,quality,type Receiver,type Station} from './plantReceiver'
defineProps<{setupMode?:boolean,pointList?:boolean,locked?:boolean}>()
const emit=defineEmits(['profile'])
const source=ref<Receiver>(),busy=ref(false),error=ref(''),now=ref(Date.now()/1000)
const site=computed(()=>source.value?.sites[0])
// This copy came without the example sites. Reading in progress can still be stopped.
const withoutSample=computed(()=>source.value?.sample===false&&!source.value.enabled&&!source.value.sites.length)
const saving=ref(false),saved=ref('')
async function saveWidth(s:Station,i:number,event:Event){
 const sel=event.target as HTMLSelectElement
 const widths=s.labels.map((_,j)=>s.widths?.[j]??60)
 const next=Number(sel.value)
 sel.value=String(widths[i])
 if(saving.value||!periods.includes(next))return
 saving.value=true;saved.value=''
 widths[i]=next
 try{
  const result=await invoke<Receiver>('energy_collector_control',{op:'plant_policy',arg:{plan:s.plan,widths}})
  source.value=observeReceipt(source.value,result,Date.now()/1000)
  saved.value=s.labels[i]+' 已设为每 '+duration(next)+' 保存'
 }catch{saved.value='保存失败，请检查本机存储'}
 finally{saving.value=false}
}
const text=computed(()=>error.value||(source.value?status(source.value,now.value,site.value):'读取接收状态中'))
const stale=computed(()=>source.value?.enabled&&now.value-source.value.pulse>75)
const stamp=(n:number)=>new Date((n+28800)*1000).toISOString().slice(0,19).replace('T',' ')
const fmt=(v:number)=>readingText(v)
let timer:ReturnType<typeof setInterval>,pending=false
async function refresh(op='plant_status'){
 if(pending||saving.value)return
 pending=true;busy.value=op!=='plant_status'
 try{const next=await invoke<Receiver>('energy_collector_control',{op,arg:{}});source.value=observeReceipt(source.value,next,Date.now()/1000);emit('profile',!!source.value?.receiver||!!source.value?.enabled||!!source.value?.sites.length);error.value=''}
 catch{error.value=busy.value?'未能更改接收状态，请稍后重试':'暂时无法查看连接状态'}
 finally{busy.value=false;pending=false;now.value=Date.now()/1000}
}
onMounted(()=>{void refresh();timer=setInterval(()=>refresh(),1000)})
onBeforeUnmount(()=>clearInterval(timer))
</script>
<template>
<section v-if="setupMode&&!withoutSample" class="setup-plant" data-server-receiver>
 <div class="controls"><strong>{{pointList?'工厂计量点':'工厂电表接入'}}</strong><span role="status">{{text}}</span>
 <button v-if="!pointList" type="button" :disabled="locked||busy||!source" @click="refresh(source?.enabled?'plant_stop':'plant_start')">{{source?.enabled?'停止接收':'开始接收'}}</button></div>
 <p v-if="!pointList&&!source?.sites.length">接入电表后，可在「能碳管理」查看用电趋势。</p>
 <p v-if="stale">正在恢复接收，稍后自动补齐可用的历史读数。</p>
 <div v-for="s in source?.sites" :key="s.plan"><b>{{s.park}} · {{s.name}}</b>　{{s.labels.length}} 个计量点 · {{status(source!,now,s)}}
  <div class="meter-table"><div class="meter-head"><span>计量点</span><span>参数</span><span>接收间隔</span><span>最近读数</span><span>{{s.widths?'保存周期':'数据类型'}}</span></div>
  <div v-for="(label,i) in s.labels" :key="label"><strong>{{label}}</strong><span>有功功率</span><span data-receive-period>{{s.period?duration(s.period):s.widths?'—':'15 分钟'}}</span>
  <b>{{s.live?fmt(s.live.rows[i]![0]!)+' kW':!s.widths&&s.frames.length?fmt(s.frames.at(-1)!.kw[i]!)+' kW':'—'}}</b>
  <select v-if="s.widths" data-width :aria-label="label+'保存周期'" :disabled="locked||saving" :value="s.widths[i]" @change="saveWidth(s,i,$event)">
    <option v-for="n in periods" :key="n" :value="n">{{duration(n)}}</option>
  </select><span v-else>{{s.frames.length?quality[s.frames.at(-1)!.quality[i]!]:'—'}}</span></div></div>
 </div>
 <p v-if="site?.widths">接收间隔跟随工厂设置。各计量点可单独选择保存周期，收到数据后按读数时间保存。</p>
 <p v-if="saved" role="status">{{saved}}</p>
 <p v-if="site?.live">读数时间　{{stamp(site.live.at)}}</p>
 <details v-if="!pointList&&source?.receiver" :open="source.status==='pending'">
 <summary>接入信息</summary><p>由项目管理员将此接收编号关联至对应工厂。授权有效期 24 小时。停止接收保留历史。</p>
 <code>{{source.receiver}}</code></details>
</section>
</template>
<style scoped src="./plantReplay.css"></style>
<style scoped>
.controls{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.controls button{margin-left:auto;color:#fff;background:#116eac;border:0;border-radius:6px;cursor:pointer;padding:9px 16px}
.controls span{color:#006c66}
.controls button:disabled{opacity:.5}
.meter-table{margin:18px 0;border:1px solid #dbe6f0;border-radius:9px;background:#fff;overflow-x:auto}.meter-table>div{min-width:460px;display:grid;grid-template-columns:1fr 1fr 1fr 1fr 1fr;align-items:center;padding:16px 20px;font-size:14px;gap:9px;border-bottom:1px solid #e5eef5}.meter-table .meter-head{background:#ecf4fa;color:#516c80;font-size:13px;padding-block:11px}.meter-table b{font-variant-numeric:tabular-nums;color:#08685d}
code{user-select:all;overflow-wrap:anywhere}
.setup-plant p{font-size:14px;margin:10px 0;color:#476177}
</style>