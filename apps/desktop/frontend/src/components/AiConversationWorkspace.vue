<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { dailyAssistantProposal,homeTrialReplyText,isConfirmationTurn,requestsSiteDesign, type AiCitation, type HomeAiAnswer, type HomeConversationTurn } from "../application/homeConversation";
import { isValidKnowledgeVisualReference, type KnowledgeVisualReference } from "../../../../../packages/domain/src/platformKnowledge";
import KnowledgeVisualDialog from "../features/knowledge/KnowledgeVisualDialog.vue";
import AiKnowledgeCard from "../features/knowledge/AiKnowledgeCard.vue";
import AiReplyBody from "./AiReplyBody.vue";
import AiInstallationSummary from "./AiInstallationSummary.vue";
import AiSavedProjectProposal from './AiSavedProjectProposal.vue';
import type {ProjectResultReference} from '../application/projectResultHistory';
import { answerDetails, type AnswerDetail } from '../application/aiPresentationPreference';
import { storageEquipmentLabel,projectAiExecutionState,projectAiResultDisplay, type ProjectAiCard, type ProjectAiSeed, type ProjectAiState, type ProjectAiStep } from '../application/projectAi';
import { previewSections, type WorkspacePreviewSection } from './workspacePreview';
import { modelLabel } from '../application/couplingProjection';
import {isWebEdition} from '../application/webEdition';
import { defaultDesktopBrandName, useConversationNames } from "../application/desktopBrand";
import { contextualFollowUps } from "../application/systemGuide";
import { platformTariffGuidance,tariffAnswerText,type PendingTariffQuestion,type TariffDetail } from "../application/platformTariffQuestion";
import TariffOriginal from "./TariffOriginal.vue";
import type {CatalogContentScope} from '../application/catalogTypes';
import type { BillZipConfirmation, BillZipBatchConfirmation, BillZipConversationItem } from "../application/billZipIntake";
import type { ModelCode } from "../application/couplingTypes";
import { capacityText } from "../application/gridCapacity";
import BillZipReview from "./BillZipReview.vue";
import ExcelWorkbookReview from './ExcelWorkbookReview.vue';
import MeterLoadArchiveReview from "./MeterLoadArchiveReview.vue";
import type { MeterLoadConfirmation } from "../application/meterLoadIntake";
import AiAccessCard from './AiAccessCard.vue';
import type {ConversationAccessPrompt} from '../application/conversationAccess';
import ConversationComposer from "./ConversationComposer.vue";
import AiWorkflowQuestionCard from './AiWorkflowQuestionCard.vue';
import AiMaterialOwnershipCard from './AiMaterialOwnershipCard.vue';
import AiPvIntakeCard from './AiPvIntakeCard.vue';
import AiProjectParameterQuestion from './AiProjectParameterQuestion.vue';
import {pvRecommendedAreaConflict,type AiMaterialProject,type PvProjectIntake,type PvIntakeState} from '../application/pvAssistantIntake';
import type {ProjectParameterChange,ProjectParameterQuestion} from '../application/projectParameterEdit';
import {readWindMechanismAnswer,type WindMechanismQuestion} from '../application/projectWindMechanism';
import AiCalculationConfirmButton from './AiCalculationConfirmButton.vue';
import WorkspacePreviewDialog from "./WorkspacePreviewDialog.vue";
import {projectConversationMessage} from '../application/projectConversationPresentation';
import AiConfirmedCard from './AiConfirmedCard.vue';
import {assistantCanAsk,assistantProjectGoal} from '../application/assistantProjectFlow';
import {captureConfirmation,type ConfirmationSnapshot} from '../application/aiConfirmationPresentation';

const props = defineProps<{modificationBusy?:boolean|undefined;
  tariffScope?:CatalogContentScope|null|undefined;
  enteringFromHome?:boolean;
  dailyStorageRun?:{turnId:number;status:string;failed:boolean}|null;
  knowledgeAvailable?: boolean; knowledgeConnected?: boolean; accountEpoch?: number | undefined;
  detailAvailable?: boolean; detailEnabled?: boolean; savedDetail?: AnswerDetail | null;
  temporaryDetail?: AnswerDetail | null; detailSuggestion?: AnswerDetail | null;
  projectName?: string | undefined; temporaryProjectName?:boolean; automaticProposalPending?:boolean; contextKey?:string; objective: string; draftAvailable: boolean; draftBusy: boolean;
  conversation: readonly HomeConversationTurn[]; conversationBusy: boolean; sending: boolean;
  attachmentOwner?:string|null; attachmentReset?:number; accessPrompt?:ConversationAccessPrompt|null; conversationMessage: string; aiAvailable: boolean; projectSuggestion: number | null; retryTurn: number | null;
  materialOwnership?:{id:string;source:AiMaterialProject|null;text:string;preferred?:'CURRENT'|'NEW';files?:File[];message?:string}|null;materialProjects?:readonly AiMaterialProject[];materialRouting?:boolean;materialHintsLoading?:boolean;materialHintsMessage?:string;queuedMaterial?:{id:string;text:string;error:string;processing:boolean;archiveId?:number|null}|null;independentSource?:string|null;independentIntake?:boolean;
  arrivingMaterial?:{id:string;text:string;files:readonly string[];error:string}|null;
  pvAreaConfirmed?:boolean;
  pvIntake?:PvProjectIntake|null;pvResolved?:boolean;pvDirectoryUnavailable?:boolean;pvPhase?:'CHOICE'|'CAPACITY';pvState?:PvIntakeState|null;pvBusy?:boolean;pvMessage?:string;pvAuto?:'PROPOSAL'|'EXPORT'|null;pvLimit?:boolean;
  parameterChange?:ProjectParameterChange|null;parameterQuestion?:ProjectParameterQuestion|null;parameterApplying?:boolean;
  intake?:ProjectAiSeed|null; projectState?:ProjectAiState|null;
  hasAdoptedProposal?: boolean;
  storageAssessmentPending?: boolean;
  storageAssessment?: boolean;
  boardCard?:ProjectAiCard|undefined;
  boardRelated?: readonly string[];
  replyGuide?:{turnId:number;text:string}|null;
  recommendations?:boolean;
  tariffQuestion?:PendingTariffQuestion|null;
  reviewRequested?:boolean;
  reviewRequestId?:number|undefined;
  billFlow?: { archiveId:number; stage:'settings'|'bill'|'capacity'|'running'|'result'; confirmation:BillZipConfirmation;auto?:boolean;rounds?:number;
    message:string; error:string } | null;
  h5?: {html:string;error:string;message:string;canExport:boolean;busy?:boolean}|null;
  billZipItems?: readonly BillZipConversationItem[];
  projectSteps?: readonly ProjectAiStep[];
  progress?: readonly {text:string}[];
}>();
const emit = defineEmits<{
  "update:temporaryDetail": [value: AnswerDetail | null];
  retryDailyStorage:[turnId:number]; openDailyStorage:[projectId:string,proposalId?:string];
  recordConfirmation:[snapshot:ConfirmationSnapshot,accept:(saved:boolean)=>void,key:string,change?:import('../application/projectModification').AreaConfirmationChange];
  viewModification:[turnId:number];
  saveDetail: []; acceptDetail: []; clearDetail: []; toggleDetail: [];
  "update:objective": [value: string]; send: []; accessAction: []; retry: []; createProject: [];
  materialDestination:[destination:{kind:'CURRENT'|'EXISTING'|'NEW';projectId?:string}];materialCancel:[];cancelIndependent:[];retryMaterial:[id:string];cancelMaterial:[id:string];retryArriving:[];cancelArriving:[];
   pvCancel:[];pvAnswer:[text:string];pvBranch:[kind:'EXPORT'|'CREATE'];pvConfirm:[choices:Partial<Record<ModelCode,string>>,manual:Partial<Record<ModelCode,string>>];pvPrerequisite:[pvTiltDeg:string];pvArea:[areaM2:string,applied:(ok:boolean)=>void,tier?:string];pvRetry:[];pvReview:[];pvBack:[];
  confirmParameter:[change:ProjectParameterChange];parameterAnswer:[answer:{key:string;inputText:string}];cancelParameter:[];
  confirmWindMechanism:[answer:{contextKey:string|undefined;question:WindMechanismQuestion;values:Record<string,string>;revision:number;meterNumber:string|null|undefined}];
  confirmIntake:[];cancelIntake:[];openSettings:[];openBill:[];confirmRun:[tiers?:Partial<Record<ModelCode,string>>,reviewRequestId?:number];
  showRecommendations:[];applyStorageUnits:[count:string];
  showOutput:[version:string];exportBaseData:[version:string];saveProposal:[format:'WORD'|'PDF'|'PPT'|'EXCEL',version:string];openAssessmentProject:[];retryAssessmentProject:[];generateStorageProposal:[];previewSection:[section:WorkspacePreviewSection];askRelatedQuestion:[question:string];scrollToLatest:[];openTariffLibrary:[reply:string|TariffDetail];tariffAnswer:[text:string];tariffCancel:[];
  inspectArchives:[files:File[], accept:()=>void]; inspectSiteImage:[file?:File, accept?:()=>void];
  dismissBillZip:[id:number];confirmBillZip:[id:number,confirmation:BillZipConfirmation,auto?:boolean];confirmBillBatch:[id:number,confirmation:BillZipBatchConfirmation,auto?:boolean];
  exportBillBase:[id:number,confirmation:BillZipBatchConfirmation];
  stageWorkbook:[id:number,candidateId:string,confirmed?:boolean];
  confirmMeterLoad:[id:number,confirmation:MeterLoadConfirmation];openArchiveExpert:[projectId:string];openArchivePointProposal:[projectId:string,ordinal:number,proposalId:string];openMeterLoadProposal:[proposalId?:string];
  retryBillFlow:[];adjustBillCapacity:[];retryH5:[];exportH5:[];
  openKnowledgeReference:[citation: AiCitation] }>();
const resultPreviewSections = [...previewSections('ANALYSIS'), ...previewSections('FINANCE')];
const projectExecution=computed(()=>projectAiExecutionState(props.projectState));
// Empty working drafts are an introduction, not a request to confirm defaults.
const blankProject=computed(()=>!!props.projectState&&!props.projectState.result&&!props.projectState.models.length&&
 !props.projectState.regions.length&&!props.projectState.loadOrigin&&!props.projectState.billMonths.length&&!props.conversation.length);
