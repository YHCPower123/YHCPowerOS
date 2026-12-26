export type UpdateSettings = Readonly<{ revision: number; startupDelayMinutes: number;
  checkMode: 'EVERY_STARTUP' | 'INTERVAL_DAYS'; intervalDays: number | null }>;
import { catalogFetch } from '../lib/acceptanceSession';
/** Economic configuration only. Decimal strings stay exact, including manual null. */
export const economicProjectTypes=['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'] as const;
export type EconomicProjectType=typeof economicProjectTypes[number];
export type EconomicProfile=Record<string,unknown>;
export type EconomicProfiles=Partial<Record<EconomicProjectType,EconomicProfile>>;
export interface EconomicField {group:string;key:string;label:string;unit:string;kind:string;options?:string[]}
export const economicFields:EconomicField[]=[
 {group:'income',key:'storageCooperationMode',label:'储能合作模式',unit:'',kind:'enum',options:['AUTO','RENEWABLE_PAIRING','FIXED_PRICE','EMC','SELF_INVESTMENT']},
 {group:'income',key:'auxiliaryIncomeTreatment',label:'辅助服务收益',unit:'',kind:'enum',options:['ACTUAL','POTENTIAL']},
 {group:'income',key:'capacityIncomeTreatment',label:'容量补偿及租赁收益',unit:'',kind:'enum',options:['ACTUAL','POTENTIAL']},
 {group:'income',key:'demandResponseAnnualCount',label:'响应次数',unit:'次/年',kind:'integer'},
 {group:'projection',key:'operatingYears',label:'财务运营年限',unit:'年',kind:'integer1'},
 {group:'carbon',key:'sourceMode',label:'碳参数来源',unit:'',kind:'enum',options:['PROVINCE','EXPLICIT']},
 {group:'carbon',key:'emissionFactorKgCo2PerKwh',label:'碳排放因子',unit:'kgCO₂/kWh',kind:'amount'},
 {group:'carbon',key:'priceCnyPerTonne',label:'碳参考单价（潜在收入）',unit:'元/吨CO₂',kind:'amount'},
 {group:'expense',key:'investmentMode',label:'投资费用口径',unit:'',kind:'enum',options:['LEGACY_TOTAL','THREE_PART']},
 {group:'expense',key:'engineeringCnyPerUnit',label:'工程单价（不含主材、设计/服务）',unit:'CAPACITY',kind:'amount'},
 {group:'expense',key:'designCnyPerUnit',label:'设计费单价',unit:'CAPACITY',kind:'amount'},
 {group:'expense',key:'serviceCnyPerUnit',label:'服务/居间费单价',unit:'CAPACITY',kind:'amount'},
 {group:'taxParameters',key:'materialTaxInclusive',label:'主材报价含税',unit:'',kind:'bool'},
 {group:'taxParameters',key:'materialInputVatRatio',label:'主材进项税率',unit:'%',kind:'ratio'},
 {group:'taxParameters',key:'engineeringTaxInclusive',label:'工程报价含税',unit:'',kind:'bool'},
 {group:'taxParameters',key:'engineeringInputVatRatio',label:'工程进项税率',unit:'%',kind:'ratio'},
 {group:'taxParameters',key:'designServiceTaxInclusive',label:'设计/服务报价含税',unit:'',kind:'bool'},
 {group:'taxParameters',key:'designServiceInputVatRatio',label:'设计/服务进项税率',unit:'%',kind:'ratio'},
 {group:'financing',key:'constructionMonths',label:'建设期',unit:'个月',kind:'integer'},
 {group:'financing',key:'loanRatio',label:'贷款比例',unit:'%',kind:'ratio'},
 {group:'financing',key:'loanYears',label:'贷款年限',unit:'年',kind:'integer1'},
 {group:'financing',key:'annualInterestRate',label:'贷款年利率',unit:'%',kind:'ratio'},
 {group:'financing',key:'repaymentMode',label:'还款方式',unit:'',kind:'enum',options:['EQUAL_PRINCIPAL','ANNUITY']},
 {
  "group": "income",
  "key": "settlementMode",
  "label": "合作方式",
  "unit": "",
  "kind": "enum",
  "options": [
   "FIXED_PRICE",
   "EMC",
   "SELF_INVESTMENT"
  ]
 },
 {
  "group": "income",
  "key": "fixedPriceCnyPerKwh",
  "label": "合同结算单价",
  "unit": "元/kWh",
  "kind": "price"
 },
 {
  "group": "income",
  "key": "emcOwnerRatio",
  "label": "EMC业主比例",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "income",
  "key": "investorThirdPartyRatio",
  "label": "投资方第三方比例",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "income",
  "key": "ownerThirdPartyRatio",
  "label": "业主方第三方比例",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "income",
  "key": "electricityChargeCnyPerKwh",
  "label": "对客电费",
  "unit": "元/kWh",
  "kind": "price"
 },
 {
  "group": "income",
  "key": "serviceFeeCnyPerKwh",
  "label": "充电服务费",
  "unit": "元/kWh",
  "kind": "amount"
 },
 {
  "group": "income",
  "key": "dieselSaleEnabled",
  "label": "启用柴油售电合同",
  "unit": "",
  "kind": "bool"
 },
 {
  "group": "income",
  "key": "dieselSaleCnyPerKwh",
  "label": "柴油合同售电价",
  "unit": "元/kWh",
  "kind": "price"
 },
 {
  "group": "income",
  "key": "mechanismEnabled",
  "label": "启用机制差价",
  "unit": "",
  "kind": "bool"
 },
 {
  "group": "expense",
  "key": "constructionCnyPerUnit",
  "label": "旧综合投资单价",
  "unit": "CAPACITY",
  "kind": "amount"
 },
 {
  "group": "expense",
  "key": "operationCnyPerUnitYear",
  "label": "运维单价",
  "unit": "CAPACITY_YEAR",
  "kind": "amount"
 },
 {
  "group": "expense",
  "key": "annualFixedCny",
  "label": "其他年度固定支出",
  "unit": "元/年",
  "kind": "amount"
 },
 {
  "group": "expense",
  "key": "rentAreaM2",
  "label": "租赁面积",
  "unit": "m²",
  "kind": "amount"
 },
 {
  "group": "expense",
  "key": "rentCnyPerM2Year",
  "label": "单位面积年租金",
  "unit": "元/m²/年",
  "kind": "amount"
 },
 {
  "group": "expense",
  "key": "rentFreeYears",
  "label": "免租年数",
  "unit": "年",
  "kind": "integer0"
 },
 {
  "group": "expense",
  "key": "fuelPriceCnyPerL",
  "label": "燃油单价",
  "unit": "元/L",
  "kind": "amount"
 },
 {
  "group": "expense",
  "key": "replacementCny",
  "label": "每次电芯更换费用",
  "unit": "元",
  "kind": "amount"
 },
 {
  "group": "expense",
  "key": "disposalCny",
  "label": "最终处置费用",
  "unit": "元",
  "kind": "amount"
 },
 {
  "group": "expense",
  "key": "residualRatio",
  "label": "残值率",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "smallEnterprise",
  "label": "小微企业",
  "unit": "",
  "kind": "bool"
 },
 {
  "group": "taxParameters",
  "key": "constructionInputVatRatio",
  "label": "建设进项增值税率",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "buildingAreaM2",
  "label": "建筑面积",
  "unit": "m²",
  "kind": "amount"
 },
 {
  "group": "taxParameters",
  "key": "landAreaM2",
  "label": "土地面积",
  "unit": "m²",
  "kind": "amount"
 },
 {
  "group": "taxParameters",
  "key": "depreciationYears",
  "label": "折旧年限",
  "unit": "年",
  "kind": "integer1"
 },
 {
  "group": "taxParameters",
  "key": "annualMapping",
  "label": "以后各年的税率档",
  "unit": "",
  "kind": "enum",
  "options": [
   "FIRST_YEAR"
  ]
 },
 {
  "group": "taxParameters",
  "key": "pricesTaxInclusive",
  "label": "输入价格含税",
  "unit": "",
  "kind": "bool"
 },
 {
  "group": "taxParameters",
  "key": "tiers.LOW.vatRatio",
  "label": "低档增值税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.LOW.localEducationRatio",
  "label": "低档地方教育附加",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.LOW.cityConstructionRatio",
  "label": "低档城市建设税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.LOW.educationRatio",
  "label": "低档教育附加",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.LOW.propertyRatio",
  "label": "低档房产税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.LOW.landUseRatio",
  "label": "低档土地使用税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.LOW.incomeTaxRatio",
  "label": "低档所得税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.MIDDLE.vatRatio",
  "label": "中档增值税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.MIDDLE.localEducationRatio",
  "label": "中档地方教育附加",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.MIDDLE.cityConstructionRatio",
  "label": "中档城市建设税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.MIDDLE.educationRatio",
  "label": "中档教育附加",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.MIDDLE.propertyRatio",
  "label": "中档房产税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.MIDDLE.landUseRatio",
  "label": "中档土地使用税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.MIDDLE.incomeTaxRatio",
  "label": "中档所得税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.HIGH.vatRatio",
  "label": "高档增值税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.HIGH.localEducationRatio",
  "label": "高档地方教育附加",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.HIGH.cityConstructionRatio",
  "label": "高档城市建设税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.HIGH.educationRatio",
  "label": "高档教育附加",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.HIGH.propertyRatio",
  "label": "高档房产税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.HIGH.landUseRatio",
  "label": "高档土地使用税",
  "unit": "%",
  "kind": "ratio"
 },
 {
  "group": "taxParameters",
  "key": "tiers.HIGH.incomeTaxRatio",
  "label": "高档所得税",
  "unit": "%",
  "kind": "ratio"
 }
];
economicFields.push(...([
 ['serviceFeeSharpPeakCnyPerKwh','尖时段充电服务费'],['serviceFeePeakCnyPerKwh','峰时段充电服务费'],['serviceFeeValleyCnyPerKwh','谷时段充电服务费'],['serviceFeeDeepValleyCnyPerKwh','深谷时段充电服务费']
] as const).map(([key,label])=>({group:'income',key,label,unit:'元/kWh',kind:'amount'})));
export const investmentFeeFields:EconomicField[]=[
 {group:'expense',key:'insuranceRatio',label:'年保险费率（总投资）',unit:'%',kind:'ratio'},
 {group:'expense',key:'managementRatio',label:'年管理费率（总投资）',unit:'%',kind:'ratio'}
];
export const coupledEconomicFields:EconomicField[]=[...economicFields,...investmentFeeFields];
const economicScale=10n**24n;
export function economicUnit(field:EconomicField,model:string):string {
 const base=model==='STORAGE'?'元/Wh':model==='PV'?'元/Wp':'元/W';
 return field.unit==='CAPACITY'?base:field.unit==='CAPACITY_YEAR'?base+'/年':field.unit;
}
export function investmentFieldVisible(field:EconomicField,profile:EconomicProfile):boolean {
 const split=economicGet(profile,'expense.investmentMode')==='THREE_PART';
 if(['engineeringCnyPerUnit','designCnyPerUnit','serviceCnyPerUnit','materialTaxInclusive','materialInputVatRatio','engineeringTaxInclusive','engineeringInputVatRatio','designServiceTaxInclusive','designServiceInputVatRatio'].includes(field.key))return split;
 if(['constructionCnyPerUnit','constructionInputVatRatio'].includes(field.key))return !split;
 return true;
}
function economicInvalid():never{throw Error('请检查收入、支出和税务参数的字段、数值及范围。');}
function economicObject(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
function economicScaled(v:unknown,signed=false):bigint{
 if(typeof v!=='string'||!(signed?/^-?\d{1,30}(?:\.\d{1,24})?$/:/^\d{1,30}(?:\.\d{1,24})?$/).test(v))economicInvalid();
 const negative=v.startsWith('-'),[whole,fraction='']=(negative?v.slice(1):v).split('.');
 return (negative?-1n:1n)*(BigInt(whole!)*economicScale+BigInt(fraction.padEnd(24,'0')));
}
export function economicGet(profile:EconomicProfile,path:string):unknown{
 let value:unknown=profile;
 for(const key of path.split('.'))value=economicObject(value)?value[key]:undefined;
 return value;
}
export function economicSet(profile:EconomicProfile,path:string,value:unknown):void{
 const keys=path.split('.');let current=profile;
 for(const key of keys.slice(0,-1)){if(!economicObject(current[key]))current[key]={};current=current[key] as EconomicProfile;}
 current[keys.at(-1)!]=value;
}
function validateEconomicField(field:EconomicField,value:unknown){
 if(value===null)return;
 if(field.kind==='bool'){if(typeof value!=='boolean')economicInvalid();return;}
 if(field.kind==='enum'){if(typeof value!=='string'||!field.options!.includes(value))economicInvalid();return;}
 if(field.kind.startsWith('integer')){if(!Number.isSafeInteger(value)||Number(value)<(field.kind==='integer1'?1:0)||Number(value)>9999)economicInvalid();return;}
 const n=economicScaled(value,field.kind==='price');if(field.kind==='ratio'&&n>economicScale)economicInvalid();
}
export function parseEconomicProfiles(value:unknown):EconomicProfiles|null{
 if(value===null)return null;if(!economicObject(value))economicInvalid();
 const allowed=new Set(coupledEconomicFields.map(f=>f.group+'.'+f.key));
 const nodes=new Set([...allowed].flatMap(path=>{const pieces=path.split('.');return pieces.slice(0,-1).map((_,i)=>pieces.slice(0,i+1).join('.'));}));
 for(const [type,profile]of Object.entries(value)){
  if(!(economicProjectTypes as readonly string[]).includes(type)||!economicObject(profile))economicInvalid();
  function visit(row:Record<string,unknown>,prefix=''){
   for(const [key,v] of Object.entries(row)){
    const path=prefix?prefix+'.'+key:key;
    if(path==='source'){if(v!==null&&(typeof v!=='string'||v.length>1000))economicInvalid();continue;}
    if(allowed.has(path)){validateEconomicField(coupledEconomicFields.find(f=>f.group+'.'+f.key===path)!,v);continue;}
    if(!nodes.has(path))economicInvalid();
    // Only nullable groups/tiers are allowed; an individual profile must be an object.
    if(v===null){if(path.split('.').length>2)economicInvalid();continue;}
    if(!economicObject(v))economicInvalid();visit(v,path);
   }
  }
  visit(profile);
  if(economicGet(profile,'income.settlementMode')==='SELF_INVESTMENT'){
   const a=economicGet(profile,'income.investorThirdPartyRatio'),b=economicGet(profile,'income.ownerThirdPartyRatio');
   if(a!=null&&b!=null&&economicScaled(a)+economicScaled(b)>economicScale)economicInvalid();
  }
 }
 return JSON.parse(JSON.stringify(value)) as EconomicProfiles;
}
export function mergeEconomicProfile(defaults:EconomicProfile,manual:EconomicProfile,touched:ReadonlySet<string>):EconomicProfile{
 const result=JSON.parse(JSON.stringify(defaults)) as EconomicProfile;
 for(const path of touched)economicSet(result,path,economicGet(manual,path)??null);
 return result;
}
export function economicDisplay(value:unknown,percent=false):string{
 if(value==null)return '';
 if(!percent)return String(value);
 const n=economicScaled(value)*100n,whole=n/economicScale,fraction=(n%economicScale).toString().padStart(24,'0').replace(/0+$/,'');
 return whole.toString()+(fraction?'.'+fraction:'');
}
export function economicInput(text:string,field:EconomicField):unknown{
 if(text==='')return null;
 if(field.kind==='bool')return text==='true'?true:text==='false'?false:economicInvalid();
 if(field.kind==='enum')return text;
 if(field.kind.startsWith('integer'))return /^\d+$/.test(text)?Number(text):economicInvalid();
 if(field.kind==='ratio'){
  if(!/^\d{1,30}(?:\.\d{1,22})?$/.test(text))economicInvalid();
  const [w,f='']=text.split('.'),digits=w!.padStart(3,'0')+f;
  const whole=digits.slice(0,w!.padStart(3,'0').length-2),fraction=digits.slice(w!.padStart(3,'0').length-2).replace(/0+$/,'');
  return BigInt(whole).toString()+(fraction?'.'+fraction:'');
 }
 return text;
}

export type PreviewModel='PV'|'STORAGE'|'WIND'|'CHARGING'|'DIESEL';
export interface SimulationPreviewDefaults {modelCode:PreviewModel;revision:number;defaults:Record<string,unknown>;threshold:StorageThresholdSettings|null}
const previewPvFields=['householdVoltageV','roof','availableAreaM2','ratedCapacityKva','safetyRatio','areaUtilizationRatio','projectionFactor','totalEfficiencyRatio','installationMode','tiltDeg','azimuthDeg','groundAlbedo','modulesPerString','dcLengthM','acLengthM','powerFactor'];
const previewStorageFields=['chargingStrategy','ratedCapacityKva','safetyRatio','minSoc','maxSoc','initialSoc','soh','chargeEfficiency','dischargeEfficiency','dischargeLoadReserveKw','minimumSpreadMode','minimumSpreadCnyPerKwh','equipmentOverrides','operatingYears','replacementMode','sohThreshold','confidenceRatio'];
function presetInvalid():never{throw Error('请核对填写的数值。');}
function presetObject(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
function presetKeys(v:Record<string,unknown>,keys:string[]){if(Object.keys(v).sort().join('|')!==keys.sort().join('|'))presetInvalid();}
const previewScale=10n**24n;
function presetDecimal(v:unknown){if(typeof v!=='string'||!/^\d{1,30}(?:\.\d{1,24})?$/.test(v))presetInvalid();const [w,f='']=v.split('.');return BigInt(w!)*previewScale+BigInt(f.padEnd(24,'0'));}
const chargingFields=['strategy','auxiliaryEnabled','auxiliaryPowerKw','importLimitKw','connectionSource','sceneProfiles','equipmentProfiles'];
function chargingDefaults(d:Record<string,unknown>){
 for(const [key,value] of Object.entries(d)){
  if(key==='economicProfiles'){parseEconomicProfiles(value);continue;}
  if(!chargingFields.includes(key))presetInvalid();if(value===null)continue;
  if(key==='strategy'){if(!['IMMEDIATE','LOW_PRICE_FIRST','PEAK_SHAVING'].includes(value as string))presetInvalid();continue;}
  if(key==='auxiliaryEnabled'){if(typeof value!=='boolean')presetInvalid();continue;}
  if(key==='connectionSource'){if(typeof value!=='string'||value.length>1000)presetInvalid();continue;}
  if(key==='importLimitKw'||key==='auxiliaryPowerKw'){presetDecimal(value);continue;}
  if(!presetObject(value))presetInvalid();
  for(const [id,profile] of Object.entries(value)){
   if(!id.length||id.length>160||!presetObject(profile))presetInvalid();
   if(key==='equipmentProfiles'&&!['SUPER','FAST','SLOW'].includes(id))presetInvalid();
   const allowed=key==='equipmentProfiles'?['source','equivalentEfficiency','effectivePowerRatio','availability']:['source','kind','count','ratedPowerKw','powerSide','areaPerEquipmentM2','averageDailySessions','averageDailySessionsPerPile','averageRequestedEnergyKwhPerSession','weekdayDemandWeights','weekendDemandWeights','weekdayAvailability','weekendAvailability'];
   for(const [field,v] of Object.entries(profile)){
    if(!allowed.includes(field))presetInvalid();if(v===null)continue;
    if(field==='source'){if(typeof v!=='string'||v.length>1000)presetInvalid();continue;}
    if(field==='kind'){if(!['SUPER','FAST','SLOW'].includes(v as string))presetInvalid();continue;}
    if(field==='powerSide'){if(!['GRID','BATTERY'].includes(v as string))presetInvalid();continue;}
    if(field==='count'){if(!Number.isSafeInteger(v)||Number(v)<0)presetInvalid();continue;}
    if(field==='ratedPowerKw'){if(presetDecimal(v)===0n)presetInvalid();continue;}
    if(field.startsWith('weekday')||field.startsWith('weekend')){
     if(!Array.isArray(v)||v.length!==24)presetInvalid();let sum=0n;
     for(const entry of v){const n=presetDecimal(entry);if(n>previewScale)presetInvalid();sum+=n;}
     if(field.endsWith('Weights')&&sum!==previewScale)presetInvalid();
    }else{const n=presetDecimal(v);if(key==='equipmentProfiles'&&(n>previewScale||field==='equivalentEfficiency'&&n===0n))presetInvalid();}
   }
  }
 }
}
const dieselEquipmentFields=['ratedPowerKw','minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio','fuelSlopeLPerKwh','fuelInterceptLPerHourPerOnlineUnit','startupFuelLPerStart'] as const;
const dieselSceneFields=['noOutageAssumption','criticalLoadRatio','peakShavingLimitKw','initialOnlineUnits'] as const;
function dieselDefaults(d:Record<string,unknown>){
 for(const [key,value] of Object.entries(d)){
  if(key==='economicProfiles'){parseEconomicProfiles(value);continue;}
  if(!['strategy','fuelSupplyMode','equipmentProfiles','sceneProfiles'].includes(key))presetInvalid();if(value===null)continue;
  if(key==='strategy'){if(!['EMERGENCY_BACKUP','PEAK_SHAVING'].includes(value as string))presetInvalid();continue;}
  if(key==='fuelSupplyMode'){if(value!=='CONTINUOUS')presetInvalid();continue;}
  if(!presetObject(value))presetInvalid();
  for(const [id,p] of Object.entries(value)){
   if(!id.length||id.length>160||!presetObject(p))presetInvalid();
   const allowed:string[]=key==='equipmentProfiles'?['source','configurationVersion',...dieselEquipmentFields]:['source',...dieselSceneFields];
   for(const [field,v] of Object.entries(p)){
    if(!allowed.includes(field))presetInvalid();if(v===null)continue;
    if(field==='source'||field==='configurationVersion'){if(typeof v!=='string'||v.length>(field==='source'?1000:160)||field==='configurationVersion'&&!v.length)presetInvalid();continue;}
    if(field==='initialOnlineUnits'){if(!Number.isSafeInteger(v)||Number(v)<0)presetInvalid();continue;}
    if(field==='noOutageAssumption'){if(typeof v!=='boolean')presetInvalid();continue;}
    const n=presetDecimal(v);
    if(['minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio','criticalLoadRatio'].includes(field)&&n>previewScale)presetInvalid();
    if(['ratedPowerKw','minStableLoadRatio','maxOutputRatio','fuelSlopeLPerKwh'].includes(field)&&n===0n)presetInvalid();
   }
   if(p.minStableLoadRatio!=null&&p.maxOutputRatio!=null&&presetDecimal(p.minStableLoadRatio)>presetDecimal(p.maxOutputRatio))presetInvalid();
  }
 }
}
export function parseSimulationPreviewDefaults(value:unknown,model:PreviewModel):SimulationPreviewDefaults{
 if(!presetObject(value))presetInvalid();presetKeys(value,['modelCode','revision','defaults','threshold']);
 if(value.modelCode!==model||!Number.isSafeInteger(value.revision)||Number(value.revision)<0||!presetObject(value.defaults))presetInvalid();
 if(model==='CHARGING'||model==='DIESEL'){(model==='DIESEL'?dieselDefaults:chargingDefaults)(value.defaults);if(value.threshold!==null)presetInvalid();if(new TextEncoder().encode(JSON.stringify({...value,revision:Number.MAX_SAFE_INTEGER})).length>(model==='CHARGING'?65536:16384))throw Error('内容太长，请缩短来源说明。');return JSON.parse(JSON.stringify(value)) as SimulationPreviewDefaults;}
 const d=value.defaults,allowed=model==='PV'?previewPvFields:model==='WIND'?['ratedCapacityKva','safetyRatio','generationUtilizationRatio','formalProfiles']:previewStorageFields;
 for(const [key,v] of Object.entries(d)){
  if(key==='economicProfiles'){parseEconomicProfiles(v);continue;}
  if(!allowed.includes(key))presetInvalid();if(v===null)continue;
  if(key==='householdVoltageV'){if(!['110','220','380'].includes(v as string))presetInvalid();continue;}
  if(key==='formalProfiles'){
   if(!presetObject(v))presetInvalid();
   for(const [kind,profile] of Object.entries(v)){
    if(!['RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'].includes(kind)||!presetObject(profile))presetInvalid();
    for(const [field,value] of Object.entries(profile)){
     if(!['generationUtilizationRatio','operatingYears','annualDegradationRatio','confidenceRatio'].includes(field))presetInvalid();
     if(value===null)continue;
     if(field==='operatingYears'){if(typeof value!=='string'||!/^[1-9][0-9]{0,3}$/.test(value))presetInvalid();continue;}
     const n=presetDecimal(value);if(n>previewScale||field==='generationUtilizationRatio'&&n===0n||field==='annualDegradationRatio'&&n>=previewScale)presetInvalid();
    }
   }continue;
  }
  if(key==='operatingYears'){if(typeof v!=='string'||!/^[1-9][0-9]{0,3}$/.test(v))presetInvalid();continue;}
  if(key==='chargingStrategy'){if(!['AUTO','RENEWABLE_FIRST','ARBITRAGE_FIRST','VPP_FIRST'].includes(v as string))presetInvalid();continue;}
  if(key==='replacementMode'){if(!['SOH_THRESHOLD','CUMULATIVE_EFC'].includes(v as string))presetInvalid();continue;}
  if(key==='sohThreshold'||key==='confidenceRatio'){const n=presetDecimal(v);if(n>previewScale||key==='sohThreshold'&&n===0n)presetInvalid();continue;}
  if(key==='roof'){if(!['FLAT','SLOPED','COLOR_STEEL'].includes(v as string))presetInvalid();continue;}
  if(key==='installationMode'){if(!['CUSTOM','FLAT','BALANCED','ROOF'].includes(v as string))presetInvalid();continue;}
  if(key==='minimumSpreadMode'){if(!['REFERENCE_RATIO','EXPLICIT_AMOUNT'].includes(v as string))presetInvalid();continue;}
  if(key==='equipmentOverrides'){
   if(!presetObject(v))presetInvalid();for(const [name,entry] of Object.entries(v)){
    if(!['ratedEnergyKwh','ratedChargePowerKw','ratedDischargePowerKw'].includes(name))presetInvalid();if(entry===null)continue;
    if(!presetObject(entry))presetInvalid();if(entry.mode==='PRODUCT')presetKeys(entry,['mode']);
    else if(entry.mode==='PREVIEW_OVERRIDE'){presetKeys(entry,['mode','value']);if(entry.value!==null)presetDecimal(entry.value);}else presetInvalid();
   }continue;
  }
  if(key==='modulesPerString'){if(typeof v!=='string'||! /^[1-9]\d{0,29}$/.test(v))presetInvalid();continue;}
  const n=presetDecimal(v),positive=['safetyRatio','areaUtilizationRatio','totalEfficiencyRatio','powerFactor','soh','chargeEfficiency','dischargeEfficiency','generationUtilizationRatio'];
  if(positive.includes(key)&&(n<=0n||n>previewScale))presetInvalid();
  if(['groundAlbedo','minSoc','maxSoc','initialSoc'].includes(key)&&n>previewScale)presetInvalid();
  if(['availableAreaM2','ratedCapacityKva','projectionFactor'].includes(key)&&n<=0n)presetInvalid();
  if(key==='tiltDeg'&&n>180n*previewScale||key==='azimuthDeg'&&n>360n*previewScale)presetInvalid();
 }
 if(model!=='STORAGE'){if(value.threshold!==null)presetInvalid();}
 else{
  parseStorageThreshold(value.threshold);
  if(Object.hasOwn(d,'minimumSpreadCnyPerKwh')&&d.minimumSpreadMode!=='EXPLICIT_AMOUNT'||d.minimumSpreadMode==='EXPLICIT_AMOUNT'&&!Object.hasOwn(d,'minimumSpreadCnyPerKwh'))presetInvalid();
  if(d.minSoc!=null&&d.maxSoc!=null&&presetDecimal(d.minSoc)>=presetDecimal(d.maxSoc))presetInvalid();
 }
 return JSON.parse(JSON.stringify(value)) as SimulationPreviewDefaults;
}
export async function fetchSimulationPreviewDefaults(model:PreviewModel):Promise<SimulationPreviewDefaults>{
 const response=await catalogFetch('/api/v2/admin/system/simulation-preview-defaults/'+model);
 if(!response.ok)throw Error(response.status===401||response.status===403?'请检查当前管理员登录和权限。':'默认设置暂时无法读取，请重试。');
 return parseSimulationPreviewDefaults(await response.json(),model);
}
export async function saveSimulationPreviewDefaults(current:SimulationPreviewDefaults,defaults:Record<string,unknown>,ratio?:string):Promise<SimulationPreviewDefaults>{
 const candidate={...current,defaults,...(current.threshold?{threshold:{...current.threshold,defaultRatio:ratio??current.threshold.defaultRatio}}:{})};
 let value:SimulationPreviewDefaults;
 try{value=parseSimulationPreviewDefaults(candidate,current.modelCode);}catch(reason){
  // Same typed validator, smaller explicit field sets only for actionable labels.
  // This does not permit a payload rejected by the complete validator.
  const labels:Record<string,string>={roof:'屋顶类型',availableAreaM2:'可用面积',ratedCapacityKva:'变压器容量',safetyRatio:'变压器可用比例',areaUtilizationRatio:'面积利用率',projectionFactor:'投影系数',totalEfficiencyRatio:'光伏档位测算总效率',installationMode:'安装方式',tiltDeg:'安装倾角',azimuthDeg:'安装方位角',groundAlbedo:'地面反射率',modulesPerString:'每串组件数',dcLengthM:'直流线缆长度',acLengthM:'交流线缆长度',powerFactor:'功率因数',minSoc:'最低SOC',maxSoc:'最高SOC',initialSoc:'初始SOC',soh:'SOH',chargeEfficiency:'充电效率',dischargeEfficiency:'放电效率',dischargeLoadReserveKw:'放电负荷余量',equipmentOverrides:'设备测算覆盖',minimumSpreadMode:'最低价差方式',minimumSpreadCnyPerKwh:'最低价差金额'};
  for(const [key,field] of Object.entries(defaults)){
   const coupled=key==='minimumSpreadMode'||key==='minimumSpreadCnyPerKwh';
   const fields=coupled?{minimumSpreadMode:defaults.minimumSpreadMode,...(Object.hasOwn(defaults,'minimumSpreadCnyPerKwh')?{minimumSpreadCnyPerKwh:defaults.minimumSpreadCnyPerKwh}:{})}:{[key]:field};
   try{parseSimulationPreviewDefaults({...candidate,defaults:fields},current.modelCode);}catch{throw Error('请检查'+(labels[key]??'默认设置字段')+'的默认值。');}
  }
  throw reason;
 }
 const response=await catalogFetch('/api/v2/admin/system/simulation-preview-defaults/'+current.modelCode,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({expectedRevision:current.revision,defaults:value.defaults,threshold:value.threshold?{expectedRevision:value.threshold.revision,defaultRatio:value.threshold.defaultRatio}:null})});
 if(!response.ok)throw Error(response.status===409?'默认设置已被更新，请重新读取后保存。':response.status===401||response.status===403?'请检查当前管理员登录和权限。':'默认设置保存失败，请重试。');
 const saved=parseSimulationPreviewDefaults(await response.json(),current.modelCode);
 if(saved.revision!==current.revision+1||saved.threshold&&saved.threshold.revision!==current.threshold!.revision+1)throw Error('默认设置保存响应不一致，请重新读取。');
 return saved;
}

export type StorageThresholdSettings = Readonly<{ revision: number; defaultRatio: string }>;

function parseStorageThreshold(value: unknown): StorageThresholdSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('储能设置响应无效。');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join('|') !== 'defaultRatio|revision'
      || !Number.isSafeInteger(row.revision) || Number(row.revision) < 1
      || typeof row.defaultRatio !== 'string' || row.defaultRatio.length > 160
      || !/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]{1,4})?$/.test(row.defaultRatio)) {
    throw new Error('储能设置响应无效。');
  }
  return Object.freeze({ revision: Number(row.revision), defaultRatio: row.defaultRatio });
}

