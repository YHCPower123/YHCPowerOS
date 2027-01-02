import {Exact} from './economicDecimal';
import {economicGet,economicFields,type EconomicProfile} from './modelEconomicDefaults';
import type {ModelCode} from './couplingTypes';
/** Data that exists but did not arrive, or a damaged program, is not the same as data that nobody published. */
export const unreadReason=(cause:unknown):'SOURCE'|'UNREAD'|'RUNTIME'=>/_RUNTIME_(?:IDENTITY_INVALID|MISSING|PYTHON_UNAVAILABLE)/u.test(cause instanceof Error?cause.message:String(cause))?'RUNTIME':/^(?:WEATHER_|HTTP_)|HTTP_[45]\d\d|NETWORK|TIMEOUT|Failed to fetch/u.test(cause instanceof Error?cause.message:String(cause))?'UNREAD':'SOURCE';
export interface CouplingInputIssue{model:ModelCode;field:string;reason:'MISSING'|'INVALID'|'SOURCE'|'UNREAD'|'RUNTIME'}
const names:Record<string,string>={sceneId:'应用场景',productId:'设备',moduleId:'光伏组件',inverterId:'光伏逆变器',presetId:'发电采用参数',capacityKw:'装机容量',capacityTier:'装机容量推荐',availableAreaM2:'可用面积',inverterQuantity:'逆变器数量',capacityKwh:'储能容量',chargePowerKw:'单台充电功率',dischargePowerKw:'单台放电功率',minSoc:'最低SOC',maxSoc:'最高SOC',initialSoc:'初始SOC',soh:'首年SOH',chargeEfficiency:'设备充电效率',dischargeEfficiency:'设备放电效率',sohThreshold:'换芯SOH阈值',confidenceRatio:'置信系数',minimumSpreadCnyPerKwh:'有效最低套利价差',dischargeLoadReserveKw:'放电负荷余量',replacementMode:'换芯方式',oneWayLengthM:'交流线缆单程长度',cableProfileId:'交流线损采用参数',cycleLife:'全周期循环次数',cyclesPerPercent:'等效循环次数1%',purchasePrice:'区域购电价格','financing.loanYears':'贷款期限'};
const models:Record<ModelCode,string>={PV:'光伏',WIND:'风电',STORAGE:'储能',CHARGING:'充电桩',DIESEL:'柴油发电'};
Object.assign(names,Object.fromEntries(economicFields.map(f=>[f.group+'.'+f.key,f.label])),{cashTurnoverDays:'现金周转天数',receivableTurnoverDays:'应收账款周转天数',inventoryTurnoverDays:'存货周转天数',payableTurnoverDays:'应付账款周转天数',workingCapitalDaysPerYear:'营运资本年度日数基准',cashCny:'现金年度基数',receivableCny:'应收账款年度基数',inventoryCny:'存货年度基数',payableCny:'应付账款年度基数'});
/** Nonblocking financial guidance; never substitutes a zero or changes the physical request. */
export function couplingFinancialIssues(model:ModelCode,values:Record<string,unknown>,profile:EconomicProfile,refs:Record<string,unknown>):CouplingInputIssue[]{
 const issues:CouplingInputIssue[]=[],missing=(field:string,value:unknown)=>{if(value==null||value==='')issues.push({model,field,reason:'MISSING'});};
 if(model==='PV'&&economicGet(profile,'expense.investmentMode')==='THREE_PART')missing('inverterQuantity',values.inverterQuantity);
 for(const key of ['expense.annualFixedCny','expense.disposalCny'])missing(key,economicGet(profile,key));
 let denominatorRequired=false;
 for(const [days,base] of [['cashTurnoverDays','cashCny'],['receivableTurnoverDays','receivableCny'],['inventoryTurnoverDays','inventoryCny'],['payableTurnoverDays','payableCny']] as const){
  missing(days,refs[days]);if(typeof refs[days]==='string'&&Exact.of(refs[days] as string).compare('0')>0){denominatorRequired=true;missing(base,refs[base]);}
 }
 if(denominatorRequired)missing('workingCapitalDaysPerYear',refs.workingCapitalDaysPerYear);
 return issues;
}
/** New cooperation fields are required only by an explicitly enabled storage rule. */
export function couplingStorageFinancialIssues(selected:readonly ModelCode[],profiles:Partial<Record<ModelCode,EconomicProfile>>,refs:Partial<Record<ModelCode,Record<string,unknown>>>,projectType:string):CouplingInputIssue[]{
 if(!selected.includes('STORAGE'))return [];
 const issues:CouplingInputIssue[]=[],profile=profiles.STORAGE??{},mode=economicGet(profile,'income.storageCooperationMode'),count=economicGet(profile,'income.demandResponseAnnualCount');
 if(mode!=null)for(const model of ['PV','WIND'] as const)if(selected.includes(model)&&!(mode==='SELF_INVESTMENT'&&economicGet(profiles[model]??{},'income.settlementMode')==='SELF_INVESTMENT')&&refs[model]?.renewableStoragePriceCnyPerKwh==null)issues.push({model,field:'renewableStoragePriceCnyPerKwh',reason:'MISSING'});
 if(projectType==='COMMERCIAL_INDUSTRIAL'&&economicGet(profile,'income.auxiliaryIncomeTreatment')!=='POTENTIAL'&&typeof count==='number'&&count>0&&refs.STORAGE?.peakServicePriceCnyPerKwh==null)issues.push({model:'STORAGE',field:'peakServicePriceCnyPerKwh',reason:'MISSING'});
 return issues;
}
Object.assign(names,{firstReplacementYear:'换芯年份',renewableStoragePriceCnyPerKwh:'新能源供储能电价',peakServicePriceCnyPerKwh:'需求侧响应单价'});
export class CouplingInputError extends Error{
 constructor(readonly issues:readonly CouplingInputIssue[]){super('COUPLING_FIELDS_REQUIRED');this.name='CouplingInputError';}
}
export function couplingIssueMessage(issues:readonly CouplingInputIssue[]):string{
 return issues.map(i=>`${models[i.model]}：${names[i.field]??'测算参数'}${i.reason==='RUNTIME'?'没有算出来，电脑版的计算文件不完整，请重新安装电脑版':i.reason==='UNREAD'?'要用的资料（气候、电价或设备）这次没有取到，请检查网络后再试':i.reason==='SOURCE'?'暂无适用的资料':i.reason==='MISSING'?'未填写':'无效，请核对范围及关联条件'}`).join('；')+'。';
}
/** Product schemas permit safe integer life facts. Keep missing distinct from 0. */
export function normaliseProductNumber(value:unknown):string|null{
 if(typeof value==='string'&&/^(0|[1-9]\d{0,29})(\.\d{1,24})?$/.test(value))return value;
 return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?String(value):null;
}
export function couplingModelIssues(model:ModelCode,v:Record<string,unknown>,economic:EconomicProfile,years:number):CouplingInputIssue[]{
 const issues:CouplingInputIssue[]=[];
 const add=(field:string,reason:CouplingInputIssue['reason'])=>{if(!issues.some(i=>i.field===field))issues.push({model,field,reason});};
 const number=(field:string,positive=false,ratio=false)=>{const raw=v[field],text=normaliseProductNumber(raw);if(raw==null||raw===''){add(field,'MISSING');return null;}if(text===null||ratio&&Exact.of(text).compare('1')>0||positive&&Exact.of(text).compare('0')<=0){add(field,'INVALID');return null;}return Exact.of(text);};
 const selected=(field:string)=>{if(typeof v[field]!=='string'||!String(v[field]).trim())add(field,'MISSING');};
 if(model==='PV'){
  for(const k of ['sceneId','moduleId','inverterId','presetId'])selected(k);number('capacityKw',true);
  if(v.inverterQuantity!=null&&(!Number.isSafeInteger(v.inverterQuantity)||Number(v.inverterQuantity)<1))add('inverterQuantity','INVALID');
 }else if(model==='STORAGE'){
  for(const k of ['sceneId','productId','cableProfileId'])selected(k);
  if(v.firstReplacementYear!=null&&(!Number.isSafeInteger(v.firstReplacementYear)||Number(v.firstReplacementYear)<2||Number(v.firstReplacementYear)>years))add('firstReplacementYear','INVALID');
  for(const k of ['capacityKwh','chargePowerKw','dischargePowerKw','cycleLife','cyclesPerPercent'])number(k,true);
  const min=number('minSoc',false,true),max=number('maxSoc',false,true),initial=number('initialSoc',false,true);
  for(const k of ['soh','chargeEfficiency','dischargeEfficiency','confidenceRatio'])number(k,true,true);
  number('sohThreshold',false,true);for(const k of ['minimumSpreadCnyPerKwh','dischargeLoadReserveKw','oneWayLengthM'])number(k);
  if(min&&max&&min.compare(max)>=0)add('maxSoc','INVALID');
  if(initial&&min&&max&&(initial.compare(min)<0||initial.compare(max)>0))add('initialSoc','INVALID');
  if(!['SOH_THRESHOLD','CUMULATIVE_EFC'].includes(String(v.replacementMode??'')))add('replacementMode',v.replacementMode==null?'MISSING':'INVALID');
 }
 const ratio=economicGet(economic,'financing.loanRatio'),term=economicGet(economic,'financing.loanYears');
 if(typeof ratio==='string'&&Exact.of(ratio).compare('0')>0&&term!=null&&(!Number.isSafeInteger(term)||Number(term)<1||Number(term)>years))add('financing.loanYears','INVALID');
 return issues;
}
