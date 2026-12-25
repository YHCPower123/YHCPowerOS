import {isReadOnlyProjectWorkspace,sameOpenedInputSources,sameSavedProjectInput,projectInputPrimarySlot,type OpenedProjectInput} from './projectCouplingContract';
import {ProjectWorkflow,ownSavedProjectDraft,isOwnedSavedProjectDraft} from './projectWorkflow';
import {decodeDraftContent,type DraftContentV4,type ProjectWorkingDraft} from './workingDraft';
import {selectProjectRun,projectInputMutableModelFields,type ProjectCouplingOpen,type ProjectCouplingReceipt,type ProjectRunBinding,type ProjectCalculationSave,type ProjectRemovalReceipt} from './projectCouplingContract';
import {packProjectWorkspace,parseProjectWorkspace,type ProjectCouplingDraft,type ProjectWorkspaceEdits,type ProjectWorkspaceAdoption} from './projectCouplingContract';
import type {CouplingWorkspaceInput} from './couplingCatalog';
import type {CouplingRun} from './couplingWorkflow';

export interface ProjectInputReceipt extends ProjectCouplingReceipt,ProjectRunBinding {inputOwnerId:string;sourceFingerprint:string;sequence:number}
export const projectInputFields=['pvCapacityKw','evaluation','economicProfiles','references','commonFinance','editorSession','editorEconomic','editorReference','pvManualCapacity'] as const;
const ownedWorkspaces=new WeakMap<object,{key:string;delta:string}>(),ownedContents=new WeakSet<object>();
export const isOwnedProjectContent=(v:unknown)=>!!v&&typeof v==='object'&&ownedContents.has(v);
function freezeOwned<T>(v:T):T{if(v&&typeof v==='object'&&!Object.isFrozen(v)){Object.freeze(v);for(const item of Object.values(v))freezeOwned(item);}return v;}
const jsonCopy=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
type ProjectInputDelta=Record<Exclude<typeof projectInputFields[number],'pvCapacityKw'>,unknown>&{pvCapacityKw?:unknown;windCapacityKw?:unknown;storageCapacityKwh?:unknown;chargingCount?:unknown;dieselCount?:unknown;chargingDailySessions?:unknown;chargingDailySessionsPerPile?:unknown};
export function projectInputDelta(w:ProjectCouplingDraft):ProjectInputDelta{const [model,field,wire]=projectInputPrimarySlot(w.input.models),values=w.input.modelInputs[model];return {[wire]:values?.[field]??null,...(projectInputMutableModelFields(w.input).length===3?{chargingDailySessions:values!.dailySessions,chargingDailySessionsPerPile:values!.dailySessionsPerPile}:{}),evaluation:w.input.evaluation,economicProfiles:w.input.economicProfiles,references:w.input.references,commonFinance:w.input.commonFinance??{enabled:false,values:{}},editorSession:w.editor.session,editorEconomic:w.editor.economic,editorReference:w.editor.reference,pvManualCapacity:w.editor.pvManualCapacity};}
/** The caller supplies a source generation, never a platform hash. Native owns
 * and validates the full first input independently. Frozen JSON is owned here. */
