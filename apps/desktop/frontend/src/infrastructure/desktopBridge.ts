import {parseWeatherSeats} from './capacityRuleBridge';
import type {CatalogContentScope} from "../application/catalogTypes";
import type {CatalogQueryPort} from '../application/catalogQueryWorkflow';
import type { CatalogUpdatePort, UpdateContext, UpdateState, UpdateCheck } from '../application/catalogUpdateWorkflow';
import type {SpotPricePort,SpotMonth,SpotContext,SpotNode} from '../application/spotPriceLibrary';
import {decodeSpotRecord} from './spotCompact';
import type {MeterLoadPort} from "../application/meterLoadWorkflow";
import type {LoadConfigurationPort} from '../application/loadConfigurations';
import {parseLoadPolicy,parseProductionCalendar,type CurrentLoadPolicy,type PublishedLoadInitialization} from '../application/loadPolicy';
import { Channel, invoke as tauriInvoke, isTauri, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import type {SoftwareUpdatePort,SoftwareProgress} from '../application/softwareUpdateWorkflow';
import {parseDesktopBrand} from '../application/desktopBrand';
import type { DraftContent, LocalUnassignedDraft, ProjectWorkingDraft } from "../application/workingDraft";
import type { UnassignedDraftPort } from "../application/unassignedDraftWorkflow";
import type { ProjectDraftPort } from "../application/projectWorkflow";
import type { CatalogDistributionPort, CatalogType, ActiveCatalog, PackageIdentity,SelectedCatalog } from "./catalogDistributionClient";
import type { CopyPriceLibraryRequest, PersonalPriceCopy, PersonalPriceLibraryPort, PersonalPriceRecord } from "../application/personalPriceLibrary";
import {beginDesktopTiming,nativeTimingPhase} from '../application/desktopPerformance';
import {isWebEdition} from '../application/webEdition';
import {webInvoke} from './webBridge';

let nativeOperations=0;
export function pendingNativeOperations(){return nativeOperations;}
async function invoke<T>(command:string,args?:InvokeArgs,options?:InvokeOptions):Promise<T>{
  if(isWebEdition())return webInvoke<T>(command,args as Record<string,unknown>|undefined);
  const endTiming=beginDesktopTiming(nativeTimingPhase(command));let ok=false;
  nativeOperations++;
  try{const result=await tauriInvoke<T>(command,args,options);ok=true;return result;}
  catch(error){if(String(error)==="PROJECT_SIGN_IN_REQUIRED"||String(error)==="LOOPBACK_HTTP_401"||String(error).includes("WEATHER_HTTP_401")||String(error).includes("WEATHER_AUTHORIZATION_EXPIRED")||String(error).includes("CATALOG_READ_AUTHORIZATION_EXPIRED")||String(error).includes("CATALOG_READ_CLOCK_ROLLBACK")||String(error).includes("SPOT_HTTP_401"))window.dispatchEvent(new Event("yhcpower:loopback-expired"));throw error;}
  finally{nativeOperations--;endTiming(ok);}
}
export {invoke as invokeDesktopCommand};

export function createSoftwareUpdatePort():SoftwareUpdatePort{
 let epoch:number|null=null;
 return {
  readState(context){epoch=context.sessionEpoch;return invoke('read_software_update_state',{sessionEpoch:epoch});},
  check(context){epoch=context.sessionEpoch;return invoke('check_software_updates',{sessionEpoch:epoch});},
  download(candidateId,progress){const onProgress=new Channel<SoftwareProgress>();onProgress.onmessage=progress;return invoke('download_software_update',{candidateId,sessionEpoch:epoch,onProgress});},
  install(candidateId){if(nativeOperations)return Promise.reject(Error('SOFTWARE_ACTIVE_OPERATION'));return invoke('install_software_update',{candidateId,sessionEpoch:epoch});},
 };
}

export function isNativeDesktop(): boolean {
  return isTauri();
}
/** The brand that the program found at its start, before any page was drawn; undefined if it did not say. */
export function startDesktopBrand(){
  const value = (globalThis as {__YHC_START_BRAND__?: unknown}).__YHC_START_BRAND__;
  if (value === undefined) return undefined;
  try { return parseDesktopBrand(value); } catch { return undefined; }
}
export async function readDesktopBrand(){return parseDesktopBrand(await invoke('read_desktop_brand'));}
export async function refreshDesktopBrand(accountEpoch: number, online: boolean){
  return parseDesktopBrand(await invoke('refresh_product_desktop_brand', { accountEpoch, online }));
}
export function createCatalogQueryPort(localOnly=false):CatalogQueryPort{const flags=localOnly?{localOnly:true}:{};return {
 read(scope,query){return invoke('query_catalog',{scope,query,...flags});},
 readCollection(scope,query){return invoke('query_catalog',{scope,query:{...query,collection:true},...flags});},
 readLatestTariffs(scope,query){return invoke('query_catalog',{scope,query:{...query,collection:true},...flags});},
 readGeo(scope,query){return invoke('query_catalog',{scope,query:{...query,catalogType:'geo-grid'},...flags});},
 readNavigation(scope,month){return invoke('query_catalog',{scope,query:{catalogType:'geo-grid',navigation:true,priceAreaObjectId:'',month,dimensions:{}},...flags});},
};}

export interface NativeCatalogApply {installedIdentity:PackageIdentity|null;appliedCategories:UpdateCheck['changedCategories'];changedCategories:UpdateCheck['changedCategories'];failure:{stage:'INDEPENDENT';code:string}|null;methodSupport?:UpdateCheck['methodSupport']}
function validMethodSupport(value:unknown):boolean{return value===undefined||value===null||value==='SUPPORTED'||value==='UNSUPPORTED';}
export interface NativeCatalogUpdates { context: UpdateContext; port: CatalogUpdatePort; apply(): Promise<NativeCatalogApply> }
export async function openCatalogUpdates(requestedScope: CatalogContentScope): Promise<NativeCatalogUpdates> {
  const scope = { ...requestedScope, featureCodes: [...requestedScope.featureCodes] };
  const boot = await invoke<UpdateState & { context: UpdateContext }>('read_catalog_update_state', { scope });
  if(!validMethodSupport(boot.methodSupport))throw Error('CATALOG_UPDATE_RESPONSE_INVALID');
  const context = { ...boot.context };
  const requireContext = (requested: UpdateContext) => {
    if (requested.key !== context.key || requested.sessionEpoch !== context.sessionEpoch) throw Error('LOOPBACK_STALE_OPERATION');
  };
  let targetPackageId: string | null = null;
  let applying: Promise<NativeCatalogApply> | null = null;
  const port: CatalogUpdatePort = {
    async readState(requested) { requireContext(requested); return boot; },
    async check(requested) {
      requireContext(requested);
      const result = await invoke<UpdateCheck & { targetPackageId: string }>('check_catalog_updates', { scope, sessionEpoch: context.sessionEpoch });
      if(!validMethodSupport(result.methodSupport))throw Error('CATALOG_UPDATE_RESPONSE_INVALID');
      targetPackageId = result.targetPackageId;
      return result;
    },
    // Native commits validated responses and its own clock in the same authorized action.
    async commitSuccess(requested) { requireContext(requested); },
  };
  return { context, port, apply() {
    if (applying) return applying;
    const task = (async () => {
      // Backend publication can invalidate any earlier check, including retry targets.
      await port.check(context);
      const result=await invoke<NativeCatalogApply>('apply_catalog_updates', { scope, sessionEpoch: context.sessionEpoch, targetPackageId });
      const known=['GEO_GRID','TOU_PERIOD','PROXY_TARIFF','RETAIL_TOU_TARIFF','REALTIME_TARIFF','WEATHER_RESOURCE','LOAD_POLICY','PRODUCT_CATALOG','COUPLED_PARAMETER_SUITE','MECHANISM_PRICE','ESG_MARKET_REFERENCE','PROXY_TARIFF_RULE','OPTIMIZATION_ANALYSIS_PLUGIN','FINANCIAL_CALCULATION_PLUGIN'];
      if(!result||!validMethodSupport(result.methodSupport)||!Array.isArray(result.changedCategories)||result.changedCategories.some(category=>!known.includes(category))
        ||new Set(result.changedCategories).size!==result.changedCategories.length
        ||!Array.isArray(result.appliedCategories)||result.appliedCategories.some(category=>!known.includes(category)||result.changedCategories.includes(category))
        ||new Set(result.appliedCategories).size!==result.appliedCategories.length
        ||result.failure!==null&&(!result.failure||result.failure.stage!=='INDEPENDENT'||typeof result.failure.code!=='string'||!result.failure.code.trim())
        ||result.installedIdentity!==null&&(!result.installedIdentity||!/^[a-f0-9]{64}$/.test(result.installedIdentity.packageId)||!Number.isSafeInteger(result.installedIdentity.formalRevision)||result.installedIdentity.formalRevision<1))throw Error('CATALOG_UPDATE_APPLY_RESPONSE_INVALID');
      return result;
    })();
    applying = task;
    void task.then(() => { if (applying === task) applying = null; }, () => { if (applying === task) applying = null; });
    return task;
  } };
}

export function createSpotPricePort():SpotPricePort {
 const normalize=async(record:any):Promise<SpotMonth>=>{const row=record.release?await decodeSpotRecord(record):record;return row.release?{...row.data,releaseId:row.release.releaseId}:row;};
 const read=(context:SpotContext,args:Record<string,unknown>)=>invoke<any>('read_spot_library',{request:{...context,...args}});
 return {
  regions:context=>read(context,{mode:'regions'}),
  nodes:async context=>{const rows=await read(context,{mode:'nodes'});return context.source==='platform'?Promise.all(rows.map(normalize)):rows as SpotNode[];},
  year:async(context,year)=>Promise.all((await read(context,{mode:'year',year})).map(normalize)),
  month:async(context,month,expectedReleaseId)=>{const row=await read(context,{mode:'month',month,...(expectedReleaseId?{expectedReleaseId}:{})});return row?normalize(row):null;},
  refresh:context=>invoke<boolean>('refresh_spot_library',{request:{...context,mode:'nodes'}}),
  importFile:async(metadata,file)=>{
   if(!file.size||file.size>64*1024*1024)throw Error('SPOT_FILE_SIZE_INVALID');
   const fileBase64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.onerror=()=>reject(Error('SPOT_FILE_READ_FAILED'));reader.readAsDataURL(file);});
   return invoke<string>('import_personal_spot',{metadata,fileBase64});
  },
 };
}