export async function fetchStorageThresholdSettings(): Promise<StorageThresholdSettings> {
  const response = await catalogFetch('/api/v2/admin/system/storage-threshold-settings');
  if (!response.ok) throw new Error('无法读取储能设置，请重试。');
  return parseStorageThreshold(await response.json());
}

export async function saveStorageThresholdSettings(value: StorageThresholdSettings): Promise<StorageThresholdSettings> {
  const valid = parseStorageThreshold(value);
  const response = await catalogFetch('/api/v2/admin/system/storage-threshold-settings', { method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expectedRevision: valid.revision, defaultRatio: valid.defaultRatio }) });
  if (!response.ok) throw new Error(response.status === 409
    ? '储能设置已被更新，请重新读取后保存。' : '储能设置保存失败，请重试。');
  return parseStorageThreshold(await response.json());
}

function parse(value: unknown): UpdateSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('设置响应无效。');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join('|') !== 'checkMode|intervalDays|revision|startupDelayMinutes'
      || !Number.isSafeInteger(row.revision) || Number(row.revision) < 1
      || !Number.isSafeInteger(row.startupDelayMinutes) || Number(row.startupDelayMinutes) < 0
      || !(row.checkMode === 'EVERY_STARTUP' && row.intervalDays === null
        || row.checkMode === 'INTERVAL_DAYS' && Number.isSafeInteger(row.intervalDays) && Number(row.intervalDays) > 0)) {
    throw new Error('设置响应无效。');
  }
  return Object.freeze({ revision: Number(row.revision), startupDelayMinutes: Number(row.startupDelayMinutes),
    checkMode: row.checkMode as UpdateSettings['checkMode'], intervalDays: row.intervalDays as number | null });
}

