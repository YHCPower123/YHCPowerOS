<script setup lang="ts">
import HelpTip from '../../components/HelpTip.vue';
import {resolvedStorageMode,storageCooperationFromProfile} from '../../application/storageCooperation';
import {computed,nextTick,onBeforeUnmount,reactive,ref,shallowRef,toRaw,watch} from 'vue';
import {invoke} from '@tauri-apps/api/core';
import {economicFields,economicUnit,investmentFieldVisible,economicGet,economicSet,economicDisplay,economicInput,parseEconomicProfiles,mergeEconomicProfile,type EconomicField,type EconomicProfile,type EconomicProjectType} from '../../application/modelEconomicDefaults';
import {createEsgMarketReferencePort} from '../../infrastructure/esgMarketReferenceBridge';
import {previousCompleteMonth,type EsgMarketList,type EsgMarketRecord,type EsgMarketPort} from '../../application/esgMarketReferenceWorkflow';
import {applyEsgExportReference,applyPvExportReference,selectPvExportReference,economicBasis,economicResult,materialQuote,type EconomicSnapshot} from '../../application/modelEconomicWorkflow';
import {Exact,economicSum} from '../../application/economicDecimal';
import type {StorageEconomicOptions} from '../../application/storageEconomicSettlement';
import {preparePvEconomics,repricePreparedPvExport,prepareChargingEconomics,prepareDieselEconomics,type PreparedDieselEconomics,type PreparedChargingEconomics,type PvExportSettlementOptions,type ModelCode,type EconomicPrices,type PreparedPvEconomics} from '../../application/modelEconomicSettlement';
import type {SimulationPreviewDefaults,SimulationPreviewDefaultsPort} from '../../application/simulationPreviewDefaults';
import {createSimulationPreviewDefaultsPort} from '../../infrastructure/simulationPreviewDefaultsBridge';
import {createCarbonReferencePort} from '../../infrastructure/provinceCarbonReferenceBridge';
import {carbonMonths,latestCarbonRecord,latestCarbonPrice,type CarbonList,type CarbonReferencePort} from '../../application/provinceCarbonReferenceWorkflow';
import {createMechanismPricePort} from '../../infrastructure/mechanismPriceBridge';
import {mechanismAdjustments,selectEffectiveMechanism,type MechanismList,type MechanismPricePort} from '../../application/mechanismPriceWorkflow';
const props=defineProps<{model:ModelCode;countryCode:string;projectType:EconomicProjectType;contextKey:string;businessMonth?:string;snapshot:EconomicSnapshot|null;stale:boolean;consumptionMode?:'ONSITE'|'FULL_EXPORT'|undefined;storageOptions?:StorageEconomicOptions|undefined;
 defaults?:SimulationPreviewDefaults|null;defaultsPort?:SimulationPreviewDefaultsPort|null;managedRefresh?:boolean;defaultsRefreshing?:boolean;provinceObjectId?:string|undefined;cityObjectId?:string|undefined;countyObjectId?:string|undefined;priceAreaObjectId?:string|undefined;mechanismPort?:MechanismPricePort|null;carbonPort?:CarbonReferencePort|null;marketPort?:EsgMarketPort|null;prices?:Record<number,EconomicPrices>;priceContextKey?:string|undefined;readPrices?:(()=>Promise<Record<number,EconomicPrices>>)|undefined}>();
const modernGeneration=computed(()=>props.model==='PV'||props.model==='WIND'&&!!props.businessMonth);
const emit=defineEmits<{(e:'refresh-defaults'):void;(e:'consumption-mode-change',mode:'ONSITE'|'FULL_EXPORT'):void}>();
function chooseConsumption(event:Event){const mode=(event.target as HTMLSelectElement).value;if(mode==='ONSITE'||mode==='FULL_EXPORT')emit('consumption-mode-change',mode);}
const opened=ref(false),busy=ref(false),refreshing=ref(false),error=ref(''),status=ref(''),current=shallowRef<SimulationPreviewDefaults|null>(props.defaults??null);
const profile=ref<EconomicProfile>({}),touched=new Set<string>(),invalid=reactive<Record<string,string>>({}),drafts=reactive<Record<string,string>>({});
const result=shallowRef<Awaited<ReturnType<typeof economicResult>>|null>(null),old=ref(false),mechanism=shallowRef<MechanismList|null>(null),batch=ref('');
const market=shallowRef<EsgMarketList|null>(null),selectedExport=shallowRef<EsgMarketRecord|null>(null),exportReferenceId=ref(''),executionStart=ref('');
let boundMarket:Promise<EsgMarketList>|null=null;
let boundMechanism:Promise<MechanismList>|null=null;
const referenceBusy=ref(false),referenceError=ref('');
const referenceMonth=computed(()=>props.businessMonth||(props.snapshot?.result as {timestamps?:string[]}|undefined)?.timestamps?.[0]?.slice(0,7)||'');
const validReferenceMonth=computed(()=>/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(referenceMonth.value)&&referenceMonth.value!=='0001-01');
const policyRows=computed(()=>validReferenceMonth.value?mechanism.value?.records.filter(({data:d})=>d.modelCode===props.model&&d.projectType===props.projectType&&d.effectiveFromMonth<=referenceMonth.value&&(d.effectiveToMonthExclusive===null||referenceMonth.value<d.effectiveToMonthExclusive))??[]:[]);
const residentialMode=computed(()=>modernGeneration.value&&(props.snapshot?.residential??props.projectType==='RESIDENTIAL'));
const pvSplit=computed(()=>modernGeneration.value&&!!props.businessMonth);
const installationScope=ref(''),competitionCategory=ref(''),manualPolicy=reactive<Record<string,string>>({});const executionStartManual=ref(false);
const policyContext=computed(()=>({regionPath:[props.countyObjectId,props.cityObjectId,props.provinceObjectId].filter((v):v is string=>!!v),priceAreaObjectId:props.priceAreaObjectId||undefined,installationScope:installationScope.value||undefined,competitionCategory:competitionCategory.value||undefined}));
const policySelection=computed(()=>selectEffectiveMechanism(mechanism.value??{contractVersion:'1.0.0',formalRevision:0,records:[]},props.model as 'PV'|'WIND',props.projectType,referenceMonth.value,policyContext.value));
// An explicit project-price reference, not a replacement WIND publication.
const windPriceReference=computed(()=>{
 const selected=policySelection.value;
 if(props.model!=='WIND'||!pvSplit.value||!mechanism.value||manualPolicy.mechanismPrice!==undefined||!['AVAILABLE','MISSING'].includes(selected.status)||selected.record?.data.mechanismPriceCnyPerKwh!=null)return null;
 const pv=selectEffectiveMechanism(mechanism.value,'PV',props.projectType,referenceMonth.value,policyContext.value);
 return pv.status==='AVAILABLE'&&pv.record?.data.mechanismPriceCnyPerKwh!=null?pv.record:null;
});
type PolicyInput='mechanismPrice'|'ratio'|'executionYears';
function policyText(key:PolicyInput){if(Object.hasOwn(manualPolicy,key))return manualPolicy[key]!;const d=policySelection.value.record?.data;if(key==='mechanismPrice'){const price=d?.mechanismPriceCnyPerKwh??windPriceReference.value?.data.mechanismPriceCnyPerKwh;return price==null?'':showReference(price,4);}if(!d)return '';return key==='ratio'?d.eligibleRatio==null?'':showReference(Number(d.eligibleRatio)*100,2):String(d.executionYears??'');}
function editPolicy(key:PolicyInput,event:Event){const s=(event.target as HTMLInputElement).value;manualPolicy[key]=s;const name='policy.'+key;delete invalid[name];
 try{if(s!==''){if(key==='executionYears'){if(!/^\d{1,4}$/.test(s)||Number(s)<1||Number(s)>9999)throw Error();}else{const n=Exact.of(s);if(!/^-?\d{1,30}(?:\.\d{1,24})?$/.test(s)||key==='ratio'&&(n.compare('0')<0||n.compare('100')>0||!/^\d{1,30}(?:\.\d{1,24})?$/.test(n.div('100').text())))throw Error();}}}catch{invalid[name]='请核对数值；比例为0–100%，年限为1–9999整数，空白表示待补。';}schedule();}
function exportSettlement():PvExportSettlementOptions{
 const selected=policySelection.value.record,d=selected?.data,priceReference=windPriceReference.value;
 const value=(key:PolicyInput,original:string|null)=>Object.hasOwn(manualPolicy,key)?manualPolicy[key]===''?null:key==='ratio'?Exact.of(manualPolicy[key]!).div('100').text():manualPolicy[key]!:original;
 const years=value('executionYears',d?.executionYears==null?null:String(d.executionYears)),enabled=economicGet(profile.value,'income.mechanismEnabled');
 return {method:props.model==='WIND'?'WIND_EXPORT_VOLUME_SPLIT_V1':'PV_EXPORT_VOLUME_SPLIT_V1',enabled:typeof enabled==='boolean'?enabled:null,executionStartMonth:executionStart.value,policy:selected||priceReference||Object.keys(manualPolicy).length?{ratio:value('ratio',d?.eligibleRatio??null),mechanismPrice:value('mechanismPrice',d?.mechanismPriceCnyPerKwh??priceReference?.data.mechanismPriceCnyPerKwh??null),executionYears:years===null?null:Number(years),eligibleLimitKwh:selected?.release.schemaVersion==='5.0.0'?null:d?.eligibleLimitKwh??null,source:{formalRevision:mechanism.value?.formalRevision??null,record:selected,status:policySelection.value.status,overrides:{...manualPolicy},...(priceReference?{priceReference:{kind:'PV_MECHANISM_PRICE_FOR_WIND_MISSING_PRICE',record:priceReference}}:{})}}:null};
}
const fieldLabel=(f:EconomicField)=>pvSplit.value&&f.group==='income'&&f.key==='mechanismEnabled'?'计入上网收益':f.label;
const factorReference=computed(()=>validReferenceMonth.value?latestCarbonRecord(carbon.value,referenceMonth.value):null);
const ceaReference=computed(()=>validReferenceMonth.value?latestCarbonPrice(market.value,referenceMonth.value):null);
const resolvedCarbon=computed(()=>validReferenceMonth.value?carbonMonths(carbon.value,profile.value,touched,[{year:1,month:referenceMonth.value}],market.value,referenceMonth.value)[0]:null);
const showReference=(v:unknown,digits?:number)=>v===null||v===undefined||v===''?'待补':digits===undefined?String(v):Number(v).toFixed(digits);
const referenceSources=(r:any)=>{
 const kinds=r?.release.sourceRefs?.map((s:any)=>s.sourceTypeCode)??[];
 return kinds.some((v:unknown)=>typeof v==='string'&&v.startsWith('USER_'))?'人工参考':kinds.includes('OFFICIAL_DOCUMENT')?'官方资料':'平台资料';
};
const referenceChoices=computed(()=>market.value?.records.filter(r=>r.data.referenceKind==='EXPORT_POWER'&&r.data.regionObjectId===props.provinceObjectId&&r.data.modelCode===props.model)??[]);
const pvExportReference=computed(()=>selectPvExportReference(market.value,props.provinceObjectId,referenceMonth.value,props.model==='WIND'?'WIND':'PV'));
function pvExportText(){return exportPriceTouched.value?exportPrice.value:pvExportReference.value.record?.data.price==null?'':showReference(pvExportReference.value.record.data.price,4);}
function editPvExport(event:Event){exportPrice.value=(event.target as HTMLInputElement).value;exportPriceTouched.value=true;delete invalid.exportPrice;
 if(exportPrice.value!==''&&!/^-?\d{1,30}(?:\.\d{1,24})?$/.test(exportPrice.value))invalid.exportPrice='请输入有效单价，或清空表示待补。';schedule();}
