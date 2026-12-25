<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue';
import type {ProductAccountStatus} from '../../application/productAccount';
import {productName} from '../../application/desktopBrand';
import {demoWechat,type DemoPoll,type DemoTicket} from './localWechatDemo';
const emit=defineEmits<{close:[];signedIn:[account:ProductAccountStatus]}>();
const props=defineProps<{directoryConnecting?:boolean}>();
const dialog=ref<HTMLDialogElement|null>(null),ticket=ref<DemoTicket|null>(null);
const mini=computed(()=>ticket.value?.mode==='mini-program');
const official=computed(()=>mini.value||ticket.value?.mode==='official-account');
const message=ref('正在生成二维码…'),busy=ref(false),expired=ref(false),remember=ref(false),polling=ref(false);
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
function next(){if(alive&&!expired.value&&!finishing.value)timer=window.setTimeout(()=>void poll(),1500);}
async function cancel(){const id=ticket.value?.challengeId;if(id)await demoWechat('cancel',{challengeId:id}).catch(()=>{});}
async function restart(){
  if(busy.value||polling.value)return;
  busy.value=true;unschedule();clearFinish();interruptions=0;await cancel();ticket.value=null;expired.value=false;
  message.value='正在生成二维码…';
  try{
    const result=await demoWechat<DemoTicket>('start');
    if(!alive){await demoWechat('cancel',{challengeId:result.challengeId}).catch(()=>{});return;}
    ticket.value=result;message.value=official.value?'请使用微信扫一扫。':'请打开扫码模拟页，在手机确认页核对本次登录。';next();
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
async function poll(){
  if(!alive||!ticket.value||busy.value||polling.value||expired.value)return;
  polling.value=true;
  try{
    const reply=await demoWechat<DemoPoll>('poll',{challengeId:ticket.value.challengeId,remember:remember.value});
    if(!alive)return;
    interruptions=0;clearFinish();
    if(reply.state==='confirmed'){ticket.value=null;emit('signedIn',reply.account);return;}
    expired.value=reply.state==='expired'||reply.state==='used';
    message.value=expired.value?'二维码已失效，请刷新。':reply.state==='scanned'?'已扫码，请在手机确认页完成登录。':'等待扫码…';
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
  if(alive&&ticket.value)next();
}
async function openMobile(){
  const id=ticket.value?.challengeId;if(!id||expired.value)return;
  try{await demoWechat('open',{challengeId:id});}
  catch{message.value='未能打开模拟页，可将下方地址粘贴到本机浏览器。';}
}
async function close(){
  if(busy.value||polling.value||props.directoryConnecting)return;
  busy.value=true;unschedule();clearFinish();
  await cancel();
  if(alive){ticket.value=null;emit('close');}
}
onMounted(async()=>{
  dialog.value?.showModal();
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
  <dialog ref="dialog" class="wechat-dialog" aria-labelledby="wechat-signin-title" @cancel.prevent="close">
    <header><strong>{{ productName() }}<span v-if="ticket && !official"> · 扫码模拟</span></strong><button type="button" class="secondary" :disabled="busy || polling || directoryConnecting" @click="close">关闭</button></header>
    <p v-if="directoryConnecting" role="status">登录已确认，正在载入项目数据…</p>
    <p v-else-if="checking" role="status">正在检查本机登录状态…</p>
    <template v-else-if="canResume">
      <h2 id="wechat-signin-title">登录{{ productName() }}</h2>
      <div v-if="rememberedName" class="remembered-account">
        <span class="remembered-avatar" aria-hidden="true">{{ initials }}</span>
        <strong>{{ rememberedName }}</strong>
      </div>
      <p v-if="rememberedCanRenew">本机仍在免扫码期内。登录后免扫码有效期从今天起续 7 天。</p>
      <p v-else>本次登录仍在有效期内，可直接连接；有效期不变。</p>
      <p v-if="resumeError" role="alert">{{ resumeError }}</p>
      <div class="actions"><button type="button" :disabled="busy" @click="resume">登录</button>
        <button type="button" class="secondary" :disabled="busy" @click="switchToQr">换账号扫码</button></div>
    </template>
    <template v-else>
    <h2 id="wechat-signin-title">微信扫码登录</h2>
    <p v-if="finishing">无需再次扫码，请在 3 分钟内完成登录。</p>
    <p v-else-if="mini">微信扫一扫，在源和储小程序中注册或确认登录。消息订阅可单独设置。</p>
    <p v-else-if="official">请在手机微信中确认本次登录。</p>
    <p v-else>此处模拟小程序扫码，不会连接微信。</p>
    <div v-if="!finishing" class="qr-slot">
      <img v-if="ticket && !expired" :src="ticket.qrImage" width="172" height="172" :alt="official?'微信登录二维码':'微信登录模拟二维码'">
      <span v-else>{{expired?'请刷新二维码':'正在准备二维码'}}</span>
    </div>
    <p role="status" aria-live="polite">{{message}}</p>
    <label v-if="!finishing" class="remember"><input v-model="remember" type="checkbox">在本机保持登录 7 天</label>
    <div class="actions">
      <button v-if="finishing" type="button" :disabled="busy || polling" @click="poll">{{ polling ? '正在验证…' : '继续登录' }}</button>
      <button v-else-if="ticket && !expired && !official" type="button" :disabled="busy" @click="openMobile">打开扫码模拟页</button>
      <button type="button" class="secondary" :disabled="busy" @click="restart">刷新二维码</button>
    </div>
    <details v-if="ticket && !expired && !official"><summary>模拟页地址</summary><p><code>http://127.0.0.1:18205{{ticket.scanPath}}</code></p></details>
    </template>
    <slot v-if="!directoryConnecting && !checking && !canResume && !official" />
  </dialog>
</template>

<style scoped>
.wechat-dialog{box-sizing:border-box;width:min(26rem,calc(100% - 32px));max-height:calc(100% - 32px);overflow:auto;padding:24px;border:1px solid var(--approved-line);border-radius:16px;color:var(--approved-ink);background:white;text-align:center;line-height:1.6}
.wechat-dialog::backdrop{background:#102c4377}.wechat-dialog header{display:flex;justify-content:space-between;align-items:center;gap:12px;text-align:left;color:var(--approved-blue)}
h2{margin:.6rem 0}.qr-slot{margin:16px auto;display:grid;place-items:center;width:184px;height:184px;border:1px solid var(--approved-line);border-radius:10px;background:white}
.actions{display:flex;justify-content:center;gap:12px;flex-wrap:wrap}button{min-height:44px;padding:8px 12px;border:1px solid var(--approved-blue,#155b93);border-radius:8px;background:var(--approved-blue,#155b93);color:white;font:inherit;cursor:pointer}
.secondary{background:white;color:var(--approved-blue,#155b93)}button:disabled{opacity:.55;cursor:default}button:focus-visible,summary:focus-visible{outline:3px solid #247aa8;outline-offset:3px}
details{margin-top:12px}code{overflow-wrap:anywhere}
.remember{display:inline-flex;align-items:center;gap:8px;min-height:44px;margin:0 0 8px;cursor:pointer}
.remember input{accent-color:var(--approved-blue,#155b93);width:16px;height:16px}
.remembered-account{display:flex;align-items:center;justify-content:center;gap:12px;margin:16px auto;overflow-wrap:anywhere}
.remembered-avatar{display:grid;place-items:center;flex:none;width:48px;height:48px;border-radius:50%;background:var(--yhc-surface-tint,#e4f0f9);color:var(--approved-blue,#155b93);font-weight:700}
.follow-reminder{margin:16px 0}
.follow-reminder .qr-slot{margin:10px auto 0}
</style>
