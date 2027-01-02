<script setup lang="ts">
import type {ProjectModificationLink} from '../../application/projectModification';
import {computed,nextTick,onBeforeUnmount,onMounted,ref,shallowReactive,shallowRef,watch} from 'vue';
import {invokeDesktopCommand,isNativeDesktop} from '../../infrastructure/desktopBridge';
import {decodeProjectContentWire} from '../../infrastructure/projectCouplingBridge';
import type {ProjectSavedPartition} from '../../application/projectCouplingContract';
import type {CoupledResult} from '../../application/couplingTypes';
import type {FinancialPerspective,FinancialResult} from '../../application/financialTypes';
import type {CouplingWorkspacePorts} from '../../application/couplingCatalog';
import type {ProjectWorkingDraft} from '../../application/workingDraft';
import type {CouplingCommon,ModelCode,WorkspacePage} from '../../application/couplingTypes';
import type {CurrentLoadPolicy} from '../../application/loadPolicy';
import {CouplingSession} from '../../application/couplingSession';
import type {ProjectWorkspaceState} from '../../application/projectCouplingContract';
import type {ProjectInputExportPoints,ProjectInputPackageExport} from '../../application/projectInputWorkbook';
import type {ProjectAiSeed} from '../../application/projectAi';
import type {WorkspacePreviewSection} from '../../components/workspacePreview';
import type {BillDetailKind} from '../../application/couplingBillDetails';
import {adoptBillZipRows,billZipDestination,billZipMatchesMeter,recordedBillMonth,recordedBillArchiveConflicts,type BillZipMeter,type BillZipConfirmation} from '../../application/billZipIntake';
import {adoptBillBatch,explicitArchivePvInputs,savedBillBatchPoint} from '../../application/billBatchAdoption';
import {manualIntakeValues} from '../../application/intakeCapacity';
import {assistantCanAsk} from '../../application/assistantProjectFlow';
import {firstProposalDefaults} from '../../application/firstProposalDefaults';
import {screenBillLoad} from '../../application/billLoadScreen';
import {loadBatchDestinations,type MeterBatchResult,type MeterBillMatch} from '../../application/meterLoadIntake';
import type {LoadArchiveBatch} from '../../application/loadWorkbookImport';
import {type ProposalEntry} from '../proposals/proposalModels';
import type {ProjectCapacityRule} from '../../application/gridCapacity';
import {meterLabel,prepareMeterBasics,type MeterRead,type MeterScope} from '../../application/projectMeterTotals';
import {meterProposalPort,meterProposalSummary,sameMeterSources,type MeterProposalOpen,type MeterProposalSource} from '../proposals/meterProposal';
import ProposalOutputPage from '../proposals/ProposalOutputPage.vue';
import SavedProposalBar from '../proposals/SavedProposalBar.vue';
import WorkspaceSettingsDialog from '../coupling/WorkspaceSettingsDialog.vue';
import ProjectRooftopVisual from '../coupling/ProjectRooftopVisual.vue';
import ProjectInputExportDialog from '../coupling/ProjectInputExportDialog.vue';
import {meterInputWorkbook,projectWeatherWorkbook,type ExportMeterRead} from '../../application/projectInputExportRows';
import ProjectWorkspace from './ProjectWorkspace.vue';
import ProjectMeterBar from './ProjectMeterBar.vue';
import ProjectMeterTotals from './ProjectMeterTotals.vue';
import WorkspacePreviewDialog from '../../components/WorkspacePreviewDialog.vue';

const props=defineProps<{openingStartedAt?:number|undefined;visualAccountEpoch?:number|undefined;inputExport?:ProjectInputPackageExport|undefined;projectId:string;createdAt?:string;contextKey:string;countries:readonly {code:string;label:string}[];ports:CouplingWorkspacePorts;parameterRevision?:number;initialDraft?:ProjectWorkingDraft|undefined;newlyCreated?:boolean;proposalEntry?:ProposalEntry|null;parameterEntry?:ProjectModificationLink|null|undefined;proposalAccountId?:string|null;bundledSample?:boolean|undefined;assistant?:boolean;backgroundAssistant?:boolean;assistantIntake?:ProjectAiSeed|null}>();
const emit=defineEmits<{parameterOpened:[];back:[];removed:[];saved:[name:string,state:ProjectWorkspaceState,savedAt?:string];nameChange:[name:string];countryChange:[country:string];proposalCount:[projectId:string,count:number]}>();
const inner=ref<InstanceType<typeof ProjectWorkspace>|null>(null);
const native=isNativeDesktop();
const ready=ref(!native),error=ref(''),scope=ref(props.projectId),page=ref<WorkspacePage>(props.proposalEntry?'PROPOSAL':'BASICS');
const points=shallowRef<MeterScope[]>([]);
type ReadPage='BASICS'|'FINANCE'|'ANALYSIS';
const readPage=(view:WorkspacePage):ReadPage=>view==='PROPOSAL'||view==='ANALYSIS'?'FINANCE':view==='OPTIMIZATION'||view==='ASSUMPTIONS'?'BASICS':view;
const results=shallowReactive(new Map<string,MeterRead|null>());
const pending=new Map<string,Promise<void>>();
const cacheKey=(id:string,view:ReadPage)=>id+':'+view;
const readPages:ReadPage[]=['BASICS','FINANCE'];
const cachedPages:ReadPage[]=[...readPages,'ANALYSIS'];
const pointReads=(view:ReadPage)=>points.value.map(point=>results.get(cacheKey(point.workspaceId,view))??null);
const basicData=computed(()=>pointReads('BASICS'));
const data=computed(()=>pointReads(readPage(page.value)));
const busy=computed(()=>points.value.some(point=>!results.has(cacheKey(point.workspaceId,readPage(page.value)))));
const meterOpening=computed(()=>results.get(cacheKey(scope.value,'BASICS'))??null);
const switching=ref(false);
const dialog=ref<HTMLDialogElement>(),formError=ref(''),changing=ref(false);
const primaryMeterNumber=ref<string|null>(null);
const newMeter=shallowRef<CouplingCommon|null>(null),deleteTarget=shallowRef<MeterScope|null>(null);
const operationPending=computed(()=>switching.value||changing.value);
const hasMultiExport=computed(()=>native&&!props.assistant&&!!props.inputExport&&points.value.length>1);
const meterExportOpen=ref(false);
const exportLabels=computed(()=>[...(scopeConfirmed.value?['计量点合计']:[]),...points.value.map(point=>
 meterLabel(point.ordinal===1&&!point.number?{ordinal:1,number:primaryMeterNumber.value}:point))]);
const additional=computed(()=>scope.value!==props.projectId&&scope.value!=='TOTAL');
const initialRoot=computed(()=>!additional.value&&scope.value!=='TOTAL');
const meterOrdinal=computed(()=>points.value.find(point=>point.workspaceId===scope.value)?.ordinal);
const proposalRoute=shallowRef(props.proposalEntry);
const proposalRecords=shallowRef<Awaited<ReturnType<typeof meterProposalPort.list>>>([]);
const totalOpened=shallowRef<MeterProposalOpen|null>(null);
const historicalProposal=ref('');
const readingProposal=ref(false);
const proposalError=ref('');
const assistantTotalPreview=ref(false);
const sources=computed<MeterProposalSource[]>(()=>points.value.flatMap(point=>{
 const partition=results.get(cacheKey(point.workspaceId,'FINANCE'))?.partition;
 if(!partition)return [];
 const {projectVersionId,draftRevision,archiveSha256}=partition;
 return [{workspaceId:point.workspaceId,projectVersionId,draftRevision,archiveSha256}];
}));
// Confirmation is for this exact set of accounts and archived results only.
const scopeKey=computed(()=>{
 if(points.value.length<2)return '';
 const identities=points.value.map((p,i)=>{
  const row=basicData.value[i]??results.get(cacheKey(p.workspaceId,'FINANCE'));
  return row?[p.workspaceId,p.ordinal,p.number??row.common.meteringPoint?.number,row.revision,row.common.businessMonth]:null;
 });
 return identities.includes(null)?'':JSON.stringify([props.contextKey,props.proposalAccountId,props.projectId,identities,sources.value]);
});
const confirmedScopeKey=ref('');
watch(scopeKey,()=>{confirmedScopeKey.value='';},{flush:'sync'});
const scopeConfirmed=computed(()=>!!scopeKey.value&&scopeKey.value===confirmedScopeKey.value);
function confirmScope(){
 if(scopeKey.value&&!busy.value&&!operationPending.value)confirmedScopeKey.value=scopeKey.value;
}
// Hourly results are large: read them only after the scope is confirmed and the page is open.
const totalAnalysis=computed(()=>scope.value==='TOTAL'&&page.value==='ANALYSIS'&&scopeConfirmed.value&&!props.assistant);
const analysisData=computed(()=>!totalAnalysis.value?[]:points.value.map(point=>{
 const row=results.get(cacheKey(point.workspaceId,'ANALYSIS'))??null;
 const finance=results.get(cacheKey(point.workspaceId,'FINANCE'))?.partition;
 // Never add an hourly result that belongs to another saved calculation.
 return row?.partition&&finance&&row.partition.archiveSha256===finance.archiveSha256?row:null;
}));
const analysisBusy=computed(()=>totalAnalysis.value&&points.value.some(point=>!results.has(cacheKey(point.workspaceId,'ANALYSIS'))));
watch([totalAnalysis,analysisBusy],async([open,waiting])=>{
 if(!open||!waiting)return;
 for(const point of points.value){
  if(disposed||!totalAnalysis.value)return;
  await readPoint(point.workspaceId,'ANALYSIS');
 }
});
const confirmedSources=computed(()=>scopeConfirmed.value&&sources.value.length===points.value.length?sources.value:[]);
const proposalRows=computed(()=>proposalRecords.value.map(record=>{
 const summary=meterProposalSummary(record);
 return sameMeterSources(record.sources,confirmedSources.value)?summary:{...summary,irr:null,payback:null};
}));
const currentTotal=computed(()=>scopeConfirmed.value?proposalRecords.value.find(record=>sameMeterSources(record.sources,sources.value)):undefined);
const shownProposal=computed(()=>totalOpened.value&&(historicalProposal.value===totalOpened.value.summary.proposalId||
 scopeConfirmed.value&&sameMeterSources(totalOpened.value.summary.sources,sources.value))?totalOpened.value:null);
