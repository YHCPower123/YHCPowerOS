<script setup lang="ts">
import {weatherServesLocation} from '../../application/projectWeatherRegion';
import {addProjectFiles} from '../../infrastructure/projectFiles';
import {isNativeDesktop} from '../../infrastructure/desktopBridge';
import {explicitArchivePvInputs} from '../../application/billBatchAdoption';
import {recordedBillArchiveConflicts,adoptBillZipRows,billZipMatchesMeter,recordedBillMonth,type BillZipConfirmation,type BillZipMeter} from '../../application/billZipIntake';
import {deriveAgencyBill} from '../../application/billAgencyConversion';
import WorkspaceNavigation from './WorkspaceNavigation.vue';
import {chargingDemandEdit} from '../../application/formalChargingWorkflow';
import {mainParameterKeys} from '../../application/couplingParameterLayout';
import {openRecognitionSession,type RecognitionReceipt} from '../../application/dataRecognitionPlugin';
import {createResultPresentationTiming} from '../../application/desktopPerformance';
import type {CurrentLoadPolicy} from '../../application/loadPolicy';
import {computed,markRaw,nextTick,onBeforeUnmount,provide,reactive,ref,shallowRef,watch} from 'vue';
import { storageAssessmentSettings, type StorageDevice } from '../../application/storageAssessment';
import {canConfirmPvProject,trialCommon,type PvTrialInput} from '../../application/pvAssistantIntake';
import {exportBillRows,exportLoadRows,exportTouRows,projectWeatherWorkbook} from '../../application/projectInputExportRows';
import ProjectInputExportDialog from './ProjectInputExportDialog.vue';
import {pvClassificationAxis} from '../../application/pvGenerationClassification';
import type {ProjectInputExportPoints,ProjectInputPackageExport,ProjectInputWorkbookData} from '../../application/projectInputWorkbook';
import {fitImplicitPvTier,pvAreaForCapacity,pvAreaShortfall} from '../../application/freshPvArea';
import {productPlacement} from '../../application/productPlacement';
import {models3d} from '../../infrastructure/models3dBridge';
import { couplingProductChoices } from '../../application/couplingCatalog';
import { normaliseProductNumber } from '../../application/couplingValidation';
import {scheduleDayValue,spotBillBandLabels,type BillDetails,type BillDetailKind} from '../../application/couplingBillDetails';
import CouplingBasics from './CouplingBasics.vue';
import WorkspacePreviewDialog from '../../components/WorkspacePreviewDialog.vue';
import {workspaceSectionPreviewKey,type WorkspacePreviewSection} from '../../components/workspacePreview';
import CouplingAssumptions from './CouplingAssumptions.vue';
import CouplingAnalysis from './CouplingAnalysis.vue';
import CouplingFinance from './CouplingFinance.vue';
import CouplingOptimization from './CouplingOptimization.vue';
import WorkspaceSettingsDialog from './WorkspaceSettingsDialog.vue';
import EnergyBillDialog from './EnergyBillDialog.vue';
import type {ExcelContentCandidate} from '../../application/excelWorkbookContent';
import {stageExcelStatistics,normaliseWorkbookBill,type WorkbookAdoptionReview} from '../../application/excelStatisticsStaging';
import LoadInputDialog from './LoadInputDialog.vue';
import SpotPriceInputDialog from './SpotPriceInputDialog.vue';
import {parseProjectSpotPrices,type ProjectSpotPrices} from '../../application/projectSpotPrices';
import ClimateImportDialog from './ClimateImportDialog.vue';
import {billTouContext,billTouDailyHours} from '../../application/couplingBillPeriods';
import {inverterShortfall,roundedInverterQuantity,renewableGenerationHours,savedRenewableGenerationHours,storageQuantityLabel,wholeStorageCapacity,modelQuantity,quantityCapacity,type CouplingSizingFacts} from '../../application/couplingSizing';
import {Exact} from '../../application/economicDecimal';
import {CouplingSession} from '../../application/couplingSession';
import {makeProjectWeatherPin,retainedProjectWeatherReference,retainedProjectWeatherCoordinates,type ProjectWeatherPin} from '../../application/projectWeatherPin';
import {sameWeatherReference} from '../../application/weatherResourceWorkflow';
import {CouplingCatalog,couplingProductKey,timedPreparation,type CouplingBillPreview,type CouplingWorkspacePorts,type CouplingWorkspaceInput,type CouplingWorkspacePreparation} from '../../application/couplingCatalog';
import type {CouplingMetricProgress} from '../../application/couplingResident';
import {CouplingWorkflow,isOwnedSavedCouplingRun,type CouplingRun,type CouplingProgress} from '../../application/couplingWorkflow';
import {copyFormal,coupledParameters,presetProjectTypes} from '../../application/simulationPresets';
import {coupledEconomicFields,economicGet,economicInput,economicSet,economicUnit,investmentFieldVisible,mergeEconomicProfile,parseEconomicProfiles,type EconomicProfile} from '../../application/modelEconomicDefaults';
import {futureScenePeriod} from '../../application/scenePreviewWorkflow';
import {couplingPeriods,couplingLoadForSimulation} from '../../application/couplingPeriods';
import {billAnnualTotal,billAnnualUsage,billCellOrigin,billEnergyLocked,billSimulationInput,simulatedMonthlyPeaks,monthlyImportLimits,monthBilling,MonthlyPowerInputError} from '../../application/couplingBill';
import {withEstimatedTransformer,couplingImportPower,couplingRunPriceChart,chargingFirstYearSummary,storageAnnualCycleDisplay,projectBillPrices,projectKeyMetrics,businessMessage,couplingFailureMessage,mergeEnergyBills,modelLabel,commonFinancialFields,emptyBill as emptyMonthlyBill,visibleSavedBill,relabelLegacyMeasuredBill} from '../../application/couplingProjection';
import {projectAiTariffs,resolveProjectAiRegion,type ProjectAiCapacityGroup,type ProjectAiSeed,type ProjectAiState,type ProjectAiFact} from '../../application/projectAi';
import {windMechanismQuestion,readWindMechanismAnswer,type WindMechanismQuestion} from '../../application/projectWindMechanism';
import type {BeginProjectPhase,ProjectProgress} from '../../application/projectProgress';
import {annualSettlementFields,annualSettlementSummary,reviewAnnualSettlementInput,type AnnualSettlementInput} from '../../application/couplingAnnualSettlement';
import {editorEconomicFields,editorEconomicWritable,editorEconomicLabel,editorEconomicUnit,editorEconomicValue,editModelEconomicInput,editCommonFinanceInput,economicEditorEnumLabels} from '../../application/modelParameterEditing';
import {editorEvaluationInput,parameterDisplay,parameterInput,parameterText,modelParameterAliases,readProjectParameterEdit,readProjectParameterInquiry,readAnnualProjectParameterEdit,prepareProjectParameterValue,type ProjectParameterChange,type ProjectParameterTarget} from '../../application/projectParameterEdit';
import {projectAiAnalysisFacts,projectAiBillFacts,projectAiEconomicFacts,projectAiFinanceFacts,projectAiParameterFacts} from '../../application/projectAiFacts';
import {suiteAvailabilityMessage} from '../../application/coupledParameterSuite';
import {CouplingInputError,couplingModelIssues,couplingFinancialIssues,couplingStorageFinancialIssues,couplingIssueMessage} from '../../application/couplingValidation';
import type {CoupledKeyMetrics,CommonFinancialInput,CouplingCommon,CouplingOperatingSettings,CouplingParameterField,EnergyBillInput,EvaluationParameters,ModelCode,CouplingModelPresentation,WorkspacePage} from '../../application/couplingTypes';
import {loadForCoupling,type HourlyImport} from '../../application/couplingImports';
import {factoryLoadDigest,factoryLoadIssue,type FactoryLoadEvidence} from '../../application/factoryLoadEvidence';
import type {FactoryLoadMaterial} from '../../application/factoryLoadMaterial';
import {ProjectInputCodec} from '../../application/projectCouplingWorkflow';
import {siteChoices,type RenewableSiteDetails,type WindSite} from '../../application/couplingSiteDetails';
import {adoptCapacityRule,changeProjectType,gridCapacityWording,installedPowerKw,type ProjectCapacityRule} from '../../application/gridCapacity';
import {hasMeteringScopeInputs,readOnlyProjectWorkspace,restoreProjectInput,type ProjectCouplingDraft,type ProjectWorkspaceState,type SavedRecordScope} from '../../application/projectCouplingContract';
import { drawingCapacityForProject, readSiteDesign, visualScope, type SiteDesign } from '../../infrastructure/projectVisuals';
import ProjectRooftopVisual from './ProjectRooftopVisual.vue';
const props=defineProps<{openingStartedAt?:number|undefined;bundledSample?:boolean|undefined;visualAccountId?:string|null|undefined;visualAccountEpoch?:number|undefined;trialInput?:PvTrialInput|null;intakeOnly?:boolean;intakeModels?:boolean;inputExport?:ProjectInputPackageExport|undefined;trialSaving?:boolean;initialBillView?:'ENERGY'|'PRICE'|'TOU'|'PRODUCTION'|'SPOT';newlyCreated?:boolean;countryCode:string;contextKey:string;assistantH5?:boolean;countries:readonly {code:string;label:string}[];ports:CouplingWorkspacePorts;parameterRevision?:number|undefined;singleModel?:ModelCode;title?:string;assistant?:boolean;assistantIntake?:ProjectAiSeed|null;assistantPreview?:WorkspacePreviewSection|null;activePage?:WorkspacePage;projectStatus?:string;projectError?:string;projectBusy?:boolean;resultsLoading?:boolean;proposalEnabled?:boolean;factoryScope?:boolean|undefined;meterOrdinal?:number|undefined;sharedProject?:boolean|undefined;project?:{id?:string;name:string;createdAt?:string;workspace:ProjectCouplingDraft;prepareOnOpen?:boolean;resumePreparation?:boolean;restoreOnly?:boolean;archivePending?:boolean;resultStale?:boolean;result?:Pick<CouplingRun,'actual'|'finance'|'baselines'|'prices'>|null;prepareEnvironment?:()=>Promise<boolean>;beforeRun?:(state:ProjectWorkspaceState)=>Promise<void>;afterRun?:(state:ProjectWorkspaceState,result:CouplingRun)=>void;saveSettings?:(state:ProjectWorkspaceState)=>Promise<boolean>;remove?:()=>Promise<void>}}>();
const emit=defineEmits<{saveTrial:[state:ProjectWorkspaceState];closeAssistantPreview:[];back:[];retrySave:[];countryChange:[country:string];projectChange:[state:ProjectWorkspaceState];pageChange:[page:WorkspacePage];reportSelect:[page:'FINANCE'|'ANALYSIS',scope:SavedRecordScope]}>();
const session=reactive(new CouplingSession(props.countryCode));
if(props.singleModel)session.models=[props.singleModel];
if(props.trialInput){session.updateCommon(trialCommon(session.common,props.trialInput));if(props.trialInput.models)session.models=[...props.trialInput.models];for(const model of session.models)for(const [key,value] of Object.entries(props.trialInput.settings?.modelInputs?.[model]??{}))session.editModel(model,key,value);}
const mainPages=[['BASICS','基础信息'],['ASSUMPTIONS','模拟假设'],['ANALYSIS','仿真分析'],['FINANCE','财务分析'],['OPTIMIZATION','寻优分析']] as const;
const pages=computed<readonly (readonly [WorkspacePage,string])[]>(()=>props.proposalEnabled?[...mainPages,['PROPOSAL','方案输出']]:mainPages);
const savedPageFinance=shallowRef<ReturnType<typeof import('../../application/couplingWorkflow').restoreSavedFinancialPartition>|null>(null);
const page=ref<WorkspacePage>(props.trialInput?'ASSUMPTIONS':'BASICS'),settings=ref<'PROJECT'|'MODELS'|null>(null),billOpen=ref(false),loadOpen=ref(false),climateOpen=ref(false);
const assistantDialogTarget=ref<HTMLElement|null>(null),overlayTarget=shallowRef<HTMLElement|null>(null);
const statusPreview=ref<'STATUS'|'SAVE'|null>(null);
const projectSaveStatus=computed(()=>props.projectError||props.projectStatus||'项目资料已打开');
provide(workspaceSectionPreviewKey,{
 overlayTarget,
 assistantSection:computed(()=>props.assistant?props.assistantPreview??null:null),assistantDialogTarget,
 closeAssistant:()=>emit('closeAssistantPreview'),
});
const period=computed(()=>futureScenePeriod(session.common.businessMonth));
const historyPeriod=computed(()=>couplingPeriods(session.common.businessMonth).history);
const simulationLoad=computed(()=>{try{return couplingLoadForSimulation(effectiveLoad.value,session.common.businessMonth);}catch{return null;}});
function emptyBill(businessMonth=session.common.businessMonth):EnergyBillInput{
 return emptyMonthlyBill(businessMonth);
}
const dataRecognition=ref<{load?:RecognitionReceipt;bill?:RecognitionReceipt}>({});
const bill=ref<EnergyBillInput>(emptyBill()),references=reactive<Partial<Record<ModelCode,Record<string,unknown>>>>({});
const billPreview=shallowRef<CouplingBillPreview|null>(null);
const billZipDraft=shallowRef<BillZipMeter|null>(null);
const workbookDraft=shallowRef<ExcelContentCandidate|null>(null);
let workbookOriginals:File[]=[],workbookSaving=false;
let workbookOwner:(()=>boolean)|null=null;
const assistantWorkbooks=new Map<string,{owner:()=>boolean;candidate:ExcelContentCandidate;bill:EnergyBillInput;edits:WorkbookAdoptionReview['edits']}>();
let assistantWorkbookSaving=false;
const billMonths=new Map<string,EnergyBillInput['months'][number]>();
const priceOpen=ref(false),priceKind=ref('PROXY'),priceChart=shallowRef<Awaited<ReturnType<NonNullable<CouplingWorkspacePorts['readPriceChart']>>>>(null),priceBusy=ref(false),priceError=ref('');let priceEpoch=0;
async function showPriceChart(kind:string){priceKind.value=kind;const epoch=++priceEpoch;priceBusy.value=false;priceError.value='';if(kind!=='SPOT')return;priceChart.value=null;if(bill.value.projectSpot||!bill.value.spotNodeId||!prepared.value||!props.ports.readPriceChart)return;priceBusy.value=true;try{const value=await props.ports.readPriceChart(snapshot(),prepared.value);if(alive&&epoch===priceEpoch)priceChart.value=value;}catch{if(epoch===priceEpoch)priceError.value='实时电价尚未读取，请检查网络和登录状态或导入本项目电价。';}finally{if(epoch===priceEpoch)priceBusy.value=false;}}
function adoptProjectSpot(value:ProjectSpotPrices){const prices=parseProjectSpotPrices(value);delete dataRecognition.value.bill;savedOpenOnly.value=false;bill.value={...bill.value,projectSpot:prices};priceOpen.value=false;priceEpoch++;priceChart.value=null;clearCalculation();if(prepared.value)schedule();else void prepare();}

const energyLocked=computed(()=>billEnergyLocked(bill.value,[...billMonths.values()]));
const monthlyPeaks=computed(()=>effectiveLoad.value?simulatedMonthlyPeaks(timestamps.value,load.value):{});
function alignBillPeriod(businessMonth:string){
 if(businessMonth===session.common.businessMonth)return;
 delete dataRecognition.value.bill;
 for(const row of bill.value.months)billMonths.set(row.month,copyFormal(row));
 bill.value={...bill.value,months:emptyBill(businessMonth).months.map(row=>copyFormal(billMonths.get(row.month)??row))};
}
const commonFinance=ref<CommonFinancialInput>({enabled:false,values:{}});
const economicTouched=new Map<ModelCode,Set<string>>(),referenceTouched=new Map<ModelCode,Set<string>>();
const metricProgress=shallowRef<CouplingMetricProgress|null>(null);
const keyMetrics=shallowRef<CoupledKeyMetrics|null>(null);
function summarizeRun(r:Pick<CouplingRun,'actual'|'finance'|'baselines'|'confidence'>){
 const prior=keyMetrics.value,same=prior?.physicalIdentity.runId===r.actual.runId&&prior.physicalIdentity.inputSha256===r.actual.inputSha256;
 const preserve=historicalResult.value&&same&&prior?.values.confidenceRatio.status==='NOT_CALCULATED';
 const confidence=(!preserve?r.confidence:undefined)??(same?{physicalIdentity:prior.physicalIdentity,confidenceRatio:prior.values.confidenceRatio,pvIndependentConfidenceRatio:prior.comparisons.pvIndependentConfidenceRatio,...(prior.comparisons.windIndependentConfidenceRatio?{windIndependentConfidenceRatio:prior.comparisons.windIndependentConfidenceRatio}:{})}:undefined);
 return projectKeyMetrics(r.actual,r.finance,r.baselines,confidence);
}
const prepared=shallowRef<CouplingWorkspacePreparation|null>(null),run=shallowRef<Pick<CouplingRun,'actual'|'finance'|'baselines'|'prices'>|null>(null),physicalView=shallowRef<(NonNullable<ReturnType<CouplingWorkflow['physicalView']>>&{confidence?:CouplingRun['confidence']})|null>(null),reading=ref(false),preparingModels=ref(false),calculating=ref(false),error=ref('');
const analysisPrices=computed(()=>{
 const view=physicalView.value,prices=view?.prices;if(!view||!prices||prices.physicalIdentity.runId!==view.actual.runId||prices.physicalIdentity.inputSha256!==view.actual.inputSha256)return null;
 const sources=prepared.value?props.ports.exportSources?.(prepared.value):null;
 return couplingRunPriceChart(prices,Object.values(sources?.valuations??props.project?.workspace.adopted?.sources?.valuations??{}));
});
const chargingFirstYear=computed(()=>{
 if(!session.models.includes('CHARGING'))return {deliveredKwh:null,incomeCny:null};
 const early=metricProgress.value?.chargingFirstYear;if(early)return early;
 const actual=physicalView.value?.actual,identity=keyMetrics.value?.physicalIdentity??metricProgress.value?.runIdentity;
 const current=actual&&(identity?sameSavedRun(actual,identity):!calculating.value)?actual:null;
 return chargingFirstYearSummary(current,current?(run.value?.finance??savedPageFinance.value?.actual):null);
});
const chargingBillPricesIncomplete=computed(()=>visibleBill.value.months.some(row=>projectBillPrices(row,visibleBill.value.touPlan).some(v=>v===null)));
const chargingBillPricesPresent=computed(()=>visibleBill.value.months.some(row=>row.bandPrices.some(v=>v!==null)));
const chartBands=computed(()=>prepared.value?props.ports.chartBands?.({common:session.common,bill:visibleBill.value},prepared.value)??null:null);
const adoptedParameterRevision=ref(props.parameterRevision??0);
let commonFinanceEdited=false;
let catalog:CouplingCatalog|null=null,workflow:CouplingWorkflow|null=null,alive=true,readEpoch=0,calculationEpoch=0,timer:ReturnType<typeof setTimeout>|undefined;
const preparationProgress=shallowRef<ProjectProgress[]>([]);
const assemblyProgress=shallowRef<ProjectProgress[]>([]);
const runProgress=shallowRef<ProjectProgress>({phase:'PREPARE_RUN'});
function trackProjectPhases(target:typeof preparationProgress,current:()=>boolean):BeginProjectPhase{
 return phase=>{
  const step:ProjectProgress={phase};
  if(current())target.value=[...target.value,step];
  return ()=>{if(current())target.value=target.value.filter(item=>item!==step);};
 };
}
function beginPreparationProgress(ticket:number):BeginProjectPhase{
 preparationProgress.value=[];
 return trackProjectPhases(preparationProgress,()=>alive&&ticket===readEpoch);
}
let pvManualCapacity=typeof props.trialInput?.settings?.modelInputs?.PV?.capacityKw==='string';
let projectLoaded=false;
let adoptedPorts=props.ports;
const historicalResult=ref(false),savedOpenOnly=ref(props.project?.restoreOnly===true);
const calculationStatus=ref('');
const projectAddress=ref(props.trialInput?.projectAddress??'');
const siteDetails=ref<RenewableSiteDetails>({});
const factoryEvidence=shallowRef<FactoryLoadEvidence|null>(null);
const factoryIssue=computed(()=>props.factoryScope||factoryEvidence.value?factoryLoadIssue(factoryEvidence.value,session.load):'');
function editSite(model:ModelCode,value:WindSite){if(model!=='PV'&&model!=='WIND')return;siteDetails.value={...siteDetails.value,[model]:copyFormal(value)};if(props.project&&projectLoaded)emit('projectChange',exportProject());}
const settingsBusy=ref(false),settingsError=ref('');
const meteringLocked=computed(()=>hasMeteringScopeInputs(session.common,session.load,bill.value,billMonths.values()));
const allowFirstBillMeter=computed(()=>{
 const common=session.common;
 return !!props.project?.id&&!props.sharedProject&&!common.meteringPoint&&common.energyInputMode==='ANNUAL_ENERGY'&&common.annualEnergyKwh!==null
  &&!hasMeteringScopeInputs({...common,annualEnergyKwh:null},session.load?.origin==='GENERATED'?null:session.load,bill.value,billMonths.values());
});
// New projects copy the published rule. A project that already has data keeps the rule it was calculated with.
const currentRule=shallowRef<ProjectCapacityRule|null>(null);
let rulePending:Promise<unknown>|null=null;
const freshRule=computed(()=>!session.common.capacityRule&&session.common.transformerCapacityKva===null&&!meteringLocked.value);
const startingCapacityRule=()=>freshRule.value&&currentRule.value?copyFormal(currentRule.value):null;
function attachCapacityRule(rule:ProjectCapacityRule|null){if(!rule)return false;session.updateCommon(adoptCapacityRule(copyFormal(session.common),rule));return true;}
watch(()=>props.countryCode,country=>{
 currentRule.value=null;rulePending=null;
 const read=props.ports.capacityRules?.(country);if(!read)return;
 const reading=read.then(rule=>{
  if(!alive||country!==props.countryCode)return;
  currentRule.value=rule;
  if(props.trialInput&&!session.common.capacityRule)attachCapacityRule(copyFormal(rule));
 }).catch(()=>{});
 // Settings wait briefly for the rule. Without it the project keeps the original calculation and is offered the rule later.
 const waiting=Promise.race([reading,new Promise(done=>setTimeout(done,5000))]).finally(()=>{if(rulePending===waiting)rulePending=null;});
 rulePending=waiting;
},{immediate:true});
const capacitySelectionEpoch=ref(0);
const recommendationRevision=ref(0);
const effectiveLoad=computed(()=>factoryEvidence.value?session.load:loadForCoupling(session.load,prepared.value?.load));
const loadSources=computed(()=>props.assistant?undefined:[{load:effectiveLoad.value,completedLoadIndexes:session.load?.origin!=='GENERATED'?session.load?.missingIndexes.load_kw:undefined}]);
const simulatedHours=computed(()=>effectiveLoad.value?.origin==='GENERATED'?session.load&&session.load.origin!=='GENERATED'?session.load.missingIndexes.load_kw?.length??0:8760:0);
const busy=computed(()=>reading.value||preparingModels.value||calculating.value),timestamps=computed(()=>effectiveLoad.value?.timestamps??[]),load=computed(()=>effectiveLoad.value?.series.load_kw??[]);
const billAnnualEnergy=computed(()=>bill.value.userEnergyEntered?billAnnualTotal(bill.value):null);
const annualBillUsage=computed(()=>billAnnualUsage(bill.value,effectiveLoad.value?.origin==='GENERATED'?load.value:undefined,visibleBill.value));
const installedKw=computed(()=>installedPowerKw(session.models,session.modelInputs,sizingFacts.value.STORAGE?.ratedStorageKwh));
const capacityWording=computed(()=>gridCapacityWording(session.common));
const effectiveCommon=computed(()=>withEstimatedTransformer(session.common,annualBillUsage.value?.kwh,installedKw.value));
const monthlyPowerRows=computed(()=>bill.value.months.some(r=>(r.billing?.basicChargeMethod??session.common.basicChargeMethod)==='DEMAND')?bill.value.months.map(r=>({month:r.month,...monthBilling(r,effectiveCommon.value,monthlyPeaks.value)})):[]);
const monthlyPowerGap=computed(()=>{try{monthlyImportLimits(effectiveCommon.value,bill.value,monthlyPeaks.value);return [];}catch(e){return [e instanceof MonthlyPowerInputError?e.message:'请核对逐月功率资料。'];}});
const commonGaps=computed(()=>[
 ...monthlyPowerGap.value,
 ...(!session.models.length?['请选择本次采用的模型']:[]),
 ...(!session.common.provinceObjectId?['请选择项目省份']:[]),
 ...(!effectiveLoad.value?['请采用小时负荷，或填写用电量并生成负荷']:[]),
 ...(effectiveCommon.value.gridImportLimitKw===null?[capacityWording.value.name==='升压站'?'请填写光伏、风电或储能的装机容量，或直接填写升压站容量':`请填写${capacityWording.value.size}及${capacityWording.value.name==='受电上限'?'可用比例':'安全比例'}`]:[]),
 ...(effectiveCommon.value.gridExportLimitKw===null?['请填写允许上网功率，不允许上网时明确填0']:[]),
 ...(session.evaluation.operatingYears===null?['请填写测算年限']:[]),
 ...(session.evaluation.discountRate===null?['请填写折现率']:[])
]);
const modelGaps=computed(()=>session.models.flatMap(m=>couplingModelIssues(m,session.modelInputs[m]??{},session.economicProfiles[m]??{},session.evaluation.operatingYears??Number.MAX_SAFE_INTEGER)));
const financeGaps=computed(()=>[...session.models.flatMap(m=>couplingFinancialIssues(m,session.modelInputs[m]??{},session.economicProfiles[m]??{},references[m]??{})),...couplingStorageFinancialIssues(session.models,session.economicProfiles,references,session.common.projectType)]);
const noticeHovered=ref(false),noticeFocused=ref(false),noticeDismissed=ref(false);
const noticeOpen=computed(()=>(noticeHovered.value||noticeFocused.value)&&!noticeDismissed.value);
const parameterUpdateAvailable=computed(()=>!!props.project&&(props.parameterRevision??0)>adoptedParameterRevision.value);
const noticeDetails=computed(()=>{
 const details:{key:string;text:string}[]=[];
 const add=(key:string,text:string|undefined)=>{if(text&&!details.some(v=>v.text===text))details.push({key,text});};
 add('project-error',props.projectError);add('calculation-error',error.value);
 if(busy.value)add('progress',reading.value?'正在加载基础资料…':preparingModels.value?'基础资料已显示，正在准备模型参数…':calculationStatus.value||'正在更新本次测算结果…');
 add('project-status',props.projectStatus);
 if(commonGaps.value.length)add('common',commonGaps.value.join('；')+'。');
 if(modelGaps.value.length)add('models',couplingIssueMessage(modelGaps.value));
 if(financeGaps.value.length)add('finance','财务待补：'+couplingIssueMessage(financeGaps.value)+' 请在参数假设或“更多参数”中填写。');
 const pvRadiationGaps=prepared.value?.pvTierMissingRadiationHours;
 if(session.models.includes('PV')&&pvRadiationGaps)add('pv-radiation-coverage',`光伏辐照缺测 ${pvRadiationGaps} 小时，装机容量推荐按这些小时无发电量测算。`);
 if(parameterUpdateAvailable.value)add('parameter-update','平台参数已更新，可采用至本项目；现有输入未改变。');
 if(!details.length)add('default',run.value?'本次测算已完成。':props.project?.resultStale?'项目参数已修改，请重新测算。':savedOpenOnly.value?'已打开项目资料；修改参数后更新测算。':'资料已采用，正在准备本次测算；可在参数假设中查看具体缺项。');
 return details;
});
const metricProblem=computed(()=>{
 if(busy.value||props.resultsLoading||run.value)return ''
 if(error.value||props.projectError)return error.value||props.projectError||''
 if(savedOpenOnly.value)return ''
 return noticeDetails.value.find(d=>['common','models','finance','input'].includes(d.key))?.text||
  (prepared.value?.inputIssues?.length?couplingIssueMessage(prepared.value.inputIssues):'')
})
const metricEmptyState=computed(()=>{
 if(busy.value||props.resultsLoading||run.value)return undefined
 if(error.value||props.projectError)return '计算中断'
 if(metricProblem.value)return '需完善'
 return keyMetrics.value?undefined:'未计算'
})
const retryMetrics=computed(()=>!!error.value&&!props.projectError&&!props.projectBusy&&!props.intakeOnly&&!props.assistantIntake&&
 !savedOpenOnly.value&&!archiveRunConfirmation.value&&!settingsBusy.value&&!busy.value&&!props.resultsLoading)
