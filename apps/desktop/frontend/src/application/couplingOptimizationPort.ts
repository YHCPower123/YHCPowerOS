import {createOptimizationPluginPort}from '../infrastructure/optimizationPluginBridge';
import type {CoupledRequest,CoupledFinancialFacts,FinancialRequest,FinancialView}from './couplingTypes';
import {readResidentMetrics}from './couplingResident';
import type {CouplingMetricProgress}from './couplingResident';
type Invoke=(command:string,args?:Record<string,unknown>)=>Promise<unknown>;
export interface OptimizationMetrics extends CouplingMetricProgress{marketMetrics:FinancialView['metrics']}
export interface OptimizationPort{open(countryCode:string):Promise<string>;physical(sessionId:string,generation:number,request:CoupledRequest):Promise<CoupledFinancialFacts>;finance(sessionId:string,generation:number,request:FinancialRequest,financialBinding?:unknown):Promise<OptimizationMetrics>;dispose(sessionId:string):Promise<void>}
export function createOptimizationPort(invoke:Invoke):OptimizationPort{
 const call=(action:string,payload:Record<string,unknown>)=>invoke('execute_coupling_optimization',{action,payload});
 return {async open(countryCode){const current=await createOptimizationPluginPort(invoke).current(countryCode);const record=current.items[0];if(current.status!=='PUBLISHED'||!record)throw Error('寻优分析暂未开放。');const v=await call('open',{countryCode,pluginReleaseId:record.releaseId,pluginSha256:record.contentSha256})as any;if(!v||Object.keys(v).join()!=='sessionId'||typeof v.sessionId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v.sessionId))throw Error('OPTIMIZATION_SESSION_INVALID');return v.sessionId;},
  async physical(sessionId,generation,request){const f=await call('physical',{sessionId,generation,request})as CoupledFinancialFacts;
   if(!f||Object.keys(f).sort().join('|')!=='context|inputSha256|models|projection|requestId|runId'||f.requestId!==request.requestId||f.runId!==request.requestId||Object.keys(f.context??{}).sort().join()!==Object.keys(request.context).sort().join()||Object.entries(request.context).some(([key,value])=>f.context[key as keyof typeof f.context]!==value)||! /^[a-f0-9]{64}$/.test(f.inputSha256)||f.projection?.operatingYears!==request.overrides.operatingYears||f.projection.years.length!==f.projection.operatingYears||f.models.map(m=>m.modelCode).sort().join()!==request.models.map(m=>m.modelCode).sort().join())throw Error('OPTIMIZATION_FACT_IDENTITY_INVALID');return f;},
  async finance(sessionId,generation,request,financialBinding){const raw=await call('finance',{sessionId,generation,request,...(financialBinding?{financialBinding}:{})});if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('OPTIMIZATION_FINANCE_RESPONSE_INVALID');const {marketMetrics,...investor}=raw as Record<string,unknown>,qualified=readResidentMetrics(investor,request),market=readResidentMetrics({...investor,metrics:marketMetrics},request);return {...qualified,marketMetrics:market.metrics};},
  async dispose(sessionId){await call('dispose',{sessionId});}};
}
