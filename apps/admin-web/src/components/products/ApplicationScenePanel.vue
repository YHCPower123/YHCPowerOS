<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,watch} from 'vue';
import {productApi,type SceneEntry,type SceneFullReference,type SceneAdminRow,type SceneEditorConfiguration,type SceneEditorDraft,type SceneDeletePreview} from '../../api/products';
import {sceneMethodsApi,type MethodState,type MethodConfiguration,type PvGenerationParameters,type PublishedMethods} from '../../api/sceneMethods';
import SceneProductEditor from './SceneProductEditor.vue';
import SceneSimulationPreview from './SceneSimulationPreview.vue';
import StorageBudgetPreview from './StorageBudgetPreview.vue';
import WindTierPreview from './WindTierPreview.vue';
import {suiteModelLabels} from '../../api/coupledParameterSuites';
import type {ScenePvPreviewInputs} from '../../api/scenePreview';
const modelNames:Record<string,string>=suiteModelLabels;

const props=defineProps<{previewLimits?:ScenePvPreviewInputs['limits']|null;configurationOnly?:boolean;tierPage?:'PV'|'STORAGE'|'WIND'|null}>();
const view=ref<'CONFIGURATION'|'PREVIEW'>('CONFIGURATION');
const businessMonth=computed(()=>{const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;});

