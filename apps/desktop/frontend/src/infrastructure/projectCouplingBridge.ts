import {mergeResidentKeyMetrics} from '../application/couplingResident';
import {isOwnedProjectContent,type ProjectInputReceipt,type ProjectCouplingPort} from '../application/projectCouplingWorkflow';
import {isUuid,type FormalSimulationPort} from '../application/simulationPresets';
import {decodeDraftContent} from '../application/workingDraft';
import type {ProjectCouplingOpen,ProjectCouplingReceipt,ProjectRunBinding,ProjectRemovalReceipt} from '../application/projectCouplingContract';
import {validProjectOpeningFirstView} from '../application/projectCouplingContract';
import {createFormalSimulationPort} from './formalSimulationBridge';
import {invokeDesktopCommand} from './desktopBridge';
import {beginDesktopTiming} from '../application/desktopPerformance';
import {calculationRecords} from '../application/couplingWorkflow';
import {isWebEdition} from '../application/webEdition';
type Invoke=(command:string,args?:Record<string,unknown>)=>Promise<unknown>;
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const exact=(v:unknown,keys:string):v is Record<string,unknown>=>object(v)&&Object.keys(v).sort().join('|')===keys.split(' ').sort().join('|');
const invalid=():never=>{throw Error('PROJECT_WORKSPACE_RESPONSE_INVALID');};
function identity(projectId:string,revision?:number){if(!isUuid(projectId)||(revision!==undefined&&(!Number.isSafeInteger(revision)||revision<1)))throw Error('PROJECT_WORKSPACE_REQUEST_INVALID');}
function projectContent(value:unknown){const content=isOwnedProjectContent(value)?value as import('../application/workingDraft').DraftContentV4:decodeDraftContent(value);if(content.schemaVersion!==4||!content.couplingWorkspace)throw Error('PROJECT_WORKSPACE_REQUIRED');return content;}
let inputSequence=0;const inputClient=crypto.randomUUID();
import {ownSavedProjectDraft,isOwnedSavedProjectDraft} from '../application/projectWorkflow';
import {sameSavedProjectInput} from '../application/projectCouplingContract';