const canAdoptTotal=computed(()=>scopeConfirmed.value&&sources.value.length===points.value.length&&!busy.value&&!operationPending.value);
const proposalHint=computed(()=>busy.value?'正在读取各计量点的已保存结果…':canAdoptTotal.value
 ?'采用各计量点的已保存结果后，可预览和导出合计方案。'
 :!scopeConfirmed.value?'请先核实各表用电范围独立、无重叠。'
 :`已保存 ${sources.value.length} / ${points.value.length} 个计量点的结果。请到相应计量点完成并保存测算。`);
let proposalTicket=0;
let disposed=false,warming=false;
onBeforeUnmount(()=>{disposed=true;pending.clear();});

function readPoint(id:string,view:ReadPage):Promise<void>{
 const key=cacheKey(id,view);
 if(results.has(key))return Promise.resolve();
 const prior=pending.get(key);
 if(prior)return prior;
 const task=invokeDesktopCommand<MeterRead&{partitionWire?:unknown}>('read_project_meter_scope',{projectId:props.projectId,workspaceId:id,page:view,includePartition:view==='ANALYSIS'||view==='FINANCE'})
  .then(async ({partitionWire,...result})=>{
   // An invisible total must not simulate missing loads before the assistant's per-meter decision.
   if(!partitionWire)return view==='BASICS'&&!props.assistant?prepareMeterBasics(result,props.ports).catch(()=>result):result;
   const partition=await decodeProjectContentWire(partitionWire,'PROJECT_PARTITION_WIRE_V1') as ProjectSavedPartition;
   const actual=partition.selection.actual;
   if(view==='ANALYSIS')return {...result,partition,analysis:partition.records[actual.physicalRequestId]!.result as unknown as CoupledResult};
   return {...result,partition,finance:partition.records[actual.financeRequestId]!.result as unknown as FinancialResult};
  })
  .then(result=>{if(!disposed&&pending.get(key)===task)results.set(key,result);},
   ()=>{if(!disposed&&pending.get(key)===task)results.set(key,null);})
  .finally(()=>{if(pending.get(key)===task)pending.delete(key);});
 pending.set(key,task);
 return task;
}
function meterReports(id:string){
 return async (view:'FINANCE'|'ANALYSIS')=>{
  if(!results.has(cacheKey(id,view)))await readPoint(id,view);
  return results.get(cacheKey(id,view))?.partition??null;
 };
}
async function warmPoints(){
 if(warming||disposed||points.value.length<2)return;
 warming=true;
 try{
  while(!disposed&&points.value.length>1){
   // Keep one background read in flight. Reprioritize the visible tab after
   // each response, without discarding other views or starting native editors.
   const first=readPage(page.value);
   const request=[first,...readPages.filter(view=>view!==first)]
    .flatMap(view=>points.value.map(point=>({id:point.workspaceId,view})))
    .find(({id,view})=>!results.has(cacheKey(id,view)));
   if(!request)return;
   await readPoint(request.id,request.view);
   await new Promise<void>(resolve=>setTimeout(resolve,0));
  }
 }finally{warming=false;}
}
function invalidatePoint(id:string){
 for(const view of cachedPages){const key=cacheKey(id,view);pending.delete(key);results.delete(key);}
}
function onSaved(id:string,name:string,state:ProjectWorkspaceState,stamp?:string){
 const before=results.get(cacheKey(id,'BASICS'))?.common,after=state.workspace.input.common;
 if(id===props.projectId){
  primaryMeterNumber.value=after.meteringPoint?.number??null;
  emit('saved',name,state,stamp);
  if(!before||(['provinceObjectId','cityObjectId','countyObjectId'] as const).some(key=>before[key]!==after[key])){
   for(const point of points.value)invalidatePoint(point.workspaceId);
  }
 }
 invalidatePoint(id);void warmPoints();
}
function onProposalCount(id:string,count:number){
 if(id===props.projectId)emit('proposalCount',id,count);
}

async function loadProposalRows(){
 if(points.value.length<2)return;
 try{
  const rows=await meterProposalPort.list(props.projectId);
  if(!disposed)proposalRecords.value=rows;
 }catch{if(!disposed)proposalError.value='无法读取已保存的合计方案，请重新打开项目。';}
}
async function showProposal(id:string){
 const ticket=++proposalTicket;
 readingProposal.value=!!id;
 proposalError.value='';
 totalOpened.value=null;
 if(!id)return;
 try{
  const result=await meterProposalPort.read(props.projectId,id);
  if(!disposed&&ticket===proposalTicket)totalOpened.value=result;
 }catch{
  if(!disposed&&ticket===proposalTicket){
   totalOpened.value=null;
   proposalError.value='无法读取这份合计方案，请重新打开后重试。';
  }
 }finally{if(ticket===proposalTicket)readingProposal.value=false;}
}
function openTotalHistory(id:string){historicalProposal.value=id;page.value='PROPOSAL';}
async function adoptTotal(basis:FinancialPerspective){
 if(!canAdoptTotal.value)throw Error('PROJECT_METER_PROPOSAL_SCOPE_CHANGED');
 const adopted=await meterProposalPort.adopt(props.projectId,sources.value,basis,scopeConfirmed.value);
 if(disposed)return;
 proposalRecords.value=[adopted,...proposalRecords.value.filter(row=>row.proposalId!==adopted.proposalId)]
  .sort((a,b)=>b.number-a.number);
 if(adopted.proposalId===currentTotal.value?.proposalId&&proposalError.value)await showProposal(adopted.proposalId);
 return adopted;
}

async function initialize(){
 try{
  if(native){
   const result=await invokeDesktopCommand<MeterScope[]>('list_project_meter_scopes',{projectId:props.projectId});
   if(disposed)return;
   points.value=result;
   if(result.length>1&&!proposalRoute.value&&props.assistantIntake==null){scope.value='TOTAL';page.value='FINANCE';}
  }
  ready.value=true;
  void loadProposalRows();
 }catch{if(!disposed)error.value='未能读取计量点。请检查登录状态后重新打开项目。';}
}
onMounted(initialize);
watch(()=>props.proposalEntry,value=>{proposalRoute.value=value;if(value){if(scope.value==='TOTAL')scope.value=props.projectId;page.value='PROPOSAL';}});
watch([page,ready,points],()=>{if(ready.value)void warmPoints();});
watch(()=>props.parameterRevision,()=>{
 for(const point of points.value){
  const key=cacheKey(point.workspaceId,'BASICS');
  pending.delete(key);results.delete(key);
 }
 if(ready.value)void warmPoints();
});
watch(()=>scope.value==='TOTAL'&&page.value==='PROPOSAL'?(historicalProposal.value||currentTotal.value?.proposalId||''):'',
 id=>{void showProposal(id);});