const country=ref<'CN'|'VN'>('CN');
const tierClass=ref('工商业'),tierRows=ref<SceneAdminRow[]>([]),tierId=ref('');
const tierConfiguration=ref<SceneEditorConfiguration|null>(null),tierMethods=ref<PublishedMethods|null>(null);
const tierMethodState=ref<MethodState|null>(null),tierMaintenanceEfficiency=ref('');
const tierMaintenanceBusy=ref(false),tierMaintenanceDirty=ref(false),tierMaintenanceError=ref(''),tierMaintenanceNotice=ref('');
// This narrow editor changes pvTier only; hidden draft changes cannot be published as a side effect.
function nonTierConfiguration(configuration:MethodConfiguration){
 const {pvTier:_,...rest}=configuration;
 const stable=(value:unknown):unknown=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'
  ?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,stable(item)])):value;
 return JSON.stringify(stable(rest));
}
const tierMaintenanceConflict=computed(()=>!!tierMethodState.value?.draft&&nonTierConfiguration(tierMethodState.value.draft)!==nonTierConfiguration(tierMethodState.value.current?.configuration??{methods:[]}));
const tierMaintenanceValid=computed(()=>{try{tierRatioFromPercent(tierMaintenanceEfficiency.value);return true;}catch{return false;}});
const canSaveTier=computed(()=>props.tierPage==='PV'&&!!tierConfiguration.value&&!!tierMethodState.value&&!tierLoading.value&&!tierMaintenanceBusy.value&&!tierMaintenanceConflict.value&&tierMaintenanceDirty.value&&tierMaintenanceValid.value);
const canPublishTier=computed(()=>props.tierPage==='PV'&&!!tierConfiguration.value&&!!tierMethodState.value?.draft?.pvTier&&!tierLoading.value&&!tierMaintenanceBusy.value&&!tierMaintenanceConflict.value&&!tierMaintenanceDirty.value);
function clearTierMaintenance(){tierMethodState.value=null;tierMaintenanceEfficiency.value='';tierMaintenanceBusy.value=false;tierMaintenanceDirty.value=false;tierMaintenanceError.value='';tierMaintenanceNotice.value='';}
function showTierMaintenance(value:MethodState){
 tierMethodState.value=value;const current=value.current,previous=tierMethods.value;
 // A draft response may deserialize the unchanged current again; keep its preview identity.
 if(current?.countryCode!==previous?.countryCode||current?.sceneId!==previous?.sceneId||current?.configurationVersion!==previous?.configurationVersion)tierMethods.value=current;
 const tier=(value.draft??current?.configuration)?.pvTier;tierMaintenanceEfficiency.value=tier?tierPercentFromRatio(tier.totalEfficiencyRatio):'';tierMaintenanceDirty.value=false;
}
function editTierMaintenance(){tierMaintenanceDirty.value=true;tierMaintenanceError.value='';tierMaintenanceNotice.value='';}
async function saveTierMaintenance(){
 if(!canSaveTier.value||!tierMethodState.value||!tierConfiguration.value)return;
 const ticket=tierSelectionEpoch,selectedCountry=country.value,sceneId=tierConfiguration.value.baseSceneId;
 const configuration=clone(tierMethodState.value.draft??tierMethodState.value.current?.configuration??{methods:[]});
 configuration.pvTier={totalEfficiencyRatio:tierRatioFromPercent(tierMaintenanceEfficiency.value)};
 const revision=tierMethodState.value.revision||null;tierMaintenanceBusy.value=true;tierMaintenanceError.value='';tierMaintenanceNotice.value='';
 try{const value=await sceneMethodsApi(selectedCountry).save(sceneId,configuration,revision);if(ticket!==tierSelectionEpoch)return;showTierMaintenance(value);tierMaintenanceNotice.value='草稿已保存。';}
 catch(error){if(ticket===tierSelectionEpoch)tierMaintenanceError.value=error instanceof Error?error.message:'暂时无法保存，请重试。';}
 finally{if(ticket===tierSelectionEpoch)tierMaintenanceBusy.value=false;}
}
async function publishTierMaintenance(){
 if(!canPublishTier.value||!tierMethodState.value||!tierConfiguration.value)return;
 const ticket=tierSelectionEpoch,selectedCountry=country.value,sceneId=tierConfiguration.value.baseSceneId,revision=tierMethodState.value.revision;
 tierMaintenanceBusy.value=true;tierMaintenanceError.value='';tierMaintenanceNotice.value='';
 try{const value=await sceneMethodsApi(selectedCountry).publish(sceneId,revision);if(ticket!==tierSelectionEpoch)return;showTierMaintenance(value);tierMaintenanceNotice.value='计算参数已发布。';}
 catch(error){if(ticket===tierSelectionEpoch)tierMaintenanceError.value=error instanceof Error?error.message:'暂时无法发布，请重试。';}
 finally{if(ticket===tierSelectionEpoch)tierMaintenanceBusy.value=false;}
}
const tierLoading=ref(false),tierError=ref('');let tierEpoch=0,tierSelectionEpoch=0,tierCountry='';
const tierRoles=computed(()=>Object.fromEntries(Object.entries(tierConfiguration.value?.roles??{}).map(([role,refs])=>[role,refs.map(ref=>ref.productId)])));
const tierEntry=computed<SceneEntry|null>(()=>tierConfiguration.value?{reference:tierConfiguration.value.reference,draft:null,current:null}:null);
async function readTierConfigurations(){
 const ticket=++tierEpoch;++tierSelectionEpoch;tierId.value='';
 // Scene/class/method reads do not destroy the current preview's LOAD owner.
 // Country is an effective LOAD input and starts a new preview scope.
 if(tierCountry!==country.value||props.tierPage!=='PV')tierConfiguration.value=null;
 tierCountry=country.value;tierMethods.value=null;tierRows.value=[];tierLoading.value=false;tierError.value='';clearTierMaintenance();
 if(props.tierPage!=='PV')return;tierLoading.value=true;const api=productApi(country.value),primaryClass=tierClass.value;
 try{const rows:SceneAdminRow[]=[];let total:number|null=null;
  while(true){const page=await api.sceneConfigurations({modelCode:'PV',primaryClass,ownership:'PLATFORM',status:'PUBLISHED',limit:50,offset:rows.length});if(ticket!==tierEpoch)return;
   if(!Array.isArray(page.items)||!Number.isSafeInteger(page.total)||page.total<0||page.total>1000||total!==null&&page.total!==total||page.items.some(row=>row.ownership!=='PLATFORM'||row.status!=='PUBLISHED'||row.reference.modelCode!=='PV'||row.reference.primaryClass!==primaryClass)||!page.items.length&&rows.length<page.total)throw Error('SCENE_CONFIGURATION_INVALID');
   total=page.total;rows.push(...page.items);if(rows.length>=total)break;}
  if(ticket===tierEpoch)tierRows.value=rows;
 }catch{if(ticket===tierEpoch)tierError.value='暂时无法读取光伏场景，请重试。';}
 finally{if(ticket===tierEpoch)tierLoading.value=false;}
}
async function chooseTierConfiguration(){
 const ticket=++tierSelectionEpoch,id=tierId.value,row=tierRows.value.find(item=>item.configurationId===id),selectedCountry=country.value;
 tierMethods.value=null;tierError.value='';clearTierMaintenance();if(!row)return;tierLoading.value=true;
 try{const value=await productApi(selectedCountry).sceneConfiguration(id),current=value.current;
  if(ticket!==tierSelectionEpoch)return;
  if(!current||current.status!=='PUBLISHED'||current.configurationId!==id||current.ownership!=='PLATFORM'||current.ownerUserId!==null||current.baseSceneId!==row.baseSceneId||current.reference.modelCode!=='PV'||!current.roles||Object.values(current.roles).flat().some(ref=>ref.ownership!=='PLATFORM'||ref.ownerUserId!==null))throw Error('SCENE_CONFIGURATION_CHANGED');
  const method=await sceneMethodsApi(selectedCountry).read(current.baseSceneId);if(ticket!==tierSelectionEpoch)return;
  tierConfiguration.value=current;showTierMaintenance(method);
 }catch{if(ticket===tierSelectionEpoch)tierError.value='暂时无法读取所选场景的产品或计算参数，请重试。';}
 finally{if(ticket===tierSelectionEpoch)tierLoading.value=false;}
}
watch(()=>[props.tierPage,country.value,tierClass.value] as const,readTierConfigurations,{immediate:true});
onUnmounted(()=>{++tierEpoch;++tierSelectionEpoch;});
// Independent configuration selection is not a new taxonomy or a methods draft.
const configBase=ref(''),configSearch=ref(''),configStatus=ref(''),configOffset=ref(0);
const configOwnership=ref(''),configUserSearch=ref('');
const configReferences=ref<SceneFullReference[]>([]),configRows=ref<SceneAdminRow[]>([]);
const configTotal=ref(0),configLoading=ref(false),configError=ref(''),sourceError=ref('');
let configEpoch=0,sourceEpoch=0;
const configSourceOptions=computed(()=>configReferences.value.filter(r=>(!primary.value||r.primaryClass===primary.value)&&(!model.value||r.modelCode===model.value)));
const configSource=computed(()=>configSourceOptions.value.find(r=>r.sceneId===configBase.value)??null);
// Stable display order only; saved role arrays and their candidate priorities stay untouched.
function displayRoles<T>(roles:Record<string,T>){return Object.fromEntries(Object.entries(roles).sort(([a],[b])=>a<b?-1:a>b?1:0));}
function configurationSummary(row:SceneAdminRow){
 const summary=row.productSummary;if(summary===undefined)return '-';
 const refs=Object.values(displayRoles(row.roles)).flat().slice(0,3);
 if(!Array.isArray(summary)||summary.length!==refs.length||summary.some((item,index)=>{
  const reference=refs[index]!;return !item||item.productId!==reference.productId||item.ownership!==reference.ownership||item.ownerUserId!==reference.ownerUserId||
   (item.ownership==='PERSONAL'&&item.ownerUserId!==row.ownerUserId)||!['AVAILABLE','STOPPED','NOT_FOUND'].includes(item.availability)||
   (item.availability==='AVAILABLE'&&(typeof item.name!=='string'||typeof item.model!=='string'));
 }))return '暂时无法读取产品';
 return summary.map(item=>item.availability==='AVAILABLE'?`${item.name} ${item.model}`.trim():'当前产品不可用').join('；')||'-';
}
async function readConfigSources(){
 const ticket=++sourceEpoch,api=productApi(country.value);configReferences.value=[];sourceError.value='';
 try {
  const rows:SceneFullReference[]=[];let offset=0,total:number|undefined,revision:number|undefined;
  do {
   const page=await api.sceneReferences({limit:200,offset,...(revision===undefined?{}:{throughRevision:revision})});
   if(ticket!==sourceEpoch)return;
   if(!Array.isArray(page.items)||!Number.isSafeInteger(page.total)||page.total<0||page.total>1000||!Number.isSafeInteger(page.revision)||page.revision<0||page.items.length>200||
    (total!==undefined&&total!==page.total)||(revision!==undefined&&revision!==page.revision)||page.items.some(r=>!r||!r.sceneId||!r.name||!r.roles||typeof r.conditions!=='string')||new Set([...rows,...page.items].map(r=>r.sceneId)).size!==rows.length+page.items.length)throw Error('场景暂时无法读取，请重试。');
   total=page.total;revision=page.revision;rows.push(...page.items);offset=rows.length;
   if(offset>total||(!page.items.length&&offset<total))throw Error('场景暂时无法读取，请重试。');
  }while(offset<total);
  configReferences.value=rows;
 }catch(error){if(ticket===sourceEpoch)sourceError.value=error instanceof Error&&!(error instanceof TypeError)?error.message:'场景暂时无法读取，请重试。';}
}
async function readConfigurations(){
 const ticket=++configEpoch;configLoading.value=true;configRows.value=[];configTotal.value=0;configError.value='';
 const query={limit:50,offset:configOffset.value,...(model.value?{modelCode:model.value}:{}),...(primary.value?{primaryClass:primary.value}:{}),...(configBase.value?{baseSceneId:configBase.value}:{}),...(configSearch.value?{search:configSearch.value}:{}),...(configStatus.value?{status:configStatus.value}:{}),...(configOwnership.value?{ownership:configOwnership.value}:{}),...(configUserSearch.value?{userSearch:configUserSearch.value}:{})};
 try {const api=productApi(country.value);while(true){const result=await api.sceneConfigurations(query);if(ticket!==configEpoch)return;
  if(!Array.isArray(result.items)||!Number.isSafeInteger(result.total)||result.total<0||result.items.length>50||result.items.some(row=>!row||!row.configurationId||!['PLATFORM','PERSONAL'].includes(row.ownership)||row.reference?.sceneId!==row.baseSceneId||!row.roles||!Number.isSafeInteger(row.revision)||row.revision<1||(row.ownership==='PLATFORM'?(row.ownerUserId!==null||row.account!==null||!['DRAFT','PUBLISHED','STOPPED'].includes(row.status??'')):(!row.ownerUserId||row.status!==null||row.account?.userId!==row.ownerUserId))||
   (query.modelCode&&row.reference.modelCode!==query.modelCode)||(query.primaryClass&&row.reference.primaryClass!==query.primaryClass)||(query.baseSceneId&&row.baseSceneId!==query.baseSceneId)))throw Error('暂时无法读取场景配置，请重试。');
  if(query.offset>0&&query.offset>=result.total){query.offset=Math.max(0,Math.floor((result.total-1)/50)*50);configOffset.value=query.offset;continue;}
  configRows.value=result.items;configTotal.value=result.total;break;
 }}catch(error){if(ticket===configEpoch)configError.value=error instanceof Error&&!(error instanceof TypeError)?error.message:'暂时无法读取场景配置，请检查连接后重试。';}
 finally{if(ticket===configEpoch)configLoading.value=false;}
}
function queryConfigurations(){configOffset.value=0;void readConfigurations();}
function pageConfigurations(delta:number){configOffset.value+=delta*50;void readConfigurations();}
const configBusy=ref(false),configNotice=ref(''),configMore=ref('');
const configEditor=ref<{entry:SceneEntry;configuration:SceneEditorConfiguration|null}|null>(null);
const configDialog=ref<'DETAIL'|'DELETE'|null>(null),configDetail=ref<SceneEditorConfiguration|null>(null);
const configProof=ref<SceneDeletePreview|null>(null),configDeleteStep=ref(1),configDialogElement=ref<HTMLElement|null>(null);
let actionEpoch=0,configPrior:HTMLElement|null=null;
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
function configScopeReset(){actionEpoch++;configBusy.value=false;configMore.value='';configEditor.value=null;configDialog.value=null;configDetail.value=null;configProof.value=null;configNotice.value='';}
function closeConfigDialog(){if(configBusy.value)return;configDialog.value=null;configDetail.value=null;configProof.value=null;configMore.value='';configNotice.value='';void nextTick(()=>configPrior?.isConnected&&configPrior.focus());}
function configDialogKeys(event:KeyboardEvent){
 if(event.key==='Escape'){event.preventDefault();closeConfigDialog();return;}
 if(event.key!=='Tab')return;const nodes=configDialogElement.value?.querySelectorAll<HTMLElement>('button:not(:disabled)');if(!nodes?.length)return;
 const first=nodes[0]!,last=nodes[nodes.length-1]!;if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
}
function moreConfiguration(row:SceneAdminRow,event:Event){configPrior=event.currentTarget as HTMLElement;configMore.value=configMore.value===row.configurationId?'':row.configurationId;}
function closeConfigurationMore(){configMore.value='';configPrior?.focus();}
function createConfiguration(){if(!configSource.value||configBusy.value)return;configNotice.value='';configEditor.value={entry:{reference:clone(configSource.value),draft:null,current:null},configuration:null};}
async function readConfiguration(row:SceneAdminRow,api:ReturnType<typeof productApi>):Promise<SceneEditorConfiguration>{
 if(row.ownership==='PERSONAL'){
  const value=await api.privateSceneConfiguration(row.ownerUserId!,row.configurationId);
  if(value.deleted||!value.draft||value.configurationId!==row.configurationId||value.ownerUserId!==row.ownerUserId||!Number.isSafeInteger(value.revision)||value.revision<1)throw Error('场景已发生变化，请重新查询。');
  return {configurationId:value.configurationId,ownership:'PERSONAL',ownerUserId:value.ownerUserId,revision:value.revision,...value.draft};
 }
 const value=await api.sceneConfiguration(row.configurationId),draft=value.draft;
 if(!draft||draft.configurationId!==row.configurationId||draft.ownership!=='PLATFORM'||draft.ownerUserId!==null||!Number.isSafeInteger(draft.revision)||draft.revision<1)throw Error('场景已发生变化，请重新查询。');
 return draft;
}
async function openConfiguration(row:SceneAdminRow,mode:'EDIT'|'DETAIL'){
 if(configBusy.value)return;const ticket=++actionEpoch;configBusy.value=true;configNotice.value='';configMore.value='';
 try{const detail=await readConfiguration(row,productApi(country.value));if(ticket!==actionEpoch)return;
  if(mode==='EDIT')configEditor.value={entry:{reference:detail.reference,draft:null,current:null},configuration:detail};
  else{configDetail.value=detail;configDialog.value='DETAIL';await nextTick();configDialogElement.value?.querySelector<HTMLElement>('button')?.focus();}
 }catch(error){if(ticket===actionEpoch)configNotice.value=error instanceof Error?error.message:'暂时无法读取场景，请重试。';}
 finally{if(ticket===actionEpoch){configBusy.value=false;await nextTick();configDialogElement.value?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();}}
}
async function saveConfiguration(draft:SceneEditorDraft){
 if(configBusy.value||!configEditor.value)return;const ticket=++actionEpoch,saved=configEditor.value.configuration,api=productApi(country.value);configBusy.value=true;configNotice.value='';
 try{if(saved?.ownership==='PERSONAL')await api.savePrivateSceneConfiguration(saved.ownerUserId!,saved.configurationId,saved.revision,draft);
  else await api.saveSceneConfiguration({baseSceneId:draft.baseSceneId,roles:draft.roles},saved);
  if(ticket!==actionEpoch)return;configEditor.value=null;configMore.value='';configNotice.value=saved?.ownership==='PERSONAL'?'个人场景已保存。':'平台场景草稿已保存。';await readConfigurations();
 }catch(error){if(ticket===actionEpoch)configNotice.value=error instanceof Error?error.message:'暂时无法保存，请重试。';}
 finally{if(ticket===actionEpoch)configBusy.value=false;}
}
async function transitionConfiguration(row:SceneAdminRow,action:'PUBLISH'|'STOP'){
 if(configBusy.value||row.ownership!=='PLATFORM')return;const ticket=++actionEpoch,api=productApi(country.value);configBusy.value=true;configNotice.value='';configMore.value='';
 try{if(action==='PUBLISH')await api.publishSceneConfiguration(row.configurationId,row.revision);
  else{const detail=await api.sceneConfiguration(row.configurationId);if(ticket!==actionEpoch)return;if(!detail.current||detail.current.status!=='PUBLISHED')throw Error('场景已发生变化，请重新查询。');await api.stopSceneConfiguration(row.configurationId,detail.current.revision);}
  if(ticket!==actionEpoch)return;configNotice.value=action==='PUBLISH'?'场景已发布。':'场景已停用。';await readConfigurations();
 }catch(error){if(ticket===actionEpoch)configNotice.value=error instanceof Error?error.message:'暂时无法完成，请重试。';}
 finally{if(ticket===actionEpoch)configBusy.value=false;}
}
async function previewConfigurationDelete(row:SceneAdminRow){
 if(configBusy.value)return;const ticket=++actionEpoch,api=productApi(country.value);configBusy.value=true;configNotice.value='';configMore.value='';
 try{const proof=row.ownership==='PERSONAL'?await api.previewPrivateSceneConfiguration(row.ownerUserId!,row.configurationId):await api.previewSceneConfiguration(row.configurationId);
  if(ticket!==actionEpoch)return;if(proof.configurationId!==row.configurationId||proof.ownerUserId!==(row.ownerUserId??undefined)||!Number.isSafeInteger(proof.revision)||proof.revision<1||!/^[0-9a-f]{64}$/.test(proof.previewDigest))throw Error('场景已发生变化，请重新查询。');
  configDetail.value=clone(row);configProof.value=proof;configDeleteStep.value=1;configDialog.value='DELETE';await nextTick();configDialogElement.value?.querySelector<HTMLElement>('button')?.focus();
 }catch(error){if(ticket===actionEpoch)configNotice.value=error instanceof Error?error.message:'暂时无法准备删除，请重试。';}
 finally{if(ticket===actionEpoch){configBusy.value=false;await nextTick();configDialogElement.value?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();}}
}
async function deleteConfiguration(){
 if(configBusy.value||!configProof.value||configDeleteStep.value!==2)return;const proof=clone(configProof.value),ticket=++actionEpoch,api=productApi(country.value);configBusy.value=true;configNotice.value='';
 try{if(proof.ownerUserId)await api.removePrivateSceneConfiguration(proof.ownerUserId,proof.configurationId,proof.previewDigest);else await api.removeSceneConfiguration(proof.configurationId,proof.previewDigest);
  if(ticket!==actionEpoch)return;configDialog.value=null;configDetail.value=null;configProof.value=null;configNotice.value='场景已删除。';await readConfigurations();await nextTick();configPrior?.isConnected&&configPrior.focus();
 }catch(error){if(ticket===actionEpoch){configNotice.value=error instanceof Error?error.message:'暂时无法删除，请重试。';configProof.value=null;}}
 finally{if(ticket===actionEpoch)configBusy.value=false;}
}
const primary=ref('');const model=ref('');const entries=ref<SceneEntry[]>([]);
const selectedId=ref('');const listState=ref<'loading'|'ready'|'error'>('loading');
const methods=ref<MethodState|null>(null);const methodLoading=ref(false);const methodError=ref('');
const enabled=ref(false);const utilization=ref('');const projection=ref('');const dirty=ref(false);
const generationEnabled=ref(false);
const tierEnabled=ref(false),tierEfficiency=ref('');
function tierRatioFromPercent(raw:string):string{
 if(!/^\d{1,30}(?:\.\d{1,10})?$/.test(raw))throw Error('PV_TIER_EFFICIENCY_INVALID');
 const [whole,fraction='']=raw.split('.'),scale=10n**BigInt(fraction.length),n=BigInt(whole!+fraction);
 if(n<=0n||n>100n*scale)throw Error('PV_TIER_EFFICIENCY_INVALID');
 const denominator=100n*scale,tail=(n%denominator).toString().padStart(fraction.length+2,'0').replace(/0+$/,'');
 return (n/denominator).toString()+(tail?'.'+tail:'');
}
function tierPercentFromRatio(raw:string):string{
 const [whole,fraction='']=raw.split('.'),scale=10n**BigInt(fraction.length),n=BigInt(whole!+fraction)*100n;
 const tail=(n%scale).toString().padStart(fraction.length,'0').replace(/0+$/,'');
 return (n/scale).toString()+(tail?'.'+tail:'');
}
const pvTierParameterError=computed(()=>{
 if(!tierEnabled.value)return '';
 try{tierRatioFromPercent(tierEfficiency.value);return '';}
 catch{return '请填写大于0、不超过100%的光伏档位测算总效率。';}
});
const generationFields=[['systemEfficiencyRatio','综合效率'],['firstYearLidRatio','首年光致衰减比例'],['dcAcRatio','容配比'],['balancedTiltDeg','均衡安装倾角'],['roofTiltDeg','屋顶安装倾角']] as const;
function emptyGeneration():PvGenerationParameters{return {systemEfficiencyRatio:'',firstYearLidRatio:'',dcAcRatio:'',balancedTiltDeg:'',roofTiltDeg:''};}
const generation=ref<PvGenerationParameters>(emptyGeneration());
const busy=ref(false);const editing=ref(false);const message=ref('');
let listEpoch=0,methodEpoch=0;
const visible=computed(()=>entries.value.filter(e=>(!primary.value||e.reference.primaryClass===primary.value)&&
  (!model.value||e.reference.modelCode===model.value)));
