/** Current-session typed facts and fixed resident boundary. No platform values. */
import {Exact} from './economicDecimal';
import {sha256Data} from './projectWorkflow';
import {chargingFirstYearSummary,confidenceKeyMetricsFromStatistics,projectKeyMetrics} from './couplingProjection';
import {renewableFactGenerationHours} from './couplingSizing';
import type {CoupledContext,CoupledRequest,CoupledFinancialFacts,FinancialRequest,FinancialView,ModelCode} from './couplingTypes';
export const compiledPolicy=Object.freeze({policy:'COUPLED_RESIDENT_FINITE_SPIKE_V4',guardPlaces:12,implementationVersion:'V10_SELECTED_20261025'} as const);
export function validateCompiledPolicy(value:any):typeof compiledPolicy{
 closed(value,Object.keys(compiledPolicy));if(Object.keys(compiledPolicy).some(k=>value[k]!==compiledPolicy[k as keyof typeof compiledPolicy]))bad('POLICY_INVALID');return compiledPolicy;
}
export interface ResidentIdentity{requestId:string;inputSha256:string;adoptionSha256:string;policy:string;guardPlaces:number;mode:'SP';generation:number}
export type ResidentAction='prepare'|'baseline'|'delta'|'finance'|'readFull'|'cancel'|'dispose';
/** `supports` names requests this host cannot keep open; they run once through the formal port. */
export interface CouplingResidentPort{call<T=unknown>(action:ResidentAction,payload:Record<string,unknown>):Promise<T>;supports?(request:CoupledRequest):boolean}
export interface CouplingMetricProgress{requestId:string;runIdentity:FinancialRequest['runIdentity'];ledgerId:string;evaluationIdentity:string;metrics:FinancialView['metrics'];baselineMetrics?:import('./couplingTypes').IndependentFinancialMetrics;keyMetrics?:import('./couplingTypes').CoupledKeyMetrics|null;storageFirstYearCycles?:string;chargingFirstYear?:{deliveredKwh:string|null;incomeCny:string|null};generationHours?:Partial<Record<'PV'|'WIND',import('./couplingTypes').KeyMetricDatum>>}
export function genericResident(request:CoupledRequest):boolean{return request.models.length>1;}
export function residentModelCapacities(request:CoupledRequest):Record<string,string>{
 const keys:Record<string,string>={PV:'installedCapacityKw',WIND:'capacityKw',STORAGE:'capacityKwh'};
 return Object.fromEntries(request.models.filter(m=>keys[m.modelCode]).map(m=>[m.modelCode,(m.input as any)[keys[m.modelCode]!]]));
}
export function residentEligible(request:CoupledRequest):boolean{
 const years=request.overrides?.operatingYears??(request.profile?.configuration.parameters as {operatingYears?:number}|undefined)?.operatingYears;
 if(!Number.isSafeInteger(years)||Number(years)<1||Number(years)>100||!request.valuation||request.valuation.priceCnyPerKwh.length!==8760)return false;
 if(genericResident(request))return request.context.countryCode==='CN'&&request.context.projectType==='COMMERCIAL_INDUSTRIAL'&&['1.2.0','1.3.0','1.4.0','1.5.0'].includes(request.contractVersion)&&!!request.statisticalBasis&&request.models.length<=5&&new Set(request.models.map(m=>m.modelCode)).size===request.models.length&&request.models.every(m=>['WIND','PV','STORAGE','DIESEL','CHARGING'].includes(m.modelCode)&&m.input&&typeof m.input==='object'&&(m.modelCode!=='STORAGE'||m.input.operationMode==='LOAD'));
 const storage=request.models.find(m=>m.modelCode==='STORAGE');
 if(storage?.modelCode==='STORAGE'){
  const reservations=storage.input.resourceReservations??[],at=(year:number)=>JSON.stringify(reservations.filter(r=>r.fromYear<=year&&year<r.toYearExclusive).map(r=>[r.kind,r.energyKwh,r.powerKw]).sort());
  const first=at(1);for(let year=2;year<=Number(years);year++)if(at(year)!==first)return false;
 }
 const actualStorage=request.models.length===1&&storage?.input.operationMode==='LOAD'&&['1.2.0','1.3.0','1.4.0','1.5.0'].includes(request.contractVersion)&&!!request.statisticalBasis;
 if(actualStorage)return request.context.countryCode==='CN'&&request.context.projectType==='COMMERCIAL_INDUSTRIAL';
 const renewable=request.models[0];
 const actualRenewable=!!renewable&&request.models.length===1&&['1.2.0','1.3.0','1.4.0','1.5.0'].includes(request.contractVersion)&&!!request.statisticalBasis&&((renewable.modelCode==='PV'&&['1.3.0','1.4.0','1.5.0'].includes(renewable.input.contractVersion))||(renewable.modelCode==='WIND'&&renewable.input.contractVersion==='1.0.0'))&&['ONSITE','ONSITE_CURTAIL'].includes((renewable as {consumptionMode?:string}).consumptionMode??'');
 if(actualRenewable)return request.context.countryCode==='CN'&&request.context.projectType==='COMMERCIAL_INDUSTRIAL';
 return false;
}
function residentPolicyKey(identity:any){
 closed(identity,['requestId','inputSha256','adoptionSha256','policy','guardPlaces','mode','generation']);
 if(typeof identity.requestId!=='string'||! /^[a-f0-9]{64}$/.test(identity.inputSha256)||! /^[a-f0-9]{64}$/.test(identity.adoptionSha256)||identity.policy!==compiledPolicy.policy||identity.guardPlaces!==12||identity.mode!=='SP'||!Number.isSafeInteger(identity.generation)||identity.generation<1)bad('IDENTITY_INVALID');
 return identity;
}
let v6LiteralScopeActive=false;
const v6ValidatedReaders=new WeakMap<object,ReturnType<typeof createResidentNumberReader>>();
export async function withResidentExactLiterals<T>(calculate:()=>Promise<T>,view?:object){
 if(v6LiteralScopeActive)throw Error('V6_OVERLAPPING_LITERAL_SCOPE');v6LiteralScopeActive=true;
 const of=Exact.of,ratio=Exact.ratio,text=Exact.prototype.text,decimals=new Map<string,Exact>(),ratios=new Map<string,Exact>(),texts=new Map<string,string>(),reader=view?v6ValidatedReaders.get(view):undefined;let parsed=0,hits=0,textHits=0;
 Exact.of=(value:any)=>{
  if(typeof value!=='string')return of(value);
  const previous=decimals.get(value);if(previous){hits++;return previous;}
  const answer=of(value);parsed++;if(decimals.size+ratios.size<32768)decimals.set(value,Object.freeze(answer));return answer;
 };
 Exact.ratio=(value:any)=>{
  if(!value||typeof value.numerator!=='string'||typeof value.denominator!=='string'||Object.keys(value).length!==2)return ratio(value);
  const key=JSON.stringify([value.numerator,value.denominator]),previous=ratios.get(key);if(previous){hits++;return previous;}
  const answer=reader&&/^-?\d+$/.test(value.numerator)&&/^\d+$/.test(value.denominator)?reader.read(value):ratio(value);parsed++;if(decimals.size+ratios.size<32768)ratios.set(key,Object.freeze(answer));return answer;
 };
 Exact.prototype.text=function(places?:number){const key=this.n+'/'+this.d+':'+String(places),previous=texts.get(key);if(previous!==undefined){textHits++;return previous;}const answer=text.call(this,places);if(texts.size<32768)texts.set(key,answer);return answer;};
 try{const value=await calculate();return {value,stats:{parsed,hits,textHits,entries:decimals.size+ratios.size,textEntries:texts.size}};}
 finally{Exact.of=of;Exact.ratio=ratio;Exact.prototype.text=text;decimals.clear();ratios.clear();texts.clear();v6LiteralScopeActive=false;}
}
function bad(reason:string):never{throw Error('V4_'+reason);}
function stable(value:any):string{
 if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
 if(value!==null&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
export function createResidentNumberReader(){
 const values=new Map<string,Exact>(),parseRatio=Exact.ratio;let parsed=0,hits=0;
 return {read(value:any):Exact{
  let key:string,n:string|undefined,d:string|undefined,rational=false;
  if(value&&typeof value==='object'){
   if(Array.isArray(value))bad('NUMERIC_ENCODING_INVALID');const keys=Object.keys(value);
   if('$q'in value){if(keys.length!==1||keys[0]!=='$q'||!Array.isArray(value.$q)||value.$q.length!==2)bad('NUMERIC_ENCODING_INVALID');[n,d]=value.$q;}
   else{if(keys.length!==2||!keys.includes('numerator')||!keys.includes('denominator'))bad('NUMERIC_ENCODING_INVALID');n=value.numerator;d=value.denominator;}
   if(typeof n!=='string'||typeof d!=='string'||n.length>1235||d.length>1235)bad('NUMERIC_ENCODING_INVALID');
   key='q:'+n+'/'+d;rational=true;
  }else if(typeof value==='string')key='d:'+value;
  else if(typeof value==='number'&&Number.isSafeInteger(value))key='d:'+String(value);
  else return bad('NUMERIC_ENCODING_INVALID');
  const previous=values.get(key);if(previous){hits++;return previous;}
  // Only a successfully parsed exact spelling is cached. Shape/type checks
  // precede lookup; a changed or invalid spelling still takes the full parser.
  const answer=parseQ(rational?{$q:[n,d]}:value,parseRatio);values.set(key,answer);parsed++;return answer;
 },stats:()=>({parsed,hits})};
}
function q(value:any):Exact{return parseQ(value,Exact.ratio);}
function parseQ(value:any,parseRatio:typeof Exact.ratio):Exact{
 if(value&&typeof value==='object'){
  let n:string,d:string;
  if('$q' in value){closed(value,['$q']);if(!Array.isArray(value.$q)||value.$q.length!==2)bad('NUMERIC_ENCODING_INVALID');[n,d]=value.$q;}
  else{closed(value,['numerator','denominator']);n=value.numerator;d=value.denominator;}
  if(typeof n!=='string'||typeof d!=='string'||!/^\-?\d+$/.test(n)||!/^\d+$/.test(d)||BigInt(d)===0n||n.length>1235||d.length>1235)bad('NUMERIC_ENCODING_INVALID');
  return parseRatio({numerator:n,denominator:d});
 }
 if(typeof value==='string'&&/^-?\d+(?:\.\d+)?$/.test(value))return Exact.of(value);
 if(typeof value==='number'&&Number.isSafeInteger(value))return Exact.of(String(value));
 return bad('NUMERIC_ENCODING_INVALID');
}
export function residentFinancialInput(frame:any,identity:any,context:any,models:readonly string[]){
 const statistical=frame?.formatVersion===6;
 closed(frame,['formatVersion','identity','formalAdmission','validationScope','years','numericRemainders',...(statistical?['annualMethodVersion']:[])]);
 if(statistical&&frame.annualMethodVersion!=='FIRST_YEAR_BAND_STATISTICS_V1')bad('STATISTICAL_METHOD_INVALID');
 if(frame.formatVersion!==(statistical?6:5)||frame.formalAdmission!==false||frame.validationScope!==(statistical?'FIRST_YEAR_QUALIFIED_STATISTICAL_LIFETIME':'FIRST_SOC_BUS_AND_ANNUAL_RAW_CONSTRAINTS')||stable(frame.identity)!==stable(identity)||!Number.isSafeInteger(identity.generation)||identity.generation<1)bad('V5_COMPACT_IDENTITY_INVALID');
 residentPolicyKey(identity);const modelSet=[...models].sort().join('|');if(!['PV|STORAGE','STORAGE|WIND'].includes(modelSet)&&(!statistical||!['PV','WIND','STORAGE'].includes(modelSet)))bad('V5_COMPACT_MODEL_SCOPE');
 if(!Array.isArray(frame.years)||frame.years.length<1||frame.years.length>100||!Array.isArray(frame.numericRemainders)||statistical&&frame.numericRemainders.length!==0)bad('V5_COMPACT_YEARS_INVALID');
 const reader=createResidentNumberReader(),read=reader.read,totals='baseLoadKwh servedBaseKwh unservedBaseKwh chargingRequestedKwh chargingDeliveredKwh chargingUnmetKwh gridImportKwh gridExportKwh storageChargeKwh storageDischargeKwh dieselGenerationKwh dumpedKwh dieselFuelLiters'.split(' ');
 frame.years.forEach((y:any,index:number)=>{
  closed(y,['year','months','storage',...(statistical?['basis']:[])]);if(statistical&&y.basis!==(index===0?'FIRST_YEAR_ACTUAL':'FIRST_YEAR_BAND_STATISTICS'))bad('STATISTICAL_BASIS_INVALID');if(y.year!==index+1||!Array.isArray(y.months)||y.months.length!==12)bad('V5_COMPACT_YEAR_INVALID');
  const months=new Set();y.months.forEach((m:any)=>{
   closed(m,['month','totals','generationKwh','flows']);if(typeof m.month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month)||months.has(m.month))bad('V5_COMPACT_MONTH_INVALID');months.add(m.month);
   closed(m.totals,totals);closed(m.generationKwh,['WIND','PV','DIESEL']);for(const q of [...Object.values(m.totals),...Object.values(m.generationKwh)])if(read(q).n<0n)bad('V5_COMPACT_NEGATIVE_ENERGY');
   const seen=new Set();if(!Array.isArray(m.flows))bad('V5_COMPACT_FLOWS_INVALID');m.flows.forEach((f:any)=>{
    closed(f,['source','sink','energyKwhExact','purchaseValueCnyExact']);const key=f.source+'>'+f.sink;
    if(!['WIND','PV','DIESEL','STORAGE','GRID','INITIAL_STORAGE'].includes(f.source)||!['BASE_LOAD','CHARGING','STORAGE','GRID','CURTAILMENT'].includes(f.sink)||seen.has(key)||f.source==='GRID'&&['GRID','CURTAILMENT'].includes(f.sink)||f.sink==='STORAGE'&&!['WIND','PV','GRID'].includes(f.source))bad('V5_COMPACT_ROLE_INVALID');seen.add(key);
    if(read(f.energyKwhExact).n<0n)bad('V5_COMPACT_NEGATIVE_ENERGY');if(f.purchaseValueCnyExact!==null)read(f.purchaseValueCnyExact);
   });
  });
  if(modelSet==='PV'||modelSet==='WIND'){if(y.storage!==null)bad('V5_COMPACT_STORAGE_STATUS_INVALID');return;}
  const s=y.storage;closed(s,['startSohExact','endSohExact','energyFactorExact','cyclesExact','cumulativeCyclesExact','initialInventoryDischargeKwhExact','replacedAtStart','replacementNextYear',...(statistical?[]:['sourceLimited'])]);
  for(const key of ['startSohExact','endSohExact','energyFactorExact','cyclesExact','cumulativeCyclesExact','initialInventoryDischargeKwhExact'])if(read(s[key]).n<0n)bad('V5_COMPACT_NEGATIVE_STORAGE');
  for(const key of ['replacedAtStart','replacementNextYear',...(statistical?[]:['sourceLimited'])])if(typeof s[key]!=='boolean')bad('V5_COMPACT_STORAGE_STATUS_INVALID');
  if(read(s.startSohExact).compare('1')>0||read(s.endSohExact).compare(read(s.startSohExact))>0||read(s.energyFactorExact).compare('1')>0)bad('V5_COMPACT_STORAGE_BOUNDS_INVALID');
 });
 const view:CoupledFinancialFacts={requestId:identity.requestId,runId:identity.requestId,inputSha256:identity.inputSha256,context,models:models.map(modelCode=>({modelCode:modelCode as 'PV'|'WIND'|'STORAGE'})),projection:{operatingYears:frame.years.length,years:frame.years,...(statistical?{methodVersion:'FIRST_YEAR_BAND_STATISTICS_V1' as const}:{})}};
 v6ValidatedReaders.set(view,reader);return view;
}

function readGenericMetricMissing(value:any,codes:readonly ModelCode[]):Partial<Record<ModelCode,readonly number[]>>|null{
 if(!Object.hasOwn(value,'metricMissingIndexes'))return null;const missing=value.metricMissingIndexes,keys=codes.filter(c=>c==='PV'||c==='WIND');closed(missing,keys);
 for(const key of keys){const indexes=missing[key];if(!Array.isArray(indexes)||indexes.length>8760||indexes.some(n=>!Number.isSafeInteger(n)||n<0||n>=8760)||new Set(indexes).size!==indexes.length)bad('METRIC_MISSING_INDEX_INVALID');}
 return missing;
}
export function readResidentFinancialFacts(value:any,context:CoupledContext):CoupledFinancialFacts{
 if(value?.format==='GENERIC_COUPLED_FACTS_V1'){
  closed(value,['format','identity','publicIdentity','numericPolicy','modelCodes','facts',...(Object.hasOwn(value,'metricMissingIndexes')?['metricMissingIndexes']:[]),...(Object.hasOwn(value,'resultScope')?['resultScope','parentGeneration']:[])]);
  validateCompiledPolicy(value.numericPolicy);residentPolicyKey(value.identity);
  if(stable(value.identity)!==stable(value.publicIdentity))bad('PUBLIC_IDENTITY_INVALID');
  const f=value.facts;closed(f,['requestId','runId','inputSha256','context','models','projection']);
  if(f.requestId!==value.identity.requestId||f.runId!==f.requestId||f.inputSha256!==value.identity.inputSha256||stable(f.context)!==stable(context)||!Array.isArray(value.modelCodes)||value.modelCodes.length<1||value.modelCodes.length>5||new Set(value.modelCodes).size!==value.modelCodes.length||value.modelCodes.some((c:string)=>!['WIND','PV','STORAGE','DIESEL','CHARGING'].includes(c))||stable(f.models)!==stable(value.modelCodes.map((modelCode:string)=>({modelCode}))))bad('PUBLIC_IDENTITY_INVALID');
  readGenericMetricMissing(value,value.modelCodes);
  if(value.resultScope!==undefined&&(value.resultScope!=='BASELINE_'+value.modelCodes[0]||value.modelCodes.length!==1||!Number.isSafeInteger(value.parentGeneration)||value.parentGeneration<1||value.parentGeneration>=value.identity.generation))bad('BASELINE_SCOPE_INVALID');
  closed(f.projection,['operatingYears','years']);if(!Number.isSafeInteger(f.projection.operatingYears)||f.projection.operatingYears<1||f.projection.operatingYears>100||!Array.isArray(f.projection.years)||f.projection.years.length!==f.projection.operatingYears)bad('V5_COMPACT_YEARS_INVALID');
  // These are original complete statistical months, including price bands.
  // The generic financial assembler retains its own exact quantity checks;
  // the eventual full record still follows the original complete parser.
  f.projection.years.forEach((y:any,i:number)=>{closed(y,['year','months','storage','basis']);if(y.year!==i+1||y.basis!==(i===0?'FIRST_YEAR_ACTUAL':'FIRST_YEAR_BAND_STATISTICS')||!Array.isArray(y.months)||y.months.length!==12)bad('V5_COMPACT_YEAR_INVALID');});
  return f as CoupledFinancialFacts;
 }
 closed(value,['identity','publicIdentity','numericPolicy','compact',...(Object.hasOwn(value,'first')?['first']:[]),...(Object.hasOwn(value,'annual')?['annual']:[]),...(Object.hasOwn(value,'keyMetrics')?['keyMetrics']:[]),...(Object.hasOwn(value,'modelCodes')?['modelCodes']:[]),...(Object.hasOwn(value,'resultScope')?['resultScope','parentGeneration']:[])]);
 validateCompiledPolicy(value.numericPolicy);residentPolicyKey(value.identity);residentPolicyKey(value.publicIdentity);if(Object.hasOwn(value,'keyMetrics'))readResidentKeyMetrics(value);
 if(Object.keys(value.identity).some(k=>k!=='inputSha256'&&value.publicIdentity[k]!==value.identity[k]))bad('PUBLIC_IDENTITY_INVALID');
 const scope=value.resultScope??'COMBINED';if(!['COMBINED','BASELINE_PV','BASELINE_WIND','BASELINE_STORAGE'].includes(scope))bad('BASELINE_SCOPE_INVALID');
 if(scope!=='COMBINED'&&(value.compact.formatVersion!==6||!Number.isSafeInteger(value.parentGeneration)||value.parentGeneration<1||value.parentGeneration>=value.identity.generation))bad('BASELINE_SCOPE_INVALID');
 const codes=value.modelCodes??(scope==='COMBINED'?['PV','STORAGE']:[scope.slice(9)]);if(!Array.isArray(codes)||codes.some(c=>typeof c!=='string')||new Set(codes).size!==codes.length||scope!=='COMBINED'&&(codes.length!==1||codes[0]!==scope.slice(9)))bad('BASELINE_SCOPE_INVALID');
 const facts=residentFinancialInput(value.compact,value.identity,context,codes);facts.inputSha256=value.publicIdentity.inputSha256;return facts;
}
/** Exact asset fingerprint, excluding request IDs, scalar capacity and evaluation-only fields. */
export function residentAnnualParameters(request:CoupledRequest){
 const pv:any=request.models.find(m=>m.modelCode==='PV'||m.modelCode==='WIND')?.input,storage:any=request.models.find(m=>m.modelCode==='STORAGE')!.input;
 return {pvAnnualDegradationRatio:pv?(pv.projection??pv.lifecycle).annualDegradationRatio:null,storageLifecycle:{...(request.statisticalBasis?.storageFirstReplacementYear!==undefined?{firstReplacementYear:request.statisticalBasis.storageFirstReplacementYear}:{}),...Object.fromEntries(['cycleLife','cyclesPerPercent','replacementMode','sohThreshold'].map(k=>[k,storage.lifecycle[k]]))}};
}
export type ResidentKeyReader=(value:Record<string,unknown>)=>Promise<string>;
/** Same canonical bytes and SHA-256 as sha256Data. Only array encoding is
 * reused after comparing every value and object field; replacements and in-place edits both
 * invalidate it. This is private request reuse, never a formal result hash. */
export function createResidentKeyReader():ResidentKeyReader{
 const arrays=new Map<string,{values:unknown[];text:string}>(),immutableText=new WeakMap<object,string>(),immutableNodes=new WeakSet<object>();
 const deeplyFrozen=(value:any,active=new WeakSet<object>()):boolean=>{
  if(value===null||typeof value!=='object')return value===null||['string','number','boolean','undefined'].includes(typeof value);
  if(immutableNodes.has(value))return true;
  const prototype=Object.getPrototypeOf(value);
  if(!Object.isFrozen(value)||(prototype!==Object.prototype&&prototype!==Array.prototype&&prototype!==null)||active.has(value))return false;
  if(Array.isArray(value)&&Object.keys(value).length!==value.length)return false;
  active.add(value);
  const complete=Object.values(Object.getOwnPropertyDescriptors(value)).every(d=>!d.enumerable||Object.hasOwn(d,'value')&&deeplyFrozen(d.value,active));
  active.delete(value);if(complete)immutableNodes.add(value);return complete;
 };
 const same=(a:any,b:any):boolean=>{
  if(Object.is(a,b))return true;if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a))return a.length===b.length&&a.every((v,i)=>same(v,b[i]));
  const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
 };
 const canonical=(value:any,path:string):string=>{
  if(Array.isArray(value)){
   if(value.length>=128){
    const immutable=immutableText.get(value);if(immutable!==undefined)return immutable;
    if(deeplyFrozen(value)){const text='['+value.map((v,i)=>canonical(v,path+'/'+i)).join(',')+']';immutableText.set(value,text);return text;}
    const previous=arrays.get(path);
    if(previous&&same(value,previous.values))return previous.text;
    const text='['+value.map((v,i)=>canonical(v,path+'/'+i)).join(',')+']';
    if(arrays.size>=256&&!arrays.has(path))arrays.clear();arrays.set(path,{values:structuredClone(value),text});return text;
   }
   return '['+value.map((v,i)=>canonical(v,path+'/'+i)).join(',')+']';
  }
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k],path+'/'+JSON.stringify(k))).join(',')+'}';
  return JSON.stringify(value);
 };
 return async value=>{
  if(!globalThis.crypto?.subtle)throw Error('DRAFT_HASH_UNAVAILABLE');
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(value,'')));
  return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
 };
}
/** Existing capacity-independent asset scope, shared by keying and page warmup. */
export function residentStorageCapacityReusable(request:CoupledRequest):boolean{
 const model=request.models[0];return request.contractVersion==='1.5.0'&&request.context.countryCode==='CN'&&request.context.projectType==='COMMERCIAL_INDUSTRIAL'&&request.models.length===1&&model?.modelCode==='STORAGE'&&model.input.contractVersion==='1.2.0'&&model.input.operationMode==='LOAD';
}
/** Background preparation follows existing calculation eligibility; capacity
 * reuse remains governed independently by the unchanged asset key below. */
