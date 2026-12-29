<script setup lang="ts">
import {calendarMonths,calendarMonthLabel} from '../../application/couplingPeriods';
import {adoptBillZipRows,type BillZipMeter} from '../../application/billZipIntake';
import type {ExcelContentCandidate} from '../../application/excelWorkbookContent';
import {stageExcelStatistics,missingEnergyBands,normaliseWorkbookBill} from '../../application/excelStatisticsStaging';

import {deriveAgencyBill,hasAgencyPriceInput,type AgencyPriceBasis} from '../../application/billAgencyConversion';
import {billTouBackground,billTouCell,billTouTiers,billTouLabels,parseBillTouPlan} from '../../application/couplingBillPeriods';
import {spotBillBandLabels} from '../../application/couplingBillDetails';
import type {SpotBillMatrix} from '../../application/couplingBillDetails';
import {businessValue} from '../../application/couplingProjection';
import {openRecognitionSession,type RecognitionPort,type RecognitionReceipt,type RecognitionSession} from '../../application/dataRecognitionPlugin';
import {computed,markRaw,nextTick,onBeforeUnmount,reactive,ref,useId,watch} from 'vue';
import TariffScopeFields from '../basic-info/TariffScopeFields.vue';
import DataSourceLegend from './DataSourceLegend.vue';
import AiBillRecognition from './AiBillRecognition.vue';
import type {EnergyBillInput,CouplingCommon,ProjectMeteringPoint} from '../../application/couplingTypes';
import {copyFormal} from '../../application/simulationPresets';
import {parseLoadPolicy,type ProductionSettings} from '../../application/loadPolicy';
import {Exact} from '../../application/economicDecimal';
import {couplingTariffDimensions} from '../../application/couplingCatalog';
import {billFundNote,billNumber,billInput,billMonthTotal,billEnteredMonth,billCellOrigin,billEnergyLocked,monthBilling} from '../../application/couplingBill';
type BillingSettings=Required<Pick<CouplingCommon,'basicChargeMethod'|'contractDemandKw'>>&{billingCapacityKva?:string|null};
type BillMonth=EnergyBillInput['months'][number];
const props=defineProps<{retainFile?:((file:File)=>Promise<void>)|undefined;zipDraft?:BillZipMeter|null;workbookDraft?:ExcelContentCandidate|null;prepareAgency?:(bill:EnergyBillInput)=>Promise<AgencyPriceBasis>;recognition?:RecognitionPort|undefined;countryCode?:string;projectType?:string;billing?:Pick<CouplingCommon,'basicChargeMethod'|'contractDemandKw'>;safePowerKw?:string|null;simulatedMonthlyPeaks?:Record<string,string>;open:boolean;value:EnergyBillInput;energyPreview?:BillMonth[];meteringPoint?:ProjectMeteringPoint|null;allowFirstMeter?:boolean;sourcesLoading?:boolean;tariffOptions:{voltageLevel:string[];userCategory:string[];userType:string[];billingMode:string[]};tariffClasses?:Pick<EnergyBillInput['tariffScope'],'userCategory'|'userType'|'billingMode'|'voltageLevel'>[];spotNodes:{id:string;name:string}[];readSpot?:(nodeId:string)=>Promise<SpotBillMatrix|null>}>();
const emit=defineEmits<{confirm:[value:EnergyBillInput,billing:BillingSettings,receipt?:RecognitionReceipt,firstMeterNumber?:string];cancel:[]}>();
const recognition=ref<RecognitionSession|null>(null),recognitionBusy=ref(false),recognitionError=ref('');let recognitionEpoch=0,recognitionAlive=true;
const aiOpen=ref(false),energyEdited=ref(false),editingEnergy=ref<string|null>(null),editedEnergyMonths=reactive(new Set<string>());
const editingEnergyText=ref('');
let editingEnergyChanged=false;
const meterConfirmed=ref(false);
const firstMeterNumber=ref<string>();
const targetMeter=computed(()=>props.meteringPoint??(firstMeterNumber.value?{name:'计量点1',number:firstMeterNumber.value}:null));
watch([()=>props.open,()=>props.meteringPoint?.number],([open])=>{meterConfirmed.value=open;},{immediate:true});
const billing=ref<BillingSettings>({basicChargeMethod:'CAPACITY',contractDemandKw:null});
const titleId=useId(),panel=ref<HTMLElement>(),draft=ref<EnergyBillInput>(copyFormal(props.value)),error=ref(''),view=ref<'ENERGY'|'PRICE'|'TOU'|'PRODUCTION'|'SPOT'>('ENERGY');
const spotMatrix=ref<SpotBillMatrix|null>(null),spotBusy=ref(false),spotError=ref('');let spotEpoch=0;
watch([()=>props.open,view,()=>draft.value.spotNodeId],async()=>{const ticket=++spotEpoch;spotMatrix.value=null;spotError.value='';spotBusy.value=false;if(!props.open||view.value!=='SPOT'||!draft.value.spotNodeId||!props.readSpot)return;
 spotBusy.value=true;try{const result=await props.readSpot(draft.value.spotNodeId);if(ticket===spotEpoch)spotMatrix.value=result;}catch{if(ticket===spotEpoch)spotError.value='所选节点电价暂未读取，请更新数据后重试。';}finally{if(ticket===spotEpoch)spotBusy.value=false;}});