const fullProjectReview=computed(()=>props.reviewRequested===true||props.storageAssessment===true);
const conversationRoot=ref<HTMLElement|null>(null),dockTarget=ref<HTMLElement|null>(null);
function revealFocus(event:FocusEvent){
 const target=event.target;
 if(!(target instanceof HTMLElement)||target.closest('[data-conversation-dock]'))return;
 const dock=conversationRoot.value?.querySelector<HTMLElement>('[data-conversation-dock]');
 if(!dock)return;
 const box=target.getBoundingClientRect(),overlay=dock.getBoundingClientRect();
 if(box.bottom>overlay.top&&box.top<overlay.bottom)target.scrollIntoView({block:'start',inline:'nearest'});
}
const recording=ref(false),confirmationMessage=ref('');
const dismissedWind=ref(''),windAnswerError=ref('');
const windQuestionKey=computed(()=>JSON.stringify([props.contextKey,props.projectState?.revision,props.projectState?.meterNumber,props.projectState?.requiredWindMechanism]));
const windQuestion=computed(()=>dismissedWind.value===windQuestionKey.value?null:props.projectState?.requiredWindMechanism??null);
const windFields=computed(()=>windQuestion.value?.fields.map(field=>({id:field.key,label:field.label+'（'+(field.kind==='ratio'?'%':field.unit)+'）',kind:'decimal' as const,required:true,
 pattern:field.kind==='integer'?'^\\d+$':'^\\d+(?:\\.\\d{1,24})?$',maxLength:32}))??[]);
watch(windQuestionKey,()=>{windAnswerError.value='';});
const submitted=ref(new Set<string>()),recordIds=new Map<string,string>();
const areaReceipts=new Map<string,import('../application/aiConfirmationPresentation').ConfirmationSnapshot>();
const businessBusy=computed(()=>!!(props.projectState?.busy||props.pvBusy||props.materialRouting||props.parameterApplying||props.draftBusy||props.conversationBusy||props.sending));
watch(businessBusy,(busy,previous)=>{if(previous&&!busy)submitted.value=new Set();});
let alive=true;onBeforeUnmount(()=>{alive=false;});
const confirmationScope=(key='')=>{
 const targetId=key.startsWith('ownership-')&&key.includes(':')?key.slice(key.indexOf(':')+1):undefined;
 const target=targetId?props.materialProjects?.find(p=>p.id===targetId):undefined;
  return JSON.stringify([props.contextKey,props.projectName,props.projectState?.revision,props.projectState?.meterNumber,props.projectState?.requiredWindMechanism,props.projectState?.factoryLoad,props.projectState?.capacityGroups,props.projectState?.failure,props.reviewRequestId,
  props.materialOwnership?.id,props.materialOwnership?.message,targetId?[targetId,target?.name??null]:null,props.intake,props.pvIntake,props.pvState,props.pvPhase,props.pvMessage,props.parameterChange,props.parameterQuestion,props.billFlow?.stage,props.billFlow?.error,
   props.conversationMessage,props.tariffQuestion,props.billZipItems?.map(x=>[x.id,x.phase,x.phase==='ready'?x.error:'',x.workbookAdoptions])]);
};
const visibleConfirmation=(key:string)=>!submitted.value.has(key+confirmationScope(key));
async function confirmCard(key:string,action:()=>void,selection?:string,sourceKey=key,sectionId?:string,consume=true,change?:import('../application/projectModification').AreaConfirmationChange){
 if(recording.value||props.draftBusy||props.conversationBusy||props.sending)return;
 const scope=confirmationScope(key),token=key+scope;
 if(consume&&submitted.value.has(token)&&!(key.startsWith('ownership-')&&props.materialOwnership?.message))return;
 const card=Array.from(conversationRoot.value?.querySelectorAll<HTMLElement>('[data-confirmation-key]')??[]).find(el=>el.dataset.confirmationKey===sourceKey);
 const root=sectionId?Array.from(card?.querySelectorAll<HTMLElement>('[data-excel-candidate]')??[]).find(el=>el.dataset.excelCandidate===sectionId):card;
 if(!root)return;
 recording.value=true;confirmationMessage.value='';
 try{
  await nextTick();
  if(!alive||scope!==confirmationScope(key)){if(alive)confirmationMessage.value='项目资料已变化，请核对后重新确认。';return;}
  const areaReceiptKey=key==='pv-area'&&selection ? JSON.stringify([scope,selection]) : null;
  let snapshot=areaReceiptKey ? areaReceipts.get(areaReceiptKey) : undefined;
  if(!snapshot){
   snapshot=captureConfirmation(root,'preview');
   if(selection)snapshot.nodes.push({tag:'p',className:'confirmed-selection',children:['选择：'+selection]});
   const signature=token+JSON.stringify(snapshot.nodes);
   const id=recordIds.get(signature)??'confirmation-'+crypto.randomUUID();recordIds.set(signature,id);snapshot.id=id;
   if(areaReceiptKey)areaReceipts.set(areaReceiptKey,snapshot);
  }
  const recordedSnapshot=snapshot;
  const saved=await new Promise<boolean>(resolve=>{const timer=setTimeout(()=>resolve(false),30000);emit('recordConfirmation',recordedSnapshot,value=>{clearTimeout(timer);resolve(value);},key,change);});
  if(!alive)return;
  if(!saved){confirmationMessage.value='确认信息未能写入聊天记录，请重试。';return;}
  if(scope!==confirmationScope(key)){confirmationMessage.value='项目资料已变化，请核对后重新确认。';return;}
  if(consume)submitted.value=new Set([...submitted.value,token]);action();await nextTick();
 }catch{if(alive)confirmationMessage.value='确认信息暂时无法保存，请重试。';}
 finally{if(alive)recording.value=false;}
}
function confirmRunCard(key:string,tiers?:Partial<Record<ModelCode,string>>,id?:number){
 const frozen=tiers?{...tiers}:undefined;
 void confirmCard(key,()=>id===undefined?emit('confirmRun',frozen):emit('confirmRun',frozen,id),'按以上资料测算');
}
function confirmPvCapacity(choices:Partial<Record<ModelCode,string>>,manual:Partial<Record<ModelCode,string>>,areaApplied=false){
 const frozenChoices={...choices},frozenManual={...manual};
 if(areaApplied){emit('pvConfirm',frozenChoices,frozenManual);return;}
 void confirmCard('pv',()=>emit('pvConfirm',frozenChoices,frozenManual),'确认容量并创建、测算');
}
function confirmParameterCard(change:ProjectParameterChange){void confirmCard('parameter',()=>emit('confirmParameter',change),'确认修改');}
function confirmTariffCard(values:Record<string,string>){
 const text=(props.tariffQuestion?.fields??[]).map(f=>values[f.id]?.trim()).filter(Boolean).join('，');
 if(text)void confirmCard('tariff',()=>emit('tariffAnswer',text),'查询：'+text);
}
function confirmWindMechanism(values:Record<string,string>){
 const question=windQuestion.value,revision=props.projectState?.revision,meterNumber=props.projectState?.meterNumber;
 if(!question||revision==null||businessBusy.value)return;
 try{readWindMechanismAnswer(question,values);}catch(error){windAnswerError.value=String((error as Error).message);return;}
 const answer={contextKey:props.contextKey,question:JSON.parse(JSON.stringify(question)) as WindMechanismQuestion,values:{...values},revision,meterNumber};
 void confirmCard('wind-mechanism',()=>emit('confirmWindMechanism',answer),'采用本次风电机制测算假设');
}
function confirmOwnershipCard(destination:{kind:'CURRENT'|'EXISTING'|'NEW';projectId?:string}){
 const frozen={...destination},key=destination.kind==='NEW'?'ownership-NEW':'ownership-'+destination.kind+':'+(destination.projectId??'');
 void confirmCard(key,()=>emit('materialDestination',frozen),undefined,'ownership');
}
function choosePvBranchCard(kind:'EXPORT'|'CREATE'){
 // Opening the original export dialog is repeatable; cancelling it must retain both choices.
 void confirmCard('pv-branch-'+kind,()=>emit('pvBranch',kind),kind==='EXPORT'?'导出基础数据':'按默认推荐容量创建项目','pv',undefined,kind!=='EXPORT');
}
watch([()=>props.materialOwnership?.id,()=>!!props.pvIntake,()=>props.pvPhase,()=>!!props.parameterChange,()=>!!props.parameterQuestion,()=>props.recommendations],()=>{
 const keep=new Set(submitted.value);
 for(const key of keep)if((!props.materialOwnership&&key.startsWith('ownership'))||(!props.parameterChange&&!props.parameterQuestion&&key.startsWith('parameter'))||key.startsWith('pv')||(!props.recommendations&&key.startsWith('recommendations')))keep.delete(key);
 submitted.value=keep;
});
function pendingArchive(item:Extract<Item,{kind:'bill-zip'}>){
 const a=item.archive;
 if(item.display==='receipt')return false;
 if(a.phase==='load-ready')return true;
 if(a.phase!=='ready')return false;
 return a.data.meters.some(m=>!a.adoptedKeys?.includes(m.key))||!!a.excelContent?.candidates.some(c=>
  !c.duplicateOf&&['ENERGY','PRICE','BILL'].includes(c.kind)&&(!a.workbookAdoptions?.[c.id]||['REVIEW','ERROR','SAVING'].includes(a.workbookAdoptions[c.id]!.status)));
}
function pendingItem(item:Item){
 return item.kind==='intake'||item.kind==='recommendations'||item.kind==='overview'&&(props.reviewRequested===true||!blankProject.value&&!props.projectState?.result&&projectExecution.value.ready)||
  item.kind==='bill-flow'&&(!!props.billFlow?.error||props.billFlow?.stage==='capacity'&&billCapacityNeedsChoice.value)||item.kind==='bill-zip'&&pendingArchive(item);
}
const knowledgeDialog = ref<InstanceType<typeof KnowledgeVisualDialog>>();
const knowledgeVisuals = shallowRef<KnowledgeVisualReference[]>([]);
function visualReferences(answer: HomeAiAnswer) {
  return (answer.visualReferences ?? []).filter(ref =>
    isValidKnowledgeVisualReference(ref) && answer.citations.some(c => c.articleId === ref.articleId && c.version === ref.articleVersion)
  );
}
async function openKnowledgeVisual(reference: KnowledgeVisualReference) {
  knowledgeVisuals.value = [reference];
  await nextTick();
  knowledgeDialog.value?.open(reference.assetId, reference.articleId);
}
const names = useConversationNames();
const brandName = computed(() => names?.value.assistant ?? defaultDesktopBrandName);
type Item = {key:string;kind:'turn';turn:HomeConversationTurn;assistant?:HomeAiAnswer;savedProposal?:ReturnType<typeof dailyAssistantProposal>;tariff:boolean;related:string[]}
  | {key:string;kind:'board';card:ProjectAiCard;related:string[]}
  | {key:string;kind:'bill-zip';archive:BillZipConversationItem;display:'review'|'receipt'|'next-meter'}
  | {key:string;kind:'project-step';step:ProjectAiStep}
  | {key:string;kind:'overview'|'intake'|'recommendations'|'bill-flow'|'h5'};
