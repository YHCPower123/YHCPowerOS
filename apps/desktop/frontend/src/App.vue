<script setup lang="ts">
import {assistantBoundary} from './application/assistantIntent';
import {readCapacityInputs} from './application/intakeCapacity';
import {verifiedInterpretation,type SemanticInput} from './application/semanticIntake';
import {archivePlanIntent,archiveRunPlan,type ArchivePlanIntent} from './application/assistantArchivePlan';
import { assistantCanAsk, assistantExplicitLocation, assistantProjectGoal, interruptsAssistantIntake, nonActionableProposal, parentAssistantModel, refusesProposal } from './application/assistantProjectFlow';
import type {CloudProjectLoadState,TemporaryProject} from "./infrastructure/projectFiles";
import {createLatestCloudProjectReader,runCloudProjectAction} from './application/cloudProjectActions';
import { proposalPort, type ProposalEntry } from './features/proposals/proposalModels';
import { projectLibraryCoverage, type ProjectLibraryFilter, type ProjectLibrarySources } from "./application/projectLibrary";
import AccountAccessDialog from "./components/AccountAccessDialog.vue";
import LocalMcpConsent from './components/LocalMcpConsent.vue';
import WechatDemoSignIn from "./features/account/WechatDemoSignIn.vue";
import {demoWechat} from "./features/account/localWechatDemo";
import WorkspacePreviewDialog from "./components/WorkspacePreviewDialog.vue";
import { billFileProblem, billZipMatchesMeter, billZipSelection, isBillArchive, type BillZipBatchConfirmation, type BillZipConfirmation, type BillZipConversationItem, type BillZipMeter, type BillZipReviewData } from "./application/billZipIntake";
import {projectConversationMessage} from './application/projectConversationPresentation';
import {retainWorkbookForAdoption} from './application/workbookSourceAdoption';
import { newProjectBusinessMonth } from './application/projectCreationDefaults';
import { inspectDesktopMeterLoadBatch, isDesktopMeterLoadArchiveCandidate } from "./infrastructure/desktopLoadArchive";
import {readerProblem} from './infrastructure/billReader';
import {reviewText} from './application/billOnline';
import {prepareDesktopMaterial,type DesktopMaterialPreview} from './infrastructure/desktopMaterialPreview';
import {matchCurrentAttachment} from './application/materialAttachmentMatch';
import { openRecognitionSession } from "./application/dataRecognitionPlugin";
import { couplingPeriods } from "./application/couplingPeriods";
import { matchMeterBills, splitMeterInputAttachments, type MeterBillReview, type MeterLoadConfirmation } from "./application/meterLoadIntake";
import type { LoadArchiveBatch, LoadPeriod } from "./application/loadWorkbookImport";
import type { MeterRead } from "./application/projectMeterTotals";
import type {WorkspacePreviewSection} from "./components/workspacePreview";
import LoopbackAccess from "./components/LoopbackAccess.vue";
import {loopbackStatus,type LoopbackStatus} from "./infrastructure/desktopBridge";
import {openLocalMcpBridge,type LocalMcpStatus} from './infrastructure/localMcpBridge';
import {dispatchLocalMcp,sameLocalMcpContext,type LocalMcpContext,type LocalMcpSnapshot} from './application/localMcpWorkflow';
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, provide, ref, shallowRef, shallowReactive, watch } from "vue";
import { CatalogUpdateWorkflow } from './application/catalogUpdateWorkflow';
import { PublicationSync, localSeenStore } from './application/publicationSync';
import { readPublicationHeads, refreshPublishedCopies } from './infrastructure/publicationBridge';
import { models3d } from './infrastructure/models3dBridge';
import { powerLedgerKey, type LedgerRead } from './features/tools/powerLedgerPort';
import { buildPortKey, type BuildPort } from './application/buildRecords';
import { forecastFrom, forecastReaderKey } from './application/postReview';
import { createBuildPort } from './infrastructure/buildRecords';
import { hall, hallPortKey, openHallKey, type HallPort } from './application/projectHall';
import { createHallPort } from './infrastructure/projectHall';
import { projectRecordsKey, type RecordsPort } from './application/projectRecords';
import type { Place } from './features/tools/projectPlaces';
import HallMenu from "./features/hall/HallMenu.vue";
import { SoftwareUpdateWorkflow } from './application/softwareUpdateWorkflow';
import SoftwareUpdatePanel from './features/updates/SoftwareUpdatePanel.vue';
import UpdateNoticeDialog from './features/updates/UpdateNoticeDialog.vue';
import type { UpdateInsideResult } from './application/updateNotice';
import { createSoftwareUpdatePort } from './infrastructure/desktopBridge';
import {createInstalledProjectTariffPort} from './application/installedProjectTariffs';
import {createCatalogQueryPort} from './infrastructure/desktopBridge';
import {CatalogQueryWorkflow,navigationHierarchy,type GeoNavigationView} from './application/catalogQueryWorkflow';
import { openCatalogUpdates, type NativeCatalogUpdates } from './infrastructure/desktopBridge';
import EnergyOverview from "./features/tools/EnergyOverview.vue";
import { signIn as energySignIn, useAccount as useEnergyAccount } from "./features/tools/energyOwner";
import { EnergyWorkspaceSync, type Workspace as EnergyWorkspace } from "./features/tools/energyWorkspace";
import { saved as energyDirectory } from "./features/tools/campusDirectory";
import { isToolPanel } from "./app/desktopNavigation";
import { expertScreens, type ScreenId, type WorkMode } from "./app/screen";
import AppShell from "./components/AppShell.vue";
import ProductLibraryPage from './features/products/ProductLibraryPage.vue';
import ProductAccountPage from './features/account/ProductAccountPage.vue';
import KnowledgeNavigation, { type KnowledgeNavigationEntry } from './features/knowledge/KnowledgeNavigation.vue';
import KnowledgeWorkspace from './features/knowledge/KnowledgeWorkspace.vue';
import AssistantMemory from './features/assistant/AssistantMemory.vue';
import AssistantPage from './features/assistant/AssistantPage.vue';
import ConversationList from './features/assistant/ConversationList.vue';
import { useAssistant } from './features/assistant/useAssistant';
import { useCalculationHost, type CalculationPage } from './features/assistant/useCalculationHost';
import { ActionFault, type Target } from './application/assistant/registry';
import { mainId } from './application/assistant/desk';
import type { KnowledgeCategory } from '../../../../packages/domain/src/platformKnowledge';
import { accountSections, type AccountSection } from './features/account/accountSections';
import TeamPlanPage from './features/account/TeamPlanPage.vue';
import ProductPayment from './features/account/ProductPayment.vue';
import ProjectInputExportDialog,{projectInputExportAccountKey} from './features/coupling/ProjectInputExportDialog.vue';
import {billMaterialInputExport} from './application/billMaterialInputExport';
import {ProductWorkflow} from './application/productWorkflow';
import {visualCatalog} from './application/productPlacement';
import {ProductAccountWorkflow,type ProductAccountStatus} from './application/productAccount';
import {type ProductCategory} from './application/productCatalog';
import {productLibrarySections} from './features/products/productLibraryFilters';
import {createProductPort} from './infrastructure/productBridge';
import {createScenePort} from './infrastructure/sceneBridge';
import {SceneWorkflow} from './application/sceneWorkflow';
import {createSceneMethodsPort} from './infrastructure/sceneMethodsBridge';
import {createScenePreviewPort} from './infrastructure/scenePreviewBridge';
import {createSimulationPreviewDefaultsPort} from './infrastructure/simulationPreviewDefaultsBridge';
import {createWindParametersPort} from './infrastructure/windParametersBridge';
import {createStorageThresholdSettingsPort} from './infrastructure/storageThresholdSettingsBridge';
import {parseStorageThresholdContext,storageThresholdReferenceFromLatest,type StorageThresholdContext,type StorageThresholdValue} from './application/sceneSizingWorkflow';
import {createProductAccountPort} from './infrastructure/productAccountBridge';
import {invokeDesktopCommand} from './infrastructure/desktopBridge';
import {conversationNamesKey,defaultDesktopBrandName,parseDesktopBrand,shownDesktopBrand,type DesktopBrand} from './application/desktopBrand';
import {listen, type UnlistenFn} from '@tauri-apps/api/event';
import {readDesktopBrand,startDesktopBrand, refreshDesktopBrand} from './infrastructure/desktopBridge';
import {conversationAccessCode,conversationAccessPrompt,type ConversationAccessCode} from './application/conversationAccess';
import StartWorkspace from "./components/StartWorkspace.vue";
import AiConversationWorkspace from "./components/AiConversationWorkspace.vue";
import {sameConfirmation} from './application/aiConfirmationPresentation';
import { homeStorageEnergy, requestsHomeStorageProject, storageDiscussionOnly, isStorageAssessmentRequest, storageAssessment, type StorageAssessmentReply } from './application/storageAssessment';
import { resolveProjectAiRegion,projectAiExecutionState } from './application/projectAi';
import {assistantProjectName} from './application/assistantProjectName';
import {manualIntakeValues,manualAreaConflict} from './application/intakeCapacity';
import {isPvAssessmentRequest,pvAutomaticChoices,canConfirmPvProject,pvRecommendedAreaConflict,readPvProjectIntake,needsChargingCount,resolvePvTrialLocation,projectMaterialScope,currentMaterialCommand,canReadProjectMaterial,type AiMaterialProject,type PvProjectIntake,type PvTrialInput} from './application/pvAssistantIntake';
import { isSystemGuideQuestion } from "./application/systemGuide";
import { answerPlatformTariff,isDailyTariffLookup,tariffContextFromDetail,type TariffDetail, type PendingTariffQuestion } from "./application/platformTariffQuestion";
import { defaultHomeInfo, readDesktopHomeInfo } from "./application/homeInfo";
import LoginAnnouncementDialog from './components/LoginAnnouncementDialog.vue';
import { conversationAnswerFailure, interpretationFailure, manualCapacityReviewReply, dailyAssistantProposal, independentConversationWindow, knowledgeOnlyAnswer, requestsKnowledgeAnswer, requestsSiteDesign, type DesktopAiStatus, type HomeAiAnswer, type HomeConversationTurn } from "./application/homeConversation";
import { usePresentationPreference, validAnswerDetail } from "./application/aiPresentationPreference";
import {modificationParameter,type AreaConfirmationChange,type ProjectModificationLink} from './application/projectModification';
import {registerVisualExitGuard} from './infrastructure/visualExitGuards';
import {savedProjectResultSteps} from './application/projectResultHistory';
import {isProjectConsultation,projectAiAnswer,projectAiCards,requestsProjectResume, projectResumeCard, projectAiIntent,projectAiLookup,projectAiPages,projectAiSeed,storageEquipmentLabel,type ProjectAiPage,type ProjectAiSeed,type ProjectAiStep} from './application/projectAi';
import {completeProjectAiQuestion,projectAiNeedsConditions} from './application/projectAiPriority';
import {aiRuleVersionKey,indexedProjectQuestion,projectRelatedQuestions,verifyAiRuleRelease,type AiRuleRelease} from './application/aiRules';
import {storageQuantityCommand,type ProjectParameterChange} from './application/projectParameterEdit';
import {projectProgressDisplay,type ProjectProgress} from './application/projectProgress';
import {modelLabel} from './application/couplingProjection';
import ProjectLibrary from "./components/ProjectLibrary.vue";
import { enquiryHost } from './application/enquiry';
import WebEditionGuide from "./components/WebEditionGuide.vue";
import WebPreviewNotice from "./components/WebPreviewNotice.vue";
import WebSignInDialog from "./components/WebSignInDialog.vue";
import { isWebEdition, simulationScreens, webGuideKey } from "./application/webEdition";
import { expiringSoon } from "./application/webProjects";
import { accessTo, accountAccessKey, asksForSignIn, missingAccess, type PaidTier } from "./application/accountAccess";
import { useAccountAccess } from "./application/useAccountAccess";
import { readAccountAccess } from "./infrastructure/accountAccessBridge";
import AccessGuide from "./components/AccessGuide.vue";
import MembershipDialog from "./features/account/MembershipDialog.vue";
import { membershipKey, type MembershipRequest } from "./application/membership";
import { webProjectsIncomplete, webPublishedEvent, webSessionEvent, webSignInAvailable } from "./infrastructure/webBridge";
import { addProjectFiles, MAX_PROJECT_FILE_BYTES, MAX_PROJECT_FILE_MIB, type CloudProjectState, type MissingProjectFile } from "./infrastructure/projectFiles";
import EsgBasicDataPage from "./features/tools/EsgBasicDataPage.vue";
import {createEsgMarketReferencePort} from './infrastructure/esgMarketReferenceBridge';
import {createStorageRevenueReferencePort} from './infrastructure/storageRevenueReferenceBridge';
import {carbonCatalogKey,factorMonth} from './features/tools/enterpriseCarbon'
import {createCarbonReferencePort} from './infrastructure/provinceCarbonReferenceBridge';
import {createMechanismPricePort} from './infrastructure/mechanismPriceBridge';
import {createDataRecognitionPort} from './infrastructure/dataRecognitionBridge';
import ToolsPage from "./features/tools/ToolsPage.vue";
import OptimizationToolPage from './features/tools/OptimizationToolPage.vue';
import {createOptimizationPluginPort}from './infrastructure/optimizationPluginBridge';
import FinanceToolPage from './features/finance/FinanceToolPage.vue';
import {createFinancialCapabilityPort} from './infrastructure/financialCapabilityBridge';
import CouplingWorkspace from "./features/coupling/CouplingWorkspace.vue";
import ProjectWorkspace from './features/projects/ProjectMeterWorkspace.vue';
import ProjectMeterBar from './features/projects/ProjectMeterBar.vue';
import {completeSingleMeterArchiveLoad,completePerMeterArchiveLoads,perMeterArchiveLoads,hasArchiveLoad,requiresMeasuredLoad} from './application/singleMeterArchiveLoad';
import {readDesktopConversationDraft,writeDesktopConversationDraft} from './application/desktopConversationDraft';
import {meterLabel} from './application/projectMeterTotals';
import {createOptimizationPort} from './application/couplingOptimizationPort';
import {createCouplingResidentPort} from './infrastructure/couplingResidentBridge';
import {createProjectFormalPort,createProjectCouplingPort} from './infrastructure/projectCouplingBridge';
import { builtFacts, builtProjectsKey } from './features/tools/builtProjects';
import { restoreProjectInput } from './application/projectCouplingContract';
import {ProjectCouplingWorkflow} from './application/projectCouplingWorkflow';
import {adoptSimulationTrial} from './application/trialProjectAdoption';
import type {ProjectInputPackageExport} from './application/projectInputWorkbook';
import {saveDesktopInputExport} from './infrastructure/desktopInputExport';
import type {ProjectWorkspaceState} from './application/projectCouplingContract';
import {createProxyTariffRulePort} from './infrastructure/proxyTariffRuleBridge';
import {capacityText} from './application/gridCapacity';
import {createCapacityRulePort,createWeatherSeatPort} from './infrastructure/capacityRuleBridge';
import {createCouplingWorkspacePorts, readCouplingProductionStatistics} from './application/couplingCatalog';
import {createCoupledParameterSuitePort} from './infrastructure/coupledParameterSuiteBridge';
import SceneToolsPage from "./features/tools/SceneToolsPage.vue";
import LoadConfigurationPage from "./features/load-simulation/LoadConfigurationPage.vue";
import {savedLoadTouLocation,savedLoadCountry} from "./application/meterLoadWorkflow";
import {createMeterLoadPort} from "./infrastructure/desktopBridge";
import {createProjectSpotImportPort} from './infrastructure/projectSpotPriceBridge';
import {createSpotPricePort} from "./infrastructure/desktopBridge";
import type {SpotRegionContext} from "./application/spotPriceLibrary";
import WeatherResourcePage from "./features/weather-resource/WeatherResourcePage.vue";
import {createWeatherResourcePort} from "./infrastructure/desktopBridge";
import PriceLibraryPage from "./features/price-library/PriceLibraryPage.vue";
import {createPriceLibraryBrowser,type PriceLibraryBrowserOwner} from './application/priceLibraryAreaNavigation';
import {sameCatalogGeneration} from './application/catalogTypes';
import BasicInfoPage from "./features/basic-info/BasicInfoPage.vue";
import type {ResidentialOverrides} from "./application/residentialTariff";
import ProjectInfoDialog from "./features/basic-info/ProjectInfoDialog.vue";
import SimulationPage from "./features/simulation/SimulationPage.vue";
import CableLossPreview from './features/tools/CableLossPreview.vue';
import PvSimulationToolPage from './features/tools/PvSimulationToolPage.vue';
import StorageSimulationToolPage from './features/tools/StorageSimulationToolPage.vue';
import WindSimulationToolPage from './features/tools/WindSimulationToolPage.vue';
import ChargingSimulationToolPage from './features/tools/ChargingSimulationToolPage.vue';
import DieselSimulationToolPage from './features/tools/DieselSimulationToolPage.vue';
import {createFormalSimulationPort} from './infrastructure/formalSimulationBridge';
import type {ProjectType} from './application/simulationPresets';
import ExpertAuxiliaryPage from "./features/simulation/ExpertAuxiliaryPage.vue";
import { UnassignedDraftWorkflow } from "./application/unassignedDraftWorkflow";
import { ProjectWorkflow, sha256Data } from "./application/projectWorkflow";
import type {ProductRole,SceneProductRecord} from './application/sceneProductMatching';
import type {ProductRecord} from './application/productCatalog';
import {LoadProjectCreation} from './application/loadPolicy';
import {readDefaultLoadPolicy,createLoadConfigurationPort} from './infrastructure/desktopBridge';
import {editionConfiguration, editionCatalogScope, readAcceptanceCatalogScope} from "./application/catalogAccess";
import { asDraftContentV4,type PvAdvancedInputs } from "./application/workingDraft";
import { catalogRegionCountries } from "./application/catalogRegionCountries";
import type { PersonalPriceCopy } from "./application/personalPriceLibrary";
import { startU40PriceTiming,loadInstalledLocalCatalog, loadInstalledGeoCatalog,loadInstalledRetailCatalog,type RetailSelectionCatalog, type CatalogChunk, type VerifiedLocalCatalog, type CatalogResolution } from "./application/catalogTypes";
import { CatalogDistributionClient } from "./infrastructure/catalogDistributionClient";
import { availableCatalogScopes, attachUnassignedDraft, createCatalogDistributionPort, createPersonalPriceLibraryPort, createLocalProject, createProjectDraftPort,
  createUnassignedDraftPort, isNativeDesktop, listLocalProjects, type LocalProject } from "./infrastructure/desktopBridge";

const screen = ref<ScreenId>("start");
const tariffPreview = ref<({ province?: string; city?: string; county?: string; month?: string }&Partial<TariffDetail>) | null>(null);
const priceLibraryVisible = computed(() => screen.value === 'price-library' || tariffPreview.value !== null);
const tariffPreviewPage = ref<{ canLeave: () => boolean } | null>(null);
const tariffPreviewRegion = ref<string | null>(null);
function openTariffPreview(reply: string|TariffDetail) {
  if (screen.value !== 'ai-chat' && screen.value !== 'project-ai') return;
  if(typeof reply!=='string'){
    if(!tariffContextFromDetail(reply,selectedCatalogScope.value)){homeConversationMessage.value='这张电价卡片属于另一个国家或地区，请切换后查看。';return;}
    tariffPreviewRegion.value=null;tariffPreview.value={...reply,dimensions:{...reply.dimensions}};return;
  }
  const match = reply.split('\n',1)[0]?.match(/^([^·。]+) · (\d{4}) 年 (1[0-2]|[1-9]) 月/u);
  const [province, city, county] = match?.[1]?.split(' / ').map(item => item.trim()) ?? [];
  tariffPreviewRegion.value = null;
  tariffPreview.value = match ? {
    ...(province ? {province} : {}), ...(city ? {city} : {}), ...(county ? {county} : {}),
    month: `${match[2]}-${match[3]!.padStart(2,'0')}`,
  } : {};
}
function closeTariffPreview() {
  if (tariffPreviewPage.value?.canLeave() === false) return;
  tariffPreview.value = null;
}
watch(screen, () => { tariffPreview.value = null; });
const accountSection = ref<AccountSection>("overview");
watch(screen, (next) => {
  if (next === "account") accountSection.value = "overview";
}, { flush: "sync" });
const sceneToolTier=ref<'PV'|'STORAGE'|'WIND'|'SCENES'>('SCENES');
const desktopBrand=shownDesktopBrand;
const startBrand=startDesktopBrand();
desktopBrand.value=startBrand??null;
/** What the installed program shows without an account brand: that of its OEM package, or none. */
let installedBrand: DesktopBrand | null = null;
const desktopBrandName = computed(() => desktopBrand.value?.name.trim() || defaultDesktopBrandName);
const EnergyMapPage = defineAsyncComponent(() => import("./features/map/EnergyMapPage.vue"));
const ModelLibraryPage = defineAsyncComponent(() => import("./features/assets3d/ModelLibraryPage.vue"));
const ScenesPage = defineAsyncComponent(() => import("./features/assets3d/ScenesPage.vue"));
const RooftopVisualEntry = defineAsyncComponent(() => import("./features/tools/RooftopVisualEntry.vue"));
const HallPage = defineAsyncComponent(() => import("./features/hall/HallPage.vue"));
import { inspectReceivedSiteDesign,readSiteDesign,receiveSiteDesign,saveSiteDesign, visualScope, type SiteDesign } from "./infrastructure/projectVisuals";
import {decodeCloudSiteDesign,encodeCloudSiteDesign} from './infrastructure/cloudVisualTransfer';
type VisualEditorHandle = { canLeave(): Promise<boolean>; creationSettled(message: string): void };
const rooftopVisualEntry = ref<VisualEditorHandle | null>(null);
const assistantSiteEditor = ref<VisualEditorHandle | null>(null);
const assistantSite = shallowRef<{ accountId: string; epoch: number; id?: string; name?: string; image?: File }>();
let pendingVisualProject: { project: LocalProject; owner: string } | undefined;
const weatherPort=isNativeDesktop()?createWeatherResourcePort():null;
const weatherProjectMessage=ref("");
async function selectWeatherResource(reference:import("./application/weatherResourceWorkflow").WeatherResourceReference){
  if(coupledProjectActive.value)return;
  if(draftLoading.value||draftSaving.value||catalogSelecting.value){weatherProjectMessage.value="正在处理项目资料，请稍后再采用资源。";return;}
  const projectId=activeProject.value?.projectId;
  if(!projectId||projectWorkflow?.projectId!==projectId){weatherProjectMessage.value="请先打开当前项目，再采用资源。";return;}
  try{projectWorkflow.selectWeatherResource(reference);}catch{weatherProjectMessage.value="请先在当前项目中选择相同国家，再保存资源选择。";return;}
  draftDirty.value=true;draftEpoch.value++;draftSaving.value=true;
  try{
    const saved=await projectWorkflow.saveDraft();const pinned=asDraftContentV4(saved.content).weatherResourceReference;
    if(saved.projectId!==projectId||activeProject.value?.projectId!==projectId||!pinned||Object.entries(reference).some(([key,value])=>pinned[key as keyof typeof pinned]!==value))throw new Error("WEATHER_PROJECT_SAVE_RECEIPT_MISMATCH");
    draftPersisted.value=true;draftDirty.value=projectWorkflow.dirty;draftEpoch.value++;
    weatherProjectMessage.value="已保存到当前项目，以后数据更新不会自动改变。";
  }catch(error){weatherProjectMessage.value=String(error).includes("DRAFT_REVISION_CONFLICT")?"保存冲突：另一窗口已更新项目，请重新打开核对；当前修改尚未保存。":"没有保存成功，请检查登录状态后重试，当前内容仍保留。";}
  finally{draftSaving.value=false;}
}
const priceLibraryPage = ref<{ canLeave: () => boolean } | null>(null);
const mode = ref<WorkMode>("ai");
const objective = ref("");
const projectName = ref("");
const nativeDraft = isNativeDesktop();
// The browser edition shares every page. It has an account and online reads, and no local project engine.
const webEdition = !nativeDraft && isWebEdition();
const hosted = nativeDraft || webEdition;
const readerWeatherPort = weatherPort ?? (webEdition ? createWeatherResourcePort() : null);
const productCategory=ref<ProductCategory>('PV_MODULE');
const productSubcategory=ref<string|undefined>();
function chooseProductSection(section:typeof productLibrarySections[number]){productCategory.value=section.category;productSubcategory.value=section.subcategory;}
const productEditorBusy=ref(false),accountBusy=ref(false);
const productCatalogRevision=ref(0);
const optimizationPluginRevision=ref(0);
const productAccountState=ref<ProductAccountStatus>({epoch:0,user:null,connected:false});
const { access: accountAccess, refresh: refreshAccountAccess } = useAccountAccess(productAccountState, hosted ? readAccountAccess : null);
provide(accountAccessKey, accountAccess);
const accessRequest = ref<{ feature: string; need: PaidTier | null } | null>(null);
function askAccess(request: { feature: string; need: PaidTier | null }) {
  if (request.need === "OEM" || request.need === "TEAM_OEM") askMembership({ feature: request.feature, team: request.need === "TEAM_OEM" });
  else accessRequest.value = request;
}
const membershipRequest = shallowRef<MembershipRequest | null>(null);
let membershipAfterSignIn: { request: MembershipRequest; screen: ScreenId; until: number } | null = null;
function askMembership(request: MembershipRequest) { membershipRequest.value = request; }
provide(membershipKey, askMembership);
function signInForMembership() {
  const request = membershipRequest.value;
  membershipAfterSignIn = request && { request, screen: screen.value, until: Date.now() + 600_000 };
  membershipRequest.value = null;
  openWechatSignIn();
}
watch(() => productAccountState.value.connected, connected => {
  const waiting = membershipAfterSignIn;
  if (!connected || !waiting) return;
  membershipAfterSignIn = null;
  if (waiting.screen === screen.value && Date.now() < waiting.until) membershipRequest.value = waiting.request;
});
function membershipOpened() {
  const request = membershipRequest.value;
  membershipRequest.value = null;
  void refreshAccountAccess();
  updateDesktopBrand(true);
  request?.done?.();
}
watch(accountAccess, access => { if (accessTo(access, screen.value).level === "HIDE") void navigate("start"); });
// A purchase is made on these two pages.
watch(screen, (_, left) => { if (left === "account" || left === "team-plan") void refreshAccountAccess(); });
provide(projectInputExportAccountKey, productAccountState);
const cloudProjectState = shallowRef<CloudProjectState | null>(null);
const cloudProjectLoadState=ref<CloudProjectLoadState>('idle');
const refreshCloudProjects=createLatestCloudProjectReader(
 epoch=>invokeDesktopCommand<CloudProjectState>('read_cloud_project_state',{accountEpoch:epoch}),
 ()=>productAccountState.value.epoch,
 state=>{cloudProjectState.value=state;cloudProjectLoadState.value=state?'ready':'error';},
);
const billZipOriginals = new Map<number, File[]>();
const productAccountWorkflow=hosted?shallowReactive(new ProductAccountWorkflow(createProductAccountPort(invokeDesktopCommand))):null;
const productsWorkflow=computed(()=>{void productAccountState.value.epoch;return hosted?new ProductWorkflow(createProductPort(invokeDesktopCommand,priceCountryCode.value)):null;});
provide(visualCatalog,productsWorkflow);
const sceneLibraryWorkflow=computed(()=>{void productAccountState.value.epoch;return nativeDraft?new SceneWorkflow(createScenePort(invokeDesktopCommand,priceCountryCode.value)):null;});
const sceneMethodsPort=computed(()=>{void productAccountState.value.epoch;return hosted?createSceneMethodsPort(invokeDesktopCommand,priceCountryCode.value):null;});
const sceneProfessionalPort=hosted?createScenePreviewPort(invokeDesktopCommand):null;
const pvDefaultPort=computed(()=>{void productAccountState.value.epoch;return hosted?createSimulationPreviewDefaultsPort(invokeDesktopCommand,priceCountryCode.value,'PV'):null;});
const storageDefaultPort=computed(()=>{void productAccountState.value.epoch;return hosted?createSimulationPreviewDefaultsPort(invokeDesktopCommand,priceCountryCode.value,'STORAGE'):null;});
const windDefaultPort=computed(()=>{void productAccountState.value.epoch;return hosted?createSimulationPreviewDefaultsPort(invokeDesktopCommand,priceCountryCode.value,'WIND'):null;});
const chargingDefaultPort=computed(()=>{void productAccountState.value.epoch;return hosted?createSimulationPreviewDefaultsPort(invokeDesktopCommand,priceCountryCode.value,'CHARGING'):null;});
const dieselDefaultPort=computed(()=>{void productAccountState.value.epoch;return hosted?createSimulationPreviewDefaultsPort(invokeDesktopCommand,priceCountryCode.value,'DIESEL'):null;});
const windParametersPort=computed(()=>{void productAccountState.value.epoch;void productCatalogRevision.value;return nativeDraft?createWindParametersPort(invokeDesktopCommand,priceCountryCode.value):null;});
const projectProductRole=ref<ProductRole>('PV_MODULE');
function chooseProjectProductRole(role:ProductRole){projectProductRole.value=role;productCategory.value=role.startsWith('PV_INVERTER')?'PV_INVERTER':role as ProductCategory;productSubcategory.value=undefined;}
watch(productCategory,category=>{if((projectProductRole.value.startsWith('PV_INVERTER')?'PV_INVERTER':projectProductRole.value)!==category)projectProductRole.value=category;});
async function chooseProjectProduct(role:ProductRole,product:ProductRecord){const project=activeProject.value,workflow=productsWorkflow.value;if(coupledProjectActive.value||!project||!workflow||projectWorkflow?.projectId!==project.projectId)return;try{const current=await workflow.selection(product);if(activeProject.value?.projectId!==project.projectId||projectWorkflow.projectId!==project.projectId||productsWorkflow.value!==workflow)return;projectWorkflow.selectProduct(role,current);draftDirty.value=true;draftEpoch.value++;}catch{draftMessage.value='产品已更新或不可选，请重新查看。';}}
function chooseProjectScene(scene:SceneProductRecord){if(coupledProjectActive.value||!activeProject.value||projectWorkflow?.projectId!==activeProject.value.projectId)return;try{projectWorkflow.selectProductScene(scene);draftDirty.value=true;draftEpoch.value++;}catch{draftMessage.value='无法选择此场景，请重新查看。';}}
function removeProjectProduct(role:ProductRole){if(!activeProject.value||projectWorkflow?.projectId!==activeProject.value.projectId)return;projectWorkflow.removeProduct(role);draftDirty.value=true;draftEpoch.value++;}
function productAccountChanged(state:ProductAccountStatus){if(state.epoch>=productAccountState.value.epoch)productAccountState.value=state;}
async function personalProductChanged(){if(!productAccountWorkflow)return;const epoch=productAccountState.value.epoch;await productAccountWorkflow.localSaved(epoch);productAccountChanged(productAccountWorkflow.state);}
watch(()=>productAccountWorkflow?.busy??false,value=>{accountBusy.value=value;});
const loadConfigurationPort=nativeDraft?createLoadConfigurationPort():null;
const meterLoadPort = computed(() => screen.value === "load-analysis" && nativeDraft ? createMeterLoadPort() : null);
const productHttps = import.meta.env.VITE_PRODUCT_HTTPS === "1";
const loopbackAcceptance = productHttps || import.meta.env.VITE_LOOPBACK_ACCEPTANCE === "1";
/** This client creates projects with the published settings of the signed-in account. */
const projectCreation = webEdition || nativeDraft && loopbackAcceptance;
let pendingLoadCreation:{kind:LocalProject['projectKind'];country:string;requestId?:string|undefined;trialGuard?:{current:()=>boolean}|undefined;operation:LoadProjectCreation}|null=null;
const loopbackView = ref<LoopbackStatus | null>(null);
const localWechat = computed(()=>nativeDraft && loopbackAcceptance && (productHttps || loopbackView.value?.environment === 'local' || loopbackView.value?.wechatSignInSupported === true));
const wechatSignInOpen=ref(false);
const connectingProductDirectory=ref(false);
const productDirectoryError=ref('');
const restoringDesktopAccount=ref(false);
const showLocalDirectoryConnect=computed(()=>!restoringDesktopAccount.value&&localWechat.value&&directoryDialogOpen.value&&productAccountState.value.connected&&!wechatSignInOpen.value&&loopbackView.value?.connected!==true);
const showWechatSignIn=computed(()=>!restoringDesktopAccount.value&&localWechat.value&&!showLocalDirectoryConnect.value&&(wechatSignInOpen.value||directoryDialogOpen.value));
let accountExpiryTimer:number|undefined;
let brandCheckTimer: number | undefined;
let unlistenBrand: UnlistenFn | undefined;
let brandListenerClosed = false;
let lastOnlineBrandCheck = 0;
let brandRequest = 0;
function updateDesktopBrand(checkOnline = false) {
  if (!productHttps || !isNativeDesktop()) return;
  const {epoch, connected} = productAccountState.value;
  const request = ++brandRequest;
  const online = connected && (checkOnline || Date.now() - lastOnlineBrandCheck >= 300_000);
  if (online) lastOnlineBrandCheck = Date.now();
  const show = (brand: DesktopBrand | null) => {
    if (request === brandRequest && epoch === productAccountState.value.epoch) {
      desktopBrand.value = brand;
    }
  };
  // The saved answer for this account comes first, so its brand does not wait for the network.
  if (checkOnline) void refreshDesktopBrand(epoch, false).then(show).catch(() => {});
  void refreshDesktopBrand(epoch, online).then(show).catch(() => {});
}
const checkForegroundBrand = () => {
  if (document.visibilityState === 'visible') updateDesktopBrand();
};
watch(() => [productAccountState.value.epoch, productAccountState.value.connected],
  ([epoch], [previousEpoch, wasConnected]) => {
    // Restoring the session at start keeps the brand shown; leaving an account ends it at once.
    if (epoch !== previousEpoch && wasConnected) desktopBrand.value = installedBrand;
    updateDesktopBrand(true);
  });

function applyProductAccount(state:ProductAccountStatus){
  if(state.epoch<productAccountState.value.epoch)return;
  if(productAccountWorkflow)productAccountWorkflow.state=state;
  productAccountChanged(state);
}
watch(productAccountState,(state,prior)=>{
  window.clearTimeout(accountExpiryTimer);
  if(localWechat.value&&prior?.connected&&!state.connected)void readDirectoryStatus();
  if(!localWechat.value||!state.connected||!state.user?.expiresAt)return;
  const delay=Date.parse(state.user.expiresAt)-Date.now();
  if(Number.isFinite(delay))accountExpiryTimer=window.setTimeout(()=>{
    void productAccountWorkflow?.port.status().then(applyProductAccount).catch(()=>{});
  },Math.max(0,delay)+1000);
});
if (productAccountWorkflow) provide(enquiryHost, { account: productAccountState, signIn: () => { appShell.value?.leaveSettings(); openWechatSignIn(); } });
function openWechatSignIn(){
  if(webEdition){directoryDialogOpen.value=true;return;}
  if(!localWechat.value)return;
  productDirectoryError.value='';
  wechatSignInOpen.value=true;
  directoryDialogOpen.value=false;
}
provide(powerLedgerKey,computed<LedgerRead|null>(()=>{
  const {connected,epoch}=productAccountState.value;
  return connected?tail=>invokeDesktopCommand('power_ledger',{accountEpoch:epoch,tail}):null;
}));
provide(projectRecordsKey,computed<RecordsPort|null>(()=>{
  const {connected,epoch}=productAccountState.value;
  return connected?(method,tail='',body)=>invokeDesktopCommand('account_projects',{accountEpoch:epoch,method,tail,body:body??null}):null;
}));
provide(buildPortKey,computed<BuildPort|null>(()=>{
  const {connected,epoch}=productAccountState.value;
  return connected?createBuildPort(epoch):null;
}));
// Only where 项目大厅 shows at all; whether the hall itself opens is the server's answer.
provide(hallPortKey,computed<HallPort|null>(()=>{
  const {connected,epoch}=productAccountState.value;
  return connected&&accessTo(accountAccess.value,'project-hall').level==='USE'?createHallPort(epoch):null;
}));
provide(openHallKey,({listing='',project=null as {id:string;name:string}|null})=>{
  Object.assign(hall,{page:project?'own':'market',listing,project});
  void navigate('project-hall');
});
/** 在这里建项目 on 电力地图: the form of 项目档案 opens in 项目库 with the place filled in. */
const recordPlace=shallowRef<Place|null>(null);
async function buildProjectAt(place:Place){
  recordPlace.value=place;
  await navigate('library');
  if(screen.value!=='library')recordPlace.value=null;
}
// Every account has its own energy-carbon management. The web page shows the layout only and has none.
if(nativeDraft){
  const energySync=new EnergyWorkspaceSync(()=>{
    const {connected,epoch}=productAccountState.value;
    if(!connected)return null;
    const call=(save:{expectedRevision:number;content:unknown}|null)=>invokeDesktopCommand<EnergyWorkspace>('energy_workspace',{accountEpoch:epoch,save});
    return {read:()=>call(null),save:(expectedRevision,content)=>call({expectedRevision,content})};
  });
  watch(()=>productAccountState.value.user?.userId??null,useEnergyAccount,{immediate:true,flush:'sync'});
  watch(localWechat,ready=>{energySignIn.value=ready?()=>{appShell.value?.leaveSettings();openWechatSignIn();}:null;},{immediate:true});
  watch(()=>[productAccountState.value.epoch,productAccountState.value.connected,screen.value==='iot-operations'],()=>{
    if(productAccountState.value.connected)void energySync.run();
  });
  energySync.start();
  onUnmounted(()=>{energySync.stop();energySignIn.value=null;});
}
function closeWechatSignIn(){
  wechatSignInOpen.value=false;
  directoryDialogOpen.value=false;
  aiSignInRequested.value=false;
}
async function wechatSignedIn(state:ProductAccountStatus){
  if(connectingProductDirectory.value)return;
  const keepPage=directoryDialogOpen.value||aiSignInRequested.value||screen.value==='team-plan';
  wechatSignInOpen.value=true;
  applyProductAccount(state);
  if(productAccountWorkflow)productAccountWorkflow.message="";
  if(await connectProductDirectory()){
    closeWechatSignIn();
    if(!keepPage)await navigate('account',true);
  }else{
    wechatSignInOpen.value=false;
    directoryDialogOpen.value=true;
  }
}
async function connectProductDirectory(){
  if(connectingProductDirectory.value||!localWechat.value||!productAccountState.value.connected)return false;
  const accountEpoch=productAccountState.value.epoch;
  connectingProductDirectory.value=true;
  productDirectoryError.value='';
  if(loopbackView.value?.connected)invalidateLoopbackViews();
  try{
    const status=await demoWechat<LoopbackStatus>('connect-directory');
    if(accountEpoch!==productAccountState.value.epoch)return false;
    if(!status.connected)throw new Error('Directory connection not established');
    changedLoopback(status);
    return true;
  }catch{
    productDirectoryError.value='扫码已确认，但项目数据暂时没有载入。请重试连接，无需再次扫码。';
    return false;
  }finally{connectingProductDirectory.value=false;}
}
const knowledgeConnected = computed(() => webEdition ? productAccountState.value.connected : loopbackView.value?.connected === true);
const aiSignInReady = computed(() => loopbackAcceptance ? loopbackView.value?.connected === true : productAccountState.value.connected);
const localDirectoryAccountName = computed(() => localWechat.value && loopbackView.value?.connected === true
  ? loopbackView.value.subjectDisplayName?.trim() || '本机验收账号'
  : null);
const signedInAccountName = computed(() =>
  (productAccountState.value.connected ? productAccountState.value.user?.displayName?.trim() : null)
    || localDirectoryAccountName.value
    || (loopbackAcceptance && aiSignInReady.value ? loopbackView.value?.subjectDisplayName?.trim() : null) || null,
);
provide(conversationNamesKey,computed(()=>({
  user:signedInAccountName.value||'访客',
  assistant:desktopBrandName.value,
})));
const aiSignInRequested = ref(false);
const aiRechargeOpen=ref(false),aiAttachmentReset=ref(0);
function aiSignedOut(){
 aiAttachmentReset.value++;pendingAiLogin=null;homePrompt.value='';projectPrompt.value='';aiAccessCode.value=null;aiRechargeOpen.value=false;
}
function signInFromAiRecharge(){
 retainAiLoginDraft();aiSignInRequested.value=true;aiRechargeOpen.value=false;openWechatSignIn();
}
const aiAccessCode=ref<ConversationAccessCode|null>(null);
const aiAccessPrompt=computed(()=>conversationAccessPrompt(aiAccessCode.value));
let pendingAiLogin:{projectId:string|null;owner:string|null}|null=null;
function retainAiLoginDraft(){
 pendingAiLogin={projectId:conversationProjectId.value,owner:productAccountState.value.user?.userId??null};
}
async function actOnAiAccess(){
 if(aiAccessCode.value==='LOGIN'){
  retainAiLoginDraft();aiSignInRequested.value=true;directoryDialogOpen.value=true;
 }else if(aiAccessCode.value==='TOP_UP'){
  aiRechargeOpen.value=true;
 }
}
watch(aiSignInReady,ready=>{if(ready&&aiAccessCode.value==='LOGIN')aiAccessCode.value=null;});
function requireAiSignIn() {
  if(aiSignInReady.value){
    aiAccessCode.value=null;
    const missing=missingAccess(accountAccess.value,'ai-chat');
    if(missing)askAccess({feature:'AI 对话',need:missing.need});
    return !missing;
  }
  retainAiLoginDraft();
  aiAccessCode.value='LOGIN';
  return false;
}
const projectAccessReady = computed(() => webEdition ? productAccountState.value.connected : !loopbackAcceptance || loopbackView.value?.connected === true);
const directoryDialogOpen = ref(false);
const directoryStatusLoading = ref(false);
const directoryPageBusy = ref(false);
let directoryStatusRequest: Promise<void> | undefined;
watch(() => loopbackView.value?.connected, connected => {
  if (connected) directoryDialogOpen.value = false;
});
const residentialAcceptance = import.meta.env.VITE_RESIDENTIAL_ACCEPTANCE === "1";
const edition = editionConfiguration(import.meta.env.VITE_DESKTOP_EDITION || "cn");
const homeInfo = shallowRef(defaultHomeInfo);
const announcementSessionKey = computed(() =>
  nativeDraft && loopbackView.value?.connected ? String(productAccountState.value.epoch) : null);
watch(screen, (activeScreen, _, onCleanup) => {
  if (activeScreen !== "start") return;
  let active = true;
  onCleanup(() => { active = false; });
  void readDesktopHomeInfo(edition.defaultCountry).then(
    value => { if (active) homeInfo.value = value; },
    () => {},
  );
}, { immediate: true });
const draftWorkflow = nativeDraft ? new UnassignedDraftWorkflow(createUnassignedDraftPort(), undefined, edition.defaultCountry) : null;
let projectWorkflow = hosted ? new ProjectWorkflow(createProjectDraftPort(), undefined, edition.defaultCountry) : null;
const projectWorkspace=ref<InstanceType<typeof ProjectWorkspace>|null>(null),newlyCreatedProjectId=ref<string|null>(null);
const coupledProjectActive = computed(() => {
  void draftEpoch.value;
  const project = activeProject.value;
  if (!project) return false;
  return project.workspaceKind === "COUPLED" || (
    projectWorkflow?.projectId === project.projectId &&
    projectWorkflow.content.schemaVersion === 4 &&
    Boolean(projectWorkflow.content.couplingWorkspace)
  );
});
const catalogClient = nativeDraft ? new CatalogDistributionClient(createCatalogDistributionPort(), residentialAcceptance ? undefined : "business-1") : null;
const personalPricePort = nativeDraft ? createPersonalPriceLibraryPort() : null;
const spotPricePort = computed(() => (priceLibraryVisible.value || ['ai-chat','start','scene-tools','pv-simulation-tool','storage-simulation-tool','wind-simulation-tool','charging-simulation-tool','simulation','coupling-workspace','project-workspace'].includes(screen.value)) && nativeDraft ? createSpotPricePort() : null);
const spotRegionContext=shallowRef<SpotRegionContext|null>(null);
let spotRegionEpoch=0;
function clearSpotRegions(){spotRegionEpoch++;spotRegionContext.value=null;}
async function loadSpotRegions(){
  const port=spotPricePort.value;if(!port?.regions)return;
  const ticket=++spotRegionEpoch,country=priceCountryCode.value;
  const scope={countryCode:country,scopeType:selectedCatalogScope.value?.scopeType??'GLOBAL' as const,ownerOemId:selectedCatalogScope.value?.ownerOemId??null,featureCodes:['REALTIME_TARIFF']};
  try{
    const context=await port.regions({source:'platform',countryCode:country,scope});
    if(ticket!==spotRegionEpoch||!priceLibraryVisible.value||country!==priceCountryCode.value)return;
    if(context&&(context.countryCode!==country||context.scopeType!==scope.scopeType||context.ownerOemId!==scope.ownerOemId))throw Error('SPOT_REGION_SCOPE_MISMATCH');
    spotRegionContext.value=context;
    if(!priceRegions.value.some(r=>r.id===priceRegionId.value))priceRegionId.value=priceRegions.value[0]?.id??'';
  }catch{if(ticket===spotRegionEpoch)spotRegionContext.value=null;}
}
const personalCopies = ref<PersonalPriceCopy[]>([]);
const personalMessage = ref("");
const activeProject = ref<LocalProject | null>(null);
const projectProposalEntry = shallowRef<ProposalEntry|null>(null);
const projectOpeningStartedAt=ref<number|undefined>();
const projects = ref<Array<LocalProject & { displayName?: string }>>([]);
// The new conversations, as long as the admin offers them and the user did not go back to the old page.
const assistantOffered = ref(false), assistantOld = ref(false), assistantDraft = ref('');
const assistantCalculations = computed(() => projects.value.filter(project => project.workspaceKind === 'COUPLED' && !project.bundledSample && !project.desktopOnly)
  .map(project => ({ id: project.projectId, name: project.displayName || '未命名项目', savedAt: project.savedAt ?? null })));
const calculationPage = ref<InstanceType<typeof ProjectWorkspace> | null>(null);
const calculationHost = useCalculationHost({ project: id => projects.value.find(row => row.projectId === id), saved: () => refreshProjects(), epoch: () => productAccountState.value.epoch,
  shown: id => activeProject.value?.projectId === id && !!projectWorkspace.value });
watch(calculationPage, page => { calculationHost.page.value = page; });
const calculationJob = calculationHost.job;
const assistant = useAssistant({
  epoch: computed(() => assistantOffered.value && productAccountState.value.connected ? productAccountState.value.epoch : null),
  access: accountAccess, account: computed(() => productAccountState.value.user?.userId ?? null), calculations: assistantCalculations,
  records: computed<RecordsPort|null>(() => {
    const {connected,epoch}=productAccountState.value;
    return connected?(method,tail='',body)=>invokeDesktopCommand('account_projects',{accountEpoch:epoch,method,tail,body:body??null}):null;
  }),
  async createCalculation(seed) {
    // Made behind the conversation: with the last argument the project is not opened.
    const epoch = productAccountState.value.epoch, created = await createProject('SINGLE_ENTERPRISE', { ...seed, temporaryName: false }, undefined, undefined, undefined, () => productAccountState.value.epoch === epoch);
    if (!created) throw new ActionFault(projectMessage.value || '测算项目暂未创建，请重试。');
    return created.projectId;
  },
  prepareCalculation: (...args) => calculationHost.prepare(...args), runCalculation: (...args) => calculationHost.run(...args), country: () => edition.defaultCountry,
});
const assistantShown = computed(() => !!assistant.desk.value && !assistantOld.value && (screen.value === 'start' || screen.value === 'ai-chat'));
async function openAssistantTarget(target: Target) {
  if (target.to === 'CONVERSATION') await assistant.select(`p:${target.project}`);
  else if (target.to === 'CALCULATION') await openProject(target.project, 'project-workspace');
  else if (target.to === 'PROPOSAL') await openProject(target.project, 'project-workspace', { templateId: '', proposalId: target.proposal });
  else if (target.to === 'ARTICLE') await openKnowledgeCitation(target.citation);
  else await navigate(target.screen);
}
async function openAssistantMemory() { await navigate('account'); if (screen.value === 'account') accountSection.value = 'memory'; }
async function startAssistantProject() { await assistant.select(mainId); assistantDraft.value = ''; await nextTick(); assistantDraft.value = '新建一个项目：'; }
const libraryFilter = ref<ProjectLibraryFilter>("ALL");
const appShell = ref<InstanceType<typeof AppShell> | null>(null);
const knowledgeWorkspace = ref<InstanceType<typeof KnowledgeWorkspace> | null>(null);
const teamPlanReturn = ref<"library" | "knowledge">("library");
const teamPayment = ref<InstanceType<typeof ProductPayment> | null>(null);
const knowledgeNavigation = shallowRef<{ categories: KnowledgeCategory[]; entries: KnowledgeNavigationEntry[] }>({ categories: [], entries: [] });
const knowledgeCategory = ref("");
const knowledgeArticle = ref("");
const knowledgeCitation = shallowRef<import("./application/homeConversation").AiCitation | null>(null);

function updateKnowledgeNavigation(categories: KnowledgeCategory[], entries: KnowledgeNavigationEntry[]) {
  knowledgeNavigation.value = { categories, entries };
  if (!categories.some(row => row.id === knowledgeCategory.value)) knowledgeCategory.value = "";
}

function selectKnowledgeCategory(id: string) {
  knowledgeCategory.value = id;
  knowledgeWorkspace.value?.browse();
  appShell.value?.scrollWorkspaceToTop();
}

function selectKnowledgeArticle(id: string) {
  knowledgeWorkspace.value?.openArticle(id);
  appShell.value?.scrollWorkspaceToTop();
}
async function openKnowledgeCitation(citation: import("./application/homeConversation").AiCitation) {
  await navigate("knowledge");
  if (screen.value === "knowledge") knowledgeCitation.value = citation;
}
async function openCloudProjectPlans() {
  await navigate("account");
  if (screen.value === "account") selectAccountSection("version");
}
function updateKnowledgeArticle(id: string) {
  knowledgeArticle.value = id;
  if (id) appShell.value?.scrollWorkspaceToTop();
}
function selectAccountSection(next: AccountSection) {
  if (next === accountSection.value || accountBusy.value || directoryPageBusy.value) return;
  accountSection.value = next;
  appShell.value?.scrollWorkspaceToTop();
}
const verifiedCatalog = shallowRef<VerifiedLocalCatalog | null>(null);
const priceLibraryBrowser=computed<PriceLibraryBrowserOwner|null>(()=>verifiedCatalog.value
  ?{catalog:verifiedCatalog.value,browser:createPriceLibraryBrowser(verifiedCatalog.value)}:null);
const localGeoCatalog = shallowRef<CatalogChunk | null>(null);
const localGeoNavigation=shallowRef<GeoNavigationView|null>(null);
const regionSeats=shallowRef<Readonly<Record<string,string>>>({});
const installedRetailCatalog=shallowRef<RetailSelectionCatalog|null>(null);
const catalogStatus = ref("PENDING");
const catalogMessage = ref("");
const priceCountryCode = ref(edition.defaultCountry);
const priceRegionId = ref("");
const priceRegionCatalog = computed(() => localGeoCatalog.value||verifiedCatalog.value
 ?catalogRegionCountries(localGeoCatalog.value?.records??verifiedCatalog.value?.['geo-grid'].records??[]):navigationHierarchy(localGeoNavigation.value));
const selectedCatalogScope = ref<import("./application/catalogTypes").CatalogContentScope | null>(null);
const localAgencyCatalog=nativeDraft?new CatalogQueryWorkflow(createCatalogQueryPort(true)):null;
const nativeCatalogQueryPort=hosted?createCatalogQueryPort():null;
const nativeCatalogQueryWorkflow=nativeCatalogQueryPort?new CatalogQueryWorkflow(nativeCatalogQueryPort):null;
const budgetThresholdPortFactory=computed(()=>{void productAccountState.value.epoch;
 return nativeDraft?(context:StorageThresholdContext)=>createStorageThresholdSettingsPort(invokeDesktopCommand,context):null;});
const expertQueryPort=computed(()=>!residentialAcceptance&&nativeCatalogQueryPort&&selectedCatalogScope.value
  && (!loopbackAcceptance||loopbackView.value?.connected)
  // An unread verified installation is not proof of missing catalog data.
  && (!priceGeoCatalog.value||verifiedCatalog.value)?nativeCatalogQueryPort:null);
// After a publication the open price page reads again; until then it shows what this browser kept.
const publishedPrices=ref(0);
function readPublishedPrices(event:Event){
 const contents=(event as CustomEvent<string[]>).detail;
 if(['regions','tou','proxy-tariffs','residential','rules'].some(name=>contents.includes(name)))publishedPrices.value++;
}
const priceLibraryQueryPort=computed(()=>publishedPrices.value&&expertQueryPort.value?{...expertQueryPort.value}:expertQueryPort.value);
const priceGeoCatalog=computed<import('./application/catalogTypes').GeoSelectionCatalog|null>(()=>{
 const state=catalogClient?.state;if(!state)return null;
 return localGeoCatalog.value&&(state.status==='READY'||state.status==='OFFLINE')
  ?{packageId:state.packageId,formalRevision:state.formalRevision,...(state.projection?{projection:state.projection}:{}),
    ...(state.contentScope?{contentScope:state.contentScope}:{}),regionSeats:regionSeats.value,'geo-grid':localGeoCatalog.value}:null;
});
const priceQueryYears=computed(()=>{
 // The client itself is not reactive: read again once the installed package is open.
 void catalogStatus.value;void localGeoCatalog.value;
 const state=catalogClient?.state;
 return state&&(state.status==='READY'||state.status==='OFFLINE')?state.queryYears??[]:[];
});
const priceInstalledClient=computed(()=>priceGeoCatalog.value&&catalogClient?.supportsSelectionReads
 &&(!loopbackAcceptance||loopbackView.value?.connected)?catalogClient:null);
let catalogSyncPending:Promise<void>|undefined;
async function projectTariffGeo(){
 const loading=catalogSyncPending;
 if(loading)await loading;
 if(catalogSyncPending&&catalogSyncPending!==loading)await catalogSyncPending;
 if(catalogClient?.state.status==='FAILED')throw Error(catalogClient.state.reason);
 return priceGeoCatalog.value;
}
const installedProjectCatalog=productHttps&&catalogClient?.supportsSelectionReads&&nativeCatalogQueryPort
 ?new CatalogQueryWorkflow(createInstalledProjectTariffPort(catalogClient,projectTariffGeo,nativeCatalogQueryPort)):null;
const installedProjectAgency=productHttps&&catalogClient?.supportsSelectionReads
 ?new CatalogQueryWorkflow(createInstalledProjectTariffPort(catalogClient,projectTariffGeo,createCatalogQueryPort(true))):null;
// The AI entry uses the same installed reader/resolver as the original library.
// Only a genuinely absent installation delegates to the scoped native query.
const installedAiCatalog=catalogClient?.supportsSelectionReads&&nativeCatalogQueryPort
 ?new CatalogQueryWorkflow(createInstalledProjectTariffPort(catalogClient,projectTariffGeo,nativeCatalogQueryPort)):nativeCatalogQueryWorkflow;
function resetClassifiedTariffReads(){
 nativeCatalogQueryWorkflow?.reset();
 installedProjectCatalog?.reset();
 installedProjectAgency?.reset();
  installedAiCatalog?.reset();
}
const authorizedScopes = ref<import("./application/catalogTypes").CatalogContentScope[]>([]);
const updateDriver = shallowRef<NativeCatalogUpdates | null>(null);
const updateWorkflow = shallowRef<CatalogUpdateWorkflow | null>(null);
const updateBusy = ref(false);
const updateMessage = ref('');
// Track the scheduled checks as well as the user-initiated update run.
const updateChecking = ref(false);
const updateApplying = ref(false);
const updateRunFinished = ref(false);
const updateAppliedCategories = ref<string[]>([]);
const updateFailure = ref<'check' | 'apply' | null>(null);
const updatePanelOpen = ref(false);
const softwareUpdate = shallowReactive(new SoftwareUpdateWorkflow(createSoftwareUpdatePort()));
const updateHasPending = computed(() => Boolean(updateWorkflow.value?.changedCategories.length));
const updateIconBusy = computed(() => updateBusy.value || updateChecking.value || softwareUpdate.busy);
const updateFailed = computed(() => Boolean(updateFailure.value || updateWorkflow.value?.lastError || softwareUpdate.lastError));
const updateIconState = computed(() => updateIconBusy.value ? 'checking'
  : updateFailed.value ? 'failed'
  : softwareUpdate.downloaded ? 'restart' // downloaded is not installed yet, so never a check mark
  : updateHasPending.value || softwareUpdate.status === 'available' ? 'available'
  : updateRunFinished.value ? 'current' : 'unchecked');
const softwareDownloadPercent = computed(() => {
  const progress = softwareUpdate.progress;
  return softwareUpdate.status === 'downloading' && progress
    ? Math.floor(progress.downloadedBytes / progress.totalBytes * 100) : null;
});
const updateIconLabel = computed(() => {
  if (softwareUpdate.status === 'installing') return '正在重启升级';
  if (softwareDownloadPercent.value === 100) return '正在验证软件更新';
  if (softwareDownloadPercent.value !== null) return `正在下载软件更新 ${softwareDownloadPercent.value}%`;
  if (updateApplying.value) return '正在更新数据';
  if (updateIconBusy.value) return '正在检查更新';
  if (updateIconState.value === 'failed') return '更新遇到问题，点击查看并重试';
  if (updateIconState.value === 'restart') return '新版本已下载，还没有安装。点击后选“重启升级”';
  if (updateIconState.value === 'current') {
    return updateAppliedCategories.value.length ? '更新完成，点击查看结果' : '检查完成，点击查看结果';
  }
  if (updateIconState.value === 'available') return '有更新，点击开始';
  return '检查并更新';
});
const updateDataMessage = computed(() => updateMessage.value || updateWorkflow.value?.lastError
  || (updateAppliedCategories.value.length ? '数据已更新。' : updateRunFinished.value ? '当前没有可用的数据更新。' : ''));
function activateCatalogUpdateIcon() {
  if (updateIconBusy.value) return;
  if (['current', 'failed', 'restart'].includes(updateIconState.value)) {
    updatePanelOpen.value = true;
  } else {
    void runUpdates();
  }
}
async function closeUpdatePanel() {
  updatePanelOpen.value = false;
  await nextTick();
  document.querySelector<HTMLElement>('[data-action="open-updates"]')?.focus();
}
async function installSoftware() {
  if (!updateIconBusy.value) await softwareUpdate.installNow();
}
const showUpdateNotice = productHttps && isNativeDesktop();
const updateNoticeSettled = ref(!showUpdateNotice);
/** True as soon as `done` holds, false when that takes too long. */
function waitFor(done: () => boolean, milliseconds = 60_000): Promise<boolean> {
  return new Promise(resolve => {
    let timer = 0;
    const stop = watch(done, value => {
      if (!value) return;
      window.clearTimeout(timer);
      resolve(true);
      void nextTick(() => stop());
    }, { immediate: true });
    if (!done()) timer = window.setTimeout(() => { stop(); resolve(false); }, milliseconds);
  });
}
/** Does for the announced version what the update icon does: check, download, then offer the restart. */
async function updateSoftwareInside(version: string): Promise<UpdateInsideResult> {
  if (!canInstallSoftwareUpdate.value) return 'page';
  // The notice appears right after the start, often before the session and its update channel are open.
  await waitFor(() => !directoryStatusLoading.value && !restoringDesktopAccount.value && !connectingProductDirectory.value);
  if (!loopbackView.value?.connected) return 'signIn';
  if (!selectedCatalogScope.value && !catalogSyncPending) void syncCatalog();
  await waitFor(() => Boolean(selectedCatalogScope.value) || catalogStatus.value === 'FAILED' && !catalogSyncPending);
  const scope = selectedCatalogScope.value;
  if (!scope || !canUpdateCatalog.value) return 'failed';
  if (!updateDriver.value && !updateBusy.value) {
    updateScopeKey = '';
    void ensureCatalogUpdates(scope);
  }
  await waitFor(() => Boolean(updateDriver.value) || !updateBusy.value);
  const context = updateDriver.value?.context;
  if (!context) return 'failed';
  const known = softwareUpdate.candidate?.version === version && ['available', 'downloaded'].includes(softwareUpdate.status);
  // Anything else known is from before this version was published.
  if (softwareUpdate.status !== 'downloading' && !known && !await softwareUpdate.checkNow(context)) return 'failed';
  if (!softwareUpdate.candidate && !softwareUpdate.lastError) return 'failed';
  void softwareUpdate.downloadNow();
  return 'started';
}
const weatherCatalogUpdate = shallowRef<{countryCode:string;revision:number}|null>(null);
const loadCatalogUpdate = shallowRef<{countryCode:string;revision:number}|null>(null);
const coupledParameterRevision=ref(0);
let updateEpoch = 0;
let updateScopeKey = '';
const canInstallSoftwareUpdate = computed(() => productHttps
  ? import.meta.env.VITE_PRODUCT_SOFTWARE_UPDATE === '1'
  : loopbackAcceptance && loopbackView.value?.environment === 'local');
const canUpdateCatalog = computed(() => nativeDraft && loopbackView.value?.connected &&
  (productHttps || canInstallSoftwareUpdate.value) && Boolean(selectedCatalogScope.value));
// After a publication in the admin, this computer updates by itself; nobody has to click.
// The library is ready without network; the own models follow the signed-in account.
void models3d.start();
watch(()=>{const {connected,epoch,user}=productAccountState.value;return connected&&user?`${epoch}:${user.userId}`:'';},()=>{
  const {connected,epoch,user}=productAccountState.value;
  void models3d.useAccount(connected&&user?{userId:user.userId,epoch}:null);
},{immediate:true});
let publicationSync: PublicationSync | null = null;
const wakePublicationSync = () => { if (document.visibilityState !== 'hidden') publicationSync?.wake(); };
async function applyPublished(changed: string[]): Promise<boolean> {
  const workflow = updateWorkflow.value, scope = selectedCatalogScope.value;
  if (!workflow || !scope || !canUpdateCatalog.value || updateIconBusy.value) return false;
  const epoch = updateEpoch;
  updateBusy.value = true; updateMessage.value = ''; updateFailure.value = null;
  try {
    await workflow.checkNow();
    if (epoch !== updateEpoch || workflow.lastError) return false;
    await applyCatalogUpdates();
    if (epoch !== updateEpoch) return false;
    await refreshPublishedCopies(changed, scope.countryCode, productAccountState.value.epoch);
    if (epoch !== updateEpoch) return false;
    updateRunFinished.value = true;
    return !updateFailure.value && !workflow.changedCategories.length;
  } finally {
    if (epoch === updateEpoch) updateBusy.value = false;
  }
}
function clearCatalogUpdates() {
  publicationSync?.stop(); publicationSync = null;
  updateEpoch++; updateScopeKey = ''; updateWorkflow.value?.logout();
  updateWorkflow.value = null; updateDriver.value = null; updateBusy.value = false; updateMessage.value = '';
  updateChecking.value = false; updateApplying.value = false; updateFailure.value = null;
  updateRunFinished.value = false; updateAppliedCategories.value = [];
  updatePanelOpen.value = false; softwareUpdate.logout();
}
async function ensureCatalogUpdates(scope: import('./application/catalogTypes').CatalogContentScope) {
  if (!canUpdateCatalog.value) return;
  const key = JSON.stringify(scope);
  if (updateScopeKey === key) return;
  clearCatalogUpdates(); updateScopeKey = key;
  const epoch = updateEpoch;
  updateBusy.value = true;
  try {
    const driver = await openCatalogUpdates(scope);
    if (epoch !== updateEpoch || !canUpdateCatalog.value) return;
    const workflow = shallowReactive(new CatalogUpdateWorkflow({
      readState: context => driver.port.readState(context),
      async check(context) {
        if (epoch === updateEpoch) updateChecking.value = true;
        try { return await driver.port.check(context); }
        catch (error) {
          if (epoch === updateEpoch) updateChecking.value = false;
          throw error;
        }
      },
      async commitSuccess(context, result, checkedAtMs) {
        try {
          await driver.port.commitSuccess(context, result, checkedAtMs);
        } finally { if (epoch === updateEpoch) updateChecking.value = false; }
      },
    },canInstallSoftwareUpdate.value ? softwareUpdate : undefined));
    updateDriver.value = driver; updateWorkflow.value = workflow;
    await workflow.onLogin(driver.context);
  } catch {
    if (epoch === updateEpoch) { updateMessage.value = '检查失败，请稍后重试。'; updateFailure.value = 'check'; }
  } finally { if (epoch === updateEpoch) updateBusy.value = false; }
  const driver = updateDriver.value;
  if (epoch !== updateEpoch || !driver || !updateWorkflow.value) return;
  publicationSync = new PublicationSync(() => readPublicationHeads(), applyPublished, localSeenStore(driver.context.key));
  publicationSync.start();
}
async function runUpdates() {
  const scope = selectedCatalogScope.value;
  if (!canUpdateCatalog.value || !scope || updateIconBusy.value) return;
  if (!updateDriver.value) {
    const keepPanelOpen = updatePanelOpen.value;
    updateScopeKey = '';
    const preparation = ensureCatalogUpdates(scope);
    const preparingEpoch = updateEpoch;
    updatePanelOpen.value = keepPanelOpen;
    await preparation;
    if (preparingEpoch !== updateEpoch) return;
  }
  const workflow = updateWorkflow.value;
  if (!workflow) return;
  const epoch = updateEpoch;
  if (!updateFailed.value) updateAppliedCategories.value = [];
  updateBusy.value = true; updateMessage.value = ''; updateFailure.value = null;
  try {
    await workflow.checkNow();
    if (epoch !== updateEpoch) return;
    await Promise.all([
      workflow.lastError ? undefined : applyCatalogUpdates(),
      softwareUpdate.status === 'available' ? softwareUpdate.downloadNow() : undefined,
    ]);
    if (epoch === updateEpoch) updateRunFinished.value = true;
  } finally {
    if (epoch === updateEpoch) updateBusy.value = false;
  }
}
async function applyCatalogUpdates() {
  const driver = updateDriver.value, workflow = updateWorkflow.value;
  if (!driver || !workflow || !workflow.changedCategories.length) return;
  const epoch = updateEpoch, countryCode=selectedCatalogScope.value?.countryCode;
  updateApplying.value = true;
  try {
    const applied=await driver.apply();
    if (epoch !== updateEpoch) return;
    workflow.changedCategories = [...applied.changedCategories];
    if(applied.methodSupport!==undefined)workflow.methodSupport=applied.methodSupport;
    updateAppliedCategories.value = [...new Set([...updateAppliedCategories.value, ...applied.appliedCategories])];
    updateFailure.value = applied.failure || applied.changedCategories.length ? 'apply' : null;
    if (applied.failure) console.warn('catalog update failed', applied.failure.code);
    updateMessage.value = applied.failure
      ?`${applied.appliedCategories.length?'部分数据已更新，其余数据更新失败，请重试。':'更新失败，请稍后重试。'}`
      :applied.changedCategories.length?'部分数据已更新，其余数据仍待更新。':applied.appliedCategories.length?'数据已更新。':'当前没有待更新的数据。';
    if(countryCode&&applied.appliedCategories.includes('WEATHER_RESOURCE'))
      weatherCatalogUpdate.value={countryCode,revision:(weatherCatalogUpdate.value?.revision??0)+1};
    if(countryCode&&applied.appliedCategories.includes('LOAD_POLICY'))
      loadCatalogUpdate.value={countryCode,revision:(loadCatalogUpdate.value?.revision??0)+1};
    if(applied.appliedCategories.includes('PRODUCT_CATALOG'))productCatalogRevision.value++;
    if(applied.appliedCategories.includes('OPTIMIZATION_ANALYSIS_PLUGIN')){optimizationPluginRevision.value++;if(!applied.failure)updateMessage.value='寻优分析已更新，可以直接开始。';}
    if(applied.appliedCategories.some(category=>['COUPLED_PARAMETER_SUITE','MECHANISM_PRICE','ESG_MARKET_REFERENCE','FINANCIAL_CALCULATION_PLUGIN'].includes(category))){coupledParameterRevision.value++;if(!applied.failure)updateMessage.value='数据已更新；已打开项目保留原参数，可在项目中点击“更新采用参数”。';}
    if(!applied.failure&&applied.appliedCategories.length&&applied.appliedCategories.every(category=>category==='PROXY_TARIFF_RULE'))updateMessage.value='分时电价算法已更新，已有项目不变。';
    if(applied.appliedCategories.some(category=>!['WEATHER_RESOURCE','LOAD_POLICY','PRODUCT_CATALOG','COUPLED_PARAMETER_SUITE','MECHANISM_PRICE','ESG_MARKET_REFERENCE','PROXY_TARIFF_RULE','OPTIMIZATION_ANALYSIS_PLUGIN','FINANCIAL_CALCULATION_PLUGIN'].includes(category)))await syncCatalog();
  } catch (error) {
    if (epoch === updateEpoch) {
      console.warn('catalog update failed', String(error));
      updateMessage.value = `数据更新失败，请稍后重试。`;
      updateFailure.value = 'apply';
    }
  } finally { if (epoch === updateEpoch) updateApplying.value = false; }
}
const esgMarketPort=computed(()=>{void productAccountState.value.epoch;return createEsgMarketReferencePort(invokeDesktopCommand,priceCountryCode.value);});
const storageRevenuePort=computed(()=>{void productAccountState.value.epoch;return createStorageRevenueReferencePort(invokeDesktopCommand,priceCountryCode.value);});
const esgCarbonPort=computed(()=>{void productAccountState.value.epoch;return createCarbonReferencePort(invokeDesktopCommand,priceCountryCode.value);});
const esgMechanismPort=computed(()=>{void productAccountState.value.epoch;return createMechanismPricePort(invokeDesktopCommand,priceCountryCode.value);});
const priceCountries = computed(() => [...new Set([edition.defaultCountry, ...authorizedScopes.value.map(s => s.countryCode)])]
  .map(code => ({code, label: priceRegionCatalog.value.countries.find(c => c.code === code)?.label ?? code})));
const priceRegions = computed(() => {
  const regions=priceRegionCatalog.value.regionsByCountry[priceCountryCode.value]??[];
  if(regions.length)return regions;
  return spotRegionContext.value?.countryCode===priceCountryCode.value
    ?spotRegionContext.value.regions.filter(r=>r.level==='PROVINCE').map(r=>({id:r.id,label:r.name})).sort((a,b)=>a.label.localeCompare(b.label,'zh-CN')):[];
});
provide(carbonCatalogKey,computed(()=>{
 const country=priceCountryCode.value,epoch=productAccountState.value.epoch
 const sameScope=()=>priceCountryCode.value===country&&productAccountState.value.epoch===epoch
 // Opening local device settings must not start a native account request.
 // Fetch only inside the explicit catalog action, with its own error handling.
 const port={async read(regionObjectId:string){
  if(!sameScope())throw Error('PROVINCE_CARBON_SCOPE_INVALID')
  const data=await createCarbonReferencePort(invokeDesktopCommand,country).read(regionObjectId)
  if(!sameScope())throw Error('PROVINCE_CARBON_SCOPE_INVALID')
  return data
 }}
 return {country,port,async regions(){
  const scope=selectedCatalogScope.value
  if(!nativeCatalogQueryWorkflow||!scope||scope.countryCode!==country)return priceRegions.value
  const geo=await nativeCatalogQueryWorkflow.navigation(scope,factorMonth(Date.now()/1000))
  return geo.response.regions.filter(r=>r.level==='PROVINCE').map(r=>({id:r.regionObjectId,label:r.displayName}))
 }}
}))
watch(()=>[priceLibraryVisible.value,priceCountryCode.value],()=>{
  clearSpotRegions();if(priceLibraryVisible.value)void loadSpotRegions();
});
const priceLibraryProps = computed(() => ({
  installedClient: priceInstalledClient.value,
  catalogBrowser: priceInstalledClient.value ? null : priceLibraryBrowser.value,
  retailCatalog: priceInstalledClient.value ? null : installedRetailCatalog.value,
  geoNavigation: localGeoNavigation.value, queryYears: priceQueryYears.value, geoCatalog: priceGeoCatalog.value,
  queryPort: priceLibraryQueryPort.value, queryScope: selectedCatalogScope.value, spotRegionContext: spotRegionContext.value,
  catalog: priceInstalledClient.value ? null : verifiedCatalog.value, catalogStatus: catalogStatus.value, catalogNotice: catalogMessage.value,
  countryCode: priceCountryCode.value, priceRegions: priceRegions.value, personalPort: personalPricePort, spotPort: spotPricePort.value,
}));
const tariffPreviewRegionId = computed(() => tariffPreviewRegion.value
  ?? tariffPreview.value?.provinceId ?? (tariffPreview.value?.province ? priceRegions.value.find(region => region.label === tariffPreview.value?.province)?.id ?? '' : priceRegionId.value));
function changePriceCountry(code: string) {
  if (!priceCountries.value.some(country => country.code === code) || code === priceCountryCode.value) return;
  if (priceLibraryPage.value && !priceLibraryPage.value.canLeave()) return;
  clearCatalogUpdates();
  selectedCatalogScope.value = null;
  priceCountryCode.value = code;
  localGeoCatalog.value = null;localGeoNavigation.value=null;resetClassifiedTariffReads();
  verifiedCatalog.value = null;
  catalogStatus.value = "PENDING";
  void syncCatalog();
  priceRegionId.value = priceRegions.value[0]?.id ?? "";
}
function changeCatalogScope(key: string) {
  const scope=authorizedScopes.value.find(scope => JSON.stringify(scope) === key);
  if (!scope || scope.countryCode !== priceCountryCode.value) return;
  clearCatalogUpdates();
  selectedCatalogScope.value = scope; verifiedCatalog.value = null; catalogStatus.value = "PENDING";
  localGeoCatalog.value = null;localGeoNavigation.value=null;resetClassifiedTariffReads();
  clearSpotRegions();if(priceLibraryVisible.value)void loadSpotRegions();
  void syncCatalog();
}
function changePriceRegion(id: string) {
  if (id && !priceRegions.value.some(region => region.id === id)) return;
  priceRegionId.value = id;
}
const projectMessage = ref("");
const attachMessage = ref("");
const dialogOpen = ref(false);
let projectOpenRequestKey = 0;
let projectListRequestKey = 0;
let projectReturn: {screen: ScreenId; mode: WorkMode} = {screen: "start", mode: "ai"};
const draftEpoch = ref(0);
const draftLoading = ref(nativeDraft);
const draftSaving = ref(false);
const catalogSelecting = ref(false);
const homePrompt = ref<string | null>(null);
const projectPrompt = ref("");
const independentIntake=shallowRef<{token:string;epoch:number;source:AiMaterialProject|null;baseTurnId?:number;confirmationTurnId?:number}|null>(null);
const conversationProjectId = computed(() => !independentIntake.value && screen.value === "project-ai" ? activeProject.value?.projectId ?? null : null);
let materialGeneration=0;
const materialContext=()=>independentIntake.value?'NEW:'+independentIntake.value.token:'PROJECT:'+(conversationProjectId.value??'GENERAL');
type PendingMaterial={id:string;epoch:number;context:string;source:AiMaterialProject|null;siteImage?:File;text:string;preferred?:'CURRENT'|'NEW';files?:File[];accept?:()=>void;message?:string;prepared?:DesktopMaterialPreview;archiveIntent?:ArchivePlanIntent};
const pendingMaterial=shallowRef<PendingMaterial|null>(null);
let newMaterialConfirmation:{epoch:number;materialId:string;turnId:number}|null=null;
type QueuedMaterial={material:PendingMaterial;target:string|null;context:string;generation:number;error?:string};
const materialQueue=shallowRef<QueuedMaterial|null>(null);
/** Sent from the start page and still being read: the conversation shows it, and keeps it when the reading fails. */
const arrivingMaterial=shallowRef<{id:string;epoch:number;text:string;files:File[];error:string}|null>(null);
const visibleArrivingMaterial=computed(()=>{
 const arriving=arrivingMaterial.value;
 return arriving&&arriving.epoch===productAccountState.value.epoch&&!conversationProjectId.value
  ?{id:arriving.id,text:arriving.text,files:arriving.files.map(file=>file.name||'粘贴的附件'),error:arriving.error}:null;
});
function retryArrivingMaterial(){
 const arriving=arrivingMaterial.value;
 if(arriving?.error&&!zipReading.value)void inspectBillArchives(arriving.files,()=>{},false,undefined,arriving.text);
}
function cancelArrivingMaterial(){
 const arriving=arrivingMaterial.value;
 if(!arriving?.error)return;
 arrivingMaterial.value=null;homeConversationMessage.value='';
 if(!homeObjective.value)updateHomeComposerDraft(arriving.text);
}
const visibleMaterialQueue=computed(()=>{
 const queued=materialQueue.value;
 return queued&&queued.material.epoch===productAccountState.value.epoch&&queued.generation===materialGeneration&&queued.context===materialContext()&&queued.target===conversationProjectId.value?queued:null;
});
const materialHandling=ref(false);
const queuedArchiveId=ref<number|null>(null);
let materialRouteIntent:{id:string;target:string|null;epoch:number;intermediate?:string|null}|null=null;
let materialCreationIntent:{id:string;epoch:number;generation:number;projectId:string}|null=null;
type MaterialCreationReceipt={requestId:string;project?:LocalProject};
const materialCreationReceipts=new Map<string,{epoch:number;context:string;receipt:MaterialCreationReceipt}>();
type MaterialCreationAction={id:string;epoch:number;generation:number;context:string;receipt:MaterialCreationReceipt;bind:(id:string,context:string,generation:number)=>void};
const currentMaterialAction=(action:MaterialCreationAction)=>action.epoch===productAccountState.value.epoch&&action.generation===materialGeneration&&action.context===materialContext();
function materialCreationAction(id:string,bind:MaterialCreationAction['bind']):MaterialCreationAction{
 const epoch=productAccountState.value.epoch,context=materialContext();
 let entry=materialCreationReceipts.get(id);
 if(!entry||entry.epoch!==epoch||entry.context!==context){entry={epoch,context,receipt:{requestId:crypto.randomUUID()}};materialCreationReceipts.set(id,entry);}
 return {id,bind,epoch,generation:materialGeneration,context,receipt:entry.receipt};
}
const materialRouting=ref(false);
const materialHintRows=shallowRef<{epoch:number;rows:LocalProject[]}|null>(null);
const materialHintsLoading=ref(false),materialHintsMessage=ref('');
const materialProjects=computed<AiMaterialProject[]>(()=>projectAccessReady.value?projects.value.filter(p=>p.projectKind==='SINGLE_ENTERPRISE'&&!p.bundledSample).map(p=>{
 const hints=materialHintRows.value?.epoch===productAccountState.value.epoch?materialHintRows.value.rows.find(row=>row.projectId===p.projectId&&row.savedAt===p.savedAt)?.materialHints:null;
 return {id:p.projectId,name:p.displayName||'未命名项目',region:p.summary?.region??'',createdAt:p.createdAt,...(hints?.address?{address:hints.address}:{}),...(hints?.meterNumber?{meterNumber:hints.meterNumber}:{})};
}):[]);
function prepareMaterialRequest(text:string,preferred?:'CURRENT'|'NEW',files?:File[],accept?:()=>void,siteImage?:File,prepared?:DesktopMaterialPreview,archiveIntent?:ArchivePlanIntent){
 newMaterialConfirmation=null;arrivingMaterial.value=null;
 materialGeneration++;
  materialQueue.value=null;
 const source=materialProjects.value.find(p=>p.id===conversationProjectId.value)??null;
 pendingParameterEdit.value=null;pendingParameterQuestion.value=null;
  pendingMaterial.value={id:crypto.randomUUID(),epoch:productAccountState.value.epoch,context:materialContext(),source,text,...(siteImage?{siteImage}:{}),...(preferred?{preferred}:{}),...(files?{files}:{}),...(accept?{accept}:{}),...(prepared?{prepared}:{}),...(archiveIntent?{archiveIntent}:{})};
 materialHintsLoading.value=false;materialHintsMessage.value='';
 if(screen.value==='start'){mode.value='ai';screen.value='ai-chat';}
 return pendingMaterial.value;
}
async function queueExplicitNewMaterial(text:string,files?:File[],accept?:()=>void,prepared?:DesktopMaterialPreview,archiveIntent?:ArchivePlanIntent){
 prepareMaterialRequest(text,'NEW',files,accept,undefined,prepared,archiveIntent);
 await confirmMaterialDestination({kind:'NEW'});
}
function askMaterialOwnership(text:string,preferred?:'CURRENT'|'NEW',files?:File[],accept?:()=>void,siteImage?:File,prepared?:DesktopMaterialPreview){
 const request=prepareMaterialRequest(text,preferred,files,accept,siteImage,prepared);
 materialHintsLoading.value=true;materialHintsMessage.value='';
 void listLocalProjects('MATERIAL_HINTS').then(rows=>{
  if(pendingMaterial.value?.id===request.id&&productAccountState.value.epoch===request.epoch&&request.context===materialContext())materialHintRows.value={epoch:request.epoch,rows};
 }).catch(()=>{if(pendingMaterial.value?.id===request.id)materialHintsMessage.value='已保存地址暂未读取；可按项目名称、已提供地区或列表手选。';}).finally(()=>{if(pendingMaterial.value?.id===request.id)materialHintsLoading.value=false;});
}
function cancelIndependentIntake(){
 newMaterialConfirmation=null;
 materialGeneration++;
 resetNewMaterialCandidates();materialQueue.value=null;pendingMaterial.value=null;independentIntake.value=null;
}
function cancelMaterialOwnership(){newMaterialConfirmation=null;materialGeneration++;pendingMaterial.value=null;}
function resetNewMaterialCandidates(){
 pvClarification.value=null;pvTrial.value=null;aiIntake.value=null;storageClarification.value=null;pendingStorageProject.value=null;trialSaveMessage.value='';pvProjectPhase.value='CHOICE';
 for(const item of billZipItems.value.filter(item=>item.projectId===null)){billZipOriginals.delete(item.id);batchLoadSetups.delete(item.id);billZipMaterialTokens.delete(item.id);}
 billZipItems.value=billZipItems.value.filter(item=>item.projectId!==null);
}
async function confirmMaterialDestination(destination:{kind:'CURRENT'|'EXISTING'|'NEW';projectId?:string}){
 const material=pendingMaterial.value;
 if(!material||materialRouting.value||material.epoch!==productAccountState.value.epoch||material.context!==materialContext())return;
 const target=destination.kind==='NEW'?null:destination.kind==='CURRENT'?material.source?.id:destination.projectId;
 if(target===undefined||target!==null&&!materialProjects.value.some(p=>p.id===target)){pendingMaterial.value={...material,message:'目标已不可访问，请重新选择。'};return;}
 const generation=materialGeneration;
  const bound=assistantBoundary(material.text,material.files?'ATTACHMENT':'DAILY');
  if(bound.target==='NEW'&&target!==null||bound.excludeCurrent&&target===material.source?.id||bound.excludeNew&&target===null&&!bound.exportOnly||bound.readOnly)return;
  const confirmation=newMaterialConfirmation;newMaterialConfirmation=null;
 materialRouting.value=true;materialRouteIntent={id:material.id,target,epoch:material.epoch};
 const valid=()=>generation===materialGeneration&&material.epoch===productAccountState.value.epoch;
 try{
  if(target===null){
   resetNewMaterialCandidates();pendingMaterial.value=null;
    independentIntake.value={token:material.id,epoch:material.epoch,source:material.source??independentIntake.value?.source??null,
     ...(confirmation?.epoch===material.epoch&&confirmation.materialId===material.id?{confirmationTurnId:confirmation.turnId}:{})};
   materialQueue.value={material,target:null,context:materialContext(),generation};
  }else{
   if(conversationProjectId.value!==target){materialRouteIntent.intermediate=activeProject.value?.projectId??null;independentIntake.value=null;delete materialRouteIntent.intermediate;await openProject(target,'project-ai');}
   if(!valid())return;
   if(conversationProjectId.value!==target){pendingMaterial.value={...material,context:materialContext(),source:materialProjects.value.find(p=>p.id===conversationProjectId.value)??null,message:'尚未打开目标项目，资料仍保留。请重试或取消。'};return;}
   pendingMaterial.value=null;materialQueue.value={material,target,context:materialContext(),generation};
  }
 }finally{if(materialRouteIntent?.id===material.id){materialRouteIntent=null;materialRouting.value=false;}}
}
function retryQueuedMaterial(id:string){
 const queued=visibleMaterialQueue.value;if(!queued||queued.material.id!==id||queued.generation!==materialGeneration||materialHandling.value)return;
  materialQueue.value=null;askMaterialOwnership(queued.material.text,undefined,queued.material.files,queued.material.accept,queued.material.siteImage,
   // Nothing was read of it: read it again instead of repeating the same answer.
   queued.material.prepared?.data.meters.length||queued.material.prepared?.excelContent?queued.material.prepared:undefined);
}
function cancelQueuedMaterial(id:string){if(visibleMaterialQueue.value?.material.id===id&&!materialHandling.value){materialGeneration++;materialQueue.value=null;}}
function conversationTurns(turns:HomeConversationTurn[]){
 const origin=independentIntake.value,from=origin?.baseTurnId;
 if(origin&&from===undefined)return [];
 const visible=origin?independentConversationWindow(turns,from,origin.confirmationTurnId):turns;
 return aiSignInReady.value?visible:withoutKnowledgeAnswers(visible);
}
watch([conversationProjectId,()=>productAccountState.value.epoch],([id,epoch])=>{
 const intended=materialRouting.value&&materialRouteIntent?.epoch===epoch&&(materialRouteIntent.target===id||materialRouteIntent.intermediate===id)
  ||materialCreationIntent?.projectId===id&&materialCreationIntent.epoch===epoch&&materialCreationIntent.generation===materialGeneration;
 if(!intended){materialGeneration++;materialQueue.value=null;pvTrial.value=null;pvClarification.value=null;trialSaveMessage.value='';if(pendingMaterial.value?.context!==materialContext())pendingMaterial.value=null;}
 if(pendingMaterial.value?.epoch!==epoch)pendingMaterial.value=null;
 if(newMaterialConfirmation?.epoch!==epoch)newMaterialConfirmation=null;
 if(materialQueue.value?.material.epoch!==epoch)materialQueue.value=null;
},{flush:'sync'});
watch([()=>activeProject.value?.projectId,()=>productAccountState.value.epoch],([id,epoch],previous)=>{
 const origin=independentIntake.value;
 if(origin&&(origin.epoch!==epoch||previous&&id!==previous[0]))independentIntake.value=null;
 if(pendingMaterial.value?.epoch!==epoch)pendingMaterial.value=null;
},{flush:'sync'});

const chatDetail = usePresentationPreference(
  computed(() => productAccountState.value.user?.userId ?? null),
  computed(() => conversationProjectId.value ? 'PROJECT_CHAT' : 'GENERAL_CHAT'),
  validAnswerDetail,
);
const { available: chatDetailAvailable, state: chatDetailState, temporary: temporaryChatDetail,
  suggestion: suggestedChatDetail } = chatDetail;
const inConversation = () => screen.value === "ai-chat" || screen.value === "project-ai";
const conversationArgs = (accountEpoch: number, projectId: string | null) => projectId ? { accountEpoch, projectId } : { accountEpoch };
const homeConversation = ref<HomeConversationTurn[]>([]);
const homeConversationLoading = ref(false);
const homeConversationSending = ref(false);
const homeConversationMessage = ref("");
const homeAiAvailable = ref(false);
const homeProjectSuggestion = ref<number | null>(null);
const aiIntake = ref<ProjectAiSeed|null>(null);
const pvClarification = shallowRef<{value:PvProjectIntake;epoch:number;goal:ReturnType<typeof assistantProjectGoal>;rounds:number;directoryFailed?:boolean}|null>(null);
const pvTrial = shallowRef<{id:string; input:PvTrialInput; goal:ReturnType<typeof assistantProjectGoal>; rounds:number;manualCapacityReview?:boolean;useAreaTier?:boolean;pvTier?:string;dailyTurnId?:number|undefined}|null>(null);
const trialSaveMessage = ref('');
const pvProjectPhase=ref<'CHOICE'|'CAPACITY'>('CHOICE');
const aiTemporaryProjectName=shallowRef<{id:string;epoch:number;name:string}|null>(null);
const pvIntakeWorkspace=ref<InstanceType<typeof CouplingWorkspace>|null>(null);
const pvActionBusy=ref(false);
const pvAreaApplying=ref(false);
const pvVisibleIntake=computed<PvProjectIntake|null>(()=>pvTrial.value?{models:pvTrial.value.input.models??['PV'],energy:pvTrial.value.input.energy,...(pvTrial.value.input.settings?{settings:pvTrial.value.input.settings}:{})}:pvClarification.value?.value??null);
const pvTrialState=computed(()=>pvIntakeWorkspace.value?.assistantStatus()??null);
const pvManual=computed(()=>manualIntakeValues(pvTrial.value?.input.models??[],pvTrial.value?.input.settings?.modelInputs));
const pvAutoChoices=computed(()=>{
 const trial=pvTrial.value,state=pvTrialState.value;
 return trial&&state?pvAutomaticChoices(trial.input.models??['PV'],state.capacityGroups??[],trial.useAreaTier===true,state.preparedNonCapacityModels,trial.pvTier,pvManual.value):null;
});
const pvIntakeMessage=computed(()=>{
 const trial=pvTrial.value,state=pvTrialState.value;
 return trialSaveMessage.value||(
  trial?.goal==='PROPOSAL'&&trial.useAreaTier&&!pvAreaApplying.value&&!pvActionBusy.value&&state&&
  !state.busy&&!state.recommendation?.busy&&(state.ready||state.capacityChoiceReady)&&
  !pvAutoChoices.value?
  '已保留确认的可用面积，暂未找到能采用的推荐容量。可重试生成方案，不用重新发送资料。':'');
});
const pvIntakeAttempts=new Set<string>();
const pvQuestionLimit=computed(()=>{
 const trial=pvTrial.value;
 if(!trial)return !assistantCanAsk(pvClarification.value?.rounds??0);
 const state=pvTrialState.value;
 return parentAssistantModel(trial.input.models)&&!assistantCanAsk(trial.rounds)&&(trial.goal===null&&!trial.manualCapacityReview||state?.requiredPvTilt===true||
   !!manualAreaConflict(state?.capacityGroups??[],pvManual.value)||!trial.useAreaTier&&!pvAutoChoices.value&&!!pvRecommendedAreaConflict(state?.capacityGroups??[],{},pvManual.value));
});
watch([pvTrial,pvTrialState,pvProjectPhase,homeConversationSending,draftSaving,pvActionBusy,pvAreaApplying],()=>{
 const trial=pvTrial.value,workspace=pvIntakeWorkspace.value,state=pvTrialState.value;
 if(!trial?.goal||!workspace||homeConversationSending.value||draftSaving.value||pvActionBusy.value||pvAreaApplying.value||conversationProjectId.value)return;
 if(trial.goal==='EXPORT'){
   const key=trial.id+':export';if(pvIntakeAttempts.has(key))return;
   pvIntakeAttempts.add(key);workspace.openInputExport();return;
 }
 if(pvProjectPhase.value!=='CAPACITY'||!state||state.busy||state.recommendation?.busy||state.requiredPvTilt||pvIntakeAttempts.has(trial.id))return;
 const choices=pvAutoChoices.value;
 if(!(state.ready||state.capacityChoiceReady)||choices===null)return;
 pvIntakeAttempts.add(trial.id);void confirmPvProject(choices,pvManual.value);
},{flush:'post'});
async function openPvCapacityReview(){
 const owner=pvTrial.value,epoch=productAccountState.value.epoch,generation=conversationGeneration;
 if(!owner||owner.goal!==null||pvProjectPhase.value!=='CHOICE'||pvActionBusy.value||draftSaving.value||homeConversationSending.value||conversationProjectId.value||!parentAssistantModel(owner.input.models))return;
 const current=()=>pvTrial.value===owner&&productAccountState.value.epoch===epoch&&conversationGeneration===generation&&inConversation()&&!conversationProjectId.value;
 pvActionBusy.value=true;trialSaveMessage.value='';
 try{
  // Record this actual user action through the existing owner-scoped receipt mechanism.
  // Opening review only reads recommendations; project writes still require its submit.
  const message='查看/调整推荐档位';
  const turns=await invokeDesktopCommand<HomeConversationTurn[]>('append_home_conversation',{...conversationArgs(epoch,null),message,localAnswer:manualCapacityReviewReply,localTrialProposal:true});
  if(!current())return;
  const turn=turns.at(-1);if(turn?.message!==message||!turn.assistant?.dailyTrialPending)throw Error('REVIEW_NOT_RECORDED');
  const digest=await sha256Data({intent:'DAILY_TRIAL',owner:productAccountState.value.user?.userId??'LOCAL',turnId:turn.id});
  if(!current())return;
  const trial={...owner,id:`${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-8${digest.slice(17,20)}-${digest.slice(20,32)}`,dailyTurnId:turn.id,manualCapacityReview:true};
  homeConversation.value=conversationTurns(turns);pvTrial.value=trial;pvProjectPhase.value='CAPACITY';
  await nextTick();
  if(pvTrial.value===trial&&productAccountState.value.epoch===epoch&&conversationGeneration===generation&&inConversation()&&!conversationProjectId.value)void pvIntakeWorkspace.value?.prepareAssistantRecommendations();
 }catch{if(current())trialSaveMessage.value='暂时无法打开推荐容量，已提供资料保留，请重试。';}
 finally{pvActionBusy.value=false;}
}
function choosePvBranch(kind:'EXPORT'|'CREATE'){
 if(!pvTrial.value||pvActionBusy.value||draftSaving.value)return;
 trialSaveMessage.value='';
 if(kind==='EXPORT')pvIntakeWorkspace.value?.openInputExport();
 else{
  const trial=pvTrial.value;
  if(!assistantCanAsk(trial.rounds))return;
  pvTrial.value={...trial,goal:parentAssistantModel(trial.input.models)?'PROPOSAL':null,rounds:trial.rounds+1};
  pvProjectPhase.value='CAPACITY';void pvIntakeWorkspace.value?.prepareAssistantRecommendations();
 }
}
const pendingAreaConfirmation=shallowRef<{turnId:number;originTurnId:number;epoch:number;after:string}|null>(null);
function answerPvArea(areaM2:string,applied:(ok:boolean)=>void,pvTier?:string){
 const owner=pvTrial.value;
 if(!owner||pvAreaApplying.value||!assistantCanAsk(owner.rounds)){applied(false);return;}
 // Preparation can publish its ready state before the async area acknowledgement.
 // Hold auto-dispatch until the area choice and question budget are committed.
 pvAreaApplying.value=true;
 let areaAdopted=false;const confirmation=pendingAreaConfirmation.value;
 void changePvArea(areaM2,ok=>{
  areaAdopted=ok&&pvTrial.value===owner;
  if(ok&&pvTrial.value===owner)pvTrial.value={...owner,rounds:owner.rounds+1,useAreaTier:true,...(pvTier?{pvTier}:{})};
  applied(ok&&pvTrial.value?.id===owner.id);
 }).then(async()=>{
  if(areaAdopted&&confirmation&&confirmation===pendingAreaConfirmation.value&&confirmation.originTurnId===owner.dailyTurnId&&confirmation.epoch===productAccountState.value.epoch&&confirmation.after===areaM2){
   try{const answer=await invokeDesktopCommand<HomeAiAnswer>('acknowledge_intake_modification',{accountEpoch:confirmation.epoch,turnId:confirmation.turnId});homeConversation.value=homeConversation.value.map(turn=>turn.id===confirmation.turnId?{...turn,assistant:answer}:turn);}catch{/* Missing UI receipt must not change the accepted engineering input. */}
  }
  if(pendingAreaConfirmation.value===confirmation)pendingAreaConfirmation.value=null;
 }).catch(()=>applied(false)).finally(()=>{pvAreaApplying.value=false;});
}
function completePvInputs(value:string){
 if(!pvTrial.value||pvProjectPhase.value!=='CAPACITY'||pvActionBusy.value||draftSaving.value)return;
 trialSaveMessage.value='';
 const trial=pvTrial.value;
 if(!assistantCanAsk(trial.rounds))return;
 if(!pvIntakeWorkspace.value?.completeIntakeInputs(value))trialSaveMessage.value='当前资料已变化，请重新读取推荐。';
 else pvTrial.value={...trial,rounds:trial.rounds+1};
}
async function changePvArea(areaM2:string,applied:(ok:boolean)=>void){
 const epoch=productAccountState.value.epoch,owner=pvTrial.value?.id;
 const ok=!!owner&&pvProjectPhase.value==='CAPACITY'&&!pvActionBusy.value&&!draftSaving.value&&!conversationProjectId.value&&await pvIntakeWorkspace.value?.updateIntakeArea(areaM2)===true&&owner===pvTrial.value?.id&&epoch===productAccountState.value.epoch;
 if(owner!==pvTrial.value?.id||epoch!==productAccountState.value.epoch){applied(false);return;}
 if(!ok)trialSaveMessage.value='可用面积暂未更新，请核对当前资料后重试。';
 applied(ok);
}
async function confirmPvProject(choices:Partial<Record<import('./application/couplingTypes').ModelCode,string>>,manual:Partial<Record<import('./application/couplingTypes').ModelCode,string>>={}){
 if(!pvTrial.value||pvProjectPhase.value!=='CAPACITY'||pvActionBusy.value||draftSaving.value||conversationProjectId.value)return;
 const owner=pvTrial.value,epoch=productAccountState.value.epoch,generation=materialGeneration,context=materialContext(),phase=pvProjectPhase.value,workspace=pvIntakeWorkspace.value;
 const current=()=>owner===pvTrial.value&&epoch===productAccountState.value.epoch&&generation===materialGeneration&&context===materialContext()&&phase===pvProjectPhase.value&&workspace===pvIntakeWorkspace.value&&!conversationProjectId.value&&inConversation();
 pvActionBusy.value=true;
 try{
  const state=await workspace?.prepareIntakeProject(choices,manual);
  if(!current())return;
  if(!state){trialSaveMessage.value='当前资料或推荐尚不能采用，请核对缺项后重新读取；素材仍保留。';return;}
  await savePvTrial(state);
 }finally{pvActionBusy.value=false;}
}
const saveInputPackage:ProjectInputPackageExport=async(data,current,maxPoints)=>{
 const {epoch,user,connected}=productAccountState.value;
 if(!user||!connected)throw Error('请登录并连接账户后验证导出权益。');
 const isCurrent=()=>current()&&productAccountState.value.epoch===epoch&&productAccountState.value.user?.userId===user.userId;
 const {renderProjectInputPackage}=await import('./application/projectInputWorkbook');
 const bytes=await renderProjectInputPackage(data);
 if(!isCurrent())throw Error('项目或账户已改变，本次未导出。');
 const project=data.meters[0]?.identity.name.replace(/[<>:"/\\|?*\u0000-\u001f]/gu,'-').trim().slice(0,40).replace(/[ .]+$/u,'');
 const name=[project,'基础数据'].filter(Boolean).join('-')+'.zip';
 const encoded=btoa(String.fromCharCode(...new TextEncoder().encode(name)));
 return saveDesktopInputExport(epoch,new Uint8Array(bytes).buffer,{
  'x-yhc-export-name':encoded,
  'x-yhc-export-max-points':String(maxPoints),
  'x-yhc-export-weather':String(data.weather!==null),
 });
};
const materialInputExport=shallowRef<{id:number;epoch:number;generation:number;context:string;data:import('./application/projectInputWorkbook').ProjectInputPackageData}|null>(null);
function openMaterialInputExport(id:number,confirmation:BillZipBatchConfirmation){
 const item=visibleBillZipItems.value.find(row=>row.id===id);
 if(item?.phase!=='ready'||item.projectId!==null||zipReading.value||draftSaving.value||!requireAiSignIn())return;
 try{materialInputExport.value={id,epoch:productAccountState.value.epoch,generation:materialGeneration,context:materialContext(),data:billMaterialInputExport(item.data,confirmation)};}
 catch(reason){updateBillZipItem({...item,error:reason instanceof Error?reason.message:'资料尚未核对完整，请先查看资料。'});}
}
async function exportMaterialInputs(current:()=>boolean,maxPoints:import('./application/projectInputWorkbook').ProjectInputExportPoints){
 const request=materialInputExport.value;
 const valid=()=>!!request&&request===materialInputExport.value&&request.epoch===productAccountState.value.epoch&&request.generation===materialGeneration&&request.context===materialContext()&&visibleBillZipItems.value.some(row=>row.id===request.id&&row.phase==='ready');
 if(!request||!valid())throw Error('资料或账户已变化，请返回当前资料重新导出。');
 return saveInputPackage(request.data,()=>current()&&valid(),maxPoints);
}
function retryPvTrial(){
 if(pvClarification.value?.directoryFailed&&!homeConversationSending.value){
  void sendHomeMessage(undefined,'重试');return;
 }
 const trial=pvTrial.value;
 if(trial?.goal==='PROPOSAL'&&pvIntakeMessage.value&&!pvActionBusy.value&&!draftSaving.value){
  const state=pvTrialState.value;
  const choices=pvAutoChoices.value;
  if(state&&(state.ready||state.capacityChoiceReady)&&choices!==null){
   void confirmPvProject(choices,pvManual.value);return;
  }
 }
 void pvIntakeWorkspace.value?.retryIntake();
}
function closePvTrial() { if (!draftSaving.value) { pvTrial.value=null; trialSaveMessage.value=''; } }
async function savePvTrial(state:ProjectWorkspaceState) {
  const trial=pvTrial.value;
  if (!trial || draftSaving.value || !inConversation() || conversationProjectId.value) return;
  trialSaveMessage.value='';
  if (!projectCreation||!projectAccessReady.value) { trialSaveMessage.value='请先登录并联网，再建立项目。'; return; }
  projectMessage.value='';
  const epoch=productAccountState.value.epoch,generation=materialGeneration,context=materialContext();
  const current=()=>productAccountState.value.epoch===epoch&&pvTrial.value?.id===trial.id&&materialGeneration===generation&&materialContext()===context&&inConversation()&&!conversationProjectId.value;
  const created=await createProject('SINGLE_ENTERPRISE', undefined, undefined, {id:trial.id,state,epoch,ai:true,temporaryName:!trial.input.settings?.name,current,dailyTurnId:trial.dailyTurnId});
  if (pvTrial.value!==trial) return;
  if (created&&activeProject.value?.projectId===created.projectId) closePvTrial();
  else trialSaveMessage.value=projectMessage.value||'未完成建项，当前初测资料仍保留。';
}
const storageClarification = shallowRef<{
  text:string; reply:StorageAssessmentReply; epoch:number; turnId:number;
  field:'MODEL'|'ENERGY'|'PERIOD'|'LOCATION'|'DEVICE'; period:'ANNUAL'|'MONTHLY'|undefined;
}|null>(null);
const pendingStorageProject = shallowRef<{seed:ProjectAiSeed; epoch:number; text:string}|null>(null);
const billZipItems = shallowRef<BillZipConversationItem[]>([]);
const billZipMaterialTokens=new Map<number,string>();
const projectSteps = shallowRef<Record<string,readonly ProjectAiStep[]>>({});
let timelineOrder=0;
const visibleProjectSteps = computed(()=>{
  const included = new Set(visibleBillZipItems.value.flatMap(item=>
    item.phase==='load-result' ? item.result.meters.map(meter=>meter.version) : []));
  const restored=savedProjectResultSteps(homeConversation.value,conversationProjectId.value??'');
  const bound=new Set(restored.map(step=>step.resultVersion));
  return [...restored,...(projectSteps.value[conversationProjectId.value??'']??[])
    .filter(step=>!bound.has(step.resultVersion))]
    .filter(step=>!step.resultVersion||!included.has(step.resultVersion));
});
function addProjectStep(projectId:string,step:Omit<ProjectAiStep,'after'>,after=homeConversation.value.at(-1)?.id??null){
  const steps=projectSteps.value[projectId]??[];
  const existing=steps.find(item=>item.id===step.id);
  if(existing){
    const installations=step.installations;
    if(existing.installations===undefined&&installations)projectSteps.value={...projectSteps.value,[projectId]:steps.map(item=>item===existing?{...item,installations:installations.map(row=>({...row}))}:item)};
    return;
  }
  projectSteps.value={...projectSteps.value,[projectId]:[...steps,{...step,after,order:++timelineOrder}]};
}
const visibleBillZipItems = computed(() => aiSignInReady.value
  ? billZipItems.value.filter(item => item.projectId === conversationProjectId.value&&(item.projectId!==null||billZipMaterialTokens.get(item.id)===materialContext())) : []);
watch(()=>[productAccountState.value.epoch,materialContext(),visibleBillZipItems.value.map(row=>row.id+':'+row.phase).join(',')],()=>{
 const request=materialInputExport.value;
 if(request&&(request.epoch!==productAccountState.value.epoch||request.generation!==materialGeneration||request.context!==materialContext()||!visibleBillZipItems.value.some(row=>row.id===request.id&&row.phase==='ready')))materialInputExport.value=null;
});
watch([aiSignInReady,()=>productAccountState.value.epoch], ([ready,epoch], previous) => {
  if (!ready || (previous && epoch!==previous[1])) {
    billZipItems.value = [];billZipMaterialTokens.clear();materialCreationReceipts.clear();
    projectSteps.value = {};
    pvClarification.value = null;
    pvTrial.value = null;
  }
}, { flush: 'sync' });
const zipReading = ref(false);
const batchLoadRunning = ref(false);
type MeterLoadSetup = Parameters<InstanceType<typeof ProjectWorkspace>['runAssistantMeterLoads']>[1];
const batchLoadSetups = new Map<number, NonNullable<MeterLoadSetup>>();
const inspectingBillId = ref<number|null>(null);
let zipSequence = 0;
const guidedZip = shallowRef<{id:string;confirmation:BillZipConfirmation;archiveId:number;epoch:number;newProject:boolean;auto?:boolean;rounds?:number;
  stage:'settings'|'bill'|'capacity'|'running'|'result'; pending:boolean; message:string; error:string;
  previousVersion:string|null;measuredLoad?:import('./application/couplingImports').HourlyImport}|null>(null);
const activeGuidedZip = computed(() => guidedZip.value?.id === conversationProjectId.value &&
  guidedZip.value?.epoch === productAccountState.value.epoch &&
  (guidedZip.value.stage==='settings'||guidedZip.value.stage==='bill'||
    projectAiState.value?.meterNumber===guidedZip.value.confirmation.meter.number) ? guidedZip.value : null);
const guidedMeterLocked = computed(() => {
  const stage = activeGuidedZip.value?.stage;
  return batchLoadRunning.value || stage === 'settings' || stage === 'bill' || stage === 'running';
});
function selectProjectBoardMeter(scope: string) {
  if (!guidedMeterLocked.value && !projectMeterState.value?.busy) projectWorkspace.value?.selectAssistantMeter(scope);
}
async function openMeterOverview(page:'BASICS'|'ASSUMPTIONS'){
  const workspace=projectWorkspace.value;
  if(!workspace||projectMeterState.value?.scope!=='TOTAL'||guidedMeterLocked.value||projectMeterState.value.busy)return;
  await changeMode('expert');
  if(mode.value==='expert'&&projectWorkspace.value===workspace)await workspace.openMeterOverview(page);
}
function manageProjectBoardMeters() {
  if (!guidedMeterLocked.value && !projectMeterState.value?.busy) projectWorkspace.value?.openAssistantMeterManager();
}
const guidedProject = shallowRef<{id:string; seed:ProjectAiSeed; epoch:number}|null>(null);
const recommendationsVisible = ref(false);
const activeAiSeed = computed(()=>guidedProject.value?.id===activeProject.value?.projectId&&guidedProject.value?.epoch===productAccountState.value.epoch?guidedProject.value.seed:null);
const projectAiState = computed(()=>conversationProjectId.value ? projectWorkspace.value?.assistantState?.()??null : null);
const projectMeterState = computed(()=>conversationProjectId.value ? projectWorkspace.value?.assistantMeterState?.()??null : null);
const openingAiTrialProjectId=ref<string|null>(null);
const pvFirstRun=shallowRef<{id:string;epoch:number;revision:number;dailyTurnId?:number|undefined}|null>(null);
const assistantProposalRun=shallowRef<{id:string;epoch:number;generation:number;scope:string|undefined;previousVersion:string|null;dailyTurnId?:number|undefined}|null>(null);
const automaticProposalPending=computed(()=>{
 const id=conversationProjectId.value;
 const state=projectAiState.value;
 return !!id&&!state?.result&&(openingAiTrialProjectId.value===id||assistantProposalRun.value?.id===id||
   pvFirstRun.value?.id===id&&(!state||state.ready||state.busy));
});
function awaitAssistantProposal(id:string,previousVersion:string|null,dailyTurnId?:number|undefined){
 assistantProposalRun.value={id,epoch:productAccountState.value.epoch,generation:conversationGeneration,scope:projectMeterState.value?.scope,previousVersion,dailyTurnId};
}
watch([assistantProposalRun,projectAiState,conversationProjectId,()=>productAccountState.value.epoch,()=>projectMeterState.value?.scope],()=>{
 const pending=assistantProposalRun.value;
 if(!pending)return;
 if(pending.id!==conversationProjectId.value||pending.generation!==conversationGeneration||pending.epoch!==productAccountState.value.epoch||pending.scope!==projectMeterState.value?.scope){assistantProposalRun.value=null;return;}
 const state=projectAiState.value;
 if(!state||state.busy)return;
 if(state.failure){assistantProposalRun.value=null;return;}
 if(state.result&&state.result.version!==pending.previousVersion){
  assistantProposalRun.value=null;
  if(webEdition){homeConversationMessage.value='测算已完成，可以继续提问或调整参数。';return;}
  if(pending.dailyTurnId!==undefined)dailyTrialLink.value={...pending,turnId:pending.dailyTurnId,version:state.result.version};
  if(projectResultLink.value?.id!==pending.id)openAiOutput(state.result.version);
 }
},{flush:'post'});
watch([pvFirstRun,projectAiState,conversationProjectId,()=>productAccountState.value.epoch],()=>{
 const request=pvFirstRun.value;if(!request)return;
 if(conversationProjectId.value!==request.id||productAccountState.value.epoch!==request.epoch){pvFirstRun.value=null;return;}
 const state=projectAiState.value;
 if(!state||state.busy)return;
 if(state.revision!==request.revision){pvFirstRun.value=null;homeConversationMessage.value='项目已有新的修改，这次没有自动测算，资料都已保留。';return;}
 if(!state.ready)return;
 // Consume before the shared workflow to prevent a second dispatch on rerender or retry.
 pvFirstRun.value=null;
 if(!projectWorkspace.value?.assistantReview(request.revision))homeConversationMessage.value='首次测算尚未开始，项目资料已保存。';
 else awaitAssistantProposal(request.id,state.result?.version??null,request.dailyTurnId);
},{flush:'post'});

const dailyTrialLink=shallowRef<{id:string;turnId:number;version:string;epoch:number;generation:number}|null>(null);
const dailyTrialSaved=computed(()=>{
 const link=dailyTrialLink.value;
 if(!link||link.epoch!==productAccountState.value.epoch||link.generation!==conversationGeneration||
    conversationProjectId.value!==link.id||activeProject.value?.projectId!==link.id)return null;
 const saved=projectWorkspace.value?.readSavedDailyTrialProposal?.(link.version);
 return saved?.projectId===link.id?saved:null;
});
watch([dailyTrialLink,dailyTrialSaved],async([link,saved])=>{
 if(!link||!saved)return;
 // The shared workspace already saved the H5. This step only updates the original conversation receipt.
 dailyTrialLink.value=null;
 try{
   await invokeDesktopCommand<HomeAiAnswer>('save_daily_storage_receipt',{...saved,turnId:link.turnId,accountEpoch:link.epoch,trial:true});
 }catch{
   if(link.epoch===productAccountState.value.epoch&&conversationProjectId.value===link.id)
    homeConversationMessage.value='方案已保存在项目中，但这次未能更新日常对话记录。';
 }
},{flush:'post'});
watch([conversationProjectId,()=>productAccountState.value.epoch],([id,epoch])=>{
 const link=dailyTrialLink.value;
 if(link&&(link.epoch!==epoch||link.id!==id))dailyTrialLink.value=null;
});

const requestedProposal=shallowRef<{projectId:string;version:string}|null>(null);
const guidedH5 = computed(()=>{
 const state=projectAiState.value,id=conversationProjectId.value;
 if(!id||!state?.result||activeProject.value?.projectId!==id)return null;
 // The currently selected workspace only exposes H5 for its matching saved revision.
 const h5=projectWorkspace.value?.assistantH5State?.()??null;
 return activeGuidedZip.value?.stage==='result'||requestedProposal.value?.projectId===id&&
   requestedProposal.value?.version===state.result.version||h5?.html||h5?.busy===true||h5?.error ? h5 : null;
});
const projectProgress = computed(()=>{
  if(batchLoadRunning.value)return [];
  const steps:ProjectProgress[]=[...(projectAiState.value?.progress??[])];
  const file=visibleBillZipItems.value.find(item=>item.id===inspectingBillId.value);
  if(file?.phase==='reading')steps.unshift({phase:'READ_ATTACHMENT'});
  if(file?.phase==='parsing')steps.unshift({phase:file.fileNames.some(name=>/\.zip$/iu.test(name))?'RECOGNIZE_ARCHIVE':'RECOGNIZE_BILL'});
  if(file?.phase==='load-parsing')steps.unshift({phase:'RECOGNIZE_LOAD_ARCHIVE'});
  const flow=activeGuidedZip.value;
  if(flow&&!flow.error){
    if(flow.stage==='settings')steps.push({phase:'ADOPT_SETTINGS'});
    if(flow.stage==='bill'&&!projectAiState.value?.busy)steps.push({phase:'ADOPT_BILL'});
    if(flow.stage==='running'&&!steps.length)steps.push({phase:'PREPARE_RUN'});
  }
  if(guidedH5.value?.busy===true)steps.push({phase:'GENERATE_H5'});
  const displays=steps.map(projectProgressDisplay);
  return [...new Map(displays.map(step=>[step.text,step])).values()];
});
const projectReplyGuide=shallowRef<{turnId:number;text:string;generation:number}|null>(null);
const projectCards = computed(() => projectAiState.value ? projectAiCards(projectAiState.value) : []);
type ProjectBoardPage = ProjectAiPage|'METER'|'RECOMMENDATION';
const expandedProjectPage = ref<ProjectBoardPage|null>(null);
const expandedProjectCard = computed(() => projectCards.value.find(card => card.page === expandedProjectPage.value));
const projectBoard = computed(()=>{
  const state=projectAiState.value;
  const recommendationReady=state?.capacityGroups?.some(group=>group.options.some(option=>option.available))===true;
  const cards=state ? projectCards.value.map(card=>{
    const available=card.page==='BASICS'?true:card.page==='ASSUMPTIONS'?!!state?.models.length:
      card.page==='OPTIMIZATION'?state?.optimizationStatus==='ready':!!state?.result;
    const status=card.page==='OPTIMIZATION'&&!available?'待分析':card.status;
    return {...card,status,available};
  }) : projectAiPages.map(([page,label])=>({page,label,rows:[],available:false,
    status:projectMeterState.value?.scope==='TOTAL'?'请选择计量点':'等待读取'}));
  const meter={page:'METER' as const,label:'计量点信息',status:projectMeterState.value?.points.length
    ?`${projectMeterState.value.points.length} 个计量点`:'等待读取',rows:[],available:!!projectMeterState.value?.points.length};
  const recommendation={page:'RECOMMENDATION' as const,label:'推荐容量',status:recommendationReady?'已生成推荐':'查看推荐条件',
    rows:state?.capacityGroups?.flatMap(group=>[
      ...(group.storageEquipment?[['储能设备',storageEquipmentLabel(group.storageEquipment)] as const]:[]),
      ...group.options.filter(option=>option.available).map(option=>[modelLabel(group.model),option.label] as const),
    ])??[],available:!!state?.recommendation};
  return [cards[0],webEdition?undefined:meter,cards[1],recommendation,...cards.slice(2)].filter(card=>card!==undefined).map(card=>{
    const progress=projectProgress.value.filter(step=>step.page===card.page).map(step=>step.text).join(' · ');
    const meterBusy=card.page==='METER'&&projectMeterState.value?.busy===true;
    return {...card,busy:!!progress||meterBusy,status:progress||(meterBusy?'正在读取计量点':card.status)};
  });
});
watch(()=>projectMeterState.value?.scope,scope=>{
  recommendationsVisible.value=false;
  if(scope==='TOTAL')expandedProjectPage.value='METER';
});
watch([projectAiState,guidedH5],([state,h5])=>{
  const projectId=conversationProjectId.value;
  const result=state?.result;
  if(!projectId||!result||batchLoadRunning.value)return;
  const version=result.version;
  const meter=projectMeterState.value?.points.find(point=>point.workspaceId===projectMeterState.value?.scope);
  const storageOnly=state.models.length===1&&state.models[0]===modelLabel('STORAGE');
  addProjectStep(projectId,{id:version,label:'已保存测算结果',detail:meter?meterLabel(meter)+' · 资方口径':'资方口径',
    rows:[
      ...(!storageOnly&&state.transformerEstimated&&state.transformerKva?[[state.capacityWording?.size??'变压器容量',capacityText(state.transformerKva,state.capacityWording)+' · 系统预估，待核实'] as const]:[]),
      ...result.metrics,
    ],resultVersion:version,storageMetrics:storageOnly,...(result.installations?{installations:result.installations.map(row=>({...row}))}:{})});
  const steps=projectSteps.value[projectId];
  if(h5?.html&&steps?.some(item=>item.id===version&&item.h5Html!==h5.html)){
    projectSteps.value={...projectSteps.value,[projectId]:steps.map(item=>item.id===version?{...item,h5Html:h5.html}:item)};
  }
},{flush:'post'});
type ProjectResultTarget=Omit<import('./application/projectResultHistory').ProjectResultReceipt,'proposalId'>;
const projectResultLink=shallowRef<{id:string;turnId:number;epoch:number;generation:number;scope:string|undefined;previousVersion:string|null;parameterKey?:string;target?:ProjectResultTarget}|null>(null);
const projectReceiptBusy=ref(false),projectReceiptWrites=new Set<Promise<unknown>>();
function historyWrite<T>(task:Promise<T>):Promise<T>{
 projectReceiptWrites.add(task);projectReceiptBusy.value=true;
 void task.finally(()=>{projectReceiptWrites.delete(task);projectReceiptBusy.value=projectReceiptWrites.size>0;}).catch(()=>{});
 return task;
}
const stopHistoryExitGuard=registerVisualExitGuard(async()=>{await Promise.allSettled([...projectReceiptWrites]);return true;});
onUnmounted(stopHistoryExitGuard);
watch([projectResultLink,projectAiState,guidedH5,projectReceiptBusy,projectSteps],async([link,state,h5])=>{
 if(!link||projectReceiptBusy.value)return;
 if(link.id!==conversationProjectId.value||link.epoch!==productAccountState.value.epoch||link.generation!==conversationGeneration||link.scope!==projectMeterState.value?.scope){projectResultLink.value=null;return;}
 const result=state?.result;
 if(state?.busy||!result||result.version===link.previousVersion)return;
 const step=projectSteps.value[link.id]?.find(row=>row.resultVersion===result.version);
 if(!step)return;
 if(!link.target){
  const target=projectWorkspace.value?.readProjectResultTarget?.(result.version);
  if(!target)return;
  const frozen:ProjectResultTarget={...target,...(link.parameterKey&&modificationParameter(link.parameterKey)?{changedParameter:link.parameterKey}:{}),rows:step.rows.map(([label,value])=>[label,value]),...(step.detail?{detail:step.detail}:{}),
   ...(step.installations?{installations:step.installations.map(row=>({...row}))}:{}),...(step.storageMetrics?{storageMetrics:true}:{})};
  try{
   await historyWrite(invokeDesktopCommand('stage_project_result_receipt',{accountEpoch:link.epoch,projectId:link.id,turnId:link.turnId,target:frozen}));
   if(projectResultLink.value!==link)return;
   projectResultLink.value={...link,target:frozen};
   openAiOutput(result.version);
  }catch{
   if(projectResultLink.value===link){projectResultLink.value=null;assistantProposalRun.value=null;homeConversationMessage.value='测算已保存，但这条对话的结果链接未能保存。可从项目方案中继续。';}
  }
  return;
 }
 if(!h5?.html||h5.busy)return;
 const saved=projectWorkspace.value?.readSavedProjectResult?.(result.version);
 if(!saved||saved.projectVersionId!==link.target.projectVersionId||saved.archiveSha256!==link.target.archiveSha256||saved.draftRevision!==link.target.draftRevision)return;
 projectResultLink.value=null;
 const receipt={...link.target,proposalId:saved.proposalId};
 try{
  const answer=await historyWrite(invokeDesktopCommand<HomeAiAnswer>('save_project_result_receipt',{accountEpoch:link.epoch,projectId:link.id,turnId:link.turnId,receipt}));
  if(link.id===conversationProjectId.value&&link.epoch===productAccountState.value.epoch&&link.generation===conversationGeneration)
   homeConversation.value=homeConversation.value.map(turn=>turn.id===link.turnId?{...turn,assistant:answer}:turn);
 }catch{
  if(link.id===conversationProjectId.value&&link.epoch===productAccountState.value.epoch&&link.generation===conversationGeneration)
   homeConversationMessage.value='方案已保存在项目中，对话链接将在重新打开时按原记录恢复。';
 }
},{flush:'post'});

const aiRuleScope = computed(() => {
  const view = loopbackView.value;
  if (!view?.connected || !nativeDraft) return null;
  return JSON.stringify([view.environment,view.origin,productAccountState.value.user?.userId??null]);
});
const currentAiRule = shallowRef<AiRuleRelease|null>(null);
const aiRuleBusy = ref(false);
const aiRuleMessage = ref('');
const currentAiRuleVersion = computed(() => aiRuleScope.value ? currentAiRule.value?.version??null : null);
provide(aiRuleVersionKey,currentAiRuleVersion);
const ruleCacheKey = (scope:string) => 'yhc.desktop.ai-rules.v1:'+scope;
const currentProjectRules = computed(() => aiRuleScope.value ? currentAiRule.value?.config.project??[] : []);
const boardRelated = computed(() => projectRelatedQuestions(expandedProjectCard.value,projectAiState.value,currentProjectRules.value));
let ruleRequest = 0;
watch([aiRuleScope,() => productAccountState.value.epoch],async ([scope],_,onCleanup) => {
  const request = ++ruleRequest;
  let stale = false;
  onCleanup(() => {stale = true;});
  currentAiRule.value = null;
  aiRuleBusy.value = !!scope;
  aiRuleMessage.value = '';
  if (!scope) return;
  try {
    const saved = localStorage.getItem(ruleCacheKey(scope));
    if (saved) {
      const verified = await verifyAiRuleRelease(JSON.parse(saved));
      if (!stale && ruleRequest === request) currentAiRule.value = verified;
    }
  } catch {
    if (!stale) aiRuleMessage.value = 'AI 规则需要更新，请点“检查更新”。';
  } finally {
    if (!stale && ruleRequest === request) aiRuleBusy.value = false;
  }
},{immediate:true,flush:'sync'});
async function checkAiRules() {
  const scope=aiRuleScope.value;
  if (!scope) { aiRuleMessage.value = '请先登录，再检查更新。'; return; }
  if (aiRuleBusy.value) return;
  const request=++ruleRequest;
  const epoch=productAccountState.value.epoch;
  aiRuleBusy.value=true;
  aiRuleMessage.value='';
  try {
    const release=await verifyAiRuleRelease(await invokeDesktopCommand('read_desktop_ai_rules',{accountEpoch:epoch}));
    if (request!==ruleRequest||aiRuleScope.value!==scope) return;
    const current = currentAiRule.value;
    if (current && release.version <= current.version) {
      aiRuleMessage.value = release.releaseId === current.releaseId && release.contentSha256 === current.contentSha256
        ? '已是最新版本。' : '暂时没有新的更新，继续使用现有规则。';
      return;
    }
    localStorage.setItem(ruleCacheKey(scope), JSON.stringify(release));
    currentAiRule.value = release;
    aiRuleMessage.value = '规则 v' + release.version + ' 已生效。';
  } catch (reason) {
    if (request===ruleRequest) aiRuleMessage.value=String(reason).includes('AI_RULE_RELEASE_INVALID')
      ? '更新没有成功，请重试。' : '规则更新失败，请重试。';
  } finally {
    if (request===ruleRequest) aiRuleBusy.value=false;
  }
}
function prefillAiRuleQuestion(question:string) {
  if (assistantShown.value) { assistantDraft.value=''; void nextTick(()=>{assistantDraft.value=question;}); return; }
  if (screen.value==='project-ai'&&conversationProjectId.value) projectPrompt.value=question;
  else if (screen.value==='ai-chat') homePrompt.value=question;
}
async function tryAiRuleQuestion(question:string) {
  if (!aiRuleScope.value||!currentAiRule.value) return;
  const projectId=activeProject.value?.projectId;
  if (projectId&&projectAccessReady.value) await openProject(projectId,'project-ai');
  else await navigate('ai-chat');
  prefillAiRuleQuestion(question);
}
function toggleProjectCard(page: ProjectBoardPage) {
  const card=projectBoard.value.find(item=>item.page===page);
  if(!card?.available||card.busy)return;
  expandedProjectPage.value = expandedProjectPage.value === page ? null : page;
  if(page==='RECOMMENDATION'&&expandedProjectPage.value)showProjectRecommendations();
}
function showProjectRecommendations(){
  if(!projectAiState.value?.recommendation)return;
  recommendationsVisible.value=true;
  void projectWorkspace.value?.prepareAssistantRecommendations?.();
}
const visibleProjectSuggestion = computed(() => {
  if (conversationProjectId.value || aiIntake.value || !aiSignInReady.value) return null;
  const last = homeConversation.value.at(-1);
  if (last&&(assistantBoundary(last.message).readOnly||/储能/u.test(last.message)&&storageDiscussionOnly(last.message)||dailyQuestionWithoutProject(last.message)))return null;
  if (last?.assistant?.kind === 'ANSWER' && isProjectConsultation(last.message)) return last.id;
  return homeProjectSuggestion.value;
});
const homeRetryTurn = ref<number | null>(null);
const homeRetryAvailable = computed(() => {
  const latest = homeConversation.value.at(-1);
  return homeRetryTurn.value ?? (latest?.pending ? latest.id : null);
});
const homeObjective = computed(() => homePrompt.value ?? objective.value);
const durableDraftWrites=new Map<string,Promise<void>>();
const durableDraftKey=(owner:string,id:string|null)=>JSON.stringify([owner,id]);
function storeUnsentChat(projectId:string|null,value:string) {
 const {epoch,user}=productAccountState.value;
 const owner=user?.userId;
 if(!nativeDraft||!owner)return;
 writeDesktopConversationDraft(localStorage,owner,projectId,value);
 const key=durableDraftKey(owner,projectId),draft=value.slice(0,2000);
 const written=(durableDraftWrites.get(key)??Promise.resolve()).then(async()=>{
  if(durableDraftWrites.get(key)!==written)return;
  await invokeDesktopCommand('desktop_conversation_draft',{accountEpoch:epoch,ownerId:owner,...(projectId?{projectId}:{}),draft});
 }).catch(()=>{});
 durableDraftWrites.set(key,written);
 void written.then(()=>{if(durableDraftWrites.get(key)===written)durableDraftWrites.delete(key);});
}
let projectComposerRevision=0;
function updateProjectComposerDraft(value:string) {
 projectComposerRevision++;
 projectPrompt.value=value;storeUnsentChat(conversationProjectId.value,value);
}
let homeComposerRevision=0;
function updateHomeComposerDraft(value:string) {
  if(homeObjective.value!==value)homeComposerRevision++;
  homePrompt.value=value;storeUnsentChat(null,value);
}
function inspectHomeBillArchives(files:File[],accept:()=>void) {
  // The home composer unmounts as soon as the conversation takes over.
  // Clear its submitted text from the owner after acceptance, not on unmount.
  const submitted={text:homeObjective.value,revision:homeComposerRevision,epoch:productAccountState.value.epoch};
  return inspectBillArchives(files,()=>{
    if(productAccountState.value.epoch===submitted.epoch&&!conversationProjectId.value&&
       homeComposerRevision===submitted.revision&&homeObjective.value===submitted.text)updateHomeComposerDraft('');
    accept();
  });
}

function updateBillZipItem(item: BillZipConversationItem) {
  billZipItems.value = billZipItems.value.map(current => current.id === item.id ? item : current);
}
const workbookContext=()=>JSON.stringify([productAccountState.value.epoch,conversationProjectId.value,projectMeterState.value?.scope,projectAiState.value?.revision]);
async function stageWorkbook(id:number,candidateId:string,confirmed=false){
  const item=visibleBillZipItems.value.find(i=>i.id===id);
  if(!item||item.phase!=='ready'||!item.projectId||zipReading.value||draftSaving.value)return;
  if(item.workbookContext!==workbookContext()||billZipMaterialTokens.get(id)!==materialContext()){
    homeConversationMessage.value='项目、计量点或资料状态已变化，请重新读取此资料后确认。';return;
  }
  const candidate=item.excelContent?.candidates.find(c=>c.id===candidateId);
  if(!candidate||item.data.hourlyLoad?.scope==='FACTORY_AGGREGATE')return;
  const sourceFile=billZipOriginals.get(id)?.[candidate.source.attachmentIndex??-1];
  if(!sourceFile||sourceFile.name!==(candidate.source.containerFileName??candidate.source.fileName)){homeConversationMessage.value='这份资料已失效，请重新选择。';return;}
  const workspace=projectWorkspace.value,epoch=productAccountState.value.epoch,context=materialContext(),scope=projectMeterState.value?.scope;
  if(!workspace)return;
  const current=()=>epoch===productAccountState.value.epoch&&context===materialContext()&&item.projectId===conversationProjectId.value&&scope===projectMeterState.value?.scope;
  const update=(value:NonNullable<BillZipConversationItem['workbookAdoptions']>[string])=>{
    const latest=billZipItems.value.find(row=>row.id===id);if(current()&&latest)updateBillZipItem({...latest,workbookAdoptions:{...latest.workbookAdoptions,[candidateId]:value}});
  };
  let review=item.workbookAdoptions?.[candidateId];
  if(review?.status==='SAVING'||review?.status==='SAVED'||review?.status==='UNCHANGED')return;
  try{
    if(!confirmed||!review?.token)review=workspace.reviewAssistantWorkbook(candidate);
    if(review.edits.some(e=>e.status==='CONFLICT')&&!confirmed){update({...review,status:'REVIEW',message:''});return;}
    update({...review,status:'SAVING',message:'正在保存资料…'});zipReading.value=true;
    // Retain only this candidate's immutable original, on its root project.
    await retainWorkbookForAdoption({changed:review.edits.some(e=>e.status!=='SAME'),expected:item.workbookContext+'|'+context,
      current:()=>workbookContext()+'|'+materialContext(),retain:()=>addProjectFiles(item.projectId!,[sourceFile]).then(()=>undefined)});
    if(!current())return;
    const result=await workspace.applyAssistantWorkbook(review.token,confirmed);
    if(!current())return;
    const savedItem=billZipItems.value.find(row=>row.id===id);
    if(savedItem)updateBillZipItem({...savedItem,workbookContext:JSON.stringify([epoch,item.projectId,scope,result.revision])});
    update({...review,status:result.changed?'SAVED':'UNCHANGED',message:result.changed
      ?'已补充到当前项目。'+(result.touReview.length?` ${result.touReview.join('、')} 的分档与适用时段不同，原值已保留，请复核。`:'')
      :'与项目已有数据一致，无需重复更新。'});
  }catch(cause){update({token:'',edits:review?.edits??[],status:'ERROR',message:projectConversationMessage(cause instanceof Error?cause.message:'资料尚未保存，请重试。')});}
  finally{
    zipReading.value=false;
    const latest=billZipItems.value.find(row=>row.id===id),pending=latest?.workbookAdoptions?.[candidateId];
    if(latest&&pending?.status==='SAVING'&&pending.token===review?.token)updateBillZipItem({...latest,workbookAdoptions:{...latest.workbookAdoptions,[candidateId]:{...pending,token:'',status:'ERROR',message:'项目资料已变化，请重新读取后再补充。'}}});
  }
}

function meterBillReview(data:BillZipReviewData, numbers:readonly string[], period:LoadPeriod):MeterBillReview{
  const {matches,issues}=matchMeterBills(data.meters,numbers,period);
  if(data.interrupted)issues.push(data.interrupted);
  if(data.unreadablePdfs)issues.push(`${data.unreadablePdfs} 份电费单未识别，请核对原件。`);
  for(const page of data.needsReview??[])issues.push(reviewText(page));
  if(!matches.length)issues.push('没有可采用的账单，请核对表计资产编号与账期。');
  return {fileCount:data.pdfFiles,matches,issues};
}

async function inspectBillArchives(files: File[], accept: () => void, materialConfirmed=false,prepared?:DesktopMaterialPreview,materialObjective?:string,archiveIntent?:ArchivePlanIntent) {
  if (zipReading.value || !requireAiSignIn()) return;
  const objective=(materialObjective??(conversationProjectId.value?projectPrompt.value:homeObjective.value)).trim();
  const boundary=assistantBoundary(objective,'ATTACHMENT');
  const exportOnly=boundary.exportOnly||assistantProjectGoal(objective)==='EXPORT';
  if(boundary.knowledge){await sendHomeMessage(undefined,objective);return;}
  if(!boundary.readOnly&&!exportOnly&&Object.values(readCapacityInputs(objective)).some(value=>value===null)){
    homeConversationMessage.value='请一并核对明确指定的容量和单位。光伏用 kW，储能电量用 kWh。本次未采用附件。';return;
  }
  if(boundary.readOnly&&!exportOnly){
    homeConversationMessage.value='本次不建项目或启动测算，附件仍在输入框。';
    return;
  }
  if(!materialConfirmed&&!independentIntake.value){
    // Sending opens the conversation at once; the reading goes on there.
    if(nativeDraft&&!prepared&&(screen.value==='start'||arrivingMaterial.value)){
      arrivingMaterial.value={id:crypto.randomUUID(),epoch:productAccountState.value.epoch,text:objective,files:[...files],error:''};
      if(screen.value==='start'){mode.value='ai';screen.value='ai-chat';}
      accept();
    }
    const token=workbookContext(),context=materialContext(),generation=materialGeneration,composerRevision=homeComposerRevision,entryScreen=screen.value;
    const current=()=>token===workbookContext()&&context===materialContext()&&generation===materialGeneration;
    const hold=(message:string)=>{
      homeConversationMessage.value=message;
      if(arrivingMaterial.value){arrivingMaterial.value={...arrivingMaterial.value,error:message};homeConversationMessage.value='';}
    };
    if(nativeDraft){
      zipReading.value=true;homeConversationMessage.value='正在整理资料…';
      try{prepared??=await prepareDesktopMaterial(files,text=>{if(current())homeConversationMessage.value=text||'正在整理资料…';});}catch(error){if(current())hold(readerProblem(error)||'资料暂时未读完，请检查文件后重试。');return;}finally{zipReading.value=false;}
      if(!current())return;
      homeConversationMessage.value='';
      // Isolated build flag only. An unavailable/malformed model answer cannot
      // lead to an implicit project write through the legacy route.
      if(!exportOnly&&prepared.data.meters.length>1&&Object.keys(readCapacityInputs(objective)).length){
        hold('有多个计量点，请分别指定各表的装机容量，或在对应计量点单独提供资料。本次未采用全厂容量。');return;
      }
      if(!exportOnly&&import.meta.env.VITE_YHC_ARCHIVE_PLAN_PILOT==='1'&&(!conversationProjectId.value||boundary.target==='NEW')&&boundary.target!=='CURRENT'&&
          assistantProjectGoal(objective)==='PROPOSAL'&&files.some(isBillArchive)&&prepared.data.meters.length>1){
        // A model enum selects a supported route; it cannot override the shared no-action guard.
        if(nonActionableProposal(objective)){
          hold('这条消息只作咨询，不创建项目或测算，附件仍保留。需要测算时可直接说明。');
          return;
        }
        zipReading.value=true;homeConversationMessage.value='正在理解这次光储测算需求…';
        let intent:ArchivePlanIntent|null=null;
        try{
          intent=archivePlanIntent(await invokeDesktopCommand<unknown>('classify_archive_plan',
            {accountEpoch:productAccountState.value.epoch,objective}));
        }catch{/* Keep attachments and allow retry without committing any adopted material. */}
        finally{zipReading.value=false;}
        if(!current()||composerRevision!==homeComposerRevision||entryScreen!==screen.value)return;
        if(intent==='READ_ONLY'){hold('本次不会创建项目或采用附件。如需问答，可直接发送问题。');return;}
        if(intent==='OUTSIDE_PILOT'){hold('本批资料还未采用。目前只能用新资料做工商业光储；其他需求请进对应项目处理。');return;}
        if(!intent){hold('暂时未能确认测算意图，附件仍保留，可直接重试。');return;}
        homeConversationMessage.value='';
        await queueExplicitNewMaterial(objective,files,accept,prepared,
          requiresMeasuredLoad(objective)?'MEASURED_ONLY':intent);
        return;
      }
      if(exportOnly){
        if(conversationProjectId.value)await queueExplicitNewMaterial(objective,files,accept,prepared);
        else{arrivingMaterial.value=null;await inspectBillArchives(files,accept,true,prepared,objective);}
        return;
      }
      if(projectMaterialScope(objective)==='NEW'||!conversationProjectId.value&&assistantProjectGoal(objective)==='PROPOSAL'){
        await queueExplicitNewMaterial(objective,files,accept,prepared);return;
      }
      const state=projectAiState.value,meters=projectMeterState.value;
      const target=materialProjects.value.find(p=>p.id===conversationProjectId.value);
      const name=meters?.scope==='TOTAL'?target?.name:state?.name;
      if(conversationProjectId.value&&name&&!state?.busy&&meters&&!meters.busy&&
        matchCurrentAttachment(prepared,{name,points:meters.points},objective).kind==='CURRENT'){
        await inspectBillArchives(files,accept,true,prepared,objective);return;
      }
    }
    askMaterialOwnership(objective||'请选择要补充的项目',undefined,files,accept,undefined,prepared);return;
  }
  const document = files.length === 1 && !isBillArchive(files[0]!);
  const attachment = document ? '电费单' : 'ZIP 资料';
  const { epoch } = productAccountState.value;
  const projectId = conversationProjectId.value;
  const materialToken=materialContext(),materialTicket=materialGeneration,workbookToken=workbookContext();
  const current=()=>epoch===productAccountState.value.epoch&&projectId===conversationProjectId.value&&materialToken===materialContext()&&materialTicket===materialGeneration;
  const item = { id: ++zipSequence, recognitionId:crypto.randomUUID(), order:++timelineOrder, projectId, ownershipRound:independentIntake.value?.confirmationTurnId!=null, after: homeConversation.value.at(-1)?.id ?? null,
    fileNames: files.map(file => file.name), objective, ...(archiveIntent?{archiveIntent}:{}) };
  if (screen.value === 'start') await navigate('ai-chat');
  if (screen.value !== 'ai-chat' && screen.value !== 'project-ai') return;
  if (!current()) return;
  zipReading.value = true;
  inspectingBillId.value = item.id;
  homeConversationMessage.value = '';
  accept();
  billZipMaterialTokens.set(item.id,materialToken);
  billZipItems.value = [...billZipItems.value.slice(-9), { ...item, phase: 'reading', message: `正在读取${attachment}…` }];
  retainChatArchive(item.id,files);
  let originalsSaved = false,autoWorkbook:string|undefined,supplement:BillZipBatchConfirmation|undefined,exportLoad=false;
  try {
    // current also guards independent intake and cancellation lifetime.
    let rootRead:Promise<MeterRead|null>|undefined;
    const readRoot=()=>rootRead??=(projectId
      ?invokeDesktopCommand<MeterRead>('read_project_meter_scope',{projectId,workspaceId:projectId,page:'SETTINGS'})
      :Promise.resolve(null));
    const material=prepared??await prepareDesktopMaterial(files,text=>{if(current())homeConversationMessage.value=text;});
    const excelContent=material.excelContent;
    if(!current())return;
    Object.assign(item,excelContent?{excelContent,workbookContext:workbookToken}:{});
    const loadBatches=new Map<File,LoadArchiveBatch>();
    let attachments:{load:File|null;bills:File[]}={load:null,bills:files};
    if(nativeDraft&&!exportOnly){
      try{
        const oversized=files.find(file=>isBillArchive(file)&&file.size>MAX_PROJECT_FILE_BYTES);
        if(oversized)throw Error(`「${oversized.name}」超过 ZIP 资料 ${MAX_PROJECT_FILE_MIB} MiB 上限。`);
        attachments=await splitMeterInputAttachments(files,async file=>{
          if(!current()||!await isDesktopMeterLoadArchiveCandidate(file))return false;
          // Mixed/unknown/aggregate workbooks remain preview candidates, never force them into a meter.
          if(excelContent?.candidates.some(c=>c.kind!=='LOAD'||c.scope==='FACTORY_AGGREGATE'||c.identity.meterNumbers.length!==1))return false;
          updateBillZipItem({...item,phase:'load-parsing',message:'正在识别负荷和电表编号…'});
          const root=await readRoot();
          if(!current())return false;
          const recognition=await openRecognitionSession(projectWorkspacePorts.value.recognition,root?.countryCode??selections.value.countryCode,
            root?.common.projectType??'COMMERCIAL_INDUSTRIAL','LOAD')
            .catch(cause=>{if(billFileProblem([file]))throw cause;return null;});
          if(!recognition)return false;
          try{
            const batch=await inspectDesktopMeterLoadBatch(file,recognition.record.configuration.parameters.load,
              root?couplingPeriods(root.common.businessMonth).history:undefined);
            if(!batch)return false;
            loadBatches.set(file,batch);
            return true;
          }finally{recognition.cancel();}
        });
      }catch(cause){
        if(current())updateBillZipItem({...item,phase:'error',message:cause instanceof Error?cause.message:'负荷识别失败，请核对压缩包。'});
        return;
      }
    }
    if(!current())return;
    const billFiles=material.billFiles;
    const batch=attachments.load?loadBatches.get(attachments.load):undefined;
    const loadName=attachments.load?.name;
    if(batch&&batch.meters.length>1&&Object.keys(readCapacityInputs(objective)).length){
      updateBillZipItem({...item,phase:'error',message:'请分别指定各计量点的容量，未将同一个容量套用到多表。'});return;
    }
    if(batch&&!billFiles.length){
      retainChatArchive(item.id,files);
      updateBillZipItem({...item,phase:'load-ready',data:batch,period:batch.period,...(loadName?{loadName}:{}),error:''});
      return;
    }
    const problem = material.billProblem;
    if(exportOnly&&excelContent&&!material.data.meters.length&&!projectId){
      updateBillZipItem({...item,phase:'ready',error:'',data:{...material.data,excelContent}});
      exportLoad=true;return;
    }
    if (problem) {
      if(excelContent)updateBillZipItem({...item,phase:'ready',error:'',data:{excelContent,meters:[],pdfFiles:0,duplicates:0,unreadablePdfs:0,
        hourlyLoadIssue:`Excel 资料已保留，其余账单没有识别出来：${problem}`,usage:{modelRequests:0,inputTokens:0,outputTokens:0,providerCostCny:'0',wallSeconds:0,parserCpuSeconds:0}}});
      else updateBillZipItem({ ...item, phase: 'error', message: problem });
      return;
    }
    // A scoped bill supplement goes through existing per-meter adoption. Do not
    // save attachments until the destination is verified against the project.
    if(projectId&&nativeDraft&&!batch&&boundary.target==='CURRENT'&&!exportOnly&&
      !excelContent?.candidates.length&&material.data.meters.length&&assistantProjectGoal(objective)!=='PROPOSAL'){
      const meters=projectMeterState.value,target=materialProjects.value.find(p=>p.id===projectId);
      const root=await readRoot();
      if(!current())return;
      const data=material.data;
      if(!root||!target||!meters||meters.busy||
        matchCurrentAttachment(material,{name:target.name,points:meters.points},objective).kind!=='CURRENT'){
        updateBillZipItem({...item,phase:'error',message:'请核对账单户名、项目和指定计量点。没有采用资料。'});return;
      }
      const history=couplingPeriods(root.common.businessMonth).history;
      const matched=meterBillReview(data,meters.points.flatMap(p=>p.number?[p.number]:[]),history);
      if(matched.issues.length||matched.matches.length!==data.meters.length){
        updateBillZipItem({...item,phase:'error',message:'计量点或账期不一致，请先核对。本次未补录。'});return;
      }
      supplement={meters:data.meters.map(meter=>{
        const months=meter.months.map(m=>m.month).sort();
        const point=meters.points.find(p=>p.number&&billZipMatchesMeter(meter,p.number))!;
        return {meter,ordinal:point.ordinal,year:months[0]+' 至 '+months.at(-1)};
      }),settings:{models:[...root.models],businessMonth:root.common.businessMonth}};
      updateBillZipItem({...item,phase:'ready',error:'',data,existingModels:[...root.models]});
      return;
    }
    if (projectId && nativeDraft && !batch && !excelContent&&!exportOnly) {
      await addProjectFiles(projectId, billFiles);
      originalsSaved = true;
    }
    if (!current()) return;
    updateBillZipItem({ ...item, phase: 'parsing', message: batch ? '负荷已识别，正在识别电费单并匹配计量点…' : document
      ? '正在识别电费单，按计量点归集并核对账期…' : '正在识别电费单和每小时用电资料…' });
    const data:BillZipReviewData = {...material.data};
    if(excelContent)data.excelContent=excelContent;
    if (!current()) return;
    if(batch){
      const bills=meterBillReview(data,batch.meters.map(meter=>meter.number),batch.period);
      const locations=[...new Set(bills.matches.map(match=>match.bill.locationText?.trim()).filter(Boolean))];
      const suggestedLocation=locations.length===1?locations[0]:undefined;
      retainChatArchive(item.id,files);
      updateBillZipItem({...item,phase:'load-ready',data:batch,period:batch.period,bills,error:'',
        ...(loadName?{loadName}:{}),...(suggestedLocation?{suggestedLocation}:{})});
      return;
    }
    const points=projectId&&nativeDraft?projectMeterState.value?.points:undefined;
    if(!exportOnly&&points&&points.length>1&&data.meters.length){
      const root=await readRoot();
      if(!current())return;
      if(root){
        const period=couplingPeriods(root.common.businessMonth).history;
        const numbers=points.flatMap(point=>{
          const number=point.number??(point.ordinal===1?root.common.meteringPoint?.number:null);
          return number?[number]:[];
        });
        const bills=meterBillReview(data,numbers,period);
        updateBillZipItem({...item,phase:'load-ready',data:null,period,bills,error:''});
        return;
      }
    }
    if (!current()) return;
    if (!data.meters.length && !data.hourlyLoad && !excelContent?.candidates.length) {
      const pages = data.needsReview?.slice(0, 5).map(reviewText).join(' ');
      updateBillZipItem({ ...item, phase: 'error',
        message: (pages || '未识别到账单，请检查原件中的计量点、账期和电量。') +
          (data.hourlyLoadIssue ? ' ' + data.hourlyLoadIssue : '') +
          (originalsSaved ? ' 原件已保存，可在项目文件管理中下载。' : '') });
    }
    else {
      const root=projectId?await readRoot():null;
      if(!current())return;
      retainChatArchive(item.id, files);
      updateBillZipItem({ ...item, phase: 'ready', data, error: '',...(root?{existingModels:[...root.models]}:{}) });
      const candidates=excelContent?.candidates.filter(c=>!c.duplicateOf)??[],state=projectAiState.value,meters=projectMeterState.value;
      if(projectId&&state&&meters&&candidates.length===1&&['ENERGY','PRICE','BILL'].includes(candidates[0]!.kind)&&!candidates[0]!.overlaps.length&&matchCurrentAttachment(material,{name:state.name,points:meters.points},objective).kind==='CURRENT')autoWorkbook=candidates[0]!.id;
    }
  } catch (error) {
    if (epoch === productAccountState.value.epoch && projectId === conversationProjectId.value) {
      const message = readerProblem(error) || (document ? '读取电费单失败。请使用清晰、完整的图片、PDF 或 Excel。'
        : '读取 ZIP 资料失败。请核对压缩包和电费单内容后重试。');
      updateBillZipItem({ ...item, phase: 'error', message: message +
        (originalsSaved ? ' 原件已保存，可在项目文件管理中下载。' : '') });
    }
  } finally {
    inspectingBillId.value = null;
    zipReading.value = false;
    if(exportLoad&&current())openMaterialInputExport(item.id,{meters:[],settings:{}});
    else if(supplement&&current())await confirmBillBatch(item.id,supplement);
    else if(autoWorkbook&&current())void stageWorkbook(item.id,autoWorkbook);
  }
}

function retainChatArchive(id:number,files:File[]){
  billZipOriginals.set(id,files);
  for(const key of billZipOriginals.keys())if(!billZipItems.value.some(item=>item.id===key)){
    billZipOriginals.delete(key);
    batchLoadSetups.delete(key);
  }
}

function dismissBillZip(id: number) {
  const review = visibleBillZipItems.value.find(item => item.id === id);
  if(!zipReading.value&&review?.phase==='load-ready'){
    billZipOriginals.delete(id);
    batchLoadSetups.delete(id);
    const {data,error,...item}=review;
    updateBillZipItem({...item,phase:'finished',message:'已取消采用这份负荷资料。'});
    return;
  }
  if (!zipReading.value && review?.phase === 'ready') {
    billZipOriginals.delete(id);
    const { data, error, adoptedKeys, ...item } = review;
    updateBillZipItem({ ...item, phase: 'finished', message: '已取消采用这份账单。' });
  }
}

async function confirmMeterLoad(id:number,confirmation:MeterLoadConfirmation){
  const review=visibleBillZipItems.value.find(item=>item.id===id);
  if(zipReading.value||draftSaving.value||review?.phase!=='load-ready'||!nativeDraft||!requireProjectAccess())return;
  const guard=assistantBoundary(review.objective,'ATTACHMENT');
  if(guard.readOnly||guard.exportOnly||assistantProjectGoal(review.objective)==='EXPORT')return;
  if(review.bills&&!review.bills.matches.length)return;
  const epoch=productAccountState.value.epoch;
  let projectId=review.projectId;
  let setup:MeterLoadSetup=batchLoadSetups.get(id);
  let materialToken=materialContext(),materialTicket=materialGeneration;
  const current=()=>epoch===productAccountState.value.epoch&&projectId===conversationProjectId.value&&materialToken===materialContext()&&materialTicket===materialGeneration;
  zipReading.value=true;
  batchLoadRunning.value=true;
  guidedZip.value=null;
  const item={id:review.id,...(review.order!==undefined?{order:review.order}:{}),after:review.after,projectId:review.projectId,
    fileNames:review.fileNames,objective:review.objective};
  updateBillZipItem({...item,phase:'load-running',message:'正在准备项目和计量点…'});
  try{
    if(!projectId){
      const businessMonth=review.period.endExclusive.slice(0,7);
      const regions=await projectWorkspacePorts.value.readProjectRegions?.(selections.value.countryCode,businessMonth);
      if(!current())throw Error('项目已切换，可返回原对话继续。');
      const region=resolveProjectAiRegion(confirmation.locationText,regions??[]);
      if(!region)throw Error('未能匹配项目地区，请填写省市或区县后重试。');
      const {modelInputs}=projectAiSeed(review.objective);
      setup={name:confirmation.name,models:confirmation.models,businessMonth,region,...(modelInputs?{modelInputs}:{})};
      const seed={...confirmation,businessMonth,confirmSettingsInChat:true,...(modelInputs?{modelInputs}:{})};
      await createProject('SINGLE_ENTERPRISE',seed,undefined,undefined,materialCreationAction('load-'+id,(id,context,generation)=>{projectId=id;materialToken=context;materialTicket=generation;}));
      if(!current())return;
      if(guidedProject.value?.seed!==seed||!conversationProjectId.value)throw Error(projectMessage.value||'暂时无法创建项目。');
      projectId=conversationProjectId.value;
      batchLoadSetups.set(id,setup);
    }
    const entry={...item,projectId,after:review.projectId===projectId?review.after:null};
    const progress=(message:string)=>{if(current())updateBillZipItem({...entry,phase:'load-running',message});};
    progress('正在准备计量点和项目资料…');
    const originals=billZipOriginals.get(id);
    if(originals)await addProjectFiles(projectId,originals);
    if(!current())throw Error('项目已切换，可返回原对话继续。');
    await nextTick();
    const workspace=projectWorkspace.value;
    if(!workspace)throw Error('请等待项目加载后重试。');
    const result=await workspace.runAssistantMeterLoads(review.data,setup,review.bills?.matches??[],
      ()=>current()&&projectWorkspace.value===workspace,progress,(review.data?.meters.length??0)>1);
    if(!current())return;
    updateBillZipItem({...entry,phase:'load-result',result,
      message:result.individualOnly?'已分别保存各表测算。未核实各表无重叠，不生成全厂财务合计。':`已保存 ${result.meters.length} 个计量点的测算，并生成${result.proposalId?'合计':''}方案。`});
    billZipOriginals.delete(id);
    batchLoadSetups.delete(id);
  }catch(cause){
    if(current())updateBillZipItem({...review,projectId,after:review.projectId===projectId?review.after:null,phase:'load-ready',
      error:cause instanceof Error?cause.message:'本次负荷测算未完成，请重试。'});
  }finally{
    zipReading.value=false;
    batchLoadRunning.value=false;
  }
}

async function openArchiveExpert(projectId:string){
  if(!projectId||!requireProjectAccess())return;
  if(conversationProjectId.value===projectId){await changeMode('expert');return;}
  await openProject(projectId,'project-workspace');
}

async function openArchivePointProposal(projectId:string,ordinal:number,proposalId:string){
 if(!requireProjectAccess())return;
 await openArchiveExpert(projectId);
 if(activeProject.value?.projectId===projectId&&mode.value!=='expert')await changeMode('expert');
 await nextTick();
 const workspace=projectWorkspace.value;
 const current=()=>activeProject.value?.projectId===projectId&&mode.value==='expert'&&projectWorkspace.value===workspace;
 if(!workspace||!current())return;
 try{await workspace.openArchivePointProposal(ordinal,proposalId,current);}catch{
  if(current())projectMessage.value='暂时无法打开这份逐表方案，请从同一项目的方案列表重试。';
 }
}
async function openMeterLoadProposal(proposalId?:string){
  if(proposalId&&screen.value==='project-ai'){
    await projectWorkspace.value?.openMeterLoadProposal(proposalId);
    return;
  }
  await changeMode('expert');
  await nextTick();
  if(screen.value==='project-workspace')await projectWorkspace.value?.openMeterLoadProposal(proposalId);
}

async function confirmBillBatch(id:number,confirmation:BillZipBatchConfirmation,automatic=false){
  const review=visibleBillZipItems.value.find(item=>item.id===id);
  if(zipReading.value||draftSaving.value||review?.phase!=='ready'||!nativeDraft||!requireProjectAccess())return;
  if(assistantProjectGoal(review.objective)==='EXPORT'){openMaterialInputExport(id,confirmation);return;}
  if(assistantBoundary(review.objective,'ATTACHMENT').readOnly)return;
  if(review.batchMeters&&JSON.stringify(review.batchMeters)!==JSON.stringify(confirmation.meters)){
    updateBillZipItem({...review,error:'本批已确认的计量点和账期已固定，请沿原清单重试；改选账期请重新整理资料。'});return;
  }
  const frozenMeters=review.batchMeters??JSON.parse(JSON.stringify(confirmation.meters)) as BillZipBatchConfirmation['meters'];
  const keys=confirmation.meters.map(row=>row.meter.key);
  if(keys.length!==review.data.meters.length||new Set(keys).size!==keys.length||new Set(confirmation.meters.map(row=>row.meter.number)).size!==keys.length||confirmation.meters.some(row=>{
    const original=review.data.meters.find(meter=>meter.key===row.meter.key);
    return !original||!row.meter.months.length||JSON.stringify(billZipSelection(original,row.year))!==JSON.stringify(row.meter);
  })){updateBillZipItem({...review,error:'识别清单已变化，请重新核对全部计量点。'});return;}
  const epoch=productAccountState.value.epoch;
  let projectId=review.projectId,token=materialContext(),ticket=materialGeneration;
  const current=()=>epoch===productAccountState.value.epoch&&projectId===conversationProjectId.value&&token===materialContext()&&ticket===materialGeneration;
  const {transformerKva:_transformer,...settings}=review.batchSettings??confirmation.settings;
  const seed={...settings,businessMonth:settings.businessMonth??newProjectBusinessMonth(),confirmSettingsInChat:true};
  zipReading.value=true;batchLoadRunning.value=true;guidedZip.value=null;
  try{
    if(projectId){
      const stored=await invokeDesktopCommand<MeterRead>('read_project_meter_scope',{projectId,workspaceId:projectId,page:'SETTINGS'});
      if(!current())return;
      const acknowledgedRoot=frozenMeters.some(row=>review.adoptedKeys?.includes(row.meter.key)&&billZipMatchesMeter(row.meter,stored.common.meteringPoint?.number));
      const expectedModels=acknowledgedRoot?review.batchSettings?.models:review.existingModels;
      if(expectedModels&&JSON.stringify(stored.models)!==JSON.stringify(expectedModels))throw Error('项目模型已变化，请重新核对这份资料；当前模型未修改。');
      const ownCreation=materialCreationReceipts.get('bill-'+id)?.receipt.project?.projectId===projectId;
      if(!(ownCreation&&!stored.common.meteringPoint?.number)){
        if(review.batchSettings&&stored.common.businessMonth!==seed.businessMonth)throw Error('项目业务月份已变化，请取消本批并重新核对归属和账期。');
        seed.businessMonth=stored.common.businessMonth;
      }
    }
    const window=couplingPeriods(seed.businessMonth).history;
    if(confirmation.meters.some(row=>row.meter.months.some(month=>month.month<window.start.slice(0,7)||month.month>=window.endExclusive.slice(0,7))))throw Error('业务起点前的 12 个月需覆盖全部所选账单，请核对月份。');
    updateBillZipItem({...review,projectId,batchSettings:seed,batchMeters:frozenMeters,error:''});
    if(!projectId){
      await createProject('SINGLE_ENTERPRISE',seed,undefined,undefined,materialCreationAction('bill-'+id,(id,context,generation)=>{projectId=id;token=context;ticket=generation;}));
      if(!current())return;
      if(guidedProject.value?.seed!==seed||!projectId)throw Error(projectMessage.value||'暂时无法创建项目，请重试。');
    }
    if(!projectId)return;
    updateBillZipItem({...review,projectId,batchSettings:seed,batchMeters:frozenMeters,error:''});
    const originals=billZipOriginals.get(id);
    // The native attachment transaction is content-addressed and idempotent;
    // retry it independently of whether project creation already succeeded.
    if(originals){
      const saved=await addProjectFiles(projectId,originals);
      if(originals.some(file=>!saved.some(row=>row.name===file.name&&row.bytes===file.size)))throw Error('有附件没有保存成功，请重试。');
    }
    if(!current())return;
    await nextTick();const workspace=projectWorkspace.value;
    if(!workspace)throw Error('请等待项目加载后重试。');
    const rows=frozenMeters.map(row=>({...row,settings:seed}));
    const wantsPlan=!review.archiveIntent&&assistantProjectGoal(review.objective)==='PROPOSAL'&&parentAssistantModel(seed.models);
    const perMeter=wantsPlan?completePerMeterArchiveLoads(review.data,seed.businessMonth):null;
    const newCoupled=wantsPlan&&seed.models?.length===2&&seed.models.includes('PV')&&seed.models.includes('STORAGE')&&
      materialCreationReceipts.get('bill-'+id)?.receipt.project?.projectId===projectId;
    const intent=review.archiveIntent??(newCoupled?(requiresMeasuredLoad(review.objective)?'MEASURED_ONLY':'PRELIMINARY'):null);
    const measured=intent?perMeterArchiveLoads(review.data,seed.businessMonth):perMeter;
    const scheduleMismatch=new Map<string,readonly string[]>();
    const touWarnings=await workspace.adoptAssistantBillBatch(rows,review.projectId===null||materialCreationReceipts.get('bill-'+id)?.receipt.project?.projectId===projectId,()=>current()&&projectWorkspace.value===workspace,
      row=>{const latest=billZipItems.value.find(item=>item.id===id);if(latest?.phase==='ready')updateBillZipItem({...latest,adoptedKeys:[...new Set([...(latest.adoptedKeys??[]),row.meter.key])]});},
      message=>{if(current())homeConversationMessage.value=message;},
      (number,months)=>scheduleMismatch.set(number,months),
      number=>intent==='MEASURED_ONLY'||!!measured?.meters.some(m=>m.number===number));
    if(!current())return;
    const entry={id:review.id,after:review.after,...(review.order!==undefined?{order:review.order}:{}),projectId,
      fileNames:review.fileNames,objective:review.objective};
    let receiptMessage:string|undefined;
    let receiptProposals:{ordinal:number;proposalId:string}[]=[];
    if(intent){
      const plan=archiveRunPlan({intent,models:seed.models,numbers:rows.map(row=>row.meter.number),
        measured});
      if(plan.kind==='BLOCK'){
        receiptMessage=plan.message;
        updateBillZipItem({...entry,phase:'finished',message:plan.message});
      }else{
        const result=await workspace.runAssistantMeterLoads(plan.kind==='MEASURED'?plan.batch:null,undefined,[],
          ()=>current()&&projectWorkspace.value===workspace,message=>{if(current())homeConversationMessage.value=message;},
          plan.kind==='MEASURED',{meters:rows.map(row=>({number:row.meter.number,billMonths:row.meter.months.map(month=>month.month),
            ...(scheduleMismatch.has(row.meter.number)?{scheduleMismatch:scheduleMismatch.get(row.meter.number)!}:{})})),
            businessMonth:seed.businessMonth,mode:plan.kind,rounds:(review.ownershipRound?1:0)+(automatic?0:1),...(intent==='MEASURED_ONLY'?{measuredOnly:true}:{}),
            ...(materialCreationReceipts.get('bill-'+id)?.receipt.project?.projectId===projectId?{firstProposal:{modelInputs:seed.modelInputs}}:{})});
        if(!current())return;
        receiptProposals=result.meters.flatMap(meter=>meter.ordinal!==undefined&&meter.proposalId
          ?[{ordinal:meter.ordinal,proposalId:meter.proposalId}]:[]).slice(0,32);
        const message='已采用 '+rows.length+' 个计量点的账单。'+(result.meters.length
          ? '已保存 '+result.meters.length+' / '+rows.length+' 个计量点的测算结果，'+
            (receiptProposals.length?'已生成 '+receiptProposals.length+' 份逐表方案。':'尚未生成逐表方案。')+
            result.meters.map(m=>m.label+'使用'+(m.source==='MEASURED'?'独立实测':'本表账单与专家规则模拟')).join('，')+'。'+
            (scheduleMismatch.size?' 系统时段与部分票面分档不一致，已保留原值。模拟时仅对核对相符的冲突月份采用本表月总量。':'')+
            ' 未核实各表无重叠，不生成全厂财务合计。'
          : '暂未生成方案。');
        receiptMessage=[message,scheduleMismatch.size&&!result.meters.length?'系统时段与部分票面分档不一致，已按原值保留。':'',
          ...(result.blocked??[]).slice(0,10).map(r=>r.label+'：'+r.reason)].filter(Boolean).join('\n');
        updateBillZipItem({...entry,phase:'load-result',result,message});
      }
    }else if(perMeter&&wantsPlan&&!touWarnings?.length&&rows.every(row=>row.meter.months.length===12)){
      const result=await workspace.runAssistantMeterLoads(perMeter,undefined,[],()=>current()&&projectWorkspace.value===workspace,
       message=>{if(current())homeConversationMessage.value=message;},true);
      if(!current())return;
      updateBillZipItem({...entry,phase:'load-result',result,message:'已分别保存各表测算。未核实各表无重叠，不生成全厂财务合计。'});
    }else{
      updateBillZipItem({...entry,phase:'finished',message:`已保存 ${rows.length} 个计量点的账单资料。${wantsPlan&&!perMeter?' 要按实际用电出方案，请分别补充带完整表号的逐时负荷；不把全厂负荷分给各表。':''}${touWarnings?.length?' 系统时段与部分票面分档不一致，已按原值保留：'+touWarnings.join('；'):''}`});
    }
    billZipOriginals.delete(id);guidedProject.value=null;expandedProjectPage.value='METER';homeConversationMessage.value='';
    if(receiptMessage&&projectId&&current()){
      try{
        await invokeDesktopCommand<HomeConversationTurn[]>('append_home_conversation',{accountEpoch:epoch,
          message:review.objective,localAnswer:receiptMessage,localArchiveProjectId:projectId,
          ...(review.exchangeId?{localArchiveExchange:{id:review.exchangeId}}:{}),
          ...(receiptProposals.length?{localArchiveProposals:receiptProposals}:{})});
      }catch{
        if(current())homeConversationMessage.value='项目资料仍在，日常对话链接尚未保存。可从项目列表打开。';
      }
    }

  }catch(cause){
    if(current()){const latest=billZipItems.value.find(item=>item.id===id);if(latest?.phase==='ready')updateBillZipItem({...latest,projectId,error:cause instanceof Error?cause.message:'本批资料尚未全部保存，请重试。'});}
  }finally{zipReading.value=false;batchLoadRunning.value=false;}
}

async function confirmBillZip(id: number, confirmation: BillZipConfirmation, auto=false) {
  const review = visibleBillZipItems.value.find(item => item.id === id);
  const flow = activeGuidedZip.value;
  if (zipReading.value || draftSaving.value || review?.phase !== 'ready' ||
      (flow?.archiveId === id && flow.stage !== 'result') ||
      review.adoptedKeys?.includes(confirmation.meter.key) || !requireProjectAccess()) return;
  if(assistantProjectGoal(review.objective)==='EXPORT'||assistantBoundary(review.objective,'ATTACHMENT').readOnly)return;
  const {epoch}=productAccountState.value;
  let projectId=review.projectId,materialToken=materialContext(),materialTicket=materialGeneration;
  const current=()=>epoch===productAccountState.value.epoch&&projectId===conversationProjectId.value&&materialToken===materialContext()&&materialTicket===materialGeneration;
  const { meter, year, settings } = confirmation;
  let measuredLoad:import('./application/couplingImports').HourlyImport|null=null;
  if(review.projectId===null&&(hasArchiveLoad(review.data)||requiresMeasuredLoad(review.objective))&&assistantProjectGoal(review.objective)==='PROPOSAL'){
    measuredLoad=completeSingleMeterArchiveLoad(review.data,meter,settings.businessMonth??newProjectBusinessMonth());
    if(!measuredLoad){updateBillZipItem({...review,error:'尚未确认这份完整的实测负荷属于该计量点，本次不按模拟负荷替代。'});return;}
  }
  updateBillZipItem({ ...review, error: '' });
  zipReading.value = true;
  try {

    if (review.projectId) {
      if(review.existingModels){
        const existing=await invokeDesktopCommand<MeterRead>('read_project_meter_scope',{projectId:review.projectId,workspaceId:review.projectId,page:'SETTINGS'});
        if(!current())return;
        if(JSON.stringify(existing.models)!==JSON.stringify(review.existingModels)){
          updateBillZipItem({...review,error:'项目模型已变化，请重新核对这份资料；当前模型未修改。'});return;
        }
      }
      const workspace = projectWorkspace.value;
      const error = await workspace?.selectAssistantBillMeter(meter);
      if(!current())return;
      if (error || !workspace) {
        updateBillZipItem({ ...review, error: error || '请等待项目加载后重试。' });
        return;
      }
    } else {
      const seed={...settings,businessMonth:settings.businessMonth??newProjectBusinessMonth(),confirmSettingsInChat:true};
      confirmation={...confirmation,settings:seed};
      await createProject('SINGLE_ENTERPRISE',seed,undefined,undefined,materialCreationAction('bill-'+id,(id,context,generation)=>{projectId=id;materialToken=context;materialTicket=generation;}));
      if(!current())return;
      if(guidedProject.value?.seed!==seed||!conversationProjectId.value){
        updateBillZipItem({...review,error:projectMessage.value||'暂时无法创建项目，请重试。'});
        return;
      }
      projectId=conversationProjectId.value;
    }
    if(!projectId)return;
    const originals = billZipOriginals.get(id);
    if (nativeDraft && originals && !review.projectId) await addProjectFiles(projectId, originals);
    if(!current())return;
    billZipOriginals.delete(id);
    updateBillZipItem({...review,projectId,after:homeConversation.value.at(-1)?.id??null,error:''});
    guidedZip.value={id:projectId,confirmation,archiveId:id,epoch,newProject:review.projectId===null,
      ...(measuredLoad?{measuredLoad}:{}),stage:'settings',pending:false,message:'正在读取项目和地区资料…',error:'',previousVersion:null,rounds:(review.ownershipRound?1:0)+(auto?0:1),auto:auto||assistantProjectGoal(review.objective)==='PROPOSAL'&&parentAssistantModel(confirmation.settings.models)};
  } catch {
    if(current())updateBillZipItem({ ...review, error: '暂时无法采用所选账单，请重试。' });
  } finally {
    zipReading.value = false;
  }
}

function openAssistantBill(meter:BillZipMeter|null = null) {
  const error = projectWorkspace.value?.openAssistantBill(meter ?? undefined);
  if (error) homeConversationMessage.value = error;
}
watch([activeGuidedZip,projectAiState],async ([flow,state])=>{
  const workspace=projectWorkspace.value;
  if(!flow||!state||!workspace||state.busy||flow.pending||flow.error)return;
  const current=()=>activeGuidedZip.value?.confirmation===flow.confirmation&&projectWorkspace.value===workspace;
  if(flow.stage==='settings'){
    guidedZip.value={...flow,pending:true,message:'正在保存已确认的项目和计量点参数…'};
    try{
      const error=await workspace.applyAssistantBillSettings(flow.confirmation,flow.newProject);
      if(!current())return;
      if(!error)addProjectStep(flow.id,{id:`settings-${flow.archiveId}-${flow.confirmation.ordinal}`,
        label:'项目参数已确认',detail:`计量点 ${flow.confirmation.ordinal} · 尾号 ${flow.confirmation.meter.suffix}`,rows:[
          ['测算模型',flow.confirmation.settings.models?.map(modelLabel).join('、')??''],
          ...(flow.confirmation.settings.transformerKva?[['变压器',flow.confirmation.settings.transformerKva+' kVA'] as const]:[]),
        ]});
      guidedZip.value={...flow,stage:error?'settings':'bill',pending:false,error,
        message:error?'项目参数尚未保存。':'正在按地区准备分时时段…'};
    }catch{if(current())guidedZip.value={...flow,pending:false,error:'未能保存项目参数，请重试。'};}
  }else if(flow.stage==='bill'){
    const adopted=workspace.applyAssistantBillArchive(flow.confirmation.meter,false,flow.measuredLoad);
    if(adopted.error){guidedZip.value={...flow,error:adopted.error};return;}
    const review=billZipItems.value.find(item=>item.id===flow.archiveId);
    if(review?.phase==='ready')updateBillZipItem({...review,adoptedKeys:[...new Set([...(review.adoptedKeys??[]),flow.confirmation.meter.key])]});
    addProjectStep(flow.id,{id:`bill-${flow.archiveId}-${flow.confirmation.ordinal}`,label:'账单已采用',
      detail:`计量点 ${flow.confirmation.ordinal} · 尾号 ${flow.confirmation.meter.suffix}`,rows:[
        ['账期',`${flow.confirmation.year} 年 · ${adopted.months} 个月`],
        ['测算模型',flow.confirmation.settings.models?.map(modelLabel).join('、')??''],
        ...(adopted.touReview?.length?[['账单分档需复核',`${adopted.touReview.join('、')} 分档与当地分时时段不一致，原始分档已保留，请核对。`] as const]:[]),
      ]});
    guidedZip.value=adopted.touReview?.length
      ?{...flow,stage:'bill',message:'原始账单分档已保存，等待复核。',error:`${adopted.touReview.join('、')} 的账单分档与当地分时时段不一致，请在电费单录入核对时段后重试；尚未自动模拟负荷或测算。`}
      :{...flow,stage:'capacity',message:flow.measuredLoad?'已采用计量点实测负荷，正在推荐容量。':'正在模拟负荷并准备容量推荐。'};
  }else if(flow.stage==='capacity'&&flow.auto&&state.recommendation?.busy!==true&&state.ready){
    if(!canConfirmPvProject(flow.confirmation.settings.models??[],state.capacityGroups??[],{}))return;
    confirmAiCalculation();
  }else if(flow.stage==='running'&&state.result&&state.result.version!==flow.previousVersion){
    openAiOutput(state.result.version);
    guidedZip.value={...flow,stage:'result',message:'测算结果已保存。'};
  }else if(flow.stage==='running'&&state.failure){
    guidedZip.value={...flow,stage:'capacity',message:'测算或保存尚未完成，请核对提示后重试。'};
  }
},{flush:'post'});
function retryGuidedBill(){
  if(activeGuidedZip.value)guidedZip.value={...activeGuidedZip.value,error:''};
}
function adjustGuidedCapacity(){
  if(activeGuidedZip.value?.stage==='result')guidedZip.value={...activeGuidedZip.value,
    stage:'capacity',auto:false,rounds:0,message:'请选择新的容量档位并确认，已保存方案仍可在方案列表查看。'};
}
async function recordConfirmationCard(snapshot:import('./application/aiConfirmationPresentation').ConfirmationSnapshot,accept:(saved:boolean)=>void,key:string,change?:AreaConfirmationChange){
 const epoch=productAccountState.value.epoch,projectId=conversationProjectId.value,generation=conversationGeneration;
 const materialId=pendingMaterial.value?.id;
 const revision=projectAiState.value?.revision,meter=JSON.stringify(projectMeterState.value?.scope);
 const current=()=>productAccountState.value.epoch===epoch&&conversationProjectId.value===projectId&&conversationGeneration===generation&&
  projectAiState.value?.revision===revision&&JSON.stringify(projectMeterState.value?.scope)===meter;
 try{
  const turns=await invokeDesktopCommand<HomeConversationTurn[]>('append_home_conversation',{
   ...conversationArgs(epoch,projectId),message:'确认项目资料',localAnswer:'已确认以下信息。',localConfirmation:snapshot,
   ...(key==='pv-area'&&change&&pvTrial.value?.dailyTurnId!==undefined?{localConfirmationChange:{...change,originTurnId:pvTrial.value.dailyTurnId}}:{}),
  });
  const recorded=turns.find(turn=>sameConfirmation(turn.assistant?.confirmationCard,snapshot));
  if(!current()||!recorded){accept(false);return;}
  if(key==='ownership-NEW'&&projectId===null&&materialId&&pendingMaterial.value?.id===materialId)newMaterialConfirmation={epoch,materialId,turnId:recorded.id};
  if(key==='pv-area'&&change&&pvTrial.value?.dailyTurnId!==undefined)pendingAreaConfirmation.value={turnId:recorded.id,originTurnId:pvTrial.value.dailyTurnId,epoch,after:change.after};
  homeConversation.value=conversationTurns(turns);accept(true);
 }catch{accept(false);}
}
let homeVisit = 0;
let conversationGeneration = 0;
const pendingTariffQuestion=shallowRef<PendingTariffQuestion|undefined>();
let tariffScopeEpoch=0;
watch(()=>JSON.stringify(selectedCatalogScope.value),()=>{tariffScopeEpoch++;pendingTariffQuestion.value=undefined;tariffPreview.value=null;},{flush:'sync'});

const enteringHomeConversation=ref(false);
watch(screen, (next, previous) => {
  enteringHomeConversation.value=previous==='start'&&next==='ai-chat';
  homeVisit++; homeProjectSuggestion.value = null;
  if (next !== 'start' && next !== 'ai-chat') {
    pvClarification.value=null;
    pvTrial.value=null;
    trialSaveMessage.value='';
  }
}, { flush: "sync" });
watch([() => productAccountState.value.epoch, conversationProjectId,()=>independentIntake.value?.token,()=>productAccountState.value.user?.userId], async ([epoch, projectId,,draftOwner], previous, onCleanup) => {
  if (!hosted) return;
  conversationGeneration++;
  pendingTariffQuestion.value = undefined;
  let stale = false;
  onCleanup(() => { stale = true; });
  homeConversation.value = [];
  homeConversationMessage.value = "";
  homeConversationSending.value = false;
  homeProjectSuggestion.value = null;
  homeRetryTurn.value = null;
  recommendationsVisible.value = false;
  expandedProjectPage.value = null;
  if (previous?.[0] !== undefined && (previous[0] !== epoch || previous[3] && previous[3]!==draftOwner)) {
    const restore=pendingAiLogin&&pendingAiLogin.projectId===projectId&&productAccountState.value.connected&&
      (!pendingAiLogin.owner||pendingAiLogin.owner===productAccountState.value.user?.userId);
    const preserved=restore?(projectId?projectPrompt.value:homeObjective.value):'';
    homePrompt.value=projectId?'':preserved;
    if(projectId)projectPrompt.value=preserved;
    pendingAiLogin=null;
    aiIntake.value = null;
    storageClarification.value = null;
    pendingStorageProject.value = null;
    guidedProject.value = null;
    guidedZip.value = null;
    billZipItems.value = [];billZipMaterialTokens.clear();materialCreationReceipts.clear();
  }
  if(previous?.[1]!==projectId||previous?.[0]===epoch)projectPrompt.value='';
  if(draftOwner){
    const remembered=readDesktopConversationDraft(localStorage,draftOwner,projectId);
    if(projectId&&!projectPrompt.value)projectPrompt.value=remembered;
    if(!projectId&&!homePrompt.value)homePrompt.value=remembered;
    const revision=projectId?projectComposerRevision:homeComposerRevision;
    const key=durableDraftKey(draftOwner,projectId);
    void (async()=>{
      try{
        await durableDraftWrites.get(key);
        if(stale)return;
        const saved=await invokeDesktopCommand<string>('desktop_conversation_draft',{
          accountEpoch:epoch,ownerId:draftOwner,...(projectId?{projectId}:{}),
        });
        if(stale||typeof saved!=='string'||!saved||
          revision!==(projectId?projectComposerRevision:homeComposerRevision))return;
        if(projectId&&!projectPrompt.value)projectPrompt.value=saved;
        if(!projectId&&!homePrompt.value)homePrompt.value=saved;
      }catch{/* Old local builds can still restore an existing WebView draft. */}
    })();
  }
  aiAccessCode.value=null;
  if(previous?.[1]!==projectId)pendingAiLogin=null;
  homeConversationLoading.value = true;
  try {
    const turns = await invokeDesktopCommand<HomeConversationTurn[]>("read_home_conversation", conversationArgs(epoch, projectId));
    if(!stale){const origin=independentIntake.value;if(origin&&!projectId)origin.baseTurnId=turns.at(-1)?.id??0;homeConversation.value=conversationTurns(turns);}
  } catch {
    if (!stale) homeConversationMessage.value = "对话草稿读取失败，请重试发送或重新打开桌面端。";
  } finally {
    if (!stale) homeConversationLoading.value = false;
  }
}, { immediate: true, flush: "sync" });

watch([materialQueue,homeConversationLoading,conversationProjectId,()=>productAccountState.value.epoch,materialRouting,materialHandling,draftLoading,draftSaving,catalogSelecting,homeConversationSending,zipReading,aiSignInReady,projectAiState,projectMeterState],()=>{
 const queued=materialQueue.value;
 if(!queued||queued.error||materialHandling.value||materialRouting.value||homeConversationLoading.value||draftLoading.value||draftSaving.value||catalogSelecting.value||homeConversationSending.value||zipReading.value||!aiSignInReady.value)return;
 if(queued.material.epoch!==productAccountState.value.epoch){materialQueue.value=null;return;}
 if(independentIntake.value&&independentIntake.value.baseTurnId===undefined){materialQueue.value={...queued,error:'独立资料区未能初始化，文字和原件仍保留；请重试归属。'};return;}
 if(queued.generation!==materialGeneration||queued.context!==materialContext()||queued.target!==conversationProjectId.value){materialQueue.value={...queued,error:'项目或资料会话已变化，本批未处理；请重新确认归属。'};return;}
  if(queued.target&&!canReadProjectMaterial(projectAiState.value,projectMeterState.value,!!queued.material.files?.length,!!queued.material.siteImage))return;
 materialHandling.value=true;
 const current=()=>materialQueue.value?.material.id===queued.material.id&&queued.material.epoch===productAccountState.value.epoch&&queued.generation===materialGeneration&&queued.context===materialContext();
 void(async()=>{
  let failure='';
  try{
   if(queued.material.siteImage)openChatVisual(queued.material.siteImage,queued.material.accept,true);
    else if(queued.material.files){
     const expected=zipSequence+1;
     queuedArchiveId.value=expected;
     await inspectBillArchives(queued.material.files,queued.material.accept??(()=>{}),true,queued.material.prepared,queued.material.text,queued.material.archiveIntent);
     const result=billZipItems.value.find(item=>item.id===expected);
     if(!result||result.phase==='error')failure=result?.phase==='error'?result.message:'资料尚未受理，原件已保留。';
    }
   else{await sendHomeMessage(undefined,queued.material.text,true);failure=homeConversationMessage.value;}
  }catch{failure='资料未能处理，文本和原件保留；可重试归属或取消。';}
  finally{if(current())materialQueue.value=failure?{...queued,error:failure}:null;queuedArchiveId.value=null;materialHandling.value=false;}
 })();
},{flush:'post'});
function withoutKnowledgeAnswers(turns: HomeConversationTurn[]): HomeConversationTurn[] {
  return turns.map(turn => turn.assistant?.kind === "KNOWLEDGE" ? { id: turn.id, message: turn.message } : turn);
}

watch([aiSignInReady, screen, conversationProjectId,()=>independentIntake.value?.token], async ([connected, current, projectId], _, onCleanup) => {
  if (!projectCreation) return;
  if (!connected) {
    pendingTariffQuestion.value = undefined;
    homeAiAvailable.value = false;
    homeProjectSuggestion.value = null;
    homeConversation.value = withoutKnowledgeAnswers(homeConversation.value);
    return;
  }
  if (current !== "start" && !inConversation()) return;
  let stale = false;
  onCleanup(() => { stale = true; });
  const epoch = productAccountState.value.epoch;
  try {
    const status = await invokeDesktopCommand<DesktopAiStatus>("read_desktop_ai_status");
    if (stale || productAccountState.value.epoch !== epoch) return;
    homeAiAvailable.value = status?.chat === true;
    assistantOffered.value = status?.assistant === true;
    if (homeConversationSending.value) return;
    const before = homeConversation.value;
    const turns = await invokeDesktopCommand<HomeConversationTurn[]>("read_home_conversation", conversationArgs(epoch, projectId));
    if (!stale && productAccountState.value.epoch === epoch && before === homeConversation.value && !homeConversationSending.value) {
      homeConversation.value = conversationTurns(turns);
    }
  } catch {
    if (!stale) homeAiAvailable.value = false;
  }
}, { immediate: true, flush: "sync" });

function dailyQuestionWithoutProject(text:string) {
  return refusesProposal(text)&&/(?:[？?]|请问|想了解|请说明|请解释|怎么|如何|多少|什么)/u.test(text);
}

async function answerHomeTurn(turnId: number, accountEpoch: number, projectId: string | null, visit: number, generation: number, ruleVersion = currentAiRuleVersion.value) {
  try {
    const turn = homeConversation.value.find(turn => turn.id === turnId);
    const question = turn?.message;
    const knowledgeOnly = !!question && requestsKnowledgeAnswer(question);
    const discussion=!!question&&(assistantBoundary(question).readOnly||/储能/u.test(question)&&storageDiscussionOnly(question)||!projectId&&dailyQuestionWithoutProject(question));
    const storageRequest = !knowledgeOnly && !discussion && !projectId && !!question && isStorageAssessmentRequest(question);
    const detail = chatDetail.active.value;
    const temporary = temporaryChatDetail.value;
    const preferenceKey = chatDetail.key.value;
    const received = (storageRequest ? turn?.assistant : null) ?? await invokeDesktopCommand<HomeAiAnswer>("ask_home_ai", { ...conversationArgs(accountEpoch, projectId), turnId,
      ...(question && (knowledgeOnly || discussion || isSystemGuideQuestion(question)) ? {questionOnly: true} : {}),
      ...(storageRequest ? {storageAssessment: true} : {}),
      ...(!storageRequest && detail ? {answerDetail: detail} : {}),
      ...(ruleVersion===null?{}:{ruleVersion}) });
    const assistant = knowledgeOnly ? knowledgeOnlyAnswer(received) : received;
    if (conversationGeneration !== generation || !aiSignInReady.value) return;
    homeConversation.value = homeConversation.value.map(turn => turn.id === turnId ? { ...turn, pending: false, assistant } : turn);
    if (!storageRequest && assistant.kind === 'ANSWER' && temporary && temporaryChatDetail.value === temporary
        && chatDetail.key.value === preferenceKey) {
      chatDetail.recordAdoption(temporary);
      temporaryChatDetail.value = null;
    }
    aiAccessCode.value=null;
    if (storageRequest && homeVisit === visit) {
      if (!assistant.storageAssessment) throw Error('AI_PROVIDER_RESPONSE_INVALID');
      await startStorageAssessment(question!, assistant.storageAssessment, accountEpoch, turnId);
    }
    if (!discussion && assistant.kind === "CREATE_PROJECT" && inConversation() && homeVisit === visit) homeProjectSuggestion.value = turnId;
  } catch (reason) {
    if (conversationGeneration !== generation) return;
    const access=conversationAccessCode(reason);
    if(access){
      aiAccessCode.value=access;
      const question=homeConversation.value.find(turn=>turn.id===turnId)?.message;
      if(question){
        if(projectId&&!projectPrompt.value)projectPrompt.value=question;
        else if(!projectId&&!homePrompt.value)homePrompt.value=question;
      }
      if(access==='LOGIN')retainAiLoginDraft();
      homeConversationMessage.value='';
    }else homeConversationMessage.value=conversationAnswerFailure(reason);
    homeRetryTurn.value = turnId;
  }
}

// A saved question must not disappear into a stale capability flag. Refresh when
// disabled or explicitly retried; the native chat command remains the billing boundary.
async function answerSavedRemoteTurn(turnId:number, epoch:number, projectId:string|null, generation:number, ruleVersion:number|null, forceRefresh=false) {
  const visit=homeVisit;
  const current=()=>inConversation()&&homeVisit===visit&&conversationGeneration===generation&&
    conversationProjectId.value===projectId&&productAccountState.value.epoch===epoch&&aiSignInReady.value&&
    homeConversation.value.at(-1)?.id===turnId;
  if(!current())return;
  if(!homeAiAvailable.value||forceRefresh){
    let available=false;
    try {
      const status=projectCreation?await invokeDesktopCommand<DesktopAiStatus>("read_desktop_ai_status"):null;
      if(!current())return;
      available=status?.chat===true;
      homeAiAvailable.value=available;
    } catch {
      if(!current())return;
      homeAiAvailable.value=false;
    }
    if(!available){
      homeRetryTurn.value=turnId;
      homeConversationMessage.value="AI 暂时无法回答。问题已保存，可以稍后重试，不用重新发送。";
      return;
    }
  }
  if(current())await answerHomeTurn(turnId,epoch,projectId,visit,generation,ruleVersion);
}

async function retryHomeAnswer() {
  const pendingStorage = pendingStorageProject.value;
  if (pendingStorage && pendingStorage.epoch === productAccountState.value.epoch) {
    await createStorageAssessmentProject(pendingStorage.seed, pendingStorage.epoch);
    return;
  }
  const turn = homeRetryAvailable.value;
  if (turn === null || homeConversationSending.value || !requireAiSignIn()) return;
  const epoch = productAccountState.value.epoch;
  const projectId = conversationProjectId.value;
  const generation = conversationGeneration;
  homeConversationSending.value = true;
  homeRetryTurn.value = null;
  homeConversationMessage.value = "";
  try { await answerSavedRemoteTurn(turn, epoch, projectId, generation, currentAiRuleVersion.value, true); }
  finally { if (conversationGeneration === generation) homeConversationSending.value = false; }
}

async function acceptHomeProjectSuggestion() {
  const turnId = visibleProjectSuggestion.value;
  if (turnId === null || homeConversationSending.value) return;
  const suggestion = homeConversation.value.find(turn=>turn.id===turnId);
  homeProjectSuggestion.value = null;
  if(suggestion)aiIntake.value=projectAiSeed(suggestion.message);
}

async function confirmAiIntake(){
  const seed=aiIntake.value;
  if(!seed||draftSaving.value||conversationProjectId.value)return;
  const resolved=assistantProjectName({explicit:seed.name,location:assistantExplicitLocation(seed.locationText??''),
    energy:seed.annualKwh?{period:'ANNUAL',kwh:seed.annualKwh}:null,fallback:'新能源项目'});
  await createProject('SINGLE_ENTERPRISE',{...seed,name:resolved.name,temporaryName:resolved.temporary});
  if(screen.value==='project-ai'&&activeAiSeed.value)aiIntake.value=null;
  else homeConversationMessage.value=projectMessage.value||'项目暂未创建，请重试。';
}

function confirmAiCalculation(tiers?: Parameters<InstanceType<typeof ProjectWorkspace>['assistantReview']>[1],requestId?:number){
  // Recheck synchronously at the human action, before entering the workflow.
  // The watcher only updates presentation and cannot authorize this side effect.
  if(requestId!==undefined){
    const now=localMcpSnapshot();
    if(requestId!==localMcpReviewId.value||!localMcpStatus.value?.connected||!now.authorized||!now.signedIn||!now.ready||now.busy||now.failed||
      !sameLocalMcpContext(localMcpReviewContext.value,now.context)){
      if(requestId===localMcpReviewId.value){localMcpReviewContext.value=null;localMcpReviewId.value=null;recommendationsVisible.value=false;}
      localMcpNotice.value='这次请求已失效，请重新读取当前项目后发起确认。';return;
    }
  }
  const state=projectAiState.value;
  if(!state||!projectWorkspace.value?.assistantReview(state.revision,tiers)){
    homeConversationMessage.value='请核对当前资料，等项目保存后再确认测算。';
    return;
  }
  homeConversationMessage.value='';
  if(requestId!==undefined){localMcpReviewContext.value=null;localMcpReviewId.value=null;localMcpNotice.value='已开始测算，完成后可在项目中查看。';}
  const flow=activeGuidedZip.value;
  if(recommendationsVisible.value)recommendationsVisible.value=false;
  const rows=state.capacityGroups?.flatMap(group=>{
    const selected=group.options.find(option=>option.value===(tiers?.[group.model]??group.selected)&&option.available);
    return selected?[[modelLabel(group.model),selected.label] as const]:[];
  })??[];
  if(flow&&(flow.stage==='capacity'||flow.stage==='running')){
    addProjectStep(flow.id,{id:`capacity-${flow.archiveId}-${flow.confirmation.ordinal}-${state.revision}-${JSON.stringify(rows)}`,
      label:'已确认推荐容量',detail:`计量点 ${flow.confirmation.ordinal} · 尾号 ${flow.confirmation.meter.suffix}`,rows});
    guidedZip.value={...flow,stage:'running',previousVersion:state.result?.version??null,message:'正在提交测算并保存本次结果…'};
  }else if(tiers&&rows.length&&conversationProjectId.value){
    addProjectStep(conversationProjectId.value,{id:'capacity-'+crypto.randomUUID(),label:'已确认推荐容量',rows});
  }
}

type PendingParameterEdit={id:string;turnId:number;revision:number;meterNumber:string|null|undefined;meterScope:string|undefined;message:string;change:ProjectParameterChange;material?:QueuedMaterial};
const pendingParameterEdit=shallowRef<PendingParameterEdit|null>(null);
const pendingParameterQuestion=shallowRef<Omit<PendingParameterEdit,'change'>&{question:import('./application/projectParameterEdit').ProjectParameterQuestion}|null>(null);
const parameterApplying=ref(false);
const projectConversationNavigationBusy=computed(()=>screen.value==='project-ai'&&(
 homeConversationSending.value||parameterApplying.value||draftSaving.value||zipReading.value||batchLoadRunning.value||projectReceiptBusy.value||activeGuidedZip.value?.pending===true||projectAiState.value?.busy===true||
 guidedH5.value?.busy===true));
// Invalidate pending work immediately on navigation, before a later render.
watch([conversationProjectId,()=>productAccountState.value.epoch,()=>projectMeterState.value?.scope,screen],()=>{
 if(screen.value!=='project-ai'||assistantProposalRun.value?.id!==conversationProjectId.value||
   assistantProposalRun.value?.scope!==projectMeterState.value?.scope||
   assistantProposalRun.value?.epoch!==productAccountState.value.epoch)assistantProposalRun.value=null;
},{flush:'sync'});
async function confirmWindMechanism(answer:{contextKey:string|undefined;question:import('./application/projectWindMechanism').WindMechanismQuestion;values:Record<string,string>;revision:number;meterNumber:string|null|undefined}){
 const id=conversationProjectId.value,generation=conversationGeneration,epoch=productAccountState.value.epoch,scope=projectMeterState.value?.scope;
 if(!id||parameterApplying.value||answer.contextKey!==epoch+':'+materialContext()+':'+(scope??''))return;
 parameterApplying.value=true;
 const current=()=>conversationProjectId.value===id&&conversationGeneration===generation&&productAccountState.value.epoch===epoch&&projectMeterState.value?.scope===scope;
 try{
  const applied=await projectWorkspace.value?.applyAssistantWindMechanism?.(scope,answer.revision,answer.meterNumber,answer.question,answer.values);
  if(current())homeConversationMessage.value=applied?'':'项目参数或计量点已变化，本次未修改，请重新核对。';
 }catch{if(current())homeConversationMessage.value='这两项参数未能保存，请重试。';}
 finally{parameterApplying.value=false;}
}
watch([conversationProjectId,()=>productAccountState.value.epoch,()=>projectAiState.value?.revision,()=>projectMeterState.value?.scope,screen],()=>{
 const queued=pendingParameterEdit.value?.material;pendingParameterEdit.value=null;pendingParameterQuestion.value=null;
 if(queued&&queued.target===conversationProjectId.value&&queued.material.epoch===productAccountState.value.epoch&&queued.generation===materialGeneration&&queued.context===materialContext()){
  const error='项目准备或计量点已变化，本批尚未修改。原文已保留，请重新确认归属后核对最新差异。';
  homeConversationMessage.value=error;materialQueue.value={...queued,error};
 }
},{flush:'sync'});
async function answerParameterQuestion(answer:{key:string;inputText:string}){
 const owner=pendingParameterQuestion.value;
 if(!owner||owner.question.key!==answer.key||parameterApplying.value||conversationProjectId.value!==owner.id||projectAiState.value?.revision!==owner.revision||projectMeterState.value?.scope!==owner.meterScope)return;
 const review=projectWorkspace.value?.prepareAssistantParameterValue(owner.meterScope,answer.key,answer.inputText);
 if(!review||!('change' in review)){homeConversationMessage.value=review&&'message' in review?review.message:'请核对输入后再试。';return;}
 if(review.change.before!==owner.question.current){homeConversationMessage.value='当前值已变化，请重新提出调整。';return;}
 pendingParameterQuestion.value=null;
 if(review.change.before===review.change.after){homeConversationMessage.value='已保持当前设置。';return;}
 parameterApplying.value=true;
 try{await applyProjectParameter({...owner,message:'',change:review.change});}finally{parameterApplying.value=false;}
}
async function confirmParameterEdit(expected:ProjectParameterChange){
 const edit=pendingParameterEdit.value;
 if(!edit||edit.change!==expected||parameterApplying.value)return;
 pendingParameterEdit.value=null;pendingParameterQuestion.value=null;parameterApplying.value=true;
 try{await applyProjectParameter(edit);}finally{parameterApplying.value=false;}
}
async function applyProjectParameter(edit:{
  id:string; turnId:number; revision:number; meterNumber:string|null|undefined; meterScope:string|undefined; message:string; change:ProjectParameterChange;
}){
  const generation=conversationGeneration,accountEpoch=productAccountState.value.epoch;
  const current=()=>conversationProjectId.value===edit.id&&conversationGeneration===generation&&productAccountState.value.epoch===accountEpoch&&
    projectMeterState.value?.scope===edit.meterScope;
  if(!current()){
    homeConversationMessage.value='计量点已变化，请在要调整的计量点重新提交。';
    return;
  }
  const flow=activeGuidedZip.value;
  const previousVersion=projectAiState.value?.result?.version??null;
  try {
    if(nativeDraft)projectResultLink.value={id:edit.id,turnId:edit.turnId,epoch:accountEpoch,generation,scope:edit.meterScope,previousVersion,...(modificationParameter(edit.change.key)?{parameterKey:edit.change.key}:{})};
    const applied=await projectWorkspace.value?.applyAssistantParameterEdit?.(edit.meterScope,edit.message,edit.revision,edit.meterNumber,edit.change);
    if(!current())return;
    if(!applied){
      projectResultLink.value=null;
      homeConversationMessage.value='项目参数已变化，请重新提出调整。';
      return;
    }
    homeConversationMessage.value='';
    recommendationsVisible.value=false;
    if(previousVersion!==null&&!flow)awaitAssistantProposal(edit.id,previousVersion);
    addProjectStep(edit.id,{id:'parameter-'+crypto.randomUUID(),label:'参数已更新',detail:edit.change.label,
      rows:[['修改前',edit.change.before],['修改后',edit.change.after]]});
    if(flow&&activeGuidedZip.value===flow&&
      (flow.stage==='result'||flow.stage==='capacity'&&/^physical\.(PV|WIND|STORAGE)\.(capacityKw|capacityKwh|capacityTier|unitCount)$/u.test(edit.change.key))){
      guidedZip.value={...flow,stage:'running',previousVersion,message:'正在提交测算并保存本次结果…'};
    }
  } catch (error) {
    if(projectResultLink.value?.turnId===edit.turnId)projectResultLink.value=null;
    if(current())homeConversationMessage.value=error instanceof Error?error.message:'项目参数未能保存，请重试。';
  }
}

function currentResultWorkspace(version?:string){
 const id=conversationProjectId.value,state=projectAiState.value;
 return id&&screen.value==='project-ai'&&activeProject.value?.projectId===id&&!state?.busy&&state?.result&&
  (!version||state.result.version===version)?{id,version:state.result.version,workspace:projectWorkspace.value}:null;
}
function openAiOutput(version?:string){
 if(webEdition){openWebGuide('方案输出');return;}
 const current=currentResultWorkspace(version);
 if(!current?.workspace){homeConversationMessage.value='请先保存当前参数的测算结果，再输出方案。';return;}
 if(projectResultLink.value?.id===current.id&&!projectResultLink.value.target)return;
 current.workspace.prepareAssistantH5(current.version);
 requestedProposal.value={projectId:current.id,version:current.version};homeConversationMessage.value='';
}
function exportAiBaseData(version:string){
 if(webEdition){openWebGuide('导出基础数据');return;}
 const current=currentResultWorkspace(version);
 homeConversationMessage.value=current?.workspace?.openAssistantInputExport(version)?'':'请等待当前测算结果保存后再导出基础数据。';
}
async function saveAiProposal(format:'WORD'|'PDF'|'PPT'|'EXCEL',version:string){
 const current=currentResultWorkspace(version);
 if(!current?.workspace||!guidedH5.value?.canExport)return;
 await current.workspace.exportAssistantProposal(version,format);
}

function openChatVisual(file?: File, accept?: () => void, materialConfirmed=false) {
  if (webEdition) { openWebGuide('场地设计'); return; }
  if (!requireAiSignIn()) return;
  if(file&&!materialConfirmed&&!independentIntake.value){askMaterialOwnership('场地底图：'+file.name,undefined,[file],accept,file);return;}
  const account = productAccountState.value;
  if (!account.user?.userId) return;
  const id = conversationProjectId.value;
  assistantSite.value = { accountId: account.user.userId, epoch: account.epoch,
    ...(id ? { id, name: projectName.value.trim() || '当前项目' } : {}), ...(file ? { image: file } : {}) };
  accept?.();
}
watch(() => productAccountState.value.epoch, () => { assistantSite.value = undefined; });

function openAiSection(section:WorkspacePreviewSection){
  const owner=conversationProjectId.value;
  if(owner&&screen.value==='project-ai'&&activeProject.value?.projectId===owner)projectWorkspace.value?.openAssistantSection(section);
}

type DailyStorageJob={turnId:number;epoch:number;owner:string;status:string;failed:boolean;project?:LocalProject|undefined;seed?:ProjectAiSeed};
const dailyStorageJob=shallowRef<DailyStorageJob|null>(null);
const dailyStorageWorkspace=ref<InstanceType<typeof ProjectWorkspace>|null>(null);
const dailyStorageQuestion=shallowRef<{epoch:number;text:string;rounds:number;period?:'ANNUAL'|'MONTHLY'}|null>(null);
const dailyStorageSubmitting=ref(false);
let savingDailyStorageReceipt:number|null=null;
const dailyStorageState=computed(()=>dailyStorageWorkspace.value?.assistantState?.()??null);
const dailyStorageAccess=()=>projectAccessReady.value&&aiSignInReady.value&&nativeDraft&&loopbackAcceptance;
const ownsDailyStorage=(job:DailyStorageJob)=>dailyStorageJob.value?.turnId===job.turnId&&job.epoch===productAccountState.value.epoch&&job.owner===(productAccountState.value.user?.userId??'LOCAL');
const dailyStorageActive=computed(()=>!!dailyStorageJob.value&&!dailyStorageJob.value.failed);
watch(()=>productAccountState.value.epoch,()=>{dailyStorageJob.value=null;dailyStorageQuestion.value=null;dailyStorageSubmitting.value=false;});
const dailyStorageRetryText='方案暂未完成，已收到的资料仍保留，可以继续生成。';
function failDailyStorage(job:DailyStorageJob,status=dailyStorageRetryText){
 if(ownsDailyStorage(job))dailyStorageJob.value={...dailyStorageJob.value!,failed:true,status};
}
async function startDailyStorage(turnId:number,request:string,known?:{parsed:ProjectAiSeed;region:NonNullable<ReturnType<typeof resolvePvTrialLocation>>['location']}){
 const account=productAccountState.value;
 if(!dailyStorageAccess()||!requestsHomeStorageProject(request)||dailyStorageActive.value)return;
 const prior=dailyStorageJob.value;
 const job:DailyStorageJob={turnId,epoch:account.epoch,owner:account.user?.userId??'LOCAL',status:'正在准备储能测算…',failed:false};
 if(prior?.failed&&prior.project&&prior.seed&&prior.turnId===turnId&&prior.epoch===job.epoch&&prior.owner===job.owner){
  dailyStorageJob.value={...job,project:prior.project,seed:prior.seed,status:'正在恢复同一项目的初测方案…'};return;
 }
 dailyStorageJob.value=job;
 try{
  const country=edition.defaultCountry;
  if(!known){
   const directory=await weatherPort?.distribution(country,sceneNavigationMonth.value,false);
   if(!ownsDailyStorage(job))return;
   if(!directory)throw Error('DAILY_STORAGE_DIRECTORY_UNAVAILABLE');
   const region=resolvePvTrialLocation(request,directory.regions)?.location;
   const city=directory.regions.find(row=>row.regionObjectId===region?.cityObjectId&&row.level==='CITY');
   if(!region||!city){failDailyStorage(job,'暂未匹配项目所在市，请在对话中补充所在地。');return;}
   const parsed=storageAssessment(request,{intent:'ASSESS',model:'STORAGE',location:city.displayName});
   if(!parsed||'question' in parsed){failDailyStorage(job,parsed&&'question' in parsed?parsed.question:dailyStorageRetryText);return;}
   known={parsed:parsed.seed,region};
  }
  const digest=await sha256Data({intent:'DAILY_STORAGE',owner:job.owner,turnId});
  if(!ownsDailyStorage(job))return;
  const operationId=`${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-8${digest.slice(17,20)}-${digest.slice(20,32)}`;
  const seed:ProjectAiSeed={...known.parsed,assessment:{...known.parsed.assessment!,country,location:known.region,operationId}};
  const project=await createProject('SINGLE_ENTERPRISE',seed,undefined,undefined,undefined,()=>ownsDailyStorage(job)&&!!dailyStorageAccess());
  if(!ownsDailyStorage(job))return;
  if(!project){failDailyStorage(job,'暂未能准备项目，请检查连接后继续生成。');return;}
  dailyStorageJob.value={...job,project,seed,status:'正在测算储能并准备初测方案…'};
 }catch{failDailyStorage(job,'暂时无法读取测算所需资料，已保留你的输入。请检查连接后继续生成。');}
}
function retryDailyStorage(turnId:number){
 const turn=homeConversation.value.find(row=>row.id===turnId);
 const request=turn?.assistant?.dailyStorageRequest;
 if(screen.value!=='ai-chat'||!request||turn?.assistant?.dailyStorageReceipt||!requireAiSignIn())return;
 void startDailyStorage(turnId,request);
}
function openDailyStorage(id:string,proposalId?:string){
 if(screen.value!=='ai-chat'||!homeConversation.value.some(t=>{
   const receipt=dailyAssistantProposal(t.assistant);
   return receipt?.projectId===id&&(!proposalId||receipt.proposalId===proposalId);
 }))return;
 if(proposalId)void openProjectProposal(id,{templateId:'',proposalId});
 else void openProject(id,'project-ai');
}
watch([dailyStorageState,dailyStorageJob,dailyStorageWorkspace],async()=>{
 const job=dailyStorageJob.value, state=dailyStorageState.value, workspace=dailyStorageWorkspace.value;
 if(!job?.project||!workspace||job.failed||!state||state.busy||savingDailyStorageReceipt===job.turnId)return;
 if(workspace.dailyStorageProposalFailed?.()){failDailyStorage(job);return;}
 if(state.failure){failDailyStorage(job,'初测暂未完成，已保留资料。请检查项目所需数据后继续生成。');return;}
 if(!state.resume?.usesCurrentInput||!state.resume.proposalsLoaded)return;
 savingDailyStorageReceipt=job.turnId;
 try{
  const saved=await workspace.saveDailyStorageProposal();
  if(!saved||!ownsDailyStorage(job))return;
  const answer=await invokeDesktopCommand<HomeAiAnswer>('save_daily_storage_receipt',{...saved,turnId:job.turnId,accountEpoch:job.epoch});
  if(!ownsDailyStorage(job))return;
  if(screen.value==='ai-chat')homeConversation.value=homeConversation.value.map(t=>t.id===job.turnId?{...t,assistant:answer}:t);
  dailyStorageJob.value=null;await refreshProjects();
 }catch{failDailyStorage(job,'暂未能在对话中显示方案。选择继续会找回已保存的结果，不会重复建项。');}
 finally{if(savingDailyStorageReceipt===job.turnId)savingDailyStorageReceipt=null;}
},{flush:'post'});

// A new user message goes into the normal daily history once. Only then clear its draft.
async function acceptDailyStorage(message:string,input:string,composerRevision:number){
 const account=productAccountState.value, generation=conversationGeneration, visit=homeVisit;
 const pending=dailyStorageQuestion.value?.epoch===account.epoch?dailyStorageQuestion.value:null;
 const explicit=requestsHomeStorageProject(message);
 if(screen.value!=='start'&&screen.value!=='ai-chat'||independentIntake.value||(!explicit&&!pending))return false;
 if(!explicit&&(storageDiscussionOnly(message)||/取消|光伏|光储|风电|充电桩|柴油/u.test(message)||message.length>90)){dailyStorageQuestion.value=null;return false;}
 const rounds=explicit?0:(pending?.rounds??0)+1;
 let request=explicit?message:[pending!.text,message].join('，');
 const before=homeStorageEnergy(request);
 if(!explicit&&before&&!before.period&&/^(?:是|按)?(?:年|全年|年用电量|月|每月|典型月|月用电量)[。！!]?$/u.test(message)){
  const period=message.includes('年')?'全年':'每月';
  request=request+'，'+period+'口径';
  // Keep one quantity, attaching the reply's period to the original use statement.
  request=request.replace(/(?<!年|月)用电/u,period+'用电');
 }
 const current=()=>generation===conversationGeneration&&visit===homeVisit&&account.epoch===productAccountState.value.epoch&&!conversationProjectId.value;
 const publish=async (reply:string,ready=false,known?:Parameters<typeof startDailyStorage>[2],waitForRetry=false)=>{
  const turns=await invokeDesktopCommand<HomeConversationTurn[]>('append_home_conversation',{...conversationArgs(account.epoch,null),message,localAnswer:reply,
    ...(ready?{localStorageRequest:request}:{})});
  if(!current())return;
  homeConversation.value=conversationTurns(turns);
  if(homeComposerRevision===composerRevision&&homeObjective.value===input)updateHomeComposerDraft('');
  if(screen.value==='start'){mode.value='ai';screen.value='ai-chat';}
  if(ready&&!waitForRetry&&turns.at(-1))void startDailyStorage(turns.at(-1)!.id,request,known);
 };
 dailyStorageSubmitting.value=true;
 homeConversationSending.value=true;
 homeConversationMessage.value='';homeProjectSuggestion.value=null;aiIntake.value=null;pendingMaterial.value=null;
 try{
  const energy=homeStorageEnergy(request);
  const directory=await weatherPort?.distribution(edition.defaultCountry,sceneNavigationMonth.value,false).catch(()=>null);
  if(!current())return true;
  if(!directory){
   dailyStorageQuestion.value=null;
   await publish('暂时无法读取项目地区资料。已保留你的输入，连接恢复后可以继续生成。',true,undefined,true);return true;
  }
  const region=resolvePvTrialLocation(request,directory.regions);
  const city=directory.regions.find(row=>row.regionObjectId===region?.location.cityObjectId&&row.level==='CITY');
  const parsed=city?storageAssessment(request,{intent:'ASSESS',model:'STORAGE',location:city.displayName}):null;
  const asks=[...(!city?['项目所在的省、市']:[]),...(!energy?['年用电量或典型月用电量']:!energy.period?['电量是全年还是典型月']:[]),
               ...(parsed&&'question' in parsed&&parsed.field==='DEVICE'?[parsed.question]:[])];
  if(asks.length){
   dailyStorageQuestion.value=rounds<2?{epoch:account.epoch,text:request,rounds}:null;
   await publish((rounds<2?'还请补充：':'暂不能可靠测算，仍缺：')+asks.join('、')+'。');return true;
  }
  if(!region||!parsed||'question' in parsed){await publish('暂未能可靠读取储能参数，请核对后重新发送。');return true;}
  dailyStorageQuestion.value=null;
  await publish('正在准备储能测算…',true,{parsed:parsed.seed,region:region.location});
 }catch(reason){
  if(current()){
   if(String(reason).includes('AI_CHAT_SIGN_IN_REQUIRED')){retainAiLoginDraft();aiAccessCode.value='LOGIN';}
   else homeConversationMessage.value='消息尚未发送，输入已保留，请重试。';
  }
 }finally{if(account.epoch===productAccountState.value.epoch){dailyStorageSubmitting.value=false;homeConversationSending.value=false;}}
 return true;
}

async function openStorageAssessmentProposal() {
  const owner = conversationProjectId.value, workspace = projectWorkspace.value;
  if (!owner || !workspace?.assistantState()?.result) return;
  await changeMode('expert');
  if (activeProject.value?.projectId !== owner || projectWorkspace.value !== workspace) return;
  await workspace.openStorageProposal();
}

async function startStorageAssessment(text:string, reply:StorageAssessmentReply, epoch:number, turnId:number, period?:'ANNUAL'|'MONTHLY') {
  const assessment = storageAssessment(text, reply, period);
  if (!assessment) {
    homeConversationMessage.value = '请明确这次要测算的储能项目。';
    return;
  }
  if ('question' in assessment) {
    storageClarification.value = {text, reply, epoch, turnId, field:assessment.field, period};
    homeConversationMessage.value = assessment.question;
    return;
  }
  const visit = homeVisit;
  const country = edition.defaultCountry;
  const location = await readerWeatherPort?.distribution(country, sceneNavigationMonth.value, false);
  if (productAccountState.value.epoch !== epoch || visit !== homeVisit || conversationProjectId.value) return;
  const region = resolveProjectAiRegion(assessment.seed.locationText!, location?.regions ?? []);
  if (!region?.cityObjectId) {
    storageClarification.value = {text, reply, epoch, turnId, field:'LOCATION', period};
    homeConversationMessage.value = '请补充项目所在的省和市。';
    return;
  }
  const owner = productAccountState.value.user?.userId;
  if (!owner) return;
  const digest = await sha256Data({ intent:'STORAGE_ASSESSMENT', owner, turnId });
  if (productAccountState.value.epoch !== epoch || visit !== homeVisit || conversationProjectId.value) return;
  const operationId = `${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-8${digest.slice(17,20)}-${digest.slice(20,32)}`;
  storageClarification.value = null;
  const seed:ProjectAiSeed = {
    ...assessment.seed, assessment: {...assessment.seed.assessment!, operationId, location:region, country},
  };
  pendingStorageProject.value = {seed, epoch, text};
  await createStorageAssessmentProject(seed, epoch);
}

async function createStorageAssessmentProject(seed:ProjectAiSeed, epoch:number) {
  if (productAccountState.value.epoch !== epoch || conversationProjectId.value) return;
  await createProject('SINGLE_ENTERPRISE', seed);
  if (productAccountState.value.epoch !== epoch) return;
  if (activeAiSeed.value === seed && conversationProjectId.value) {
    pendingStorageProject.value = null;
    pendingLoadCreation = null;
    return;
  }
  homeConversationMessage.value = projectMessage.value || '尚未打开储能草稿，请重试。';
}

function recognizedBillForFollowup(message:string){
 if(screen.value!=='ai-chat'||conversationProjectId.value||zipReading.value||pendingMaterial.value||materialQueue.value||
    !/(?:这份(?:已识别|刚识别|刚上传)的资料|刚才(?:已|刚)?识别的资料|这份资料|这个压缩包)/u.test(message)||
    assistantProjectGoal(message)!=='PROPOSAL')return null;
 const candidates=visibleBillZipItems.value.filter(row=>row.phase==='ready'&&row.projectId===null&&!row.archiveIntent&&row.recognitionId&&!row.exchangeId
    &&billZipOriginals.has(row.id)&&!row.batchSettings&&!row.adoptedKeys?.length);
 return candidates.length===1&&candidates[0]?.phase==='ready'?candidates[0]:null;
}
async function reuseRecognizedBillMaterials(item:NonNullable<ReturnType<typeof recognizedBillForFollowup>>,message:string,input:string){
 const {epoch}=productAccountState.value,generation=materialGeneration,owner=materialContext(),visit=homeVisit,conversation=conversationGeneration,revision=homeComposerRevision;
 const current=()=>productAccountState.value.epoch===epoch&&generation===materialGeneration&&materialContext()===owner&&homeVisit===visit&&
   conversation===conversationGeneration&&visibleBillZipItems.value.some(row=>row===item);
 homeConversationSending.value=true;homeConversationMessage.value='';
 try{
  const turns=await invokeDesktopCommand<HomeConversationTurn[]>('append_home_conversation',{...conversationArgs(epoch,null),message,
    localArchiveExchange:{id:item.recognitionId,original:item.objective},localAnswer:'已沿用这份资料，按你的新要求核对测算条件。'});
  if(!current())return true;
  homeConversation.value=conversationTurns(turns);
  if(homeComposerRevision===revision&&homeObjective.value===input)updateHomeComposerDraft('');
  materialInputExport.value=null;
  updateBillZipItem({...item,objective:message,exchangeId:item.recognitionId!,after:homeConversation.value.at(-1)?.id??item.after,error:''});
 }catch{if(current())homeConversationMessage.value='这条新要求尚未采用，原资料仍保留，请重试。';}
 finally{if(conversation===conversationGeneration)homeConversationSending.value=false;}
 return true;
}

async function sendHomeMessage(relatedQuestion?: string, parameterEntry?: string, materialConfirmed=false,structuredAnswer=false) {
  const tariffTicket=tariffScopeEpoch;
  const projectId = conversationProjectId.value;
  const input = projectId ? projectPrompt.value : homeObjective.value;
  const composerRevision = homeComposerRevision;
  const message = (parameterEntry ?? relatedQuestion ?? input).trim();
  if (!hosted || !message || draftLoading.value || draftSaving.value || homeConversationLoading.value || homeConversationSending.value || projectReceiptBusy.value || dailyStorageActive.value || dailyStorageSubmitting.value) return;
  if (!requireAiSignIn()) return;
  const source=projectId?'PROJECT':'DAILY';
  const boundary=assistantBoundary(message,source);
  const explicitGoal=assistantProjectGoal(message);
  const inputsOnly=boundary.exportOnly||explicitGoal==='EXPORT';
  const savedTariff=homeConversation.value.at(-1)?.assistant?.tariffDetail;
  const tariffContext=pendingTariffQuestion.value??(savedTariff?tariffContextFromDetail(savedTariff,selectedCatalogScope.value):undefined);
  const catalogLookup=!explicitGoal&&!materialConfirmed&&!structuredAnswer&&isDailyTariffLookup(message,boundary,tariffContext);
  if(inputsOnly&&projectId){
    if(webEdition){openWebGuide('导出基础数据');return;}
    const version=projectAiState.value?.result?.version;
    homeConversationMessage.value=version&&projectWorkspace.value?.openAssistantInputExport(version)
      ?'':'当前没有可直接导出的已保存基础数据。本次不测算，也不生成方案。';
    return;
  }
  // Explicit sizing questions may use the transient expert preview only. A
  // quoted, hypothetical or excluded instruction cannot borrow a pending goal.
  const previewOnly=!projectId&&!boundary.knowledge&&!boundary.refused&&!boundary.reported&&
    !inputsOnly&&boundary.readOnly&&isPvAssessmentRequest(message);
  if(boundary.readOnly||inputsOnly){
    const interrupted=!projectId&&!!(pvClarification.value||pvTrial.value)&&boundary.reported&&
      !boundary.knowledge&&interruptsAssistantIntake(message,structuredAnswer);
    if(pvClarification.value)pvClarification.value={...pvClarification.value,goal:null};
    if(pvTrial.value){pvTrial.value={...pvTrial.value,goal:null};pvProjectPhase.value='CHOICE';}
    pendingStorageProject.value=null;dailyStorageQuestion.value=null;storageClarification.value=null;
    pendingParameterEdit.value=null;pendingParameterQuestion.value=null;
    if(interrupted){
      homeConversationMessage.value='这条按假设讨论，不会用来建项目。要按这些条件出方案，请把真实条件和目标一起发给我。';
      return;
    }
  }
  // Established local intents still work offline. Ask for structured interpretation
  // only when no existing expert route has an unambiguous user directive.
  let semantic:SemanticInput|null=null;
  const interpret=boundary.interpret&&!catalogLookup&&!explicitGoal&&!materialConfirmed&&!structuredAnswer&&
    relatedQuestion===undefined&&parameterEntry===undefined&&!requestsSiteDesign(message)&&
    !isSystemGuideQuestion(message)&&!isStorageAssessmentRequest(message)&&!requestsHomeStorageProject(message)&&
    !pvClarification.value&&!pvTrial.value&&!aiIntake.value&&!dailyStorageQuestion.value&&
    !projectAiIntent(message,!!projectId)&&
    (projectId? /改|调整|更新|换成|设为/u.test(message)&&!projectWorkspace.value?.assistantParameterEdit?.(message):
     !readPvProjectIntake(message)&&!/电价|峰谷|代理购电/u.test(message));
  if(interpret){
    const epoch=productAccountState.value.epoch,generation=conversationGeneration,visit=homeVisit;
    const context=workbookContext(),projectRevision=projectComposerRevision,meter=projectAiState.value?.meterNumber;
    const current=()=>epoch===productAccountState.value.epoch&&generation===conversationGeneration&&visit===homeVisit&&
      context===workbookContext()&&meter===projectAiState.value?.meterNumber&&projectId===conversationProjectId.value&&
      projectRevision===projectComposerRevision&&composerRevision===homeComposerRevision;
    homeConversationSending.value=true;
    try{
      const wire=await invokeDesktopCommand<unknown>('interpret_assistant_input',{...conversationArgs(epoch,projectId),source,message});
      if(!current())return;
      semantic=verifiedInterpretation(message,source,wire);
    }catch(reason){
      if(current()){
        const access=conversationAccessCode(reason);
        if(access)aiAccessCode.value=access;
        homeConversationMessage.value=interpretationFailure(reason);
      }
      return;
    }finally{if(generation===conversationGeneration)homeConversationSending.value=false;}
  }
  const knowledgeOnly=boundary.knowledge||semantic?.goal==='KNOWLEDGE';
  const discussionOnly=boundary.readOnly||!!semantic&&['CHAT','READ_ONLY','KNOWLEDGE'].includes(semantic.goal);
  const createOnly=boundary.goal==='CREATE'||semantic?.goal==='CREATE';
  const exportOnly=inputsOnly||semantic?.goal==='EXPORT_INPUTS';
  const proposal=explicitGoal==='PROPOSAL'||semantic?.goal==='PROPOSAL';
  if(!projectId&&relatedQuestion===undefined&&parameterEntry===undefined&&!materialConfirmed&&!structuredAnswer&&boundary.refused&&!exportOnly){
    // An explicit refusal also cancels any unfinished text intake, even when the same
    // message contains a legitimate informational question. Later facts need new intent.
    assistantProposalRun.value=null;pvFirstRun.value=null;closePvTrial();
    pvClarification.value=null;pvProjectPhase.value='CHOICE';aiIntake.value=null;
    dailyStorageQuestion.value=null;storageClarification.value=null;pendingStorageProject.value=null;
    homeProjectSuggestion.value=null;
  }
  if(nativeDraft&&!projectId&&!relatedQuestion&&parameterEntry===undefined&&!materialConfirmed&&!structuredAnswer&&
    !discussionOnly&&!createOnly&&!exportOnly&&!requestsSiteDesign(message)&&
    await acceptDailyStorage(message,input,composerRevision))return;
  const dailyReadOnly=!projectId&&(dailyQuestionWithoutProject(message)||discussionOnly&&!boundary.refused);
  if(!dailyReadOnly&&!knowledgeOnly&&boundary.refused&&!exportOnly){
    assistantProposalRun.value=null;
    pvFirstRun.value=null;closePvTrial();pvClarification.value=null;
    homeConversationMessage.value='本次不创建项目或启动测算。';
    return;
  }
  if(!discussionOnly&&!exportOnly&&!createOnly&&!materialConfirmed&&!structuredAnswer&&relatedQuestion===undefined&&parameterEntry===undefined){
    const ready=recognizedBillForFollowup(message);
    if(ready){await reuseRecognizedBillMaterials(ready,message,input);return;}
  }
  const dailyStorageDiscussion=!projectId&&/储能/u.test(message)&&storageDiscussionOnly(message);
  const ownership=discussionOnly||createOnly||exportOnly||dailyStorageDiscussion?null:projectMaterialScope(message);
  if(!materialConfirmed&&ownership==='NEW'){
    await queueExplicitNewMaterial(message);return;
  }
  const financeSummaryRequest=!!projectId&&projectMeterState.value?.scope==='TOTAL'&&ownership!=='NEW'&&
    /^(?:请|帮我|请帮我)?(?:给我|出|生成|输出)(?:一份|一个)?(?:光伏|光储)?方案[。！!]?$/u.test(message);
  if(!materialConfirmed&&(projectId||!proposal)&&ownership&&!financeSummaryRequest&&!(pvClarification.value||pvTrial.value)&&!independentIntake.value){
    askMaterialOwnership(message,ownership==='CURRENT'&&projectId?'CURRENT':ownership==='NEW'?'NEW':undefined);return;
  }
  const accountEpoch = productAccountState.value.epoch;
  const visit = homeVisit;
  const generation = conversationGeneration;
  const ruleVersion = currentAiRuleVersion.value;
  const projectRules = currentProjectRules.value;
  const guideQuestion = catalogLookup || knowledgeOnly || dailyReadOnly || boundary.reported || semantic?.goal==='READ_ONLY' || isSystemGuideQuestion(message);
  const storageRequest = !discussionOnly && !exportOnly && !createOnly && !guideQuestion && relatedQuestion === undefined && !projectId && isStorageAssessmentRequest(message);
  const pending = pendingStorageProject.value;
  if (storageRequest && pending?.text === message && pending.epoch === accountEpoch) {
    await createStorageAssessmentProject(pending.seed, pending.epoch);
    return;
  }
  const clarification = !guideQuestion && !projectId && relatedQuestion === undefined && storageClarification.value?.epoch === accountEpoch
    ? storageClarification.value : null;
  const clarificationPeriod = clarification?.field === 'PERIOD' && /^(?:按|是)?\s*(年|月)(?:度|用电量|用电|计算)?[。！]?$/u.exec(message)?.[1];
  const storagePeriod = clarificationPeriod === '年' ? 'ANNUAL' : clarificationPeriod === '月' ? 'MONTHLY' : undefined;
  const storageLocation = clarification?.field === 'LOCATION' && /^(?:在|位于)?[\p{Script=Han}·、，\s]{2,20}[。]?$/u.test(message)
    ? message.replace(/^(?:在|位于)/u,'').replace(/。$/u,'').trim() : undefined;
  const storageFollowup = Boolean(storagePeriod || storageLocation);
  const drawingRequest = !discussionOnly && !exportOnly && !createOnly && !dailyReadOnly && relatedQuestion === undefined && requestsSiteDesign(message);
  const spokenCapacity=projectId&&recommendationsVisible.value
    ? /^(?:那就|就|容量)?(?:用|选|采用|设为)?\s*(\d+(?:\.\d+)?\s*(?:kWh|MWh|MWp?|kWp?|千瓦(?:时|峰)?|兆瓦(?:时|峰)?))[。！!]?$/iu.exec(message)
    : null;
  const recommendationModels=projectAiState.value?.models.filter(model=>['光伏','风电','储能'].includes(model))??[];
  const storageUnits=projectId&&recommendationModels.includes('储能')?storageQuantityCommand(message,
    recommendationModels.length===1&&(recommendationsVisible.value||activeGuidedZip.value?.stage==='capacity')):null;
  const parameterMessage=semantic?.edit||( (materialConfirmed&&projectId?currentMaterialCommand(message):null)??storageUnits??(spokenCapacity&&recommendationModels.length===1
    ? recommendationModels[0]+'容量改为'+spokenCapacity[1] : message));
  const review=projectId&&!exportOnly&&!createOnly&&!guideQuestion&&!drawingRequest&&relatedQuestion===undefined
    ? projectWorkspace.value?.assistantParameterEdit?.(discussionOnly?message:parameterMessage)??null : null;
  const parameterEdit=discussionOnly&&review&&!('message' in review)?null:review;
  const editMeterScope=projectMeterState.value?.scope;
  const asksRecommendation=Boolean(!discussionOnly&&!exportOnly&&!knowledgeOnly&&projectId&&!parameterEdit&&
    /(?:推荐|建议)(?:的)?(?:装机|储能|光伏|风电)?(?:容量|档位)|容量推荐/u.test(message));
  const requestedIntent=guideQuestion || drawingRequest || dailyStorageDiscussion || exportOnly ? null :
    createOnly?{kind:'CREATE' as const}:projectAiIntent(message,!!projectId);
  const intent=relatedQuestion===undefined||requestedIntent?.kind==='RESULT'||requestedIntent?.kind==='PARAMETERS'
    ? requestedIntent : null;
  const interactiveRecommendation=asksRecommendation&&!!projectAiState.value?.recommendation;
  const readOnly=!parameterEdit&&!interactiveRecommendation&&!guideQuestion&&!drawingRequest&&projectId&&(!intent||intent.kind==='RESULT'||intent.kind==='PARAMETERS');
  pendingParameterEdit.value=null;pendingParameterQuestion.value=null;
  homeConversationSending.value = true;
  homeConversationMessage.value = "";
  homeProjectSuggestion.value = null;
  homeRetryTurn.value = null;
  try {
  if (!projectId && !createOnly && (previewOnly||!discussionOnly&&!guideQuestion) && !drawingRequest && relatedQuestion === undefined) {
    const earlier=pvClarification.value?.epoch===accountEpoch?pvClarification.value:null;
    const previous=earlier?.value;
    if((earlier||pvTrial.value)&&interruptsAssistantIntake(message,structuredAnswer)){
      // A hypothetical follow-up is neither consent nor input data. A later answer must not
      // silently revive the old intent; keep only the facts recorded before this message.
      if(earlier)pvClarification.value={...earlier,goal:null};
      if(pvTrial.value){pvTrial.value={...pvTrial.value,goal:null};pvProjectPhase.value='CHOICE';}
      homeConversationMessage.value='这条按假设讨论，不会用来建项目。要按这些条件出方案，请把真实条件和目标一起发给我。';
      return;
    }
    const goal=previewOnly?null:exportOnly?'EXPORT':proposal?'PROPOSAL':earlier?.goal??null;
    const usedRounds=earlier?.rounds??(independentIntake.value?.confirmationTurnId==null?0:1);
    if(structuredAnswer&&!assistantCanAsk(usedRounds))return;
    const rounds=Math.min(2,usedRounds+(structuredAnswer||earlier&&!/^重试[。！!]?$/u.test(message)?1:0));
    const intake=readPvProjectIntake(message,previous,materialConfirmed&&!projectId,semantic);
    if(intake){
      // A new accepted candidate invalidates every previous preview before any async read.
      pvTrial.value=null;pvProjectPhase.value='CHOICE';
      pvClarification.value={value:intake,epoch:accountEpoch,goal,rounds};
      const country=priceCountryCode.value;
      const current=()=>conversationGeneration===generation&&homeVisit===visit&&productAccountState.value.epoch===accountEpoch&&country===priceCountryCode.value&&!conversationProjectId.value;
      let region:ReturnType<typeof resolvePvTrialLocation>=null,locationLabel:string|undefined,directoryFailed=false;
      if(intake.locationText){
        try{
          const directory=await readerWeatherPort?.distribution(country,sceneNavigationMonth.value,false);
          directoryFailed=!directory;
          region=resolvePvTrialLocation(intake.locationText,directory?.regions??[]);
          const location=region?.location;
          if(location)locationLabel=directory?.regions.find(row=>row.regionObjectId===(location.countyObjectId??location.cityObjectId))?.displayName;
        }catch{directoryFailed=true;}
      }
      if(!current())return;
      const trial=intake.models.length&&intake.energy?.period&&region&&!needsChargingCount(intake)&&!intake.capacityQuestions?.length?{countryCode:country,...region,...(locationLabel?{locationLabel}:{}),models:intake.models,...(intake.settings?{settings:intake.settings}:{}),energy:{kwh:intake.energy.kwh,period:intake.energy.period}}:null;
      const autoGoal=trial&&parentAssistantModel(trial.models)?goal:null;
      // Explicit new-project intake is a filtered view of the same owner-scoped daily history.
      const pendingTrial=nativeDraft&&autoGoal==='PROPOSAL';
      const reply=trial?(goal==='PROPOSAL'?'已收到项目资料。':goal==='EXPORT'?'已匹配项目地区，正在准备基础数据。':'可以先导出基础数据，或按推荐容量出方案。'):directoryFailed?'暂时查不到地区，已填写的内容都在。请检查网络后重试。':rounds>=2?'关键信息仍未齐，本次没有建项。':intake.models.length&&intake.energy?.period&&!region&&!needsChargingCount(intake)?'项目在哪个省、市？请补充项目所在地。':'请补充下方缺少的资料，我会按已提供的信息继续。';
      const turns=await invokeDesktopCommand<HomeConversationTurn[]>('append_home_conversation',{...conversationArgs(accountEpoch,null),message,localAnswer:reply,...(pendingTrial?{localTrialProposal:true}:{})});
      if(!current())return;
      homeConversation.value=conversationTurns(turns);
      if(relatedQuestion===undefined&&homeComposerRevision===composerRevision&&homeObjective.value===input&&(parameterEntry===undefined||materialConfirmed&&input.trim()===message))updateHomeComposerDraft('');
      pvClarification.value=trial?null:{value:{...intake,...(region?region:{})},epoch:accountEpoch,goal,rounds,directoryFailed};
      if(trial){
        const turn=turns.at(-1);
        const dailyTurnId=pendingTrial&&turn?.assistant?.dailyTrialPending&&turn.message===message?turn.id:undefined;
        let id=crypto.randomUUID();
        if(dailyTurnId!==undefined){
          const digest=await sha256Data({intent:'DAILY_TRIAL',owner:productAccountState.value.user?.userId??'LOCAL',turnId:dailyTurnId});
          if(!current())return;
          id=`${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-8${digest.slice(17,20)}-${digest.slice(20,32)}`;
        }
        pvTrial.value={id,input:trial,goal:autoGoal,rounds,dailyTurnId};
        pvProjectPhase.value=autoGoal==='PROPOSAL'?'CAPACITY':'CHOICE';trialSaveMessage.value='';}
      if(screen.value==='start'){mode.value='ai';screen.value='ai-chat';}
      return;
    }
    if(structuredAnswer){trialSaveMessage.value='未能采用这次填写，已提供资料和卡片草稿保留。请核对字段或取消。';return;}
    pvClarification.value=null;
    pvTrial.value=null;
   }
  if(exportOnly){
    homeConversationMessage.value='请附上要导出的账单或负荷资料，或在已保存项目中导出基础数据。本次未建项或测算。';
    return;
  }
  const tariff = catalogLookup && !drawingRequest
    ? await answerPlatformTariff(message,tariffContext,installedAiCatalog,selectedCatalogScope.value,new Date(),spotPricePort.value) : null;
  if (conversationGeneration !== generation || homeVisit !== visit || !aiSignInReady.value||tariff&&tariffTicket!==tariffScopeEpoch) return;
  const query=readOnly&&relatedQuestion===undefined?completeProjectAiQuestion(message,homeConversation.value.at(-1)?.assistant?.projectCard):message;
  const detailKind=readOnly && (/实时电价|现货电价|节点五档/u.test(query)?'SPOT':
    /生产排班|生产天数|休息天数|有效负荷天数|负荷加权天数|数据复核/u.test(query)?'PRODUCTION':null);
  if(detailKind){
    await projectWorkspace.value?.readAssistantBillDetails?.(detailKind);
    if(conversationGeneration!==generation||homeVisit!==visit)return;
  }
  const state=readOnly?projectWorkspace.value?.assistantState?.(true)??null:projectAiState.value;
  const today=new Date();
  const month=today.getFullYear()+'-'+String(today.getMonth()+1).padStart(2,'0');
  const indexed=readOnly?indexedProjectQuestion(query,projectRules):query;
  const direct=readOnly?projectAiLookup(query,state,month):null;
  const lookup=readOnly&&indexed!==query&&!direct?.card?projectAiLookup(indexed,state,month):direct;
  const resume = readOnly && requestsProjectResume(message);
  const localCard = resume ? projectResumeCard(state) : lookup?.card;
  const localRelated=projectAiNeedsConditions(localCard)?[]:projectRelatedQuestions(localCard,state,projectRules,query);
  const intakeUpdate=!discussionOnly&&!storageRequest&&!storageFollowup&&!guideQuestion&&!tariff&&relatedQuestion===undefined&&!projectId&&(intent?.kind==='CREATE'||(aiIntake.value&&/项目名称|项目名|名称|变压器|用电量|工商业|光储|储能|光伏|20\d{2}年|\d{4}-\d{2}|^在/u.test(message)&&!/[？?]$/u.test(message)))
    ? projectAiSeed(message,aiIntake.value??{}) : null;
  const broadProjectQuery=/^(?:查看|解释|看看|请查看)?(?:当前项目|本项目|当前|项目)?(?:的)?(?:本次|上次|已保存)?(?:项目)?(?:测算)?(?:结果|参数)(?:是多少|怎么样)?[？?。]?$/u.test(message);
  let localAnswer=localCard?localCard.label+' · '+localCard.status:
    intent&&(!readOnly||broadProjectQuery) ? projectAiAnswer(intent,state) : null;
  if(storageFollowup)localAnswer='已收到补充资料，正在核对项目条件。';
  else if(storageRequest)localAnswer=null;
  else if(drawingRequest)localAnswer='已打开场地设计。可添加平面参考图、核对尺度，再生成 3D、拓扑和接线。';
  else if(tariff)localAnswer=tariff.text;
  else if(intakeUpdate)localAnswer='请核对建项资料。可补充项目所在地、采用的模型和用电信息；项目名称可稍后再改。';
  else if(intent?.kind==='CREATE'&&projectId)localAnswer='当前是这个项目的独立会话。要建立另一个项目，请返回工作台开始。';
  else if(intent?.kind==='CAPACITY')localAnswer=state?.pvCapacityKw?'请明确给出要采用的光伏容量和单位，例如「光伏容量改为 50 kW」。':'当前项目没有可调整的光伏容量。';
  else if(intent?.kind==='BILL')localAnswer='请在电费单录入中上传或填写对应月份，核对后再采用。';
  else if(projectId&&editMeterScope==='TOTAL'&&assistantProjectGoal(message)==='PROPOSAL')localAnswer=
    '计量点合计只汇总已保存的财务结果。请在对应计量点查看测算，或先补齐各计量点的资料。';
  else if(intent?.kind==='EXPORT')localAnswer=state?.result?'将用本次已保存结果生成方案；可在预览中查看或导出。':'请先保存当前参数的测算结果，再输出方案。';
  if(asksRecommendation&&!localAnswer)localAnswer=state?.recommendation?'请查看按当前项目资料计算的容量档位。':'请先选择计量点及可推荐容量的模型。';
  else if(parameterEdit)localAnswer='message' in parameterEdit?parameterEdit.message:'question' in parameterEdit?'请选择或填写「'+parameterEdit.question.label+'」的新值。':
    parameterEdit.change.before===parameterEdit.change.after?'该参数已经是 '+parameterEdit.change.after+'。':
    state?.revision!=null&&!state.busy?'将按你的要求更新「'+parameterEdit.change.label+'」，并使用当前项目的其他参数测算。':'请等当前项目读完或保存后，再提出变更。';
    const turns = await invokeDesktopCommand<HomeConversationTurn[]>("append_home_conversation", { ...conversationArgs(accountEpoch, projectId), message,
      ...(localAnswer?{localAnswer}:{expectAiAnswer:true}),
      ...(projectId&&state?.revision!=null&&editMeterScope!=='TOTAL'&&parameterEdit&&('question' in parameterEdit||'change' in parameterEdit&&parameterEdit.change.before!==parameterEdit.change.after)
        ?{localProjectResult:{workspaceId:editMeterScope??projectId,baseRevision:state.revision,...(modificationParameter('change' in parameterEdit?parameterEdit.change.key:parameterEdit.question.key)?{parameterKey:'change' in parameterEdit?parameterEdit.change.key:parameterEdit.question.key}:{})}}:{}),
      ...(tariff?.card?{localTariff:tariff.card}:{}), ...(localCard?{localCard,localRelated,...(ruleVersion===null?{}:{ruleVersion})}:{}) });
    if (conversationGeneration !== generation||tariff&&tariffTicket!==tariffScopeEpoch) return;
    if (!projectId && aiSignInReady.value) pendingTariffQuestion.value = tariff?.pending??tariff?.context;
    homeConversation.value = conversationTurns(turns);
    if (relatedQuestion === undefined && parameterEntry === undefined) {
      if (projectId && projectPrompt.value===input) updateProjectComposerDraft("");
      else if (!projectId && homeVisit === visit && homeComposerRevision === composerRevision && homeObjective.value === input) updateHomeComposerDraft("");
    }
    if (homeVisit !== visit) return;
    if (screen.value === "start") {
      mode.value = "ai";
      screen.value = "ai-chat";
    }
    if (clarification && storageFollowup) {
      const original = storageLocation ? `${storageLocation}，${clarification.text}` : clarification.text;
      const reply = storageLocation ? {...clarification.reply, location:storageLocation} : clarification.reply;
      await startStorageAssessment(original, reply, accountEpoch, clarification.turnId, storagePeriod ?? clarification.period);
      return;
    }
    if (localAnswer) {
      if(asksRecommendation){showProjectRecommendations();return;}
      if(parameterEdit){
        if(projectId&&state?.revision!=null&&!state.busy&&projectAiState.value?.revision===state.revision&&projectMeterState.value?.scope===editMeterScope&&'change' in parameterEdit&&parameterEdit.change.before!==parameterEdit.change.after){
          const edit={id:projectId,turnId:turns.at(-1)!.id,revision:state.revision,meterNumber:state.meterNumber,meterScope:editMeterScope,message:parameterMessage,change:parameterEdit.change};
          if(materialConfirmed&&materialQueue.value)pendingParameterEdit.value={...edit,material:materialQueue.value};
          else{parameterApplying.value=true;try{await applyProjectParameter(edit);}finally{parameterApplying.value=false;}}
        }else if(projectId&&state?.revision!=null&&!state.busy&&projectAiState.value?.revision===state.revision&&projectMeterState.value?.scope===editMeterScope&&'question' in parameterEdit){
          pendingParameterQuestion.value={id:projectId,turnId:turns.at(-1)!.id,revision:state.revision,meterNumber:state.meterNumber,meterScope:editMeterScope,message:parameterMessage,question:parameterEdit.question};
        }else if('change' in parameterEdit&&parameterEdit.change.before!==parameterEdit.change.after){
          homeConversationMessage.value='项目准备或计量点已变化，本次未修改；资料仍保留，请重新确认后再核对差异。';
        }
        return;
      }
      if(drawingRequest){openChatVisual();return;}
      if(intakeUpdate)aiIntake.value={...intakeUpdate,intakeOperationId:crypto.randomUUID()};
      if(projectId&&intent?.kind==='BILL')projectWorkspace.value?.openAssistantBill();
      if(projectId&&intent?.kind==='EXPORT'&&state?.result)openAiOutput();
      return;
    }
    const last = turns.at(-1);
    if(last&&lookup?.guide)projectReplyGuide.value={turnId:last.id,text:lookup.guide,generation};
    if(last&&!last.assistant&&inConversation())await answerSavedRemoteTurn(last.id,accountEpoch,projectId,generation,ruleVersion);
  } catch (reason) {
    if (conversationGeneration === generation) {
      if (String(reason).includes('AI_CHAT_SIGN_IN_REQUIRED')) {
        retainAiLoginDraft();aiAccessCode.value='LOGIN';
        return;
      }
      homeConversationMessage.value = relatedQuestion === undefined
        ? "对话草稿保存失败，输入已保留，请重试。" : "问题保存失败，请再次点击重试。";
    }
  } finally {
    if (conversationGeneration === generation) homeConversationSending.value = false;
  }
}

async function startProjectFromHome() {
  projectMessage.value = "";
  await createProject("SINGLE_ENTERPRISE");
  if (screen.value === "start" || inConversation()) {
    homeConversationMessage.value = projectMessage.value || "项目正在处理其他操作，请稍后再试。";
  }
}

function createSidebarProject() {
  if (screen.value === "start" || screen.value === "ai-chat") return startProjectFromHome();
  return createProject("SINGLE_ENTERPRISE");
}
const draftDirty = ref(false);
const draftPersisted = ref(false);
const draftMessage = ref(nativeDraft ? "正在读取草稿…" : "当前无法在这里保存草稿。");
const scopeLabel = computed(() => activeProject.value ? "当前本机项目" : "未放入项目的草稿");
const selections = computed(() => {
  void draftEpoch.value;
  return asDraftContentV4(activeProject.value && projectWorkflow ? projectWorkflow.content
    : draftWorkflow?.content ?? { schemaVersion: 1, objectiveText: "", projectName: "" });
});
const savedWeatherResourceReference=computed(()=>{
 void draftEpoch.value;
 return activeProject.value&&projectWorkflow?projectWorkflow.savedWeatherReference(activeProject.value.projectId):null;
});
// Saved project values are exact Working Data, not settings to be refreshed.
// Otherwise derive the context only from actual selected GEO/classification.
const sceneThresholdContext=computed<StorageThresholdContext|null>(()=>{
 const value=selections.value,country=value.countryCode,geo=value.geoSelection,tariff=value.tariffSelection;
 if(country!==priceCountryCode.value||country!=='CN')return null;
 if(value.storageThreshold)return parseStorageThresholdContext(value.storageThreshold.context);
 const location=savedLoadTouLocation(country,geo,localGeoCatalog.value?.records??verifiedCatalog.value?.['geo-grid'].records??[]);
 const scope=selectedCatalogScope.value,area=geo?.data.priceAreaObjectId,data=tariff?.data;
 if(!location||!scope||scope.countryCode!==country||typeof area!=='string'||!data||data.priceAreaObjectId!==area
  ||geo?.scopeType!==scope.scopeType||(geo.ownerOemId??null)!==scope.ownerOemId)return null;
 try{return parseStorageThresholdContext({countryCode:country,provinceObjectId:location.provinceObjectId,priceAreaObjectId:area,
  scopeType:scope.scopeType,ownerOemId:scope.ownerOemId,dimensions:{userCategory:data.userCategory,userType:data.userType,
   billingMode:data.billingMode,voltageLevel:data.voltageLevel,priceComponent:data.priceComponent,taxIncluded:data.taxIncluded}});}catch{return null;}
});
const sceneThresholdPort=computed(()=>{void productAccountState.value.epoch;const context=sceneThresholdContext.value;
 return nativeDraft&&context?createStorageThresholdSettingsPort(invokeDesktopCommand,context):null;});
const sceneThresholdReferenceLoader=computed(()=>{
 const context=sceneThresholdContext.value,selected=selectedCatalogScope.value;
 if(!context||!nativeCatalogQueryWorkflow||!selected||selected.countryCode!==context.countryCode
  ||selected.scopeType!==context.scopeType||selected.ownerOemId!==context.ownerOemId)return null;
 const scope={...selected,featureCodes:[...selected.featureCodes]},fixed=parseStorageThresholdContext(context);
 return async()=>storageThresholdReferenceFromLatest(fixed,await nativeCatalogQueryWorkflow.latestTariffs(scope,
  {catalogType:'proxy-tariffs',priceAreaObjectId:fixed.priceAreaObjectId,latestValidMonth:true,dimensions:{...fixed.dimensions}}));
});
async function saveProjectThreshold(value:StorageThresholdValue){
 const projectId=activeProject.value?.projectId;
 if(!projectId||projectWorkflow?.projectId!==projectId||draftLoading.value||draftSaving.value||catalogSelecting.value)return;
 try{projectWorkflow.selectStorageThreshold(value);draftDirty.value=true;draftEpoch.value++;await saveDraft(true);}
 catch{draftMessage.value='价差设置未保存到项目，请重新打开项目核对后重试。';}
}
const sceneWorkingContextKey=computed(()=>{void draftEpoch.value;return activeProject.value?.projectId??draftWorkflow?.scratchId??'LOCAL';});
const sceneNavigationMonth=computed(()=>{const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;});
const nativeFormalPort=hosted?createFormalSimulationPort():null;
// A browser signs in to its own site; it reads published data live and calculates in the page.
const simulationReady=computed(()=>webEdition?productAccountState.value.connected:!loopbackAcceptance||loopbackView.value?.connected===true);
const webLoadPort=webEdition?createLoadConfigurationPort():null;
const formalPort=computed(()=>simulationReady.value?nativeFormalPort:null);
const nativeProjectFormalPort=nativeDraft?createProjectFormalPort(()=>projectWorkspace.value?.runToken()??null):nativeFormalPort;
const nativeResidentPort=hosted?createCouplingResidentPort():null;
const nativeProjectResidentPort=nativeDraft?createCouplingResidentPort(()=>projectWorkspace.value?.runToken()??null):nativeResidentPort;
function workspacePorts(project=false,background?:{country:string;runToken:()=>ReturnType<InstanceType<typeof ProjectWorkspace>["runToken"]>}){
 void productCatalogRevision.value;void productAccountState.value.epoch;void optimizationPluginRevision.value;
 // Business workspaces also run inside AI pages. Adopt the original native
 // reader independently of the standalone price library's lazy screen state.
 const currentCountry=background?.country??priceCountryCode.value,scope=selectedCatalogScope.value,spot=hosted?createSpotPricePort():null;
 const sampleProjectId=project&&!background&&activeProject.value?.bundledSample?activeProject.value.projectId:undefined;
 const localComputation=simulationReady.value||!!sampleProjectId;
 const sampleInvoke: typeof invokeDesktopCommand=(command,args,options)=>invokeDesktopCommand(command,
   sampleProjectId?{...(args as Record<string,unknown>|undefined),sampleProjectId}:args,options);
 const invoke=sampleProjectId?sampleInvoke:invokeDesktopCommand;
 const sampleWeather=sampleProjectId?createWeatherResourcePort(invoke):readerWeatherPort;
 const sampleLoad=sampleProjectId?createLoadConfigurationPort(invoke,true):loadConfigurationPort??webLoadPort;
 const projectFormal=background?createProjectFormalPort(background.runToken):sampleProjectId?createProjectFormalPort(()=>projectWorkspace.value?.runToken()??null,invoke):nativeProjectFormalPort;
 const sampleScope=sampleProjectId?editionCatalogScope("CN"):null;
 const localSampleCatalog=sampleScope&&nativeCatalogQueryPort
   ? new CatalogDistributionClient(createCatalogDistributionPort(invoke),"business-1"):null;
 let sampleGeo:Promise<import('./application/catalogTypes').GeoSelectionCatalog|null>|undefined;
 const sampleCatalog=localSampleCatalog&&sampleScope&&nativeCatalogQueryPort
   ? new CatalogQueryWorkflow(createInstalledProjectTariffPort(localSampleCatalog,()=>sampleGeo??=(async()=>{
     const identity=await localSampleCatalog.openInstalledPackage(sampleScope);
     if(identity.status!=="READY")return null;
     return {packageId:identity.packageId,formalRevision:identity.formalRevision,
       ...(identity.projection?{projection:identity.projection}:{}),contentScope:sampleScope,
       "geo-grid":await loadInstalledGeoCatalog(localSampleCatalog)};
   })(),nativeCatalogQueryPort)):null;
 const defaults=sampleProjectId?{
   PV:createSimulationPreviewDefaultsPort(invoke,currentCountry,'PV'),
   WIND:createSimulationPreviewDefaultsPort(invoke,currentCountry,'WIND'),
   STORAGE:createSimulationPreviewDefaultsPort(invoke,currentCountry,'STORAGE'),
   CHARGING:createSimulationPreviewDefaultsPort(invoke,currentCountry,'CHARGING'),
   DIESEL:createSimulationPreviewDefaultsPort(invoke,currentCountry,'DIESEL'),
 }:{PV:pvDefaultPort.value,WIND:windDefaultPort.value,STORAGE:storageDefaultPort.value,CHARGING:chargingDefaultPort.value,DIESEL:dieselDefaultPort.value};
 return createCouplingWorkspacePorts({capacityRules:hosted&&!sampleProjectId?createCapacityRulePort(invokeDesktopCommand):undefined,weatherSeats:hosted&&!sampleProjectId?createWeatherSeatPort(invokeDesktopCommand):undefined,projectSpotImporter:nativeDraft?createProjectSpotImportPort(invokeDesktopCommand):undefined,optimizationPlugin:nativeDraft?createOptimizationPluginPort(invoke):undefined,optimization:nativeDraft&&localComputation?createOptimizationPort(invoke):null,financial:hosted?createFinancialCapabilityPort(invoke):null,recognition:hosted?createDataRecognitionPort(invokeDesktopCommand):undefined,resident:localComputation?(project?(background?createCouplingResidentPort(background.runToken):nativeProjectResidentPort):nativeResidentPort):null,formal:project?(localComputation?projectFormal:null):formalPort.value,suites:hosted?createCoupledParameterSuitePort(invoke):null,defaults,
  readers(country){
   if(!hosted||webEdition&&!simulationReady.value||country!==currentCountry)return {};
   const products=sampleProjectId?new ProductWorkflow(createProductPort(invoke,country)):toolProductWorkflow(country);
   const scenes=sampleProjectId?new SceneWorkflow(createScenePort(invoke,country)):toolSceneWorkflow(country);
   return {products:products?.port??null,scenes,weather:sampleWeather,wind:createWindParametersPort(invoke,country),load:sampleLoad,methods:sampleProjectId?createSceneMethodsPort(invoke,country):sceneMethodsPort.value,professional:sceneProfessionalPort,
    agencyCatalog:sampleCatalog??(project?installedProjectAgency:null)??localAgencyCatalog??(webEdition?nativeCatalogQueryWorkflow:null),agencyRules:createProxyTariffRulePort(invoke,country),
    catalog:sampleCatalog??(project?(installedProjectCatalog??nativeCatalogQueryWorkflow):nativeCatalogQueryWorkflow),scope:sampleScope??(scope?.countryCode===country?scope:null),spot,
    mechanism:createMechanismPricePort(invoke,country),carbon:createCarbonReferencePort(invokeDesktopCommand,country),
    market:createEsgMarketReferencePort(invokeDesktopCommand,country),storageRevenue:createStorageRevenueReferencePort(invokeDesktopCommand,country)};
  }});
}
const couplingWorkspacePorts=computed(()=>workspacePorts());
const projectWorkspacePorts=computed(()=>workspacePorts(true));
const dailyStoragePorts=computed(()=>workspacePorts(true,{country:edition.defaultCountry,runToken:()=>dailyStorageWorkspace.value?.runToken()??null}));
const calculationPorts=computed(()=>workspacePorts(true,{country:edition.defaultCountry,runToken:()=>calculationPage.value?.runToken()??null}));
const formalMeterPort=nativeDraft?createMeterLoadPort():null;
function toolProductWorkflow(country:string){return hosted?new ProductWorkflow(createProductPort(invokeDesktopCommand,country)):null;}
function toolSceneWorkflow(country:string){return hosted?new SceneWorkflow(createScenePort(invokeDesktopCommand,country)):null;}
const formalContextKey=computed(()=>JSON.stringify([activeProject.value?.projectId??null,selections.value.countryCode,selections.value.projectProducts??null,selections.value.pvAdvanced??null,selections.value.weatherResourceReference??null,productAccountState.value.epoch,loopbackView.value?.connected??null]));
const formalProjectType=computed<ProjectType|null>(()=>{
 const scenes=selections.value.projectProducts?.scenes.filter(row=>row.association.modelCode==='PV')??[];
 if(scenes.length!==1)return null;const primary=scenes[0]!.association.primaryClass;
 return primary===null?null:({'户用':'RESIDENTIAL','工商业':'COMMERCIAL_INDUSTRIAL','集中式':'UTILITY_SCALE'} as const)[primary];
});
async function saveScenePvAdvanced(value:{contextKey:string;advanced:PvAdvancedInputs;weatherReference:import('./application/weatherResourceWorkflow').WeatherResourceReference|null}){
 if(!draftWorkflow||draftLoading.value||draftSaving.value||catalogSelecting.value)return;
 if(value.contextKey!==sceneWorkingContextKey.value||value.advanced.countryCode!==selections.value.countryCode
  ||value.advanced.countryCode!==priceCountryCode.value||(activeProject.value&&projectWorkflow?.projectId!==activeProject.value.projectId)){
  draftMessage.value='当前资料已切换，请重新打开场景后保存。';return;
 }
 try{
  if(activeProject.value&&projectWorkflow)projectWorkflow.selectPvAdvanced(value.advanced,value.weatherReference);
  else draftWorkflow.selectPvAdvanced(value.advanced,value.weatherReference);
  draftDirty.value=true;draftEpoch.value++;await saveDraft(false);
 }catch{draftMessage.value='配置尚未保存，请检查当前资料后重试。';}
}
const loadTouLocation = computed(() => {
  void draftEpoch.value;
  const country=savedLoadCountry(projectWorkflow?.content);
  return country && activeProject.value && draftPersisted.value && !draftDirty.value
    ? savedLoadTouLocation(country,selections.value.geoSelection,verifiedCatalog.value?.["geo-grid"].records ?? []) : null;
});
const formalEconomicLocation=computed(()=>{
 const country=selections.value.countryCode,geo=selections.value.geoSelection;
 if(!activeProject.value||!geo)return null;
 return savedLoadTouLocation(country,geo,localGeoCatalog.value?.records??verifiedCatalog.value?.['geo-grid'].records??[]);
});
const formalSpotContext=computed<import('./application/spotPriceLibrary').SpotContext|null>(()=>{
 const country=selections.value.countryCode,geo=selections.value.geoSelection,scope=selectedCatalogScope.value;
 if(!activeProject.value||!geo||!scope||scope.countryCode!==country||geo.scopeType!==scope.scopeType||(geo.ownerOemId??null)!==scope.ownerOemId)return null;
 const location=savedLoadTouLocation(country,geo,localGeoCatalog.value?.records??verifiedCatalog.value?.['geo-grid'].records??[]);
 if(!location)return null;return {source:'platform',countryCode:country,scope:{...scope,featureCodes:['REALTIME_TARIFF']},regionObjectIds:[location.countyObjectId,location.cityObjectId,location.provinceObjectId].filter((id):id is string=>!!id)};
});
const geoLabel = computed(() => {
  const area = selections.value.geoSelection?.data.priceAreaObjectId;
  if (!area || !verifiedCatalog.value) return area ? "已选择，地区名称待读取" : "未选择";
  return String(verifiedCatalog.value["geo-grid"].records.find((item) => item.release.categoryCode === "PRICE_AREA"
    && item.release.objectId === area)?.data.displayName ?? "已选择，地区名称待读取");
});
const touLabel = computed(() => selections.value.touSelection
  ? `${selections.value.touSelection.source === "PERSONAL" ? "我的 · " : "平台 · "}${String(selections.value.touSelection.data.displayName ?? "已选择")}` : "未选择");
const tariffLabel = computed(() => selections.value.retailSelection?.residential ? `平台 · ${String(selections.value.retailSelection.data.displayName)}` : selections.value.countryCode === "VN"
  ? selections.value.retailSelection ? `平台 · ${String(selections.value.retailSelection.data.voltageBandLabel ?? "已选择")}` : "未选择"
  : selections.value.tariffSelection ? `${selections.value.tariffSelection.source === "PERSONAL" ? "我的 · " : "平台 · "}${String(selections.value.tariffSelection.data.voltageLevel ?? "已选择")}` : "未选择");
const catalogOrigin = import.meta.env.VITE_CATALOG_ORIGIN || (import.meta.env.DEV ? "http://127.0.0.1:18009" : "");

function syncViewport() {
  if (window.innerWidth <= 760 && mode.value === "expert") changeMode("ai");
}

// Restore only the existing server session. Never rotate/renew its token on startup.
async function restoreDesktopAccount() {
  if (!productAccountWorkflow) return;
  restoringDesktopAccount.value = true;
  try {
    const initial = await productAccountWorkflow.port.status();
    if (initial.epoch < productAccountState.value.epoch) return;
    applyProductAccount(initial);
    if (!loopbackAcceptance) return;
    await readDirectoryStatus();
    if (!localWechat.value || productAccountState.value.epoch !== initial.epoch) return;
    const restored = initial.connected ? initial : await demoWechat<ProductAccountStatus>('restore');
    if (!restored || productAccountState.value.epoch !== initial.epoch) return;
    applyProductAccount(restored);
    if (restored.connected && !loopbackView.value?.connected) {
      const connected = await connectProductDirectory();
      if (connected && !wechatSignInOpen.value) directoryDialogOpen.value = false;
    }
  } catch {
    // Transient failures keep the native saved session. No cached identity grants access.
  } finally {
    // Existing dialog flags retain any explicit sign-in intent until restoration is settled.
    restoringDesktopAccount.value = false;
  }
}

onMounted(() => {
  void openLocalMcpBridge(localMcpHandler,value=>{localMcpStatus.value=value;}).then(stop=>{if(localMcpClosed)stop();else stopLocalMcp=stop;}).catch(()=>{});
  void restoreDesktopAccount();
  if (isNativeDesktop()) {
    const request = brandRequest;
    void readDesktopBrand().then(brand => {
      installedBrand = brand;
      if (startBrand === undefined && request === brandRequest) desktopBrand.value = brand;
    }).catch(() => {});
  }
  if (productHttps && isNativeDesktop()) {
    window.addEventListener('focus', checkForegroundBrand);
    document.addEventListener('visibilitychange', checkForegroundBrand);
    brandCheckTimer = window.setInterval(() => updateDesktopBrand(), 300_000);
    void listen<{epoch: number; brand: unknown}>('product-desktop-brand', ({payload}) => {
      if (payload.epoch !== productAccountState.value.epoch || brandListenerClosed) return;
      try {
        desktopBrand.value = parseDesktopBrand(payload.brand);
      } catch { /* Keep the last valid view. */ }
    }).then(unlisten => {
      if (brandListenerClosed) unlisten();
      else unlistenBrand = unlisten;
    }).catch(() => {});
  }
  if (nativeDraft && !residentialAcceptance && !loopbackAcceptance) void availableCatalogScopes().then(scopes => {authorizedScopes.value = scopes;}).catch(() => {});
  window.addEventListener("resize", syncViewport);
  if(loopbackAcceptance)window.addEventListener("yhcpower:loopback-expired",expiredLoopback);
  window.addEventListener("focus",wakePublicationSync);window.addEventListener("online",wakePublicationSync);document.addEventListener("visibilitychange",wakePublicationSync);
  syncViewport();
  if (draftWorkflow) {
    void draftWorkflow.load().then((saved) => {
      if (activeProject.value || draftWorkflow.dirty) return;
      if (saved) {
        draftPersisted.value = true;
        objective.value = draftWorkflow.content.objectiveText;
        projectName.value = draftWorkflow.content.projectName;
        draftEpoch.value++;
        draftMessage.value = "已打开草稿，还没有放入项目。";
      } else {
        draftMessage.value = "可以先填写并保存草稿，之后再放入项目。";
      }
    }).catch(() => {
      draftMessage.value = "草稿读取失败，请稍后重试。";
    }).finally(() => { draftLoading.value = false; });
  }
  if (webEdition) {
    window.addEventListener(webSessionEvent, readWebSession);
    window.addEventListener(webPublishedEvent, readPublishedPrices);
    void readWebSession().catch(() => {});
  }
  if (nativeDraft) {
    void refreshProjects();
    if (loopbackAcceptance) {
      void readDirectoryStatus();
    }
    else void syncCatalog();
  }
});
onUnmounted(() => {
  localMcpClosed=true;stopLocalMcp?.();
  window.removeEventListener(webSessionEvent, readWebSession);
  window.removeEventListener(webPublishedEvent, readPublishedPrices);
  brandRequest++;
  brandListenerClosed = true;
  unlistenBrand?.();
  window.clearInterval(brandCheckTimer);
  window.removeEventListener('focus', checkForegroundBrand);
  document.removeEventListener('visibilitychange', checkForegroundBrand);
  window.clearTimeout(accountExpiryTimer);clearCatalogUpdates();clearSpotRegions();pendingLoadCreation?.operation.invalidate();window.removeEventListener("resize", syncViewport);window.removeEventListener("yhcpower:loopback-expired",expiredLoopback);window.removeEventListener("focus",wakePublicationSync);window.removeEventListener("online",wakePublicationSync);document.removeEventListener("visibilitychange",wakePublicationSync);});

const webGuideFeature = ref<string | null>(null);
const openWebGuide = (feature: string) => { webGuideFeature.value = feature; };
provide(webGuideKey, openWebGuide);
// A new-energy project may take its sizes and prices from a calculation project of the same user.
// 后评估 takes its forecast from the saved result of a calculation project of the same user.
provide(forecastReaderKey, async projectId => forecastFrom(await createProjectCouplingPort().open(projectId), projectId));
provide(builtProjectsKey, {
  list: computed(() => projects.value.filter(project => project.workspaceKind === 'COUPLED' && !project.bundledSample && !!project.savedAt)
    .map(project => ({ id: project.projectId, name: project.displayName || '未命名项目' }))),
  async read(projectId) {
    const port = createProjectCouplingPort();
    const opened = await port.openSummary!(projectId);
    try {
      const { content } = opened.draft;
      if (content.schemaVersion !== 4 || !content.couplingWorkspace) throw Error('PROJECT_WITHOUT_CALCULATION');
      const saved = opened.saved?.matchesInput ? opened.saved.result : null;
      return builtFacts(restoreProjectInput(content.couplingWorkspace, content.projectName, content.countryCode), saved?.keyMetrics?.values.firstGenerationKwh.value);
    } finally {
      if (opened.saved) await port.releaseSaved?.(projectId, opened.saved.readToken);
      await port.disposeInput?.();
    }
  },
});
const webExpiring = computed(() => !webEdition || screen.value === "library" ? 0 : expiringSoon(cloudProjectState.value));
const webLoginNotice = computed(() => webEdition && !productAccountState.value.connected
  && (accessTo(accountAccess.value, screen.value).level === "USE" || asksForSignIn(screen.value))
  ? screen.value === "price-library" ? "登录后查看平台电价。" : screen.value === "products" ? "登录后查看产品库。" : simulationScreens.has(screen.value) ? "登录后可以测算，计算在你的浏览器里进行。" : null : null);
function openCustomEdition() {
  webGuideFeature.value = null;
  directoryDialogOpen.value = false;
  appShell.value?.leaveSettings();
  openTeamPlan("library");
}
async function readWebSession() {
  if (!productAccountWorkflow) return;
  applyProductAccount(await productAccountWorkflow.port.status());
}
async function webSignedIn() {
  await readWebSession().catch(() => {});
  if (!productAccountState.value.connected) return;
  directoryDialogOpen.value = false;
  aiSignInRequested.value = false;
}
if (webEdition) watch(() => productAccountState.value.epoch, () => {
  resetClassifiedTariffReads();
  localGeoNavigation.value = null;
  if (productAccountState.value.connected) void readWebCatalog();
});
async function readWebCatalog() {
  const epoch = ++catalogEpoch, scope = editionCatalogScope(priceCountryCode.value);
  selectedCatalogScope.value = scope;
  const now = new Date();
  try {
    const navigation = await nativeCatalogQueryWorkflow!.navigation(scope, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
    if (epoch !== catalogEpoch) return;
    localGeoNavigation.value = navigation;
    catalogStatus.value = "SCOPED_QUERY";
    catalogMessage.value = "";
    if (!priceRegions.value.some(region => region.id === priceRegionId.value)) priceRegionId.value = priceRegions.value[0]?.id ?? "";
  } catch {
    if (epoch !== catalogEpoch) return;
    catalogStatus.value = "FAILED";
    catalogMessage.value = "地区读取失败，请稍后重试。";
  }
}
async function navigate(target: ScreenId, enterProductAccount = false) {
  if (accessTo(accountAccess.value, target).level === "HIDE") target = "start";
  if(target==='ai-chat'&&projectConversationNavigationBusy.value)return;
  if (directoryPageBusy.value) return;
  const requestKey=++projectOpenRequestKey;
  if (webEdition && target === "account" && !productAccountState.value.connected) { openWechatSignIn(); return; }
  if (target === "account" && loopbackAcceptance && !enterProductAccount) {
    if (!loopbackView.value && directoryStatusRequest) await directoryStatusRequest;
    if (requestKey !== projectOpenRequestKey) return;
    if (localWechat.value && !productAccountState.value.connected && !localDirectoryAccountName.value) {
      openWechatSignIn();
      return;
    }
    if (!localWechat.value&&!loopbackView.value?.connected && !loopbackView.value?.knowledgeAccessUntil) {
      directoryDialogOpen.value = true;
      return;
    }
  }
  if(projectWorkspace.value&&target!==screen.value&&!(await projectWorkspace.value.canLeave()))return;
  if(requestKey!==projectOpenRequestKey)return;
  if(coupledProjectActive.value&&expertScreens.has(target))target='project-workspace';
  if(screen.value==='project-workspace'&&target!==screen.value)newlyCreatedProjectId.value=null;
  if((screen.value==='products'&&productEditorBusy.value)||(screen.value==='account'&&accountBusy.value))return;
  if (expertScreens.has(target) && window.innerWidth <= 760) return;
  if (screen.value === "price-library" && target !== "price-library" && priceLibraryPage.value && !priceLibraryPage.value.canLeave()) return;
  if (target !== screen.value && rooftopVisualEntry.value && !await rooftopVisualEntry.value.canLeave()) return;
  if(requestKey!==projectOpenRequestKey)return;
  if (target === "project-workspace" || target === "project-ai" || expertScreens.has(target)) {
    if (activeProject.value) rememberProjectReturn();
    if (target !== "project-ai") mode.value = "expert";
  }
  if (target === "ai-chat") mode.value = "ai";
  screen.value = target;
}

async function openProductAccount() {
  directoryDialogOpen.value = false;
  aiSignInRequested.value = false;
  await nextTick();
  await navigate("account", true);
}

function openTeamPlan(from: "library" | "knowledge") {
  teamPlanReturn.value = from;
  void navigate("team-plan");
}

async function changeMode(target: WorkMode) {
  const requestKey = ++projectOpenRequestKey;
  if (productEditorBusy.value || accountBusy.value || directoryPageBusy.value) return;
  if (target === "expert" && window.innerWidth <= 760) return;
  if (screen.value === "price-library" && priceLibraryPage.value && !priceLibraryPage.value.canLeave()) return;
  if (rooftopVisualEntry.value && !await rooftopVisualEntry.value.canLeave()) return;
  if (screen.value === "project-workspace" && target === "ai" && !(await projectWorkspace.value?.canLeave())) return;
  if (requestKey !== projectOpenRequestKey) return;
  if (screen.value === "project-workspace" && target === "ai") newlyCreatedProjectId.value = null;
  if (activeProject.value) rememberProjectReturn();
  mode.value = target;
  if (target === "ai") {
    if (screen.value !== "ai-chat") screen.value = activeProject.value ? "project-ai" : "start";
  } else if (coupledProjectActive.value) {
    screen.value = "project-workspace";
  } else {
    screen.value = activeProject.value ? "basic-info" : "library";
  }
}

function editProjectName(value: string) {
  projectName.value = value;
  if (activeProject.value) projectWorkflow?.editProjectName(value);
  else draftWorkflow?.editProjectName(value);
  draftEpoch.value++;
  draftDirty.value = true;
  draftMessage.value = nativeDraft ? "当前修改尚未保存。" : "当前修改尚未保存，且无法在这里保存草稿。";
}

function editProjectCountry(countryCode: string) {
  if (!priceCountries.value.some(country => country.code === countryCode)) {
    draftMessage.value = "所选国家/地区暂不可用。";
    return;
  }
  if (activeProject.value) projectWorkflow?.editCountry(countryCode);
  else draftWorkflow?.editCountry(countryCode);
  draftEpoch.value++;
  draftDirty.value = true;
  selectedCatalogScope.value = null;
  priceCountryCode.value = countryCode;
  localGeoCatalog.value = null;localGeoNavigation.value=null;resetClassifiedTariffReads();
  verifiedCatalog.value = null; catalogStatus.value = "PENDING"; void syncCatalog();
  draftMessage.value = "国家或地区已更改，请重新选择电价后保存。";
}

async function saveDraft(fromSimulationButton: boolean) {
  if (!draftWorkflow || draftLoading.value || draftSaving.value || catalogSelecting.value) return;
  if (activeProject.value && projectWorkflow?.projectId !== activeProject.value.projectId) {
    draftMessage.value = "当前项目已切换，没有保存；请重新进入项目核对。";
    return;
  }
  draftSaving.value = true;
  try {
    if (activeProject.value && projectWorkflow) await projectWorkflow.saveDraft();
    else await draftWorkflow.save();
    draftPersisted.value = true;
    draftDirty.value = activeProject.value ? Boolean(projectWorkflow?.dirty) : draftWorkflow.dirty;
    draftEpoch.value++;
    draftMessage.value = fromSimulationButton
      ? "资料已保存，尚未生成全年模拟。"
      : activeProject.value ? "项目资料已保存。" : "草稿已保存，还没有放入项目。";
    if (activeProject.value) void refreshProjects();
  } catch (error) {
    draftMessage.value = String(error).includes("DRAFT_REVISION_CONFLICT")
      ? "保存冲突：草稿已在另一窗口修改。请重新打开核对，两边内容都不会丢失。"
      : "草稿保存失败，请稍后重试。";
  } finally {
    draftSaving.value = false;
  }
}

const sidebarProjects=computed(()=>projects.value.map(p=>({...p,modelLabels:([['PV','光'],['STORAGE','储'],['CHARGING','充'],['WIND','风'],['DIESEL','柴']] as const).filter(([m])=>p.summary?.models?.includes(m)).map(([,label])=>label).join('、')})));
function projectSaved(name:string,state:import('./application/projectCouplingContract').ProjectWorkspaceState,savedAt?:string){
 projectName.value=name;newlyCreatedProjectId.value=null;
 const id=activeProject.value?.projectId;if(!id)return;
 const w=state.workspace,c=w.input.common,regions=w.adopted?.preparation.regions??[];
 const summary={annualEnergyKwh:c.annualEnergyKwh,transformerKva:c.transformerCapacityKva,billing:c.basicChargeMethod==='DEMAND'?'需量计费':'容量计费',models:[...w.input.models],region:[c.provinceObjectId,c.cityObjectId,c.countyObjectId].flatMap(id=>{const r=regions.find(r=>r.regionObjectId===id);return r?[r.displayName]:[];}).join(' / '),hasLoad:Boolean(w.input.load),hasBill:w.input.bill.months.some(m=>m.totalKwh!==null)};
  projects.value=projects.value.map(p=>p.projectId===id?{...p,displayName:name,summary,...(savedAt?{savedAt}:{})}:p);
}
function isProjectScreen(value: ScreenId) {
  return value === "project-workspace" || value === "project-ai" || expertScreens.has(value);
}
function rememberProjectReturn() {
  if (!isProjectScreen(screen.value)) projectReturn = {screen: screen.value, mode: mode.value};
}
function clearActiveProject() {
  projectOpenRequestKey++;
  activeProject.value = null;
  newlyCreatedProjectId.value = null;
  projectProposalEntry.value = null;
  projectWorkflow = hosted ? new ProjectWorkflow(createProjectDraftPort(), undefined, edition.defaultCountry) : null;
  objective.value = draftWorkflow?.content.objectiveText ?? "";
  projectName.value = draftWorkflow?.content.projectName ?? "";
  draftPersisted.value = Boolean(draftWorkflow?.scratchId);
  draftDirty.value = Boolean(draftWorkflow?.dirty);
  draftEpoch.value++;
}
function projectRemoved(){
  const id = activeProject.value?.projectId;
  projectListRequestKey++;
  projects.value = projects.value.filter(project => project.projectId !== id);
  clearActiveProject();
  screen.value = projectReturn.screen;
  mode.value = projectReturn.mode;
  projectMessage.value = "项目已从列表移除。";
}
function requireProjectAccess() {
  if (projectAccessReady.value) return true;
  projectMessage.value = "请先登录，再查看或管理项目。";
  directoryDialogOpen.value = true;
  return false;
}
function mayOpenProject(projectId: string) {
  return projects.value.some(project => project.projectId === projectId && project.bundledSample)
    || requireProjectAccess();
}
watch(projectAccessReady, allowed => {
  if (allowed) { void refreshProjects(); return; }
  projectListRequestKey++;
  projects.value = projects.value.filter(project => project.bundledSample);
  if (productHttps) void refreshProjects();
  if (activeProject.value?.bundledSample) return;
  const inProject = isProjectScreen(screen.value);
  clearActiveProject();
  if (inProject) {
    screen.value = projectReturn.screen;
    mode.value = projectReturn.mode;
  }
}, {flush: "sync"});
watch(() => loopbackView.value, (status, _, cleanup) => {
  if (!status?.connected || !status.projectAccessUntil) return;
  const expiry = status.projectAccessUntil * 1000;
  const timer = window.setTimeout(expiredLoopback, Math.max(0, expiry - Date.now()));
  cleanup(() => window.clearTimeout(timer));
});
watch(() => loopbackView.value?.knowledgeAccessUntil, (expiry, _, cleanup) => {
  if (!expiry) return;
  const timer = window.setTimeout(() => {
    const status = loopbackView.value;
    if (status?.knowledgeAccessUntil === expiry) {
      const updated = { ...status };
      delete updated.knowledgeAccessUntil;
      loopbackView.value = updated;
    }
  }, Math.max(0, expiry * 1000 - Date.now()));
  cleanup(() => window.clearTimeout(timer));
});
async function refreshProjects() {
  const connected = projectAccessReady.value;
  if (!connected && (webEdition || !productHttps)) return;
  const request = ++projectListRequestKey;
  try {
    const rows = await listLocalProjects();
    if (request !== projectListRequestKey || connected !== projectAccessReady.value) return;
    const summaries = await Promise.all(rows.filter(row => connected || row.bundledSample).map(async (row) => {
      if(row.workspaceKind)return row;
      const saved = await createProjectDraftPort().open(row.projectId);
      const workspace=saved?.content.schemaVersion===4?saved.content.couplingWorkspace:null;
      if(workspace){const c=workspace.input.common,regions=workspace.adopted?.preparation.regions??[];return {...row,displayName:saved!.content.projectName,summary:{annualEnergyKwh:c.annualEnergyKwh,transformerKva:c.transformerCapacityKva,billing:c.basicChargeMethod==='DEMAND'?'需量计费':'容量计费',region:[c.provinceObjectId,c.cityObjectId,c.countyObjectId].flatMap(id=>{const name=regions.find(r=>r.regionObjectId===id)?.displayName;return name?[name]:[];}).join(' / '),models:[...workspace.input.models],hasLoad:Boolean(workspace.input.load),hasBill:workspace.input.bill.months.some(m=>m.totalKwh!==null)}};}
      return saved?.content.projectName ? { ...row, displayName: saved.content.projectName } : row;
    }));
    if (request === projectListRequestKey && connected === projectAccessReady.value) {
      projects.value = summaries;
      if (webEdition && webProjectsIncomplete()) projectMessage.value = "部分项目暂时无法读取，请稍后重试。";
    }
  } catch {
    if (request === projectListRequestKey && projectAccessReady.value) projectMessage.value = "项目列表读取失败，请稍后重试。";
  }
}
watch([() => screen.value === "library", () => productAccountState.value.epoch, () => productAccountState.value.connected],
  async ([inLibrary, epoch, connected], previous, onCleanup) => {
    let current = true;
    onCleanup(() => { current = false; });
    if (!inLibrary && previous?.[1] === epoch && previous?.[2] === connected) return;
    cloudProjectState.value = null;
    cloudProjectLoadState.value='idle';
    if (!hosted || !connected) return;
    cloudProjectLoadState.value='loading';
    const result=await refreshCloudProjects(epoch,()=>current);
    if (!current || webEdition) return;
    if (result?.uploadedProjectIds.length) {
      try {
        const received = await invokeDesktopCommand<{imported:number;issues:{projectId:string;code:string}[]}>("sync_cloud_project_uploads", { accountEpoch: epoch });
        if (current && received.imported) await refreshProjects();
        if(current&&received.issues.length)projectMessage.value=`有 ${received.issues.length} 个云端项目未能完整领取，云端副本继续保留；其他项目已分别处理。`;
      } catch {
        if (current) projectMessage.value = "云端项目同步未完成，重新打开项目库可重试。";
      }
    }
  }, { immediate: true });
async function confirmTemporaryProject(entry:TemporaryProject){
  const epoch=productAccountState.value.epoch;
  const owner=productAccountState.value.user?.userId;
  if(!owner)throw Error('ACCOUNT_SESSION_REQUIRED');
  let visualDesign:unknown;
  if(entry.visualSha256){
    const saved=await readSiteDesign(visualScope(owner,entry.projectId));
    if(!saved)throw Error('TEMPORARY_VISUAL_REOPEN_VERIFICATION_REQUIRED');
    await inspectReceivedSiteDesign(visualScope(owner,entry.projectId),saved,true);
    visualDesign=await encodeCloudSiteDesign(saved);
  }
  if(productAccountState.value.epoch!==epoch||productAccountState.value.user?.userId!==owner)throw Error('ACCOUNT_STALE_OPERATION');
  await runCloudProjectAction(
    ()=>invokeDesktopCommand('confirm_temporary_cloud_project',{accountEpoch:epoch,projectId:entry.projectId,versionId:entry.versionId,sha256:entry.sha256,visualSha256:entry.visualSha256,visualDesign}),
    ()=>refreshCloudProjects(epoch),
  );
}
async function receiveTemporaryProject(entry:TemporaryProject){
  const epoch=productAccountState.value.epoch,owner=productAccountState.value.user?.userId;
  if(!owner||!entry.visualSha256)throw Error('TEMPORARY_VISUAL_REOPEN_VERIFICATION_REQUIRED');
  const current=()=>productAccountState.value.epoch===epoch&&productAccountState.value.user?.userId===owner;
  const wire=await invokeDesktopCommand<unknown>('receive_temporary_cloud_visual',{accountEpoch:epoch,projectId:entry.projectId,versionId:entry.versionId,sha256:entry.sha256,visualSha256:entry.visualSha256});
  if(!current())throw Error('ACCOUNT_STALE_OPERATION');
  await receiveSiteDesign(visualScope(owner,entry.projectId),decodeCloudSiteDesign(wire),current);
}
function inspectCloudProject(projectId: string) {
  return invokeDesktopCommand<MissingProjectFile[]>("inspect_cloud_project_upload", { projectId, accountEpoch: productAccountState.value.epoch });
}
async function uploadCloudProject(projectId: string, acknowledgedMissing: string[]) {
  const epoch = productAccountState.value.epoch;
  await runCloudProjectAction(
    ()=>invokeDesktopCommand("upload_cloud_project",{projectId,accountEpoch:epoch,acknowledgedMissing}),
    ()=>refreshCloudProjects(epoch),
    {refreshOnFailure:true},
  );
}
function updateProjectProposalCount(projectId: string, proposalCount: number) {
  if (!projectAccessReady.value && !projects.value.some(project => project.projectId === projectId && project.bundledSample)) return;
  projects.value = projects.value.map(project => project.projectId === projectId ? { ...project, proposalCount } : project);
}

async function readLibraryCoverage(projectId: string) {
  const row = projects.value.find(project => project.projectId === projectId);
  if (!projectAccessReady.value && !row?.bundledSample) return null;
  const savedAt = row?.savedAt;
  if (!savedAt) return null;
  const sources = await invokeDesktopCommand<ProjectLibrarySources | null>("read_project_library_sources", { projectId, savedAt });
  if (!sources || !(projectAccessReady.value || row?.bundledSample) || screen.value !== "library") return null;
  const coverage = projectLibraryCoverage(sources);
  if (coverage.review === "模拟" || !coverage.loadMonths || !sources.bill.months.some(month => month.totalKwh != null)) return coverage;
  const review = await readCouplingProductionStatistics(sources, loadConfigurationPort ?? webLoadPort, projectId).catch(() => null);
  return (projectAccessReady.value || row?.bundledSample) ? projectLibraryCoverage(sources, review) : null;
}

async function openLibraryProposal(projectId: string) {
  if (webEdition) { openWebGuide('方案输出'); return; }
  if (!mayOpenProject(projectId)) return;
  const request = ++projectOpenRequestKey;
  try {
    const [latest] = await proposalPort.list(projectId);
    if (request !== projectOpenRequestKey || screen.value !== "library") return;
    if (latest) await openProject(projectId, "project-workspace", { templateId: "", proposalId: latest.proposalId });
    else projectMessage.value = "该项目暂无已保存方案。";
  } catch {
    if (request === projectOpenRequestKey && screen.value === "library") projectMessage.value = "暂时无法读取已保存方案。";
  }
}

let catalogEpoch = 0;
function invalidateLoopbackViews() {
  if (loopbackView.value?.connected) loopbackView.value = {...loopbackView.value, connected: false};
  clearCatalogUpdates();
  clearSpotRegions();
  pendingLoadCreation?.operation.invalidate();pendingLoadCreation=null;
  window.dispatchEvent(new Event("yhcpower:loopback-changing"));
  catalogEpoch++; catalogClient?.invalidate();
  draftWorkflow?.invalidateCatalogSelections(); projectWorkflow?.invalidateCatalogSelections();
  verifiedCatalog.value=null; localGeoCatalog.value=null;localGeoNavigation.value=null;resetClassifiedTariffReads(); selectedCatalogScope.value=null; authorizedScopes.value=[];
  catalogStatus.value="PENDING"; catalogMessage.value="已退出登录，请登录后查看项目。";
}
function expiredLoopback() {
  invalidateLoopbackViews();
}
function readDirectoryStatus() {
  if (directoryStatusRequest) return directoryStatusRequest;
  directoryStatusLoading.value = true;
  const epoch = catalogEpoch;
  directoryStatusRequest = loopbackStatus().then(status => {
    if (epoch !== catalogEpoch) return;
    loopbackView.value = status;
    if (status.connected) void syncCatalog();
  }).catch(() => {
    if (epoch === catalogEpoch) catalogStatus.value = "FAILED";
  }).finally(() => {
    directoryStatusLoading.value = false;
    directoryStatusRequest = undefined;
  });
  return directoryStatusRequest;
}

function changedLoopback(status:LoopbackStatus) {
  loopbackView.value=status;
  if (status.connected && aiSignInRequested.value) {
    directoryDialogOpen.value = false;
    aiSignInRequested.value = false;
  }
  if(status.connected) { projectMessage.value=""; void syncCatalog(); }
  if(priceLibraryVisible.value)void loadSpotRegions();
}
async function refreshLoopbackFailure(epoch:number) {
  if (!loopbackAcceptance) return;
  try {const status=await loopbackStatus();if(epoch!==catalogEpoch)return;loopbackView.value=status;if(!status.connected)invalidateLoopbackViews();}
  catch {if(epoch===catalogEpoch)invalidateLoopbackViews();}
}
function syncCatalog():Promise<void>{
 const pending=readCatalog();
 catalogSyncPending=pending;
 const clear=()=>{if(catalogSyncPending===pending)catalogSyncPending=undefined;};
 void pending.then(clear,clear);
 return pending;
}
async function readCatalog() {
  const epoch = ++catalogEpoch;
  const timing=startU40PriceTiming('sync');let timingCompleted=false;
  try {
  if (!catalogClient) return;
  const origin=loopbackAcceptance ? loopbackView.value?.origin ?? "" : catalogOrigin;
  if (loopbackAcceptance && !loopbackView.value?.connected) return;
  if (!origin) { catalogStatus.value = "FAILED"; catalogMessage.value = "平台电价暂不可用。"; return; }
  let state;
  let requestScope = selectedCatalogScope.value ?? editionCatalogScope(priceCountryCode.value);
  try {
    if (loopbackAcceptance) {
      const country=priceCountryCode.value;
      const scopes=await availableCatalogScopes();
      if(epoch!==catalogEpoch||country!==priceCountryCode.value)return;
      const scope=scopes.find(s=>s.countryCode===country && s.scopeType==="GLOBAL" && s.ownerOemId===null && [...s.featureCodes].sort().join("|")==="GEO_GRID|PROXY_TARIFF|RETAIL_TOU_TARIFF|TOU_PERIOD");
      if(!scope)throw new Error("LOOPBACK_SCOPE_REFUSED");
      authorizedScopes.value=scopes;selectedCatalogScope.value=scope;requestScope=scope;
      // Settings/checks must not gate the already installed local GEO display.
      void ensureCatalogUpdates(scope);
    }
    if (residentialAcceptance) {
      const country=priceCountryCode.value;
      const resolved=await readAcceptanceCatalogScope(country, availableCatalogScopes);
      if(epoch!==catalogEpoch || country!==priceCountryCode.value)return;
      authorizedScopes.value=resolved.scopes;
      selectedCatalogScope.value=resolved.scope;
      requestScope=resolved.scope; // Native JSON value, before Vue wraps the UI selection in a proxy.
    }
    // Product builds ship a verified catalogue and use native scoped queries when absent.
    const readsInstalledCatalog = productHttps || loopbackAcceptance && loopbackView.value?.environment === 'local';
    state = readsInstalledCatalog
      ? await catalogClient.openInstalledPackage(requestScope)
      : await catalogClient.syncGlobalPackage(origin, requestScope); }
  catch { if (epoch !== catalogEpoch) return; catalogStatus.value = "FAILED"; verifiedCatalog.value = null; await refreshLoopbackFailure(epoch); return; }
  if (epoch !== catalogEpoch) return;
  catalogStatus.value = state.status;
  if((productHttps||loopbackAcceptance&&loopbackView.value?.environment==='local')&&state.status==='NO_VERIFIED_PACKAGE'&&nativeCatalogQueryWorkflow){
    try{
      const now=new Date();const month=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
      const navigation=await nativeCatalogQueryWorkflow.navigation(requestScope,month);if(epoch!==catalogEpoch)return;
      localGeoNavigation.value=navigation;verifiedCatalog.value=null;catalogStatus.value='SCOPED_QUERY';catalogMessage.value='';
      timing.stage('geo',navigation.response.regions.length);timingCompleted=true;
      if(!priceRegions.value.some(r=>r.id===priceRegionId.value))priceRegionId.value=priceRegions.value[0]?.id??'';
    }catch{if(epoch===catalogEpoch){catalogStatus.value='FAILED';catalogMessage.value='地区读取失败，请稍后重试。';}}
    return;
  }
  if (state.status !== "READY") {
    catalogMessage.value = state.status === "OFFLINE" ? "当前离线：已保存资料可查看，暂不能选择新的平台电价。"
      : "平台电价暂不可用，请稍后重试。";
    if (state.status !== "OFFLINE") {
      verifiedCatalog.value = null;
      if(loopbackAcceptance && "reason" in state) catalogMessage.value=state.reason==="LOOPBACK_HTTP_403"?"当前账号不能查看这部分数据，请重新登录。":state.reason==="LOOPBACK_HTTP_503"||state.reason==="CATALOG_STATUS_NOT_READY"?"电价数据还在准备中，请稍后重试。":"连接失败，请检查网络并重新登录。";
      await refreshLoopbackFailure(epoch); return;
    }
  }
  try {
    // The installed regions are not kept waiting: seats that come later refresh what they change.
    const seats=createWeatherSeatPort(invokeDesktopCommand)(requestScope.countryCode).catch(()=>({}))
      .then(value=>{if(epoch===catalogEpoch)regionSeats.value=value;});
    const geo = await loadInstalledGeoCatalog(catalogClient);
    await Promise.race([seats,new Promise(resolve=>setTimeout(resolve,500))]);
    timing.stage('geo',geo.records.length);
    if(epoch!==catalogEpoch)return;
    localGeoCatalog.value=geo;localGeoNavigation.value=null;
    timingCompleted=true;
    if(!priceRegionId.value||!priceRegions.value.some(item=>item.id===priceRegionId.value))
      priceRegionId.value=priceRegions.value[0]?.id??'';
    if(catalogClient.supportsSelectionReads||loopbackAcceptance&&loopbackView.value?.environment==='local'){
      verifiedCatalog.value=null;catalogMessage.value='';void loadRetailConsumer();
      if(priceLibraryVisible.value)void loadSpotRegions();
      return;
    }
    const loaded = await loadInstalledLocalCatalog(catalogClient,priceGeoCatalog.value??undefined);
    if (epoch !== catalogEpoch) return;
    verifiedCatalog.value = loaded;
    if(priceLibraryVisible.value)void loadSpotRegions();
    if (!priceCountries.value.some(country => country.code === priceCountryCode.value)) priceCountryCode.value = edition.defaultCountry;
    if (!priceRegionId.value || !priceRegions.value.some((item) => item.id === priceRegionId.value))
      priceRegionId.value = priceRegions.value[0]?.id ?? "";
    catalogMessage.value = state.status === "READY" ? "" : "当前离线：可查看已保存资料，暂不能选择新的平台电价。";
  } catch (error) {
    if(epoch!==catalogEpoch)return;
    verifiedCatalog.value = null;
    catalogStatus.value = "FAILED";
    catalogMessage.value = String(error).includes("CATALOG_SOURCE_ISSUES_REPAIR_REQUIRED")
      ? "电价需要联网更新后才能查看，已保存的项目不受影响。"
      : "电价读取失败，请稍后重试。";
  }
  }finally{
    if(timing.enabled)void nextTick().then(()=>{timing.stage('render');timing.finish(epoch!==catalogEpoch?'stale':catalogStatus.value==='FAILED'?'error':timingCompleted?'ok':'skip');});
  }
}
let retailRead:Promise<void>|null=null;
let retailReadEpoch=-1;
async function loadRetailConsumer(){
 const geo=priceGeoCatalog.value,epoch=catalogEpoch;
 if(catalogClient?.supportsSelectionReads&&!dialogOpen.value)return;
 if(!catalogClient||!geo||(!catalogClient.supportsSelectionReads&&!loopbackAcceptance)
  ||loopbackAcceptance&&(loopbackView.value?.environment!=='local'||!loopbackView.value?.connected)
  ||(screen.value!=='price-library'&&!dialogOpen.value))return;
 if(verifiedCatalog.value&&sameCatalogGeneration(verifiedCatalog.value,geo))return;
 if(retailRead&&retailReadEpoch===epoch)return retailRead;
 const timing=startU40PriceTiming('consumer');
 const pending=(async()=>{
  let timingOutcome:'ok'|'error'|'stale'='stale';
  try{const installed=await loadInstalledLocalCatalog(catalogClient!,geo);if(epoch===catalogEpoch&&(!loopbackAcceptance||loopbackView.value?.connected)){
    const currentGeo=priceGeoCatalog.value;
    if(!currentGeo||!sameCatalogGeneration(installed,geo)||!sameCatalogGeneration(installed,currentGeo))throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
    verifiedCatalog.value=installed;installedRetailCatalog.value=installed;
    timing.stage('assigned',installed['proxy-tariffs'].records.length);timingOutcome='ok';
  }}
  catch{timingOutcome='error';if(epoch===catalogEpoch)catalogMessage.value='电价读取失败，请稍后重试。';}
  finally{if(timing.enabled)void nextTick().then(()=>{timing.stage('render');timing.finish(epoch!==catalogEpoch?'stale':timingOutcome);});}
 })();retailRead=pending;retailReadEpoch=epoch;
 try{await pending;}finally{if(retailRead===pending)retailRead=null;}
}
watch(()=>[screen.value,dialogOpen.value,priceGeoCatalog.value,JSON.stringify(selectedCatalogScope.value)],()=>{
 const geo=priceGeoCatalog.value;
 if(!geo||installedRetailCatalog.value?.packageId!==geo.packageId)installedRetailCatalog.value=null;
 void loadRetailConsumer();
},{flush:'post'});

function editResidentialOverrides(value: ResidentialOverrides) {
  if (draftLoading.value || draftSaving.value || catalogSelecting.value) return;
  try {
    const current = activeProject.value ? projectWorkflow : draftWorkflow;
    current?.editResidentialOverrides(value);
    draftEpoch.value++; draftDirty.value = true; draftMessage.value = "本项目电价调整尚未保存。";
  } catch { draftMessage.value = "电价调整无效，请核对。"; }
}

async function selectCatalog(kind: "geo" | "tou" | "tariff" | "retail", resolution: CatalogResolution, countryCode?: string) {
  if (catalogSelecting.value) return;
  const scope=selectedCatalogScope.value;
  const scopedChoice=expertQueryPort.value&&scope&&resolution.status==='RESOLVED'
    &&resolution.value.business?.projection==='business-1'
    &&resolution.value.selectionContext?.countryCode===scope.countryCode
    &&resolution.value.scopeType===scope.scopeType&&(resolution.value.ownerOemId??null)===scope.ownerOemId
    &&(kind!=='geo'||Boolean(resolution.value.selectionContext?.selectedRegionObjectId));
  if (!scopedChoice&&(catalogStatus.value !== "READY" || !verifiedCatalog.value))return;
  if (activeProject.value && projectWorkflow?.projectId !== activeProject.value.projectId) {
    draftMessage.value = "当前项目已切换，没有选用；请重新进入项目核对。";
    return;
  }
  catalogSelecting.value = true;
  try {
    const current = activeProject.value ? projectWorkflow : draftWorkflow;
    const prior = kind === "geo" && current ? asDraftContentV4(current.content) : null;
    const accepted = kind === "geo" ? await current?.selectGeo(resolution, countryCode)
      : kind === "tou" ? await current?.selectTou(resolution)
      : kind === "retail" ? await current?.selectRetail(resolution) : await current?.selectTariff(resolution);
    if (!accepted) { draftMessage.value = "内容刚刚有变化，请核对后重新选择。"; return; }
    draftEpoch.value++;
    draftDirty.value = true;
    const clearedPersonal = kind === "geo" && current && prior && (
      (prior.touSelection != null && asDraftContentV4(current.content).touSelection === null)
      || (prior.tariffSelection != null && asDraftContentV4(current.content).tariffSelection === null));
    draftMessage.value = clearedPersonal
      ? "地区已更改，原来的分时时段和电价不再适用，请重新选择后保存。"
      : "已选用平台数据，请记得保存。";
  } catch { draftMessage.value = "平台数据选择失败，请稍后重试。"; }
  finally { catalogSelecting.value = false; }
}

async function openInfoDialog() {
  if ((residentialAcceptance || loopbackAcceptance) && priceCountryCode.value !== selections.value.countryCode) {
    localGeoCatalog.value = null;localGeoNavigation.value=null;resetClassifiedTariffReads();
    priceCountryCode.value = selections.value.countryCode;
    selectedCatalogScope.value = null; verifiedCatalog.value = null; catalogStatus.value = "PENDING";
    await syncCatalog();
  }
  dialogOpen.value = true;
  personalMessage.value = "";
  if (!personalPricePort) return;
  try { personalCopies.value = await personalPricePort.list(); }
  catch { personalCopies.value = []; personalMessage.value = "我的电价库读取失败，请稍后重试。"; }
}

async function selectPersonalPrice(selection: { kind: "tou" | "tariff"; copyId: string; releaseId: string; month: string }) {
  if (!personalPricePort || catalogSelecting.value || draftLoading.value) return;
  if (activeProject.value && projectWorkflow?.projectId !== activeProject.value.projectId) {
    personalMessage.value = "当前项目已切换，没有选用；请重新进入项目核对。";
    return;
  }
  catalogSelecting.value = true;
  try {
    const listed = personalCopies.value.find((item) => item.copyId === selection.copyId);
    const copy = await personalPricePort.read(selection.copyId);
    if (!copy || !listed || copy.revision !== listed.revision) {
      personalCopies.value = await personalPricePort.list();
      personalMessage.value = "个人电价已变化或删除，请重新核对列表后选择；原来的内容没有改变。";
      return;
    }
    const selectedArea = selections.value.geoSelection?.data.priceAreaObjectId;
    if (selectedArea && selectedArea !== copy.priceAreaObjectId) {
      personalMessage.value = "这份电价适用的地区与项目地区不一致，请核对区域后再选择；原来的内容没有改变。";
      return;
    }
    const record = copy.records.find((item) => item.catalogType === (selection.kind === "tou" ? "tou-plans" : "proxy-tariffs")
      && item.month === selection.month && item.sourceRelease.releaseId === selection.releaseId);
    if (!record) { personalMessage.value = "所选个人记录不存在，请重新核对；原来的内容没有改变。"; return; }
    const current = activeProject.value ? projectWorkflow : draftWorkflow;
    const accepted = selection.kind === "tou" ? await current?.selectPersonalTou(copy, record)
      : await current?.selectPersonalTariff(copy, record);
    if (!accepted) { personalMessage.value = "内容刚刚有变化，请核对后重新选择。"; return; }
    draftEpoch.value++;
    draftDirty.value = true;
    personalMessage.value = "已选用我的电价，请记得保存。";
  } catch { personalMessage.value = "我的电价选择失败，请稍后重试。"; }
  finally { catalogSelecting.value = false; }
}

async function createProject(kind: LocalProject["projectKind"], assistantSeed?:ProjectAiSeed, visual?:SiteDesign, trial?:{id:string;state:ProjectWorkspaceState;epoch:number;ai?:boolean;temporaryName?:boolean;current:()=>boolean;dailyTurnId?:number|undefined},materialAction?:MaterialCreationAction,dailyStorageCurrent?:()=>boolean) {
  if(trial&&!trial.current()||materialAction&&!currentMaterialAction(materialAction)||dailyStorageCurrent&&!dailyStorageCurrent())return;
  if (directoryPageBusy.value || !requireProjectAccess()) return;
  if(projectWorkspace.value&&!(await projectWorkspace.value.canLeave()))return;
  if (draftLoading.value || draftSaving.value || catalogSelecting.value || trial&&!trial.current() || materialAction&&!currentMaterialAction(materialAction)) return;
  if (projectWorkflow?.dirty) {
    projectMessage.value = "当前项目有未保存修改，请先保存后创建并进入新项目。";
    return;
  }
  draftSaving.value = true;
  try {
    let created:LocalProject;
    let trialRevision:number|undefined;
    const visualOwner = productAccountState.value.user?.userId ?? '';
    const pending = visual && pendingVisualProject?.owner === visualOwner ? pendingVisualProject : undefined;
    if(materialAction?.receipt.project)created=materialAction.receipt.project;
    else if(pending) created=pending.project;
    else if(projectCreation){
      const country=trial?.state.country??assistantSeed?.assessment?.country??selections.value.countryCode;
      const requestId=trial?.id??assistantSeed?.assessment?.operationId??materialAction?.receipt.requestId??assistantSeed?.intakeOperationId;
      if(!pendingLoadCreation||pendingLoadCreation.kind!==kind||pendingLoadCreation.country!==country||pendingLoadCreation.requestId!==requestId){
        pendingLoadCreation?.operation.invalidate();
        const trialGuard=trial?{current:trial.current}:dailyStorageCurrent?{current:dailyStorageCurrent}:undefined;
        pendingLoadCreation={kind,country,requestId,trialGuard,operation:new LoadProjectCreation({
          read:readDefaultLoadPolicy,
          create:(k,published)=>{if(trialGuard&&!trialGuard.current()||materialAction&&!currentMaterialAction(materialAction))throw Error('STALE_OPERATION');return createLocalProject(k,published,k==='SINGLE_ENTERPRISE'?'COUPLED':undefined);},
        },requestId ? ()=>requestId : undefined,!!requestId||!!trial||!!assistantSeed?.assessment||!!materialAction)};
      }
      if(trial&&pendingLoadCreation.trialGuard)pendingLoadCreation.trialGuard.current=trial.current;
      if(dailyStorageCurrent&&pendingLoadCreation.trialGuard)pendingLoadCreation.trialGuard.current=dailyStorageCurrent;
      created=await pendingLoadCreation.operation.create(kind,country);
      if(!requestId&&!trial&&!assistantSeed?.assessment&&!materialAction)pendingLoadCreation=null;
    }else{if(trial&&!trial.current()||materialAction&&!currentMaterialAction(materialAction))throw Error('STALE_OPERATION');created=await createLocalProject(kind);}
    if(dailyStorageCurrent){
      if(!dailyStorageCurrent())throw Error('STALE_OPERATION');
      await refreshProjects();
      return dailyStorageCurrent()?created:undefined;
    }
    if(materialAction)materialAction.receipt.project=created;
    if(visual) {
      pendingVisualProject={project:created,owner:visualOwner};
      if((productAccountState.value.user?.userId ?? '')!==visualOwner)throw Error('STALE_OPERATION');
      await saveSiteDesign(visualScope(visualOwner,created.projectId),visual);
      pendingVisualProject=undefined;
    }
    if(trial){
      const current=trial.current;
      // The create IPC returns only the immutable project header. The opened draft below proves workspace kind.
      if(!current())throw Error('STALE_OPERATION');
      const flow=new ProjectCouplingWorkflow({...createProjectCouplingPort(),cancel:async()=>{ /* No trial calculations use this project adapter. */ }});
      try {
        const adopted=await adoptSimulationTrial({
          async open(id){
            await flow.open(id);
            const value=flow.draft.content;
            if(value.schemaVersion!==4||!value.couplingWorkspace||flow.draft.revision===null)throw Error('PROJECT_WORKSPACE_REQUIRED');
            return {projectId:flow.draft.projectId!,revision:flow.draft.revision,
              empty:!value.couplingWorkspace.input.models.length&&!value.couplingWorkspace.adopted,
              state:{name:value.projectName,country:value.countryCode,workspace:value.couplingWorkspace}};
          },
          async save(id,expected,state){
            if(flow.draft.projectId!==id||flow.draft.revision!==expected)throw Error('STALE_OPERATION');
            flow.update(state.name,state.country,state.workspace);
            const receipt=await flow.save();
            return {projectId:receipt.projectId,revision:receipt.draftRevision};
          },
        },created.projectId,trial.state,current);
        trialRevision=adopted.revision;
      } finally { flow.dispose(); }
      if(!current())throw Error('STALE_OPERATION');
    }
    newlyCreatedProjectId.value=!trial&&kind==='SINGLE_ENTERPRISE'&&projectCreation?created.projectId:null;
    if(assistantSeed)guidedProject.value={id:created.projectId,seed:assistantSeed,epoch:productAccountState.value.epoch};
    if(materialAction){if(!currentMaterialAction(materialAction))throw Error('STALE_OPERATION');materialCreationIntent={id:materialAction.id,epoch:materialAction.epoch,generation:materialAction.generation,projectId:created.projectId};}
    await refreshProjects();
    if(trial&&!trial.current())throw Error('STALE_OPERATION');
    if(materialAction&&(materialAction.epoch!==productAccountState.value.epoch||materialAction.generation!==materialGeneration))throw Error('STALE_OPERATION');
    if(trial?.ai)openingAiTrialProjectId.value=created.projectId;
    try{await openProject(created.projectId,trial?(trial.ai?'project-ai':'project-workspace'):assistantSeed?'project-ai':'basic-info');}
    finally{if(trial?.ai&&openingAiTrialProjectId.value===created.projectId)openingAiTrialProjectId.value=null;}
    if(materialAction){if(materialCreationIntent?.id!==materialAction.id||materialAction.epoch!==productAccountState.value.epoch||materialAction.generation!==materialGeneration||activeProject.value?.projectId!==created.projectId)throw Error('STALE_OPERATION');materialAction.bind(created.projectId,materialContext(),materialGeneration);}
    if(trial&&(activeProject.value?.projectId!==created.projectId||productAccountState.value.epoch!==trial.epoch))throw Error('TRIAL_PROJECT_OPEN_FAILED');
    const temporaryName=trial?.temporaryName ? trial.state.name : assistantSeed?.temporaryName ? assistantSeed.name : undefined;
    if(temporaryName&&activeProject.value?.projectId===created.projectId)
      aiTemporaryProjectName.value={id:created.projectId,epoch:productAccountState.value.epoch,name:temporaryName};
    if(trial?.ai&&trialRevision!==undefined)pvFirstRun.value={id:created.projectId,epoch:trial.epoch,revision:trialRevision,dailyTurnId:trial.dailyTurnId};
    if(trial||assistantSeed?.intakeOperationId)pendingLoadCreation=null;
    projectMessage.value = "项目已创建。";
    return created;
  } catch(error) {
    const code=String(error);
    projectMessage.value=!projectCreation?'创建项目失败，请稍后重试。'
      :code.includes('CLOUD_PROJECT_QUOTA_REACHED')?`云端项目数量已满（${cloudProjectState.value?.limit??''} 个）。可以先移除不用的项目，或在账户的「专属版本」里增加数量。`.replace('（ 个）','')
      :code.includes('LOAD_POLICY_MISSING')?'暂不能创建项目：所需设置尚未可用，请联系管理员。'
      :code.includes('HTTP_401')||code.includes('SESSION_REQUIRED')||code.includes('CREDENTIAL_REQUIRED')?'连接已过期或未连接，请重新连接后创建项目。'
      :code.includes('HTTP_403')?'当前账号没有读取创建设置的权限，请联系管理员。'
      :code.includes('STALE_OPERATION')?'连接已变化，本次创建未确认，请重新操作。'
      :code.includes('NETWORK')||code.includes('RESPONSE_FAILED')?'暂时无法读取创建所需设置，请检查连接后重试。'
      :code.includes('POLICY_RESPONSE_INVALID')?'读取的创建设置不适用，未创建项目，请联系管理员。'
      :trial?'建项或保存尚未确认，请在本次初测内重试；已读取的资料不会覆盖已有项目。'
      :'创建项目失败，请重试；本次已读取的设置将保留。';
  }
  finally { if(materialAction&&materialCreationIntent?.id===materialAction.id)materialCreationIntent=null;draftSaving.value = false; }
}

async function createProjectFromVisual(design: SiteDesign) {
  const previous = screen.value;
  projectMessage.value = '';
  await createProject("SINGLE_ENTERPRISE", undefined, design);
  if (screen.value !== previous) assistantSite.value = undefined;
  const feedback = projectMessage.value || '项目暂未创建，请检查账号和当前项目的保存状态后重试。';
  rooftopVisualEntry.value?.creationSettled(feedback);
  assistantSiteEditor.value?.creationSettled(feedback);
}

const projectModificationEntry=shallowRef<ProjectModificationLink|null>(null);
const modificationOpening=ref(false);
const modificationNavigationBusy=computed(()=>projectConversationNavigationBusy.value||projectMeterState.value?.busy===true||draftLoading.value||draftSaving.value||
 homeConversationLoading.value||homeConversationSending.value||zipReading.value||batchLoadRunning.value||materialRouting.value||materialHandling.value||
 pvActionBusy.value||pvAreaApplying.value||pvTrialState.value?.busy===true||pvTrialState.value?.recommendation?.busy===true||
 dailyStorageActive.value||dailyStorageSubmitting.value||projectReceiptBusy.value);
async function viewProjectModification(turnId:number){
 if(modificationNavigationBusy.value||modificationOpening.value)return;
 const epoch=productAccountState.value.epoch,generation=conversationGeneration,projectId=conversationProjectId.value;
 const expected=homeConversation.value.find(turn=>turn.id===turnId)?.assistant?.modificationLink;
 if(!expected||!modificationParameter(expected.parameterKey))return;
 const current=()=>!modificationNavigationBusy.value&&epoch===productAccountState.value.epoch&&generation===conversationGeneration&&projectId===conversationProjectId.value;
 modificationOpening.value=true;
 try{
  const turns=await invokeDesktopCommand<HomeConversationTurn[]>('read_home_conversation',conversationArgs(epoch,projectId));
  const link=turns.find(turn=>turn.id===turnId)?.assistant?.modificationLink;
  if(!current()||!link||JSON.stringify(link)!==JSON.stringify(expected))return;
  // Reuse the current, already-idle workspace. Reopening this same project
  // flushes it and restarts its settled H5 renderer, which invalidates this
  // read-only navigation through its own busy guard.
  const liveProject=screen.value==='project-ai'&&projectId===link.projectId&&activeProject.value?.projectId===link.projectId&&projectWorkspace.value;
  if(!liveProject){
   const opened=await openProject(link.projectId,'project-workspace',null,current);
   if(opened!==true)return;
  }
  if(epoch!==productAccountState.value.epoch||activeProject.value?.projectId!==link.projectId)return;
  await changeMode('expert');await nextTick();
  if(epoch===productAccountState.value.epoch&&mode.value==='expert'&&activeProject.value?.projectId===link.projectId)projectModificationEntry.value=link;
 }catch{if(epoch===productAccountState.value.epoch&&generation===conversationGeneration)homeConversationMessage.value='暂时无法打开这次修改，原资料保持不变。';}
 finally{modificationOpening.value=false;}
}
watch(()=>activeProject.value?.projectId,()=>{projectModificationEntry.value=null;});
function openProjectProposal(projectId:string, entry:ProposalEntry) {
  return openProject(projectId, "basic-info", entry);
}

function openSidebarProject(projectId: string) {
  return openProject(projectId, screen.value === "ai-chat" ? "project-ai" : "basic-info");
}

async function openProject(projectId: string, target: ScreenId = "basic-info", proposalEntry:ProposalEntry|null = null,navigationValid:()=>boolean=()=>true) {
  if(!navigationValid())return;
  if(dailyStorageActive.value&&dailyStorageJob.value?.project?.projectId===projectId)return;
  // The page of the user comes first; what runs behind the conversation is saved and let go.
  if(calculationHost.owns(projectId))await calculationHost.close();
  if (directoryPageBusy.value || !mayOpenProject(projectId)) return;
  const openingStartedAt=Date.now();
  const keepProjectAi = projectAccessReady.value && (screen.value === "project-ai" || target === "project-ai") && !proposalEntry;
  const requestKey = ++projectOpenRequestKey;
  if(projectWorkspace.value&&!(await projectWorkspace.value.canLeave()))return;
  if(requestKey!==projectOpenRequestKey||!navigationValid())return;
  if (!projectWorkflow) return;
  if (catalogSelecting.value) {
    projectMessage.value = "正在确认电价选值，请稍后再切换项目。"; return;
  }
  if (projectWorkflow.dirty && projectWorkflow.projectId !== projectId) {
    projectMessage.value = "当前项目有未保存修改，请先保存后切换。"; return;
  }
  try {
    const project = projects.value.find((item) => item.projectId === projectId);
    if (!project) throw new Error("PROJECT_NOT_FOUND");
    if (project.desktopOnly) { openWebGuide('这个项目'); return; }
    if(project.workspaceKind==='COUPLED'){rememberProjectReturn();projectOpeningStartedAt.value=openingStartedAt;projectProposalEntry.value=proposalEntry;
      activeProject.value=project;projectName.value=project.displayName??'';draftPersisted.value=true;draftDirty.value=false;draftEpoch.value++;
      if (project.countryCode) priceCountryCode.value = project.countryCode;
      mode.value = keepProjectAi ? "ai" : "expert";
      screen.value = keepProjectAi ? "project-ai" : "project-workspace";
      return true;
    }
    const resumeCountry = project.projectKind === "SINGLE_ENTERPRISE" ? edition.defaultCountry : undefined;
    const saved = await projectWorkflow.openDraft(projectId, resumeCountry);
    if (requestKey !== projectOpenRequestKey||!navigationValid()) return;
    if (projectWorkflow.projectId !== projectId) {
      projectMessage.value = "项目内容刚刚有变化，请重新打开项目。";
      return;
    }
    rememberProjectReturn();
    projectProposalEntry.value=proposalEntry;
    activeProject.value = project;
    objective.value = projectWorkflow.content.objectiveText;
    projectName.value = projectWorkflow.content.projectName;
    draftPersisted.value = Boolean(saved);
    draftDirty.value = projectWorkflow.dirty;
    draftEpoch.value++;
    draftMessage.value = saved ? "项目资料已打开。" : "可填写并保存项目资料。";
    if (saved?.content.schemaVersion === 4 && saved.content.couplingWorkspace) {
      priceCountryCode.value = saved.content.countryCode;
      projectOpeningStartedAt.value = openingStartedAt;
      target = "project-workspace";
    }
    mode.value = keepProjectAi ? "ai" : "expert";
    screen.value = keepProjectAi ? "project-ai" : target;
    return true;
  } catch { projectMessage.value = "进入项目失败，请稍后重试。"; }
}

async function attachDraft() {
  if (!activeProject.value || !draftWorkflow?.scratchId || draftWorkflow.revision === null || !projectWorkflow) return;
  draftSaving.value = true;
  try {
    await attachUnassignedDraft(draftWorkflow.scratchId, activeProject.value.projectId, draftWorkflow.revision);
    await projectWorkflow.openDraft(activeProject.value.projectId);
    objective.value = projectWorkflow.content.objectiveText;
    projectName.value = projectWorkflow.content.projectName;
    draftPersisted.value = true; draftDirty.value = false; draftEpoch.value++;
    attachMessage.value = "已加入当前项目，原来的草稿仍保留。";
    await refreshProjects();
  } catch (error) {
    attachMessage.value = String(error).includes("PROJECT_DRAFT_ALREADY_EXISTS")
      ? "当前项目已有资料，两份草稿都保留，请先核对。"
      : String(error).includes("DRAFT_REVISION_CONFLICT")
        ? "草稿已在另一窗口修改，没有加入项目。请重新打开核对。"
        : "关联失败，请稍后重试。";
  } finally { draftSaving.value = false; }
}

async function closeDialog() {
  dialogOpen.value = false;
  await nextTick();
  document.querySelector<HTMLElement>('[data-action="open-project-info"]')?.focus();
}
const localMcpStatus=shallowRef<LocalMcpStatus|null>(null);
const localMcpReviewContext=shallowRef<LocalMcpContext|null>(null);
const localMcpReviewId=ref<number|null>(null);
let localMcpReviewSequence=0;
const localMcpNotice=ref('');
const localMcpGrant=ref<LocalMcpContext|null>(null);
const localMcpAuthorizationEpoch=ref(0);
let localMcpClosed=false,stopLocalMcp:(()=>void)|undefined;
function localMcpSnapshot():LocalMcpSnapshot {
  const state=conversationProjectId.value?projectWorkspace.value?.assistantState?.(true):null;
  const execution=projectAiExecutionState(state);
  const meter=projectWorkspace.value?.assistantMeterState?.();
  const context=state?.revision!=null&&conversationProjectId.value&&meter?.scope&&meter.points.some(point=>point.workspaceId===meter.scope)?
    {accountEpoch:productAccountState.value.epoch,catalogEpoch,projectId:conversationProjectId.value,meterScope:meter.scope,revision:state.revision}:null;
  return {signedIn:projectAccessReady.value&&(productAccountState.value.connected||loopbackView.value?.connected===true),
    authorized:localMcpStatus.value?.connected===true&&sameLocalMcpContext(localMcpGrant.value,context),authorizationEpoch:localMcpAuthorizationEpoch.value,context,models:state?.details?.models??[],
    ...execution,
    busy:execution.busy||!!meter?.busy||zipReading.value||batchLoadRunning.value||homeConversationSending.value,
    ready:execution.ready&&state?.resume?.draftSaved===true&&!activeGuidedZip.value};
}
const localMcpCanAllow=computed(()=>{
 const now=localMcpSnapshot();
 return localMcpStatus.value?.connected===true&&now.signedIn&&!!now.context&&!now.busy&&[...now.models].sort().join('|')==='PV|STORAGE';
});
const localMcpMeterLabel=computed(()=>{
 const meter=projectWorkspace.value?.assistantMeterState?.();
 const point=meter?.points.find(point=>point.workspaceId===meter.scope);
 return point?'计量点 '+point.ordinal:'当前计量点';
});
function revokeLocalMcp(){
 localMcpAuthorizationEpoch.value++;
 localMcpGrant.value=null;localMcpReviewContext.value=null;localMcpReviewId.value=null;recommendationsVisible.value=false;
 localMcpNotice.value='连接授权已撤销；项目、账号或输入变化后需重新授权。';
}
function allowLocalMcp(){
 if(!localMcpCanAllow.value)return;
 const context=localMcpSnapshot().context;
 if(context){localMcpAuthorizationEpoch.value++;localMcpGrant.value={...context};localMcpNotice.value='只对这次连接和当前项目有效，不会自动开始测算。';}
}
watch(()=>localMcpGrant.value?JSON.stringify([localMcpSnapshot().context,localMcpSnapshot().signedIn,localMcpStatus.value?.connected]):'',()=>{
 if(localMcpGrant.value&&(!localMcpSnapshot().signedIn||!localMcpStatus.value?.connected||!sameLocalMcpContext(localMcpGrant.value,localMcpSnapshot().context)))revokeLocalMcp();
},{flush:'sync'});
function localMcpHandler(name:string,args:unknown){
  return dispatchLocalMcp({snapshot:localMcpSnapshot,
    showReview:context=>{
      const now=localMcpSnapshot();
      if(!localMcpStatus.value?.connected||!now.authorized||!sameLocalMcpContext(now.context,context)||!now.signedIn||now.busy||!now.ready||activeAiSeed.value?.assessment||
        visibleBillZipItems.value.some(item=>['ready','load-ready','load-running'].includes(item.phase)))return false;
      const id=++localMcpReviewSequence;
      localMcpReviewContext.value={...context};localMcpReviewId.value=id;localMcpNotice.value='另一个程序请求光储测算。请在现有确认卡核对完整容量选项后确认。';
      const state=projectWorkspace.value?.assistantState();
      recommendationsVisible.value=!!state?.recommendation&&!!state.capacityGroups?.some(group=>group.options.some(option=>option.available));
      return localMcpReviewId.value===id&&sameLocalMcpContext(localMcpReviewContext.value,context)&&localMcpStatus.value?.connected===true;
    },
    readSavedResult:async context=>{
      if(!sameLocalMcpContext(localMcpSnapshot().context,context))return null;
      return await projectWorkspace.value?.readAssistantSavedResult()??null;
    },
  },name,args);
}
watch(()=>localMcpReviewContext.value?JSON.stringify([localMcpSnapshot().context,localMcpSnapshot().signedIn,localMcpStatus.value?.connected]):'',()=>{
  if(localMcpReviewContext.value&&(!localMcpSnapshot().signedIn||!localMcpStatus.value?.connected||!sameLocalMcpContext(localMcpReviewContext.value,localMcpSnapshot().context))){
    localMcpReviewContext.value=null;localMcpReviewId.value=null;
    localMcpNotice.value='项目、账户或计量点已变化，请在连接的程序中重新读取当前项目。';recommendationsVisible.value=false;
  }
},{flush:'sync'});
</script>

<template>
  <WebSignInDialog v-if="webEdition && directoryDialogOpen" :available="webSignInAvailable()" @close="closeWechatSignIn" @signed-in="webSignedIn" />
  <WechatDemoSignIn v-else-if="showWechatSignIn" :directory-connecting="connectingProductDirectory" @close="closeWechatSignIn" @signed-in="wechatSignedIn">
    <details v-if="!productHttps && directoryDialogOpen && loopbackView && !loopbackView.connected" class="local-acceptance-access">
      <summary>本机开发验收连接</summary>
      <LoopbackAccess :status="loopbackView" @busy="directoryPageBusy=$event"
        @changing="invalidateLoopbackViews" @changed="changedLoopback" />
    </details>
  </WechatDemoSignIn>
  <AccountAccessDialog v-else-if="!restoringDesktopAccount && (showLocalDirectoryConnect || (directoryDialogOpen && !localWechat && (loopbackAcceptance || aiSignInRequested)))" :status="loopbackView"
    :loading="directoryStatusLoading" :has-product-account="!showLocalDirectoryConnect && Boolean(productAccountWorkflow)" :directory-enabled="loopbackAcceptance"
    :local-directory-only="showLocalDirectoryConnect" :directory-connecting="connectingProductDirectory" :directory-error="productDirectoryError"
    :ai-sign-in="aiSignInRequested" @connect-product-directory="connectProductDirectory"
    @close="directoryDialogOpen = false; aiSignInRequested = false; pendingAiLogin = null" @retry="readDirectoryStatus" @product-account="openProductAccount"
    @changing="invalidateLoopbackViews" @changed="changedLoopback" />
  <AppShell ref="appShell" :assistant="assistantShown" :daily-conversation-busy="projectConversationNavigationBusy" :projects="sidebarProjects" :project-login-required="!projectAccessReady" :active-project-id="screen === 'ai-chat' ? null : activeProject?.projectId??null" :project-busy="draftSaving || (screen === 'start' && homeConversationSending)" @new-project="createSidebarProject" @project-login="requireProjectAccess" @access-needed="askAccess" @open-project="openSidebarProject" :screen="screen" :mode="mode" :brand="desktopBrand" :account-name="signedInAccountName" :active-project-name="screen === 'iot-operations' ? (energyDirectory.companies.some(c => !c.hidden) ? '我的企业' : '示例项目') : screen !== 'ai-chat' && activeProject ? (projectName.trim() || '未命名项目') : null" :price-countries="priceCountries" :selected-price-country-code="priceCountryCode" :price-regions="priceRegions" :selected-price-region-id="priceRegionId" :library-filter="libraryFilter" :contact-context="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @select-library-filter="libraryFilter = $event" @select-price-country="changePriceCountry" @select-price-region="changePriceRegion" @navigate="navigate" @mode-change="changeMode">
    <template #hall-navigation><HallMenu /></template>
    <template v-if="assistant.desk.value" #assistant-navigation>
      <ConversationList v-if="assistantShown" :conversations="assistant.conversations.value" :open="assistant.desk.value.view.open" @open="assistant.select($event)" @create="startAssistantProject" />
      <button v-else type="button" class="approved-side-item" @click="assistantOld=false">回到新版对话</button>
    </template>
    <template #product-categories><div class="price-region-list" role="group" aria-label="产品类别"><button v-for="section in productLibrarySections" :key="section.key" type="button" :data-product-category="section.key" :aria-pressed="productCategory===section.category&&productSubcategory===section.subcategory" :disabled="productEditorBusy" @click="chooseProductSection(section)">{{section.label}}</button></div></template>
    <template v-if="productAccountWorkflow" #account-navigation>
      <nav class="approved-side-scroll approved-side-navigation" aria-label="账户栏目">
        <button v-for="[id, label] in accountSections.filter(row=>row[0]!=='memory'||assistant.desk.value||productAccountState.connected)" :key="id" type="button"
          :aria-current="accountSection === id ? 'page' : undefined" :disabled="accountBusy || directoryPageBusy"
          @click="selectAccountSection(id)">{{ label }}</button>
      </nav>
    </template>
    <template #knowledge-navigation>
      <KnowledgeNavigation :categories="knowledgeNavigation.categories" :entries="knowledgeNavigation.entries"
        :category="knowledgeCategory" :article="knowledgeArticle" @category="selectKnowledgeCategory" @article="selectKnowledgeArticle" />
    </template>
    <template #project-ai-panel>
      <p v-if="!projectAiState && !projectMeterState" role="status">正在读取当前项目。</p>
      <div role="group" aria-label="项目板块摘要" class="project-board">
        <section v-for="card in projectBoard" :key="card.page" class="project-board-card">
          <button type="button" :data-project-card="card.page"
            :disabled="!card.available || card.busy" :aria-busy="card.busy || undefined"
            :aria-expanded="expandedProjectPage === card.page && card.available && !card.busy" :aria-controls="'project-board-'+card.page"
            @click="toggleProjectCard(card.page)">
            <span>{{card.label}}<small>{{card.status}}</small></span>
            <span v-if="card.busy" class="project-board-progress" aria-hidden="true"></span>
            <svg v-else viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
              <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </button>
          <div v-show="expandedProjectPage === card.page && card.available && !card.busy" :id="'project-board-'+card.page" class="project-board-detail">
            <template v-if="card.page==='METER' && projectMeterState">
              <ProjectMeterBar :points="projectMeterState.points" :scope="projectMeterState.scope"
                :busy="projectMeterState.busy || guidedMeterLocked"
                @select="selectProjectBoardMeter" @manage="manageProjectBoardMeters" />
              <template v-if="projectMeterState.scope==='TOTAL'">
               <button type="button" :disabled="guidedMeterLocked||projectMeterState.busy" @click="openMeterOverview('BASICS')">查看合计基础信息</button>
               <button type="button" :disabled="guidedMeterLocked||projectMeterState.busy" @click="openMeterOverview('ASSUMPTIONS')">查看合计模拟假设</button>
              </template>
            </template>
            <dl v-else-if="card.rows.length"><div v-for="([label,value],index) in card.rows" :key="index"><dt>{{label}}</dt><dd>{{value}}</dd></div></dl>
            <p v-else>{{card.status}}</p>
          </div>
        </section>
      </div>
    </template>
    <template #catalog-updates>
      <div v-if="canUpdateCatalog" class="catalog-update-control">
        <button type="button" class="catalog-update-icon" :class="{ 'show-download-progress': softwareDownloadPercent !== null || updateIconState === 'restart' }"
          data-action="open-updates" aria-haspopup="dialog" :aria-expanded="updatePanelOpen"
          :data-catalog-update-state="updateIconState" :aria-label="updateIconLabel"
          :aria-busy="updateIconBusy" :disabled="updateIconBusy" @click="activateCatalogUpdateIcon">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
            <g v-if="updateIconState === 'unchecked' || updateIconState === 'checking'" :class="{ 'update-spin': updateIconState === 'checking' }"><path d="M20 8a8 8 0 0 0-14-2L3 9m0-5v5h5M4 16a8 8 0 0 0 14 2l3-3m0 5v-5h-5" /></g>
            <g v-else-if="updateIconState === 'available'"><path d="M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4" /></g>
            <g v-else-if="updateIconState === 'restart'"><path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5M20 3.5v5h-5M12 15.5V9m-2.5 2.5L12 9l2.5 2.5" /></g>
            <g v-else-if="updateIconState === 'current'"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></g>
            <g v-else><path d="m12 3 10 18H2L12 3Z" /><path d="M12 9v5m0 3h.01" /></g>
          </svg>
          <span v-if="softwareDownloadPercent !== null" class="catalog-update-progress" aria-hidden="true">{{ softwareDownloadPercent }}%</span>
          <span v-else-if="updateIconState === 'restart'" class="catalog-update-progress" aria-hidden="true">待重启</span>
        </button>
        <span id="catalog-update-hint" class="catalog-update-hint" role="tooltip">{{ updateIconLabel }}</span>
      </div>
    </template>
    <template #workspace-notice><WebPreviewNotice v-if="webLoginNotice" :text="webLoginNotice" action="微信登录" @open="openWechatSignIn" />
      <WebPreviewNotice v-if="webExpiring" data-web-expiring :text="`${webExpiring} 个云端项目将在 3 天内到期清除，请尽快用桌面端保存。`" action="查看项目" @open="navigate('library')" />
      <LocalMcpConsent v-if="localMcpStatus?.enabled" :connected="localMcpStatus.connected" :client-name="localMcpStatus.clientName"
      :authorized="localMcpSnapshot().authorized" :can-allow="localMcpCanAllow" :project-name="projectAiState?.name??''"
      :meter-label="localMcpMeterLabel" :notice="localMcpNotice" @allow="allowLocalMcp" @revoke="revokeLocalMcp" /></template>
    <p v-if="assistantShown && assistant.fault.value" role="alert" class="as-start-fault">{{ assistant.fault.value }}</p>
    <AssistantPage v-if="assistantShown && assistant.desk.value" :desk="assistant.desk.value" :list="assistant.conversations.value" :stage="assistant.stage.value" :calculations="assistantCalculations" :projects="assistant.known.value" :dues="assistant.dues.value" :no-bills="!assistant.bills.value" :draft="assistantDraft"
      @open="openAssistantTarget" @select="assistant.select($event)" @old="assistantOld=true" @memory="openAssistantMemory" />
    <StartWorkspace :attachment-reset="aiAttachmentReset" :attachment-owner="productAccountState.user?.userId??null" :access-prompt="aiAccessPrompt" @access-action="actOnAiAccess" v-else-if="screen === 'start'" :account-name="signedInAccountName" :brand="desktopBrand"
      :home-info="homeInfo" :objective="homeObjective" :draft-available="hosted" :draft-busy="draftLoading || draftSaving"
      :conversation-busy="homeConversationLoading || homeConversationSending || zipReading || dailyStorageActive || projectReceiptBusy" :conversation-message="homeConversationMessage"
      :ai-available="homeAiAvailable" @update:objective="updateHomeComposerDraft" @send="sendHomeMessage"
      @inspect-archives="(files, accept) => webEdition ? openWebGuide('资料识别') : inspectHomeBillArchives(files, accept)" @inspect-site-image="(file, accept) => webEdition ? openWebGuide('场地设计') : openChatVisual(file, accept)" />
    <AiConversationWorkspace :tariff-scope="selectedCatalogScope" :attachment-reset="aiAttachmentReset" :attachment-owner="productAccountState.user?.userId??null" :access-prompt="aiAccessPrompt" @access-action="actOnAiAccess" v-else-if="screen === 'ai-chat' || (screen === 'project-ai' && activeProject)"
      :entering-from-home="enteringHomeConversation" :automatic-proposal-pending="automaticProposalPending"
      :daily-storage-run="conversationProjectId?null:dailyStorageJob" @retry-daily-storage="retryDailyStorage" @open-daily-storage="openDailyStorage"
      :temporary-project-name="aiTemporaryProjectName!==null && aiTemporaryProjectName.id===conversationProjectId && aiTemporaryProjectName.epoch===productAccountState.epoch && aiTemporaryProjectName.name===projectName.trim()"
      @record-confirmation="recordConfirmationCard" :modification-busy="modificationNavigationBusy || modificationOpening" @view-modification="viewProjectModification"
      :context-key="productAccountState.epoch+':'+materialContext()+':'+(projectMeterState?.scope??'')"
      :key="conversationProjectId ?? 'general'" :project-name="conversationProjectId ? projectName.trim() || '未命名项目' : undefined"
      :objective="conversationProjectId ? projectPrompt : homeObjective" :draft-available="hosted" :draft-busy="draftLoading || draftSaving"
      :conversation="homeConversation" :conversation-busy="homeConversationLoading || homeConversationSending || zipReading || dailyStorageActive || projectReceiptBusy"
      :sending="homeConversationSending || projectReceiptBusy" :conversation-message="homeConversationMessage" :ai-available="homeAiAvailable"
      :detail-enabled="chatDetailState.enabled" :detail-available="chatDetailAvailable"
      :saved-detail="chatDetailState.saved" :detail-suggestion="suggestedChatDetail"
      :temporary-detail="temporaryChatDetail" @update:temporary-detail="temporaryChatDetail = $event"
      @save-detail="chatDetail.save(temporaryChatDetail)" @accept-detail="chatDetail.save(suggestedChatDetail)"
      @clear-detail="chatDetail.clear()" @toggle-detail="chatDetail.toggle()"
      :project-suggestion="visibleProjectSuggestion" :retry-turn="aiAccessPrompt?null:homeRetryAvailable" :board-card="expandedProjectCard"
      :board-related="boardRelated" @ask-related-question="sendHomeMessage"
      @scroll-to-latest="appShell?.scrollWorkspaceToBottom()"
      @open-tariff-library="openTariffPreview"
      :tariff-question="!conversationProjectId&&pendingTariffQuestion?.fields?.length?pendingTariffQuestion:null" @tariff-answer="text=>sendHomeMessage(undefined,text)" @tariff-cancel="pendingTariffQuestion=undefined"
      @open-knowledge-reference="openKnowledgeCitation"
      :knowledge-available="webEdition || nativeDraft && loopbackAcceptance" :knowledge-connected="knowledgeConnected"
      :account-epoch="productAccountState.user ? productAccountState.epoch : undefined"
      :reply-guide="conversationProjectId && projectReplyGuide?.generation === conversationGeneration ? projectReplyGuide : null"
      :intake="conversationProjectId ? null : aiIntake" :project-state="projectAiState"
      :material-ownership="pendingMaterial" :material-projects="materialProjects" :material-hints-loading="materialHintsLoading" :material-hints-message="materialHintsMessage" :material-routing="materialRouting" :queued-material="visibleMaterialQueue?{id:visibleMaterialQueue.material.id,text:visibleMaterialQueue.material.text,error:visibleMaterialQueue.error??'',processing:materialHandling,archiveId:queuedArchiveId}:null" @retry-material="retryQueuedMaterial" @cancel-material="cancelQueuedMaterial" :independent-source="independentIntake?.source?.name??null" :independent-intake="!!independentIntake"
      :arriving-material="visibleArrivingMaterial" @retry-arriving="retryArrivingMaterial" @cancel-arriving="cancelArrivingMaterial"
      @material-destination="confirmMaterialDestination" @material-cancel="cancelMaterialOwnership" @cancel-independent="cancelIndependentIntake"
      :pv-intake="!conversationProjectId?pvVisibleIntake:null" :pv-resolved="!!pvTrial" :pv-directory-unavailable="pvClarification?.directoryFailed===true" :pv-phase="pvProjectPhase" :pv-state="pvTrialState" :pv-auto="pvTrial?.goal??null" :pv-area-confirmed="pvTrial?.useAreaTier===true" :pv-limit="pvQuestionLimit" :pv-busy="pvActionBusy || pvAreaApplying" :pv-message="pvIntakeMessage"
      @pv-answer="text=>sendHomeMessage(undefined,text,false,true)" @pv-branch="choosePvBranch" @pv-review="openPvCapacityReview" @pv-confirm="confirmPvProject" @pv-prerequisite="completePvInputs" @pv-area="answerPvArea" @pv-retry="retryPvTrial" @pv-back="cancelIndependentIntake" @pv-cancel="cancelIndependentIntake"
       :parameter-question="pendingParameterQuestion?.question??null" @parameter-answer="answerParameterQuestion" :parameter-change="pendingParameterEdit?.change??null" :parameter-applying="parameterApplying" @confirm-parameter="confirmParameterEdit" @cancel-parameter="pendingParameterEdit=null;pendingParameterQuestion=null" @confirm-wind-mechanism="confirmWindMechanism"
      :recommendations="recommendationsVisible" :review-requested="!!localMcpReviewContext" :review-request-id="localMcpReviewId??undefined" @show-recommendations="showProjectRecommendations"
      @apply-storage-units="count=>sendHomeMessage(undefined,'储能台数改为'+count+'台')"
      @confirm-intake="confirmAiIntake" @cancel-intake="aiIntake=null" @confirm-run="confirmAiCalculation"
      @show-output="openAiOutput"
      @export-base-data="exportAiBaseData" @save-proposal="saveAiProposal"
      :bill-flow="activeGuidedZip" :h5="guidedH5" :project-steps="visibleProjectSteps" :progress="projectProgress"
      @retry-bill-flow="retryGuidedBill" @adjust-bill-capacity="adjustGuidedCapacity"
      @retry-h5="projectWorkspace?.retryAssistantH5()" @export-h5="projectWorkspace?.exportAssistantH5()"
      :bill-zip-items="visibleBillZipItems" @dismiss-bill-zip="dismissBillZip" @confirm-bill-zip="confirmBillZip" @confirm-bill-batch="confirmBillBatch" @export-bill-base="openMaterialInputExport"
      @stage-workbook="stageWorkbook"
      @confirm-meter-load="confirmMeterLoad" @open-meter-load-proposal="openMeterLoadProposal" @open-archive-expert="openArchiveExpert" @open-archive-point-proposal="openArchivePointProposal"
      @open-settings="projectWorkspace?.openAssistantSettings()" @open-bill="openAssistantBill()" :storage-assessment-pending="!!pendingStorageProject" :storage-assessment="!!activeAiSeed?.assessment" @open-assessment-project="changeMode('expert')" @retry-assessment-project="retryHomeAnswer" @generate-storage-proposal="openStorageAssessmentProposal"
      @preview-section="openAiSection" :has-adopted-proposal="projectWorkspace?.hasAdoptedProposal?.()??false"
      @update:objective="conversationProjectId ? updateProjectComposerDraft($event) : updateHomeComposerDraft($event)"
      @send="sendHomeMessage" @inspect-site-image="(file, accept) => webEdition ? openWebGuide('场地设计') : openChatVisual(file, accept)" @retry="retryHomeAnswer" @create-project="acceptHomeProjectSuggestion" @inspect-archives="(files, accept) => webEdition ? openWebGuide('资料识别') : inspectBillArchives(files, accept)">
      <template #meter-bar><ProjectMeterBar v-if="conversationProjectId&&projectMeterState" :points="projectMeterState.points" :scope="projectMeterState.scope"
        :busy="projectMeterState.busy||guidedMeterLocked" @select="selectProjectBoardMeter" @manage="manageProjectBoardMeters"/></template>
    </AiConversationWorkspace>
    <ProjectLibrary v-else-if="screen === 'library'" :web="webEdition" @guide="openWebGuide" :projects="projects" :filter="libraryFilter" :read-coverage="readLibraryCoverage"
      :cloud="cloudProjectState" :cloud-load-state="cloudProjectLoadState" :account-epoch="productAccountState.epoch" :confirm-temporary="confirmTemporaryProject" :receive-temporary="receiveTemporaryProject" :inspect-cloud="inspectCloudProject" :upload-cloud="uploadCloudProject"
      :login-required="!projectAccessReady" @login="directoryDialogOpen = true" :native-available="hosted" :busy="draftSaving"
      :message="projectMessage" :active-project-id="activeProject?.projectId ?? null" @create="createProject"
      @open="openProject" @proposal="openLibraryProposal" @park-contact="appShell?.openParkContact()" @open-team-plan="openTeamPlan('library')" @more-projects="openCloudProjectPlans"
      :record-place="recordPlace" @record-started="recordPlace = null" @record-sign-in="localWechat || webEdition ? openWechatSignIn() : directoryDialogOpen = true" />
    <template v-else-if="screen === 'team-plan'">
      <TeamPlanPage :back-label="teamPlanReturn === 'knowledge' ? '返回知识库' : '返回项目库'"
        :payment-status="teamPayment?.permanentOemStatus('team') ?? 'unavailable'" :login-required="(webEdition || productHttps && localWechat) && !productAccountState.connected"
        @back="navigate(teamPlanReturn)" @purchase="teamPayment?.openPermanentOemCheckout('team')" @login="openWechatSignIn" />
      <ProductPayment v-if="webEdition || productHttps && nativeDraft" ref="teamPayment" :epoch="productAccountState.epoch"
        :connected="productAccountState.connected" @oem-updated="updateDesktopBrand(true)" />
    </template>
    <KnowledgeWorkspace v-else-if="screen === 'knowledge'" ref="knowledgeWorkspace" :key="`${productAccountState.user?.userId ?? 'guest'}:${productAccountState.epoch}`"
      :category="knowledgeCategory" :brand-name="desktopBrandName" :available="webEdition || nativeDraft && loopbackAcceptance" :connected="knowledgeConnected"
      :account-epoch="productAccountState.user ? productAccountState.epoch : undefined" :offline-access-until="loopbackView?.knowledgeAccessUntil" :login-open="directoryDialogOpen" :requested-citation="knowledgeCitation"
      @reference-handled="knowledgeCitation = null"
      @navigation="updateKnowledgeNavigation" @article-change="updateKnowledgeArticle" @category="selectKnowledgeCategory"
      @login="directoryDialogOpen = true" />
    <EsgBasicDataPage v-else-if="screen==='esg-basic-data'" :key="priceCountryCode+':'+productAccountState.epoch" :country-code="priceCountryCode" :countries="priceCountries" :provinces="priceRegions" :catalog-workflow="nativeCatalogQueryWorkflow" :catalog-scope="selectedCatalogScope" :market-port="esgMarketPort" :carbon-port="esgCarbonPort" :mechanism-port="esgMechanismPort" :storage-revenue-port="storageRevenuePort" @country-change="changePriceCountry"/>
    <ToolsPage :recognition="nativeDraft?createDataRecognitionPort(invokeDesktopCommand):undefined" :country-code="priceCountryCode" v-else-if="screen === 'tools' || isToolPanel(screen)" :panel="isToolPanel(screen) ? screen : null" :projects="projects" :account-id="productAccountState.user?.userId ?? null"
      :ai-rule-current="currentAiRule" :ai-rule-busy="aiRuleBusy" :ai-rule-message="aiRuleMessage"
      @check-ai-rules="checkAiRules" @try-ai-rule-question="tryAiRuleQuestion" @open-proposal="openProjectProposal" @navigate="navigate" />
    <OptimizationToolPage v-else-if="screen==='optimization-tool'" :projects="projects" :ports="couplingWorkspacePorts" :country-code="priceCountryCode" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @back="navigate('tools')"/>
    <EnergyOverview :key="productAccountState.user?.userId ?? 'guest'" @configure="appShell?.openSettings(true)" v-else-if="screen==='iot-operations'"/>
    <FinanceToolPage v-else-if="screen==='finance-tool'" :projects="projects" :ports="couplingWorkspacePorts" :country-code="priceCountryCode" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @back="navigate('tools')"/>
    <RooftopVisualEntry v-else-if="screen === 'rooftop-visual'" :key="productAccountState.epoch" ref="rooftopVisualEntry"
      :account-id="productAccountState.user?.userId" :account-epoch="productAccountState.user ? productAccountState.epoch : undefined"
      @create-project="createProjectFromVisual" @back="navigate('tools')" />
    <EnergyMapPage v-else-if="screen === 'energy-map'" :key="productAccountState.epoch" :epoch="productAccountState.connected ? productAccountState.epoch : null" @sign-in="requireProjectAccess" @build="buildProjectAt" />
    <ModelLibraryPage v-else-if="screen === 'models-3d'" />
    <ScenesPage v-else-if="screen === 'scenes-3d'" :account-epoch="productAccountState.epoch" />
    <CouplingWorkspace v-else-if="screen === 'coupling-workspace'" :ports="couplingWorkspacePorts" :parameter-revision="coupledParameterRevision" :countries="priceCountries" :country-code="priceCountryCode" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @country-change="changePriceCountry" @back="navigate('tools')" />
    <StorageSimulationToolPage v-else-if="screen === 'storage-simulation-tool'" :ports="couplingWorkspacePorts" :country-code="priceCountryCode" :parameter-revision="coupledParameterRevision" :countries="priceCountries" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @country-change="changePriceCountry" @back="navigate('tools')" />
    <PvSimulationToolPage v-else-if="screen === 'pv-simulation-tool'" :input-export="saveInputPackage" :ports="couplingWorkspacePorts" :country-code="priceCountryCode" :parameter-revision="coupledParameterRevision" :countries="priceCountries" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @country-change="changePriceCountry" @back="navigate('tools')" />
    <WindSimulationToolPage v-else-if="screen === 'wind-simulation-tool'" :ports="couplingWorkspacePorts" :country-code="priceCountryCode" :parameter-revision="coupledParameterRevision" :countries="priceCountries" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @country-change="changePriceCountry" @back="navigate('tools')" />
    <ChargingSimulationToolPage v-else-if="screen === 'charging-simulation-tool'" :ports="couplingWorkspacePorts" :country-code="priceCountryCode" :parameter-revision="coupledParameterRevision" :countries="priceCountries" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @country-change="changePriceCountry" @back="navigate('tools')" />
    <DieselSimulationToolPage v-else-if="screen === 'diesel-simulation-tool'" :ports="couplingWorkspacePorts" :country-code="priceCountryCode" :parameter-revision="coupledParameterRevision" :countries="priceCountries" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @country-change="changePriceCountry" @back="navigate('tools')" />
    <CableLossPreview v-else-if="screen === 'cable-loss'" :port="formalPort" :country-code="priceCountryCode" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @back="navigate('tools')" />
    <SceneToolsPage configuration-only v-model:active-tier="sceneToolTier" :scene-account-connected="productAccountState.connected" :scene-workflow="sceneLibraryWorkflow" :scene-owner-user-id="productAccountState.user?.userId??null" v-else-if="screen === 'scene-tools'" :key="priceCountryCode+':'+productAccountState.epoch" :product-port="productsWorkflow?.port??null" :methods-port="sceneMethodsPort" :professional-port="sceneProfessionalPort" :catalog-revision="productCatalogRevision" :threshold-context="sceneThresholdContext" :threshold-settings-port="sceneThresholdPort" :threshold-reference-loader="sceneThresholdReferenceLoader" :threshold-saved="activeProject?selections.storageThreshold??null:null" :threshold-project-key="activeProject?.projectId??null" :can-save-threshold-project="!!activeProject&&projectWorkflow?.projectId===activeProject.projectId" :threshold-project-busy="draftSaving||draftLoading||catalogSelecting" :preview-country-code="priceCountryCode" :preview-business-month="sceneNavigationMonth" :preview-context-key="sceneWorkingContextKey" :weather-port="weatherPort" :load-port="loadConfigurationPort" :pv-saved="selections.pvAdvanced??null" :pv-saved-weather="selections.weatherResourceReference??null" :pv-save-busy="draftSaving||draftLoading||catalogSelecting" :pv-save-message="draftMessage" @preview-country-change="changePriceCountry" @select-pv-advanced="saveScenePvAdvanced" @select-threshold="saveProjectThreshold" @back="navigate('tools')"
     :budget-catalog-workflow="nativeCatalogQueryWorkflow" :budget-catalog-scope="selectedCatalogScope" :budget-spot-port="spotPricePort" :budget-threshold-port-factory="budgetThresholdPortFactory" :pv-default-port="pvDefaultPort" :storage-default-port="storageDefaultPort" :wind-default-port="windDefaultPort" :wind-parameters-port="windParametersPort" />
<section v-else-if="screen==='project-hall'" class="hall-screen"><HallPage /></section>
<section v-else-if="screen==='products' && productsWorkflow"><ProductLibraryPage :key="productAccountState.epoch" :catalog-revision="productCatalogRevision" :workflow="productsWorkflow" :category="productCategory" :subcategory="productSubcategory" :can-select="!coupledProjectActive&&!!activeProject&&projectWorkflow?.projectId===activeProject.projectId" :sync-message="productAccountWorkflow?.message" @personal-changed="personalProductChanged" @select="chooseProjectProduct(projectProductRole,$event)" @busy="productEditorBusy=$event" /></section>
    <section v-else-if="screen==='account' && accountSection==='memory'" class="product-workspace"><AssistantMemory v-if="assistant.desk.value" :memories="assistant.desk.value.memories" :revision="assistant.revision.value" :project-name="assistant.projectName" />
      <div v-else class="as-memory" data-memory-off><h2>AI 记忆</h2><p>AI 记忆现在没有开启。它和新版 AI 对话一起使用，管理员开启后就会出现在这里。以前记下的内容仍保存在这台设备上，没有删除。</p></div></section>
    <ProductAccountPage @signed-out="aiSignedOut" v-else-if="screen==='account' && productAccountWorkflow" :workflow="productAccountWorkflow" :section="accountSection"
      :country-code="priceCountryCode" :projects="projectAccessReady?projects:[]" :directory-busy="directoryPageBusy"
      :local-wechat="localWechat || webEdition" :product-https="productHttps || webEdition" :local-directory-account-name="localDirectoryAccountName" @wechat-sign-in="openWechatSignIn"
      :font-size="appShell?.fontSize??'medium'" @font-change="appShell?.setFontSize($event)"
      @projects="navigate('library')" @open-proposal="openProjectProposal" @changed="productAccountChanged"
      @oem-brand-changed="updateDesktopBrand(true)" @busy="accountBusy=$event">
      <template v-if="loopbackAcceptance && !localWechat" #directory-access>
        <LoopbackAccess v-if="loopbackView" :status="loopbackView" login-in-dialog
          @login="directoryDialogOpen = true" @busy="directoryPageBusy = $event"
          @changing="invalidateLoopbackViews" @changed="changedLoopback" />
        <button v-else type="button" @click="directoryDialogOpen = true">登录</button>
      </template>
    </ProductAccountPage>
    <WeatherResourcePage v-else-if="screen === 'climate-resource' && weatherPort" :key="(activeProject?.projectId??'none')+':'+productAccountState.epoch" :port="weatherPort" :local-catalog-update="weatherCatalogUpdate" :can-select="!coupledProjectActive&&Boolean(activeProject)" :save-busy="draftSaving || draftLoading || catalogSelecting" :pinned="savedWeatherResourceReference" @select-reference="selectWeatherResource" />
    <PriceLibraryPage v-else-if="screen === 'price-library'" ref="priceLibraryPage" v-bind="priceLibraryProps"
      :region-object-id="priceRegionId" @select-region="changePriceRegion" @spot-authorization-denied="clearSpotRegions" />
    <BasicInfoPage v-else-if="screen === 'basic-info'" :project-name="projectName" :draft-available="nativeDraft" :draft-busy="draftLoading || draftSaving" :draft-dirty="draftDirty" :draft-persisted="draftPersisted" :draft-message="draftMessage" :scope-label="scopeLabel" :geo-label="geoLabel" :tou-label="touLabel" :tariff-label="tariffLabel" :country-code="selections.countryCode" :tariff-selection="selections.tariffSelection" :retail-selection="selections.retailSelection" :attach-available="Boolean(activeProject && draftWorkflow?.scratchId)" :attach-message="attachMessage" @update:project-name="editProjectName" @save-draft="saveDraft(true)" @open-info-dialog="openInfoDialog" @attach-draft="attachDraft" />
    <CouplingWorkspace v-else-if="screen==='simulation'" :ports="couplingWorkspacePorts" :country-code="priceCountryCode" :countries="priceCountries" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @country-change="changePriceCountry" @back="navigate('tools')"/>
    <LoadConfigurationPage v-else-if="screen === 'load-configuration'" :port="loadConfigurationPort" :local-catalog-update="loadCatalogUpdate" :country-code="selections.countryCode" @back="navigate('tools')" />
    <ExpertAuxiliaryPage v-else-if="expertScreens.has(screen)" :screen="screen" />
    <section v-else-if="screen!=='project-workspace'" class="pending-surface" role="status">
      <h1>{{ screen === 'products' ? '产品库' : screen === 'local' ? '本地库' : screen === 'account' ? '账户中心' : '基础信息' }}</h1>
      <p>{{ webEdition ? '请在桌面端使用。' : '此功能暂不可用。' }}</p>
    </section>
    <p v-if="screen==='climate-resource' && weatherProjectMessage" role="status">{{weatherProjectMessage}}</p>
    <WorkspacePreviewDialog :open="tariffPreview!==null" title="电价库" @request-close="closeTariffPreview">
      <PriceLibraryPage v-if="tariffPreview" ref="tariffPreviewPage" v-bind="priceLibraryProps"
        :region-object-id="tariffPreviewRegionId" :initial-selection="tariffPreviewRegion===null ? tariffPreview : null"
        @select-region="tariffPreviewRegion=$event" @spot-authorization-denied="clearSpotRegions" />
    </WorkspacePreviewDialog>
    <CouplingWorkspace v-if="pvTrial && inConversation() && !conversationProjectId" :key="pvTrial.id" ref="pvIntakeWorkspace" intake-only :intake-models="pvProjectPhase==='CAPACITY'" assistant newly-created :ports="couplingWorkspacePorts"
      :country-code="pvTrial.input.countryCode" :countries="priceCountries" :trial-input="pvTrial.input" :input-export="saveInputPackage"
      :parameter-revision="coupledParameterRevision" :context-key="`${productAccountState.epoch}:${pvTrial.id}`" />
    <RooftopVisualEntry v-if="assistantSite" :key="'chat-design:'+assistantSite.epoch+':'+assistantSite.id" ref="assistantSiteEditor" in-dialog
    :project-id="assistantSite.id" :project-name="assistantSite.name" :account-id="assistantSite.accountId"
    :account-epoch="assistantSite.epoch" :reference-image="assistantSite.image"
    @create-project="createProjectFromVisual" @back="assistantSite=undefined" />
  <ProjectWorkspace :parameter-entry="projectModificationEntry" @parameter-opened="projectModificationEntry=null" :visual-account-epoch="productAccountState.user ? productAccountState.epoch : undefined" :opening-started-at="projectOpeningStartedAt" :input-export="saveInputPackage" v-if="activeProject && (screen==='project-workspace' || (screen==='project-ai' && coupledProjectActive && projectAccessReady))"  :assistant="screen==='project-ai'" :assistant-intake="activeAiSeed" :key="activeProject.projectId+':'+productAccountState.epoch" ref="projectWorkspace" :project-id="activeProject.projectId" :created-at="activeProject.createdAt" :proposal-entry="projectProposalEntry" :proposal-account-id="productAccountState.user?.userId ?? null" :bundled-sample="activeProject.bundledSample" :initial-draft="projectWorkflow?.savedDraftForOpen(activeProject.projectId)??undefined" :newly-created="newlyCreatedProjectId===activeProject.projectId" :ports="projectWorkspacePorts" :parameter-revision="coupledParameterRevision" :countries="priceCountries" :context-key="`${productAccountState.epoch}:${loopbackView?.connected??null}`" @name-change="projectName=$event" @country-change="changePriceCountry" @saved="projectSaved" @proposal-count="updateProjectProposalCount" @removed="projectRemoved" @back="screen='library';newlyCreatedProjectId=null"/>
  <div v-if="dailyStorageJob?.project && dailyStorageActive && dailyStorageAccess()" hidden aria-hidden="true">
    <ProjectWorkspace ref="dailyStorageWorkspace" :key="'daily-storage:'+dailyStorageJob.project.projectId+':'+dailyStorageJob.epoch"
      :project-id="dailyStorageJob.project.projectId" :created-at="dailyStorageJob.project.createdAt"
      :assistant-intake="dailyStorageJob.seed??null" assistant background-assistant :proposal-account-id="productAccountState.user?.userId??null"
      :ports="dailyStoragePorts" :countries="priceCountries" :parameter-revision="coupledParameterRevision"
      :context-key="'daily-storage:'+dailyStorageJob.epoch" />
  </div>
  <div v-if="calculationJob && calculationJob.epoch===productAccountState.epoch" hidden aria-hidden="true">
    <ProjectWorkspace ref="calculationPage" :key="'assistant:'+calculationJob.project.projectId+':'+calculationJob.epoch"
      :project-id="calculationJob.project.projectId" :created-at="calculationJob.project.createdAt ?? ''"
      :assistant-intake="{ confirmSettingsInChat: true }" assistant :proposal-account-id="productAccountState.user?.userId??null"
      :ports="calculationPorts" :countries="priceCountries" :parameter-revision="coupledParameterRevision"
      :context-key="'assistant:'+calculationJob.epoch" />
  </div>
  <UpdateNoticeDialog v-if="showUpdateNotice" :product-name="desktopBrandName" :software="softwareUpdate"
    :update-inside="updateSoftwareInside" :signed-in="Boolean(canUpdateCatalog)" @sign-in="openWechatSignIn" @settled="updateNoticeSettled = true" @install="installSoftware" />
  <LoginAnnouncementDialog :session-key="announcementSessionKey" :hold="!updateNoticeSettled" />
  <SoftwareUpdatePanel v-if="canUpdateCatalog && updatePanelOpen" :software="canInstallSoftwareUpdate ? softwareUpdate : null"
    :busy="updateIconBusy" :failed="updateFailed" :activity="updateIconLabel"
    :data-message="updateDataMessage" :applied-categories="updateAppliedCategories"
    :methods-unavailable="updateWorkflow?.methodSupport === 'UNSUPPORTED'"
    @close="closeUpdatePanel" @check="runUpdates" @install="installSoftware" />
  </AppShell>
  <AccessGuide :request="accessRequest" @close="accessRequest = null" />
  <MembershipDialog :request="membershipRequest" :account="productAccountState" @close="membershipRequest = null" @login="signInForMembership"
    @opened="membershipOpened" @team-services="membershipRequest = null; openTeamPlan(screen === 'knowledge' ? 'knowledge' : 'library')" />
  <WebEditionGuide v-if="webEdition" :feature="webGuideFeature" @close="webGuideFeature = null" @custom="openCustomEdition" />
  <WorkspacePreviewDialog :open="aiRechargeOpen" title="账户与充值" @request-close="aiRechargeOpen=false">
   <ProductAccountPage @signed-out="aiSignedOut" v-if="aiRechargeOpen&&productAccountWorkflow" :workflow="productAccountWorkflow" section="overview"
    :country-code="priceCountryCode" :local-wechat="localWechat || webEdition" :product-https="productHttps || webEdition"
    :local-directory-account-name="localDirectoryAccountName" @wechat-sign-in="signInFromAiRecharge" @changed="productAccountChanged" />
  </WorkspacePreviewDialog>
  <ProjectInfoDialog :retail-catalog="installedRetailCatalog" :geo-navigation="localGeoNavigation" :geo-catalog="priceGeoCatalog" :query-port="expertQueryPort" :available-scopes="authorizedScopes.filter(s => s.countryCode === priceCountryCode)" :selected-scope="selectedCatalogScope" @select-scope="changeCatalogScope" :available-countries="priceCountries" :open="dialogOpen" :project-name="projectName" :catalog="verifiedCatalog" :catalog-status="catalogStatus" :personal-copies="personalCopies" :draft-busy="draftLoading || draftSaving || catalogSelecting" :catalog-selecting="catalogSelecting" :draft-message="`${draftMessage} ${catalogMessage} ${personalMessage}`" :selections="selections" :scope-label="scopeLabel" @close="closeDialog" @update:project-name="editProjectName" @edit-country="editProjectCountry" @select-geo="(resolution, country) => selectCatalog('geo', resolution, country)" @select-tou="selectCatalog('tou', $event)" @select-tariff="selectCatalog('tariff', $event)" @select-retail="selectCatalog('retail', $event)" @edit-residential-overrides="editResidentialOverrides" @select-personal="selectPersonalPrice" @save="saveDraft(true)" />
  <ProjectInputExportDialog :open="!!materialInputExport" :labels="materialInputExport?.data.meters.map(row=>row.identity.scope)??[]" :source-loads-only="!!materialInputExport?.data.meters.every(m=>!m.bill.length)" :export-data="exportMaterialInputs" @close="materialInputExport=null" />
</template>

<style scoped>
.local-acceptance-access { margin-top: 1rem; padding-top: .75rem; border-top: 1px solid var(--approved-line); text-align: left; }
.catalog-update-control { position: relative; flex: none; }
.catalog-update-icon { width: 44px; height: 44px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 9px; color: var(--approved-blue); background: transparent; }
.catalog-update-icon:hover, .catalog-update-icon:focus-visible { border-color: var(--approved-blue); }
.catalog-update-icon:focus-visible { outline: 2px solid var(--approved-blue); outline-offset: 2px; }
.catalog-update-icon:disabled { cursor: wait; opacity: .65; }
.catalog-update-icon.show-download-progress { grid-template-rows: auto auto; align-content: center; gap: 2px; }
.catalog-update-progress { white-space: nowrap; font-size: .7rem; line-height: 1; font-variant-numeric: tabular-nums; }
.catalog-update-icon[data-catalog-update-state="current"] { color: #107655; }
.catalog-update-icon[data-catalog-update-state="restart"] { color: #fff; background: var(--approved-blue); }
.catalog-update-icon[data-catalog-update-state="failed"] { color: #9a5900; }
.catalog-update-hint { position: absolute; top: calc(100% + .5rem); right: 0; z-index: 20; width: max-content; max-width: min(24rem, 80vw); padding: .5rem .75rem; border: 1px solid var(--approved-line); border-radius: 9px; color: var(--approved-ink); background: var(--product-white, white); box-shadow: 0 4px 10px rgba(11, 52, 87, .18); font-size:var(--desktop-font-body); line-height: 1.5; visibility: hidden; }
.catalog-update-control:hover .catalog-update-hint, .catalog-update-control:focus-within .catalog-update-hint { visibility: visible; }
.update-spin { transform-origin: center; animation: update-rotation 1s linear infinite; }
@keyframes update-rotation { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .update-spin { animation: none; } }
</style>
