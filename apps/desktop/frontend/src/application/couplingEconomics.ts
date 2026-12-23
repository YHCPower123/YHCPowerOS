import type {FinancialOperatingLine,FinancialOperatingYear} from './financialTypes';
import {storageIncomeTreatments} from './storageEconomicSettlement';
import {storageCooperationFromProfile,settleStorageCooperation} from './storageCooperation';
import {annualSettlementProfile} from './couplingAnnualSettlement';
import {Exact,economicSum} from './economicDecimal';
import {sha256Data} from './projectWorkflow';
import {economicGet,parseEconomicProfiles,type EconomicProfile} from './modelEconomicDefaults';
import {PreparationSum,pvExportMonth,settleModelEconomics,chargingBillElectricityCharge,type EconomicBasis,type EconomicLine,type PreparedPvEconomics,type PreparedChargingEconomics,type PreparedDieselEconomics,type PvExportSettlementOptions} from './modelEconomicSettlement';
import {settleStorageOperations,storageResourceReservations,type StorageEconomicOptions} from './storageEconomicSettlement';
import {residentialMonthlySaving,type PvResidentialReference} from './pvResidentialEconomics';
import {CouplingInputError} from './couplingValidation';
import type {CommonFinancialInput,CoupledRequest,CoupledResult,CoupledFinancialFacts,CoupledProjectionMonth,CoupledProjectionYear,CoupledValuedFlow,ModelCode,FinancialAccount,FinancialRequest,FinancialYear,InternalTransaction,WorkingCapitalParameters} from './couplingTypes';

/** Adopted business inputs only. No current-data lookup or persistent cache here. */
export interface CouplingEconomicAdoption {
 chargingBillPrices?:Record<string,(string|null)[]>;
 profile:EconomicProfile;capacityBaseUnits:string;workingCapital:WorkingCapitalParameters;
 workingCapitalBases?:Record<number,FinancialYear['workingCapitalBases']>;
 materialQuote?:EconomicBasis['materialQuote'];exportSettlement?:PvExportSettlementOptions;
 exportFlatCnyPerKwh?:string|null;renewableStoragePriceCnyPerKwh?:string|null;storageOptions?:StorageEconomicOptions;
 replacementInputVatCny?:Record<number,string|null>;
 carbon?:{factorKgCo2PerKwh:string|null;priceCnyPerTonne:string|null};
}
export interface CouplingFinancialOptions {
 financial?:import('./financialCapability').FinancialAdoption;requestId:string;evaluation:FinancialRequest['evaluation'];common?:FinancialAccount;
 physicalRequest?:CoupledRequest;
 physicalBinding?:{context:CoupledRequest['context'];resourceReservations:ReturnType<typeof storageResourceReservations>};
 residential?:PvResidentialReference;sourceAllocation?:'WIND_FIRST'|'PV_FIRST'|'BALANCED';
}
/** Only result-independent checks belong here. Missing amounts stay missing;
 * valid physical analysis must not depend on a complete financial profile. */
export function preflightCoupledFinance(models:readonly ModelCode[],adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>,options:Pick<CouplingFinancialOptions,'evaluation'|'common'>,projectType:CoupledRequest['context']['projectType']){
 const n=options.evaluation.operatingYears,rate=options.evaluation.discountRate;
 if(!Number.isSafeInteger(n)||n<1||typeof rate!=='string'||Exact.of(rate).compare('0')<0||Exact.of(rate).compare('1')>0)throw Error('COUPLED_FINANCE_PERIOD_INVALID');
 if(new Set(models).size!==models.length||Object.keys(adoptions).length!==models.length||models.some(c=>!adoptions[c]))throw Error('COUPLED_FINANCE_SCOPE_INVALID');
 for(const model of models){
  const a=adoptions[model]!;parseEconomicProfiles({[projectType]:a.profile});Exact.of(a.capacityBaseUnits);
  const ratio=economicGet(a.profile,'financing.loanRatio'),term=economicGet(a.profile,'financing.loanYears');
  if(typeof ratio==='string'&&Exact.of(ratio).compare('0')>0&&term!=null&&(!Number.isSafeInteger(term)||Number(term)<1||Number(term)>n))throw new CouplingInputError([{model,field:'financing.loanYears',reason:'INVALID'}]);
 }
 const loan=options.common?.financing;
 if(loan?.loanRatio!=null&&Exact.of(loan.loanRatio).compare('0')>0&&loan.loanYears!=null&&(!Number.isSafeInteger(loan.loanYears)||loan.loanYears<1||loan.loanYears>n))throw Error('COUPLED_FINANCE_COMMON_LOAN_INVALID');
}
const codes:readonly ModelCode[]=['WIND','PV','DIESEL','STORAGE','CHARGING'];
const taxKeys=['vatRatio','localEducationRatio','cityConstructionRatio','educationRatio','propertyRatio','landUseRatio','incomeTaxRatio'] as const;
const z=()=>Exact.of('0');
const nullable=(v:unknown):Exact|null=>v==null?null:Exact.of(v as string);
const add=(...v:(Exact|null)[]):Exact|null=>v.some(n=>n===null)?null:economicSum(v as Exact[]);
const product=(q:Exact,p:Exact|null)=>q.n===0n?z():p===null?null:q.mul(p);
const rows=(m:CoupledProjectionMonth,source?:CoupledValuedFlow['source'],sink?:CoupledValuedFlow['sink'])=>m.flows.filter(f=>(source===undefined||f.source===source)&&(sink===undefined||f.sink===sink));
const energy=(fs:CoupledValuedFlow[])=>economicSum(fs.map(f=>Exact.ratio(f.energyKwhExact)));
const value=(fs:CoupledValuedFlow[])=>add(...fs.map(f=>Exact.ratio(f.energyKwhExact).n===0n?z():f.purchaseValueCnyExact===null?null:Exact.ratio(f.purchaseValueCnyExact)));
const lineValue=(lines:EconomicLine[],code:string)=>nullable(lines.find(l=>l.code===code)?.amountCny);
const amountSum=(lines:EconomicLine[])=>add(...lines.map(l=>nullable(l.amountCny)));
const text=(n:Exact|null)=>n?.text()??null;
/** Public cash costs are explicit session inputs, never allocated to a model or
 * inferred from one model's loan/tax settings. Amounts in this form are gross. */

