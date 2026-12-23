<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import type {ProductPort} from '../../application/productWorkflow';
import {validateScene,type ProductRole,type SceneProductRecord} from '../../application/sceneProductMatching';
import {productCategories,type ProductCategory,type ProductRecord} from '../../application/productCatalog';
import type {SceneMethodsPort,PublishedSceneMethods} from '../../infrastructure/sceneMethodsBridge';
import {pvForwardRecommendation,pvReverseRecommendation,windRecommendation,storageRecommendation} from '../../application/sceneSizingWorkflow';
import {StorageThresholdWorkflow,type StorageThresholdContext,type StorageThresholdReference,type StorageThresholdValue} from '../../application/sceneSizingWorkflow';
import type {StorageThresholdSettingsPort} from '../../infrastructure/storageThresholdSettingsBridge';
import SceneSimulationPreview from './SceneSimulationPreview.vue';
import StorageBudgetPreview from './StorageBudgetPreview.vue';
import WindTierPreview from './WindTierPreview.vue';
import type {WindParametersPort} from '../../infrastructure/windParametersBridge';
import type {CatalogQueryWorkflow} from '../../application/catalogQueryWorkflow';
import type {CatalogContentScope} from '../../application/catalogTypes';
import type {SpotPricePort} from '../../application/spotPriceLibrary';
import type {PvAdvancedInputs} from '../../application/workingDraft';
import type {WeatherResourcePort,WeatherResourceReference} from '../../application/weatherResourceWorkflow';
import {readScenePvProducts,readScenePvCables,type ScenePvLimits,type SceneTransformer} from '../../application/scenePreviewWorkflow';
import type {LoadConfigurationPort} from '../../application/loadConfigurations';
import type {ScenePreviewPort} from '../../infrastructure/scenePreviewBridge';
import type {SimulationPreviewDefaultsPort} from '../../application/simulationPreviewDefaults';
import type {SceneWorkflow} from '../../application/sceneWorkflow';
import {sceneDraft,type SceneConfiguration,type SceneDraft,type SceneProductReference,type SceneQuery,type SceneReference,type SceneConflict} from '../../application/sceneLibrary';

const props=defineProps<{productPort:ProductPort|null;methodsPort:SceneMethodsPort|null;catalogRevision?:number;
 budgetCatalogWorkflow?:CatalogQueryWorkflow|null;budgetCatalogScope?:CatalogContentScope|null;budgetSpotPort?:SpotPricePort|null;
 budgetThresholdPortFactory?:((context:StorageThresholdContext)=>StorageThresholdSettingsPort)|null;
 pvDefaultPort?:SimulationPreviewDefaultsPort|null;storageDefaultPort?:SimulationPreviewDefaultsPort|null;
 windDefaultPort?:SimulationPreviewDefaultsPort|null;windParametersPort?:WindParametersPort|null;
 configurationOnly?:boolean;
 sceneWorkflow?:SceneWorkflow|null;
 sceneOwnerUserId?:string|null;
 sceneAccountConnected?:boolean;
 professionalPort?:ScenePreviewPort|null;
 pvLimits?:ScenePvLimits|null;previewTransformer?:SceneTransformer|null;
 thresholdContext?:StorageThresholdContext|null;thresholdSettingsPort?:StorageThresholdSettingsPort|null;
 thresholdReferenceLoader?:null|(()=>Promise<StorageThresholdReference|null>);thresholdSaved?:StorageThresholdValue|null;
 canSaveThresholdProject?:boolean;thresholdProjectBusy?:boolean;thresholdProjectKey?:string|null;
 previewCountryCode?:string;previewBusinessMonth?:string;previewContextKey?:string;weatherPort?:WeatherResourcePort|null;loadPort?:LoadConfigurationPort|null;
 pvSaved?:PvAdvancedInputs|null;pvSavedWeather?:WeatherResourceReference|null;pvCables?:ProductRecord[];
 pvSaveBusy?:boolean;pvSaveMessage?:string}>();
const emit=defineEmits<{back:[];'preview-country-change':[country:string];'select-threshold':[value:StorageThresholdValue];
 'select-pv-advanced':[value:{contextKey:string;advanced:PvAdvancedInputs;weatherReference:WeatherResourceReference|null}]} >();
