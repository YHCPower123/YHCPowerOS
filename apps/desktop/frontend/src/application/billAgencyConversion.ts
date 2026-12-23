import {readCouplingTariffReference} from './couplingTariffReference';
import {Exact} from './economicDecimal';
import {readAgencyPrice} from './billAgencyPrice';
import {copyFormal} from './simulationPresets';
import {parseProxyTariffRules,selectProxyTariffRule,type ProxyTariffRules} from '../infrastructure/proxyTariffRuleBridge';
import {billTouDailyHours,billTouLabels,billTouTiers} from './couplingBillPeriods';
import {billCellOrigin} from './couplingBill';
import type {CouplingCommon,EnergyBillInput} from './couplingTypes';
import type {CatalogQueryWorkflow} from './catalogQueryWorkflow';
import type {CatalogContentScope} from './catalogTypes';
const fees=['transmissionDistribution','lineLoss','systemOperation','governmentFund','otherFees'] as const;
type Fee=typeof fees[number];
const feeLabels:Record<Fee,string>={transmissionDistribution:'输配电费',lineLoss:'线损费',systemOperation:'系统运行费',governmentFund:'基金附加',otherFees:'其他费用'};
const codes:Record<string,Fee>={TRANSMISSION_DISTRIBUTION_FEE:'transmissionDistribution',LINE_LOSS_FEE:'lineLoss',SYSTEM_OPERATION_FEE:'systemOperation',GOVERNMENT_FUND_SURCHARGE:'governmentFund'};
export interface AgencyMonthBasis{month:string;tariffReleaseId:string;priceAreaObjectId:string;agencyPurchasePrice:string|null;fees:Record<Fee,string|null>;baselinePrices:(string|null)[];tiers:boolean[]}
export interface AgencyPriceBasis{version:1;contextKey:string;formalRevision:number;ruleJson:string;months:AgencyMonthBasis[]}
export function agencyContext(c:CouplingCommon,b:EnergyBillInput){return JSON.stringify([c.countryCode,c.provinceObjectId,c.cityObjectId,c.countyObjectId,c.businessMonth,b.tariffScope,b.months.map(m=>m.month)]);}
/** Components are formal amounts, never reconstructed from final retail prices. */
export function agencyMonthBasis(data:Record<string,any>,releaseId:string):AgencyMonthBasis{
 const values=Object.fromEntries(fees.map(k=>[k,null])) as Record<Fee,string|null>;
 const parts=data.components as {componentCode:string;energyPrice:string}[]|undefined,pending=data.pendingComponentCodes as string[]|undefined;
 if(Array.isArray(parts)&&Array.isArray(pending)){
  for(const [code,key]of Object.entries(codes)){const rows=parts.filter(p=>p.componentCode===code);if(rows.length===1&&!pending.includes(code)&&typeof rows[0]!.energyPrice==='string'){Exact.of(rows[0]!.energyPrice);values[key]=rows[0]!.energyPrice;}}
  // An explicit complete component list with only the four named fees has no other fee.
  if(!parts.some(p=>!codes[p.componentCode]&&p.componentCode!=='AGENCY_PURCHASE_PRICE')&&!pending.some(p=>!codes[p]))values.otherFees='0';
 }
 const rates=data.rates as {tierCode:string;energyPrice:string|null}[];
 return {month:data.billingPeriod,tariffReleaseId:releaseId,priceAreaObjectId:data.priceAreaObjectId,agencyPurchasePrice:readAgencyPrice(data),fees:values,baselinePrices:billTouTiers.map(t=>rates?.find(r=>r.tierCode===t)?.energyPrice??null),tiers:billTouTiers.map(t=>!!rates?.some(r=>r.tierCode===t))};
}
/** Explicit bill edit/adoption only. Both readers are local SQLite ports. */
export async function prepareAgencyBasis(c:CouplingCommon,b:EnergyBillInput,catalog:CatalogQueryWorkflow|null|undefined,scope:CatalogContentScope|null|undefined,rules:{read():Promise<ProxyTariffRules>}|null|undefined,areaKey?:string):Promise<AgencyPriceBasis>{
 const contextKey=agencyContext(c,b),saved=b.agencyConversion?.contextKey===contextKey?b.agencyConversion:null;
 // Reopening a saved project needs no current reader. Explicit bill editing does.
 if(saved&&!rules&&!areaKey)return copyFormal(saved);
 if(!catalog||!scope||scope.countryCode!==c.countryCode||!rules||!c.provinceObjectId)throw Error('当地电价资料还没有更新，请先更新数据。');
 const current=await rules.read();
 const dimensionsForRule:Record<string,string|boolean>={...b.tariffScope,taxIncluded:b.tariffScope.taxIncluded==='true'};
 const geoDimensions:Record<string,string>={provinceObjectId:c.provinceObjectId,catalogType:'tou-plans'};
 if(c.cityObjectId)geoDimensions.cityObjectId=c.cityObjectId;if(c.countyObjectId)geoDimensions.countyObjectId=c.countyObjectId;
 // The same authoritative city resolver used by TOU and bill tariffs chooses each month's area.
 // Saved same-context facts already contain their resolved areas; no repeated preparation on reopen.
 const dimensions={...Object.fromEntries(Object.entries(b.tariffScope).filter(([k])=>k!=='taxIncluded')),priceComponent:'TOTAL_RETAIL_TOU',taxIncluded:b.tariffScope.taxIncluded==='true'};
 const reference=saved?null:await readCouplingTariffReference(c,catalog,scope,dimensions);
 const sourceMonth=(month:string)=>reference?.monthMapping[month]??month;
 const priceAreas=saved?saved.months.map(m=>m.priceAreaObjectId):await Promise.all(b.months.map(async row=>{
  const geo=await catalog.geo(scope,{priceAreaObjectId:'',month:sourceMonth(row.month),dimensions:geoDimensions});
  if(geo.response.status!=='RESOLVED'||!geo.response.priceAreaObjectId)throw Error(row.month+'还不能确定项目所在的电价区域，请核对项目城市；保留原电价。');
  return geo.response.priceAreaObjectId;
 }));
 const selections=(priceAreas.length?[...new Set(priceAreas)]:[undefined]).map(id=>selectProxyTariffRule(current,c.provinceObjectId!,areaKey,id,dimensionsForRule));
 for(const selected of selections)if(selected.status!=='AVAILABLE'||selected.record.release.schemaVersion!=='2.0.0')throw Error(selected.status==='AMBIGUOUS'?'还不能确定项目所在的电价区域，保留原电价。':'项目所在城市暂不支持自动换算电价，保留原电价。');
 const selection=selections[0]!;if(selection.status!=='AVAILABLE')throw Error('暂时无法换算当地电价。');
 if(selections.some(x=>x.status!=='AVAILABLE'||x.record.release.releaseId!==selection.record.release.releaseId))throw Error('项目各月对应的电价区域不一致，请核对项目城市；保留原电价。');
 if(saved)return {...copyFormal(saved),formalRevision:current.formalRevision,ruleJson:JSON.stringify(selection.record)};

 const months=await Promise.all(b.months.map(async (row,index)=>{
  const priceAreaObjectId=priceAreas[index]!;
  const record=(await catalog.query(scope,{catalogType:'proxy-tariffs',priceAreaObjectId,month:sourceMonth(row.month),dimensions})).response.record;
  if(!record||record.release.status!=='PUBLISHED')throw Error(row.month+'当地电价还没有更新，请先更新数据。');
  return agencyMonthBasis(record.data,record.release.releaseId);
 }));
 return {version:1,contextKey,formalRevision:current.formalRevision,ruleJson:JSON.stringify(selection.record),months};
}
type BillMonth=EnergyBillInput['months'][number];
const enteredAgency=(row:BillMonth)=>billCellOrigin(row,'agencyPurchasePriceCnyPerKwh')==='USER'
 ?row.agencyPurchasePriceCnyPerKwh||null:null;