const selected=computed(()=>entries.value.find(e=>e.reference.sceneId===selectedId.value)??null);
const isPv=computed(()=>selected.value?.reference.modelCode==='PV');
const decimal=/^\d{1,30}(?:\.\d{1,12})?$/;
const utilizationError=computed(()=>enabled.value&&(!decimal.test(utilization.value)||Number(utilization.value)<=0||Number(utilization.value)>1)
  ?'请填写大于0、不超过1的面积利用系数。':'');
const projectionError=computed(()=>enabled.value&&(!decimal.test(projection.value)||Number(projection.value)<=0)
  ?'请填写大于0的投影系数。':'');
const generationError=computed(()=>{
 if(!generationEnabled.value)return '';
 const p=generation.value;
 if(generationFields.some(([field])=>!decimal.test(p[field])))return '请填写完整的光伏计算参数。';
 if(Number(p.systemEfficiencyRatio)<=0||Number(p.systemEfficiencyRatio)>1||Number(p.firstYearLidRatio)>1
  ||Number(p.dcAcRatio)<=0||Number(p.balancedTiltDeg)>180||Number(p.roofTiltDeg)>180)return '请检查光伏计算参数范围。';
 return '';
});
const canSave=computed(()=>isPv.value&&methods.value&&!methodLoading.value&&!methodError.value&&
  !utilizationError.value&&!projectionError.value&&!generationError.value&&!pvTierParameterError.value&&!busy.value);

