/** Separate worker for exact financial assembly; no persistence or main-run port. */
import {Exact}from './economicDecimal';
import {residentEligible}from './couplingResident';
import {buildCoupledFinancialRequest,buildCoupledFinancialRequestBatched}from './couplingEconomics';
import type {CoupledFinancialFacts,FinancialRequest}from './couplingTypes';
import type {AnalysisPreparation}from './couplingOptimization';
export async function assembleOptimizationFinance(job:AnalysisPreparation&{facts:CoupledFinancialFacts}):Promise<FinancialRequest>{
 const adoptions=job.adoptions;
 for(const a of Object.values(adoptions)){const q=a?.materialQuote?.exactAmount;if(q&&!(q instanceof Exact)){const raw=q as unknown as{n:bigint;d:bigint};if(typeof raw.n!=='bigint'||typeof raw.d!=='bigint'||raw.d<=0n)throw Error('OPTIMIZATION_QUOTE_INVALID');a!.materialQuote!.exactAmount=Exact.ratio({numerator:String(raw.n),denominator:String(raw.d)});}}
 const options={...job.options,requestId:crypto.randomUUID(),physicalRequest:job.request};
 // Physical residency includes single models; only its two-model combinations
 // qualify for the existing batch financial adapter.
 const qualified=job.request.models.length===2&&residentEligible(job.request);
 return qualified?buildCoupledFinancialRequestBatched(job.facts,adoptions,options,undefined,{aggregateSums:true,reuseQuantities:false}):buildCoupledFinancialRequest(job.facts,adoptions,options);
}
if(typeof document==='undefined'){
 const realm=globalThis as unknown as{onmessage:((e:MessageEvent<any>)=>void)|null;postMessage(v:unknown):void};
 realm.onmessage=async e=>{try{realm.postMessage({id:e.data.id,result:await assembleOptimizationFinance(e.data.job)});}catch(error){realm.postMessage({id:e.data.id,error:error instanceof Error?error.message:'OPTIMIZATION_ASSEMBLY_FAILED'});}};
}