const tierChoices=ref<Partial<Record<ModelCode,string>>>({});
const storageUnits=ref('');
const canApplyStorageUnits=computed(()=>/^\d{1,16}$/u.test(storageUnits.value)&&Number.isSafeInteger(Number(storageUnits.value))&&
   Number(storageUnits.value)>0&&!props.projectState?.busy&&!props.sending&&!recording.value);
function applyStorageUnits(){
  const count=storageUnits.value;
  if(canApplyStorageUnits.value)void confirmCard('recommendations',()=>emit('applyStorageUnits',count),'储能按 '+count+' 台测算');
}
const savedProposal=ref<ProjectResultReference|null>(null);
watch(()=>props.contextKey,()=>{savedProposal.value=null;});
const h5Open=ref(false);
const priorH5=ref('');
const previewH5=computed(()=>priorH5.value||props.h5?.html||'');
function openH5(html=''){priorH5.value=html;h5Open.value=true;}
function closeH5(){h5Open.value=false;priorH5.value='';}
watch(()=>props.billFlow?.confirmation,()=>{tierChoices.value={};closeH5();});
watch(()=>props.recommendations,visible=>{if(!visible){tierChoices.value={};storageUnits.value='';}});
watch(()=>props.h5?.html,html=>{if(!html&&!priorH5.value)closeH5();});
const chosenTier=(model:ModelCode,fallback:string|null)=>tierChoices.value[model]??fallback;
function confirmedTiers(){
  return Object.fromEntries((props.projectState?.capacityGroups??[]).flatMap(group=>{
    const value=chosenTier(group.model,group.selected);
    return value!==null&&group.options.some(option=>option.available&&option.value===value)?[[group.model,value]]:[];
  }));
}
const completeTierChoice=computed(()=>props.projectState?.capacityGroups?.every(group=>
  !group.options.some(option=>option.available)||group.options.some(option=>option.available&&option.value===chosenTier(group.model,group.selected)))??true);
const billAreaConflict=computed(()=>pvRecommendedAreaConflict(props.projectState?.capacityGroups??[],{}));
const billCapacityNeedsChoice=computed(()=>!props.billFlow?.auto||assistantCanAsk(props.billFlow.rounds??0)&&!!billAreaConflict.value);
const canConfirmBillCapacity=computed(()=>props.projectState?.ready&&completeTierChoice.value&&
  (!props.projectState.result||props.projectState.capacityGroups?.some(group=>group.selected!==chosenTier(group.model,group.selected))));
const boardEvents=shallowRef<{after:number|null;item:Item;order?:number}[]>([]);
let boardSequence=0;
function relatedQuestions(questions?: readonly string[]): string[] {
  return [...new Set(questions?.map(question => question.trim()).filter(Boolean))].slice(0, 3);
}
function relatedOrGuides(related: string[], question: string, answer: string): string[] {
  return contextualFollowUps(question,answer,related);
}
const suggestionBoundary=ref(0);
watch(()=>[props.contextKey,props.projectName],()=>{suggestionBoundary.value=props.conversation.at(-1)?.id??0;boardEvents.value=[];},{flush:'sync'});
watch(()=>props.boardCard?.page,()=>{
  if(!props.boardCard)return;
  const after=props.conversation.at(-1)?.id??null;
  const item = { key: 'board-'+(++boardSequence), kind: 'board' as const, card: props.boardCard,
    related: relatedOrGuides(relatedQuestions(props.boardRelated), "", props.boardCard.label+" "+props.boardCard.rows.map(([label])=>label).join(" ")) };
  boardEvents.value=[...boardEvents.value.slice(-19),{after,item}];
},{immediate:true});
function currentResult(step:ProjectAiStep){
  return !!step.resultVersion && props.projectState?.result?.version===step.resultVersion;
}
const historyVisible = ref(60);
// Membership is a short live lease. Remove both the quote and derived suggestions at expiry.
const readingTime = ref(Date.now());
watch(() => [props.conversation.map(turn => turn.assistant?.validUntilEpochSeconds), readingTime.value] as const,
  ([deadlines], _, cleanup) => {
    const now = Date.now();
    const next = Math.min(...deadlines.map(value => (value ?? 0)*1000).filter(value => value > now));
    if (Number.isFinite(next)) {
      const timer = setTimeout(() => { readingTime.value = Date.now(); }, Math.min(61000, next - now));
      cleanup(() => clearTimeout(timer));
    }
  }, {immediate:true});
const visibleTurns = computed(() => props.conversation.slice(-historyVisible.value).map(turn => {
  const until = turn.assistant?.validUntilEpochSeconds;
  if (until === undefined || Number.isSafeInteger(until) && until*1000 > Math.max(readingTime.value, Date.now())) return turn;
  return {...turn, assistant:{kind:'INSUFFICIENT' as const, text:'阅读时间已到，请重新打开对话。', citations:[]}};
}));
// During inspection the archive itself owns the visible message. Keep the
// queue for cancellation/error handling, never deduplicate by message text.
const archiveOwnsQueue=computed(()=>{
 const q=props.queuedMaterial;
 return !!q?.processing&&!q.error&&q.archiveId!=null&&props.billZipItems?.some(item=>item.id===q.archiveId);
});
const independentExport=computed(()=>assistantProjectGoal(props.billZipItems?.at(-1)?.objective??'')==='EXPORT');
const meterProgress = computed(() => props.billZipItems?.find(item => item.phase==='load-running')?.message);
const followUpsBlocked=computed(()=>props.automaticProposalPending||businessBusy.value||!!props.conversationMessage||!!props.projectState?.failure||props.retryTurn!==null||!!props.materialOwnership||!!props.queuedMaterial||!!props.pvIntake||
  !!props.parameterChange||!!props.parameterQuestion||!!windQuestion.value||!!props.intake||!!props.recommendations||!!props.billFlow||!!props.projectState&&!props.projectState.result||
 (props.billZipItems??[]).some(archive=>pendingArchive({key:'review',kind:'bill-zip',archive,display:'review'})));
function showTurnFollowUps(item:Extract<Item,{kind:'turn'}>){
 return !followUpsBlocked.value&&item.turn.id===props.conversation.at(-1)?.id&&item.turn.id>suggestionBoundary.value&&
  boardEvents.value.at(-1)?.after!==item.turn.id&&
  (item.assistant?.kind==='ANSWER'||item.assistant?.kind==='KNOWLEDGE'||!!item.assistant?.projectCard);
}
function showBoardFollowUps(item:Extract<Item,{kind:'board'}>){
 const latest=boardEvents.value.at(-1);
 return !followUpsBlocked.value&&latest?.item.key===item.key&&latest.after===(props.conversation.at(-1)?.id??null);
}
const timeline=computed<Item[]>(()=>{
  const items:Item[]=[];
  const archiveId=props.billFlow?.archiveId;
  const events=[...(props.billZipItems??[]).map(archive => ({
    after: archive.after, order: archive.order,
    item: { key: 'bill-zip-'+archive.id, kind: 'bill-zip', archive,
      display: archive.id===archiveId ? 'receipt' : 'review' } satisfies Item,
  })), ...(props.projectSteps??[]).flatMap(step=>{
    const entry={after:step.after,order:step.order,item:{key:'step-'+step.id,kind:'project-step',step} satisfies Item};
    return currentResult(step)&&(props.billFlow?.stage==='result'||!!props.h5)
      ? [entry,{after:step.after,order:step.order,item:{key:'h5-'+step.id,kind:'h5'} satisfies Item}]
      : [entry];
  }), ...boardEvents.value].sort((a,b)=>(a.order??Infinity)-(b.order??Infinity));
  const oldest=visibleTurns.value[0]?.id??Infinity;
  // A blocked point can be technically ready even when the current bill cannot
  // be settled. Keep the batch receipt visible until a new action or review.
  const last=events.at(-1)?.item;
  const blockedReceipt=last?.kind==='bill-zip'&&last.archive.phase==='load-result'&&
    last.archive.result.individualOnly&&last.archive.result.blocked?.length&&
    (last.archive.after??0)>=(visibleTurns.value.at(-1)?.id??0);
  if((!blockedReceipt||fullProjectReview.value)&&!props.automaticProposalPending&&props.projectState&&(!props.projectState.result||fullProjectReview.value)&&!props.billFlow&&!meterProgress.value&&!props.materialOwnership&&!props.parameterChange&&!props.parameterQuestion&&!props.pvIntake&&!props.recommendations&&
   !events.some(event=>event.item.kind==='bill-zip'&&pendingArchive(event.item)))items.push({key:'overview',kind:'overview'});
  items.push(...events.filter(event=>event.after===null||event.after<oldest).map(event=>event.item));
  for(const turn of visibleTurns.value){
    const failed = turn.id === props.retryTurn || (turn.pending && !props.conversationBusy);
    const recoverPending = !turn.assistant && failed && !props.accessPrompt && !props.conversationMessage;
    const tariff = !props.projectName && (recoverPending || turn.assistant?.kind === "LOCAL_WORKFLOW")
      ? platformTariffGuidance(turn.message, null) : null;
    const original = turn.assistant ?? (tariff ? {kind:"LOCAL_WORKFLOW" as const,text:tariff,citations:[]} : undefined);
    const assistant = original?.kind==='LOCAL_WORKFLOW'?{...original,text:tariffAnswerText(original.text,original.tariffDetail)}:original;
    const related = relatedQuestions(assistant?.relatedQuestions);
    const needsGuide = !isConfirmationTurn(turn)&&(assistant?.kind === "ANSWER" || assistant?.kind === "KNOWLEDGE" ||
      assistant?.kind === "LOCAL_WORKFLOW" || (!assistant && failed));
    const tariffReply = assistant?.kind === "LOCAL_WORKFLOW" && /· 平台分时电价|代理购电价，请在电价库/u.test(assistant.text);
    items.push({key:'turn-'+turn.id,kind:'turn',turn,savedProposal:dailyAssistantProposal(assistant),...(assistant ? {assistant} : {}),tariff:!!(tariff || tariffReply),related:assistant?.tariffDetail?[]:
      assistant?.kind==='KNOWLEDGE' ? contextualFollowUps(turn.message,assistant.text,related,false) : needsGuide ? relatedOrGuides(related, turn.message, assistant?.text ?? "") : related});
    items.push(...events.filter(event=>event.after===turn.id).map(event=>event.item));
  }
  if(props.intake)items.push({key:'intake',kind:'intake'});
  if(props.recommendations)items.push({key:'recommendations',kind:'recommendations'});
  if(props.billFlow){
    if(props.billFlow.stage!=='result')items.push({key:'bill-flow',kind:'bill-flow'});
    if(props.billFlow.stage==='result'&&props.projectState?.result){
      const archive=props.billZipItems?.find(item=>item.id===archiveId);
      if(archive?.phase==='ready'&&archive.data.meters.some(meter=>!archive.adoptedKeys?.includes(meter.key))){
        items.push({key:'bill-zip-next-'+archive.id,kind:'bill-zip',archive,display:'next-meter'});
      }
    }
  }
  return items;
});
const hasPendingConfirmation=computed(()=>recording.value||!!props.materialOwnership||!!props.queuedMaterial||!!props.arrivingMaterial?.error||
  !!(props.tariffQuestion?.fields?.length&&visibleConfirmation('tariff'))||
  !!(props.pvIntake&&!props.materialOwnership&&!props.pvDirectoryUnavailable&&!props.pvLimit&&visibleConfirmation('pv')&&
    (!props.pvResolved||!props.pvAuto||!!props.pvState?.requiredPvTilt||!props.pvAreaConfirmed&&!!pvRecommendedAreaConflict(props.pvState?.capacityGroups??[],{})))||!!(props.parameterChange&&!props.materialOwnership&&visibleConfirmation('parameter'))||!!(props.parameterQuestion&&!props.materialOwnership&&visibleConfirmation('parameter-question'))||
  !!(windQuestion.value&&!props.materialOwnership&&!props.pvIntake&&!props.parameterChange&&!props.parameterQuestion&&visibleConfirmation('wind-mechanism'))||
 timeline.value.some(item=>pendingItem(item)&&visibleConfirmation(item.key)));
