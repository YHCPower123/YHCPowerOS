import {FinancialWorkflow,financialRequest,rememberFinancialSession,qualifyFinancialResult as boundFinance} from './financialWorkflow';
import {confidenceKeyMetrics,couplingRunPrices,type CouplingRunPrices} from './couplingProjection';
import {compiledPolicy,genericResident,residentModelCapacities,createResidentKeyReader,residentAnnualParameters,residentEligible,residentPrewarmEligible,residentAssetKey,validateCompiledPolicy,readResidentMetrics,readResidentAnnualCycles,mergeResidentKeyMetrics,readResidentSupplementaryMetrics,createResidentAssembler,type CouplingResidentPort,type CouplingMetricProgress,type ResidentAssemblyRequest} from './couplingResident';
import {copyFormal,type FormalSimulationPort} from './simulationPresets';
import {schedulePresentationTurn} from './presentationTurn';
import {sha256Data} from './projectWorkflow';
import {parseCoupledResult,parseSavedCoupledResult} from './couplingAdapters';
import {buildCoupledFinancialRequest,preflightCoupledFinance,type CouplingEconomicAdoption,type CouplingFinancialOptions} from './couplingEconomics';
import type {CoupledRequest,CoupledResult,ModelCode,FinancialRequest,FinancialResult} from './couplingTypes';
import type {ProjectCouplingArchive,ProjectCalculationPair} from './projectCouplingContract';
import type {ProjectProgress} from './projectProgress';
/** Independent requests never carry acquisition prices for removed sources. */
export function isolateBaselineValuation(input:CoupledRequest,code:ModelCode):void{
 if(code!=='CHARGING'&&input.statisticalBasis&&Object.hasOwn(input.statisticalBasis,'billingClassification')){input.statisticalBasis={...input.statisticalBasis};delete input.statisticalBasis.billingClassification;}
 const prices=input.valuation?.renewableStoragePricesCnyPerKwh;if(!prices)return;
 const selected=Object.fromEntries(Object.entries(prices).filter(([key])=>key===code));
 input.valuation={...input.valuation!};delete input.valuation.renewableStoragePricesCnyPerKwh;
 if(Object.keys(selected).length)input.valuation.renewableStoragePricesCnyPerKwh=selected;
}
export interface CouplingRun {
 actual:CoupledResult;finance:FinancialResult;prices?:CouplingRunPrices|null;confidence?:import('./couplingTypes').CoupledConfidenceProjection;
 baselines:Partial<Record<ModelCode,{physical:CoupledResult;finance:FinancialResult}>>;
 timings:{physicalMs:number;baselinePhysicalMs:number;financeMs:number;totalMs:number};
}
export interface CouplingProgress{
 actual:CoupledResult;finance?:FinancialResult;prices?:CouplingRunPrices|null;confidence?:CouplingRun['confidence'];
 baselines:Partial<Record<ModelCode,{physical:CoupledResult;finance?:FinancialResult}>>;
 stage:CouplingFailureStage;model:ModelCode|null;
}
type ReportRunPhase=(progress:ProjectProgress)=>void;
const physicalRequests=new WeakMap<CoupledResult,CoupledRequest>();
/** What a finished run was calculated from, in the form of a saved calculation, for a host that keeps results itself. */
export function calculationRecords(run:CouplingRun):ProjectCouplingArchive['calculation']['records']{
 const records:ProjectCouplingArchive['calculation']['records']={};
 for(const {physical,finance} of [{physical:run.actual,finance:run.finance},...Object.values(run.baselines)]){
  const request=physicalRequests.get(physical),financial=financialRequest(finance);
  if(!request||!financial)throw Error('PROJECT_RUN_STALE');
  for(const [id,operation,payload,result] of [[physical.requestId,'COUPLED_FORMAL_FIRST_YEAR_V1',request,physical],[finance.requestId,'MODEL_FINANCIAL_STATEMENTS_V1',financial,finance]] as const)
   records[id]={operation,request:{payload},boundRequest:{payload},result,runtimeManifest:{}} as unknown as typeof records[string];
 }
 return records;
}
export type CouplingRunOptions=Omit<CouplingFinancialOptions,'requestId'>&{includeBaselines?:boolean};
type SavedCouplingRun=Pick<CouplingRun,'actual'|'finance'|'baselines'|'confidence'|'prices'>;
function withIndependentConfidence(combined:CouplingRun['confidence'],code:ModelCode,independent:CouplingRun['confidence']):CouplingRun['confidence']{
 if(!combined||!independent||code!=='PV'||combined.pvIndependentConfidenceRatio.status!=='NOT_APPLICABLE')return combined;
 return {...combined,pvIndependentConfidenceRatio:independent.confidenceRatio};
}
const ownedSavedRuns=new WeakSet<object>();
function freezeSavedTree<T>(value:T):T{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);for(const child of Object.values(value))freezeSavedTree(child);}return value;}
function ownSavedRun(value:SavedCouplingRun):SavedCouplingRun{freezeSavedTree(value);ownedSavedRuns.add(value);return value;}
export function isOwnedSavedCouplingRun(value:unknown):value is SavedCouplingRun{return !!value&&typeof value==='object'&&ownedSavedRuns.has(value);}
function readSavedPair(calculation:ProjectCouplingArchive['calculation'],pair:ProjectCalculationPair,owned=false){
 const p=calculation.records[pair.physicalRequestId],f=calculation.records[pair.financeRequestId];
 if(p?.operation!=='COUPLED_FORMAL_FIRST_YEAR_V1'||f?.operation!=='MODEL_FINANCIAL_STATEMENTS_V1')throw Error('PROJECT_ARCHIVE_INVALID');
 const request=p.request.payload as unknown as CoupledRequest,financial=f.request.payload as unknown as FinancialRequest;
 if(request?.requestId!==pair.physicalRequestId||financial?.requestId!==pair.financeRequestId)throw Error('PROJECT_ARCHIVE_INVALID');
 const physical=(owned?parseSavedCoupledResult:parseCoupledResult)(p.result,request),finance=boundFinance(f.result,financial,owned);
 if(financial.runIdentity.runId!==physical.runId||financial.runIdentity.inputSha256!==physical.inputSha256)throw Error('PROJECT_ARCHIVE_INVALID');
 return {physical,finance,prices:couplingRunPrices(physical,(p.boundRequest?.payload??request) as unknown as CoupledRequest),confidence:{physicalIdentity:{runId:physical.runId,inputSha256:physical.inputSha256},...confidenceKeyMetrics(physical,(p.boundRequest?.payload??request) as unknown as CoupledRequest)},models:request.models.map(m=>m.modelCode)};
}
function checkSavedModels(calculation:ProjectCouplingArchive['calculation'],models:readonly ModelCode[]){
 if(Object.keys(calculation.selection.baselines).sort().join('|')!==[...models].sort().join('|'))throw Error('PROJECT_ARCHIVE_INVALID');
}
/** Compatibility entry: strict complete reconstruction, no current calculation. */
export function restoreCouplingRun(calculation:ProjectCouplingArchive['calculation']):SavedCouplingRun{
 const actual=readSavedPair(calculation,calculation.selection.actual),baselines:CouplingRun['baselines']={};checkSavedModels(calculation,actual.models);
 let confidence:CouplingRun['confidence']=actual.confidence;
 for(const [code,pair]of Object.entries(calculation.selection.baselines)){
  const b=readSavedPair(calculation,pair!);if(b.models.length!==1||b.models[0]!==code)throw Error('PROJECT_ARCHIVE_INVALID');baselines[code as ModelCode]={physical:b.physical,finance:b.finance};
  if(code==='PV'&&!actual.models.includes('WIND'))confidence=withIndependentConfidence(confidence,'PV',b.confidence);
 }
 return {actual:actual.physical,finance:actual.finance,baselines,...(confidence?{confidence}:{}),prices:actual.prices};
}
/** Only archived read order changes. No reuse cache, Run or fake timing is made. */
export function createSavedCouplingReader(calculation:ProjectCouplingArchive['calculation']){
 let source:ProjectCouplingArchive['calculation']|null=freezeSavedTree(calculation),actual:SavedCouplingRun|null=null,complete:SavedCouplingRun|null=null;
 const current=()=>{if(!source)throw Error('PROJECT_ARCHIVE_READER_DISPOSED');return source;};
 const readActual=()=>{
  const c=current();if(actual)return actual;
  const a=readSavedPair(c,c.selection.actual,true);checkSavedModels(c,a.models);actual=ownSavedRun({actual:a.physical,finance:a.finance,baselines:{},confidence:a.confidence,prices:a.prices??null});return actual;
 };
 return Object.freeze({actual:readActual,complete:()=>{
  const c=current();if(complete)return complete;const a=readActual(),baselines:CouplingRun['baselines']={};
  let confidence=a.confidence;
  for(const [code,pair]of Object.entries(c.selection.baselines)){
   const b=readSavedPair(c,pair!,true);if(b.models.length!==1||b.models[0]!==code)throw Error('PROJECT_ARCHIVE_INVALID');baselines[code as ModelCode]={physical:b.physical,finance:b.finance};
   if(code==='PV'&&!a.actual.models.some(model=>model.modelCode==='WIND'))confidence=withIndependentConfidence(confidence,'PV',b.confidence);
  }
  complete=ownSavedRun({actual:a.actual,finance:a.finance,baselines,...(confidence?{confidence}:{}),prices:a.prices??null});return complete;
 },dispose(){source=null;actual=null;complete=null;}});
}
const order:ModelCode[]=['WIND','PV','DIESEL','STORAGE','CHARGING'];
export type CouplingFailureStage='PREPARATION'|'PHYSICAL'|'FINANCE'|'BASELINE_PHYSICAL'|'BASELINE_FINANCE';
export interface CouplingFailure{stage:CouplingFailureStage;model:ModelCode|null}
/** Fixed Native transport is the strict financial-schema consumer. This second
 * boundary binds a returned evaluation to the active workspace ledger/run; a
 * usable-looking table from another request must never replace current output. */