function retryCurrent(){
 if(!retryMetrics.value)return
 if(pvEditIncomplete){void preparePvEdit();return}
 if(!prepared.value?.readyToRun||catalog?.value?.profileStatus!=='PUBLISHED'){void prepare();return}
 schedule()
}
const noticeSummary=computed(()=>{
 if(props.projectError)return props.projectError.includes('冲突')?'保存存在冲突':props.projectError.includes('保存')?'保存未完成':'项目操作未完成';
 if(error.value)return '测算资料需核对';
 if(props.projectBusy)return props.projectStatus?.startsWith('正在保存')?'正在保存…':'正在处理项目…';
 if(busy.value)return reading.value?'正在加载资料…':preparingModels.value?'正在准备模型参数…':calculationStatus.value.includes('关键指标')?'指标已更新，正在生成报表…':'正在测算…';
 if(commonGaps.value.length)return '项目资料待完善';
 if(modelGaps.value.length)return '模型参数待完善';
 if(financeGaps.value.length)return '财务参数待完善';
 if(parameterUpdateAvailable.value)return '有新参数可采用';
 if(run.value)return '本次测算已完成';
 return props.project?.resultStale?'参数已修改，待重新测算':savedOpenOnly.value?'已打开项目资料':'资料已采用';
});
function leaveNoticeFocus(event:FocusEvent){const target=event.currentTarget as HTMLElement;if(!(event.relatedTarget instanceof Node)||!target.contains(event.relatedTarget))noticeFocused.value=false;}

function displayedEnergyBands(){const months=[...new Set(simulationLoad.value?.timestamps.map(t=>t.slice(0,7))??[])];return months.map(month=>{const row=prepared.value?.energyBands?.find(v=>v.month.slice(5)===month.slice(5));return row?{...row,month}:{month,days:0,energyKwh:Array(5).fill(null),hours:Array(5).fill(null)};});}
const selectedClimateField=ref('ghi_w_m2'),displayClimate=shallowRef<Record<string,(string|null)[]>>({});let climateEpoch=0;
async function readDisplayClimate(key:string){selectedClimateField.value=key;const owner=prepared.value,context=props.contextKey,ticket=++climateEpoch;if(!owner||!props.ports.readClimateField||session.climate?.series[key]||owner.climate[key])return;
 try{const values=await props.ports.readClimateField(snapshot(),owner,key);if(alive&&ticket===climateEpoch&&owner===prepared.value&&context===props.contextKey)displayClimate.value={...displayClimate.value,[key]:values};}catch{/* Missing resource is displayed as missing, never fabricated. */}}
watch([()=>prepared.value,()=>props.contextKey],()=>{climateEpoch++;displayClimate.value={};if(page.value==='ASSUMPTIONS')void readDisplayClimate(selectedClimateField.value);});
const resourceDisplay=shallowRef<import('../../application/couplingResourceDisplay').CouplingResourceDisplay>({tiltDeg:null,referenceHours:{}});let resourceEpoch=0;
async function readResourceDisplay(){const owner=prepared.value,current=catalog?.value,context=props.contextKey,ticket=++resourceEpoch;if(!owner||!current||!props.ports.resourceDisplay)return;
 try{const value=await props.ports.resourceDisplay(snapshot(),owner,current);if(alive&&ticket===resourceEpoch&&owner===prepared.value&&context===props.contextKey)resourceDisplay.value=value;}catch{/* Exact adopted resource is unavailable; no alternative value is invented. */}}
const displayPhysicalFields=computed(()=>{
 void recommendationRevision.value;
 const p=prepared.value,fields={...p?.physicalFields};
 if(!p)return fields;
 if(fields.PV&&!fields.PV.some(f=>f.key==='areaUtilizationRatio')){
  fields.PV=[...fields.PV];const i=fields.PV.findIndex(f=>f.key==='availableAreaM2');
  fields.PV.splice(i<0?fields.PV.length:i+1,0,{key:'areaUtilizationRatio',label:'面积利用率',unit:'',kind:'ratio',min:'0',max:'1'});
 }
 const readers={PV:props.ports.selectPvCapacity,WIND:props.ports.selectWindCapacity,STORAGE:props.ports.selectStorageCapacity};
 for(const model of ['PV','WIND','STORAGE'] as const){
  const input=session.modelInputs[model];
   const tiers=model==='PV'
   ?props.ports.selectPvCapacity?.(p,input?.capacityTier,pvAreaDisplay(p))
   :readers[model]?.(p,input?.capacityTier);
  if(fields[model]&&tiers)fields[model]=fields[model].map(f=>f.key==='capacityTier'?{...f,options:tiers.options}:f);
 }
 return fields;
});
const displayModelInputs=computed(()=>{const inputs={...session.modelInputs},pv=inputs.PV;if(pv?.tiltDeg==null&&resourceDisplay.value.tiltDeg!==null&&!session.exportEdits().models.PV?.includes('tiltDeg'))inputs.PV={...pv,tiltDeg:resourceDisplay.value.tiltDeg};if(session.models.includes('PV')&&!Object.hasOwn(pv??{},'areaUtilizationRatio')){const adopted=catalog?.value?.defaults.PV?.defaults.areaUtilizationRatio;if(typeof adopted==='string')inputs.PV={...inputs.PV,areaUtilizationRatio:adopted};}return inputs;});
watch([()=>prepared.value,()=>props.contextKey,()=>session.modelInputs.PV?.presetId,()=>session.modelInputs.WIND?.productId],()=>{resourceEpoch++;resourceDisplay.value={tiltDeg:null,referenceHours:{}};if(page.value==='ASSUMPTIONS'||props.assistant)void readResourceDisplay();});
const sizingFacts=computed(()=>Object.fromEntries(session.models.map(m=>[m,prepared.value?props.ports.sizingFacts?.(prepared.value,m,session.modelInputs[m]??{})??{}:{}])) as Partial<Record<ModelCode,CouplingSizingFacts>>);
const drawingCapacity = ref<string | null>(null);
let drawingTicket = 0;
function preferDrawingCapacity() {
 if(drawingCapacity.value&&session.models.includes('PV')&&!props.sharedProject&&!pvManualCapacity
  &&!session.exportEdits().models.PV?.includes('capacityTier'))editPhysical('PV','drawingCapacity',drawingCapacity.value);
}
function acceptDrawingCapacity(design: SiteDesign) {
 drawingTicket++;
 drawingCapacity.value = drawingCapacityForProject(design.capacity);
 preferDrawingCapacity();
}
watch([() => props.project?.id, () => props.visualAccountId, page], async ([id, account]) => {
 const ticket = ++drawingTicket;
 drawingCapacity.value = null;
 if (!id) return;
 try {
  const design = await readSiteDesign(visualScope(account, id));
  if (ticket !== drawingTicket) return;
  drawingCapacity.value = drawingCapacityForProject(design?.capacity);
  if (!savedOpenOnly.value) preferDrawingCapacity();
 } catch { /* A missing design cannot provide a capacity. */ }
}, { immediate: true });
async function readRooftopProducts(){
 const selection=await props.ports.readPvModuleChoices?.(snapshot(),prepared.value??undefined);
 if(!selection)return {products:[],selectedKey:''};
 return {selectedKey:selection.selectedKey,products:selection.products.flatMap(record=>{
  const {draft}=record;
  return draft.parameters.kind==='PV_MODULE'?[{
   visual:productPlacement(record,models3d.find(record)),key:couplingProductKey(record),label:[draft.name,draft.model].filter(Boolean).join(' '),model:draft.model||draft.name,
   widthMm:draft.dimensions.widthMm??'',lengthMm:draft.dimensions.lengthMm??'',watts:draft.parameters.ratedPowerWp??'',
  }]:[];
 })};
}
const investments=computed(()=>Object.fromEntries(session.models.map(model=>[model,prepared.value?props.ports.investmentDisplay?.(prepared.value,model,session.modelInputs[model]??{},session.economicProfiles[model]??{},references[model]??{}):undefined])));
const annualCycles=computed(()=>storageAnnualCycleDisplay(metricProgress.value,physicalView.value?.actual));
const generationHours=computed(()=>{
 if(metricProgress.value?.generationHours)return metricProgress.value.generationHours;
 const actual=physicalView.value?.actual,identity=keyMetrics.value?.physicalIdentity??metricProgress.value?.runIdentity;
 if(actual&&(identity?sameSavedRun(actual,identity):!calculating.value))return renewableGenerationHours(actual);
 // Qualified saved energy belongs to the only generating model; storage does not add generation.
 return savedRenewableGenerationHours(session.models,session.modelInputs,keyMetrics.value);
});
// The user or their material supplied this area. Any other value was derived.
const pvAreaKnown=()=>!!session.exportEdits().models.PV?.includes('availableAreaM2');
function pvAreaDisplay(owner:CouplingWorkspacePreparation,knownOnly=false){
 const values=session.modelInputs.PV??{},area=values.availableAreaM2,current=catalog?.value;
 const facts=current?props.ports.pvAreaFacts?.(owner,values,current)??null:null;
 return {availableAreaM2:typeof area==='string'&&area!==''&&(!knownOnly||!facts||pvAreaKnown())?area:null,...(facts?{facts}:{})};
}
// Until an area is known, it is what the entered capacity needs.
function followPvArea(){
 if(!session.models.includes('PV')||!prepared.value||pvAreaKnown())return;
 const facts=pvAreaDisplay(prepared.value).facts,area=facts?pvAreaForCapacity(facts,session.modelInputs.PV?.capacityKw):null;
 if(area!==null)session.applyModelDefaults('PV',{...session.modelInputs.PV,availableAreaM2:area});
}
// The first entered capacity settles the derived area once it has been calculated.
// A later, larger capacity is then compared with it instead of moving it again.
function settlePvArea(){
 const area=session.modelInputs.PV?.availableAreaM2;
 if(pvAreaKnown()||typeof area!=='string'||area===''||calculating.value||!run.value&&!keyMetrics.value)return;
 if(!pvManualCapacity&&!session.exportEdits().models.PV?.includes('capacityTier'))return;
 const facts=prepared.value?pvAreaDisplay(prepared.value).facts:null;
 if(facts&&pvAreaForCapacity(facts,session.modelInputs.PV?.capacityKw)===area)session.editModel('PV','availableAreaM2',area);
}
const pvAreaNotice=computed(()=>{
 const owner=prepared.value;if(!owner||!session.models.includes('PV')||!pvAreaKnown())return null;
 const {facts,availableAreaM2}=pvAreaDisplay(owner);
 return facts?pvAreaShortfall(facts,availableAreaM2,session.modelInputs.PV?.capacityKw):null;
});
const inverterEdited=()=>session.exportEdits().models.PV?.includes('inverterQuantity')??false;
// A count the user entered stays; a count the user cleared follows the capacity again.
function syncInverterQuantity(){
 const pv=session.modelInputs.PV,edited=inverterEdited();if(edited&&pv?.inverterQuantity!=null)return;
 const value=roundedInverterQuantity(pv?.capacityKw,sizingFacts.value.PV?.inverterRatedPowerKw);if(value===null)return;
 if(edited)session.editModel('PV','inverterQuantity',value);else session.applyModelDefaults('PV',{...pv,inverterQuantity:value});
}
const inverterNotice=computed(()=>session.models.includes('PV')&&inverterEdited()?inverterShortfall(session.modelInputs.PV?.inverterQuantity,session.modelInputs.PV?.capacityKw,sizingFacts.value.PV?.inverterRatedPowerKw):null);
const dailyBandHours=computed(()=>Object.fromEntries(displayedEnergyBands().map(row=>[row.month,billTouDailyHours(visibleBill.value.touPlan,row.month)])));
const effectiveDays=computed(()=>Object.fromEntries((billDetails.value.production?.months??[]).map(row=>[row.month,row.effectiveDays])));
const climate=computed(()=>({...prepared.value?.climate,...displayClimate.value,...session.climate?.series}));
const regionLabels=computed(()=>[session.common.provinceObjectId,session.common.cityObjectId,session.common.countyObjectId].flatMap(id=>{const r=prepared.value?.regions.find(v=>v.regionObjectId===id);return r?[r.displayName]:[];}));
function immutableInput<T>(value:T):T{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);for(const child of Object.values(value))immutableInput(child);}return value;}
// Large input trees are copied only when they actually change. Each small edit
// gets one immutable snapshot shared by assembly, autosave and run binding.
const ownedRestoredSources=new WeakSet<object>();
const savedLoad=computed(()=>session.load?markRaw(ownedRestoredSources.has(session.load)?session.load:immutableInput(copyFormal(session.load))):null);
const savedClimate=computed(()=>session.climate?markRaw(ownedRestoredSources.has(session.climate)?session.climate:immutableInput(copyFormal(session.climate))):null);
const savedBill=computed(()=>markRaw(immutableInput(copyFormal(bill.value))));
const hasRecognizedBill=computed(()=>bill.value.months.some(row=>row.reportedTotalKwh!==undefined));
const billEditorValue=computed(()=>billPreview.value?.bill??relabelLegacyMeasuredBill(bill.value,session.load));
const visibleBill=computed(()=>billPreview.value?.bill??visibleSavedBill(bill.value,prepared.value?.bill,session.load));
const inputSnapshot=computed<CouplingWorkspaceInput>(()=>immutableInput({...copyFormal({common:effectiveCommon.value,models:session.models,modelInputs:session.modelInputs,economicProfiles:session.economicProfiles,references,evaluation:session.evaluation,commonFinance:commonFinance.value,...(catalog?.value?.financial?{financial:catalog.value.financial}:{})}),bill:savedBill.value,load:savedLoad.value,climate:savedClimate.value}));
const snapshot=()=>inputSnapshot.value;
async function prepareOptimization(input:CouplingWorkspaceInput):Promise<import('../../application/couplingOptimization').AnalysisPreparation>{
 const p=prepared.value,c=catalog?.value;if(!p||!c||!p.readyToRun)throw Error('COUPLING_SOURCE_REQUIRED');
 const assembled=await props.ports.assemble(input,p,c);
 if(p!==prepared.value||c!==catalog?.value)throw Error('COUPLING_SOURCE_CHANGED');
 const years=input.evaluation.operatingYears,discount=input.evaluation.discountRate;if(years===null||discount===null)throw Error('COUPLED_FINANCE_PERIOD_INVALID');
 return {request:assembled.request,adoptions:assembled.adoptions,options:{...assembled.financeOptions,requestId:crypto.randomUUID(),evaluation:{operatingYears:years,discountRate:discount},physicalRequest:assembled.request}};
}