export function createMeterLoadPort():MeterLoadPort {
  return {
    currentPolicy:readLoadPolicy,
    calendarPreset:readLoadCalendarPreset,
    initialization:projectId=>invoke('read_project_load_initialization',{projectId}),
    defaults:projectId=>invoke('read_project_load_defaults',{projectId}),
    list:projectId=>invoke('list_meter_loads',{projectId}),
    read:(projectId,meterId)=>invoke('read_meter_load',{projectId,meterId}),
    result:(projectId,meterId)=>invoke('read_meter_load_result',{projectId,meterId}),
    save:(projectId,meterId,expectedRevision,content)=>invoke('save_meter_load',{projectId,meterId,expectedRevision,content}),
    generate:(projectId,meterId,expectedRevision,generation)=>invoke('generate_meter_load',{projectId,meterId,expectedRevision,...(generation?{generation}:{})}),
    fetchTou:request=>invoke('fetch_meter_load_tou',{request}),
    personalTou:copyId=>readPersonalPriceCopy(copyId),
  };
}

export function createUnassignedDraftPort(): UnassignedDraftPort {
  return {
    openActive: () => invoke<LocalUnassignedDraft | null>("open_active_unassigned_draft"),
    save: (expectedRevision: number | null, content: DraftContent) =>
      invoke<LocalUnassignedDraft>("save_unassigned_draft", { expectedRevision, content }),
  };
}

