<script setup>
import {onMounted,onUnmounted,ref,computed} from 'vue'
import { discoverAcceptance,logoutAcceptance,startAdminWechat,pollAdminWechat,cancelAdminWechat } from '../admin-web/src/api/acceptance'
import {acceptanceProfile,acceptanceSession,clearAcceptanceSession,acceptSession} from '../admin-web/src/lib/acceptanceSession'
import Fleet from './Fleet.vue'
const ok=ref(false),pending=ref(true),qr=ref(null),message=ref('')
const authorized=computed(()=>ok.value&&!!acceptanceSession.value)
let generation=0,poll,expiry
function stop(){generation++;clearTimeout(poll);qr.value=null}
async function check(n){
 if(n!==generation||!qr.value)return
 try{
  const r=Date.now()>=Date.parse(qr.value.expiresAt)?{state:'expired'}:await pollAdminWechat()
  if(n!==generation)return
  if(r.state==='confirmed'){acceptSession(r.session);stop();message.value='';return}
  if(r.state==='expired'){stop();message.value='登录码已过期，请重新获取';return}
  message.value=r.state==='scanned'?'请在微信确认管理员登录':'请用已授权的管理员微信扫码'
  poll=setTimeout(()=>check(n),1000)
 }catch{if(n===generation){stop();message.value='登录未完成，请检查管理员身份和网络'}}
}
async function action(){
 if(!ok.value||pending.value)return
 pending.value=true;message.value=''
 try{
  if(authorized.value)await logoutAcceptance()
  else if(qr.value){stop();await cancelAdminWechat()}
  else{stop();qr.value=await startAdminWechat();const n=generation;poll=setTimeout(()=>check(n),1000)}
 }catch{message.value='操作未完成，请刷新后重试'}
 finally{pending.value=false}
}
onMounted(async()=>{
 try{
   ok.value=await discoverAcceptance()==='PLATFORM_ADMIN'&&acceptanceProfile.value?.environment==='staging'
   if(!ok.value)message.value='仅限测试环境的管理员入口'
 }catch{message.value='无法核验当前入口，请检查网络后刷新'}
 finally{pending.value=false}
 expiry=setInterval(()=>{if(acceptanceSession.value&&Date.parse(acceptanceSession.value.expiresAt)<=Date.now()){clearAcceptanceSession();message.value='会话到期，请重新登录'}},3000)
})
onUnmounted(()=>{stop();clearInterval(expiry)})
</script>
<template>
<header class="topbar"><div class="brand"><svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#36dfb3"/><path d="M5 19h6l4-11 6 20 4-12h6" stroke="#082831" stroke-width="3" fill="none" stroke-linejoin="round"/></svg><div>源和储 <small>ENERGY LAB</small></div></div>
 <div class="tools"><span>仿真管理后台 · 测试服</span><button v-if="authorized" @click="action" :disabled="pending">退出管理员登录</button></div>
</header>
<main v-if="!authorized" class="login">
 <div class="intro"><div class="overline">ENERGY SIMULATION</div><h1>能源仿真管理</h1><p>用企业负荷曲线驱动虚拟园区，逐时段查看电、水、气、冷热等设备的运行变化。</p>
 <svg viewBox="0 0 560 158" aria-hidden="true"><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#18bb92" stop-opacity=".3"/><stop offset="1" stop-color="#18bb92" stop-opacity="0"/></linearGradient></defs>
 <g stroke="#cddfdf" stroke-dasharray="3 6"><path d="M0 32H560M0 76H560M0 120H560"/><path v-for="i in 11" :key="i" :d="'M'+i*46+' 8v134'"/></g>
 <path d="M0 110L52 105 79 113 110 88 142 90 168 34 211 27 241 62 276 39 300 70 346 88 386 26 426 16 461 49 483 43 517 84 560 98V155H0Z" fill="url(#fade)"/>
 <path d="M0 110L52 105 79 113 110 88 142 90 168 34 211 27 241 62 276 39 300 70 346 88 386 26 426 16 461 49 483 43 517 84 560 98" stroke="#008b73" fill="none" stroke-width="3"/>
 <path d="M0 133H118Q150 133 184 87T269 49Q340 38 382 94T458 133H560" fill="none" stroke="#d98c24" stroke-width="3"/></svg>
 </div>
 <section class="box sign"><h2>管理员登录</h2><p>使用已有测试管理员微信，登录后可维护仿真机和导入曲线。</p>
 <img v-if="qr" :src="qr.qrImage" alt="微信管理员登录二维码" width="210" height="210">
 <button v-if="ok" class="primary" :disabled="pending" @click="action">{{qr?'取消扫码':'获取微信登录二维码'}}</button>
 <p role="status">{{pending?'正在核验…':message}}</p></section>
</main>
<template v-else><div class="error" v-if="message" role="alert">{{message}}</div><Fleet/></template>
</template>