export function residentPrewarmEligible(request:CoupledRequest):boolean{
  return genericResident(request)&&residentEligible(request)||residentStorageCapacityReusable(request)||request.models.length===1&&['PV','WIND'].includes(request.models[0]?.modelCode??'')&&residentEligible(request);
}
export async function residentAssetKey(request:CoupledRequest,read:ResidentKeyReader=sha256Data):Promise<string>{
 if(genericResident(request)){
  const v={...request,overrides:{...request.overrides},models:request.models.map(m=>({...m,input:{...m.input} as any}))};
  delete (v as Partial<CoupledRequest>).requestId;delete v.overrides.discountRate;delete v.overrides.operatingYears;
  for(const m of v.models){delete m.input.requestId;const key=({PV:'installedCapacityKw',WIND:'capacityKw',STORAGE:'capacityKwh'}as Record<string,string>)[m.modelCode];if(key)delete m.input[key];const life=m.modelCode==='PV'?'projection':'lifecycle';if(m.input[life]){m.input[life]={...m.input[life]};delete m.input[life].operatingYears;}}
  v.models.sort((a,b)=>a.modelCode.localeCompare(b.modelCode));return read(v as unknown as Record<string,unknown>);
 }
 const v={...request,overrides:{...request.overrides},models:request.models.map(m=>({...m,input:{...m.input} as any}))};
 const hasStorage=request.models.some(m=>m.modelCode==='STORAGE');
 delete (v as Partial<CoupledRequest>).requestId;delete v.overrides.discountRate;delete v.overrides.operatingYears;if(v.statisticalBasis){v.statisticalBasis={...v.statisticalBasis};delete v.statisticalBasis.storageFirstReplacementYear;}
 v.models.sort((a,b)=>a.modelCode.localeCompare(b.modelCode));
 for(const m of v.models){
  delete m.input.requestId;
  if(residentStorageCapacityReusable(request)&&m.modelCode==='STORAGE')delete m.input.capacityKwh;
  if(m.modelCode==='PV'){delete m.input.installedCapacityKw;if(m.input.projection){m.input.projection={...m.input.projection};delete m.input.projection.operatingYears;if(hasStorage&&['1.2.0','1.3.0','1.4.0','1.5.0'].includes(request.contractVersion))delete m.input.projection.annualDegradationRatio;}}
  if(m.modelCode==='WIND'){delete m.input.capacityKw;if(m.input.lifecycle){m.input.lifecycle={...m.input.lifecycle};delete m.input.lifecycle.operatingYears;if(hasStorage)delete m.input.lifecycle.annualDegradationRatio;}}
  if(m.modelCode==='STORAGE'&&m.input.lifecycle){m.input.lifecycle={...m.input.lifecycle};delete m.input.lifecycle.operatingYears;if(['1.2.0','1.3.0','1.4.0','1.5.0'].includes(request.contractVersion))for(const key of ['cycleLife','cyclesPerPercent','replacementMode','sohThreshold'])delete m.input.lifecycle[key];}
 }
 return read(v as unknown as Record<string,unknown>);
}
/** Current-progress UI value only; uses the original exact compact qualification. */
export function readResidentAnnualCycles(envelope:any,context:CoupledContext,runIdentity:FinancialRequest['runIdentity']):string|undefined{
 if(!Array.isArray(envelope?.modelCodes)||envelope.modelCodes.length!==1||envelope.modelCodes[0]!=='STORAGE')return undefined;
 const facts=readResidentFinancialFacts(envelope,context);
 if(facts.runId!==runIdentity.runId||facts.inputSha256!==runIdentity.inputSha256)bad('KEY_METRICS_IDENTITY_INVALID');
 const storage=facts.projection.years[0]?.storage;if(!storage)return undefined;
 return q(storage.cyclesExact).text();
}
export function readResidentMetrics(value:any,request:FinancialRequest):CouplingMetricProgress{
 closed(value,['requestId','context','runIdentity','ledgerId','evaluationIdentity','evaluation','scopeCode','metrics',...(Object.hasOwn(value,'initialInvestment')?['initialInvestment']:[])]);
 if(value.requestId!==request.requestId||stable(value.context)!==stable(request.context)||stable(value.runIdentity)!==stable(request.runIdentity)||value.ledgerId!==request.ledger.ledgerId||stable(value.evaluation)!==stable(request.evaluation)||value.scopeCode!=='COMBINED'||! /^[a-f0-9]{64}$/.test(value.evaluationIdentity))bad('METRIC_IDENTITY_INVALID');
 closed(value.metrics,['projectIrr','equityIrr','projectPayback','equityPayback','projectNpv','equityNpv','projectDynamicPayback','equityDynamicPayback']);
 for(const metric of Object.values(value.metrics) as any[]){closed(metric,['value','status']);if(!['COMPLETE','MISSING','NOT_APPLICABLE','NOT_RECOVERED_WITHIN_HORIZON','NO_IRR','MULTIPLE_OR_AMBIGUOUS_IRR'].includes(metric.status)||(metric.value!==null&&(typeof metric.value!=='string'||! /^-?\d+(?:\.\d+)?$/.test(metric.value))))bad('METRIC_VALUE_INVALID');}
 return {requestId:value.requestId,runIdentity:value.runIdentity,ledgerId:value.ledgerId,evaluationIdentity:value.evaluationIdentity,metrics:value.metrics};
}