export interface LocalProject {
  projectId: string;
  bundledSample?: boolean;
  /** Saved by the desktop with more than a browser can work on. */
  desktopOnly?: true;
  projectKind: "SINGLE_ENTERPRISE" | "REGIONAL";
  createdAt: string;
  savedAt?: string;
  displayName?:string;
  workspaceKind?:'COUPLED'|'LEGACY';
  countryCode?:string;
  materialHints?:{address:string|null;meterName:string|null;meterNumber:string|null;revision:number}|null;
  proposalCount?: number;
  summary?:{annualEnergyKwh:string|null;transformerKva:string|null;billing:string;region:string;hasLoad:boolean;hasBill:boolean;models?:string[]};
}

export interface AttachReceipt { projectRevision: number; attachedAt: string }

export function createProjectDraftPort(): ProjectDraftPort {
  return {
    open: (projectId, resumeWorkspaceCountry) => invoke<ProjectWorkingDraft | null>("open_working_draft",
      resumeWorkspaceCountry ? { projectId, resumeWorkspaceCountry } : { projectId }),
    save: (projectId, expectedRevision, content) =>
      invoke<ProjectWorkingDraft>("save_working_draft", { projectId, expectedRevision, content }),
  };
}

export function createLocalProject(projectKind: LocalProject["projectKind"],publishedLoad?:PublishedLoadInitialization,workspaceKind?:'COUPLED'): Promise<LocalProject> {
  return invoke<LocalProject>("create_local_project", {...(publishedLoad?{projectKind,publishedLoad}:{projectKind}),...(workspaceKind?{workspaceKind}:{})});
}

