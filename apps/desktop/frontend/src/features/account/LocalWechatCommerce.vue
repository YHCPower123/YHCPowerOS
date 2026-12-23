<script setup lang="ts">
import {computed,nextTick,onUnmounted,ref,watch} from 'vue';
import {demoSkuNames,demoWechat,formatDemoAmount,type DemoAccount,type DemoOrder,type DemoSku} from './localWechatDemo';
import type {AccountSection} from './accountSections';
const props=defineProps<{connected:boolean;userId:string|null;section:AccountSection;purchase?:DemoSku|null}>();
const emit=defineEmits<{state:[view:DemoAccount|null];signin:[]}>();
const view=ref<DemoAccount|null>(null),order=ref<DemoOrder|null>(null),dialog=ref<HTMLDialogElement|null>(null);
const message=ref(''),busy=ref(false),paymentMessage=ref(''),lastApplied=ref<boolean|null>(null);
const hasTeam=computed(()=>view.value?.grants.some(item=>item.sku==='TEAM'));
let generation=0,alive=true;
async function refresh(){
  const ticket=++generation, user=props.userId;
  if(!props.connected||!user){view.value=null;emit('state',null);return;}
  try{
    const result=await demoWechat<DemoAccount>('overview');
    if(alive&&generation===ticket&&result.userId===user){view.value=result;emit('state',result);}
  }catch{if(alive&&generation===ticket){view.value=null;emit('state',null);}}
}
watch(()=>[props.connected,props.userId] as const,()=>{order.value=null;view.value=null;emit('state',null);void refresh();},{immediate:true});
watch(()=>props.section,()=>{void refresh();});
watch(()=>props.purchase,sku=>{if(sku)void start(sku);});
async function start(sku:DemoSku){
  if(!props.connected){emit('signin');return;}
  if(!view.value){message.value='请先使用合成微信账号登录。';return;}
  if(busy.value)return;
  const user=props.userId;
  busy.value=true;message.value='';paymentMessage.value='';lastApplied.value=null;
  try{
    const result=await demoWechat<DemoOrder>('order',{sku});
    if(!alive||user!==props.userId)return;
    order.value=result;
    await nextTick();dialog.value?.showModal();
  }catch(error){
    if(alive&&user===props.userId)message.value=String(error)==='DEMO_CONFLICT'
      ?'该版本已开通，或当前账号无权向此团队充值。':'订单未能创建，请重试。';
  }finally{busy.value=false;}
}
async function settle(){
  const pending=order.value,user=props.userId;
  if(!pending||busy.value||pending.state==='CLOSED')return;
  busy.value=true;paymentMessage.value='正在核对到账…';
  try{
    const response=await demoWechat<{applied:boolean;order:DemoOrder}>('mock-callback',{
      orderId:pending.id,amountFen:pending.amountFen,transactionId:'MOCK-'+pending.id,
    });
    if(!alive||user!==props.userId||order.value?.id!==pending.id)return;
    order.value=response.order;
    lastApplied.value=response.applied;
    paymentMessage.value=response.applied?'已到账。':'已核对原订单，没有重复发放。';
    await refresh();
  }catch{if(alive&&user===props.userId)paymentMessage.value='未能核对到账，请重试或查询订单。';}
  finally{busy.value=false;}
}
function close(){if(!busy.value){dialog.value?.close();order.value=null;}}
async function resume(item:DemoOrder){
  if(item.state==='WAITING'){await start(item.sku);return;}
  order.value=item;lastApplied.value=null;paymentMessage.value='';
  await nextTick();dialog.value?.showModal();
}
onUnmounted(()=>{alive=false;dialog.value?.close();});
</script>

