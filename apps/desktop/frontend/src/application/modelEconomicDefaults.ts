import {validateAnnualAdjustments,annualAdjustmentPath} from './couplingAnnualSettlement';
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
  "label": "后续年度税档",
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
    if(path==='taxParameters.projectTierOverride'){if(typeof v!=='boolean')economicInvalid();continue;}
    if(path==='source'){if(v!==null&&(typeof v!=='string'||v.length>1000))economicInvalid();continue;}
    if(path===annualAdjustmentPath){validateAnnualAdjustments(v);continue;}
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

