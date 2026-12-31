<script lang="ts">
import type {InjectionKey,Ref} from 'vue';
import type {ProductAccountStatus} from '../../application/productAccount';

export const projectInputExportAccountKey:InjectionKey<Ref<ProductAccountStatus>>=Symbol('project-input-export-account');
</script>

<script setup lang="ts">
import {computed,inject,onBeforeUnmount,ref,watch} from 'vue';
import WorkspacePreviewDialog from '../../components/WorkspacePreviewDialog.vue';
import ProductPayment,{type PaymentView} from '../account/ProductPayment.vue';
import {accountEditions,oemSkus} from '../account/accountEditionGuide';
import type {ProjectInputExportPoints,ProjectInputPackageResult} from '../../application/projectInputWorkbook';
import {readPendingInputExport,saveDesktopInputExport,type PendingInputExport} from '../../infrastructure/desktopInputExport';

const props=defineProps<{
 open:boolean;disabled?:boolean;labels:readonly string[];weatherRegion?:string;sourceLoadsOnly?:boolean;
 exportData:(current:()=>boolean,maxPoints:ProjectInputExportPoints)=>Promise<ProjectInputPackageResult>;
}>();
const emit=defineEmits<{close:[]}>();
const confirming=ref(false),exporting=ref(false),message=ref('');
const pointsPerExport=300;
const account=inject(projectInputExportAccountKey,null);
const connected=computed(()=>Boolean(account?.value.connected&&account.value.user));
const payment=ref<InstanceType<typeof ProductPayment>|null>(null);
const paymentView=ref<PaymentView|null>(null),paymentFailed=ref(false);
const pending=ref<PendingInputExport|null>(null),pendingLoading=ref(false),pendingFailed=ref(false);
// The website says who has the member rights: with an own edition, or as a member of a team.
const canExportFree=computed(()=>paymentView.value?.member??paymentView.value?.grants.some(grant=>grant.active)??false);
const available=computed(()=>(paymentView.value?.balance??0)+(paymentView.value?.teamPoints??0));
const insufficient=computed(()=>!canExportFree.value&&paymentView.value!==null&&available.value<pointsPerExport);
const plans=[
 {sku:oemSkus.monthly,title:'月付会员',term:'每月',price:accountEditions.monthly.amountFen/100,detail:'按月开通，手动续费'},
 {sku:oemSkus.personal,title:'买断会员',term:'一次付费',price:accountEditions.personal.amountFen/100,detail:'开通长期会员权益'},
];
const monthlyOffer=computed(()=>paymentView.value?.offers.find(offer=>offer.kind===oemSkus.monthly&&offer.sku===oemSkus.monthly));
function showConfirmation(){
 message.value='';
 paymentView.value=null;
 paymentFailed.value=false;
 confirming.value=true;
 void refreshPending();
}
function updatePaymentView(view:PaymentView|null){
 paymentView.value=view;
 paymentFailed.value=false;
}
function checkout(sku:string){
 if(sku===oemSkus.personal)void payment.value?.openPermanentOemCheckout('personal');
 else if(monthlyOffer.value)void payment.value?.openOemCheckout(monthlyOffer.value);
}
function planAvailable(sku:string){
 return sku===oemSkus.personal?payment.value?.permanentOemStatus('personal')==='available'
  :Boolean(paymentView.value?.enabled&&monthlyOffer.value);
}
let epoch=0,pendingRequest=0;
async function refreshPending(){
 const accountEpoch=account?.value.epoch,ticket=epoch,request=++pendingRequest;
 pendingLoading.value=false;pendingFailed.value=false;pending.value=null;
 if(!connected.value||accountEpoch===undefined)return;
 pendingLoading.value=true;
 const current=()=>request===pendingRequest&&ticket===epoch&&accountEpoch===account?.value.epoch;
 try{
  const result=await readPendingInputExport(accountEpoch);
  if(current())pending.value=result??null;
 }catch{
  if(current())pendingFailed.value=true;
 }finally{
  if(current())pendingLoading.value=false;
 }
}
watch(()=>props.open,()=>{
 epoch++;
 confirming.value=false;
 message.value='';
});
watch(()=>[account?.value.epoch,connected.value],()=>{if(confirming.value)void refreshPending();});
onBeforeUnmount(()=>{epoch++;});
function closeConfirmation(){
 if(!exporting.value)confirming.value=false;
}
async function run(){
 const recovery=pending.value,accountEpoch=account?.value.epoch;
 if(!props.open||!confirming.value||props.disabled||exporting.value||pendingLoading.value||pendingFailed.value||
    (recovery?(!connected.value||accountEpoch===undefined):(insufficient.value||(connected.value&&!paymentView.value))))return;
 const ticket=epoch,current=()=>props.open&&ticket===epoch;
 const maxPoints=canExportFree.value?0:pointsPerExport;
 exporting.value=true;message.value='';
 try{
  const result=recovery&&accountEpoch!==undefined
   ?await saveDesktopInputExport(accountEpoch,new ArrayBuffer(0),{'x-yhc-export-receipt':recovery.receipt})
   :await props.exportData(current,maxPoints);
  if(current()){
   confirming.value=false;
   message.value=!result.saved?'已取消保存。':'基础数据压缩包已保存。'
    +(result.deductedPoints===0?'本次免费。':result.deductedPoints?('本次扣除 '+result.deductedPoints+' 点源力点。'):'')
    +(result.weatherIncluded||props.sourceLoadsOnly?'':'当前地区暂无可导出的风光资源。');
  }
 }catch(error){
  if(current()){
   message.value=error instanceof Error?error.message:'导出未完成。';
   void refreshPending();
   if(connected.value){paymentView.value=null;void payment.value?.refresh();}
  }
 }finally{exporting.value=false;}
}
</script>