function closed(value:any,names:readonly string[]){if(!value||Array.isArray(value)||typeof value!=='object'||stable(Object.keys(value).sort())!==stable([...names].sort()))bad('FIELDS_INVALID');}

export function compactFinancialOptions(options:import('./couplingEconomics').CouplingFinancialOptions):import('./couplingEconomics').CouplingFinancialOptions{
 const {physicalRequest,...rest}=options;if(!physicalRequest)return rest;
 const storage=physicalRequest.models.find(m=>m.modelCode==='STORAGE');if(!storage){if(physicalRequest.models.length>=1&&physicalRequest.models.every(m=>['PV','WIND','CHARGING','DIESEL'].includes(m.modelCode)))return {...rest,physicalBinding:{context:structuredClone(physicalRequest.context),resourceReservations:[]}};bad('STORAGE_BINDING_MISSING');}if(storage.modelCode!=='STORAGE')bad('STORAGE_BINDING_MISSING');
 return {...rest,physicalBinding:{context:structuredClone(physicalRequest.context),resourceReservations:structuredClone(storage.input.resourceReservations??[])}};
}
export interface ResidentAssemblyRequest{envelope:unknown;context:CoupledContext;adoptions:Partial<Record<import('./couplingTypes').ModelCode,import('./couplingEconomics').CouplingEconomicAdoption>>;options:import('./couplingEconomics').CouplingFinancialOptions}
export function createResidentAssembler(){
 if(typeof Worker==='undefined')throw Error('COUPLED_RESIDENT_WORKER_UNAVAILABLE');
 const worker=new Worker(new URL('./couplingFinance.worker.ts',import.meta.url),{type:'module'});let next=0,closed=false;
 const pending=new Map<number,{resolve:(r:FinancialRequest)=>void;reject:(e:Error)=>void}>();
 worker.onmessage=(event:MessageEvent)=>{const reply=event.data,slot=pending.get(reply?.id);if(!slot)return;pending.delete(reply.id);if(reply.error)slot.reject(Error(reply.error));else slot.resolve(reply.result);};
 worker.onerror=()=>{for(const slot of pending.values())slot.reject(Error('COUPLED_RESIDENT_WORKER_FAILED'));pending.clear();};
 return {assemble(job:ResidentAssemblyRequest):Promise<FinancialRequest>{if(closed)return Promise.reject(Error('FORMAL_CANCELLED'));const id=++next;for(const slot of pending.values())slot.reject(Error('FORMAL_CANCELLED'));pending.clear();return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});worker.postMessage({id,job:{...job,options:compactFinancialOptions(job.options)}});});},cancel(){for(const slot of pending.values())slot.reject(Error('FORMAL_CANCELLED'));pending.clear();},close(){closed=true;worker.terminate();for(const slot of pending.values())slot.reject(Error('FORMAL_CANCELLED'));pending.clear();}};
}


