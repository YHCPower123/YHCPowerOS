import {it,expect,vi}from'vitest';
import {readFileSync}from'node:fs';
import {CouplingWorkflow}from'./couplingWorkflow';
import {Exact}from'./economicDecimal';
import {join}from'node:path';
import {compiledPolicy}from'./couplingResident';
import {confidenceKeyMetrics,couplingFailureMessage}from'./couplingProjection';

it('explains the missing published financial capability when a new project has no adopted rule',()=>{
 expect(couplingFailureMessage(null,Error('FINANCIAL_CAPABILITY_REQUIRED')))
  .toContain('财务测算规则');
});
it.runIf(!!process.env.YHC_GENERIC_PREWARM_ARCHIVE).each(['matching','different'] as const)('presents exact current confidence with %s statistical classification and cancels obsolete details',async(classification)=>{
 const path=classification==='matching'?process.env.YHC_GENERIC_PREWARM_ARCHIVE!:join(process.env.YHC_GENERIC_COUPLED_FIXTURES!,'coupled-performance-ui-isolated-v1/frozen/before-return.archive.json');
 const a=JSON.parse(readFileSync(path,'utf8')),pair=a.calculation.selection.actual,w=a.content.couplingWorkspace;
 const physics=a.calculation.records[pair.physicalRequestId],finance=a.calculation.records[pair.financeRequestId],request=physics.boundRequest.payload,full=physics.result,financial=finance.boundRequest.payload,fullFinance=finance.result;
 const data=JSON.parse(readFileSync(join(process.env.YHC_GENERIC_COUPLED_FIXTURES!,'finance-fixtures.json'),'utf8'),(_k,v)=>v&&Object.keys(v).length===1&&v.$bigint!==undefined?BigInt(v.$bigint):v);
 for(const a of Object.values(data.adoptions)as any[]){const q=a.materialQuote?.exactAmount;if(q)a.materialQuote.exactAmount=Exact.ratio({numerator:String(q.n),denominator:String(q.d)});}
 const built={adoptions:Object.fromEntries(request.models.map((m:any)=>[m.modelCode,data.adoptions[m.modelCode]])),financeOptions:data.options};
 const calls:string[]=[];const ids=vi.spyOn(crypto,'randomUUID').mockReturnValueOnce(request.requestId).mockReturnValue(financial.requestId);
 const resident={call:vi.fn(async(action:string,p:any)=>{
  if(action==='prepare')return{sessionId:'00000000-0000-4000-8000-000000009998'};
  if(action==='delta'){
   const identity={requestId:p.requestId,inputSha256:full.inputSha256,adoptionSha256:'b'.repeat(64),generation:p.generation,policy:compiledPolicy.policy,guardPlaces:12,mode:'SP'};
   return{format:'GENERIC_COUPLED_FACTS_V1',identity,publicIdentity:identity,numericPolicy:compiledPolicy,modelCodes:full.models.map((m:any)=>m.modelCode),metricMissingIndexes:Object.fromEntries(full.models.filter((m:any)=>['PV','WIND'].includes(m.modelCode)).map((m:any)=>[m.modelCode,m.physical.missingIndexes])),facts:{requestId:p.requestId,runId:p.requestId,inputSha256:full.inputSha256,context:full.context,models:full.models.map((m:any)=>({modelCode:m.modelCode})),projection:{operatingYears:full.projection.operatingYears,years:full.projection.years}}};
  }
  if(action==='finance')return Object.fromEntries([...['requestId','context','runIdentity','ledgerId','evaluationIdentity','evaluation'].map(k=>[k,fullFinance[k]]),['scopeCode','COMBINED'],['metrics',fullFinance.views.find((v:any)=>v.scopeCode==='COMBINED').metrics]]);
  if(action==='readFull'){calls.push('full:'+p.role);return p.role==='physical'?full:fullFinance;}
  if(action==='cancel'||action==='dispose')return{};
  throw Error('Unexpected operation');
 })};
 const assembler={assemble:async()=>financial,cancel:()=>{},close:()=>{}};
 const workflow=new CouplingWorkflow({calculate:async()=>{throw Error('Legacy forbidden');},cancel:async()=>{}}as any,resident as any,()=>assembler as any);
 try{
  const expected=confidenceKeyMetrics(full,request);expect(expected.confidenceRatio.status).toBe('COMPLETE');
  const value=await workflow.run(request,built.adoptions,{...built.financeOptions,evaluation:financial.evaluation,includeBaselines:false},undefined,progress=>{calls.push('metrics');expect(progress.keyMetrics).not.toBeNull();expect(progress.keyMetrics!.values.confidenceRatio).toEqual(expected.confidenceRatio);workflow.cancelForEdit('FINANCE');});
  expect(value).toBeNull();expect(calls).toEqual(classification==='matching'?['metrics']:['full:physical','metrics']);expect(workflow.value).toBeNull();
 }finally{workflow.dispose();ids.mockRestore();}
},30000);