const views=[['ENERGY','电量信息'],['PRICE','电价信息'],['TOU','分时时段'],['PRODUCTION','生产排班'],['SPOT','实时电价']] as const;
const bands=['尖','峰','平','谷','深谷'],shiftNames={morning:'上午',afternoon:'下午',evening:'晚上',night:'夜间'};
const editedPriceCells=new Set<string>();
let tariffScopeEdited=false;
const settings=computed(()=>draft.value.loadPolicy?.defaultParameters?.productionSettings);
const classOptions=computed(()=>props.tariffClasses?.length?couplingTariffDimensions(props.tariffClasses,draft.value.tariffScope).options:props.tariffOptions);
function tariffChange(key:keyof EnergyBillInput['tariffScope'],value:string){
 tariffScopeEdited=true;
 draft.value.manualScope=true;
 draft.value.tariffScope[key]=value;
 if(props.tariffClasses?.length&&key!=='taxIncluded')draft.value.tariffScope={...couplingTariffDimensions(props.tariffClasses,draft.value.tariffScope).dimensions,taxIncluded:draft.value.tariffScope.taxIncluded};
}
const schedule=computed(()=>draft.value.loadPolicy?.defaultParameters?.productionSchedule);
const holidays=computed(()=>draft.value.loadPolicy?.defaultParameters?.productionCalendar?.years.flatMap(y=>y.holidayGroups)??[]);
let returnFocus:HTMLElement|null=null;
watch(()=>props.open,async value=>{if(value){firstMeterNumber.value=undefined;billing.value={basicChargeMethod:props.billing?.basicChargeMethod??'CAPACITY',contractDemandKw:props.billing?.contractDemandKw??null};draft.value=copyFormal(props.value);error.value='';aiOpen.value=false;energyEdited.value=false;editingEnergy.value=null;editedEnergyMonths.clear();editedPriceCells.clear();tariffScopeEdited=false;returnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;await nextTick();panel.value?.focus();}else returnFocus?.focus();},{immediate:true});
const zipNote=ref('');
const workbookChanges=ref<string[]>([]);
function stageBillZip(meter:BillZipMeter){
 const adoption=adoptBillZipRows(draft.value,meter);
 if(!adoption)return false;
 const imported=adoption.rows;
 const touReview=imported.filter(row=>row.requiresTouReview);
 if(adoption.defaultBillingMethod)billing.value.basicChargeMethod=adoption.defaultBillingMethod;
 billing.value.billingCapacityKva=adoption.billingCapacityKva;
 draft.value=adoption.bill;
 energyEdited.value=true;
 for(const candidate of imported){
  editedEnergyMonths.add(candidate.month);
  candidate.bandPrices.forEach((price,i)=>{if(price!==null)editedPriceCells.add(candidate.month+':'+i);});
 }
 zipNote.value=`已预填${meter.number?`尾号 ${meter.suffix}（${meter.number}）的`:''} ${imported.length} 个月账单，请核对后采用。`;
 if(adoption.billingCapacityKva)zipNote.value+=` 计费容量 ${billNumber(adoption.billingCapacityKva)} kVA，可补填项目变压器容量。`;
 const demandMonths=imported.filter(row=>row.maxDemandKw!=null&&row.basicChargeMethod!=='CAPACITY'&&row.basicChargeMethod!==null).length;
 if(demandMonths)zipNote.value+=` 已按账单预填 ${demandMonths} 个月最大需量，对应月份选用需量计费。`;
 if(touReview.length)zipNote.value+=` ${touReview.map(row=>row.month).join('、')} 的账单分档与当地分时时段不一致，已保留原始分档，请核对账单和时段后采用。`;
 return true;
}
function stageRecognizedBill(meter:BillZipMeter){
 if(!props.meteringPoint&&!props.allowFirstMeter)return;
 if(!stageBillZip(meter))return;
 if(!props.meteringPoint&&meter.number)firstMeterNumber.value=meter.number;
 if(meter.months.some(row=>row.bandPrices.some(price=>price!==null)))priceEdited();
 view.value='ENERGY';
 error.value='';aiOpen.value=false;
}
watch(()=>[props.open,props.meteringPoint?.number],()=>{
 zipNote.value='';
 if(props.open&&props.zipDraft)stageBillZip(props.zipDraft);
},{immediate:true});
watch(()=>[props.open,props.workbookDraft,props.meteringPoint?.number],()=>{
 workbookChanges.value=[];
 if(!props.open||!props.workbookDraft)return;
 try{
  const staged=stageExcelStatistics(props.value,props.workbookDraft,props.meteringPoint?.number);
  draft.value=staged.bill;workbookChanges.value=staged.changes;
  for(const row of props.workbookDraft.rows){
   if(row.totalKwh!==null||row.bandKwh.some(v=>v!==null))editedEnergyMonths.add(row.month);
   row.bandPrices.forEach((v,i)=>{if(v!==null)editedPriceCells.add(row.month+':'+i);});
  }
  energyEdited.value=staged.hasEnergy;
  view.value=staged.hasEnergy?'ENERGY':'PRICE';
  zipNote.value=`已预填 ${props.workbookDraft.source.fileName} · ${props.workbookDraft.source.sheet}，${staged.months.length} 个账期。请核对后采用。`;
 }catch(e){error.value=e instanceof Error?e.message:'请核对 Excel 资料。';}
},{immediate:true});
onBeforeUnmount(()=>{recognitionAlive=false;recognitionEpoch++;recognition.value?.cancel();returnFocus?.focus();});
watch(()=>[props.open,props.countryCode,props.projectType],async()=>{const ticket=++recognitionEpoch;recognition.value?.cancel();recognition.value=null;recognitionError.value='';if(!props.open)return;recognitionBusy.value=true;try{const session=await openRecognitionSession(props.recognition,props.countryCode??'',props.projectType??'','BILL');if(!recognitionAlive||!props.open||ticket!==recognitionEpoch){session.cancel();return;}recognition.value=markRaw(session);}catch(e){if(ticket===recognitionEpoch)recognitionError.value=e instanceof Error?e.message:'暂时无法识别资料。';}finally{if(ticket===recognitionEpoch)recognitionBusy.value=false;}},{immediate:true});
function cancel(){if(aiOpen.value){aiOpen.value=false;return;}recognitionEpoch++;recognition.value?.cancel();emit('cancel');returnFocus?.focus();}
function keydown(e:KeyboardEvent){
 if(e.key==='Escape'){e.preventDefault();cancel();return;}if(e.key!=='Tab')return;
 const nodes=Array.from(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)')??[]),first=nodes[0],last=nodes[nodes.length-1];
 if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.value)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
}
const agencyNote=ref(''),agencyBusy=ref(false);let agencyEpoch=0,agencyEdited=false,agencyReady:Promise<void>=Promise.resolve();
function deriveAgency(){try{const out=deriveAgencyBill(draft.value);draft.value=out.bill;agencyNote.value=out.issues.length?out.issues.join(' '):out.bill.months.some(row=>row.agencyDerived)?'已按用户电价和本省规则补齐电价。':'';}catch{agencyNote.value='请核对输入的电价，当前输入已保留。';}}
const fundNote=computed(()=>billFundNote(draft.value.months));
function priceEdited(){agencyEdited=true;if(draft.value.agencyConversion&&!agencyBusy.value)deriveAgency();}
function prepareAgency(){const ticket=++agencyEpoch;if(!props.open)return;agencyNote.value='';if(!props.prepareAgency)return;agencyBusy.value=true;
 agencyReady=(async()=>{try{
  const basis=await props.prepareAgency!(copyFormal(draft.value));if(!recognitionAlive||!props.open||ticket!==agencyEpoch)return;
  draft.value.agencyConversion=basis;if(agencyEdited||hasAgencyPriceInput(draft.value))deriveAgency();
 }catch(e){if(ticket===agencyEpoch){delete draft.value.agencyConversion;agencyNote.value=e instanceof Error&&e.message==='PROXY_TARIFF_RULE_NOT_SYNCED'?'本省的电价算法还没有更新，请先更新数据；保留原五档电价。':e instanceof Error&&!/^[A-Z_0-9]+$/.test(e.message)?e.message:'本省的电价资料还没有更新，请先更新数据；保留原五档电价。';}}
 finally{if(ticket===agencyEpoch)agencyBusy.value=false;}})();
}
watch([()=>props.open,()=>JSON.stringify(draft.value.tariffScope)],()=>{agencyEdited=false;prepareAgency();},{immediate:true});
// Catalog and generated load may finish while the dialog is already open.
// Merge only untouched fields; this also leaves the active cell/caret alone.
watch(()=>props.value,(incoming,before)=>{
 if(!props.open)return;
 const next=copyFormal(incoming);
 if(next.touPlan&&JSON.stringify(draft.value.touPlan)===JSON.stringify(before.touPlan))draft.value.touPlan=next.touPlan;
 if(next.loadPolicy&&JSON.stringify(draft.value.loadPolicy)===JSON.stringify(before.loadPolicy))draft.value.loadPolicy=next.loadPolicy;
 if(!draft.value.manualScope&&!tariffScopeEdited&&!agencyEdited)draft.value.tariffScope=next.tariffScope;
 draft.value.months.forEach((row,index)=>{
  const fresh=next.months.find(r=>r.month===row.month);if(!fresh)return;
  row.origins??={totalKwh:billCellOrigin(row,'totalKwh'),bandKwh:row.bandKwh.map((_,i)=>billCellOrigin(row,'bandKwh',i)),bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i))};
  if(!editedEnergyMonths.has(row.month)){
   if(editingEnergy.value!==index+'-total'&&row.origins.totalKwh!=='USER'){row.totalKwh=fresh.totalKwh;row.origins.totalKwh=billCellOrigin(fresh,'totalKwh');}
   for(let i=0;i<5;i++)if(editingEnergy.value!==index+'-'+i&&row.origins.bandKwh[i]!=='USER'){
    row.bandKwh[i]=fresh.bandKwh[i]??null;row.origins.bandKwh[i]=billCellOrigin(fresh,'bandKwh',i);
   }
  }
  if(!agencyEdited&&!row.agencyDerived&&!tariffScopeEdited){
   for(let i=0;i<5;i++)if(row.origins.bandPrices[i]!=='USER'&&!editedPriceCells.has(row.month+':'+i)){
    row.bandPrices[i]=fresh.bandPrices[i]??null;row.origins.bandPrices[i]=billCellOrigin(fresh,'bandPrices',i);
   }
   if(fresh.agencyPurchasePriceCnyPerKwh!==undefined&&billCellOrigin(row,'agencyPurchasePriceCnyPerKwh')!=='USER'){
    row.agencyPurchasePriceCnyPerKwh=fresh.agencyPurchasePriceCnyPerKwh;row.origins.agencyPurchasePrice=billCellOrigin(fresh,'agencyPurchasePriceCnyPerKwh');
   }
  }
 });
});