export async function readLoadPolicy(country:string):Promise<CurrentLoadPolicy>{return parseLoadPolicy(await invoke<unknown>('read_load_policy',{country}),country);}
export async function readDefaultLoadPolicy(country:string):Promise<CurrentLoadPolicy>{
 const selected=await invoke<{name:string;current:unknown}>('read_load_configuration_default',{country});
 const current=parseLoadPolicy(selected.current,country),year=new Date().getFullYear();
 if(current.defaultParameters&&!current.defaultParameters.productionCalendar?.years.some(row=>row.year===year)){
  const calendar=await readLoadCalendarPreset(country,year);
  if(calendar){const saved=current.defaultParameters.productionCalendar;current.defaultParameters.productionCalendar=saved?{countryCode:country,calendarVersion:'USER_PRODUCTION_CALENDAR_V1',years:[...saved.years,...calendar.years]}:calendar;}
 }
 return current;
}
export async function readLoadCalendarPreset(country:string,year:number){const raw=await invoke<unknown>('read_load_calendar_preset',{country,year});if(raw===null)return null;const value=parseProductionCalendar(raw);if(value.countryCode!==country||value.years.length!==1||value.years[0]?.year!==year)throw Error('LOAD_CALENDAR_INVALID');return value;}
export function createLoadConfigurationPort(call:typeof invoke=invoke,platformOnly=false):LoadConfigurationPort{return{
 calendar:async(country,year)=>{const raw=await call<unknown>('read_load_calendar_preset',{country,year});if(raw===null)return null;const value=parseProductionCalendar(raw);if(value.countryCode!==country||value.years.length!==1||value.years[0]?.year!==year)throw Error('LOAD_CALENDAR_INVALID');return value;},
 platform:country=>call('list_load_configurations',{country}),personal:country=>platformOnly?Promise.resolve([]):invoke('list_personal_load_configurations',{country}),
 default:country=>call('read_load_configuration_default',{country}),
 save:(country,id,expectedRevision,name,current)=>invoke('save_personal_load_configuration',{country,id,expectedRevision,name,current}),
 delete:(country,id,expectedRevision)=>invoke('delete_personal_load_configuration',{country,id,expectedRevision}),
 setDefault:(country,name,current)=>invoke('set_load_configuration_default',{country,name,current}),
 preview:request=>invoke('preview_load_configuration',{request}),
 statistics:request=>invoke('preview_load_configuration',{request}),
};}

export function listLocalProjects(view:'SUMMARY'|'MATERIAL_HINTS'='SUMMARY'): Promise<LocalProject[]> {
  return invoke<LocalProject[]>("list_local_projects",{view});
}

export function attachUnassignedDraft(scratchId: string, projectId: string, expectedScratchRevision: number): Promise<AttachReceipt> {
  return invoke<AttachReceipt>("attach_unassigned_draft", { scratchId, projectId, expectedScratchRevision });
}

export function createCatalogDistributionPort(call: typeof invoke = invoke): CatalogDistributionPort {
  return {
    activeIdentity: (scope) => call<PackageIdentity | null>("active_catalog_identity", {scope}),
    syncGlobal: (origin: string, scope?: CatalogContentScope) => invoke<PackageIdentity>("sync_global_catalog", { origin, scope }),
    readActive: (catalogType: CatalogType, scope?: CatalogContentScope) => call<ActiveCatalog | null>("read_active_catalog", { catalogType, scope }),
    readSelection: (catalogType,scope,selection)=>call<SelectedCatalog|null>("read_active_catalog",{catalogType,scope,selection}),
  };
}