const view=ref<'CONFIGURATION'|'PREVIEW'>('CONFIGURATION');
const toolPage=defineModel<'PV'|'STORAGE'|'WIND'|'SCENES'>('activeTier',{default:'SCENES'});
const tierPages=[['PV','光伏档位'],['STORAGE','储能档位'],['WIND','风电档位'],['SCENES','应用场景']] as const;
const tierClass=ref<NonNullable<SceneQuery['primaryClass']>>('工商业'),tierSource=ref<SceneQuery['source']>('PLATFORM');
const tierRows=shallowRef<SceneConfiguration[]>([]),tierId=ref(''),tierConfiguration=shallowRef<SceneConfiguration|null>(null);
const tierProducts=shallowRef<ProductRecord[]>([]),tierMethods=shallowRef<PublishedSceneMethods|null>(null);
const tierPanelKey=ref(''),tierInverterKey=ref(''),tierBusy=ref(false),tierError=ref('');let tierEpoch=0,tierSelectionEpoch=0;
const tierPanels=computed(()=>tierProducts.value.filter(row=>row.draft.category==='PV_MODULE'));
const tierInverters=computed(()=>tierProducts.value.filter(row=>row.draft.category==='PV_INVERTER'));
const tierCables=computed(()=>tierProducts.value.filter(row=>row.draft.category==='MATERIAL'&&row.draft.subcategory==='CABLE'));
const tierPanel=computed(()=>tierPanels.value.find(row=>libraryProductKey(row)===tierPanelKey.value)??null);
const tierInverter=computed(()=>tierInverters.value.find(row=>libraryProductKey(row)===tierInverterKey.value)??null);
function clearTierSelection(){++tierSelectionEpoch;tierId.value='';tierConfiguration.value=null;tierProducts.value=[];tierMethods.value=null;tierPanelKey.value='';tierInverterKey.value='';}
async function readTierScenes(){
 const ticket=++tierEpoch;clearTierSelection();tierRows.value=[];tierError.value='';tierBusy.value=false;
 const workflow=props.sceneWorkflow;if(toolPage.value!=='PV'||!workflow)return;tierBusy.value=true;
 const query={source:tierSource.value,modelCode:'PV' as const,primaryClass:tierClass.value,limit:50};
 try{const rows:SceneConfiguration[]=[];let total:number|null=null;
  while(true){const page=await workflow.list({...query,offset:rows.length});if(ticket!==tierEpoch)return;
   if(page.total>1000||total!==null&&page.total!==total||!page.items.length&&rows.length<page.total)throw Error('SCENE_RECORD_INVALID');
   total=page.total;rows.push(...page.items);if(rows.length>=total)break;}
  if(ticket===tierEpoch)tierRows.value=rows;
 }catch{if(ticket===tierEpoch)tierError.value='暂时无法读取光伏场景，请重试。';}
 finally{if(ticket===tierEpoch)tierBusy.value=false;}
}
async function chooseTierScene(){
 const id=tierId.value,ticket=++tierSelectionEpoch,workflow=props.sceneWorkflow,port=props.productPort,methodPort=props.methodsPort;
  const previousPanel=tierPanelKey.value,previousInverter=tierInverterKey.value;
  tierConfiguration.value=null;tierProducts.value=[];tierMethods.value=null;tierError.value='';
 if(!id||!workflow||!port)return;tierBusy.value=true;
 const source=tierSource.value,country=props.previewCountryCode??'CN';
 try{const selected=await workflow.read(source,id);if(ticket!==tierSelectionEpoch)return;
  const draft=sceneDraft(selected);
  if(draft.reference.modelCode!=='PV'||draft.reference.primaryClass!==tierClass.value)throw Error('SCENE_RECORD_INVALID');
  const references=[...new Map(Object.entries(draft.roles).filter(([role])=>role==='PV_MODULE'||role.startsWith('PV_INVERTER')||role==='MATERIAL').flatMap(([,refs])=>refs??[]).map(ref=>[libraryReferenceKey(ref),ref])).values()];
   const rows=new Map<string,ProductRecord>();let next=0;
  await Promise.all(Array.from({length:Math.min(4,references.length)},async()=>{while(next<references.length&&ticket===tierSelectionEpoch){
   const reference=references[next++]!,product=await port.read(reference.ownership,reference.productId);
   if(product.productId!==reference.productId||product.ownership!==reference.ownership||(product.ownerUserId??null)!==reference.ownerUserId||product.ownership==='PLATFORM'&&product.status!=='PUBLISHED')throw Error('PRODUCT_REFERENCE_MISMATCH');
    rows.set(libraryReferenceKey(reference),product);
  }}));
  const [published,cables]=await Promise.all([methodPort?methodPort.read(draft.baseSceneId):null,readScenePvCables(port,source)]);
  if(published&&(published.countryCode!==country||published.sceneId!==draft.baseSceneId))throw Error('SCENE_METHODS_RESPONSE_INVALID');
   if(ticket!==tierSelectionEpoch)return;tierConfiguration.value=selected;
   const ordered=references.map(reference=>rows.get(libraryReferenceKey(reference))!);
   tierProducts.value=[...new Map([...ordered,...cables].map(row=>[libraryProductKey(row),row])).values()];tierMethods.value=published;
   const panels=ordered.filter(row=>row.draft.category==='PV_MODULE'),inverters=ordered.filter(row=>row.draft.category==='PV_INVERTER');
   tierPanelKey.value=panels.some(row=>libraryProductKey(row)===previousPanel)?previousPanel:panels[0]?libraryProductKey(panels[0]):'';
   tierInverterKey.value=inverters.some(row=>libraryProductKey(row)===previousInverter)?previousInverter:inverters[0]?libraryProductKey(inverters[0]):'';
 }catch{if(ticket===tierSelectionEpoch)tierError.value='暂时无法读取所选场景的产品或计算参数，请重试。';}
 finally{if(ticket===tierSelectionEpoch)tierBusy.value=false;}
}
watch(()=>[toolPage.value,tierClass.value,tierSource.value,props.sceneWorkflow,props.productPort,props.methodsPort,props.sceneOwnerUserId,props.catalogRevision,props.previewCountryCode] as const,readTierScenes,{immediate:true});
onBeforeUnmount(()=>{++tierEpoch;++tierSelectionEpoch;});
const scenes=shallowRef<SceneProductRecord[]>([]),products=shallowRef<ProductRecord[]>([]);
const sceneId=ref(''),productId=ref(''),source=ref<'PLATFORM'|'PERSONAL'>('PLATFORM'),page=ref(0),total=ref(0);
const input=ref(''),pvMode=ref<'AREA'|'COUNT'>('AREA'),busy=ref(false),message=ref('');
const methods=shallowRef<PublishedSceneMethods|null>(null);
const libraryModel=ref<NonNullable<SceneQuery['modelCode']>>('PV'),libraryClass=ref<NonNullable<SceneQuery['primaryClass']>>('工商业');
const libraryBase=ref(''),librarySource=ref<SceneQuery['source']>('PLATFORM'),libraryPage=ref(0);
const libraryUnbound=ref(false),libraryConflicts=shallowRef<SceneConflict[]>([]),libraryConflictError=ref('');
const libraryConflict=shallowRef<SceneConflict|null>(null),libraryConflictChoice=ref<'LOCAL'|'SERVER'|null>(null),libraryConflictNames=ref<Record<string,string>>({});
let libraryConflictEpoch=0,libraryConflictReturnFocus:HTMLElement|null=null;
const librarySources=shallowRef<SceneReference[]>([]),librarySourceBusy=ref(false),librarySourceError=ref('');let librarySourceEpoch=0;
const libraryRows=shallowRef<SceneConfiguration[]>([]),libraryTotal=ref(0),libraryBusy=ref(false),libraryError=ref('');
const libraryDetail=shallowRef<SceneConfiguration|null>(null),libraryDetailBusy=ref(false),libraryDetailError=ref('');
const libraryDetailNames=ref<Record<string,string>>({});
const libraryActionBusy=ref(false),libraryActionError=ref(''),libraryNotice=ref(''),libraryDelete=shallowRef<SceneConfiguration|null>(null);
let libraryActionEpoch=0;
function startLibraryAction(){libraryActionBusy.value=true;return ++libraryActionEpoch;}
function finishLibraryAction(epoch:number){if(epoch===libraryActionEpoch)libraryActionBusy.value=false;}
let libraryDeleteReturnFocus:HTMLElement|null=null;
const libraryEditRow=shallowRef<Extract<SceneConfiguration,{ownership:'PERSONAL'}>|null>(null),libraryEditDraft=shallowRef<SceneDraft|null>(null);
const libraryCreating=ref(false),libraryEditModel=ref<NonNullable<SceneQuery['modelCode']>>('PV'),libraryEditClass=ref<NonNullable<SceneQuery['primaryClass']>>('工商业'),libraryEditBase=ref('');
const libraryEditSources=shallowRef<SceneReference[]>([]),libraryEditSourceBusy=ref(false),libraryEditSourceError=ref('');let libraryEditSourceEpoch=0;
const libraryEditError=ref(''),libraryRole=ref<ProductRole|null>(null),libraryProductSource=ref<'PLATFORM'|'PERSONAL'>('PLATFORM');
const libraryCandidates=shallowRef<ProductRecord[]>([]),libraryCandidateBusy=ref(false),libraryCandidateError=ref(''),libraryCandidatePage=ref(0),libraryCandidateTotal=ref(0);
const libraryReferenceNames=ref<Record<string,string>>({});let libraryEditEpoch=0,libraryCandidateEpoch=0,libraryEditReturnFocus:HTMLElement|null=null;
const libraryRoleLabels:Record<string,string>=Object.fromEntries([...productCategories,['PV_INVERTER_1500_800','1500/800平台逆变器'],['PV_INVERTER_1600_1000','1600/1000平台逆变器']]);
function libraryReferenceKey(row:SceneProductReference){return JSON.stringify([row.ownership,row.ownerUserId,row.productId]);}
function libraryProductKey(row:ProductRecord){return libraryReferenceKey({productId:row.productId,ownership:row.ownership,ownerUserId:row.ownership==='PLATFORM'?null:row.ownerUserId??null});}
const librarySummaryNames=ref<Record<string,string>>({});
// Display keys consistently across PG and Native; never change role-internal priority or stored roles.
function displayRoles<T>(roles:Record<string,T>){return Object.fromEntries(Object.entries(roles).sort(([a],[b])=>a<b?-1:a>b?1:0));}
function summaryReferences(row:SceneConfiguration){return Object.values(displayRoles(sceneDraft(row).roles)).flatMap(refs=>refs??[]).slice(0,3);}
function librarySummary(row:SceneConfiguration){return summaryReferences(row).map(reference=>librarySummaryNames.value[libraryReferenceKey(reference)]??'正在读取产品…').join('；')||'-';}
async function readSummaryReferences(rows:SceneProductReference[],port:ProductPort|null,current:()=>boolean,receive:(key:string,label:string)=>void){
 const references=[...new Map(rows.map(row=>[libraryReferenceKey(row),row])).values()];if(!references.length||!current())return;
 const labels=new Map<string,string>();
 try{if(!port?.readSummaries)throw Error('PRODUCT_SUMMARY_UNAVAILABLE');const summaries=await port.readSummaries(references);
  const requested=new Set(references.map(libraryReferenceKey));
  for(const summary of summaries){const key=libraryReferenceKey(summary.reference);if(!requested.has(key)||labels.has(key))throw Error('PRODUCT_REFERENCE_MISMATCH');
   labels.set(key,summary.error?(/PRODUCT_NOT_FOUND|PRODUCT_STOPPED/.test(summary.error)?'当前产品不可用':'暂时无法读取产品'):
    typeof summary.name==='string'&&typeof summary.model==='string'?`${summary.name} ${summary.model}`.trim():'暂时无法读取产品');}
 }catch{labels.clear();}
 if(current())for(const reference of references)receive(libraryReferenceKey(reference),labels.get(libraryReferenceKey(reference))??'暂时无法读取产品');
}
async function readLibraryNames(draft:SceneDraft,port:ProductPort|null,current:()=>boolean,receive:(key:string,label:string)=>void){
 return readNamedReferences(Object.values(displayRoles(draft.roles)).flatMap(rows=>rows??[]),port,current,receive);
}
async function readNamedReferences(rows:SceneProductReference[],port:ProductPort|null,current:()=>boolean,receive:(key:string,label:string)=>void){
 const references=[...new Map(rows.map(row=>[libraryReferenceKey(row),row])).values()];let nextReference=0;
 if(!port){for(const reference of references)if(current())receive(libraryReferenceKey(reference),'暂时无法读取产品');return;}
 await Promise.all(Array.from({length:Math.min(4,references.length)},async()=>{while(nextReference<references.length&&current()){const reference=references[nextReference++]!;
  try{const product=await port.read(reference.ownership,reference.productId);if(product.productId!==reference.productId||product.ownership!==reference.ownership||(product.ownerUserId??null)!==reference.ownerUserId)throw Error('PRODUCT_REFERENCE_MISMATCH');
   if(product.ownership==='PLATFORM'&&product.status!=='PUBLISHED')throw Error('PRODUCT_STOPPED');
   if(current())receive(libraryReferenceKey(reference),`${product.draft.name} ${product.draft.model}`.trim());
  }catch(error){if(current())receive(libraryReferenceKey(reference),/PRODUCT_NOT_FOUND|PRODUCT_STOPPED/.test(String(error))?'当前产品不可用':'暂时无法读取产品');}
 }}));
}
function closeLibraryEditor(){if(libraryActionBusy.value)return;++libraryEditEpoch;++libraryCandidateEpoch;++libraryEditSourceEpoch;libraryCreating.value=false;libraryEditRow.value=null;libraryEditDraft.value=null;libraryEditError.value='';libraryEditSourceError.value='';libraryEditReturnFocus?.focus();libraryEditReturnFocus=null;}
const libraryDetailDraft=computed(()=>libraryDetail.value?sceneDraft(libraryDetail.value):null);
const libraryModels=[['PV','光伏'],['WIND','风电'],['STORAGE','储能'],['CHARGING','充电桩'],['DIESEL','柴发']] as const;
const libraryBases=computed(()=>librarySources.value);
async function readAllLibrarySources(workflow:SceneWorkflow,model:NonNullable<SceneQuery['modelCode']>,primaryClass:NonNullable<SceneQuery['primaryClass']>,current:()=>boolean){
 const rows:SceneReference[]=[],seen=new Set<string>();let total:number|null=null;
 for(let offset=0;offset<1000;){
  const page=await workflow.references({modelCode:model,primaryClass,limit:200,offset});if(!current())return [];
  if(page.total>1000||total!==null&&page.total!==total||page.items.length===0&&offset<page.total)throw Error('SCENE_RECORD_INVALID');
  total=page.total;for(const row of page.items){if(seen.has(row.sceneId))throw Error('SCENE_RECORD_INVALID');seen.add(row.sceneId);rows.push(row);}
  offset+=page.items.length;if(offset>=total)return rows;
 }throw Error('SCENE_RECORD_INVALID');
}
async function loadLibrarySources(){
 const epoch=++librarySourceEpoch,workflow=props.sceneWorkflow;librarySources.value=[];librarySourceError.value='';librarySourceBusy.value=false;if(!workflow)return;
 librarySourceBusy.value=true;
 try{const rows=await readAllLibrarySources(workflow,libraryModel.value,libraryClass.value,()=>epoch===librarySourceEpoch);if(epoch===librarySourceEpoch)librarySources.value=rows;}
 catch{if(epoch===librarySourceEpoch)librarySourceError.value='无法读取应用场景，请重试。';}
 finally{if(epoch===librarySourceEpoch)librarySourceBusy.value=false;}
}
watch(()=>[props.sceneWorkflow,props.catalogRevision,libraryModel.value,libraryClass.value] as const,loadLibrarySources,{immediate:true});
watch(()=>[props.sceneWorkflow,props.catalogRevision,libraryCreating.value,libraryEditRow.value,libraryEditModel.value,libraryEditClass.value] as const,async()=>{
 const epoch=++libraryEditSourceEpoch,workflow=props.sceneWorkflow;libraryEditSources.value=[];libraryEditSourceError.value='';libraryEditSourceBusy.value=false;
 if(!workflow||(!libraryCreating.value&&!libraryEditRow.value))return;libraryEditSourceBusy.value=true;
 try{const rows=await readAllLibrarySources(workflow,libraryEditModel.value,libraryEditClass.value,()=>epoch===libraryEditSourceEpoch);if(epoch!==libraryEditSourceEpoch)return;
  const saved=libraryEditRow.value?.draft.reference;
  if(saved&&saved.modelCode===libraryEditModel.value&&saved.primaryClass===libraryEditClass.value&&!rows.some(row=>row.sceneId===saved.sceneId))rows.push(saved);
  libraryEditSources.value=rows;
 }catch{if(epoch===libraryEditSourceEpoch)libraryEditSourceError.value='无法读取应用场景，请重新打开后重试。';}
 finally{if(epoch===libraryEditSourceEpoch)libraryEditSourceBusy.value=false;}
},{immediate:true});
function changeLibraryEditDimensions(){libraryEditBase.value='';libraryEditDraft.value=null;libraryReferenceNames.value={};libraryRole.value=null;}
function selectLibraryEditSource(){
 const reference=libraryEditSources.value.find(row=>row.sceneId===libraryEditBase.value);
 if(!reference){libraryEditDraft.value=null;libraryRole.value=null;return;}
 const old=libraryEditRow.value?.draft;
 libraryEditDraft.value=old&&old.baseSceneId===reference.sceneId?sceneDraft(libraryEditRow.value!):{baseSceneId:reference.sceneId,reference:JSON.parse(JSON.stringify(reference)) as SceneReference,roles:{}};
 libraryReferenceNames.value={};libraryRole.value=Object.keys(reference.roles)[0] as ProductRole??null;libraryCandidatePage.value=0;libraryEditError.value='';
}
async function openNewLibraryScene(event:Event){
 if(!props.sceneWorkflow||libraryActionBusy.value)return;closeLibraryDetail();closeLibraryEditor();libraryEditReturnFocus=event.currentTarget as HTMLElement;
 libraryCreating.value=true;libraryEditModel.value=libraryModel.value;libraryEditClass.value=libraryClass.value;libraryEditBase.value='';libraryEditDraft.value=null;libraryEditError.value='';libraryProductSource.value='PLATFORM';libraryReferenceNames.value={};libraryRole.value=null;
 await nextTick();document.querySelector<HTMLElement>('[data-scene-library-editor-close]')?.focus();
}
let libraryEpoch=0,libraryDetailEpoch=0,libraryReturnFocus:HTMLElement|null=null;
function closeLibraryDetail(){++libraryDetailEpoch;libraryDetail.value=null;libraryDetailBusy.value=false;libraryDetailError.value='';libraryReturnFocus?.focus();libraryReturnFocus=null;}
watch([libraryModel,libraryClass],()=>{libraryBase.value='';libraryPage.value=0;});
watch([libraryBase,librarySource,libraryUnbound],()=>{libraryPage.value=0;});
function setLibrarySource(source:SceneQuery['source'],unbound=false){librarySource.value=source;libraryUnbound.value=unbound;}
function closeLibraryConflict(){if(libraryActionBusy.value)return;++libraryConflictEpoch;libraryConflict.value=null;libraryConflictChoice.value=null;libraryConflictError.value='';libraryConflictReturnFocus?.focus();libraryConflictReturnFocus=null;}
async function loadLibrary(){
 librarySummaryNames.value={};
 const epoch=++libraryEpoch,workflow=props.sceneWorkflow;++libraryActionEpoch;libraryActionBusy.value=false;closeLibraryDetail();closeLibraryEditor();closeLibraryConflict();libraryConflicts.value=[];libraryDelete.value=null;libraryActionError.value='';libraryNotice.value='';libraryRows.value=[];libraryTotal.value=0;libraryError.value='';libraryBusy.value=false;
 if(!workflow)return;
 const query:SceneQuery={source:librarySource.value,modelCode:libraryModel.value,primaryClass:libraryClass.value,...(libraryBase.value?{baseSceneId:libraryBase.value}:{}),limit:50,offset:libraryPage.value*50};
 libraryBusy.value=true;
 try{let result=await (libraryUnbound.value?workflow.unbound(query):workflow.list(query));if(epoch!==libraryEpoch)return;
  if((query.offset??0)>0&&(query.offset??0)>=result.total){libraryPage.value=Math.max(0,Math.ceil(result.total/50)-1);query.offset=libraryPage.value*50;
   result=await (libraryUnbound.value?workflow.unbound(query):workflow.list(query));if(epoch!==libraryEpoch)return;}
  libraryRows.value=result.items;libraryTotal.value=result.total;
  const port=props.productPort;void readSummaryReferences(result.items.flatMap(summaryReferences),port,()=>epoch===libraryEpoch&&props.productPort===port,(key,label)=>{librarySummaryNames.value={...librarySummaryNames.value,[key]:label};});}
 catch{if(epoch===libraryEpoch)libraryError.value='无法读取场景，请检查连接后重试。';}
 finally{if(epoch===libraryEpoch)libraryBusy.value=false;}
 if(epoch===libraryEpoch&&librarySource.value==='PERSONAL'&&!libraryUnbound.value&&props.sceneOwnerUserId){
  try{const page=await workflow.conflicts();if(epoch===libraryEpoch)libraryConflicts.value=page.items;}
  catch{if(epoch===libraryEpoch)libraryConflictError.value='暂时无法读取需要确认的场景，请重试。';}
 }
}
watch(()=>[props.sceneWorkflow,props.productPort,props.catalogRevision,props.sceneOwnerUserId,libraryModel.value,libraryClass.value,libraryBase.value,librarySource.value,libraryUnbound.value] as const,loadLibrary,{immediate:true});
function pageLibrary(delta:number){libraryPage.value+=delta;void loadLibrary();}
async function openLibraryDetail(row:SceneConfiguration,event:Event){
 const workflow=props.sceneWorkflow;if(!workflow||libraryBusy.value||libraryDetailBusy.value)return;
 const epoch=++libraryDetailEpoch,listingEpoch=libraryEpoch;libraryDetailBusy.value=true;libraryDetailError.value='';libraryDetailNames.value={};libraryReturnFocus=event.currentTarget as HTMLElement;
 try{const record=libraryUnbound.value?row:await workflow.read(row.ownership,row.configurationId);if(epoch!==libraryDetailEpoch||listingEpoch!==libraryEpoch)return;
  libraryDetail.value=record;libraryDetailBusy.value=false;await nextTick();document.querySelector<HTMLElement>('[data-scene-library-close]')?.focus();
  await readLibraryNames(sceneDraft(record),props.productPort,()=>epoch===libraryDetailEpoch&&listingEpoch===libraryEpoch,(key,label)=>{libraryDetailNames.value={...libraryDetailNames.value,[key]:label};});
 }catch{if(epoch===libraryDetailEpoch&&listingEpoch===libraryEpoch)libraryDetailError.value='无法读取场景详情，请重试。';}
 finally{if(epoch===libraryDetailEpoch)libraryDetailBusy.value=false;}
}
function libraryName(row:SceneConfiguration){const reference=sceneDraft(row).reference;return `${libraryModels.find(([code])=>code===reference.modelCode)?.[1]??reference.modelCode} · ${reference.primaryClass??''} · ${reference.name}`;}
async function copyLibraryScene(row:SceneConfiguration){
 const workflow=props.sceneWorkflow,epoch=libraryEpoch;if(!workflow||libraryActionBusy.value||libraryBusy.value)return;
 const actionEpoch=startLibraryAction();libraryActionError.value='';libraryNotice.value='';
 try{const current=await workflow.read(row.ownership,row.configurationId);if(epoch!==libraryEpoch)return;await workflow.copy(current);if(epoch===libraryEpoch)libraryNotice.value='已保存为我的场景。';}
 catch{if(epoch===libraryEpoch)libraryActionError.value='场景未保存，请重试；原配置保持不变。';}
 finally{finishLibraryAction(actionEpoch);}
}
async function reloadLibraryNotice(workflow:SceneWorkflow,notice:string){
 const next=libraryEpoch+1;await loadLibrary();if(props.sceneWorkflow===workflow&&libraryEpoch===next)libraryNotice.value=notice;
}
async function joinLibraryScene(row:SceneConfiguration){
 const workflow=props.sceneWorkflow,epoch=libraryEpoch;if(!workflow||!libraryUnbound.value||libraryActionBusy.value)return;
 const action=startLibraryAction();libraryActionError.value='';
 try{await workflow.join(row);if(epoch!==libraryEpoch)return;await reloadLibraryNotice(workflow,'已加入当前账号，这台电脑上的内容仍保留。点击同步可上传场景。');}
 catch(error){if(epoch===libraryEpoch)libraryActionError.value=String(error).includes('SCENE_REFERENCE_CONFLICT')?'尚未加入，请核对场景中的本机产品是否已加入当前账号。':'尚未加入，请重新核对后重试；这台电脑上的内容仍保留。';}
 finally{finishLibraryAction(action);}
}
async function syncLibraryScenes(){
 const workflow=props.sceneWorkflow,epoch=libraryEpoch;if(!workflow||!props.sceneAccountConnected||libraryActionBusy.value)return;
 const action=startLibraryAction();libraryActionError.value='';libraryNotice.value='';
 try{const result=await workflow.sync();if(epoch!==libraryEpoch)return;await reloadLibraryNotice(workflow,result.pending||result.conflicts?`已同步 ${result.uploaded} 个场景，待同步 ${result.pending} 个，需确认 ${result.conflicts} 个。`:'场景同步完成。');}
 catch{if(epoch===libraryEpoch)libraryActionError.value='场景暂未同步，请核对账号后重试；本机内容仍保留。';}
 finally{finishLibraryAction(action);}
}
async function openLibraryConflict(row:SceneConflict,event:Event){
 if(libraryActionBusy.value)return;closeLibraryDetail();closeLibraryEditor();libraryConflictReturnFocus=event.currentTarget as HTMLElement;
 const epoch=++libraryConflictEpoch,listingEpoch=libraryEpoch;libraryConflict.value=row;libraryConflictChoice.value=null;libraryConflictError.value='';libraryConflictNames.value={};
 await nextTick();document.querySelector<HTMLElement>('[data-scene-library-cancel-conflict]')?.focus();
 const drafts=[row.local?.draft,row.server.draft].filter((draft):draft is SceneDraft=>!!draft);
 for(const draft of drafts)await readLibraryNames(draft,props.productPort,()=>epoch===libraryConflictEpoch&&listingEpoch===libraryEpoch,(key,label)=>{libraryConflictNames.value={...libraryConflictNames.value,[key]:label};});
}
async function confirmLibraryConflict(){
 const row=libraryConflict.value,choice=libraryConflictChoice.value,workflow=props.sceneWorkflow,epoch=libraryEpoch;
 if(!row||!choice||!workflow||libraryActionBusy.value)return;const action=startLibraryAction();libraryConflictError.value='';
 try{await workflow.resolve(row,choice);if(epoch!==libraryEpoch)return;await reloadLibraryNotice(workflow,choice==='LOCAL'?'已保留本机内容，点击同步可更新账号中的场景。':'已使用账号中的场景内容。');}
 catch{if(epoch===libraryEpoch)libraryConflictError.value='操作未完成，请重新核对；双方内容仍保留。';}
 finally{finishLibraryAction(action);}
}
async function requestLibraryDelete(row:SceneConfiguration,event:Event){
 if(row.ownership!=='PERSONAL'||libraryActionBusy.value)return;
 libraryDelete.value=row;libraryDeleteReturnFocus=event.currentTarget as HTMLElement;libraryActionError.value='';await nextTick();document.querySelector<HTMLElement>('[data-scene-library-cancel-delete]')?.focus();
}
function cancelLibraryDelete(){if(libraryActionBusy.value)return;libraryDelete.value=null;libraryActionError.value='';libraryDeleteReturnFocus?.focus();libraryDeleteReturnFocus=null;}
async function confirmLibraryDelete(){
 const row=libraryDelete.value,workflow=props.sceneWorkflow,epoch=libraryEpoch;if(!row||!workflow||libraryActionBusy.value)return;
 const actionEpoch=startLibraryAction();libraryActionError.value='';libraryNotice.value='';
 try{await workflow.delete(row);if(epoch!==libraryEpoch)return;libraryRows.value=libraryRows.value.filter(item=>item.configurationId!==row.configurationId);libraryTotal.value=Math.max(0,libraryTotal.value-1);libraryDelete.value=null;libraryNotice.value='场景已删除。';await nextTick();document.querySelector<HTMLElement>('[data-scene-library-personal]')?.focus();}
 catch{if(epoch===libraryEpoch)libraryActionError.value='场景未删除，请重新核对后重试；原配置仍保留。';}
 finally{finishLibraryAction(actionEpoch);}
}
function trapLibraryDialog(event:KeyboardEvent){const dialog=event.currentTarget as HTMLElement,elements=Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled),select:not(:disabled),input:not(:disabled),textarea:not(:disabled),a[href]'));if(!elements.length)return;event.preventDefault();const index=elements.indexOf(document.activeElement as HTMLElement);elements[(index+(event.shiftKey?-1:1)+elements.length)%elements.length]?.focus();}
async function openLibraryEditor(row:SceneConfiguration,event:Event){
 const workflow=props.sceneWorkflow;if(row.ownership!=='PERSONAL'||!workflow||libraryActionBusy.value)return;
 const epoch=++libraryEditEpoch,listingEpoch=libraryEpoch,actionEpoch=startLibraryAction();libraryActionError.value='';libraryEditReturnFocus=event.currentTarget as HTMLElement;
 try{const current=await workflow.read('PERSONAL',row.configurationId);if(epoch!==libraryEditEpoch||listingEpoch!==libraryEpoch)return;if(current.ownership!=='PERSONAL')throw Error('SCENE_READ_ONLY');
  libraryCreating.value=false;libraryEditRow.value=current;libraryEditDraft.value=sceneDraft(current);libraryEditModel.value=current.draft.reference.modelCode;libraryEditClass.value=current.draft.reference.primaryClass??libraryClass.value;libraryEditBase.value=current.draft.baseSceneId;libraryEditError.value='';libraryReferenceNames.value={};libraryRole.value=Object.keys(libraryEditDraft.value.reference.roles)[0] as ProductRole??null;libraryProductSource.value='PLATFORM';libraryCandidatePage.value=0;
  finishLibraryAction(actionEpoch);await nextTick();document.querySelector<HTMLElement>('[data-scene-library-editor-close]')?.focus();
  await readLibraryNames(libraryEditDraft.value,props.productPort,()=>epoch===libraryEditEpoch&&listingEpoch===libraryEpoch,(key,label)=>{libraryReferenceNames.value={...libraryReferenceNames.value,[key]:label};});
 }catch{if(epoch===libraryEditEpoch&&listingEpoch===libraryEpoch)libraryActionError.value='无法读取场景，请重试；原配置保持不变。';}
 finally{finishLibraryAction(actionEpoch);}
}
watch([libraryRole,libraryProductSource],()=>{libraryCandidatePage.value=0;});
watch(()=>[libraryCreating.value,libraryEditRow.value,libraryEditDraft.value?.baseSceneId,libraryRole.value,libraryProductSource.value,libraryCandidatePage.value,props.productPort] as const,async()=>{
 const epoch=++libraryCandidateEpoch,port=props.productPort,role=libraryRole.value,row=libraryEditRow.value,draft=libraryEditDraft.value;libraryCandidates.value=[];libraryCandidateTotal.value=0;libraryCandidateError.value='';libraryCandidateBusy.value=false;
 if((!row&&!libraryCreating.value)||!draft||!role)return;if(!port){libraryCandidateError.value='无法读取产品，请检查连接后重试。';return;}
 const category:ProductCategory=role.startsWith('PV_INVERTER')?'PV_INVERTER':role as ProductCategory,source=libraryProductSource.value;libraryCandidateBusy.value=true;
 try{const page=await port.list({source,category,limit:50,offset:libraryCandidatePage.value*50});if(epoch!==libraryCandidateEpoch)return;
  if(!Number.isSafeInteger(page.total)||page.total<0||page.items.some(product=>product.ownership!==source||product.draft.category!==category||(source==='PLATFORM'&&product.status!=='PUBLISHED')||(source==='PERSONAL'&&(product.ownerUserId??null)!==(row?.ownerUserId??props.sceneOwnerUserId??null))))throw Error('PRODUCT_REFERENCE_MISMATCH');
  libraryCandidates.value=page.items;libraryCandidateTotal.value=page.total;
 }catch{if(epoch===libraryCandidateEpoch)libraryCandidateError.value='无法读取产品，请检查连接后重试。';}
 finally{if(epoch===libraryCandidateEpoch)libraryCandidateBusy.value=false;}
},{immediate:true});
function changeLibraryReferences(role:ProductRole,rows:SceneProductReference[]){const draft=libraryEditDraft.value;if(!draft||libraryActionBusy.value)return;libraryEditDraft.value={...draft,roles:{...draft.roles,[role]:rows}};libraryEditError.value='';}
function addLibraryReference(product:ProductRecord){const role=libraryRole.value,draft=libraryEditDraft.value;if(!role||!draft)return;const rows=draft.roles[role]??[],reference:SceneProductReference={productId:product.productId,ownership:product.ownership,ownerUserId:product.ownership==='PLATFORM'?null:product.ownerUserId??null};if(rows.some(row=>libraryReferenceKey(row)===libraryReferenceKey(reference)))return;changeLibraryReferences(role,[...rows,reference]);libraryReferenceNames.value={...libraryReferenceNames.value,[libraryReferenceKey(reference)]:`${product.draft.name} ${product.draft.model}`.trim()};}
function moveLibraryReference(role:ProductRole,index:number,direction:number){const rows=[...(libraryEditDraft.value?.roles[role]??[])],target=index+direction;if(target<0||target>=rows.length)return;[rows[index],rows[target]]=[rows[target]!,rows[index]!];changeLibraryReferences(role,rows);}
async function saveLibraryEditor(){
 const row=libraryEditRow.value,draft=libraryEditDraft.value,workflow=props.sceneWorkflow,epoch=libraryEditEpoch,listingEpoch=libraryEpoch;if((!row&&!libraryCreating.value)||!draft||!workflow||libraryActionBusy.value)return;
 const actionEpoch=startLibraryAction();libraryEditError.value='';
 try{await workflow.save(row?.configurationId??null,row?.revision??null,draft);if(epoch!==libraryEditEpoch||listingEpoch!==libraryEpoch)return;
  const returnFocus=libraryEditReturnFocus;await reloadLibraryNotice(workflow,'场景已保存。');await nextTick();
  if(props.sceneWorkflow===workflow&&libraryEpoch===listingEpoch+1){if(returnFocus?.isConnected)returnFocus.focus();else document.querySelector<HTMLElement>('[data-scene-library-personal]')?.focus();}}
 catch{if(epoch===libraryEditEpoch)libraryEditError.value='场景未保存，请核对后重试；当前编辑保留。';}
 finally{finishLibraryAction(actionEpoch);}
}
type Suggestion={kind:'PV';value:ReturnType<typeof pvForwardRecommendation>['sizing']}|
 {kind:'WIND';value:ReturnType<typeof windRecommendation>['sizing']}|
 {kind:'STORAGE';value:ReturnType<typeof storageRecommendation>['sizing']};