function projectCodecSource(key:string){return key+JSON.stringify(dataRecognition.value)+(factoryEvidence.value?JSON.stringify(factoryEvidence.value):'');}
const projectCodec=new ProjectInputCodec();let adoptedCache:{key:string;value:import('../../application/projectCouplingContract').ProjectWorkspaceAdoption|null}|null=null;
const weatherResourcePin=shallowRef<ProjectWeatherPin|null>(null);
function retainedWeather(common:import('../../application/couplingTypes').CouplingCommon){
 return retainedProjectWeatherReference(weatherResourcePin.value,common)??(prepared.value?props.ports.retainedWeatherReference?.(prepared.value,common)??null:null);
}
function retainedCoordinates(common:import('../../application/couplingTypes').CouplingCommon){
 const pinned=retainedProjectWeatherCoordinates(weatherResourcePin.value,common);if(pinned)return pinned;
 const source=prepared.value?props.ports.exportSources?.(prepared.value):null;
 return source?.weatherCoordinateReference&&sameWeatherReference(source.weatherCoordinateReference.sequenceReference,retainedWeather(common))?source.weatherCoordinateReference:undefined;
}
const adoptionIdentities=new WeakMap<object,WeakMap<object,string>>();let adoptionSequence=0;
const basicsOnly=new WeakSet<CouplingWorkspacePreparation>();
function adoptionKey(){
 const p=prepared.value,c=catalog?.value;if(!p||!c||basicsOnly.has(p))return 'unadopted';
 let catalogs=adoptionIdentities.get(p);if(!catalogs){catalogs=new WeakMap();adoptionIdentities.set(p,catalogs);}
 let key=catalogs.get(c);if(!key){key='adopted-'+(++adoptionSequence);catalogs.set(c,key);}
 // Derived reads cannot create an adoption where no source was adopted.
 return key+':'+(adoptedCache?.value?.sources===null?'':adoptedPorts.sourceVersion?.(p)??'');
}
function exportProject():ProjectWorkspaceState{
 const sites=copyFormal(siteDetails.value);
 const pinnedReference=retainedProjectWeatherReference(weatherResourcePin.value,session.common);
 const pin=pinnedReference?makeProjectWeatherPin(session.common,pinnedReference,retainedCoordinates(session.common)):null;
 const editor={...(factoryEvidence.value?{factoryLoad:copyFormal(factoryEvidence.value)}:{}),...(pin?{weatherResourcePin:copyFormal(pin)}:{}),...(Object.keys(sites).length?{siteDetails:sites}:{}),...(Object.keys(dataRecognition.value).length?{dataRecognition:copyFormal(dataRecognition.value)}:{}),...(projectAddress.value?{projectAddress:projectAddress.value}:{}),session:session.exportEdits(),economic:Object.fromEntries([...economicTouched].map(([m,s])=>[m,[...s]])),reference:Object.fromEntries([...referenceTouched].map(([m,s])=>[m,[...s]])),pvManualCapacity,billMonths:[...billMonths.values()]};
 const key=adoptionKey();
 if(adoptedCache?.key!==key)adoptedCache={key,value:prepared.value&&catalog?.value&&!basicsOnly.has(prepared.value)?{preparation:copyFormal(prepared.value),catalog:copyFormal(catalog.value),sources:adoptedPorts.exportSources?.(prepared.value)??null}:null};
 // An empty capacity in the draft keeps the estimate responsive to future energy edits.
 return {name:session.common.projectName,country:session.common.countryCode,workspace:projectCodec.pack(projectCodecSource(key),{...snapshot(),common:session.common},editor,adoptedCache!.value)};
}
const inputExportOpen=ref(false);
const inputExportLabel=computed(()=>{
 const meter=session.common.meteringPoint;
 const name=meter?.name??(props.factoryScope?'全厂光储':props.project?'计量点'+(props.meterOrdinal??1):'当前工作区');
 return meter?.number?name+'（'+meter.number.slice(-4)+'）':name;
});
async function exportInputs(dialogCurrent:()=>boolean,maxPoints:ProjectInputExportPoints){
 const save=props.inputExport;
 if(!save||busy.value||settingsBusy.value||props.resultsLoading)throw Error('工作区正在更新，请稍后重试。');
 const state=snapshot(), owner=prepared.value, context=props.contextKey, currentBill=visibleBill.value;
 const projectId=props.project?.id??null, currentPrices=analysisPrices.value, appliedLoad=effectiveLoad.value;
 const current=()=>alive&&dialogCurrent()&&state===snapshot()&&owner===prepared.value&&context===props.contextKey&&projectId===(props.project?.id??null);
  const readRegions=props.ports.readProjectRegions;
  const location=regionLabels.value.length||!state.common.provinceObjectId||!readRegions?regionLabels.value
   :await readRegions(state.common.countryCode,state.common.businessMonth).then(rows=>
    [state.common.provinceObjectId,state.common.cityObjectId,state.common.countyObjectId]
     .flatMap(id=>rows.find(region=>region.regionObjectId===id)?.displayName??[])).catch(()=>[]);
  if(!current())throw Error('项目数据已改变，本次未导出。');
  const meter=state.common.meteringPoint?.number??'未设置';
  const completed=appliedLoad?.origin==='GENERATED'&&state.load?.origin!=='GENERATED'&&state.load
   ?new Set(state.load.missingIndexes.load_kw??[]):null;
  const methods=new Set(currentBill.months.map(row=>row.billing?.basicChargeMethod??state.common.basicChargeMethod));
  const hasSimulatedBill=currentBill.months.some(r=>billCellOrigin(r,'totalKwh')==='SIMULATED'||r.origins?.bandKwh.includes('SIMULATED'));
  const mixed=hasSimulatedBill&&currentBill.months.some(r=>billCellOrigin(r,'totalKwh')==='USER'||r.origins?.bandKwh.includes('USER'));
  const simulationNote=effectiveLoad.value?.origin==='GENERATED'&&!mixed&&!currentBill.months.some(r=>billCellOrigin(r,'totalKwh')==='USER')?'模拟数据'
   :hasSimulatedBill||effectiveLoad.value?.origin==='GENERATED'?'含模拟数据；请按各行来源核对。':undefined;
  const data:ProjectInputWorkbookData={
   identity:{name:state.common.projectName,region:[...location,projectAddress.value].filter(Boolean).join(' / '),snapshot:`${state.common.businessMonth}／${currentPrices&&physicalView.value?.actual.inputSha256||'当前采用资料'}`,
    timescale:state.common.countryCode==='CN'?'北京时间业务时轴':'项目业务时轴（当地日期）',
    scope:state.common.meteringPoint?.name??(props.factoryScope?'全厂光储':props.project?'计量点'+(props.meterOrdinal??1):'当前工作区'),meterNumber:meter,
    capacityWording:capacityWording.value,
    transformerKva:effectiveCommon.value.transformerCapacityKva,
    transformerEstimated:session.common.transformerCapacityKva===null&&effectiveCommon.value.transformerCapacityKva!==null,
    billing:methods.size>1?'容量／需量（按月设置）':methods.has('DEMAND')?'需量计费':'容量计费',
    ...(simulationNote?{simulationNote}:{})},
   bill:exportBillRows(currentBill,meter),tou:exportTouRows(currentBill),
   load:exportLoadRows(state.common.businessMonth,appliedLoad,completed),
   monthlyReferences:Object.fromEntries(currentBill.months.map(row=>[row.month,monthBilling(row,effectiveCommon.value,monthlyPeaks.value)])),
   ...(currentPrices?{hourlyPrice:{source:currentPrices.label,rows:currentPrices.timestamps.map((time,i)=>({time,rate:currentPrices.prices[i]??null}))}}:{}),
  };
  const pinned=owner?props.ports.exportSources?.(owner)?.weatherReference:undefined;
  const weather=await projectWeatherWorkbook(props.ports,state.common,location.join(' / '),state.climate,pinned,owner?.climate);
  if(!current())throw Error('项目数据已改变，本次未导出。');
  if(!data.load.some(row=>row.kw!==null)&&!data.bill.some(r=>r.energyKwh!==null||r.rate!==null)&&!weather)throw Error('暂无可导出的基础数据，请先准备账单、负荷或风光资料。');
  return save({meters:[data],weather},current,maxPoints);
}
const intakeAreaDirty=ref(false);
function preparedNonCapacityModels():ModelCode[]{return session.models.includes('CHARGING')&&prepared.value?.modelInputs.CHARGING?['CHARGING']:[];}
async function prepareIntakeProject(choices:Partial<Record<ModelCode,string>>,manual:Partial<Record<ModelCode,string>>={}){
 if(!props.intakeOnly||intakeAreaDirty.value||busy.value||settingsBusy.value||!canConfirmPvProject(session.models,assistantCapacityGroups(),choices,manual,preparedNonCapacityModels()))return null;
 for(const model of session.models.filter(model=>model!=='CHARGING')){const group=assistantCapacityGroups().find(item=>item.model===model)!;if(manual[model]!==undefined)editPhysical(model,model==='STORAGE'?'capacityKwh':'capacityKw',manual[model]);else editPhysical(model,'capacityTier',choices[model]??group.selected);}
 if(!assistantStatus().ready)return null;
 if(session.models.includes('CHARGING')||Object.keys(manual).length){
  const source=prepared.value,current=catalog?.value,context=props.contextKey,input=snapshot(),ticket=readEpoch;
  if(!source||!current)return null;
  const owns=()=>alive&&ticket===readEpoch&&source===prepared.value&&current===catalog?.value&&context===props.contextKey&&input===snapshot();
  try{await props.ports.assemble(input,source,current);}catch(cause){if(owns())error.value=businessMessage(cause);return null;}
  if(!owns())return null;
 }
 const state=exportProject();
 return state.workspace.adopted&&state.workspace.input.load?state:null;
}
function requestSaveTrial(){
 if(!props.trialInput||props.trialSaving||busy.value||error.value||!run.value)return;
 const draft=exportProject();
 if(!draft.workspace.adopted||!draft.workspace.input.load)return;
 emit('saveTrial',draft);
}
function restoreProject(){
 pvEditIncomplete=false;
 const project=props.project;if(!project)return;
 const saved=readOnlyProjectWorkspace(project.workspace),input=restoreProjectInput(saved,project.name,props.countryCode);
 weatherResourcePin.value=saved.editor.weatherResourcePin?copyFormal(saved.editor.weatherResourcePin):null;
 if(input.load)ownedRestoredSources.add(input.load);if(input.climate)ownedRestoredSources.add(input.climate);
 session.common=input.common;session.models=input.models;session.modelInputs=input.modelInputs;session.economicProfiles=input.economicProfiles;session.evaluation=input.evaluation;session.load=input.load;session.climate=input.climate;
 Object.assign(references,input.references);bill.value=input.bill.months.length?input.bill:{...input.bill,months:emptyBill(input.common.businessMonth).months};commonFinance.value=input.commonFinance??{enabled:false,values:{}};
 commonFinanceEdited=true;
 factoryEvidence.value=copyFormal(saved.editor.factoryLoad??null);dataRecognition.value=copyFormal(saved.editor.dataRecognition??{});projectAddress.value=saved.editor.projectAddress??'';siteDetails.value=copyFormal(saved.editor.siteDetails??{});session.restoreEdits(saved.editor.session);pvManualCapacity=saved.editor.pvManualCapacity;
 for(const [m,keys] of Object.entries(saved.editor.economic))economicTouched.set(m as ModelCode,new Set(keys));
 for(const [m,keys] of Object.entries(saved.editor.reference))referenceTouched.set(m as ModelCode,new Set(keys));
 for(const row of saved.editor.billMonths)billMonths.set(row.month,copyFormal(row));
 if(saved.adopted){prepared.value=markRaw({...saved.adopted.preparation});if(pvManualCapacity&&prepared.value.inputIssues)prepared.value.inputIssues=prepared.value.inputIssues.filter(i=>i.model!=='PV'||!['capacityTier','availableAreaM2'].includes(i.field));catalog!.value=saved.adopted.catalog;if(saved.adopted.sources)props.ports.restoreSources?.(prepared.value,saved.adopted.sources,input.common);if(session.modelInputs.WIND&&session.modelInputs.WIND.hubHeightM==null&&prepared.value.modelInputs.WIND?.hubHeightM!=null)session.modelInputs.WIND.hubHeightM=prepared.value.modelInputs.WIND.hubHeightM;}
 adoptedCache={key:'',value:saved.adopted};adoptedCache.key=adoptionKey();projectCodec.seed(projectCodecSource(adoptedCache.key),saved);
 if(project.result){historicalResult.value=true;run.value=markRaw(isOwnedSavedCouplingRun(project.result)?project.result:copyFormal(project.result));physicalView.value=markRaw({actual:run.value.actual,prices:run.value.prices??null,baselines:run.value.baselines});keyMetrics.value=markRaw(summarizeRun(run.value));}
}
function cancelProjectWork(){readEpoch++;clearCalculation();reading.value=false;preparingModels.value=false;}
function restoreSavedResult(result:Pick<CouplingRun,'actual'|'finance'|'baselines'|'prices'>):boolean{
 if(!alive||!props.project||!savedOpenOnly.value)return false;
 historicalResult.value=true;metricProgress.value=null;run.value=markRaw(isOwnedSavedCouplingRun(result)?result:copyFormal(result));physicalView.value=markRaw({actual:run.value.actual,prices:run.value.prices??null,baselines:run.value.baselines});keyMetrics.value=markRaw(summarizeRun(run.value));return true;
}
function restoreSavedMetrics(value:CouplingMetricProgress):boolean{
 if(!alive||!props.project||!savedOpenOnly.value)return false;
 historicalResult.value=true;run.value=null;physicalView.value=null;metricProgress.value=markRaw(value);keyMetrics.value=value.keyMetrics?markRaw(value.keyMetrics):null;return true;
}
function sameSavedRun(actual:{runId:string;inputSha256:string},identity:{runId:string;inputSha256:string}|undefined){return !identity||actual.runId===identity.runId&&actual.inputSha256===identity.inputSha256;}
function restoreLegacyPartitionCards(){
 const physical=physicalView.value,finance=savedPageFinance.value;
 if(!physical||!finance||metricProgress.value?.keyMetrics)return;
 // Both halves have already passed the existing saved-record readers. Reuse
 // the ordinary card projection, including this run's confidence and prices.
 keyMetrics.value=markRaw(projectKeyMetrics(physical.actual,finance.actual,physical.baselines,physical.confidence));
}
function restoreSavedFinance(value:NonNullable<typeof savedPageFinance.value>){
 if(!alive||!props.project||!savedOpenOnly.value||props.project.resultStale||physicalView.value&&!sameSavedRun(physicalView.value.actual,value.actual.runIdentity))return false;
 historicalResult.value=true;savedPageFinance.value=markRaw({...value,baselines:{...savedPageFinance.value?.baselines,...value.baselines}});restoreLegacyPartitionCards();return true;
}
function restoreSavedPhysical(value:NonNullable<typeof physicalView.value>){
 if(!alive||!props.project||!savedOpenOnly.value||props.project.resultStale||!sameSavedRun(value.actual,metricProgress.value?.runIdentity)||!sameSavedRun(value.actual,savedPageFinance.value?.actual.runIdentity))return false;
 historicalResult.value=true;physicalView.value=markRaw({...value,baselines:{...physicalView.value?.baselines,...value.baselines}});
 const metrics=keyMetrics.value,confidence=value.confidence;
 if(metrics&&confidence&&sameSavedRun(confidence.physicalIdentity,metrics.physicalIdentity)&&metrics.values.confidenceRatio.status==='NOT_CALCULATED'&&confidence.confidenceRatio.status==='COMPLETE'){
  keyMetrics.value=markRaw({...metrics,values:{...metrics.values,confidenceRatio:confidence.confidenceRatio},
   comparisons:{...metrics.comparisons,pvIndependentConfidenceRatio:confidence.pvIndependentConfidenceRatio}});
 }
 restoreLegacyPartitionCards();return true;
}
const assistantConfirmed = ref(false);
const archiveRunConfirmation = ref(false);
const recommendationState=shallowRef<{owner:CouplingWorkspacePreparation;busy:boolean;failed:boolean;failureMessage?:string;failureCode?:string}|null>(null);
function assistantCapacityGroups(): ProjectAiCapacityGroup[] {
 void recommendationRevision.value;
 const source=prepared.value;
 if(!source)return [];
 const readers={
  PV:props.ports.selectPvCapacity, WIND:props.ports.selectWindCapacity, STORAGE:props.ports.selectStorageCapacity,
 };
 return (['PV','WIND','STORAGE'] as const).flatMap(model=>{
  const read=readers[model], input=session.modelInputs[model];
  if(!read||!input||!session.models.includes(model))return [];
   const area=pvAreaKnown()||!pvAreaDisplay(source).facts?input.availableAreaM2:null;
   const plan=model==='PV'
    ?props.ports.selectPvCapacity?.(source,input.capacityTier,pvAreaDisplay(source,true))
    :read(source,input.capacityTier);
  if(!plan)return [];
  const facts=sizingFacts.value.STORAGE??{};
  const options=plan.options.map(option=>{
   const tier=(model==='PV'?props.ports.selectPvCapacity?.(source,option.value,pvAreaDisplay(source,true)):read(source,option.value))?.selected;
   const quantity=model==='STORAGE'&&tier&&'capacityKwh' in tier?storageQuantityLabel(tier.capacityKwh,facts):null;
    return {...option,label:quantity?option.label+' · '+quantity:option.label,available:!!tier,...(model==='PV'&&tier&&'requiredAreaM2' in tier?{requiredAreaM2:tier.requiredAreaM2,fitsAvailableArea:tier.fitsAvailableArea,installedCapacityKw:tier.installedCapacityKw,consumptionTarget:tier.consumptionTarget,actualConsumptionRatio:tier.actualConsumptionRatio}:{})};
  });
  const selected=plan.selected;
  const storageEquipment=model==='STORAGE'&&facts.storageModel
   ?{model:facts.storageModel,ratedKwh:facts.ratedStorageKwh??null}:undefined;
   return [{model,options,...(model==='PV'?{availableAreaM2:typeof area==='string'?area:null}:{}),...(storageEquipment?{storageEquipment}:{}),
   selected:selected ? ('tierIndex' in selected ? String(selected.tierIndex) : selected.kind) : null}];
 });
}
const canRecommend=computed(()=>session.models.some(model=>model==='PV'||model==='WIND'||model==='STORAGE'));
async function prepareAssistantRecommendations(){
 if(props.intakeOnly&&!props.intakeModels)return;
 const owner=prepared.value,current=catalog?.value,read=props.ports.prepareCapacityRecommendations;
 if(!props.assistant&&page.value!=='ASSUMPTIONS'||!canRecommend.value||!owner?.readyToRun||!current||!read||reading.value||preparingModels.value||
    recommendationState.value?.owner===owner&&recommendationState.value.busy)return;
 if(assistantCapacityGroups().length===session.models.filter(model=>model==='PV'||model==='WIND'||model==='STORAGE').length)return;
 recommendationState.value={owner,busy:true,failed:false};
 let failed=false,failureMessage='',failureCode='';
 try{await read(snapshot(),owner,current);}catch(cause){
  failed=true;const raw=cause instanceof Error?cause.message:typeof cause==='string'?cause:'';
  const code=/^(?:(?:SCENE|COUPLING|FORMAL|PV_FORMAL|LOAD|WEATHER)_[A-Z0-9_]{1,72}|HTTP_[45][0-9]{2})$/u.test(raw)?raw:null;
  failureCode=code??'';
  failureMessage=businessMessage(cause)+(code?'（错误码：'+code+'）':'');
 }
 if(alive&&recommendationState.value?.owner===owner){
  recommendationState.value={owner,busy:false,failed,...(failureMessage?{failureMessage}:{}),...(failureCode?{failureCode}:{})};
  recommendationRevision.value++;
 }
}
// Called only by a new batch after the normal catalog/recommendation read.
async function completeMeterTilt(value:string){
 if(!props.project||!props.assistant||props.intakeOnly||busy.value||settingsBusy.value||
    !assistantStatus().requiredPvTilt||session.modelInputs.PV?.tiltDeg!=null||
    !/^\d{1,3}(?:\.\d{1,4})?$/.test(value)||Number(value)>180)return false;
 archiveRunConfirmation.value=true;
 await editPhysical('PV','tiltDeg',value);
 return alive&&!error.value&&snapshot().modelInputs.PV?.tiltDeg===value;
}
function completeIntakeInputs(pvTiltDeg:string):boolean{
 if(!props.intakeOnly||busy.value||settingsBusy.value||!assistantStatus().requiredPvTilt||!/^\d{1,3}(?:\.\d{1,4})?$/.test(pvTiltDeg)||Number(pvTiltDeg)>180)return false;
 editPhysical('PV','tiltDeg',pvTiltDeg);
 return true;
}
async function updateIntakeArea(areaM2:string):Promise<boolean>{
 if(!props.intakeOnly||busy.value||settingsBusy.value||!session.models.includes('PV')||!/^\d{1,12}(?:\.\d{1,4})?$/.test(areaM2)||Number(areaM2)<=0)return false;
 const context=props.contextKey;intakeAreaDirty.value=true;
 // Scope the refreshed tier and its area to one preparation. Editing the
 // tier first through the ordinary controls can start a competing refresh.
 savedOpenOnly.value=false;pvManualCapacity=false;capacitySelectionEpoch.value++;
 session.editModel('PV','capacityTier',null);session.editModel('PV','availableAreaM2',areaM2);
 physicalView.value=null;
 const applied=await preparePvEdit();
 const ok=applied===true&&alive&&context===props.contextKey&&session.modelInputs.PV?.availableAreaM2===areaM2;
 if(ok)intakeAreaDirty.value=false;
 return ok;
}
watch([()=>props.assistant,page,prepared,reading,preparingModels],()=>{
 if(recommendationState.value?.owner!==prepared.value)void prepareAssistantRecommendations();
},{flush:'post'});
const optimization=ref<InstanceType<typeof CouplingOptimization>|null>(null);
const assistantDetails=computed<NonNullable<ProjectAiState['details']>>(()=>{
 const common=session.common, p=prepared.value, sourceBill=visibleBill.value;
 const facts=projectAiBillFacts(sourceBill);
 const add=(page:ProjectAiFact['page'],label:string,value:string|null|undefined,unit='',model?:ModelCode,period?:string)=>{
  if(value!=null&&value!=='')facts.push({page,label,value:[value,unit].filter(Boolean).join(' '),...(model?{model}:{}),...(period?{period}:{})});
 };
 add('BASICS','详细地址',projectAddress.value);
 add('BASICS',capacityWording.value.ratio,common.transformerSafetyRatio==null?null:Exact.of(common.transformerSafetyRatio).mul('100').text(),'%');
 add('BASICS','计费方式',common.basicChargeMethod==='CAPACITY'?'容量计费':common.basicChargeMethod==='DEMAND'?'需量计费':null);
 add('BASICS','合同需量',common.contractDemandKw,'kW');
 add('BASICS','实时电价节点',p?.spotNodes.find(n=>n.id===sourceBill.spotNodeId)?.name);
 for(const [month,peak] of Object.entries(monthlyPeaks.value))add('BASICS','最大负荷',peak,'kW',undefined,month);
 const tiers:NonNullable<ProjectAiState['details']>['tiers']={};
 for(const model of session.models){
  const economicFacts=projectAiEconomicFacts(model,coupledEconomicFields,session.economicProfiles[model]??{});
  if(!p){
   facts.push(...economicFacts);
   continue;
  }
  const input=displayModelInputs.value[model]??{}, fields=displayPhysicalFields.value[model]??[];
  facts.push(...projectAiParameterFacts(model,fields,input),
   ...projectAiParameterFacts(model,p.referenceFields?.[model]??[],references[model]??{}),
   ...economicFacts);
  const unit=model==='PV'?'元/Wp':model==='STORAGE'?'元/Wh':'元/W';
  add('ASSUMPTIONS','投资单价',investments.value[model]?.totalUnitCnyPerUnit,unit,model);
  const selection=input.capacityTier;
  const pv=model==='PV'?props.ports.selectPvCapacity?.(p,selection):null;
  const wind=model==='WIND'?props.ports.selectWindCapacity?.(p,selection):null;
  const storage=model==='STORAGE'?props.ports.selectStorageCapacity?.(p,selection):null;
  const available=pv??wind??storage;
  if(available){
   const chosen=pv?(pvManualCapacity?null:pv.selected?.kind):wind?wind.selected?.kind:storage?.selected?String(storage.selected.tierIndex):null;
   const current=model==='STORAGE'?input.capacityKwh:input.capacityKw;
   tiers[model]={selected:available.options.find(option=>option.value===chosen)?.label??null,options:available.options.map(option=>option.label),
    ...(typeof current==='string'?{installed:current+' '+(model==='STORAGE'?'kWh':'kW')}:{})};
  }
 }
 const current=physicalView.value?.actual??run.value?.actual;
 const identity=keyMetrics.value?.physicalIdentity;
 if(current&&identity&&sameSavedRun(current,identity)){
  facts.push(...projectAiAnalysisFacts(current,session.models));
  const baselines=physicalView.value?.baselines??run.value?.baselines;
  for(const model of session.models){
   const baseline=baselines?.[model];
   if(baseline?.physical)facts.push(...projectAiAnalysisFacts(baseline.physical,[model],true));
  }
 }
 const finance=run.value?.finance??savedPageFinance.value?.actual;
 if(finance&&identity&&finance.runIdentity.runId===identity.runId&&finance.runIdentity.inputSha256===identity.inputSha256){
  facts.push(...projectAiFinanceFacts(finance));
  for(const model of session.models){
   facts.push(...projectAiFinanceFacts(finance,model));
   const baseline=run.value?.baselines[model]?.finance??savedPageFinance.value?.baselines[model];
   if(baseline)facts.push(...projectAiFinanceFacts(baseline,model,true));
  }
 }
 facts.push(...(optimization.value?.assistantFacts()??[]));
 const detail=assistantBillDetail.value;
 if(detail&&detail.identity===detailIdentity(detail.kind)){
  for(const row of detail.value.production?.months??[]){
   for(const [key,label] of [['productionDays','生产天数'],['restDays','休息天数'],['weightedRestDays','负荷加权天数'],['effectiveDays','有效负荷天数']] as const)
    if(row[key]!=null)add('BASICS',label,scheduleDayValue(row[key]),'天',undefined,row.month);
  }
  for(const row of detail.value.production?.billReview??[])
   if(row.matches!=null)add('BASICS','数据复核',row.matches?'吻合':'未吻合','',undefined,row.month);
  for(const row of detail.value.spot?.months??[])row.prices.forEach((value,i)=>{
   if(value!=null)add('BASICS','实时电价'+spotBillBandLabels[i],value,'元/kWh',undefined,row.month);
  });
 }
 return {models:[...session.models],tariffs:projectAiTariffs(sourceBill),tiers,facts,loading:reading.value||preparingModels.value||props.resultsLoading===true};
});
function assistantStatus(includeDetails=false){
  const common=effectiveCommon.value;
  const actual=physicalView.value?.actual??run.value?.actual,metrics=keyMetrics.value;
  const resultCapacities=actual&&metrics&&sameSavedRun(metrics.physicalIdentity,{runId:actual.runId,inputSha256:actual.inputSha256})
   ?actual.models.flatMap(row=>row.modelCode==='PV'||row.modelCode==='STORAGE'?[{model:row.modelCode,capacityKw:row.physical.capacityKw,capacityKwh:row.physical.capacityKwh}]:[]):[];
  const capacityGroups=assistantCapacityGroups();
 const recommending=recommendationState.value?.owner===prepared.value&&recommendationState.value?.busy===true;
 const recommendationFailed=recommendationState.value?.owner===prepared.value&&recommendationState.value?.failed===true;
 const progress:ProjectProgress[]=[];
 if(settingsBusy.value)progress.push({phase:'ADOPT_SETTINGS'});
 if(reading.value||preparingModels.value){
  progress.push(...(preparationProgress.value.length?preparationProgress.value:[{phase:reading.value?'PREPARE_DATA':'PREPARE_MODELS'} as const]));
 }
 if(recommending)progress.push({phase:'RECOMMEND_CAPACITY'});
 if(calculating.value)progress.push(...(assemblyProgress.value.length?assemblyProgress.value:[runProgress.value]));
 if(optimization.value?.assistantProgress()==='running')progress.push({phase:'OPTIMIZE'});
 const recommendation=canRecommend.value?{busy:recommending,message:recommending||reading.value||preparingModels.value
  ?'正在根据当前资料生成推荐容量。':capacityGroups.some(group=>group.options.some(option=>option.available))
  ?'可选择推荐档位，也可以在对话中给出采用的容量。':
  recommendationFailed?(recommendationState.value?.failureMessage||'暂未生成容量推荐。请核对资料后重试。'):
  '当前没有可采用的推荐档位。请核对负荷、电价及设备，或在对话中给出采用容量。'}:undefined;
 const pv=session.modelInputs.PV?.capacityKw, storage=session.modelInputs.STORAGE?.capacityKwh,wind=session.modelInputs.WIND?.capacityKw;
 const defaults: [string,string][]=[];
 if(typeof pv==='string')defaults.push(['光伏装机容量',`${pv} kW`]);
 if(typeof storage==='string')defaults.push(['储能容量',`${storage} kWh`]);
 if(typeof wind==='string')defaults.push(['风电装机容量',`${wind} kW`]);
 if(session.models.includes('CHARGING'))for(const field of displayPhysicalFields.value.CHARGING??[]){
  if(!mainParameterKeys('CHARGING').includes(field.key))continue;
  const raw=session.modelInputs.CHARGING?.[field.key];
  const value=field.kind==='enum'?field.options?.find(option=>option.value===raw)?.label:typeof raw==='string'||typeof raw==='number'?String(raw):null;
  if(value!==null&&value!==undefined&&value!=='')defaults.push(['充电桩·'+field.label,[value,field.unit].filter(Boolean).join(' ')]);
 }
 if(session.evaluation.operatingYears!==null)defaults.push(['测算年限',`${session.evaluation.operatingYears} 年`]);
 if(session.evaluation.discountRate!==null)defaults.push(['折现率',`${Exact.of(session.evaluation.discountRate).mul('100').text()}%`]);
 const billUsage=annualBillUsage.value;
 if(billUsage)defaults.push([billUsage.origin==='SIMULATED'?'模拟年用电量':'年用电量',`${billUsage.kwh} kWh`]);
 else if(common.annualEnergyKwh!==null)defaults.push(['年用电量',`${common.annualEnergyKwh} kWh`]);
 if(common.transformerCapacityKva!==null)defaults.push([capacityWording.value.ratio,`${Exact.of(common.transformerSafetyRatio??'0.9').mul('100').text()}%`]);
 const inputReady=!factoryIssue.value&&!!workflow&&prepared.value?.readyToRun===true&&catalog?.value?.profileStatus==='PUBLISHED'&&
    !!session.models.length&&!!session.load&&session.evaluation.operatingYears!==null&&session.evaluation.discountRate!==null&&!commonGaps.value.length&&!intakeAreaDirty.value;
 const issues=prepared.value?.inputIssues??[];
 return {name:common.projectName, projectType:presetProjectTypes.find(([key])=>key===common.projectType)?.[1]??common.projectType,
  regions:regionLabels.value, models:session.models.map(modelLabel), modelCodes:session.models, capacityWording:capacityWording.value, transformerKva:common.transformerCapacityKva,
  transformerEstimated:session.common.transformerCapacityKva===null&&common.transformerCapacityKva!==null,
  businessMonth:common.businessMonth, loadOrigin:session.load?.origin??null,
  billMonths:bill.value.months.filter(row=>row.reportedTotalKwh!=null||row.origins?.totalKwh==='USER'||row.origins?.bandKwh?.includes('USER')).map(row=>row.month),
  defaultValues:defaults, pvCapacityKw:typeof pv==='string'?pv:null,
  busy:busy.value||settingsBusy.value, ready:inputReady&&!issues.length,
   capacityChoiceReady:props.intakeOnly&&inputReady&&issues.every(issue=>issue.model==='PV'&&issue.field==='capacityTier'&&issue.reason==='INVALID'),
   requiredPvTilt:(props.intakeOnly||props.assistant&&!!props.project)&&session.modelInputs.PV?.tiltDeg==null&&recommendationState.value?.owner===prepared.value&&recommendationState.value.failureCode==='PV_FORMAL_REFERENCE_TILT_REQUIRED',
  progress,
  optimizationStatus:optimization.value?.assistantProgress(),
  issues:[...(factoryIssue.value?[factoryIssue.value]:[]),...commonGaps.value,...(prepared.value?.inputIssues?.length?[couplingIssueMessage(prepared.value.inputIssues)]:[])],
  status:error.value||(reading.value?'正在加载电价、分时时段和排班…':preparingModels.value?'正在准备模型参数和容量推荐…':calculating.value?calculationStatus.value:''),
   failure:error.value,
   requiredWindMechanism:inputReady&&!issues.length?assistantWindMechanism():null,
  meterNumber:common.meteringPoint?.number??null,
  factoryLoad:factoryEvidence.value?copyFormal(factoryEvidence.value):undefined,
  resultCapacities,capacityGroups,capacitySizing:copyFormal(sizingFacts.value),preparedNonCapacityModels:preparedNonCapacityModels(),...(recommendation?{recommendation}:{}),metrics:keyMetrics.value,...(includeDetails?{details:assistantDetails.value}:{})};
}
function confirmAssistantRun(tiers:Partial<Record<ModelCode,string>>={},manual:Partial<Record<ModelCode,string>>={}){
 if(!assistantStatus().ready||busy.value||settingsBusy.value||!props.project)return false;
 const choices=Object.entries(tiers) as [ModelCode,string][];
 const groups=assistantCapacityGroups();
 if(choices.some(([model,value])=>!groups.find(group=>group.model===model)?.options.some(option=>option.value===value&&option.available)))return false;
 if(Object.keys(manual).length&&!canConfirmPvProject(session.models,groups,tiers,manual,preparedNonCapacityModels()))return false;
 if(choices.length||Object.keys(manual).length)archiveRunConfirmation.value=true;
 for(const model of ['PV','STORAGE'] as const){
  if(manual[model]!==undefined)editPhysical(model,model==='STORAGE'?'capacityKwh':'capacityKw',manual[model]);
 }
 for(const [model,value] of choices)editPhysical(model,'capacityTier',value);
 archiveRunConfirmation.value=false;assistantConfirmed.value=true;savedOpenOnly.value=false;schedule();return true;
}
// Scoped to assistant adoption. Never persist an intent flag into a project.
let measuredArchiveScope:string|undefined;
/** Finds the region of a new project in its address. Returns what is wrong, or nothing. */
async function placeAssistantProject(common:CouplingCommon,seed:ProjectAiSeed):Promise<string>{
 if(common.provinceObjectId||!props.project)return '';
 let regions=prepared.value?.regions??[];
 if(!regions.length&&props.ports.readProjectRegions){
  const projectId=props.project.id,context=props.contextKey,epoch=readEpoch,originalScope=JSON.stringify([session.common,session.models]);
  try{regions=await props.ports.readProjectRegions(common.countryCode,seed.businessMonth??common.businessMonth);}
  catch{return '项目地区读取未完成，请稍后重试。';}
  if(!alive||props.project?.id!==projectId||props.contextKey!==context||readEpoch!==epoch||JSON.stringify([session.common,session.models])!==originalScope)return '项目资料已变化，请重新核对后采用。';
 }
 const region=resolveProjectAiRegion(seed.locationText??'',regions);
 if(!region)return '未能匹配项目地区。请核对项目所在地。';
 Object.assign(common,region);
 return '';
}
/** What the settings dialog would save for a new project, taken from a conversation: nothing that the user did not say. */
async function applyAssistantProjectSettings(seed:ProjectAiSeed,meterNumber?:string):Promise<string>{
 if(!props.assistant||!props.project||busy.value||settingsBusy.value)return '项目资料正在加载，请稍后重试。';
 const common=copyFormal(session.common),problem=await placeAssistantProject(common,seed);
 if(problem)return problem;
 common.projectName=seed.name??common.projectName;
 common.businessMonth=seed.businessMonth??common.businessMonth;
 if(meterNumber)common.meteringPoint??={name:'计量点1',number:meterNumber};
 if(seed.annualKwh){common.energyInputMode='ANNUAL_ENERGY';common.annualEnergyKwh=seed.annualKwh;}
 else if(seed.monthlyKwh){common.energyInputMode='MONTHLY_ENERGY';common.monthlyReferenceEnergyKwh=seed.monthlyKwh;}
 if(seed.transformerKva){common.transformerCapacityKva=seed.transformerKva;common.gridImportLimitKw=couplingImportPower(seed.transformerKva,common.transformerSafetyRatio);}
 common.gridExportLimitKw??=withEstimatedTransformer(common).gridExportLimitKw;
 archiveRunConfirmation.value=true;assistantConfirmed.value=false;savedOpenOnly.value=false;
 await applySettings({common,models:seed.models??[...session.models]});
 return settingsError.value;
}
/** Makes an opened project ready for a new run. Nothing is calculated before the user confirms it. */
async function prepareAssistantRun():Promise<void>{
 if(!props.assistant||!props.project||busy.value||settingsBusy.value)return;
 archiveRunConfirmation.value=true;assistantConfirmed.value=false;
 // What failed or was not there the last time is read afresh, as the button on the page does: a plain
 // reading would keep what was saved without it. Such a project cannot be calculated as it is.
 const again=!!error.value||!!prepared.value?.inputIssues?.some(issue=>issue.reason!=='MISSING'&&issue.reason!=='INVALID');
 if(again||!prepared.value||savedOpenOnly.value){savedOpenOnly.value=false;await prepare(again);}
 // Without a connection, what is on this computer still has to do.
 if(again&&error.value)await prepare();
}
async function applyAssistantBillSettings(confirmation:BillZipConfirmation,newProject:boolean,applyIntakePvInputs=newProject,deferSimulation=false){
 if(!props.assistant||!props.project||busy.value||settingsBusy.value)return '项目资料正在加载，请稍后重试。';
 const {meter,settings:seed}=confirmation;
 const common=copyFormal(session.common);
 if((!newProject||common.meteringPoint?.number)&&!billZipMatchesMeter(meter,common.meteringPoint?.number))return '账单与当前计量点不一致。';
 if(!newProject){
  const preview=reviewAssistantBillArchive(meter);
  if(!preview.adoption)return preview.error;
   const changes=recordedBillArchiveConflicts(bill.value,meter,preview.adoption);
  if(changes.length&&!window.confirm(`采用后将修改以下已有实录：\n\n${changes.join('\n')}\n\n确认采用吗？`))return '已取消覆盖，原有实录已保留。';
 }
 if(newProject){const problem=await placeAssistantProject(common,seed);if(problem)return problem;}
 if(newProject){
  common.projectName=seed.name??common.projectName;
  common.businessMonth=seed.businessMonth??common.businessMonth;
 }
 common.meteringPoint??={name:'计量点'+confirmation.ordinal,number:meter.number};
 if(common.transformerCapacityKva===null&&seed.transformerKva){
  common.transformerCapacityKva=seed.transformerKva;
  common.gridImportLimitKw=couplingImportPower(seed.transformerKva,common.transformerSafetyRatio);
 }
 measuredArchiveScope=deferSimulation?props.project.id:undefined;
 archiveRunConfirmation.value=true;assistantConfirmed.value=false;
 const models=seed.models??[...session.models];
 await applySettings({common,models,pvInputs:applyIntakePvInputs?explicitArchivePvInputs(seed,models):undefined});
 return settingsError.value;
}
async function applyAssistantMeterLoad(number:string,load:HourlyImport,setup?:{
 name:string;businessMonth:string;region:NonNullable<ReturnType<typeof resolveProjectAiRegion>>;models:ModelCode[];
}){
 if(!props.assistant||!props.project||busy.value||settingsBusy.value)throw Error('计量点资料正在加载。');
 const common=copyFormal(session.common);
 if(common.meteringPoint?.number!==number&&(!setup||common.meteringPoint?.number))throw Error('负荷与当前计量点编号不一致。');
 const previous=session.load;
 const alreadyAdopted=previous&&previous.origin!=='GENERATED';
 if(alreadyAdopted){
  const values=previous.series.load_kw;
  if(previous.timestamps.length!==load.timestamps.length||previous.timestamps.some((time,i)=>
    time!==load.timestamps[i]||values?.[i]!==load.series.load_kw?.[i]))throw Error('该计量点已有其他实测负荷，请先核对。');
  if(!error.value&&(keyMetrics.value||assistantStatus().ready))return;
 }
 archiveRunConfirmation.value=true;assistantConfirmed.value=false;
 if(setup&&!alreadyAdopted){
  Object.assign(common,setup.region,{projectName:setup.name,businessMonth:setup.businessMonth,gridExportLimitKw:'0'});
  common.meteringPoint??={name:'计量点'+(props.meterOrdinal??1),number};
  await applySettings({common,models:setup.models});
  if(settingsError.value)throw Error(settingsError.value);
 }
 if(!alreadyAdopted){
  if(!session.adoptLoad(load,true))throw Error('负荷未能采用。');
  delete dataRecognition.value.load;
 }
 savedOpenOnly.value=false;
 if(alreadyAdopted)catalog?.invalidate();
 await prepare();
}
async function applyAssistantFactoryLoad(material:FactoryLoadMaterial,aggregateBill:EnergyBillInput,seed?:ProjectAiSeed){
 if(!props.project||busy.value||settingsBusy.value||session.common.meteringPoint)throw Error('请等待全厂计算资料加载。');
 if(factoryEvidence.value&&JSON.stringify(factoryEvidence.value.sources)!==JSON.stringify(material.sources))throw Error('全厂已有另一份实测负荷，请先核对差异。');
 const context=props.contextKey,id=props.project.id,ticket=readEpoch;
 const {load,...evidence}=copyFormal(material),loadSha256=await factoryLoadDigest(material.load);
 if(!alive||ticket!==readEpoch||context!==props.contextKey||id!==props.project?.id)throw Error('项目已变化，请重新核对全厂负荷。');
 factoryEvidence.value={...evidence,schemaVersion:1,loadSha256,connectedMeterNumbers:factoryEvidence.value?.connectedMeterNumbers??null};
 if(!session.adoptLoad(load,true))throw Error('全厂负荷未能采用。');
 for(const [key,value] of Object.entries(explicitArchivePvInputs(seed,session.models)))session.editModel('PV',key,value);
 bill.value=copyFormal(aggregateBill);delete dataRecognition.value.load;
 archiveRunConfirmation.value=true;assistantConfirmed.value=false;savedOpenOnly.value=false;clearCalculation();
 emit('projectChange',exportProject());
 if(factoryIssue.value){error.value=factoryIssue.value;return;}
 await prepare();
}
async function confirmFactoryConnection(numbers:readonly string[]){
 const current=factoryEvidence.value;if(!current||busy.value||settingsBusy.value||!numbers.length||new Set(numbers).size!==numbers.length||numbers.some(n=>!current.coveredMeterNumbers.includes(n)))return false;
 factoryEvidence.value={...copyFormal(current),connectedMeterNumbers:[...numbers]};
 archiveRunConfirmation.value=true;assistantConfirmed.value=false;savedOpenOnly.value=false;clearCalculation();
 emit('projectChange',exportProject());
 if(factoryIssue.value){error.value=factoryIssue.value;return true;}
 await prepare();return true;
}
function reviewAssistantBillArchive(archive:BillZipMeter){
 const current=billPreview.value?.bill??bill.value;
 if(!current.touPlan)return {error:'当前地区未读到适用分时时段，请核对项目地区或更新数据。'};
 const adoption=adoptBillZipRows(current,archive);
 if(!adoption||adoption.rows.length!==archive.months.length)return {error:'当前项目的账单窗口未覆盖所选账期，请核对业务起点。'};
 return {adoption,error:''};
}
function applyAssistantBillArchive(archive:BillZipMeter,protectRecorded=false,measuredLoad?:HourlyImport){
 if(!props.assistant||!props.project||busy.value||settingsBusy.value)return {error:'项目资料正在加载，请稍后重试。'};
 if(!billZipMatchesMeter(archive,session.common.meteringPoint?.number))return {error:'账单与当前计量点不一致。'};
 const {adoption,error}=reviewAssistantBillArchive(archive);
 if(!adoption)return {error};
 if(protectRecorded){
   const conflicts=recordedBillArchiveConflicts(bill.value,archive,adoption);
  if(conflicts.length)return {error:`补录账单与已有实录不同，请先核对：${conflicts.join('；')}`};
 }
 if(measuredLoad){
  const old=session.load;
  if(measuredLoad.origin==='GENERATED'||measuredLoad.requiresConfirmation||measuredLoad.series.load_kw?.length!==8760||
     measuredLoad.series.load_kw.some(value=>value===null)||measuredLoad.timestamps.length!==8760)return {error:'全年实测负荷还未核对完整。'};
  if(old&&old.origin!=='GENERATED'&&(old.timestamps.some((time,index)=>time!==measuredLoad.timestamps[index])||
      old.series.load_kw?.some((value,index)=>value!==measuredLoad.series.load_kw![index])))return {error:'计量点已有不同的实测负荷，请核对后再采用。'};
  if(!session.adoptLoad(measuredLoad,false))return {error:'实测负荷未能采用。'};
 }
 archiveRunConfirmation.value=true;assistantConfirmed.value=false;
 applyBill(adoption.bill,adoption.defaultBillingMethod?{
  basicChargeMethod:adoption.defaultBillingMethod,contractDemandKw:session.common.contractDemandKw??null,
  billingCapacityKva:adoption.billingCapacityKva,
 }:undefined);
 return {error:'',months:adoption.rows.length,touReview:adoption.rows.filter(row=>row.requiresTouReview).map(row=>row.month)};
}
function assistantParameterTargets():ProjectParameterTarget[]{
 const targets:ProjectParameterTarget[]=[];
 function add(field:CouplingParameterField, value:unknown, apply:ProjectParameterTarget['apply'], names:string[]=[],
  model?:ModelCode, group='common', read=(text:string):unknown=>parameterInput(field,text),formatter?:((value:unknown)=>string)){
  const format=formatter??((value:unknown)=>parameterDisplay(field,value));
  const prefix=model?modelLabel(model):'';
  targets.push({key:[group,model,field.key].filter(Boolean).join('.'),label:prefix&&!field.label.startsWith(prefix)?prefix+' · '+field.label:field.label,
    model,names:[field.label,field.key,...(model?modelParameterAliases(model,field.key):[]),...names],display:format(value),field,format,read,apply,...(model==='PV'&&field.key==='tiltDeg'&&resourceDisplay.value.installationReference?{recommendations:[{value:resourceDisplay.value.installationReference.tiltDeg,label:'采用当地最佳倾角 '+resourceDisplay.value.installationReference.tiltDeg+'°（'+resourceDisplay.value.installationReference.sourceLabel+'）'}]}:{})});
 }
 for(const [key,label,unit,kind,names] of [
  ['discountRate','折现率','%','ratio',['贴现率']],['operatingYears','运营年限','年','integer',['测算年限','运行年限']],
 ] as const){
  add({key,label,unit,kind},session.evaluation[key],value=>editEvaluation(key,value as string|number|null),[...names],
   undefined,'evaluation',text=>editorEvaluationInput(key,parameterText(text,unit,kind)));
 }
 const commonFields=[
  {key:'projectName',label:'项目名称',unit:'',kind:'text'},
  {key:'businessMonth',label:'业务起点月份',unit:'',kind:'text'},
  {key:'transformerCapacityKva',label:capacityWording.value.total,unit:capacityWording.value.unit,kind:'amount',min:'0.0001'},
  {key:'transformerSafetyRatio',label:capacityWording.value.ratio,unit:'%',kind:'ratio',min:'0.0001'},
  {key:'gridExportLimitKw',label:'允许上网功率',unit:'kW',kind:'amount',min:'0'},
  {key:'chargingIncludedInBaseLoad',label:'充电需求是否已含在用电量中',unit:'',kind:'bool'},
  {key:'projectType',label:'项目分类',unit:'',kind:'enum',options:presetProjectTypes.map(([value,label])=>({value,label}))},
  ...(!billEnergyLocked(bill.value)?[{key:'annualEnergyKwh',label:'年用电量',unit:'kWh',kind:'amount'} as const,{key:'monthlyReferenceEnergyKwh',label:'典型月用电量',unit:'kWh',kind:'amount'} as const]:[]),
 ] as const satisfies readonly (CouplingParameterField & {key:keyof CouplingCommon})[];
 for(const field of commonFields){
  add(field, session.common[field.key], async value=>{
   const common=field.key==='projectType'?changeProjectType(copyFormal(session.common),value as CouplingCommon['projectType']):{...copyFormal(session.common),[field.key]:value};
   if(field.key==='annualEnergyKwh')common.energyInputMode='ANNUAL_ENERGY';
    if(field.key==='monthlyReferenceEnergyKwh')common.energyInputMode='MONTHLY_ENERGY';
   if(field.key==='transformerCapacityKva'||field.key==='transformerSafetyRatio')common.gridImportLimitKw=null;
   await applySettings({common,models:[...session.models]});
   if(settingsError.value)throw Error(settingsError.value);
  },field.key==='transformerCapacityKva'?['变压器容量']:field.key==='projectName'?['项目名']:[],undefined,'settings',text=>{
   if(field.key==='businessMonth'){
    const month=/^(\d{4})[-年](\d{1,2})月?$/u.exec(text);
    if(!month||Number(month[2])<1||Number(month[2])>12)throw Error();
    return month[1]+'-'+month[2]!.padStart(2,'0');
   }
   const value=parameterInput(field,text);
   if(field.key==='projectName'&&(typeof value!=='string'||value.length>120))throw Error();
   if((field.key==='transformerCapacityKva'||field.key==='annualEnergyKwh'||field.key==='monthlyReferenceEnergyKwh')&&
      (typeof value!=='string'||!/^\d+(?:\.\d{1,4})?$/u.test(value)))throw Error();
   return value;
  });
 }
 const regions=prepared.value?.regions??[];
 add({key:'projectLocation',label:'项目所在地',unit:'',kind:'text'},projectAddress.value||regionLabels.value.join(' / '),async value=>{
  const address=String(value),location=resolveProjectAiRegion(address,regions);
  if(!location)throw Error('无法匹配项目地区，请给出准确的省市。');
  await applySettings({common:{...copyFormal(session.common),...location},models:[...session.models],projectAddress:address});
  if(settingsError.value)throw Error(settingsError.value);
 },['项目地址','项目地区','所在地'],undefined,'settings',text=>{
  if(!resolveProjectAiRegion(text,regions))throw Error();
  return text;
 });
 add({key:'projectAddress',label:'详细地址',unit:'',kind:'text'},projectAddress.value,async value=>{
  await applySettings({common:copyFormal(session.common),models:[...session.models],projectAddress:String(value)});
  if(settingsError.value)throw Error(settingsError.value);
 },['项目详细地址'],undefined,'settings');
 add({key:'enabled',label:'计入公共费用',unit:'',kind:'bool'},commonFinance.value.enabled,
  value=>editCommonFinance({...commonFinance.value,enabled:value===true}));
 for(const field of commonFinancialFields){
  add(field,commonFinance.value.values[field.key],value=>{
   const next=copyFormal(commonFinance.value);
   next.values=editCommonFinanceInput(next.values,field.key,value) as typeof next.values;editCommonFinance(next);
  },[],undefined,'commonFinance');
 }
 for(const model of session.models){
  const physical=displayPhysicalFields.value[model]??[], input=session.modelInputs[model]??{};
  if(model==='PV'||model==='WIND'){
   const site=siteDetails.value[model]??{};
   add({key:'siteType',label:'场地类型',unit:'',kind:'enum',options:siteChoices(session.common.projectType)},site.type,
    value=>editSite(model,{...site,type:value as WindSite['type']} as WindSite),[],model,'site');
   if(site.type==='CUSTOM')add({key:'customText',label:'自定义场地',unit:'',kind:'text'},site.customText,
    value=>editSite(model,{...site,customText:String(value)} as WindSite),['场地说明'],model,'site');
   if(model==='WIND')add({key:'availableAreaM2',label:'场地可用面积',unit:'m²',kind:'amount',min:'0'},siteDetails.value.WIND?.availableAreaM2,
    value=>editSite(model,{...site,availableAreaM2:String(value)} as WindSite),['风电场地可用面积'],model,'site');
  }
  for(const field of physical){
   const capacity=field.key==='capacityKw'||field.key==='capacityKwh';
   const descriptor=model==='PV'&&field.key==='capacityTier'&&drawingCapacity.value?{...field,options:[{value:'drawing',label:'图纸设计容量 · '+drawingCapacity.value+' kWp'},...field.options??[]]}:field;
   add(capacity?{...descriptor,min:'0.0001'}:descriptor,displayModelInputs.value[model]?.[field.key],async value=>{
    if(model==='PV'&&field.key==='capacityTier'&&value==='drawing'){await editPhysical('PV','drawingCapacity',drawingCapacity.value);return;}
    if(capacity&&input.capacityTier!=null)session.editModel(model,'capacityTier',null);
    await editPhysical(model,field.key,value);
   },
    capacity?['容量','采用容量','装机容量']:field.key==='capacityTier'?['推荐档位','容量档位']:[],model,'physical');
  }
  if(['PV','WIND','STORAGE'].includes(model)){
   const facts=sizingFacts.value[model]??{},currentQuantity=modelQuantity(model,input,facts),capacityKey=model==='STORAGE'?'capacityKwh':'capacityKw';
   if(currentQuantity){
    const descriptor:CouplingParameterField={key:'unitCount',label:model==='PV'?'组件数量':model==='WIND'?'风机台数':'储能台数',unit:model==='PV'?'块':'台',kind:'amount',min:'0.0001'};
    const format=(value:unknown)=>{
     const next=modelQuantity(model,{...input,[capacityKey]:value},facts);
     return next?next.display+' '+descriptor.unit:'未设置';
    };
    add(descriptor,input[capacityKey],async value=>{
     if(input.capacityTier!=null)session.editModel(model,'capacityTier',null);
     await editPhysical(model,capacityKey,value);
    },[],model,'physical',text=>{
     const whole=model==='STORAGE'?wholeStorageCapacity(text,facts):null;
     if(whole!==null)return whole;
     const next=quantityCapacity(model,parameterText(text,descriptor.unit,'amount'),facts);if(!next)throw Error();return next.value;
    },format);
   }
  }
  if(model==='STORAGE')add({key:'firstReplacementYear',label:'首换芯年',unit:'年',kind:'integer',min:'2',max:String(session.evaluation.operatingYears??100)},input.firstReplacementYear,
   async value=>{await editPhysical(model,'firstReplacementYear',value);},['首次换芯年份','换芯年'],model,'physical',text=>text==='自动'?null:parameterInput({key:'firstReplacementYear',label:'首换芯年',unit:'年',kind:'integer',min:'2',max:String(session.evaluation.operatingYears??100)},text));
  if(model==='CHARGING')add({key:'electricityPriceMode',label:'对客电价来源',unit:'',kind:'enum',options:[{value:'FIXED',label:'固定电价'},{value:'BILL',label:'采用电费单电价'}]},references.CHARGING?.electricityPriceMode,
   value=>editReference(model,'electricityPriceMode',value),['对客价来源'],model,'reference');
  const investment=investments.value[model];
  if(investment?.split===true)add({key:'materialUnitCnyPerUnit',label:model==='PV'?'组件及逆变器单价':model==='STORAGE'?'储能单价':model==='WIND'?'风机单价':'充电设备单价',unit:model==='PV'?'元/Wp':model==='STORAGE'?'元/Wh':'元/W',kind:'amount',min:'0'},investment.materialUnitCnyPerUnit,
   value=>editReference(model,'materialUnitCnyPerUnit',value),['主材单价'],model,'reference');
  for(const field of prepared.value?.referenceFields?.[model]??[]){
   add(field,references[model]?.[field.key],value=>editReference(model,field.key,value),field.key==='renewableStoragePriceCnyPerKwh'?['储能充'+(model==='PV'?'光伏':'风电')+'电单价']:field.key==='eligibleRatio'?['机制结算比例']:field.key==='executionYears'?['机制执行年限']:[],model,'reference');
  }
  const profile=session.economicProfiles[model]??{};
  const editorContext={model,projectType:session.common.projectType,profile,electricityFromBill:references.CHARGING?.electricityPriceMode==='BILL'};
  for(const field of editorEconomicFields(editorContext).filter(f=>editorEconomicWritable(editorContext,f))){
   const path=field.group+'.'+field.key,kind=field.kind.startsWith('integer')?'integer':field.kind==='price'?'signed':field.kind;
   const unit=editorEconomicUnit(model,field),label=editorEconomicLabel(model,field);
   const descriptor={key:path,label,unit,kind,options:field.options?.filter(value=>field.key!=='storageCooperationMode'||value!=='AUTO').map(value=>({value,label:economicEditorEnumLabels[value]??value}))} as CouplingParameterField;
   const format=(value:unknown)=>parameterDisplay(descriptor,editorEconomicValue(model,field,value as EconomicProfile));
   add(descriptor,profile,next=>editEconomic(model,next as EconomicProfile),[...(field.label===label?[]:[field.label]),...(['settlementMode','storageCooperationMode'].includes(field.key)?['合作模式','合作方式']:[])],model,'economic',text=>{
    const raw=descriptor.kind==='enum'?descriptor.options?.find(option=>option.label===text||option.value===text)?.value:parameterText(text,unit,descriptor.kind);
    if(raw===undefined)throw Error();
    return editModelEconomicInput(model,session.common.projectType,profile,field,raw);
   },format);
  }
  const years=session.evaluation.operatingYears,annualFields=annualSettlementFields(model,profile,editorContext.electricityFromBill);
  if(years&&annualFields.length){
   const current=copyFormal(profile),billMode=editorContext.electricityFromBill;
   type AnnualReview=ReturnType<typeof reviewAnnualSettlementInput>;
   targets.push({key:'annual.'+model,label:modelLabel(model)+'逐年调整',model,names:['逐年调整','年度结算条款'],
    field:{key:'annualAdjustments',label:'逐年调整',unit:'',kind:'text'},display:annualSettlementSummary(current,model,years,billMode),
    annual:{model,profile:current,years,fields:annualFields,electricityFromBill:billMode},
    read:text=>{const request=JSON.parse(text) as AnnualSettlementInput;if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).some(key=>!['key','fromYear','toYear','input'].includes(key))||typeof request.input!=='string')throw Error();return reviewAnnualSettlementInput(current,model,years,request,billMode);},
    format:value=>(value as AnnualReview).afterSummary,describeChange:value=>({affectedYears:(value as AnnualReview).changedYears}),apply:value=>editEconomic(model,(value as AnnualReview).profile)});
  }
 }
 return targets;
}
function assistantParameterEdit(message:string){
 const targets=assistantParameterTargets();return readAnnualProjectParameterEdit(message,targets)??readProjectParameterEdit(message,targets)??readProjectParameterInquiry(message,targets);
}
function prepareAssistantParameterValue(key:string,inputText:string){return prepareProjectParameterValue(assistantParameterTargets(),key,inputText);}
function assistantWindMechanism(){
 return windMechanismQuestion({models:session.models,enabled:economicGet(session.economicProfiles.WIND??{},'income.mechanismEnabled'),
  references:references.WIND,fields:prepared.value?.referenceFields?.WIND??[]});
}
async function applyAssistantWindMechanism(expected:WindMechanismQuestion,values:Record<string,string>){
 if(!props.assistant||!props.project||busy.value||settingsBusy.value)return false;
 const current=assistantWindMechanism();
 if(!current||JSON.stringify(current)!==JSON.stringify(expected))return false;
 let answer;
 try{answer=readWindMechanismAnswer(current,values);}catch{return false;}
 // Validate the pair before either edit; suppress intermediate calculations.
 archiveRunConfirmation.value=true;assistantConfirmed.value=true;
 try{
  editReference('WIND','eligibleRatio',answer.eligibleRatio);
  editReference('WIND','executionYears',answer.executionYears);
 }finally{archiveRunConfirmation.value=false;}
 schedule('FINANCE');return true;
}
async function applyAssistantParameterEdit(message:string, expected:ProjectParameterChange){
  const targets=assistantParameterTargets(), review=expected.inputText===undefined?readProjectParameterEdit(message,targets):prepareProjectParameterValue(targets,expected.key,expected.inputText);
 if(!review||!('change' in review)||JSON.stringify(review.change)!==JSON.stringify(expected))return false;
 const target=targets.find(item=>item.key===expected.key);
 if(!target||expected.before===expected.after)return false;
 archiveRunConfirmation.value=false;assistantConfirmed.value=true;
 await target.apply(expected.value);
 return true;
}
const storageSetup = ref<'SETTINGS'|'DEVICE'|'READY'|'FAILED'>('SETTINGS');
let storageStarting = false;

