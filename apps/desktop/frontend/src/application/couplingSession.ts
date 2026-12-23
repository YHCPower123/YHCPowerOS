import {copyFormal,type CoupledParameters} from './simulationPresets';
import type {CouplingCommon,EvaluationParameters,ModelCode,CoupledContext} from './couplingTypes';
import type {HourlyImport} from './couplingImports';
import {newProjectBusinessMonth} from './projectCreationDefaults';
import {couplingImportPower} from './couplingProjection';
type Phase='PREPARATION'|'PHYSICAL'|'FINANCE';
export interface SessionTicket{context:string;phase:Phase;generation:number}
export interface CouplingSessionEdits{models:Partial<Record<ModelCode,string[]>>;evaluation:string[]}
const models:readonly string[]=['WIND','PV','DIESEL','STORAGE','CHARGING'];
/** Owns this unsaved workspace only; deliberately no repository/write port. */
export class CouplingSession{
 readonly sessionId=crypto.randomUUID();
 common:CouplingCommon;
 models:ModelCode[]=[];
 evaluation:EvaluationParameters={operatingYears:null,discountRate:null};
 sourceAllocation:CoupledParameters['sourceAllocation']|null=null;
 modelInputs:Partial<Record<ModelCode,Record<string,unknown>>>={};
 economicProfiles:Partial<Record<ModelCode,Record<string,unknown>>>={};
 load:HourlyImport|null=null;
 climate:HourlyImport|null=null;
 private touched:Partial<Record<ModelCode,Set<string>>>={};
 private evaluationTouched=new Set<string>();
 private epochs:Record<Phase,number>={PREPARATION:0,PHYSICAL:0,FINANCE:0};
 private contextKey='';private alive=true;private activeRequest:string|null=null;
 exportEdits():CouplingSessionEdits{return {models:Object.fromEntries(Object.entries(this.touched).map(([model,keys])=>[model,[...keys!]])),evaluation:[...this.evaluationTouched]};}
 restoreEdits(value:CouplingSessionEdits){
  this.invalidate('PREPARATION');
  this.touched=Object.fromEntries(Object.entries(value.models).map(([model,keys])=>[model,new Set(keys)]));
  this.evaluationTouched=new Set(value.evaluation);
 }
 constructor(countryCode:string,private readonly cancel?:(requestId:string)=>Promise<void>){
  this.common={projectName:'',countryCode,projectType:'COMMERCIAL_INDUSTRIAL',businessMonth:newProjectBusinessMonth(),provinceObjectId:null,cityObjectId:null,countyObjectId:null,
   energyInputMode:'ANNUAL_ENERGY',annualEnergyKwh:null,monthlyEnergyKwh:Array(12).fill(null),transformerCapacityKva:null,transformerSafetyRatio:'0.9',basicChargeMethod:'CAPACITY',contractDemandKw:null,gridImportLimitKw:null,gridExportLimitKw:null,chargingIncludedInBaseLoad:false};
 }
 ticket(phase:Phase='PREPARATION'):SessionTicket{return {context:this.contextKey,phase,generation:this.epochs[phase]};}
 current(t:SessionTicket){return this.alive&&t.context===this.contextKey&&t.generation===this.epochs[t.phase];}
 private invalidate(phase:Phase){
  const order:Phase[]=['PREPARATION','PHYSICAL','FINANCE'];for(const p of order.slice(order.indexOf(phase)))this.epochs[p]++;
  if(phase!=='FINANCE'&&this.activeRequest){const id=this.activeRequest;this.activeRequest=null;void this.cancel?.(id).catch(()=>{});}
 }
 changeContext(key:string){if(key===this.contextKey)return;this.contextKey=key;this.invalidate('PREPARATION');}
 beginRequest(id:string){this.activeRequest=id;}
 finishRequest(id:string){if(this.activeRequest===id)this.activeRequest=null;}
 scope(_model:ModelCode):CoupledContext{return {scope:'TOOL',countryCode:this.common.countryCode,projectType:this.common.projectType,sessionId:this.sessionId};}
 updateCommon(patch:Partial<CouplingCommon>){
  const next={...this.common,...copyFormal(patch)};
  if(next.transformerCapacityKva!==this.common.transformerCapacityKva||next.transformerSafetyRatio!==this.common.transformerSafetyRatio)next.gridImportLimitKw=couplingImportPower(next.transformerCapacityKva,next.transformerSafetyRatio);
  if(JSON.stringify(next)===JSON.stringify(this.common))return;
  const numeric=Object.keys(patch).some(k=>!['projectName'].includes(k)&&JSON.stringify(this.common[k as keyof CouplingCommon])!==JSON.stringify(next[k as keyof CouplingCommon]));
  if((['countryCode','projectType','businessMonth','provinceObjectId','cityObjectId','countyObjectId','energyInputMode','annualEnergyKwh','monthlyEnergyKwh','monthlyReferenceEnergyKwh'] as const).some(k=>JSON.stringify(this.common[k])!==JSON.stringify(next[k])))this.invalidateGeneratedLoad();
  this.common=next;if(numeric)this.invalidate('PREPARATION');
 }
 selectModels(values:readonly ModelCode[]){
  if(values.some(v=>!models.includes(v))||new Set(values).size!==values.length)throw Error('请选择有效且不重复的模型。');
  const same=values.length===this.models.length&&values.every(v=>this.models.includes(v));this.models=[...values];if(!same)this.invalidate('PREPARATION');
 }
 editModel(model:ModelCode,key:string,value:unknown){
  (this.touched[model]??=new Set()).add(key);const old=this.modelInputs[model]??{};
  if(JSON.stringify(old[key])===JSON.stringify(value))return;this.modelInputs[model]={...old,[key]:copyFormal(value)};this.invalidate('PHYSICAL');
 }
 applyModelDefaults(model:ModelCode,values:Record<string,unknown>){
  const old=this.modelInputs[model]??{},next={...copyFormal(values)};
  for(const key of this.touched[model]??[])next[key]=copyFormal(old[key]??null);
  if(JSON.stringify(old)!==JSON.stringify(next)){this.modelInputs[model]=next;this.invalidate('PHYSICAL');}
 }
 editEvaluation<K extends keyof EvaluationParameters>(key:K,value:EvaluationParameters[K]){
  this.evaluationTouched.add(key);if(this.evaluation[key]!==value){this.evaluation={...this.evaluation,[key]:value};this.invalidate('FINANCE');}
 }
 applyEvaluationDefaults(values:EvaluationParameters){
  for(const key of ['operatingYears','discountRate'] as const)if(!this.evaluationTouched.has(key)&&this.evaluation[key]!==values[key]){
   this.evaluation={...this.evaluation,[key]:values[key]};this.invalidate('FINANCE');
  }
 }
 editEconomics(model:ModelCode,profile:Record<string,unknown>){this.economicProfiles[model]=copyFormal(profile);this.invalidate('FINANCE');}
 invalidateGeneratedLoad(){if(this.load?.origin==='GENERATED'){this.load=null;this.invalidate('PREPARATION');}}
 adoptLoad(value:HourlyImport,confirmMissing:boolean){
  if(value.requiresConfirmation&&!confirmMissing)return false;
  if(value.timestamps.length!==8760||value.series.load_kw?.length!==8760)throw Error('请导入完整业务年度的小时负荷。');
  this.load=copyFormal(value);this.invalidate('PREPARATION');return true;
 }
 adoptClimate(value:HourlyImport,confirmMissing:boolean){
  if(value.requiresConfirmation&&!confirmMissing)return false;
  if(value.timestamps.length!==8760||Object.values(value.series).some(v=>v.length!==8760))throw Error('请核对气候小时资料。');
  this.climate=copyFormal(value);this.invalidate('PREPARATION');return true;
 }
 dispose(){this.alive=false;this.invalidate('PREPARATION');}
}
