/** Shared editor semantics. It owns no defaults, catalogue data, dispatch or persistence. */
import {Exact} from './economicDecimal';
import {coupledEconomicFields,economicGet,economicSet,economicInput,economicUnit,investmentFieldVisible,parseEconomicProfiles,type EconomicField,type EconomicProfile,type EconomicProjectType} from './modelEconomicDefaults';
import {mainEconomicKeys,parameterGroup,type ParameterGroup} from './couplingParameterLayout';
import type {ModelCode} from './couplingTypes';
export interface ModelEconomicEditorContext{model:ModelCode;projectType:EconomicProjectType;profile:EconomicProfile;parameterView?:ParameterGroup|'MAIN'|undefined;financialOnly?:boolean|undefined;electricityFromBill?:boolean|undefined}
export const economicEditorEnumLabels:Record<string,string>={ACTUAL:'计算为实际收益',POTENTIAL:'计算为潜在收益',PROVINCE:'省级有效参考',EXPLICIT:'明确指定',LEGACY_TOTAL:'原综合投资',THREE_PART:'主材＋工程＋设计/服务',FIXED_PRICE:'固定结算价',EMC:'EMC',SELF_INVESTMENT:'自投',RENEWABLE_PAIRING:'新能源配套',AUTO:'按项目自动选择',FIRST_YEAR:'沿用首年税档',EQUAL_PRINCIPAL:'等额本金',ANNUITY:'等额本息'};
export function editorEconomicFields(ctx:ModelEconomicEditorContext):EconomicField[]{
 const {model,projectType,profile,parameterView,financialOnly}=ctx;
 const mainKeys:readonly string[]=model==='CHARGING'?[...mainEconomicKeys,'income.electricityChargeCnyPerKwh','income.serviceFeeCnyPerKwh','expense.operationCnyPerUnitYear','expense.annualFixedCny','expense.rentAreaM2','expense.rentCnyPerM2Year']:mainEconomicKeys;
 return coupledEconomicFields.filter(f=>{
  if(f.key.startsWith('tiers.'))return false;
  if(financialOnly&&!(['financing'].includes(f.group)||f.group==='taxParameters'&&['depreciationYears','smallEnterprise','pricesTaxInclusive'].includes(f.key)||f.group==='expense'&&f.key==='residualRatio'))return false;
  const storageFields=['storageCooperationMode','fixedPriceCnyPerKwh','emcOwnerRatio','demandResponseAnnualCount','auxiliaryIncomeTreatment','capacityIncomeTreatment'];
  if(['storageCooperationMode','demandResponseAnnualCount','auxiliaryIncomeTreatment','capacityIncomeTreatment'].includes(f.key)&&model!=='STORAGE')return false;
  if(model==='STORAGE'&&f.group==='income'){
   if(!storageFields.includes(f.key)||parameterView==='MAIN'&&f.key==='capacityIncomeTreatment')return false;
   if(f.key==='fixedPriceCnyPerKwh'&&economicGet(profile,'income.storageCooperationMode')!=='FIXED_PRICE'||f.key==='emcOwnerRatio'&&economicGet(profile,'income.storageCooperationMode')!=='EMC'||f.key==='demandResponseAnnualCount'&&projectType!=='COMMERCIAL_INDUSTRIAL')return false;
   return !parameterView||parameterView==='MAIN'||parameterView==='OPERATION';
  }
  if(parameterView&&(parameterView==='MAIN'?!mainKeys.includes(f.group+'.'+f.key):parameterGroup(model,'economic',f.group+'.'+f.key)!==parameterView))return false;
  const generation=model==='PV'||model==='WIND';
  if(generation&&parameterView==='MAIN'&&f.group==='income'){
   const mode=economicGet(profile,'income.settlementMode');if(f.key==='fixedPriceCnyPerKwh'&&mode!=='FIXED_PRICE'||f.key==='emcOwnerRatio'&&mode!=='EMC')return false;
  }
  if(f.group==='projection'||!investmentFieldVisible(f,profile)||f.group==='carbon'&&!generation)return false;
  if(f.key==='fuelPriceCnyPerL'&&model!=='DIESEL'||f.key==='replacementCny'&&model!=='STORAGE')return false;
  if(f.group!=='income')return true;
  if(generation)return !f.key.startsWith('serviceFee')&&!['electricityChargeCnyPerKwh','dieselSaleEnabled','dieselSaleCnyPerKwh'].includes(f.key);
  if(model==='CHARGING')return f.key==='electricityChargeCnyPerKwh'||f.key.startsWith('serviceFee');
  if(model==='DIESEL')return ['dieselSaleEnabled','dieselSaleCnyPerKwh'].includes(f.key);
  return false;
 });
}
export function editorEconomicWritable(ctx:ModelEconomicEditorContext,field:EconomicField):boolean{
 if((ctx.model==='PV'||ctx.model==='WIND')&&field.group==='income'){
  const mode=economicGet(ctx.profile,'income.settlementMode');
  if(field.key==='fixedPriceCnyPerKwh'&&mode!=='FIXED_PRICE'||field.key==='emcOwnerRatio'&&mode!=='EMC')return false;
 }
 if(field.group==='expense'&&field.key==='constructionCnyPerUnit')return ctx.model==='CHARGING'&&economicGet(ctx.profile,'expense.investmentMode')!=='THREE_PART';
 if(ctx.model==='CHARGING'&&ctx.electricityFromBill&&field.group==='income'&&field.key==='electricityChargeCnyPerKwh')return false;
 return true;
}
export function editorEconomicLabel(model:ModelCode,f:EconomicField):string{
 return model==='CHARGING'&&f.key==='electricityChargeCnyPerKwh'?'对客电价':model==='CHARGING'&&f.key==='rentCnyPerM2Year'?'场站月租金':model==='CHARGING'&&f.key==='rentAreaM2'?'场站总面积':model==='CHARGING'&&f.key==='serviceFeeCnyPerKwh'?'充电服务费（平时段）':f.key==='storageCooperationMode'?'合作模式':f.key==='mechanismEnabled'?'计入上网收益':f.key==='designCnyPerUnit'?'设计费单价':f.key==='serviceCnyPerUnit'?'服务及手续费用':f.key==='engineeringCnyPerUnit'?'工程单价（EPC总包）':f.label;
}
export const editorEconomicUnit=(model:ModelCode,f:EconomicField)=>model==='CHARGING'&&f.key==='rentCnyPerM2Year'?'元/平方米·月':economicUnit(f,model);
export function editorEconomicValue(model:ModelCode,f:EconomicField,profile:EconomicProfile):unknown{
 const value=economicGet(profile,f.group+'.'+f.key);return model==='CHARGING'&&f.key==='rentCnyPerM2Year'&&value!=null?Exact.of(String(value)).div('12').text():value;
}
export function editModelEconomicInput(model:ModelCode,projectType:EconomicProjectType,profile:EconomicProfile,field:EconomicField,input:string):EconomicProfile{
 if(model==='STORAGE'&&field.key==='storageCooperationMode'&&input==='AUTO')throw Error('请选择明确的合作模式。');
 const next=JSON.parse(JSON.stringify(profile)) as EconomicProfile;
 let value=economicInput(input,field);if(model==='CHARGING'&&field.key==='rentCnyPerM2Year'&&value!=null)value=Exact.of(String(value)).mul('12').text();
 economicSet(next,field.group+'.'+field.key,value);
 if(field.group==='taxParameters'&&field.key.startsWith('tiers.'))economicSet(next,'taxParameters.projectTierOverride',true);
 parseEconomicProfiles({[projectType]:next});return next;
}
export const editCommonFinanceInput=(values:Record<string,unknown>,key:string,value:unknown):Record<string,unknown>=>({...values,[key]:value});