/** The one day shift of the published schedules; nothing is chosen where several fit. */
async function dayShiftPolicy(common:CouplingCommon):Promise<CurrentLoadPolicy>{
 const schedules=await props.ports.loadSchedules?.(common.countryCode,Number(common.businessMonth.slice(0,4)));
 const matches=schedules?schedules.items.filter(row=>row.current.defaultParameters?.configurationInfo?.shiftCategory==='正常白班'||/^(?:正常)?白班(?:生产)?$/u.test(row.name)):[];
 const selected=matches.find(item=>item.key===schedules!.defaultKey)??(matches.length===1?matches[0]:undefined);
 if(!selected)throw Error('未能唯一匹配白班排班。请在项目设置选择已核实的生产排班。');
 return selected.current;
}
/** Takes the storage unit that the user described, as long as exactly one product is that unit. Whether anything changed. */
function adoptStorageDevice(device:StorageDevice):boolean{
 const values=session.modelInputs.STORAGE??{},source=prepared.value?props.ports.exportSources?.(prepared.value):null;
 const matches=(source?couplingProductChoices(source,'STORAGE',values,'STORAGE'):[]).filter(product=>{
  const p=product.draft.parameters;
  return p.kind==='STORAGE'&&normaliseProductNumber(p.ratedEnergyKwh)===device.capacityKwh
   &&normaliseProductNumber(p.ratedChargePowerKw??p.pcsRatedPowerKw)===device.powerKw
   &&normaliseProductNumber(p.ratedDischargePowerKw??p.pcsRatedPowerKw)===device.powerKw;
 });
 if(matches.length!==1)throw Error('没有找到完全对应的储能设备，请手动选择。项目内容已保留。');
 const productId=couplingProductKey(matches[0]!),capacity=Exact.of(device.capacityKwh).mul(String(device.quantity)).text();
 if(values.productId===productId&&values.capacityKwh===capacity)return false;
 session.editModel('STORAGE','productId',productId);
 session.editModel('STORAGE','capacityKwh',capacity);
 return true;
}
/** What a storage evaluation is told beyond the usual inputs: the working shift, or the unit. Calculates nothing. */
async function applyAssistantStorageInputs(input:{shift?:'DAY';device?:StorageDevice}):Promise<string>{
 if(!props.assistant||!props.project||busy.value||settingsBusy.value)return '项目资料正在加载，请稍后重试。';
 const context=props.contextKey;
 try{
  archiveRunConfirmation.value=true;assistantConfirmed.value=false;
  if(input.shift){
   const common=copyFormal(session.common),loadPolicy=await dayShiftPolicy(common);
   if(!alive||context!==props.contextKey)return '项目已变化，请重新核对。';
   await applySettings({common,models:[...session.models],loadPolicy});
   if(settingsError.value)return settingsError.value;
  }
  if(input.device&&adoptStorageDevice(input.device))await prepare();
  return '';
 }catch(cause){return cause instanceof Error?cause.message:'储能资料没有写入，项目内容已保留。';}
}
async function prepareAssistantStorage() {
 const seed = props.assistantIntake, request = seed?.assessment;
 if (!request?.location || !seed || !props.assistant || !props.project || props.project.archivePending
   || !projectLoaded || savedOpenOnly.value || historicalResult.value || storageStarting || storageSetup.value === 'READY' || storageSetup.value === 'FAILED'
   || reading.value || preparingModels.value || settingsBusy.value || props.projectBusy || !prepared.value) return;
 const owner = props.project.id;
 const current = () => alive && owner === props.project?.id && seed === props.assistantIntake;
 storageStarting = true;
 try {
  if (storageSetup.value === 'SETTINGS') {
   if (!session.models.length) {
    if (rulePending) await rulePending;
    if (!current()) return;
    const rule = startingCapacityRule();
    const common = storageAssessmentSettings(rule ? adoptCapacityRule(copyFormal(session.common), rule) : session.common, seed, request.location);
    const loadPolicy = request.shift && await dayShiftPolicy(common).catch(cause => { if (current()) settings.value = 'PROJECT'; throw cause; });
    if (!current()) return;
    await applySettings({common, models:['STORAGE'], ...(loadPolicy ? {loadPolicy} : {})});
    if (!current()) return;
    if (settingsError.value) throw Error(settingsError.value);
   }
   storageSetup.value = 'DEVICE';
   return;
  }
  if (request.device && storageSetup.value === 'DEVICE') {
   if (adoptStorageDevice(request.device)) {
    await prepare();
    if (!current() || error.value) return;
   }
  }
  storageSetup.value = 'READY';
  assistantConfirmed.value = true;
  schedule();
 } catch (cause) {
  if (current()) {
   storageSetup.value = 'FAILED';
   error.value = cause instanceof Error ? cause.message : '储能初测未完成，项目草稿已保留。';
  }
 } finally {
  storageStarting = false;
  if (current() && storageSetup.value === 'DEVICE' && !reading.value && !preparingModels.value && !error.value) {
   void nextTick(prepareAssistantStorage);
  }
 }
}