<template>
  <section v-if="section==='overview'||section==='version'||section==='consumption'" class="local-commerce" aria-labelledby="local-commerce-title">
    <header><h3 id="local-commerce-title">{{section==='consumption'?'支付订单和源力点流水':'微信支付 · 本机模拟'}}</h3><span class="badge">不扣现金</span></header>
    <template v-if="view">
      <p v-if="section==='overview'">微信已绑定 · 联系手机 {{view.phone||'未绑定'}}</p>
      <div v-if="section==='overview'" class="actions">
        <button type="button" :disabled="busy" @click="start('POINTS')">模拟充值个人源力点</button>
        <button v-if="hasTeam" type="button" :disabled="busy" @click="start('TEAM_POINTS')">模拟充值团队源力点</button>
      </div>
      <div v-if="section==='version'" class="actions">
        <button type="button" :disabled="busy||view.grants.some(g=>g.sku==='PERSONAL')" @click="start('PERSONAL')">模拟开通个人 OEM</button>
        <button type="button" :disabled="busy||hasTeam" @click="start('TEAM')">模拟开通团队 OEM</button>
      </div>
      <template v-if="section==='consumption'">
        <p>个人余额 {{view.balances.personal}} 点<span v-if="hasTeam"> · 团队余额 {{view.balances.team}} 点</span></p>
        <ul v-if="view.orders.length" class="records">
          <li v-for="item in view.orders" :key="item.id">
            <span>{{demoSkuNames[item.sku]}} · {{formatDemoAmount(item.amountFen)}} · {{item.state==='FULFILLED'?'已到账':item.state==='CLOSED'?'已关闭':'待支付'}}</span>
            <button type="button" :disabled="busy" @click="resume(item)">查看订单</button>
          </li>
        </ul><p v-else>暂无模拟订单。</p>
        <h4>源力点流水</h4>
        <ul v-if="view.ledger.length"><li v-for="entry in view.ledger" :key="entry.eventId ?? entry.orderId ?? ''">{{entry.teamId?'团队':'个人'}} {{entry.points>0?'+':''}}{{entry.points}} 点<span v-if="entry.kind==='REFERRAL'"> · 推荐注册奖励</span><span v-else-if="entry.kind==='CONSUMPTION'"> · 模拟消费</span><template v-if="entry.orderId"> · <code>{{entry.orderId}}</code></template></li></ul>
        <p v-else>暂无源力点流水。</p>
      </template>
    </template>
    <template v-else>
      <p>登录本机合成微信账号后，可以演练开通与充值。</p>
      <button type="button" v-if="!connected" @click="$emit('signin')">微信扫码登录</button>
    </template>
    <p v-if="message" role="status">{{message}}</p>
  </section>
  <dialog v-if="order" ref="dialog" class="local-checkout" aria-labelledby="local-checkout-title" @cancel.prevent="close">
    <header><h2 id="local-checkout-title">微信支付 · 本机模拟</h2><button type="button" :disabled="busy" @click="close">关闭</button></header>
    <p><strong>{{demoSkuNames[order.sku]}}</strong> · {{order.teamId?'当前合成团队':'当前账号'}}</p>
    <p class="amount">{{formatDemoAmount(order.amountFen)}}</p>
    <p v-if="order.points">本单到账 {{order.points}} 源力点（测试档位）</p>
    <p v-else>本单开通 {{demoSkuNames[order.sku]}} 测试权益</p>
    <img v-if="order.state==='WAITING'&&order.qrImage" :src="order.qrImage" width="148" height="148" alt="模拟支付二维码，不可用于真实付款">
    <p><small>模拟订单号：<code>{{order.id}}</code></small></p>
    <p role="status">{{paymentMessage||(order.state==='FULFILLED'?'已到账':order.state==='CLOSED'?'订单已关闭':'等待模拟支付，不发生扣款。')}}</p>
    <button v-if="order.state!=='CLOSED'" type="button" :disabled="busy" @click="settle">{{order.state==='FULFILLED'?'重送同一模拟回调':'模拟支付成功'}}</button>
    <small v-if="lastApplied===false">此订单权益和流水只保留一份。</small>
  </dialog>
</template>

<style scoped>
.local-commerce{background:white;border:1px solid var(--approved-line);border-radius:16px;padding:18px;margin:16px 0;color:var(--approved-ink)}
header{display:flex;justify-content:space-between;align-items:center;gap:12px}h2,h3{margin:0}.badge{background:#edf5fa;border-radius:6px;padding:5px 8px;color:#28566e}.actions,.records li{display:flex;flex-wrap:wrap;gap:10px}.records{list-style:none;padding:0}.records li{align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid var(--approved-line)}
button{font:inherit;min-height:44px;padding:8px 12px;color:#fff;background:var(--approved-blue,#155b93);border:1px solid var(--approved-blue,#155b93);border-radius:8px;cursor:pointer}button:focus-visible{outline:3px solid #2383b9;outline-offset:3px}button:disabled{opacity:.55;cursor:default}
.local-checkout{box-sizing:border-box;width:min(28rem,calc(100% - 32px));max-height:calc(100% - 32px);overflow:auto;border:1px solid var(--approved-line);border-radius:16px;padding:24px;color:var(--approved-ink);background:white;text-align:center;line-height:1.6}
.local-checkout::backdrop{background:#102c4377}.local-checkout h2{font-size:1.16em}.local-checkout .amount{font-weight:700;font-size:1.8em;margin:4px 0}.local-checkout small{display:block;overflow-wrap:anywhere}.local-checkout img{border:1px solid var(--approved-line)}
</style>
