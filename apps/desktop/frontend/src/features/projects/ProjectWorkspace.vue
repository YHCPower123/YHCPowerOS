<script setup lang="ts">
import {modificationParameter} from '../../application/projectModification';
import {computed,markRaw,nextTick,onBeforeUnmount,onMounted,ref,shallowRef,watch} from 'vue';
import type {ProjectInputPackageExport} from '../../application/projectInputWorkbook';
import type {ProjectWorkingDraft} from '../../application/workingDraft';
import CouplingWorkspace from '../coupling/CouplingWorkspace.vue';
import './projectWorkspaceFrame.css';
import {flushVisualEditors,registerVisualExitHost} from '../../infrastructure/visualExitGuards';
const stopVisualExitHost=registerVisualExitHost();onBeforeUnmount(stopVisualExitHost);
import CouplingBasics from '../coupling/CouplingBasics.vue';
import ProjectRooftopVisual from '../coupling/ProjectRooftopVisual.vue';
import type {ProjectOpenHead,SavedRecordScope} from '../../application/projectCouplingContract';
import {ProjectCouplingWorkflow,type ProjectCouplingPort} from '../../application/projectCouplingWorkflow';
import type {ProjectRunBinding,ProjectWorkspaceState} from '../../application/projectCouplingContract';
import type {CouplingWorkspacePorts} from '../../application/couplingCatalog';
import {restoreSavedFinancialPartition,restoreSavedPhysicalPartition,createSavedCouplingReader,type CouplingRun} from '../../application/couplingWorkflow';
import {meterBill,type MeterRead} from '../../application/projectMeterTotals';
import type {WorkspacePage} from '../../application/couplingTypes';
import {previewSectionPage,type WorkspacePreviewSection} from '../../components/workspacePreview';
import {createProjectCouplingPort} from '../../infrastructure/projectCouplingBridge';
import {isNativeDesktop} from '../../infrastructure/desktopBridge';
import {isWebEdition} from '../../application/webEdition';
import {beginDesktopTiming} from '../../application/desktopPerformance';
import {schedulePresentationTurn} from '../../application/presentationTurn';
import ProposalOutputPage from '../proposals/ProposalOutputPage.vue';
import SavedProposalBar from '../proposals/SavedProposalBar.vue';
import {proposalPort,type OpenProposal,type ProposalCandidate,type ProposalEntry,type ProposalSummary} from '../proposals/proposalModels';
import type {FinancialPerspective} from '../../application/financialTypes';
import {projectAiMetrics,type ProjectAiSeed,type ProjectAiState} from '../../application/projectAi';
import {projectResultInstallations} from '../../application/projectResultInstallations';
import type {BillDetailKind} from '../../application/couplingBillDetails';
import type {LocalMcpSavedResult} from '../../application/localMcpWorkflow';
const props=defineProps<{visualAccountEpoch?:number|undefined;inputExport?:ProjectInputPackageExport|undefined;openingStartedAt?:number|undefined;projectId:string;createdAt?:string|undefined;contextKey:string;countries:readonly {code:string;label:string}[];ports:CouplingWorkspacePorts;parameterRevision?:number|undefined;port?:ProjectCouplingPort;initialDraft?:ProjectWorkingDraft|undefined;newlyCreated?:boolean;activePage?:WorkspacePage;meterPage?:WorkspacePage|undefined;meterOpening?:MeterRead|null;meterReports?:((page:'FINANCE'|'ANALYSIS')=>Promise<unknown>)|undefined;factoryScope?:boolean|undefined;additionalMeter?:boolean;meterOrdinal?:number|undefined;sharedProject?:boolean|undefined;proposalEntry?:ProposalEntry|null|undefined;proposalAccountId?:string|null|undefined;bundledSample?:boolean|undefined;assistant?:boolean|undefined;backgroundAssistant?:boolean|undefined;assistantIntake?:ProjectAiSeed|null|undefined}>();
const emit=defineEmits<{back:[];removed:[];saved:[name:string,state:ProjectWorkspaceState,savedAt?:string];nameChange:[name:string];countryChange:[country:string];pageChange:[page:WorkspacePage];proposalCount:[projectId:string,count:number]}>();
// A normal save clears the parent flag before the first regional tariff read.
// Keep the creation identity only for this project owner; it is never persisted.
const initializingNewProject=props.newlyCreated===true;
const projectPort=props.port??createProjectCouplingPort(undefined,props.meterReports?{readReport:props.meterReports}:undefined);
const workflow=markRaw(new ProjectCouplingWorkflow(projectPort));
const child=ref<InstanceType<typeof CouplingWorkspace>|null>(null),country=ref('CN'),loading=ref(true),readingReports=ref(false),saving=ref(false),dirty=ref(false),message=ref(''),error=ref(''),removing=ref(false);
const project=shallowRef<NonNullable<InstanceType<typeof CouplingWorkspace>['$props']['project']>|null>(null);
const openingDisplay=shallowRef<ProjectOpenHead|null>(null);
const openingView=computed(()=>{
 const meter=props.meterOpening;
 if(meter?.countryCode)return {common:{...meter.common,projectName:meter.projectName,countryCode:meter.countryCode},models:meter.models,bill:meterBill(meter)};
 return openingDisplay.value?.head.firstView??null;
});
const openingRegions=computed(()=>props.meterOpening?.regionLabels??String(openingDisplay.value?.head.summary?.region??'').split(' / ').filter(Boolean));
const openingBillView=ref<'ENERGY'|'PRICE'|'TOU'|'PRODUCTION'|'SPOT'>('ENERGY'),pendingOpeningAction=ref<'PROJECT'|'BILL'|null>(null);
const proposalEnabled=!props.port&&isNativeDesktop();
const openingPages=computed(()=>[...([['BASICS','基础信息'],['ASSUMPTIONS','模拟假设'],['ANALYSIS','仿真分析'],['FINANCE','财务分析'],['OPTIMIZATION','寻优分析']] as const),...(proposalEnabled?[['PROPOSAL','方案输出'] as const]:[])]);
const openingStatus=computed(()=>error.value||(pendingOpeningAction.value?'正在加载编辑资料，完成后将打开。':'项目概况和电费单已打开，其余资料正在加载。'));
function selectOpeningBillView(view:string){if(['ENERGY','PRICE','TOU'].includes(view))openingBillView.value=view as 'ENERGY'|'PRICE'|'TOU';}
function queueOpeningAction(action:'PROJECT'|'BILL'){
 if(!child.value){pendingOpeningAction.value=action;return;}
 if(action==='PROJECT')child.value.openProjectSettings();else child.value.openEnergyBill();
}
watch(project,async value=>{if(!alive||!value||!pendingOpeningAction.value)return;const action=pendingOpeningAction.value;pendingOpeningAction.value=null;await nextTick();if(!alive)return;if(action==='PROJECT')child.value?.openProjectSettings();else child.value?.openEnergyBill();},{flush:'post'});
const endOpeningTiming=beginDesktopTiming('projectOpeningReady',props.openingStartedAt),endClickFirstTiming=beginDesktopTiming('projectClickToFirstScreen',props.openingStartedAt),endClickAllTiming=beginDesktopTiming('projectClickToAllReports',props.openingStartedAt);
const endOpenTiming=beginDesktopTiming('projectOpen'),endHeadTiming=beginDesktopTiming('projectHead'),endInputTiming=beginDesktopTiming('projectInput'),endFirstScreenTiming=beginDesktopTiming('projectFirstScreen');
function firstScreenTiming(){void nextTick().then(()=>requestAnimationFrame(()=>{if(alive&&project.value){endFirstScreenTiming();endOpeningTiming();endClickFirstTiming();}})).catch(()=>{});}
function showOpeningDisplay(head:ProjectOpenHead){if(!alive||project.value)return;openingDisplay.value=head;message.value='加载中…';emit('nameChange',head.head.projectName);emit('countryChange',head.head.countryCode);if(head.head.firstView)void nextTick().then(()=>schedulePresentationTurn(()=>{if(alive&&openingDisplay.value===head)endOpeningTiming();},2));}
let alive=true,removed=false,binding:ProjectRunBinding|null=null,stopClose:(()=>void)|undefined,timer:ReturnType<typeof setTimeout>|undefined;
let saveTask:Promise<boolean>|null=null,closing=false,saveConflict=false;
let savedReader:ReturnType<typeof createSavedCouplingReader>|null=null,savedReportsTask:Promise<void>|null=null;
const currentPage=ref<WorkspacePage>(proposalEnabled&&props.proposalEntry?'PROPOSAL':props.meterPage??'BASICS');
const meterReadFailed=ref(false);
let savedReadEpoch=0,preloadReady=false;const savedPages=new Set<string>(),failedSavedPages=new Set<string>();
let endAllReportsTiming:((ok?:boolean)=>void)|null=null;
const proposalRows=shallowRef<ProposalSummary[]>([]),proposalOpen=shallowRef<OpenProposal|null>(null);
const proposalListState=ref<'LOADING'|'READY'|'FAILED'>('LOADING');
const proposalHistory=ref(false),proposalReading=ref(false),proposalWriting=ref(false),proposalError=ref(''),proposalRevision=ref(0),workspaceInstance=ref(0);
const proposalPending=computed(()=>proposalReading.value||proposalWriting.value);
const assistantOutput=ref(false);
const assistantH5Version=ref<string|null>(null);
const assistantRestoredProposalId=ref<string|null>(null);
const assistantH5Page=ref<InstanceType<typeof ProposalOutputPage>|null>(null);
const assistantPreview=ref<WorkspacePreviewSection|null>(null);
let assistantPreviewOpener:HTMLElement|null=null;
watch(()=>props.assistant,()=>{assistantPreview.value=null;assistantOutput.value=false;assistantPreviewOpener=null;});
let proposalEpoch=0,proposalListEpoch=0;
const savedCalculationAvailable=computed(()=>{
 void proposalRevision.value;
 if(loading.value||dirty.value||saving.value||project.value?.archivePending)return false;
 const last=workflow.lastReceipt;
 return !!(last?.draftRevision===workflow.draft.revision&&last?.projectVersionId&&last.archiveSha256)
  ||!project.value?.resultStale&&workflow.archiveRestorable;
});
const proposalCandidate=computed<ProposalCandidate|null>(()=>{
 void proposalRevision.value;
 if(!proposalEnabled&&!isWebEdition()||loading.value||dirty.value||saving.value||project.value?.archivePending)return null;
 const revision=workflow.draft.revision;
 if(revision===null)return null;
 const last=workflow.lastReceipt;
 if(last?.draftRevision===revision&&last.projectVersionId&&last.archiveSha256)
  return {expectedDraftRevision:revision,projectVersionId:last.projectVersionId,archiveSha256:last.archiveSha256};
 if(!workflow.archiveRestorable)return null;
 const saved=workflow.savedMetrics;
 if(saved?.matchesInput&&saved.draftRevision===revision)
  return {expectedDraftRevision:revision,projectVersionId:saved.projectVersionId,archiveSha256:saved.archiveSha256};
 const opened=workflow.opened;
 if(opened?.archive?.draftRevision===revision&&opened.archiveSha256)
  return {expectedDraftRevision:revision,projectVersionId:opened.archive.projectVersionId,archiveSha256:opened.archiveSha256};
 return null;
});
const assistantH5Active=computed(()=>props.assistant===true&&assistantH5Version.value!==null&&
 proposalCandidate.value?.projectVersionId===assistantH5Version.value&&
 (!proposalOpen.value||proposalOpen.value.proposal.projectVersionId===assistantH5Version.value&&
   proposalOpen.value.proposal.archiveSha256===proposalCandidate.value?.archiveSha256)&&
 (!assistantRestoredProposalId.value||proposalOpen.value?.proposal.proposalId===assistantRestoredProposalId.value));