function openEnergyBill(archive?:BillZipMeter){
 workbookDraft.value=null;workbookOriginals=[];
 if(archive){
  if(!billZipMatchesMeter(archive,session.common.meteringPoint?.number))return '账单计量点与当前项目计量点不一致，请切换到已核对的计量点。';
  const current=billPreview.value?.bill??bill.value;
  if(!current.touPlan)return '请先等待当前地区的分时时段加载，再核对 ZIP 账单。';
  if(!archive.months.some(month=>current.months.some(row=>row.month===month.month)))return '选中的账单月份与当前业务起点对应的账单窗口不重合。';
 }
 billZipDraft.value=archive??null;
 billOpen.value=true;
}
function openEnergyWorkbook(candidate:ExcelContentCandidate,files:File[]){
 if(billOpen.value||workbookSaving)return '请先完成或取消当前电费单录入。';
 try{stageExcelStatistics(billEditorValue.value,candidate,session.common.meteringPoint?.number);}catch(e){return e instanceof Error?e.message:'请核对资料。';}
 const state=snapshot(),editor=billEditorValue.value,context=props.contextKey,projectId=props.project?.id;
 workbookOwner=()=>alive&&props.contextKey===context&&props.project?.id===projectId&&snapshot()===state&&billEditorValue.value===editor;
 billZipDraft.value=null;workbookDraft.value=copyFormal(candidate);workbookOriginals=files.slice();billOpen.value=true;
}
function reviewAssistantWorkbook(candidate:ExcelContentCandidate):WorkbookAdoptionReview{
 if(!props.assistant||!props.project||busy.value||settingsBusy.value||billOpen.value||assistantWorkbookSaving)throw Error('请稍候，项目资料正在准备。');
 const staged=stageExcelStatistics(billEditorValue.value,candidate,session.common.meteringPoint?.number);
 if(!staged.edits.length)throw Error('这份资料没有可补充的电量或电价。');
 const energyMonths=new Set(candidate.rows.filter(r=>r.totalKwh!==null||r.bandKwh.some(v=>v!==null)).map(r=>r.month));
 const next=normaliseWorkbookBill(staged.bill,energyMonths);
 const state=snapshot(),editor=billEditorValue.value,context=props.contextKey,projectId=props.project.id;
 const owner=()=>alive&&context===props.contextKey&&projectId===props.project?.id&&snapshot()===state&&billEditorValue.value===editor&&!billOpen.value;
 const token=crypto.randomUUID();
 if(assistantWorkbooks.size>=20)assistantWorkbooks.clear();
 assistantWorkbooks.set(token,{owner,candidate:copyFormal(candidate),bill:next,edits:staged.edits});
 return {token,edits:staged.edits,status:staged.edits.every(e=>e.status==='SAME')?'UNCHANGED':'REVIEW',message:''};
}
async function applyAssistantWorkbook(token:string,confirmed:boolean){
 const pending=assistantWorkbooks.get(token);
 if(assistantWorkbookSaving||!pending||!pending.owner())throw Error('项目资料已变化，请重新读取后再补充。');
 if(pending.edits.some(e=>e.status==='CONFLICT')&&!confirmed)throw Error('请先确认需要更新的数据。');
 assistantWorkbookSaving=true;
 let recognition:Awaited<ReturnType<typeof openRecognitionSession>>|undefined;
 try{
  if(pending.edits.every(e=>e.status==='SAME')){assistantWorkbooks.delete(token);return {changed:false,touReview:[] as string[],current:pending.owner};}
  recognition=await openRecognitionSession(props.ports.recognition,session.common.countryCode,session.common.projectType,'BILL');
  if(!pending.owner())throw Error('项目资料已变化，请重新读取后再补充。');
  const source=pending.candidate.source;
  const receipt=await recognition.receipt(pending.bill,{kind:'FILE',fileName:source.fileName,fileSha256:source.fileSha256??null,sheetName:source.sheet,settings:null});
  if(!pending.owner())throw Error('项目资料已变化，请重新读取后再补充。');
  // Normal bill adoption and working-draft persistence; never starts a calculation.
  const context=props.contextKey,projectId=props.project?.id;
  archiveRunConfirmation.value=true;assistantConfirmed.value=false;
  const preparationEpoch=await applyBill(pending.bill,undefined,receipt);
  if(!alive||context!==props.contextKey||projectId!==props.project?.id||preparationEpoch===undefined||preparationEpoch!==readEpoch)throw Error('项目资料已变化，请重新读取后再补充。');
  assistantWorkbooks.delete(token);
  const touReview=pending.candidate.rows.filter(row=>{const hours=billTouDailyHours(pending.bill.touPlan??undefined,row.month);return row.bandKwh.some((v,i)=>v!==null&&Exact.of(v).compare('0')>0&&hours[i]==='0');}).map(r=>r.month);
  const adopted=snapshot(),adoptedValue=JSON.stringify(adopted);
  return {changed:true,touReview,current:()=>alive&&context===props.contextKey&&projectId===props.project?.id&&(snapshot()===adopted||JSON.stringify(snapshot())===adoptedValue)};
 }finally{recognition?.cancel();assistantWorkbookSaving=false;}
}
const assumptionsPage=ref<InstanceType<typeof CouplingAssumptions>|null>(null);
async function focusChangedParameter(key:string){page.value='ASSUMPTIONS';await nextTick();return assumptionsPage.value?.focusParameter(key)??false;}
defineExpose({focusChangedParameter,completeMeterTilt,completeIntakeInputs,updateIntakeArea,prepareIntakeProject,openInputExport:()=>{inputExportOpen.value=true;},retryIntake:()=>prepare(true),exportProject,cancelProjectWork,restoreSavedResult,restoreSavedMetrics,restoreSavedFinance,restoreSavedPhysical,assistantStatus,readAssistantBillDetails,confirmAssistantRun,assistantParameterEdit,prepareAssistantParameterValue,applyAssistantParameterEdit,applyAssistantWindMechanism,prepareAssistantRecommendations,prepareAssistantRun,applyAssistantProjectSettings,applyAssistantStorageInputs,applyAssistantBillSettings,applyAssistantBillArchive,applyAssistantMeterLoad,applyAssistantFactoryLoad,confirmFactoryConnection,
 reviewAssistantWorkbook,applyAssistantWorkbook,openProjectSettings:()=>{settings.value='PROJECT';},openEnergyBill,openEnergyWorkbook});