async function readMarket(){const resource=resourceEpoch;
 try{if(!boundMarket)boundMarket=(props.marketPort??createEsgMarketReferencePort(invoke,props.countryCode)).read(props.provinceObjectId);
 const pending=boundMarket;let data:EsgMarketList;try{data=await pending;}catch(e){if(boundMarket===pending)boundMarket=null;throw e;}
 if(alive&&resource===resourceEpoch)market.value=data;
 }catch{if(alive&&resource===resourceEpoch)status.value='参考价读取失败，请重试或手动填写。';}
}
async function chooseExport(){selectedExport.value=referenceChoices.value.find(r=>r.release.releaseId===exportReferenceId.value)??null;schedule();}
const carbon=shallowRef<CarbonList|null>(null),horizontal=ref(true),monthlyHorizontal=ref(true);
const purchase=ref(''),exportPrice=ref(''),repeatPrice=ref(false),priceTax=ref('');let epoch=0,alive=true;
const exportPriceTouched=ref(false);
let timer:ReturnType<typeof setTimeout>|null=null,resourceEpoch=0,boundPrices:Promise<Record<number,EconomicPrices>>|null=null,boundCarbon:Promise<CarbonList>|null=null;
let preparation:{snapshot:EconomicSnapshot;read:Record<number,EconomicPrices>;override:string;aggregateOverride:string;basis:ReturnType<typeof economicBasis>;prices:Record<number,EconomicPrices>;prepared:PreparedPvEconomics}|null=null;
const timing=shallowRef<Record<string,number>|null>(null),firstTiming=shallowRef<Record<string,number>|null>(null);
let chargingPreparation:{snapshot:EconomicSnapshot;read:Record<number,EconomicPrices>;override:string;basis:ReturnType<typeof economicBasis>;prices:Record<number,EconomicPrices>;prepared:PreparedChargingEconomics}|null=null;
let dieselPreparation:{snapshot:EconomicSnapshot;basis:ReturnType<typeof economicBasis>;prepared:PreparedDieselEconomics}|null=null;
function forgetPrices(){boundPrices=null;preparation=null;chargingPreparation=null;dieselPreparation=null;timing.value=null;firstTiming.value=null;}
// Provincial requests belong to the reference scope, not to a calculation ticket
// or the arrival of purchase prices/defaults. Keep only this component's reads.
function forgetInputs(){resourceEpoch++;forgetPrices();boundCarbon=null;boundMarket=null;boundMechanism=null;market.value=null;carbon.value=null;mechanism.value=null;referenceBusy.value=false;referenceError.value='';}
function schedule(){invalidate();if(!(modernGeneration.value||props.storageOptions||props.model==='CHARGING'||props.model==='DIESEL')||!opened.value||!props.snapshot||props.stale||props.defaultsRefreshing||Object.keys(invalid).length)return;timer=setTimeout(()=>{timer=null;void calculate();},250);}
const generation=computed(()=>modernGeneration.value||props.model==='WIND');
const visibleFields=computed(()=>economicFields.filter(f=>{
 if(['storageCooperationMode','demandResponseAnnualCount','auxiliaryIncomeTreatment','capacityIncomeTreatment'].includes(f.key)&&props.model!=='STORAGE')return false;
 if(f.group==='projection'&&!['CHARGING','DIESEL'].includes(props.model))return false;
 if(!investmentFieldVisible(f,profile.value)||f.group==='carbon'&&!modernGeneration.value)return false;
 if(f.key==='fuelPriceCnyPerL'&&props.model!=='DIESEL')return false;
 if(f.group!=='income')return f.key!=='replacementCny'||props.model==='STORAGE';
 if(props.model==='STORAGE'&&f.group==='income'){const mode=economicGet(profile.value,'income.storageCooperationMode');return ['auxiliaryIncomeTreatment','capacityIncomeTreatment'].includes(f.key)||f.key==='storageCooperationMode'||f.key==='fixedPriceCnyPerKwh'&&mode==='FIXED_PRICE'||f.key==='emcOwnerRatio'&&mode==='EMC'||f.key==='demandResponseAnnualCount'&&props.projectType==='COMMERCIAL_INDUSTRIAL';}
 if(generation.value)return !['electricityChargeCnyPerKwh','serviceFeeCnyPerKwh','dieselSaleEnabled','dieselSaleCnyPerKwh'].includes(f.key);
 if(props.model==='CHARGING')return ['electricityChargeCnyPerKwh','serviceFeeCnyPerKwh'].includes(f.key);
 if(props.model==='DIESEL')return ['dieselSaleEnabled','dieselSaleCnyPerKwh'].includes(f.key);return false;
}));
const path=(f:EconomicField)=>f.group+'.'+f.key;
const sections=[{title:'运营、运维参数',groups:['projection','income','expense','carbon']},{title:'贷款、税收参数',groups:['financing','taxParameters']}];
function merge(){const profiles=parseEconomicProfiles(current.value?.defaults.economicProfiles??null);profile.value=mergeEconomicProfile(profiles?.[props.projectType]??{},profile.value,touched);if(props.model==='STORAGE'){const mode=resolvedStorageMode(economicGet(profile.value,'income.storageCooperationMode'),false);if(mode)economicSet(profile.value,'income.storageCooperationMode',mode);}}
function invalidate(){epoch++;busy.value=false;refreshing.value=false;if(timer){clearTimeout(timer);timer=null;}if(result.value)old.value=true;}
function edit(f:EconomicField,event:Event){const key=path(f),text=(event.target as HTMLInputElement).value;drafts[key]=text;touched.add(key);invalidate();
 try{const candidate=JSON.parse(JSON.stringify(profile.value));economicSet(candidate,key,economicInput(text,f));parseEconomicProfiles({[props.projectType]:candidate});profile.value=candidate;delete invalid[key];}
 catch{invalid[key]='请核对数值、精度或适用范围；空值可保留。';}
 schedule();if(key==='carbon.sourceMode'&&modernGeneration.value)void readCarbon(epoch);
}
function value(f:EconomicField){
 if(Object.hasOwn(drafts,path(f)))return drafts[path(f)]!;
 if(f.group==='carbon'&&f.key!=='sourceMode'&&economicGet(profile.value,'carbon.sourceMode')==='PROVINCE'&&validReferenceMonth.value&&!touched.has(path(f))){return f.key==='emissionFactorKgCo2PerKwh'?resolvedCarbon.value?.factor??'':resolvedCarbon.value?.price??'';}
 return economicDisplay(economicGet(profile.value,path(f)),f.kind==='ratio');
}
async function refresh(){invalidate();forgetInputs();const ticket=epoch;refreshing.value=true;error.value='';if(result.value)old.value=true;
 if(modernGeneration.value&&props.businessMonth)void readPvReferences();
 try{const port=props.defaultsPort??createSimulationPreviewDefaultsPort(invoke,props.countryCode,props.model);const data=await port.read(true);if(!alive||ticket!==epoch)return;current.value=data;merge();await (modernGeneration.value&&props.businessMonth?readPvReferences():readCarbon(ticket));if(ticket!==epoch||!alive)return;status.value=data?'默认参数已更新，您填写的数值不变。':'暂无默认的收支参数，可以手动填写。';}
 catch{if(ticket===epoch)error.value='默认的收支参数读取失败，请检查网络和登录状态；相关数值需要手动填写。';}
 finally{if(ticket===epoch){refreshing.value=false;schedule();}}
}
async function open(){opened.value=!opened.value;if(opened.value&&!current.value){if(props.managedRefresh){if(!props.defaultsRefreshing)emit('refresh-defaults');}else await refresh();}schedule();if(opened.value&&modernGeneration.value)void readPvReferences();}
async function readPvReferences(){
 if(!modernGeneration.value||!props.businessMonth||!props.provinceObjectId||!validReferenceMonth.value)return;
 const resource=resourceEpoch;referenceBusy.value=true;referenceError.value='';
 if(!boundMechanism){const province=props.provinceObjectId,country=props.countryCode;boundMechanism=Promise.resolve().then(()=>(props.mechanismPort??createMechanismPricePort(invoke,country)).read(province));}
 const pending=boundMechanism;
 await Promise.all([pending.then(data=>{if(alive&&resource===resourceEpoch)mechanism.value=data;}).catch(()=>{if(alive&&resource===resourceEpoch){if(boundMechanism===pending)boundMechanism=null;mechanism.value=null;referenceError.value='机制电价读取失败，请重试或手动填写。';}}),readCarbon(epoch),readMarket()]);
 if(alive&&resource===resourceEpoch)referenceBusy.value=false;
}
async function readMechanism(){mechanism.value=null;invalidate();refreshing.value=true;const request=epoch;
 try{if(!props.provinceObjectId)throw Error('请先选择省级区域。');const port=props.mechanismPort??createMechanismPricePort(invoke,props.countryCode);const data=await port.read(props.provinceObjectId);if(alive&&request===epoch){mechanism.value=data;status.value=`已读取 ${data.records.length} 条机制电价，请选择项目批次。`;}}
 catch(e){if(request===epoch)error.value=e instanceof Error?e.message:'机制读取失败。';}finally{if(request===epoch){refreshing.value=false;schedule();}}
}
async function readCarbon(_ticket:number){
 if(!modernGeneration.value||!props.businessMonth&&economicGet(profile.value,'carbon.sourceMode')!=='PROVINCE')return;
 const resource=resourceEpoch;
 try{
  if(!props.provinceObjectId)throw Error('请先选择省级区域。');
  if(!boundCarbon)boundCarbon=(props.carbonPort??createCarbonReferencePort(invoke,props.countryCode)).read(props.provinceObjectId);
  const pending=boundCarbon;let data:CarbonList;
  try{data=await pending;}catch(e){if(boundCarbon===pending)boundCarbon=null;throw e;}
  if(!alive||resource!==resourceEpoch)return;
  // The factor is already known; a separate market price must not delay it.
  // Manual edits are applied by value()/carbonMonths, never overwritten here.
  carbon.value=data;
  if(data.records.some(r=>r.data.priceSourceMode==='NATIONAL_CEA_MONTHLY'))await readMarket();
 }catch{if(alive&&resource===resourceEpoch)status.value='本省碳排放参考没有读取到，碳收入显示“待补”。';}
}
async function calculatePv(ticket:number){
 const started=performance.now(),snap=toRaw(props.snapshot!),manual=JSON.parse(JSON.stringify(profile.value));
 const carbonRead=pvSplit.value?readPvReferences():economicGet(manual,'carbon.sourceMode')==='PROVINCE'?readCarbon(ticket):null;
 let read:Record<number,EconomicPrices>=props.prices??{};
 if(props.readPrices){
  if(!boundPrices)boundPrices=props.readPrices();const pending=boundPrices;
  try{read=await pending;}catch{if(boundPrices===pending)boundPrices=null;read={};if(alive&&ticket===epoch)status.value='所选电价无法读取，相关金额显示“待补”。请重新选择电价或手动填写。';}
 }
 if(carbonRead)await carbonRead;
 if(!alive||ticket!==epoch)return;
 const readDone=performance.now(),override=JSON.stringify([purchase.value,exportPrice.value,exportPriceTouched.value,repeatPrice.value,priceTax.value,selectedExport.value,pvSplit.value?pvExportReference.value:null]);
 const aggregateOverride=pvSplit.value?JSON.stringify([purchase.value,repeatPrice.value,priceTax.value]):override;
 const reused=!!preparation&&preparation.snapshot===snap&&preparation.read===read&&preparation.aggregateOverride===aggregateOverride;
 let basisMs=0,aggregateMs=0;
 const pricesFor=(basis:ReturnType<typeof economicBasis>)=>{
  const resolvedRead=residentialMode.value&&!read[1]?.residential?{...read,1:{...read[1],residential:{record:null,referenceMonth:referenceMonth.value,source:{kind:'RESIDENTIAL_SOURCE_MISSING'}},source:read[1]?.source??null,taxInclusive:read[1]?.taxInclusive??null}}:read;
  const axis=(snap.result as {timestamps:string[]}).timestamps,prices=pvSplit.value
   ?applyPvExportReference({...resolvedRead},basis.operatingYears,pvExportReference.value,market.value?.formalRevision??null,exportPriceTouched.value?exportPrice.value:undefined,props.model==='WIND'?'WIND':'PV')
   :applyEsgExportReference({...resolvedRead},axis,selectedExport.value,market.value?.formalRevision??null);
  if(!residentialMode.value&&purchase.value!==''||!pvSplit.value&&exportPrice.value!=='')for(let year=1;year<=basis.operatingYears;year++){
   if(year!==1&&!repeatPrice.value)continue;
   for(const text of [purchase.value,exportPrice.value])if(text!=='')Exact.of(text);
   const p=prices[year];prices[year]={...p,source:{inherited:p?.source??null,manualPurchase:purchase.value||null,manualExport:exportPrice.value||null,repeatPrice:repeatPrice.value},taxInclusive:priceTax.value===''?null:priceTax.value==='true',
    ...(!residentialMode.value&&purchase.value!==''?{purchase:axis.map(()=>purchase.value)}:{}),...(!pvSplit.value&&exportPrice.value!==''?{export:axis.map(()=>exportPrice.value)}:{})};
   if(purchase.value!=='')delete prices[year]!.purchaseBands;
  }
  if(pvSplit.value&&exportPriceTouched.value)for(const price of Object.values(prices))price.taxInclusive=priceTax.value===''?null:priceTax.value==='true';
  return prices;
 };
 if(!reused){
  const basis=economicBasis(props.model,toRaw(snap.result as object),snap.capacity),prices=pricesFor(basis);
  const basisDone=performance.now();basisMs=basisDone-readDone;
  const prepared=preparePvEconomics(basis,prices,snap.classification?toRaw(snap.classification):null,true,pvSplit.value);aggregateMs=performance.now()-basisDone;
  preparation={snapshot:snap,read,override,aggregateOverride,basis,prices,prepared};
 }else if(pvSplit.value&&preparation!.override!==override){
  const cached=preparation!,prices=pricesFor(cached.basis);
  preparation={...cached,override,prices,prepared:repricePreparedPvExport(cached.prepared,prices)};
 }
 const state=preparation!,basis={...state.basis};
 if(economicGet(manual,'expense.investmentMode')==='THREE_PART')basis.materialQuote=materialQuote(snap.materials);
 const months=state.prepared.years.flatMap(y=>y.months.map(m=>({year:y.year,month:m.month,exportKwh:m.exported?.text()??null})));
 const mechanisms=!pvSplit.value&&mechanism.value?mechanismAdjustments(mechanism.value,props.model as 'PV'|'WIND',props.projectType,batch.value,months,executionStart.value):[];
 const preparedAt=performance.now();
 const output=await economicResult(basis,manual,state.prices,mechanisms,{model:props.model,country:props.countryCode,projectType:props.projectType,revision:current.value?.revision??null,overrides:[...touched].sort(),projectBatch:pvSplit.value?null:batch.value},{classification:snap.classification??null,carbonMonths:carbonMonths(carbon.value,manual,touched,months,market.value,(snap.result as {timestamps:string[]}).timestamps[0]?.slice(0,7)),monthly:true,prepared:state.prepared,...(pvSplit.value?{exportSettlement:exportSettlement()}:{})});
 const settledAt=performance.now();if(!alive||ticket!==epoch||props.stale)return;
 result.value=output;old.value=false;await nextTick();
 if(alive&&ticket===epoch){timing.value={readMs:readDone-started,prepareMs:preparedAt-readDone,basisMs,aggregateMs,settlementMs:settledAt-preparedAt,domMs:performance.now()-settledAt,totalMs:performance.now()-started,reused:reused?1:0};if(!firstTiming.value)firstTiming.value=timing.value;}
}
async function calculateCharging(ticket:number){
 const started=performance.now(),snap=toRaw(props.snapshot!),manual=JSON.parse(JSON.stringify(profile.value));
 let read:Record<number,EconomicPrices>=props.prices??{};
 if(props.readPrices){
  if(!boundPrices)boundPrices=props.readPrices();const pending=boundPrices;
  try{read=await pending;}catch{if(boundPrices===pending)boundPrices=null;read={};if(alive&&ticket===epoch)status.value='购电价格没有读取到，相关支出显示“待补”。';}
 }
 if(!alive||ticket!==epoch)return;
 const readDone=performance.now(),override=JSON.stringify([purchase.value,priceTax.value]);
 const reused=!!chargingPreparation&&chargingPreparation.snapshot===snap&&chargingPreparation.read===read&&chargingPreparation.override===override;
 let basisMs=0,aggregateMs=0;
 if(!reused){
  const basis=economicBasis('CHARGING',toRaw(snap.result as object),snap.capacity),prices={...read};
  if(purchase.value!==''){
   if(!/^-?\d{1,30}(?:\.\d{1,24})?$/.test(purchase.value))throw Error('请输入有效购电单价，或清空以使用所选价格。');
   const original=prices[1],axis=(snap.result as {timestamps:string[]}).timestamps;
   prices[1]={purchase:axis.map(()=>purchase.value),source:{inherited:original?.source??null,manualPurchase:purchase.value},taxInclusive:priceTax.value===''?null:priceTax.value==='true'};
  }
  const basisDone=performance.now();basisMs=basisDone-readDone;
  const prepared=prepareChargingEconomics(basis,prices);aggregateMs=performance.now()-basisDone;
  chargingPreparation={snapshot:snap,read,override,basis,prices,prepared};
 }
 const state=chargingPreparation!,basis={...state.basis};
 if(economicGet(manual,'expense.investmentMode')==='THREE_PART')basis.materialQuote=materialQuote(snap.materials);
 const preparedAt=performance.now();
 const output=await economicResult(basis,manual,state.prices,[],{model:'CHARGING',country:props.countryCode,projectType:props.projectType,revision:current.value?.revision??null,overrides:[...touched].sort()},undefined,undefined,{method:'CHARGING_FIRST_YEAR_REPEAT_V1',prepared:state.prepared});
 const settledAt=performance.now();if(!alive||ticket!==epoch||props.stale)return;
 result.value=output;old.value=false;await nextTick();
 if(alive&&ticket===epoch){timing.value={readMs:readDone-started,basisMs,aggregateMs,prepareMs:preparedAt-readDone,settlementMs:settledAt-preparedAt,domMs:performance.now()-settledAt,totalMs:performance.now()-started,reused:reused?1:0};if(!firstTiming.value)firstTiming.value=timing.value;}
}
async function calculateDiesel(ticket:number){
 const started=performance.now(),snap=toRaw(props.snapshot!),manual=JSON.parse(JSON.stringify(profile.value));
 const reused=!!dieselPreparation&&dieselPreparation.snapshot===snap;let basisMs=0,aggregateMs=0;
 if(!reused){
  const basis=economicBasis('DIESEL',toRaw(snap.result as object),snap.capacity),basisDone=performance.now();basisMs=basisDone-started;
  const prepared=prepareDieselEconomics(basis);aggregateMs=performance.now()-basisDone;dieselPreparation={snapshot:snap,basis,prepared};
 }
 const state=dieselPreparation!,basis={...state.basis};
 if(economicGet(manual,'expense.investmentMode')==='THREE_PART')basis.materialQuote=materialQuote(snap.materials);
 const preparedAt=performance.now();
 const output=await economicResult(basis,manual,{},[],{model:'DIESEL',country:props.countryCode,projectType:props.projectType,revision:current.value?.revision??null,overrides:[...touched].sort()},undefined,undefined,undefined,{method:'DIESEL_FIRST_YEAR_REPEAT_V1',prepared:state.prepared});
 const settledAt=performance.now();if(!alive||ticket!==epoch||props.stale)return;
 result.value=output;old.value=false;await nextTick();
 if(alive&&ticket===epoch){timing.value={readMs:0,basisMs,aggregateMs,prepareMs:preparedAt-started,settlementMs:settledAt-preparedAt,domMs:performance.now()-settledAt,totalMs:performance.now()-started,reused:reused?1:0};if(!firstTiming.value)firstTiming.value=timing.value;}
}
async function calculate(){if(!props.snapshot||props.stale||props.defaultsRefreshing)return;if(timer){clearTimeout(timer);timer=null;}const ticket=++epoch,startedAt=performance.now();busy.value=true;error.value='';if(result.value)old.value=true;
 try{
  if(Object.keys(invalid).length)throw Error('请先修正标出的经济参数。');
  if(modernGeneration.value){await calculatePv(ticket);return;}
  if(props.model==='CHARGING'){await calculateCharging(ticket);return;}
  if(props.model==='DIESEL'){await calculateDiesel(ticket);return;}
  // PV has returned above; its carbon read and monthly settlement remain in calculatePv.
  const snap=props.snapshot,basis=economicBasis(props.model,snap.result,snap.capacity),manual=JSON.parse(JSON.stringify(profile.value));
  if(basis.storage)basis.storage.classification=snap.classification??null;
  if(economicGet(manual,'expense.investmentMode')==='THREE_PART')basis.materialQuote=materialQuote(snap.materials);
  let read:Record<number,EconomicPrices>=props.prices??{};
  if(props.readPrices)try{read=await props.readPrices();}catch{read={};status.value='所选电价无法读取，相关金额显示“待补”。请重新选择电价或手动填写。';}
  if(ticket!==epoch||!alive)return;
  let prices:Record<number,EconomicPrices>={...read};const months:{year:number;month:string;exportKwh:string|null}[]=[];
  // Without a selected mechanism batch, preparation needs only the calendar.
  // Let settlement expand physical quantities once instead of doing it here too.
  const raw=snap.result as {timestamps:string[];settlementBasis:{timestamps?:string[]}};
  const axis=props.model==='STORAGE'?raw.settlementBasis.timestamps!:raw.timestamps;
  prices=applyEsgExportReference(prices,axis,selectedExport.value,market.value?.formalRevision??null);
  const calendar={*[Symbol.iterator](){for(let i=0;i<basis.operatingYears;i++)yield {year:i+1,timestamps:axis.map(t=>String(Number(t.slice(0,4))+i)+t.slice(4)),exportKwh:undefined};}};
  for(const y of generation.value&&mechanism.value?basis.years:calendar){
   const p=prices[y.year];if((purchase.value!==''||exportPrice.value!=='')&&(y.year===1||repeatPrice.value)){
    for(const text of [purchase.value,exportPrice.value])if(text!=='')Exact.of(text);
    prices[y.year]={...p,source:{inherited:p?.source??null,manualPurchase:purchase.value||null,manualExport:exportPrice.value||null,repeatPrice:repeatPrice.value},taxInclusive:priceTax.value===''?null:priceTax.value==='true',
     ...(purchase.value!==''?{purchase:y.timestamps.map(()=>purchase.value)}:{}),...(exportPrice.value!==''?{export:y.timestamps.map(()=>exportPrice.value)}:{})};
    if(purchase.value!=='')delete prices[y.year]!.purchaseBands;
   }
   if(y.exportKwh){const groups=new Map<string,(Exact|string|null)[]>();y.timestamps.forEach((t,i)=>{const m=t.slice(0,7);if(!groups.has(m))groups.set(m,[]);groups.get(m)!.push(y.exportKwh![i]??null);});
    for(const [month,qs]of groups)months.push({year:y.year,month,exportKwh:qs.some(q=>q===null)?null:economicSum(qs as (Exact|string)[]).text()});}
   else for(const month of new Set(y.timestamps.map(t=>t.slice(0,7))))months.push({year:y.year,month,exportKwh:null});
  }
  const mechanisms=generation.value&&mechanism.value?mechanismAdjustments(mechanism.value,props.model as 'PV'|'WIND',props.projectType,batch.value,months,executionStart.value):[];
  const preparedAt=performance.now();
  const output=await economicResult(basis,manual,prices,mechanisms,{model:props.model,country:props.countryCode,projectType:props.projectType,revision:current.value?.revision??null,overrides:[...touched].sort(),projectBatch:batch.value},undefined,adoptedStorageOptions());
  const settledAt=performance.now();if(alive&&ticket===epoch&&!props.stale){result.value=output;old.value=false;await nextTick();if(ticket===epoch){timing.value={prepareMs:preparedAt-startedAt,settlementMs:settledAt-preparedAt,domMs:performance.now()-settledAt,totalMs:performance.now()-startedAt};if(!firstTiming.value)firstTiming.value=timing.value;}}
 }catch(e){if(ticket===epoch)error.value=e instanceof Error?e.message:'经济输出未完成。';}finally{if(ticket===epoch)busy.value=false;}
}
function adoptedStorageOptions(){
 if(!props.storageOptions)return undefined;const options=JSON.parse(JSON.stringify(props.storageOptions)) as import('../../application/storageEconomicSettlement').StorageEconomicOptions,cooperation=storageCooperationFromProfile(profile.value);if(cooperation)options.cooperation=cooperation;
 if(props.projectType==='COMMERCIAL_INDUSTRIAL'){const raw=props.snapshot?.result as {request?:{input?:{physics?:{dischargeEfficiency?:string}}}}|undefined;
  const eta=(props.snapshot as any)?.dischargeEfficiency??raw?.request?.input?.physics?.dischargeEfficiency,count=economicGet(profile.value,'income.demandResponseAnnualCount');
  if(count!==undefined)options.response={capacityKwh:props.snapshot?.capacity??null,dischargeEfficiency:eta??null,annualCount:typeof count==='number'?count:null};}
 return options;
}
watch(()=>props.defaults,v=>{if(v!==undefined){forgetPrices();current.value=v;merge();schedule();if(modernGeneration.value&&props.businessMonth)void readPvReferences();else void readCarbon(epoch);}},{immediate:true});
watch(()=>[props.model,props.contextKey,props.projectType,props.countryCode,props.provinceObjectId],()=>{invalidate();forgetInputs();refreshing.value=false;result.value=null;mechanism.value=null;profile.value={};touched.clear();for(const k of Object.keys(drafts))delete drafts[k];for(const k of Object.keys(invalid))delete invalid[k];current.value=props.defaults??null;merge();status.value='';purchase.value='';exportPrice.value='';exportPriceTouched.value=false;batch.value='';repeatPrice.value=false;priceTax.value='';selectedExport.value=null;exportReferenceId.value='';executionStart.value='';schedule();if(modernGeneration.value&&props.businessMonth)void readPvReferences();});
watch(()=>[props.snapshot,props.stale,purchase.value,exportPrice.value,repeatPrice.value,priceTax.value,batch.value,executionStart.value],(values,previous)=>{if(values[0]!==previous[0]){timing.value=null;firstTiming.value=null;}schedule();});
watch(()=>[props.prices,props.readPrices,props.priceContextKey],()=>{forgetPrices();schedule();});
watch(()=>props.storageOptions,()=>schedule(),{deep:true});
watch(()=>props.defaultsRefreshing,refresh=>{if(refresh)forgetInputs();schedule();if(modernGeneration.value&&props.businessMonth)void readPvReferences();});
watch(()=>props.businessMonth,(month,previous)=>{if(previous!==undefined){forgetInputs();schedule();}if(modernGeneration.value&&month)void readPvReferences();},{immediate:true});
watch(()=>[props.cityObjectId,props.countyObjectId,props.priceAreaObjectId,installationScope.value,competitionCategory.value],()=>schedule());
watch(()=>[props.countryCode,props.provinceObjectId,props.projectType,props.contextKey],()=>{for(const k of Object.keys(manualPolicy))delete manualPolicy[k];installationScope.value='';competitionCategory.value='';executionStartManual.value=false;if(pvSplit.value)executionStart.value=(props.snapshot?.result as {timestamps?:string[]}|undefined)?.timestamps?.[0]?.slice(0,7)??'';});
watch(()=>props.snapshot,s=>{if(pvSplit.value&&!executionStartManual.value)executionStart.value=(s?.result as {timestamps?:string[]}|undefined)?.timestamps?.[0]?.slice(0,7)??'';},{immediate:true});
const disconnected=()=>{forgetInputs();invalidate();result.value=null;mechanism.value=null;};
window.addEventListener('yhcpower:loopback-changing',disconnected);window.addEventListener('yhcpower:loopback-expired',disconnected);
onBeforeUnmount(()=>{alive=false;invalidate();forgetInputs();window.removeEventListener('yhcpower:loopback-changing',disconnected);window.removeEventListener('yhcpower:loopback-expired',disconnected);});
const labels:Record<string,string>={storageFixedSettlement:'固定结算收入',storageOwnerShare:'EMC业主净收益分配',demandResponse:'需求侧响应补偿',storageGridSale:'独立储能售电收入',residentSaving:'居民阶梯电费节省',capacity:'自营部分容量收益',leasedCapacity:'出租部分容量收益',lease:'容量租赁收入',peak:'调峰情景收入',frequency:'调频情景收入',mechanismExport:'上网机制结算收入',selfConsumptionSaving:'自用节省',selfConsumptionContract:'自用合同收入',marketExport:'上网交易收入',mechanismAdjustment:'机制差价调整',dischargeSaving:'放电节省',gridPurchase:'购电支出',demandBenefit:'潜在需量收益',chargingElectricity:'对客电费收入',chargingService:'充电服务费',fuel:'燃油支出',dieselSale:'柴油售电收入',outageAvoidance:'潜在停电损失避免额',operation:'运维',fixed:'固定费用',rent:'租金',replacement:'换芯费用',residual:'残值',disposal:'处置费用'};
const classes:Record<string,string>={DIRECT_CASH:'直接现金',AVOIDED_COST:'节省费用',POTENTIAL:'潜在收入',EXPENSE:'支出'};
const enumLabels:Record<string,string>={ACTUAL:'计算为实际收益',POTENTIAL:'计算为潜在收益',PROVINCE:'省级有效参考',EXPLICIT:'明确指定',LEGACY_TOTAL:'旧综合投资单价',THREE_PART:'主材＋工程＋设计/服务',FIXED_PRICE:'固定价',EMC:'EMC',SELF_INVESTMENT:'自投',RENEWABLE_PAIRING:'新能源配套',AUTO:'按项目自动选择',FIRST_YEAR:'沿用首年税档',EQUAL_PRINCIPAL:'等额本金',ANNUITY:'等额本息'};
const partLabels:Record<string,string>={MAIN_MATERIAL:'主材',ENGINEERING:'工程',DESIGN_SERVICE:'设计/服务（含居间）'};
const split=computed(()=>economicGet(profile.value,'expense.investmentMode')==='THREE_PART');
const materialPreview=computed(()=>split.value?materialQuote(props.snapshot?.materials):null);
// Display-only half-up rounding. Never feed rounded text into settlement or hashing.
function rounded(v:string,places:number){const x=Exact.of(v),scale=10n**BigInt(places),n=x.n<0n?-x.n:x.n;
 const amount=(2n*n*scale+x.d)/(2n*x.d),suffix=(amount%scale).toString().padStart(places,'0').replace(/0+$/,'');
 return (x.n<0n&&amount!==0n?'-':'')+(amount/scale).toString()+(suffix?'.'+suffix:'');
}
const money=(v:string|null)=>v===null?'待补':rounded(v,2);
const dieselFinance=computed(()=>result.value&&'dieselFinance' in result.value?result.value.dieselFinance:null);
type DieselColumn={year:number;month?:string};
type DieselRow={key:string;label:string;unit:string;metric?:boolean;income?:boolean};
const dieselGroups=computed(()=>{
 const rows=(items:{code:string}[],income=false):DieselRow[]=>[...new Set(items.map(l=>l.code))].map(key=>({key,label:labels[key]??key,unit:'元',income}));
 const metrics:DieselRow[]=[{key:'toLoadKwh',label:'实际供负荷电量',unit:'kWh',metric:true},{key:'fuelLiters',label:'实际耗油量',unit:'L',metric:true},{key:'salePriceCnyPerKwh',label:'合同售电单价',unit:'元/kWh',metric:true},{key:'fuelPriceCnyPerL',label:'燃油单价',unit:'元/L',metric:true}];
 return [{name:'直接收入',rows:[...metrics,...rows(result.value?.income.filter(l=>l.classification!=='POTENTIAL')??[],true)]},{name:'潜在收入',rows:rows(result.value?.income.filter(l=>l.classification==='POTENTIAL')??[],true)},{name:'支出',rows:rows(result.value?.expense??[])}];
});
const dieselYearColumns=computed<DieselColumn[]>(()=>dieselFinance.value?.years.map(y=>({year:y.year}))??[]);
const dieselMonthColumns=computed<DieselColumn[]>(()=>dieselFinance.value?[...dieselFinance.value.years[0]!.months.map(m=>({year:1,month:m.month})),{year:1}]:[]);
function dieselCell(row:DieselRow,col:DieselColumn){
 const year=dieselFinance.value?.years.find(y=>y.year===col.year);if(!year)return '待补';const month=col.month?year.months.find(m=>m.month===col.month):null;
 if(row.metric){const values=(month??year) as unknown as Record<string,string|null>;return values[row.key]==null?'待补':rounded(values[row.key]!,row.unit.startsWith('元/')?4:2);}
 const line=(row.income?year.incomes:year.expenses).find(l=>l.code===row.key);if(!line)return '—';
 if(col.month){const entry=line.monthly?.find(m=>m.month===col.month);return entry?money(entry.amountCny):'未分配';}return money(line.amountCny);
}
const chargingFinance=computed(()=>result.value&&'chargingFinance' in result.value?result.value.chargingFinance:null);
type ChargingColumn={year:number;month?:string};
type ChargingRow={key:string;label:string;unit:string;metric?:boolean;income?:boolean};
const chargingGroups=computed(()=>{
 const metrics:ChargingRow[]=[
  {key:'gridKwh',label:'网侧购电量（含损耗及辅助用电）',unit:'kWh',metric:true},{key:'deliveredKwh',label:'实际交付电量',unit:'kWh',metric:true},
  {key:'purchasePriceCnyPerKwh',label:'购电加权均价',unit:'元/kWh',metric:true},{key:'electricityPriceCnyPerKwh',label:'对客电费单价',unit:'元/kWh',metric:true},{key:'servicePriceCnyPerKwh',label:'服务费单价',unit:'元/kWh',metric:true},
  {key:'chargingElectricity',label:labels.chargingElectricity!,unit:'元',income:true},{key:'chargingService',label:labels.chargingService!,unit:'元',income:true},{key:'incomeCny',label:'对客电费与服务费收入合计',unit:'元',metric:true}];
 const rows=(items:{code:string}[],income=false):ChargingRow[]=>[...new Set(items.map(l=>l.code))].map(key=>({key,label:labels[key]??key,unit:'元',income}));
 return [{name:'直接收入',rows:[...metrics,...rows(result.value?.income.filter(l=>l.classification!=='POTENTIAL'&&!['chargingElectricity','chargingService'].includes(l.code))??[],true)]},
  {name:'潜在收入',rows:rows(result.value?.income.filter(l=>l.classification==='POTENTIAL')??[],true)},
  {name:'支出',rows:rows(result.value?.expense??[])}];
});
const chargingYearColumns=computed<ChargingColumn[]>(()=>chargingFinance.value?.years.map(y=>({year:y.year}))??[]);
const chargingMonthColumns=computed<ChargingColumn[]>(()=>chargingFinance.value?[...chargingFinance.value.years[0]!.months.map(m=>({year:1,month:m.month})),{year:1}]:[]);
function chargingCell(row:ChargingRow,col:ChargingColumn){
 const year=chargingFinance.value?.years.find(y=>y.year===col.year);if(!year)return '待补';
 const month=col.month?year.months.find(m=>m.month===col.month):null;
 if(row.metric){const value=(month??year) as unknown as Record<string,string|null>;return value[row.key]==null?'待补':rounded(value[row.key]!,row.unit==='元/kWh'?4:2);}
 const line=(row.income?year.incomes:year.expenses).find(l=>l.code===row.key);if(!line)return '—';
 if(col.month){const entry=line.monthly?.find(m=>m.month===col.month);return entry?money(entry.amountCny):'未分配';}
 return money(line.amountCny);
}
const storageFinance=computed(()=>result.value&&'storageFinance' in result.value?result.value.storageFinance:null);
type StorageColumn={year:number;month?:string};
type StorageRow={key:string;label:string;unit:string;metric?:string;classification?:string;tier?:number;tierField?:string;band?:number;direction?:'chargeBands'|'dischargeBands';bandField?:'quantityKwh'|'unitPriceCnyPerKwh'|'amountCny'};
const storageGroups=computed(()=>{
 if(!storageFinance.value||!result.value)return [];
 const rows=(codes:string[],classification?:string):StorageRow[]=>codes.map(key=>({key,label:labels[key]??key,unit:'元',...(classification?{classification}: {})}));
 const direct=result.value.income.filter(l=>l.classification!=='POTENTIAL'),potential=result.value.income.filter(l=>l.classification==='POTENTIAL');
 const metrics:StorageRow[]=[{key:'chargeKwh',metric:'chargeKwh',label:'网侧充电量',unit:'kWh'},{key:'dischargeKwh',metric:'dischargeKwh',label:props.projectType==='UTILITY_SCALE'?'网侧上网放电量':'负荷侧放电量',unit:'kWh'}];
 if(props.projectType==='RESIDENTIAL'){
  metrics.push(...[{key:'originalLoadKwh',label:'原用电量'},{key:'remainingLoadKwh',label:'储能后用电量'}].map(r=>({...r,metric:r.key,unit:'kWh'})));
  const n=Math.max(0,...storageFinance.value.years[0]!.months.map(m=>m.residential?.tiers.length??0));
  for(let tier=0;tier<n;tier++)for(const [field,label,unit]of [['monthlyUpperKwh','月阶梯上限','kWh'],['unitPriceCnyPerKwh','正常阶梯单价','元/kWh'],['originalKwh','原各档用电量','kWh'],['remainingKwh','储能后各档用电量','kWh']] as const)metrics.push({key:`tier-${tier}-${field}`,tier,tierField:field,label:`第${tier+1}档 · ${label}`,unit});
  metrics.push({key:'originalBillCny',metric:'originalBillCny',label:'原阶梯电费',unit:'元'},{key:'remainingBillCny',metric:'remainingBillCny',label:'储能后阶梯电费',unit:'元'});
 }else{
  for(const direction of ['chargeBands','dischargeBands'] as const)for(let band=0;band<5;band++)for(const [bandField,label,unit]of [['quantityKwh','电量','kWh'],['unitPriceCnyPerKwh','加权单价','元/kWh'],['amountCny','金额','元']] as const)metrics.push({key:`${direction}-${band}-${bandField}`,label:`${['尖/最高','峰/高','平','谷/低','深谷/最低'][band]} · ${direction==='chargeBands'?'充电':'放电'}${label}`,unit,band,direction,bandField});
 }
 return [{name:'直接收入 / 节省费用',rows:[...metrics,...rows([...new Set(direct.map(l=>l.code))])]},
  {name:'潜在收入',rows:rows([...new Set(potential.map(l=>l.code))],'POTENTIAL')},
  {name:'支出',rows:rows([...new Set(result.value.expense.map(l=>l.code))],'EXPENSE')}];
});
const storageYearColumns=computed<StorageColumn[]>(()=>storageFinance.value?.years.map(y=>({year:y.year}))??[]);
const storageMonthColumns=computed<StorageColumn[]>(()=>storageFinance.value?.years[0]?.months.map(m=>({year:1,month:m.month})).concat([{year:1} as any])??[]);
const storageColumnLabel=(c:StorageColumn)=>c.month??(c.year===1?'首年合计':`第${c.year}年`);
function storageCell(row:StorageRow,col:StorageColumn):string{
 const year=storageFinance.value?.years.find(y=>y.year===col.year);if(!year)return '待补';
 const m=col.month?year.months.find(m=>m.month===col.month):null;
 if(row.band!==undefined){const get=(m:typeof year.months[number])=>m[row.direction!]?.[row.band!];
  if(m){const v=get(m)?.[row.bandField!];return v==null?'待补':rounded(v,row.unit==='元/kWh'?4:2);}
  const rows=year.months.map(get);if(rows.some(v=>!v))return '待补';
  if(row.bandField==='unitPriceCnyPerKwh'){const amounts=rows.map(v=>v!.amountCny);if(amounts.some(v=>v===null))return '待补';const q=economicSum(rows.map(v=>v!.quantityKwh));return rounded(q.n?economicSum(amounts as string[]).div(q).text():'0',4);}
  const values=rows.map(v=>v![row.bandField!]);return values.some(v=>v===null)?'待补':money(economicSum(values as string[]).text());
 }
 if(row.tier!==undefined){const tiers=m?.residential?.tiers??[];const tier=tiers[row.tier],key=row.tierField as keyof NonNullable<typeof tier>;
  if(col.month){if(row.tierField==='monthlyUpperKwh'&&tier?.monthlyUpperKwh===null)return '无上限';const v=tier?.[key];return typeof v==='string'?rounded(v,row.unit==='元/kWh'?4:2):'待补';}
  if(row.tierField==='monthlyUpperKwh')return '—';
  const values=year.months.map(m=>m.residential?.tiers[row.tier!]?.[key]??null);
  if(values.some(v=>typeof v!=='string'))return '待补';
  if(row.unit==='元/kWh')return values.every(v=>v===values[0])?rounded(values[0] as string,4):'分月不同';
  return money(economicSum(values as string[]).text());
 }
 if(row.metric){const item=(m??year) as unknown as Record<string,unknown>;let v=item[row.metric];
  if(!col.month&&v===undefined){const values=year.months.map(m=>(m as unknown as Record<string,unknown>)[row.metric!]);v=values.every(v=>typeof v==='string')?economicSum(values as string[]).text():null;}
  return typeof v==='string'?money(v):'待补';
 }
 const lines=[...(result.value?.income??[]),...(result.value?.expense??[])],line=lines.find(l=>l.year===col.year&&l.code===row.key&&(row.classification?l.classification===row.classification:l.classification!=='POTENTIAL'));
 if(!line)return '—';if(col.month){const monthly=line.monthly?.find(m=>m.month===col.month);return monthly?money(monthly.amountCny):'未分配';}return money(line.amountCny);
}