/** Explicit optional cost components. Legacy profiles do not gain fees or defaults. */
function investmentFees(values:Record<string,unknown>,gross:string|null):Pick<FinancialYear,'insuranceCny'|'managementCny'>{
 const keys=['insuranceRatio','managementRatio'];
 if(!keys.some(k=>Object.hasOwn(values,k)))return {};
 const amount=(key:string)=>{const rate=values[key]??null;
  if(rate===null)return null;
  if(typeof rate!=='string'||!/^\d{1,30}(?:\.\d{1,24})?$/.test(rate)||Exact.of(rate).compare('1')>0)throw Error('COUPLED_FINANCE_INVESTMENT_FEE_INVALID');
  return Exact.of(rate).n===0n?'0':gross===null?null:Exact.of(gross).mul(rate).text();};
 return {insuranceCny:amount('insuranceRatio'),managementCny:amount('managementRatio')};
}
function costsWithFees(cost:string|null,fees:Pick<FinancialYear,'insuranceCny'|'managementCny'>):string|null{
 return Object.hasOwn(fees,'insuranceCny')?text(add(nullable(cost),nullable(fees.insuranceCny!),nullable(fees.managementCny!))):cost;
}

export function buildCommonFinancialAccount(input:CommonFinancialInput|undefined,n:number):FinancialAccount|undefined{
 if(!input?.enabled)return;
 if(!Number.isSafeInteger(n)||n<1)throw Error('COUPLED_FINANCE_COMMON_INVALID');
 const get=(key:string)=>input.values[key]??null;
 const amount=(key:string)=>{const v=get(key);if(v===null)return null;if(typeof v!=='string'||!/^\d{1,30}(?:\.\d{1,24})?$/.test(v))throw Error('COUPLED_FINANCE_COMMON_INVALID');return Exact.of(v).text();};
 const integer=(key:string)=>{const v=get(key);if(v!==null&&(typeof v!=='number'||!Number.isSafeInteger(v)||v<1))throw Error('COUPLED_FINANCE_COMMON_INVALID');return v as number|null;};
 const ratio=(key:string)=>{const v=amount(key);if(v!==null&&Exact.of(v).compare('1')>0)throw Error('COUPLED_FINANCE_COMMON_INVALID');return v;};
 const repayment=get('financing.repaymentMode'),small=get('taxes.smallEnterprise');
 if(repayment!==null&&!['EQUAL_PRINCIPAL','ANNUITY'].includes(String(repayment))||small!==null&&typeof small!=='boolean')throw Error('COUPLED_FINANCE_COMMON_INVALID');
 const tiers=Object.fromEntries(['LOW','MIDDLE','HIGH'].map(t=>[t,Object.fromEntries(taxKeys.map(k=>[k,ratio('taxes.tiers.'+t+'.'+k)]))])) as FinancialAccount['taxes']['tiers'];
 const bases=Object.fromEntries(['cashCny','receivableCny','inventoryCny','payableCny'].map(k=>[k,amount('workingCapitalBases.'+k)])) as FinancialYear['workingCapitalBases'];
 const workingCapital=Object.fromEntries(['cashTurnoverDays','receivableTurnoverDays','inventoryTurnoverDays','payableTurnoverDays','workingCapitalDaysPerYear'].map(k=>[k,amount('workingCapital.'+k)])) as unknown as WorkingCapitalParameters;
 const fees=investmentFees(Object.fromEntries(['insuranceRatio','managementRatio'].filter(k=>Object.hasOwn(input.values,'expense.'+k)).map(k=>[k,input.values['expense.'+k]])),amount('investment.grossCny'));
 return {scopeCode:'COMMON',investment:{grossCny:amount('investment.grossCny'),inputVatCny:amount('investment.inputVatCny')},
  asset:{depreciationYears:integer('asset.depreciationYears'),residualRatio:ratio('asset.residualRatio')},
  financing:{loanRatio:ratio('financing.loanRatio'),loanYears:integer('financing.loanYears'),annualInterestRate:ratio('financing.annualInterestRate'),repaymentMode:repayment as FinancialAccount['financing']['repaymentMode']},
  taxes:{smallEnterprise:small as boolean|null,pricesTaxInclusive:true,tiers},workingCapital,
  years:Array.from({length:n},(_,i)=>({year:i+1,revenueCny:'0',operatingCostCny:costsWithFees(amount('annualOperatingCostCny'),fees),...fees,replacementCny:'0',replacementInputVatCny:'0',disposalCny:i===n-1?amount('disposalCny'):'0',potentialRevenueCny:'0',workingCapitalBases:structuredClone(bases)}))};
}
function externalSalesCash(value:Exact|null,a:CouplingEconomicAdoption){
 if(value?.n===0n)return z();
 const inclusive=economicGet(a.profile,'taxParameters.pricesTaxInclusive');if(inclusive===true)return value;
 if(inclusive!==false||value===null)return null;
 const small=economicGet(a.profile,'taxParameters.smallEnterprise');
 const tiers=small===false?['HIGH']:['LOW','MIDDLE','HIGH'];
 const rates=tiers.map(t=>nullable(economicGet(a.profile,'taxParameters.tiers.'+t+'.vatRatio')));
 const rate=rates[0];if(!rate||rates.some(r=>r===null||r.compare(rate)!==0))return null;
 return value.mul(Exact.of('1').add(rate));
}
function ownExpenseCash(value:Exact|null,a:CouplingEconomicAdoption){
 // No operational invoice/input-VAT rule is supplied by the original profile.
 // Never borrow a construction/output tax rate to invent operating cash tax.
 return value?.n===0n?z():economicGet(a.profile,'taxParameters.pricesTaxInclusive')===true?value:null;
}

/** Marginal amounts use the existing annual-quota/12 residential bill calculator.
 * The shared meter is billed once: base, charging, then storage. No flat-price
 * replacement of a nonlinear household bill and no saving from unserved load. */