const environmentWarmAttempted=new WeakSet<object>();
async function warmStoredEnvironment(){
 const p=prepared.value,c=catalog?.value,w=workflow,project=props.project;
 const oneShot=session.models.length===1&&['CHARGING','DIESEL'].includes(session.models[0]!);
 if(!alive||page.value!=='ASSUMPTIONS'||!project?.prepareEnvironment||!w||(!oneShot&&!props.ports.resident)||reading.value||preparingModels.value||calculating.value||props.projectBusy||props.resultsLoading||project.archivePending||!p?.readyToRun||c?.profileStatus!=='PUBLISHED'||!session.models.length||session.models.some(m=>!['STORAGE','PV','WIND','CHARGING','DIESEL'].includes(m))||commonGaps.value.length||modelGaps.value.length||financeGaps.value.length||environmentWarmAttempted.has(p))return;
 environmentWarmAttempted.add(p);const ticket=calculationEpoch,context=props.contextKey;
 const current=()=>alive&&ticket===calculationEpoch&&context===props.contextKey&&page.value==='ASSUMPTIONS'&&w===workflow&&p===prepared.value;
 try{
  if(!await project.prepareEnvironment()||!current())return;
  let input=snapshot();let refs=p;
  if(props.ports.prepareBusinessReferences){refs=await props.ports.prepareBusinessReferences(input,p);if(!current())return;
   if(refs!==p)input={...input,references:{...input.references,...Object.fromEntries(input.models.map(model=>[model,{...refs.references[model]}]))}};
  }
  const built=await props.ports.assemble(input,refs,c);if(!current())return;
  // One-shot charging/diesel preload adopted assembly and the native input plan only.
  // Its exact one-shot solver remains outside the resident contract.
  if(input.models.length>1||!['CHARGING','DIESEL'].includes(input.models[0]!))await w.warm(built.request);
 }catch{/* Background preparation never changes saved inputs or substitutes a result. */}
}
let presentationTiming:ReturnType<typeof createResultPresentationTiming>|null=null;
function markPresented(ticket:number,kind:'metrics'|'complete'){
 const timing=presentationTiming;if(!timing)return;
 void nextTick().then(()=>requestAnimationFrame(()=>{if(alive&&ticket===calculationEpoch&&timing===presentationTiming)timing[kind]();})).catch(()=>{});
}
function clearCalculation(){presentationTiming?.cancel();presentationTiming=null;savedPageFinance.value=null;keyMetrics.value=null;calculationEpoch++;if(timer)clearTimeout(timer);timer=undefined;run.value=null;metricProgress.value=null;physicalView.value=null;calculating.value=false;workflow?.invalidate();}
/** Waits for the end of typing. Time already spent on a recommendation counts. */
const EDIT_SETTLE_MS=250;let preparationStartedAt=0;
function schedule(kind:'PHYSICAL'|'FINANCE'='PHYSICAL',settled=false){
 if(!savedOpenOnly.value)followPvArea();
 if(props.intakeOnly||savedOpenOnly.value||archiveRunConfirmation.value||(props.assistantIntake&&!assistantConfirmed.value))return;
 presentationTiming?.cancel();presentationTiming=null;
 if(kind==='PHYSICAL')keyMetrics.value=null;else if(keyMetrics.value){const summary=keyMetrics.value;keyMetrics.value=markRaw({...summary,financialIdentity:null,values:{...summary.values,...Object.fromEntries(['totalInvestmentCny','projectIrr','equityIrr','projectNpv','projectDynamicPayback'].map(k=>[k,{value:null,status:'MISSING'}]))}});}
 savedPageFinance.value=null;calculationEpoch++;if(timer)clearTimeout(timer);run.value=null;metricProgress.value=null;calculating.value=false;workflow?.cancelForEdit(kind,settled);workflow?.prioritizeDetails(page.value==='ANALYSIS'||page.value==='FINANCE');
 if(!alive||reading.value||preparingModels.value||!prepared.value?.readyToRun||catalog?.value?.profileStatus!=='PUBLISHED'||!session.models.length||!effectiveLoad.value||session.evaluation.operatingYears===null||session.evaluation.discountRate===null){workflow?.cancelPendingPhysical();return;}
 if(!workflow){error.value='请先登录并保持联网，再更新测算；当前参数已保留。';return;}
 runProgress.value={phase:'PREPARE_RUN'};assemblyProgress.value=[];
 presentationTiming=createResultPresentationTiming();calculating.value=true;timer=setTimeout(()=>{timer=undefined;void calculate();},settled?Math.max(0,EDIT_SETTLE_MS-(performance.now()-preparationStartedAt)):EDIT_SETTLE_MS);
}
// Retry only read/assembly work while this exact edit still owns the screen.
// Never replay beforeRun, the solver, archive writes or a newer source revision.
function interruptedPreparation(e:unknown){
 const code=e instanceof Error?e.message:String(e)
 return /^(?:COUPLING_SOURCE_CHANGED|FORMAL_CANCELLED|REQUEST_CANCELLED|STALE_OPERATION|PROJECT_RUN_STALE|WEATHER_READ_CANCELLED)$/.test(code)
}
async function calculate(recovered=false){
 const ticket=++calculationEpoch,w=workflow,c=catalog?.value;let p=prepared.value;
 if(!w||!p||!c||!p.readyToRun){calculating.value=false;return;}
 const current=()=>alive&&ticket===calculationEpoch;
 const begin=trackProjectPhases(assemblyProgress,current);
 let assembling=true;
 calculating.value=true;error.value='';calculationStatus.value='正在准备本次测算…';
 try{
  if(commonGaps.value.length){w.cancelPendingPhysical();error.value=commonGaps.value.join('；')+'。';return;}
  if(p.inputIssues?.length)throw new CouplingInputError(p.inputIssues);
  let input=snapshot();
  if(props.ports.prepareBusinessReferences){
   const next=await props.ports.prepareBusinessReferences(input,p);if(!alive||ticket!==calculationEpoch)return;
   if(next!==p){for(const model of session.models)references[model]={...next.references[model]};prepared.value=markRaw(next);p=next;input=snapshot();}
  }
  const built=await props.ports.assemble(input,p,c,begin);if(!current())return;
  if (props.assistantIntake?.assessment && session.common.transformerCapacityKva === null) {
   const inputLimit = built.request.gridImportLimitKw;
   const overload = built.request.baseLoadKwh.some((load, index) => {
    const month = built.request.timestamps[index]?.slice(0, 7);
    const limit = month ? built.request.monthlyGridImportLimitKw?.[month] ?? inputLimit : inputLimit;
    return load !== null && Exact.of(load).compare(limit) > 0;
   });
   if (overload) {
    error.value = `模拟负荷超过了预估的最大用电功率，请核对${capacityWording.value.size}和负荷后重新测算。`;
    return;
   }
  }
  const n=input.evaluation.operatingYears,rate=input.evaluation.discountRate;if(n===null||rate===null)return;
  assembling=false;
  const projectState=props.project?exportProject():null;
  // The calculation environment starts while the input is being saved. Nothing
  // is calculated or shown before that save has been accepted.
  if(projectState)void w.warm(built.request).catch(()=>{});
  if(projectState){await props.project?.beforeRun?.(projectState);if(!alive||ticket!==calculationEpoch)return;}
  const result=await w.run(built.request,built.adoptions,{...built.financeOptions,evaluation:{operatingYears:n,discountRate:rate}},(progress:CouplingProgress)=>{
   if(!alive||ticket!==calculationEpoch)return;
   historicalResult.value=false;physicalView.value=markRaw({actual:progress.actual,prices:progress.prices??null,baselines:progress.baselines});
   if(progress.finance){
    const current={actual:progress.actual,finance:progress.finance,...(progress.confidence?{confidence:progress.confidence}:{}),baselines:Object.fromEntries(Object.entries(progress.baselines).filter(([,v])=>v?.finance)) as CouplingRun['baselines']};
    run.value=markRaw(current);keyMetrics.value=markRaw(summarizeRun(current));markPresented(ticket,'metrics');
   }
   calculationStatus.value=progress.stage==='FINANCE'&&!progress.finance?'联合能量结果已完成，正在生成财务结果…':'联合结果已完成，正在准备各模型独立基准…';
  },(metrics:CouplingMetricProgress)=>{if(!alive||ticket!==calculationEpoch)return;historicalResult.value=false;metricProgress.value=markRaw(metrics);if(metrics.keyMetrics){keyMetrics.value=markRaw(metrics.keyMetrics);markPresented(ticket,'metrics');}calculationStatus.value=metrics.keyMetrics?'关键指标已更新，正在准备完整报表与独立基准…':'财务摘要已生成，正在读取本次完整关键指标…';},
  phase=>{if(current())runProgress.value=phase;});
  if(alive&&ticket===calculationEpoch&&result){historicalResult.value=false;run.value=markRaw(result);keyMetrics.value=markRaw(summarizeRun(result));physicalView.value=markRaw({actual:result.actual,prices:result.prices??null,baselines:result.baselines});markPresented(ticket,'complete');if(projectState)props.project?.afterRun?.(projectState,result);}
 }catch(cause){if(alive&&ticket===calculationEpoch){
   if(assembling&&!recovered&&interruptedPreparation(cause)&&!props.assistantIntake&&!props.intakeOnly&&
      !savedOpenOnly.value&&!archiveRunConfirmation.value&&prepared.value===p&&catalog?.value===c){
    restoreMissingBinding(p)
    return await calculate(true)
   }
   presentationTiming?.cancel();w.cancelPendingPhysical();const verified=w.physicalView();physicalView.value=verified?markRaw(verified):null;error.value=cause instanceof MonthlyPowerInputError?cause.message:couplingFailureMessage(w.failure,cause);}}
 finally{if(ticket===calculationEpoch){calculating.value=false;assemblyProgress.value=[];}}
}
async function prepare(refresh=false,retryAdoptedSources=false){
 pvEditIncomplete=false;
 if(factoryIssue.value){error.value=factoryIssue.value;clearCalculation();if(props.project&&projectLoaded)emit('projectChange',exportProject());return;}
 if(refresh)delete dataRecognition.value.bill;
 if(savedOpenOnly.value){if(!refresh)return;savedOpenOnly.value=false;}
 if(session.common.countryCode!==props.countryCode)return;
 const reader=catalog,ticket=++readEpoch;if(!reader)return;
 const previousPreparation=prepared.value,previousCatalog=reader.value;
 const begin=beginPreparationProgress(ticket);
 // Keep the adopted editor visible until the next complete preparation commits.
 clearCalculation();preparationStartedAt=performance.now();reading.value=true;preparingModels.value=false;error.value='';billPreview.value=null;
 try{
  let input=snapshot(),basic:CouplingWorkspacePreparation|undefined;
  const previousWeather=retainedWeather(input.common),pinnedWeather=refresh?null:previousWeather;
  // This scope is already known; its independent current catalogue reads do
  // not depend on the load/weather result. Catch now even if basics fail.
  const basicsOnlyIntake=props.intakeOnly&&!props.intakeModels;
   const catalogTask=basicsOnlyIntake?null:timedPreparation('catalog',()=>reader.read({countryCode:input.common.countryCode,projectType:input.common.projectType,models:input.models,contextKey:props.contextKey},refresh)).then(value=>({value}),cause=>({cause}));
  if(props.intakeOnly&&props.intakeModels&&!refresh&&previousPreparation&&basicsOnly.has(previousPreparation))basic=previousPreparation;
   if(props.ports.prepareBasics){
   basic=basic??await timedPreparation('basics',()=>props.ports.prepareBasics!(input,refresh,retryAdoptedSources?undefined:previousPreparation??undefined,preview=>{
    if(!alive||ticket!==readEpoch)return;
    billPreview.value=preview;
    if(!session.load&&preview.load&&!preview.load.requiresConfirmation)session.adoptLoad(preview.load,false);
   },begin,{newProject:props.newlyCreated===true,
     ...(props.assistant&&archiveRunConfirmation.value&&measuredArchiveScope&&props.project?.id===measuredArchiveScope
       ?{skipLoadSimulation:true}:{})},pinnedWeather,refresh?null:retainedCoordinates(input.common)));if(!alive||ticket!==readEpoch)return;
   if(basic.bill?.agencyConversion&&basic.bill.months.some(row=>row.agencyDerived)){
    const {agencyConversion,touPlan}=basic.bill;
    bill.value=deriveAgencyBill({...bill.value,...(touPlan?{touPlan}:{}),agencyConversion}).bill;
   }
   if(!previousPreparation){
    if(!dataRecognition.value.bill&&!hasRecognizedBill.value){const previous=relabelLegacyMeasuredBill(bill.value,session.load);bill.value=mergeEnergyBills(basic.bill??previous,previous);}
    if(!session.load&&basic.load&&!basic.load.requiresConfirmation)session.adoptLoad(basic.load,false);
    basicsOnly.add(basic);
    prepared.value=markRaw(basic);
    // A close during the remaining model reads must save the prepared load and bill.
    if(basic.load&&session.load&&props.project&&projectLoaded&&!settingsBusy.value)emit('projectChange',exportProject());
   }
   if(basic.bill)billPreview.value={bill:basic.bill,load:basic.load,tariffClasses:basic.tariffClasses??[],tariffOptions:basic.tariffOptions};
   reading.value=false;preparingModels.value=true;
   await nextTick();await new Promise<void>(resolve=>setTimeout(resolve,0));if(!alive||ticket!==readEpoch)return;
   input=snapshot();
  }
  if(basicsOnlyIntake){if(!basic)throw Error('COUPLING_BASICS_REQUIRED');return;}
   const resolved=await catalogTask!;if('cause' in resolved)throw resolved.cause;const current=resolved.value;
  if(!alive||ticket!==readEpoch||!current)return;
  if(props.ports.suites&&current.profileStatus!=='PUBLISHED')throw Error('COUPLED_SUITE_'+current.profileStatus);
  // Scene defaults may change the automatic kind/count; explicit user edits survive.
  if(input.models.includes('CHARGING')){
   const charging={...input.modelInputs.CHARGING},edited=session.exportEdits().models.CHARGING??[];
   for(const key of ['kind','count'])if(!edited.includes(key))delete charging[key];
   input={...input,modelInputs:{...input.modelInputs,CHARGING:charging}};
  }
  const data=await timedPreparation('models',()=>props.ports.prepare(input,current,refresh,basic,begin));if(!alive||ticket!==readEpoch)return;
  const adoptedWeather=props.ports.exportSources?.(data)?.weatherReference??null;
  if(refresh&&previousWeather&&input.models.some(model=>model==='PV'||model==='WIND')&&!adoptedWeather)throw Error('COUPLING_WEATHER_PINNED_UNAVAILABLE');
  if(pvManualCapacity&&data.inputIssues)data.inputIssues=data.inputIssues.filter(i=>i.model!=='PV'||!['capacityTier','availableAreaM2'].includes(i.field));
  session.applyEvaluationDefaults(current.profile?{operatingYears:coupledParameters(current.profile).operatingYears,discountRate:coupledParameters(current.profile).discountRate}:{operatingYears:null,discountRate:null});
  if(current.suite&&!commonFinanceEdited)commonFinance.value=copyFormal(current.suite.payload.commonFinance);
  for(const model of session.models){
   if(model==='PV'&&!pvManualCapacity&&data.modelInputs.PV)applyPvDefault(data);
   session.applyModelDefaults(model,data.modelInputs[model]??{});
   const value=mergeEconomicProfile(data.economicProfiles[model]??{},session.economicProfiles[model]??{},economicTouched.get(model)??new Set());
   if(JSON.stringify(value)!==JSON.stringify(session.economicProfiles[model]))session.editEconomics(model,value);
   const next=copyFormal(data.references[model]??{});for(const key of referenceTouched.get(model)??[])next[key]=references[model]?.[key]??null;references[model]=next;
  }
  if(!dataRecognition.value.bill&&!hasRecognizedBill.value){const previous=relabelLegacyMeasuredBill(bill.value,session.load);bill.value=mergeEnergyBills(data.bill??{...previous,loadPolicy:copyFormal(data.loadPolicy)},previous);}
  if(!session.load&&data.load&&!data.load.requiresConfirmation)session.adoptLoad(data.load,false);
   prepared.value=markRaw(data);intakeAreaDirty.value=false;
  if(weatherResourcePin.value&&adoptedWeather)weatherResourcePin.value=makeProjectWeatherPin(session.common,adoptedWeather,props.ports.exportSources?.(data)?.weatherCoordinateReference);
  billPreview.value=null;
  if(session.models.includes('PV'))syncInverterQuantity();
  if(refresh)adoptedParameterRevision.value=props.parameterRevision??0;
 }catch(cause){if(alive&&ticket===readEpoch){
  const status=reader.value?.profileStatus;
  error.value=props.ports.suites&&status&&status!=='PUBLISHED'&&status!=='AMBIGUOUS'?suiteAvailabilityMessage(status):(String(cause).includes('COUPLING_REFERENCE_READ_FAILED')?'参考资料读取失败，请检查网络和登录状态并重试。':(prepared.value?'基础资料已显示；模型资料准备：':'基础资料准备：')+(cause instanceof MonthlyPowerInputError?cause.message:businessMessage(cause)));
  if(previousPreparation&&previousCatalog){prepared.value=previousPreparation;reader.value=previousCatalog;}
 }}
 finally{if(ticket===readEpoch){reading.value=false;preparingModels.value=false;preparationProgress.value=[];if(props.project&&projectLoaded&&!settingsBusy.value)emit('projectChange',exportProject());if(!error.value)schedule('PHYSICAL',true);}}
}
// Prepare a feasible default before the draft watcher can enqueue an edit.
// Intake keeps the original planning row to offer the required roof area.
function applyPvDefault(owner:CouplingWorkspacePreparation){
 const pv=owner.modelInputs.PV;
 const select=props.ports.selectPvCapacity;
 const explicit=session.modelInputs.PV?.capacityTier!=null&&session.exportEdits().models.PV?.includes('capacityTier');
 // Only an area known before the first capacity narrows the recommendation.
 if(!props.intakeOnly&&!explicit&&select&&pvAreaKnown()&&session.modelInputs.PV?.capacityKw==null){
  const target=select(owner,pv?.capacityTier)?.selected;
  if(target?.fitsAvailableArea===false){
   const bounded=fitImplicitPvTier(target,select(owner,'AREA')?.selected??null);
   session.editModel('PV','capacityTier',bounded?.kind??null);
   session.editModel('PV','capacityKw',bounded?.installedCapacityKw??null);
   return;
  }
 }
 session.editModel('PV','capacityKw',pv?.capacityKw??null);
}
// A facade replacement can lose the WeakMap association. Only the exact
// adopted preparation can be rebound, never the latest published defaults.
function restoreMissingBinding(owner:CouplingWorkspacePreparation){
 const ports=props.ports
 if(!props.project||prepared.value!==owner||!ports.restoreSources||!ports.exportSources||ports.exportSources(owner))return
 const old=adoptedCache?.value
 if(!old?.sources||JSON.stringify(owner)!==JSON.stringify(old.preparation))return
 const s=old.sources,c=session.common
 if(s.countryCode!==c.countryCode||s.businessMonth!==c.businessMonth||s.projectType!==c.projectType)return
 if(s.weatherReference&&!weatherServesLocation(c,s.weatherReference.regionObjectId))return
 ports.restoreSources(owner,s,c)
}
let pvEditIncomplete=false;
/** A recommendation reads the same edited input as the calculation that follows
 * it. Prepare that calculation's environment meanwhile; never run or save it. */
let editWarmTimer:ReturnType<typeof setTimeout>|undefined;
function warmEditedEnvironment(previous:CouplingWorkspacePreparation|null){
 if(editWarmTimer)clearTimeout(editWarmTimer);editWarmTimer=undefined;
 const w=workflow,c=catalog?.value,ticket=readEpoch;
 if(!w||!c||!previous?.readyToRun||!props.project||!props.ports.resident||props.intakeOnly||props.assistantIntake||savedOpenOnly.value||archiveRunConfirmation.value||c.profileStatus!=='PUBLISHED'||commonGaps.value.length)return;
 const current=()=>alive&&ticket===readEpoch&&w===workflow&&(reading.value||preparingModels.value);
 editWarmTimer=setTimeout(()=>{editWarmTimer=undefined;void (async()=>{
  if(!current())return;
  // Issues belong to the recommendation being replaced, not to this edit.
  const built=await props.ports.assemble(snapshot(),previous,c);if(current())await w.warm(built.request);
 })().catch(()=>{/* the ordinary calculation prepares and reports by itself */});},EDIT_SETTLE_MS);
}
async function preparePvEdit(recovered=false):Promise<boolean>{
 pvEditIncomplete=false;
 const previous=prepared.value,current=catalog?.value,port=props.ports.preparePvParameters;
 if(!previous||!current||!port){await prepare();return !error.value&&!!prepared.value;}
 const ticket=++readEpoch,begin=beginPreparationProgress(ticket);clearCalculation();preparationStartedAt=performance.now();reading.value=false;preparingModels.value=true;error.value='';
 warmEditedEnvironment(previous);
 try{
   const next=await port(snapshot(),previous,current,begin);if(!alive||ticket!==readEpoch)return false;
  if(pvManualCapacity&&next.inputIssues)next.inputIssues=next.inputIssues.filter(i=>i.model!=='PV'||!['capacityTier','availableAreaM2'].includes(i.field));
  prepared.value=markRaw(next);
   if(!pvManualCapacity){applyPvDefault(next);syncInverterQuantity();}
   return true;
  }catch(cause){if(alive&&ticket===readEpoch){
    if(!recovered&&interruptedPreparation(cause)&&!props.assistantIntake&&!props.intakeOnly&&
      prepared.value===previous&&catalog?.value===current){
     restoreMissingBinding(previous)
     return await preparePvEdit(true)
    }
    pvEditIncomplete=true;error.value=!workflow?'请先登录并保持联网，再更新测算；当前参数已保留。':cause instanceof MonthlyPowerInputError?cause.message:businessMessage(cause);}return false;}
 finally{if(ticket===readEpoch){preparingModels.value=false;if(props.project&&projectLoaded)emit('projectChange',exportProject());if(!error.value)schedule('PHYSICAL',true);}}
}
watch(()=>[props.ports,props.contextKey,props.countryCode],(_current,previous)=>{
 const adoption=props.project&&projectLoaded?exportProject().workspace.adopted:null;
 adoptedPorts=props.ports;
 // A published catalog refresh may replace the reader facade. The project
 // still owns its exact adoption; the unchanged execution ports keep the same
 // resident owner. Real context/engine/source-input changes retain invalidation.
 const prior=previous?.[0] as CouplingWorkspacePorts|undefined;
 if(props.project&&projectLoaded&&adoption&&!reading.value&&!preparingModels.value&&previous?.[1]===props.contextKey&&previous?.[2]===props.countryCode&&prior?.formal===props.ports.formal&&prior?.resident===props.ports.resident){
  catalog?.dispose();catalog=markRaw(new CouplingCatalog(props.ports));catalog.value=adoption.catalog;
  if(prepared.value&&adoption.sources)props.ports.restoreSources?.(prepared.value,adoption.sources,session.common);
  return;
 }
 billOpen.value=false;billPreview.value=null;loadOpen.value=false;priceOpen.value=false;priceEpoch++;priceChart.value=null;priceBusy.value=false;priceError.value='';if(previous?.[1]!==props.contextKey)dataRecognition.value={}; readEpoch++;calculationEpoch++;if(timer)clearTimeout(timer);timer=undefined;reading.value=false;preparingModels.value=false;calculating.value=false;catalog?.dispose();workflow?.dispose();session.changeContext(props.contextKey);
 if(session.common.countryCode!==props.countryCode)session.updateCommon({countryCode:props.countryCode,provinceObjectId:null,cityObjectId:null,countyObjectId:null});
 catalog=markRaw(new CouplingCatalog(props.ports));workflow=props.ports.formal?markRaw(new CouplingWorkflow(props.ports.formal,props.ports.resident??null)):null;
 if(props.project){if(!projectLoaded){restoreProject();projectLoaded=true;if(props.project.prepareOnOpen){if(!props.factoryScope&&(props.meterOrdinal??1)===1&&(!props.assistant||(props.assistantIntake&&!props.assistantIntake.assessment&&!props.assistantIntake.confirmSettingsInChat)))settings.value='PROJECT';void prepare();}else if(props.project.resumePreparation){void prepare(false,!!props.project.workspace.adopted);}else if(!run.value&&!props.project.resultStale)schedule();}else if(previous?.[2]!==props.countryCode||!adoption&&(props.project.prepareOnOpen||props.project.resumePreparation)){void prepare();}else if(adoption){catalog.value=adoption.catalog;if(prepared.value&&adoption.sources)props.ports.restoreSources?.(prepared.value,adoption.sources,session.common);if(!run.value)schedule();}return;}void prepare();
},{immediate:true});
watch(()=>props.intakeModels,(enabled,previous)=>{if(props.intakeOnly&&enabled&&!previous){if(prepared.value&&!basicsOnly.has(prepared.value))void prepareAssistantRecommendations();else void prepare();}});
watch([prepared, reading, preparingModels, settingsBusy, () => props.project?.archivePending, () => props.projectBusy],
 () => { void prepareAssistantStorage(); }, {flush:'post'});
watch(()=>props.project?.resumePreparation,(resume)=>{
 if(!resume||!projectLoaded)return;
 savedOpenOnly.value=false;
 void prepare(false,!!props.project?.workspace.adopted);
});
watch(()=>props.activePage,value=>{if(value)page.value=value;},{immediate:true});
watch(page,value=>{emit('pageChange',value);workflow?.prioritizeDetails(value==='ANALYSIS'||value==='FINANCE');});
watch([page,prepared,reading,preparingModels,()=>props.resultsLoading,()=>props.projectBusy,()=>props.project?.archivePending],()=>{void warmStoredEnvironment();},{immediate:true,flush:'post'});
const windTierAttempted=new WeakSet<object>();
watch([page,prepared,reading],()=>{
 const owner=prepared.value,current=catalog?.value;
 if(savedOpenOnly.value||page.value!=='ASSUMPTIONS'||!owner||!current||reading.value||preparingModels.value||!session.models.includes('WIND')||!props.ports.prepareWindParameters||!props.ports.selectWindCapacity||props.ports.selectWindCapacity(owner,session.modelInputs.WIND?.capacityTier)||windTierAttempted.has(owner))return;
 windTierAttempted.add(owner);const ticket=++readEpoch;preparingModels.value=true;
 void props.ports.prepareWindParameters(snapshot(),owner,current,beginPreparationProgress(ticket)).then(next=>{if(alive&&ticket===readEpoch&&prepared.value===owner){windTierAttempted.add(next);prepared.value=markRaw(next);}}).catch(cause=>{if(alive&&ticket===readEpoch)error.value=businessMessage(cause);}).finally(()=>{if(alive&&ticket===readEpoch){preparingModels.value=false;if(!run.value)schedule();}});
});

