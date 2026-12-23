<script setup lang="ts">
import {onUnmounted,ref,watch} from 'vue';import {productApi,type AccountPublicRow} from '../../api/products';
import AccountDetails from './WechatDemoAccounts.vue';
import { accountSummaries, entitlementLabel, type AccountSummary } from '../../api/accountManagement';
const props=defineProps<{country:'CN'|'VN';wechatDetails?:boolean}>();const emit=defineEmits<{busy:[busy:boolean]}>();const name=ref('');const display=ref('');const busy=ref(false);const notice=ref('');const activation=ref<{loginName:string;value:string}|null>(null);
const selected=ref<AccountPublicRow|null>(null);
const search=ref(''),status=ref(''),brand=ref(''),offset=ref(0),total=ref(0);
const rows=ref<AccountPublicRow[]>([]),loading=ref(false),listError=ref(''),loaded=ref(false);
const summaries=ref(new Map<string, AccountSummary>()), summaryError=ref('');
const yuan = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
let summaryRequest: AbortController | undefined;
let epoch=0,alive=true;let submitted={search:'',status:'',brand:''};
async function load(){const ticket=++epoch;loading.value=true;listError.value='';summaryError.value='';loaded.value=false;rows.value=[];summaries.value=new Map();total.value=0;
 summaryRequest?.abort();
 const country=props.country;
 try{const result=await productApi(country).accounts({...submitted,offset:offset.value});if(ticket!==epoch)return;rows.value=result.items;total.value=result.total;loaded.value=true;
  if(result.items.length){
   const controller=summaryRequest=new AbortController();
   try{const data=await accountSummaries(country,result.items.map(row=>row.userId),controller.signal);
    if(ticket===epoch)summaries.value=new Map(data.items.map(summary=>[summary.userId,summary]));
   }catch{if(ticket===epoch&&!controller.signal.aborted)summaryError.value='无法读取账号。';}
  }}
 catch(error){if(ticket===epoch)listError.value=error instanceof Error?error.message:'暂时无法读取账号，请重试。';}
 finally{if(ticket===epoch)loading.value=false;}}
function query(){submitted={search:search.value,status:status.value,brand:brand.value};offset.value=0;void load();}
function next(delta:number){offset.value+=delta;void load();}
watch(()=>props.country,()=>{search.value='';status.value='';brand.value='';submitted={search:'',status:'',brand:''};offset.value=0;selected.value=null;activation.value=null;notice.value='';void load();},{immediate:true});
async function provision(){if(busy.value)return;busy.value=true;emit('busy',true);notice.value='';activation.value=null;const country=props.country;
 try{const result=await productApi(country).provision(name.value,display.value);if(!alive||country!==props.country)return;activation.value={loginName:result.user.loginName,value:result.activationToken};name.value='';display.value='';await load();}
 catch(error){if(alive&&country===props.country)notice.value=error instanceof Error?error.message:'暂时无法开通，请重试。';}
 finally{busy.value=false;emit('busy',false);}}
