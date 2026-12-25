import schema from '../../../../../contracts/financial-statements/v1/schema.json';
import type {FinancialRequest,FinancialResult} from './financialTypes';
import type {FinancialAdoption,FinancialBinding} from './financialCapability';
import {checkFinancialAdoption} from './financialCapability';
function sameReporting(a:unknown,b:unknown):boolean{
 if(a===b)return true;if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const left=a as Record<string,unknown>,right=b as Record<string,unknown>,keys=Object.keys(left);return keys.length===Object.keys(right).length&&keys.every(k=>Object.hasOwn(right,k)&&sameReporting(left[k],right[k]));
}
function freezeFinancialTree<T>(v:T):T{if(v&&typeof v==='object'&&!Object.isFrozen(v)){Object.freeze(v);for(const c of Object.values(v))freezeFinancialTree(c);}return v;}
export function qualifyFinancialResult(value:unknown,request:FinancialRequest,owned=false):FinancialResult{
 if(value===null||typeof value!=='object'||Array.isArray(value))throw Error('COUPLING_FINANCE_RESPONSE_INVALID');
 const v=value as FinancialResult;
 const reporting=request.ledger.accounts.filter(a=>a.reporting).map(a=>({scopeCode:a.scopeCode,...a.reporting!}));
 const keys=['contractVersion','methodVersion','requestId','context','runIdentity','ledgerId','evaluationIdentity','evaluation','views','eliminations','warnings',...(reporting.length?['operatingAccounts']:[]),...(Object.hasOwn(v,'cashViews')?['cashViews']:[])];
 if(reporting.length&&!sameReporting(v.operatingAccounts,reporting))throw Error('COUPLING_FINANCE_RESPONSE_INVALID');
 if(Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k))||v.contractVersion!=='1.0.0'||v.methodVersion!=='MODEL_FINANCIAL_STATEMENTS_V1'
  ||v.requestId!==request.requestId||v.ledgerId!==request.ledger.ledgerId||v.runIdentity?.runId!==request.runIdentity.runId||v.runIdentity?.inputSha256!==request.runIdentity.inputSha256
  ||v.evaluation?.operatingYears!==request.evaluation.operatingYears||v.evaluation?.discountRate!==request.evaluation.discountRate
  ||!v.context||(['scope','countryCode','projectType','sessionId'] as const).some(k=>v.context[k]!==request.context[k])
  ||typeof v.evaluationIdentity!=='string'||! /^(?:[a-f0-9]){64}$/.test(v.evaluationIdentity)||!Array.isArray(v.views)||!Array.isArray(v.eliminations)||!Array.isArray(v.warnings))throw Error('COUPLING_FINANCE_RESPONSE_INVALID');
 const scopes=['COMBINED',...request.ledger.accounts.map(a=>a.scopeCode)];
 if(v.views.length!==scopes.length||new Set(v.views.map(x=>x.scopeCode)).size!==scopes.length||v.views.some(x=>!scopes.includes(x.scopeCode)))throw Error('COUPLING_FINANCE_RESPONSE_INVALID');
 if(Object.hasOwn(v,'cashViews'))validateCashViews(v,scopes,request.evaluation.operatingYears);
 return owned?freezeFinancialTree(v):structuredClone(v);
}

export class FinancialWorkflow{
 async evaluate(request:FinancialRequest,adoption:FinancialAdoption|undefined,execute:(request:FinancialRequest,binding?:FinancialBinding)=>Promise<unknown>,current:()=>boolean=()=>true,signal?:AbortSignal):Promise<FinancialResult|null>{
  if(signal?.aborted||!current())return null;
  if(adoption){checkFinancialAdoption(adoption,request.context.countryCode);const tiers=adoption.rule.configuration.parameters.tiers;for(const a of request.ledger.accounts)if(a.taxes.projectTierOverride!==true&&!sameFinancialTiers(a.taxes.tiers,tiers))throw Error('国家税率与本次财务输入不一致，请重新采用参数。');}
  const result=await execute(request,adoption?.binding);if(signal?.aborted||!current())return null;const qualified=qualifyFinancialResult(result,request);rememberFinancialSession(request,qualified,adoption);return qualified;
 }
}

