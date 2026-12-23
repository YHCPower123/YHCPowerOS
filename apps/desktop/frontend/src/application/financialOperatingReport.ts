import {Exact} from './economicDecimal';
import type {FinancialOperatingAccount,FinancialOperatingLine,FinancialScope,OperatingKind} from './financialTypes';
export const operatingLabels:Record<string,string>={fuel:'柴油燃料',demandBenefit:'需量收益',outageAvoidance:'避免停电损失',internalSupply_STORAGE:'新能源供储能收入',internalSupply_CHARGING:'供充电桩收入',internalPurchase_PV:'储能／充电桩购光伏电',internalPurchase_WIND:'储能／充电桩购风电',internalPurchase_STORAGE:'购储能电',internalPurchase_DIESEL:'购柴油供电',actualSupplyContract:'供用户结算收入',marketExport:'上网交易收入',mechanismExport:'机制上网收入',mechanismAdjustment:'机制差额结算',avoidedCost:'自用放电／发电节省电费',storageGridSale:'储能上网收入',storageFixedSettlement:'储能固定结算收入',chargingElectricity:'充电电费收入',chargingService:'充电服务收入',dieselSale:'柴油售电收入',demandResponse:'需求侧响应补偿',capacity:'自营容量补偿',leasedCapacity:'出租容量补偿',lease:'容量租赁',peak:'调峰服务',frequency:'调频服务',carbon:'碳减排收益',gridPurchase:'市电购电',operation:'运行维护',fixed:'其他固定支出',rent:'场地租金',replacement:'储能换芯投资',disposal:'期末处置',thirdParty:'第三方分成',storageOwnerShare:'EMC业主分成',insurance:'保险费',management:'管理费',internalSupply:'内部供能收入',internalPurchase:'内部购能支出',commonOperation:'公共运营支出'};
const modelNames:Record<string,string>={PV:'光伏',WIND:'风电',STORAGE:'储能',CHARGING:'充电桩',DIESEL:'柴油发电',COMMON:'公共'};
export function financialNumber(value:string|null|undefined,places=2):string{
 if(value==null)return '待补';const n=Exact.of(value);if(!n.n)return '-';
 const raw=n.text(places),[whole,fraction='']=raw.split('.');return whole!.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(places?'.'+fraction.padEnd(places,'0'):'');
}
export interface OperatingRow extends FinancialOperatingLine{model:FinancialScope;label:string}
/** Read saved first-year / annual statistics, never repeat simulation or settlement. */
export function operatingRows(accounts:readonly FinancialOperatingAccount[],scope:FinancialScope|'COMBINED',lifecycle:boolean):OperatingRow[]{
 const result:OperatingRow[]=[];
 for(const a of accounts){if(scope!=='COMBINED'&&a.scopeCode!==scope)continue;const groups=new Map<string,OperatingRow>();
  for(const year of lifecycle?a.years:a.years.slice(0,1))for(const line of year.lines){
   if(scope==='COMBINED'&&line.internalTransactionId!==null)continue;
   const key=line.kind+':'+line.code+':'+line.quantityUnit;let row=groups.get(key);
   if(!row){row={...line,model:a.scopeCode,label:operatingLabels[line.code]??line.code};groups.set(key,row);}
   else{row.amountCny=row.amountCny===null||line.amountCny===null?null:Exact.of(row.amountCny).add(line.amountCny).text();row.quantity=row.quantity===null||line.quantity===null?null:Exact.of(row.quantity).add(line.quantity).text();}
  }
  result.push(...groups.values());
 }
 return result.filter(r=>r.amountCny===null||Exact.of(r.amountCny).n!==0n||r.quantity!==null&&Exact.of(r.quantity).n!==0n);
}
export function operatingTotal(rows:readonly OperatingRow[],kind:OperatingKind):string|null{const xs=rows.filter(r=>r.kind===kind);return xs.some(r=>r.amountCny===null)?null:xs.reduce((s,r)=>s.add(r.amountCny!),Exact.of('0')).text();}
export function operatingPrice(row:FinancialOperatingLine):string|null{if(row.amountCny===null||row.quantity===null||Exact.of(row.quantity).n===0n)return null;return Exact.of(row.amountCny).div(row.quantity).text();}
export function installationItems(accounts:readonly FinancialOperatingAccount[],scope:FinancialScope|'COMBINED',investments:Record<string,string|null>){return accounts.filter(a=>a.scopeCode!=='COMMON'&&(scope==='COMBINED'||a.scopeCode===scope)).map(a=>{const capacity=Exact.of(a.capacityBaseUnits),unit=a.scopeCode==='STORAGE'?'kWh':'kW',price=investments[a.scopeCode]==null||capacity.n===0n?null:Exact.of(investments[a.scopeCode]!).div(capacity).text();return {model:a.scopeCode,label:modelNames[a.scopeCode],capacity:financialNumber(capacity.div('1000').text(),2),capacityUnit:unit,price:financialNumber(price,4),priceUnit:a.scopeCode==='STORAGE'?'元/Wh':a.scopeCode==='PV'?'元/Wp':'元/W'};});}
export const operatingModelName=(scope:FinancialScope)=>modelNames[scope];

