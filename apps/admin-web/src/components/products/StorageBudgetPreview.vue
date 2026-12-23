<script setup lang="ts">
import {computed,onBeforeUnmount,reactive,ref,shallowRef,watch} from 'vue';
import {productApi,type ProductRecord,type SceneAdminRow,type SceneConfigurationRecord} from '../../api/products';
import {fetchPublishedGeoOptions,type PublishedGeoOptions} from '../../api/catalog';
import {listLoadConfigurations,previewLoadPolicy,rollingLoadWindow,type ConfigurationCatalog,type LoadPreviewRequest,type LoadPreviewResult} from '../../api/loadPolicy';
import {convertEnergy,readEnergyUnit,saveEnergyUnit,type EnergyUnit} from '../../api/energyUnit';
import {percentToRatio} from './previewUnits';
import {fetchStorageThresholdSettings,fetchSimulationPreviewDefaults,saveSimulationPreviewDefaults,type SimulationPreviewDefaults} from '../../api/systemSettings';
import {scenePreviewApi,futureScenePeriod,type SceneStorageEstimateInputs,type SceneStorageEstimateResult,type SceneEstimateSpotNode} from '../../api/scenePreview';

const props=defineProps<{country:'CN'|'VN';businessMonth:string}>();
const modelDefaults=shallowRef<SimulationPreviewDefaults|null>(null),defaultBusy=ref(false),defaultNotice=ref(''),defaultError=ref(false);
const defaultTouched=new Set<string>();let defaultEpoch=0;
const emit=defineEmits<{countryChange:[country:'CN'|'VN']}>();
const primaryClass=ref('工商业'),scenes=shallowRef<SceneAdminRow[]>([]),sceneId=ref(''),configuration=shallowRef<SceneConfigurationRecord|null>(null);
const products=shallowRef<ProductRecord[]>([]),productId=ref(''),sceneBusy=ref(false),sceneError=ref('');let scenesEpoch=0,productEpoch=0,sceneBinding='';
const product=computed(()=>products.value.find(row=>row.productId===productId.value)??null);
const facts=computed(()=>product.value?.draft.parameters.kind==='STORAGE'?product.value.draft.parameters:null);
const geo=shallowRef<PublishedGeoOptions|null>(null),province=ref(''),city=ref(''),county=ref(''),readError=ref('');let readEpoch=0;
const provinces=computed(()=>geo.value?.regions.filter(row=>row.level==='PROVINCE')??[]);
const cities=computed(()=>geo.value?.regions.filter(row=>row.level==='CITY'&&row.parentRegionObjectId===province.value)??[]);
const counties=computed(()=>geo.value?.regions.filter(row=>['COUNTY','DISTRICT'].includes(row.level)&&row.parentRegionObjectId===(city.value||province.value))??[]);
const loads=shallowRef<ConfigurationCatalog|null>(null),loadId=ref(''),energy=ref(''),unit=ref<EnergyUnit>(readEnergyUnit());
const publishedLoads=computed(()=>loads.value?.items.filter(row=>row.current.status==='PUBLISHED')??[]);
const window=computed(()=>rollingLoadWindow(new Date(Number(props.businessMonth.slice(0,4)),Number(props.businessMonth.slice(5))-1,1)));
const sourcePeriod=computed(()=>({start:window.value.historyWindowStart,endExclusive:window.value.historyWindowEndExclusive}));
const period=computed(()=>futureScenePeriod(props.businessMonth));
const generatedLoad=shallowRef<LoadPreviewResult|null>(null),loadBusy=ref(false),loadError=ref('');let loadEpoch=0;
function loadRequest():LoadPreviewRequest|null{
 const selected=publishedLoads.value.find(row=>row.policyId===loadId.value);if(!selected?.current.policySnapshot||!selected.current.defaultParameters)return null;
 const {policyId:_,policyVersion:__,...policy}=selected.current.policySnapshot;
 try{const amount=convertEnergy(energy.value,unit.value,'kWh');if(!amount)return null;
  return {draft:{policy,defaultParameters:JSON.parse(JSON.stringify(selected.current.defaultParameters))},year:Number(props.businessMonth.slice(0,4)),inputMode:'ANNUAL_ENERGY',energy:amount,billingMonth:null,historyWindowStart:sourcePeriod.value.start,historyWindowEndExclusive:sourcePeriod.value.endExclusive};}catch{return null;}
}
const loadSignature=computed(()=>JSON.stringify([props.country,loadRequest()]));
watch(unit,(value,prior)=>{saveEnergyUnit(value);try{energy.value=convertEnergy(energy.value,prior,value);}catch{loadError.value='请输入有效的电量。';}},{flush:'sync'});
watch(loadSignature,()=>{++loadEpoch;generatedLoad.value=null;loadBusy.value=false;loadError.value='';},{flush:'post'});
const transformer=ref(''),safety=ref(''),reserve=ref('50');
// Approved, editable estimate presets only; current product data stays readonly.
const physics=reactive({minSoc:'0',maxSoc:'100',initialSoc:'0',soh:'100',chargeEfficiency:'95',dischargeEfficiency:'95'});
const overrides=reactive({ratedEnergyKwh:'',ratedChargePowerKw:'',ratedDischargePowerKw:''});
type EquipmentKey=keyof typeof overrides;
const equipmentEdited=reactive({ratedEnergyKwh:false,ratedChargePowerKw:false,ratedDischargePowerKw:false});let equipmentBinding='';
function pcsPreset(key:EquipmentKey){return !equipmentEdited[key]&&key!=='ratedEnergyKwh'&&facts.value?.[key]==null&&typeof facts.value?.pcsRatedPowerKw==='string';}
function defaultEquipment(key:EquipmentKey):string{const value=facts.value?.[key]??(key!=='ratedEnergyKwh'?facts.value?.pcsRatedPowerKw:null);return typeof value==='string'?value:'';}
function equipmentValue(key:EquipmentKey){return equipmentEdited[key]?overrides[key]:defaultEquipment(key);}
function equipmentOverride(key:EquipmentKey){return equipmentEdited[key]?overrides[key]:pcsPreset(key)?defaultEquipment(key):null;}
function editEquipment(key:EquipmentKey,value:string){defaultTouched.add('equipmentOverrides.'+key);equipmentEdited[key]=true;overrides[key]=value;}
function applyEquipmentDefaults(){
 const values=modelDefaults.value?.defaults.equipmentOverrides as Record<EquipmentKey,{mode:string;value?:string|null}>|null|undefined;
 for(const key of Object.keys(overrides) as EquipmentKey[]){if(defaultTouched.has('equipmentOverrides.'+key))continue;const value=values?.[key];equipmentEdited[key]=value?.mode==='PREVIEW_OVERRIDE';overrides[key]=value?.value??'';}
}
function resetEquipment(){for(const key of Object.keys(overrides) as EquipmentKey[]){overrides[key]='';equipmentEdited[key]=false;defaultTouched.delete('equipmentOverrides.'+key);}equipmentBinding='';applyEquipmentDefaults();}
watch(()=>props.country,resetEquipment,{flush:'sync'});
watch(product,record=>{if(!record)return;const binding=JSON.stringify([record.productId,record.configurationVersion]);if(equipmentBinding&&equipmentBinding!==binding)resetEquipment();equipmentBinding=binding;},{flush:'sync'});
const physicsFields=[['minSoc','最低电量'],['maxSoc','最高电量'],['initialSoc','初始电量'],['soh','电池健康度'],['chargeEfficiency','充电效率'],['dischargeEfficiency','放电效率']] as const;
const overrideFields=[['ratedEnergyKwh','单台容量','kWh'],['ratedChargePowerKw','单台充电功率','kW'],['ratedDischargePowerKw','单台放电功率','kW']] as const;
const dimensions=reactive({userCategory:'工商业用电',userType:'常规代理购电',billingMode:'两部制',voltageLevel:'1-10千伏',priceComponent:'TOTAL_RETAIL_TOU',taxIncluded:true});
const classLabels=[['userCategory','用电分类'],['userType','用户类型'],['billingMode','计价方式'],['voltageLevel','电压等级']] as const;
type ClassKey=typeof classLabels[number][0];
const classRows=shallowRef<Array<Record<ClassKey,string>>>([]),classNotice=ref('');let classEpoch=0;
const classificationFields=computed(()=>classLabels.map(([key,label],index)=>({key,label,choices:[...new Set(classRows.value.filter(row=>classLabels.slice(0,index).every(([prior])=>!dimensions[prior]||row[prior]===dimensions[prior])).map(row=>row[key]))].map(value=>[value,value] as const)})));
function reconcileClasses(){for(const field of classificationFields.value)if(dimensions[field.key]&&!field.choices.some(([value])=>value===dimensions[field.key]))dimensions[field.key]='';}
function chooseClass(key:ClassKey,value:string){dimensions[key]=value;reconcileClasses();}
watch(()=>[props.country,props.businessMonth,province.value,city.value,county.value] as const,async()=>{
 const ticket=++classEpoch;classRows.value=[];classNotice.value='';if(!province.value||props.country!=='CN')return;
 classNotice.value='正在读取电价分类…';
 try{const rows=await scenePreviewApi(props.country).storageTariffClasses(props.businessMonth,{provinceObjectId:province.value,cityObjectId:city.value||null,countyObjectId:county.value||null});
  if(ticket!==classEpoch)return;classRows.value=rows;if(rows.length)reconcileClasses();classNotice.value=rows.length?'':'此地区暂无可选代理购电价分类。';
 }catch{if(ticket===classEpoch)classNotice.value='电价分类暂时无法读取，请检查连接后重试。';}
},{immediate:true});
const priceKind=ref<'TARIFF'|'SPOT'>('TARIFF'),nodes=shallowRef<SceneEstimateSpotNode[]>([]),nodeId=ref(''),priceError=ref('');let nodesEpoch=0;
const spread=ref(''),spreadPercent=ref(''),thresholdNotice=ref('');let thresholdEpoch=0,thresholdBinding='',thresholdAction:'INITIAL'|'RATIO'|'AMOUNT'='INITIAL',ratioEdited=false;
let thresholdReference:{peakPrice:string;valleyPrice:string}|null=null;
let thresholdLocationKey='',amountEdited=false;
const scale=10n**24n;
function number(value:unknown,signed=false):bigint{
 if(typeof value!=='string'||value.length>160||!new RegExp(signed?'^-?\\d+(?:\\.\\d{1,24})?$':'^\\d+(?:\\.\\d{1,24})?$').test(value))throw Error('请核对测算参数。');
 const negative=value.startsWith('-'),[whole,tail='']=(negative?value.slice(1):value).split('.');return (BigInt(whole!)*scale+BigInt(tail.padEnd(24,'0')))*(negative?-1n:1n);
}
function text(value:bigint){const sign=value<0n?'-':'',mag=value<0n?-value:value,tail=(mag%scale).toString().padStart(24,'0').replace(/0+$/,'');return sign+(mag/scale).toString()+(tail?'.'+tail:'');}
function positive(value:unknown){const n=number(value);if(n<=0n)throw Error('请核对设备及变压器参数。');return text(n);}
function amount4(value:string){const n=number(value),divisor=10n**20n,absolute=n<0n?-n:n;
 const rounded=(absolute/divisor+(absolute%divisor*2n>=divisor?1n:0n))*divisor;return text(n<0n?-rounded:rounded);}