function prepareAssistantH5(version:string){
 if(!props.assistant||proposalCandidate.value?.projectVersionId!==version)return;
 const existing=proposalRows.value.find(row=>row.projectVersionId===version&&row.basis==='INVESTOR');
 if(existing&&proposalOpen.value?.proposal.proposalId!==existing.proposalId)void openProposal(existing.proposalId,false);
 else if(!existing&&proposalOpen.value)clearProposal();
 assistantRestoredProposalId.value=null;
 assistantH5Version.value=version;
}
// The batch result card links to a frozen proposal. Keep its exact identity
// local to this workspace so a list refresh cannot also open the H5 reader.
let batchReceipt:ProposalCandidate|null=null;
function sameSnapshot(a:ProposalCandidate|null,b:ProposalCandidate){
 return !!a&&a.projectVersionId===b.projectVersionId&&a.archiveSha256===b.archiveSha256&&a.expectedDraftRevision===b.expectedDraftRevision;
}
// On reopen, load only a proposal already adopted for this exact calculation.
// Do not activate the automatic adoption renderer while a saved read is pending
// or failed, and do not replace the user's explicit output request.
watch([()=>props.assistant,proposalCandidate,proposalRows,proposalPending],()=>{
 const candidate=proposalCandidate.value,version=candidate?.projectVersionId;
 if(!props.assistant||!candidate||!version||assistantH5Version.value===version||proposalPending.value||proposalError.value||proposalHistory.value)return;
 if(sameSnapshot(batchReceipt,candidate))return;
 const row=proposalRows.value.find(item=>item.projectVersionId===version&&item.basis==='INVESTOR'&&item.archiveSha256===candidate.archiveSha256);
 if(!row)return;
 if(proposalOpen.value?.proposal.proposalId===row.proposalId){
  if(proposalOpen.value.proposal.projectVersionId===version&&proposalOpen.value.proposal.basis==='INVESTOR'&&
    proposalOpen.value.proposal.archiveSha256===candidate.archiveSha256){
   assistantRestoredProposalId.value=row.proposalId;assistantH5Version.value=version;
  }
  return;
 }
 void openProposal(row.proposalId,false,false);
},{flush:'post'});
function assistantH5State(){
 if(!assistantH5Active.value)return null;
 const state=assistantH5Page.value?.assistantH5State();
 return {html:state?.html??'',error:proposalError.value||state?.error||'',message:state?.message??'',busy:proposalPending.value||state?.busy===true,canExport:!proposalPending.value&&(state?.canExport??false)};
}
function openAssistantInputExport(version:string){
 const state=assistantState();
 if(!props.assistant||state?.busy||dirty.value||state?.result?.version!==version||!child.value||!props.inputExport)return false;
 child.value.openInputExport();return true;
}
async function exportAssistantProposal(version:string,format:'WORD'|'PDF'|'PPT'|'EXCEL'){
 const state=assistantState();
 if(!props.assistant||state?.busy||dirty.value||!assistantH5Active.value||state?.result?.version!==version||
  assistantH5Version.value!==version||!assistantH5Page.value?.assistantH5State()?.canExport)return;
 await assistantH5Page.value.exportAssistantFormat(format);
}
const proposalDraftMonths=computed(()=>{
 void proposalRevision.value;
 const content=workflow.draft.content;
 return content.schemaVersion===4?content.couplingWorkspace?.input.bill.months??[]:[];
});
function assistantState(includeDetails=false):ProjectAiState|null {
 const state=child.value?.assistantStatus?.(includeDetails);
 if(!state)return null;
 const {metrics,details,modelCodes,resultCapacities,...values}=state;
 const candidate=proposalCandidate.value;
 // A matching archive may lack compact cards, but is not an uncalculated draft.
 const restoringMeterResult=props.sharedProject===true&&!!candidate&&!metrics;
 const readFailure=restoringMeterResult&&meterReadFailed.value;
 const supersededDaily=props.backgroundAssistant&&project.value?.resultStale?'项目资料已修改，请打开项目核对后再测算。':'';
 const facts=details?.facts.filter(f=>candidate&&metrics || (f.page!=='ANALYSIS'&&f.page!=='FINANCE'));
 if(facts&&proposalEnabled)for(const row of proposalRows.value){
  const summary=row.capacities?.map(c=>[c.label,c.value,c.unit].join(' '))??[];
  summary.push(row.basis==='MARKET'?'市场算法':'资方算法');
  facts.push({page:'PROPOSAL',label:'方案 '+row.number,value:summary.join(' · ')});
 }
 return {...values, ...(modelCodes?{modelCodes}:{}), revision:workflow.draft.revision, ready:values.ready&&!restoringMeterResult, busy:restoringMeterResult&&!readFailure||values.busy||saving.value||loading.value||removing.value||project.value?.archivePending===true||dirty.value||workflow.pendingSave,
  progress:[...values.progress,
   ...(saving.value?[{phase:workflow.savingCalculation?'SAVE_RESULT':'SAVE_INPUT'} as const]:[]),
   ...(assistantOutput.value&&proposalPending.value?[{phase:'PREPARE_PROPOSAL'} as const]:[])],
  status:error.value||(restoringMeterResult?(readFailure?'已保存结果读取未完成，请重新打开这个计量点。':'正在打开这个计量点的已保存结果。'):values.status||message.value),
  failure:error.value||supersededDaily||(readFailure?'已保存结果读取未完成，请重新打开这个计量点。':values.failure),
  ...(details&&facts?{details:{...details,facts,loading:details.loading||!!savedReportsTask&&!!candidate}}:{}),
  ...(proposalEnabled ? {proposalCount:proposalRows.value.length} : {}),
  resume: {
   draftSaved: workflow.draft.revision !== null && !dirty.value,
   latestCalculation: candidate?.projectVersionId ?? workflow.savedMetrics?.projectVersionId ??
    workflow.opened?.archive?.projectVersionId ?? proposalRows.value[0]?.projectVersionId ?? null,
   usesCurrentInput: !!candidate,
   currentProposal: candidate ? proposalRows.value.find(row=>row.projectVersionId===candidate.projectVersionId && row.basis==='INVESTOR')?.number ??
    proposalRows.value.find(row=>row.projectVersionId===candidate.projectVersionId)?.number ?? null : null,
   latestProposal: proposalRows.value[0]?.number ?? null,
   proposalsLoaded: proposalListState.value==='READY',
  },
  result:candidate&&metrics?{version:candidate.projectVersionId,metrics:projectAiMetrics(metrics,modelCodes),...(resultCapacities?.length?{installations:projectResultInstallations(
    workflow.opened?.archive?.projectVersionId===candidate.projectVersionId?workflow.opened.archive.content.couplingWorkspace:workflow.draft.content.schemaVersion===4?workflow.draft.content.couplingWorkspace:null,resultCapacities)}:{})}:null};
}
async function readAssistantBillDetails(kind:BillDetailKind){await child.value?.readAssistantBillDetails?.(kind);}
async function readAssistantSavedResult():Promise<LocalMcpSavedResult|null>{
 const candidate=proposalCandidate.value,state=assistantState(),id=props.projectId;
 if(!props.assistant||!candidate||!state?.result||state.busy||state.result.version!==candidate.projectVersionId)return null;
 // A fresh authorized metadata read keeps the current input/read tokens intact.
 const saved=await projectPort.readSavedReceipt?.(id),now=assistantState();
 if(!alive||props.projectId!==id||candidate!==proposalCandidate.value||now?.busy||!now?.result||now.revision!==state.revision
   ||now.result.version!==candidate.projectVersionId||saved?.projectVersionId!==candidate.projectVersionId
   ||saved.archiveSha256!==candidate.archiveSha256||saved.draftRevision!==state.revision)return null;
 return {projectVersionId:saved.projectVersionId,archiveSha256:saved.archiveSha256,inputFingerprint:saved.inputFingerprint,
   metrics:now.result.metrics.map(([label,value])=>[label,value])};
}
function assistantReview(revision:number|null,tiers?:Parameters<InstanceType<typeof CouplingWorkspace>['confirmAssistantRun']>[0],manual?:Parameters<InstanceType<typeof CouplingWorkspace>['confirmAssistantRun']>[1]){
 const state=assistantState();
 if(!props.assistant||!state||revision===null||state.revision!==revision||state.busy||!state.ready||dirty.value)return false;
 return child.value?.confirmAssistantRun(tiers,manual)??false;
}
function assistantParameterEdit(message:string){
 return props.assistant ? child.value?.assistantParameterEdit?.(message)??null : null;
}
function prepareAssistantParameterValue(key:string,inputText:string){const state=assistantState();return state&&!state.busy&&!dirty.value?child.value?.prepareAssistantParameterValue(key,inputText)??{message:'请等待项目资料加载。'}:{message:'请等当前项目保存后再修改。'};}
function completeMeterTilt(value:string){
 const state=assistantState();
 if(!props.assistant||dirty.value||!state?.requiredPvTilt||state.busy||state.result)return false;
 return child.value?.completeMeterTilt(value)??false;
}
function prepareAssistantRecommendations(){return child.value?.prepareAssistantRecommendations?.();}
async function applyAssistantWindMechanism(revision:number,meterNumber:string|null|undefined,
 question:import('../../application/projectWindMechanism').WindMechanismQuestion,values:Record<string,string>){
 const state=assistantState();
 if(!props.assistant||!state||state.revision!==revision||state.meterNumber!==meterNumber||state.busy||dirty.value)return false;
 return await child.value?.applyAssistantWindMechanism(question,values)??false;
}
async function applyAssistantParameterEdit(message:string, revision:number, meterNumber:string|null|undefined,
 change:Parameters<InstanceType<typeof CouplingWorkspace>['applyAssistantParameterEdit']>[1]){
 const state=assistantState();
 if(!props.assistant||!state||state.revision!==revision||state.meterNumber!==meterNumber||state.busy||dirty.value)return false;
 return await child.value?.applyAssistantParameterEdit?.(message,change)??false;
}
function openAssistantOutput(){
 if(!props.assistant||!proposalCandidate.value)return false;
 assistantOutput.value=true;
 showAssistantPreview('proposal-template');
 currentPage.value='PROPOSAL';
 const existing=proposalRows.value.find(row=>row.projectVersionId===proposalCandidate.value?.projectVersionId&&row.basis==='INVESTOR');
 if(!proposalPending.value){
  if(existing&&proposalOpen.value?.proposal.proposalId!==existing.proposalId)void openProposal(existing.proposalId,false);
  else if(!existing&&proposalOpen.value)clearProposal();
 }
 return true;
}
function hasAdoptedProposal(){
 const version=proposalCandidate.value?.projectVersionId;
 return !!version&&(proposalOpen.value?.proposal.projectVersionId===version||proposalRows.value.some(row=>row.projectVersionId===version));
}
function showAssistantPreview(section:WorkspacePreviewSection){
 if(!assistantPreview.value)assistantPreviewOpener=document.activeElement instanceof HTMLElement?document.activeElement:null;
 assistantPreview.value=section;
}
function openAssistantSection(section:WorkspacePreviewSection){
 const page=previewSectionPage(section);
 if(!props.assistant||!project.value||!page||page==='PROPOSAL'&&!proposalEnabled)return;
 assistantOutput.value=false;
 changePage(page);
 showAssistantPreview(section);
}
async function closeAssistantPreview(){
 const opener=assistantPreviewOpener;
 assistantPreviewOpener=null;
 assistantPreview.value=null;assistantOutput.value=false;
 await nextTick();
 if(!assistantPreview.value&&opener?.isConnected)opener.focus({preventScroll:true});
}
async function refreshProposals(){
 if(!proposalEnabled)return;
 const ticket=++proposalListEpoch;
 proposalListState.value='LOADING';
 try{
  const rows=await proposalPort.list(props.projectId);
  if(alive&&ticket===proposalListEpoch){
   proposalRows.value=[...rows].sort((a,b)=>b.number-a.number);
   proposalListState.value='READY';
   emit('proposalCount',props.projectId,rows.length);
  }
 }catch{if(alive&&ticket===proposalListEpoch){proposalListState.value='FAILED';proposalError.value='已保存方案读取失败，请重新打开项目。';}}
}
function openInitialProposal() {
 if(currentPage.value!=='PROPOSAL'||proposalOpen.value||proposalPending.value)return;
 const requested=props.proposalEntry?.proposalId;
 if(requested){void openProposal(requested);return;}
 const id=proposalRows.value.find(row=>row.projectVersionId===proposalCandidate.value?.projectVersionId)?.proposalId;
 if(id)void openProposal(id,false);
}
function clearProposal(){
 proposalEpoch++;proposalReading.value=false;proposalOpen.value=null;proposalHistory.value=false;proposalError.value='';
}
async function openProposal(id:string,history=true,selectPage=true){
 // A daily link names a frozen proposal. A still-loading current preview
 // must not drop that explicit choice. Its stale ticket cannot replace it.
 // Do not interrupt adoption or race two explicit history requests.
 if(!proposalEnabled||proposalWriting.value||(proposalReading.value&&(!history||proposalHistory.value)))return;
 const ticket=++proposalEpoch;
 proposalHistory.value=history;proposalOpen.value=null;proposalError.value='';proposalReading.value=true;
 if(selectPage)currentPage.value='PROPOSAL';
 try{
  const opened=await proposalPort.read(props.projectId,id);
  if(!alive||ticket!==proposalEpoch)return;
  if(opened.archive.projectId!==props.projectId||opened.proposal.proposalId!==id||
     opened.archive.projectVersionId!==opened.proposal.projectVersionId)throw Error('PROPOSAL_SNAPSHOT_INVALID');
  proposalOpen.value=markRaw(opened);
 }catch{
  if(alive&&ticket===proposalEpoch)proposalError.value='无法打开此方案，请返回方案列表重试。';
 }finally{if(alive&&ticket===proposalEpoch)proposalReading.value=false;}
}
async function saveProposalSelection(candidate:ProposalCandidate,basis:FinancialPerspective,openAfterSave:boolean){
 if(proposalPending.value||proposalCandidate.value?.archiveSha256!==candidate.archiveSha256)throw Error('PROPOSAL_INPUT_CHANGED');
 proposalWriting.value=true;
 let adopted:ProposalSummary;
 try{
  adopted=await proposalPort.adopt(props.projectId,candidate,basis);
  // Wait for the verified adoption and the list transaction before publishing a receipt.
  if(alive)await refreshProposals();
 }finally{if(alive)proposalWriting.value=false;}
 // Start the explicit read before a post-flush restore watcher can claim it.
 if(openAfterSave&&alive)await openProposal(adopted.proposalId,false);
 return adopted;
}
async function adoptProposal(candidate:ProposalCandidate,basis:FinancialPerspective){
 await saveProposalSelection(candidate,basis,true);
}
async function editFromProposal(id:string){
 if(proposalPending.value||!proposalHistory.value||proposalOpen.value?.proposal.proposalId!==id)return;
 if(!window.confirm('使用此方案的参数开始编辑？这会替换当前草稿，已保存方案可继续查看。'))return;
 if(!await save())throw Error('PROJECT_DRAFT_SAVE_REQUIRED');
 const revision=workflow.draft.revision;
 if(revision===null)throw Error('PROJECT_DRAFT_REQUIRED');
 proposalWriting.value=true;
 try{
  await proposalPort.edit(props.projectId,id,revision);
  if(!alive)return;
  child.value?.cancelProjectWork?.();binding=null;dropSavedReader();
  await workflow.open(props.projectId);
  if(!alive)return;
  showSavedInput();
  if(project.value)project.value=markRaw({...project.value,archivePending:false,result:null,resultStale:true});
  workspaceInstance.value++;proposalRevision.value++;clearProposal();
  currentPage.value='ASSUMPTIONS';message.value='已从历史方案载入草稿。修改参数并测算后，可采用为新方案。';
 }finally{if(alive)proposalWriting.value=false;}
}
const reportScopes:{FINANCE:SavedRecordScope;ANALYSIS:SavedRecordScope}={FINANCE:'ACTUAL',ANALYSIS:'ACTUAL'};
const hasSavedPage=(page:string,scope:SavedRecordScope)=>savedPages.has(page+':ALL')||savedPages.has(page+':'+scope);
function selectReport(page:'FINANCE'|'ANALYSIS',scope:SavedRecordScope){reportScopes[page]=scope;if(currentPage.value===page)void readSavedReports(true);}
function dropSavedReader(){savedReadEpoch++;meterReadFailed.value=false;preloadReady=false;endAllReportsTiming?.(false);endAllReportsTiming=null;readingReports.value=false;savedPages.clear();failedSavedPages.clear();savedReader?.dispose();savedReader=null;savedReportsTask=null;}
function sameSavedInput(left:unknown,right:unknown):boolean{
 if(left===right)return true;
 if(left===null||right===null||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
 const a=left as Record<string,unknown>,b=right as Record<string,unknown>,keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameSavedInput(a[key],b[key]));
}
const runToken=()=>binding?.token??null;
function stopTimer(){if(timer)clearTimeout(timer);timer=undefined;}
function update(state:ProjectWorkspaceState){
 if(!alive||removing.value||removed)return;
 workflow.update(state.name,state.country,state.workspace);dirty.value=workflow.pendingSave;proposalRevision.value++;if(dirty.value)dropSavedReader();
 if(dirty.value&&!workflow.inputSaveFailed){message.value='正在等待保存修改…';stopTimer();if(workflow.canStartInputSave)void save();else timer=setTimeout(()=>{timer=undefined;void save();},500);}
 emit('nameChange',state.name);
}
async function save():Promise<boolean>{
 stopTimer();if(removed)return true;if(loading.value||removing.value)return false;if(saveTask)return saveTask;
 saving.value=true;error.value='';saveConflict=false;const endSaveTiming=beginDesktopTiming('projectSave');let saveTimingOk=false;
 saveTask=(async()=>{
  try{
   // A new edit can arrive as a flush returns to the view. Drain it before
   // reporting a save or allowing navigation, and use the current receipt only.
   do{
    await workflow.flush();if(!alive)return false;
   }while(workflow.pendingSave);
   const receipt=workflow.lastReceipt?.draftRevision===workflow.draft.revision?workflow.lastReceipt:null;
   dirty.value=workflow.pendingSave;
   if(receipt){
    message.value=receipt.projectVersionId?'项目资料与本次测算记录已保存。':'项目资料已保存，测算结果还没有保存。';
    const content=workflow.draft.content;
    if(content.schemaVersion===4&&content.couplingWorkspace)emit('saved',content.projectName,{name:content.projectName,country:content.countryCode,workspace:content.couplingWorkspace},receipt.savedAt);
   }
   saveTimingOk=true;proposalRevision.value++;return true;
  }catch(cause){
   saveConflict=String(cause).replace(/^Error: /,'')==='DRAFT_REVISION_CONFLICT';
   if(alive){dirty.value=workflow.pendingSave;error.value=saveConflict?'保存冲突：项目已有更新。本次输入已保留，请核对最新资料后重试。':'保存未完成，当前输入已保留，请稍后重试。';}
   return false;
  }finally{saving.value=false;saveTask=null;endSaveTiming(saveTimingOk);}
 })();
 return saveTask;
}
async function saveSettings(state:ProjectWorkspaceState){
 if(!await save())return false;
 const previous=JSON.parse(JSON.stringify(workflow.draft.content));
 const submit=async()=>{
  update(state);
  if(await save())return true;
  stopTimer();workflow.update(previous.projectName,previous.countryCode,previous.couplingWorkspace);
  workflow.draft.dirty=false;dirty.value=workflow.pendingSave;emit('nameChange',previous.projectName);
  return false;
 };
 if(await submit())return true;
 return saveConflict&&await workflow.refreshUnchangedRevision()&&await submit();
}
async function prepareEnvironment():Promise<boolean>{
 if(!alive||removed||removing.value)return false;
 const prepared=await workflow.prepareBinding();if(!alive||!prepared)return false;
 binding=prepared;return true;
}
async function beforeRun(state:ProjectWorkspaceState){
 const current=workflow.draft.content;
 // The same frozen codec-owned revision was already submitted by projectChange.
 // Keep begin()/flush() authoritative; only avoid its duplicate UI update.
 if(current.schemaVersion!==4||!Object.isFrozen(state.workspace)||current.projectName!==state.name||current.countryCode!==state.country||current.couplingWorkspace!==state.workspace)update(state);
 stopTimer();if(workflow.inputSaveFailed)throw Error('PROJECT_SAVE_RETRY_REQUIRED');error.value='';
 if(!alive||removed||removing.value)throw Error('PROJECT_REMOVED');binding=await workflow.begin();dirty.value=workflow.pendingSave;
}
function afterRun(_state:ProjectWorkspaceState,result:CouplingRun){
 if(!removing.value&&!removed&&binding&&workflow.complete(binding,result)){dirty.value=true;void save();}
}
async function canLeave():Promise<boolean>{
 if(!await flushVisualEditors())return false;
 if(removing.value||proposalWriting.value)return false;
 // Opening is read-only until the editable workspace exists. There is no
 // input to flush; unmount/dispose retires its outstanding reads.
 if(!project.value&&!dirty.value&&!saving.value&&!workflow.pendingSave)return true;
 return removed||await save();
}
function beforeUnload(event:BeforeUnloadEvent){if(dirty.value||saving.value||removing.value){event.preventDefault();event.returnValue='';}}
async function remove(){
 if(removing.value||removed)return;
 if(!await save()||!alive||removing.value||removed)return;
 removing.value=true;stopTimer();child.value?.cancelProjectWork?.();binding=null;error.value='';
 try{await workflow.remove();if(!alive)return;removed=true;dirty.value=false;emit('removed');}
 catch{if(alive)error.value='项目移除未完成，资料已保留，请稍后重试。';}
 finally{removing.value=false;}
}
async function installCloseGuard(){
 if(!isNativeDesktop()||props.backgroundAssistant)return;
 try{
  const {getCurrentWindow}=await import('@tauri-apps/api/window');if(!alive)return;
  const win=getCurrentWindow(),unlisten=await win.onCloseRequested(event=>{
   if(closing)return;event.preventDefault();
   void canLeave().then(async ok=>{if(ok&&alive){closing=true;await win.close();}}).catch(()=>{closing=false;});
  });
  if(alive)stopClose=unlisten;else unlisten();
 }catch{if(alive)error.value='无法启用关闭提醒，请确认资料已保存再退出。';}
}
function canResumePreparation(workspace:NonNullable<typeof project.value>['workspace']){
 const {input,adopted,editor}=workspace,{common}=input;
 // A saved source snapshot completes source adoption, even when it did
 // not yield a usable tier. Viewing the meter must not start another
 // catalogue session. Initial setup and explicit actions have their own paths.
 if(adopted?.sources)return false;
 if(common.provinceObjectId&&input.load?.missingIndexes.load_kw?.length&&!adopted?.preparation.load)return true;
 if(adopted){
  return !!input.load&&input.models.includes('PV')&&!editor.pvManualCapacity&&input.modelInputs.PV?.capacityKw==null
   &&adopted.preparation.inputIssues?.some(issue=>issue.model==='PV'&&issue.field==='capacityTier'&&(issue.reason==='SOURCE'||issue.reason==='UNREAD'))===true;
 }
 const hasEnergy=common.energyInputMode==='ANNUAL_ENERGY'
  ?common.annualEnergyKwh!==null
  :common.monthlyReferenceEnergyKwh!==undefined?common.monthlyReferenceEnergyKwh!==null
   :common.monthlyEnergyKwh.length===12&&common.monthlyEnergyKwh.every(value=>value!==null);
 return hasEnergy;
}
function showSavedInput(){
 if(!alive)return;const content=workflow.draft.content;
 if(content.schemaVersion!==4||!content.couplingWorkspace)throw Error('PROJECT_WORKSPACE_REQUIRED');
 country.value=content.countryCode;endInputTiming();
 const prepareOnOpen=props.newlyCreated===true||content.couplingWorkspace.input.models.length===0||props.additionalMeter===true&&!content.couplingWorkspace.adopted;
 // Reopening an incomplete saved draft can show settings, but must not adopt
 // today's catalogue and autosave it before the user confirms those settings.
 const restoreOnly=!prepareOnOpen||!initializingNewProject&&props.additionalMeter!==true;
 project.value=markRaw({id:props.projectId,name:content.projectName,...(props.createdAt?{createdAt:props.createdAt}:{}),workspace:content.couplingWorkspace,prepareOnOpen,restoreOnly,archivePending:true,result:null,resultStale:false,prepareEnvironment,beforeRun,afterRun,saveSettings,...(props.additionalMeter||props.bundledSample?{}:{remove})});
 message.value='项目资料已打开，正在读取已保存结果…';loading.value=false;
}
onMounted(async()=>{
 let openTimingOk=false;
 window.addEventListener('beforeunload',beforeUnload);void installCloseGuard();
 try{
  await workflow.open(props.projectId,props.initialDraft,()=>{showSavedInput();firstScreenTiming();},head=>{showOpeningDisplay(head);endHeadTiming();});if(!alive)return;
  openTimingOk=true;endInputTiming();firstScreenTiming();
  const opened=workflow.opened!,content=workflow.draft.content;if(content.schemaVersion!==4||!content.couplingWorkspace)throw Error('PROJECT_WORKSPACE_REQUIRED');
  if(!workflow.openedInputUnchanged){if(project.value)project.value=markRaw({...project.value,archivePending:false});return;}
  const matchesArchive=workflow.archiveRestorable&&(opened.archive?sameSavedInput(opened.archive.content,content):workflow.savedMetrics?.matchesInput===true),resultStale=!!(opened.archive||workflow.savedMetrics)&&!matchesArchive;
  dropSavedReader();savedReader=matchesArchive&&opened.archive?createSavedCouplingReader(opened.archive.calculation):null;
  const result=savedReader?.actual()??null;
  const prepareOnOpen=props.newlyCreated===true||content.couplingWorkspace.input.models.length===0||props.additionalMeter===true&&!content.couplingWorkspace.adopted;
  // The daily request resumes only after the archive check. A completed (or superseded)
  // calculation must be reopened as read-only, including on a lost chat receipt.
  const dailyNeedsRun=props.backgroundAssistant===true&&!!props.assistantIntake?.assessment&&!opened.archive&&!workflow.savedMetrics;
  const resumePreparation=dailyNeedsRun||!prepareOnOpen&&!opened.archive&&!workflow.savedMetrics&&canResumePreparation(content.couplingWorkspace);
  const restoreOnly=(!prepareOnOpen||!initializingNewProject&&props.additionalMeter!==true)&&!resumePreparation;
  project.value=markRaw({id:props.projectId,name:content.projectName,...(props.createdAt?{createdAt:props.createdAt}:{}),workspace:content.couplingWorkspace,prepareOnOpen,resumePreparation,restoreOnly,archivePending:false,result,resultStale,prepareEnvironment,beforeRun,afterRun,saveSettings,...(props.additionalMeter||props.bundledSample?{}:{remove})});
  message.value=resultStale?'项目参数已修改，请重新测算。当前参数还没有保存过结果。':matchesArchive?(opened.archive?'已打开项目及上次保存结果。':'项目资料与已存指标已打开。'):'已打开项目资料；修改参数后更新测算。';
  if(result||matchesArchive&&workflow.savedMetrics?.result){await nextTick();if(alive&&workflow.archiveRestorable){if(result)child.value?.restoreSavedResult?.(result);else if(workflow.savedMetrics?.result)child.value?.restoreSavedMetrics?.(workflow.savedMetrics.result);}if(needsSavedDetails()&&!needsLegacyMeterCards())void readSavedReports();void preloadSavedReports();}
 }catch{openTimingOk=false;if(alive)message.value=project.value?'项目资料已打开，已保存结果读取未完成，请重新打开重试。':'项目资料读取未完成，请返回项目库重试。';if(!project.value)error.value=message.value;}
 finally{endOpenTiming(openTimingOk);if(alive){loading.value=false;proposalRevision.value++;if(project.value?.archivePending)project.value=markRaw({...project.value,archivePending:false});if(openTimingOk)void refreshProposals().then(()=>{if(alive)openInitialProposal();});}}
});
// Legacy card headers do not contain independent financial comparisons. Read
// only the existing finance partition after the saved cards have painted.
function needsBaselineCards(){const result=workflow.savedMetrics?.result;return !!result?.keyMetrics&&workflow.supportsPageRead&&!hasSavedPage('FINANCE','ALL')&&(project.value?.workspace.input.models??[]).some(m=>(m==='PV'||m==='WIND')&&!result.baselineMetrics?.[m]);}
function needsChargingCards(){return workflow.supportsPageRead&&(project.value?.workspace.input.models??[]).includes('CHARGING')&&!hasSavedPage('FINANCE','ALL');}
function needsPvConfidenceCards(){
 const workspace=project.value?.workspace,metrics=workflow.savedMetrics?.result?.keyMetrics;
 const missingHours=workspace?.adopted?.preparation.pvTierMissingRadiationHours??0;
 return !!metrics&&missingHours>0&&workspace?.input.models.includes('PV')===true
  &&metrics.values.confidenceRatio.status==='NOT_CALCULATED';
}
// Shared meters normally leave report reads on demand. Generic archives
// without compact cards need both qualified halves to display their saved result.
function needsLegacyMeterCards(){return props.sharedProject===true&&workflow.supportsPageRead&&!!workflow.savedMetrics?.result&&!workflow.savedMetrics.result.keyMetrics;}
function needsSavedDetails(){return currentPage.value==='ANALYSIS'||currentPage.value==='FINANCE'||currentPage.value==='OPTIMIZATION'||currentPage.value==='ASSUMPTIONS'&&(!workflow.savedMetrics?.result?.keyMetrics||needsBaselineCards()||needsChargingCards()||needsPvConfidenceCards());}
function desiredReport():{page:'FINANCE'|'ANALYSIS';scope:SavedRecordScope}{
 if(currentPage.value==='ASSUMPTIONS'&&needsPvConfidenceCards()&&!hasSavedPage('ANALYSIS','ALL')&&!failedSavedPages.has('ANALYSIS:ALL'))return {page:'ANALYSIS',scope:'ALL'};
 const all=currentPage.value==='OPTIMIZATION'||currentPage.value==='ASSUMPTIONS'&&(!workflow.savedMetrics?.result?.keyMetrics||needsBaselineCards()||needsChargingCards());
 const page=all||currentPage.value==='FINANCE'?'FINANCE':'ANALYSIS';return {page,scope:all?'ALL':reportScopes[page]};
}
type SavedReportRequest={page:'FINANCE'|'ANALYSIS';scope:SavedRecordScope};
function nextSavedReport():SavedReportRequest|null{
 if(preloadReady&&needsLegacyMeterCards())for(const page of ['FINANCE','ANALYSIS'] as const)if(!hasSavedPage(page,'ALL')&&!failedSavedPages.has(page+':ALL'))return {page,scope:'ALL'};
 if(needsSavedDetails()){const wanted=desiredReport();if(!hasSavedPage(wanted.page,wanted.scope)&&!failedSavedPages.has(wanted.page+':'+wanted.scope))return wanted;}
 if(preloadReady)for(const page of ['FINANCE','ANALYSIS'] as const)if(!hasSavedPage(page,'ALL')&&!failedSavedPages.has(page+':ALL'))return {page,scope:'ALL'};
 return null;
}
function refreshReportLoading(){const wanted=desiredReport();readingReports.value=!!savedReportsTask&&needsSavedDetails()&&!hasSavedPage(wanted.page,wanted.scope)&&!failedSavedPages.has(wanted.page+':'+wanted.scope);}
async function preloadSavedReports(){
 const epoch=savedReadEpoch;
 // Yield through a painted Basic Information frame before transferring reports.
 await nextTick();await new Promise<void>(resolve=>schedulePresentationTurn(()=>setTimeout(resolve,0)));
 if(!alive||epoch!==savedReadEpoch||!workflow.archiveRestorable||props.meterReports&&!props.factoryScope&&!needsLegacyMeterCards())return;
 preloadReady=true;endAllReportsTiming=beginDesktopTiming('projectAllReports');void readSavedReports();
}
async function readSavedReports(retry=false):Promise<void>{
 if(!alive||!workflow.archiveRestorable||!project.value)return;
 if(retry){const wanted=desiredReport();failedSavedPages.delete(wanted.page+':'+wanted.scope);failedSavedPages.delete(wanted.page+':ALL');}
 if(savedReportsTask){refreshReportLoading();return savedReportsTask;}
 if(!nextSavedReport())return;
 const epoch=savedReadEpoch;
 const task=(async()=>{
  while(alive&&epoch===savedReadEpoch&&workflow.archiveRestorable&&nextSavedReport()){
   // Paint the qualified saved values before asking for complete facts.
   await nextTick();await new Promise<void>(resolve=>schedulePresentationTurn(resolve));
    if(!alive||epoch!==savedReadEpoch||!workflow.archiveRestorable)return;
    const wanted=nextSavedReport();if(!wanted)return;
    // Overlap the two owned background reads, while each page can restore as
    // soon as it is ready. The same epoch/source checks still gate both replies.
    const requests:SavedReportRequest[]=[wanted];
    if(preloadReady&&workflow.supportsPageRead&&wanted.page==='FINANCE'&&wanted.scope==='ALL'&&!hasSavedPage('ANALYSIS','ALL')&&!failedSavedPages.has('ANALYSIS:ALL'))requests.push({page:'ANALYSIS',scope:'ALL'});
    await Promise.all(requests.map(async({page:requested,scope})=>{
    const requestKey=requested+':'+scope;
    const endReportTiming=beginDesktopTiming(requested==='FINANCE'?'projectFinance':'projectAnalysis');let reportTimingOk=false;
    try{
   // Legacy generic archives lack compact cards, but the same qualified page
   // partitions can restore those once both current-run halves are available.
    if(workflow.supportsPageRead){const value=await workflow.readSavedPage(requested,scope);if(!alive||epoch!==savedReadEpoch||!workflow.archiveRestorable)return;if(!value)throw Error('SAVED_PARTITION_UNAVAILABLE');
     const endRestore=beginDesktopTiming('projectPartitionRestore');let restored=false;try{
      const accepted=requested==='FINANCE'?child.value?.restoreSavedFinance?.(restoreSavedFinancialPartition(value)):
       child.value?.restoreSavedPhysical?.(restoreSavedPhysicalPartition(value,!workflow.savedMetrics?.result?.keyMetrics||needsPvConfidenceCards()));
      if(accepted===false)throw Error('SAVED_PARTITION_UNAVAILABLE');
      savedPages.add(requestKey);restored=true;
     }finally{endRestore(restored);}
     }else{
      if(!savedReader){const opened=await workflow.readSaved();if(!alive||epoch!==savedReadEpoch||!workflow.archiveRestorable||!opened?.archive)return;savedReader=createSavedCouplingReader(opened.archive.calculation);}
      const reader=savedReader,result=reader.complete();if(!alive||epoch!==savedReadEpoch||reader!==savedReader||!workflow.archiveRestorable||!project.value)return;
      project.value=markRaw({...project.value,result});savedPages.add('FINANCE:ALL');savedPages.add('ANALYSIS:ALL');child.value?.restoreSavedResult?.(result);
     }
     reportTimingOk=true;for(const key of failedSavedPages)if(key===requestKey||scope==='ALL'&&key.startsWith(requested+':'))failedSavedPages.delete(key);
     if(!failedSavedPages.size){meterReadFailed.value=false;message.value=hasSavedPage('FINANCE','ALL')&&hasSavedPage('ANALYSIS','ALL')?'项目资料与全部已保存结果已打开。':'已打开本页上次保存的测算结果。';}
    }catch{if(alive&&epoch===savedReadEpoch&&workflow.archiveRestorable){failedSavedPages.add(requestKey);if(needsLegacyMeterCards())meterReadFailed.value=true;message.value='部分已保存结果读取未完成，已存资料和指标已保留；请切换到对应页面重试。';}}
    finally{endReportTiming(reportTimingOk);refreshReportLoading();}
    }));
   }
 })();
 savedReportsTask=task;refreshReportLoading();try{await task;}finally{if(savedReportsTask===task){savedReportsTask=null;readingReports.value=false;if(preloadReady){endAllReportsTiming?.(hasSavedPage('FINANCE','ALL')&&hasSavedPage('ANALYSIS','ALL'));if(hasSavedPage('FINANCE','ALL')&&hasSavedPage('ANALYSIS','ALL'))endClickAllTiming();endAllReportsTiming=null;}}}
}
const changedParameter=ref<string|null>(null);
function openChangedParameter(key:string){if(!modificationParameter(key))return false;changedParameter.value=key;changePage('ASSUMPTIONS');return true;}
watch([changedParameter,child,loading],async([key,workspace,busy])=>{
 if(!key||!workspace||busy)return;
 await nextTick();if(changedParameter.value===key&&await workspace.focusChangedParameter(key))changedParameter.value=null;
},{flush:'post'});
function changePage(value:WorkspacePage){
 currentPage.value=value;emit('pageChange',value);refreshReportLoading();
 if(needsSavedDetails())void readSavedReports(true);
 if(value==='PROPOSAL'&&!proposalOpen.value&&!proposalPending.value){
  const id=proposalRows.value.find(r=>r.projectVersionId===proposalCandidate.value?.projectVersionId)?.proposalId;
  if(id)void openProposal(id,false);
 }
}
onBeforeUnmount(()=>{endOpeningTiming(false);endClickFirstTiming(false);endClickAllTiming(false);endOpenTiming(false);endHeadTiming(false);endInputTiming(false);endFirstScreenTiming(false);alive=false;dropSavedReader();stopTimer();workflow.dispose();window.removeEventListener('beforeunload',beforeUnload);stopClose?.();});
// A displayed completion requires an adopted, opened proposal for the same archived calculation.
function readSavedDailyTrialProposal(version:string){
 const saved=proposalOpen.value?.proposal,candidate=proposalCandidate.value;
 if(!saved||!candidate||candidate.projectVersionId!==version||saved.projectVersionId!==version||
   saved.archiveSha256!==candidate.archiveSha256||saved.basis!=='INVESTOR')return null;
 return {projectId:props.projectId,proposalId:saved.proposalId,name:workflow.draft.content.projectName};
}
function readProjectResultTarget(version:string){
 const candidate=proposalCandidate.value,state=assistantState();
 return candidate&&state?.result?.version===version&&!state.busy?{projectId:props.projectId,workspaceId:props.projectId,
  projectVersionId:version,archiveSha256:candidate.archiveSha256,draftRevision:candidate.expectedDraftRevision}:null;
}
function readSavedProjectResult(version:string){
 const saved=readSavedDailyTrialProposal(version),candidate=proposalCandidate.value;
 return saved&&candidate?{projectId:props.projectId,workspaceId:props.projectId,proposalId:saved.proposalId,
  projectVersionId:version,archiveSha256:candidate.archiveSha256,draftRevision:candidate.expectedDraftRevision}:null;
}
// Return only the proposal saved against the current archive; no second calculation.
async function saveDailyStorageProposal(batch?:{workspaceId:string;projectVersionId:string;draftRevision:number|null}){
 const candidate=proposalCandidate.value;
 if(!candidate||proposalListState.value!=='READY'||proposalPending.value)return null;
 if(batch&&(batch.workspaceId!==props.projectId||batch.projectVersionId!==candidate.projectVersionId||
    batch.draftRevision!==candidate.expectedDraftRevision))return null;
 const matches=(row:ProposalSummary)=>row.projectVersionId===candidate.projectVersionId&&row.archiveSha256===candidate.archiveSha256&&
    row.basis==='INVESTOR'&&(!batch||row.draftRevision===candidate.expectedDraftRevision);
 let row=proposalRows.value.find(matches);
 if(batch){
  batchReceipt=candidate;
  if(!row){
   const adopted=await saveProposalSelection(candidate,'INVESTOR',false);
   if(!alive||props.projectId!==batch.workspaceId||!sameSnapshot(proposalCandidate.value,candidate)||
      proposalListState.value!=='READY'||!matches(adopted))return null;
   row=proposalRows.value.find(item=>item.proposalId===adopted.proposalId&&matches(item));
  }
 }else if(!row){
  await adoptProposal(candidate,'INVESTOR');
  row=proposalRows.value.find(matches);
 }
 return row?{projectId:props.projectId,proposalId:row.proposalId,name:workflow.draft.content.projectName}:null;
}
async function openStorageProposal() {
 const candidate = proposalCandidate.value;
 if (!candidate) return;
 changePage('PROPOSAL');
 if (proposalPending.value || proposalRows.value.some(row => row.projectVersionId === candidate.projectVersionId)) return;
 try { await adoptProposal(candidate, 'INVESTOR'); }
 catch { if (alive) proposalError.value = '官方方案保存未完成，请重试采用本次模拟。'; }
}
async function applyAssistantMeterLoad(...args:Parameters<InstanceType<typeof CouplingWorkspace>['applyAssistantMeterLoad']>){
 if(!child.value)throw Error('请等待计量点资料加载。');
 await child.value.applyAssistantMeterLoad(...args);
 if(!await save())throw Error(error.value||'负荷保存未完成。');
}
async function applyAssistantFactoryLoad(...args:Parameters<InstanceType<typeof CouplingWorkspace>['applyAssistantFactoryLoad']>){
 if(!child.value)throw Error('请等待全厂资料加载。');
 await child.value.applyAssistantFactoryLoad(...args);
 if(!await save())throw Error(error.value||'全厂资料尚未保存，请重试。');
}
async function confirmFactoryConnection(numbers:readonly string[],revision:number){
 if(workflow.draft.revision!==revision||!child.value)return false;
 const applied=await child.value.confirmFactoryConnection(numbers);
 if(applied&&!await save())throw Error(error.value||'接入范围尚未保存，请重试。');
 return applied;
}
async function applyAssistantWorkbook(...args:Parameters<InstanceType<typeof CouplingWorkspace>['applyAssistantWorkbook']>){
 if(!child.value)throw Error('请等待项目资料加载。');
 const result=await child.value.applyAssistantWorkbook(...args);
 if((result.changed||workflow.pendingSave||workflow.inputSaveFailed||dirty.value||saving.value)&&!await save())throw Error('本次资料尚未保存，请重试。');
 if(!result.current())throw Error('项目资料已变化，请重新读取后再补充。');
 return {changed:result.changed,touReview:result.touReview,revision:workflow.draft.revision};
}
defineExpose({completeMeterTilt,openChangedParameter,readProjectResultTarget,readSavedProjectResult,openSavedMeterProposal:(id:string)=>openProposal(id,true),readSavedDailyTrialProposal,dailyStorageProposalFailed:()=>proposalListState.value==='FAILED',saveDailyStorageProposal,openStorageProposal,canLeave,runToken,assistantState,readAssistantSavedResult,readAssistantBillDetails,assistantReview,assistantParameterEdit,prepareAssistantParameterValue,applyAssistantParameterEdit,applyAssistantWindMechanism,prepareAssistantRecommendations,openAssistantOutput,openAssistantSection,hasAdoptedProposal,
 prepareAssistantH5,assistantH5State,openAssistantInputExport,exportAssistantProposal,
 retryAssistantH5:()=>assistantH5Page.value?.retryAssistantH5(),
 exportAssistantH5:()=>assistantH5Page.value?.exportFile(),
 applyAssistantMeterLoad,prepareAssistantRun:()=>child.value?.prepareAssistantRun?.()??Promise.resolve(),cancelProjectWork:()=>child.value?.cancelProjectWork?.(),
 applyAssistantProjectSettings:(...args:Parameters<InstanceType<typeof CouplingWorkspace>['applyAssistantProjectSettings']>)=>
  child.value?.applyAssistantProjectSettings(...args)??Promise.resolve('请先等待项目资料加载。'),
 applyAssistantStorageInputs:(...args:Parameters<InstanceType<typeof CouplingWorkspace>['applyAssistantStorageInputs']>)=>
  child.value?.applyAssistantStorageInputs(...args)??Promise.resolve('请先等待项目资料加载。'),
 applyAssistantFactoryLoad,confirmFactoryConnection,
  reviewAssistantWorkbook:(...args:Parameters<InstanceType<typeof CouplingWorkspace>['reviewAssistantWorkbook']>)=>{if(!child.value)throw Error('请等待项目资料加载。');return child.value.reviewAssistantWorkbook(...args);},
  applyAssistantWorkbook,
 applyAssistantBillSettings:(...args:Parameters<InstanceType<typeof CouplingWorkspace>['applyAssistantBillSettings']>)=>
  child.value?.applyAssistantBillSettings(...args)??Promise.resolve('请先等待项目资料加载。'),
 applyAssistantBillArchive:(...args:Parameters<InstanceType<typeof CouplingWorkspace>['applyAssistantBillArchive']>)=>
  child.value?.applyAssistantBillArchive(...args)??{error:'请先等待项目资料加载。'},
 openAssistantSettings:()=>queueOpeningAction('PROJECT'),
 openAssistantWorkbook:(...args:Parameters<InstanceType<typeof CouplingWorkspace>['openEnergyWorkbook']>)=>child.value?.openEnergyWorkbook(...args)??(!child.value?'请先等待项目资料加载。':undefined),
 openAssistantBill:(...args:Parameters<InstanceType<typeof CouplingWorkspace>['openEnergyBill']>)=>
  child.value?.openEnergyBill(...args)??(args[0]&&!child.value?'请先等待项目资料加载。':undefined)});
