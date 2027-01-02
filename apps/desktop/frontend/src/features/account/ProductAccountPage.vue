<script setup lang="ts">
import {computed,inject,nextTick,onMounted,onUnmounted,ref,shallowReactive,watch} from 'vue';
import type {ProductAccountWorkflow,ProductAccountStatus,ProductConflict} from '../../application/productAccount';
import {productCategories,parameterFields,type ProductDraft,type FieldSpec} from '../../application/productCatalog';
import type {LocalProject} from '../../infrastructure/desktopBridge';
import ProposalCatalogTools from '../proposals/ProposalCatalogTools.vue';
import {proposalPort, type ProposalEntry} from '../proposals/proposalModels';
import {personalCompanyPort, type PersonalCompany} from '../proposals/personalCompanies';
import AccountEditionGuide from './AccountEditionGuide.vue';
import TeamPlanPage from './TeamPlanPage.vue';
import LocalWechatCommerce from './LocalWechatCommerce.vue';
import CloudProjectAllowanceCard from './CloudProjectAllowanceCard.vue';
import BuildSpaceCard from './BuildSpaceCard.vue';
import ProductPayment, { type PaymentView } from './ProductPayment.vue';
import ProductOemBrand from './ProductOemBrand.vue';
import AutoRenewalDialog from './AutoRenewalDialog.vue';
import AccountConsumption from './AccountConsumption.vue';
import TeamSection from './TeamSection.vue';
import type {DemoAccount} from './localWechatDemo';
import { accountEditions, editionHighlights, formatYuan, oemSkus } from './accountEditionGuide';
import { accountAccessKey } from '../../application/accountAccess';
import type {AccountSection} from './accountSections';
import {isWebEdition} from '../../application/webEdition';

type FontSize = 'small' | 'medium' | 'large';
const webEdition=isWebEdition();
const access = inject(accountAccessKey, computed(() => null));
const props=defineProps<{
  workflow:ProductAccountWorkflow;
  section:AccountSection;
  countryCode:string;
  projects?:readonly LocalProject[];
  directoryBusy?:boolean;
  fontSize?:FontSize;
  localWechat?:boolean;
  productHttps?:boolean;
  localDirectoryAccountName?:string|null;
}>();
const emit=defineEmits<{
  changed:[state:ProductAccountStatus];
  signedOut:[];
  'wechat-sign-in':[];
  busy:[value:boolean];
  'font-change':[size:FontSize];
  projects:[];
  openProposal:[projectId:string,entry:ProposalEntry];
  'oem-brand-changed':[];
}>();
const workflow=shallowReactive(props.workflow);const loginName=ref(''),password=ref(''),activationToken=ref(''),activating=ref(false);
const editingName=ref(false), savingName=ref(false), displayNameDraft=ref(''), nameStatus=ref('');
const nameInput=ref<HTMLInputElement|null>(null);
async function signOut(){
 await workflow.logout();
 if(!workflow.state.connected)emit('signedOut');
}
function refreshName(){
  if(props.section==='overview' && !savingName.value) void workflow.refreshProfile().catch(()=>{});
}
function closeNameEditor(){
  editingName.value=false;
  displayNameDraft.value='';
  nameStatus.value='';
}
async function editName(){
  displayNameDraft.value=workflow.state.user?.displayName??'';
  nameStatus.value='';
  editingName.value=true;
  await nextTick();
  nameInput.value?.focus();
}
async function saveName(){
  const name=displayNameDraft.value.trim();
  if(!name || savingName.value)return;
  savingName.value=true;
  nameStatus.value='';
  try{
    await workflow.rename(name);
    closeNameEditor();
    nameStatus.value='用户名已保存。';
  }catch{
    if(editingName.value)nameStatus.value='暂时无法保存用户名，请重试。';
  }finally{
    savingName.value=false;
  }
}
const teamPlanOpen = ref(false);
const renewalOpen = ref(false);
const migrationDialog = ref<HTMLDialogElement|null>(null);
const editionsDialog = ref<HTMLDialogElement|null>(null);
const fundsDialog = ref<HTMLDialogElement|null>(null);
const rechargeAmounts = [50, 100, 200] as const;
const rechargeChoice = ref<number|'custom'>(50);
const customRecharge = ref('');
function parseFen(text: string) {
  const amount = text.trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(amount)) return 0;
  const [yuan, fen = ''] = amount.split('.');
  return Number(yuan) * 100 + Number(fen.padEnd(2, '0'));
}
const rechargeFen = computed(() => {
  if (rechargeChoice.value !== 'custom') return rechargeChoice.value * 100;
  const total = parseFen(customRecharge.value);
  return total >= 100 && total <= 300_000 ? total : 0;
});
const paidEditions = ['monthly', 'personal', 'team'] as const;

function openEditions() {
  editionsDialog.value?.showModal?.();
}

function selectEdition(edition: typeof paidEditions[number]) {
  editionsDialog.value?.close?.();
  if (edition === 'monthly') {
    if (monthlyOffer.value) void payment.value?.openOemCheckout(monthlyOffer.value);
    else if (!workflow.state.connected && props.localWechat) emit('wechat-sign-in');
    return;
  }
  if (edition === 'personal') {
    if (personalStatus.value === 'available') void payment.value?.openPermanentOemCheckout('personal');
    else if (needsPaidEditionSignIn.value) emit('wechat-sign-in');
    return;
  }
  teamPlanOpen.value = true;
}

function openFundsRecharge() {
  rechargeChoice.value = 50;
  customRecharge.value = '';
  fundsDialog.value?.showModal?.();
}
const demoView=ref<DemoAccount|null>(null);
const paymentView=ref<PaymentView|null>(null);
const localSourcePoints=ref<number|null>(null);
const payment=ref<InstanceType<typeof ProductPayment>|null>(null);
const accountFunds = computed(() => paymentView.value?.funds);
const miniProgramQr = ref<string | null>(null);
watch(() => [props.section, props.countryCode, workflow.state.epoch, workflow.state.connected, accountFunds.value?.inviteEnabled] as const,
  ([section, country, , connected, inviteEnabled], _previous, onCleanup) => {
    miniProgramQr.value = null;
    if (section !== 'promotion' || !connected || !inviteEnabled) return;
    let active = true;
    onCleanup(() => { active = false; });
    void proposalPort.platformContact(country).then(contact => {
      if (active) miniProgramQr.value = contact.miniProgramQrCode ?? null;
    }).catch(() => {});
  }, {immediate: true});