function positiveDifference():bigint|null{try{if(!thresholdReference)return null;const value=number(thresholdReference.peakPrice,true)-number(thresholdReference.valleyPrice,true);return value>0n?value:null;}catch{return null;}}
function updateAmountPercent(){
 if(thresholdAction!=='AMOUNT'||ratioEdited&&spreadPercent.value==='')return;
 try{const difference=positiveDifference();if(difference===null){spreadPercent.value='';return;}const hundredths=(number(spread.value)*10000n+difference/2n)/difference;spreadPercent.value=text(hundredths*(scale/100n));}catch{spreadPercent.value='';}
}
function canStep(value:string,direction:number,amount=false){try{return number(value)+BigInt(direction)*(amount?scale/100n:scale)>=0n;}catch{return false;}}
function stepAmount(direction:number){if(!canStep(spread.value,direction,true)||!commitAmount())return;changeAmount(text(number(spread.value)+BigInt(direction)*scale/100n));commitAmount();}
function stepPercent(direction:number){if(positiveDifference()===null||!canStep(spreadPercent.value,direction))return;changePercent(text(number(spreadPercent.value)+BigInt(direction)*scale));}
function commitAmount(){
 if(!amountEdited||spread.value==='')return true;
 try{number(spread.value);spread.value=amount4(spread.value);amountEdited=false;updateAmountPercent();thresholdNotice.value='';return true;}
 catch{thresholdNotice.value='请填写有效的最低价差。';return false;}
}
function changeAmount(value:string){defaultTouched.add('minimumSpreadMode');amountEdited=true;ratioEdited=false;spread.value=value;thresholdAction='AMOUNT';updateAmountPercent();thresholdNotice.value='';}
function derivePercent(value:string){
 if(!thresholdReference)throw Error('MISSING');const percent=number(value),difference=number(thresholdReference.peakPrice,true)-number(thresholdReference.valleyPrice,true);
 const numerator=difference*percent;if(numerator%(100n*scale)!==0n)throw Error('PRECISION');return amount4(text(numerator/(100n*scale)));
}
function changePercent(value:string){if(thresholdAction==='AMOUNT'&&positiveDifference()===null){spreadPercent.value='';ratioEdited=value==='';thresholdNotice.value='暂无可用价差参考，可直接填写有效最低套利价差。';return;}defaultTouched.add('minimumSpreadMode');amountEdited=false;thresholdAction='RATIO';ratioEdited=true;spreadPercent.value=value;spread.value='';try{spread.value=derivePercent(value);thresholdNotice.value='';}catch{thresholdNotice.value='暂无可用价差参考，最低价差金额未自动填入。';}}
function applyModelDefaults(){
 const record=modelDefaults.value;if(!record)return;
 const values=record.defaults;
 const original={ratedCapacityKva:'',safetyRatio:'',dischargeLoadReserveKw:'50',minSoc:'0',maxSoc:'100',initialSoc:'0',soh:'100',chargeEfficiency:'95',dischargeEfficiency:'95'};
 for(const [key,value] of Object.entries(original))if(!defaultTouched.has(key)&&!Object.hasOwn(values,key)){
  if(key in physics)physics[key as keyof typeof physics]=value;
  else ({ratedCapacityKva:transformer,safetyRatio:safety,dischargeLoadReserveKw:reserve}[key as 'ratedCapacityKva'|'safetyRatio'|'dischargeLoadReserveKw']).value=value;
 }
 for(const [key,target,percentage] of [['ratedCapacityKva',transformer,false],['safetyRatio',safety,true],['dischargeLoadReserveKw',reserve,false]] as const){
  if(!defaultTouched.has(key)&&Object.hasOwn(values,key)){const value=values[key];target.value=value===null?'':percentage?text(number(value)*100n):value as string;}
 }
 for(const [key] of physicsFields)if(!defaultTouched.has(key)&&Object.hasOwn(values,key))physics[key]=values[key]===null?'':text(number(values[key])*100n);
 if(!ratioEdited&&record.threshold)spreadPercent.value=text(number(record.threshold.defaultRatio,true)*100n);
 if(!defaultTouched.has('minimumSpreadMode')){
  if(values.minimumSpreadMode==='EXPLICIT_AMOUNT'){thresholdAction='AMOUNT';spread.value=values.minimumSpreadCnyPerKwh==null?'':amount4(values.minimumSpreadCnyPerKwh as string);}
  else{thresholdAction='INITIAL';spread.value='';if(thresholdReference&&spreadPercent.value){try{spread.value=derivePercent(spreadPercent.value);}catch{/* No made-up amount. */}}}
 }
 updateAmountPercent();
 applyEquipmentDefaults();
}
function markDefaultTouched(event:Event){
 const input=event.target;if(!(input instanceof HTMLInputElement))return;
 const key=input.dataset.budgetPhysics??(['transformer','safety','reserve'] as const).find(name=>input.hasAttribute('data-budget-'+name));
 if(key)defaultTouched.add(({transformer:'ratedCapacityKva',safety:'safetyRatio',reserve:'dischargeLoadReserveKw'} as Record<string,string>)[key]??key);
}
async function readModelDefaults(){
 if(defaultBusy.value)return;const ticket=++defaultEpoch;defaultBusy.value=true;defaultError.value=false;defaultNotice.value='正在读取默认设置…';
 try{const value=await fetchSimulationPreviewDefaults('STORAGE');if(ticket===defaultEpoch){modelDefaults.value=value;applyModelDefaults();defaultNotice.value='';}}
 catch{if(ticket===defaultEpoch){defaultError.value=true;defaultNotice.value='默认设置暂时无法读取，请重试；仍可手动填写测算参数。';}}
 finally{if(ticket===defaultEpoch)defaultBusy.value=false;}
}
async function saveModelDefaults(){
 if(defaultBusy.value)return;if(!modelDefaults.value){defaultError.value=true;defaultNotice.value='请先读取默认设置后再保存。';return;}
 const ticket=++defaultEpoch;defaultBusy.value=true;defaultError.value=false;defaultNotice.value='正在保存默认设置…';
 try{
  if(!commitAmount())throw Error('请填写有效的最低价差。');
  const decimal=(value:string,percentage=false)=>value===''?null:percentage?percentToRatio(value):value;
  const defaults:Record<string,unknown>={ratedCapacityKva:decimal(transformer.value),safetyRatio:decimal(safety.value,true),dischargeLoadReserveKw:decimal(reserve.value),
   ...Object.fromEntries(physicsFields.map(([key])=>[key,decimal(physics[key],true)])),minimumSpreadMode:thresholdAction==='AMOUNT'?'EXPLICIT_AMOUNT':'REFERENCE_RATIO',
   equipmentOverrides:Object.fromEntries(overrideFields.map(([key])=>[key,equipmentEdited[key]?{mode:'PREVIEW_OVERRIDE',value:decimal(overrides[key])}:{mode:'PRODUCT'}]))};
  if(thresholdAction==='AMOUNT')defaults.minimumSpreadCnyPerKwh=decimal(spread.value);
  // Preserve untouched authored defaults, not their normalized display copies.
  for(const [key,value] of Object.entries(modelDefaults.value.defaults)){
   if(key==='minimumSpreadMode'||key==='minimumSpreadCnyPerKwh')continue;
   if(key==='equipmentOverrides'&&((value&&typeof value==='object')||overrideFields.some(([name])=>defaultTouched.has('equipmentOverrides.'+name)))){
    const selected=defaults.equipmentOverrides as Record<string,unknown>,preserved=structuredClone(value??{}) as Record<string,unknown>;
    for(const [name] of overrideFields)if(defaultTouched.has('equipmentOverrides.'+name))preserved[name]=selected[name];
    defaults.equipmentOverrides=preserved;
   }else if(!defaultTouched.has(key))defaults[key]=structuredClone(value);
  }
  // Explicit money is uniform; its regional display percentage is not a new global ratio.
  const value=await saveSimulationPreviewDefaults(modelDefaults.value,defaults,thresholdAction==='AMOUNT'?undefined:percentToRatio(spreadPercent.value));
  if(ticket===defaultEpoch){modelDefaults.value=value;defaultNotice.value='默认设置已保存。';}
 }catch(reason){if(ticket===defaultEpoch){defaultError.value=true;defaultNotice.value=reason instanceof Error?reason.message:'默认设置未保存，请重新读取后重试。';}}
 finally{if(ticket===defaultEpoch)defaultBusy.value=false;}
}
void readModelDefaults();
const result=shallowRef<SceneStorageEstimateResult|null>(null),busy=ref(false),error=ref('');let previewEpoch=0,controller:AbortController|null=null;
function invalidate(){++previewEpoch;controller?.abort();controller=null;result.value=null;busy.value=false;error.value='';}
watch(()=>[props.country,props.businessMonth] as const,async()=>{
 const ticket=++readEpoch;++loadEpoch;geo.value=null;loads.value=null;province.value='';city.value='';county.value='';loadId.value='';generatedLoad.value=null;readError.value='';
 try{const [regions,configurations]=await Promise.all([fetchPublishedGeoOptions(props.country,props.businessMonth),listLoadConfigurations(props.country)]);
  if(ticket!==readEpoch)return;geo.value=regions;loads.value=configurations;loadId.value=configurations.systemDefaultId??configurations.items.find(row=>row.current.status==='PUBLISHED')?.policyId??'';
 }catch{if(ticket===readEpoch)readError.value='地区或负荷配置暂时无法读取，请检查连接后重试。';}
},{immediate:true});
watch(()=>[props.country,primaryClass.value] as const,async()=>{
 const binding=JSON.stringify([props.country,primaryClass.value]),previous=sceneBinding===binding?sceneId.value:'';sceneBinding=binding;
 const ticket=++scenesEpoch;++productEpoch;scenes.value=[];sceneId.value='';configuration.value=null;products.value=[];productId.value='';sceneError.value='';sceneBusy.value=true;
 const country=props.country,selectedClass=primaryClass.value;
 try{const api=productApi(country),rows:SceneAdminRow[]=[];let total:number|null=null;
  while(true){const page=await api.sceneConfigurations({modelCode:'STORAGE',primaryClass:selectedClass,ownership:'PLATFORM',status:'PUBLISHED',limit:50,offset:rows.length});if(ticket!==scenesEpoch)return;
   if(!Array.isArray(page.items)||!Number.isSafeInteger(page.total)||page.total<0||page.total>1000||total!==null&&total!==page.total||page.items.some(row=>row.ownership!=='PLATFORM'||row.status!=='PUBLISHED'||row.reference.modelCode!=='STORAGE'||row.reference.primaryClass!==selectedClass)||!page.items.length&&rows.length<page.total)throw Error('CHANGED');total=page.total;rows.push(...page.items);if(rows.length>=total)break;}
  scenes.value=rows;sceneId.value=rows.some(row=>row.configurationId===previous)?previous:rows[0]?.configurationId??'';
 }catch{if(ticket===scenesEpoch)sceneError.value='储能场景暂时无法读取，请重试。';}finally{if(ticket===scenesEpoch)sceneBusy.value=false;}
},{immediate:true});
watch(sceneId,async()=>{
 const ticket=++productEpoch,previous=productId.value;products.value=[];productId.value='';configuration.value=null;sceneError.value='';
 const id=sceneId.value,selected=scenes.value.find(row=>row.configurationId===id),country=props.country;if(!selected)return;sceneBusy.value=true;
 try{const value=await productApi(country).sceneConfiguration(id),current=value.current;if(ticket!==productEpoch)return;
  if(!current||current.configurationId!==id||current.status!=='PUBLISHED'||current.ownership!=='PLATFORM'||current.ownerUserId!==null||current.baseSceneId!==selected.baseSceneId||current.reference.modelCode!=='STORAGE')throw Error('CHANGED');
  const rows:ProductRecord[]=[];for(const reference of current.roles.STORAGE??[]){
   if(reference.ownership!=='PLATFORM'||reference.ownerUserId!==null)throw Error('CHANGED');const selected=await productApi(country).details(reference.productId);if(ticket!==productEpoch)return;
   const actual=selected.current;if(!actual||actual.productId!==reference.productId||actual.status!=='PUBLISHED'||actual.draft.category!=='STORAGE'||actual.draft.parameters.kind!=='STORAGE')throw Error('CHANGED');rows.push(actual);}
  configuration.value=current;products.value=rows;productId.value=rows.some(row=>row.productId===previous)?previous:rows[0]?.productId??'';
 }catch{if(ticket===productEpoch)sceneError.value='所选场景的储能产品暂时无法读取，请重试。';}finally{if(ticket===productEpoch)sceneBusy.value=false;}
});
watch(province,()=>{city.value='';county.value='';},{flush:'sync'});watch(city,()=>{county.value='';},{flush:'sync'});
watch(()=>[props.country,province.value,city.value,county.value] as const,async()=>{
 const ticket=++nodesEpoch;nodes.value=[];nodeId.value='';priceError.value='';if(!province.value)return;
 try{const selected=await scenePreviewApi(props.country).storageSpotNodes([county.value,city.value,province.value].filter(Boolean));if(ticket===nodesEpoch)nodes.value=selected;}
 catch{if(ticket===nodesEpoch)priceError.value='实时电价节点暂时无法读取，请重试。';}
},{immediate:true});
watch(()=>[props.country,props.businessMonth,province.value,city.value,county.value,{...dimensions}] as const,async()=>{
 const ticket=++thresholdEpoch,binding=JSON.stringify([props.country,province.value,city.value,county.value,dimensions]);thresholdNotice.value='';
 const locationKey=JSON.stringify([props.country,province.value,city.value,county.value]);
 if(binding!==thresholdBinding){const sameLocation=locationKey===thresholdLocationKey;thresholdBinding=binding;thresholdLocationKey=locationKey;thresholdReference=null;
  if(!sameLocation){if(!(thresholdAction==='AMOUNT'&&defaultTouched.has('minimumSpreadMode'))){amountEdited=false;thresholdAction='INITIAL';ratioEdited=false;spread.value='';spreadPercent.value='';applyModelDefaults();}else updateAmountPercent();}
  else if(thresholdAction!=='AMOUNT')spread.value='';
 }
 if(!province.value)return;
 if(classRows.value.length&&!classRows.value.some(row=>classLabels.every(([key])=>row[key]===dimensions[key]))){thresholdNotice.value='请选择当前地区的电价分类。';return;}
 try{const [defaults,reference]=await Promise.allSettled([fetchStorageThresholdSettings(),scenePreviewApi(props.country).storageThresholdReference(props.businessMonth,{provinceObjectId:province.value,cityObjectId:city.value||null,countyObjectId:county.value||null},{...dimensions})]);if(ticket!==thresholdEpoch)return;
  thresholdReference=reference.status==='fulfilled'?reference.value:null;
  if(defaults.status==='fulfilled'&&!ratioEdited&&!spreadPercent.value)spreadPercent.value=text(number(defaults.value.defaultRatio,true)*100n);
  if(thresholdAction!=='AMOUNT'){spread.value='';if(thresholdReference&&spreadPercent.value)spread.value=derivePercent(spreadPercent.value);else thresholdNotice.value='暂无可用价差参考，最低价差金额未自动填入。';}
  updateAmountPercent();
  if(defaults.status!=='fulfilled'&&!spreadPercent.value)thresholdNotice.value='默认比例暂时无法读取，请检查连接后重试。';
 }catch{if(ticket===thresholdEpoch)thresholdNotice.value='价差默认值暂时无法读取，可手动填写最低价差。';}
},{deep:true,immediate:true});
const attempted=ref(false);
const inputErrors=computed(()=>{
 const errors:Record<string,string>={};
 const read=(key:string,label:string,value:string,positive=false,percentage=false):bigint|null=>{
  try{const n=number(percentage?percentToRatio(value):value);if(positive&&n<=0n||percentage&&n>scale)throw Error();return n;}
  catch{errors[key]=percentage?`${label}请填写${positive?'大于0、不超过100':'0～100'}的百分数。`:`请填写有效的${label}${positive?'（大于0）':''}。`;return null;}
 };
 read('transformer','变压器容量',transformer.value,true);read('safety','变压器可用比例',safety.value,true,true);
 read('spread','最低价差',spread.value);read('reserve','放电负荷余量',reserve.value);
 const p=Object.fromEntries(physicsFields.map(([key,label])=>[key,read(key,label,physics[key],['soh','chargeEfficiency','dischargeEfficiency'].includes(key),true)]));
 if(p.minSoc!==null&&p.maxSoc!==null&&p.maxSoc!<=p.minSoc!)errors.maxSoc='最高电量必须大于最低电量。';
 if(p.initialSoc!==null&&p.minSoc!==null&&p.maxSoc!==null&&(p.initialSoc!<p.minSoc!||p.initialSoc!>p.maxSoc!))errors.initialSoc='初始电量须在最低与最高电量之间。';
 for(const [key,label] of overrideFields)read(key,label,equipmentValue(key),true);
 return errors;
});
function fieldError(key:string){return attempted.value?inputErrors.value[key]:undefined;}
watch(()=>[props.country,props.businessMonth,configuration.value,product.value,province.value,city.value,county.value,dimensions,physics,overrides,equipmentEdited,transformer.value,safety.value,reserve.value,spread.value,priceKind.value,nodeId.value,generatedLoad.value] as const,invalidate,{deep:true,flush:'sync'});
async function generateLoad(){if(loadBusy.value)return;const request=loadRequest();if(!request){loadError.value='请选择负荷配置并填写有效电量。';return;}
 const ticket=++loadEpoch,signature=loadSignature.value,country=props.country;loadBusy.value=true;loadError.value='';generatedLoad.value=null;
 try{const actual=await previewLoadPolicy(country,request);if(ticket===loadEpoch&&signature===loadSignature.value)generatedLoad.value=actual;}
 catch{if(ticket===loadEpoch)loadError.value='负荷预览未完成，请核对配置、电量和节假日安排后重试。';}finally{if(ticket===loadEpoch)loadBusy.value=false;}
}
async function calculate(){
 if(busy.value)return;error.value='';result.value=null;const load=generatedLoad.value,selected=product.value,scene=configuration.value,country=props.country;
 if(!load){error.value='请先生成负荷预览。';return;}if(!selected||!scene){error.value='请选择场景和储能产品。';return;}if(!province.value){error.value='请选择测算地区。';return;}
 if(priceKind.value==='TARIFF'&&classRows.value.length&&!classRows.value.some(row=>classLabels.every(([key])=>row[key]===dimensions[key]))){error.value='请选择当前地区的电价分类。';return;}
 attempted.value=true;if(Object.keys(inputErrors.value).length){error.value='请修正标出的参数后再测算。';return;}
 if(!commitAmount()){error.value='请填写有效的最低价差。';return;}
 let inputs:SceneStorageEstimateInputs,nominal:string;
 try{const p=Object.fromEntries(Object.entries(physics).map(([key,value])=>[key,number(percentToRatio(value))])) as Record<keyof typeof physics,bigint>;
  if(p.maxSoc<=p.minSoc||p.minSoc>p.initialSoc||p.initialSoc>p.maxSoc||p.maxSoc>scale||p.soh<=0n||p.soh>scale||p.chargeEfficiency<=0n||p.chargeEfficiency>scale||p.dischargeEfficiency<=0n||p.dischargeEfficiency>scale)throw Error('INVALID');
  nominal=positive(equipmentValue('ratedEnergyKwh'));positive(equipmentValue('ratedChargePowerKw'));positive(equipmentValue('ratedDischargePowerKw'));
  const safe=number(percentToRatio(safety.value));if(safe<=0n||safe>scale)throw Error('INVALID');
  inputs={operation:'STORAGE_WINDOW_BUDGET_ESTIMATE',period:{...period.value},future:{asOfBusinessMonth:props.businessMonth,sourcePeriod:{...sourcePeriod.value}},loadPreview:JSON.parse(JSON.stringify(load)),selection:{productId:selected.productId,configurationVersion:selected.configurationVersion},
   equipmentOverrides:{ratedEnergyKwh:equipmentOverride('ratedEnergyKwh'),ratedChargePowerKw:equipmentOverride('ratedChargePowerKw'),ratedDischargePowerKw:equipmentOverride('ratedDischargePowerKw')},physics:Object.fromEntries(Object.entries(p).map(([key,value])=>[key,text(value)])) as SceneStorageEstimateInputs['physics'],
   transformer:{ratedCapacityKva:positive(transformer.value),safetyRatio:text(safe),importLimitKw:null,exportLimitKw:null,monthlyDemandLimitKw:{}},prices:{kind:priceKind.value,selection:{}},minimumSpread:text(number(spread.value)),dischargeLoadReserveKw:text(number(reserve.value))};
 }catch{error.value='请核对变压器、设备及测算参数的数值与范围。';return;}
 const ticket=++previewEpoch;controller=new AbortController();const signal=controller.signal;busy.value=true;
 const location={provinceObjectId:province.value,cityObjectId:city.value||null,countyObjectId:county.value||null},classification={...dimensions},kind=priceKind.value,node=nodes.value.find(row=>row.nodeId===nodeId.value);
 try{const api=scenePreviewApi(country);
  if(kind==='TARIFF')inputs.prices={kind,selection:{...await api.storageTariffSelection(inputs.future!.sourcePeriod,location,classification,signal,inputs.future!.asOfBusinessMonth)}};
  else{if(!node)throw Error('请选择实时电价节点。');const releases=Object.fromEntries(window.value.periods.map(month=>[month,node.releaseIds[month]]));
   if(Object.values(releases).some(value=>typeof value!=='string'||!value))throw Error('所选节点的电价月份不完整。');inputs.prices={kind,selection:{regionObjectId:node.regionObjectId,nodeId:node.nodeId,scopeType:'GLOBAL',ownerOemId:null,releaseIds:releases}};}
  if(ticket!==previewEpoch)return;const current=(await productApi(country).details(selected.productId)).current;
  if(ticket!==previewEpoch)return;if(!current||current.status!=='PUBLISHED'||current.productId!==selected.productId||current.configurationVersion!==selected.configurationVersion)throw Error('产品已变化，请重新选择。');
  const computed=await api.storageEstimate(scene.baseSceneId,inputs,nominal,signal);if(ticket===previewEpoch)result.value=computed;
 }catch(reason){if(ticket===previewEpoch)error.value=reason instanceof Error&&/^(请选择|所选|产品已|请检查|电价|暂时|返回的)/.test(reason.message)?reason.message:'测算未完成，请核对电价覆盖、负荷与参数后重试。';}
 finally{if(ticket===previewEpoch){busy.value=false;controller=null;}}
}
function exact(value:{numerator:string;denominator:string}|null){return value?value.numerator+(value.denominator==='1'?'':' / '+value.denominator):'-';}
onBeforeUnmount(()=>{++defaultEpoch;++readEpoch;++scenesEpoch;++productEpoch;++nodesEpoch;++thresholdEpoch;++classEpoch;++loadEpoch;invalidate();});
</script>