const enteredBand=(row:BillMonth,i:number)=>billCellOrigin(row,'bandPrices',i)==='USER'?row.bandPrices[i]||null:null;
export function hasAgencyPriceInput(bill:EnergyBillInput){
 return bill.months.some(row=>enteredAgency(row)!==null||row.bandPrices.some((_,i)=>enteredBand(row,i)!==null));
}

export function deriveAgencyBill(input:EnergyBillInput):{bill:EnergyBillInput;issues:string[]}{
 const bill=copyFormal(input),basis=bill.agencyConversion,issues:string[]=[];
 if(!basis)return {bill,issues:['本省的电价算法还没有更新，保留原五档电价。']};
 const r=JSON.parse(basis.ruleJson),country=r.data?.countryCode;
 parseProxyTariffRules({contractVersion:'1.0.0',countryCode:country,regionObjectId:null,formalRevision:basis.formalRevision,records:[r]},country);
 const calc=r.data.calculation;if(r.data.pricingMode!=='RATIO')return {bill,issues:['该地区需要实际交易电价，请手动填写。']};
 const factor=(tier:typeof billTouTiers[number]):Exact|null=>{
  switch(tier){
   case 'FLAT':return Exact.of('1');
   case 'PEAK':return calc.peakUpliftRatio==null?null:Exact.of('1').add(calc.peakUpliftRatio);
   case 'VALLEY':return calc.valleyReductionRatio==null?null:Exact.of('1').sub(calc.valleyReductionRatio);
   case 'SHARP':return calc.sharpEnabled!==true||calc.sharpUpliftRatio==null||!calc.sharpBase?null:
    factor(calc.sharpBase)?.mul(Exact.of('1').add(calc.sharpUpliftRatio))??null;
   case 'DEEP_VALLEY':return calc.deepValleyEnabled!==true||calc.deepValleyReductionRatio==null||!calc.deepValleyBase?null:
    factor(calc.deepValleyBase)?.mul(Exact.of('1').sub(calc.deepValleyReductionRatio))??null;
  }
 };
 const factors=billTouTiers.map(factor),hasInput=hasAgencyPriceInput(bill);
 let ratioSum=Exact.of('0'),ratioCount=0;
 const months=bill.months.map(row=>{
  const base=basis.months.find(m=>m.month===row.month)??basis.months.find(m=>m.month.slice(5)===row.month.slice(5));
  const hours=billTouDailyHours(bill.touPlan,row.month);
  const tiers=hours.every(value=>value!==null)?hours.map(value=>value!=='0'):base?.tiers;
  const direct=enteredAgency(row),entered=row.bandPrices.map((_,i)=>enteredBand(row,i));
  const missing=base?fees.filter(k=>base.fees[k]===null):fees;
  let floating=Exact.of('0'),fixed=Exact.of('0');
  if(base&&!missing.length)for(const k of fees){
   if(calc.componentParticipation[k]===true)floating=floating.add(base.fees[k]!);else fixed=fixed.add(base.fees[k]!);
  }
  let anchor=direct===null?null:Exact.of(direct);
  if(anchor===null&&base&&!missing.length){
   // Flat is the direct inverse. When it is unavailable use a supported active band.
   for(const band of [2,1,3,0,4]){
    const price=entered[band],f=factors[band];
    if(!tiers?.[band]||price==null||!f||f.compare('0')===0)continue;
    anchor=Exact.of(price).sub(fixed).div(f).sub(floating);
    break;
   }
  }
  if(anchor!==null){
   const platform=base?.agencyPurchasePrice;
   if(platform!=null&&Exact.of(platform).compare('0')!==0){
    ratioSum=ratioSum.add(anchor.div(platform));ratioCount++;
   }else issues.push(row.month+'缺少有效原始代理购电价，无法用于跨月推算。');
  }else if(entered.some(price=>price!==null)){
   issues.push(row.month+(missing.length?'缺少'+missing.map(k=>feeLabels[k]).join('、'):'没有可反算的有效分档价')+'，已保留账单电价。');
  }
  return {row,base,tiers,direct,entered,anchor,floating,fixed,missing};
 });
 const ratio=ratioCount?ratioSum.div(String(ratioCount)):null;
 for(const {row,base,tiers,direct,entered,anchor,floating,fixed,missing} of months){
  if(!base){if(hasInput)issues.push(row.month+'缺少原始电价。');continue;}
  const agency=anchor?.text(4)??(ratio&&base.agencyPurchasePrice!==null?Exact.of(base.agencyPurchasePrice).mul(ratio).text(4):null);
  if(agency===null&&!row.agencyDerived)continue;
  row.origins??={totalKwh:billCellOrigin(row,'totalKwh'),bandKwh:row.bandKwh.map((_,i)=>billCellOrigin(row,'bandKwh',i)),
   bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i))};
  if(direct===null){
   row.agencyPurchasePriceCnyPerKwh=agency??base.agencyPurchasePrice;
   row.origins.agencyPurchasePrice=agency!==null?'SIMULATED':base.agencyPurchasePrice!==null?'PLATFORM':null;
  }
  const rate=direct??agency;
  const computed=rate!==null&&!missing.length?factors.map((f,i)=>tiers?.[i]?f?.mul(floating.add(rate)).add(fixed).text(4)??null:'0'):null;
  if(rate!==null){
   if(missing.length)issues.push(row.month+'缺少'+missing.map(k=>feeLabels[k]).join('、')+'，无法模拟分档电价。');
   else{
    const unknown=billTouLabels.filter((_,i)=>computed?.[i]===null&&entered[i]===null);
    if(unknown.length)issues.push(row.month+'缺少'+unknown.join('、')+'档换算规则，已保留原电价。');
   }
  }
  for(let i=0;i<5;i++)if(entered[i]===null){
   const price=computed?.[i]??null;
   if(price!==null){row.bandPrices[i]=price;row.origins.bandPrices[i]='SIMULATED';}
   else if(row.origins.bandPrices[i]==='SIMULATED'){
    row.bandPrices[i]=base.baselinePrices[i]??null;row.origins.bandPrices[i]=row.bandPrices[i]===null?null:'PLATFORM';
   }
  }
  if(agency!==null)row.agencyDerived=true;
  else delete row.agencyDerived;
 }
 return {bill,issues};
}