watch([() => props.conversation.at(-1)?.assistant, () => timeline.value.at(-1)?.key, () => props.conversationMessage,
  () => props.billZipItems?.at(-1)?.phase,meterProgress,()=>props.billFlow?.stage,()=>!!props.h5?.html,()=>props.progress?.map(step=>step.text).join('\n')], async () => {
  await nextTick();
  emit('scrollToLatest');
}, { flush: "post", immediate: true });
</script>

<template>
  <AiSavedProjectProposal v-if="savedProposal" :key="savedProposal.proposalId" :reference="savedProposal" :account-id="attachmentOwner" :context-key="contextKey" @close="savedProposal=null" />
  <button v-if="storageAssessmentPending && !sending" type="button" @click="emit('retryAssessmentProject')">重试打开储能项目</button>
  <section ref="conversationRoot" class="approved-project-conversation" :class="{'from-home-conversation':enteringFromHome}" aria-labelledby="approved-ai-title" @focusin="revealFocus">
    <header>
      <h1 id="approved-ai-title">{{ projectName ? 'AI智能工作台' : 'AI 对话' }}</h1>
      <p>{{ projectName ? '当前项目 · ' + projectName : '对话记录' }}</p>
      <p v-if="automaticProposalPending" role="status" data-ai-auto-proposal-status>{{ isWebEdition() ? '正在测算，完成后在这里显示结果。' : '正在测算并准备方案，无需再次确认。' }}</p>
    </header>
    <details v-if="detailAvailable" class="conversation-preferences">
      <summary>回答偏好</summary>
      <p>当前默认 {{ detailEnabled ? answerDetails.find(([id]) => id === savedDetail)?.[1] ?? '标准' : '已停用' }}</p>
      <label>本次回答
        <select :value="temporaryDetail ?? ''" :disabled="sending"
          @change="emit('update:temporaryDetail', (($event.target as HTMLSelectElement).value || null) as AnswerDetail | null)">
          <option value="">按默认</option>
          <option v-for="[id, label] in answerDetails" :key="id" :value="id">{{ label }}</option>
        </select>
      </label>
      <button type="button" :disabled="!temporaryDetail || sending" @click="emit('saveDetail')">保存为默认</button>
      <button type="button" @click="emit('toggleDetail')">{{ detailEnabled ? '停用偏好' : '启用偏好' }}</button>
      <button type="button" @click="emit('clearDetail')">清除偏好</button>
      <button v-if="detailSuggestion" type="button" @click="emit('acceptDetail')">
        采用建议 {{ answerDetails.find(([id]) => id === detailSuggestion)?.[1] }}
      </button>
    </details>
    <button v-if="visibleTurns.length < conversation.length" type="button" @click="historyVisible += 60">查看更早对话</button>
    <slot name="meter-bar"/>
    <ol v-if="timeline.length" class="approved-conversation-history" aria-label="对话记录">
    <template v-for="item in timeline" :key="item.key">
      <li v-if="item.kind==='turn'">
        <div v-if="!isConfirmationTurn(item.turn)" class="chat-user"><b>{{ names?.user ?? '访客' }}</b><p>{{ item.turn.message }}</p></div>
        <div v-if="item.assistant" class="approved-conversation-reply chat-assistant">
          <b>{{ brandName }}</b>

          <AiConfirmedCard v-if="isConfirmationTurn(item.turn)&&item.assistant.confirmationCard" :snapshot="item.assistant.confirmationCard" :view-change="!!item.assistant.modificationLink" :disabled="businessBusy||modificationBusy===true" @view-change="emit('viewModification',item.turn.id)" />
          <template v-else-if="item.assistant.projectCard">
            <section class="project-ai-card answer-card" data-ai-project-answer>
              <h2>{{item.assistant.projectCard.label}} <small class="reply-source">{{item.assistant.projectCard.status}}</small></h2>
              <dl v-if="item.assistant.projectCard.rows.length">
                <div v-for="([label,value],index) in item.assistant.projectCard.rows" :key="index"><dt>{{label}}</dt><dd>{{value}}</dd></div>
              </dl>
              <footer v-if="item.assistant.projectCard.status!=='正在读取项目资料'">
                <button v-for="[id,label] in previewSections(item.assistant.projectCard.page,hasAdoptedProposal)" :key="id"
                  type="button" aria-haspopup="dialog" :data-ai-preview-section="id" @click="emit('previewSection',id)">查看{{label}}</button>
              </footer>
            </section>
          </template>
          <AiKnowledgeCard v-else-if="item.assistant.kind === 'KNOWLEDGE' && item.assistant.citations.length"
            :answer="item.assistant" :brand-name="brandName" :visuals="visualReferences(item.assistant)"
            :available="props.knowledgeAvailable" :connected="props.knowledgeConnected" :account-epoch="props.accountEpoch"
            @open-reference="emit('openKnowledgeReference', $event)" @open-visual="openKnowledgeVisual" />
          <section v-else-if="item.assistant.archivePlanReceipt" class="project-ai-card" data-archive-plan-receipt>
            <h2>光储项目 · 已保存记录</h2>
            <p style="white-space:pre-line">{{item.assistant.text}}</p>
            <button type="button" class="primary" @click="emit('openArchiveExpert',item.assistant.archivePlanReceipt.projectId)">打开同一项目</button>
            <button v-for="row in item.assistant.archivePlanReceipt.proposals??[]" :key="row.proposalId" type="button" data-saved-archive-point-proposal
              @click="emit('openArchivePointProposal',item.assistant.archivePlanReceipt.projectId,row.ordinal,row.proposalId)">查看计量点 {{row.ordinal}} 方案</button>
          </section>
          <section v-else-if="item.savedProposal" class="project-ai-card" data-ai-daily-storage-result>
            <h2>{{item.savedProposal.name}} · 初测方案</h2>
            <p>{{item.assistant.text}}</p>
            <footer>
              <button type="button" class="primary" @click="emit('openDailyStorage',item.savedProposal.projectId,item.savedProposal.proposalId)">查看方案</button>
              <button type="button" @click="emit('openDailyStorage',item.savedProposal.projectId)">打开项目</button>
            </footer>
          </section>
          <section v-else-if="item.assistant.dailyStorageRequest" data-ai-daily-storage-status>
            <p role="status">{{dailyStorageRun?.turnId===item.turn.id?dailyStorageRun.status:item.assistant.text}}</p>
            <button v-if="!dailyStorageRun||dailyStorageRun.turnId===item.turn.id&&dailyStorageRun.failed" type="button"
              @click="emit('retryDailyStorage',item.turn.id)">继续生成方案</button>
          </section>
          <AiReplyBody v-else class="reply-text" :text="homeTrialReplyText(item.assistant)" />
          <p v-if="replyGuide?.turnId===item.turn.id && !item.assistant.projectCard" class="chat-guide">{{replyGuide.text}}</p>
          <button v-if="requestsSiteDesign(item.turn.message)" type="button" aria-haspopup="dialog"
            @click="emit('inspectSiteImage')">打开场地设计</button>
          <template v-if="item.assistant.kind==='LOCAL_WORKFLOW' && item.assistant.tariffDetail && tariffScope && item.assistant.tariffDetail.countryCode===tariffScope.countryCode && item.assistant.tariffDetail.scopeType===tariffScope.scopeType && item.assistant.tariffDetail.ownerOemId===tariffScope.ownerOemId">
            <TariffOriginal v-for="ref in item.assistant.tariffDetail.originals" :key="ref.releaseId" :source="ref" :month="item.assistant.tariffDetail.month" :scope="tariffScope" />
          </template>
          <button v-if="item.assistant.tariffDetail||item.tariff" class="chat-library-action" type="button" aria-haspopup="dialog" data-tariff-detail @click="emit('openTariffLibrary',item.assistant.tariffDetail??item.assistant.text)">{{item.assistant.tariffDetail?.kind==='SPOT'?'查看实时节点详情':item.assistant.tariffDetail?.kind==='TOU'?'查看分时时段':'打开电价库'}}</button>
          <div v-if="item.related.length && showTurnFollowUps(item)" class="ai-related-questions" role="group" aria-label="相关问题">
            <button v-for="question in item.related" :key="question" type="button" :disabled="!draftAvailable || draftBusy || conversationBusy"
              @click="emit('askRelatedQuestion', question)">{{ question }}</button>
          </div>
          <button v-if="item.turn.id === props.projectSuggestion" type="button" data-ai-create-project
            :disabled="props.draftBusy || props.conversationBusy" @click="emit('createProject')">新建项目</button>
        </div>
        <p v-else-if="replyGuide?.turnId===item.turn.id" class="chat-guide">{{replyGuide.text}}</p>
        <button v-if="!item.assistant && item.turn.id === props.retryTurn" type="button" data-ai-retry-turn :disabled="props.conversationBusy"
          @click="emit('retry')">重试 AI 回答</button>
        <div v-if="!item.assistant && item.related.length && showTurnFollowUps(item)" class="ai-related-questions" role="group" aria-label="相关问题">
          <button v-for="question in item.related" :key="question" type="button" :disabled="!draftAvailable || draftBusy || conversationBusy"
            @click="emit('askRelatedQuestion', question)">{{ question }}</button>
        </div>
      </li>
      <li v-else-if="item.kind==='bill-zip'">
        <div v-if="item.display!=='next-meter'" class="chat-user">
          <b>{{ names?.user ?? '访客' }}</b>
          <p v-if="item.archive.objective&&!item.archive.exchangeId">{{ item.archive.objective }}</p>
          <ul class="chat-archive-files" aria-label="账单附件">
            <li v-for="(file, index) in item.archive.fileNames" :key="index">{{ file }}</li>
          </ul>
        </div>
        <Teleport :to="dockTarget??'body'" :disabled="!dockTarget||!pendingItem(item)">
        <div class="chat-archive-reply" :data-confirmation-key="item.key" v-show="!pendingItem(item)||visibleConfirmation(item.key)">
          <b>{{ brandName }}</b>
          <ExcelWorkbookReview v-if="item.display==='review'&&['ready','load-ready'].includes(item.archive.phase)&&item.archive.excelContent" :review="item.archive.excelContent"
            :factory="item.archive.phase==='ready'&&item.archive.data.hourlyLoad?.scope==='FACTORY_AGGREGATE'"
            :project="item.archive.projectId!==null" :busy="draftBusy||conversationBusy||recording" :adoptions="item.archive.workbookAdoptions"
            @close="emit('dismissBillZip',item.archive.id)" @stage="(candidateId,confirmed)=>confirmCard(item.key+':'+candidateId,()=>emit('stageWorkbook',item.archive.id,candidateId,confirmed),confirmed?'确认更新这份资料':'补充这份资料',item.key,candidateId)"/>
          <template v-if="item.display==='review' && item.archive.phase==='ready' && !item.archive.projectId &&
             item.archive.excelContent && !item.archive.data.meters.length && assistantProjectGoal(item.archive.objective)==='EXPORT'">
            <p v-if="item.archive.error" role="alert">{{item.archive.error}}</p>
            <button v-else type="button" class="primary" :disabled="draftBusy||conversationBusy||recording"
              @click="emit('exportBillBase',item.archive.id,{meters:[],settings:{}})">导出负荷原始采样</button>
          </template>
          <p v-if="item.display==='receipt' && item.archive.phase==='ready'">
            账单识别完成，已归集 {{ item.archive.data.meters.length }} 个计量点。
          </p>
          <BillZipReview v-else-if="item.archive.phase==='ready'&&(!item.archive.excelContent||item.archive.data.meters.length>0||item.archive.data.unreadablePdfs>0)" :key="[item.archive.objective,item.archive.adoptedKeys?.join(',')].join('|')" :data="item.archive.data"
            :project="item.archive.projectId!==null" :automatic="item.archive.id===billZipItems?.at(-1)?.id" :objective="item.archive.objective" :archive-intent="item.archive.archiveIntent" :adopted-keys="item.archive.adoptedKeys"
            :confirmed-settings="item.archive.batchSettings"
            :confirmed-meters="item.archive.batchMeters"
            :existing-models="item.archive.existingModels??billFlow?.confirmation.settings.models"
            :busy="draftBusy || conversationBusy || recording" :error="item.archive.error"
            @close="emit('dismissBillZip',item.archive.id)"
            @export-base="confirmation=>emit('exportBillBase',item.archive.id,confirmation)"
            @auto-single="confirmation=>emit('confirmBillZip',item.archive.id,confirmation,true)"
            @auto-batch="confirmation=>emit('confirmBillBatch',item.archive.id,confirmation,true)"
            @confirm="confirmation => confirmCard(item.key,()=>emit('confirmBillZip',item.archive.id,confirmation))"
            @confirm-batch="confirmation => confirmCard(item.key,()=>emit('confirmBillBatch',item.archive.id,confirmation))" />
          <MeterLoadArchiveReview v-else-if="item.archive.phase==='load-ready'" :automatic="item.archive.id===billZipItems?.at(-1)?.id" :file-name="item.archive.loadName??item.archive.fileNames[0]??''"
            :files="item.archive.data?.files??0" :meters="item.archive.data?.meters??[]" :period="item.archive.period"
            :bills="item.archive.bills" :suggested-location="item.archive.suggestedLocation"
            :project="item.archive.projectId!==null" :objective="item.archive.objective" :error="item.archive.error"
            :busy="draftBusy || conversationBusy || recording" @close="emit('dismissBillZip',item.archive.id)"
            @auto-confirm="confirmation=>emit('confirmMeterLoad',item.archive.id,confirmation)" @confirm="confirmation=>confirmCard(item.key,()=>emit('confirmMeterLoad',item.archive.id,confirmation))" />
          <section v-else-if="item.archive.phase==='load-result'" class="project-ai-card" data-meter-batch-result>
            <h2>{{ item.archive.result.proposalId ? '计量点合计方案' : item.archive.result.individualOnly ? (item.archive.result.meters.some(meter=>meter.proposalId)?'逐表方案':'逐表测算结果') : '测算方案' }}
              <small v-if="item.archive.result.proposalNumber" class="reply-source">方案 {{ item.archive.result.proposalNumber }}</small>
            </h2>
            <p>{{ item.archive.message }}</p>
            <small v-if="temporaryProjectName" class="reply-source">项目名称可在项目设置中修改。</small>
            <p v-if="!item.archive.result.individualOnly && item.archive.result.meters.some(meter=>meter.billMonths.length)">已采用账单 {{ item.archive.result.meters.filter(meter=>meter.billMonths.length).length }} / {{ item.archive.result.meters.length }} 个计量点。</p>
            <dl v-if="item.archive.result.rows.length">
              <div v-for="[label,value] in item.archive.result.rows" :key="label+value"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
            </dl>
            <ul v-if="item.archive.result.blocked?.length">
              <li v-for="meter of item.archive.result.blocked" :key="meter.label">{{meter.label}}：{{meter.reason}}</li>
            </ul>
            <footer><button v-if="item.archive.result.individualOnly && item.archive.projectId" type="button" class="primary"
              @click="emit('openArchiveExpert', item.archive.projectId)">在专家模式查看项目</button>
              <button v-else-if="!item.archive.result.individualOnly" type="button" class="primary" data-open-meter-batch-proposal
              :disabled="!!meterProgress" @click="emit('openMeterLoadProposal', item.archive.result.proposalId)">查看完整方案</button></footer>
            <details v-if="item.archive.result.meters.length" class="meter-batch-details">
              <summary>各计量点详情（{{ item.archive.result.meters.length }}）</summary>
              <section v-for="meter in item.archive.result.meters" :key="meter.number+':'+meter.version">
                <h3>{{ meter.label }}</h3>
                <p v-if="meter.source">负荷来源：{{ meter.source==='MEASURED'?'本表独立实测':'本表账单与专家规则模拟' }}</p>
                <button v-if="item.archive.projectId&&meter.ordinal!==undefined&&meter.proposalId" type="button" data-archive-point-proposal
                  @click="emit('openArchivePointProposal',item.archive.projectId,meter.ordinal,meter.proposalId)">查看本表方案</button>
                <p v-if="meter.billMonths.length">账单月份 {{meter.billMonths.join('、')}}</p>
                <dl><div v-for="[label,value] in meter.rows" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div></dl>
              </section>
            </details>
          </section>
          <template v-else-if="item.archive.phase==='load-running'">
            <p class="ai-project-progress" role="status" data-meter-batch-progress>{{ item.archive.message }}</p>
          </template>
          <p v-else-if="'message' in item.archive" style="white-space:pre-line" :role="item.archive.phase==='error' ? 'alert' : 'status'">{{ projectConversationMessage(item.archive.message) }}</p>
        </div>
        </Teleport>
      </li>
      <li v-else-if="item.kind==='board'" data-project-card-summary>
        <section class="project-ai-card" :aria-label="item.card.label+'摘要'">
          <h2>{{item.card.label}} <small class="reply-source">{{item.card.status}}</small></h2>
          <dl v-if="item.card.rows.length">
            <div v-for="[label,value] in item.card.rows" :key="label"><dt>{{label}}</dt><dd>{{value}}</dd></div>
          </dl>
          <footer>
            <button v-for="[id,label] in previewSections(item.card.page,hasAdoptedProposal)" :key="id"
              type="button" aria-haspopup="dialog" :data-ai-preview-section="id" @click="emit('previewSection',id)">查看{{label}}</button>
          </footer>
          <div v-if="item.related.length && showBoardFollowUps(item)" class="ai-related-questions" role="group" aria-label="相关问题">
            <button v-for="question in item.related" :key="question" type="button" :disabled="!draftAvailable || draftBusy || conversationBusy"
              @click="emit('askRelatedQuestion', question)">{{ question }}</button>
          </div>
        </section>
      </li>
    <li v-else-if="item.kind==='intake' && intake"><Teleport :to="dockTarget??'body'" :disabled="!dockTarget"><section v-show="visibleConfirmation(item.key)" :data-confirmation-key="item.key" class="project-ai-card" aria-label="建项资料确认">
      <h2>核对建项资料</h2>
      <dl>
        <div><dt>项目名称</dt><dd>{{intake.name||'自动命名，可稍后修改'}}</dd></div>
        <div><dt>采用模型</dt><dd>{{intake.models?.map(modelLabel).join('、')||'待选择'}}</dd></div>
        <div><dt>业务起点</dt><dd>{{intake.businessMonth||'项目设置中确认'}}</dd></div>
        <div><dt>变压器</dt><dd>{{intake.transformerKva ? intake.transformerKva+' kVA' : '待填写'}}</dd></div>
        <div v-if="intake.annualKwh"><dt>年用电量</dt><dd>{{intake.annualKwh}} kWh</dd></div>
      </dl>
      <p>可继续在对话中补充。进入项目设置后，请核对省市、用能依据和推荐设置。</p>
      <footer><button type="button" :disabled="draftBusy" @click="emit('cancelIntake')">取消</button>
        <button class="primary" type="button" data-ai-confirm-intake :disabled="draftBusy||recording" @click="confirmCard(item.key,()=>emit('confirmIntake'))">确认建项</button></footer>
    </section></Teleport></li>
    <li v-else-if="item.kind==='overview' && projectState" :key="reviewRequestId??'ordinary'">
     <section v-if="blankProject&&!fullProjectReview" data-blank-project-guide class="project-ai-intro" aria-label="开始填写项目资料">
      <h2>从项目情况说起</h2>
      <p>告诉我项目在哪、每月或每年大概用多少电、想做光伏还是光储。</p>
      <p class="intro-example">例如：东莞的工厂，每月用电约 15 万度，想看看光伏方案。</p>
     </section>
     <Teleport v-else :to="dockTarget??'body'" :disabled="!dockTarget||!pendingItem(item)"><section v-show="!pendingItem(item)||visibleConfirmation(item.key)" :data-confirmation-key="pendingItem(item)?item.key:undefined" :data-project-status="!fullProjectReview||undefined" :class="pendingItem(item)||fullProjectReview?'project-ai-card':'project-ai-status'" aria-label="当前项目资料与测算">
      <h2 v-if="fullProjectReview">当前项目 · {{projectState.name||projectName}}</h2>
      <h2 v-else-if="projectExecution.ready&&!projectExecution.busy">项目资料已就绪</h2>
      <dl v-if="fullProjectReview">
        <div><dt>位置</dt><dd>{{projectState.regions.join(' / ')||'待确认'}}</dd></div>
        <div><dt>项目分类</dt><dd>{{projectState.projectType}}</dd></div>
        <div><dt>采用模型</dt><dd>{{projectState.models.join('、')||'待选择'}}</dd></div>
        <div><dt>业务起点</dt><dd>{{projectState.businessMonth}}</dd></div>
        <div><dt>{{projectState.capacityWording?.name??'变压器'}}</dt><dd>{{projectState.transformerKva ? capacityText(projectState.transformerKva,projectState.capacityWording) : '待补'}}<small v-if="projectState.transformerEstimated"> · 系统预估，待核实</small></dd></div>
        <div><dt>已采用电费单</dt><dd>{{projectState.billMonths.join('、')||'暂无'}}</dd></div>
        <div v-if="projectState.loadOrigin"><dt>负荷依据</dt><dd>{{projectState.loadOrigin==='GENERATED'?'按已采用用能资料及排班模拟':'已采用小时负荷'}}</dd></div>
        <div v-for="[label,value] in projectState.defaultValues" :key="label"><dt>{{label}}</dt><dd>{{value}}</dd></div>
      </dl>
      <p v-if="!fullProjectReview&&!projectState.failure" role="status">{{projectExecution.busy ? projectConversationMessage(projectState.status) : projectExecution.ready ? '确认后，按当前项目参数开始测算。' : '项目资料已保存，还未测算。可以继续补充项目情况，或上传电费单、负荷数据。'}}</p>
      <p v-else-if="projectState.busy || !projectState.result" role="status">{{projectConversationMessage(projectState.status)}}</p>
      <ul v-if="fullProjectReview && !projectExecution.busy && !projectExecution.ready && !projectState.result && projectExecution.issues.length">
        <li v-for="issue in projectState.issues" :key="issue">{{projectConversationMessage(issue)}}</li>
      </ul>
      <footer v-if="fullProjectReview||projectState.recommendation||projectExecution.ready">
        <button v-if="fullProjectReview" type="button" :disabled="projectState.busy" @click="emit('openSettings')">{{storageAssessment ? '查看初测假设' : '查看项目资料'}}</button>
        <button v-if="projectState.recommendation" type="button" :disabled="projectState.busy" @click="emit('showRecommendations')">查看推荐容量</button>
        <button v-if="storageAssessment" type="button" @click="emit('openAssessmentProject')">打开项目</button>
        <button v-if="storageAssessment && projectState.result" type="button" @click="emit('generateStorageProposal')">生成官方方案</button>
        <button v-if="storageAssessment && !projectState.busy" type="button" @click="emit('openSettings')">补资料后复算</button>
        <button v-if="fullProjectReview" type="button" :disabled="projectState.busy || !projectState.models.length" @click="emit('openBill')">录入电费单</button>
        <AiCalculationConfirmButton v-if="(!projectState.result || reviewRequested) && projectExecution.ready && !storageAssessment" :key="reviewRequestId??'ordinary'" data-ai-confirm-run
          :disabled="projectExecution.busy||recording" :review-request-id="reviewRequestId" @confirm="(tiers,id)=>confirmRunCard(item.key,tiers,id)">确认并测算</AiCalculationConfirmButton>
      </footer>
    </section></Teleport></li>
    <li v-else-if="item.kind==='bill-flow' && billFlow"><Teleport :to="dockTarget??'body'" :disabled="!dockTarget||!pendingItem(item)"><section v-show="!pendingItem(item)||visibleConfirmation(item.key)" :data-confirmation-key="item.key" class="project-ai-card bill-flow" aria-label="账单建项与测算">
      <h2>计量点 {{billFlow.confirmation.ordinal}} · 尾号 {{billFlow.confirmation.meter.suffix}}</h2>
      <p>{{billFlow.confirmation.year}} 年账单 · {{billFlow.confirmation.settings.models?.map(modelLabel).join('、')}}</p>
      <p aria-live="polite">{{billFlow.stage==='capacity' && projectState && !projectState.busy && !billFlow.error
        ? (billCapacityNeedsChoice ? (projectState.ready ? '资料已准备就绪。请选择要采用的容量，确认后开始测算。' : '请先补齐待确认的资料。')
          : billAreaConflict ? '现有面积不足以采用推荐容量。' : '正在准备测算和方案，无需再次确认。')
        : projectConversationMessage(billFlow.message)}}</p>
      <p v-if="billFlow.error" role="alert">{{projectConversationMessage(billFlow.error)}}</p>
      <p v-else-if="billFlow.stage!=='result' && projectState?.status" role="status">{{projectConversationMessage(projectState.status)}}</p>
      <footer v-if="billFlow.error"><button type="button" @click="emit('retryBillFlow')">重试</button>
        <button type="button" aria-haspopup="dialog" @click="emit('openSettings')">查看项目设置</button></footer>
      <template v-if="projectState && (billFlow.stage==='capacity' || billFlow.stage==='running')">
        <dl v-if="!projectState.busy && billFlow.stage==='capacity' && billCapacityNeedsChoice">
          <div><dt>测算模型</dt><dd>{{projectState.models.join('、')}}</dd></div>
          <div><dt>业务起点</dt><dd>{{projectState.businessMonth}}</dd></div>
          <div><dt>{{projectState.capacityWording?.name??'变压器'}}</dt><dd>{{projectState.transformerKva ? capacityText(projectState.transformerKva,projectState.capacityWording) : '待确认'}}</dd></div>
          <div v-for="[label,value] in projectState.defaultValues" :key="label"><dt>{{label}}</dt><dd>{{value}}</dd></div>
        </dl>
        <ul v-if="!projectState.busy && !projectState.ready && projectState.issues.length">
          <li v-for="issue in projectState.issues" :key="issue">{{projectConversationMessage(issue)}}</li>
        </ul>
        <p v-if="billFlow.stage==='capacity'&&billAreaConflict&&!billCapacityNeedsChoice" role="status">可用面积不足以采用当前推荐容量，暂不能输出方案。已有资料已保留。</p>
        <template v-if="!projectState.busy && billFlow.stage==='capacity' && billCapacityNeedsChoice">
          <div v-for="group in projectState.capacityGroups" :key="group.model" class="bill-flow-tiers" role="group" :aria-label="modelLabel(group.model)+'容量档位'">
            <h3>{{modelLabel(group.model)}}容量推荐
              <small v-if="group.storageEquipment" data-ai-storage-model>{{storageEquipmentLabel(group.storageEquipment)}}</small>
            </h3>
            <button v-for="option in group.options" :key="option.value" type="button" :disabled="!option.available"
              :aria-pressed="chosenTier(group.model,group.selected)===option.value" @click="tierChoices[group.model]=option.value">{{option.label}}</button>
          </div>
          <footer>
            <button type="button" aria-haspopup="dialog" @click="emit('openSettings')">查看项目设置</button>
            <button type="button" class="primary" :disabled="!canConfirmBillCapacity" data-ai-confirm-run
              @click="confirmRunCard(item.key,confirmedTiers())">确认容量并测算</button>
          </footer>
        </template>
      </template>
    </section></Teleport></li>
    <li v-else-if="item.kind==='recommendations' && projectState?.recommendation"><Teleport :to="dockTarget??'body'" :disabled="!dockTarget"><section v-show="visibleConfirmation(item.key)" :data-confirmation-key="item.key" class="project-ai-card" aria-label="推荐容量">
      <h2>推荐容量</h2>
      <p role="status">{{projectConversationMessage(projectState.recommendation.message)}}</p>
      <div v-for="group in projectState.capacityGroups" :key="group.model" class="bill-flow-tiers" role="group" :aria-label="modelLabel(group.model)+'推荐容量'">
        <h3>{{modelLabel(group.model)}}
          <small v-if="group.storageEquipment" data-ai-storage-model>{{storageEquipmentLabel(group.storageEquipment)}}</small>
        </h3>
        <button v-for="option in group.options" :key="option.value" type="button" :disabled="!option.available || projectState.busy"
          :aria-pressed="chosenTier(group.model,group.selected)===option.value" @click="tierChoices[group.model]=option.value">{{option.label}}</button>
        <form v-if="group.storageEquipment?.ratedKwh" class="storage-units-form" @submit.prevent="applyStorageUnits">
          <label>储能台数 <input v-model.trim="storageUnits" inputmode="numeric" maxlength="16" placeholder="输入整台数" data-ai-storage-units /></label>
          <button type="submit" :disabled="!canApplyStorageUnits" data-ai-apply-units>按整台测算</button>
        </form>
      </div>
      <footer v-if="projectState.capacityGroups?.some(group=>group.options.some(option=>option.available))">
        <AiCalculationConfirmButton :key="reviewRequestId??'ordinary'" :disabled="!projectExecution.ready || projectExecution.busy || !completeTierChoice" data-ai-apply-recommendation
          :review-request-id="reviewRequestId" :tiers="confirmedTiers()" @confirm="(tiers,id)=>confirmRunCard(item.key,tiers,id)">采用推荐并测算</AiCalculationConfirmButton>
      </footer>
    </section></Teleport></li>
    <li v-else-if="item.kind==='project-step'"><section class="project-ai-card" :aria-label="item.step.label"
      :class="{'storage-key-metrics':item.step.storageMetrics}"
      :data-ai-saved-result="item.step.resultVersion ? '' : undefined">
      <header class="result-history-header"><h2>{{item.step.label}} <small v-if="item.step.detail" class="reply-source">{{item.step.detail}}</small></h2><button v-if="item.step.modificationTurnId" data-view-modification type="button" :disabled="businessBusy||modificationBusy===true" @click="emit('viewModification',item.step.modificationTurnId!)">查看修改</button></header>
      <AiInstallationSummary v-if="item.step.installations" :items="item.step.installations" />
      <small v-else-if="item.step.resultVersion" class="reply-source">装机与投资单价未记录</small>
      <dl v-if="item.step.rows.length"><div v-for="[label,value] in item.step.rows" :key="label"><dt>{{label}}</dt><dd>{{item.step.resultVersion?projectAiResultDisplay(label,value):value}}</dd></div></dl>
      <footer v-if="currentResult(item.step)" class="result-actions"><button v-for="[id,label] in resultPreviewSections" :key="id" type="button" aria-haspopup="dialog"
        :data-ai-preview-section="id" @click="emit('previewSection',id)">查看{{label}}</button>
        <button v-if="billFlow?.stage==='result' && projectState?.capacityGroups?.length" type="button" @click="emit('adjustBillCapacity')">调整容量</button>
        <span class="result-delivery-actions">
          <button class="primary" type="button" data-ai-base-export aria-haspopup="dialog" :disabled="businessBusy" @click="emit('exportBaseData',item.step.resultVersion!)">导出基础数据</button>
          <button class="primary" type="button" data-ai-output :disabled="businessBusy" @click="emit('showOutput',item.step.resultVersion!)">输出方案</button>
        </span></footer>
      <button v-if="item.step.proposal" type="button" :data-ai-saved-proposal="item.step.proposal.proposalId"
        aria-haspopup="dialog" @click="savedProposal=item.step.proposal">查看方案</button>
      <button v-else-if="item.step.h5Html && !(currentResult(item.step) && (billFlow?.stage==='result'||h5))" class="h5-thumbnail"
        type="button" aria-haspopup="dialog" @click="openH5(item.step.h5Html)">
        <span aria-hidden="true"><iframe title="H5 缩略预览" :srcdoc="item.step.h5Html" sandbox="" tabindex="-1" loading="lazy"></iframe></span>
        <strong>查看方案</strong>
      </button>
    </section></li>
    <li v-else-if="item.kind==='h5'"><section class="project-ai-card" aria-label="项目 H5 方案">
      <h2>项目 H5 方案</h2>
      <small v-if="h5?.html && temporaryProjectName" class="reply-source">项目名称可在项目设置中修改。</small>
      <button v-if="h5?.html" class="h5-thumbnail" type="button" aria-haspopup="dialog" @click="openH5()">
        <span aria-hidden="true"><iframe title="H5 缩略预览" :srcdoc="h5.html" sandbox="" tabindex="-1" loading="lazy"></iframe></span>
        <strong>查看方案</strong>
      </button>
      <template v-else-if="h5?.error"><p role="alert">{{projectConversationMessage(h5.error)}}</p><button type="button" @click="emit('retryH5')">重试生成方案</button></template>
      <p v-else-if="h5?.busy" role="status">正在使用已保存测算结果生成 H5…</p>
      <p v-else role="status">{{h5?.message || '方案暂未就绪。'}}</p>
      <footer v-if="h5?.html && projectState?.result" class="proposal-save-actions" aria-label="保存方案">
        <button v-for="[format,label] in [['WORD','Word'],['PDF','PDF'],['PPT','PPT'],['EXCEL','Excel 仿真']] as const" :key="format" type="button" :data-ai-save-format="format" :disabled="!h5.canExport||businessBusy" aria-haspopup="dialog" @click="emit('saveProposal',format,projectState.result.version)">保存 {{label}}</button>
      </footer>
    </section></li>
    </template>
    </ol>
    <div v-else-if="projectName" class="approved-project-chat-intro">
      <span aria-hidden="true">AI</span>
      <p>已进入「{{ projectName }}」的项目对话。</p>
    </div>
    <div v-if="progress?.length" class="ai-project-progress" role="status" aria-label="当前项目进度" data-project-progress>
      <span v-for="step in progress" :key="step.text"><i aria-hidden="true"></i>{{projectConversationMessage(step.text)}}</span>
    </div>
    <div v-if="arrivingMaterial" class="chat-user" data-arriving-material><b>{{ names?.user ?? '访客' }}</b>
      <p v-if="arrivingMaterial.text">{{ arrivingMaterial.text }}</p><ul><li v-for="(file,index) in arrivingMaterial.files" :key="index">{{ file }}</li></ul></div>
    <p v-if="sending && !progress?.length && !meterProgress" role="status" class="approved-start-notice">正在处理…</p>
    <p v-else-if="conversationMessage" role="status" class="approved-start-notice">{{ projectConversationMessage(conversationMessage) }}</p>
    <p v-if="projectState?.failure && !billFlow && !meterProgress" role="alert" class="approved-start-notice">{{projectConversationMessage(projectState.failure)}}</p>
    <WorkspacePreviewDialog :open="h5Open" title="项目 H5 方案" @request-close="closeH5">
      <iframe v-if="h5Open && previewH5" class="h5-full" title="项目 H5 方案预览" :srcdoc="previewH5" sandbox=""></iframe>
      <template v-if="!priorH5">
        <p v-if="h5?.error" role="alert">{{h5.error}}</p><p v-else-if="h5?.message" role="status">{{h5.message}}</p>
        <footer><button type="button" :disabled="!h5?.canExport" @click="emit('exportH5')">保存 H5</button></footer>
      </template>
    </WorkspacePreviewDialog>
    <KnowledgeVisualDialog ref="knowledgeDialog" :references="knowledgeVisuals" :account-epoch="props.accountEpoch" />
    <section v-if="independentIntake" class="project-ai-card" :aria-label="independentExport?'独立导出资料区':'独立新项目资料区'"><strong>{{independentExport?'仅导出本次资料':'独立新项目资料'}}</strong><p v-if="independentExport">不会建项、写入当前项目或测算。</p><p v-else-if="independentSource">从「{{independentSource}}」发起；不采用其地址、负荷、电价或参数。</p><p v-else>先整理资料，确认创建前不会建立项目。</p><button type="button" :disabled="draftBusy" @click="emit('cancelIndependent')">{{independentSource?'取消并返回原项目':'取消新项目资料'}}</button></section>
    <div class="conversation-action-dock" :class="{'has-question':hasPendingConfirmation}" data-conversation-dock>
    <fieldset ref="dockTarget" class="confirmation-stack" role="region" aria-label="待确认信息" :aria-busy="recording" :disabled="recording||draftBusy||conversationBusy||sending">
    <div v-if="tariffQuestion?.fields?.length" v-show="visibleConfirmation('tariff')" data-confirmation-key="tariff" data-tariff-question>
     <AiWorkflowQuestionCard :card-id="JSON.stringify(tariffQuestion)" title="确认电价查询条件" mode="form" :fields="tariffQuestion.fields" :busy="businessBusy||recording" submit-label="查询" @submit="answer=>confirmTariffCard(answer.values)" @cancel="emit('tariffCancel')" />
    </div>
    <div v-if="materialOwnership" v-show="visibleConfirmation('ownership')" data-confirmation-key="ownership">
    <AiMaterialOwnershipCard :card-id="materialOwnership.id" :source="materialOwnership.source" :projects="materialProjects??[]" :text="materialOwnership.text" :files="materialOwnership.files?.map(file=>file.name)??[]" :preferred="materialOwnership.preferred" :busy="materialRouting===true||recording" :hints-loading="materialHintsLoading===true" :hints-message="materialHintsMessage??''" :message="materialOwnership.message??''" @confirm="confirmOwnershipCard" @cancel="emit('materialCancel')" />
    </div>
    <AiWorkflowQuestionCard v-if="arrivingMaterial?.error" :card-id="arrivingMaterial.id" title="资料还没有读完" mode="actions" :options="[{value:'RETRY',label:'重新识别'},{value:'CANCEL',label:'取消'}]"
      :description="arrivingMaterial.error" @submit="answer=>answer.choice==='RETRY'?emit('retryArriving'):emit('cancelArriving')" />
    <AiWorkflowQuestionCard v-if="queuedMaterial&&!archiveOwnsQueue" :card-id="queuedMaterial.id" title="已确认归属的资料" mode="actions" :busy="queuedMaterial.processing" :options="[{value:'RETRY',label:'重新确认归属'},{value:'CANCEL',label:'取消本批资料'}]" :description="queuedMaterial.error||'等待目标项目与计量点就绪；原件和文字仍保留。'" @submit="answer=>answer.choice==='RETRY'?emit('retryMaterial',queuedMaterial!.id):emit('cancelMaterial',queuedMaterial!.id)"><template #body><p>{{queuedMaterial.text}}</p></template></AiWorkflowQuestionCard>
    <div v-if="pvIntake&&!materialOwnership" v-show="visibleConfirmation('pv')" data-confirmation-key="pv">
    <AiPvIntakeCard :intake="pvIntake" :resolved="pvResolved===true" :directory-unavailable="pvDirectoryUnavailable===true" :phase="pvPhase??'CHOICE'" :state="pvState??null" :auto="pvAuto??null" :area-confirmed="pvAreaConfirmed===true" :limit="pvLimit===true" :busy="pvBusy||sending||draftBusy||recording" :message="pvMessage"
      @answer="text=>confirmCard('pv',()=>emit('pvAnswer',text),'补充：'+text)" @branch="choosePvBranchCard" @confirm="confirmPvCapacity" @prerequisite="value=>confirmCard('pv',()=>emit('pvPrerequisite',value),'光伏倾角 '+value+'°')" @area="(value,applied,tier)=>confirmCard('pv-area',()=>emit('pvArea',value,applied,tier),'可用面积采用 '+value+' m²（测算假设）','pv',undefined,false,pvState?.capacityGroups?.find(g=>g.model==='PV')?.availableAreaM2 && Number(pvState.capacityGroups.find(g=>g.model==='PV')?.availableAreaM2)!==Number(value)?{parameterKey:'physical.PV.availableAreaM2',before:pvState.capacityGroups.find(g=>g.model==='PV')!.availableAreaM2!,after:value}:undefined)" @retry="emit('pvRetry')" @review="emit('pvReview')" @back="emit('pvBack')" @cancel="emit('pvCancel')" />
    </div>
    <div v-if="parameterQuestion&&!materialOwnership" v-show="visibleConfirmation('parameter-question')" data-confirmation-key="parameter-question">
     <AiProjectParameterQuestion :question="parameterQuestion" :busy="businessBusy||recording" :error="conversationMessage" @answer="answer=>confirmCard('parameter-question',()=>emit('parameterAnswer',answer),'采用新的'+parameterQuestion!.label)" @cancel="emit('cancelParameter')" />
    </div>
    <div v-if="parameterChange&&!materialOwnership" v-show="visibleConfirmation('parameter')" data-confirmation-key="parameter" data-parameter-confirm>
     <AiWorkflowQuestionCard :card-id="JSON.stringify(parameterChange)" :title="parameterChange.label" mode="confirm" submit-label="确认修改" :busy="!!(parameterApplying||draftBusy||sending||projectState?.busy||recording)" description="确认后只更新当前项目、当前计量点的工作参数；已保存方案保留。" @submit="confirmParameterCard(parameterChange!)" @cancel="emit('cancelParameter')"><template #body><dl><div><dt>修改前</dt><dd>{{parameterChange.before}}</dd></div><div><dt>修改后</dt><dd>{{parameterChange.after}}</dd></div></dl></template></AiWorkflowQuestionCard>
    </div>
    <div v-if="windQuestion&&!materialOwnership&&!pvIntake&&!parameterChange&&!parameterQuestion" v-show="visibleConfirmation('wind-mechanism')" data-confirmation-key="wind-mechanism" data-wind-mechanism-confirm>
     <AiWorkflowQuestionCard :card-id="windQuestionKey" title="补充风电机制参数" mode="form" :fields="windFields" :busy="businessBusy||recording" :error="windAnswerError" submit-label="确认采用并更新测算"
      description="当前资料未提供这两项，请依据项目资料填写。采用值仅用于当前项目测算，不代表政策资格或实际获配；已保存方案保留。"
      @submit="answer=>confirmWindMechanism(answer.values)" @cancel="dismissedWind=windQuestionKey" />
    </div>
    </fieldset>
    <p v-if="confirmationMessage" role="alert" class="confirmation-notice">{{confirmationMessage}}</p>
    <AiAccessCard v-if="accessPrompt" :prompt="accessPrompt" @action="emit('accessAction')" />
    <ConversationComposer :attachment-reset="attachmentReset??0" :attachment-owner="attachmentOwner??null" :compact="hasPendingConfirmation||!!accessPrompt" :objective="objective" :draft-available="draftAvailable" :draft-busy="draftBusy"
      :material-label="blankProject?'上传电费单或负荷数据':'＋ 添加资料'"
      :conversation-busy="conversationBusy||recording" :allow-draft-while-busy="!recording&&!!dailyStorageRun&&!dailyStorageRun.failed" :ai-available="aiAvailable" bill-archives site-design
      :label="projectName ? '项目对话输入' : '对话输入'"
      :placeholder="projectName ? '继续补充项目情况，或说明下一步目标…' : '继续对话…'"
      @update:objective="emit('update:objective', $event)" @send="emit('send')" @inspect-archives="(files, accept) => emit('inspectArchives', files, accept)"
      @inspect-site-image="(file, accept) => emit('inspectSiteImage', file, accept)" />
    </div>
  </section>