<template>
 <WorkspacePreviewDialog :open="open" title="导出基础数据" compact @request-close="!exporting&&emit('close')">
  <ul class="export-list">
   <li v-for="(label,i) in labels" :key="i">
    <span>{{label}}</span>
    <small v-if="sourceLoadsOnly">包含原始读数、时间、单位、数据完整度和来源。没有数据的地方留空。</small>
    <small v-else>12个月分时电量、电价、全年8760负荷数据、热力图</small>
   </li>
   <li v-if="!sourceLoadsOnly">
    <span>风光资源数据</span>
    <small>{{weatherRegion?'（'+weatherRegion+'）':''}}全年总辐射、散射辐射、风速、温度、湿度 · 有可用资料时纳入</small>
   </li>
  </ul>
  <p v-if="message&&!confirming" role="status">{{message}}</p>
  <div class="input-export-actions">
   <button class="input-export-action" type="button" :disabled="disabled||exporting" @click="showConfirmation">一键打包导出</button>
  </div>
  <template #overlays>
   <WorkspacePreviewDialog :open="open&&confirming" title="确认打包导出" compact @request-close="closeConfirmation">
    <div class="export-confirm">
     <div v-if="pending" class="export-entitlement">
      <strong>上次导出尚未完成</strong>
      <p>{{pending.fileName}} · 继续保存将沿用原结算。</p>
     </div>
     <div v-else-if="pendingFailed" class="export-entitlement">
      <strong>暂时无法读取上次导出状态。</strong>
      <button class="export-retry" type="button" @click="refreshPending">重新读取</button>
     </div>
     <div v-else class="export-entitlement" :class="{'export-entitlement-free':canExportFree}">
      <strong v-if="canExportFree">您当前的权限，可免费导出。</strong>
      <strong v-else-if="paymentView">您当前为免费会员，本次导出将需 <span>{{pointsPerExport}} 点源力点</span>。</strong>
      <strong v-else-if="!connected">登录后可查看导出权益。</strong>
      <strong v-else>{{paymentFailed?'暂时无法查询导出权益。':'正在查询导出权益…'}}</strong>
      <p v-if="paymentView&&!canExportFree">可用余额 {{available.toLocaleString('zh-CN')}} 点
       <span v-if="insufficient" class="export-insufficient"> · 余额不足</span>
      </p>
      <button v-if="paymentFailed" class="export-retry" type="button" @click="paymentFailed=false;payment?.refresh()">重新查询</button>
     </div>
     <template v-if="!canExportFree&&!pending&&!pendingFailed">
      <h3>开通会员可免费导出</h3>
      <div class="export-plans">
       <div v-for="plan in plans" :key="plan.sku" class="export-plan">
        <strong>{{plan.title}}</strong>
        <p><span>¥{{plan.sku===oemSkus.monthly&&monthlyOffer?monthlyOffer.amountFen/100:plan.price}}</span> {{plan.term}}</p>
        <small>{{plan.detail}}</small>
        <button type="button" :data-export-plan="plan.sku" :aria-label="'开通'+plan.title"
         :disabled="exporting||!planAvailable(plan.sku)" @click="checkout(plan.sku)">开通</button>
       </div>
      </div>
     </template>
     <p v-if="exporting||message" class="export-feedback" role="status">{{exporting?'正在准备压缩包并验证导出权益…':message}}</p>
     <div class="input-export-actions export-confirm-actions">
      <button class="input-export-action" type="button" data-confirm-input-export
       :disabled="disabled||exporting||pendingLoading||pendingFailed||(pending?!connected:(insufficient||(connected&&!paymentView)))" @click="run">{{pending?'继续上次导出':'确认导出'}}</button>
     </div>
    </div>
    <template #overlays>
     <ProductPayment v-if="confirming&&connected&&account" ref="payment" :epoch="account.epoch" connected close-on-oem-paid
      @loaded="updatePaymentView" @load-failed="paymentView=null;paymentFailed=true"/>
    </template>
   </WorkspacePreviewDialog>
  </template>
 </WorkspacePreviewDialog>