const inputText=(value:string|null|undefined)=>value??'';
const previewEnergyByMonth=computed(()=>new Map(props.energyPreview?.map(row=>[row.month,row])));
const months=computed(()=>calendarMonths(draft.value.months.map((row,index)=>({
 row,index,month:row.month,total:energyCell(row),energyBands:row.bandKwh.map((_,band)=>energyCell(row,band)),
}))));
const rowBilling=(row:EnergyBillInput['months'][number])=>monthBilling(row,{basicChargeMethod:billing.value.basicChargeMethod,gridImportLimitKw:props.safePowerKw??null},props.simulatedMonthlyPeaks??{});
const powerLabel=computed(()=>{
 const methods=new Set(draft.value.months.map(row=>rowBilling(row).method));
 return methods.size===1?(methods.has('DEMAND')?'最大需量（kW）':'安全值（kW）'):'安全值 / 最大需量（kW）';
});
function setMonthMethod(index:number,e:Event){const row=draft.value.months[index]!;row.billing??={};row.billing.basicChargeMethod=(e.target as HTMLSelectElement).value as 'CAPACITY'|'DEMAND';}
function setDemand(index:number,e:Event){const row=draft.value.months[index]!;row.billing??={};const text=(e.target as HTMLInputElement).value;row.billing.maximumDemandKw=text||null;error.value='';}
function finishDemand(index:number,e:Event){const input=e.target as HTMLInputElement;try{const row=draft.value.months[index]!;if(row.billing?.maximumDemandKw==null){input.value=billNumber(rowBilling(row).value);return;}row.billing.maximumDemandKw=billInput(input.value);input.value=billNumber(rowBilling(row).value);}catch{error.value='最大需量请填写非负数，最多两位小数。';}}
function energyNumber(text:string){
 const value=text.trim().replace(/^\.(?=\d)/,'0.').replace(/(?<=\d)\.$/,'');
 return number(billInput(value,24)??'');
}
function energyInputValue(id:string,display:string|null|undefined){
 return editingEnergy.value===id?editingEnergyText.value:billNumber(display);
}
function focusEnergy(id:string,value:string|null|undefined){
 editingEnergyText.value=billNumber(value).replaceAll(',','');
 editingEnergyChanged=false;
 editingEnergy.value=id;
}
function displayedTotal(row:BillMonth){
 if(editedEnergyMonths.has(row.month))return billEnteredMonth(row,draft.value.touPlan).total;
 if(billCellOrigin(row,'totalKwh')==='MEASURED')return row.totalKwh;
 return billMonthTotal(row,draft.value.touPlan)??(billCellOrigin(row,'totalKwh')==='SIMULATED'?row.totalKwh:null);
}
function energyCell(row:BillMonth,band?:number){
 const key=band===undefined?'totalKwh':'bandKwh';
 const value=band===undefined?displayedTotal(row):row.bandKwh[band];
 const origin=band===undefined&&row.reportedTotalKwh!=null?'USER':billCellOrigin(row,key,band);
 const preview=previewEnergyByMonth.value.get(row.month);
 // The current simulation refreshes the preview without changing the draft.
 if((value==null||origin==='SIMULATED')&&!editedEnergyMonths.has(row.month)&&preview&&billCellOrigin(preview,key,band)==='SIMULATED'){
  return {value:band===undefined?preview.totalKwh:preview.bandKwh[band],origin:'SIMULATED'};
 }
 return {value,origin};
}
function finishEnergy(index:number,band?:number){
 const id=index+'-'+(band??'total');
 if(editingEnergy.value!==id)return;
 editingEnergy.value=null;
 if(!editingEnergyChanged)return;
 const row=draft.value.months[index]!;
 try{
  if(band===undefined)row.reportedTotalKwh=energyNumber(inputText(row.reportedTotalKwh));
  else row.bandKwh[band]=energyNumber(inputText(row.bandKwh[band]));
 }catch{error.value='请填写有效的非负电量，最多支持 24 位小数。';}
}
const pendingEnergyBands=computed(()=>new Map(draft.value.months
 .filter(row=>editedEnergyMonths.has(row.month))
 .flatMap(row=>{const gap=missingEnergyBands(row,billEnteredMonth(row,draft.value.touPlan));return gap?[[row.month,gap] as const]:[];})));