export function readResidentKeyMetrics(envelope:any,request?:CoupledRequest):import('./couplingTypes').CoupledKeyMetrics|null{
 if(envelope?.format==='GENERIC_COUPLED_FACTS_V1'){
  if(!request||!Object.hasOwn(envelope,'metricMissingIndexes'))return null;const facts=readResidentFinancialFacts(envelope,request.context),missing=readGenericMetricMissing(envelope,envelope.modelCodes)!;
  if(facts.runId!==request.requestId)bad('KEY_METRICS_IDENTITY_INVALID');
  const confidence={physicalIdentity:{runId:facts.runId,inputSha256:facts.inputSha256},...confidenceKeyMetricsFromStatistics(facts,request,missing)};
  return {...projectKeyMetrics(facts,null,{},confidence),physicalGeneration:envelope.publicIdentity.generation,adoptionSha256:envelope.publicIdentity.adoptionSha256};
 }
 if(!Object.hasOwn(envelope,'keyMetrics'))return null;
 const s=envelope.keyMetrics;closed(s,['identity','physical','comparisons']);residentPolicyKey(s.identity);if(stable(s.identity)!==stable(envelope.publicIdentity))bad('KEY_METRICS_IDENTITY_INVALID');
 const names=['firstGenerationKwh','pvConsumptionRatio','dailyCycles','storageChargeKwh','storageDischargeKwh','confidenceRatio'];closed(s.physical,names);closed(s.comparisons,['pvIndependentConsumptionRatio','pvIndependentConfidenceRatio']);
 const validate=(cell:any,ratio=false,placeholder=false)=>{closed(cell,['value','status']);if(placeholder&&cell.status==='NOT_CALCULATED'){if(cell.value!==null)bad('KEY_METRICS_PLACEHOLDER_INVALID');return;}
  if(cell.status==='COMPLETE'){if(typeof cell.value!=='string'||cell.value.length>100||! /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(cell.value)||ratio&&Exact.of(cell.value).compare('1')>0)bad('KEY_METRICS_VALUE_INVALID');}
  else if(!['MISSING','NOT_APPLICABLE'].includes(cell.status)||cell.value!==null)bad('KEY_METRICS_VALUE_INVALID');};
 for(const name of names)validate(s.physical[name],name==='pvConsumptionRatio',name==='confidenceRatio');validate(s.comparisons.pvIndependentConsumptionRatio,true);validate(s.comparisons.pvIndependentConfidenceRatio,false,true);
 const missing={value:null,status:'MISSING'} as const;
 return {kind:'COUPLED_KEY_METRICS_V1',physicalIdentity:{runId:s.identity.requestId,inputSha256:s.identity.inputSha256},physicalGeneration:s.identity.generation,adoptionSha256:s.identity.adoptionSha256,financialIdentity:null,
 values:{...structuredClone(s.physical),totalInvestmentCny:missing,projectIrr:missing,equityIrr:missing,projectNpv:missing,projectDynamicPayback:missing},comparisons:{...structuredClone(s.comparisons),...(envelope.modelCodes?.includes('WIND')?{windIndependentConfidenceRatio:structuredClone(s.comparisons.pvIndependentConfidenceRatio)}:{})}};
}
export function mergeResidentKeyMetrics(envelope:any,progress:CouplingMetricProgress,investment:any,request?:CoupledRequest):import('./couplingTypes').CoupledKeyMetrics|null{
 const s=readResidentKeyMetrics(envelope,request);if(!s)return null;if(stable(s.physicalIdentity)!==stable(progress.runIdentity))bad('KEY_METRICS_IDENTITY_INVALID');
 if(investment!==undefined){closed(investment,['value','status']);if(investment.status==='COMPLETE'?(typeof investment.value!=='string'||! /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(investment.value)):(investment.status!=='MISSING'||investment.value!==null))bad('KEY_METRICS_INVESTMENT_INVALID');}
 return {...s,financialIdentity:{requestId:progress.requestId,ledgerId:progress.ledgerId,evaluationIdentity:progress.evaluationIdentity},values:{...s.values,totalInvestmentCny:investment??{value:null,status:'MISSING'},projectIrr:progress.metrics.projectIrr,equityIrr:progress.metrics.equityIrr,projectNpv:progress.metrics.projectNpv,projectDynamicPayback:progress.metrics.projectDynamicPayback}};
}
/** The finance engine exports these reporting inputs unchanged; no new cash rule. */
export function readResidentSupplementaryMetrics(envelope:any,request:CoupledRequest,financial:FinancialRequest):Pick<CouplingMetricProgress,'chargingFirstYear'|'generationHours'>{
 if(envelope?.format!=='GENERIC_COUPLED_FACTS_V1'||!Object.hasOwn(envelope,'metricMissingIndexes'))return {};
 const facts=readResidentFinancialFacts(envelope,request.context);if(facts.runId!==request.requestId||financial.runIdentity.runId!==facts.runId||financial.runIdentity.inputSha256!==facts.inputSha256||stable(financial.context)!==stable(request.context))bad('KEY_METRICS_IDENTITY_INVALID');
 const value:Pick<CouplingMetricProgress,'chargingFirstYear'|'generationHours'>={generationHours:renewableFactGenerationHours(facts,request)};
 if(envelope.modelCodes.includes('CHARGING'))value.chargingFirstYear=chargingFirstYearSummary(facts,{operatingAccounts:financial.ledger.accounts.filter(a=>a.reporting).map(a=>({scopeCode:a.scopeCode,...a.reporting!}))});
 return value;
}
