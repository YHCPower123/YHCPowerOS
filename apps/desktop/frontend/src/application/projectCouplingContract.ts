import type {RenewableSiteDetails} from './couplingSiteDetails';
import type {RecognitionReceipt} from './dataRecognitionPlugin';
import Ajv2020 from 'ajv/dist/2020';
import schema from '../../../../../contracts/project-workspace/v1/schema.json';
import type {CouplingWorkspaceInput,CouplingWorkspacePreparation,CouplingCatalogValue,CouplingSourceSnapshot} from './couplingCatalog';
import type {CouplingSessionEdits} from './couplingSession';
import type {ModelCode,FinancialResult,FinancialView,CoupledKeyMetrics,CouplingCommon,EnergyBillInput} from './couplingTypes';
import type {CouplingRun} from './couplingWorkflow';
import type {DraftContentV4,ProjectWorkingDraft} from './workingDraft';
import type {ProjectWeatherPin} from './projectWeatherPin';
export interface ProjectCalculationPair {physicalRequestId:string;financeRequestId:string}
export interface ProjectCalculationSelection {actual:ProjectCalculationPair;baselines:Partial<Record<ModelCode,ProjectCalculationPair>>}
export interface ProjectCalculationRecord {
 operation:'COUPLED_FORMAL_FIRST_YEAR_V1'|'MODEL_FINANCIAL_STATEMENTS_V1';
 request:Record<string,unknown>;boundRequest:Record<string,unknown>;result:Record<string,unknown>;runtimeManifest:Record<string,unknown>;
}
export interface ProjectCouplingArchive {
 schemaVersion:1;projectId:string;projectVersionId:string;draftRevision:number;content:DraftContentV4;
 inputFingerprint:string;calculation:{selection:ProjectCalculationSelection;records:Record<string,ProjectCalculationRecord>};createdAt:string;
}
/** Match the complete saved input, including array order. No hash or price
 * shortcut can substitute for the original already-validated content. */
