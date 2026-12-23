import {Exact,economicSum} from './economicDecimal';
import {settleStorageCooperation,storageResponseCompensation,type StorageCooperation,type StorageResponse,type StorageAllocation} from './storageCooperation';
import type {EconomicBasis,EconomicLine,EconomicPrices} from './modelEconomicSettlement';
import {residentialMonthlySaving,residentialDisplay} from './pvResidentialEconomics';
import {storageNumericFields,storageRuleFields,type StorageReferenceValues} from './storageRevenueReferenceWorkflow';
import type {PvBandClassification} from './pvGenerationClassification';
export interface StorageResourceReservation{kind:'LEASE'|'PEAK'|'FREQUENCY';energyKwh:string;powerKw:string;fromYear:number;toYearExclusive:number}
export interface StorageLeaseInput{enabled:boolean;energyKwh:string|null;powerKw:string|null;price:string|null;fromYear:string;toYearExclusive:string}
export interface StorageServiceInput extends StorageLeaseInput{quantity:string|null;include:boolean;performance:string|null}
export type StorageIncomeTreatment='ACTUAL'|'POTENTIAL';
export interface StorageEconomicOptions{auxiliaryIncomeTreatment?:StorageIncomeTreatment|null;capacityIncomeTreatment?:StorageIncomeTreatment|null;cooperation?:StorageCooperation;response?:StorageResponse;projectType:'RESIDENTIAL'|'COMMERCIAL_INDUSTRIAL'|'UTILITY_SCALE';values:StorageReferenceValues;source:unknown;
 capacity:{ownPowerKw:string|null;leasedPowerKw:string|null;leasedEligibility:'ELIGIBLE'|'INELIGIBLE'|null};lease:StorageLeaseInput;peak:StorageServiceInput;frequency:StorageServiceInput}
export interface StorageExactConfiguration{charge:Exact[];discharge:Exact[];repeatCharge:Exact[];repeatDischarge:Exact[]}
export interface StorageExactBasis{mode:'LOAD'|'GRID';timestamps:string[];load:Exact[];configurations:StorageExactConfiguration[];ids:number[];factors:Exact[];classification?:PvBandClassification|null;reservations?:StorageResourceReservation[]}
export function storageEconomicOptions(projectType:StorageEconomicOptions['projectType']):StorageEconomicOptions{
 const lease=():StorageLeaseInput=>({enabled:false,energyKwh:null,powerKw:null,price:null,fromYear:'',toYearExclusive:''});
 return {projectType,values:Object.fromEntries([...storageNumericFields,...storageRuleFields].map(k=>[k,null])) as StorageReferenceValues,source:null,
  capacity:{ownPowerKw:null,leasedPowerKw:null,leasedEligibility:null},lease:lease(),peak:{...lease(),quantity:null,include:false,performance:null},frequency:{...lease(),quantity:null,include:false,performance:null}};
}
const number=(v:string|null|undefined):Exact|null=>{if(v==null||v==='')return null;const n=Exact.of(v);if(n.compare('0')<0)throw Error('STORAGE_REVENUE_NEGATIVE');return n;};
const amount=(q:Exact|null,p:Exact|null)=>q?.compare('0')===0?Exact.of('0'):q===null||p===null?null:q.mul(p);
function period(row:StorageLeaseInput,n:number):[number,number]|null{
 if(!/^[1-9]\d*$/.test(row.fromYear)||! /^[1-9]\d*$/.test(row.toYearExclusive))return null;
 const a=Number(row.fromYear),b=Number(row.toYearExclusive);if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a>=b||b>n+1)return null;return [a,b];
}
export function storageResourceReservations(o:StorageEconomicOptions,n:number):StorageResourceReservation[]{
 if(o.projectType!=='UTILITY_SCALE')return [];
 return (['lease','peak','frequency'] as const).flatMap(key=>{const row=o[key];if(!row.enabled)return [];
  const dates=period(row,n),e=number(row.energyKwh),p=number(row.powerKw);
  if(!dates||e===null||p===null){if(key==='lease')throw Error('请补齐出租电量、占用功率及明确租赁年段。');return [];}
  return [{kind:({lease:'LEASE',peak:'PEAK',frequency:'FREQUENCY'} as const)[key],energyKwh:e.text(),powerKw:p.text(),fromYear:dates[0],toYearExclusive:dates[1]}];});
}
export interface StorageFinanceMonth{month:string;chargeKwh:string;dischargeKwh:string;originalLoadKwh:string;remainingLoadKwh:string;
 chargeCny:string|null;saleCny:string|null;savingCny:string|null;chargeByBandKwh:string[]|null;dischargeByBandKwh:string[]|null;
 chargeBands?:{quantityKwh:string;unitPriceCnyPerKwh:string|null;amountCny:string|null}[];dischargeBands?:{quantityKwh:string;unitPriceCnyPerKwh:string|null;amountCny:string|null}[];
 residential?:ReturnType<typeof residentialDisplay>;originalBillCny?:string|null;remainingBillCny?:string|null}