function showConfiguration(value:MethodState){
  const pv=(value.draft??value.current?.configuration)?.methods.find(m=>m.methodId==='PV_AREA');
  enabled.value=!!pv;utilization.value=pv?.parameters.areaUtilizationRatio??'';
  projection.value=pv?.parameters.projectionFactor??'';dirty.value=false;
  const configured=(value.draft??value.current?.configuration)?.pvGeneration;
  generationEnabled.value=!!configured;generation.value=configured?{...configured}:emptyGeneration();
  const tier=(value.draft??value.current?.configuration)?.pvTier;
  tierEnabled.value=!!tier;tierEfficiency.value=tier?tierPercentFromRatio(tier.totalEfficiencyRatio):'';
}
function enableTier(){
 if(tierEnabled.value&&!tierEfficiency.value&&methods.value?.pvTierDefaults)
  tierEfficiency.value=tierPercentFromRatio(methods.value.pvTierDefaults.totalEfficiencyRatio);
 dirty.value=true;
}
function enableGeneration(){
 if(generationEnabled.value&&generationFields.every(([field])=>!generation.value[field])&&methods.value?.pvGenerationDefaults)
  generation.value={...methods.value.pvGenerationDefaults};
 dirty.value=true;
}
async function choose(id:string){
  const ticket=++methodEpoch;selectedId.value=id;methods.value=null;methodError.value='';message.value='';
  enabled.value=false;utilization.value='';projection.value='';dirty.value=false;editing.value=false;
  generationEnabled.value=false;generation.value=emptyGeneration();
  tierEnabled.value=false;tierEfficiency.value='';
  view.value='CONFIGURATION';
  methodLoading.value=false;if(props.configurationOnly||!id)return;methodLoading.value=true;
  const chosenCountry=country.value;
  try{const value=await sceneMethodsApi(chosenCountry).read(id);
    if(ticket===methodEpoch){methods.value=value;showConfiguration(value);}}
  catch(error){if(ticket===methodEpoch)methodError.value=error instanceof Error?error.message:'暂时无法读取场景参数，请重试。';}
  finally{if(ticket===methodEpoch)methodLoading.value=false;}
}
async function refresh(){
  const ticket=++listEpoch;listState.value='loading';entries.value=[];await choose('');
  if(props.configurationOnly){listState.value='ready';return;}
  const chosenCountry=country.value;
  try{const value=await productApi(chosenCountry).scenes();if(ticket!==listEpoch)return;
    entries.value=value;listState.value='ready';await choose(visible.value[0]?.reference.sceneId??'');}
  catch{if(ticket===listEpoch)listState.value='error';}
}
async function saveMethod(){
  if(props.configurationOnly||!canSave.value||!methods.value)return;
  const configuration:MethodConfiguration={methods:enabled.value?[{methodId:'PV_AREA',parameters:{
    areaUtilizationRatio:utilization.value,projectionFactor:projection.value}}]:[]};
  if(generationEnabled.value)configuration.pvGeneration={...generation.value};
  if(tierEnabled.value)configuration.pvTier={totalEfficiencyRatio:tierRatioFromPercent(tierEfficiency.value)};
  busy.value=true;message.value='';
  try{const value=await sceneMethodsApi(country.value).save(selectedId.value,configuration,methods.value.revision||null);
    methods.value=value;showConfiguration(value);message.value='草稿已保存。';}
  catch(error){methodError.value=error instanceof Error?error.message:'暂时无法保存，请重试。';}
  finally{busy.value=false;}
}
async function publishMethod(){
  if(props.configurationOnly||!methods.value?.draft||dirty.value||busy.value)return;
  busy.value=true;message.value='';
  try{const value=await sceneMethodsApi(country.value).publish(selectedId.value,methods.value.revision);
    methods.value=value;showConfiguration(value);message.value='计算参数已发布。';}
  catch(error){methodError.value=error instanceof Error?error.message:'暂时无法发布，请重试。';}
  finally{busy.value=false;}
}
watch(()=>[props.configurationOnly,country.value] as const,refresh);watch([primary,model],()=>{if(!props.configurationOnly)void choose(visible.value[0]?.reference.sceneId??'');});
watch(country,()=>{configScopeReset();configBase.value='';configOffset.value=0;configStatus.value='';configSearch.value='';configOwnership.value='';configUserSearch.value='';void readConfigSources();void readConfigurations();});
watch([primary,model],()=>{configScopeReset();configBase.value='';queryConfigurations();});watch(configBase,()=>{configScopeReset();queryConfigurations();});
watch(configOwnership,()=>{if(configOwnership.value==='PERSONAL')configStatus.value='';});
onMounted(()=>{void readConfigSources();void readConfigurations();});onUnmounted(()=>{configEpoch++;sourceEpoch++;actionEpoch++;});
onMounted(refresh);onUnmounted(()=>{listEpoch++;methodEpoch++;});
</script>