async function select(next:string,targetPage?:WorkspacePage){
 if(next!=='TOTAL'&&!points.value.some(p=>p.workspaceId===next))return;
 if(operationPending.value)return;
 if(next===scope.value){if(targetPage)page.value=targetPage;return;}
 switching.value=true;
 try{
  if(inner.value&&!(await inner.value.canLeave())||disposed)return;
  proposalRoute.value=null;
  historicalProposal.value='';
  scope.value=next;
  if(next==='TOTAL'){
   page.value=targetPage??'FINANCE';
   for(const point of points.value){
    const key=cacheKey(point.workspaceId,readPage(page.value));
    if(results.get(key)===null)results.delete(key);
   }
   void warmPoints();
  }else if(targetPage)page.value=targetPage;
 }finally{switching.value=false;}
}
let modificationOpening=false;
watch([()=>props.parameterEntry,ready,inner,changing],async([entry,isReady,workspace,busy])=>{
 if(!entry||entry.projectId!==props.projectId||!isReady||busy||modificationOpening)return;
 modificationOpening=true;
 try{
  await select(entry.workspaceId,'ASSUMPTIONS');await nextTick();
  if(props.parameterEntry!==entry||scope.value!==entry.workspaceId||!inner.value||inner.value.$props.projectId!==entry.workspaceId)return;
  if(inner.value.openChangedParameter(entry.parameterKey))emit('parameterOpened');
 }finally{modificationOpening=false;}
},{flush:'post'});
function changePage(value:WorkspacePage){page.value=value;}
async function exportMeterInputs(dialogCurrent:()=>boolean,maxPoints:ProjectInputExportPoints){
 const save=props.inputExport,owner=points.value,context=props.contextKey,parameters=props.parameterRevision;
 if(!save||!owner.length)throw Error('暂无可导出的计量点。');
 const confirmed=confirmedScopeKey.value;
 const current=()=>!disposed&&dialogCurrent()&&confirmedScopeKey.value===confirmed&&points.value===owner&&props.contextKey===context&&props.parameterRevision===parameters;
 if(inner.value&&!(await inner.value.canLeave()))throw Error('请先保存当前计量点资料后重试。');
 if(!current())throw Error('项目计量点已改变，请重新选择。');
 let inputs:ExportMeterRead[];
 try{
  inputs=await Promise.all(owner.map(point=>invokeDesktopCommand<ExportMeterRead>('read_project_meter_scope',
   {projectId:props.projectId,workspaceId:point.workspaceId,page:'EXPORT'})));
  for(const [i,source] of inputs.entries()){
   const key=cacheKey(owner[i]!.workspaceId,'BASICS');
   // The export may arrive before the finance tab has started its BASICS prefetch.
   // Join that read or start it through the same per-meter cache.
   await readPoint(owner[i]!.workspaceId,'BASICS');
   if(!current())throw Error('项目计量点已改变');
   const cached=results.get(key);
   if(cached?.revision===source.revision&&cached.displayBill){
    inputs[i]={...source,displayBill:cached.displayBill,...(cached.load!==undefined?{load:cached.load}:{}),
     ...(cached.completedLoadIndexes?{completedLoadIndexes:cached.completedLoadIndexes}:{})};
   }else{
    inputs[i]=await prepareMeterBasics(source,props.ports).catch(()=>source);
   }
  }
 }catch{throw Error('未能读取所选计量点资料，请检查网络和登录状态后重试。');}
 const first=inputs[0];
 const readRegions=props.ports.readProjectRegions;
 if(first?.countryCode&&first.common.provinceObjectId&&!first.regionLabels?.length&&readRegions){
  first.regionLabels=await readRegions(first.countryCode,first.common.businessMonth).then(rows=>
   [first.common.provinceObjectId,first.common.cityObjectId,first.common.countyObjectId]
    .flatMap(id=>rows.find(region=>region.regionObjectId===id)?.displayName??[])).catch(()=>[]);
 }
 if(!current())throw Error('项目计量点已改变，请重新选择。');
 if(!first)throw Error('暂无可导出的计量点。');
 const meters=inputs.map((point,i)=>meterInputWorkbook([owner[i]!],[point],false));
 if(confirmed){
  if(!scopeConfirmed.value||inputs.some((point,i)=>point.revision!==basicData.value[i]?.revision))
   throw Error('计量资料已变化，请重新核实合计范围。');
  meters.unshift(meterInputWorkbook(owner,inputs,true,scopeConfirmed.value));
 }
 const weather=first.countryCode?await projectWeatherWorkbook(props.ports,
  {...first.common,countryCode:first.countryCode,projectName:first.projectName},first.regionLabels?.join(' / ')??'',
  first.importedClimate,first.weatherReference,first.referenceClimate):null;
 if(!current())throw Error('项目计量点已改变，请重新打开导出。');
 return save({meters,weather},current,maxPoints);
}
async function openProjectSettings(){
 await select(props.projectId);
 await nextTick();
 if(!disposed&&scope.value===props.projectId)inner.value?.openAssistantSettings();
}
async function openManager(){
 formError.value='';deleteTarget.value=null;
 dialog.value?.showModal();
 if(points.value[0]?.number||primaryMeterNumber.value)return;
 try{
  const root=await invokeDesktopCommand<MeterRead>('read_project_meter_scope',
   {projectId:props.projectId,workspaceId:props.projectId,page:'SETTINGS'});
  if(!disposed&&!primaryMeterNumber.value)primaryMeterNumber.value=root.common.meteringPoint?.number??null;
 }catch{
  if(!disposed&&dialog.value?.open&&!formError.value)formError.value='未能读取默认计量点表号。';
 }
}
async function openAdd(){
 changing.value=true;formError.value='';
 try{
  if(inner.value&&!(await inner.value.canLeave()))throw Error('PROJECT_METER_PENDING_SAVE');
  if(disposed)return;
  const root=await invokeDesktopCommand<MeterRead&{countryCode:string}>('read_project_meter_scope',
   {projectId:props.projectId,workspaceId:props.projectId,page:'SETTINGS'});
  if(disposed||!dialog.value?.open)return;
  meterRule.value=null;
  void props.ports.capacityRules?.(root.countryCode).then(rule=>{if(!disposed)meterRule.value=rule;}).catch(()=>{});
  const common=new CouplingSession(root.countryCode).common;
  const {businessMonth,projectType,provinceObjectId,cityObjectId,countyObjectId}=root.common;
  dialog.value.close();
  await nextTick();
  if(!disposed)newMeter.value={...common,businessMonth,projectType,provinceObjectId,cityObjectId,countyObjectId,projectName:root.projectName};
 }catch{
  formError.value='无法读取项目设置。请确认资料已保存后重试。';
 }finally{changing.value=false;}
}
const meterRule=shallowRef<ProjectCapacityRule|null>(null);
function updatePoints(result:MeterScope[]){
 const wasSingle=points.value.length===1;
 for(const point of points.value)if(!result.some(next=>next.workspaceId===point.workspaceId))invalidatePoint(point.workspaceId);
 if(points.value.length===1)invalidatePoint(props.projectId);
 points.value=result;
 if(wasSingle&&result.length>1)void loadProposalRows();
 if(scope.value==='TOTAL'&&result.length===1||scope.value!=='TOTAL'&&!result.some(point=>point.workspaceId===scope.value)){
  proposalRoute.value=null;
  scope.value=result.length>1?'TOTAL':props.projectId;
 }
 void warmPoints();
}
async function add(value:{common:CouplingCommon;models:ModelCode[];loadPolicy?:CurrentLoadPolicy}){
 if(changing.value)return;
 changing.value=true;formError.value='';
 try{
  const {common,models,loadPolicy}=value;
  const result=await invokeDesktopCommand<MeterScope[]>('add_project_meter_scope',{projectId:props.projectId,setup:{common,models,loadPolicy}});
  if(disposed)return;
  updatePoints(result);newMeter.value=null;
 }catch{
  if(!disposed)formError.value='未能新增计量点。请核对用能设置后重试。';
 }finally{changing.value=false;}
}
async function selectAssistantBillMeter(archive:BillZipMeter,bindNewEmptyRoot=false,confirmedBusinessMonth?:string){
 if(!native||!ready.value||operationPending.value)return '请等待项目和计量点加载后重试。';
 changing.value=true;
 try{
  if(inner.value&&!(await inner.value.canLeave())||disposed)return '请保存当前计量点资料后重试。';
  const root=await invokeDesktopCommand<MeterRead&{countryCode:string}>('read_project_meter_scope',
   {projectId:props.projectId,workspaceId:props.projectId,page:'SETTINGS'});
  if(disposed)return '项目已切换，请重新核对账单。';
   const emptyNewRoot=bindNewEmptyRoot&&points.value.length===1&&!points.value[0]?.number&&!root.common.meteringPoint?.number;
   const destination=billZipDestination(archive,{...root.common,countryCode:root.countryCode,
    ...(emptyNewRoot&&confirmedBusinessMonth?{businessMonth:confirmedBusinessMonth}:{})},points.value,root.common.meteringPoint?.number);
  if(!destination)return '当前项目的账单窗口未覆盖所选账期，请核对业务起点。';
  let workspaceId=destination.workspaceId;
   if(!workspaceId&&emptyNewRoot)workspaceId=props.projectId;
  if(!workspaceId){
   const updated=await invokeDesktopCommand<MeterScope[]>('add_project_meter_scope',{projectId:props.projectId,number:archive.number});
   if(disposed)return '项目已切换，请重新核对账单。';
   updatePoints(updated);
   workspaceId=updated.find(point=>point.number===archive.number)?.workspaceId??null;
  }
  if(!workspaceId)return '未找到对应计量点，请检查计量点管理。';
  if(workspaceId!==scope.value){
   proposalRoute.value=null;
   historicalProposal.value='';
   scope.value=workspaceId;
  }
  return '';
 }catch{
  return '未能打开账单所属计量点，请核对项目和计量点后重试。';
 }finally{changing.value=false;}
}
type MeterLoadSetup=(NonNullable<Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantMeterLoad']>[2]>&{modelInputs?:ProjectAiSeed['modelInputs']})|undefined;
async function waitForMeterLoad<T>(read:()=>T|undefined,current:()=>boolean):Promise<T>{
 const deadline=Date.now()+5*60*1000;
 while(!disposed&&current()&&Date.now()<deadline){
  const value=read();
  if(value!==undefined)return value;
  await new Promise<void>(resolve=>setTimeout(resolve,150));
 }
 throw Error(disposed||!current()?'项目已切换，已保存的测算可在原项目继续查看。':'计量点准备或测算超时，请回到项目查看当前进度。');
}
async function adoptAssistantBillBatch(
 confirmations:readonly BillZipConfirmation[],newProject:boolean,current:()=>boolean,
 completed:(confirmation:BillZipConfirmation)=>void,progress:(message:string)=>void,
 onMismatch?:(number:string,months:readonly string[])=>void,
 deferSimulation?:(number:string)=>boolean,
){
 const projectId=props.projectId;
 const touWarnings=new Set<string>();
 const noteTou=(row:BillZipConfirmation,months:readonly string[])=>{if(months.length)onMismatch?.(row.meter.number,months);if(months.length)touWarnings.add(`计量点 ${row.ordinal}：${months.join('、')}`);};
 const check=()=>{if(disposed||!current()||props.projectId!==projectId)throw Error('项目或资料已变化，已保存部分仍保留。');};
 await waitForMeterLoad(()=>ready.value?true:undefined,current);check();
 const number=(point:MeterScope)=>point.ordinal===1?primaryMeterNumber.value??point.number:point.number;
 const destination=(row:BillZipConfirmation)=>{
  const matches=points.value.filter(point=>billZipMatchesMeter(row.meter,number(point)));
  if(matches.length>1||matches[0]&&confirmations.filter(other=>billZipMatchesMeter(other.meter,number(matches[0]!))).length>1)throw Error('计量点完整编号存在多个对应，请先在计量点管理中确认。');
  return matches[0]??(newProject&&row===confirmations[0]&&points.value.length===1&&!number(points.value[0]!)?points.value[0]:undefined);
 };
 for(const row of confirmations)destination(row);
 const read=async(row:BillZipConfirmation)=>{
  const point=destination(row);if(!point)return null;
  const value=await invokeDesktopCommand<MeterRead>('read_project_meter_scope',{projectId,workspaceId:point.workspaceId,page:'BASICS'});
  check();return value;
 };
 await adoptBillBatch(confirmations,{
  current:()=>!disposed&&current()&&props.projectId===projectId,
  persisted:async row=>{
    const saved=await read(row);
    if(saved?.bill){const adoption=adoptBillZipRows(saved.bill,row.meter);if(adoption)noteTou(row,adoption.rows.filter(r=>r.requiresTouReview).map(r=>r.month));}
    return !!saved&&savedBillBatchPoint(saved,row,newProject?explicitArchivePvInputs(row.settings,row.settings.models??saved.models):{});
  },
  adopt:async row=>{
   check();progress('正在采用计量点 '+row.ordinal+' 的账单资料（第 '+(confirmations.indexOf(row)+1)+' / '+confirmations.length+' 份）…');
   const before=await read(row);check();
   if(!newProject&&!primaryMeterNumber.value&&!points.value[0]?.number)throw Error('当前项目的首个计量点尚未关联表号，请先在计量点管理中确认。');
   const adoption=before?.bill&&adoptBillZipRows(before.bill,row.meter);
   if(before?.bill&&adoption&&recordedBillArchiveConflicts(before.bill,row.meter,adoption).length)throw Error(`计量点 ${row.ordinal} 与已有实录不同，请核对差异后补录。`);
   const expected=destination(row)?.workspaceId;
   const error=await selectAssistantBillMeter(row.meter,newProject&&row===confirmations[0],row.settings.businessMonth);check();if(error)throw Error(error);
   const target=scope.value;
   if(expected&&target!==expected)throw Error('计量点对应关系已变化，请重新核对。');
   if(target==='TOTAL'||!points.value.some(point=>point.workspaceId===target))throw Error('未找到对应的计量点。');
   const child=await waitForMeterLoad(()=>{
    const child=inner.value,state=child?.assistantState();
    return child?.$props.projectId===target&&state&&!state.busy?child:undefined;
   },()=>current()&&scope.value===target);check();
   const fresh=await read(row);check();
   const initializeRoot=newProject&&target===projectId&&!before?.common.meteringPoint?.number;
   if(!initializeRoot&&fresh?.common.businessMonth!==row.settings.businessMonth)throw Error('该计量点的业务月份与本批不同，请在计量点管理中核对。');
   // Every point in this new project gets the explicit PV inputs. Only its
   // first, empty scope may be initialized as the project root.
   const settingsError=await child.applyAssistantBillSettings(row,initializeRoot,newProject,deferSimulation?.(row.meter.number)??false);
   check();if(scope.value!==target||inner.value!==child)throw Error('计量点已切换。');if(settingsError)throw Error(settingsError);
   await waitForMeterLoad(()=>{const state=child.assistantState();return state&&!state.busy?state:undefined;},()=>current()&&scope.value===target&&inner.value===child);
   check();
   const applied=child.applyAssistantBillArchive(row.meter,true);if(applied.error)throw Error(applied.error);
    noteTou(row,applied.touReview??[]);
   await nextTick();check();
   // Applying a bill can start the expert load preparation. Leaving here
   // would retire that read and save a bill without its permitted simulation.
   await waitForMeterLoad(()=>{
    const state=child.assistantState();
    return state&&!state.busy?state:undefined;
   },()=>current()&&scope.value===target&&inner.value===child);
   check();
   if(!await child.canLeave())throw Error('账单保存未完成，请重试。');
   check();if(scope.value!==target||inner.value!==child)throw Error('计量点已切换。');
  },
  completed:row=>{check();completed(row);},
 });
 check();if(points.value.length>1)await select('TOTAL');check();
 return [...touWarnings];
}
async function screenAssistantBillLoads(numbers:readonly string[],businessMonth:string,current:()=>boolean,only?:string){
 const projectId=props.projectId;
 const check=()=>{if(disposed||!current()||props.projectId!==projectId)throw Error('项目已切换。');};
 const pointsForScreen=points.value.map(point=>({...point,number:point.ordinal===1?primaryMeterNumber.value??point.number:point.number}));
 const ids=loadBatchDestinations(numbers.map(number=>({number})),pointsForScreen);
 if(!ids)throw Error('计量点归属已变化，请回到原项目查看资料。');
 const items=[];
 for(const [index,workspaceId] of ids.entries()){
  if(only!==undefined&&numbers[index]!==only)continue;
  const stored=await invokeDesktopCommand<MeterRead&{countryCode:string}>('read_project_meter_scope',{projectId,workspaceId,page:'BASICS'});
  check();
  if(!stored.bill||stored.common.meteringPoint?.number!==numbers[index]||stored.common.businessMonth!==businessMonth)
   throw Error('账单资料已变化，请回到原项目查看资料。');
  const result=await screenBillLoad({
   common:{...stored.common,projectName:stored.projectName,countryCode:stored.countryCode},
   models:stored.models,modelInputs:stored.modelInputs??{},economicProfiles:{},references:{},
   bill:stored.bill,load:null,climate:null,evaluation:stored.evaluation??{operatingYears:null,discountRate:null},
  },props.ports);
  check();
  items.push({ordinal:pointsForScreen.find(point=>point.workspaceId===workspaceId)!.ordinal,...result});
 }
 return items;
}
const savedBillScreen=shallowRef<Awaited<ReturnType<typeof screenAssistantBillLoads>>|null>(null);
const readingBillScreen=ref(false),billScreenError=ref('');
const canReadBillScreen=computed(()=>import.meta.env.VITE_YHC_ARCHIVE_PLAN_PILOT==='1'&&
 !props.assistant&&scope.value==='TOTAL'&&page.value==='BASICS'&&points.value.length>1&&
 basicData.value[0]?.models.includes('PV')&&basicData.value[0]?.models.includes('STORAGE')&&
 basicData.value.every(point=>point?.bill?.months.some(row=>row.reportedTotalKwh!=null)));
watch(basicData,()=>{savedBillScreen.value=null;});
async function readSavedBillScreen(){
 const root=basicData.value[0];
 if(!root||!canReadBillScreen.value||readingBillScreen.value||operationPending.value)return;
 const owner=props.contextKey,revision=basicData.value.map(point=>point?.revision).join(',');
 const current=()=>!disposed&&owner===props.contextKey&&scope.value==='TOTAL'&&
  revision===basicData.value.map(point=>point?.revision).join(',');
 const numbers=points.value.map(point=>point.ordinal===1?primaryMeterNumber.value??point.number:point.number);
 if(numbers.some(number=>!number))return;
 readingBillScreen.value=true;billScreenError.value='';
 try{
  const result=await screenAssistantBillLoads(numbers as string[],root.common.businessMonth,current);
  if(current())savedBillScreen.value=result;
 }catch{if(current())billScreenError.value='暂时未读到初筛结果，原账单仍可查看。';}
 finally{readingBillScreen.value=false;}
}
const tiltDialog=ref<HTMLDialogElement>();
const tiltScope=shallowRef<readonly string[]>();
const batchTilt=ref('');
const validBatchTilt=computed(()=>/^\d{1,3}(?:\.\d{1,4})?$/.test(batchTilt.value)&&Number(batchTilt.value)<=180);
let tiltAnswer:{value:string|null}|undefined;
async function confirmMissingTilt(numbers:string[],current:()=>boolean){
 if(tiltScope.value)throw Error('另一批资料正在确认。');
 tiltScope.value=numbers;
 batchTilt.value='';
 try{
  await nextTick();
  tiltDialog.value?.showModal?.();
  const reply=await waitForMeterLoad(()=>tiltAnswer,current);
  return reply.value;
 }finally{
  tiltDialog.value?.close?.();
  tiltAnswer=undefined;tiltScope.value=undefined;batchTilt.value='';
 }
}
function answerTilt(apply:boolean){
 if(!tiltScope.value||tiltAnswer||apply&&!validBatchTilt.value)return;
 tiltAnswer={value:apply?batchTilt.value:null};
}
async function runAssistantMeterLoads(
 batch:LoadArchiveBatch|null, setup:MeterLoadSetup, bills:readonly MeterBillMatch[],
 current:()=>boolean, progress:(message:string)=>void,requireMeasured=false,
 pilot?:{rounds?:number;meters:readonly {number:string;billMonths:readonly string[];scheduleMismatch?:readonly string[]}[];measuredOnly?:boolean;businessMonth:string;mode:'MEASURED'|'EXPERT_CHECK';firstProposal?:{modelInputs:ProjectAiSeed['modelInputs']}},
):Promise<MeterBatchResult>{
 const check=()=>{if(disposed||!current())throw Error('项目已切换。');};
 await waitForMeterLoad(()=>ready.value?true:undefined,current);
 const projectId=props.projectId;
 const root=setup?null:await invokeDesktopCommand<MeterRead>('read_project_meter_scope',{projectId,workspaceId:projectId,page:'SETTINGS'});
 check();
 if((requireMeasured||pilot&&batch)&&(!batch||batch.meters.length<(pilot?1:2)||batch.meters.some(m=>m.missingHours!==0||m.hourly.timestamps.length!==8760||
    m.hourly.origin==='GENERATED'||m.hourly.requiresConfirmation||m.hourly.series.load_kw?.length!==8760||
    m.hourly.series.load_kw.some(value=>value===null))))throw Error('需要为每个计量点提供完整、独立的实测负荷。');
 const existing=points.value.map(point=>point.ordinal===1
  ?{...point,number:point.number??root?.common.meteringPoint?.number??null}:point);
 let matched:string[]|null=null;
 if(batch&&!setup&&!pilot){
  matched=loadBatchDestinations(batch.meters,existing);
  if(!matched)throw Error('压缩包的完整表计资产编号须与当前项目的全部计量点一致。可在未进入项目的 AI 对话中新建项目。');
 }
 const pilotIds=pilot?loadBatchDestinations(pilot.meters,existing):null;
 if(pilot&&(setup||!pilotIds||pilot.meters.length<2||
    (batch&&new Set(batch.meters.map(m=>m.number)).size!==batch.meters.length)||(pilot.mode==='MEASURED')!==!!batch||
    (batch&&batch.meters.some(meter=>!pilot.meters.some(expected=>expected.number===meter.number)))))
   throw Error('确认的计量点范围已变化，本次未测算。');
 const byNumber=new Map(batch?.meters.map(m=>[m.number,m]));
 const inputs=pilot?pilot.meters.map(({number})=>byNumber.get(number)??{number,hourly:null,missingHours:0})
  :batch?.meters??existing.map(point=>({number:point.number??'',hourly:null,missingHours:0}));
 const billsByNumber=new Map(bills.map(match=>[match.meterNumber,match.bill]));
 if(bills.some(match=>!inputs.some(meter=>meter.number===match.meterNumber)))throw Error('账单所属计量点已变化，请重新发送资料。');
 const meters:MeterBatchResult['meters']=[];
 const blocked:NonNullable<MeterBatchResult['blocked']>=[];
 // The batch and its scope live only for this invocation. Never share a prior
 // meter's observed geometry, an inferred angle, or a declined confirmation.
 let confirmedTilt:string|null|undefined;
 for(const [index,meter] of inputs.entries()){
  check();
  let id=pilotIds?.[index]??matched?.[index]??(!batch?existing[index]?.workspaceId:points.value.find(point=>
   point.number===meter.number||point.ordinal===1&&primaryMeterNumber.value===meter.number)?.workspaceId);
  if(!id&&index===0&&setup&&!points.value[0]?.number)id=projectId;
  if(!id&&setup){
   const updated=await invokeDesktopCommand<MeterScope[]>('add_project_meter_scope',{projectId,number:meter.number});
   check();
   updatePoints(updated);
   id=updated.find(point=>point.number===meter.number)?.workspaceId;
  }
  if(!id)throw Error('未能找到对应的计量点。');
  const bill=billsByNumber.get(meter.number);
  const point=points.value.find(point=>point.workspaceId===id);
  const name=meterLabel({ordinal:point?.ordinal??index+1,number:meter.number||null});
  const label=`第 ${index+1} / ${inputs.length} 个计量点 · ${name}`;
  if(pilot?.measuredOnly&&!meter.hourly){
   blocked.push({label:name,reason:'缺本表独立完整实测，已保存账单，未用模拟替代。'});continue;
  }
  const missing=meter.missingHours>0?`，${meter.missingHours} 个缺失小时将模拟补齐`:'';
  progress(`${label} · 正在准备测算资料${missing}…`);
  await select(id);
  await nextTick();
  if(scope.value!==id)throw Error('未能切换到对应计量点，请检查保存状态。');
  const child=await waitForMeterLoad(()=>{
   const workspace=inner.value,state=workspace?.assistantState();
   return state&&!state.busy?workspace??undefined:undefined;
  },current);
  try{
   const before=child.assistantState();
   // On retry a current measured result still has to pass the persisted series comparison below.
   if(meter.hourly&&!(pilot&&before?.result&&before.resume?.usesCurrentInput&&before.loadOrigin!=='GENERATED'))
    await child.applyAssistantMeterLoad(meter.number,meter.hourly,setup);
   const readState=()=>waitForMeterLoad(()=>{
    const state=child.assistantState();
    return state&&!state.busy?state:undefined;
   },current);
   let state=await readState();
   if(pilot){
    check();
    const selected=pilot.meters.find(expected=>expected.number===meter.number);
    if(scope.value!==id||inner.value!==child||state.meterNumber!==meter.number||
      state.businessMonth!==pilot.businessMonth||!selected?.billMonths.length||
      selected.billMonths.some(month=>!state.billMonths.includes(month)))
        throw Error('本表账期或已采用资料已变化，请在专家模式核对。');
    if(!meter.hourly&&state.loadOrigin!=='GENERATED')
      throw Error(state.failure||state.issues?.join('、')||'专家模式未形成可采用的模拟负荷，请核对本表的电量、排班和电价。');
   }
   if(bill){
    progress(`${label} · 正在采用 ${bill.months.length} 个月账单${missing}…`);
    const adopted=child.applyAssistantBillArchive(bill,true);
    if(adopted.error)throw Error(adopted.error);
    await nextTick();
    state=await readState();
    if(state.failure)throw Error(state.failure);
    if(!await child.canLeave())throw Error('账单保存未完成，请重试。');
    state=await readState();
    if(bill.months.some(row=>!state.billMonths.includes(row.month)))throw Error('账单月份尚未全部采用，请重试。');
   }
   if((requireMeasured||pilot)&&meter.hourly){
    const saved=await invokeDesktopCommand<MeterRead>('read_project_meter_scope',{projectId,workspaceId:id,page:'BASICS'});
    check();
    const adopted=saved.load,expected=meter.hourly;
    if(scope.value!==id||inner.value!==child||!adopted||adopted.origin==='GENERATED'||saved.common.meteringPoint?.number!==meter.number||
       adopted.timestamps.length!==expected.timestamps.length||adopted.timestamps.some((time,index)=>
       time!==expected.timestamps[index]||adopted.series.load_kw?.[index]!==expected.series.load_kw![index]))
      throw Error('计量点实测负荷尚未保存或已变化，本次未测算。');
   }
   if(!state.result){
    progress(`${label} · 正在采用默认档位并测算…`);
    let choices:ReturnType<typeof firstProposalDefaults>|undefined;
    const first=pilot?.firstProposal??(setup?.modelInputs?{modelInputs:setup.modelInputs}:undefined);
    if(first){
     if(!firstProposalDefaults(state.capacityGroups??[],first.modelInputs)&&!state.recommendation?.busy)await child.prepareAssistantRecommendations();
     state=await waitForMeterLoad(()=>{
      const currentState=child.assistantState();
      return currentState&&!currentState.busy&&!currentState.recommendation?.busy?currentState:undefined;
     },current);
     check();if(scope.value!==id||inner.value!==child)throw Error('计量点已切换。');
     if(pilot?.firstProposal&&state.requiredPvTilt){
      if(!assistantCanAsk(pilot.rounds??0))throw Error('已达两次确认上限，请在专家模式补充本表安装倾角。');
      if(confirmedTilt===undefined){
       const scopeNumbers=inputs.slice(index).filter(item=>
        !pilot.measuredOnly||item.hourly
       ).map(item=>item.number);
       progress('请一次确认本批缺少安装倾角的计量点。');
       confirmedTilt=null;
       confirmedTilt=await confirmMissingTilt(scopeNumbers,current);
      }
      check();
      if(scope.value!==id||inner.value!==child||child.assistantState()?.revision!==state.revision)throw Error('确认期间计量点资料已变化。');
      if(confirmedTilt===null)throw Error('缺少光伏安装倾角，已保留本表资料。');
      progress(label+' · 正在按已确认的安装倾角读取推荐…');
      if(!await child.completeMeterTilt(confirmedTilt))throw Error('安装倾角未能采用，请核对本表资料。');
      state=await readState();
      if(!firstProposalDefaults(state.capacityGroups??[],first.modelInputs)){
       await child.prepareAssistantRecommendations();
       state=await readState();
      }
      check();if(scope.value!==id||inner.value!==child)throw Error('计量点已切换。');
     }
     choices=firstProposalDefaults(state.capacityGroups??[],first.modelInputs);
     if(choices&&pilot)progress(label+' · 正在按可用档位测算'+(meter.hourly?'（独立实测）':'（账单与专家规则模拟）')+'…');
     if(!choices)throw Error('专家模式未生成可采用的默认推荐档位。');
    }
    if(!state.ready)throw Error(state.failure||state.issues?.join('、')||'缺少适用的地区资料或模型参数。');
    const capacities=manualIntakeValues(setup?.models??['PV','STORAGE'],first?.modelInputs);
    if(!child.assistantReview(state.revision,choices??undefined,...(Object.keys(capacities).length?[capacities]:[])))throw Error('未能启动测算。');
    state=await waitForMeterLoad(()=>{
     const state=child.assistantState();
     if(state&&!state.busy&&state.failure)throw Error(state.failure);
     if(state&&!state.busy&&state.result)return state;
    },current);
   }
   check();if(scope.value!==id||inner.value!==child)throw Error('计量点已切换。');
   if(!state.result||pilot&&!state.resume?.usesCurrentInput)throw Error('尚未保存当前资料对应的测算结果。');
   const resultRow={number:meter.number,label:name,...(pilot?{source:meter.hourly?'MEASURED' as const:'GENERATED' as const}:{}),version:state.result.version,billMonths:state.billMonths,rows:state.result.metrics};
   if(pilot||inputs.length>1){
    const resultIndex=meters.push(resultRow)-1;
    await waitForMeterLoad(()=>{
     const next=child.assistantState();
     if(child.dailyStorageProposalFailed())throw Error('测算已保存，方案列表暂未读到。');
     return next?.resume?.proposalsLoaded&&!next.busy?true:undefined;
    },current);
    check();if(scope.value!==id||inner.value!==child)throw Error('计量点已切换。');
    const saved=await child.saveDailyStorageProposal({workspaceId:id,projectVersionId:resultRow.version,draftRevision:state.revision});
    check();if(scope.value!==id||inner.value!==child)throw Error('计量点已切换。');
    if(!saved){blocked.push({label:name,reason:'测算已保存，逐表方案未保存。'});continue;}
    meters[resultIndex]={...resultRow,proposalId:saved.proposalId,ordinal:point?.ordinal??index+1};
   }else meters.push(resultRow);
  }catch(cause){
   const reason=cause instanceof Error?cause.message:'处理未完成。';
   if(!pilot)throw Error(`${label} · ${reason}`);
   check();if(scope.value!==id||inner.value!==child)throw Error('计量点已切换。');
   blocked.push({label:name,reason});
  }
 }
 check();
 // Bills and distinct identifiers establish per-meter ownership, not the
 // non-overlap of consumption boundaries. Leave financial aggregation to the existing
 // expert operation instead of silently including parent/sub-meter duplicates.
 if(pilot||inputs.length>1)return {rows:[],meters,individualOnly:true,blocked};
 progress('正在采用已保存的测算结果并生成方案…');
 await inner.value?.openStorageProposal();
 if(!inner.value?.hasAdoptedProposal())throw Error('测算已保存，方案保存未完成。');
 return {rows:[],meters};
}
async function openArchivePointProposal(ordinal:number,proposalId:string,current:()=>boolean){
 await waitForMeterLoad(()=>ready.value?true:undefined,current);
 const point=points.value.find(row=>row.ordinal===ordinal);
 if(!point||!current())return;
 await select(point.workspaceId,'PROPOSAL');
 const child=await waitForMeterLoad(()=>inner.value?.$props.projectId===point.workspaceId&&
  inner.value.assistantState()&&!inner.value.assistantState()?.busy?inner.value:undefined,
  ()=>current()&&scope.value===point.workspaceId);
 if(current())await child.openSavedMeterProposal(proposalId);
}
async function openMeterLoadProposal(proposalId?:string){
 if(proposalId&&props.assistant){
  assistantTotalPreview.value=true;
  await Promise.all([showProposal(proposalId),readPoint(props.projectId,'BASICS')]);
 }else if(proposalId){
  await select('TOTAL');
  if(scope.value==='TOTAL')openTotalHistory(proposalId);
 }else await inner.value?.openStorageProposal();
}
async function removeMeter(){
 const point=deleteTarget.value;
 if(!point||changing.value)return;
 changing.value=true;formError.value='';
 try{
  if(inner.value&&!(await inner.value.canLeave()))throw Error('PROJECT_METER_PENDING_SAVE');
  if(disposed)return;
  const result=await invokeDesktopCommand<MeterScope[]>('remove_project_meter_scope',
   {projectId:props.projectId,workspaceId:point.workspaceId});
  if(!disposed){updatePoints(result);deleteTarget.value=null;}
 }catch{
  if(!disposed)formError.value='未能删除该计量点。请确认资料已保存后重试。';
 }finally{changing.value=false;}
}
// On the web a project has one metering point and names none.
const isCurrentScope=(value:string|undefined)=>value===scope.value||!native&&value===undefined;
defineExpose({
 screenAssistantBillLoads,
 canLeave:()=>changing.value?Promise.resolve(false):inner.value?.canLeave()??Promise.resolve(true),
 runToken:()=>inner.value?.runToken()??null,
 assistantState:(includeDetails=false)=>inner.value?.assistantState(includeDetails)??null,
 readAssistantSavedResult:()=>inner.value?.readAssistantSavedResult()??Promise.resolve(null),
 assistantMeterState:()=>{
  if(!native||!ready.value)return null;
  const rootNumber=scope.value===props.projectId?inner.value?.assistantState()?.meterNumber??null:null;
  return {points:points.value.map(point=>point.ordinal===1&&!point.number?{...point,number:primaryMeterNumber.value??(point.workspaceId===props.projectId?rootNumber:null)}:point),scope:scope.value,busy:operationPending.value,factoryWorkspace:null};
 },
 selectAssistantMeter:select,
 openMeterOverview:(view:'BASICS'|'ASSUMPTIONS')=>select('TOTAL',view),
 openAssistantMeterManager:openManager,
 readAssistantBillDetails:(kind:BillDetailKind)=>inner.value?.readAssistantBillDetails(kind),
 assistantReview:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['assistantReview']>)=>inner.value?.assistantReview(...args)??false,
  assistantParameterEdit:(message:string)=>changing.value?null:inner.value?.assistantParameterEdit?.(message)??null,
  prepareAssistantParameterValue:(meterScope:string|undefined,key:string,inputText:string)=>isCurrentScope(meterScope)&&!changing.value?inner.value?.prepareAssistantParameterValue(key,inputText)??{message:'请等待项目资料加载。'}:{message:'请先选择要调整的计量点。'},
  applyAssistantWindMechanism:(meterScope:string|undefined,...args:Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantWindMechanism']>)=>
   isCurrentScope(meterScope)&&!changing.value?inner.value?.applyAssistantWindMechanism(...args)??Promise.resolve(false):Promise.resolve(false),
 applyAssistantParameterEdit:(meterScope:string|undefined,...args:Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantParameterEdit']>)=>
  isCurrentScope(meterScope)&&!changing.value?inner.value?.applyAssistantParameterEdit?.(...args)??Promise.resolve(false):Promise.resolve(false),
 prepareAssistantRecommendations:()=>inner.value?.prepareAssistantRecommendations?.(),
 readProjectResultTarget:(version:string)=>{
  if(changing.value||scope.value==='TOTAL')return null;
  const saved=inner.value?.readProjectResultTarget(version);
  return saved&&saved.workspaceId===scope.value?{...saved,projectId:props.projectId}:null;
 },
 readSavedProjectResult:(version:string)=>{
  if(changing.value||scope.value==='TOTAL')return null;
  const saved=inner.value?.readSavedProjectResult(version);
  return saved&&saved.workspaceId===scope.value?{...saved,projectId:props.projectId}:null;
 },
 readSavedDailyTrialProposal:(version:string)=>scope.value===props.projectId&&!changing.value?inner.value?.readSavedDailyTrialProposal(version):null,
 prepareAssistantH5:(version:string)=>inner.value?.prepareAssistantH5(version),
 assistantH5State:()=>inner.value?.assistantH5State()??null,
 retryAssistantH5:()=>inner.value?.retryAssistantH5(),
 exportAssistantH5:()=>inner.value?.exportAssistantH5(),
 prepareAssistantRun:()=>inner.value?.prepareAssistantRun()??Promise.resolve(),cancelProjectWork:()=>inner.value?.cancelProjectWork(),
 applyAssistantProjectSettings:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantProjectSettings']>)=>
  inner.value?.applyAssistantProjectSettings(...args)??Promise.resolve('请先等待项目资料加载。'),
 applyAssistantStorageInputs:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantStorageInputs']>)=>
  inner.value?.applyAssistantStorageInputs(...args)??Promise.resolve('请先等待项目资料加载。'),
 applyAssistantMeterLoad:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantMeterLoad']>)=>{if(!inner.value)throw Error('请等待项目资料加载。');return inner.value.applyAssistantMeterLoad(...args);},
 applyAssistantBillSettings:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantBillSettings']>)=>
  inner.value?.applyAssistantBillSettings(...args)??Promise.resolve('请先等待项目资料加载。'),
 applyAssistantBillArchive:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantBillArchive']>)=>
  inner.value?.applyAssistantBillArchive(...args)??{error:'请先等待项目资料加载。'},
 openAssistantOutput:()=>inner.value?.openAssistantOutput()??false,
 openAssistantInputExport:(version:string)=>!changing.value&&inner.value?.openAssistantInputExport(version)===true,
 exportAssistantProposal:(version:string,format:'WORD'|'PDF'|'PPT'|'EXCEL')=>!changing.value?inner.value?.exportAssistantProposal(version,format):undefined,
 openAssistantSection:(section:WorkspacePreviewSection)=>inner.value?.openAssistantSection(section),
 dailyStorageProposalFailed:()=>inner.value?.dailyStorageProposalFailed()??false,
 saveDailyStorageProposal:()=>scope.value===props.projectId&&!changing.value?inner.value?.saveDailyStorageProposal():undefined,
 openStorageProposal:()=>inner.value?.openStorageProposal(),
 hasAdoptedProposal:()=>inner.value?.hasAdoptedProposal()??false,
 openAssistantSettings:()=>inner.value?.openAssistantSettings(),
 selectAssistantBillMeter,
 runAssistantMeterLoads,adoptAssistantBillBatch,openMeterLoadProposal,openArchivePointProposal,
 openAssistantWorkbook:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['openAssistantWorkbook']>)=>inner.value?.openAssistantWorkbook(...args)??(!inner.value?'请选择一个计量点并等待资料加载。':undefined),
  reviewAssistantWorkbook:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['reviewAssistantWorkbook']>)=>{if(changing.value||!inner.value)throw Error('请选择一个计量点并等待资料加载。');return inner.value.reviewAssistantWorkbook(...args);},
  applyAssistantWorkbook:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['applyAssistantWorkbook']>)=>{if(changing.value||!inner.value)throw Error('请选择一个计量点并等待资料加载。');return inner.value.applyAssistantWorkbook(...args);},
 openAssistantBill:(...args:Parameters<InstanceType<typeof ProjectWorkspace>['openAssistantBill']>)=>
  inner.value ? inner.value.openAssistantBill(...args) : args[0]?'请先打开对应计量点并等待资料加载。':undefined,
});
</script>
<template>
 <div v-if="!ready&&!assistant" class="coupling-workspace project-mode">
  <p class="meter-loading" :role="error?'alert':'status'">{{error||'加载中…'}}</p>
  <ProjectRooftopVisual v-if="!error&&page==='BASICS'" :project-id="projectId" project-name="当前项目" opening />
 </div>
 <template v-else-if="ready">
  <section v-if="canReadBillScreen" class="meter-loading" aria-label="逐表负荷初筛">
   <button type="button" data-saved-bill-screen :disabled="readingBillScreen||operationPending" @click="readSavedBillScreen">
    {{readingBillScreen?'正在逐表初筛…':'逐表负荷初筛'}}
   </button>
   <p v-if="billScreenError" role="status">{{billScreenError}}</p>
   <template v-if="savedBillScreen">
    <p v-for="item in savedBillScreen" :key="item.ordinal">
     计量点 {{item.ordinal}}：{{item.months.length}} 个账期，票面总电量 {{item.totalKwh??'—'}} kWh<span v-if="item.peakKw!==null">，估算峰值 {{item.peakKw}} kW</span>。
    </p>
    <p>估算使用各表账单总电量和生产排班，不分摊全厂曲线；本页不含结算收益。</p>
   </template>
  </section>
  <ProjectMeterTotals v-if="scope==='TOTAL'&&!assistant" :project-id="projectId" :sources="sources"
    :scope-confirmed="scopeConfirmed" @confirm-scope="confirmScope"
    :saved-metrics="currentTotal?(currentTotal.display[0]?.totalMetrics??'HISTORICAL'):null" :page="page" :points="points" :data="data" :analysis-data="analysisData" :analysis-busy="analysisBusy" :busy="busy" :switching="operationPending" @open-meter="select" @page="changePage" @project-settings="openProjectSettings">
   <template v-if="hasMultiExport" #input-export><button type="button" class="meter-export-trigger" data-export-inputs aria-haspopup="dialog" :disabled="operationPending" @click="meterExportOpen=true">导出基础数据</button></template>
   <template #meter-bar><ProjectMeterBar :points="points" :scope="scope" :busy="operationPending" @select="select" @manage="openManager"/></template>
   <template #saved-proposals>
    <SavedProposalBar :items="proposalRows" @open="openTotalHistory"/>
    <p v-if="proposalError" role="alert">{{proposalError}}</p>
   </template>
   <template #proposal>
    <p v-if="proposalError" role="alert">{{proposalError}}</p>
    <p v-else-if="readingProposal" role="status">正在读取已保存的合计方案…</p>
    <ProposalOutputPage v-if="basicData[0]" :project-id="projectId" :country-code="basicData[0].countryCode??'CN'"
     :project-name="basicData[0].projectName" :context-key="contextKey" :account-id="proposalAccountId??null"
     :draft-months="[]" :candidate="null" :opened="null" :history="!!historicalProposal"
     :pending="readingProposal" basis="INVESTOR" :meter="{opened:shownProposal,confirmedSources,ready:canAdoptTotal,hint:proposalHint,adopt:async basis=>{await adoptTotal(basis)}}"
     :back-to-draft="()=>{historicalProposal=''}">
     <template #meter-bar><ProjectMeterBar :points="points" :scope="scope" :busy="operationPending" @select="select" @manage="openManager"/></template>
    </ProposalOutputPage>
   </template>
  </ProjectMeterTotals>
  <ProjectWorkspace v-else-if="scope!=='TOTAL'" v-bind="props" :key="scope" ref="inner" :project-id="scope" :created-at="initialRoot?createdAt:undefined"
   :initial-draft="initialRoot?initialDraft:undefined" :newly-created="initialRoot&&newlyCreated===true" :additional-meter="additional" :meter-ordinal="meterOrdinal" :shared-project="points.length>1"
   :proposal-entry="initialRoot?proposalRoute:null" :meter-page="page" :meter-opening="meterOpening" :meter-reports="points.length>1?meterReports(scope):undefined" :assistant-intake="initialRoot?assistantIntake:null" :background-assistant="backgroundAssistant" :input-export="hasMultiExport?undefined:inputExport"
   @page-change="changePage" @saved="(name,state,stamp)=>onSaved(scope,name,state,stamp)"
   @name-change="name=>{if(initialRoot)emit('nameChange',name)}" @country-change="country=>emit('countryChange',country)"
   @proposal-count="onProposalCount" @removed="emit('removed')" @back="emit('back')">
   <template v-if="native&&!assistant" #meter-bar><ProjectMeterBar :points="points" :scope="scope" :busy="operationPending" @select="select" @manage="openManager"/></template>
   <template v-if="hasMultiExport" #input-export><button type="button" class="meter-export-trigger" data-export-inputs aria-haspopup="dialog" :disabled="operationPending" @click="meterExportOpen=true">导出基础数据</button></template>
   <template v-if="native" #meter-management><button type="button" class="bill-meter-management" aria-haspopup="dialog" :disabled="operationPending" @click="openManager">计量点管理</button></template>
  </ProjectWorkspace>
 </template>
 <WorkspacePreviewDialog v-if="assistant" :open="assistantTotalPreview" title="计量点合计方案" @request-close="assistantTotalPreview=false">
  <template v-if="assistantTotalPreview">
   <p v-if="proposalError" role="alert">{{proposalError}}</p>
   <p v-else-if="!totalOpened||!basicData[0]" role="status">正在读取已保存的合计方案…</p>
   <ProposalOutputPage v-else :project-id="projectId" :country-code="basicData[0].countryCode??'CN'"
    :project-name="basicData[0].projectName" :context-key="contextKey" :account-id="proposalAccountId??null"
    :draft-months="[]" :candidate="null" :opened="null" :history="true"
    :pending="readingProposal" basis="INVESTOR" :meter="{opened:totalOpened,ready:false,hint:'',adopt:async basis=>{await adoptTotal(basis)}}"
    :back-to-draft="()=>{assistantTotalPreview=false}"/>
  </template>
 </WorkspacePreviewDialog>
 <ProjectInputExportDialog v-if="hasMultiExport" :open="meterExportOpen" :labels="exportLabels" :disabled="operationPending"
  :weather-region="basicData[0]?.regionLabels?.join(' / ')??''" :export-data="exportMeterInputs" @close="meterExportOpen=false"/>
 <Teleport v-if="native" to="body">
  <dialog v-if="tiltScope" ref="tiltDialog" class="meter-manager" aria-labelledby="batch-tilt-title" @cancel.prevent="answerTilt(false)">
   <h2 id="batch-tilt-title">确认光伏安装倾角</h2>
   <p>所选地区缺少可用的参考倾角。以下计量点中，只有未填倾角且没有有效参考值的表会采用本次输入。</p>
   <p>{{ tiltScope.join('、') }}</p>
   <label>安装倾角（0–180°） <input v-model.trim="batchTilt" inputmode="decimal" data-batch-tilt maxlength="8" autofocus /></label>
   <p>若各表倾角不同，可跳过缺项表，稍后在专家模式逐表填写。</p>
   <footer><button type="button" data-skip-tilt @click="answerTilt(false)">跳过缺项表</button>
    <button type="button" data-apply-tilt :disabled="!validBatchTilt" @click="answerTilt(true)">确认并继续测算</button></footer>
  </dialog>
  <dialog ref="dialog" class="meter-manager" aria-labelledby="project-meter-manager" @cancel="event=>{if(changing)event.preventDefault()}">
   <header><h2 id="project-meter-manager">计量点管理</h2><button type="button" :disabled="changing" @click="dialog?.close()">关闭</button></header>
   <template v-if="deleteTarget">
    <p>确定移除{{meterLabel(deleteTarget)}}？该计量点将从项目和合计中移除。</p>
    <footer>
     <button type="button" :disabled="changing" @click="deleteTarget=null;formError=''">取消</button>
     <button class="danger" type="button" :disabled="changing" @click="removeMeter">确认删除</button>
    </footer>
   </template>
   <template v-else>
    <ul>
     <li v-for="point in points" :key="point.workspaceId">
      <div class="meter-identity">
       <strong>计量点{{point.ordinal}}</strong>
       <span v-if="point.number || (point.ordinal===1 && primaryMeterNumber)">{{point.number??primaryMeterNumber}}</span>
       <small v-if="point.ordinal===1" class="retained">项目默认计量点</small>
      </div>
      <button type="button" :disabled="changing||point.ordinal===1" :aria-label="'删除'+meterLabel(point)"
       :title="point.ordinal===1?'项目默认计量点需保留':undefined" @click="deleteTarget=point;formError=''">删除</button>
     </li>
    </ul>
    <footer><button class="primary" type="button" :disabled="changing" @click="openAdd">{{changing?'正在读取…':'新增计量点'}}</button></footer>
   </template>
   <p v-if="formError" role="alert">{{formError}}</p>
  </dialog>
  <WorkspaceSettingsDialog v-if="newMeter" open mode="METER" :common="newMeter" :models="[]" :countries="countries" :regions="[]"
   :load-schedules="ports.loadSchedules" :current-rule="meterRule" fresh-rule :busy="changing" :save-error="formError" @confirm="add" @cancel="newMeter=null"/>
 </Teleport>