const annualFinance=computed(()=>result.value&&'annualFinance' in result.value?result.value.annualFinance:[]);
type Annual=typeof annualFinance.value[number];
type Month=NonNullable<Annual['firstYearMonths']>[number];
type FinanceDatum=Annual|Month;
const firstYearColumns=computed(()=>{const first=annualFinance.value[0];return first?.firstYearMonths?.length?[...first.firstYearMonths,first]:[];});
const columnName=(y:FinanceDatum)=>'month' in y?y.month:'全年合计';
type FinanceRow={key:string;label:string;unit:string;get:(y:FinanceDatum)=>string|null};
const common=(key:keyof Annual|'mechanismRevenueCny'|'mechanismAdjustmentCny',label:string,unit:string):FinanceRow=>({key,label,unit,get:y=>(y as unknown as Record<string,string|null>)[key] as string|null??null});
const financeGroups=computed(()=>{
 const direct:FinanceRow[]=[];
 const resident=annualFinance.value[0]?.classificationMode==='RESIDENTIAL';
 if(resident){
  direct.push(common('generationKwh','光伏发电量','kWh'),common('selfConsumedKwh','消纳电量','kWh'));
  for(const [field,label,unit]of [['originalLoadKwh','原用电量','kWh'],['remainingLoadKwh','消纳后剩余电量','kWh'],['originalBillCny','原阶梯电费','元'],['remainingBillCny','消纳后阶梯电费','元']] as const)direct.push({key:'residential'+field,label,unit,get:y=>y.residential?.[field]??null});
  const tiers=Math.max(0,...annualFinance.value.flatMap(y=>[y.residential?.tiers.length??0,...(y.firstYearMonths??[]).map(m=>m.residential?.tiers.length??0)]));
  for(let t=0;t<tiers;t++){
   for(const [field,label,unit]of [['annualLowerKwh','年度下限','kWh'],['annualUpperKwh','年度上限','kWh'],['monthlyLowerKwh','月度下限','kWh'],['monthlyUpperKwh','月度上限','kWh'],['unitPriceCnyPerKwh','正常阶梯单价','元/kWh'],['originalKwh','原阶梯用电量','kWh'],['remainingKwh','剩余阶梯用电量','kWh'],['originalBillCny','原阶梯电费','元'],['remainingBillCny','剩余阶梯电费','元']] as const)direct.push({key:'residential'+t+field,label:'第'+(t+1)+'阶梯 · '+label,unit,get:y=>{
    const d=y.residential,row=d?.tiers[t];if(!row)return null;
    if((field==='monthlyLowerKwh'||field==='monthlyUpperKwh')&& !('month' in y))return '—';
    if((field==='annualLowerKwh'||field==='annualUpperKwh')&&d?.quotaRule==='SOURCE_MONTHLY_NO_CARRY')return '—';
    return row[field]??(((field==='annualUpperKwh'&&row.annualLowerKwh!==null)||(field==='monthlyUpperKwh'&&row.monthlyLowerKwh!==null))&&row[field]===null&&t===d!.tiers.length-1?'不封顶':null);
   }});
  }
 }

 const names=annualFinance.value[0]?.classificationMode==='SPOT'?['最高价档（尖）','高价档（峰）','中间价档（平）','低价档（谷）','最低价档（深谷）']:['尖','峰','平','谷','深谷'];
 if(!resident)for(let b=0;b<5;b++)for(const [field,label,unit] of [['generationKwh','发电量（参考，不另计收入）','kWh'],['selfConsumedKwh','消纳电量','kWh'],['unitPriceCnyPerKwh','项目购电均价','元/kWh'],['amountCny','项目消纳收益','元']] as const)
  direct.push({key:'band'+b+field,label:names[b]+' · '+label,unit,get:y=>y.projectBands?.[b]?.[field]??null});
 direct.push(common('projectConsumedBenefitCny',resident?'居民阶梯消纳节省':'五档项目消纳收益合计','元'),common('exportKwh','上网电量','kWh'),
 common('eligibleKwh','机制结算电量','kWh'),common('mechanismPriceCnyPerKwh','机制电价（电量加权）','元/kWh'),
 ...(pvSplit.value?[common('mechanismRevenueCny','上网机制结算收入','元')]:[common('policyReferenceCnyPerKwh','政策结算参考价（电量加权）','元/kWh'),common('mechanismAdjustmentCny','机制差价结算金额','元')]),common('nonMechanismKwh',pvSplit.value?'上网交易电量':'非机制电量（不另计市场收入）','kWh'),common('marketPriceCnyPerKwh',pvSplit.value?'新能源上网交易均价':'市场交易结算均价（全部上网）','元/kWh'),common('marketExportCny',pvSplit.value?'上网交易收入':'市场交易金额（全部上网）','元'),
 common('exportTotalCny',pvSplit.value?'上网收益合计（机制＋交易）':'上网收益合计（市场＋机制差价）','元'),common('projectBenefitCny','项目发电收益合计（消纳＋上网）','元'),
 common('investorContractCny','投资方合同收入（单独列出）','元'),common('directIncomeCny','投资方直接现金收入合计（合同＋上网）','元'));
 const potential:FinanceRow[]=[
 {key:'factor',label:'碳排放因子',unit:'kgCO₂/kWh',get:y=>uniform(y.carbon.months.map(m=>m.factor))},
 {key:'carbonPrice',label:'碳参考单价',unit:'元/吨CO₂',get:y=>uniform(y.carbon.months.map(m=>m.price))},
 ...(['selfConsumedTonnes','exportTonnes','selfConsumedIncomeCny','exportIncomeCny'] as const).map((key,i)=>({key,label:['消纳减少碳排放','上网减少碳排放','消纳潜在碳收入','上网潜在碳收入'][i]!,unit:i<2?'吨CO₂':'元',get:(y:FinanceDatum)=>y.carbon[key]}))];
 const expenses:FinanceRow[]=[...new Set(result.value?.expense.map(l=>l.code)??[])].map(code=>({key:code,label:labels[code]??code,unit:'元',get:y=>{const e=y.expenses?.find(l=>l.code===code);return e?.status==='UNALLOCATED'?'未分配':e?.amountCny??null;}}));
 return [{name:'直接收入',rows:direct},{name:'潜在收入',rows:potential},{name:'支出',rows:expenses}];
});
function uniform(v:(string|null)[]):string|null{if(!v.length||v.some(x=>x===null))return null;return v.every(x=>x===v[0])?v[0]!: '分月';}
function cell(row:FinanceRow,y:FinanceDatum){const value=row.get(y);if(value===null)return '待补';if(value.startsWith('分月')||value==='未分配'||value==='不封顶'||value==='—')return value;return rounded(value,row.unit==='元'||row.unit==='kWh'||row.unit==='%'?2:row.unit==='元/kWh'?4:6);}
</script>
<template>
 <section class="economic-panel" data-model-economics>
  <button type="button" data-economic-open :aria-expanded="opened" @click="open">运营、运维及贷款、税收参数</button>
  <div v-if="opened">
   <div class="actions"><button v-if="!managedRefresh" type="button" data-economic-refresh :disabled="refreshing" @click="refresh">更新默认参数</button><span>{{projectType==='RESIDENTIAL'?'户用':projectType==='UTILITY_SCALE'?'集中式':'工商业'}}</span><HelpTip label="参数说明"><p>直接收入、节省的费用和潜在收入分开列出，不能相加。修改只影响本次测算。</p><p>投资可以按综合单价填写，也可以分为主材、工程、设计及服务三部分填写。分开填写时，工程费不含主材、设计和服务费，各部分按自己的税率计算。</p><p v-if="managedRefresh">点上方“更新默认参数”会同时更新这里，您填写的数值不变。</p></HelpTip></div>
   <p role="status">{{status}}</p>
   <details v-for="section in sections" :key="section.title" :open="section.groups.includes('income')"><summary>{{section.title}}</summary><p v-if="section.groups.includes('financing')">贷款参数用于财务测算。</p><div class="fields">
    <template v-for="field in visibleFields.filter(f=>section.groups.includes(f.group.split('.')[0]!))" :key="path(field)">
    <label v-if="modernGeneration&&consumptionMode!==undefined&&field.group==='income'&&field.key==='settlementMode'">消纳方式<span class="unit"><select aria-label="消纳方式" :value="consumptionMode" @change="chooseConsumption"><option value="ONSITE">就地消纳</option><option value="FULL_EXPORT">全额上网</option></select></span></label>
    <label>{{fieldLabel(field)}}<span class="unit">
     <select v-if="field.kind==='bool'||field.kind==='enum'" :aria-label="fieldLabel(field)" :value="value(field)" @change="edit(field,$event)"><option value="">未设置</option><template v-if="field.kind==='bool'"><option value="true">是</option><option value="false">否</option></template><option v-else v-for="o in field.options" :key="o" :value="o">{{enumLabels[o]??o}}</option></select>
     <input v-else :aria-label="field.label" :aria-invalid="!!invalid[path(field)]" :value="value(field)" inputmode="decimal" @input="edit(field,$event)"><span>{{economicUnit(field,model)}}</span>
    </span><small v-if="invalid[path(field)]" role="alert">{{invalid[path(field)]}}</small></label></template>
   </div>
   <section v-if="modernGeneration&&section.groups.includes('income')" class="reference-summary" aria-label="省级机制及碳参考">
    <p v-if="referenceBusy||referenceError" role="status">{{referenceBusy?'正在读取…':referenceError}}</p>
    <div data-policy-reference><h4>机制电价、结算比例及年限</h4><p v-if="!policyRows.length">所选类型和月份暂无机制电价。</p>
     <template v-if="pvSplit">
      <div class="fields"><label v-for="[key,label,unit] in [['mechanismPrice','机制电价','元/kWh'],['ratio','机制上网比例','%'],['executionYears','机制执行年限','年']] as const" :key="key">{{label}}<span class="unit"><input :aria-label="label" :aria-invalid="!!invalid['policy.'+key]" :value="policyText(key)" inputmode="decimal" @input="editPolicy(key,$event)"><span>{{unit}}</span></span><small v-if="invalid['policy.'+key]" role="alert">{{invalid['policy.'+key]}}</small></label>
       <label>新能源上网交易均价<span class="unit"><input aria-label="新能源上网交易均价" :aria-invalid="!!invalid.exportPrice" :value="pvExportText()" inputmode="decimal" @input="editPvExport"><span>元/kWh</span></span><small v-if="invalid.exportPrice" role="alert">{{invalid.exportPrice}}</small></label>
       <label>项目上网收益起算月份<input v-model="executionStart" aria-label="项目上网收益起算月份" type="month" @input="executionStartManual=true"></label>
      </div>
      <p v-if="windPriceReference" data-wind-price-reference role="status">参考同地区光伏机制价</p>
      <p v-if="policySelection.status==='AMBIGUOUS'" role="status">机制电价资料需要核对，请手动填写。</p><p v-else-if="policySelection.status!=='AVAILABLE'" role="status">当地暂无机制电价，可手动填写。</p>
      <p v-if="!pvExportReference.record&&!exportPriceTouched" role="status">{{pvExportReference.status==='AMBIGUOUS'?'上网交易均价需要核对，请手动填写。':'当地暂无上网交易均价，可手动填写。'}}</p>
     </template>
     <label v-else-if="policyRows.length">选用机制项目批次<select v-model="batch" aria-label="选用机制项目批次"><option value="">未选择</option><option v-for="b in [...new Set(policyRows.map(r=>r.data.projectBatch).filter((b):b is string=>typeof b==='string'))]" :key="b" :value="b">{{b}}</option></select></label>

    </div>
    <div v-if="factorReference?.status==='AMBIGUOUS'||ceaReference?.status==='AMBIGUOUS'" data-carbon-reference role="status">碳排放参数需要核对，暂不计算碳收入。</div><div v-else data-carbon-reference></div>
   </section></details>
   <div v-if="materialPreview" data-material-preview><h4>主材报价<HelpTip label="报价说明">采用选择产品时的报价。更换产品后需要重新测算。税务备注仅供核对。</HelpTip></h4><p v-if="!materialPreview.lines.length">产品暂无报价。</p><ul><li v-for="(line,i) in materialPreview.lines" :key="i">{{line.name}} · 数量 {{line.count??'待补'}} · 报价金额 {{money(line.amountCny)}} 元<span v-if="line.reason"> · {{line.reason}}</span><span v-if="line.quote.taxNote"> · {{line.quote.taxNote}}</span></li></ul></div>
   <details v-if="model!=='DIESEL'&&!residentialMode"><summary>本次价格输入</summary><p>{{model==='CHARGING'?'第 2 年起沿用首年的电量和价格。':modernGeneration?'优先使用这里填写的购电价格。没有填写时，后续年份按首年平均电价估算。':'填写后以这里的单价为准。没有价格的年份显示“待补”。'}}</p><div class="fields">
    <label>购电单价（元/kWh）<input v-model="purchase" aria-label="购电单价" inputmode="decimal"></label><label v-if="generation&&!pvSplit">市场上网单价（元/kWh）<input v-model="exportPrice" aria-label="市场上网单价" inputmode="decimal"></label>
    <label>填写的价格是否含税<select v-model="priceTax"><option value="">未设置</option><option value="true">含税</option><option value="false">不含税</option></select></label><label v-if="model!=='CHARGING'">后续年份也用这个单价<input v-model="repeatPrice" type="checkbox"></label>
   </div></details>
   <details v-if="generation&&!pvSplit"><summary>上网交易参考价</summary><button type="button" @click="readMarket">读取本省参考价</button><label>参考价<select v-model="exportReferenceId" @change="chooseExport"><option value="">使用现有电价</option><option v-for="r in referenceChoices" :key="r.release.releaseId" :value="r.release.releaseId">{{r.data.referenceMonth}} · {{r.data.displayName}} · {{r.data.price??'待补'}} 元/kWh</option></select></label><p>手动填写的上网单价优先。</p></details>
