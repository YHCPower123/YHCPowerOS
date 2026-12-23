/** Dedicated serial assembly realm; original Exact methods never change in UI. */
import {readResidentFinancialFacts,withResidentExactLiterals,compactFinancialOptions,type ResidentAssemblyRequest} from './couplingResident';
import {buildCoupledFinancialRequest,buildCoupledFinancialRequestBatched} from './couplingEconomics';
import {Exact} from './economicDecimal';
import type {FinancialRequest} from './couplingTypes';
export async function assembleResidentFinancialRequest(job:ResidentAssemblyRequest):Promise<FinancialRequest>{
 const facts=readResidentFinancialFacts(job.envelope,job.context);
 // Structured clone deliberately strips prototypes. Restore only the declared
 // quote amount, in this worker realm; never patch objects in the UI thread.
 const adoptions={...job.adoptions};
 for(const code of Object.keys(adoptions) as (keyof typeof adoptions)[]){const a=adoptions[code];if(!a?.materialQuote?.exactAmount)continue;
  const q=a.materialQuote.exactAmount;if(q instanceof Exact)continue;
  const raw=q as unknown as {n:bigint;d:bigint};
  if(Object.keys(raw).sort().join('|')!=='d|n'||typeof raw.n!=='bigint'||typeof raw.d!=='bigint'||raw.d<=0n)throw Error('COUPLED_RESIDENT_QUOTE_INVALID');
  adoptions[code]={...a,materialQuote:{...a.materialQuote,exactAmount:Exact.ratio({numerator:String(raw.n),denominator:String(raw.d)})}};
 }
 // Residency also supports actual single models; batch assembly remains limited
 // to its original two-model scope. The reader above owns allowed model codes.
 const single=(job.envelope as any)?.format==='GENERIC_COUPLED_FACTS_V1'||facts.context.countryCode==='CN'&&facts.context.projectType==='COMMERCIAL_INDUSTRIAL'&&facts.models.length===1;
 const options=compactFinancialOptions(job.options);
 const {value}=await withResidentExactLiterals(()=>single?buildCoupledFinancialRequest(facts,adoptions,options):buildCoupledFinancialRequestBatched(facts,adoptions,options,undefined,{aggregateSums:true,reuseQuantities:false}),facts);
 return value;
}
if(typeof document==='undefined'){
 const realm=globalThis as unknown as {onmessage:((e:MessageEvent<{id:number;job:ResidentAssemblyRequest}>)=>void)|null;postMessage(value:unknown):void};
 let running=false,latest=0,queued:{id:number;job:ResidentAssemblyRequest}|null=null;
 async function pump(){if(running)return;running=true;try{while(queued){const current=queued;queued=null;try{const result=await assembleResidentFinancialRequest(current.job);if(current.id===latest)realm.postMessage({id:current.id,result});}catch(error){if(current.id===latest)realm.postMessage({id:current.id,error:error instanceof Error?error.message:'COUPLED_RESIDENT_WORKER_FAILED'});}}}finally{running=false;}}
 realm.onmessage=event=>{const value=event.data;if(!value||!Number.isSafeInteger(value.id)||value.id<=latest)return;latest=value.id;queued=value;void pump();};
}