</template>
<style scoped>
.meter-loading{margin:1.25rem;color:var(--yhc-text,#17394f)}
.meter-manager{box-sizing:border-box;width:min(32rem,calc(100vw - 2rem));border:1px solid var(--yhc-line,#dce6ee);border-radius:var(--yhc-radius-card,1rem);padding:1.4rem 1.6rem;color:var(--yhc-text,#17394f);background:var(--yhc-surface,#fff)}
.meter-manager::backdrop{background:rgb(9 31 49 / 35%)}
.meter-manager h2{margin:.1rem 0;font-size:1.25rem}
.meter-manager ul{list-style:none;padding:0;margin:1rem 0}
.meter-manager :is(header,li,footer){display:flex;align-items:center;justify-content:space-between;gap:.55rem}
.meter-manager li{padding:.5rem 0;min-height:2.25rem;border-bottom:1px solid var(--yhc-line,#dce6ee)}
.meter-identity{display:flex;flex-wrap:wrap;align-items:baseline;gap:.3rem .6rem;min-width:0;overflow-wrap:anywhere}
.meter-manager .retained{color:var(--yhc-text-muted)}
.meter-manager button,.bill-meter-management{font:inherit;color:inherit;border:1px solid var(--yhc-control-line,#cddce8);border-radius:var(--yhc-radius-control,.5rem);padding:.6rem;background:var(--yhc-surface,#fff);cursor:pointer;white-space:nowrap}
.bill-meter-management{color:var(--yhc-blue-action,#176197)}
.meter-export-trigger{font:inherit;min-height:2.75rem;padding:.6rem 1rem;color:inherit;background:var(--yhc-surface,#fff);border:1px solid var(--yhc-line,#cadce8);border-radius:var(--yhc-radius-control,.6rem);cursor:pointer}
.meter-manager button:disabled,.bill-meter-management:disabled{opacity:.55;cursor:default}
.meter-manager footer{justify-content:flex-end;margin-top:1rem}
.meter-manager button.primary{background:var(--yhc-blue-action,#176197);color:var(--yhc-on-primary,#fff)}
.meter-manager button.danger,.meter-manager [role=alert]{color:var(--yhc-danger,#b52d36)}
.meter-manager button:focus-visible{outline:2px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}
</style>