function workspaceSourceKey(source:string,input:CouplingWorkspaceInput|ProjectCouplingDraft['input'],editor:ProjectWorkspaceEdits){
 const common={...input.common} as Record<string,unknown>;delete common.projectName;delete common.countryCode;
  const [model]=projectInputPrimarySlot(input.models),mutable=projectInputMutableModelFields(input),modelInputs={...input.modelInputs,[model]:{...input.modelInputs[model]}};for(const field of mutable)delete modelInputs[model]![field];
  const reservations=Object.fromEntries(['lease','peak','frequency'].flatMap(k=>['Enabled','EnergyKwh','PowerKw','FromYear','ToYearExclusive'].map(s=>[k+s,input.references.STORAGE?.[k+s]??null])));
 return JSON.stringify([source,input.financial??null,common,input.models,mutable,modelInputs,input.bill,editor.billMonths,reservations,editor.projectAddress??null,editor.siteDetails??null,editor.weatherResourcePin??null]);
}
function supportsInputCodec(input:ProjectCouplingDraft['input']):boolean{
 const models=input.models;return models.length>0&&models.length<=5&&new Set(models).size===models.length&&models.every(m=>['PV','WIND','STORAGE','CHARGING','DIESEL'].includes(m));
}
export class ProjectInputCodec {
 private previous:ProjectCouplingDraft|null=null;
 seed(source:string,saved:ProjectCouplingDraft):void{
  if(!isReadOnlyProjectWorkspace(saved))throw Error('PROJECT_SAVED_DRAFT_NOT_OWNED');
  ownedWorkspaces.set(saved,{key:workspaceSourceKey(source,saved.input,saved.editor),delta:JSON.stringify(projectInputDelta(saved))});this.previous=saved;
 }
 pack(source:string,input:CouplingWorkspaceInput,editor:ProjectWorkspaceEdits,adopted:ProjectWorkspaceAdoption|null):ProjectCouplingDraft{
  const key=workspaceSourceKey(source,input,editor);
  const {projectName:_name,countryCode:_country,...common}=input.common;
  let next:ProjectCouplingDraft;
  const prior=this.previous,meta=prior?ownedWorkspaces.get(prior):null;
  if(!prior||meta?.key!==key)next=packProjectWorkspace(input,editor,adopted);
  else{
   // Validate the small changed region with the original contract. The omitted
   // immutable fields were already checked and cannot be mutated by callers.
   const small=parseProjectWorkspace({schemaVersion:1,input:{...input,common,load:null,climate:null},editor:{...editor,billMonths:[]},adopted:null});
   const modelInputs={...prior.input.modelInputs};
   const [model]=projectInputPrimarySlot(small.input.models);
   if(small.input.modelInputs[model]!==undefined){const values={...prior.input.modelInputs[model]};for(const field of projectInputMutableModelFields(small.input)){const value=small.input.modelInputs[model]![field];if(value===undefined)delete values[field];else values[field]=value;}modelInputs[model]=values;}else delete modelInputs[model];
   next={...prior,input:{...prior.input,evaluation:small.input.evaluation,economicProfiles:small.input.economicProfiles,references:small.input.references,...(small.input.commonFinance?{commonFinance:small.input.commonFinance}:{}),modelInputs},editor:{...small.editor,billMonths:prior.editor.billMonths}};
  }
  const delta=JSON.stringify(projectInputDelta(next));if(prior&&meta?.key===key&&meta.delta===delta)return prior;
  freezeOwned(next);ownedWorkspaces.set(next,{key,delta});this.previous=next;return next;
 }
}