<template>
 <section class="storage-budget" aria-label="储能档位测算" @input="markDefaultTouched">
  <div class="fields"><label>国家／地区<select :value="country" @change="emit('countryChange',($event.target as HTMLSelectElement).value as 'CN'|'VN')"><option value="CN">中国</option><option value="VN">越南</option></select></label>
   <label>省级区域<select data-budget-province v-model="province"><option value="">请选择省级区域</option><option v-for="row in provinces" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label>
   <label>市<select data-budget-city v-model="city" :disabled="!province"><option value="">全部市</option><option v-for="row in cities" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label>
   <label>区县<select data-budget-county v-model="county" :disabled="!province"><option value="">全部区县</option><option v-for="row in counties" :key="row.regionObjectId" :value="row.regionObjectId">{{row.displayName}}</option></select></label></div>
  <p v-if="readError" role="alert">{{readError}}</p>
  <div class="fields"><label>负荷配置<select v-model="loadId"><option value="">请选择配置</option><option v-for="row in publishedLoads" :key="row.policyId" :value="row.policyId">{{row.name}}</option></select></label>
   <label>年用电量<span class="unit-input"><input data-budget-energy v-model="energy" inputmode="decimal" /><select data-budget-energy-unit v-model="unit" aria-label="电量单位"><option>万kWh</option><option>kWh</option></select></span></label><div class="period"><span>测算期间</span><span>{{period.start}} 至 {{period.endExclusive}}（不含）</span></div>
   <button data-budget-load type="button" :disabled="loadBusy||!loadId" @click="generateLoad">{{loadBusy?'正在生成…':'生成负荷预览'}}</button></div>
  <p v-if="loadError" role="alert">{{loadError}}</p><p v-if="generatedLoad" data-budget-load-result role="status">已生成 {{generatedLoad.hours.length}} 小时负荷预览</p>
  <div class="fields"><label>应用分类<select v-model="primaryClass"><option>户用</option><option>工商业</option><option>集中式</option></select></label><label>应用场景<select data-budget-scene v-model="sceneId" :disabled="sceneBusy"><option value="">请选择场景</option><option v-for="row in scenes" :key="row.configurationId" :value="row.configurationId">{{row.reference.name}}</option></select></label>
   <label>储能产品<select data-budget-product v-model="productId" :disabled="sceneBusy"><option value="">请选择产品</option><option v-for="row in products" :key="row.productId" :value="row.productId">{{row.draft.name}} {{row.draft.model}}</option></select></label></div>
  <p v-if="sceneBusy" role="status">正在读取场景与产品…</p><p v-if="sceneError" role="alert">{{sceneError}}</p>
  <section v-if="product" data-budget-facts class="facts" aria-label="产品额定参数"><h3>产品额定参数</h3><span>单台容量：{{product.draft.parameters.ratedEnergyKwh??'-'}} kWh</span><span>充电功率：{{product.draft.parameters.ratedChargePowerKw??'-'}} kW</span><span>放电功率：{{product.draft.parameters.ratedDischargePowerKw??'-'}} kW</span></section>
  <div class="fields"><label>变压器容量<span class="unit-input"><input data-budget-transformer v-model="transformer" inputmode="decimal" :aria-invalid="!!fieldError('transformer')" :aria-describedby="fieldError('transformer')?'budget-transformer-error':undefined" /><span data-preview-unit>kVA</span></span><span v-if="fieldError('transformer')" id="budget-transformer-error" class="field-error">{{fieldError('transformer')}}</span></label><label>变压器可用比例<span class="unit-input"><input data-budget-safety v-model="safety" inputmode="decimal" :aria-invalid="!!fieldError('safety')" :aria-describedby="fieldError('safety')?'budget-safety-error':undefined" /><span data-preview-unit>%</span></span><span v-if="fieldError('safety')" id="budget-safety-error" class="field-error">{{fieldError('safety')}}</span></label>
   <label>电价方式<select v-model="priceKind"><option value="TARIFF" :disabled="country!=='CN'">代理购电价</option><option value="SPOT">实时电价</option></select></label><label v-if="priceKind==='SPOT'">实时电价节点<select v-model="nodeId"><option value="">请选择节点</option><option v-for="row in nodes" :key="row.nodeId" :value="row.nodeId">{{row.displayName}}</option></select></label></div>
  <div v-if="priceKind==='TARIFF'" class="classifications"><fieldset v-for="field in classificationFields" :key="field.key"><legend>{{field.label}}</legend><div class="actions"><button v-for="[value,label] in field.choices" :key="value" type="button" :aria-pressed="dimensions[field.key]===value" @click="chooseClass(field.key,value)">{{label}}</button></div></fieldset><p v-if="classNotice" role="status">{{classNotice}}</p></div><p v-if="priceError" role="alert">{{priceError}}</p>
  <div class="fields threshold-row" data-budget-threshold-row><label>有效最低套利价差<span class="unit-input"><span class="step-input"><input data-budget-spread :value="spread" inputmode="decimal" :aria-invalid="!!fieldError('spread')" :aria-describedby="fieldError('spread')?'budget-spread-error':undefined" @input="changeAmount(($event.target as HTMLInputElement).value)" @blur="commitAmount" /><span class="step-buttons"><button data-budget-spread-up type="button" aria-label="增加有效最低套利价差0.01元/kWh" :disabled="!canStep(spread,1,true)" @click="stepAmount(1)"><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m2 6 4-4 4 4" /></svg></button><button data-budget-spread-down type="button" aria-label="减少有效最低套利价差0.01元/kWh" :disabled="!canStep(spread,-1,true)" @click="stepAmount(-1)"><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m2 2 4 4 4-4" /></svg></button></span></span><span data-preview-unit>元/kWh</span></span><span v-if="fieldError('spread')" id="budget-spread-error" class="field-error">{{fieldError('spread')}}</span></label><label>最低价差比例<span class="unit-input"><span class="step-input"><input :value="spreadPercent" inputmode="decimal" @input="changePercent(($event.target as HTMLInputElement).value)" /><span class="step-buttons"><button data-budget-percent-up type="button" aria-label="增加最低价差比例1个百分点" :disabled="positiveDifference()===null||!canStep(spreadPercent,1)" @click="stepPercent(1)"><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m2 6 4-4 4 4" /></svg></button><button data-budget-percent-down type="button" aria-label="减少最低价差比例1个百分点" :disabled="positiveDifference()===null||!canStep(spreadPercent,-1)" @click="stepPercent(-1)"><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m2 2 4 4 4-4" /></svg></button></span></span><span data-preview-unit>%</span></span></label></div><p v-if="thresholdNotice" role="status">{{thresholdNotice}}</p>
  <details open><summary>本次测算参数</summary><div class="fields"><label v-for="[key,label] in physicsFields" :key="key">{{label}}<span class="unit-input"><input :data-budget-physics="key" v-model="physics[key]" inputmode="decimal" :aria-invalid="!!fieldError(key)" :aria-describedby="fieldError(key)?'budget-error-'+key:undefined" /><span data-preview-unit>%</span></span><span v-if="fieldError(key)" :id="'budget-error-'+key" class="field-error">{{fieldError(key)}}</span></label><label>放电负荷余量<span class="unit-input"><input data-budget-reserve v-model="reserve" inputmode="decimal" :aria-invalid="!!fieldError('reserve')" :aria-describedby="fieldError('reserve')?'budget-reserve-error':undefined" /><span data-preview-unit>kW</span></span><span v-if="fieldError('reserve')" id="budget-reserve-error" class="field-error">{{fieldError('reserve')}}</span></label></div>
   <fieldset><legend>本次设备参数覆盖</legend><div class="fields"><label v-for="[key,label,unit] in overrideFields" :key="key">{{label}}<small v-if="pcsPreset(key)">本次测算预设（PCS）</small><span class="unit-input"><input :data-budget-override="key" :value="equipmentValue(key)" @input="editEquipment(key,($event.target as HTMLInputElement).value)" inputmode="decimal" :aria-invalid="!!fieldError(key)" :aria-describedby="fieldError(key)?'budget-error-'+key:undefined" /><span data-preview-unit>{{unit}}</span></span><span v-if="fieldError(key)" :id="'budget-error-'+key" class="field-error">{{fieldError(key)}}</span></label></div></fieldset></details>
  <div class="actions"><button data-budget-calculate type="button" :disabled="busy" @click="calculate">{{busy?'正在测算…':'储能档位测算'}}</button><button data-budget-default-save type="button" :disabled="defaultBusy||!modelDefaults" :aria-busy="defaultBusy" @click="saveModelDefaults">{{defaultBusy?'正在处理…':'保存为默认设置'}}</button><button data-budget-default-read type="button" :disabled="defaultBusy" @click="readModelDefaults">重新读取默认设置</button></div>
  <p v-if="defaultNotice" data-budget-default-notice :role="defaultError?'alert':'status'">{{defaultNotice}}</p><p v-if="error" data-budget-error role="alert">{{error}}</p>
  <div v-if="result" data-budget-result class="table-wrap"><table><caption>储能容量建议</caption><thead><tr><th>日均循环目标</th><th>建议容量（kWh）</th><th>等效台数</th><th>状态</th></tr></thead><tbody><tr v-for="row in result.tiers" :key="row.tierIndex" data-budget-result-row><td :title="exact(row.cycleTargetExact)">{{row.cycleTarget}}</td><td :title="exact(row.capacityExact)">{{row.capacityKwh??'-'}}</td><td :title="exact(row.countExact)">{{row.equivalentCount??'-'}}</td><td>{{row.status==='REACHABLE'?'可达':row.status==='UNREACHABLE'?'当前条件不可达':'无有效档位'}}</td></tr></tbody></table></div>
 </section>