function monthlyValues(month:CoupledProjectionMonth,options:CouplingFinancialOptions){
 const overrides=new Map<string,Exact|null>();
 const key=(s:string,t:string)=>s+'>'+t;
 if(!options.residential)return (s:CoupledValuedFlow['source'],t:CoupledValuedFlow['sink'])=>{
  const k=key(s,t);if(!overrides.has(k))overrides.set(k,value(rows(month,s,t)));return overrides.get(k)!;
 };
 const bill=(q:Exact)=>residentialMonthlySaving(month.month,q,z(),options.residential!).exactOriginalBill;
 let base=Exact.ratio(month.totals.baseLoadKwh);
 const renewable=options.sourceAllocation==='PV_FIRST'?['PV','WIND'] as const:['WIND','PV'] as const;
 if(options.sourceAllocation==='BALANCED'){
  const quantities=renewable.map(s=>energy(rows(month,s,'BASE_LOAD'))),total=economicSum(quantities),remaining=base.sub(total);
  const before=bill(base),after=bill(remaining),saving=before===null||after===null?null:before.sub(after);
  renewable.forEach((s,i)=>overrides.set(key(s,'BASE_LOAD'),quantities[i]!.n===0n?z():saving===null?null:saving.mul(quantities[i]!).div(total)));
  base=remaining;
 }else for(const s of renewable){
  const q=energy(rows(month,s,'BASE_LOAD')),before=bill(base),after=bill(base.sub(q));
  overrides.set(key(s,'BASE_LOAD'),q.n===0n?z():before===null||after===null?null:before.sub(after));base=base.sub(q);
 }
 for(const s of ['STORAGE','INITIAL_STORAGE','DIESEL'] as const){
  const q=energy(rows(month,s,'BASE_LOAD')),before=bill(base),after=bill(base.sub(q));
  overrides.set(key(s,'BASE_LOAD'),q.n===0n?z():before===null||after===null?null:before.sub(after));base=base.sub(q);
 }
 let gridPrefix=energy(rows(month,'GRID','BASE_LOAD'));
 for(const sink of ['CHARGING','STORAGE'] as const){
  const q=energy(rows(month,'GRID',sink)),before=bill(gridPrefix),after=bill(gridPrefix.add(q));
  overrides.set(key('GRID',sink),q.n===0n?z():before===null||after===null?null:after.sub(before));gridPrefix=gridPrefix.add(q);
 }
 // An internal EMC reference uses the receiving model's actual monthly input.
 // Its paired amount cancels in combination; it is not another external bill.
 for(const sink of ['CHARGING','STORAGE'] as const){
  const total=energy(rows(month,undefined,sink));
  for(const source of renewable){
   const q=energy(rows(month,source,sink));
   overrides.set(key(source,sink),q.n===0n?z():residentialMonthlySaving(month.month,total,q,options.residential).exactBenefit);
  }
 }
 return (s:CoupledValuedFlow['source'],t:CoupledValuedFlow['sink'])=>overrides.has(key(s,t))?overrides.get(key(s,t))!:value(rows(month,s,t));
}
function basis(result:CoupledFinancialFacts,model:ModelCode,a:CouplingEconomicAdoption):EconomicBasis{
 return {model,physicalIdentity:{requestId:result.runId,inputSha256:result.inputSha256},capacityBaseUnits:a.capacityBaseUnits,
  ...(a.materialQuote?{materialQuote:a.materialQuote}:{}),operatingYears:result.projection.operatingYears,fullLifecycle:true,
  replacementYears:result.projection.years.filter(y=>y.storage?.replacedAtStart&&model==='STORAGE').map(y=>y.year),
  years:result.projection.years.map(y=>({year:y.year,timestamps:[]}))};
}
function preparedRenewable(year:CoupledProjectionYear,model:'WIND'|'PV',a:CouplingEconomicAdoption,values:ReturnType<typeof monthlyValues>[],onlySink?:'BASE_LOAD'|'CHARGING'|'STORAGE',quantity?:(m:CoupledProjectionMonth,s:CoupledValuedFlow['source'],t:CoupledValuedFlow['sink'])=>Exact,addition:typeof add=add,sum:(values:Iterable<Exact>)=>Exact=economicSum):PreparedPvEconomics{
 const amount=quantity??((m,s,t)=>energy(rows(m,s,t)));
 const months=year.months.map((m,i)=>{
  const sinks=onlySink?[onlySink]:['BASE_LOAD','CHARGING','STORAGE'] as const;
  const consumed=sum(sinks.map(t=>amount(m,model,t))),purchase=addition(...sinks.map(t=>values[i]!(model,t)));
  const exported=onlySink?z():amount(m,model,'GRID');
  return {month:m.month,generation:Exact.ratio(m.generationKwh[model]),consumed,exported,purchase,market:product(exported,nullable(a.exportFlatCnyPerKwh)),
   bands:Array.from({length:5},()=>({g:null,q:null,purchase:null,project:null}))};
 });
 const total=(k:'generation'|'consumed'|'exported'|'purchase'|'market')=>addition(...months.map(m=>m[k]));
 return {years:[{year:year.year,months,generation:total('generation'),consumed:total('consumed'),exported:total('exported'),purchase:total('purchase'),market:total('market'),bands:Array.from({length:5},()=>({g:null,q:null,purchase:null,project:null}))}],prices:{}};
}
function accountConfiguration(model:ModelCode,a:CouplingEconomicAdoption,settled:ReturnType<typeof settleModelEconomics>):Omit<FinancialAccount,'years'>{
 const get=(k:string)=>economicGet(a.profile,k)??null;
 const tiers=Object.fromEntries(['LOW','MIDDLE','HIGH'].map(t=>[t,Object.fromEntries(taxKeys.map(k=>[k,get('taxParameters.tiers.'+t+'.'+k)]))])) as FinancialAccount['taxes']['tiers'];
 const amount=nullable(settled.investment.amountCny),vat=nullable(settled.constructionInputVatCny);
 const gross=get('expense.investmentMode')==='THREE_PART'||get('taxParameters.pricesTaxInclusive')===true?amount
  :get('taxParameters.pricesTaxInclusive')===false?add(amount,vat):null;
 return {scopeCode:model,investment:{grossCny:text(gross),inputVatCny:settled.constructionInputVatCny},
  asset:{depreciationYears:get('taxParameters.depreciationYears') as number|null,residualRatio:get('expense.residualRatio') as string|null},
  financing:{constructionMonths:economicGet(a.profile,'financing.constructionMonths')===undefined?6:get('financing.constructionMonths') as number|null,loanRatio:get('financing.loanRatio') as string|null,loanYears:get('financing.loanYears') as number|null,annualInterestRate:get('financing.annualInterestRate') as string|null,repaymentMode:get('financing.repaymentMode') as FinancialAccount['financing']['repaymentMode']},
  taxes:{...(get('taxParameters.projectTierOverride')===true?{projectTierOverride:true}:{}),smallEnterprise:get('taxParameters.smallEnterprise') as boolean|null,pricesTaxInclusive:get('taxParameters.pricesTaxInclusive') as boolean|null,tiers},workingCapital:structuredClone(a.workingCapital)};
}
function serviceLines(b:EconomicBasis,a:CouplingEconomicAdoption){
 if(!a.storageOptions)return {income:[] as EconomicLine[],expense:[] as EconomicLine[]};
 // Only the existing capacity/lease/service rules are requested here. Actual
 // energy is separately valued from the coupled source ledger, not these empty
 // service-projection vectors. This is not an invented physical response.
 const options={...a.storageOptions,...storageIncomeTreatments(a.profile)},n=b.operatingYears;
 const serviceBasis:EconomicBasis={...b,storage:{mode:options.projectType==='UTILITY_SCALE'?'GRID':'LOAD',timestamps:[],load:[],
  configurations:[{charge:[],discharge:[],repeatCharge:[],repeatDischarge:[]}],ids:Array(n).fill(0),factors:Array.from({length:n},()=>Exact.of('1')),reservations:storageResourceReservations(options,n)}};
 const settled=settleStorageOperations(serviceBasis,{},options),serviceCodes=new Set(['capacity','leasedCapacity','lease','peak','frequency','demandResponse']);
 return {income:settled.income.filter(l=>serviceCodes.has(l.code)),expense:[]};
}
function bindStorageResources(result:CoupledFinancialFacts,a:CouplingEconomicAdoption,options:CouplingFinancialOptions){
 const physical=options.physicalRequest,model=physical?.models.find(m=>m.modelCode==='STORAGE'),binding=options.physicalBinding;
 if(binding&&(Object.keys(binding).sort().join('|')!=='context|resourceReservations'||!Array.isArray(binding.resourceReservations)))throw Error('COUPLED_STORAGE_SOURCE_REQUIRED');
 const context=binding?.context??physical?.context;
 if(!context||(!binding&&(!model||model.modelCode!=='STORAGE'))||(['scope','countryCode','projectType','sessionId'] as const).some(k=>context[k]!==result.context[k])
  ||result.context.projectType==='UTILITY_SCALE'&&!a.storageOptions||a.storageOptions&&a.storageOptions.projectType!==result.context.projectType)throw Error('COUPLED_STORAGE_SOURCE_REQUIRED');
 if(binding&&physical&&JSON.stringify(binding)!==JSON.stringify({context:physical.context,resourceReservations:model?.modelCode==='STORAGE'?model.input.resourceReservations??[]:[]}))throw Error('COUPLED_STORAGE_SOURCE_REQUIRED');
 const source=binding?binding.resourceReservations:model!.modelCode==='STORAGE'?model!.input.resourceReservations??[]:[],adopted=a.storageOptions?storageResourceReservations(a.storageOptions,result.projection.operatingYears):[];
 const normalized=(rs:typeof source)=>rs.map(r=>[r.kind,Exact.of(r.energyKwh).text(),Exact.of(r.powerKw).text(),r.fromYear,r.toYearExclusive]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 if(JSON.stringify(normalized(source))!==JSON.stringify(normalized(adopted)))throw Error('COUPLED_STORAGE_RESOURCES_CHANGED');
}

/** One normalized economic ledger from actual exact paths. This adapter never
 * dispatches a model, values a rounded UI quantity, or adds standalone baselines.
 * Original settlement functions own cooperation, investment and service prices. */
export async function buildCoupledFinancialRequest(result:CoupledFinancialFacts,adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>,options:CouplingFinancialOptions):Promise<FinancialRequest>{
 return buildFinancialRequest(result,adoptions,options,false);
}
/** Qualified CI PV-storage or wind-storage batch assembly. Other consumers keep the original entry. */
export interface CouplingAssemblyDiagnostics {quantityScans:number;quantityRequests:number;quantityHits:number;sumCalls?:number;sumTerms?:number;sumCanonicalBuilds?:number}
export interface CouplingBatchStrategy {aggregateSums:boolean;reuseQuantities:boolean}
export async function buildCoupledFinancialRequestBatched(result:CoupledFinancialFacts,adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>,options:CouplingFinancialOptions,diagnostics?:CouplingAssemblyDiagnostics,strategy?:CouplingBatchStrategy):Promise<FinancialRequest>{
 if(result.context.projectType!=='COMMERCIAL_INDUSTRIAL'||result.models.length!==2||!result.models.some(m=>m.modelCode==='STORAGE')||!result.models.some(m=>m.modelCode==='PV'||m.modelCode==='WIND'))throw Error('V8_BATCH_SCOPE_NOT_QUALIFIED');
 if(strategy&&(Object.keys(strategy).sort().join(',')!=='aggregateSums,reuseQuantities'||typeof strategy.aggregateSums!=='boolean'||typeof strategy.reuseQuantities!=='boolean'))throw Error('V10_AGGREGATION_OPTIONS_INVALID');
 return buildFinancialRequest(result,adoptions,options,true,diagnostics,strategy);
}
async function buildFinancialRequest(result:CoupledFinancialFacts,adoptions:Partial<Record<ModelCode,CouplingEconomicAdoption>>,options:CouplingFinancialOptions,batch:boolean,diagnostics?:CouplingAssemblyDiagnostics,strategy?:CouplingBatchStrategy):Promise<FinancialRequest>{
 const selected=codes.filter(c=>result.models.some(m=>m.modelCode===c)),n=result.projection.operatingYears;
 if(n!==options.evaluation.operatingYears||selected.length!==result.models.length||Object.keys(adoptions).length!==selected.length||selected.some(c=>!adoptions[c]))throw Error('COUPLED_FINANCE_SCOPE_INVALID');
 const accounts:FinancialAccount[]=[],internalTransactions:InternalTransaction[]=[];
 const aggregate=!!(batch&&strategy?.aggregateSums),zero=Exact.of('0');
 const sum=(values:Iterable<Exact>):Exact=>{
  if(!aggregate)return economicSum(values);
  const total=new PreparationSum(),buckets=diagnostics?new Map<bigint,bigint>():undefined;
  for(const value of values){total.add(value);if(diagnostics){diagnostics.sumTerms=(diagnostics.sumTerms??0)+1;if(value.n!==0n)buckets!.set(value.d,(buckets!.get(value.d)??0n)+value.n);}}
  if(diagnostics){diagnostics.sumCalls=(diagnostics.sumCalls??0)+1;diagnostics.sumCanonicalBuilds=(diagnostics.sumCanonicalBuilds??0)+[...buckets!.values()].filter(n=>n!==0n).length;}
  return total.finish(zero)!;
 };
 const add=(...values:(Exact|null)[]):Exact|null=>values.some(v=>v===null)?null:sum(values as Exact[]);
 const amountSum=(lines:EconomicLine[])=>add(...lines.map(l=>nullable(l.amountCny)));

 const monthQuantities=batch&&(strategy?.reuseQuantities??true)?new Map<CoupledProjectionMonth,Map<string,Exact>>():undefined;
 const quantity=(m:CoupledProjectionMonth,source:CoupledValuedFlow['source'],sink:CoupledValuedFlow['sink']):Exact=>{
  if(diagnostics)diagnostics.quantityRequests++;
  if(!monthQuantities)return sum(rows(m,source,sink).map(f=>Exact.ratio(f.energyKwhExact)));
  let cached=monthQuantities.get(m);if(!cached){cached=new Map();monthQuantities.set(m,cached);}
  const key=source+'>'+sink,prior=cached.get(key);
  if(prior){if(diagnostics)diagnostics.quantityHits++;return prior;}
  const value=sum(rows(m,source,sink).map(f=>Exact.ratio(f.energyKwhExact)));cached.set(key,value);if(diagnostics)diagnostics.quantityScans++;return value;
 };

 const receivingDetails=new Map<string,FinancialOperatingLine[]>();
 const receiving=new Map<string,(Exact|null)[]>(),monthValues=result.projection.years.map(y=>y.months.map(m=>monthlyValues(m,options)));
 for(const model of selected){
  const a=adoptions[model]!;parseEconomicProfiles({[result.context.projectType]:a.profile});Exact.of(a.capacityBaseUnits);
  if(model==='STORAGE')bindStorageResources(result,a,options);
  const b=basis(result,model,a),services=model==='STORAGE'?serviceLines(b,a):undefined;
  let monthlyPeriod=false;const firstYearMonths:import('./financialTypes').FinancialOperatingMonth[]=[];const reportYears:FinancialOperatingYear[]=[];const years:FinancialYear[]=[];let configuration:Omit<FinancialAccount,'years'>|undefined;
  const preparedScopes=new Map<string,PreparedPvEconomics>(),settledScopes=new Map<string,ReturnType<typeof settleModelEconomics>>();
  const wholePrepared=(sink?:'BASE_LOAD'|'CHARGING'|'STORAGE')=>{
   if(model!=='PV'&&model!=='WIND')return undefined;
   const key=sink??'ALL';let value=preparedScopes.get(key);
   if(!value){value={years:result.projection.years.flatMap(y=>preparedRenewable(y,model,a,monthValues[y.year-1]!,sink,quantity,add,sum).years),prices:{}};preparedScopes.set(key,value);}return value;
  };
  const preparedFor=(y:CoupledProjectionYear,values:ReturnType<typeof monthlyValues>[],sink?:'BASE_LOAD'|'CHARGING'|'STORAGE')=>{
   if(model!=='PV'&&model!=='WIND')throw Error('ECONOMIC_PV_REQUIRED');
   return batch&&!monthlyPeriod?{years:[wholePrepared(sink)!.years.find(v=>v.year===y.year)!],prices:{}}:preparedRenewable(y,model,a,values,sink,quantity,add,sum);
  };
  const yearlyProfiles=new Map<number,EconomicProfile>();
  const profileForYear=(year:number)=>{let profile=yearlyProfiles.get(year);if(!profile){profile=annualSettlementProfile(a.profile,year);yearlyProfiles.set(year,profile);}return profile;};
  const settlementFor=(year:number,one:EconomicBasis,prepared:PreparedPvEconomics|undefined,pvExport:PvExportSettlementOptions|undefined,charging?:PreparedChargingEconomics,diesel?:PreparedDieselEconomics,sink?:'BASE_LOAD'|'CHARGING'|'STORAGE')=>{
   const profile=profileForYear(year);
   // Unadjusted years retain the original qualified batch path. An adjusted
   // year settles its existing statistics only, never rebuilding hourly paths.
   if(!batch||monthlyPeriod||profile!==a.profile)return settleModelEconomics(one,profile,{},[],prepared,pvExport,monthlyPeriod?{income:[],expense:[]}:services,charging,diesel);
   const key=sink??'ALL';let settled=settledScopes.get(key);
   if(!settled){settled=settleModelEconomics(b,a.profile,{},[],wholePrepared(sink),pvExport,services);settledScopes.set(key,settled);}
   return {...settled,income:settled.income.filter(l=>l.year===year),expense:settled.expense.filter(l=>l.year===year),allocations:settled.allocations.filter(l=>l.year===year)};
  };

  // First-year month views reuse the same settlement over saved statistics.
  // They never become additional annual ledger rows or hourly simulations.
  const first=result.projection.years[0]!;
  const periods=[...result.projection.years.map(y=>({y,index:-1})),...first.months.map((month,index)=>({y:{...first,months:[month]},index}))];
  for(const {y,index} of periods){
   monthlyPeriod=index>=0;const periodKey=String(y.year)+(monthlyPeriod?':'+y.months[0]!.month:'');
   const values=monthlyPeriod?[monthValues[0]![index]!]:monthValues[y.year-1]!,one={...b,years:[{year:y.year,timestamps:[]}]};
   let prepared:PreparedPvEconomics|undefined,charging:PreparedChargingEconomics|undefined,diesel:PreparedDieselEconomics|undefined;
   if(model==='WIND'||model==='PV')prepared=preparedFor(y,values);
   if(model==='CHARGING'){
     const months=y.months.map((m,i)=>{
      const row={month:m.month,gridKwh:energy(rows(m,'GRID','CHARGING')),deliveredKwh:Exact.ratio(m.totals.chargingDeliveredKwh),purchaseCny:values[i]!('GRID','CHARGING'),deliveredByBand:m.billingDeliveredKwhByBand?Object.fromEntries(Object.entries(m.billingDeliveredKwhByBand).map(([band,q])=>[band,Exact.ratio(q!)])):m.bands?.length?Object.fromEntries(m.bands.map(b=>[b.band,Exact.ratio(b.totals.chargingDeliveredKwh)])):undefined};
      return a.chargingBillPrices===undefined?row:{...row,electricityCny:chargingBillElectricityCharge(row,a.chargingBillPrices[m.month.slice(5)]??[])};
     });
    charging={months,total:{gridKwh:economicSum(months.map(m=>m.gridKwh)),deliveredKwh:economicSum(months.map(m=>m.deliveredKwh)),purchaseCny:add(...months.map(m=>m.purchaseCny)),...(a.chargingBillPrices===undefined?{}:{electricityCny:add(...months.map(m=>('electricityCny' in m?m.electricityCny:null)??null))})}};
   }
   if(model==='DIESEL'){
    const months=y.months.map(m=>({month:m.month,toLoadKwh:energy(rows(m,'DIESEL').filter(f=>f.sink==='BASE_LOAD'||f.sink==='CHARGING')),fuelLiters:Exact.ratio(m.totals.dieselFuelLiters)}));
    diesel={months,total:{toLoadKwh:economicSum(months.map(m=>m.toLoadKwh)),fuelLiters:economicSum(months.map(m=>m.fuelLiters))}};
   }
   const settled=settlementFor(y.year,one,prepared,model==='WIND'||model==='PV'?a.exportSettlement:undefined,charging,diesel);
   configuration??=accountConfiguration(model,a,settled);
   let income=settled.income.filter(l=>l.code!=='residual'&&(!monthlyPeriod||['selfConsumptionSaving','selfConsumptionContract','marketExport','mechanismExport','mechanismAdjustment','chargingElectricity','chargingService','dieselSale'].includes(l.code))),expense=monthlyPeriod?settled.expense.filter(l=>['fuel','gridPurchase'].includes(l.code)):settled.expense;
   let ownerBenefit:FinancialOperatingYear['ownerBenefit'];let storageSettlement:FinancialYear['storageSettlement'];let avoided=z() as Exact|null,third=z() as Exact|null;const sent:(Exact|null)[]=[];const internalDetails:FinancialOperatingLine[]=[];
   const annualQ=(source:CoupledValuedFlow['source'],sink:CoupledValuedFlow['sink'])=>sum(y.months.map(m=>quantity(m,source,sink)));
   const detail=(code:string,kind:FinancialOperatingLine['kind'],amount:Exact|null,q:Exact|null=Exact.of('1'),unit='年',internalTransactionId:string|null=null):FinancialOperatingLine=>({code,kind,amountCny:text(amount),quantity:text(q),quantityUnit:unit,internalTransactionId});
   const addInternal=(consumer:ModelCode,amount:Exact|null)=>{
    sent.push(amount);
    const key=consumer+':'+periodKey,list=receiving.get(key)??[];list.push(amount);receiving.set(key,list);
    const txid=y.year+':'+model+'>'+consumer;
    const id=amount!==null&&amount.n!==0n&&(!monthlyPeriod||internalTransactions.some(t=>t.transactionId===txid))?txid:null,q=add(annualQ(model as CoupledValuedFlow['source'],consumer as CoupledValuedFlow['sink']),model==='STORAGE'?annualQ('INITIAL_STORAGE',consumer as CoupledValuedFlow['sink']):z());
    internalDetails.push(detail('internalSupply_'+consumer,'INCOME',amount,q,'kWh',id));
    const parts=receivingDetails.get(key)??[];parts.push(detail('internalPurchase_'+model,'EXPENSE',amount,q,'kWh',id));receivingDetails.set(key,parts);
    if(id!==null&&!monthlyPeriod)internalTransactions.push({transactionId:id,year:y.year,supplier:model,consumer,amountCny:amount!.text()});
   };
   if(model==='WIND'||model==='PV'){
    const mode=economicGet(a.profile,'income.settlementMode'),basePrepared=preparedFor(y,values,'BASE_LOAD');
    const base=settlementFor(y.year,one,basePrepared,a.exportSettlement,undefined,undefined,'BASE_LOAD');
    const contract=basePrepared.years[0]!.consumed?.n===0n?z():lineValue(base.income,'selfConsumptionContract');
    for(const sink of ['CHARGING','STORAGE'] as const){
     if(!selected.includes(sink)||y.months.every(m=>quantity(m,model,sink).n===0n))continue;
     const storageMode=economicGet(adoptions.STORAGE?.profile??{},'income.storageCooperationMode');
     if(sink==='STORAGE'&&storageMode!=null){
      // A same-owner self-investment does not invent an internal invoice.
      if(mode==='SELF_INVESTMENT'&&storageMode==='SELF_INVESTMENT')continue;
      const kwh=sum(y.months.map(m=>quantity(m,model,'STORAGE'))),price=nullable(a.renewableStoragePriceCnyPerKwh);
      addInternal('STORAGE',product(kwh,price));continue;
     }
     if(mode==='SELF_INVESTMENT')continue;
     const part=settlementFor(y.year,one,preparedFor(y,values,sink),a.exportSettlement,undefined,undefined,sink);
     const amount=lineValue(part.income,'selfConsumptionContract');addInternal(sink,amount);
    }
    income=income.filter(l=>!['selfConsumptionSaving','selfConsumptionContract'].includes(l.code));
    const amount=contract;
    income.push({year:y.year,code:'actualSupplyContract',classification:'DIRECT_CASH',amountCny:text(amount),status:amount===null?'MISSING':'COMPLETE',reason:null});
    const allocation=base.allocations[0];
    ownerBenefit={cooperationMode:mode as 'FIXED_PRICE'|'EMC'|'SELF_INVESTMENT',settlementValue:mode==='EMC'?text(nullable(economicGet(profileForYear(y.year),'income.emcOwnerRatio'))):mode==='FIXED_PRICE'?text(nullable(economicGet(profileForYear(y.year),'income.fixedPriceCnyPerKwh'))):null,
     amountCny:text(nullable(mode==='SELF_INVESTMENT'?allocation?.retainedCny:allocation?.ownerRetainedCny))};
    avoided=mode==='SELF_INVESTMENT'?lineValue(base.income,'selfConsumptionSaving'):z();
    const noSupply=prepared!.years[0]!.consumed?.n===0n;
    const zeroShares=nullable(economicGet(a.profile,'income.investorThirdPartyRatio'))?.n===0n&&nullable(economicGet(a.profile,'income.ownerThirdPartyRatio'))?.n===0n;
    third=noSupply||zeroShares?z():nullable(settled.allocations[0]?.thirdPartyCny);
   }
   if(model==='DIESEL'&&economicGet(a.profile,'income.dieselSaleEnabled')!==false){
    const toBase=economicSum(y.months.map(m=>energy(rows(m,'DIESEL','BASE_LOAD'))));
    const baseSale=settleModelEconomics(one,profileForYear(y.year),{},[],undefined,undefined,undefined,undefined,{months:[],total:{toLoadKwh:toBase,fuelLiters:z()}});
    income=income.filter(l=>l.code!=='dieselSale');income.push(...baseSale.income.filter(l=>l.code==='dieselSale'));
    for(const sink of ['CHARGING'] as const){
     if(!selected.includes(sink))continue;
     const q=economicSum(y.months.map(m=>energy(rows(m,'DIESEL',sink))));if(q.n===0n)continue;
     const part=settleModelEconomics(one,profileForYear(y.year),{},[],undefined,undefined,undefined,undefined,{months:[],total:{toLoadKwh:q,fuelLiters:z()}});
     addInternal(sink,lineValue(part.income,'dieselSale'));
    }
   }
   if(model==='STORAGE'){
    const q=(sink:CoupledValuedFlow['sink'])=>add(...y.months.map((_,i)=>add(values[i]!('STORAGE',sink),values[i]!('INITIAL_STORAGE',sink))));
    avoided=q('BASE_LOAD');
    const sale=q('GRID'),cost=add(...y.months.map((_,i)=>values[i]!('GRID','STORAGE')));
    income.push({year:y.year,code:'storageGridSale',classification:'DIRECT_CASH',amountCny:text(sale),status:sale===null?'MISSING':'COMPLETE',reason:null});
    expense=[...expense,{year:y.year,code:'gridPurchase',classification:'EXPENSE',amountCny:text(cost),status:cost===null?'MISSING':'COMPLETE',reason:null}];
    const cooperation=storageCooperationFromProfile(profileForYear(y.year));
    if(cooperation){
     const receivingCost=add(...(receiving.get(model+':'+periodKey)??[]));
     const chargingValue=q('CHARGING');
     if(cooperation.mode!=='FIXED_PRICE'&&selected.includes('CHARGING')&&chargingValue?.n){addInternal('CHARGING',chargingValue);}
     const net=add(avoided,sale,selected.includes('CHARGING')?chargingValue:z(),cost===null?null:cost.mul('-1'),receivingCost===null?null:receivingCost.mul('-1'));
     const totalDischarge=sum(y.months.map(m=>Exact.ratio(m.totals.storageDischargeKwh)));
     const allocation=settleStorageCooperation(cooperation,net,totalDischarge,add(cost,receivingCost),null,receivingCost);
     ownerBenefit={cooperationMode:cooperation.mode,settlementValue:cooperation.mode==='FIXED_PRICE'?cooperation.fixedPriceCnyPerKwh:cooperation.mode==='EMC'?cooperation.emcOwnerRatio:null,amountCny:allocation.ownerNetBenefitCny};
     storageSettlement={renewableChargeCny:text(receivingCost),gridChargeCny:text(cost),dischargeBenefitCny:text(add(avoided,sale,selected.includes('CHARGING')?chargingValue:z())),
      fixedSettlementCny:cooperation.mode==='FIXED_PRICE'?text(product(totalDischarge,nullable(cooperation.fixedPriceCnyPerKwh))):'0',
      ownerShareCny:cooperation.mode==='EMC'?allocation.ownerNetBenefitCny:'0',responseCompensationCny:text(amountSum(income.filter(l=>l.code==='demandResponse'))),
      investorNetEnergyCny:allocation.investorEnergyCny,ownerNetEnergyCny:allocation.ownerNetBenefitCny,ownerGridChargeCny:cooperation.mode==='FIXED_PRICE'?text(cost):'0'};
     if(cooperation.mode==='EMC')expense=[...expense,{year:y.year,code:'storageOwnerShare',classification:'EXPENSE',amountCny:allocation.ownerNetBenefitCny,status:allocation.ownerNetBenefitCny===null?'MISSING':'COMPLETE',reason:null}];
     if(cooperation.mode==='FIXED_PRICE'){
      // Investor receives the fixed discharge fee and bears renewable internal
      // purchases. Grid charging remains with the owner. Charge cost is posted
      // once by the common receiving-cost pass below.
      const fee=nullable(cooperation.fixedPriceCnyPerKwh),toCharging=sum(y.months.map(m=>add(quantity(m,'STORAGE','CHARGING'),quantity(m,'INITIAL_STORAGE','CHARGING'))!));
      const external=product(totalDischarge.sub(toCharging),fee);
      income=income.filter(l=>l.code!=='storageGridSale');
      income.push({year:y.year,code:'storageFixedSettlement',classification:'DIRECT_CASH',amountCny:text(external),status:external===null?'MISSING':'COMPLETE',reason:null});
      expense=expense.filter(l=>l.code!=='gridPurchase');avoided=z();
      if(toCharging.n)addInternal('CHARGING',product(toCharging,fee));
     }
    }
   }
   const costLines=expense.filter(l=>!['replacement','disposal'].includes(l.code));
   const grossCost=add(...costLines.map(l=>l.code==='gridPurchase'?nullable(l.amountCny):ownExpenseCash(nullable(l.amountCny),a)),ownExpenseCash(third,a));
   const operatingCost=grossCost===null||avoided===null?null:grossCost.sub(avoided);
   const revenue=add(externalSalesCash(amountSum(income.filter(l=>l.classification==='DIRECT_CASH')),a),...sent);
   const carbon=model==='WIND'||model==='PV'?a.carbon:undefined;
   const carbonQuantity=carbon&&(model==='WIND'||model==='PV')?economicSum(y.months.map(m=>quantity(m,model,'BASE_LOAD'))):z();
   const carbonIncome=carbon?product(carbonQuantity,nullable(carbon.factorKgCo2PerKwh)):z();
   // Annual totals and reporting lines must share the same missing/zero semantics.
   const carbonTonnes=carbonIncome===null?null:carbonIncome.div('1000');
   const carbonPotential=carbonTonnes===null?null:product(carbonTonnes,carbon?nullable(carbon.priceCnyPerTonne):z());
   const potential=add(amountSum(income.filter(l=>l.classification==='POTENTIAL')),carbonPotential);
   const replacement=expense.find(l=>l.code==='replacement'),disposal=expense.find(l=>l.code==='disposal');
   // Storage replacement is a material investment. Use its adopted material
   // tax settings; never infer an invoice from construction/output VAT rates.
   const replacementAmount=replacement?nullable(replacement.amountCny):z();
   const replacementInclusive=economicGet(a.profile,model==='STORAGE'?'taxParameters.materialTaxInclusive':'taxParameters.pricesTaxInclusive');
   let replacementVat=replacement?nullable(a.replacementInputVatCny?.[y.year]):z();
   if(replacement&&model==='STORAGE'&&!Object.hasOwn(a.replacementInputVatCny??{},y.year)){
    const rate=nullable(economicGet(a.profile,'taxParameters.materialInputVatRatio'));
    replacementVat=replacementAmount?.n===0n?z():replacementAmount!==null&&rate!==null&&typeof replacementInclusive==='boolean'
     ?replacementAmount.mul(rate).div(replacementInclusive?Exact.of('1').add(rate):Exact.of('1')):null;
   }
   const replacementCash=!replacement?z():replacementAmount?.n===0n?z():replacementInclusive===false?add(replacementAmount,replacementVat)
    :replacementInclusive===true||model!=='STORAGE'?replacementAmount:null;
   const feeValues=(a.profile.expense??{}) as Record<string,unknown>,fees=monthlyPeriod?{}:investmentFees(feeValues,configuration!.investment.grossCny);
   const lineQuantity=(code:string):[Exact|null,string]=>{
    if(code==='gridPurchase')return [annualQ('GRID',model as 'STORAGE'|'CHARGING'),'kWh'];
    if(code==='actualSupplyContract')return [annualQ(model as CoupledValuedFlow['source'],'BASE_LOAD'),'kWh'];
    if(code==='storageGridSale')return [add(annualQ('STORAGE','GRID'),annualQ('INITIAL_STORAGE','GRID')),'kWh'];
    if(code==='storageFixedSettlement')return [sum(y.months.map(m=>Exact.ratio(m.totals.storageDischargeKwh))).sub(annualQ('STORAGE','CHARGING')).sub(annualQ('INITIAL_STORAGE','CHARGING')),'kWh'];
    if(code==='chargingElectricity'||code==='chargingService')return [sum(y.months.map(m=>Exact.ratio(m.totals.chargingDeliveredKwh))),'kWh'];
    if(code==='dieselSale')return [annualQ('DIESEL','BASE_LOAD'),'kWh'];
    if(code==='fuel')return [sum(y.months.map(m=>Exact.ratio(m.totals.dieselFuelLiters))),'L'];
    if(code==='marketExport'||code==='mechanismExport')return [add(...y.months.map(m=>{
     const q=quantity(m,model as CoupledValuedFlow['source'],'GRID');
     const split=a.exportSettlement?pvExportMonth(q,null,m.month,a.exportSettlement):null;
     return split?(code==='mechanismExport'?split.eligible:split.trade):code==='mechanismExport'?z():q;
    })),'kWh'];
    if(code==='demandResponse'){const r=a.storageOptions?.response;return [r&&r.capacityKwh!==null&&r.dischargeEfficiency!==null&&r.annualCount!==null?Exact.of(r.capacityKwh).mul(r.dischargeEfficiency).mul(String(r.annualCount)):null,'kWh'];}
    if(code==='capacity')return [nullable(a.storageOptions?.capacity.ownPowerKw),'kW'];
    if(code==='leasedCapacity')return [nullable(a.storageOptions?.capacity.leasedPowerKw),'kW'];
    if(code==='lease')return [nullable(a.storageOptions?.lease.energyKwh),'kWh'];
    if(code==='peak'||code==='frequency')return [nullable(a.storageOptions?.[code].quantity),code==='peak'?'kWh':'kW'];
    if(code==='operation')return [Exact.of(a.capacityBaseUnits),model==='STORAGE'?'Wh':model==='PV'?'Wp':'W'];
    if(code==='rent')return [nullable(economicGet(a.profile,'expense.rentAreaM2')),'m²'];
    return [Exact.of('1'),'年'];
   };
   const details:FinancialOperatingLine[]=[...income.filter(l=>l.classification==='DIRECT_CASH').map(l=>detail(l.code,'INCOME',externalSalesCash(nullable(l.amountCny),a),...lineQuantity(l.code))),...internalDetails];
   const savedQuantity=model==='PV'||model==='WIND'?annualQ(model as CoupledValuedFlow['source'],'BASE_LOAD'):model==='STORAGE'?add(annualQ('STORAGE','BASE_LOAD'),annualQ('INITIAL_STORAGE','BASE_LOAD')):z();
   details.push(detail('avoidedCost','INCOME',avoided,savedQuantity,'kWh'));
   details.push(...costLines.map(l=>detail(l.code,'EXPENSE',l.code==='gridPurchase'?nullable(l.amountCny):ownExpenseCash(nullable(l.amountCny),a),...lineQuantity(l.code))),detail('thirdParty','EXPENSE',ownExpenseCash(third,a),Exact.of('1'),'年'));
   if(Object.hasOwn(fees,'insuranceCny'))details.push(detail('insurance','EXPENSE',nullable(fees.insuranceCny)),detail('management','EXPENSE',nullable(fees.managementCny)));
   if(replacement)details.push(detail('replacement','EXPENSE',replacementCash,Exact.of('1'),'年'));
   if(disposal)details.push(detail('disposal','EXPENSE',ownExpenseCash(nullable(disposal.amountCny),a),Exact.of('1'),'年'));
   details.push(...income.filter(l=>l.classification==='POTENTIAL').map(l=>detail(l.code,'POTENTIAL',nullable(l.amountCny),...lineQuantity(l.code))));
   if(carbon)details.push(detail('carbon','POTENTIAL',carbonPotential,carbonTonnes,'吨'));
   if(monthlyPeriod){firstYearMonths.push({month:y.months[0]!.month,lines:details.map(l=>l.quantityUnit==='年'?{...l,quantity:null}:l),...(ownerBenefit?{ownerBenefit}:{})});continue;}
   reportYears.push({year:y.year,avoidedCostCny:text(avoided),lines:details,...(ownerBenefit?{ownerBenefit}:{})});
   years.push({...(storageSettlement?{storageSettlement}:{}),year:y.year,revenueCny:text(revenue),operatingCostCny:costsWithFees(text(operatingCost),fees),...fees,replacementCny:text(replacementCash),
    replacementInputVatCny:text(replacementVat),disposalCny:disposal?text(ownExpenseCash(nullable(disposal.amountCny),a)):'0',potentialRevenueCny:text(potential),
    workingCapitalBases:structuredClone(a.workingCapitalBases?.[y.year]??{cashCny:null,receivableCny:null,inventoryCny:null,payableCny:null})});
  }
  accounts.push({...configuration!,years,reporting:{capacityBaseUnits:a.capacityBaseUnits,years:reportYears,firstYearMonths,financing:{loanRatio:configuration!.financing.loanRatio,loanYears:configuration!.financing.loanYears,annualInterestRate:configuration!.financing.annualInterestRate}}});
 }
 // Supplier settlements may be encountered after their consumers in the fixed
 // account order. Add receiving costs only after every paired amount is known.
 for(const a of accounts)for(const y of a.years){
  const received=receiving.get(a.scopeCode+':'+y.year);if(!received)continue;
  const extra=add(...received),cost=nullable(y.operatingCostCny);y.operatingCostCny=text(add(cost,extra));
  a.reporting?.years.find(r=>r.year===y.year)?.lines.push(...(receivingDetails.get(a.scopeCode+':'+y.year)??[]));
 }
 for(const a of accounts)for(const m of a.reporting!.firstYearMonths!){m.lines.push(...(receivingDetails.get(a.scopeCode+':1:'+m.month)??[]));}
 if(options.common){
  if(options.common.scopeCode!=='COMMON'||options.common.years.length!==n||options.common.years.some((y,i)=>y.year!==i+1))throw Error('COUPLED_FINANCE_COMMON_INVALID');
  const common=structuredClone(options.common);common.reporting={capacityBaseUnits:'0',years:common.years.map(y=>({year:y.year,avoidedCostCny:'0',lines:[{code:'commonOperation',kind:'EXPENSE',quantity:'1',quantityUnit:'年',amountCny:text(add(nullable(y.operatingCostCny),nullable(y.replacementCny),nullable(y.disposalCny))),internalTransactionId:null},{code:'actualSupplyContract',kind:'INCOME',quantity:null,quantityUnit:'年',amountCny:y.revenueCny,internalTransactionId:null},{code:'carbon',kind:'POTENTIAL',quantity:null,quantityUnit:'年',amountCny:y.potentialRevenueCny,internalTransactionId:null}]}))};common.reporting.firstYearMonths=result.projection.years[0]!.months.map(m=>({month:m.month,lines:[]}));common.reporting.financing={loanRatio:common.financing.loanRatio,loanYears:common.financing.loanYears,annualInterestRate:common.financing.annualInterestRate};accounts.push(common);
 }
 internalTransactions.sort((a,b)=>a.year-b.year||a.supplier.localeCompare(b.supplier)||a.consumer.localeCompare(b.consumer)||a.transactionId.localeCompare(b.transactionId));
 if(options.financial)for(const account of accounts)account.taxes.tiers=structuredClone(options.financial.rule.configuration.parameters.tiers);
 const runIdentity={runId:result.runId,inputSha256:result.inputSha256},ledgerId=await sha256Data({runIdentity,accounts,internalTransactions});
 return {contractVersion:'1.0.0',requestId:options.requestId,context:structuredClone(result.context),runIdentity,evaluation:structuredClone(options.evaluation),ledger:{ledgerId,accounts,internalTransactions}};
}
