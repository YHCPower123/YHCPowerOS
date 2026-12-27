<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue';
import type {ProductAccountStatus} from '../../application/productAccount';
import {productLogo,productName} from '../../application/desktopBrand';
import {demoWechat,type DemoPoll,type DemoTicket} from './localWechatDemo';
const emit=defineEmits<{close:[];signedIn:[account:ProductAccountStatus]}>();
const props=defineProps<{directoryConnecting?:boolean}>();
const dialog=ref<HTMLDialogElement|null>(null),ticket=ref<DemoTicket|null>(null);
const mini=computed(()=>ticket.value?.mode==='mini-program');
// Only the local development service has a simulated scan, and it says so in its ticket.
const simulated=computed(()=>!!ticket.value&&!mini.value&&ticket.value.mode!=='official-account');
const scanned=ref(false);
const message=ref(''),busy=ref(false),expired=ref(false),remember=ref(false),polling=ref(false);
const checking=ref(true),canResume=ref(false),resumeError=ref('');
const rememberedName=ref(''),rememberedCanRenew=ref(true);
const initials=computed(()=>Array.from(rememberedName.value).slice(0,2).join(''));
let timer:number|undefined,alive=true;
const finishing=ref(false);
let interruptions=0,finishTimer:number|undefined;
const finishHints:Record<string,string>={
  ACCOUNT_LOGIN_NETWORK:'微信已确认。暂时无法连接，请检查网络后继续登录。',
  ACCOUNT_LOGIN_CLOCK:'微信已确认。电脑与服务器的时间不一致，请在 Windows 设置中同步日期和时间，再继续登录。',
  ACCOUNT_LOGIN_TIME_UNVERIFIED:'微信已确认。暂时无法核对登录有效期，请稍后点“继续登录”。',
  ACCOUNT_LOGIN_DATABASE:'微信已确认。暂时无法打开本地数据，请检查磁盘和文件权限后继续登录。',
  ACCOUNT_LOGIN_STORAGE:'微信已确认。Windows 暂时无法保存登录信息，请检查凭据管理器后继续登录。',
};
function clearFinish(){
  if(finishTimer!==undefined)window.clearTimeout(finishTimer);
  finishTimer=undefined;finishing.value=false;
}
async function endConfirmation(){
  if(!alive||!finishing.value)return;
  if(polling.value){finishTimer=window.setTimeout(()=>void endConfirmation(),1000);return;}
  clearFinish();expired.value=true;message.value='本次登录已失效，请刷新二维码。';
  await cancel();
}
function unschedule(){if(timer!==undefined)window.clearTimeout(timer);timer=undefined;}
// Slow while nobody has scanned; quick once somebody is about to confirm on the phone.
function next(){if(alive&&!expired.value&&!finishing.value)timer=window.setTimeout(()=>void poll(),scanned.value?400:1000);}
async function cancel(){const id=ticket.value?.challengeId;if(id)await demoWechat('cancel',{challengeId:id}).catch(()=>{});}
async function restart(){
  if(busy.value||polling.value)return;
  busy.value=true;unschedule();clearFinish();interruptions=0;await cancel();ticket.value=null;expired.value=scanned.value=false;
  message.value='正在准备二维码…';
  try{
    const result=await demoWechat<DemoTicket>('start');
    if(!alive){await demoWechat('cancel',{challengeId:result.challengeId}).catch(()=>{});return;}
    ticket.value=result;message.value=simulated.value?'请打开扫码模拟页，在手机确认页核对本次登录。':'请用微信扫一扫登录';next();
  }catch{if(alive){expired.value=true;message.value='暂时无法生成二维码，请重试。';}}
  finally{busy.value=false;}
}
async function resume(){
  if(busy.value)return;
  busy.value=true;resumeError.value='';
  try{const account=await demoWechat<ProductAccountStatus>('resume');if(!account.connected||!account.user)throw Error('ACCOUNT_SESSION_REQUIRED');if(alive)emit('signedIn',account);}
  catch(error){
    if(!alive)return;
    if(String(error).includes('ACCOUNT_SESSION_REQUIRED')){
      canResume.value=false;busy.value=false;await restart();
    }else{resumeError.value='暂时无法登录，请重试。';}
  }finally{busy.value=false;}
}
function switchToQr(){canResume.value=false;void restart();}
let running:Promise<void>|undefined,signedInNow=false;
function poll(){return running=ask();}
async function ask(){
  if(!alive||!ticket.value||busy.value||polling.value||expired.value)return;
  polling.value=true;
  try{
    const reply=await demoWechat<DemoPoll>('poll',{challengeId:ticket.value.challengeId,remember:remember.value});
    if(!alive)return;
    interruptions=0;clearFinish();
    if(reply.state==='confirmed'){signedInNow=true;ticket.value=null;scanned.value=true;message.value='登录成功，正在进入…';emit('signedIn',reply.account);return;}
    expired.value=reply.state==='expired'||reply.state==='used';
    scanned.value=reply.state==='scanned';
    if(expired.value)message.value='二维码已过期，请刷新。';
    else if(scanned.value)message.value='已扫码，请在手机上确认登录。';
    else message.value=simulated.value?'等待扫码…':'请用微信扫一扫登录';
  }catch(error){
    if(!alive)return;
    const code=String(error);
    if(code==='ACCOUNT_NETWORK_FAILED'&&!finishing.value&&++interruptions<=5){
      message.value='连接暂时中断，正在重试。';
    }else{
      const detail=Object.prototype.hasOwnProperty.call(finishHints,code)?finishHints[code]:undefined;
      if(detail){
        finishing.value=true;
        message.value=detail;
        if(finishTimer===undefined)finishTimer=window.setTimeout(()=>void endConfirmation(),180000);
      }else{
        clearFinish();expired.value=true;
        message.value=code==='ACCOUNT_NETWORK_FAILED'?'连接失败，请检查网络后刷新二维码。':
          code==='ACCOUNT_LOGIN_LIFETIME'?'服务器返回的登录时长与本次选择不符，请刷新二维码。如果仍然出现，请联系技术支持。':
          code==='ACCOUNT_RESPONSE_INVALID'?'登录信息校验失败，请刷新二维码。':
          '本次登录已失效，请刷新二维码。';
      }
    }
  }
  finally{polling.value=false;}
  if(alive&&ticket.value&&!busy.value)next();
}
async function openMobile(){
  const id=ticket.value?.challengeId;if(!id||expired.value)return;
  try{await demoWechat('open',{challengeId:id});}
  catch{message.value='未能打开模拟页，可将下方地址粘贴到本机浏览器。';}
}
async function close(){
  if(busy.value||props.directoryConnecting)return;
  busy.value=true;unschedule();clearFinish();
  await running;  // It may just have signed the user in; then the window goes on.
  if(!alive||signedInNow){busy.value=false;return;}
  await cancel();
  if(alive){ticket.value=null;emit('close');}
}
onMounted(async()=>{
  dialog.value?.showModal();dialog.value?.focus();
  const remembered=await demoWechat<{displayName:string|null;canRenew?:boolean}|null>('remembered').catch(()=>null);
  if(!alive)return;
  rememberedName.value=remembered?.displayName?.trim()??'';
  rememberedCanRenew.value=remembered?.canRenew!==false;
  canResume.value=!!remembered;checking.value=false;
  if(!canResume.value)void restart();
});
onUnmounted(()=>{alive=false;unschedule();clearFinish();void cancel();dialog.value?.close();});
</script>