const result=shallowRef<Suggestion|null>(null);
const scene=computed(()=>scenes.value.find(s=>s.sceneId===sceneId.value));
const model=computed(()=>scene.value?.association.modelCode);
watch(model,()=>{view.value='CONFIGURATION';result.value=null;});
const product=computed(()=>products.value.find(p=>p.productId===productId.value));
const pvInverters=shallowRef<ProductRecord[]>([]),pvReadCables=shallowRef<ProductRecord[]>([]),pvInverterId=ref('');
const pvEquipmentBusy=ref(false),pvEquipmentError=ref('');let pvEquipmentEpoch=0;
watch(()=>[props.configurationOnly,view.value,sceneId.value,source.value,props.productPort,props.catalogRevision,props.previewContextKey] as const,async()=>{
 const ticket=++pvEquipmentEpoch;pvInverters.value=[];pvReadCables.value=[];pvInverterId.value='';pvEquipmentBusy.value=false;pvEquipmentError.value='';
 if(props.configurationOnly||view.value!=='PREVIEW'||model.value!=='PV'||!scene.value||!props.productPort)return;
 const current=scene.value,port=props.productPort,selectedSource=source.value;pvEquipmentBusy.value=true;
 try{const rows=await readScenePvProducts(port,current,selectedSource);if(ticket!==pvEquipmentEpoch)return;
  pvInverters.value=rows.inverters;pvReadCables.value=rows.cables;
 }catch{if(ticket===pvEquipmentEpoch)pvEquipmentError.value='无法读取逆变器或线缆，请重新选择场景后重试。';}
 finally{if(ticket===pvEquipmentEpoch)pvEquipmentBusy.value=false;}
});
const thresholdValue=shallowRef<StorageThresholdValue|null>(null),thresholdPercent=ref(''),thresholdAmount=ref('');
const thresholdBusy=ref(false),thresholdSaving=ref(false),thresholdError=ref(''),thresholdNotice=ref('');
let thresholdWorkflow:StorageThresholdWorkflow|null=null,thresholdEpoch=0,thresholdRevision=0;
let thresholdBinding:StorageThresholdSettingsPort|null=null;
let thresholdBindingKey='';
function percentText(ratio:string){const sign=ratio.startsWith('-')?'-':'',parts=(sign?ratio.slice(1):ratio).split('.');
 const n=BigInt(parts[0]!+(parts[1]??'')),scale=(parts[1]??'').length;
 if(scale<=2)return sign+(n*10n**BigInt(2-scale)).toString();
 const digits=n.toString().padStart(scale-1,'0'),fraction=digits.slice(-(scale-2)).replace(/0+$/,'');
 return sign+digits.slice(0,-(scale-2))+(fraction?'.'+fraction:'');}