onUnmounted(()=>{alive=false;epoch++;summaryRequest?.abort();emit('busy',false);});
</script>
<style scoped>select{font:inherit;padding:.6rem;min-height:var(--yhc-control-height);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);color:var(--yhc-text);background:var(--yhc-surface)}.table-scroll{margin-top:1rem;overflow:auto;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}table{border-collapse:collapse;width:100%;min-width:600px}th,td{text-align:left;padding:.8rem;border-bottom:1px solid var(--yhc-line)}th{background:var(--yhc-paper)}.pagination{display:flex;gap:.7rem;align-items:center;justify-content:flex-end;margin-top:1rem}.pagination span{margin-right:auto;color:var(--yhc-text-muted)}[role=alert]{color:var(--yhc-danger)}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}</style>
<template><section>
 <form data-account-query @submit.prevent="query"><label>账号或名称<input name="account-search" v-model="search" maxlength="120" :disabled="busy" /></label><label>状态<select name="account-status" v-model="status" :disabled="busy"><option value="">全部状态</option><option value="PENDING_ACTIVATION">待激活</option><option value="ACTIVE">已激活</option></select></label><label>品牌<select name="account-brand" v-model="brand" :disabled="busy"><option value="">全部品牌</option><option>源和储</option></select></label><button :disabled="busy||loading">查询</button></form>
 <p v-if="loading" role="status">正在读取账号…</p><p v-if="listError" role="alert">{{listError}}<button :disabled="busy||loading" @click="load">重试</button></p>
 <p v-if="summaryError" role="alert">{{summaryError}} <button type="button" @click="load">重试</button></p>
 <div class="table-scroll">
  <table aria-label="产品账号">
   <thead><tr><th>用户名</th><th>电话</th><th>注册日期</th><th>版本权益</th><th>品牌</th><th>模板</th><th>源力点余额</th><th>可用余额</th><th>合计消费</th><th>操作</th></tr></thead>
   <tbody><tr v-for="row in rows" :key="row.userId">
    <td><strong>{{row.displayName}}</strong><small>{{row.loginName}}</small></td>
    <td>{{summaries.get(row.userId)?.phone ?? (summaries.has(row.userId) ? '未绑定' : '—')}}</td>
    <td>{{summaries.get(row.userId)?.registeredAt ? new Date(summaries.get(row.userId)!.registeredAt).toLocaleDateString('zh-CN') : '—'}}</td>
    <td>{{entitlementLabel(summaries.get(row.userId)?.entitlements)}}</td>
    <td>{{row.brand}}</td>
    <td>未同步</td>
    <td>
     <template v-if="summaries.get(row.userId)?.balances">个人 {{summaries.get(row.userId)!.balances!.personal}} 点<small>团队 {{summaries.get(row.userId)!.balances!.team}} 点</small></template>
     <template v-else-if="summaries.get(row.userId)?.availablePoints != null">{{summaries.get(row.userId)!.availablePoints!.toLocaleString('zh-CN')}} 点</template>
     <template v-else>—</template>
    </td>
    <td>{{summaries.get(row.userId)?.availableWalletFen != null ? yuan.format(summaries.get(row.userId)!.availableWalletFen! / 100) : '—'}}</td>
    <td><template v-if="summaries.has(row.userId)">{{summaries.get(row.userId)!.spentPoints}} 点<small>¥{{summaries.get(row.userId)!.spentAmountCny}}</small></template><template v-else>—</template></td>
    <td><button type="button" aria-haspopup="dialog" :aria-label="'查看'+row.displayName+'的详情'" :disabled="busy" @click="selected=row">详情</button></td>
   </tr></tbody>
  </table>
  <p v-if="loaded&&!rows.length">暂无符合条件的账号。</p>
 </div>
 <footer class="pagination"><span>{{total}}个账号</span><button :disabled="busy||loading||!!listError||offset===0" @click="next(-50)">上一页</button><button :disabled="busy||loading||!!listError||offset+50>=total" @click="next(50)">下一页</button></footer>
 <details class="provision"><summary>开通账号</summary><form data-account-provision @submit.prevent="provision"><label>登录账号<input name="account-login-name" v-model="name" :disabled="busy" autocomplete="off" minlength="3" maxlength="80" required /></label><label>显示名称<input name="account-display-name" v-model="display" :disabled="busy" maxlength="120" required /></label><button :disabled="busy">开通账号</button></form><p role="status">{{notice}}</p><section v-if="activation" class="activation"><h4>账号已开通</h4><p>{{activation.loginName}}</p><p>激活码仅在此显示一次，有效期24小时。请交给该账号的使用者，在桌面端本人设置密码。</p><label>激活码<input :value="activation.value" readonly autocomplete="off" /></label><button @click="activation=null">关闭激活码</button></section></details>
 <AccountDetails v-if="selected" :key="selected.userId" :row="selected" :summary="summaries.get(selected.userId)" :wechat-details="!!wechatDetails" @close="selected=null" />
 </section></template>
<style scoped>form{display:flex;align-items:end;gap:1rem;flex-wrap:wrap}label{display:grid;gap:.4rem;color:var(--yhc-text-muted);font-size:.82rem}input{padding:.6rem;min-height:var(--yhc-control-height);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);font:inherit}button{padding:.6rem 1rem;min-height:var(--yhc-control-height);background:var(--yhc-blue-action);border:1px solid var(--yhc-blue-action);color:white;border-radius:var(--yhc-radius-control);cursor:pointer}.activation{margin-top:1rem;padding:1rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-paper)}.activation input{width:min(100%,35rem)}button:disabled{opacity:.55;cursor:default}</style>
<style scoped>
.provision { margin-top: 1.25rem; padding: .85rem; border: 1px solid var(--yhc-line); border-radius: var(--yhc-radius-control); }
table { min-width: 56rem; }
th { white-space: nowrap; }
td small { display: block; margin-top: .2rem; color: var(--yhc-text-muted); overflow-wrap: anywhere; }
.provision summary { cursor: pointer; font-weight: 700; }
.provision[open] summary { margin-bottom: .8rem; }
summary:focus-visible { outline: 2px solid var(--yhc-blue-action); outline-offset: 2px; }
</style>
