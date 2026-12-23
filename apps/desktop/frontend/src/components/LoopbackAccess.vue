<script setup lang="ts">
import {computed,ref} from 'vue';
import {connectLoopback,logoutLoopback,loopbackStatus,type LoopbackStatus} from '../infrastructure/desktopBridge';
const props=defineProps<{status:LoopbackStatus;loginInDialog?:boolean}>();
const emit=defineEmits<{changing:[];changed:[status:LoopbackStatus];busy:[value:boolean];login:[]}>();
const input=ref<HTMLInputElement|null>(null),busy=ref(false),message=ref(''),remember=ref(true);
const saved=computed(()=>props.status.credentialSaved===true);
const offlineKnowledge=computed(()=>Boolean(props.status.knowledgeAccessUntil));
const warning=computed(()=>{
 switch(props.status.credentialWarning){
 case 'SAVE_FAILED':return '已登录，但密码没有保存成功，下次需要重新输入。';
 case 'CLEAR_FAILED':return '未能清除已保存的密码，请重试，或在 Windows 的“凭据管理器”中删除。';
 case 'EXPIRED':return '保存的密码已过期，请重新输入。';
 case 'INVALID':return '保存的密码不可用，请重新输入。';
 case 'READ_FAILED':return '读取不到保存的密码，请重新输入。';
 case 'EXPIRY_UNAVAILABLE':return '已登录，但这次的密码不能保存，下次需要重新输入。';
 default:return '';
 }
});
async function connect(){
 if(busy.value||!input.value)return;
 let secret=input.value.value;input.value.value='';busy.value=true;emit('busy',true);message.value='';emit('changing');
 try{const pending=connectLoopback(secret||null,remember.value);secret='';emit('changed',await pending);}
 catch{try{emit('changed',await loopbackStatus());}catch{}message.value='连接失败：请核对本环境 访问密码、有效期及服务状态。';}
 finally{secret='';busy.value=false;emit('busy',false);}
}
async function logout(){if(busy.value)return;busy.value=true;emit('busy',true);message.value='';emit('changing');try{emit('changed',await logoutLoopback());}catch{message.value='没有退出成功，请重试。';}finally{busy.value=false;emit('busy',false);}}
</script>
<template>
 <section aria-label="登录" class="loopback-access">
  <p class="directory-status">{{ status.environment === 'local' ? '本地' : '测试服' }} · {{ status.connected?'已连接':'未连接' }}</p>
  <p v-if="!status.connected">登录后可以更新电价等资料。这台电脑上的项目不登录也能查看。</p>
  <form v-if="!status.connected && !loginInDialog" @submit.prevent="connect"><label>访问密码<input ref="input" type="password" autocomplete="off" spellcheck="false" autofocus :required="!saved" :placeholder="saved?'已保存，可留空直接连接':''" :disabled="busy" /></label><label class="remember"><input v-model="remember" type="checkbox" :disabled="busy" />记住密码</label><button class="connect" :disabled="busy" type="submit">登录</button></form>
  <button v-else-if="status.connected" data-loopback-logout type="button" :disabled="busy" @click="logout">{{ saved ? '退出登录并清除已保存的密码' : '退出当前登录' }}</button>
  <button v-else class="connect" type="button" :disabled="busy" @click="emit('login')">登录</button>
  <p v-if="!status.connected && offlineKnowledge">已下载的知识库文章可以离线阅读。</p>
  <button v-if="!status.connected && offlineKnowledge" data-loopback-logout type="button" :disabled="busy" @click="logout">退出登录并停止离线阅读</button>
  <button v-else-if="!status.connected && !loginInDialog && saved" data-loopback-clear type="button" :disabled="busy" @click="logout">清除已保存的密码</button>
  <p v-if="saved" role="status">密码已由 Windows 安全保存，下次自动连接。</p>
  <p v-else-if="!loginInDialog && !status.connected">勾选后，下次打开自动连接；不勾选则只用于这一次。</p>
  <p v-if="warning" role="status">{{warning}}</p><p v-if="message" role="alert">{{ message }}</p>
 </section>
</template>
<style scoped>
.loopback-access { margin-top: .9rem; }
.loopback-access p { margin: .5rem 0; line-height: 1.55; color: var(--yhc-text-muted, #526d80); }
.loopback-access .directory-status { color: var(--yhc-text, #17394f); font-weight: 650; overflow-wrap: anywhere; }
.loopback-access form { display: grid; gap: .55rem; margin: .85rem 0; }
.loopback-access label { display: grid; gap: .4rem; }
.loopback-access input[type=password] {
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: .5rem .7rem;
  font: inherit;
  color: inherit;
  border: 1px solid var(--yhc-control-line, #b4c7d7);
  border-radius: var(--yhc-radius-control, .625rem);
}
.loopback-access .remember { display: flex; align-items: center; gap: .5rem; min-height: 44px; }
.loopback-access button {
  justify-self: start;
  min-height: 44px;
  padding: .45rem .85rem;
  color: var(--yhc-blue-action, #155b93);
  background: var(--yhc-surface, #fff);
  border: 1px solid var(--yhc-control-line, #b4c7d7);
  border-radius: var(--yhc-radius-control, .625rem);
  cursor: pointer;
}
.loopback-access button.connect { color: #fff; background: var(--yhc-blue-action, #155b93); }
.loopback-access button:disabled { opacity: .55; cursor: default; }
.loopback-access :is(button, input):focus-visible { outline: 3px solid var(--yhc-focus-color, #14649b); outline-offset: 2px; }
.loopback-access [role=alert] { color: var(--yhc-danger, #a52b36); }
</style>