export function sameSavedProjectInput(left:unknown,right:unknown):boolean{
 if(left===right)return true;
 if(left===null||right===null||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
 const a=left as Record<string,unknown>,b=right as Record<string,unknown>,keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameSavedProjectInput(a[key],b[key]));
}
export interface ProjectCouplingOpen {draft:ProjectWorkingDraft;archive:ProjectCouplingArchive|null;archiveSha256:string|null}
/** Qualified saved values, not a new Run or a complete archive. */
export type SavedProjectMetricView=Pick<FinancialResult,'requestId'|'context'|'runIdentity'|'ledgerId'|'evaluationIdentity'|'evaluation'>&{metrics:FinancialView['metrics'];baselineMetrics?:import('./couplingTypes').IndependentFinancialMetrics;keyMetrics?:CoupledKeyMetrics|null};
export interface SavedProjectMetrics{readToken:string;projectVersionId:string;draftRevision:number;inputFingerprint:string;archiveSha256:string;matchesInput:boolean;result:SavedProjectMetricView|null}
export interface OpenedProjectInput{token:string;inputFingerprint:string;sourceFingerprint:string}
export interface ProjectCouplingSummary{draft:ProjectWorkingDraft;saved:SavedProjectMetrics|null;openedInput?:OpenedProjectInput}
export interface ProjectCouplingReceipt {projectId:string;draftRevision:number;projectVersionId:string|null;archiveSha256:string|null;savedAt:string}
export interface ProjectRunBinding {token:string;inputFingerprint:string}
export interface ProjectRemovalReceipt {projectId:string;removedAt:string}
export interface ProjectCalculationSave extends ProjectRunBinding {selection:ProjectCalculationSelection}
/** IDs only: caller supplied tables/results can never serve as a Native receipt. */
export function selectProjectRun(run:CouplingRun):ProjectCalculationSelection {
 const pair=(physical:CouplingRun['actual'],finance:CouplingRun['finance']):ProjectCalculationPair=>({physicalRequestId:physical.requestId,financeRequestId:finance.requestId});
 return {actual:pair(run.actual,run.finance),baselines:Object.fromEntries(Object.entries(run.baselines).map(([model,result])=>[model,pair(result!.physical,result!.finance)]))};
}
export interface ProjectWorkspaceEdits {
 factoryLoad?:import('./factoryLoadEvidence').FactoryLoadEvidence;
 weatherResourcePin?:ProjectWeatherPin;
 session:CouplingSessionEdits;economic:Partial<Record<ModelCode,string[]>>;reference:Partial<Record<ModelCode,string[]>>;
 dataRecognition?:{load?:RecognitionReceipt;bill?:RecognitionReceipt};projectAddress?:string;siteDetails?:RenewableSiteDetails;pvManualCapacity:boolean;billMonths:CouplingWorkspaceInput['bill']['months'];
}
export interface ProjectWorkspaceAdoption {
 preparation:CouplingWorkspacePreparation;catalog:CouplingCatalogValue;
 sources:CouplingSourceSnapshot|null;
}
export interface ProjectCouplingDraft {
 schemaVersion:1;
 input:Omit<CouplingWorkspaceInput,'common'>&{common:Omit<CouplingWorkspaceInput['common'],'projectName'|'countryCode'>};
 editor:ProjectWorkspaceEdits;adopted:ProjectWorkspaceAdoption|null;
}
export interface ProjectWorkspaceState {name:string;country:string;workspace:ProjectCouplingDraft}
/** Imported data and user-entered energy belong to the scope in effect at adoption. */
export function hasMeteringScopeInputs(common:CouplingCommon,load:CouplingWorkspaceInput['load'],bill:EnergyBillInput,
 billHistory:Iterable<EnergyBillInput['months'][number]>):boolean {
 const entered=(row:EnergyBillInput['months'][number])=>row.reportedTotalKwh!=null||row.billing?.maximumDemandKw!=null||
  row.origins?.totalKwh==='USER'||row.origins?.agencyPurchasePrice==='USER'||
  row.origins?.bandKwh.includes('USER')||row.origins?.bandPrices.includes('USER');
 return load!==null||common.annualEnergyKwh!==null||common.monthlyReferenceEnergyKwh!=null||
  common.monthlyEnergyKwh.some(value=>value!==null)||bill.userEnergyEntered===true||bill.projectSpot!=null||
  bill.months.some(entered)||Array.from(billHistory).some(entered);
}
const parsedWorkspaces=new WeakSet<object>(),readOnlyWorkspaces=new WeakSet<object>();
export const isReadOnlyProjectWorkspace=(value:unknown):value is ProjectCouplingDraft=>!!value&&typeof value==='object'&&readOnlyWorkspaces.has(value);
export function readOnlyProjectWorkspace(value:ProjectCouplingDraft):ProjectCouplingDraft{
 const owned=parsedWorkspaces.has(value)?value:parseProjectWorkspace(value);
 function freeze(v:unknown){if(v&&typeof v==='object'){for(const c of Object.values(v))freeze(c);Object.freeze(v);}}
 if(!readOnlyWorkspaces.has(owned)){freeze(owned);readOnlyWorkspaces.add(owned);}return owned;
}
const projectValidator=new Ajv2020({strict:true,allErrors:true}).addSchema(schema);
const validate=projectValidator.getSchema(schema.$id)!;
const validateOpeningCommon=projectValidator.getSchema(schema.$id+'#/properties/input/properties/common')!;
const validateCapacityRule=projectValidator.getSchema(schema.$id+'#/properties/input/properties/common/properties/capacityRule')!;
export const validCapacityRule=(value:unknown):value is import('./gridCapacity').ProjectCapacityRule=>!!validateCapacityRule(value);
const validateOpeningBill=projectValidator.getSchema(schema.$id+'#/properties/input/properties/bill')!;
/** Optional UI data uses the existing input field contracts, never an input owner. */
export function validProjectOpeningFirstView(value:unknown,name:string,country:string,projectType:unknown,models:unknown):value is ProjectOpeningFirstView{
 try{
  jsonValue(value);if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const v=value as Record<string,unknown>;if(Object.keys(v).sort().join('|')!=='bill|common|models'||!Array.isArray(v.models)||v.models.length<1||v.models.length>5||new Set(v.models).size!==v.models.length||v.models.some(m=>typeof m!=='string'||!['WIND','PV','STORAGE','CHARGING','DIESEL'].includes(m))||!sameSavedProjectInput(v.models,models)||!v.common||typeof v.common!=='object'||Array.isArray(v.common))return false;
  const {projectName,countryCode,...common}=v.common as Record<string,unknown>;
  return projectName===name&&countryCode===country&&common.projectType===projectType&&!!validateOpeningCommon(common)&&!!validateOpeningBill(v.bill);
 }catch{return false;}
}
/** Validate before JSON cloning: JSON.stringify alone would silently turn NaN into null. */
function jsonValue(value:unknown,seen=new Set<object>(),depth=0):void {
 if(depth>100)throw Error('PROJECT_WORKSPACE_INVALID');
 if(value===null||typeof value==='string'||typeof value==='boolean')return;
 if(typeof value==='number'&&Number.isFinite(value)&&(!Number.isInteger(value)||Number.isSafeInteger(value)))return;
 if(typeof value!=='object'||seen.has(value))throw Error('PROJECT_WORKSPACE_INVALID');
 seen.add(value);
 for(const [key,item] of Object.entries(value)){
  if(['__proto__','constructor','prototype'].includes(key))throw Error('PROJECT_WORKSPACE_INVALID');
  jsonValue(item,seen,depth+1);
 }
 seen.delete(value);
}
export function parseProjectWorkspace(value:unknown):ProjectCouplingDraft {
 jsonValue(value);if(!validate(value))throw Error('PROJECT_WORKSPACE_INVALID');
 const parsed=JSON.parse(JSON.stringify(value)) as ProjectCouplingDraft;parsedWorkspaces.add(parsed);return parsed;
}
export function packProjectWorkspace(input:CouplingWorkspaceInput,editor:ProjectWorkspaceEdits,adopted:ProjectWorkspaceAdoption|null):ProjectCouplingDraft {
 const {projectName:_name,countryCode:_country,...common}=input.common;
 return parseProjectWorkspace({schemaVersion:1,input:{...input,common},editor,adopted});
}
export function restoreProjectInput(value:ProjectCouplingDraft,projectName:string,countryCode:string):CouplingWorkspaceInput {
 if(typeof projectName!=='string'||! /^[A-Z]{2}$/.test(countryCode))throw Error('PROJECT_WORKSPACE_INVALID');
 const {input}=readOnlyProjectWorkspace(value);const {load,climate,...small}=input;return {...JSON.parse(JSON.stringify(small)),load,climate,common:{...input.common,projectName,countryCode}};
}