export async function fetchSystemSettings(): Promise<UpdateSettings> {
  const response = await catalogFetch('/api/v2/admin/system/update-settings');
  if (!response.ok) throw new Error('无法读取检查更新的时间，请重试。');
  return parse(await response.json());
}

export async function saveSystemSettings(value: UpdateSettings): Promise<UpdateSettings> {
  const valid = parse(value);
  const response = await catalogFetch('/api/v2/admin/system/update-settings', { method: 'PUT',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedRevision: valid.revision,
      startupDelayMinutes: valid.startupDelayMinutes, checkMode: valid.checkMode, intervalDays: valid.intervalDays }) });
  if (!response.ok) throw new Error(response.status === 409 ? '设置已被更新，请重新读取后保存。' : '保存失败，请重试。');
  return parse(await response.json());
}


export interface PlatformContactSettings {
  revision: number;
  phone: string;
  groupQrCode: string | null;
  customerServiceQrCode: string | null;
  officialAccountQrCode?: string | null;
  miniProgramQrCode?: string | null;
  wechatCustomerServiceUrl?: string | null;
}

export const platformContactImageMaxBytes = 512 * 1024;
const platformContactImageUrlLimit = 4 * Math.ceil(platformContactImageMaxBytes / 3) + 'data:image/jpeg;base64,'.length;
const platformContactPath = '/api/v2/admin/system/platform-contact';