</script>
<template>
 <section class="project-workspace" :aria-label="assistant ? undefined : '项目测算'">
  <div v-if="!project && !assistant" class="project-opening coupling-workspace project-mode" :data-project-opening-display="openingDisplay?'':undefined" :data-project-opening-basics="currentPage==='BASICS'?'':undefined" :aria-busy="!error">
   <div class="workspace-navigation" data-workspace-navigation><nav class="workspace-page-tabs" role="tablist" aria-label="测算业务流程"><button v-for="[id,label] in openingPages" :id="'workspace-tab-'+id" :key="id" type="button" role="tab" :data-workspace-page="id" :aria-selected="id===currentPage" :aria-controls="'workspace-panel-'+id" title="正在加载项目资料，完成后可用。" disabled>{{label}}</button></nav>
    <div class="workspace-actions" data-workspace-actions data-opening-actions>
     <button type="button" class="workspace-icon" disabled aria-label="更新采用参数" title="正在加载项目资料，完成后可用。"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 7v5h-5M4 17v-5h5M19 12a7 7 0 0 0-12-5L4 10m1 2a7 7 0 0 0 12 5l3-3"/></svg></button>
     <button type="button" class="workspace-icon" disabled :aria-label="openingStatus" :title="openingStatus"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/></svg><span role="status" class="sr-only">{{openingStatus}}</span></button>
     <span class="workspace-icon" aria-disabled="true" :aria-label="openingStatus" :title="openingStatus"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 3h13l4 4v14H3V3h1Zm3 0v6h10V3M7 21v-8h10v8"/></svg></span>
    </div>
   </div>
   <template v-if="currentPage==='BASICS'&&openingView"><div data-project-first-view :inert="!!error" id="workspace-panel-BASICS" role="tabpanel" aria-labelledby="workspace-tab-BASICS"><CouplingBasics :common="openingView.common" :models="openingView.models" :bill="openingView.bill" :region-labels="openingRegions" :timestamps="[]" :load="[]" :opening-preview="true" :initial-bill-view="openingBillView" @bill-view="selectOpeningBillView" @project-settings="queueOpeningAction('PROJECT')" @energy-bill="queueOpeningAction('BILL')"><template v-if="$slots['meter-bar']" #meter-bar><slot name="meter-bar"/></template><template #rooftop-visual><ProjectRooftopVisual :project-id="projectId" :project-name="openingView.common.projectName" opening /></template></CouplingBasics></div><p v-if="error" role="alert">{{error}}</p></template>
   <div v-else :id="'workspace-panel-'+currentPage" role="tabpanel" :aria-labelledby="'workspace-tab-'+currentPage">
    <slot name="meter-bar"/>
    <div class="project-loading-panel" :role="error?'alert':'status'"><span v-if="!error" class="loading-indicator" aria-hidden="true"/>{{error||'加载中…'}}</div>
    <ProjectRooftopVisual v-if="!error&&currentPage==='BASICS'" :project-id="projectId" project-name="当前项目" opening />
   </div>
  </div>
  <CouplingWorkspace :newly-created="initializingNewProject" :input-export="inputExport" v-if="project" :bundled-sample="bundledSample" :visual-account-id="proposalAccountId" :visual-account-epoch="visualAccountEpoch" :assistant="assistant===true" :assistant-intake="assistantIntake??null" :assistant-preview="assistantPreview" :assistant-h5="assistantH5Active" @close-assistant-preview="closeAssistantPreview" :key="workspaceInstance" ref="child" :factory-scope="factoryScope" :meter-ordinal="meterOrdinal" :shared-project="sharedProject" :proposal-enabled="proposalEnabled" :opening-started-at="openingStartedAt" :initial-bill-view="openingBillView" :country-code="country" :context-key="contextKey" :countries="countries" :ports="ports" :parameter-revision="parameterRevision??0" :project="project" :project-status="removing?'正在移除项目…':saving?'正在保存…':message" :project-error="error" :project-busy="saving||removing" :results-loading="loading||!!project.archivePending||readingReports" :active-page="currentPage" @report-select="selectReport" @retry-save="save" @project-change="update" @page-change="changePage" @country-change="country=$event;emit('countryChange',$event)">
   <template v-if="$slots['meter-bar']" #meter-bar><slot name="meter-bar"/></template>
   <template v-if="$slots['input-export']" #input-export><slot name="input-export"/></template>
   <template v-if="$slots['meter-management']" #meter-management><slot name="meter-management"/></template>
   <template v-if="proposalEnabled" #saved-proposals><SavedProposalBar :items="proposalRows" :list-state="proposalListState" :archive-available="savedCalculationAvailable" :offer-creation="true" @open="openProposal($event)" @archive="changePage('ANALYSIS')" @create="changePage('PROPOSAL')"/></template>
   <template v-if="proposalEnabled" #proposal="{basis}">
    <p v-if="proposalError" role="alert">{{proposalError}}</p>
    <p v-if="proposalPending" role="status">正在读取已保存方案…</p>
    <ProposalOutputPage ref="assistantH5Page" :assistant-h5="assistantH5Active" :assistant-complete="assistantH5Active" :assistant-section="assistantPreview" :assistant-png="assistant===true && assistantOutput" :project-id="projectId" :project-name="project.name" :country-code="country" :context-key="contextKey" :bundled-sample="bundledSample===true"
      :draft-months="proposalDraftMonths" :preferred-template-id="proposalEntry?.templateId" :account-id="proposalAccountId ?? null" :candidate="proposalCandidate" :opened="proposalOpen" :history="proposalHistory"
      :pending="proposalPending" :basis="assistantH5Active ? 'INVESTOR' : basis" :adopt="adoptProposal" :edit="editFromProposal" :back-to-draft="clearProposal"><template v-if="$slots['meter-bar']" #meter-bar><slot name="meter-bar"/></template></ProposalOutputPage>
   </template>
  </CouplingWorkspace>
 </section>
</template>

<style scoped>
.project-loading-panel{margin-top:1rem;min-height:8rem;padding:1.25rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:1rem;background:var(--yhc-surface,#fff);color:var(--yhc-text-muted,#526d80);display:flex;align-items:center;justify-content:center;gap:.6rem}.loading-indicator{width:1rem;height:1rem;border:2px solid var(--yhc-line,#dce6ee);border-top-color:var(--yhc-blue-action,#176197);border-radius:50%;animation:opening-spin .8s linear infinite}@keyframes opening-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.loading-indicator{animation:none}}
</style>