watch(inputSnapshot,()=>{if(!savedOpenOnly.value&&props.project&&projectLoaded&&!settingsBusy.value&&!reading.value&&!preparingModels.value)emit('projectChange',exportProject());});
watch([prepared,()=>bill.value.projectSpot,()=>bill.value.spotNodeId],()=>{if(priceKind.value==='SPOT')void showPriceChart('SPOT');},{flush:'sync'});
watch(prepared,()=>{if(!savedOpenOnly.value&&props.project&&projectLoaded&&!settingsBusy.value&&!reading.value&&!preparingModels.value)emit('projectChange',exportProject());});
watch(()=>{const {projectName:_name,contractDemandKw:_demand,...scope}=session.common;return JSON.stringify([scope,[...session.models].sort()]);},()=>void prepare());
async function applySettings(value:{common:CouplingCommon;models:ModelCode[];projectAddress?:string;loadPolicy?:CurrentLoadPolicy;pvInputs?:Record<string,unknown>|undefined}){
 if(settingsBusy.value)return;settingsError.value='';
 if(meteringLocked.value&&JSON.stringify(value.common.meteringPoint??null)!==JSON.stringify(session.common.meteringPoint??null)){
  settingsError.value='计量点范围不能随项目设置修改。';return;
 }
 settingsBusy.value=true;
 if(rulePending)await rulePending;
 const startingRule=startingCapacityRule();
 if(startingRule&&!value.common.capacityRule&&value.common.countryCode===session.common.countryCode)value={...value,common:adoptCapacityRule(value.common,startingRule)};
 const classificationChanged=value.common.projectType!==session.common.projectType;
 const policyChanged=!!value.loadPolicy&&JSON.stringify(value.loadPolicy)!==JSON.stringify(bill.value.loadPolicy);
 const scope=(c:CouplingCommon,models:readonly ModelCode[])=>{const {projectName:_name,contractDemandKw:_demand,...rest}=c;return JSON.stringify([rest,[...models].sort()]);};
 const trial=new CouplingSession(session.common.countryCode);trial.common=copyFormal(session.common);trial.load=copyFormal(session.load);trial.updateCommon(value.common);
 const scopeChanged=scope(trial.common,value.models)!==scope(session.common,session.models);
 const billContextChanged=JSON.stringify(billTouContext(trial.common))!==JSON.stringify(billTouContext(session.common));
 const locationChanged=(['countryCode','provinceObjectId','cityObjectId','countyObjectId'] as const).some(k=>trial.common[k]!==session.common[k]);
 const nextBill=copyFormal(bill.value);
 const billHistoryForScope=new Map([...billMonths].map(([month,row])=>[month,copyFormal(row)]));
 // Persist the new scope before reading its catalog. A saved source from the old
 // context must never be relabelled as a source for the newly selected region.
 if(billContextChanged)delete nextBill.touPlan;
 if(locationChanged){
  nextBill.spotNodeId=null;
  for(const row of [...nextBill.months,...billHistoryForScope.values()]){
   const manual=(origin:ReturnType<typeof billCellOrigin>)=>origin==='USER';
   const origins={totalKwh:billCellOrigin(row,'totalKwh'),bandKwh:row.bandKwh.map((_,i)=>billCellOrigin(row,'bandKwh',i)),bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i)),agencyPurchasePrice:billCellOrigin(row,'agencyPurchasePriceCnyPerKwh')};
   if(!manual(origins.totalKwh)){row.totalKwh=null;origins.totalKwh=null;}
   for(const key of ['bandKwh','bandPrices'] as const)for(let i=0;i<5;i++)if(!manual(origins[key][i]!)){row[key][i]=null;origins[key][i]=null;}
   if(!manual(origins.agencyPurchasePrice)){row.agencyPurchasePriceCnyPerKwh=null;origins.agencyPurchasePrice=null;}
   delete row.agencyDerived;row.origins=origins;
  }
 }
 if(trial.common.countryCode!==session.common.countryCode||trial.common.provinceObjectId!==session.common.provinceObjectId)delete nextBill.agencyConversion;
 const resetSceneEdits=(edits:ReturnType<CouplingSession['exportEdits']>)=>{for(const [model,keys] of Object.entries(edits.models))if(keys)edits.models[model as ModelCode]=keys.filter(key=>key!=='sceneId');};
 try{
  if(props.project?.saveSettings){
   const candidate=copyFormal(exportProject());
   const {projectName,countryCode,...common}=trial.common;
   candidate.name=projectName;candidate.country=countryCode;candidate.workspace.input.common=copyFormal(common);candidate.workspace.input.models=[...value.models];
   candidate.workspace.input.load=trial.load;
   candidate.workspace.input.bill=copyFormal(nextBill);
   if(value.pvInputs&&Object.keys(value.pvInputs).length){
    candidate.workspace.input.modelInputs.PV={...candidate.workspace.input.modelInputs.PV,...copyFormal(value.pvInputs)};
    const edited=candidate.workspace.editor.session.models;
    edited.PV=[...new Set([...(edited.PV??[]),...Object.keys(value.pvInputs)])];
    candidate.workspace.adopted=null;
   }
   if(billContextChanged&&candidate.workspace.editor.dataRecognition)delete candidate.workspace.editor.dataRecognition.bill;
   if(classificationChanged){for(const input of Object.values(candidate.workspace.input.modelInputs))if(input)delete input.sceneId;resetSceneEdits(candidate.workspace.editor.session);}
   if(value.projectAddress!==undefined){if(value.projectAddress)candidate.workspace.editor.projectAddress=value.projectAddress;else delete candidate.workspace.editor.projectAddress;}
   if(value.common.businessMonth!==session.common.businessMonth){
    const months=new Map([...billHistoryForScope,...nextBill.months.map(row=>[row.month,row] as const)]);
    candidate.workspace.input.bill={...copyFormal(nextBill),months:emptyBill(value.common.businessMonth).months.map(row=>copyFormal(months.get(row.month)??row))};
    candidate.workspace.editor.billMonths=copyFormal([...months.values()]);
   }
   else if(locationChanged)candidate.workspace.editor.billMonths=copyFormal([...billHistoryForScope.values()]);
   if(policyChanged){candidate.workspace.input.bill.loadPolicy=copyFormal(value.loadPolicy!);candidate.workspace.input.bill.manualPolicy=true;if(candidate.workspace.input.load?.origin==='GENERATED')candidate.workspace.input.load=null;if(candidate.workspace.editor.dataRecognition)delete candidate.workspace.editor.dataRecognition.bill;}
   if(scopeChanged||policyChanged){
    const pin=locationChanged?null:makeProjectWeatherPin(trial.common,retainedWeather(session.common),retainedCoordinates(session.common));
    if(pin)candidate.workspace.editor.weatherResourcePin=pin;else delete candidate.workspace.editor.weatherResourcePin;
    candidate.workspace.adopted=null;
   }
   if(!await props.project.saveSettings(candidate)){
    settingsError.value=props.projectError?.startsWith('保存冲突')?props.projectError:'项目设置保存未完成，请重试；输入已保留。';
    return;
   }
   weatherResourcePin.value=candidate.workspace.editor.weatherResourcePin??null;
   if(candidate.workspace.adopted===null)prepared.value=null;
  }
  bill.value=nextBill;if(scopeChanged||policyChanged)billPreview.value=null;if(locationChanged)for(const [month,row] of billHistoryForScope)billMonths.set(month,row);if(billContextChanged)delete dataRecognition.value.bill;
  if(policyChanged){bill.value={...bill.value,loadPolicy:copyFormal(value.loadPolicy!),manualPolicy:true};session.invalidateGeneratedLoad();delete dataRecognition.value.bill;prepared.value=null;clearCalculation();}
  if(value.projectAddress!==undefined)projectAddress.value=value.projectAddress;
  // A scene belongs to its project class. Clear only that scoped choice after
  // settings save succeeds; the normal preparation loads the new class scenes.
  if(classificationChanged){const edits=session.exportEdits();resetSceneEdits(edits);for(const input of Object.values(session.modelInputs))if(input)delete input.sceneId;session.restoreEdits(edits);}
  savedOpenOnly.value=false;const changed=value.common.countryCode!==session.common.countryCode;alignBillPeriod(value.common.businessMonth);session.updateCommon(value.common);session.selectModels(value.models);for(const [key,entry] of Object.entries(value.pvInputs??{}))session.editModel('PV',key,entry);settings.value=null;if(changed)emit('countryChange',value.common.countryCode);else if(policyChanged&&!scopeChanged)void prepare();else if(!run.value)schedule();
  if(props.project&&projectLoaded)emit('projectChange',exportProject());
 }finally{settingsBusy.value=false;}
}
function editPhysical(model:ModelCode,key:string,value:unknown){
 if(model==='PV'&&key==='drawingCapacity'){
  if(!drawingCapacity.value||drawingCapacity.value!==value)return;
  if(session.modelInputs.PV?.capacityTier!=null)session.editModel('PV','capacityTier',null);
  key='capacityKw';
 }
 if(model==='PV'&&(key==='capacityKw'||key==='capacityTier'))settlePvArea();
 savedOpenOnly.value=false;
 if(model==='PV'&&key==='capacityKw'){pvManualCapacity=true;if(prepared.value?.inputIssues)prepared.value.inputIssues=prepared.value.inputIssues.filter(i=>i.model!=='PV'||!['capacityTier','availableAreaM2'].includes(i.field));}if(model==='PV'&&key==='capacityTier'){pvManualCapacity=false;capacitySelectionEpoch.value++;}
 if(model==='CHARGING'&&['count','dailySessionsPerPile'].includes(key)){
   const previous={...session.modelInputs.CHARGING},next=chargingDemandEdit(previous,key,value);session.editModel(model,key,value);
   for(const field of ['dailySessions','dailySessionsPerPile'])if(Object.hasOwn(next,field)&&next[field]!==previous[field])session.editModel(model,field,next[field]);
  }else session.editModel(model,key,value);physicalView.value=null;
 if(model==='CHARGING'&&key==='count'){
  const defaults=prepared.value&&catalog?.value&&!reading.value&&!preparingModels.value?props.ports.chargingCountDefaults?.(snapshot(),prepared.value,catalog.value):null;
  if(defaults){session.editEconomics(model,mergeEconomicProfile(defaults,session.economicProfiles[model]??{},economicTouched.get(model)??new Set()));schedule();}
  else void prepare();return;
 }
 if(model==='PV'&&['capacityKw','inverterId'].includes(key))syncInverterQuantity();
 if(model==='WIND'&&key==='capacityTier'&&prepared.value){const stored=props.ports.selectWindCapacity?.(prepared.value,value);if(stored){session.editModel('WIND','capacityKw',stored.selected?.capacityKw??null);schedule();return;}}
 if(model==='WIND'&&['hubHeightM','regionalCoefficient','generationUtilizationRatio'].includes(key)&&prepared.value&&catalog?.value&&props.ports.prepareWindParameters){const old=prepared.value,ticket=++readEpoch;clearCalculation();preparingModels.value=true;void props.ports.prepareWindParameters(snapshot(),old,catalog.value,beginPreparationProgress(ticket)).then(next=>{if(alive&&ticket===readEpoch)prepared.value=markRaw(next);}).catch(cause=>{if(alive&&ticket===readEpoch)error.value=businessMessage(cause);}).finally(()=>{if(ticket===readEpoch){preparingModels.value=false;schedule();}});return;}
 if(model==='STORAGE'&&key==='capacityTier'&&prepared.value){const stored=props.ports.selectStorageCapacity?.(prepared.value,value);if(stored){session.editModel('STORAGE','capacityKwh',stored.selected?.capacityKwh??null);schedule();return;}}
 if(model==='PV'&&key==='capacityTier'&&prepared.value&&!reading.value&&!preparingModels.value){
  const stored=props.ports.selectPvCapacity?.(prepared.value,value,pvAreaDisplay(prepared.value));
  if(stored){session.editModel('PV','capacityKw',stored.selected?.installedCapacityKw??null);syncInverterQuantity();prepared.value.inputIssues=(prepared.value.inputIssues??[]).filter(i=>i.model!=='PV'||i.field!=='capacityTier');if(!stored.selected)prepared.value.inputIssues.push({model:'PV',field:'capacityTier',reason:'INVALID'});schedule();return;}
 }
 // Area sizes only its own choice, so its capacity follows at once without a new recommendation.
 if(model==='PV'&&key==='availableAreaM2'&&prepared.value&&!props.intakeOnly&&!pvEditIncomplete&&!reading.value&&!preparingModels.value&&pvAreaDisplay(prepared.value).facts){
  if(session.modelInputs.PV?.capacityTier==='AREA'){
   const capacity=props.ports.selectPvCapacity?.(prepared.value,'AREA',pvAreaDisplay(prepared.value))?.selected?.installedCapacityKw;
   if(capacity!=null){session.editModel('PV','capacityKw',capacity);syncInverterQuantity();}
  }
  error.value='';schedule();return;
 }
 if(model==='PV'&&['availableAreaM2','areaUtilizationRatio','tiltDeg','azimuthDeg','groundAlbedoRatio','baselineEfficiencyRatio','dcLengthM','acLengthM'].includes(key)&&props.ports.preparePvParameters){return preparePvEdit();}
 if(model==='STORAGE'&&['chargePowerKw','dischargePowerKw','minSoc','maxSoc','initialSoc','soh','chargeEfficiency','dischargeEfficiency','minimumSpreadCnyPerKwh','dischargeLoadReserveKw'].includes(key)){const previous=prepared.value;void prepare();warmEditedEnvironment(previous);return;}
 if(['sceneId','productId','moduleId','inverterId','kind','presetId','householdVoltageV','capacityTier','availableAreaM2','cableProfileId','tiltDeg','azimuthDeg','groundAlbedoRatio'].includes(key))void prepare();else schedule();
}
function editEconomic(model:ModelCode,value:EconomicProfile){
 savedOpenOnly.value=false;
 const old=session.economicProfiles[model]??{},touched=economicTouched.get(model)??new Set<string>();
 if(model==='STORAGE'&&economicGet(old,'income.storageCooperationMode')!=='FIXED_PRICE'&&economicGet(value,'income.storageCooperationMode')==='FIXED_PRICE'&&!touched.has('income.fixedPriceCnyPerKwh')){
  const month=[...bill.value.months].sort((a,b)=>b.month.localeCompare(a.month))[0];
  if(month?.bandPrices[1]!=null&&month.bandPrices[3]!=null)value={...value,income:{...value.income as Record<string,unknown>,fixedPriceCnyPerKwh:Exact.of(month.bandPrices[1]).sub(month.bandPrices[3]).text()}};
 }

 for(const key of [...coupledEconomicFields.map(f=>f.group+'.'+f.key),'income.annualAdjustments','taxParameters.projectTierOverride'])if(JSON.stringify(economicGet(old,key))!==JSON.stringify(economicGet(value,key)))touched.add(key);
 economicTouched.set(model,touched);session.editEconomics(model,value);schedule('FINANCE');
}
function editReference(model:ModelCode,key:string,value:unknown){
 savedOpenOnly.value=false;
 const touched=referenceTouched.get(model)??new Set<string>();touched.add(key);referenceTouched.set(model,touched);
 references[model]={...references[model],[key]:copyFormal(value)};
 const physical=prepared.value?.physicalReferenceKeys[model]?.includes(key)||(['PV','WIND'].includes(model)&&key==='renewableStoragePriceCnyPerKwh');
 if(physical)clearCalculation();schedule(physical?'PHYSICAL':'FINANCE');
}
function editEvaluation(key:keyof EvaluationParameters,value:string|number|null){
 savedOpenOnly.value=false;
 if(key==='operatingYears')session.editEvaluation(key,value as number|null);else session.editEvaluation(key,value as string|null);schedule(key==='operatingYears'?'PHYSICAL':'FINANCE');
}
function editOperation(value:CouplingOperatingSettings){
 savedOpenOnly.value=false;
 const gridImportLimitKw=value.gridImportLimitKw===effectiveCommon.value.gridImportLimitKw?session.common.gridImportLimitKw:value.gridImportLimitKw;
 const gridExportLimitKw=value.gridExportLimitKw===effectiveCommon.value.gridExportLimitKw?session.common.gridExportLimitKw:value.gridExportLimitKw;
 session.updateCommon({...value,gridImportLimitKw,gridExportLimitKw});
}
function editCommonFinance(value:CommonFinancialInput){savedOpenOnly.value=false;commonFinanceEdited=true;commonFinance.value=copyFormal(value);schedule('FINANCE');}
// UI-only derived details. Reading a tab must not mutate saved preparation or schedule a run.
const billDetailView=ref<BillDetailKind|null>(null),billDetails=shallowRef<BillDetails>({}),billDetailsBusy=ref(false),billDetailsError=ref('');
let detailEpoch=0;
const detailCache=new Map<string,Promise<BillDetails>>();
const detailObjects=new WeakMap<object,number>();let detailObjectSequence=0;
function detailObject(value:unknown){if(!value||typeof value!=='object')return null;let id=detailObjects.get(value);if(!id){id=++detailObjectSequence;detailObjects.set(value,id);}return id;}
function detailIdentity(kind:BillDetailKind){const c=session.common,scope=[props.contextKey,c.countryCode,c.businessMonth,c.provinceObjectId,c.cityObjectId,c.countyObjectId];return JSON.stringify([...scope,bill.value.projectSpot??null,...(kind==='PRODUCTION'?[detailObject(session.load??prepared.value?.load),bill.value.months.map(r=>[r.month,r.totalKwh]),bill.value.loadPolicy]:[bill.value.spotNodeId,bill.value.tariffScope,bill.value.months.map(r=>r.month),prepared.value?props.ports.sourceVersion?.(prepared.value):''])]);}
const assistantBillDetail=shallowRef<{kind:BillDetailKind;identity:string;value:BillDetails}|null>(null);
async function readAssistantBillDetails(kind:BillDetailKind){
 const p=prepared.value,identity=detailIdentity(kind),read=props.ports.readBillDetails;
 if(!p||!read||reading.value||assistantBillDetail.value?.identity===identity)return;
 if(kind==='SPOT'&&!bill.value.spotNodeId&&!bill.value.projectSpot)return;
 try{
  const key=kind+'|'+identity;
  let pending=detailCache.get(key);
  if(!pending){pending=read(snapshot(),p,kind,undefined,props.project?.id);detailCache.set(key,pending);pending.catch(()=>{if(detailCache.get(key)===pending)detailCache.delete(key);});}
  const value=await pending;
  if(alive&&p===prepared.value&&identity===detailIdentity(kind))assistantBillDetail.value={kind,identity,value};
 }catch{/* Existing adopted detail is unavailable; the answer leaves it missing. */}
}
async function showBillDetails(view:string){
 if(view!=='ENERGY'&&view!=='PRODUCTION'&&view!=='SPOT'){billDetailView.value=null;detailEpoch++;billDetailsBusy.value=false;return;}
 const kind:BillDetailKind=view==='SPOT'?'SPOT':'PRODUCTION';billDetailView.value=kind;const ticket=++detailEpoch,preparedNow=prepared.value;if(reading.value||!preparedNow||!props.ports.readBillDetails)return;
 const identity=detailIdentity(kind),key=kind+'|'+identity;
 for(const old of detailCache.keys())if(old.startsWith(kind+'|')&&old!==key)detailCache.delete(old);
 billDetailsBusy.value=true;billDetailsError.value='';
 try{let pending=detailCache.get(key);if(!pending){pending=props.ports.readBillDetails(snapshot(),preparedNow,kind,undefined,props.project?.id);detailCache.set(key,pending);pending.catch(()=>{if(detailCache.get(key)===pending)detailCache.delete(key);});}
  const details=await pending;if(!alive||ticket!==detailEpoch||prepared.value!==preparedNow||identity!==detailIdentity(kind))return;
  billDetails.value={...billDetails.value,...details};
 }catch{if(alive&&ticket===detailEpoch)billDetailsError.value=kind==='PRODUCTION'?'排班统计暂未读取，请核对负荷和排班资料后重试。':'所选节点电价暂未读取，请更新数据后重试。';}
 finally{if(ticket===detailEpoch)billDetailsBusy.value=false;}
}
watch([()=>detailIdentity('PRODUCTION'),()=>detailIdentity('SPOT'),()=>prepared.value,()=>reading.value,()=>props.ports],()=>{detailEpoch++;billDetailsBusy.value=false;if(billDetailView.value)void showBillDetails(billDetailView.value);});
async function previewBillAgency(value:EnergyBillInput){if(!props.ports.prepareAgencyBill)throw Error('暂时无法换算当地电价。');return props.ports.prepareAgencyBill({...snapshot(),bill:value});}
async function previewBillSpot(nodeId:string){const owner=prepared.value,context=props.contextKey;if(!owner||!props.ports.readBillDetails)return null;const value=await props.ports.readBillDetails(snapshot(),owner,'SPOT',nodeId);if(!alive||owner!==prepared.value||context!==props.contextKey)throw Error('COUPLING_SOURCE_CHANGED');return value.spot??null;}
const retainProjectFile=computed(()=>{const id=props.project?.id;return id&&isNativeDesktop()?(async(file:File)=>{await addProjectFiles(id,[file]);}):undefined;});
async function applyBill(value:EnergyBillInput,billing?:Pick<CouplingCommon,'basicChargeMethod'|'contractDemandKw'>&{billingCapacityKva?:string|null},receipt?:RecognitionReceipt,firstMeterNumber?:string){
 if(firstMeterNumber&&!allowFirstBillMeter.value)return;
 if(workbookSaving)return;
 const source=workbookDraft.value,context=props.contextKey;
 if(source&&!workbookOwner?.()){error.value='项目输入或计量点已变化，请取消并重新核对此 Excel 资料。';return;}
 if(source&&props.project?.id&&workbookOriginals.length){
  workbookSaving=true;
  try{await addProjectFiles(props.project.id,workbookOriginals);}catch{error.value='原始 Excel 资料尚未保存，未采用本次修改，请重试。';return;}finally{workbookSaving=false;}
  if(!alive||context!==props.contextKey||source!==workbookDraft.value||!workbookOwner?.()){error.value='项目输入已变化，本次预填未采用，请重新核对。';return;}
 }
 workbookDraft.value=null;workbookOriginals=[];
 billZipDraft.value=null;
 if(receipt)dataRecognition.value.bill=copyFormal(receipt);else delete dataRecognition.value.bill;
 const {billingCapacityKva,...billingSettings}=billing??{};
 const transformerCapacityKva=billingSettings.basicChargeMethod==='CAPACITY'&&session.common.transformerCapacityKva===null
  ?billingCapacityKva:null;
 const ruleAttached=attachCapacityRule(startingCapacityRule());
 const commonBillingChanged=ruleAttached||!!firstMeterNumber||!!billing&&(billing.basicChargeMethod!==session.common.basicChargeMethod||!!transformerCapacityKva);
 if(commonBillingChanged)savedOpenOnly.value=false;
 if(billing||firstMeterNumber)session.updateCommon({...billingSettings,...(transformerCapacityKva?{transformerCapacityKva}:{}),
  ...(firstMeterNumber?{meteringPoint:{name:'计量点1',number:firstMeterNumber}}:{})});
 billOpen.value=false;
  let preparationEpoch=readEpoch;
 if(JSON.stringify(value)===JSON.stringify(bill.value)){
  if(!session.load&&value.userEnergyEntered&&!hasRecognizedBill.value&&billSimulationInput(value)){
   savedOpenOnly.value=false;
    if(!commonBillingChanged){const preparing=prepare();preparationEpoch=readEpoch;await preparing;}
  }else if(props.project&&projectLoaded)emit('projectChange',exportProject());
   return preparationEpoch;
 }
 const withoutBilling=(v:EnergyBillInput)=>({...v,months:v.months.map(({billing:_billing,...row})=>row)});
 const energyInputs=(v:EnergyBillInput)=>JSON.stringify(v.months.map(r=>[r.reportedTotalKwh,r.totalKwh,r.bandKwh]));
 const energyChanged=energyInputs(value)!==energyInputs(bill.value);
 const billingChanged=JSON.stringify(value.months.map(r=>r.billing))!==JSON.stringify(bill.value.months.map(r=>r.billing));
 const needsPreparation=JSON.stringify(withoutBilling(value))!==JSON.stringify(withoutBilling(bill.value));
 const previousBill=bill.value;savedOpenOnly.value=false;bill.value=copyFormal(value);for(const row of value.months)billMonths.set(row.month,copyFormal(row));
 if(energyChanged&&value.userEnergyEntered){
  const annualEnergyKwh=billAnnualTotal(value);
  if(!hasRecognizedBill.value&&annualEnergyKwh!==null)session.updateCommon({energyInputMode:'ANNUAL_ENERGY',annualEnergyKwh});
  session.invalidateGeneratedLoad();
  if(!session.load)delete dataRecognition.value.load;
  clearCalculation();
 }
  if(needsPreparation){const loadInputsChanged=energyChanged||JSON.stringify(value.loadPolicy)!==JSON.stringify(previousBill.loadPolicy)||JSON.stringify(value.touPlan)!==JSON.stringify(previousBill.touPlan);if(loadInputsChanged)session.invalidateGeneratedLoad();if(!commonBillingChanged){const preparing=prepare();preparationEpoch=readEpoch;await preparing;}}else if(billingChanged){clearCalculation();if(!commonBillingChanged){const preparing=prepare();preparationEpoch=readEpoch;await preparing;}}
  return preparationEpoch;
}