function reflectThreshold(){thresholdValue.value=thresholdWorkflow?.snapshot()??null;
 thresholdPercent.value=thresholdValue.value?percentText(thresholdValue.value.ratio):'';thresholdAmount.value=thresholdValue.value?.amount??'';}
watch(()=>[props.configurationOnly,props.thresholdContext,props.thresholdSettingsPort,props.thresholdReferenceLoader,props.thresholdSaved,props.thresholdProjectKey,props.catalogRevision,model.value] as const,async()=>{
 const epoch=++thresholdEpoch,port=props.thresholdSettingsPort??null,context=props.thresholdContext,loader=props.thresholdReferenceLoader;
 thresholdBusy.value=false;thresholdError.value='';thresholdNotice.value='';
 if(props.configurationOnly){thresholdWorkflow=null;thresholdBinding=null;reflectThreshold();return;}
 // A scene switch does not erase unsaved settings in the same actual binding.
 if(model.value!=='STORAGE')return;
 if(!context||!port||!loader){thresholdWorkflow=null;thresholdBinding=null;reflectThreshold();return;}
 const bindingKey=JSON.stringify([context,props.thresholdProjectKey??null,props.thresholdSaved??null]);
 const sameBinding=thresholdBinding===port&&thresholdWorkflow!==null&&thresholdBindingKey===bindingKey;
 if(!sameBinding){thresholdWorkflow=null;thresholdRevision=0;reflectThreshold();}
 thresholdBusy.value=true;
 try{const [defaults,reference,personal]=await Promise.all([port.defaults(),loader(),sameBinding?Promise.resolve(null):port.read()]);
  if(epoch!==thresholdEpoch)return;
  if(sameBinding)thresholdWorkflow!.observe(defaults,reference);
  else{thresholdRevision=personal?.revision??0;thresholdWorkflow=new StorageThresholdWorkflow(context,defaults,reference,props.thresholdSaved??personal?.value??null);thresholdBinding=port;thresholdBindingKey=bindingKey;}
  reflectThreshold();
 }catch{if(epoch===thresholdEpoch){thresholdError.value='无法读取价差设置，请检查网络和所选地区后重试。';}}
 finally{if(epoch===thresholdEpoch)thresholdBusy.value=false;}
},{immediate:true});
function changeThreshold(kind:'percent'|'amount',value:string){
 if(props.configurationOnly||!thresholdWorkflow||thresholdBusy.value||thresholdSaving.value)return;
 thresholdNotice.value='';if(kind==='percent')thresholdPercent.value=value;else thresholdAmount.value=value;
 try{if(kind==='percent')thresholdWorkflow.changePercent(value);else thresholdWorkflow.changeAmount(value);reflectThreshold();thresholdError.value='';}
 catch(error){thresholdError.value=String(error).includes('REFERENCE_REQUIRED')?'缺少当前条件的峰谷电价，请先核对地区和用电分类。':'请输入有效的比例或价差金额。';}
}
async function saveThreshold(){
 const port=props.thresholdSettingsPort,value=thresholdValue.value,epoch=thresholdEpoch;
 if(props.configurationOnly||!port||!value||value.amount===null||thresholdBusy.value||thresholdSaving.value||thresholdError.value)return;
 thresholdSaving.value=true;thresholdNotice.value='';
 try{const saved=await port.save(thresholdRevision,value);if(epoch!==thresholdEpoch)return;thresholdRevision=saved.revision;thresholdNotice.value='设置已保存。';}
 catch{if(epoch===thresholdEpoch)thresholdError.value='设置未保存，请重新打开核对后重试；当前输入保留。';}
 finally{thresholdSaving.value=false;}
}
function selectThreshold(){if(!props.configurationOnly&&props.canSaveThresholdProject&&!props.thresholdProjectBusy&&!thresholdBusy.value&&!thresholdSaving.value&&!thresholdError.value&&thresholdValue.value?.amount!==null&&thresholdValue.value)emit('select-threshold',thresholdWorkflow!.snapshot());}
const supported=computed(()=>['PV','WIND','STORAGE'].includes(model.value??''));
const label=computed(()=>model.value==='PV'?(pvMode.value==='AREA'?'可用面积（m²）':'组件数量（块）'):model.value==='WIND'?'目标功率（kW）':'目标容量（kWh）');
let rootEpoch=0,detailEpoch=0;
function clearDetail(){products.value=[];productId.value='';methods.value=null;input.value='';result.value=null;message.value='';total.value=0;}
watch(()=>[props.configurationOnly,props.productPort,props.methodsPort,props.catalogRevision] as const,async()=>{
 const epoch=++rootEpoch;++detailEpoch;clearDetail();sceneId.value='';scenes.value=[];busy.value=false;
 const port=props.productPort;
 if(props.configurationOnly)return;
 if(!port?.scenes){message.value='请先登录并保持联网，再查看应用场景。';return;}
 busy.value=true;
 try{const rows=await port.scenes();if(epoch!==rootEpoch)return;scenes.value=rows.map(validateScene);}
 catch{if(epoch===rootEpoch)message.value='无法读取应用场景，请检查网络和登录状态后重试。';}
 finally{if(epoch===rootEpoch)busy.value=false;}
},{immediate:true});
watch(()=>[props.configurationOnly,sceneId.value,source.value,page.value] as const,async()=>{
 const epoch=++detailEpoch,root=rootEpoch;clearDetail();busy.value=false;
 const current=scene.value,port=props.productPort,methodPort=props.methodsPort;
 if(props.configurationOnly||!current||!port||!supported.value)return;
 const category:ProductCategory=current.association.modelCode==='PV'?'PV_MODULE':current.association.modelCode as 'WIND'|'STORAGE';
 const currentSource=source.value;busy.value=true;
 try{
  const methodRead=category==='PV_MODULE'?methodPort?.read(current.sceneId)??Promise.reject(Error('SCENE_METHOD_PORT_UNAVAILABLE')):Promise.resolve(null);
  const productRead=currentSource==='PLATFORM'?Promise.all((current.association.roles[category]??[]).map(async id=>{
    const p=await port.read('PLATFORM',id);
    if(p.productId!==id||p.ownership!=='PLATFORM'||p.status!=='PUBLISHED'||p.draft.category!==category)throw Error('SCENE_PRODUCT_NOT_CURRENT');
    return p;
  })).then(items=>({items,total:items.length})):port.list({source:'PERSONAL',category,limit:50,offset:page.value*50});
  const [published,listing]=await Promise.all([methodRead,productRead]);
  if(epoch!==detailEpoch||root!==rootEpoch)return;
  if(listing.items.some(p=>p.ownership!==currentSource||p.draft.category!==category))throw Error('SCENE_PRODUCT_MISMATCH');
  methods.value=published;products.value=listing.items;total.value=listing.total;
  if(category==='PV_MODULE'&&!published?.configuration.methods.length)message.value='当前场景暂无可用的面积计算方法。';
 }catch{if(epoch===detailEpoch&&root===rootEpoch)message.value='无法读取当前场景的产品或计算方法，请检查网络和登录状态后重新选择。';}
 finally{if(epoch===detailEpoch&&root===rootEpoch)busy.value=false;}
});
watch([sceneId,source],()=>{page.value=0;});
watch([productId,input,pvMode],()=>{result.value=null;});
onBeforeUnmount(()=>{++librarySourceEpoch;++libraryEditSourceEpoch;++libraryConflictEpoch;++rootEpoch;++detailEpoch;++thresholdEpoch;++pvEquipmentEpoch;++libraryEpoch;++libraryDetailEpoch;++libraryEditEpoch;++libraryCandidateEpoch;++libraryActionEpoch;});
function calculate(){
 if(props.configurationOnly)return;
 result.value=null;const selected=product.value;
 if(busy.value||!selected)return;
 try{
  if(model.value==='PV'){
   if(!methods.value?.configuration.methods.length){message.value='当前场景暂无可用的面积计算方法。';return;}
   if(pvMode.value==='COUNT'&&!/^\d+$/.test(input.value))throw Error('INPUT_INVALID');
   result.value={kind:'PV',value:(pvMode.value==='AREA'?pvForwardRecommendation(methods.value,selected,input.value):pvReverseRecommendation(methods.value,selected,Number(input.value))).sizing};
  }else if(model.value==='WIND')result.value={kind:'WIND',value:windRecommendation(selected,input.value,null).sizing};
  else if(model.value==='STORAGE')result.value={kind:'STORAGE',value:storageRecommendation(selected,input.value,null).sizing};
  message.value='';
 }catch{message.value='无法计算，请检查输入数值和所选产品的必要参数。';}
}
const checkText=(value:boolean|null)=>value===null?'未校核':value?'满足':'未满足';
</script>