export function sameFinancialTiers(a:FinancialRequest['ledger']['accounts'][number]['taxes']['tiers'],b:typeof a){return (['LOW','MIDDLE','HIGH'] as const).every(t=>Object.keys(b[t]).every(k=>a[t][k as keyof typeof a[typeof t]]===b[t][k as keyof typeof b[typeof t]]));}
export interface FinancialSession{request:FinancialRequest;result:FinancialResult;adoption?:FinancialAdoption}
const recent:FinancialSession[]=[];
const requests=new WeakMap<FinancialResult,FinancialRequest>();
export const financialRequest=(result:FinancialResult)=>requests.get(result);
export function rememberFinancialSession(request:FinancialRequest,result:FinancialResult,adoption?:FinancialAdoption){
 requests.set(result,request);
 const index=recent.findIndex(s=>s.result.ledgerId===result.ledgerId);if(index>=0)recent.splice(index,1);
 recent.unshift(freezeFinancialTree(structuredClone({request,result,...(adoption?{adoption}:{})})));recent.splice(10);
}
export function recentFinancialSessions():readonly FinancialSession[]{return [...recent];}

function validateCashViews(result:FinancialResult,scopes:string[],years:number){
 const bad=():never=>{throw Error('COUPLING_FINANCE_RESPONSE_INVALID');};
 const shape=(v:any,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
 const scalar=(c:any,kind='amount')=>{if(!shape(c,['value','status']))return false;const statuses=['COMPLETE','MISSING','NOT_APPLICABLE',...(kind==='irr'?['NO_IRR','MULTIPLE_OR_AMBIGUOUS_IRR']:kind==='payback'?['NOT_RECOVERED_WITHIN_HORIZON']:[])];return statuses.includes(c.status)&&(c.status==='COMPLETE'?typeof c.value==='string'&&/^-?\d+(\.\d+)?$/.test(c.value):c.value===null);};
 const metrics=['projectIrr','equityIrr','projectPayback','equityPayback','projectNpv','equityNpv','projectDynamicPayback','equityDynamicPayback'];
 const vs=result.cashViews;if(!Array.isArray(vs)||vs.length!==scopes.length||new Set(vs.map(v=>v.scopeCode)).size!==scopes.length)bad();
 for(const v of vs!){
  if(!shape(v,['scopeCode','status','tables','metrics'])||!scopes.includes(v.scopeCode)||!Array.isArray(v.tables)||v.tables.length!==1||!shape(v.metrics,metrics))bad();
  let missing=false;const lines:Record<string,any[]>={};
  for(const [i,t]of v.tables.entries()){
   const meta=schema['x-financial-cash-master'][i]!;if(!shape(t,['sectionId','label','rows'])||t.sectionId!==meta.sectionId||t.label!==meta.label||!Array.isArray(t.rows)||t.rows.length!==meta.rows.length)bad();
   for(const [j,r]of t.rows.entries()){const m=meta.rows[j]!;if(!shape(r,['lineId','label','unit','cells'])||r.lineId!==m.lineId||r.label!==m.label||r.unit!==m.unit||!Array.isArray(r.cells)||r.cells.length!==years+1||r.cells.some(c=>!scalar(c,r.lineId.endsWith('_irr')?'irr':r.lineId.endsWith('_payback')?'payback':'amount')))bad();missing||=r.cells.some(c=>c.status==='MISSING');lines[r.lineId]=r.cells;}
  }
  for(const [k,c]of Object.entries(v.metrics)){if(!scalar(c,k.endsWith('Irr')?'irr':k.endsWith('Payback')?'payback':'amount'))bad();missing||=c.status==='MISSING';}
  for(const [line,k]of Object.entries({project_irr:'projectIrr',equity_irr:'equityIrr',project_npv:'projectNpv',project_payback:'projectPayback',equity_payback:'equityPayback'})){if(!sameReporting(lines['cash.'+line]?.at(-1),v.metrics[k as keyof typeof v.metrics]))bad();}
  for(const p of ['project','equity']as const){if(!sameReporting(v.metrics[p+'DynamicPayback' as keyof typeof v.metrics],v.metrics[p+'Payback' as keyof typeof v.metrics])||!sameReporting(v.metrics[p+'Npv' as keyof typeof v.metrics],lines['cash.'+p+'_cumulative']?.at(-1)))bad();}
  if(v.status!==(missing?'INCOMPLETE':'COMPLETE'))bad();
 }
}