<details v-if="generation&&!pvSplit"><summary>机制电价</summary><label>机制电价开始月份<input v-model="executionStart" type="month"></label><p>市场上网收入和机制差价分开列出。</p><label>机制项目批次<input v-model="batch" aria-label="机制项目批次"></label><button type="button" :disabled="refreshing" @click="readMechanism">读取本省机制电价</button><ul v-if="mechanism"><li v-for="m in mechanism.records" :key="m.release.releaseId">{{m.data.displayName}} · 批次 {{m.data.projectBatch}} · {{m.data.effectiveFromMonth}} 至 {{m.data.effectiveToMonthExclusive??'长期'}} · {{m.data.applicableCondition}} · 执行 {{m.data.executionYears??'待补'}} 年；{{m.data.executionStartRule??'开始时间待补'}}</li></ul></details>
   <p v-if="modernGeneration">碳收入仅供参考，不计入实际收益。<HelpTip label="碳收入说明">排放因子按所在月份选取，碳价采用上个月或更早的最近一期参考价。手动填写的数值优先。</HelpTip></p>
   <p v-if="error" role="alert">{{error}}</p><p v-if="stale||old" role="status">参数已修改，下面还是之前的结果，{{modernGeneration||model==='CHARGING'||model==='DIESEL'?'稍后自动更新。':'请重新计算。'}}</p>
   <button type="button" data-economic-run :disabled="busy||refreshing||defaultsRefreshing||stale||!snapshot" @click="calculate">{{busy?'正在计算收支…':'重新计算收支'}}</button>
   <div v-if="result" data-economic-result :data-economic-timing="timing?JSON.stringify(timing):undefined" :data-economic-first-timing="firstTiming?JSON.stringify(firstTiming):undefined"><p>{{result.status==='COMPLETE'?'收支已计算完整':'部分收支资料待补，发电和用电结果不受影响'}} · 初始投资 {{money(result.investment.amountCny)}} 元 · 投资进项税 {{money(result.constructionInputVatCny)}} 元</p>
    <div v-if="'parts' in result.investment" class="table-scroll"><table><caption>三部分投资（元，总投资为含税金额）</caption><thead><tr><th>部分</th><th>报价金额</th><th>报价含税</th><th>不含税金额</th><th>进项税额</th><th>含税金额</th></tr></thead><tbody><tr v-for="part in result.investment.parts" :key="part.code"><th>{{partLabels[part.code]}}</th><td>{{money(part.amountCny)}}</td><td>{{part.pricesTaxInclusive===null?'待补':part.pricesTaxInclusive?'是':'否'}}</td><td>{{money(part.netAmountCny)}}</td><td>{{money(part.inputVatCny)}}</td><td>{{money(part.grossAmountCny)}}</td></tr></tbody></table></div>
    <section v-if="dieselFinance" data-diesel-finance>
     <HelpTip label="收支算法"><p>售电收入 = 实际供电量 × 合同售电单价。燃油支出 = 耗油量 × 燃油单价。</p><p>第 2 年起沿用首年的电量、耗油量和价格。避免停电的损失只作参考，不计入实际收益。</p><p>没有具体月份的支出显示“未分配”，仍计入全年。初始投资单独列出。</p></HelpTip>
     <p v-if="dieselFinance.operatingYears===null" role="status">没有填写运营年限，目前只显示首年。</p>
     <section v-for="[kind,columns] in ([['monthly',dieselMonthColumns],['annual',dieselYearColumns]] as const)" :key="kind">
      <div class="actions" role="group" :aria-label="kind==='monthly'?'柴油首月表排列':'柴油年度表排列'">
       <button type="button" :aria-pressed="kind==='monthly'?monthlyHorizontal:horizontal" @click="kind==='monthly'?monthlyHorizontal=true:horizontal=true">{{kind==='monthly'?'月份横排':'年份横排'}}</button>
       <button type="button" :data-diesel-monthly-vertical="kind==='monthly'?true:undefined" :aria-pressed="kind==='monthly'?!monthlyHorizontal:!horizontal" @click="kind==='monthly'?monthlyHorizontal=false:horizontal=false">{{kind==='monthly'?'月份竖排':'年份竖排'}}</button>
      </div>
      <div class="table-scroll" tabindex="0" :aria-label="kind==='monthly'?'柴油首年月度数据，可横向滚动':'柴油运营期数据，可横向滚动'"><table :data-diesel-monthly="kind==='monthly'?true:undefined" :data-diesel-annual="kind==='annual'?true:undefined">
       <caption>{{kind==='monthly'?'首年月度收入、支出及全年合计':'运营期各年收入及支出'}}</caption>
       <template v-if="kind==='monthly'?monthlyHorizontal:horizontal">
        <thead><tr><th scope="col">分类 / 项目</th><th scope="col">单位</th><th v-for="(col,index) in columns" :key="index" scope="col">{{col.month??(kind==='monthly'?'首年合计':'第'+col.year+'年')}}</th></tr></thead>
        <tbody v-for="group in dieselGroups" :key="group.name"><tr class="finance-group"><th :colspan="columns.length+2" scope="rowgroup">{{group.name}}</th></tr><tr v-for="row in group.rows" :key="row.key" :data-code="row.key"><th scope="row">{{row.label}}</th><td>{{row.unit}}</td><td v-for="(col,index) in columns" :key="index">{{dieselCell(row,col)}}</td></tr><tr v-if="!group.rows.length"><td :colspan="columns.length+2">无已确认条目</td></tr></tbody>
       </template>
       <template v-else><thead><tr><th rowspan="2" scope="col">月份 / 年份</th><th v-for="group in dieselGroups" :key="group.name" :colspan="Math.max(1,group.rows.length)" scope="colgroup">{{group.name}}</th></tr><tr><template v-for="group in dieselGroups" :key="group.name"><th v-for="row in group.rows" :key="row.key" scope="col">{{row.label}}（{{row.unit}}）</th><th v-if="!group.rows.length" scope="col">无已确认条目</th></template></tr></thead><tbody><tr v-for="(col,index) in columns" :key="index"><th scope="row">{{col.month??(kind==='monthly'?'首年合计':'第'+col.year+'年')}}</th><template v-for="group in dieselGroups" :key="group.name"><td v-for="row in group.rows" :key="row.key">{{dieselCell(row,col)}}</td><td v-if="!group.rows.length">—</td></template></tr></tbody></template>
      </table></div>
     </section>
    </section>
    <section v-if="chargingFinance" data-charging-finance>
     <HelpTip label="收支算法"><p>收入按实际充电量计算电费和服务费，支出按从电网购买的电量计算，已包含损耗和辅助用电。</p><p>后续年份沿用首年的电量和价格。</p><p>没有具体月份的支出显示“未分配”，仍计入全年。初始投资单独列出。</p></HelpTip>
     <p v-if="chargingFinance.operatingYears===null" role="status">没有填写运营年限，目前只显示首年。</p>
     <section v-for="[kind,columns] in ([['monthly',chargingMonthColumns],['annual',chargingYearColumns]] as const)" :key="kind">
      <div class="actions" role="group" :aria-label="kind==='monthly'?'充电桩首月表排列':'充电桩年度表排列'">
       <button type="button" :aria-pressed="kind==='monthly'?monthlyHorizontal:horizontal" @click="kind==='monthly'?monthlyHorizontal=true:horizontal=true">{{kind==='monthly'?'月份横排':'年份横排'}}</button>
       <button type="button" :data-charging-monthly-vertical="kind==='monthly'?true:undefined" :aria-pressed="kind==='monthly'?!monthlyHorizontal:!horizontal" @click="kind==='monthly'?monthlyHorizontal=false:horizontal=false">{{kind==='monthly'?'月份竖排':'年份竖排'}}</button>
      </div>
      <div class="table-scroll" tabindex="0" :aria-label="kind==='monthly'?'充电桩首年月度数据，可横向滚动':'充电桩运营期数据，可横向滚动'"><table :data-charging-monthly="kind==='monthly'?true:undefined" :data-charging-annual="kind==='annual'?true:undefined">
       <caption>{{kind==='monthly'?'首年月度收入、支出及全年合计':'运营期各年收入及支出'}}</caption>
       <template v-if="kind==='monthly'?monthlyHorizontal:horizontal">
        <thead><tr><th scope="col">分类 / 项目</th><th scope="col">单位</th><th v-for="(col,index) in columns" :key="index" scope="col">{{col.month??(kind==='monthly'?'首年合计':'第'+col.year+'年')}}</th></tr></thead>
        <tbody v-for="group in chargingGroups" :key="group.name"><tr class="finance-group"><th :colspan="columns.length+2" scope="rowgroup">{{group.name}}</th></tr><tr v-for="row in group.rows" :key="row.key"><th scope="row">{{row.label}}</th><td>{{row.unit}}</td><td v-for="(col,index) in columns" :key="index">{{chargingCell(row,col)}}</td></tr><tr v-if="!group.rows.length"><td :colspan="columns.length+2">无已确认条目</td></tr></tbody>
       </template>
       <template v-else><thead><tr><th rowspan="2" scope="col">月份 / 年份</th><th v-for="group in chargingGroups" :key="group.name" :colspan="Math.max(1,group.rows.length)" scope="colgroup">{{group.name}}</th></tr><tr><template v-for="group in chargingGroups" :key="group.name"><th v-for="row in group.rows" :key="row.key" scope="col">{{row.label}}（{{row.unit}}）</th><th v-if="!group.rows.length" scope="col">无已确认条目</th></template></tr></thead><tbody><tr v-for="(col,index) in columns" :key="index"><th scope="row">{{col.month??(kind==='monthly'?'首年合计':'第'+col.year+'年')}}</th><template v-for="group in chargingGroups" :key="group.name"><td v-for="row in group.rows" :key="row.key">{{chargingCell(row,col)}}</td><td v-if="!group.rows.length">—</td></template></tr></tbody></template>
      </table></div>
     </section>
    </section>
    <section v-if="storageFinance" data-storage-finance>
     <div v-if="storageFinance.years.some(y=>y.cooperation)" class="table-scroll"><table><caption>储能合作收益分配</caption><thead><tr><th>运营年</th><th>净套利收益（元）</th><th>投资方能源收益（元）</th><th>业主净收益（元）</th><th>业主剩余电费（元）</th></tr></thead><tbody><tr v-for="year in storageFinance.years" :key="year.year"><th>{{year.year}}</th><td>{{money(year.cooperation?.netBenefitCny??null)}}</td><td>{{money(year.cooperation?.investorEnergyCny??null)}}</td><td>{{money(year.cooperation?.ownerNetBenefitCny??null)}}</td><td>{{money(year.cooperation?.ownerRemainingBillCny??null)}}</td></tr></tbody></table></div>
     <HelpTip label="收支算法"><p>按每小时充放电量和电价计算。集中式项目的售电收入和购电支出分开列出；户用按安装前后的阶梯电费差额计算节省。后续年份沿用本次电价。</p><p>容量、租赁和辅助服务收入按填写的参数估算，没有具体月份的显示“未分配”。还不能确定可以取得的辅助服务收入，只列为潜在收入，不计入实际收益。</p></HelpTip>
     <section v-for="[kind,columns] in ([['monthly',storageMonthColumns],['annual',storageYearColumns]] as const)" :key="kind" :aria-label="kind==='monthly'?'储能首年月度经济表':'储能运营期经济表'">
      <div class="actions" role="group" :aria-label="kind==='monthly'?'储能首月表排列':'储能年度表排列'"><button type="button" :aria-pressed="kind==='monthly'?monthlyHorizontal:horizontal" @click="kind==='monthly'?monthlyHorizontal=true:horizontal=true">{{kind==='monthly'?'月份横排':'年份横排'}}</button><button type="button" :aria-pressed="kind==='monthly'?!monthlyHorizontal:!horizontal" @click="kind==='monthly'?monthlyHorizontal=false:horizontal=false">{{kind==='monthly'?'月份竖排':'年份竖排'}}</button></div>
      <div class="table-scroll" tabindex="0"><table :data-storage-monthly="kind==='monthly'?true:undefined" :data-storage-annual="kind==='annual'?true:undefined"><caption>{{kind==='monthly'?'首年月度收入、支出及全年合计':'运营期各年收入及支出'}}</caption>
       <template v-if="kind==='monthly'?monthlyHorizontal:horizontal"><thead><tr><th scope="col">分类 / 项目</th><th scope="col">单位</th><th v-for="(col,index) in columns" :key="index" scope="col">{{storageColumnLabel(col)}}</th></tr></thead>
        <tbody v-for="group in storageGroups" :key="group.name"><tr class="finance-group"><th :colspan="columns.length+2" scope="rowgroup">{{group.name}}</th></tr><tr v-for="row in group.rows" :key="row.key"><th scope="row">{{row.label}}</th><td>{{row.unit}}</td><td v-for="(col,index) in columns" :key="index">{{storageCell(row,col)}}</td></tr></tbody>
       </template>
       <template v-else><thead><tr><th rowspan="2">月份 / 年份</th><th v-for="group in storageGroups" :key="group.name" :colspan="Math.max(1,group.rows.length)">{{group.name}}</th></tr><tr><template v-for="group in storageGroups" :key="group.name"><th v-for="row in group.rows" :key="row.key">{{row.label}}（{{row.unit}}）</th><th v-if="!group.rows.length">无条目</th></template></tr></thead><tbody><tr v-for="(col,index) in columns" :key="index"><th scope="row">{{storageColumnLabel(col)}}</th><template v-for="group in storageGroups" :key="group.name"><td v-for="row in group.rows" :key="row.key">{{storageCell(row,col)}}</td><td v-if="!group.rows.length">—</td></template></tr></tbody></template>
      </table></div>
     </section>
    </section>
    <div v-if="annualFinance.length">
     <section v-if="firstYearColumns.length" aria-label="首年逐月经济输出">
      <div class="actions" role="group" aria-label="首年月表排列"><button type="button" data-monthly-horizontal :aria-pressed="monthlyHorizontal" @click="monthlyHorizontal=true">月份横排</button><button type="button" data-monthly-vertical :aria-pressed="!monthlyHorizontal" @click="monthlyHorizontal=false">月份竖排</button></div>
      <HelpTip label="首年算法"><p>首年从测算开始月份起，连续 12 个月。{{residentialMode?'节省的电费 = 原来的阶梯电费 − 安装后的阶梯电费，每月额度为全年额度的十二分之一。':'消纳收益 = 自用电量 × 分时电价。'}}</p><p>投资方合同收入单独列出，不能与项目收益相加。没有具体月份的支出显示“未分配”，仍计入全年。</p></HelpTip>
      <div class="table-scroll" tabindex="0" aria-label="首年月度财务数据，可横向滚动"><table data-first-year-finance>
       <caption>首年月度收入、支出及全年合计</caption>
       <template v-if="monthlyHorizontal"><thead><tr><th scope="col">分类 / 项目</th><th scope="col">单位</th><th v-for="y in firstYearColumns" :key="columnName(y)" scope="col">{{columnName(y)}}</th></tr></thead>
        <tbody v-for="group in financeGroups" :key="group.name"><tr class="finance-group"><th :colspan="firstYearColumns.length+2" scope="rowgroup">{{group.name}}</th></tr>
         <tr v-for="row in group.rows" :key="row.key"><th scope="row">{{row.label}}</th><td>{{row.unit}}</td><td v-for="y in firstYearColumns" :key="columnName(y)">{{cell(row,y)}}</td></tr>
        </tbody></template>
       <template v-else><thead><tr><th rowspan="2" scope="col">月份 / 合计</th><th v-for="group in financeGroups" :key="group.name" :colspan="group.rows.length" scope="colgroup">{{group.name}}</th></tr><tr><template v-for="group in financeGroups" :key="group.name"><th v-for="row in group.rows" :key="row.key" scope="col">{{row.label}}（{{row.unit}}）</th></template></tr></thead>
        <tbody><tr v-for="y in firstYearColumns" :key="columnName(y)"><th scope="row">{{columnName(y)}}</th><template v-for="group in financeGroups" :key="group.name"><td v-for="row in group.rows" :key="row.key">{{cell(row,y)}}</td></template></tr></tbody>
       </template>
      </table></div>
     </section>
     <div class="actions" role="group" aria-label="年度财务表排列"><button type="button" data-finance-horizontal :aria-pressed="horizontal" @click="horizontal=true">年份横排</button><button type="button" data-finance-vertical :aria-pressed="!horizontal" @click="horizontal=false">年份竖排</button></div>
     <HelpTip label="各年算法"><template v-if="residentialMode">各年都按所选的居民阶梯电价和当年自用电量，计算安装前后的电费差额。投资方合同收入单独列出，不能与节省的电费相加。</template><template v-else>首年按自用电量和分时电价计算。第 2 年起，没有填写电价的年份沿用首年平均电价；上网电价和机制电价到期后不会自动延长。项目节省的电费与投资方合同收入不能相加。</template></HelpTip>
     <div class="table-scroll" tabindex="0" aria-label="年度财务数据，可横向滚动"><table data-annual-finance>
      <caption>各年收入及支出</caption>
      <template v-if="horizontal"><thead><tr><th scope="col">分类 / 项目</th><th scope="col">单位</th><th v-for="y in annualFinance" :key="y.year" scope="col">第{{y.year}}年</th></tr></thead>
       <tbody v-for="group in financeGroups" :key="group.name"><tr class="finance-group"><th :colspan="annualFinance.length+2" scope="rowgroup">{{group.name}}</th></tr>
        <tr v-for="row in group.rows" :key="row.key"><th scope="row">{{row.label}}</th><td>{{row.unit}}</td><td v-for="y in annualFinance" :key="y.year">{{cell(row,y)}}</td></tr>
       </tbody></template>
      <template v-else><thead><tr><th rowspan="2" scope="col">年份</th><th v-for="group in financeGroups" :key="group.name" :colspan="group.rows.length" scope="colgroup">{{group.name}}</th></tr>
       <tr><template v-for="group in financeGroups" :key="group.name"><th v-for="row in group.rows" :key="row.key" scope="col">{{row.label}}（{{row.unit}}）</th></template></tr></thead>
       <tbody><tr v-for="y in annualFinance" :key="y.year"><th scope="row">第{{y.year}}年</th><template v-for="group in financeGroups" :key="group.name"><td v-for="row in group.rows" :key="row.key">{{cell(row,y)}}</td></template></tr></tbody>
      </template>
     </table></div>
     <p v-if="annualFinance.some(y=>y.avoidedCostCny!==null)">节省的费用不是实际现金收入，单独列出。</p>
    </div>
    <div v-else-if="!storageFinance&&!chargingFinance&&!dieselFinance" class="table-scroll"><table><caption>各年收支明细（元）</caption><thead><tr><th>年份</th><th>项目</th><th>分类</th><th>金额</th><th>说明</th></tr></thead><tbody><tr v-for="line in [...result.income,...result.expense]" :key="line.year+line.code" :data-code="line.code"><td>{{line.year}}</td><th>{{labels[line.code]??line.code}}</th><td>{{classes[line.classification]}}</td><td>{{money(line.amountCny)}}</td><td>{{line.status==='NOT_APPLICABLE'?'不适用':line.reason}}</td></tr></tbody></table></div>

   </div>
  </div>
 </section>