<template>
 <section class="scene-tools" aria-label="应用场景">
  <div class="tool-return"><button type="button" data-scene-back @click="$emit('back')">返回工具库</button></div>
  <header><h1>{{tierPages.find(([key])=>key===toolPage)?.[1]}}</h1><nav class="actions" data-tier-navigation aria-label="工具页面"><button v-for="[key,label] in tierPages" :key="key" type="button" :data-tier-page="key" :aria-pressed="toolPage===key" @click="toolPage=key">{{label}}</button></nav></header>
  <StorageBudgetPreview v-if="toolPage==='STORAGE'&&previewCountryCode&&previewBusinessMonth&&previewContextKey"
   :country-code="previewCountryCode" :business-month="previewBusinessMonth" :working-context-key="previewContextKey"
   :scene-workflow="sceneWorkflow??null" :product-port="productPort" :load-port="loadPort??null" :professional-port="professionalPort??null"
   :catalog-revision="catalogRevision"
   :catalog-workflow="budgetCatalogWorkflow??null" :catalog-scope="budgetCatalogScope??null" :spot-port="budgetSpotPort??null"
   :threshold-port-factory="budgetThresholdPortFactory??null" :project-threshold="thresholdSaved??null" :default-port="storageDefaultPort??null" @country-change="emit('preview-country-change',$event)" />
  <WindTierPreview v-if="toolPage==='WIND'&&previewCountryCode&&previewBusinessMonth&&previewContextKey"
   :country-code="previewCountryCode" :business-month="previewBusinessMonth" :working-context-key="previewContextKey" :catalog-revision="catalogRevision"
   :scene-workflow="sceneWorkflow??null" :product-port="productPort" :load-port="loadPort??null" :weather-port="weatherPort??null"
   :parameter-port="windParametersPort??null" :professional-port="professionalPort??null" :default-port="windDefaultPort??null" @country-change="emit('preview-country-change',$event)" />
  <section v-if="toolPage==='PV'" data-pv-tier-page>
   <p v-if="tierBusy" role="status">正在读取光伏配置…</p>
   <p v-if="tierError" role="alert">{{tierError}} <button type="button" @click="tierId?chooseTierScene():readTierScenes()">重试</button></p>
    <SceneSimulationPreview :country-code="previewCountryCode??'CN'" :scene-id="tierConfiguration?sceneDraft(tierConfiguration).baseSceneId:''" :working-context-key="previewContextKey??'LOCAL'" :business-month="previewBusinessMonth??`${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}`"
    :weather-port="weatherPort??null" :load-port="loadPort??null" :saved-advanced="pvSaved??null" :saved-weather="pvSavedWeather??null" :methods="tierMethods" :cable-choices="tierCables" :save-busy="pvSaveBusy??false"
    :selected-panel="tierPanel" :selected-inverter="tierInverter" :professional-port="professionalPort??null" :transformer="previewTransformer??null" :default-port="pvDefaultPort??null"
    @country-change="emit('preview-country-change',$event)" @save="emit('select-pv-advanced',$event)">
    <template #scene>
     <label>场景归属<select v-model="tierSource" data-pv-source :disabled="tierBusy"><option value="PLATFORM">平台场景</option><option value="PERSONAL">我的场景</option></select></label>
     <label>应用分类<select v-model="tierClass" data-pv-class :disabled="tierBusy"><option>户用</option><option>工商业</option><option>集中式</option></select></label>
     <label>应用场景<select v-model="tierId" data-pv-configuration-choice :disabled="tierBusy" @change="chooseTierScene"><option value="">请选择应用场景</option><option v-for="row in tierRows" :key="row.configurationId" :value="row.configurationId">{{sceneDraft(row).reference.name}}</option></select></label>
    </template>
    <template #equipment>
     <label>光伏组件<select v-model="tierPanelKey" data-pv-panel-choice :disabled="tierBusy"><option value="">请选择组件</option><option v-for="row in tierPanels" :key="libraryProductKey(row)" :value="libraryProductKey(row)">{{row.draft.name}} {{row.draft.model}}</option></select></label>
     <label>逆变器<select v-model="tierInverterKey" data-pv-inverter-choice :disabled="tierBusy"><option value="">请选择逆变器</option><option v-for="row in tierInverters" :key="libraryProductKey(row)" :value="libraryProductKey(row)">{{row.draft.name}} {{row.draft.model}}</option></select></label>
    </template>
   </SceneSimulationPreview>
  </section>
  <section v-if="sceneWorkflow&&toolPage==='SCENES'" class="scene-library" aria-label="场景库">
   <div class="actions" aria-label="场景归属"><button type="button" :disabled="libraryActionBusy" :aria-pressed="librarySource==='PLATFORM'" @click="setLibrarySource('PLATFORM')">平台场景</button><button type="button" data-scene-library-personal :disabled="libraryActionBusy" :aria-pressed="librarySource==='PERSONAL'&&!libraryUnbound" @click="setLibrarySource('PERSONAL')">我的场景</button><button v-if="sceneOwnerUserId" type="button" data-scene-library-unbound :disabled="libraryActionBusy" :aria-pressed="libraryUnbound" @click="setLibrarySource('PERSONAL',true)">本机未关联场景</button><button type="button" data-scene-library-new :disabled="libraryActionBusy" @click="openNewLibraryScene($event)">新建我的场景</button><button v-if="sceneOwnerUserId" type="button" data-scene-library-sync :disabled="libraryActionBusy||!sceneAccountConnected" @click="syncLibraryScenes">同步场景</button></div>
   <div class="scene-library-filters">
    <label>项目类型<select data-scene-library-model v-model="libraryModel"><option v-for="[code,name] in libraryModels" :key="code" :value="code">{{name}}</option></select></label>
    <label>应用分类<select data-scene-library-class v-model="libraryClass"><option v-for="name in ['户用','工商业','集中式']" :key="name" :value="name">{{name}}</option></select></label>
    <label>应用场景<select data-scene-library-base v-model="libraryBase" :disabled="librarySourceBusy"><option value="">全部场景</option><option v-for="row in libraryBases" :key="row.sceneId" :value="row.sceneId">{{row.name}}</option></select></label>
   </div>
   <p v-if="librarySourceError" role="alert">{{librarySourceError}} <button type="button" @click="loadLibrarySources">重试</button></p>
   <p v-if="libraryBusy" role="status">正在读取场景…</p>
   <div v-else-if="libraryError" role="alert" data-scene-library-error><p>{{libraryError}}</p><button type="button" data-scene-library-retry @click="loadLibrary">重试</button></div>
   <template v-else>
    <p v-if="!libraryRows.length" role="status" data-scene-library-empty>当前条件暂无场景。</p>
    <article v-for="row in libraryRows" :key="row.configurationId" data-scene-library-row class="scene-library-row"><div class="scene-library-labels"><strong>{{libraryName(row)}}</strong><span data-scene-library-summary>{{librarySummary(row)}}</span></div><div class="actions"><button type="button" data-scene-library-details :disabled="libraryDetailBusy||libraryActionBusy" @click="openLibraryDetail(row,$event)">详情</button><button v-if="row.ownership==='PLATFORM'" type="button" data-scene-library-copy class="save-as-action" title="点击另存为我的场景" aria-label="点击另存为我的场景" :disabled="libraryActionBusy" @click="copyLibraryScene(row)">另存为..</button><button v-else-if="libraryUnbound" type="button" data-scene-library-join :disabled="libraryActionBusy" @click="joinLibraryScene(row)">加入当前账号</button><template v-else><button type="button" data-scene-library-edit :disabled="libraryActionBusy" @click="openLibraryEditor(row,$event)">编辑</button><button type="button" data-scene-library-delete :disabled="libraryActionBusy" @click="requestLibraryDelete(row,$event)">删除</button></template></div></article>
    <div v-if="libraryPage>0||(libraryPage+1)*50<libraryTotal" class="actions" aria-label="场景分页"><button type="button" :disabled="libraryPage===0||libraryBusy" @click="pageLibrary(-1)">上一页</button><button type="button" :disabled="(libraryPage+1)*50>=libraryTotal||libraryBusy" @click="pageLibrary(1)">下一页</button></div>
   </template>
   <p v-if="libraryActionError" role="alert" data-scene-library-error>{{libraryActionError}}</p><p v-if="libraryNotice" role="status" data-scene-library-notice>{{libraryNotice}}</p>
   <p v-if="sceneOwnerUserId&&!sceneAccountConnected">登录账号后可同步场景。</p>
   <p v-if="libraryConflictError&&!libraryConflict" role="alert">{{libraryConflictError}}</p>
   <section v-if="libraryConflicts.length&&!libraryUnbound" aria-label="需要确认的场景">
    <h2>需要确认的场景</h2>
    <article v-for="conflict in libraryConflicts" :key="conflict.configurationId" class="scene-library-row"><span>{{conflict.local?.draft.reference.name??conflict.server.draft?.reference.name??'场景'}}</span><button type="button" data-scene-library-open-conflict :disabled="libraryActionBusy" @click="openLibraryConflict(conflict,$event)">查看并选择</button></article>
   </section>
   <div v-if="libraryConflict" class="scene-library-backdrop" @click.self="closeLibraryConflict"><section data-scene-library-conflict-dialog class="scene-library-dialog" role="dialog" aria-modal="true" aria-labelledby="scene-library-conflict-heading" @keydown.esc.stop="closeLibraryConflict" @keydown.tab="trapLibraryDialog">
    <header><h2 id="scene-library-conflict-heading">选择需要保留的场景</h2><button type="button" data-scene-library-cancel-conflict :disabled="libraryActionBusy" @click="closeLibraryConflict">取消</button></header>
    <section v-for="side in [{label:'本机内容',draft:libraryConflict.local?.draft},{label:'账号中的内容',draft:libraryConflict.server.draft}]" :key="side.label">
     <h3>{{side.label}}</h3><template v-if="side.draft"><p>{{side.draft.reference.name}}</p><p v-if="side.draft.reference.conditions">{{side.draft.reference.conditions}}</p><section v-for="(references,role) in side.draft.roles" :key="role"><h4>{{libraryRoleLabels[role]}}</h4><ol><li v-for="reference in references" :key="libraryReferenceKey(reference)">{{libraryConflictNames[libraryReferenceKey(reference)]??'正在读取产品…'}}</li></ol></section></template><p v-else>已删除此场景。</p>
    </section>
    <div class="actions"><button type="button" data-scene-library-choose-local :disabled="libraryActionBusy" :aria-pressed="libraryConflictChoice==='LOCAL'" @click="libraryConflictChoice='LOCAL'">保留本机内容</button><button type="button" data-scene-library-choose-server :disabled="libraryActionBusy" :aria-pressed="libraryConflictChoice==='SERVER'" @click="libraryConflictChoice='SERVER'">使用账号内容</button></div>
    <p v-if="libraryConflictError" role="alert">{{libraryConflictError}}</p><button type="button" data-scene-library-confirm-conflict :disabled="libraryActionBusy||!libraryConflictChoice" @click="confirmLibraryConflict">按此选择保存</button>
   </section></div>
   <div v-if="libraryEditRow||libraryCreating" class="scene-library-backdrop" @click.self="closeLibraryEditor"><section data-scene-library-editor class="scene-library-dialog" role="dialog" aria-modal="true" aria-labelledby="scene-library-edit-heading" @keydown.esc.stop="closeLibraryEditor" @keydown.tab="trapLibraryDialog">
    <header><h2 id="scene-library-edit-heading">{{libraryCreating?'新建我的场景':'编辑场景'}}</h2><button type="button" data-scene-library-editor-close :disabled="libraryActionBusy" @click="closeLibraryEditor">关闭</button></header>
    <div class="scene-library-filters">
     <label>项目类型<select data-scene-library-edit-model v-model="libraryEditModel" :disabled="libraryActionBusy" @change="changeLibraryEditDimensions"><option v-for="[code,name] in libraryModels" :key="code" :value="code">{{name}}</option></select></label>
     <label>应用分类<select data-scene-library-edit-class v-model="libraryEditClass" :disabled="libraryActionBusy" @change="changeLibraryEditDimensions"><option v-for="name in ['户用','工商业','集中式']" :key="name" :value="name">{{name}}</option></select></label>
     <label>应用场景<select data-scene-library-edit-base v-model="libraryEditBase" :disabled="libraryActionBusy||libraryEditSourceBusy" @change="selectLibraryEditSource"><option value="">请选择场景</option><option v-for="reference in libraryEditSources" :key="reference.sceneId" :value="reference.sceneId">{{reference.name}}</option></select></label>
    </div>
    <p v-if="libraryEditSourceBusy" role="status">正在读取应用场景…</p><p v-if="libraryEditSourceError" role="alert">{{libraryEditSourceError}}</p>
    <template v-if="libraryEditDraft">
    <p v-if="libraryEditDraft.reference.conditions">{{libraryEditDraft.reference.conditions}}</p>
    <fieldset :disabled="libraryActionBusy"><legend>匹配产品</legend>
     <article v-for="(rows,role) in libraryEditDraft.roles" :key="role"><h3>{{libraryRoleLabels[role]}}</h3><div v-for="(reference,index) in rows" :key="libraryReferenceKey(reference)" data-scene-library-reference class="scene-library-row"><span>{{libraryReferenceNames[libraryReferenceKey(reference)]??'正在读取产品…'}}</span><div class="actions"><button type="button" :disabled="index===0" @click="moveLibraryReference(role,index,-1)">上移</button><button type="button" :disabled="index===(rows?.length??0)-1" @click="moveLibraryReference(role,index,1)">下移</button><button type="button" data-scene-library-remove-reference @click="changeLibraryReferences(role,(rows??[]).filter((_,position)=>position!==index))">移除</button></div></div></article>
     <label>产品类别<select v-model="libraryRole"><option v-for="(_,role) in libraryEditDraft.reference.roles" :key="role" :value="role">{{libraryRoleLabels[role]}}</option></select></label>
     <label>产品归属<select v-model="libraryProductSource"><option value="PLATFORM">平台产品</option><option value="PERSONAL">我的产品</option></select></label>
     <p v-if="libraryCandidateBusy" role="status">正在读取产品…</p><p v-else-if="libraryCandidateError" role="alert">{{libraryCandidateError}}</p><template v-else><p v-if="!libraryCandidates.length" role="status">当前条件暂无可添加产品。</p><div v-for="candidate in libraryCandidates" :key="libraryProductKey(candidate)" class="scene-library-row"><span>{{candidate.draft.name}} {{candidate.draft.model}}</span><button type="button" data-scene-library-add-reference :disabled="(libraryEditDraft.roles[libraryRole!]??[]).some(reference=>libraryReferenceKey(reference)===libraryProductKey(candidate))" @click="addLibraryReference(candidate)">添加</button></div></template>
     <div v-if="libraryCandidatePage>0||(libraryCandidatePage+1)*50<libraryCandidateTotal" class="actions"><button type="button" :disabled="libraryCandidateBusy||libraryCandidatePage===0" @click="libraryCandidatePage--">上一页</button><button type="button" :disabled="libraryCandidateBusy||(libraryCandidatePage+1)*50>=libraryCandidateTotal" @click="libraryCandidatePage++">下一页</button></div>
    </fieldset></template><p v-if="libraryEditError" role="alert">{{libraryEditError}}</p><button type="button" data-scene-library-save :disabled="libraryActionBusy||!libraryEditDraft" @click="saveLibraryEditor">保存</button>
   </section></div>
   <div v-if="libraryDelete" class="scene-library-backdrop" @click.self="cancelLibraryDelete"><section class="scene-library-dialog" role="dialog" aria-modal="true" aria-labelledby="scene-library-delete-heading" @keydown.esc.stop="cancelLibraryDelete" @keydown.tab="trapLibraryDialog">
    <h2 id="scene-library-delete-heading">删除场景</h2><p>确定删除“{{libraryName(libraryDelete)}}”？项目已保存的选值不会改变。</p><div class="actions"><button type="button" data-scene-library-cancel-delete :disabled="libraryActionBusy" @click="cancelLibraryDelete">取消</button><button type="button" data-scene-library-confirm-delete :disabled="libraryActionBusy" @click="confirmLibraryDelete">确认删除</button></div>
   </section></div>
   <p v-if="libraryDetailError" role="alert">{{libraryDetailError}}</p>
   <div v-if="libraryDetail&&libraryDetailDraft" class="scene-library-backdrop" @click.self="closeLibraryDetail"><section data-scene-library-dialog class="scene-library-dialog" role="dialog" aria-modal="true" aria-labelledby="scene-library-detail-heading" @keydown.esc.stop="closeLibraryDetail" @keydown.tab.prevent>
    <header><h2 id="scene-library-detail-heading">{{libraryName(libraryDetail)}}</h2><button type="button" data-scene-library-close aria-label="关闭场景详情" @click="closeLibraryDetail">关闭</button></header>
    <p v-if="libraryDetailDraft.reference.conditions">{{libraryDetailDraft.reference.conditions}}</p>
    <section v-for="(rows,role) in displayRoles(libraryDetailDraft.roles)" :key="role"><h3>{{libraryRoleLabels[role]}}</h3><ol v-if="rows?.length"><li v-for="reference in rows" :key="libraryReferenceKey(reference)" data-scene-library-detail-reference>{{libraryDetailNames[libraryReferenceKey(reference)]??'正在读取产品…'}}</li></ol><p v-else>尚未选择匹配产品。</p></section>
   </section></div>
  </section>
  <template v-if="!configurationOnly">
  <p v-if="busy" role="status">正在读取…</p>
  <p v-if="message" role="status">{{message}}</p>
  <label v-if="scenes.length&&!sceneWorkflow">应用场景<select data-scene-choice v-model="sceneId"><option value="">请选择场景</option><option v-for="s in scenes" :key="s.sceneId" :value="s.sceneId">{{s.association.name}}</option></select></label>
  <template v-if="scene&&supported">
   <div v-if="model==='PV'&&previewCountryCode&&previewBusinessMonth&&previewContextKey" class="actions" aria-label="场景页面">
    <button type="button" data-scene-configuration-tab :aria-pressed="view==='CONFIGURATION'" @click="view='CONFIGURATION'">参数配置</button>
    <button type="button" data-scene-preview-tab :aria-pressed="view==='PREVIEW'" @click="view='PREVIEW'">模拟预览</button>
   </div>
   <section v-if="model==='STORAGE'" aria-label="价差设置" class="threshold-settings">
    <div v-if="thresholdValue" class="threshold-fields">
     <label>最低价差比例（%）<input data-threshold-percent :value="thresholdPercent" inputmode="decimal" :disabled="thresholdBusy||thresholdSaving" :aria-invalid="!!thresholdError" aria-describedby="threshold-feedback" @input="changeThreshold('percent',($event.target as HTMLInputElement).value)" /></label>
     <label>最低价差（元/kWh）<input data-threshold-amount :value="thresholdAmount" inputmode="decimal" :disabled="thresholdBusy||thresholdSaving" :aria-invalid="!!thresholdError" aria-describedby="threshold-feedback" @input="changeThreshold('amount',($event.target as HTMLInputElement).value)" /></label>
    </div>
    <p v-if="thresholdBusy" role="status">正在读取价差设置…</p>
    <p v-else-if="!thresholdValue&&!thresholdError" role="status">请先选择地区和用电分类。</p>
    <p id="threshold-feedback" v-if="thresholdError||thresholdNotice" :role="thresholdError?'alert':'status'">{{thresholdError||thresholdNotice}}</p>
    <div v-if="thresholdValue" class="actions"><button data-threshold-save type="button" :disabled="thresholdBusy||thresholdSaving||!!thresholdError||thresholdValue.amount===null" @click="saveThreshold">{{thresholdSaving?'正在保存…':'保存设置'}}</button><button v-if="canSaveThresholdProject" data-threshold-project type="button" :disabled="thresholdProjectBusy||thresholdBusy||thresholdSaving||!!thresholdError||thresholdValue.amount===null" @click="selectThreshold">保存到当前项目</button></div>
   </section>
   <div class="actions" aria-label="产品来源"><button type="button" :aria-pressed="source==='PLATFORM'" @click="source='PLATFORM'">平台产品</button><button type="button" :aria-pressed="source==='PERSONAL'" @click="source='PERSONAL'">我的产品</button></div>
   <label>产品<select data-product-choice v-model="productId" :disabled="busy"><option value="">请选择产品</option><option v-for="p in products" :key="p.productId" :value="p.productId">{{p.draft.name}}</option></select></label>
   <div v-if="source==='PERSONAL'&&total>50" class="actions"><button type="button" :disabled="page===0||busy" @click="page--">上一页</button><button type="button" :disabled="(page+1)*50>=total||busy" @click="page++">下一页</button></div>
   <template v-if="model==='PV'&&view==='PREVIEW'">
    <label>光伏逆变器<select data-pv-inverter-choice v-model="pvInverterId" :disabled="pvEquipmentBusy">
     <option value="">请选择逆变器</option><option v-for="row in pvInverters" :key="row.productId" :value="row.productId">{{row.draft.name}}</option></select></label>
    <p v-if="pvEquipmentBusy" role="status">正在读取产品…</p><p v-if="pvEquipmentError" role="alert">{{pvEquipmentError}}</p>
   </template>
   <SceneSimulationPreview v-if="model==='PV'&&view==='PREVIEW'&&previewCountryCode&&previewBusinessMonth&&previewContextKey"
    :country-code="previewCountryCode" :scene-id="sceneId" :working-context-key="previewContextKey" :business-month="previewBusinessMonth"
    :weather-port="weatherPort??null" :load-port="loadPort??null" :saved-advanced="pvSaved??null" :saved-weather="pvSavedWeather??null"
    :selected-panel="product??null" :selected-inverter="pvInverters.find(row=>row.productId===pvInverterId)??null" :professional-port="professionalPort??null"
    :pv-limits="pvLimits??null" :transformer="previewTransformer??null" :default-port="pvDefaultPort??null"
    :methods="methods" :cable-choices="pvCables??pvReadCables" :save-busy="pvSaveBusy??false" @save="emit('select-pv-advanced',$event)" />
   <p v-if="view==='PREVIEW'&&pvSaveMessage" role="status">{{pvSaveMessage}}</p>
   <template v-if="product&&view==='CONFIGURATION'">
    <div v-if="model==='PV'" class="actions" aria-label="面积计算方式"><button type="button" :aria-pressed="pvMode==='AREA'" @click="pvMode='AREA'">面积计算数量</button><button type="button" :aria-pressed="pvMode==='COUNT'" @click="pvMode='COUNT'">数量计算面积</button></div>
    <label>{{label}}<input data-sizing-input v-model="input" inputmode="decimal" /></label>
    <button type="button" data-sizing-calculate :disabled="busy||!input" @click="calculate">计算建议</button>
   </template>
  </template>
  <p v-else-if="scene">当前场景暂无可用的计算方法。</p>
  <div v-if="result&&view==='CONFIGURATION'" data-sizing-result class="suggestion">
   <template v-if="result.kind==='PV'"><h2>面积与组件建议</h2><dl><dt>组件数量</dt><dd>{{result.value.count}} 块</dd><dt>装机容量</dt><dd>{{result.value.capacityKw}} kW</dd><dt>所需面积</dt><dd>{{result.value.requiredAreaM2}} m²</dd></dl></template>
   <template v-else><h2>整数配置建议</h2><p>等效台数：{{result.value.equivalentCount}}</p>
    <div class="table-wrap"><table><thead><tr><th>台数</th><template v-if="result.kind==='STORAGE'"><th>容量（kWh）</th><th>充电功率（kW）</th><th>放电功率（kW）</th><th>功率校核</th><th>循环校核</th></template><template v-else><th>功率（kW）</th><th>条件校核</th></template></tr></thead>
     <tbody v-if="result.kind==='STORAGE'"><tr v-for="c in result.value.candidates" :key="c.count"><td>{{c.count===0?'不配置':c.count}}</td><td>{{c.capacityKwh}}</td><td>{{c.chargePowerKw??'-'}}</td><td>{{c.dischargePowerKw??'-'}}</td><td>{{checkText(c.powerSatisfied)}}</td><td>{{checkText(c.cycleSatisfied)}}</td></tr></tbody>
     <tbody v-else><tr v-for="c in result.value.candidates" :key="c.count"><td>{{c.count===0?'不配置':c.count}}</td><td>{{c.powerKw}}</td><td>{{checkText(c.qualified)}}</td></tr></tbody>
    </table></div>
   </template>
  </div>
  </template>
 </section>
