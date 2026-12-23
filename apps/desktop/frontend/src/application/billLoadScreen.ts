import type {CouplingWorkspaceInput,CouplingWorkspacePorts} from './couplingCatalog';
import type {EnergyBillInput} from './couplingTypes';
import {couplingPeriods} from './couplingPeriods';
import {Exact} from './economicDecimal';

const reported=(rows:EnergyBillInput['months'])=>rows.flatMap(row=>
 row.reportedTotalKwh!=null?[{month:row.month,kwh:row.reportedTotalKwh}]:[]);

/** Derived, transient load basis. Never adopted as a bill or used for valuation. */
export function billForLoadScreen(bill:EnergyBillInput):EnergyBillInput{
 const months=bill.months.map(row=>({
  month:row.month, totalKwh:row.reportedTotalKwh??null,
  ...(row.reportedTotalKwh!=null?{reportedTotalKwh:row.reportedTotalKwh}:{}),
  bandKwh:Array<null>(5).fill(null),bandPrices:Array<null>(5).fill(null),
 }));
 return {tariffScope:{voltageLevel:'',userCategory:'',userType:'',billingMode:'',taxIncluded:''},
  months,loadPolicy:bill.loadPolicy,spotNodeId:null,userEnergyEntered:true};
}
export function billLoadEvidence(bill:EnergyBillInput) {
 const booked=reported(bill.months);
 return {months:booked.map(row=>row.month).sort(),totalKwh:booked.length
  ?booked.reduce((sum,row)=>sum.add(row.kwh),Exact.of('0')).text():null};
}
export async function screenBillLoad(input:CouplingWorkspaceInput, ports:Pick<CouplingWorkspacePorts,'previewLoad'|'loadSchedules'>){
 const facts=billLoadEvidence(input.bill);
 let peakKw:string|null=null;
 if(!facts.months.length||!ports.previewLoad)return {...facts,peakKw};
 const bill=billForLoadScreen(input.bill);
 try{
  const year=Number(couplingPeriods(input.common.businessMonth).history.start.slice(0,4));
  const schedules=bill.loadPolicy?null:await ports.loadSchedules?.(input.common.countryCode,year);
  const policy=bill.loadPolicy??schedules?.items.find(item=>item.key===schedules.defaultKey)?.current??null;
  const load=policy?await ports.previewLoad({...input,bill,load:null},policy):null;
  if(load?.origin==='GENERATED'&&!load.requiresConfirmation&&load.timestamps.length===8760&&
      load.series.load_kw?.length===8760&&load.series.load_kw.every(value=>value!==null)){
    peakKw=load.series.load_kw.reduce<Exact>((peak,value)=>peak.max(value!),Exact.of('0')).text(2);
  }
 }catch{/* Preserve the authoritative receipt if no validated load preview is available. */}
 return {...facts,peakKw};
}
