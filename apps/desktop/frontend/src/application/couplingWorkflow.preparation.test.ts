import {beforeEach,expect,it,vi} from 'vitest';
import {CouplingWorkflow} from './couplingWorkflow';

// Only the order of preparation, run and disposal is under test here. The
// eligibility, key and financial rules keep their own tests.
vi.mock('./couplingResident',async original=>({...await original<Record<string,unknown>>(),residentEligible:()=>true,residentPrewarmEligible:()=>true,
 genericResident:()=>true,residentModelCapacities:()=>({PV:'1'}),residentAssetKey:async(r:any)=>'asset-'+r.models[0].input.tilt}));
vi.mock('./couplingEconomics',async original=>({...await original<Record<string,unknown>>(),preflightCoupledFinance:()=>{}}));

const request=(tilt:string)=>({contractVersion:'1.5.0',requestId:crypto.randomUUID(),context:{countryCode:'CN',projectType:'COMMERCIAL_INDUSTRIAL'},overrides:{},profile:null,
 models:[{modelCode:'PV',input:{requestId:crypto.randomUUID(),tilt,installedCapacityKw:'1'}},{modelCode:'STORAGE',input:{capacityKwh:'1'}}]}) as any;
const options={evaluation:{operatingYears:25,discountRate:'0.08'}} as any;
let calls:string[],prepares:{resolve:(v:unknown)=>void;reject:(e:unknown)=>void}[];
let workflow:CouplingWorkflow;
beforeEach(()=>{
 calls=[];prepares=[];
 const resident={call:vi.fn(async(action:string,p:any)=>{
  calls.push(action==='delta'?'delta:'+p.sessionId:action);
  if(action==='prepare')return new Promise((resolve,reject)=>prepares.push({resolve,reject}));
  if(action==='delta')throw Error('STOP_AFTER_DELTA');return {};
 })};
 workflow=new CouplingWorkflow({calculate:vi.fn(),cancel:async()=>{calls.push('cancel-prepare');}} as any,resident as any,()=>({assemble:vi.fn(),cancel:()=>{},close:()=>{}}) as any);
});
const started=(n:number)=>vi.waitFor(()=>expect(prepares).toHaveLength(n));

it('joins the preparation started while the same edit was still being saved',async()=>{
 const warming=workflow.warm(request('20'));await started(1);
 workflow.cancelForEdit('PHYSICAL',true);
 const run=workflow.run(request('20'),{},options).catch(e=>e.message);
 await new Promise(resolve=>setTimeout(resolve,20));prepares[0]!.resolve({sessionId:'s1'});
 expect(await run).toBe('STOP_AFTER_DELTA');await warming;
 expect(calls).toEqual(['prepare','delta:s1']);
});
it('prepares again when the background preparation belonged to a retired save',async()=>{
 void workflow.warm(request('20'));await started(1);
 const run=workflow.run(request('20'),{},options).catch(e=>e.message);
 await new Promise(resolve=>setTimeout(resolve,20));prepares[0]!.reject(Error('PROJECT_RUN_STALE'));
 await started(2);prepares[1]!.resolve({sessionId:'s2'});
 expect(await run).toBe('STOP_AFTER_DELTA');expect(calls).toEqual(['prepare','prepare','delta:s2']);
});
it('never calculates on a preparation made for other inputs',async()=>{
 void workflow.warm(request('20'));await started(1);
 workflow.cancelForEdit('PHYSICAL',true);
 const run=workflow.run(request('21'),{},options).catch(e=>e.message);
 await started(2);prepares[0]!.resolve({sessionId:'old'});prepares[1]!.resolve({sessionId:'new'});
 expect(await run).toBe('STOP_AFTER_DELTA');
 expect(calls.filter(c=>c.startsWith('delta'))).toEqual(['delta:new']);expect(calls).toContain('cancel-prepare');
});
it('keeps the preparation of a started run when only a financial value changes',async()=>{
 void workflow.warm(request('20'));await started(1);
 void workflow.run(request('20'),{},options).catch(()=>{});await new Promise(resolve=>setTimeout(resolve,20));
 workflow.cancelForEdit('FINANCE');
 expect(calls).toEqual(['prepare']);
});
it('retires an unused background preparation at the next edit',async()=>{
 void workflow.warm(request('20'));await started(1);
 workflow.cancelForEdit('PHYSICAL');expect(calls).toContain('cancel-prepare');
});