/** The Native owner still checks its own original body; this only selects the small transport. */
/** Internal transport slot only; professional model eligibility is unchanged. */
export function projectInputPrimarySlot(models:readonly ModelCode[]){
 if(models.includes('PV'))return ['PV','capacityKw','pvCapacityKw'] as const;
 if(models.includes('WIND'))return ['WIND','capacityKw','windCapacityKw'] as const;
 if(models.includes('STORAGE'))return ['STORAGE','capacityKwh','storageCapacityKwh'] as const;
 if(models.includes('CHARGING'))return ['CHARGING','count','chargingCount'] as const;
 if(models.includes('DIESEL'))return ['DIESEL','count','dieselCount'] as const;
 return ['PV','capacityKw','pvCapacityKw'] as const;
}
/** Extra charging slots exist only after those working fields were explicitly saved. */
export function projectInputMutableModelFields(input:ProjectCouplingDraft['input']):readonly string[]{
 const [model,field]=projectInputPrimarySlot(input.models),values=input.modelInputs[model];
 return model==='CHARGING'&&values&&Object.hasOwn(values,'dailySessions')&&Object.hasOwn(values,'dailySessionsPerPile')
  ?['count','dailySessions','dailySessionsPerPile']:[field];
}
export function sameOpenedInputSources(left:DraftContentV4,right:DraftContentV4):boolean{
 const input=left.couplingWorkspace?.input,[model,field]=projectInputPrimarySlot(input?.models??[]);
 const mutable=input?projectInputMutableModelFields(input):[field];
 const ignored=new Set([...mutable.map(key=>`/input/modelInputs/${model}/${key}`),'/input/evaluation','/input/economicProfiles','/input/references','/input/commonFinance','/editor/session','/editor/economic','/editor/reference','/editor/pvManualCapacity'].map(p=>'/couplingWorkspace'+p));
 function same(a:unknown,b:unknown,path:string):boolean{
  if(ignored.has(path)||a===b)return true;
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const x=a as Record<string,unknown>,y=b as Record<string,unknown>,keys=Object.keys(x);
  return keys.length===Object.keys(y).length&&keys.every(k=>Object.hasOwn(y,k)&&same(x[k],y[k],path+'/'+k));
 }
 // Match Native physical_reservations: these fields affect physical sources,
 // while the remaining reference edits are the existing financial delta slot.
 for(const prefix of ['lease','peak','frequency'])for(const suffix of ['Enabled','EnergyKwh','PowerKw','FromYear','ToYearExclusive']){
  const key=prefix+suffix;
  if(!same(left.couplingWorkspace?.input.references.STORAGE?.[key]??null,right.couplingWorkspace?.input.references.STORAGE?.[key]??null,'/reservation/'+key))return false;
 }
 return same(left,right,'');
}

/** Read-only opening metadata. Does not own a complete input or mint a Run. */
export interface ProjectOpeningFirstView{common:CouplingCommon;models:ModelCode[];bill:EnergyBillInput|null}
export interface ProjectOpenHead{kind:'PROJECT_OPEN_HEAD_V1'|'PROJECT_OPEN_DISPLAY_V2';projectId:string;revision:number;savedAt:string;head:{projectName:string;countryCode:string;projectType:string;workspaceKind:'COUPLED';summary?:Record<string,unknown>;firstView?:ProjectOpeningFirstView};inputFingerprint?:string;saved?:Omit<SavedProjectMetrics,'readToken'>|null;inputFirst?:true}
export interface ProjectSavedPartition{kind:'PROJECT_SAVED_PARTITION_V1';projectId:string;draftRevision:number;projectVersionId:string;archiveSha256:string;page:'FINANCE'|'ANALYSIS';selection:ProjectCalculationSelection;records:Record<string,ProjectCalculationRecord>;physicalIdentities:Record<string,{runId:string;inputSha256:string;context:Record<string,unknown>}>}

export type SavedRecordScope='ALL'|'ACTUAL'|ModelCode;