export interface ProjectCouplingPort {
 prepareInput?(projectId:string,revision:number,content:DraftContentV4):Promise<ProjectInputReceipt>;
 adoptOpenedInput?(projectId:string,revision:number,opened:OpenedProjectInput,delta:ReturnType<typeof projectInputDelta>):Promise<ProjectInputReceipt>;
 editInput?(projectId:string,revision:number,owner:ProjectInputReceipt,delta:ReturnType<typeof projectInputDelta>):Promise<ProjectInputReceipt>;
 disposeInput?():Promise<void>;
 open(projectId:string,initial?:ProjectWorkingDraft):Promise<ProjectCouplingOpen>;
 openSummary?(projectId:string,initial?:ProjectWorkingDraft,onHead?:(head:import('./projectCouplingContract').ProjectOpenHead)=>void,onInput?:(draft:ProjectWorkingDraft)=>void):Promise<import('./projectCouplingContract').ProjectCouplingSummary>;
 readPage?(projectId:string,saved:import('./projectCouplingContract').SavedProjectMetrics,page:'FINANCE'|'ANALYSIS',initial:ProjectWorkingDraft,scope?:import('./projectCouplingContract').SavedRecordScope):Promise<import('./projectCouplingContract').ProjectSavedPartition>;
 readSaved?(projectId:string,saved:import('./projectCouplingContract').SavedProjectMetrics,initial?:ProjectWorkingDraft):Promise<ProjectCouplingOpen>;
 /** Fresh authorized metadata check; does not replace any opened/read capability. */
 readSavedReceipt?(projectId:string):Promise<{projectVersionId:string;draftRevision:number;archiveSha256:string;inputFingerprint:string}|null>;
 releaseSaved?(projectId:string,readToken:string):Promise<void>;
 begin(projectId:string,expectedRevision:number,content:DraftContentV4):Promise<ProjectRunBinding>;
 save(projectId:string,expectedRevision:number,content:DraftContentV4,calculation:ProjectCalculationSave|null):Promise<ProjectCouplingReceipt>;
 cancel():Promise<void>;
 /** Hands over the finished run where no other part of the host has seen its results. */
 captureRun?(binding:ProjectRunBinding,run:CouplingRun):void;
 remove?(projectId:string,expectedRevision:number):Promise<ProjectRemovalReceipt>;
}
export class ProjectCouplingWorkflow {
 draft:ProjectWorkflow;
 savedMetrics:import('./projectCouplingContract').SavedProjectMetrics|null=null;
 opened:ProjectCouplingOpen|null=null;lastReceipt:ProjectCouplingReceipt|null=null;private inputSaving=false;
 private archiveTask:{version:number;revision:number;receipt:ProjectCouplingReceipt|null;value:Promise<ProjectCouplingReceipt|null>}|null=null;
 private inputFlushing:Promise<ProjectCouplingReceipt|null>|null=null;
 get saving():boolean{return this.inputSaving||this.archiveTask!==null;}
 private inputOwner:ProjectInputReceipt|null=null;private inputKey:string|null=null;private inputBinding:ProjectRunBinding|null=null;
 private openedInput:OpenedProjectInput|null=null;
 private archiveVersion=-1;
 get openedInputUnchanged():boolean{return !!this.opened&&this.archiveVersion===this.editVersion&&this.opened.draft.revision===this.draft.revision;}
 get archiveRestorable():boolean{return !!(this.opened?.archive||this.savedMetrics?.matchesInput)&&this.openedInputUnchanged;}
 private editVersion=0;private savedVersion=0;private failedSaveVersion:number|null=null;
 private alive=true;private epoch=0;private runEpoch=0;
 private bindingTask:{version:number;epoch:number;value:Promise<ProjectRunBinding>}|null=null;
 private preparationBindingTask:Promise<ProjectRunBinding|null>|null=null;
 private removed=false;private removing=false;private flushing:Promise<ProjectCouplingReceipt|null>|null=null;
 get savingCalculation():boolean{return this.calculation!==null||this.archiveTask!==null;}
 get pendingSave():boolean{return this.draft.dirty||this.savingCalculation;}
 get inputSaveFailed():boolean{return this.failedSaveVersion===this.editVersion;}
 get canStartInputSave():boolean{return !this.inputSaveFailed&&this.alive&&!this.removed&&!this.removing&&this.calculation===null&&this.pendingSave&&this.fast()&&isOwnedProjectContent(this.draft.content);}
 private flight:{binding:ProjectRunBinding;content:string|DraftContentV4;revision:number}|null=null;
 private calculation:{value:ProjectCalculationSave;content:string|DraftContentV4;revision:number}|null=null;
 constructor(private readonly port:ProjectCouplingPort){this.draft=new ProjectWorkflow({open:async()=>null,save:async()=>{throw Error('PROJECT_NOT_OPEN');}});}
 private currentContent():DraftContentV4{
  if(!this.alive||this.removed||this.removing||!this.draft.projectId||this.draft.revision===null||this.draft.content.schemaVersion!==4||!this.draft.content.couplingWorkspace)throw Error('PROJECT_WORKSPACE_REQUIRED');
  return isOwnedProjectContent(this.draft.content)?this.draft.content:decodeDraftContent(this.draft.content) as DraftContentV4;
 }
 async open(id:string,initial?:ProjectWorkingDraft,onInputReady?:()=>void,onHead?:(head:import('./projectCouplingContract').ProjectOpenHead)=>void):Promise<void>{
  if(!this.alive||this.saving||this.draft.dirty)throw Error('PROJECT_UNSAVED_INPUT');
  if(initial&&(!isOwnedSavedProjectDraft(initial)||initial.projectId!==id))throw Error('PROJECT_SAVED_DRAFT_NOT_OWNED');
  const epoch=++this.epoch;this.runEpoch++;this.flight=null;this.calculation=null;this.inputBinding=null;this.inputOwner=null;this.inputKey=null;this.openedInput=null;this.opened=null;this.savedMetrics=null;this.archiveVersion=-1;
  if(this.draft.projectId)await this.port.cancel();
  if(!this.alive||epoch!==this.epoch)return;
  const openedVersion=this.editVersion;let shown=initial;
  if(initial){this.installSavedDraft(id,initial,epoch);onInputReady?.();}
  const summary=this.port.openSummary?await this.port.openSummary(id,initial,head=>{if(this.alive&&epoch===this.epoch&&openedVersion===this.editVersion)onHead?.(head);},draft=>{
   // The complete input is editable while its saved results are still being read.
   if(!this.alive||epoch!==this.epoch||shown||!isOwnedSavedProjectDraft(draft)||draft.projectId!==id)return;
   shown=draft;this.installSavedDraft(id,draft,epoch);onInputReady?.();
  }):null;
  const opened=summary?{draft:summary.draft,archive:null,archiveSha256:null}:await this.port.open(id,initial);if(!this.alive||epoch!==this.epoch)return;
  this.savedMetrics=summary?.saved??null;this.openedInput=summary?.openedInput??null;
  const saved=ownSavedProjectDraft(opened.draft),content=saved.content;
  if(saved.projectId!==id||content.schemaVersion!==4||!content.couplingWorkspace)throw Error('PROJECT_WORKSPACE_REQUIRED');
  if(!shown){this.installSavedDraft(id,saved,epoch);onInputReady?.();}
  else if(this.editVersion===openedVersion&&saved.revision!==shown.revision)throw Error('PROJECT_OPEN_REVISION_CHANGED');
  // A full archive read may finish after user editing/autosave. It is retained
  // only as historical evidence and never replaces that current input.
  this.opened={...opened,draft:saved};this.archiveVersion=openedVersion;this.lastReceipt=null;if(!this.openedInputUnchanged)this.retireSavedRead();
 }
 async readSaved():Promise<ProjectCouplingOpen|null>{
  if(!this.archiveRestorable)return null;if(this.opened?.archive)return this.opened;
  const saved=this.savedMetrics,epoch=this.epoch,version=this.editVersion;if(!saved||!this.port.readSaved)return null;
  const opened=await this.port.readSaved(this.draft.projectId!,saved,this.opened!.draft);
  if(!this.alive||epoch!==this.epoch||version!==this.editVersion||saved!==this.savedMetrics||!this.openedInputUnchanged)return null;
  this.opened=opened;return opened;
 }
 async readSavedPage(page:'FINANCE'|'ANALYSIS',scope:import('./projectCouplingContract').SavedRecordScope='ALL'):Promise<import('./projectCouplingContract').ProjectSavedPartition|null>{
  if(!this.archiveRestorable||!this.savedMetrics||!this.port.readPage)return null;
  const saved=this.savedMetrics,epoch=this.epoch,version=this.editVersion;
  const args=[this.draft.projectId!,saved,page,this.opened!.draft] as const;
  const result=await (scope==='ALL'?this.port.readPage(...args):this.port.readPage(...args,scope));
  if(!this.alive||epoch!==this.epoch||version!==this.editVersion||saved!==this.savedMetrics||!this.archiveRestorable)return null;return result;
 }
 get supportsPageRead():boolean{return !!this.port.readPage&&!!this.savedMetrics;}
 private retireSavedRead():void{const saved=this.savedMetrics;this.savedMetrics=null;if(saved&&this.draft.projectId)void this.port.releaseSaved?.(this.draft.projectId,saved.readToken).catch(()=>{});}
 private installSavedDraft(id:string,saved:ProjectWorkingDraft,epoch:number):void{
  const content=saved.content;if(content.schemaVersion!==4||!content.couplingWorkspace)throw Error('PROJECT_WORKSPACE_REQUIRED');
  const next=new ProjectWorkflow({open:async()=>saved,save:async(projectId,revision,value)=>{
   if(!this.alive||epoch!==this.epoch||projectId!==id||revision===null||value.schemaVersion!==4)throw Error('PROJECT_RUN_STALE');
   const calculation=this.calculation?.revision===revision&&this.calculation.content===JSON.stringify(value)?this.calculation.value:null;
   const receipt=await this.port.save(projectId,revision,value,calculation);
   if(receipt.projectId!==projectId||receipt.draftRevision!==revision+1||typeof receipt.savedAt!=='string'
     ||Boolean(calculation)!==Boolean(receipt.projectVersionId)||Boolean(receipt.projectVersionId)!==Boolean(receipt.archiveSha256))throw Error('PROJECT_SAVE_RECEIPT_INVALID');
   if(!this.alive||epoch!==this.epoch)throw Error('PROJECT_RUN_STALE');
   this.lastReceipt=receipt;this.calculation=null;this.flight=null;
   return {projectId,revision:receipt.draftRevision,savedAt:receipt.savedAt,content:decodeDraftContent(value)};
  }});
  next.restoreSavedDraft(saved);this.draft=next;
 }
 async refreshUnchangedRevision():Promise<boolean>{
  const draft=this.draft,projectId=draft.projectId,revision=draft.revision,epoch=this.epoch,version=this.editVersion;
  if(!this.alive||this.removed||this.removing||this.pendingSave||!projectId||revision===null)return false;
  try{
   const latest=await this.port.open(projectId),saved=ownSavedProjectDraft(latest.draft);
   if(!this.alive||this.removed||this.removing||this.epoch!==epoch||this.editVersion!==version
     ||this.draft!==draft||draft.revision!==revision||this.pendingSave||saved.projectId!==projectId
     ||saved.revision<=revision||!sameSavedProjectInput(saved.content,draft.content))return false;
   draft.restoreSavedDraft(saved);
   this.retireSavedRead();this.opened={...latest,draft:saved};this.archiveVersion=version;
   this.inputOwner=null;this.inputKey=null;this.inputBinding=null;this.openedInput=null;this.flight=null;
   this.lastReceipt=null;this.failedSaveVersion=null;
   return true;
  }catch{return false;}
 }
 private fast(content=this.draft.content):boolean{
  if(!this.port.prepareInput||!this.port.editInput||content.schemaVersion!==4||!content.couplingWorkspace||content.countryCode!=='CN')return false;
  const input=content.couplingWorkspace.input;
  // The Native incremental codec requires existing slots, including explicit
  // nulls. Partial drafts stay on the original writer without inventing them.
  const [model,field]=projectInputPrimarySlot(input.models);
  return input.common.projectType==='COMMERCIAL_INDUSTRIAL'&&supportsInputCodec(input)&&input.modelInputs[model]?.[field]!==undefined&&input.commonFinance!==undefined;
 }
 private identity(content:DraftContentV4):string|DraftContentV4{return isOwnedProjectContent(content)?content:JSON.stringify(content);}
 update(name:string,country:string,workspace:unknown):void{
  this.currentContent();
  if(this.port.prepareInput&&this.port.editInput&&workspace&&typeof workspace==='object'&&ownedWorkspaces.has(workspace)&&country==='CN'&&(workspace as ProjectCouplingDraft).input.common.projectType==='COMMERCIAL_INDUSTRIAL'&&supportsInputCodec((workspace as ProjectCouplingDraft).input)){
   if(this.draft.content.schemaVersion===4&&this.draft.content.projectName===name&&this.draft.content.countryCode===country&&this.draft.content.couplingWorkspace===workspace)return;
   const value={...this.draft.content,projectName:name,countryCode:country,couplingWorkspace:workspace} as DraftContentV4;
   freezeOwned(value);ownedContents.add(value);this.draft.content=value;this.draft.dirty=true;
  }else{const before=this.draft.content;this.draft.editCouplingWorkspace(name,country,workspace);if(before===this.draft.content)return;}
  this.retireSavedRead();this.editVersion++;this.failedSaveVersion=null;this.inputBinding=null;this.calculation=null;this.flight=null;
 }
 /** Read-only saved context for preparation; no flush, flight, result or snapshot. */
 prepareBinding():Promise<ProjectRunBinding|null>{
  if(this.preparationBindingTask)return this.preparationBindingTask;
  if(!this.alive||this.removed||this.removing||this.pendingSave||this.inputSaveFailed||this.saving||this.flushing||this.inputFlushing||this.bindingTask||this.flight||!this.draft.projectId||this.draft.revision===null)return Promise.resolve(null);
  const epoch=this.epoch,version=this.editVersion,revision=this.draft.revision,projectId=this.draft.projectId,content=this.currentContent();
  let task!:Promise<ProjectRunBinding|null>;task=(async()=>{
   const binding=this.inputBinding??await this.port.begin(projectId,revision,content);
   if(!this.alive||epoch!==this.epoch||version!==this.editVersion||projectId!==this.draft.projectId||revision!==this.draft.revision||this.pendingSave||this.flight)return null;
   this.inputBinding=binding;return binding;
  })().catch(()=>null).finally(()=>{if(this.preparationBindingTask===task)this.preparationBindingTask=null;});
  this.preparationBindingTask=task;return task;
 }
 async begin():Promise<ProjectRunBinding>{
  const previous=this.bindingTask;if(previous?.version===this.editVersion&&previous.epoch===this.epoch)return previous.value;
  const entry={version:this.editVersion,epoch:this.epoch,value:this.beginCurrent()};this.bindingTask=entry;
  try{return await entry.value;}finally{if(this.bindingTask===entry)this.bindingTask=null;}
 }
 private async beginCurrent():Promise<ProjectRunBinding>{
  if(this.inputSaveFailed)throw Error('PROJECT_SAVE_RETRY_REQUIRED');
  // Ordinary archive saves share the draft writer with subsequent input saves.
  // Finish that writer before binding the next edit; the owned fast path has
  // its separate CAS reconciliation and can retain its existing concurrency.
  if(!this.fast()&&this.flushing)await this.flushing;
  await this.flushInput();
  const content=this.currentContent(),projectId=this.draft.projectId!,revision=this.draft.revision!,epoch=this.epoch,runEpoch=++this.runEpoch;
  this.flight=null;this.calculation=null;
  const binding=this.inputBinding??await this.port.begin(projectId,revision,content);
  if(!this.alive||epoch!==this.epoch||runEpoch!==this.runEpoch||revision!==this.draft.revision||this.identity(content)!==this.identity(this.currentContent()))throw Error('PROJECT_RUN_STALE');
  this.inputBinding=binding;this.flight={binding,content:this.identity(content),revision};return binding;
 }
 complete(binding:ProjectRunBinding,run:CouplingRun):boolean{
  const flight=this.flight;
  if(!this.alive||!flight||flight.binding.token!==binding.token||flight.binding.inputFingerprint!==binding.inputFingerprint||flight.revision!==this.draft.revision||flight.content!==this.identity(this.currentContent()))return false;
  this.port.captureRun?.(binding,run);
  this.calculation={value:{...binding,selection:selectProjectRun(run)},content:flight.content,revision:flight.revision};
  return true;
 }
 private async saveArchive():Promise<ProjectCouplingReceipt|null>{
  if(this.archiveTask)return this.archiveTask.value;
  const calculation=this.calculation,content=this.currentContent(),revision=this.draft.revision!,projectId=this.draft.projectId!,version=this.editVersion,epoch=this.epoch;
  if(!calculation||calculation.revision!==revision||calculation.content!==this.identity(content))return null;
  this.calculation=null;
  const entry={version,revision,receipt:null as ProjectCouplingReceipt|null,value:null as unknown as Promise<ProjectCouplingReceipt|null>};this.archiveTask=entry;
  entry.value=(async()=>{
   try{
    const receipt=await this.port.save(projectId,revision,content,calculation.value);
    if(receipt.projectId!==projectId||receipt.draftRevision!==revision+1||typeof receipt.savedAt!=='string'||!receipt.projectVersionId||!receipt.archiveSha256)throw Error('PROJECT_SAVE_RECEIPT_INVALID');
    if(!this.alive||epoch!==this.epoch)throw Error('PROJECT_RUN_STALE');
    entry.receipt=receipt;
    // Only our own accepted CAS may advance this draft. Never replace current
    // content or a newer binding with an older archive completion.
    if(this.draft.revision===revision){this.draft.revision=receipt.draftRevision;this.draft.savedAt=receipt.savedAt;this.inputBinding=null;if(this.flight?.revision===revision)this.flight=null;}
    if(this.editVersion===version){this.lastReceipt=receipt;this.savedVersion=version;this.draft.dirty=false;}
    return receipt;
   }catch(error){
    // A newer successful input commit makes this archive obsolete. Other
    // conflicts and I/O failures remain visible and must still stop closing.
    if(this.alive&&epoch===this.epoch&&version!==this.editVersion&&this.draft.revision!>revision&&this.savedVersion>version&&['DRAFT_REVISION_CONFLICT','PROJECT_RUN_STALE'].includes(String(error).replace(/^Error: /,'')))return null;
    if(this.alive&&epoch===this.epoch&&version===this.editVersion&&!this.calculation)this.calculation=calculation;
    throw error;
   }finally{if(this.archiveTask===entry)this.archiveTask=null;}
  })();return entry.value;
 }
 async save():Promise<ProjectCouplingReceipt>{
  this.currentContent();
  if(this.calculation&&!this.draft.dirty&&this.fast()&&isOwnedProjectContent(this.draft.content)){
   const receipt=await this.saveArchive();if(!receipt)throw Error('PROJECT_RUN_STALE');return receipt;
  }
  if(this.inputSaving)throw Error('PROJECT_SAVE_BUSY');this.inputSaving=true;this.lastReceipt=null;const savingVersion=this.editVersion;
  try{
   if(this.fast()&&isOwnedProjectContent(this.draft.content)){
   const content=this.currentContent(),version=this.editVersion,projectId=this.draft.projectId!,epoch=this.epoch,archive=this.archiveTask;
   let revision=this.draft.revision!;
   const meta=ownedWorkspaces.get(content.couplingWorkspace!)!;const key=JSON.stringify([content.projectName,content.countryCode,meta.key]);
   const persist=async()=>{
    if(this.inputOwner&&this.inputKey===key)return this.port.editInput!(projectId,revision,this.inputOwner,projectInputDelta(content.couplingWorkspace!));
    const opened=this.openedInput;this.openedInput=null;const original=this.opened?.draft.content;
    return opened&&this.port.adoptOpenedInput&&original?.schemaVersion===4&&sameOpenedInputSources(content,original)?this.port.adoptOpenedInput(projectId,revision,opened,projectInputDelta(content.couplingWorkspace!)):this.port.prepareInput!(projectId,revision,content);
   };
   let receipt:ProjectInputReceipt;
   try{receipt=await persist();}catch(error){
    if(String(error).replace(/^Error: /,'')!=='DRAFT_REVISION_CONFLICT'||!archive||archive.revision!==revision)throw error;
    // A prior archive can win the CAS while the new input is being encoded.
    // Retry only after its exact successful receipt, never after an unknown writer.
    await archive.value;
    if(!archive.receipt||archive.receipt.draftRevision!==revision+1||this.draft.revision!==revision+1||!this.alive||epoch!==this.epoch)throw error;
    revision=archive.receipt.draftRevision;receipt=await persist();
   }
   if(receipt.projectId!==projectId||receipt.draftRevision!==revision+1||typeof receipt.savedAt!=='string'||receipt.projectVersionId||receipt.archiveSha256)throw Error('PROJECT_SAVE_RECEIPT_INVALID');
   if(!this.alive||epoch!==this.epoch)throw Error('PROJECT_RUN_STALE');
   this.inputOwner=receipt;this.inputKey=key;this.inputBinding={token:receipt.token,inputFingerprint:receipt.inputFingerprint};
   this.draft.revision=receipt.draftRevision;this.draft.savedAt=receipt.savedAt;this.savedVersion=version;this.draft.dirty=this.editVersion!==version;
   this.lastReceipt=receipt;this.calculation=null;this.flight=null;if(this.draft.dirty)this.inputBinding=null;
  }else{if(this.archiveTask)await this.archiveTask.value;await this.draft.saveDraft();}if(!this.lastReceipt)throw Error('PROJECT_SAVE_RECEIPT_INVALID');this.failedSaveVersion=null;return this.lastReceipt;}
  catch(error){this.failedSaveVersion=savingVersion;throw error;}
  finally{this.inputSaving=false;}
 }
 private async flushInput():Promise<ProjectCouplingReceipt|null>{
  // Retire the old saved-context binding before the next input writer changes it.
  if(this.preparationBindingTask)await this.preparationBindingTask;
  this.currentContent();if(this.inputFlushing)return this.inputFlushing;
  const task=async()=>{let receipt:ProjectCouplingReceipt|null=null;while(this.draft.dirty)receipt=await this.save();return receipt;};
  const value=task();this.inputFlushing=value;
  try{return await value;}finally{if(this.inputFlushing===value)this.inputFlushing=null;}
 }
 async flush():Promise<ProjectCouplingReceipt|null>{
  this.currentContent();if(this.flushing)return this.flushing;
  const task=async()=>{let receipt:ProjectCouplingReceipt|null=null;while(this.pendingSave){
   receipt=await this.flushInput()??receipt;
   if(this.archiveTask)receipt=await this.archiveTask.value??receipt;
   else if(this.calculation)receipt=(this.fast()&&isOwnedProjectContent(this.draft.content)?await this.saveArchive():await this.save())??receipt;
  }return receipt;};
  this.flushing=task();try{return await this.flushing;}finally{this.flushing=null;}
 }
 async remove():Promise<ProjectRemovalReceipt>{
  this.currentContent();if(!this.port.remove)throw Error('PROJECT_REMOVAL_UNAVAILABLE');
  await this.flush();this.currentContent();this.removing=true;this.runEpoch++;this.flight=null;this.calculation=null;
  try{
   await this.port.cancel();
   const receipt=await this.port.remove(this.draft.projectId!,this.draft.revision!);
   if(receipt.projectId!==this.draft.projectId||!receipt.removedAt)throw Error('PROJECT_REMOVAL_RECEIPT_INVALID');
   this.removed=true;return receipt;
  }finally{this.removing=false;}
 }
 dispose():void{this.retireSavedRead();void this.port.disposeInput?.().catch(()=>{});this.alive=false;this.epoch++;this.runEpoch++;this.flight=null;this.calculation=null;void this.port.cancel().catch(()=>{});}
}