</template>
<style scoped>
[data-diesel-monthly] th,[data-diesel-monthly] td,[data-diesel-annual] th,[data-diesel-annual] td{white-space:nowrap}[data-diesel-monthly] td,[data-diesel-annual] td{text-align:right;font-variant-numeric:tabular-nums}
[data-charging-monthly] th,[data-charging-monthly] td,[data-charging-annual] th,[data-charging-annual] td{white-space:nowrap}[data-charging-monthly] td,[data-charging-annual] td{text-align:right;font-variant-numeric:tabular-nums}
.economic-panel{border-top:1px solid var(--yhc-line,#dce6ee);padding-top:1rem;margin-top:1rem}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:1rem}.actions,.unit{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap}label{display:grid;gap:.5rem}.unit input,.unit select{flex:1;min-width:0}.unit>span{white-space:nowrap}input,select,button{font:inherit;color:inherit;padding:.65rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.6rem;background:var(--yhc-surface,#fff);min-width:0;box-sizing:border-box}button{min-height:44px;cursor:pointer}button:disabled{opacity:.6;cursor:default}p{line-height:1.6}details{margin-block:1rem}summary{cursor:pointer;padding:.5rem 0}table{border-collapse:collapse;width:100%}th,td{padding:.6rem;border:1px solid var(--yhc-line,#dce6ee);text-align:left}.table-scroll,pre{overflow:auto}.finance-group th{background:var(--yhc-surface-soft,#edf5fa)}[data-annual-finance] th,[data-annual-finance] td,[data-first-year-finance] th,[data-first-year-finance] td{white-space:nowrap}[data-annual-finance] td,[data-first-year-finance] td{text-align:right;font-variant-numeric:tabular-nums}pre{max-height:28rem;font-size:var(--desktop-font-small)}[role=alert]{color:var(--yhc-danger,#a72c37)}:is(input,select,button,summary,.table-scroll):focus-visible{outline:2px solid var(--approved-blue,#195d94);outline-offset:2px}
</style>