function bandInputTitle(row:BillMonth,band:number,origin:string|null){
 const reference=origin==='SIMULATED'?'模拟参考':origin==='MEASURED'?'实测负荷汇总':undefined;
 return pendingEnergyBands.value.get(row.month)?.missing.includes(band)
  ? [reference,'请录入该档实际电量'].filter(Boolean).join(' · '):reference;
}

function number(text:string,signed=false):string|null{if(text.trim()==='')return null;if(!(signed?/^-?(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/:/^(?:0|[1-9]\d{0,29})(?:\.\d{1,24})?$/).test(text))throw Error();return text;}
function updateAgency(index:number,e:Event){const row=draft.value.months[index]!;row.agencyPurchasePriceCnyPerKwh=(e.target as HTMLInputElement).value;row.origins??={totalKwh:billCellOrigin(row,'totalKwh'),bandKwh:row.bandKwh.map((_,i)=>billCellOrigin(row,'bandKwh',i)),bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i))};row.origins.agencyPurchasePrice=row.agencyPurchasePriceCnyPerKwh===''?null:'USER';priceEdited();}
function updateEnergy(index:number,key:'totalKwh'|'bandKwh'|'bandPrices',e:Event,band?:number){
 const text=(e.target as HTMLInputElement).value,row=draft.value.months[index]!;
 if(key!=='bandPrices'&&editingEnergy.value===index+'-'+(band??'total')){
  editingEnergyText.value=text;editingEnergyChanged=true;
 }
 // Keep invalid drafts visible until the user corrects or cancels them.
 row.origins??={totalKwh:billCellOrigin(row,'totalKwh'),bandKwh:row.bandKwh.map((_,i)=>billCellOrigin(row,'bandKwh',i)),bandPrices:row.bandPrices.map((_,i)=>billCellOrigin(row,'bandPrices',i))};
 if(key==='totalKwh'){
  row.reportedTotalKwh=text||null;
  energyEdited.value=true;editedEnergyMonths.add(row.month);error.value='';return;
 }
 row[key][band!]=text||null;row.origins[key][band!]=key==='bandKwh'&&!text?null:'USER';
 if(key==='bandKwh'){energyEdited.value=true;editedEnergyMonths.add(row.month);}else{delete row.includedFundCnyPerKwh;editedPriceCells.add(row.month+':'+band);priceEdited();}error.value='';
}
const ratioText=(value:string|undefined)=>value===undefined?'':Exact.of(value).mul('100').text();
function updateRatio(target:'settings'|'schedule',key:string,e:Event){
 const raw=(e.target as HTMLInputElement).value;
 try{if(!/^(?:0|[1-9]\d{0,2})(?:\.\d{1,4})?$/.test(raw)||Exact.of(raw).compare('100')>0)throw Error();const ratio=Exact.of(raw).div('100').text();
  if(target==='settings'&&settings.value)(settings.value as unknown as Record<string,unknown>)[key]=ratio;
  else if(target==='schedule'&&schedule.value)(schedule.value as unknown as Record<string,unknown>)[key]=ratio;error.value='';
 }catch{error.value='生产排班比例应为0–100%，最多四位小数。';}
}
function holidaySelection(id:string){const value=settings.value?.holidaySelections?.[id];return value===undefined?'':value?'true':'false';}
function setHoliday(id:string,e:Event){const s=settings.value;if(!s)return;const value=(e.target as HTMLSelectElement).value;s.holidaySelections??={};if(value==='')delete s.holidaySelections[id];else s.holidaySelections[id]=value==='true';}
function setTou(month:string,hour:number,e:Event){const p=draft.value.touPlan;if(!p)return;const tier=(e.target as HTMLSelectElement).value;if(!billTouTiers.includes(tier as any))return;p.overrides[month]??={};p.overrides[month]![String(hour)]=tier as typeof billTouTiers[number];error.value='';}
async function apply(){
 if(error.value||props.sourcesLoading||recognitionBusy.value||!recognition.value)return;const session=recognition.value,ticket=recognitionEpoch;
 if(targetMeter.value&&!meterConfirmed.value)return;
 try{
  if(agencyEdited||hasAgencyPriceInput(draft.value))await agencyReady;
  if(!recognitionAlive||!props.open||ticket!==recognitionEpoch)return;
  if((agencyEdited||hasAgencyPriceInput(draft.value))&&draft.value.agencyConversion)deriveAgency();
   const next=normaliseWorkbookBill(draft.value,editedEnergyMonths);if(next.months.length!==12)throw Error();
  for(const row of next.months){
   if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month)||row.bandKwh.length!==5||row.bandPrices.length!==5)throw Error();
   row.bandKwh=row.bandKwh.map(v=>energyNumber(inputText(v)));
   if(editedEnergyMonths.has(row.month)){
    if(row.reportedTotalKwh!==undefined)row.reportedTotalKwh=energyNumber(inputText(row.reportedTotalKwh));
    row.bandKwh=row.bandKwh.map(v=>v===null?null:Exact.of(v).text(2));
    const entered=billEnteredMonth(row,next.touPlan);
    const gap=missingEnergyBands(row,entered);
    if(gap){
     view.value='ENERGY';
     error.value=gap.message;
     return;
    }
    row.totalKwh=entered.total;
    if(row.origins)row.origins.totalKwh=row.totalKwh===null?null:row.reportedTotalKwh!=null||row.origins.bandKwh.some(v=>v==='USER')?'USER':row.origins.bandKwh.some(v=>v==='PLATFORM')?'PLATFORM':'SIMULATED';
   }
   row.bandPrices=row.bandPrices.map(v=>number(inputText(v),true));
   if(row.agencyPurchasePriceCnyPerKwh!==undefined)row.agencyPurchasePriceCnyPerKwh=number(inputText(row.agencyPurchasePriceCnyPerKwh),true);
   if(row.billing){
    if(row.billing.basicChargeMethod!==undefined&&!['CAPACITY','DEMAND'].includes(row.billing.basicChargeMethod))throw Error();
    row.billing.maximumDemandKw=billInput(row.billing.maximumDemandKw??'');
   }
  }
  if(energyEdited.value||props.value.userEnergyEntered)next.userEnergyEntered=true;
  if(next.loadPolicy)next.loadPolicy=parseLoadPolicy(next.loadPolicy,next.loadPolicy.countryCode);
  if(next.spotNodeId!==null&&!props.spotNodes.some(n=>n.id===next.spotNodeId))throw Error();
  if(JSON.stringify(next.loadPolicy)!==JSON.stringify(props.value.loadPolicy))next.manualPolicy=true;
  if(next.spotNodeId!==props.value.spotNodeId)next.manualNode=true;
  if(next.touPlan)next.touPlan=parseBillTouPlan(next.touPlan,next.touPlan.context)!;
  const billingNext=copyFormal(billing.value);if(!['CAPACITY','DEMAND'].includes(billingNext.basicChargeMethod))throw Error();
  recognitionBusy.value=true;const receipt=await session.receipt(next,props.workbookDraft?{kind:'FILE',fileName:props.workbookDraft.source.fileName,fileSha256:props.workbookDraft.source.fileSha256??null,sheetName:props.workbookDraft.source.sheet,settings:null}:{kind:'MANUAL',fileName:null,fileSha256:null,sheetName:null,settings:null});if(recognitionAlive&&props.open&&ticket===recognitionEpoch)emit('confirm',next,billingNext,receipt,firstMeterNumber.value);
 }catch(e){error.value=e instanceof Error&&e.message?e.message:'请核对电量、电价、生产排班及计费设置；空白保留为未填写。';}finally{if(ticket===recognitionEpoch)recognitionBusy.value=false;}
}
const variationFields=[['normalDailyVariation','生产日每日浮动'],['normalHourlyVariation','生产日小时浮动'],['holidayDailyVariation','休息日每日浮动'],['holidayHourlyVariation','休息日小时浮动']] as const;
const ratioLabels:Record<keyof Pick<ProductionSettings,'restLoadRatio'|'weekendRatio'|'statutoryHolidayRatio'>,string>={restLoadRatio:'休息负荷比例',weekendRatio:'周休负荷比例',statutoryHolidayRatio:'节假日负荷比例'};
</script>
<template>
 <div v-if="open" class="bill-backdrop" @keydown="keydown"><section ref="panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" tabindex="-1" class="bill-dialog">
  <header><div><h2 :id="titleId">电费单录入</h2></div><div class="entry-switch" aria-label="录入方式"><button type="button" data-entry-manual :aria-pressed="!aiOpen" @click="aiOpen=false">手动输入</button><button type="button" data-entry-ai data-desktop-only="电费单 AI 识别" :aria-pressed="aiOpen" @click="aiOpen=true">AI识别</button></div><button type="button" aria-label="关闭" @click="cancel">×</button></header>
  <p v-if="zipNote" role="status">{{zipNote}}</p>
  <details v-if="workbookChanges.length" open><summary>本次预填差异（确认前未保存）</summary><ul><li v-for="change in workbookChanges" :key="change">{{change}}</li></ul></details>
  <AiBillRecognition v-if="aiOpen" :retain-file="retainFile" :bill="draft" :meter-number="targetMeter?.number??null" :allow-first-meter="allowFirstMeter" @apply="stageRecognizedBill" @back="aiOpen=false" />
  <form @submit.prevent="apply">
   <section class="bill-common" data-bill-common aria-label="公共用电设置">
    <TariffScopeFields :model-value="draft.tariffScope" :options="classOptions" :disabled="false" :industrial-fields="true" @change="tariffChange"/>
    <label>计费类型<select v-model="billing.basicChargeMethod" data-basic-charge @change="error='' "><option value="CAPACITY">容量计费</option><option value="DEMAND">需量计费</option></select></label>
    <label class="bill-node-field">交易节点<select v-model="draft.spotNodeId" data-bill-node><option :value="null">按项目分类电价</option><option v-for="node in spotNodes" :key="node.id" :value="node.id">{{node.name}}</option></select></label>
   </section>
   <div class="bill-toolbar">
    <nav aria-label="电费单内容"><button v-for="[id,label] in views" :key="id" type="button" :data-bill-view="id" :aria-pressed="view===id" @click="view=id">{{label}}</button></nav>
    <slot name="meter-management"/>
   </div>
   <div class="bill-content" data-bill-content>
   <div v-if="view==='ENERGY'&&pendingEnergyBands.size&&!error" class="energy-band-hints" role="status" data-bill-band-hints>
    <p v-for="[month,gap] in pendingEnergyBands" :key="month">{{gap.message}}</p>
    <p>模拟值仅供参考，补齐实录电量后显示合计。</p>
   </div>
   <div v-if="view==='ENERGY'||view==='PRICE'" class="table-scroll" tabindex="0" :aria-label="view==='ENERGY'?'月度电量':'月度电价'">
    <p v-if="view==='PRICE'&&draft.tariffScope.taxIncluded!=='true'" role="status">购电支出按含税单价计算，请选择“含税”并填写含税单价。</p>
    <p v-if="view==='PRICE'&&fundNote" data-bill-fund>{{fundNote}}</p>
    <table><thead><tr><th scope="col">{{view==='ENERGY'?'电量':'电价'}}</th><th v-for="{row} in months" :key="row.month" scope="col">{{calendarMonthLabel(row.month)}}</th></tr></thead><tbody>
     <tr v-if="view==='ENERGY'"><th scope="row">总用电量</th><td v-for="{row,index:i,total} in months" :key="row.month"><input :data-bill-total="i" :readonly="row.reportedTotalKwh===undefined" class="coupling-origin-cell" :data-value-origin="total.origin" :aria-label="row.month+'总用电量'" :title="pendingEnergyBands.has(row.month)?'补齐后显示合计':total.origin==='SIMULATED'?'模拟数据':row.reportedTotalKwh!==undefined?'电费单票面总电量':undefined" inputmode="decimal" :value="energyInputValue(i+'-total',total.value)" @focus="row.reportedTotalKwh!==undefined&&focusEnergy(i+'-total',total.value)" @input="updateEnergy(i,'totalKwh',$event)" @blur="finishEnergy(i)"/></td></tr>
     <tr v-for="(band,j) in bands" :key="band"><th scope="row">{{band}}</th><td v-for="{row,index:i,energyBands} in months" :key="row.month"><input v-if="view==='ENERGY'" :data-bill-band="i+'-'+j" class="coupling-origin-cell" :data-value-origin="energyBands[j]?.origin" :data-energy-band-missing="pendingEnergyBands.get(row.month)?.missing.includes(j)||undefined" :title="bandInputTitle(row,j,energyBands[j]?.origin??null)" :aria-label="row.month+band+'电量'" inputmode="decimal" :value="energyInputValue(i+'-'+j,energyBands[j]?.value)" @focus="focusEnergy(i+'-'+j,energyBands[j]?.value)" @input="updateEnergy(i,'bandKwh',$event,j)" @blur="finishEnergy(i,j)"/><input v-else :data-bill-price="i+'-'+j" class="coupling-origin-cell" :data-value-origin="billCellOrigin(row,'bandPrices',j)" :aria-label="row.month+band+'电价'" inputmode="decimal" :value="inputText(row.bandPrices[j])" @input="updateEnergy(i,'bandPrices',$event,j)"/></td></tr>
     <tr v-if="view==='PRICE'"><th scope="row">代理购电价</th><td v-for="{row,index:i} in months" :key="row.month"><input :data-bill-agency="i" class="coupling-origin-cell" :data-value-origin="billCellOrigin(row,'agencyPurchasePriceCnyPerKwh')" :aria-label="row.month+'代理购电价'" inputmode="decimal" :value="inputText(row.agencyPurchasePriceCnyPerKwh??null)" @input="updateAgency(i,$event)"/></td></tr>
     <template v-if="view==='ENERGY'"><tr><th scope="row">计费类型</th><td v-for="{row,index:i} in months" :key="row.month"><select :data-bill-method="i" :aria-label="row.month+'计费类型'" :value="rowBilling(row).method" @change="setMonthMethod(i,$event)"><option value="CAPACITY">容量计费</option><option value="DEMAND">需量计费</option></select></td></tr><tr><th scope="row">{{ powerLabel }}</th><td v-for="{row,index:i} in months" :key="row.month"><input :data-bill-safety="i" class="coupling-origin-cell" :data-value-origin="rowBilling(row).origin" :readonly="rowBilling(row).method==='CAPACITY'" :aria-label="row.month+(rowBilling(row).method==='CAPACITY'?'变压器安全余量':'最大需量值')" :title="rowBilling(row).method==='CAPACITY'?'变压器安全余量':rowBilling(row).origin==='SIMULATED'?'最大需量值：采用本月模拟负荷最大值':'最大需量值'" :placeholder="rowBilling(row).method==='DEMAND'?'填写需量':''" inputmode="decimal" :value="billNumber(rowBilling(row).value)" @input="setDemand(i,$event)" @blur="finishDemand(i,$event)"/></td></tr></template>
    </tbody>
    </table>
   </div>
   <section v-else-if="view==='PRODUCTION'"><template v-if="settings&&schedule"><div class="production-columns">
    <section data-production-column="PERIODS"><h3>生产时段</h3><label>排班名称<input v-model="settings.shiftType"/></label>
     <div v-for="shift in settings.shifts" :key="shift.id" class="shift-row"><label class="checkbox"><input v-model="shift.enabled" type="checkbox"/>{{shiftNames[shift.id]}}</label><label>开始时刻<input v-model.number="shift.startHour" type="number" min="0" max="24"/></label><label>结束时刻<input v-model.number="shift.endHour" type="number" min="0" max="24"/></label><label v-if="shift.baseLoadRatioPercent!==undefined">基础负荷比例（%）<input v-model="shift.baseLoadRatioPercent" inputmode="decimal"/></label></div>
     <label>非生产班次负荷比例（%）<input inputmode="decimal" :value="ratioText(schedule.nonProductionLoadRatio)" @input="updateRatio('schedule','nonProductionLoadRatio',$event)"/></label>
     <label>休息负荷比例（%）<input inputmode="decimal" :value="ratioText(settings.restLoadRatio)" @input="updateRatio('settings','restLoadRatio',$event)"/></label>
    </section>
    <section data-production-column="HOLIDAYS"><h3>节假日休息</h3><label>周休<select v-model="settings.weeklyRestType"><option>无休</option><option>单休</option><option>双休</option></select></label>
     <label>周休负荷比例（%）<input inputmode="decimal" :value="ratioText(settings.weekendRatio)" @input="updateRatio('settings','weekendRatio',$event)"/></label><label>节假日负荷比例（%）<input inputmode="decimal" :value="ratioText(settings.statutoryHolidayRatio)" @input="updateRatio('settings','statutoryHolidayRatio',$event)"/></label>
     <label class="checkbox"><input v-model="settings.statutoryHolidayEnabled" type="checkbox"/>采用法定节假日</label><div v-for="group in holidays" :key="group.id" class="holiday"><span>{{group.name}} · {{group.startDate}} 至 {{group.endDate}}</span><label>开休安排<select :value="holidaySelection(group.id)" @change="setHoliday(group.id,$event)"><option value="">沿用原安排</option><option value="false">开工</option><option value="true">休假</option></select></label></div>
    </section>
    <section data-production-column="VARIATION"><h3>负荷浮动</h3><label v-for="[key,label] in variationFields" :key="key">{{label}}（%）<input :data-variation="key" inputmode="decimal" :value="ratioText(schedule[key])" @input="updateRatio('schedule',key,$event)"/></label></section>
   </div></template><p v-else>暂无可用的生产排班，请先更新数据。</p></section>
   <section v-else-if="view==='TOU'" data-tou-editor><div class="table-scroll"><table class="tou-table" aria-label="十二个月分时时段"><thead><tr><th scope="col">月份</th><th v-for="hour in 24" :key="hour" scope="col">{{hour-1}}时</th></tr></thead><tbody><tr v-for="{row} in months" :key="row.month"><th scope="row">{{calendarMonthLabel(row.month)}}</th><td v-for="hour in 24" :key="hour" :style="{background:billTouBackground(draft.touPlan,row.month,hour-1)}"><select v-if="draft.touPlan" :data-tou-cell="row.month+'-'+(hour-1)" :aria-label="row.month+' '+(hour-1)+'时分时时段'" class="coupling-origin-cell" :data-value-origin="billTouCell(draft.touPlan,row.month,hour-1).origin" :title="billTouCell(draft.touPlan,row.month,hour-1).title" :style="{background:billTouBackground(draft.touPlan,row.month,hour-1)}" :value="billTouCell(draft.touPlan,row.month,hour-1).value" @change="setTou(row.month,hour-1,$event)"><option value="" disabled>{{billTouCell(draft.touPlan,row.month,hour-1).label}}</option><option v-for="(tier,i) in billTouTiers" :key="tier" :value="tier">{{billTouLabels[i]}}</option></select><span v-else>待补</span></td></tr></tbody></table></div><p>修改只影响本项目，鼠标悬停可查看准确到分钟的时段。</p><DataSourceLegend/></section>
   <section v-else><h3>实时电价</h3><p v-if="!spotNodes.length">当前地区暂无可选实时电价节点，请核对项目地区或更新数据。</p><p v-if="spotBusy" role="status">正在读取五档月均价…</p><p v-else-if="spotError" role="status">{{spotError}}</p><div class="table-scroll"><table aria-label="所选节点五档月均价"><thead><tr><th scope="col">电价</th><th v-for="{row} in months" :key="row.month">{{calendarMonthLabel(row.month)}}</th></tr></thead><tbody><tr v-for="(band,i) in spotBillBandLabels" :key="band"><th scope="row">{{band}}</th><td v-for="{row} in months" :key="row.month">{{draft.spotNodeId?businessValue(spotMatrix?.months.find(m=>m.month===row.month)?.prices[i]??null,4):'-'}}</td></tr></tbody></table></div><p>单位：元/kWh；选择节点启用实时电价，将采用实时电价进行模拟测算。</p></section>
   <p v-if="view==='PRICE'" class="agency-rule-note">{{agencyBusy?'正在读取当地电价…':agencyNote||'录入分档电价或代理购电价后，系统会按本省规则推算缺少的月份和档位。'}}</p>
   <div v-if="view==='ENERGY'||view==='PRICE'" class="bill-notes"><p>{{view==='ENERGY'?'单位：kWh':'单位：元/kWh'}}；修改后标记为用户数据。</p><DataSourceLegend/></div>
   <p>总用电量由五档电量相加；需量未填写时采用该月模拟负荷最大值，并标记为模拟数据。</p>
   </div><p v-if="sourcesLoading" role="status">正在读取当前地区的分时时段…</p><p v-if="recognitionBusy" role="status">正在准备资料识别…</p><p v-if="recognitionError" role="alert">{{recognitionError}}</p><p v-if="error" role="alert">{{error}}</p>
   <label v-if="targetMeter&&!aiOpen" class="checkbox"><input v-model="meterConfirmed" type="checkbox" data-bill-meter-confirm><span>已核对账单及用能设置属于当前计量点。<template v-if="firstMeterNumber">{{firstMeterNumber}}（采用后绑定）</template></span></label>
   <footer><button type="button" data-bill-cancel @click="cancel">取消</button><button type="submit" :disabled="sourcesLoading||recognitionBusy||!recognition||!!targetMeter&&!meterConfirmed">采用本次设置</button></footer>
  </form>
 </section></div>