function parsePlatformContact(value: unknown): PlatformContactSettings {
  const row = value as Partial<PlatformContactSettings> | null;
  const image = (candidate: unknown): candidate is string | null =>
    candidate === null || (typeof candidate === 'string' && candidate.length <= platformContactImageUrlLimit
      && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(candidate));
  if (!row || !Number.isSafeInteger(row.revision) || Number(row.revision) < 1
      || typeof row.phone !== 'string' || row.phone.length > 80
      || !image(row.groupQrCode) || !image(row.customerServiceQrCode)
      || (row.officialAccountQrCode !== undefined && !image(row.officialAccountQrCode))
      || (row.miniProgramQrCode !== undefined && !image(row.miniProgramQrCode))
      || (row.wechatCustomerServiceUrl != null
        && (typeof row.wechatCustomerServiceUrl !== 'string' || row.wechatCustomerServiceUrl.length > 512))) {
    throw new Error('平台联系方式响应无效。');
  }
  return { revision: Number(row.revision), phone: row.phone,
    groupQrCode: row.groupQrCode, customerServiceQrCode: row.customerServiceQrCode,
    ...(row.officialAccountQrCode !== undefined ? { officialAccountQrCode: row.officialAccountQrCode } : {}),
    ...(row.miniProgramQrCode !== undefined ? { miniProgramQrCode: row.miniProgramQrCode } : {}),
    ...(row.wechatCustomerServiceUrl !== undefined ? { wechatCustomerServiceUrl: row.wechatCustomerServiceUrl } : {}) };
}

export async function fetchPlatformContactSettings(): Promise<PlatformContactSettings> {
  const response = await catalogFetch(platformContactPath);
  if (!response.ok) throw new Error('无法读取平台联系方式，请重试。');
  return parsePlatformContact(await response.json());
}

export async function savePlatformContactSettings(value: PlatformContactSettings): Promise<PlatformContactSettings> {
  const { revision, ...fields } = parsePlatformContact(value);
  const response = await catalogFetch(platformContactPath, { method: 'PUT',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedRevision: revision, ...fields }) });
  if (response.status === 409) throw new Error('联系方式已被更新，请重新读取后保存。');
  if (response.status === 413 || response.status === 422) throw new Error('请核对电话、二维码图片和企业微信客服链接格式。');
  if (!response.ok) throw new Error('平台联系方式保存失败，请重试。');
  return parsePlatformContact(await response.json());
}