</template>

<style scoped>
.save-as-action{white-space:nowrap}

.tool-return{display:flex;justify-content:flex-start;margin-bottom:1rem}
.scene-library-labels{display:flex;flex:1;flex-wrap:wrap;align-items:center;gap:1rem;min-width:0}.scene-library-labels strong{flex:0 1 16rem}.scene-library-labels>span{flex:1 1 16rem;overflow-wrap:anywhere;color:var(--approved-muted)}.scene-library-row>.actions{flex:0 0 auto}
.scene-library{display:grid;gap:1rem}.scene-library-filters{display:flex;flex-wrap:wrap;gap:1rem}.scene-library-filters label{flex:1 1 14rem}.scene-library-row{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:1rem;background:white;border:1px solid var(--approved-line);border-radius:.6rem}.scene-library-row strong{overflow-wrap:anywhere}.scene-library-backdrop{position:fixed;inset:0;z-index:100;background:#0b223866;display:grid;place-items:center;padding:1rem}.scene-library-dialog{width:min(44rem,100%);max-height:80vh;overflow:auto;display:grid;gap:1rem;background:white;border:1px solid var(--approved-line);border-radius:1rem;padding:1.5rem}.scene-library-dialog p{white-space:pre-wrap;overflow-wrap:anywhere}
.threshold-settings{display:grid;gap:.75rem}.threshold-fields{display:flex;flex-wrap:wrap;gap:1rem}.threshold-fields label{flex:1 1 16rem}
.scene-tools{padding:2rem;display:grid;align-content:start;gap:1.25rem;color:var(--approved-ink);min-height:0;height:100%;overflow:auto}header{display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap}h1,h2,p{margin:0}h1{font-size:var(--desktop-font-title)}h2{font-size:var(--desktop-font-section)}label{display:grid;gap:.5rem;max-width:40rem}.actions{display:flex;flex-wrap:wrap;gap:.75rem}button,select,input{font:inherit;color:inherit;border:1px solid var(--approved-line);border-radius:.6rem;padding:.75rem 1rem;background:white}button{cursor:pointer}button[aria-pressed=true],[data-sizing-calculate]{background:var(--approved-blue);color:white}button:disabled{cursor:default;opacity:.6}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--approved-blue);outline-offset:2px}.suggestion{padding:1.5rem;background:white;border:1px solid var(--approved-line);border-radius:1rem;display:grid;gap:1rem}dl{display:grid;grid-template-columns:auto 1fr;gap:.75rem 1.5rem;margin:0}dd{margin:0}.table-wrap{overflow:auto}table{border-collapse:collapse;width:100%}th,td{border:1px solid var(--approved-line);padding:.75rem;text-align:center;white-space:nowrap}th{background:var(--approved-paper)}
</style>