/** Durations only, kept outside every formal result and project record. */
async function timedResident<T>(name:string,work:()=>Promise<T>,detail?:Record<string,unknown>):Promise<T>{
 const start=performance.now();try{return await work();}finally{try{performance.measure('coupling.run.'+name,{start,end:performance.now(),detail});}catch{}}
}
/** Request-local reuse only. No storage/database/project writer is accepted. */
async function physicalKey(request:CoupledRequest,read=sha256Data){
 const {requestId:_requestId,...p}=request,{discountRate:_discountRate,...overrides}=request.overrides;
 const models=[...request.models].sort((a,b)=>order.indexOf(a.modelCode)-order.indexOf(b.modelCode)).map(m=>{
  const {requestId:_modelRequestId,...input}=m.input as unknown as Record<string,unknown>;
  return {...m,input};
 });
 return read({...p,overrides,models} as unknown as Record<string,unknown>);
}
export class CouplingWorkflow{
 value:CouplingRun|null=null;busy=false;
 failure:CouplingFailure|null=null;
 private readonly financialWorkflow=new FinancialWorkflow();
 private stage:CouplingFailure={stage:'PREPARATION',model:null};
 private alive=true;private physicalEpoch=0;private financeEpoch=0;private key='';
 private actual:CoupledResult|null=null;
 private baselines:Partial<Record<ModelCode,CoupledResult>>={};
 private pending:{key:string;value:Promise<CoupledResult|null>}|null=null;
 private pricesByResult=new WeakMap<CoupledResult,CouplingRunPrices|null>();
 private confidenceByResult=new WeakMap<CoupledResult,NonNullable<CouplingRun['confidence']>>();
 private active=new Map<string,'PHYSICAL'|'BASELINE'|'FINANCE'>();
 private readonly readKey=createResidentKeyReader();
 private detailPriority=false;private detailGate:{cancel:()=>void;release:(ready:boolean)=>void}|null=null;
 private residentSession:string|null=null;private residentAsset='';private residentPrepareId:string|null=null;private residentSequence=1;
 private residentPreparation:Promise<string>|null=null;private residentPending:{key:string;value:Promise<{envelope:any;request:CoupledRequest;generation:number}|null>}|null=null;
 private residentPhysical:{envelope:any;request:CoupledRequest;generation:number}|null=null;
 private residentWarmEpoch=0;private residentWarming=false;private residentRetiring:Promise<void>|null=null;
 private residentBaselines:Partial<Record<ModelCode,{envelope:any;request:CoupledRequest;generation:number;parentGeneration:number}>>={};
 private residentBaselinePending:Partial<Record<ModelCode,Promise<{envelope:any;request:CoupledRequest;generation:number;parentGeneration:number}|null>>>={};
 private residentFullPending=new Map<string,Promise<CoupledResult|null>>();
 private residentWork=new Set<{sessionId:string;action:string;role:'PHYSICAL'|'FINANCE';cancelled:boolean}>();
 private assembler:ReturnType<typeof createResidentAssembler>|null=null;
 constructor(private readonly port:FormalSimulationPort,private readonly resident:CouplingResidentPort|null=null,private readonly assemblerFactory:()=>ReturnType<typeof createResidentAssembler>=createResidentAssembler){}
 private residentSupports(request:CoupledRequest){return !!this.resident&&residentEligible(request)&&(this.resident.supports?.(request)??true);}
 private async residentCall<T=unknown>(action:'delta'|'baseline'|'finance'|'readFull',payload:any):Promise<T>{
  const work={sessionId:payload.sessionId as string,action,role:(action==='delta'||action==='baseline'||action==='readFull'&&payload.role==='physical'?'PHYSICAL':'FINANCE') as 'PHYSICAL'|'FINANCE',cancelled:false};
  this.residentWork.add(work);
  try{return await timedResident('resident.'+action,()=>this.resident!.call<T>(action,payload),{generation:payload.generation,requestId:payload.requestId??payload.request?.requestId??null,role:work.role});}finally{this.residentWork.delete(work);}
 }
 /** Single owned export/qualification per physical generation, shared by
  * overlapping financial consumers. New physical generations never reuse it. */
 private readPhysicalOnce(sessionId:string,p:number,record:{generation:number;request:CoupledRequest},resultScope?:string,parentGeneration?:number):Promise<CoupledResult|null>{
  const key=JSON.stringify([sessionId,record.generation,resultScope??'COMBINED',parentGeneration??null]),old=this.residentFullPending.get(key);if(old)return old;
  const pending=this.residentCall('readFull',{sessionId,generation:record.generation,role:'physical',...(resultScope?{resultScope,parentGeneration}:{})}).then(raw=>this.current(p)?this.qualifyPhysical(raw,record.request):null);
  this.residentFullPending.set(key,pending);void pending.finally(()=>{if(this.residentFullPending.get(key)===pending)this.residentFullPending.delete(key);}).catch(()=>{});return pending;
 }
 private residentCancel(scope:'ALL'|'PHYSICAL'|'FINANCE'){
  const work=[...this.residentWork].filter(w=>w.sessionId===this.residentSession&&!w.cancelled&&(scope==='ALL'||w.role===scope));
  if(this.residentSession&&work.length){for(const w of work)w.cancelled=true;void this.resident!.call('cancel',{sessionId:this.residentSession,generation:++this.residentSequence,scope}).catch(()=>{});}
 }
 /** Stop stale work at the edit event, before debounce or project persistence.
  * A preparation already started for this same edit may be kept: run() joins it
  * only when its complete source identity matches, and disposes it otherwise. */
 cancelForEdit(kind:'PHYSICAL'|'FINANCE',keepPreparation=false){
  if(!keepPreparation)this.cancelWarmPreparation();
  this.cancelEvaluation();
  if(kind==='PHYSICAL'){
   this.residentCancel('PHYSICAL');this.cancel('PHYSICAL');this.physicalEpoch++;this.residentFullPending.clear();this.key='';this.actual=null;this.baselines={};this.pending=null;this.residentPending=null;this.residentPhysical=null;this.residentBaselines={};this.residentBaselinePending={};
  }
 }
 cancelPendingPhysical(){
  if(![...this.residentWork].some(w=>w.sessionId===this.residentSession&&w.role==='PHYSICAL'&&!w.cancelled))return;
  this.cancelForEdit('PHYSICAL');
 }
 prioritizeDetails(immediate:boolean){this.detailPriority=immediate;if(immediate)this.releaseDetails(true);}
 private releaseDetails(ready:boolean){const gate=this.detailGate;if(gate){this.detailGate=null;gate.cancel();gate.release(ready);}}
 private waitForDetails(p:number,f:number):Promise<boolean>{
  this.releaseDetails(false);if(!this.current(p,f))return Promise.resolve(false);if(this.detailPriority)return Promise.resolve(true);
  return new Promise(resolve=>{
   const finish=()=>{this.detailGate=null;resolve(this.current(p,f));};
   // Prefer a painted metrics frame; a suspended compositor cannot hold full
   // result reads indefinitely. The current-generation guard remains decisive.
   this.detailGate={release:resolve,cancel:schedulePresentationTurn(finish,2)};
  });
 }
 private cancelWarmPreparation(){
  this.residentWarmEpoch++;
  if(this.residentWarming&&!this.residentSession&&this.residentPreparation){
   const old=this.residentPreparation,previous=this.residentRetiring;
   const retired=Promise.all([previous,old.catch(()=>{})]).then(()=>{});this.residentRetiring=retired;
   this.residentDispose();void retired.finally(()=>{if(this.residentRetiring===retired)this.residentRetiring=null;});
  }
  this.residentWarming=false;
 }
 /** Prepare only the existing fixed environment. Never run, publish or persist. */
 async warm(request:CoupledRequest):Promise<boolean>{
  if(!this.alive||!this.resident||this.busy||this.residentWarming||this.residentPending||this.residentWork.size||!residentPrewarmEligible(request)||!this.residentSupports(request))return false;
  const ticket=++this.residentWarmEpoch;
  try{
   const input:CoupledRequest={...request,numericPolicy:{...compiledPolicy}},asset=await residentAssetKey(input,this.readKey);
   if(!this.alive||this.busy||ticket!==this.residentWarmEpoch)return false;
   this.residentWarming=true;
   await this.preparedResident(input,asset,()=>this.alive&&!this.busy&&ticket===this.residentWarmEpoch);
   return this.alive&&ticket===this.residentWarmEpoch;
  }catch{return false;}
  finally{if(ticket===this.residentWarmEpoch)this.residentWarming=false;}
 }
 private residentDispose(){
  const id=this.residentSession,prepare=this.residentPrepareId;this.residentSession=null;this.residentPreparation=null;this.residentPrepareId=null;this.residentAsset='';this.residentPending=null;this.residentPhysical=null;this.residentBaselines={};this.residentBaselinePending={};
  this.residentFullPending.clear();this.assembler?.close();this.assembler=null;
  if(id)void this.resident!.call('dispose',{sessionId:id}).catch(()=>{});else if(prepare)void this.port.cancel(prepare).catch(()=>{});
 }
 private async preparedResident(request:CoupledRequest,asset:string,current=()=>this.alive):Promise<string>{
  if(this.residentRetiring)await this.residentRetiring;
  if(!current())throw Error('FORMAL_CANCELLED');
  if(asset!==this.residentAsset){this.residentDispose();this.residentAsset=asset;}
  if(this.residentSession)return this.residentSession;
  if(!this.residentPreparation){
   // Start the calculation-local worker while Native validates/prepares the
   // same source. It receives no facts and performs no calculation until the
   // current physical result is qualified; disposal still owns its lifetime.
   this.assembler??=this.assemblerFactory();
   // Own the whole preparation before its first await. Same-source edits share
   // hashing, input copying and the fixed Native prepare, not just the last call.
   let task!:Promise<string>;task=(async()=>{
    const input=copyFormal(request),prepareId=input.requestId,adoptionSha256=await sha256Data({profile:input.profile,models:input.models.map(m=>({modelCode:m.modelCode,sources:(m.input as any).sources??null}))});
    if(!this.alive||this.residentAsset!==asset||this.residentPreparation!==task)throw Error('FORMAL_CANCELLED');
    this.residentPrepareId=prepareId;
    const value=await timedResident('resident.prepare',()=>this.resident!.call<{sessionId:string}>('prepare',{request:input,adoptionSha256}),{requestId:input.requestId});
    if(!this.alive||this.residentAsset!==asset||this.residentPreparation!==task){void this.resident!.call('dispose',{sessionId:value.sessionId}).catch(()=>{});throw Error('FORMAL_CANCELLED');}
    this.residentSession=value.sessionId;this.residentSequence=Math.max(this.residentSequence,1);return value.sessionId;
   })().finally(()=>{if(this.residentPreparation===task){this.residentPreparation=null;this.residentPrepareId=null;}});
   this.residentPreparation=task;
  }
  return this.residentPreparation;
 }