</template>

<style scoped>
.from-home-conversation { animation: home-conversation-enter 180ms ease-out both; }
@keyframes home-conversation-enter {
  from { opacity: .78; translate: 0 6px; }
  to { opacity: 1; translate: 0 0; }
}
@media (prefers-reduced-motion: reduce) { .from-home-conversation { animation: none; } }

.conversation-action-dock{position:sticky;bottom:0;z-index:3;display:flex;flex-direction:column;gap:4px;margin-top:auto;min-width:0;padding-top:4px;background:linear-gradient(transparent,var(--yhc-surface-tint,#f6faff) 8px);isolation:isolate}
.confirmation-stack{display:flex;flex-direction:column;gap:10px;max-height:min(48dvh,32rem);min-height:0;min-inline-size:0;border:0;padding:0;margin:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;scroll-padding:10px;border-radius:12px;box-shadow:0 -4px 18px rgb(16 43 73 / 6%)}
.confirmation-stack:empty{display:none}
.has-question .confirmation-stack{max-height:min(56dvh,36rem)}
.confirmation-stack :deep(.ai-question){margin-block:0}
.confirmation-stack> :deep(*){flex:none;min-width:0;max-width:100%;box-sizing:border-box}
.confirmation-stack :deep(.chat-archive-reply){margin-block:0;max-width:100%}
.conversation-action-dock :deep(.approved-composer){position:static;margin-top:0}
.confirmation-notice{margin:0;padding:8px 12px;background:var(--product-white,white);border:1px solid var(--approved-line);border-radius:8px}
.approved-conversation-history>li:empty{display:none}
.approved-conversation-history :deep(button),.approved-conversation-history :deep(summary){scroll-margin-block-start:1rem}
@media(max-height:650px){.confirmation-stack,.has-question .confirmation-stack{max-height:48dvh}}
.meter-batch-details{margin-top:.8rem;border-top:1px solid var(--approved-line);padding-top:.75rem}
.meter-batch-details summary{cursor:pointer;color:var(--approved-blue)}
.meter-batch-details section{margin-top:.85rem}
.meter-batch-details h3{margin:.3rem 0;font-size:1em}
.ai-project-progress{display:flex;flex-wrap:wrap;gap:.3rem 1rem;padding:.5rem .75rem;border:1px solid var(--approved-line);border-radius:8px;background:var(--yhc-surface-tint,#eff5f9);color:var(--yhc-text-muted,#526d80)}
.ai-project-progress span{display:inline-flex;align-items:center;gap:.5rem}
.ai-project-progress i{width:.45rem;height:.45rem;border-radius:50%;flex:none;background:var(--approved-blue,#155a85);animation:project-phase-pulse 1.4s ease-in-out infinite}
@keyframes project-phase-pulse{50%{opacity:.35}}
@media(prefers-reduced-motion:reduce){.ai-project-progress i{animation:none}}
.bill-flow-tiers { display:flex;flex-wrap:wrap;gap:.5rem;margin-block:.75rem; }
.bill-flow-tiers h3 { width:100%;margin:.25rem 0;font-size:1rem; }
.bill-flow-tiers h3 small { margin-inline-start:.5rem;font-size:inherit;font-weight:400;color:var(--yhc-text-muted);overflow-wrap:anywhere; }
.storage-units-form { display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;width:100%;margin-block-start:.35rem; }
.storage-units-form input { width:7em;margin-inline-start:.25rem;font:inherit;padding:.45rem;border:1px solid var(--approved-line);border-radius:7px; }
.bill-flow-tiers button { font:inherit;padding:.5rem .75rem;color:inherit;background:#fff;border:1px solid var(--approved-line);border-radius:8px; }
.bill-flow-tiers button[aria-pressed=true] { border-color:#6ca0c6;background:#e4f0f9;color:#174e79;font-weight:650; }
.bill-flow-tiers button:disabled { opacity:.55; }
.h5-thumbnail { display:grid;gap:.5rem;justify-items:start;width:min(100%,20rem);min-width:0;box-sizing:border-box;padding:.5rem;text-align:start; }
.h5-thumbnail span { display:block;width:100%;max-width:18rem;min-width:0;height:9rem;overflow:hidden;border-radius:6px;pointer-events:none; }
.h5-thumbnail iframe { width:900px;height:450px;border:0;transform:scale(.32);transform-origin:top left;pointer-events:none; }
.h5-full { width:100%;height:65vh;border:0; }
.approved-conversation-reply>.reply-text{margin:8px 0;font-weight:400}
.chat-archive-files{padding-inline-start:1.25rem;margin:.35rem 0 0}
.chat-archive-reply{margin-block-start:.75rem;max-width:min(100%,62rem)}
.chat-user,.chat-assistant{box-sizing:border-box;width:fit-content;max-width:min(86%,76ch);overflow-wrap:anywhere}
.chat-user{margin-inline-start:auto;text-align:start;background:#d1e5fa;border:1px solid #bad3ec;border-radius:11px 11px 3px 11px;padding:9px 12px}
.chat-user > b{display:block;text-align:end;color:#1d4f85}
.chat-user > p{color:#203a53}
.chat-assistant{margin-inline-end:auto;border-radius:11px 11px 11px 3px}
.chat-assistant:has(.answer-card){width:min(92%,900px);max-width:100%;background:transparent;padding-inline:0}
.chat-assistant:has(.confirmed-information-card){width:100%;max-width:100%;background:transparent;padding-inline:0}
.chat-assistant:has(.knowledge-answer){width:min(100%,1040px);max-width:100%;background:transparent;padding-inline:0}
.chat-guide{font-size:var(--desktop-font-small);margin-top:8px!important}
.answer-card{margin-top:5px}
.approved-project-conversation .approved-conversation-history li+li{border-top:0}
.reply-source{margin-inline-start:8px;color:var(--yhc-text-muted);font-size:var(--desktop-font-caption);font-weight:400}
.project-ai-card{flex:none;border:1px solid var(--approved-line);border-radius:12px;padding:14px 16px;background:var(--product-white,white)}
.project-ai-intro{padding:12px 2px;max-width:44rem;color:var(--yhc-text,#173349)}
.project-ai-intro h2{margin:0 0 12px;font-size:var(--desktop-font-section)}
.project-ai-intro p{margin:8px 0;line-height:1.65}
.project-ai-intro .intro-example,.project-ai-status{color:var(--yhc-text-muted,#526d80)}
.project-ai-status{padding:4px 2px;line-height:1.6}
.project-ai-status p{margin:4px 0}
.project-ai-card h2{margin:0 0 8px;font-size:var(--desktop-font-section)}
.project-ai-card p,.project-ai-card ul{margin:8px 0;color:var(--yhc-text-muted,#526d80)}
.project-ai-card dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:0}
.storage-key-metrics dl{grid-template-columns:repeat(auto-fit,minmax(min(100%,max(130px,calc((100% - 24px) / 4))),1fr))}
.project-ai-card dl div{padding:7px 9px;background:var(--yhc-surface-tint,#eff5f9);border-radius:6px}
.project-ai-card dt{font-size:var(--desktop-font-caption);color:var(--yhc-text-muted,#526d80)}
.project-ai-card dd{margin:2px 0 0;font-weight:600;overflow-wrap:anywhere}
.project-ai-card footer{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.project-ai-card footer:has([data-ai-confirm-run]),.project-ai-card footer:has([data-ai-confirm-intake]),.project-ai-card footer:has([data-ai-apply-recommendation]){justify-content:flex-end}
.result-delivery-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-inline-start:auto}
.project-ai-card .result-delivery-actions button,.project-ai-card .proposal-save-actions button{min-height:40px}
.project-ai-card button:focus-visible{outline:2px solid var(--approved-blue,#155a85);outline-offset:3px}
@media(max-width:760px){.result-delivery-actions{flex-basis:100%;margin-inline-start:0}.result-delivery-actions button{flex:1 1 auto}.proposal-save-actions button{flex:1 1 44%}}
.project-ai-card button{font:inherit;min-height:36px;padding:6px 12px;border:1px solid var(--approved-line);border-radius:7px;background:var(--product-white,white);color:inherit;cursor:pointer}
.project-ai-card button.primary{background:var(--approved-blue,#155a85);color:white}
.project-ai-card button:disabled{opacity:.58;cursor:default}
.ai-related-questions{display:flex;flex-wrap:wrap;gap:0 12px;margin-top:6px}
.ai-related-questions button,.project-ai-card .ai-related-questions button{
  min-height:44px;max-width:100%;padding:6px 2px;font:inherit;font-size:var(--desktop-font-small);font-weight:400;overflow-wrap:anywhere;text-align:start;
  border:0;border-radius:4px;background:transparent;color:var(--approved-blue,#155b93);cursor:pointer;
}
.ai-related-questions button:hover{text-decoration:underline;text-underline-offset:3px}
.ai-related-questions button:focus-visible{outline:2px solid var(--approved-blue,#155b93);outline-offset:2px}
.ai-related-questions button:disabled{opacity:.58;cursor:default}
.chat-library-action{font:inherit;min-height:36px;padding:5px 12px;border:1px solid var(--approved-line);border-radius:7px;background:#fff;color:var(--approved-blue);cursor:pointer}
.result-history-header{display:flex;justify-content:space-between;gap:12px;align-items:start}.result-history-header h2{flex:1}.result-history-header button{flex-shrink:0}
</style>