export interface StorageFinanceYear{cooperation?:StorageAllocation;year:number;chargeKwh:string;dischargeKwh:string;chargeCny:string|null;saleCny:string|null;savingCny:string|null;months:StorageFinanceMonth[]}
/** Reuse one exact hourly price projection and aggregate each resource path once.
 * No future catalog reads, persistent cache, dispatch, or rounded input replay. */
export function settleStorageOperations(basis:EconomicBasis,prices:Record<number,EconomicPrices>,options:StorageEconomicOptions,cooperationForYear?:(year:number)=>StorageCooperation|undefined){
 const s=basis.storage;if(!s)throw Error('STORAGE_EXACT_V11_REQUIRED');
 if((s.mode==='GRID')!==(options.projectType==='UTILITY_SCALE'))throw Error('STORAGE_DESTINATION_MISMATCH');
 if(s.reservations){const normalize=(rows:StorageResourceReservation[])=>rows.map(r=>[r.kind,Exact.of(r.energyKwh).text(),Exact.of(r.powerKw).text(),r.fromYear,r.toYearExclusive]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
  if(JSON.stringify(normalize(s.reservations))!==JSON.stringify(normalize(storageResourceReservations(options,basis.operatingYears))))throw Error('参数已修改，请等测算完成后再查看收益。');}
 const income:EconomicLine[]=[],expense:EconomicLine[]=[],years:StorageFinanceYear[]=[];
 const zero=()=>Exact.of('0');const nullableSum=(xs:(Exact|null)[])=>xs.some(x=>x===null)?null:economicSum(xs as Exact[]);
 const line=(year:number,code:string,classification:EconomicLine['classification'],v:Exact|null,reason:string|null=null,monthly?:{month:string;amountCny:string|null}[])=>{
  if((['demandResponse','peak','frequency'].includes(code)?options.auxiliaryIncomeTreatment:['capacity','leasedCapacity','lease'].includes(code)?options.capacityIncomeTreatment:null)==='POTENTIAL')classification='POTENTIAL';
  const item:EconomicLine={year,code,classification,amountCny:v?.text()??null,status:classification==='POTENTIAL'?'POTENTIAL':v===null?'MISSING':'COMPLETE',reason,...(monthly?{monthly}: {})};
  (classification==='EXPENSE'?expense:income).push(item);return item;
 };
 const counts=s.classification?.minuteCounts,classified=counts?.length===s.timestamps.length&&counts.every(r=>r.length===5&&r.every(v=>Number.isInteger(v)&&v>=0&&v<=60)&&r.reduce((a,b)=>a+b,0)===60);
 const shares=Array.from({length:61},(_,i)=>Exact.of(String(i)).div('60'));
 type Band={c:Exact;d:Exact;cost:Exact|null;sale:Exact|null};type Month={month:string;c:Exact;d:Exact;load:Exact;originalBill:Exact|null;cost:Exact|null;sale:Exact|null;bands:Band[]};
 const cache=new Map<string,Month[]>(),signatures=new WeakMap<object,string>();
 const signature=(rows:readonly unknown[]|undefined)=>{if(!rows)return 'MISSING';let key=signatures.get(rows);if(key===undefined){key=rows.map(v=>v instanceof Exact?v.n+'/'+v.d:v??'?').join('|');signatures.set(rows,key);}return key;};
 const aggregate=(id:number,repeated:boolean,price:EconomicPrices|undefined)=>{
  const key=String(id)+':'+repeated+':'+signature(price?.purchase)+':'+signature(price?.export);const previous=cache.get(key);if(previous)return previous;
  const config=s.configurations[id]!,charge=repeated?config.repeatCharge:config.charge,discharge=repeated?config.repeatDischarge:config.discharge;
  const months=new Map<string,Month>();const pmap=new Map<string,Exact>();const rate=(v:any)=>{if(v==null)return null;if(v instanceof Exact)return v;let p=pmap.get(v);if(!p){p=Exact.of(v);pmap.set(v,p);}return p;};
  for(let i=0;i<s.timestamps.length;i++){
   const month=s.timestamps[i]!.slice(0,7);let m=months.get(month);if(!m){m={month,c:zero(),d:zero(),load:zero(),originalBill:zero(),cost:zero(),sale:zero(),bands:Array.from({length:5},()=>({c:zero(),d:zero(),cost:zero(),sale:zero()}))};months.set(month,m);}
   const c=charge[i]!,d=discharge[i]!;m.c=m.c.add(c);m.d=m.d.add(d);m.load=m.load.add(s.load[i]!);const bill=amount(s.load[i]!,rate(price?.purchase?.[i]));m.originalBill=m.originalBill===null||bill===null?null:m.originalBill.add(bill);
   const purchase=amount(c,rate(price?.purchase?.[i])),sale=amount(d,rate(s.mode==='GRID'?price?.export?.[i]??price?.purchase?.[i]:price?.purchase?.[i]));
   m.cost=m.cost===null||purchase===null?null:m.cost.add(purchase);m.sale=m.sale===null||sale===null?null:m.sale.add(sale);
   if(classified)for(let b=0;b<5;b++){const minutes=counts![i]![b]!;if(!minutes)continue;const band=m.bands[b]!,share=shares[minutes]!;
    if(c.n){band.c=band.c.add(c.mul(share));band.cost=band.cost===null||purchase===null?null:band.cost.add(purchase.mul(share));}
    if(d.n){band.d=band.d.add(d.mul(share));band.sale=band.sale===null||sale===null?null:band.sale.add(sale.mul(share));}
   }
  }
  const result=[...months.values()];cache.set(key,result);return result;
 };
 for(let i=0;i<basis.operatingYears;i++){
  const year=i+1,price=prices[year]??prices[1],factor=s.factors[i]!,original=aggregate(s.ids[i]!,i>0,price);
  const costs:(Exact|null)[]=[],sales:(Exact|null)[]=[],savings:(Exact|null)[]=[];
  const months:StorageFinanceMonth[]=original.map(m=>{
   const month=String(Number(m.month.slice(0,4))+i)+m.month.slice(4),c=m.c.mul(factor),d=m.d.mul(factor),remaining=m.load.add(c).sub(d);
   if(s.mode==='LOAD'&&remaining.compare('0')<0)throw Error('STORAGE_LOAD_BOUNDARY_INVALID');
   let cost=m.cost?.mul(factor)??null,sale=m.sale?.mul(factor)??null,saving=s.mode==='LOAD'?(cost===null||sale===null?null:sale.sub(cost)):null;
   let resident:StorageFinanceMonth['residential']|undefined,originalBill:string|null|undefined=m.originalBill?.text()??null,remainingBill:string|null|undefined=m.originalBill===null||saving===null?null:m.originalBill.sub(saving).text();
   if(options.projectType==='RESIDENTIAL'){
    const ref=price?.residential;const a=ref?residentialMonthlySaving(month,m.load,'0',ref):null,b=ref?residentialMonthlySaving(month,remaining,'0',ref):null;
    originalBill=a?.exactOriginalBill?.text()??null;remainingBill=b?.exactOriginalBill?.text()??null;
    saving=a?.exactOriginalBill!=null&&b?.exactOriginalBill!=null?a.exactOriginalBill.sub(b.exactOriginalBill):null;
    resident=a?{...residentialDisplay(a),remainingLoadKwh:remaining.text(),remainingBillCny:remainingBill,benefitCny:saving?.text()??null,
     tiers:a.tiers.map((t,k)=>({...t,remainingKwh:b?.tiers[k]?.originalKwh??null,remainingBillCny:b?.tiers[k]?.originalBillCny??null}))}:undefined;cost=null;sale=null;
   }
   costs.push(cost);sales.push(sale);savings.push(saving);
   const bands=(quantity:'c'|'d',amount:'cost'|'sale')=>m.bands.map(b=>({quantityKwh:b[quantity].mul(factor).text(),unitPriceCnyPerKwh:b[quantity].n?b[amount]?.div(b[quantity]).text()??null:'0',amountCny:b[amount]?.mul(factor).text()??null}));
   return {month,chargeKwh:c.text(),dischargeKwh:d.text(),originalLoadKwh:m.load.text(),remainingLoadKwh:remaining.text(),chargeCny:cost?.text()??null,saleCny:s.mode==='GRID'?sale?.text()??null:null,
    savingCny:saving?.text()??null,chargeByBandKwh:classified?m.bands.map(b=>b.c.mul(factor).text()):null,dischargeByBandKwh:classified?m.bands.map(b=>b.d.mul(factor).text()):null,
    ...(classified?{chargeBands:bands('c','cost'),dischargeBands:bands('d','sale')}:{}),originalBillCny:originalBill??null,remainingBillCny:remainingBill??null,...(resident?{residential:resident}: {})};
  });
  const cost=nullableSum(costs),sale=nullableSum(sales),saving=nullableSum(savings);
  years.push({year,chargeKwh:economicSum(months.map(m=>m.chargeKwh)).text(),dischargeKwh:economicSum(months.map(m=>m.dischargeKwh)).text(),chargeCny:cost?.text()??null,saleCny:s.mode==='GRID'?sale?.text()??null:null,savingCny:saving?.text()??null,months});
  if(options.projectType==='RESIDENTIAL')line(year,'residentSaving','AVOIDED_COST',saving,null,months.map(m=>({month:m.month,amountCny:m.savingCny})));
  else{
   line(year,s.mode==='GRID'?'storageGridSale':'dischargeSaving',s.mode==='GRID'?'DIRECT_CASH':'AVOIDED_COST',sale,null,months.map(m=>({month:m.month,amountCny:s.mode==='GRID'?m.saleCny:m.saleCny===null?original[months.indexOf(m)]!.sale?.mul(factor).text()??null:m.saleCny})));
   line(year,'gridPurchase','EXPENSE',cost,null,months.map(m=>({month:m.month,amountCny:m.chargeCny})));
  }
  const yearRow=years[years.length-1]!;
  const cooperation=cooperationForYear?.(year)??options.cooperation;
  if(cooperation){
   const net=options.projectType==='RESIDENTIAL'?saving:cost===null||sale===null?null:sale.sub(cost);
   const originalBill=nullableSum(months.map(m=>m.originalBillCny===null||m.originalBillCny===undefined?null:Exact.of(m.originalBillCny)));
   yearRow.cooperation=settleStorageCooperation(cooperation,net,Exact.of(yearRow.dischargeKwh),cost,originalBill);
   if(cooperation.mode==='FIXED_PRICE'){
    for(let i=income.length-1;i>=0;i--)if(income[i]!.year===year&&['residentSaving','dischargeSaving','storageGridSale'].includes(income[i]!.code))income.splice(i,1);
    for(let i=expense.length-1;i>=0;i--)if(expense[i]!.year===year&&expense[i]!.code==='gridPurchase')expense.splice(i,1);
    line(year,'storageFixedSettlement','DIRECT_CASH',yearRow.cooperation.investorEnergyCny===null?null:Exact.of(yearRow.cooperation.investorEnergyCny));
   }else if(cooperation.mode==='EMC')line(year,'storageOwnerShare','EXPENSE',yearRow.cooperation.ownerNetBenefitCny===null?null:Exact.of(yearRow.cooperation.ownerNetBenefitCny));
  }
  if(options.projectType==='COMMERCIAL_INDUSTRIAL'&&options.response)line(year,'demandResponse','DIRECT_CASH',storageResponseCompensation(options.response,options.values.peakServicePriceCnyPerKwh));
  if(options.projectType!=='UTILITY_SCALE')continue;
  const o=options,leasePeriod=period(o.lease,basis.operatingYears),leaseActive=o.lease.enabled&&leasePeriod!==null&&year>=leasePeriod[0]&&year<leasePeriod[1];
  const eligible=o.values.leasedCapacityPaymentRule??o.capacity.leasedEligibility;
  const own=number(o.capacity.ownPowerKw),leased=number(o.capacity.leasedPowerKw),base=number(o.values.capacityPriceCnyPerKwYear);
  line(year,'capacity','DIRECT_CASH',amount(own,base),own===null?'自营计费功率未明确':null);
  line(year,'leasedCapacity',leaseActive&&eligible===null?'POTENTIAL':'DIRECT_CASH',!leaseActive||eligible==='INELIGIBLE'?zero():eligible==='ELIGIBLE'?amount(leased,base):null,leaseActive&&eligible===null?'出租部分容量收益资格未明确，不计直接现金':null);
  line(year,'lease','DIRECT_CASH',!o.lease.enabled||leasePeriod!==null&&!leaseActive?zero():leasePeriod===null?null:amount(number(o.lease.energyKwh),number(o.lease.price??o.values.leasePriceCnyPerKwhYear)));
  for(const key of ['peak','frequency'] as const){
   const row=o[key],dates=period(row,basis.operatingYears),active=dates!==null&&year>=dates[0]&&year<dates[1];
   if(!row.enabled||dates!==null&&!active){line(year,key,'DIRECT_CASH',zero());continue;}
   const resource=o.values[key==='peak'?'peakServiceResourceRule':'frequencyServiceResourceRule'],stack=o.values[key==='peak'?'peakServiceStackingRule':'frequencyServiceStackingRule'];
   const knownResources=(number(row.energyKwh)?.compare('0')??0)>0&&(number(row.powerKw)?.compare('0')??0)>0&&dates!==null;
   let v=dates?amount(number(row.quantity),number(row.price??o.values[key==='peak'?'peakServicePriceCnyPerKwh':'frequencyMileagePriceCnyPerKw'])):null;
   if(key==='frequency'){
    const mode=o.values.frequencyPerformanceMode;
    if(mode==='SEPARATE')v=amount(v,number(row.performance));else if(mode!=='NONE'&&mode!=='INCLUDED_IN_PRICE')v=null;
   }
   const admitted=knownResources&&resource==='DEDICATED'&&stack==='ALLOWED'&&(options.auxiliaryIncomeTreatment==='ACTUAL'||row.include)&&v!==null;
   line(year,key,admitted?'DIRECT_CASH':'POTENTIAL',v,admitted?'项目显式纳入的辅助服务情景收益，非已实现结算':'服务量、专用资源、叠加规则或资格还没有全部确认，只列为潜在收入');
  }
 }
 return {method:'STORAGE_HOURLY_REVENUE_V1' as const,years,income,expense,options:JSON.parse(JSON.stringify(options)) as StorageEconomicOptions,priceAssumption:'FIRST_YEAR_SAME_SELECTED_HOURLY_PRICES' as const};
}

export function storageIncomeTreatments(profile:Record<string,unknown>):Pick<StorageEconomicOptions,'auxiliaryIncomeTreatment'|'capacityIncomeTreatment'>{const income=profile.income as Record<string,unknown>|undefined;return Object.fromEntries(['auxiliaryIncomeTreatment','capacityIncomeTreatment'].flatMap(k=>income?.[k]==='ACTUAL'||income?.[k]==='POTENTIAL'?[[k,income[k]]]:[]));}