export const cooperationNames:Record<string,string>={FIXED_PRICE:'固定电价结算',EMC:'EMC',SELF_INVESTMENT:'自投',RENEWABLE_PAIRING:'新能源配套'};
export function ownerRows(accounts:readonly FinancialOperatingAccount[],scope:FinancialScope|'COMBINED',lifecycle:boolean){
 const rows:{model:FinancialScope;mode:string;value:string|null;amountCny:string|null;fromYear:number;toYear:number}[]=[];
 for(const a of accounts){if(scope!=='COMBINED'&&a.scopeCode!==scope)continue;
  for(const y of lifecycle?a.years:a.years.slice(0,1)){const o=y.ownerBenefit;if(!o)continue;
   const prior=rows.at(-1);if(prior&&prior.model===a.scopeCode&&prior.mode===o.cooperationMode&&prior.value===o.settlementValue&&prior.toYear===y.year-1){prior.toYear=y.year;prior.amountCny=prior.amountCny===null||o.amountCny===null?null:Exact.of(prior.amountCny).add(o.amountCny).text();}
   else rows.push({model:a.scopeCode,mode:o.cooperationMode,value:o.settlementValue,amountCny:o.amountCny,fromYear:y.year,toYear:y.year});
  }
 }return rows;
}
export function ownerPrice(row:ReturnType<typeof ownerRows>[number]):string{
 if(row.mode==='EMC')return row.value===null?'待补':financialNumber(Exact.of(row.value).mul('100').text(),2)+'%';
 if(row.mode==='FIXED_PRICE')return financialNumber(row.value,4)+' 元/kWh';
 return row.mode==='SELF_INVESTMENT'?'自投，自有收益':'沿用新能源配套结算';
}