</template>
<style scoped>
.bill-backdrop{position:fixed;inset:0;z-index:120;background:#09203370;display:grid;place-items:center;padding:1rem}.bill-dialog{background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);border:1px solid var(--yhc-line,#dce6ee);border-radius:1rem;padding:1.5rem;width:min(70rem,100%);box-sizing:border-box;height:90vh;max-height:90vh;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 1rem 3rem #06203330}header,footer,nav{display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap}h2{margin:0;font-size:var(--desktop-font-section)}h3{font-size:var(--desktop-font-subheading)}p{color:var(--yhc-text-muted,#526d80);line-height:1.6}nav{justify-content:flex-start;margin-block:1rem}button,input,select{font:inherit;color:inherit;border:1px solid var(--yhc-line,#cadce8);border-radius:.5rem;padding:.55rem .7rem;min-height:2.75rem;background:var(--yhc-surface,#fff);box-sizing:border-box}button{cursor:pointer}button[aria-pressed=true],button[type=submit]{background:var(--yhc-primary,#155b87);color:#fff}input,select{max-width:100%;min-width:0;width:100%}input[type=checkbox]{width:auto;min-height:1rem}label{display:grid;gap:.4rem}.checkbox{display:flex;align-items:center;gap:.5rem}footer{justify-content:flex-end;margin-top:1.5rem}.table-scroll{overflow:auto;max-width:100%}table{border-collapse:collapse;white-space:nowrap;width:100%;margin-top:1rem}th,td{padding:.45rem;border:1px solid var(--yhc-line,#dce6ee);text-align:center;vertical-align:middle}td input{min-width:7rem;max-width:10rem}th{background:#edf4f8}.form-grid,:deep(.project-tariff-fields){display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));gap:1rem}.shift-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(8rem,1fr));gap:.75rem;padding-block:.75rem}.holiday{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;margin-top:.75rem}fieldset{margin-block:1rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.5rem}[role=alert]{color:#b52d36}:is(button,input,select,.table-scroll):focus-visible{outline:3px solid #237cab;outline-offset:2px}
.production-columns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem}.production-columns>section{min-width:0;padding:1rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.6rem}.production-columns h3{margin:0 0 1rem}.production-columns label{margin-bottom:.75rem}.production-columns .shift-row{grid-template-columns:1fr 1fr}.production-columns .shift-row>.checkbox{grid-column:1/-1}.production-columns .holiday{font-size:var(--desktop-font-caption)}@media(max-width:55rem){.production-columns{grid-template-columns:1fr}}
.bill-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:.65rem 1rem;margin-block:1rem;flex-shrink:0}.bill-toolbar nav{margin:0}
.tou-table{table-layout:fixed;width:100%;min-width:0}.tou-table th:first-child{width:5.8em}.tou-table thead th{font-weight:400}.tou-table .tou-period-label{display:block;min-height:1.8rem;line-height:1.8rem;white-space:nowrap;border-radius:0;color:#123d5e}.tou-table th,.tou-table td{padding:0}.table-scroll .tou-table td select{appearance:none;text-align:center;text-align-last:center;letter-spacing:-.02em;color:#123d5e;min-width:0;width:100%;padding:0 .05rem;border:0;border-radius:0;font-size:var(--desktop-font-caption);min-height:1.8rem;height:1.8rem;line-height:1.8rem}
</style>
<style scoped>
nav{gap:0;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.6rem .6rem 0 0;overflow:hidden;width:fit-content}nav button{border:0;border-radius:0;background:transparent}nav button[aria-pressed=true]{background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}.source-legend{display:flex;gap:1rem;flex-wrap:wrap;font-size:var(--desktop-font-small)}tbody th{position:sticky;left:0}
.tou-table{table-layout:fixed;width:100%;min-width:0}.tou-table th:first-child{width:5.8em}.tou-table thead th{font-weight:400}.tou-table .tou-period-label{display:block;min-height:1.8rem;line-height:1.8rem;white-space:nowrap;border-radius:0;color:#123d5e}.tou-table th,.tou-table td{padding:0}.table-scroll .tou-table td select{appearance:none;text-align:center;text-align-last:center;letter-spacing:-.02em;color:#123d5e;min-width:0;width:100%;padding:0 .05rem;border:0;border-radius:0;font-size:var(--desktop-font-caption);min-height:1.8rem;height:1.8rem;line-height:1.8rem}
</style>

<style scoped>
form{display:flex;flex:1;flex-direction:column;min-height:0}.bill-common{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem;margin-top:1rem;flex-shrink:0}.bill-common :deep(.project-tariff-fields){display:contents}header,nav,footer{flex-shrink:0}.bill-content{min-height:0;overflow:auto;overscroll-behavior:contain}@media(max-width:55rem){.bill-common{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-height:42rem){.bill-dialog{height:auto;overflow:auto;display:block}form{display:block}.bill-content{overflow:visible}}
.bill-notes{display:flex;align-items:baseline;justify-content:space-between;gap:.5rem 1rem;flex-wrap:wrap;margin-top:.75rem}.bill-notes p{margin:0;font-size:var(--desktop-font-caption)}.bill-notes :deep(.source-legend){margin-left:auto}
.energy-band-hints{border-left:3px solid #a66b27;margin-bottom:.6rem;padding-inline:.6rem}.energy-band-hints p{margin:.15rem 0}
[data-energy-band-missing]{border-color:#a66b27}
input[data-bill-band]:focus,input[data-bill-total]:not([readonly]):focus{background:#fff}
.tou-table{table-layout:fixed;width:100%;min-width:0}.tou-table th:first-child{width:5.8em}.tou-table thead th{font-weight:400}.tou-table .tou-period-label{display:block;min-height:1.8rem;line-height:1.8rem;white-space:nowrap;border-radius:0;color:#123d5e}.tou-table th,.tou-table td{padding:0}.table-scroll .tou-table td select{appearance:none;text-align:center;text-align-last:center;letter-spacing:-.02em;color:#123d5e;min-width:0;width:100%;padding:0 .05rem;border:0;border-radius:0;font-size:var(--desktop-font-caption);min-height:1.8rem;height:1.8rem;line-height:1.8rem}
</style>

<style scoped>
.entry-switch{display:flex;gap:.5rem}.entry-switch button{min-height:2.5rem}.bill-dialog{width:min(78rem,100%)}.table-scroll table{table-layout:fixed;white-space:normal}.table-scroll th:first-child{width:6.2rem}.table-scroll th,.table-scroll td{padding:.15rem;text-align:center;font-size:var(--desktop-font-caption)}.table-scroll td input,.table-scroll td select{min-width:0;max-width:100%;width:100%;padding:.3rem .15rem;min-height:2.2rem;border-radius:.3rem;font-size:inherit;font-variant-numeric:tabular-nums}.table-scroll td input,.table-scroll td select{text-align:center;text-align-last:center}input[readonly]{background:var(--yhc-surface-tint,#f4f8fb)}.ai-dialog{flex:1;display:flex;flex-direction:column;gap:1.5rem;padding-block:2rem}.ai-message{padding:1rem;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.7rem;line-height:1.7}.ai-composer{margin-top:auto;display:flex;gap:.75rem}.ai-composer textarea{flex:1;resize:none;padding:1rem;border:1px solid var(--yhc-line);border-radius:.5rem;font:inherit}.ai-dialog>button{align-self:flex-end}.ai-composer button:disabled{opacity:.5;cursor:default}@media(max-width:55rem){.table-scroll table{min-width:65rem}}
.tou-table{table-layout:fixed;width:100%;min-width:0}.tou-table th:first-child{width:5.8em}.tou-table thead th{font-weight:400}.tou-table .tou-period-label{display:block;min-height:1.8rem;line-height:1.8rem;white-space:nowrap;border-radius:0;color:#123d5e}.tou-table th,.tou-table td{padding:0}.table-scroll .tou-table td select{appearance:none;text-align:center;text-align-last:center;letter-spacing:-.02em;color:#123d5e;min-width:0;width:100%;padding:0 .05rem;border:0;border-radius:0;font-size:var(--desktop-font-caption);min-height:1.8rem;height:1.8rem;line-height:1.8rem}
</style>

<style scoped>
.bill-node-field{grid-column:4}@media(max-width:55rem){.bill-node-field{grid-column:2}}
</style>