<template>
  <section data-application-scene-panel aria-label="应用场景与容量档位" class="scene-panel">
    <section v-if="tierPage==='PV'" data-pv-tier-page>
     <h2 id="application-scene-title">光伏档位</h2>
     <div v-if="!tierEntry" class="filters">
      <label>国家/地区<select v-model="country" data-preview-country><option value="CN">中国</option><option value="VN">越南</option></select></label>
      <label>应用分类<select v-model="tierClass" data-pv-class :disabled="tierLoading"><option>户用</option><option>工商业</option><option>集中式</option></select></label>
      <label>应用场景<select v-model="tierId" data-pv-configuration-choice :disabled="tierLoading" @change="chooseTierConfiguration"><option value="">请选择应用场景</option><option v-for="row in tierRows" :key="row.configurationId" :value="row.configurationId">{{row.reference.name}}</option></select></label>
     </div>
     <p v-if="tierLoading" role="status">正在读取光伏配置…</p>
     <p v-if="tierError" role="alert">{{tierError}}<button type="button" @click="tierId?chooseTierConfiguration():readTierConfigurations()">重试</button></p>
     <section v-if="tierEntry&&tierMethodState" data-tier-maintenance aria-label="光伏档位参数">
      <h3>{{tierEntry.reference.name}} · 光伏档位参数</h3>
      <p v-if="tierMaintenanceConflict" role="alert" data-tier-maintenance-conflict>草稿里还有其他改动，请先处理那份草稿。</p>
      <form data-tier-maintenance-form @submit.prevent="saveTierMaintenance">
       <label>光伏档位测算总效率（%）<input v-model="tierMaintenanceEfficiency" data-tier-maintenance-efficiency inputmode="decimal" :disabled="tierMaintenanceBusy||tierMaintenanceConflict" :aria-invalid="tierMaintenanceDirty&&!tierMaintenanceValid" aria-describedby="tier-maintenance-validation" @input="editTierMaintenance" /></label>
       <p v-if="tierMaintenanceDirty&&!tierMaintenanceValid" id="tier-maintenance-validation" role="alert">请填写大于0、不超过100%的总效率。</p>
       <div class="actions"><button type="submit" data-tier-maintenance-save :disabled="!canSaveTier">保存参数草稿</button><button type="button" data-tier-maintenance-publish :disabled="!canPublishTier" @click="publishTierMaintenance">发布计算参数</button></div>
      </form>
      <p v-if="tierMaintenanceBusy" role="status">正在保存或发布…</p>
      <p v-if="tierMaintenanceError" role="alert">{{tierMaintenanceError}}<button type="button" :disabled="tierMaintenanceBusy" @click="chooseTierConfiguration">重新读取</button></p>
      <p v-if="tierMaintenanceNotice" role="status" aria-live="polite">{{tierMaintenanceNotice}}</p>
     </section>
     <fieldset v-if="tierEntry" data-tier-preview-lock class="tier-preview-lock" :disabled="tierMaintenanceBusy||tierLoading">
     <SceneSimulationPreview :country="country" :entry="tierEntry" :methods="tierMethods" :matched-roles="tierRoles" :business-month="businessMonth" :limits="props.previewLimits??null" @country-change="country=$event">
      <template #scene>
       <label>应用分类<select v-model="tierClass" data-pv-class :disabled="tierLoading"><option>户用</option><option>工商业</option><option>集中式</option></select></label>
       <label>应用场景<select v-model="tierId" data-pv-configuration-choice :disabled="tierLoading" @change="chooseTierConfiguration"><option value="">请选择应用场景</option><option v-for="row in tierRows" :key="row.configurationId" :value="row.configurationId">{{row.reference.name}}</option></select></label>
      </template>
     </SceneSimulationPreview>
     </fieldset>
    </section>
    <section v-else-if="tierPage==='STORAGE'" data-storage-tier-page>
     <h2 id="application-scene-title">储能档位</h2>
     <StorageBudgetPreview :country="country" :business-month="businessMonth" @country-change="country=$event" />
    </section>
    <section v-else-if="tierPage==='WIND'" data-wind-tier-page><h2 id="application-scene-title">风电档位</h2><WindTierPreview :country="country" :business-month="businessMonth" @country-change="country=$event" /></section>
    <template v-else>
    
    <div class="filters"><label>国家/地区<select v-model="country" data-scene-country :disabled="busy||configBusy"><option value="CN">中国</option><option value="VN">越南</option></select></label>
      <label>应用分类<select v-model="primary" data-config-class :disabled="busy||configBusy"><option value="">全部分类</option><option>户用</option><option>工商业</option><option>集中式</option></select></label>
      <label>模型<select v-model="model" data-config-model :disabled="busy||configBusy"><option value="">全部模型</option><option value="PV">光伏</option><option value="WIND">风电</option><option value="STORAGE">储能</option><option value="CHARGING">充电</option><option value="DIESEL">柴油发电</option></select></label>
      <label>应用场景<select v-model="configBase" data-config-base :disabled="busy||configBusy||!!sourceError"><option value="">全部场景</option><option v-for="source in configSourceOptions" :key="source.sceneId" :value="source.sceneId">{{source.name}}</option></select></label></div>
    <p v-if="sourceError" role="alert">{{sourceError}}<button type="button" @click="readConfigSources">重试</button></p>
    <p v-if="configSource" data-config-source>{{configSource.conditions}}</p>
    <section aria-label="场景配置" class="config-library">
      <form data-config-query class="filters" @submit.prevent="queryConfigurations"><label>归属<select v-model="configOwnership" data-config-ownership :disabled="configBusy"><option value="">全部来源</option><option value="PLATFORM">平台</option><option value="PERSONAL">个人</option><option value="TEAM">团队</option></select></label><label>账号名称<input v-model="configUserSearch" data-config-user-search maxlength="500" :disabled="configBusy" /></label><label>状态<select v-model="configStatus" :disabled="configLoading||configBusy||configOwnership==='PERSONAL'"><option value="">全部状态</option><option value="DRAFT">草稿</option><option value="PUBLISHED">已发布</option><option value="STOPPED">已停用</option></select></label><label>场景名称<input v-model="configSearch" maxlength="500" :disabled="configBusy" /></label><button type="submit" :disabled="configLoading||configBusy">查询场景</button></form>
      <div class="actions"><button type="button" data-config-create :disabled="configBusy||!configSource||!!sourceError" @click="createConfiguration">新建平台场景</button></div>
      <p v-if="configNotice&&!configDialog&&!configEditor" role="status" aria-live="polite">{{configNotice}}</p>
      <p v-if="configLoading" role="status">正在读取场景配置…</p>
      <p v-else-if="configError" role="alert" data-config-error>{{configError}}<button type="button" @click="readConfigurations">重试</button></p>
      <p v-else-if="!configRows.length" data-config-empty>暂无场景配置。</p>
      <div v-else class="config-table"><table><thead><tr><th>场景</th><th>配置产品</th><th>归属</th><th>账号</th><th>状态</th><th>操作</th></tr></thead><tbody><tr v-for="row in configRows" :key="row.configurationId+':'+row.ownerUserId"><td>{{modelNames[row.reference.modelCode]??''}} · {{row.reference.primaryClass}} · {{row.reference.name}}</td><td class="config-product-summary" data-config-product-summary>{{configurationSummary(row)}}</td><td>{{row.ownership==='PLATFORM'?'平台':'个人'}}</td><td>{{row.account?row.account.displayName+' · '+row.account.loginName:'-'}}</td><td>{{row.ownership==='PERSONAL'?'已保存':row.status==='DRAFT'?'草稿':row.status==='PUBLISHED'?'已发布':'已停用'}}</td><td><button type="button" :data-config-more="row.configurationId" :disabled="configBusy" :aria-expanded="configMore===row.configurationId" @click="moreConfiguration(row,$event)">更多</button><nav v-if="configMore===row.configurationId" aria-label="配置操作" class="actions" @keydown.esc.prevent="closeConfigurationMore"><button type="button" data-config-details @click="openConfiguration(row,'DETAIL')">查看</button><button type="button" data-config-edit @click="openConfiguration(row,'EDIT')">编辑</button><button v-if="row.ownership==='PLATFORM'&&row.status!=='PUBLISHED'" type="button" data-config-publish @click="transitionConfiguration(row,'PUBLISH')">发布</button><button v-if="row.ownership==='PLATFORM'&&row.status==='PUBLISHED'" type="button" data-config-stop @click="transitionConfiguration(row,'STOP')" class="danger">停用</button><button type="button" data-config-delete @click="previewConfigurationDelete(row)" class="danger">删除</button></nav></td></tr></tbody></table></div>
      <nav v-if="configTotal>50" class="actions" aria-label="场景配置分页"><button :disabled="configLoading||configOffset===0" @click="pageConfigurations(-1)">上一页</button><span>{{Math.floor(configOffset/50)+1}} / {{Math.ceil(configTotal/50)}}</span><button :disabled="configLoading||configOffset+50>=configTotal" @click="pageConfigurations(1)">下一页</button></nav>
    </section>
    <template v-if="!configurationOnly">
    <p v-if="listState==='loading'" role="status">正在读取应用场景…</p>
    <div v-else-if="listState==='error'" role="alert">暂时无法读取应用场景。<button data-scene-retry @click="refresh">重试</button></div>
    <p v-else-if="!visible.length">暂无应用场景。</p>
    <div v-else class="scene-layout"><nav aria-label="应用场景" class="scene-list"><button v-for="entry in visible" :key="entry.reference.sceneId"
      :data-scene-id="entry.reference.sceneId" :aria-pressed="selectedId===entry.reference.sceneId" :disabled="busy"
      @click="choose(entry.reference.sceneId)">{{entry.reference.name}}</button></nav>
      <section v-if="selected" class="scene-details"><h3>{{selected.reference.name}}</h3>
        <nav v-if="isPv" class="actions" aria-label="场景操作"><button type="button" data-scene-view="CONFIGURATION" :aria-pressed="view==='CONFIGURATION'" :disabled="busy" @click="view='CONFIGURATION'">参数设置</button>
          <button type="button" data-scene-view="PREVIEW" :aria-pressed="view==='PREVIEW'" :disabled="busy||methodLoading" @click="view='PREVIEW'">模拟预览</button></nav>
        <SceneSimulationPreview v-if="view==='PREVIEW'&&isPv" :country="country" :entry="selected" :methods="methods?.current??null" :business-month="businessMonth" :limits="props.previewLimits??null" />
        <template v-else>
        <h3>计算方法</h3><p v-if="methodLoading" role="status">正在读取计算参数…</p>
        <div v-else-if="methodError" role="alert">{{methodError}}<button :disabled="busy" @click="choose(selectedId)">重新读取</button></div>
        <template v-else-if="methods"><form v-if="isPv" @submit.prevent="saveMethod">
          <label class="enabled"><input v-model="enabled" type="checkbox" data-scene-method-enabled :disabled="busy" @change="dirty=true" />光伏面积计算</label>
          <fieldset v-if="enabled" :disabled="busy"><label>面积利用系数<input v-model="utilization" inputmode="decimal" data-area-utilization :aria-invalid="!!utilizationError" aria-describedby="utilization-error" @input="dirty=true" />
            <span id="utilization-error" class="field-error">{{utilizationError}}</span></label>
            <label>投影系数<input v-model="projection" inputmode="decimal" data-projection-factor :aria-invalid="!!projectionError" aria-describedby="projection-error" @input="dirty=true" />
              <span id="projection-error" class="field-error">{{projectionError}}</span></label></fieldset>
          <label class="enabled"><input v-model="generationEnabled" type="checkbox" data-pv-generation-enabled
            :disabled="busy||(!generationEnabled&&!methods.pvGenerationDefaults)" @change="enableGeneration" />光伏发电计算</label>
          <fieldset v-if="generationEnabled" :disabled="busy"><label v-for="[field,label] in generationFields" :key="field">{{label}}
            <input v-model="generation[field]" inputmode="decimal" :data-pv-generation="field" :aria-invalid="!!generationError" @input="dirty=true" />
          </label><span v-if="generationError" class="field-error" role="alert">{{generationError}}</span></fieldset>
          <label class="enabled"><input v-model="tierEnabled" type="checkbox" data-pv-tier-enabled
            :disabled="busy||(!tierEnabled&&!methods.pvTierDefaults)" @change="enableTier" />光伏档位测算</label>
          <fieldset v-if="tierEnabled" :disabled="busy"><label>光伏档位测算总效率（%）
            <input v-model="tierEfficiency" inputmode="decimal" data-pv-tier-efficiency :aria-invalid="!!pvTierParameterError" aria-describedby="pv-tier-error" @input="dirty=true" />
          </label><span v-if="pvTierParameterError" id="pv-tier-error" class="field-error" role="alert">{{pvTierParameterError}}</span></fieldset>
          <div class="actions"><button type="submit" data-method-save :disabled="!canSave">保存参数草稿</button>
            <button type="button" data-method-publish :disabled="busy||!methods.draft||dirty" @click="publishMethod">发布计算参数</button></div>
        </form><p v-else>当前场景暂无可设置的计算参数。</p></template>
        </template>
        <p role="status" aria-live="polite">{{message}}</p>
      </section></div>
    </template>
    <SceneProductEditor v-if="configEditor" :entry="configEditor.entry" :configuration="configEditor.configuration" :sources="configReferences" configuration-mode :country="country" :busy="configBusy" :error="configNotice" @save-configuration="saveConfiguration" @close="configEditor=null;configNotice=''" />
    <div v-if="configDialog&&configDetail" class="config-overlay"><section ref="configDialogElement" role="dialog" aria-modal="true" :aria-label="configDialog==='DELETE'?'删除场景配置':'场景配置详情'" class="config-dialog" @keydown="configDialogKeys">
      <h3>{{configDetail.reference.name}}</h3><p>{{modelNames[configDetail.reference.modelCode]??''}} · {{configDetail.reference.primaryClass}}</p>
      <template v-if="configDialog==='DETAIL'"><p>{{configDetail.reference.conditions}}</p><section v-for="(refs,role) in displayRoles(configDetail.roles)" :key="role"><h4>{{role}}</h4><ol><li v-for="reference in refs" :key="reference.ownership+':'+reference.ownerUserId+':'+reference.productId">{{reference.ownership==='PERSONAL'?'个人产品':'平台产品'}}</li></ol><p v-if="!refs.length">没有设置自动匹配的产品。</p></section></template>
      <template v-else><p>{{configDeleteStep===1?'确定删除这个场景配置？':'请再次确认删除，删除后不能撤销。'}}</p><p>项目已保存的选择不受影响。</p><p v-if="configDetail.ownership==='PERSONAL'">用户在其他电脑上没有同步的修改会提示冲突。</p></template>
      <p v-if="configNotice" role="alert">{{configNotice}}</p><footer class="actions"><button type="button" data-config-dialog-close :disabled="configBusy" @click="closeConfigDialog">{{configDialog==='DETAIL'?'关闭':'取消'}}</button><button v-if="configDialog==='DELETE'&&configDeleteStep===1" type="button" data-config-delete-next :disabled="configBusy||!configProof" @click="configDeleteStep=2">继续删除</button><button v-if="configDialog==='DELETE'&&configDeleteStep===2" type="button" data-config-delete-confirm :disabled="configBusy||!configProof" @click="deleteConfiguration">确认删除</button></footer>
    </section></div>
    </template>
  </section>