<template>
  <dialog ref="dialog" tabindex="-1" class="wechat-dialog" aria-labelledby="wechat-signin-title" @cancel.prevent="close">
    <button type="button" class="close" aria-label="关闭" :disabled="busy || directoryConnecting" @click="close">×</button>
    <img v-if="productLogo()" class="logo" :src="productLogo()!" alt="">
    <h2 id="wechat-signin-title">登录{{ productName() }}</h2>
    <template v-if="directoryConnecting">
      <div class="code"><span class="cover"><span class="done" aria-hidden="true">✓</span></span></div>
      <p class="status" role="status">登录成功，正在进入…</p>
    </template>
    <template v-else-if="checking">
      <div class="code"><span class="cover"><span class="spin" aria-hidden="true"></span></span></div>
      <p class="status" role="status">请稍候…</p>
    </template>
    <template v-else-if="canResume">
      <div v-if="rememberedName" class="remembered-account">
        <span class="remembered-avatar" aria-hidden="true">{{ initials }}</span>
        <strong>{{ rememberedName }}</strong>
      </div>
      <p class="status">{{ rememberedCanRenew ? '无需扫码，登录后 7 天内都不用再扫。' : '上次登录仍然有效，无需扫码。' }}</p>
      <p v-if="resumeError" role="alert">{{ resumeError }}</p>
      <div class="actions"><button type="button" :disabled="busy" @click="resume">{{ busy ? '正在登录…' : '登录' }}</button>
        <button type="button" class="secondary" :disabled="busy" @click="switchToQr">换账号扫码</button></div>
    </template>
    <template v-else>
    <div v-if="!finishing" class="code">
      <img v-if="ticket && !expired" :src="ticket.qrImage" :alt="simulated?'微信登录模拟二维码':'微信登录二维码'">
      <span v-if="expired" class="cover"><button type="button" :disabled="busy" @click="restart">刷新二维码</button></span>
      <span v-else-if="scanned" class="cover"><span class="done" aria-hidden="true">✓</span></span>
      <span v-else-if="!ticket" class="cover"><span class="spin" aria-hidden="true"></span></span>
    </div>
    <p class="status" role="status" aria-live="polite">{{message}}</p>
    <p v-if="finishing" class="status">无需再次扫码，请在 3 分钟内完成登录。</p>
    <label v-if="!finishing" class="remember"><input v-model="remember" type="checkbox">在本机保持登录 7 天</label>
    <div v-if="finishing || simulated && !expired" class="actions">
      <button v-if="finishing" type="button" :disabled="busy || polling" @click="poll">{{ polling ? '正在验证…' : '继续登录' }}</button>
      <button v-if="finishing" type="button" class="secondary" :disabled="busy" @click="restart">刷新二维码</button>
      <button v-else type="button" :disabled="busy" @click="openMobile">打开扫码模拟页</button>
    </div>
    <details v-if="ticket && !expired && simulated"><summary>模拟页地址</summary><p><code>http://127.0.0.1:18205{{ticket.scanPath}}</code></p></details>
    </template>
    <slot v-if="!directoryConnecting && !checking && !canResume && simulated" />
  </dialog>