function decodeOpened(value:unknown,projectId:string,initial?:import('../application/workingDraft').ProjectWorkingDraft):ProjectCouplingOpen{
 if(!exact(value,'draft archive archiveSha256')||!exact(value.draft,'projectId revision savedAt content')||value.draft.projectId!==projectId
     ||!Number.isSafeInteger(value.draft.revision)||Number(value.draft.revision)<1||typeof value.draft.savedAt!=='string')return invalid();
   const draft=isOwnedSavedProjectDraft(initial)&&initial.projectId===projectId&&initial.revision===value.draft.revision&&initial.savedAt===value.draft.savedAt&&sameSavedProjectInput(initial.content,value.draft.content)
    ?initial:ownSavedProjectDraft(value.draft as unknown as import('../application/workingDraft').ProjectWorkingDraft);
   if(draft.content.schemaVersion!==4||!draft.content.couplingWorkspace)return invalid();
   if(value.archive===null){if(value.archiveSha256!==null)return invalid();}
   else{
    const a=value.archive;
    if(!hash(value.archiveSha256)||!exact(a,'schemaVersion projectId projectVersionId draftRevision content inputFingerprint calculation createdAt')
      ||a.schemaVersion!==1||a.projectId!==projectId||!isUuid(a.projectVersionId)||!hash(a.inputFingerprint)||typeof a.createdAt!=='string'
      ||!Number.isSafeInteger(a.draftRevision)||Number(a.draftRevision)<1||Number(a.draftRevision)>Number(value.draft.revision)
      ||!exact(a.calculation,'selection records')||!object(a.calculation.records)||!exact(a.calculation.selection,'actual baselines'))return invalid();
    const c=sameSavedProjectInput(draft.content,a.content)?draft.content:projectContent(a.content),selection=a.calculation.selection;if(!object(selection.baselines))return invalid();
    if(Object.keys(selection.baselines).sort().join('|')!==[...c.couplingWorkspace!.input.models].sort().join('|'))return invalid();
    for(const pair of [selection.actual,...Object.values(selection.baselines)]){
     if(!exact(pair,'physicalRequestId financeRequestId')||!isUuid(pair.physicalRequestId)||!isUuid(pair.financeRequestId))return invalid();
     for(const [id,operation] of [[pair.physicalRequestId,'COUPLED_FORMAL_FIRST_YEAR_V1'],[pair.financeRequestId,'MODEL_FINANCIAL_STATEMENTS_V1']] as const){
      const r=a.calculation.records[id];
      if(!exact(r,'operation request boundRequest result runtimeManifest')||r.operation!==operation||!object(r.request)||!object(r.boundRequest)||!object(r.result)||!object(r.runtimeManifest)||r.result.requestId!==id)return invalid();
     }
    }
   }
   return {...value,draft} as unknown as ProjectCouplingOpen;
}
function freezeView<T>(value:T):T{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);for(const v of Object.values(value))freezeView(v);}return value;}
function savedSummary(value:unknown,projectId:string,initial?:import('../application/workingDraft').ProjectWorkingDraft):import('../application/projectCouplingContract').ProjectCouplingSummary{
 if(!(exact(value,'draft saved')||exact(value,'draft saved openedInput')))return invalid();
 const opened=value.openedInput;if(opened!==undefined&&(!exact(opened,'token inputFingerprint sourceFingerprint')||!isUuid(opened.token)||!hash(opened.inputFingerprint)||!hash(opened.sourceFingerprint)))return invalid();const extra=opened===undefined?{}:{openedInput:opened};const draft=decodeOpened({draft:value.draft,archive:null,archiveSha256:null},projectId,initial).draft;if(draft.content.schemaVersion!==4||!draft.content.couplingWorkspace)return invalid();
 if(value.saved===null)return {draft,saved:null,...extra} as import('../application/projectCouplingContract').ProjectCouplingSummary;const s=value.saved;
 if(!exact(s,'readToken projectVersionId draftRevision inputFingerprint archiveSha256 matchesInput result')||!isUuid(s.readToken)||!isUuid(s.projectVersionId)||!Number.isSafeInteger(s.draftRevision)||Number(s.draftRevision)<1||Number(s.draftRevision)>draft.revision||!hash(s.inputFingerprint)||!hash(s.archiveSha256)||typeof s.matchesInput!=='boolean')return invalid();
 if(!s.matchesInput){if(s.result!==null)return invalid();}else{
  validateSavedResult(s.result,draft.content.countryCode,draft.content.couplingWorkspace!.input.common.projectType,draft.content.couplingWorkspace!.input.models);
 }
 return freezeView({draft,saved:s,...extra}) as unknown as import('../application/projectCouplingContract').ProjectCouplingSummary;
}
function validateSavedResult(r:unknown,countryCode:string,projectType:string,models?:readonly string[]){
 const hasAux=object(r)&&Object.hasOwn(r,'baselineMetrics');const auxKey=hasAux?' baselineMetrics':'';
  if(!(exact(r,'requestId context runIdentity ledgerId evaluationIdentity evaluation metrics'+auxKey)||exact(r,'requestId context runIdentity ledgerId evaluationIdentity evaluation metrics keyMetrics'+auxKey))||!isUuid(r.requestId)||!hash(r.ledgerId)||!hash(r.evaluationIdentity)
   ||!exact(r.context,'scope countryCode projectType sessionId')||r.context.scope!=='TOOL'||r.context.countryCode!==countryCode||r.context.projectType!==projectType||!isUuid(r.context.sessionId)
   ||!exact(r.runIdentity,'runId inputSha256')||!isUuid(r.runIdentity.runId)||!hash(r.runIdentity.inputSha256)||!exact(r.evaluation,'operatingYears discountRate')||!Number.isSafeInteger(r.evaluation.operatingYears)||Number(r.evaluation.operatingYears)<1||typeof r.evaluation.discountRate!=='string'||! /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(r.evaluation.discountRate)
   ||!exact(r.metrics,'projectIrr equityIrr projectPayback equityPayback projectNpv equityNpv projectDynamicPayback equityDynamicPayback'))return invalid();
  for(const [key,m] of Object.entries(r.metrics)){
   if(!exact(m,'value status')||!['COMPLETE','MISSING','NOT_APPLICABLE','NOT_RECOVERED_WITHIN_HORIZON','NO_IRR','MULTIPLE_OR_AMBIGUOUS_IRR'].includes(String(m.status)))return invalid();
   if(m.status==='COMPLETE'){if(typeof m.value!=='string'||! /^-?\d+(?:\.\d+)?$/.test(m.value))return invalid();}else if(m.value!==null)return invalid();
   if(['NO_IRR','MULTIPLE_OR_AMBIGUOUS_IRR'].includes(String(m.status))&&!key.endsWith('Irr'))return invalid();
  }
  if(hasAux){
   if(!object(r.baselineMetrics)||Object.keys(r.baselineMetrics).some(m=>!['PV','WIND'].includes(m)||models&&!models.includes(m)))return invalid();
   for(const metrics of Object.values(r.baselineMetrics)){
    if(!exact(metrics,'projectIrr equityIrr projectNpv projectDynamicPayback'))return invalid();
    for(const [k,m]of Object.entries(metrics)){if(!exact(m,'value status')||!['COMPLETE','MISSING','NOT_APPLICABLE','NOT_RECOVERED_WITHIN_HORIZON','NO_IRR','MULTIPLE_OR_AMBIGUOUS_IRR'].includes(String(m.status)))return invalid();
     if(m.status==='COMPLETE'){if(typeof m.value!=='string'||m.value.length>200||! /^-?\d+(?:\.\d+)?$/.test(m.value))return invalid();}else if(m.value!==null)return invalid();
     if(['NO_IRR','MULTIPLE_OR_AMBIGUOUS_IRR'].includes(String(m.status))&&!k.endsWith('Irr'))return invalid();
    }
   }
  }
  if(r.keyMetrics!==undefined){
   const k=r.keyMetrics;if(!exact(k,'kind physicalIdentity physicalGeneration adoptionSha256 financialIdentity values comparisons')||k.kind!=='COUPLED_KEY_METRICS_V1'||!exact(k.values,'totalInvestmentCny firstGenerationKwh pvConsumptionRatio dailyCycles storageChargeKwh storageDischargeKwh confidenceRatio projectIrr equityIrr projectNpv projectDynamicPayback')||!sameSavedProjectInput(k.physicalIdentity,r.runIdentity))return invalid();
   const publicIdentity={requestId:r.runIdentity.runId,inputSha256:r.runIdentity.inputSha256,generation:k.physicalGeneration,adoptionSha256:k.adoptionSha256,policy:'COUPLED_RESIDENT_FINITE_SPIKE_V4',guardPlaces:12,mode:'SP'};
   const values=k.values;const physical=Object.fromEntries(['firstGenerationKwh','pvConsumptionRatio','dailyCycles','storageChargeKwh','storageDischargeKwh','confidenceRatio'].map(key=>[key,values[key]]));
   const checked=mergeResidentKeyMetrics({publicIdentity,keyMetrics:{identity:publicIdentity,physical,comparisons:k.comparisons}} as any,r as any,k.values.totalInvestmentCny);
   if(!sameSavedProjectInput(checked,k))return invalid();
  }
}
export function createProjectCouplingPort(invoke:Invoke=invokeDesktopCommand,meter?:{readReport:(page:'FINANCE'|'ANALYSIS')=>Promise<unknown>}):ProjectCouplingPort{
 let activeInput:string|null=null,openedInputToken:string|null=null;
 let openingEpoch=0;
 async function mutate(action:'prepare'|'edit'|'adopt-opened',projectId:string,expectedRevision:number,extra:Record<string,unknown>):Promise<ProjectInputReceipt>{
  identity(projectId,expectedRevision);const sequence=++inputSequence;
  const inputOwnerId=action!=='edit'?crypto.randomUUID():activeInput;if(!inputOwnerId)throw Error('PROJECT_INPUT_SOURCE_CHANGED');activeInput=inputOwnerId;
  const value=await invoke('execute_project_coupling_input',{payload:{schemaVersion:1.1,action,clientId:inputClient,inputOwnerId,sequence,projectId,expectedRevision,...extra}});
  if(!exact(value,'inputOwnerId sequence sourceFingerprint projectId draftRevision savedAt token inputFingerprint')||value.inputOwnerId!==inputOwnerId||value.sequence!==sequence||!hash(value.sourceFingerprint)||value.projectId!==projectId||value.draftRevision!==expectedRevision+1||typeof value.savedAt!=='string'||!isUuid(value.token)||!hash(value.inputFingerprint))return invalid();
  return {...value,projectVersionId:null,archiveSha256:null} as unknown as ProjectInputReceipt;
 }
 const port:ProjectCouplingPort={
  adoptOpenedInput(projectId,revision,opened,delta){if(openedInputToken!==opened.token)throw Error('PROJECT_INPUT_SOURCE_CHANGED');openedInputToken=null;return mutate('adopt-opened',projectId,revision,{openedToken:opened.token,sourceFingerprint:opened.sourceFingerprint,delta});},
  prepareInput(projectId,revision,content){return mutate('prepare',projectId,revision,{content:projectContent(content)});},
  editInput(projectId,revision,owner,delta){if(owner.inputOwnerId!==activeInput)throw Error('PROJECT_INPUT_SOURCE_CHANGED');return mutate('edit',projectId,revision,{sourceFingerprint:owner.sourceFingerprint,delta});},
  async disposeInput(){openingEpoch++;const ids=[activeInput,openedInputToken].filter((v):v is string=>!!v);activeInput=null;openedInputToken=null;for(const inputOwnerId of new Set(ids))await invoke('execute_project_coupling_input',{payload:{schemaVersion:1.1,action:'dispose',clientId:inputClient,inputOwnerId}});},
  async open(projectId,initial){
   identity(projectId);const value=await invoke('open_project_coupling',{projectId});
   return decodeOpened(value,projectId,initial);
  },
  async readSavedReceipt(projectId){
   identity(projectId);const value=await invoke('open_project_coupling',{projectId,view:'RECEIPT'});
   if(value===null)return null;
   if(!exact(value,'projectVersionId draftRevision archiveSha256 inputFingerprint')||!isUuid(value.projectVersionId)||!hash(value.archiveSha256)||!hash(value.inputFingerprint)
     ||!Number.isSafeInteger(value.draftRevision)||Number(value.draftRevision)<1)return invalid();
   return value as {projectVersionId:string;draftRevision:number;archiveSha256:string;inputFingerprint:string};
  },
  async openSummary(projectId,initial,onHead,onInput){
   const epoch=++openingEpoch;
   identity(projectId);let value=await invoke('open_project_coupling',{projectId,view:'METRICS',transport:meter?'SHARED':'HEAD'});
   if(object(value)&&['PROJECT_OPEN_HEAD_V1','PROJECT_OPEN_DISPLAY_V2'].includes(String(value.kind))){
    if(epoch!==openingEpoch)throw Error('PROJECT_RUN_STALE');
    const head=projectOpenHead(value,projectId);onHead?.(head);await new Promise<void>(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
    if(epoch!==openingEpoch)throw Error('PROJECT_RUN_STALE');
    // This archive has no compact result, so its complete check takes a while.
    // The checked input does not depend on it and is shown first.
    if(head.inputFirst&&onInput&&!initial){
     const input=await unpackProjectSummary(await invoke('open_project_coupling',{projectId,view:'METRICS',transport:'INPUT'}));
     if(epoch!==openingEpoch)throw Error('PROJECT_RUN_STALE');
     if(!exact(input,'draft'))return invalid();
     initial=decodeOpened({draft:input.draft,archive:null,archiveSha256:null},projectId).draft;onInput(initial);
     await new Promise<void>(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
     if(epoch!==openingEpoch)throw Error('PROJECT_RUN_STALE');
    }
    value=await invoke('open_project_coupling',{projectId,view:'METRICS',transport:'SHARED'});
   }
   const summary=savedSummary(await unpackProjectSummary(value),projectId,initial);
   if(epoch!==openingEpoch){
    // A retired read can finish minting its Native handles after disposal.
    // Release those exact handles, never a newer project's current owner.
    const releases:Promise<unknown>[]=[];
    if(summary.saved)releases.push(invoke('open_project_coupling',{projectId,view:'RELEASE',readToken:summary.saved.readToken}));
    if(summary.openedInput)releases.push(invoke('execute_project_coupling_input',{payload:{schemaVersion:1.1,action:'dispose',clientId:inputClient,inputOwnerId:summary.openedInput.token}}));
    await Promise.allSettled(releases);throw Error('PROJECT_RUN_STALE');
   }
   openedInputToken=summary.openedInput?.token??null;return summary;
  },
  async readSaved(projectId,saved,initial){
   identity(projectId);if(!isUuid(saved.readToken)||!saved.matchesInput)throw Error('PROJECT_SAVED_READ_STALE');
   const opened=decodeOpened(await invoke('open_project_coupling',{projectId,view:'COMPLETE',readToken:saved.readToken}),projectId,initial);
   if(opened.archiveSha256!==saved.archiveSha256||opened.archive?.projectVersionId!==saved.projectVersionId||opened.archive.draftRevision!==saved.draftRevision)return invalid();return opened;
  },
  async readPage(projectId,saved,page,initial,scope='ALL'){
   identity(projectId);if(!saved.matchesInput||!isUuid(saved.readToken)||!['FINANCE','ANALYSIS'].includes(page))throw Error('PROJECT_SAVED_READ_STALE');
   if(!['ALL','ACTUAL',...projectContent(initial.content).couplingWorkspace!.input.models].includes(scope))throw Error('PROJECT_WORKSPACE_REQUEST_INVALID');
   if(meter&&scope==='ACTUAL'){
    const warmed=await meter.readReport(page);
    if(warmed)try{return savedPartition(warmed,projectId,saved,page,initial,scope);}catch{/* Source changed. Read through the current owned token. */}
   }
   const wire=await invoke('open_project_coupling',{projectId,view:page,readToken:saved.readToken,...(scope==='ALL'?{}:{recordScope:scope})});
   const endDecode=beginDesktopTiming('projectPartitionDecode');let decoded=false;try{
    const value=await decodeProjectContentWire(wire,'PROJECT_PARTITION_WIRE_V1'),result=savedPartition(value,projectId,saved,page,initial,scope);decoded=true;return result;
   }finally{endDecode(decoded);}
  },
  async releaseSaved(projectId,readToken){identity(projectId);if(!isUuid(readToken))throw Error('PROJECT_WORKSPACE_REQUEST_INVALID');const value=await invoke('open_project_coupling',{projectId,view:'RELEASE',readToken});if(!exact(value,'released')||value.released!==true)return invalid();},
  async begin(projectId,expectedRevision,content){
   identity(projectId,expectedRevision);const value=await invoke('begin_project_coupling_run',{projectId,expectedRevision,content:projectContent(content)});
   if(!exact(value,'token inputFingerprint')||!isUuid(value.token)||!hash(value.inputFingerprint))return invalid();return value as unknown as ProjectRunBinding;
  },
  async save(projectId,expectedRevision,content,calculationReceipt){
   identity(projectId,expectedRevision);
   if(calculationReceipt!==null&&(!exact(calculationReceipt,'token inputFingerprint selection')||!isUuid(calculationReceipt.token)||!hash(calculationReceipt.inputFingerprint)))throw Error('PROJECT_WORKSPACE_REQUEST_INVALID');
   const value=await invoke('save_project_coupling',{projectId,expectedRevision,content:projectContent(content),calculationReceipt});
   if(!exact(value,'projectId draftRevision projectVersionId archiveSha256 savedAt')||value.projectId!==projectId||value.draftRevision!==expectedRevision+1||typeof value.savedAt!=='string'
     ||(calculationReceipt===null?(value.projectVersionId!==null||value.archiveSha256!==null):(!isUuid(value.projectVersionId)||!hash(value.archiveSha256))))return invalid();
   return value as unknown as ProjectCouplingReceipt;
  },
  async cancel(){await invoke('cancel_formal_calculation',{requestId:null});},
  async remove(projectId,expectedRevision){
   identity(projectId,expectedRevision);const value=await invoke('remove_project_coupling',{projectId,expectedRevision});
   if(!exact(value,'projectId removedAt')||value.projectId!==projectId||typeof value.removedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value.removedAt)||!Number.isFinite(Date.parse(value.removedAt)))return invalid();
   return value as unknown as ProjectRemovalReceipt;
  },
 };
 if(!isWebEdition())return port;
 // A browser keeps its projects itself: every save carries the whole input, and the results come from this page.
 let captured:Promise<unknown>=Promise.resolve();
 return {open:port.open,begin:port.begin,readSavedReceipt:port.readSavedReceipt!,remove:port.remove!,
  async cancel(){await invoke('cancel_formal_calculation',{requestId:null});},
  captureRun({token},run){captured=invoke('keep_project_run_records',{token,records:calculationRecords(run)});void captured.catch(()=>{});},
  async save(...input){if(input[3])await captured;return port.save(...input);},
 };
}
export function createProjectFormalPort(token:()=>string|null,invoke:Invoke=invokeDesktopCommand):FormalSimulationPort{
 return createFormalSimulationPort(async(command,args)=>{
  const request=args?.request as Record<string,unknown>|undefined;
  if(command==='calculate_formal_simulation'&&['COUPLED_FORMAL_FIRST_YEAR_V1','MODEL_FINANCIAL_STATEMENTS_V1'].includes(String(request?.operation))){
   const value=token();if(!isUuid(value))throw Error('PROJECT_RUN_REQUIRED');return invoke(command,{...args,projectRunToken:value});
  }
  return invoke(command,args);
 });
}

/** Bounded lossless physical transport; the original business decoders still
 * qualify the restored value. There is no public trusted-input flag. */
export async function decodeProjectContentWire(frame:unknown,kind='PROJECT_CONTENT_WIRE_V1'):Promise<unknown>{
 const limit=256*1024*1024;
 if(!exact(frame,'kind sha256 body')||frame.kind!==kind||!hash(frame.sha256)||typeof frame.body!=='string')return invalid();
 const body=new TextEncoder().encode(frame.body);if(body.length>limit)return invalid();
 const digest=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>))).map(v=>v.toString(16).padStart(2,'0')).join('');
 if(await digest(body)!==frame.sha256)return invalid();
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let packed:any,manifest:any;try{packed=JSON.parse(frame.body);}catch{return invalid();}
 if(object(packed)&&packed.format==='PROJECT_PARTITION_DEFLATE_V1'){
  if(kind!=='PROJECT_PARTITION_WIRE_V1'||!exact(packed,'format logicalBytes logicalSha256 data')||!Number.isSafeInteger(packed.logicalBytes)||Number(packed.logicalBytes)<1||Number(packed.logicalBytes)>limit||!hash(packed.logicalSha256)||typeof packed.data!=='string'||packed.data.length>limit*2)return invalid();
  const bytes=await inflate(packed.data,Number(packed.logicalBytes));if(await digest(bytes)!==packed.logicalSha256)return invalid();
  let value:unknown;try{value=JSON.parse(decoder.decode(bytes));}catch{return invalid();}
  function check(v:unknown,depth=0):void{
   if(depth>64)return invalid();
   if(v===null||typeof v==='string'||typeof v==='boolean')return;
   if(typeof v==='number'){if(!Number.isFinite(v))return invalid();return;}
   if(Array.isArray(v)){
    for(const item of v)check(item,depth+1);
   }else{
    if(!object(v))return invalid();
    for(const key of Object.keys(v)){
     if(key==='__proto__'||key==='constructor'||key==='prototype')return invalid();
     check(v[key],depth+1);
    }
   }
   // readPage returns an immutable partition. Freeze it during the same scan
   // so savedPartition does not traverse large hourly results a second time.
   Object.freeze(v);
  }
  check(value);return value;
 }
 try{if(!exact(packed,'manifest blocks')||typeof packed.manifest!=='string'||!object(packed.blocks))return invalid();manifest=JSON.parse(packed.manifest);}catch{return invalid();}
 if(!(exact(manifest,'storageFormat logicalSha256 logicalBytes root blockIds')||exact(manifest,'storageFormat logicalSha256 logicalBytes root blockIds displayProjection'))||manifest.storageFormat!=='YHC_PROJECT_SHARED_V1'||!hash(manifest.logicalSha256)||!Number.isSafeInteger(manifest.logicalBytes)||Number(manifest.logicalBytes)<1||Number(manifest.logicalBytes)>limit||!Array.isArray(manifest.blockIds)||manifest.blockIds.length>16384||manifest.blockIds.some((id:unknown,i:number)=>!hash(id)||i>0&&(manifest.blockIds as string[])[i-1]!>=String(id))||Object.keys(packed.blocks).sort().join('|')!==manifest.blockIds.join('|'))return invalid();
 const cache=new Map<string,unknown>(),active=new Set<string>(),used=new Set<string>();let budget=limit*3,nodes=5_000_000;
 async function inflate(data:string,length:number):Promise<Uint8Array>{
  let bytes:Uint8Array;
  try{
   const binary=atob(data);
   bytes=new Uint8Array(binary.length);
   for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  }catch{return invalid();}
  const stream=new ReadableStream<BufferSource>({start(controller){controller.enqueue(bytes as Uint8Array<ArrayBuffer>);controller.close();}}).pipeThrough(new DecompressionStream('deflate-raw'));
  const reader=stream.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>length){await reader.cancel();return invalid();}chunks.push(r.value);}}catch{return invalid();}
  if(size!==length)return invalid();const out=new Uint8Array(size);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}return out;
 }
 async function read(node:any,depth=0):Promise<any>{
  if(depth>64||--nodes<0||!object(node)||Object.keys(node).length!==1)return invalid();
  if(Object.hasOwn(node,'v')){const v=node.v;if(v!==null&&typeof v!=='string'&&typeof v!=='boolean'&&!(typeof v==='number'&&Number.isFinite(v)))return invalid();return v;}
  if(Object.hasOwn(node,'a')){if(!Array.isArray(node.a))return invalid();const result=[];for(const v of node.a)result.push(await read(v,depth+1));return result;}
  if(Object.hasOwn(node,'o')){if(!object(node.o))return invalid();const result=Object.create(null);for(const [key,v]of Object.entries(node.o)){if(['__proto__','constructor','prototype'].includes(key))return invalid();result[key]=await read(v,depth+1);}return result;}
  if(!Object.hasOwn(node,'r')||!hash(node.r)||!Object.hasOwn(packed.blocks,node.r))return invalid();const id=node.r;if(active.has(id))return invalid();used.add(id);if(cache.has(id))return cache.get(id);active.add(id);
  const b=packed.blocks[id];if(!exact(b,'encoding decodedBytes data')||!['tree-v1','json-array-v1','columns-v1'].includes(String(b.encoding))||!Number.isSafeInteger(b.decodedBytes)||Number(b.decodedBytes)<0||Number(b.decodedBytes)>budget||typeof b.data!=='string'||b.data.length>limit*2)return invalid();budget-=Number(b.decodedBytes);
  const bytes=await inflate(b.data,Number(b.decodedBytes)),prefix=new TextEncoder().encode(String(b.encoding)+'\0'),input=new Uint8Array(prefix.length+bytes.length);input.set(prefix);input.set(bytes,prefix.length);if(await digest(input)!==id)return invalid();
  let value:any;try{value=JSON.parse(decoder.decode(bytes));}catch{return invalid();}
  if(b.encoding==='tree-v1')value=await read(value,depth+1);
  else if(b.encoding==='json-array-v1'){if(!Array.isArray(value)||value.some(v=>v!==null&&typeof v==='object'))return invalid();}
  else{if(!Array.isArray(value)||value.length!==2||!Array.isArray(value[0])||!Array.isArray(value[1]))return invalid();const [keys,rows]=value;if(!keys.length||keys.length>1024||keys.some((k:any,i:number)=>typeof k!=='string'||['__proto__','constructor','prototype'].includes(k)||i>0&&keys[i-1]>=k)||rows.some((r:any)=>!Array.isArray(r)||r.length!==keys.length||r.some((v:any)=>v!==null&&typeof v==='object')))return invalid();value=rows.map((row:any[])=>Object.fromEntries(keys.map((k:string,i:number)=>[k,row[i]])));}
  cache.set(id,value);active.delete(id);return value;
 }
 const value=await read(manifest.root);if(used.size!==manifest.blockIds.length)return invalid();return value;
}
function projectOpenHead(value:unknown,projectId:string):import('../application/projectCouplingContract').ProjectOpenHead{
 const v2=object(value)&&value.kind==='PROJECT_OPEN_DISPLAY_V2';
 const inputFirst=v2&&Object.hasOwn(value as object,'inputFirst');
 if(inputFirst&&((value as Record<string,unknown>).inputFirst!==true||(value as Record<string,unknown>).saved!==null))return invalid();
 if(!exact(value,v2?'kind projectId revision savedAt head inputFingerprint saved'+(inputFirst?' inputFirst':''):'kind projectId revision savedAt head')||!['PROJECT_OPEN_HEAD_V1','PROJECT_OPEN_DISPLAY_V2'].includes(String(value.kind))||value.projectId!==projectId||!Number.isSafeInteger(value.revision)||Number(value.revision)<1||typeof value.savedAt!=='string'||!object(value.head)||typeof value.head.projectName!=='string'||typeof value.head.countryCode!=='string'||!/^[A-Z]{2}$/.test(value.head.countryCode)||value.head.workspaceKind!=='COUPLED'||!['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'].includes(String(value.head.projectType)))return invalid();
 if(v2){
  if(!hash(value.inputFingerprint))return invalid();const s=value.saved;
  if(s!==null){
   if(!exact(s,'projectVersionId draftRevision inputFingerprint archiveSha256 matchesInput result')||!isUuid(s.projectVersionId)||!Number.isSafeInteger(s.draftRevision)||Number(s.draftRevision)<1||Number(s.draftRevision)>Number(value.revision)||!hash(s.inputFingerprint)||!hash(s.archiveSha256)||typeof s.matchesInput!=='boolean'||s.matchesInput!==(s.inputFingerprint===value.inputFingerprint))return invalid();
   if(s.matchesInput)validateSavedResult(s.result,value.head.countryCode,String(value.head.projectType),object(value.head.summary)&&Array.isArray(value.head.summary.models)?value.head.summary.models:undefined);else if(s.result!==null)return invalid();
  }
 }
 if(Object.hasOwn(value.head,'firstView')&&!validProjectOpeningFirstView(value.head.firstView,value.head.projectName,value.head.countryCode,value.head.projectType,object(value.head.summary)?value.head.summary.models:undefined)){
  const {firstView,...head}=value.head;return freezeView({...value,head}) as unknown as import('../application/projectCouplingContract').ProjectOpenHead;
 }
 return freezeView(value) as unknown as import('../application/projectCouplingContract').ProjectOpenHead;
}
async function unpackProjectSummary(value:unknown):Promise<unknown>{
 if(!object(value)||!object(value.draft)||!Object.hasOwn(value.draft,'contentWire'))return value;
 if(!exact(value.draft,'projectId revision savedAt contentWire'))return invalid();
 const {contentWire,...draft}=value.draft;return {...value,draft:{...draft,content:await decodeProjectContentWire(contentWire)}};
}