 async run(request:CoupledRequest,adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>,options:CouplingRunOptions,onProgress?:(value:CouplingProgress)=>void,onMetrics?:(value:CouplingMetricProgress)=>void,onPhase?:ReportRunPhase):Promise<CouplingRun|null>{
  if(this.residentSupports(request))return this.runResident(request,adoptions,options,onProgress,onMetrics,onPhase);
  if(this.residentSession||this.residentPreparation){this.residentDispose();this.key='';this.actual=null;this.baselines={};this.pending=null;}
  return this.runLegacy(request,adoptions,options,onProgress,onPhase);
 }
 private async runResident(source:CoupledRequest,adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>,options:CouplingRunOptions,onProgress?: (v:CouplingProgress)=>void,onMetrics?: (v:CouplingMetricProgress)=>void,onPhase?:ReportRunPhase):Promise<CouplingRun|null>{
  if(!this.alive)return null;
  // A matching background preparation belongs to this run from here on.
  this.residentWarmEpoch++;this.residentWarming=false;
  const started=performance.now(),f=++this.financeEpoch;this.releaseDetails(false);this.cancel();this.residentCancel('FINANCE');this.assembler?.cancel();this.value=null;this.busy=true;this.failure=null;this.stage={stage:'PREPARATION',model:null};
  let physicalMs=0,financeMs=0,baselinePhysicalMs=0;
  try{
   const request:CoupledRequest={...source,contractVersion:(['1.2.0','1.3.0','1.4.0','1.5.0'].includes(source.contractVersion)?source.contractVersion:'1.1.0'),numericPolicy:{...compiledPolicy}},key=await timedResident('physical-key',()=>physicalKey(request,this.readKey),{requestId:request.requestId});
   if(!this.alive||f!==this.financeEpoch)return null;
   if(key!==this.key){this.residentCancel('PHYSICAL');this.physicalEpoch++;this.cancel();this.key=key;this.actual=null;this.baselines={};this.pending=null;this.residentPending=null;this.residentPhysical=null;this.residentBaselines={};this.residentBaselinePending={};}
   try{preflightCoupledFinance(request.models.map(m=>m.modelCode),adoptions,options,request.context.projectType);}catch(error){this.cancelPendingPhysical();throw error;}
   const p=this.physicalEpoch,t=performance.now();this.stage={stage:'PHYSICAL',model:null};
   if(!this.residentPhysical){
    onPhase?.({phase:'SIMULATE'});
    if(!this.residentPending){
     const task=(async()=>{const asset=await timedResident('asset-key',()=>residentAssetKey(request,this.readKey),{requestId:request.requestId}),joined=asset===this.residentAsset&&!this.residentSession&&!!this.residentPreparation;
      const prepare=()=>this.preparedResident(request,asset,()=>this.current(p));
      // A background preparation may lose its project binding to this very run.
      // Prepare once more under the current binding instead of failing the run.
      const sessionId=await (joined?prepare().catch(error=>{if(!this.current(p))throw error;return prepare();}):prepare());if(!this.current(p))return null;
      const input={...request,requestId:crypto.randomUUID()};const generation=++this.residentSequence,pv=input.models.find(m=>m.modelCode==='PV'||m.modelCode==='WIND')??input.models.find(m=>m.modelCode==='STORAGE')!;
      const envelope=await this.residentCall<any>('delta',{sessionId,generation,requestId:input.requestId,delta:genericResident(input)?{modelCapacities:residentModelCapacities(input),operatingYears:options.evaluation.operatingYears}:{installedCapacityKw:(pv.input as any)[pv.modelCode==='PV'?'installedCapacityKw':pv.modelCode==='STORAGE'?'capacityKwh':'capacityKw'],operatingYears:options.evaluation.operatingYears,...(input.models.some(m=>m.modelCode==='STORAGE')&&['1.2.0','1.3.0','1.4.0','1.5.0'].includes(input.contractVersion)?{annualParameters:residentAnnualParameters(input)}:{})}});
      if(!this.current(p))return null;validateCompiledPolicy(envelope.numericPolicy);if(envelope.publicIdentity?.requestId!==input.requestId||envelope.publicIdentity?.generation!==generation)throw Error('COUPLED_RESIDENT_IDENTITY_INVALID');
      const value={envelope,request:input,generation};this.residentPhysical=value;return value;
     })();this.residentPending={key,value:task};
    }
    const pending=this.residentPending;try{await pending.value;}finally{if(this.residentPending===pending)this.residentPending=null;}
   }
   if(!this.current(p,f)||!this.residentPhysical)return null;physicalMs=performance.now()-t;
   const physical=this.residentPhysical,sessionId=this.residentSession!;this.stage={stage:'FINANCE',model:null};this.assembler??=this.assemblerFactory();
   onPhase?.({phase:'FINANCE'});
   const readPhysical=()=>this.actual?Promise.resolve(this.actual):this.readPhysicalOnce(sessionId,p,physical).then(value=>{if(value&&this.current(p))this.actual=value;return value;});
   // Keep the verified single-model overlap. Generic exports are substantially
   // larger and contend with finance; start them after the accurate metric
   // presentation gate, with the same generation/qualification/deduplication.
   const earlyPhysical=request.models.length===1&&['STORAGE','PV','WIND'].includes(request.models[0]!.modelCode)?readPhysical():null;
   if(earlyPhysical)void earlyPhysical.catch(()=>{}); // observed now, rethrown by the full-result await below
   const financeStart=performance.now(),financial=await timedResident('finance-assembly',()=>this.assembler!.assemble({envelope:physical.envelope,context:physical.request.context,adoptions,options:{...options,physicalRequest:physical.request,requestId:crypto.randomUUID()}}),{generation:physical.generation,requestId:physical.request.requestId});
   if(!this.current(p,f))return null;const generation=++this.residentSequence;
   const metrics=await this.residentCall('finance',{sessionId,generation,request:financial,...(options.financial?{financialBinding:options.financial.binding}:{})});if(!this.current(p,f))return null;
   const progress=readResidentMetrics(metrics,financial);progress.keyMetrics=mergeResidentKeyMetrics(physical.envelope,progress,(metrics as any).initialInvestment,physical.request);Object.assign(progress,readResidentSupplementaryMetrics(physical.envelope,physical.request,financial));const cycles=readResidentAnnualCycles(physical.envelope,physical.request.context,progress.runIdentity);if(cycles!==undefined)progress.storageFirstYearCycles=cycles;
   // Financial bands can differ from the saved confidence classification.
   // Read this generation's actual facts before publishing its complete cards;
   // reuse the existing reader and formula, without waiting for baselines.
   if(progress.keyMetrics?.values.confidenceRatio.status==='NOT_CALCULATED'){
    const actual=await readPhysical();if(!this.current(p,f)||!actual)return null;
    const confidence=confidenceKeyMetrics(actual,physical.request),summary=progress.keyMetrics;
    progress.keyMetrics={...summary,values:{...summary.values,confidenceRatio:confidence.confidenceRatio},comparisons:{...summary.comparisons,pvIndependentConfidenceRatio:confidence.pvIndependentConfidenceRatio,...(confidence.windIndependentConfidenceRatio?{windIndependentConfidenceRatio:confidence.windIndependentConfidenceRatio}:{})}};
   }
   onMetrics?.(progress);
   onPhase?.({phase:'REPORTS'});
   if(!await this.waitForDetails(p,f)||!this.current(p,f))return null;
   const physicalTask=earlyPhysical??readPhysical();
   const [actual,rawFinance]=await Promise.all([physicalTask,this.residentCall('readFull',{sessionId,generation,role:'finance'})]);
   if(!this.current(p,f)||!actual)return null;const finance=boundFinance(rawFinance,financial);rememberFinancialSession(financial,finance,options.financial);financeMs=performance.now()-financeStart;
   const output:CouplingRun={actual,finance,prices:this.pricesByResult.get(actual)??null,confidence:{physicalIdentity:{runId:actual.runId,inputSha256:actual.inputSha256},...confidenceKeyMetrics(actual,physical.request)},baselines:{},timings:{physicalMs,financeMs,baselinePhysicalMs,totalMs:0}};
   const notify=()=>{if(this.current(p,f))onProgress?.({actual,finance,prices:output.prices??null,confidence:output.confidence,baselines:{...output.baselines},...this.stage});};notify();
   if(options.includeBaselines!==false){
    if(request.models.length===1){
     const model=request.models[0]!.modelCode;let isolatedFinance=finance;
     if(options.common){const {common:_common,...isolated}=options,t=performance.now();
      onPhase?.({phase:'BASELINE_FINANCE',model});
      const evaluated=await this.evaluate(actual,adoptions,isolated,p,f,request);financeMs+=performance.now()-t;
      if(!evaluated||!this.current(p,f))return null;isolatedFinance=evaluated;
     }
     output.baselines[model]={physical:actual,finance:isolatedFinance};notify();
    }
    else for(const code of order.filter(c=>request.models.some(m=>m.modelCode===c))){
     if(!this.current(p,f))return null;
     const input:CoupledRequest={...source,requestId:crypto.randomUUID(),contractVersion:(['1.2.0','1.3.0','1.4.0','1.5.0'].includes(source.contractVersion)?source.contractVersion:'1.0.0'),models:source.models.filter(m=>m.modelCode===code)};isolateBaselineValuation(input,code);if(code!=='STORAGE'&&input.statisticalBasis){input.statisticalBasis={...input.statisticalBasis};delete input.statisticalBasis.storageFirstReplacementYear;}if(!['1.2.0','1.3.0','1.4.0','1.5.0'].includes(input.contractVersion))delete input.numericPolicy;
     this.stage={stage:'BASELINE_PHYSICAL',model:code};notify();
     if(['1.2.0','1.3.0','1.4.0','1.5.0'].includes(input.contractVersion)&&(genericResident(request)||code==='PV'||code==='WIND'||code==='STORAGE')){
      let baseline=this.residentBaselines[code];
      if(!baseline){
       onPhase?.({phase:'BASELINE_SIMULATE',model:code});
       const time=performance.now();let pending=this.residentBaselinePending[code];
       if(!pending){
        const task=(async()=>{const childGeneration=++this.residentSequence;
         const envelope=await this.residentCall<any>('baseline',{sessionId,parentGeneration:physical.generation,generation:childGeneration,modelCode:code,requestId:input.requestId});
         if(!this.current(p))return null;
         if(envelope.resultScope!=='BASELINE_'+code||envelope.parentGeneration!==physical.generation||envelope.publicIdentity?.generation!==childGeneration||envelope.publicIdentity?.requestId!==input.requestId)throw Error('COUPLED_RESIDENT_IDENTITY_INVALID');
         const value={envelope,request:input,generation:childGeneration,parentGeneration:physical.generation};this.residentBaselines[code]=value;return value;
        })();pending=task;this.residentBaselinePending[code]=task;
       }
       try{baseline=await pending??undefined;}finally{if(this.residentBaselinePending[code]===pending)delete this.residentBaselinePending[code];}
       baselinePhysicalMs+=performance.now()-time;
      }
      if(!baseline||!this.current(p,f))return null;
      const resultScope='BASELINE_'+code,parentGeneration=baseline.parentGeneration;
      if(!this.baselines[code]){
       const value=await this.readPhysicalOnce(sessionId,p,baseline,resultScope,parentGeneration);
       if(!value||!this.current(p))return null;this.baselines[code]=value;
      }
      if(!this.current(p,f))return null;this.stage={stage:'BASELINE_FINANCE',model:code};notify();
      onPhase?.({phase:'BASELINE_FINANCE',model:code});
      const {common:_common,...isolated}=options,time=performance.now();
      // The original independent financial adapter consumes this qualified full
      // result. The combined-only batch worker must not invent a second model.
      const financial=await buildCoupledFinancialRequest(this.baselines[code]!,{[code]:adoptions[code]!},{...isolated,physicalRequest:baseline.request,requestId:crypto.randomUUID()});
      if(!this.current(p,f))return null;const g=++this.residentSequence;
      const metrics=await this.residentCall('finance',{sessionId,generation:g,request:financial,resultScope,parentGeneration,...(options.financial?{financialBinding:options.financial.binding}:{})});if(!this.current(p,f))return null;readResidentMetrics(metrics,financial);
      const raw=await this.residentCall('readFull',{sessionId,generation:g,role:'finance',resultScope,parentGeneration});if(!this.current(p,f))return null;
      const qualified=boundFinance(raw,financial);rememberFinancialSession(financial,qualified,options.financial);output.baselines[code]={physical:this.baselines[code]!,finance:qualified};
      if(code==='PV'&&!request.models.some(model=>model.modelCode==='WIND')){
       const result=this.baselines.PV!;
       const independent={physicalIdentity:{runId:result.runId,inputSha256:result.inputSha256},...confidenceKeyMetrics(result,baseline.request)};
       const confidence=withIndependentConfidence(output.confidence,'PV',independent);if(confidence)output.confidence=confidence;
      }
      financeMs+=performance.now()-time;notify();
     }else{
      if(!this.baselines[code]){onPhase?.({phase:'BASELINE_SIMULATE',model:code});const time=performance.now(),value=await this.calculate(input,p,true);baselinePhysicalMs+=performance.now()-time;if(!value||!this.current(p,f))return null;this.baselines[code]=value;}
      this.stage={stage:'BASELINE_FINANCE',model:code};const {common:_common,...isolated}=options,time=performance.now();notify();
      onPhase?.({phase:'BASELINE_FINANCE',model:code});
      const value=await this.evaluate(this.baselines[code]!,{[code]:adoptions[code]!},isolated,p,f,input);financeMs+=performance.now()-time;if(!value||!this.current(p,f))return null;
      output.baselines[code]={physical:this.baselines[code]!,finance:value};notify();
     }
    }
   }
   if(!this.current(p,f))return null;output.timings={physicalMs,financeMs,baselinePhysicalMs,totalMs:performance.now()-started};this.value=output;return output;
  }catch(error){if(!this.alive||f!==this.financeEpoch)return null;this.failure={...this.stage};throw error;}finally{if(f===this.financeEpoch)this.busy=false;}
 }
 physicalView():{actual:CoupledResult;prices?:CouplingRunPrices|null;baselines:Partial<Record<ModelCode,{physical:CoupledResult}>>}|null{
  if(!this.actual)return null;
  return copyFormal({actual:this.actual,prices:this.pricesByResult.get(this.actual)??null,baselines:Object.fromEntries(Object.entries(this.baselines).map(([code,physical])=>[code,{physical}]))});
 }
 private cancel(kind?:'PHYSICAL'|'BASELINE'|'FINANCE'){
  for(const [id,scope] of this.active)if(kind===undefined||scope===kind){this.active.delete(id);void this.port.cancel(id).catch(()=>{});}
 }
 private current(p:number,f?:number){return this.alive&&p===this.physicalEpoch&&(f===undefined||f===this.financeEpoch);}
 private qualifyPhysical(raw:unknown,request:CoupledRequest){const result=parseCoupledResult(raw,request);physicalRequests.set(result,request);this.pricesByResult.set(result,couplingRunPrices(result,request));return result;}
 private async calculate(request:CoupledRequest,epoch:number,baseline=false){
  const input=copyFormal(request);input.requestId=crypto.randomUUID();this.active.set(input.requestId,baseline?'BASELINE':'PHYSICAL');
  try{
   const raw=await this.port.calculate<unknown>('COUPLED_FORMAL_FIRST_YEAR_V1',input.requestId,input as unknown as Record<string,unknown>);
   if(!this.current(epoch))return null;const result=this.qualifyPhysical(raw,input);
   this.confidenceByResult.set(result,{physicalIdentity:{runId:result.runId,inputSha256:result.inputSha256},...confidenceKeyMetrics(result,input)});return result;
  }catch(error){if(!this.current(epoch))return null;throw error;}
  finally{this.active.delete(input.requestId);}
 }
 private async evaluate(physical:CoupledResult,adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>,options:CouplingRunOptions,p:number,f:number,physicalRequest:CoupledRequest){
  const request=await buildCoupledFinancialRequest(physical,adoptions,{...options,physicalRequest,requestId:crypto.randomUUID()});
  if(!this.current(p,f))return null;
  this.active.set(request.requestId,'FINANCE');
  try{
   return await this.financialWorkflow.evaluate(request,options.financial,(value,binding)=>this.port.calculate<unknown>('MODEL_FINANCIAL_STATEMENTS_V1',value.requestId,value as unknown as Record<string,unknown>,binding),()=>this.current(p,f));
  }catch(error){if(!this.current(p,f))return null;throw error;}
  finally{this.active.delete(request.requestId);}
 }
 private async runLegacy(request:CoupledRequest,adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>,options:CouplingRunOptions,onProgress?:(value:CouplingProgress)=>void,onPhase?:ReportRunPhase):Promise<CouplingRun|null>{
  if(!this.alive)return null;
  const started=performance.now(),f=++this.financeEpoch;this.cancel('FINANCE');this.value=null;this.busy=true;this.failure=null;this.stage={stage:'PREPARATION',model:null};
  let physicalMs=0,baselinePhysicalMs=0,financeMs=0;
  try{
   const key=await physicalKey(request);if(!this.alive||f!==this.financeEpoch)return null;
   if(key!==this.key){this.physicalEpoch++;this.cancel();this.key=key;this.actual=null;this.baselines={};this.pending=null;}
   preflightCoupledFinance(request.models.map(m=>m.modelCode),adoptions,options,request.context.projectType);
   const p=this.physicalEpoch,physicalStart=performance.now();
   this.stage={stage:'PHYSICAL',model:null};
   if(!this.actual){
    onPhase?.({phase:'SIMULATE'});
    if(!this.pending){const task=this.calculate(request,p);this.pending={key,value:task};}
    const task=this.pending;
    try{
     const result=await task.value;if(!this.current(p))return null;if(result)this.actual=result;
    }finally{if(this.pending===task)this.pending=null;}
   }
   if(!this.current(p,f)||!this.actual)return null;
   physicalMs=performance.now()-physicalStart;
   const notify=(finance?:FinancialResult,baselines:CouplingProgress['baselines']={})=>{
    if(this.current(p,f)&&this.actual)onProgress?.({actual:this.actual,prices:this.pricesByResult.get(this.actual)??null,confidence:this.confidenceByResult.get(this.actual),...(finance?{finance}:{}),baselines:{...baselines},...this.stage});
   };
   this.stage={stage:'FINANCE',model:null};
   onPhase?.({phase:'FINANCE'});
   notify();
   const actual=this.actual,financeStart=performance.now(),finance=await this.evaluate(actual,adoptions,options,p,f,request);
   if(!finance||!this.current(p,f))return null;financeMs+=performance.now()-financeStart;
   const output:CouplingRun={actual,finance,prices:this.pricesByResult.get(actual)??null,...(this.confidenceByResult.has(actual)?{confidence:this.confidenceByResult.get(actual)!}:{}),baselines:{},timings:{physicalMs,baselinePhysicalMs,financeMs,totalMs:0}};
   notify(finance);
   if(options.includeBaselines!==false){
    if(request.models.length===1){
     const model=request.models[0]!.modelCode;let isolatedFinance=finance;
     if(options.common){const {common:_common,...isolated}=options,t=performance.now();
      onPhase?.({phase:'BASELINE_FINANCE',model});
      const evaluated=await this.evaluate(actual,adoptions,isolated,p,f,request);financeMs+=performance.now()-t;
      if(!evaluated||!this.current(p,f))return null;isolatedFinance=evaluated;
     }
     output.baselines[model]={physical:actual,finance:isolatedFinance};
    }
    else for(const code of order.filter(c=>request.models.some(m=>m.modelCode===c))){
     if(!this.current(p,f))return null;
     const input={...request,models:request.models.filter(m=>m.modelCode===code)};isolateBaselineValuation(input,code);
     this.stage={stage:'BASELINE_PHYSICAL',model:code};
     notify(finance,output.baselines);
     if(!this.baselines[code]){
      onPhase?.({phase:'BASELINE_SIMULATE',model:code});
      const t=performance.now(),baseline=await this.calculate(input,p,true);baselinePhysicalMs+=performance.now()-t;
      if(!baseline||!this.current(p,f))return null;this.baselines[code]=baseline;
     }
     this.stage={stage:'BASELINE_FINANCE',model:code};
     onPhase?.({phase:'BASELINE_FINANCE',model:code});
     notify(finance,{...output.baselines,[code]:{physical:this.baselines[code]!}});
     const {common:_common,...isolated}=options,t=performance.now();
     const baselineFinance=await this.evaluate(this.baselines[code]!,{[code]:adoptions[code]!},isolated,p,f,input);financeMs+=performance.now()-t;
     if(!baselineFinance||!this.current(p,f))return null;
     output.baselines[code]={physical:this.baselines[code]!,finance:baselineFinance};
     if(code==='PV'&&!request.models.some(model=>model.modelCode==='WIND')){
      const confidence=withIndependentConfidence(output.confidence,'PV',this.confidenceByResult.get(this.baselines.PV!));if(confidence)output.confidence=confidence;
     }
     notify(finance,output.baselines);
    }
   }
   if(!this.current(p,f))return null;
   output.timings={physicalMs,baselinePhysicalMs,financeMs,totalMs:performance.now()-started};this.value=output;return output;
  }catch(error){if(this.alive&&f===this.financeEpoch)this.failure={...this.stage};throw error;}
  finally{if(f===this.financeEpoch)this.busy=false;}
 }
 cancelEvaluation(){this.releaseDetails(false);this.financeEpoch++;this.cancel('BASELINE');this.cancel('FINANCE');this.residentCancel('FINANCE');this.assembler?.cancel();this.value=null;this.busy=false;}
 invalidate(){this.releaseDetails(false);this.cancelWarmPreparation();this.residentDispose();this.physicalEpoch++;this.financeEpoch++;this.cancel();this.key='';this.actual=null;this.baselines={};this.pending=null;this.value=null;this.failure=null;this.busy=false;}
 dispose(){this.alive=false;this.invalidate();}
}