export function copyPriceLibrary(request: CopyPriceLibraryRequest): Promise<PersonalPriceCopy> {
  return invoke<PersonalPriceCopy>("copy_price_library", { request });
}

export function listPersonalPriceCopies(): Promise<PersonalPriceCopy[]> {
  return invoke<PersonalPriceCopy[]>("list_personal_price_copies");
}

export function readPersonalPriceCopy(copyId: string): Promise<PersonalPriceCopy | null> {
  return invoke<PersonalPriceCopy | null>("read_personal_price_copy", { copyId });
}

export function savePersonalPriceCopy(copyId: string, expectedRevision: number, displayName: string, records: PersonalPriceRecord[]): Promise<PersonalPriceCopy> {
  return invoke<PersonalPriceCopy>("save_personal_price_copy", { copyId, expectedRevision, displayName, records });
}

export function deletePersonalPriceCopy(copyId: string, expectedRevision: number): Promise<void> {
  return invoke<void>("delete_personal_price_copy", { copyId, expectedRevision });
}

export function createPersonalPriceLibraryPort(): PersonalPriceLibraryPort {
  return { copy: copyPriceLibrary, list: listPersonalPriceCopies, read: readPersonalPriceCopy,
    save: savePersonalPriceCopy, delete: deletePersonalPriceCopy };
}

export function availableCatalogScopes(): Promise<CatalogContentScope[]> { return invoke("available_catalog_scopes"); }

export interface LoopbackStatus {environment:'local'|'staging'|'production';origin:string;connected:boolean;wechatSignInSupported?:boolean;subjectDisplayName?:string;projectAccessUntil?:number;knowledgeAccessUntil?:number;credentialSaved?:boolean;credentialWarning?:'SAVE_FAILED'|'CLEAR_FAILED'|'EXPIRED'|'INVALID'|'READ_FAILED'|'EXPIRY_UNAVAILABLE'|null}
export function loopbackStatus():Promise<LoopbackStatus>{return invoke('loopback_status');}
export function connectLoopback(secret:string|null,remember=false):Promise<LoopbackStatus>{return invoke('loopback_connect',{secret,remember});}
export function logoutLoopback():Promise<LoopbackStatus>{return invoke('loopback_logout');}

export function createWeatherResourcePort(call: typeof invoke = invoke): import('../application/weatherResourceWorkflow').WeatherResourcePort {
 type Month=import('../application/weatherResourceWorkflow').WeatherMonth;
 type Pending={month:number;field:string;resolve:(value:Month)=>void;reject:(error:unknown)=>void};
 // Only coalesce this microtask's exact resource reads. No fulfilled result is retained.
 const pending=new Map<string,Pending[]>();
 return {
  seats:async countryCode=>parseWeatherSeats(await call('read_calculation_rules',{countryCode}),countryCode),
  distribution:(country,relationMonth,refresh)=>call('weather_distribution',{country,relationMonth,refresh}),
  month:(country,region,year,version,month,field)=>new Promise<Month>((resolve,reject)=>{
   nativeOperations++;
   const key=JSON.stringify([country,region,year,version]),item={month,field,resolve,reject},group=pending.get(key);
   if(group){group.push(item);return;}pending.set(key,[item]);
   queueMicrotask(()=>{
    const batch=pending.get(key)!;pending.delete(key);nativeOperations-=batch.length;
    void call<({Ok:Month}|{Err:string})[]>('weather_months',{country,region,year,version,requests:batch.map(({month,field})=>({month,field}))})
     .then(rows=>{
      if(!Array.isArray(rows)||rows.length!==batch.length||rows.some(row=>!row||!('Ok' in row)&&!('Err' in row)))throw Error('WEATHER_RESPONSE_INVALID');
      rows.forEach((row,i)=>{'Ok' in row?batch[i]!.resolve(row.Ok):batch[i]!.reject(row.Err);});
     }).catch(error=>batch.forEach(row=>row.reject(error)));
   });
  })
 };
}
