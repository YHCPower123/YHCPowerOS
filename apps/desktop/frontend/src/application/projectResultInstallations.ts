import {Exact} from './economicDecimal';
import {readCouplingInvestment,couplingInvestmentDisplay} from './couplingInvestment';
import {economicGet} from './modelEconomicDefaults';
import type {ProjectCouplingDraft} from './projectCouplingContract';
import type {CouplingPreparedSources} from './couplingCatalog';
export interface ProjectResultInstallation {model:'PV'|'STORAGE';capacityKw:string|null;capacityKwh:string|null;unitInvestment:string|null}
export type ProjectResultCapacity=Omit<ProjectResultInstallation,'unitInvestment'>;
const number=(v:unknown):string|null=>{try{return typeof v==='string'&&/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v)&&Exact.of(v).compare('0')>=0?v:null;}catch{return null;}};
/** Call only after the project/version/input qualification gate. Sources are the
 * saved adoption, never live catalog defaults or investment/capacity reversal. */
export function projectResultInstallations(draft:ProjectCouplingDraft|null|undefined,capacities:readonly ProjectResultCapacity[]):ProjectResultInstallation[]{
 return capacities.filter(row=>row.model==='PV'||row.model==='STORAGE').map(row=>{
  const capacityKw=number(row.capacityKw),capacityKwh=number(row.capacityKwh),model=row.model;
  let unitInvestment:string|null=null;
  const values=draft?.input.modelInputs[model],profile=draft?.input.economicProfiles[model],capacity=model==='PV'?capacityKw:capacityKwh;
  try{
   const inputCapacity=number(values?.[model==='PV'?'capacityKw':'capacityKwh']);
   if(draft?.input.models.includes(model)&&values&&profile&&capacity!==null&&inputCapacity!==null&&Exact.of(capacity).compare(inputCapacity)===0){
    const sources=draft.adopted?.sources;
    const mode=economicGet(profile,'expense.investmentMode');
    const selected=typeof values.sceneId==='string'&&(model==='PV'?typeof values.moduleId==='string'&&typeof values.inverterId==='string':typeof values.productId==='string');
    const price=mode==='LEGACY_TOTAL'?couplingInvestmentDisplay({amountCny:null,lines:[]},Exact.of(capacity).mul('1000').text(),profile).totalUnitCnyPerUnit
     :mode==='THREE_PART'&&sources&&selected?readCouplingInvestment(model,values,profile,draft.input.references[model]??{},{...sources,readers:{},restored:true} as CouplingPreparedSources).totalUnitCnyPerUnit:null;
    unitInvestment=number(price);
   }
  }catch{/* An old archive without the exact price basis remains unrecorded. */}
  return {model,capacityKw,capacityKwh,unitInvestment};
 });
}