export interface PeriodRow{model:FinancialScope;code:string;label:string;kind:OperatingKind|'OWNER';measure:'quantity'|'price'|'amount'|'mode';unit:string;cells:(string|null)[];text?:boolean}
const sumAmounts=(values:readonly (string|null)[])=>values.some(v=>v===null)?null:values.reduce((s,v)=>s.add(v!),Exact.of('0')).text();
/** Only projects qualified, persisted period facts. It never dispatches or settles. */
export function periodStatement(accounts:readonly FinancialOperatingAccount[],scope:FinancialScope|'COMBINED',lifecycle:boolean,n:number){
 const chosen=accounts.filter(a=>scope==='COMBINED'||a.scopeCode===scope),monthlyAvailable=chosen.length>0&&chosen.every(a=>a.firstYearMonths?.length===12);
 const columns=lifecycle?[...Array.from({length:n},(_,i)=>({label:'第'+(i+1)+'年'})),{label:'合计'}]:[...Array.from({length:12},(_,i)=>({label:(i+1)+'月'})),{label:'年度项'},{label:'合计'}];
 const result:PeriodRow[]=[],totals=Object.fromEntries(['INCOME','EXPENSE','POTENTIAL','OWNER'].map(k=>[k,Array(columns.length).fill('0') as (string|null)[]]));
 for(const a of chosen){
  const periods=lifecycle?a.years:Array.from({length:12},(_,i)=>a.firstYearMonths?.find(m=>Number(m.month.slice(5))===i+1));
  const annual=operatingRows([a],scope,lifecycle),key=(l:FinancialOperatingLine)=>l.kind+':'+l.code+':'+l.quantityUnit;
  for(const line of annual){
   const values=periods.map(p=>p?.lines.filter(l=>key(l)===key(line)&&(scope!=='COMBINED'||l.internalTransactionId===null))??[]);
   const field=(name:'amountCny'|'quantity')=>values.map(ls=>sumAmounts(ls.map(l=>l[name])));
   let amounts=field('amountCny'),quantities=field('quantity');
   if(!lifecycle){
    // The independently qualified month projection completely covers monthly
    // lines. Anything without a monthly entry is an annual item, not a spread.
    const monthly=values.some(ls=>ls.length>0);amounts.push(monthly?'0':line.amountCny);quantities.push(monthly?'0':line.quantity);
   }
   amounts.push(line.amountCny);quantities.push(line.quantity);
   const prices=amounts.map((v,i)=>v===null||quantities[i]===null||quantities[i]===undefined||Exact.of(quantities[i]!).n===0n?null:Exact.of(v).div(quantities[i]!).text());
   const row={model:a.scopeCode,code:line.code,label:line.label,kind:line.kind};
   if(line.quantityUnit!=='年')result.push({...row,measure:'quantity',unit:line.quantityUnit,cells:quantities});
   if(line.quantityUnit!=='年')result.push({...row,measure:'price',unit:'元/'+line.quantityUnit,cells:prices});
   result.push({...row,measure:'amount',unit:'元',cells:amounts});
   totals[line.kind]=totals[line.kind]!.map((v,i)=>sumAmounts([v,amounts[i]!]));
  }
  const ownerPeriods=periods.map(p=>p?.ownerBenefit),annualOwner=ownerRows([a],a.scopeCode,lifecycle);
  if(annualOwner.length){
   const o=a.years[0]!.ownerBenefit!,amounts:(string|null)[]=ownerPeriods.map(p=>p?p.amountCny:'0'),modes=ownerPeriods.map(p=>p?cooperationNames[p.cooperationMode]!:'-'),prices=ownerPeriods.map(p=>p?ownerPrice({model:a.scopeCode,mode:p.cooperationMode,value:p.settlementValue,amountCny:p.amountCny,fromYear:1,toYear:1}):'-');
   if(!lifecycle){amounts.push('0');modes.push('-');prices.push('-');}
   amounts.push(sumAmounts(annualOwner.map(v=>v.amountCny)));modes.push(annualOwner.length===1?cooperationNames[o.cooperationMode]!:'按年调整');prices.push(annualOwner.length===1?ownerPrice(annualOwner[0]!):'按年调整');
   const row={model:a.scopeCode,code:'ownerBenefit',label:'业主收益',kind:'OWNER' as const};
   result.push({...row,measure:'mode',unit:'',cells:modes,text:true},{...row,measure:'price',unit:'',cells:prices,text:true},{...row,measure:'amount',unit:'元',cells:amounts});
   totals.OWNER=totals.OWNER!.map((v,i)=>sumAmounts([v,amounts[i]!]));
  }
 }
 return {columns,rows:result,totals,monthlyAvailable};
}
export function financingSummary(accounts:readonly FinancialOperatingAccount[],scope:FinancialScope|'COMBINED'){
 const selected=accounts.filter(a=>(scope==='COMBINED'||scope===a.scopeCode)&&(a.scopeCode!=='COMMON'||a.financing?.loanRatio!=='0'));
 return ([['loanRatio','贷款比例','%'],['annualInterestRate','贷款利率','%'],['loanYears','贷款年限','年']] as const).map(([key,label,unit])=>{
  const values=selected.map(a=>({label:operatingModelName(a.scopeCode),value:a.financing?.[key]??null}));
  const show=(v:string|number|null)=>v===null?'待补':financialNumber(unit==='%'?Exact.of(String(v)).mul('100').text():String(v),unit==='年'?0:2);
  const same=values.length>0&&values.every(v=>v.value===values[0]!.value);
  return {key,label,value:same?show(values[0]!.value):values.length?values.map(v=>v.label+' '+show(v.value)+unit).join(' / '):'待补',unit:same?unit:''};
 });
}