</template>

<style scoped>
.fields.threshold-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.step-input{position:relative;display:flex;flex:1;min-width:0}.step-input input{width:100%;padding-right:2.5rem}.step-buttons{position:absolute;right:1px;top:1px;bottom:1px;width:2rem;display:grid;grid-template-rows:1fr 1fr}.step-buttons button{padding:0;border:0;border-left:1px solid var(--yhc-control-line);border-radius:0;background:transparent;display:grid;place-items:center;min-height:1.4rem}.step-buttons button:hover:not(:disabled){background:var(--yhc-paper)}.step-buttons svg{width:.8rem;height:.6rem;fill:none;stroke:currentColor;stroke-width:1.5}.step-buttons button:focus-visible{z-index:1}@media(max-width:760px){.fields.threshold-row{grid-template-columns:minmax(0,1fr)}}
.unit-input{display:flex;align-items:center;gap:.5rem;min-width:0}.unit-input input{flex:1;width:0}.unit-input select,[data-preview-unit]{flex:none;white-space:nowrap}.field-error{font-size:.9em}
.storage-budget{display:grid;gap:1.25rem;color:var(--yhc-text)}.fields{display:flex;flex-wrap:wrap;align-items:end;gap:1rem}.fields>label,.period{display:grid;gap:.5rem;flex:1 1 12rem;min-width:0}.period{align-self:center;flex-basis:18rem}.actions{display:flex;flex-wrap:wrap;gap:.75rem}
.facts{display:flex;flex-wrap:wrap;gap:1rem;padding:1rem;background:var(--yhc-paper);border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card)}.facts h3{flex-basis:100%;margin:0;font-size:1rem}fieldset{border:0;padding:0;margin:0;min-width:0}legend{margin-bottom:.5rem}.classifications,details{display:grid;gap:1rem}summary{cursor:pointer;margin-bottom:1rem}p{margin:0}
button,select,input{font:inherit;min-height:var(--yhc-control-height);color:var(--yhc-text);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.5rem .8rem;background:var(--yhc-surface);min-width:0}button{cursor:pointer;color:var(--yhc-blue-action)}button[aria-pressed=true],[data-budget-calculate]{background:var(--yhc-blue-action);color:var(--yhc-on-primary,#fff)}button:disabled{cursor:default;opacity:.55}button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse}caption{text-align:left;font-weight:600;margin-bottom:.75rem}th,td{padding:.75rem;text-align:center;border:1px solid var(--yhc-line);white-space:nowrap}th{background:var(--yhc-paper)}[role=alert]{color:var(--yhc-danger)}
</style>