</template>

<style scoped>
.config-product-summary{max-width:28rem;overflow-wrap:anywhere}.config-table td:last-child{white-space:nowrap}
.scene-panel{padding:1rem;margin-top:1rem;background:var(--yhc-surface);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);color:var(--yhc-text)}
.tier-preview-lock{display:block;padding:0;min-width:0}
.config-table{overflow:auto;margin-top:1rem}.config-table table{width:100%;border-collapse:collapse}.config-table th,.config-table td{padding:.7rem;text-align:left;border-bottom:1px solid var(--yhc-line)}.config-overlay{position:fixed;inset:0;z-index:60;background:var(--yhc-overlay,rgba(7,28,49,.65));display:grid;place-items:center;padding:1rem}.config-dialog{width:min(44rem,100%);max-height:85vh;overflow:auto;padding:1.5rem;background:var(--yhc-surface);border-radius:var(--yhc-radius-card)}.config-dialog footer{justify-content:flex-end}
h2{margin:0 0 1rem;font-size:1.25rem}h3{font-size:1.05rem}.filters,.actions{display:flex;flex-wrap:wrap;gap:.75rem}.actions{margin:1rem 0}
label{display:grid;gap:.4rem}.enabled{display:flex;align-items:center;gap:.6rem}.filters{align-items:end;margin-bottom:.75rem}.filters label,fieldset label{flex:1;min-width:10rem}.filters :is(input,select){box-sizing:border-box;width:100%;min-width:0}
button,input,select{font:inherit;min-height:var(--yhc-control-height);padding:.5rem .8rem;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);color:var(--yhc-text);background:var(--yhc-surface)}
input[type=checkbox]{min-height:0;width:1.1em;height:1.1em}button{cursor:pointer;color:var(--yhc-blue-action)}button:disabled{opacity:.55;cursor:default}
button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
.scene-layout{display:grid;grid-template-columns:minmax(12rem,1fr) minmax(0,2fr);gap:1rem;margin-top:1rem}.scene-list{display:flex;flex-direction:column;gap:.5rem;max-height:30rem;overflow:auto;padding:.25rem}
.scene-list button{text-align:left;flex-shrink:0}.scene-list button[aria-pressed=true]{color:var(--yhc-surface);background:var(--yhc-blue-action)}
.scene-details{padding:.25rem 1rem;border-left:1px solid var(--yhc-line)}fieldset{display:flex;flex-wrap:wrap;gap:1rem;padding:1rem 0;border:0;margin:0}.field-error,[role=alert]{color:var(--yhc-danger)}.field-error{min-height:1.5em;font-size:.85em}
@media(max-width:48rem){.scene-layout{grid-template-columns:1fr}.scene-list{max-height:15rem}.scene-details{border-left:0;border-top:1px solid var(--yhc-line);padding:0}}
</style>
