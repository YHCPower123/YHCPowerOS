import type {ExcelContentCandidate} from './excelWorkbookContent';
import type {EnergyBillInput} from './couplingTypes';
import {copyFormal} from './simulationPresets';
import {billCellOrigin,billEnteredMonth,billInput} from './couplingBill';
import {parseBillTouPlan} from './couplingBillPeriods';
import {parseLoadPolicy} from './loadPolicy';
import {Exact} from './economicDecimal';

export interface WorkbookValueChange {month:string;label:string;previous:string|null;value:string;unit:'kWh'|'元/kWh';status:'NEW'|'SAME'|'CONFLICT'}
export interface WorkbookAdoptionReview {token:string;edits:WorkbookValueChange[];status:'REVIEW'|'SAVING'|'SAVED'|'UNCHANGED'|'ERROR';message:string}

export function missingEnergyBands(row:EnergyBillInput['months'][number],{missing,hasEnteredBands,touKnown}:ReturnType<typeof billEnteredMonth>){
 if(row.reportedTotalKwh!=null||!hasEnteredBands||!missing.length)return null;
 const labels=missing.map(i=>['尖','峰','平','谷','深谷'][i]).join('、');
 return {missing,message:touKnown?`${row.month}：请补录${labels}段电量。`:`${row.month}：分时时段不完整，无法确认哪些档位可留空。请核对分时时段或补录${labels}段电量。`};
}
/** Same normalisation for the bill editor and conversation adoption; no calculation or persistence. */
export function normaliseWorkbookBill(value:EnergyBillInput,energyMonths:ReadonlySet<string>){
 const next=copyFormal(value);
 const decimal=(v:string|null|undefined,signed=false)=>{if(v==null||v==='')return null;if(!(signed?/^-?(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/:/^(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/).test(v))throw Error('请填写有效的电量或电价。');return v;};
 if(!next.months.length||new Set(next.months.map(r=>r.month)).size!==next.months.length)throw Error('请核对账单月份，不能重复。');
 for(const row of next.months){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month)||row.bandKwh.length!==5||row.bandPrices.length!==5)throw Error('账单月份或分时电量不完整。');
  row.bandKwh=row.bandKwh.map(v=>decimal(billInput(v??'',24)));
  if(energyMonths.has(row.month)){
   if(row.reportedTotalKwh!==undefined)row.reportedTotalKwh=decimal(billInput(row.reportedTotalKwh??'',24));
   row.bandKwh=row.bandKwh.map(v=>v===null?null:Exact.of(v).text(2));
   const entered=billEnteredMonth(row,next.touPlan),gap=missingEnergyBands(row,entered);if(gap)throw Error(gap.message);
   row.totalKwh=entered.total;
   if(row.origins)row.origins.totalKwh=row.totalKwh===null?null:row.reportedTotalKwh!=null||row.origins.bandKwh.some(v=>v==='USER')?'USER':row.origins.bandKwh.some(v=>v==='PLATFORM')?'PLATFORM':'SIMULATED';
  }
  row.bandPrices=row.bandPrices.map(v=>decimal(v,true));
 }
 if(energyMonths.size)next.userEnergyEntered=true;
 if(next.loadPolicy)next.loadPolicy=parseLoadPolicy(next.loadPolicy,next.loadPolicy.countryCode);
 if(next.touPlan)next.touPlan=parseBillTouPlan(next.touPlan,next.touPlan.context)!;
 return next;
}

/** A preview draft only. The existing bill editor still validates, confirms and saves it. */
export function stageExcelStatistics(original:EnergyBillInput,candidate:ExcelContentCandidate,targetMeter:string|null|undefined){
 if(!['ENERGY','PRICE','BILL'].includes(candidate.kind))throw Error('此区块需人工核对，不能直接采用。');
 if(candidate.duplicateOf)throw Error('此区块与另一来源重复，请采用原区块。');
 if(candidate.scope==='FACTORY_AGGREGATE')throw Error('全厂合计不能采用到单个计量点。');
 if(candidate.identity.meterNumbers.length&&(candidate.identity.meterNumbers.length!==1||candidate.identity.meterNumbers[0]!==targetMeter))throw Error('资料的完整计量点编号与当前计量点不一致。');
 if(candidate.rows.some(r=>!original.months.some(m=>m.month===r.month)))throw Error('资料账期不在当前项目的账单窗口内，请核对业务起点。');
 if(!candidate.rows.length||new Set(candidate.rows.map(r=>r.month)).size!==candidate.rows.length)throw Error('账期为空或重复，请核对。');
 const bill=copyFormal(original),changes:string[]=[],edits:WorkbookValueChange[]=[];let hasEnergy=false,hasPrices=false;
 const labels=['尖','峰','平','谷','深谷'];
 for(const input of candidate.rows){
  const row=bill.months.find(m=>m.month===input.month)!;
  row.origins??={totalKwh:billCellOrigin(row,'totalKwh'),bandKwh:row.bandKwh.map((_,i)=>billCellOrigin(row,'bandKwh',i)),bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i))};
  const note=(label:string,old:string|null,value:string,user:boolean,unit:WorkbookValueChange['unit'])=>{
   const same=old!==null&&user&&Exact.of(old).compare(value)===0;
   edits.push({month:row.month,label,previous:old,value,unit,status:same?'SAME':old!==null&&user?'CONFLICT':'NEW'});
   if(!same)changes.push(`${row.month} ${label}：${old??'—'} → ${value}`);
  };
  if(input.totalKwh!==null){note('总电量',row.totalKwh,input.totalKwh,['USER','MEASURED'].includes(row.origins.totalKwh??''),'kWh');row.totalKwh=row.reportedTotalKwh=input.totalKwh;row.origins.totalKwh='USER';hasEnergy=true;}
  for(let i=0;i<5;i++){
   const energy=input.bandKwh[i],price=input.bandPrices[i];
   if(energy!=null){note(labels[i]+'电量',row.bandKwh[i]??null,energy,['USER','MEASURED'].includes(row.origins.bandKwh[i]??''),'kWh');row.bandKwh[i]=energy;row.origins.bandKwh[i]='USER';hasEnergy=true;}
   if(price!=null){note(labels[i]+'电价',row.bandPrices[i]??null,price,row.origins.bandPrices[i]==='USER','元/kWh');row.bandPrices[i]=price;row.origins.bandPrices[i]='USER';hasPrices=true;}
  }
 }
 return {bill,changes,edits,hasEnergy,hasPrices,months:candidate.rows.map(r=>r.month)};
}
