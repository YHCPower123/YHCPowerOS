import {invokeDesktopCommand} from './desktopBridge';
import {isWebEdition} from '../application/webEdition';
import {isUuid} from '../application/simulationPresets';
import {validateCompiledPolicy,type CouplingResidentPort,type ResidentAction} from '../application/couplingResident';
type Invoke=(command:string,args?:Record<string,unknown>)=>Promise<unknown>;
const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function invalid():never{throw Error('COUPLED_RESIDENT_REQUEST_INVALID');}
function closed(v:Record<string,unknown>,keys:string){if(!v||Object.keys(v).sort().join('|')!==keys.split(' ').sort().join('|'))invalid();}
function annualParameters(value:unknown){
 const a=value as Record<string,unknown>;closed(a,'pvAnnualDegradationRatio storageLifecycle');
 const ratio=(v:unknown)=>typeof v==='string'&&/^(?:0(?:\.\d{1,12})?|1(?:\.0{1,12})?)$/.test(v);
 const positive=(v:unknown)=>typeof v==='string'&&v.length<=40&&/^\d+(?:\.\d+)?$/.test(v)&&/[1-9]/.test(v);
 if(a.pvAnnualDegradationRatio!==null&&(!ratio(a.pvAnnualDegradationRatio)||String(a.pvAnnualDegradationRatio).startsWith('1')))invalid();
 const life=a.storageLifecycle as Record<string,unknown>;closed(life,'cycleLife cyclesPerPercent replacementMode sohThreshold'+(Object.hasOwn(life,'firstReplacementYear')?' firstReplacementYear':''));
 if(Object.hasOwn(life,'firstReplacementYear')&&(!Number.isSafeInteger(life.firstReplacementYear)||Number(life.firstReplacementYear)<2||Number(life.firstReplacementYear)>100))invalid();
 if(!positive(life.cycleLife)||!positive(life.cyclesPerPercent)||!positive(life.sohThreshold)||!ratio(life.sohThreshold)||!['SOH_THRESHOLD','CUMULATIVE_EFC'].includes(String(life.replacementMode)))invalid();
}
function resultScope(payload:Record<string,unknown>):string{if(!Object.hasOwn(payload,'resultScope')&&!Object.hasOwn(payload,'parentGeneration'))return '';if(!['COMBINED','BASELINE_PV','BASELINE_WIND','BASELINE_STORAGE','BASELINE_DIESEL','BASELINE_CHARGING'].includes(String(payload.resultScope)))invalid();generation(payload.parentGeneration);return ' resultScope parentGeneration';}
function generation(v:unknown){if(!Number.isSafeInteger(v)||Number(v)<1)invalid();}
export function createCouplingResidentPort(token?:()=>string|null,invoke:Invoke=invokeDesktopCommand):CouplingResidentPort{
 // A browser cannot load the compiled library that a kept single-model session needs.
 return {...(isWebEdition()?{supports:(request:{models:unknown[]})=>request.models.length>1}:{}),async call<T>(action:ResidentAction,payload:Record<string,unknown>):Promise<T>{
  if(action==='prepare'){
   closed(payload,'request adoptionSha256');const r=payload.request as Record<string,unknown>;
   if(!r||!['1.1.0','1.2.0','1.3.0','1.4.0','1.5.0'].includes(String(r.contractVersion))||!isUuid(r.requestId)||!hash(payload.adoptionSha256))invalid();validateCompiledPolicy(r.numericPolicy);
   if(['1.3.0','1.4.0','1.5.0'].includes(String(r.contractVersion))){
    const limits=r.monthlyGridImportLimitKw as Record<string,unknown>,axis=r.timestamps;
    if(!Array.isArray(axis)||axis.length!==8760||!limits||typeof limits!=='object'||Array.isArray(limits))invalid();
    const months=[...new Set(axis.map(t=>typeof t==='string'?t.slice(0,7):''))].sort();
    if(months.length!==12||Object.keys(limits).sort().join('|')!==months.join('|')||Object.values(limits).some(v=>typeof v!=='string'||!/^(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/.test(v)))invalid();
   }
   if(['1.2.0','1.3.0','1.4.0','1.5.0'].includes(String(r.contractVersion))){const basis=r.statisticalBasis as Record<string,unknown>;closed(basis,'methodVersion classification'+(Object.hasOwn(basis,'storageFirstReplacementYear')?' storageFirstReplacementYear':'')+(r.contractVersion==='1.5.0'&&Object.hasOwn(basis,'billingClassification')?' billingClassification':''));if(Object.hasOwn(basis,'storageFirstReplacementYear')&&(!Number.isSafeInteger(basis.storageFirstReplacementYear)||Number(basis.storageFirstReplacementYear)<2||Number(basis.storageFirstReplacementYear)>100))invalid();if(basis.methodVersion!=='FIRST_YEAR_BAND_STATISTICS_V1')invalid();}
  }else{
   if(!isUuid(payload.sessionId))invalid();
   if(action==='delta'){closed(payload,'sessionId generation requestId delta');generation(payload.generation);if(!isUuid(payload.requestId))invalid();const d=payload.delta as Record<string,unknown>;if(Object.hasOwn(d,'modelCapacities')){closed(d,'modelCapacities operatingYears');const c=d.modelCapacities as Record<string,unknown>;if(!c||Array.isArray(c)||typeof c!=='object'||Object.keys(c).length>3||Object.entries(c).some(([k,v])=>!['PV','WIND','STORAGE'].includes(k)||typeof v!=='string'||v.length>49||!/^(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/.test(v)||!/[1-9]/.test(v))||!Number.isSafeInteger(d.operatingYears)||Number(d.operatingYears)<1||Number(d.operatingYears)>100)invalid();}else{closed(d,['installedCapacityKw',...(Object.hasOwn(d,'operatingYears')?['operatingYears']:[]),...(Object.hasOwn(d,'annualParameters')?['annualParameters']:[])].join(' '));if(Object.hasOwn(d,'annualParameters'))annualParameters(d.annualParameters);if(Object.hasOwn(d,'operatingYears')&&(!Number.isSafeInteger(d.operatingYears)||Number(d.operatingYears)<1||Number(d.operatingYears)>100))invalid();if(typeof d.installedCapacityKw!=='string'||d.installedCapacityKw.length>49||! /^(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/.test(d.installedCapacityKw)||!/[1-9]/.test(d.installedCapacityKw))invalid();}}
   else if(action==='baseline'){closed(payload,'sessionId parentGeneration generation modelCode requestId');generation(payload.generation);generation(payload.parentGeneration);if(Number(payload.generation)<=Number(payload.parentGeneration)||!['PV','WIND','STORAGE','DIESEL','CHARGING'].includes(String(payload.modelCode))||!isUuid(payload.requestId))invalid();}
   else if(action==='finance'){closed(payload,'sessionId generation request'+resultScope(payload)+(payload.financialBinding?' financialBinding':''));generation(payload.generation);if(!isUuid((payload.request as Record<string,unknown>)?.requestId))invalid();}
   else if(action==='readFull'){closed(payload,'sessionId generation role'+resultScope(payload));generation(payload.generation);if(payload.role!=='physical'&&payload.role!=='finance')invalid();}
   else if(action==='cancel'){closed(payload,'sessionId generation scope');generation(payload.generation);if(!['ALL','PHYSICAL','FINANCE'].includes(String(payload.scope)))invalid();}
   else if(action==='dispose')closed(payload,'sessionId');
   else invalid();
  }
  let projectRunToken:string|undefined;
  if(token&&action!=='cancel'&&action!=='dispose'){const value=token();if(!isUuid(value))throw Error('PROJECT_RUN_REQUIRED');projectRunToken=value;}
  const result=await invoke('execute_coupled_resident',{action,payload,...(projectRunToken?{projectRunToken}:{})});
  if(action==='prepare'&&(!result||typeof result!=='object'||!isUuid((result as Record<string,unknown>).sessionId)))throw Error('COUPLED_RESIDENT_RESPONSE_INVALID');
  return result as T;
 }};
}