function adoptLoad(value:HourlyImport,confirmation:boolean,receipt?:RecognitionReceipt){if(props.factoryScope){error.value='请在项目对话中核对并更新全厂负荷资料。';return;}const rule=startingCapacityRule();if(session.adoptLoad(value,confirmation)){if(receipt)dataRecognition.value.load=copyFormal(receipt);else delete dataRecognition.value.load;savedOpenOnly.value=false;loadOpen.value=false;if(!attachCapacityRule(rule))void prepare();}}
function adoptClimate(value:HourlyImport,confirmation:boolean){if(session.adoptClimate(value,confirmation)){savedOpenOnly.value=false;climateOpen.value=false;void prepare();}}
async function previewLoad(){if(!props.ports.previewLoad)throw Error('COUPLING_SOURCE_REQUIRED');return props.ports.previewLoad(snapshot(),bill.value.loadPolicy??prepared.value?.loadPolicy??null,prepared.value??undefined);}
function activate(id:WorkspacePage){page.value=id;}
watch([()=>page.value,()=>prepared.value,()=>reading.value],()=>{if(page.value==='ASSUMPTIONS'&&!reading.value){void showBillDetails('PRODUCTION');void readDisplayClimate(selectedClimateField.value);void readResourceDisplay();}});
const financePerspective=ref<'INVESTOR'|'MARKET'>('INVESTOR');
const optimizationMarketBaseline=computed(()=>{const m=(run.value?.finance??savedPageFinance.value?.actual)?.cashViews?.find(v=>v.scopeCode==='COMBINED')?.metrics;return {irr:m?.projectIrr,payback:m?.projectPayback};});
const perspectiveMetrics=computed(()=>financePerspective.value==='MARKET'?(run.value?.finance??savedPageFinance.value?.actual)?.cashViews?.find(v=>v.scopeCode==='COMBINED')?.metrics??null:metricProgress.value?.metrics??run.value?.finance.views.find(v=>v.scopeCode==='COMBINED')?.metrics??null);
const baselineFinance=computed(()=>Object.fromEntries(session.models.map(m=>[m,run.value?.baselines[m]?.finance??savedPageFinance.value?.baselines[m]??null])));
// Baseline cards read only the independently run scope, never its coupled contribution.
const independentMetrics=computed<import('../../application/couplingTypes').IndependentFinancialMetrics>(()=>{
 const out:import('../../application/couplingTypes').IndependentFinancialMetrics={};
 for(const m of ['PV','WIND'] as const){if(!session.models.includes(m))continue;const metrics=(financePerspective.value==='MARKET'?baselineFinance.value[m]?.cashViews:baselineFinance.value[m]?.views)?.find(v=>v.scopeCode===m)?.metrics;
  if(metrics)out[m]={projectIrr:metrics.projectIrr,equityIrr:metrics.equityIrr,projectNpv:metrics.projectNpv,projectDynamicPayback:metrics.projectDynamicPayback};
  else if(financePerspective.value==='INVESTOR'&&metricProgress.value?.baselineMetrics?.[m])out[m]=metricProgress.value.baselineMetrics[m];
 }return out;
});
onBeforeUnmount(()=>{alive=false;readEpoch++;if(timer)clearTimeout(timer);session.dispose();catalog?.dispose();workflow?.dispose();});
</script>
<template>
 <section class="coupling-workspace" :class="{'project-mode':!!project,'assistant-workspace':assistant,'intake-workspace':intakeOnly}" aria-label="多模型耦合测算">
  <template v-if="!intakeOnly">
  <button v-if="!project" type="button" data-coupling-back @click="emit('back')">返回工具库</button>
  <header v-if="!project" class="workspace-header"><div><h1>{{title??(project?(session.common.projectName||'未命名项目'):'多模型耦合测算')}}</h1><p v-if="!project">本次填写只用于试算，不会保存成项目。</p></div></header>
  <WorkspaceNavigation v-show="!assistant" :pages="pages" :page="page" :project-mode="!!project" @change="activate">
<div data-workspace-actions data-workspace-status :data-suite-adoption="project?'':undefined" class="workspace-actions">
 <p v-if="trialInput" role="status" class="trial-disclaimer"><template v-if="projectAddress">项目地址：{{projectAddress}}。 </template>这是临时试算，还没有建立项目。容量仅供参考，实际能装多少以现场为准。</p>
 <slot name="input-export"><button v-if="inputExport" type="button" data-export-inputs data-desktop-only="导出基础数据" aria-haspopup="dialog" :disabled="busy || projectBusy || resultsLoading" @click="inputExportOpen=true">导出基础数据</button></slot>
 <button v-if="trialInput && run && !error" type="button" :disabled="busy || trialSaving" @click="requestSaveTrial">{{trialSaving?'正在创建项目…':'建立项目（保留初测资料）'}}</button>
 <button type="button" data-adopt-suite class="workspace-icon" aria-label="更新采用参数" title="更新为平台最新参数，您手动修改过的不变。" :disabled="project?busy||projectBusy:reading" @click="prepare(true)"><svg aria-hidden="true" viewBox="0 0 24 24" :class="{spinning:reading}"><path d="M20 7v5h-5M4 17v-5h5M19 12a7 7 0 0 0-12-5L4 10m1 2a7 7 0 0 0 12 5l3-3"/></svg><span class="sr-only">更新采用参数</span></button>
 <span data-status-notice class="workspace-notice" :class="{'notice-error':projectError||error}" @mouseenter="noticeHovered=true;noticeDismissed=false" @mouseleave="noticeHovered=false" @focusin="noticeFocused=true;noticeDismissed=false" @focusout="leaveNoticeFocus" @keydown.esc.stop.prevent="noticeDismissed=true">
  <button type="button" data-status-summary class="notice-summary workspace-icon" :aria-label="noticeSummary" :title="noticeSummary" aria-describedby="coupling-workspace-status-details" aria-haspopup="dialog" @click="statusPreview='STATUS'"><svg aria-hidden="true" viewBox="0 0 24 24" :class="{spinning:busy}"><path v-if="projectError||error" d="M12 3 2 21h20L12 3Zm0 6v5m0 3v1"/><template v-else><circle cx="12" cy="12" r="9"/><path v-if="busy" d="M12 5v3m0 8v3M5 12h3m8 0h3"/><path v-else-if="run" d="m7 12 3 3 7-7"/><path v-else d="M12 11v6m0-10v1"/></template></svg><span data-status-live class="sr-only" :role="projectError||error?'alert':'status'" aria-atomic="true">{{noticeSummary}}</span></button>
  <span v-show="noticeOpen" id="coupling-workspace-status-details" role="tooltip" class="notice-details"><span v-for="item in noticeDetails" :key="item.key" :data-finance-gaps="item.key==='finance'?'':undefined" class="notice-detail">{{item.text}}</span></span>
 </span>
 <button v-if="project" type="button" class="workspace-icon save-state" data-save-state aria-haspopup="dialog" :aria-label="projectSaveStatus" :title="projectSaveStatus" @click="statusPreview='SAVE'"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 3h13l4 4v14H3V3h1Zm3 0v6h10V3M7 21v-8h10v8"/></svg></button><button v-if="projectError" type="button" data-retry-save class="workspace-icon" aria-label="重试保存" title="重试保存，当前内容仍保留。" :disabled="projectBusy" @click="emit('retrySave')"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 7v5h-5M19 12a7 7 0 1 0-2 5"/></svg><span class="sr-only">重试保存</span></button>
</div></WorkspaceNavigation>
  <div v-if="assistant" ref="assistantDialogTarget"/>
  <WorkspacePreviewDialog :open="statusPreview!==null" :title="statusPreview==='SAVE'?'项目保存状态':'测算状态'" compact @request-close="statusPreview=null">
   <p v-if="statusPreview==='SAVE'">{{projectSaveStatus}}</p>
   <ul v-else><li v-for="item in noticeDetails" :key="item.key">{{item.text}}</li></ul>
  </WorkspacePreviewDialog>

  <div v-show="!assistant" :id="'workspace-panel-'+page" role="tabpanel" :aria-labelledby="'workspace-tab-'+page" :aria-busy="page==='BASICS'?reading:busy">
   <p v-for="conflict in assistant&&page==='BASICS'?prepared?.loadBillConflicts:[]" :key="conflict.month" role="status" data-load-bill-conflict>{{conflict.month}} 实测负荷合计 {{conflict.measuredKwh}} kWh 与票面电量 {{conflict.billedKwh}} kWh 不一致，已采用实测负荷。请核对计量点及账期。</p>
   <CouplingBasics :installed-kw="installedKw" v-if="(!assistant||assistantPreview)&&page==='BASICS'" :chart-started-at="openingStartedAt" :initial-bill-view="initialBillView" :spot-chart="priceChart" :price-busy="priceBusy" :price-error="priceError" @price-input="priceOpen=true" @price-view="showPriceChart" :band-source="chartBands" :common="session.common" :models="session.models" :bill="visibleBill" :timestamps="timestamps" :load="load" :assistant="assistant" :load-sources="loadSources" :load-bill-conflicts="assistant?undefined:prepared?.loadBillConflicts" :simulated-hours="simulatedHours" :simulated-monthly-peaks="monthlyPeaks" :region-labels="regionLabels" :bill-details="billDetails" :details-busy="billDetailsBusy" :details-error="billDetailsError" @bill-view="showBillDetails" :spot-node-name="prepared?.spotNodes.find(n=>n.id===bill.spotNodeId)?.name??null" @project-settings="settings='PROJECT'" @energy-bill="billOpen=true" @load-input="loadOpen=true"><template v-if="$slots['meter-bar']" #meter-bar><slot name="meter-bar"/></template><template v-if="$slots['saved-proposals']" #saved-proposals><slot name="saved-proposals"/></template><template v-if="project?.id && !assistant" #rooftop-visual>
    <ProjectRooftopVisual :key="visualScope(visualAccountId, project.id)" :region="regionLabels" :project-id="project.id" :project-name="project.name || '当前项目'"
      :account-id="visualAccountId" :account-epoch="visualAccountEpoch" :bundled-sample="bundledSample" :read-products="readRooftopProducts" @updated="acceptDrawingCapacity"/>
   </template></CouplingBasics>
   <slot v-if="page==='PROPOSAL'||assistantH5" name="proposal" :basis="financePerspective"/>
   <!-- A saved H5 can stay mounted while its matching expert detail page is open. -->
   <CouplingAssumptions :pv-area-notice="pvAreaNotice" :inverter-notice="inverterNotice" :empty-state="metricEmptyState" ref="assumptionsPage" :drawing-capacity="drawingCapacity" :charging-bill-prices-incomplete="chargingBillPricesIncomplete" :charging-first-year="chargingFirstYear" :charging-bill-prices-present="chargingBillPricesPresent" :annual-cycles="annualCycles" :loading="resultsLoading||reading||preparingModels" v-model:perspective="financePerspective" :band-source="chartBands" :tax-bands="Object.fromEntries((run?.finance.views??[]).map(v=>[v.scopeCode,v.taxBand]))" :financial-rule-name="snapshot().financial?.rule.configuration.name" :replacement-years="(physicalView?.actual??run?.actual)?.projection.years.filter(y=>y.storage?.replacedAtStart).map(y=>y.year)" @project-type-change="value=>applySettings({common:{...session.common,projectType:value},models:[...session.models]})" :baseline-metrics="independentMetrics" :site-details="siteDetails" @site-change="editSite" :spot-node-id="bill.spotNodeId" :monthly-power-rows="monthlyPowerRows" :common="effectiveCommon" @operation-change="editOperation" v-if="page==='ASSUMPTIONS'" :key="capacitySelectionEpoch" :key-metrics="keyMetrics" :generation-hours="generationHours" :reference-hours="resourceDisplay.referenceHours" :sizing-facts="sizingFacts" :investments="investments" :effective-days="effectiveDays" :daily-band-hours="dailyBandHours" @climate-field="readDisplayClimate" :energy-bands="displayedEnergyBands()" :models="session.models" :project-type="session.common.projectType" :model-inputs="displayModelInputs" :physical-fields="displayPhysicalFields" :economic-profiles="session.economicProfiles" :reference-fields="prepared?.referenceFields??{}" :references="references" :timestamps="simulationLoad?.timestamps??[]" :load="simulationLoad?.series.load_kw??[]" :climate="climate" :evaluation="session.evaluation" :common-finance="commonFinance" :metrics="perspectiveMetrics" :busy="reading||preparingModels" :calculating="calculating" @model-selection="settings='MODELS'" @energy-bill="billOpen=true" @climate-import="climateOpen=true" @physical-change="editPhysical" @economic-change="editEconomic" @reference-change="editReference" @evaluation-change="editEvaluation" @common-finance-change="editCommonFinance"><template #metric-status>
    <div v-if="metricProblem" class="metric-problem" role="status"><span>{{metricProblem}}</span>
     <button type="button" v-if="retryMetrics" data-retry-current @click="retryCurrent">重新测算</button>
    </div>
   </template><template v-if="$slots['meter-bar']" #meter-bar><slot name="meter-bar"/></template></CouplingAssumptions>
 <CouplingAnalysis @report-select="scope=>emit('reportSelect','ANALYSIS',scope)" :spot-prices="analysisPrices" :loading="resultsLoading" :band-source="chartBands" v-else-if="page==='ANALYSIS'" :models="session.models" :actual="physicalView?.actual??null" :baselines="physicalView?.baselines??{}" :calculating="busy"><template v-if="$slots['meter-bar']" #meter-bar><slot name="meter-bar"/></template></CouplingAnalysis>
   <CouplingFinance :metrics-only="assistantPreview==='investment-metrics'" @report-select="scope=>emit('reportSelect','FINANCE',scope)" :loading="resultsLoading" v-model:perspective="financePerspective" v-else-if="page==='FINANCE'" :models="session.models" :result="run?.finance??savedPageFinance?.actual??null" :baselines="baselineFinance" :metrics="metricProgress?.metrics??null" :calculating="busy"><template v-if="$slots['meter-bar']" #meter-bar><slot name="meter-bar"/></template></CouplingFinance>
   <CouplingOptimization ref="optimization" v-model:perspective="financePerspective" :market-baseline="optimizationMarketBaseline" :investment-units="Object.fromEntries(Object.entries(investments).map(([m,v])=>[m,v?.totalUnitCnyPerUnit??null]))" :active="page==='OPTIMIZATION'" :plugin="props.ports.optimizationPlugin" :baseline="{consumption:keyMetrics?.values.pvConsumptionRatio.value,cycles:keyMetrics?.values.dailyCycles.value,irr:metricProgress?.metrics?.projectIrr??run?.finance.views.find(v=>v.scopeCode==='COMBINED')?.metrics.projectIrr,payback:metricProgress?.metrics?.projectDynamicPayback??run?.finance.views.find(v=>v.scopeCode==='COMBINED')?.metrics.projectDynamicPayback}" v-show="page==='OPTIMIZATION'" :models="session.models" :source-key="props.contextKey+':'+(props.project?.id??'tool')" :input="inputSnapshot" :port="props.ports.optimization??null" :prepare="prepareOptimization"><template v-if="$slots['meter-bar']" #meter-bar><slot name="meter-bar"/></template></CouplingOptimization>
  </div>
  <Teleport :to="overlayTarget??'body'" :disabled="!overlayTarget">
  <WorkspaceSettingsDialog :current-rule="currentRule" :fresh-rule="freshRule" :installed-kw="installedKw" :factory-scope="factoryScope" :meter-ordinal="factoryScope?undefined:meterOrdinal??(project?1:undefined)" :shared-project="sharedProject" :location-locked="!!factoryScope||!!sharedProject&&(meterOrdinal??1)>1" :read-regions="ports.readProjectRegions" :assistant-seed="assistantIntake??null" :load-policy="bill.loadPolicy" :load-schedules="ports.loadSchedules" :single-model="singleModel" :energy-locked="energyLocked" :bill-annual-energy="billAnnualEnergy" :simulated-bill-annual-energy="annualBillUsage?.origin==='SIMULATED'?annualBillUsage.kwh:null" :hide-remove="!!project&&!project.remove" :open="settings!==null" :mode="settings??'PROJECT'" :common="session.common" :project-address="projectAddress" :created-at="project?.createdAt" :models="session.models" :countries="countries" :regions="prepared?.regions??[]" :project-mode="!!project" :busy="settingsBusy||projectBusy" :save-error="settingsError" @remove="project?.remove?.()" @refresh="prepare(true)" @cancel="settings=null" @confirm="applySettings"/>
  <EnergyBillDialog :retain-file="retainProjectFile" :zip-draft="billZipDraft" :workbook-draft="workbookDraft" :metering-point="session.common.meteringPoint??null" :allow-first-meter="allowFirstBillMeter" :recognition="ports.recognition" :country-code="session.common.countryCode" :project-type="session.common.projectType" :prepare-agency="previewBillAgency" :read-spot="previewBillSpot" :safe-power-kw="effectiveCommon.gridImportLimitKw" :simulated-monthly-peaks="monthlyPeaks" :billing="session.common" :open="billOpen" :value="billEditorValue" :energy-preview="visibleBill.months" :sources-loading="reading&&!!session.common.provinceObjectId&&!billEditorValue.touPlan" :tariff-options="billPreview?.tariffOptions??prepared?.tariffOptions??{voltageLevel:[],userCategory:[],userType:[],billingMode:[]}" :tariff-classes="billPreview?.tariffClasses??prepared?.tariffClasses??[]" :spot-nodes="prepared?.spotNodes??[]" @cancel="billOpen=false;billZipDraft=null;workbookDraft=null;workbookOriginals=[]" @confirm="applyBill">
   <template v-if="$slots['meter-management']" #meter-management><slot name="meter-management"/></template>
  </EnergyBillDialog>
  <LoadInputDialog :retain-file="retainProjectFile" :metering-point="session.common.meteringPoint??null" :recognition="ports.recognition" :country-code="session.common.countryCode" :project-type="session.common.projectType" :open="loadOpen" :period="historyPeriod" v-bind="ports.previewLoad?{preview:previewLoad}:{}" @cancel="loadOpen=false" @confirm="adoptLoad"/>
  <SpotPriceInputDialog :retain-file="retainProjectFile" :open="priceOpen" :country-code="session.common.countryCode" :period="historyPeriod" :importer="ports.projectSpotImporter" @cancel="priceOpen=false" @confirm="adoptProjectSpot"/>
  <ClimateImportDialog :retain-file="retainProjectFile" :open="climateOpen" :period="period" @cancel="climateOpen=false" @confirm="adoptClimate"/>
  </Teleport>
 </template>
  <ProjectInputExportDialog v-if="inputExport" :open="inputExportOpen" :disabled="busy||projectBusy||resultsLoading" :labels="[inputExportLabel]"
   :weather-region="regionLabels.join(' / ')" :export-data="exportInputs" @close="inputExportOpen=false"/>
 </section>
</template>
<style scoped>
.coupling-workspace{color:var(--yhc-text,#17394f);padding:1.25rem;min-width:0}.assistant-workspace{padding:0}.workspace-header{display:flex;justify-content:space-between;gap:1rem;align-items:center;margin-bottom:1rem}.workspace-header h1{margin:0;font-size:var(--desktop-font-title)}.workspace-header p{margin:.5rem 0 0;color:var(--yhc-text-muted,#526d80);line-height:1.6}button{font:inherit;min-height:2.75rem;padding:.6rem 1rem;color:inherit;background:var(--yhc-surface,#fff);border:1px solid var(--yhc-line,#cadce8);border-radius:var(--yhc-radius-control,.6rem);cursor:pointer}button:disabled{opacity:.55;cursor:default}button:focus-visible{outline:3px solid var(--yhc-focus-color,#5b9ac8);outline-offset:2px}.error{color:var(--yhc-danger,#b52d36)}[role=status]{color:var(--yhc-text-muted,#526d80)}[role=tabpanel]{min-width:0;scroll-margin-top:1rem}@media(max-width:45rem){.workspace-header{align-items:flex-start;flex-direction:column}.coupling-workspace{padding:.75rem}}

.workspace-actions{display:flex;align-items:center;justify-content:flex-end;gap:.6rem;min-width:0;margin-left:auto;margin-bottom:1rem;flex-wrap:wrap}.workspace-notice{position:relative;display:inline-flex;min-width:0;color:var(--yhc-text-muted,#526d80)}.notice-summary{padding:.35rem .25rem;min-height:2.75rem;border:0;background:transparent;white-space:nowrap;font-size:var(--desktop-font-caption);color:inherit;text-align:left;cursor:help}.notice-error{color:var(--yhc-danger,#b52d36)}.notice-details{position:absolute;z-index:30;top:100%;right:0;width:max-content;max-width:min(32rem,calc(100vw - 3rem));max-height:min(24rem,60vh);overflow:auto;box-sizing:border-box;padding:.8rem 1rem;border:1px solid var(--yhc-line,#cadce8);border-radius:.6rem;background:var(--yhc-surface,#fff);box-shadow:0 .4rem 1.3rem #17394f24;color:var(--yhc-text,#17394f);font-size:var(--desktop-font-caption);line-height:1.65;white-space:normal;overflow-wrap:anywhere}.notice-detail{display:block}.notice-detail+.notice-detail{margin-top:.5rem}@media(max-width:45rem){.workspace-actions{width:100%;justify-content:flex-start;margin-left:0}.notice-details{right:auto;left:0}}
</style>

<style scoped>
.workspace-actions{gap:.25rem}.workspace-icon,.notice-summary.workspace-icon{display:inline-flex;align-items:center;justify-content:center;width:2.75rem;height:2.75rem;min-height:2.75rem;padding:.55rem;border:0;border-radius:.5rem;background:transparent;color:var(--yhc-text-muted,#526d80);cursor:pointer}.workspace-icon:hover,.workspace-icon:focus-visible{background:var(--yhc-surface-tint,#e8f2fa)}.workspace-icon svg{width:1.2rem;height:1.2rem;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}.notice-error .workspace-icon{color:var(--yhc-danger,#b52d36)}.save-state{cursor:help}.sr-only{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}.spinning{animation:workspace-turn 1.4s linear infinite}@keyframes workspace-turn{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinning{animation:none}}
</style>

<style scoped>
.coupling-workspace.project-mode{padding-top:0}
.project-mode .workspace-actions{margin-bottom:0}
</style>

<style scoped>.intake-workspace{padding:0}</style>

<style scoped>
.metric-problem{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 12px;background:#fff6e7;color:#805515;font-size:14px;border-radius:6px;margin-bottom:10px}
.metric-problem button{white-space:nowrap;border:1px solid #cba970;background:#fff;color:#704511;padding:6px 10px;border-radius:5px;cursor:pointer}
</style>