/** Historical page data is deliberately separate from a complete CouplingRun. */
export function restoreSavedFinancialPartition(page:import('./projectCouplingContract').ProjectSavedPartition){
 if(page.page!=='FINANCE')throw Error('PROJECT_ARCHIVE_INVALID');
 const read=(pair:ProjectCalculationPair)=>{const r=page.records[pair.financeRequestId],p=page.physicalIdentities[pair.physicalRequestId];if(r?.operation!=='MODEL_FINANCIAL_STATEMENTS_V1'||!p)throw Error('PROJECT_ARCHIVE_INVALID');const request=r.request.payload as unknown as FinancialRequest;const result=boundFinance(r.result,request,true);if(result.runIdentity.runId!==p.runId||result.runIdentity.inputSha256!==p.inputSha256)throw Error('PROJECT_ARCHIVE_INVALID');return result;};
 return freezeSavedTree({actual:read(page.selection.actual),baselines:Object.fromEntries(Object.entries(page.selection.baselines).map(([model,pair])=>[model,read(pair!)])) as Partial<Record<ModelCode,FinancialResult>>});
}
export function restoreSavedPhysicalPartition(page:import('./projectCouplingContract').ProjectSavedPartition,includeConfidence=false){
 if(page.page!=='ANALYSIS')throw Error('PROJECT_ARCHIVE_INVALID');
 // A single PV/WIND archive may assign the exact same immutable record to both roles.
 // Reuse only within this read; every role still checks its identity and model.
 let actualRead:{id:string;value:{result:CoupledResult;prices:CouplingRunPrices|null;models:ModelCode[]}}|null=null;
 const read=(pair:ProjectCalculationPair)=>{const r=page.records[pair.physicalRequestId],p=page.physicalIdentities[pair.physicalRequestId];if(r?.operation!=='COUPLED_FORMAL_FIRST_YEAR_V1'||!p)throw Error('PROJECT_ARCHIVE_INVALID');
  if(actualRead?.id===pair.physicalRequestId){const value=actualRead.value;if(value.result.runId!==p.runId||value.result.inputSha256!==p.inputSha256)throw Error('PROJECT_ARCHIVE_INVALID');return value;}
  const request=r.request.payload as unknown as CoupledRequest,result=parseSavedCoupledResult(r.result,request);if(result.runId!==p.runId||result.inputSha256!==p.inputSha256)throw Error('PROJECT_ARCHIVE_INVALID');const value={result,prices:couplingRunPrices(result,(r.boundRequest?.payload??request) as unknown as CoupledRequest),models:request.models.map(m=>m.modelCode)};if(value.models.length===1&&['PV','WIND','CHARGING','DIESEL'].includes(value.models[0]!)&&!actualRead)actualRead={id:pair.physicalRequestId,value};return value;};
 const a=read(page.selection.actual),baselines:Partial<Record<ModelCode,{physical:CoupledResult}>>={};if(Object.keys(page.selection.baselines).some(m=>!a.models.includes(m as ModelCode)))throw Error('PROJECT_ARCHIVE_INVALID');
 for(const [model,pair]of Object.entries(page.selection.baselines)){const b=read(pair!);if(b.models.length!==1||b.models[0]!==model)throw Error('PROJECT_ARCHIVE_INVALID');baselines[model as ModelCode]={physical:b.result};}
 const record=page.records[page.selection.actual.physicalRequestId]!,request=(record.boundRequest?.payload??record.request.payload) as unknown as CoupledRequest;
 let confidence:CouplingRun['confidence']=includeConfidence?{physicalIdentity:{runId:a.result.runId,inputSha256:a.result.inputSha256},...confidenceKeyMetrics(a.result,request)}:undefined;
 const baseline=baselines.PV?.physical;
 const pvPair=page.selection.baselines.PV;
 if(confidence&&baseline&&pvPair&&!a.models.includes('WIND')){
  const pvRecord=page.records[pvPair.physicalRequestId]!;
  const pvRequest=(pvRecord.boundRequest?.payload??pvRecord.request.payload) as unknown as CoupledRequest;
  confidence=withIndependentConfidence(confidence,'PV',{physicalIdentity:{runId:baseline.runId,inputSha256:baseline.inputSha256},...confidenceKeyMetrics(baseline,pvRequest)});
 }
 return freezeSavedTree({actual:a.result,prices:a.prices,baselines,...(confidence?{confidence}:{})});
}