</template>

<style scoped>
.export-list{list-style:none;margin:.75rem 0 0;padding:0;border-top:1px solid var(--yhc-line,#cadce8)}
.export-list li{display:grid;grid-template-columns:minmax(8.5rem,auto) minmax(0,1fr);align-items:baseline;gap:.25rem .75rem;padding:.7rem .2rem;border-bottom:1px solid var(--yhc-line,#cadce8)}
.export-list small{color:var(--yhc-muted,#506a7e)}
@media(max-width:480px){.export-list li{grid-template-columns:1fr}}
.input-export-actions{display:flex;justify-content:flex-end;gap:.5rem;margin-top:1rem}
.input-export-actions button{font:inherit;min-height:2.75rem;padding:.6rem 1rem;border:1px solid var(--yhc-line,#cadce8);border-radius:var(--yhc-radius-control,.6rem);cursor:pointer}
.export-confirm{padding-top:1rem}
.export-entitlement{padding:1rem 1.05rem;background:#edf5fb;border:1px solid #d5e5f1;border-radius:.7rem;line-height:1.5}
.export-entitlement strong{font-size:1.06em}
.export-entitlement strong span{color:#14568a}
.export-entitlement p{margin:.3rem 0 0;color:var(--yhc-muted,#506a7e);font-size:.9em}
.export-entitlement-free{background:#edf7f2;border-color:#c7e6d6;color:#1d6446}
.export-insufficient{color:#a83f2b}
.export-retry{margin-top:.35rem}
.export-confirm h3{margin:1.2rem 0 .6rem;font-size:1em}
.export-plans{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.75rem}
.export-plan{display:grid;align-content:start;gap:.35rem;padding:.85rem;border:1px solid #d4e3ee;border-radius:.7rem;background:#f8fbfd;min-width:0}
.export-plan p{margin:0;color:var(--yhc-muted,#506a7e);font-size:.86em}
.export-plan p span{font-size:1.8em;font-weight:700;color:#164e76;font-variant-numeric:tabular-nums}
.export-plan small{color:var(--yhc-muted,#506a7e)}
.export-plan button,.export-retry{font:inherit;padding:.4rem .7rem;border:1px solid #b8d1e4;border-radius:.5rem;color:#135488;background:var(--yhc-surface,#fff);cursor:pointer}
.export-plan button{margin-top:.3rem}
.export-plan button:disabled{opacity:.5;cursor:default}
.export-confirm-actions{justify-content:center;margin-top:1.15rem}
.export-confirm-actions button{min-width:9rem}
.export-feedback{margin:.7rem 0 0;text-align:center}
@media(max-width:440px){.export-plans{grid-template-columns:1fr}}
.input-export-action{background:var(--yhc-blue-action,#176197);color:var(--yhc-on-primary,#fff)}
.input-export-actions button:disabled{cursor:default;opacity:.55}
</style>