const money = (fen: number | undefined) => fen === undefined ? '—'
  : (fen / 100).toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' });
function submitFundsRecharge() {
  if (!accountFunds.value?.rechargeEnabled || !rechargeFen.value) return;
  fundsDialog.value?.close();
  void payment.value?.openFundsCheckout(rechargeFen.value);
}
const teamOfferPoints = computed(() => paymentView.value?.offers.find(offer => offer.kind === 'TEAM')?.teamPoints);
const activeGrants = computed(() => paymentView.value?.grants.filter(grant => grant.active) ?? []);
const monthlyGrant = computed(() => paymentView.value?.grants.find(grant => grant.edition === oemSkus.monthly));
const until = (expiresAt: string | null | undefined) => !expiresAt || !Number.isFinite(Date.parse(expiresAt)) ? ''
  : new Date(expiresAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const monthlyExpiry = computed(() => until(monthlyGrant.value?.expiresAt));
// The monthly edition is not sold beside one of these. The platform may have given one for some months.
const ownsPermanentOem = computed(() => activeGrants.value.some(grant => grant.edition === 'PERSONAL' || grant.edition === 'TEAM'));
const lentGrant = computed(() => activeGrants.value.every(grant => grant.expiresAt) ? activeGrants.value.find(grant => grant.edition !== oemSkus.monthly) : undefined);
const monthlyQuote = computed(() => paymentView.value?.offers.find(item => item.sku === oemSkus.monthly && item.kind === oemSkus.monthly));
const monthlyOffer = computed(() => paymentView.value?.enabled && !ownsPermanentOem.value ? monthlyQuote.value : undefined);
const monthlyAmount = computed(() => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
  .format((monthlyQuote.value?.amountFen ?? accountEditions.monthly.amountFen) / 100));
const monthlyPoints = computed(() => (monthlyQuote.value?.points ?? accountEditions.monthly.points).toLocaleString('zh-CN'));
const needsPaidEditionSignIn = computed(() => props.productHttps && props.localWechat && !workflow.state.connected);
const personalStatus = computed(() => payment.value?.permanentOemStatus('personal') ?? 'unavailable');
const teamStatus = computed(() => payment.value?.permanentOemStatus('team') ?? 'unavailable');
const personalAction = computed(() => {
  if (personalStatus.value === 'available') return `支付${(accountEditions.personal.amountFen / 100).toLocaleString('zh-CN')}元开通`;
  if (personalStatus.value === 'owned') return '已开通';
  if (needsPaidEditionSignIn.value) return '登录后开通';
  return personalStatus.value === 'loading' ? '正在读取支付状态…' : '暂不可购买';
});
const personalDisabled = computed(() => personalStatus.value !== 'available' && !needsPaidEditionSignIn.value);
function purchaseTeam() {
  if (teamStatus.value !== 'available') return;
  teamPlanOpen.value = false;
  void payment.value?.openPermanentOemCheckout('team');
}
function signInForTeam() {
  teamPlanOpen.value = false;
  emit('wechat-sign-in');
}
const copyStatus=ref('');
const creatingInvite = ref(false);
async function createPromotionLink() {
  if (creatingInvite.value || !accountFunds.value?.phoneVerified) return;
  const epoch = workflow.state.epoch;
  creatingInvite.value = true;
  copyStatus.value = '';
  try {
    await payment.value?.createPromotionLink();
  } catch (reason) {
    if (epoch === workflow.state.epoch) copyStatus.value = reason === 'PROMOTION_PHONE_REQUIRED'
      ? '请先完成手机号验证。' : '暂时无法生成推广链接，请重试。';
  } finally {
    creatingInvite.value = false;
  }
}
const withdraw = ref<HTMLDialogElement|null>(null);
const withdrawalAmount = ref('');
const withdrawing = ref(false);
const withdrawalStatus = ref('');
let withdrawalRequestId: string | undefined;
const withdrawalStates = { SUBMITTED: '待财务处理', PAID: '已打款', REJECTED: '已退回' };
const withdrawalFen = computed(() => parseFen(withdrawalAmount.value));
const withdrawalLimit = computed(() => Math.min(accountFunds.value?.promotionAvailableFen ?? 0, 2_147_483_647));

function openWithdrawal() {
  withdrawalAmount.value = '';
  withdrawalStatus.value = '';
  withdrawalRequestId = undefined;
  withdraw.value?.showModal();
}
async function submitWithdrawal() {
  if (withdrawing.value || !payment.value || !accountFunds.value?.phoneVerified
      || !withdrawalFen.value || withdrawalFen.value > withdrawalLimit.value) return;
  const epoch = workflow.state.epoch;
  withdrawing.value = true;
  withdrawalStatus.value = '';
  try {
    await payment.value.requestWithdrawal(withdrawalFen.value, withdrawalRequestId ??= crypto.randomUUID());
    if (epoch === workflow.state.epoch) {
      withdraw.value?.close();
      withdrawalStatus.value = '申请已提交。';
    }
  } catch (error) {
    if (epoch === workflow.state.epoch) withdrawalStatus.value = error === 'PAYMENT_BALANCE_INSUFFICIENT'
      ? '可提现金额已变化，请刷新后重试。' : '暂时无法确认申请结果，请重试。';
  } finally {
    withdrawing.value = false;
  }
}
async function copyInvitation() {
  const link=accountFunds.value?.inviteUrl ?? demoView.value?.referrals?.inviteUrl;
  if(!link)return;
  try { await navigator.clipboard.writeText(link); copyStatus.value='已复制推荐链接。'; }
  catch { copyStatus.value='请选中并复制推荐链接。'; }
}
watch(()=>workflow.state.user?.userId,()=>{copyStatus.value='';});
watch(()=>workflow.state.epoch, () => {
  closeNameEditor();
  withdraw.value?.close?.();
  withdrawalStatus.value = '';
});
const demoVersion=computed(()=>demoView.value?.grants.some(g=>g.sku==='TEAM')?'团队 OEM':
  demoView.value?.grants.some(g=>g.sku==='PERSONAL')?accountEditions.personal.name:'免费版');
const paidVersion=computed(()=>activeGrants.value.some(g=>g.edition==='TEAM')?'团队 OEM':
  activeGrants.value.some(g=>g.edition==='PERSONAL')?accountEditions.personal.name:
  monthlyGrant.value?.active?accountEditions.monthly.name:'免费版');
const catalog = ref<'companies'|'templates'|null>(null);
const companies = ref<PersonalCompany[]>([]);
const companyStatus = ref('');
watch(() => [props.section, catalog.value, props.countryCode, workflow.state.epoch, workflow.state.user?.userId] as const,
  async ([section, currentCatalog, countryCode, epoch, userId], _, onCleanup) => {
    companies.value = [];
    companyStatus.value = userId ? '未设置' : '登录后查看';
    if (section !== 'overview' || currentCatalog || !userId) return;

    let cancelled = false;
    onCleanup(() => { cancelled = true; });
    companyStatus.value = '正在读取…';
    try {
      const saved = await personalCompanyPort.list(countryCode, epoch);
      if (!cancelled) {
        companies.value = saved;
        companyStatus.value = '未设置';
      }
    } catch {
      if (!cancelled) companyStatus.value = webEdition ? '在桌面端设置' : '暂时无法读取';
    }
  }, { immediate: true, flush: 'sync' });
const preferences = [
  { label:'本地保存位置', description:webEdition?'网页端项目只临时保存，长期保存请用桌面端。':'项目和草稿保存在这台电脑上。' },
  { label:'企业名称 / 方案抬头', description:'管理方案的个人出具方。', field:'name', target:'companies' },
  { label:'我的 Logo', description:'在企业资料中维护方案标志。', field:'logo', target:'companies' },
  { label:'我的介绍', description:'维护企业简介和案例。', field:'introduction', target:'companies' },
  { label:'我的主题', description:'沿用当前桌面主题，自定义主题待接入。' },
  { label:'我的方案模板', description:'查看、使用或设置默认方案模板。', target:'templates' },
  { label:'我的名片', description:'管理出具方联系人和业务员信息。', field:'contacts', target:'companies' },
] as const;
const companyValues = computed(() => ({
  name: companies.value.map(company => ({ id: company.id, text: company.name })),
  logo: companies.value.filter(company => company.logo).map(company => ({ id: company.id, text: company.name, image: company.logo })),
  introduction: companies.value.filter(company => company.introduction)
    .map(company => ({ id: company.id, text: company.introduction })),
  contacts: companies.value.flatMap(company => company.contacts?.map((contact, index) =>
    ({ id: `${company.id}-${index}`, text: contact.name })) ?? []),
}));
const busy = computed(() => workflow.busy || props.directoryBusy);
const accountName = computed(() => {
  const productName = (!props.localWechat || workflow.state.connected) ? workflow.state.user?.displayName : null;
  return productName || props.localDirectoryAccountName || '访客';
});

watch(() => props.section, () => {
  password.value = '';
  activationToken.value = '';
  teamPlanOpen.value = renewalOpen.value = false;
  editionsDialog.value?.close?.();
  fundsDialog.value?.close?.();
  withdraw.value?.close?.();
  catalog.value = null;
  closeNameEditor();
  refreshName();
});

function changeFont(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (value === 'small' || value === 'medium' || value === 'large') emit('font-change', value);
}

watch(()=>workflow.busy,value=>emit('busy',value));watch(()=>workflow.state,state=>emit('changed',state));
async function login(){const secret=password.value,activation=activating.value?activationToken.value:null;password.value='';activationToken.value='';await workflow.login(loginName.value.trim(),secret,activation);}
function title(row:ProductConflict){return row.local?.draft.name??row.server.draft?.name??'已删除产品';}
function readable(value:unknown):string{if(value==null||value==='')return '-';if(typeof value==='boolean')return value?'是':'否';if(Array.isArray(value))return value.map(v=>typeof v==='string'?v:`${v.powerKw} kW（${v.condition}）`).join('、');const names:Record<string,string>={GRID:'并网',HYBRID:'混合',OFFGRID:'离网',SINGLE:'单相',THREE:'三相',AC:'交流',DC:'直流',STEP_UP:'升压',STEP_DOWN:'降压'};return names[String(value)]??String(value);}
function fullContent(draft:ProductDraft|null|undefined){if(!draft)return [];const fields=parameterFields[draft.category] as Record<string,FieldSpec>;const rows:Array<[string,unknown]>=[['类别',productCategories.find(([category])=>category===draft.category)?.[1]],['子类',draft.subcategory],['品牌',draft.brand],['描述',draft.description],...Object.entries(fields).map(([key,spec])=>[`${spec[0]}${spec[1]?'（'+spec[1]+'）':''}`,(draft.parameters as unknown as Record<string,unknown>)[key]] as [string,unknown])];for(const [key,label] of [['lengthMm','长（mm）'],['widthMm','宽（mm）'],['heightMm','高（mm）'],['depthMm','深（mm）'],['text','尺寸说明']] as const)rows.push([label,draft.dimensions[key]]);rows.push(['重量（kg）',draft.weight.kg],['米重（kg/m）',draft.weight.kgPerMeter],['重量说明',draft.weight.text]);for(const [key,label] of [['currency','币种'],['basisQuantity','计价基数'],['basisUnit','计价单位'],['condition','计价条件'],['quoteDate','报价日期'],['taxNote','含税说明'],['scopeNote','价格范围说明']] as const)rows.push([label,draft.price[key]]);return rows;}
onMounted(()=>{
  void workflow.run(async()=>undefined,'').then(refreshName);
  window.addEventListener('focus',refreshName);
});
onUnmounted(()=>{
  window.removeEventListener('focus',refreshName);
  password.value='';
  activationToken.value='';
  emit('busy',false);
});
</script>
<template>
 <section class="account-page">
  <header class="account-heading">
    <div><h1>账户中心</h1><p>管理账号、方案资料与桌面偏好，查看专属版本和账户记录。</p></div>
    <div v-if="section==='overview' && !catalog" class="account-heading-actions">
      <span v-if="workflow.state.connected" class="account-login-status">已登录</span>
      <span v-else-if="workflow.state.user && !localWechat" class="account-login-status">本机可用，登录后同步</span>
      <template v-if="workflow.state.user && (!localWechat || workflow.state.connected)">
        <button v-if="workflow.state.connected" type="button" :disabled="workflow.busy" aria-haspopup="dialog" data-desktop-only="数据迁移"
          @click="migrationDialog?.showModal()">数据迁移</button>
        <button data-account-logout type="button" class="secondary" :disabled="workflow.busy" @click="signOut">退出账号</button>
      </template>
      <button v-if="localWechat && !workflow.state.connected" type="button" :disabled="busy" @click="emit('wechat-sign-in')">微信扫码登录</button>
    </div>
  </header>
  <ProposalCatalogTools v-if="section==='overview' && catalog" :kind="catalog" :country-code="countryCode"
    :account-id="workflow.state.user?.userId??null" :projects="projects??[]" back-label="返回账户总览"
    @back="catalog=null" @projects="emit('projects')" @open-proposal="(projectId,entry)=>emit('openProposal',projectId,entry)" />

  <template v-else-if="section==='overview'">
  <h2>账户总览</h2>
  <dl class="account-metrics account-overview-metrics">
    <div data-account-identity>
      <dt>当前身份</dt><dd>{{accountName}}</dd>
      <button v-if="workflow.state.user && workflow.state.connected && !editingName" type="button" class="secondary metric-action"
        aria-label="修改用户名" @click="editName">修改</button>
    </div>
    <div><dt>专属版本</dt><dd>{{paymentView?paidVersion:demoView?demoVersion:'待校验'}}</dd><small v-if="demoView">本机模拟权益</small>
      <small v-else-if="lentGrant">有效至<time :datetime="lentGrant.expiresAt ?? undefined">{{until(lentGrant.expiresAt)}}</time></small>
      <small v-else-if="monthlyExpiry">月付版{{monthlyGrant?.active?'有效至':'已到期 · '}}<time :datetime="monthlyGrant?.expiresAt ?? undefined">{{monthlyExpiry}}</time></small>
      <button type="button" class="secondary metric-action" data-open-editions aria-haspopup="dialog" @click="openEditions">开通</button>
    </div>
    <div data-account-funds>
      <dt>账户资金</dt>
      <dd class="funds-balances"><span>推广收益 <b>{{money(accountFunds?.promotionAvailableFen)}}</b></span><span>充值金额 <b>{{money(accountFunds?.prepaidFen)}}</b></span></dd>
      <button type="button" class="secondary metric-action" aria-haspopup="dialog" data-desktop-only="账户充值" @click="openFundsRecharge">充值</button>
    </div>
    <div data-account-points>
      <dt>可用源力点</dt><dd>{{paymentView?.balance??localSourcePoints??'—'}}</dd>
      <small v-if="paymentView?.teamPoints !== undefined && paymentView.teamPoints !== null" data-team-points>另可用团队源力点 {{ paymentView.teamPoints }}</small>
      <button v-if="productHttps && workflow.state.connected" type="button" class="secondary metric-action"
        aria-haspopup="dialog" @click="payment?.openRecharge()">购买</button>
    </div>
  </dl>
  <section v-if="$slots['directory-access']" class="account-card" aria-labelledby="directory-access-heading">
   <h2 id="directory-access-heading">平台数据</h2>
   <slot name="directory-access" />
  </section>
  <div v-if="editingName && workflow.state.connected" class="account-card">
    <form data-account-name-form @submit.prevent="saveName">
      <label>用户名<input ref="nameInput" v-model="displayNameDraft" name="account-display-name" maxlength="120" required :readonly="savingName" /></label>
      <div class="account-actions">
        <button type="submit" :disabled="savingName || !displayNameDraft.trim()">{{savingName?'保存中…':'保存'}}</button>
        <button type="button" class="secondary" :disabled="savingName" @click="closeNameEditor">取消</button>
      </div>
    </form>
  </div>
  <p v-if="nameStatus" role="status">{{nameStatus}}</p>
  <div v-if="!localWechat && !workflow.state.connected" class="account-card">
   <form data-account-form @submit.prevent="login"><fieldset :disabled="workflow.busy"><legend>{{activating?'激活账号':'登录账号'}}</legend>
    <label>账号<input v-model="loginName" name="account-login" autocomplete="username" maxlength="80" required /></label>
    <label v-if="activating">激活码<input v-model="activationToken" name="account-activation" type="password" autocomplete="off" minlength="43" maxlength="43" required /></label>
    <label>{{activating?'设置密码':'密码'}}<input v-model="password" name="account-password" type="password" :autocomplete="activating?'new-password':'current-password'" minlength="12" maxlength="256" required /></label>
    <small v-if="activating">密码至少12个字符。激活码由管理员提供，请在本页输入。</small>
    <div class="account-actions"><button type="submit">{{workflow.busy?'正在处理…':activating?'激活并登录':'登录'}}</button><button type="button" class="secondary" @click="activating=!activating;activationToken=''">{{activating?'返回登录':'首次使用，激活账号'}}</button></div>
   </fieldset></form>
  </div>
  <p v-if="workflow.message" role="status">{{workflow.message}}</p>
  <section v-if="workflow.conflicts.length" class="account-card"><h2>需要您确认的产品</h2><div v-for="row in workflow.conflicts" :key="row.productId" class="conflict-row"><h3>{{title(row)}}</h3><div class="conflict-values"><article><b>本机内容</b><p v-if="row.localDeleted">已删除</p><template v-else><p>{{row.local?.draft.name}} · {{row.local?.draft.model||'-'}}</p><p>单价 {{row.local?.draft.price.unitPrice??'-'}} · 总价 {{row.local?.draft.price.totalPrice??'-'}}</p><details><summary>查看完整内容</summary><dl><template v-for="[label,value] in fullContent(row.local?.draft)" :key="label"><dt>{{label}}</dt><dd>{{readable(value)}}</dd></template></dl></details></template></article><article><b>另一台设备的内容</b><p v-if="row.server.deleted">已删除</p><template v-else><p>{{row.server.draft?.name}} · {{row.server.draft?.model||'-'}}</p><p>单价 {{row.server.draft?.price.unitPrice??'-'}} · 总价 {{row.server.draft?.price.totalPrice??'-'}}</p><details><summary>查看完整内容</summary><dl><template v-for="[label,value] in fullContent(row.server.draft)" :key="label"><dt>{{label}}</dt><dd>{{readable(value)}}</dd></template></dl></details></template></article></div><div class="account-actions"><button type="button" :disabled="workflow.busy" @click="workflow.resolve(row,'LOCAL')">保留本机内容</button><button type="button" class="secondary" :disabled="workflow.busy" @click="workflow.resolve(row,'SERVER')">采用另一台设备的内容</button></div></div></section>
  <section v-if="workflow.state.user&&workflow.unbound.length" class="account-card"><h2>尚未加入账号的本机产品</h2><p>由您逐项选择；加入后，这台电脑上的产品和项目已保存内容保持不变。</p><div v-for="row in workflow.unbound" :key="row.productId" class="unbound-row"><span>{{row.draft.name}} · {{row.draft.model||'-'}}</span><button data-join-product type="button" :disabled="workflow.busy" @click="workflow.join(row)">加入当前账号</button></div><small v-if="workflow.unboundTotal>workflow.unbound.length">当前显示前{{workflow.unbound.length}}项。</small></section>
  <section class="account-card" aria-labelledby="account-preferences">
    <h2 id="account-preferences">常用资料与偏好</h2>
    <div v-for="item in preferences" :key="item.label" class="account-setting">
      <div><h3>{{item.label}}</h3><p>{{item.description}}</p></div>
      <div class="account-setting-actions">
        <div v-if="'field' in item" class="account-setting-value">
          <template v-if="item.field === 'logo' && companyValues.logo.length">
            <img v-for="entry in companyValues.logo.slice(0, 3)" :key="entry.id" :src="entry.image" :alt="`${entry.text} Logo`">
          </template>
          <span v-else-if="companyValues[item.field].length" :title="companyValues[item.field].map(entry => entry.text).join('、')">
            {{companyValues[item.field].slice(0, 3).map(entry => entry.text).join('、')}}
          </span>
          <small v-else>{{companyStatus}}</small>
          <small v-if="companyValues[item.field].length > 3">另有 {{companyValues[item.field].length - 3}} 项</small>
        </div>
        <button v-if="'target' in item" type="button" :data-desktop-only="item.target==='companies'?'企业资料':'方案模板'" class="secondary" :disabled="busy" @click="catalog=item.target">
          {{item.target==='companies'?'打开企业资料':'打开模板'}}
        </button>
      </div>
    </div>
  </section>
  </template>

  <template v-else-if="section==='version'">
    <AccountEditionGuide :show-monthly="productHttps" :monthly-price="`${monthlyAmount}／月`" :personal-action="personalAction"
      :personal-disabled="personalDisabled" @offer="selectEdition">
      <template #monthly>
        <p v-if="monthlyQuote?.points ?? accountEditions.monthly.points">每次付款成功赠送 {{monthlyPoints}} 源力点。</p>
        <p>手动续费，不会自动扣款。</p>
        <p v-if="monthlyExpiry">{{monthlyGrant?.active?'有效至':'已到期 · '}}<time :datetime="monthlyGrant?.expiresAt ?? undefined">{{monthlyExpiry}}</time></p>
        <div class="account-actions">
          <button v-if="monthlyOffer" type="button" @click="payment?.openOemCheckout(monthlyOffer)">
            支付 {{monthlyAmount}} {{monthlyGrant?'续费':'开通'}}
          </button>
          <button v-else-if="!workflow.state.connected && localWechat" type="button" :disabled="busy" @click="emit('wechat-sign-in')">微信扫码登录</button>
        </div>
        <p v-if="!workflow.state.connected && !localWechat">请登录后开通。</p>
        <p v-else-if="ownsPermanentOem">{{lentGrant ? 'OEM 权益还在有效期内，到期后再订购月付版。' : '已开通长期 OEM 权益，无需订购月付版。'}}</p>
        <p v-else-if="paymentView && !monthlyOffer">当前无法按此报价在线开通。</p>
        <button type="button" class="secondary" data-open-renewal aria-haspopup="dialog" @click="renewalOpen = true">自动续费和退订</button>
      </template>
    </AccountEditionGuide>
    <AutoRenewalDialog :open="renewalOpen" :price="monthlyAmount" @close="renewalOpen = false" />
    <CloudProjectAllowanceCard v-if="paymentView?.projects" :allowance="paymentView.projects"
      :offers="paymentView.offers" :can-pay="paymentView.enabled" @buy="payment?.openOemCheckout($event)" />
    <BuildSpaceCard v-if="paymentView?.buildSpace" :space="paymentView.buildSpace"
      :offers="paymentView.offers" :can-pay="paymentView.enabled" @buy="payment?.openOemCheckout($event)" />
    <ProductOemBrand data-desktop-only="专属品牌" v-if="productHttps && workflow.state.connected && activeGrants.length"
      :epoch="workflow.state.epoch" :grants="activeGrants" @deployed="emit('oem-brand-changed')" />
    <section v-else class="account-card locked-brand" data-locked-oem aria-label="专属版本设置">
      <div class="account-setting">
        <div><h3>专属版本</h3><p>开通后可设置自己的名称和 Logo。</p></div>
        <button type="button" class="locked-action" aria-haspopup="dialog" @click="openEditions">设置名称和 Logo</button>
      </div>
      <div class="account-setting">
        <div><h3>专属版本生成</h3><p>开通后可部署桌面快捷方式和生成专属安装包。</p></div>
        <div class="account-setting-actions">
          <button type="button" class="locked-action" aria-haspopup="dialog" @click="openEditions">部署专属品牌</button>
          <button type="button" class="locked-action" aria-haspopup="dialog" @click="openEditions">专属安装包</button>
        </div>
      </div>
    </section>
  </template>

  <section v-else-if="section==='promotion'" class="account-card" :class="{'promotion-with-qr':miniProgramQr}">
    <div class="promotion-content">
    <h2>{{ accountFunds?.inviteEnabled && accountFunds.promotionEnabled === false ? '推荐注册' : '推广收益' }}</h2>
    <template v-if="demoView?.referrals">
      <dl class="account-metrics">
        <div><dt>有效推荐注册</dt><dd>{{demoView.referrals.registrations}} 人</dd></div>
        <div><dt>累计推荐奖励</dt><dd>{{demoView.referrals.earnedPoints}} 点</dd></div>
      </dl>
      <p>好友通过推荐链接进入，首次登录桌面端或小程序后，你可按平台规则获得源力点。</p>
      <template v-if="demoView.referrals.inviteUrl">
        <label class="account-invite"><span>推荐链接 · 本机模拟</span><input readonly :value="demoView.referrals.inviteUrl" @focus="($event.target as HTMLInputElement).select()" /></label>
        <button type="button" @click="copyInvitation">复制推荐链接</button>
      </template>
      <p v-else role="status">暂时无法生成推荐链接。</p>
      <p v-if="copyStatus" role="status">{{copyStatus}}</p>
    </template>
    <template v-else-if="accountFunds?.inviteEnabled || (accountFunds && accountFunds.promotionEnabled !== false)">
      <dl v-if="accountFunds.promotionEnabled !== false" class="account-metrics">
        <div><dt>待结算</dt><dd>{{money(accountFunds.promotionPendingFen)}}</dd></div>
        <div><dt>已结算可用</dt><dd>{{money(accountFunds.promotionAvailableFen)}}</dd></div>
      </dl>
      <p v-if="accountFunds.promotionRecoveryFen">待冲回 {{money(accountFunds.promotionRecoveryFen)}}，由后续结算的推广收益抵扣。</p>
      <p v-if="accountFunds.inviteRewardPoints">每推荐一位新用户完成注册，可获得 {{accountFunds.inviteRewardPoints.toLocaleString('zh-CN')}} 源力点。</p>
      <p v-if="!accountFunds.phoneVerified">请在源和储小程序完成手机号验证后获取推广链接。</p>
      <template v-else-if="accountFunds.inviteUrl">
        <label class="account-invite">推广链接<input readonly :value="accountFunds.inviteUrl" /></label>
        <button type="button" @click="copyInvitation">复制推广链接</button>
      </template>
      <button v-else-if="accountFunds.inviteEnabled" type="button" :disabled="creatingInvite" data-desktop-only="推广链接" @click="createPromotionLink">生成推广链接</button>
      <p v-if="copyStatus" role="status">{{copyStatus}}</p>
      <div v-if="accountFunds.promotionEnabled !== false" class="account-withdrawal">
        <button type="button" class="secondary" :disabled="!accountFunds.phoneVerified || !withdrawalLimit"
          aria-haspopup="dialog" data-desktop-only="申请提现" @click="openWithdrawal">申请提现</button>
        <p v-if="withdrawalStatus === '申请已提交。'" role="status">{{withdrawalStatus}}</p>
        <ul v-if="accountFunds.withdrawals?.length" class="account-records">
          <li v-for="request in accountFunds.withdrawals" :key="request.id">
            <strong>{{money(request.amountFen)}} · {{withdrawalStates[request.state]}}</strong>
            <span>{{new Date(request.createdAt).toLocaleDateString('zh-CN')}}{{request.note ? ` · ${request.note}` : ''}}</span>
          </li>
        </ul>
      </div>
    </template>
    <template v-else><dl class="account-metrics">
      <div><dt>累计收益</dt><dd>—</dd></div>
      <div><dt>可提现金额</dt><dd>—</dd></div>
      <div><dt>有效推荐</dt><dd>—</dd></div>
    </dl>
    <p>推广收益和提现暂未开放。</p>
    <ul class="account-records">
      <li><strong>推荐记录</strong><span>查看有效推荐和关联账户</span></li>
      <li><strong>收益明细</strong><span>查看已结算及待结算收益</span></li>
      <li><strong>提现记录</strong><span>查看提现申请及处理进度</span></li>
      <li><strong>资金明细</strong><span>查看推广账户的资金变动</span></li>
    </ul></template>
    </div>
    <figure v-if="miniProgramQr" class="promotion-qr">
      <img :src="miniProgramQr" alt="源和储小程序二维码" />
      <figcaption>微信扫码打开小程序</figcaption>
    </figure>
  </section>

  <section v-else-if="section==='team'" class="account-card">
    <h2>我的团队</h2>
    <TeamSection :epoch="workflow.state.epoch" :connected="workflow.state.connected" @plan="teamPlanOpen = true" />
  </section>

  <section v-else-if="section==='consumption'" class="account-card">
    <h2>消费记录</h2>
    <p v-if="webEdition">消费记录请在桌面端查看。<button type="button" class="secondary" data-desktop-only="消费记录">在桌面端查看</button></p>
    <AccountConsumption v-else :epoch="workflow.state.epoch" :connected="workflow.state.connected" />
  </section>

  <section v-else class="account-card">
    <h2>其他设置</h2>
    <div class="account-setting">
      <div><h3>界面字体</h3><p>更改将立即应用到桌面界面，并保存到本机。</p></div>
      <select aria-label="界面字体" :value="fontSize??'medium'" @change="changeFont">
        <option value="small">小</option><option value="medium">中</option><option value="large">大</option>
      </select>
    </div>
    <div class="account-setting"><div><h3>语言与地区</h3><p>界面语言为中文。国家和地区在项目中选择。</p></div></div>
    <div class="account-setting"><div><h3>首页问候与称呼</h3><p>工作台问候使用当前账号名称，首页主题语和卡片由平台统一更新。</p></div></div>
    <div class="account-setting"><div><h3>消息通知</h3><p>通知设置暂未开放。</p></div></div>
  </section>
  <LocalWechatCommerce v-if="localWechat && !productHttps" :section="section" :connected="workflow.state.connected"
    :user-id="workflow.state.user?.userId??null" @state="demoView=$event" @signin="emit('wechat-sign-in')" />
  <ProductPayment v-if="productHttps" ref="payment" :epoch="workflow.state.epoch" :section="section"
    :connected="workflow.state.connected" @loaded="paymentView=$event" @oem-updated="emit('oem-brand-changed')" />
  <ProductPayment v-else-if="localWechat" :epoch="workflow.state.epoch" :connected="workflow.state.connected"
    @loaded="localSourcePoints=$event?.balance??null" />
  <dialog v-if="section === 'overview' && workflow.state.connected" ref="migrationDialog"
    class="account-dialog" aria-labelledby="account-migration-title" aria-describedby="account-migration-help">
    <div class="account-dialog-heading">
      <h2 id="account-migration-title">数据迁移</h2>
      <button type="button" class="secondary" aria-label="关闭数据迁移" @click="migrationDialog?.close()">关闭</button>
    </div>
    <p id="account-migration-help">在原电脑准备好资料，再到新电脑登录同一账号继续使用。</p>
    <div class="account-setting">
      <div><h3>项目</h3><p>在原电脑的项目库选择「上传云端」，再到新电脑打开项目库取回已上传的项目。</p></div>
      <button type="button" class="secondary" @click="migrationDialog?.close(); emit('projects')">打开项目库</button>
    </div>
    <div class="account-setting">
      <div><h3>我的产品</h3><p>同步账号下自己维护的产品、参数和报价。</p></div>
      <button type="button" :disabled="workflow.busy"
        @click="migrationDialog?.close(); workflow.sync()">同步我的产品</button>
    </div>
  </dialog>
  <dialog ref="editionsDialog" class="account-dialog edition-dialog" aria-labelledby="account-editions-title">
    <div class="account-dialog-heading">
      <h2 id="account-editions-title">开通专属版本</h2>
      <button type="button" class="secondary" aria-label="关闭版本选择" @click="editionsDialog?.close()">关闭</button>
    </div>
    <div class="edition-options">
      <article v-for="edition in paidEditions" :key="edition" class="edition-option" :class="'edition-option-' + edition">
        <h3>{{accountEditions[edition].name}}</h3>
        <strong class="edition-option-price">{{edition === 'monthly' ? `${monthlyAmount}／月` : accountEditions[edition].price}}</strong>
        <p>{{accountEditions[edition].description}}</p>
        <ul>
          <li v-for="highlight in editionHighlights(edition, access?.projects, teamOfferPoints)" :key="highlight">{{highlight}}</li>
          <li v-if="edition === 'monthly' && (monthlyQuote?.points ?? accountEditions.monthly.points)">每次付款赠送 {{monthlyPoints}} 源力点</li>
        </ul>
        <button type="button" :class="{ secondary: edition === 'personal' }"
          :disabled="edition === 'monthly' && !monthlyOffer && (workflow.state.connected || !localWechat) || edition === 'personal' && personalDisabled"
          :aria-label="edition === 'personal' ? undefined : `查看${accountEditions[edition].name}`" @click="selectEdition(edition)">
          <template v-if="edition === 'monthly'">
            {{lentGrant ? '已享有 OEM 权益' : ownsPermanentOem ? '已享有长期 OEM 权益' : monthlyOffer ? (monthlyGrant ? '续费' : '开通月付版') : workflow.state.connected ? '暂不可购买' : '登录后开通'}}
          </template>
          <template v-else>{{edition === 'team' ? '选择团队服务' : personalAction}}</template>
        </button>
      </article>
    </div>
  </dialog>
  <dialog ref="fundsDialog" class="account-dialog" aria-labelledby="account-funds-title">
    <div class="account-dialog-heading">
      <h2 id="account-funds-title">充值账户资金</h2>
      <button type="button" class="secondary" aria-label="关闭账户充值" @click="fundsDialog?.close()">关闭</button>
    </div>
    <form @submit.prevent="submitFundsRecharge">
      <div class="funds-options" role="group" aria-label="充值金额">
        <button v-for="amount in rechargeAmounts" :key="amount" type="button" class="secondary"
          :aria-pressed="rechargeChoice === amount" @click="rechargeChoice = amount">{{formatYuan(amount)}}</button>
        <button type="button" class="secondary" :aria-pressed="rechargeChoice === 'custom'" @click="rechargeChoice = 'custom'">自定义</button>
      </div>
      <label v-if="rechargeChoice === 'custom'">充值金额（元）
        <input v-model="customRecharge" inputmode="decimal" maxlength="8" placeholder="¥1–¥3,000" />
      </label>
      <p v-if="!accountFunds?.rechargeEnabled" role="status">{{workflow.state.connected ? '人民币充值暂未开通。' : '请登录后充值。'}}</p>
      <p v-else-if="rechargeChoice === 'custom' && customRecharge && !rechargeFen" role="status">请输入 ¥1–¥3,000，最多两位小数。</p>
      <button type="submit" :disabled="!accountFunds?.rechargeEnabled || !rechargeFen">微信支付</button>
    </form>
  </dialog>
  <dialog v-if="accountFunds && accountFunds.promotionEnabled !== false" ref="withdraw" class="account-dialog" aria-labelledby="withdrawal-title" @cancel="withdrawing && $event.preventDefault()">
    <div class="account-dialog-heading">
      <h2 id="withdrawal-title">申请提现</h2>
      <button type="button" class="secondary" :disabled="withdrawing" @click="withdraw?.close()">关闭</button>
    </div>
    <p>可提现推广收益 {{money(withdrawalLimit)}}，提交后由财务处理。</p>
    <form @submit.prevent="submitWithdrawal">
      <label>提现金额（元）<input v-model="withdrawalAmount" inputmode="decimal" maxlength="11"
        :readonly="Boolean(withdrawalRequestId)" required /></label>
      <p v-if="withdrawalStatus && withdrawalStatus !== '申请已提交。'" role="status">{{withdrawalStatus}}</p>
      <button type="submit" :disabled="withdrawing || !withdrawalFen || withdrawalFen > withdrawalLimit">提交申请</button>
    </form>
  </dialog>
  <TeamPlanPage v-if="teamPlanOpen" modal :team-points="teamOfferPoints" :payment-status="teamStatus" :login-required="needsPaidEditionSignIn"
    back-label="关闭" @back="teamPlanOpen=false" @purchase="purchaseTeam" @login="signInForTeam" />
 </section>
</template>
<style scoped>
.account-page{padding:24px;color:var(--approved-ink);font-size:var(--desktop-font-body)}.account-page h1{font-size:var(--desktop-font-title);margin:0 0 8px}.account-page h2{font-size:var(--desktop-font-section);margin:0 0 12px}.account-page h3{font-size:inherit}.account-page p{line-height:1.7}.account-page header p,.account-page small{color:var(--approved-muted)}.account-card{background:white;border:1px solid var(--approved-line);border-radius:18px;padding:24px;margin:20px 0}.account-card form{max-width:520px}fieldset{border:0;padding:0}legend{font-size:var(--desktop-font-section);font-weight:600;margin-bottom:14px}label{display:grid;gap:8px;margin:16px 0}input{font:inherit;color:inherit;border:1px solid var(--approved-line);border-radius:10px;padding:12px;background:white;width:100%;box-sizing:border-box}.account-actions{display:flex;gap:12px;flex-wrap:wrap;margin-top:20px}button{font:inherit;border:1px solid #155b93;border-radius:10px;background:#155b93;color:white;padding:10px 16px;cursor:pointer;min-height:44px}button.secondary{background:white;color:#155b93}button:disabled{opacity:.55;cursor:default}button:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #278acb;outline-offset:3px}.unbound-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 0;border-top:1px solid var(--approved-line)}.conflict-row{border-top:1px solid var(--approved-line);padding:16px 0}.conflict-values{display:grid;grid-template-columns:1fr 1fr;gap:20px}.conflict-values article{min-width:0}.conflict-values pre{overflow:auto;max-height:260px;font:inherit}@media(max-width:700px){.conflict-values{grid-template-columns:1fr}.account-page{padding:16px}.unbound-row{align-items:flex-start;flex-direction:column}}
</style>
<style scoped>
.account-page { max-width: 1440px; margin: 0 auto; }
.promotion-with-qr { display: grid; grid-template-columns: minmax(0, 1fr) minmax(140px, 180px); gap: 24px; align-items: center; }
.promotion-content { min-width: 0; }
.promotion-qr { margin: 0; text-align: center; color: var(--approved-muted); }
.promotion-qr img { display: block; width: 100%; height: auto; margin-bottom: 6px; }
@media (max-width: 760px) {
  .promotion-with-qr { grid-template-columns: minmax(0, 1fr); }
  .promotion-qr { width: min(100%, 180px); }
}
.account-heading { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; }
.account-heading-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.account-login-status { color: var(--approved-muted); }
.account-record-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin: 16px 0 10px; padding: 5px; border: 1px solid var(--approved-line); border-radius: 12px; background: #eaf1f7; width: fit-content; max-width: 100%; }
.account-record-tabs button { min-height: 38px; color: var(--approved-ink); background: transparent; border-color: transparent; padding: 5px 12px; }
.account-record-tabs button[aria-pressed="true"] { color: var(--approved-blue); background: #fff; border-color: var(--approved-line); font-weight: 650; }
.account-metrics { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 145px),1fr)); gap: 10px; margin: 0; }
.account-metrics > div { padding: 14px 16px; border: 1px solid var(--approved-line); border-radius: 12px; background: #f1f6fa; min-width: 0; }
.account-metrics dt, .account-setting p, .account-records span { color: var(--approved-muted); }
.account-metrics dd { margin: 4px 0; font-weight: 700; font-size: 1.3em; overflow-wrap: anywhere; }
.account-setting, .account-records li { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; border-top: 1px solid var(--approved-line); padding: 12px 0; }
.account-setting h3, .account-setting p { margin: 0; }
.account-setting button { min-height: 36px; padding: 4px 10px; }
.account-setting select { font: inherit; color: inherit; min-height: 36px; background: #fff; border: 1px solid var(--approved-line); border-radius: 8px; padding: 4px 8px; min-width: 76px; }
.account-overview-metrics { grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); }
.account-overview-metrics > div { display: flex; flex-direction: column; min-height: 92px; }
.account-overview-metrics .funds-balances { display: grid; gap: 4px; font-size: inherit; font-weight: 400; }
.funds-balances span { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.funds-balances b { font-variant-numeric: tabular-nums; }
button.metric-action { align-self: flex-end; margin-top: auto; min-height: 32px; padding: 4px 10px; }
.account-dialog-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
.account-dialog-heading h2 { margin: 0; }
.account-setting-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px 16px; flex-wrap: wrap; margin-inline-start: auto; max-width: 100%; }
.account-setting-value { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: min(26rem, 100%); }
.account-setting-value span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.account-setting-value small { flex-shrink: 0; }
.account-setting-value img { max-width: 64px; height: 36px; object-fit: contain; }
.locked-brand .account-setting:first-child { border-top: 0; }
.account-page button.locked-action { color: #475569; background: #f1f5f9; border-color: #cbd5e1; }
.account-page button.locked-action:hover { border-color: #155b93; }
.account-dialog { color: var(--approved-ink); width: min(640px, calc(100% - 32px)); padding: 22px; border: 1px solid var(--approved-line); border-radius: 16px; box-sizing: border-box; }
.account-dialog::backdrop { background: #102c4377; }
.edition-dialog { width: min(960px, calc(100% - 32px)); }
.edition-options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 235px), 1fr)); gap: 12px; }
.edition-option { --edition-accent: #327387; display: flex; flex-direction: column; align-items: flex-start; min-width: 0; padding: 16px; border: 1px solid var(--approved-line); border-top: 3px solid var(--edition-accent); border-radius: 14px; background: linear-gradient(180deg, #f1f6fa, white 55%); }
.edition-option-personal { --edition-accent: #155b93; }
.edition-option-team { --edition-accent: #147568; }
.edition-option h3 { margin: 0 0 4px; font-weight: 700; }
.edition-option-price { font-size: 1.65em; font-variant-numeric: tabular-nums; color: var(--edition-accent); }
.edition-option p { margin: 6px 0 0; color: var(--approved-muted); }
.edition-option ul { margin: 10px 0 16px; padding-inline-start: 20px; line-height: 1.6; flex: 1; }
.edition-option button { width: 100%; }
.funds-options { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.funds-options button[aria-pressed="true"] { background: #edf5fb; border-color: var(--approved-blue); }
.account-withdrawal { margin-top: 18px; }
.account-records { list-style: none; margin: 0; padding: 0; }
</style>