</template>

<style scoped>
.wechat-dialog{box-sizing:border-box;width:min(24rem,calc(100% - 32px));max-height:calc(100% - 32px);overflow:auto;padding:2rem 1.5rem 1.5rem;border:1px solid var(--approved-line,#d3e0ed);border-radius:1.15rem;color:var(--approved-ink,#142d46);background:white;text-align:center;line-height:1.6;box-shadow:0 18px 48px rgb(15 38 62 / .24)}
.wechat-dialog::backdrop{background:rgb(10 30 49 / .48)}
.wechat-dialog:focus{outline:none}
.logo{width:3.25rem;height:3.25rem;object-fit:contain}
#wechat-signin-title{margin:.5rem 0 1.25rem;font-size:1.35rem;font-weight:700;line-height:1.3}
.code{position:relative;display:grid;place-items:center;box-sizing:border-box;width:13rem;height:13rem;margin:auto;padding:.5rem;border:1px solid var(--approved-line,#d3e0ed);border-radius:1rem;background:white}
.code img{display:block;width:100%;height:100%;object-fit:contain}
.cover{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;border-radius:inherit;background:rgb(255 255 255 / .94)}
.spin{width:2rem;height:2rem;border:3px solid var(--approved-line,#d3e0ed);border-top-color:var(--approved-blue,#155b93);border-radius:50%;animation:turn .8s linear infinite}
.done{display:grid;place-items:center;width:3rem;height:3rem;border-radius:50%;background:#1f9d5c;color:white;font-size:1.6rem;line-height:1}
@keyframes turn{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.spin{animation-duration:3s}}
.status{min-height:1.6em;margin:1rem 0 0;color:#526f89}
.actions{display:flex;justify-content:center;gap:12px;flex-wrap:wrap;margin-top:1rem}button{min-height:44px;padding:8px 18px;border:1px solid var(--approved-blue,#155b93);border-radius:.6rem;background:var(--approved-blue,#155b93);color:white;font:inherit;cursor:pointer}
.secondary{background:white;color:var(--approved-blue,#155b93)}button:disabled{opacity:.55;cursor:default}button:focus-visible,summary:focus-visible{outline:3px solid #247aa8;outline-offset:3px}
.close{position:absolute;top:.75rem;right:.75rem;width:44px;padding:0;border:0;background:none;color:#526f89;font-size:1.6rem;line-height:1}
.close:hover:not(:disabled){background:#eef4f9}
details{margin-top:12px}code{overflow-wrap:anywhere}
.remember{display:inline-flex;align-items:center;gap:8px;min-height:44px;cursor:pointer}
.remember input{accent-color:var(--approved-blue,#155b93);width:16px;height:16px}
.remembered-account{display:flex;align-items:center;justify-content:center;gap:12px;overflow-wrap:anywhere}
.remembered-avatar{display:grid;place-items:center;flex:none;width:48px;height:48px;border-radius:50%;background:var(--yhc-surface-tint,#e4f0f9);color:var(--approved-blue,#155b93);font-weight:700}
</style>