function savedPartition(value:unknown,projectId:string,saved:import('../application/projectCouplingContract').SavedProjectMetrics,page:'FINANCE'|'ANALYSIS',initial:import('../application/workingDraft').ProjectWorkingDraft,scope:import('../application/projectCouplingContract').SavedRecordScope='ALL'):import('../application/projectCouplingContract').ProjectSavedPartition{
 if(!exact(value,'kind projectId draftRevision projectVersionId archiveSha256 page selection records physicalIdentities')||value.kind!=='PROJECT_SAVED_PARTITION_V1'||value.projectId!==projectId||initial.projectId!==projectId||value.draftRevision!==initial.revision||value.projectVersionId!==saved.projectVersionId||value.archiveSha256!==saved.archiveSha256||value.page!==page||!exact(value.selection,'actual baselines')||!object(value.selection.baselines)||!object(value.records)||!object(value.physicalIdentities))return invalid();
 const content=projectContent(initial.content),models=content.couplingWorkspace!.input.models;
 const requested=scope==='ALL'?[...models]:scope==='ACTUAL'?[]:[scope];
 if(Object.keys(value.selection.baselines).sort().join('|')!==requested.sort().join('|'))return invalid();
 const physical=new Set<string>(),records=new Set<string>();
 for(const pair of [value.selection.actual,...Object.values(value.selection.baselines)]){
  if(!exact(pair,'physicalRequestId financeRequestId')||!isUuid(pair.physicalRequestId)||!isUuid(pair.financeRequestId))return invalid();physical.add(pair.physicalRequestId);
  const id=page==='FINANCE'?pair.financeRequestId:pair.physicalRequestId;records.add(id);const r=value.records[id],p=value.physicalIdentities[pair.physicalRequestId];
  if(!exact(p,'runId inputSha256 context')||!isUuid(p.runId)||!hash(p.inputSha256)||!exact(p.context,'scope countryCode projectType sessionId')||p.context.scope!=='TOOL'||p.context.countryCode!==content.countryCode||p.context.projectType!==content.couplingWorkspace!.input.common.projectType||!isUuid(p.context.sessionId))return invalid();
  if(!exact(r,'operation request boundRequest result runtimeManifest')||r.operation!==(page==='FINANCE'?'MODEL_FINANCIAL_STATEMENTS_V1':'COUPLED_FORMAL_FIRST_YEAR_V1')||!object(r.request)||!object(r.boundRequest)||!object(r.result)||!object(r.runtimeManifest)||r.result.requestId!==id)return invalid();
  if(page==='FINANCE'&&(!sameSavedProjectInput(r.result.runIdentity,{runId:p.runId,inputSha256:p.inputSha256})||!sameSavedProjectInput(r.result.context,p.context)))return invalid();
  if(page==='ANALYSIS'&&(r.result.runId!==p.runId||r.result.inputSha256!==p.inputSha256||!sameSavedProjectInput(r.result.context,p.context)))return invalid();
 }
 if(Object.keys(value.records).sort().join('|')!==[...records].sort().join('|')||Object.keys(value.physicalIdentities).sort().join('|')!==[...physical].sort().join('|'))return invalid();
 const actual=value.selection.actual as Record<string,string>;const p=value.physicalIdentities[actual.physicalRequestId!] as Record<string,unknown>,identity=saved.result?.runIdentity;
 if(!identity||p.runId!==identity.runId||p.inputSha256!==identity.inputSha256)return invalid();
 return freezeView(value) as unknown as import('../application/projectCouplingContract').ProjectSavedPartition;
}
