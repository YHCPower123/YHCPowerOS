<script setup lang="ts">
import {computed,onBeforeUnmount,reactive,ref,shallowRef,watch} from 'vue';
import {sceneDraft,type SceneConfiguration,type SceneQuery} from '../../application/sceneLibrary';
import type {SceneWorkflow} from '../../application/sceneWorkflow';
import type {ProductPort} from '../../application/productWorkflow';
import type {ProductRecord} from '../../application/productCatalog';
import {LoadConfigurations,rollingLoadWindow,type LoadConfigurationPort} from '../../application/loadConfigurations';
import type {WeatherDistribution,WeatherResourcePort} from '../../application/weatherResourceWorkflow';
import {futureScenePeriod,mapSceneLoadToPeriod,previewSceneWind,type WindLocation} from '../../application/scenePreviewWorkflow';
import type {WindParameters,WindParametersPort,WindProfile} from '../../infrastructure/windParametersBridge';
import type {ScenePreviewPort,SceneWindResult} from '../../infrastructure/scenePreviewBridge';
import {selectProjectWeather} from '../../application/projectWeatherRegion';
import {parseSimulationPreviewDefaults,type SimulationPreviewDefaultsPort} from '../../application/simulationPreviewDefaults';
import {convertEnergy,readEnergyUnit,saveEnergyUnit,type EnergyUnit} from '../../application/energyUnit';
import {percentToRatio,ratioToPercent} from './previewUnits';
const props=defineProps<{countryCode:string;businessMonth:string;workingContextKey:string;catalogRevision?:number|undefined;
 sceneWorkflow:SceneWorkflow|null;productPort:ProductPort|null;loadPort:LoadConfigurationPort|null;weatherPort:WeatherResourcePort|null;
 parameterPort:WindParametersPort|null;professionalPort:ScenePreviewPort|null;defaultPort?:SimulationPreviewDefaultsPort|null}>();
const emit=defineEmits<{countryChange:[country:string]}>();
const index=shallowRef<WeatherDistribution|null>(null),province=ref(''),city=ref(''),county=ref(''),locationError=ref('');
const provinces=computed(()=>index.value?.regions.filter(r=>r.level==='PROVINCE')??[]);
const cities=computed(()=>index.value?.regions.filter(r=>r.level==='CITY'&&r.parentRegionObjectId===province.value)??[]);
const counties=computed(()=>index.value?.regions.filter(r=>r.level==='COUNTY'&&r.parentRegionObjectId===(city.value||province.value))??[]);
const location=computed<WindLocation>(()=>({provinceObjectId:province.value,cityObjectId:city.value||null,countyObjectId:county.value||null}));
const source=ref<SceneQuery['source']>('PLATFORM'),primaryClass=ref<NonNullable<SceneQuery['primaryClass']>>('工商业');
const scenes=shallowRef<SceneConfiguration[]>([]),sceneId=ref(''),products=shallowRef<ProductRecord[]>([]),productId=ref('');
const sceneBusy=ref(false),sceneError=ref('');
const selectedProduct=computed(()=>products.value.find(r=>r.productId===productId.value)??null);
const parameters=shallowRef<WindParameters|null>(null),parameterBusy=ref(false),profileId=ref(''),parameterError=ref('');
const profiles=computed(()=>parameters.value?.items.filter(r=>r.configuration.kind==='PROFILE'&&r.configuration.productId===productId.value)??[]);
const selectedProfile=computed(()=>profiles.value.find(r=>r.parameterId===profileId.value)?.configuration as WindProfile|undefined);
const capacity=ref(''),safety=ref(''),utilization=ref('80'),defaultBusy=ref(false),defaultNotice=ref('');
const touched=new Set<string>();let indexEpoch=0,sceneEpoch=0,productEpoch=0,parameterEpoch=0,loadEpoch=0,defaultEpoch=0,previewEpoch=0;
const loadWorkflow=shallowRef<LoadConfigurations|null>(null),energy=ref(''),energyUnit=ref<EnergyUnit>(readEnergyUnit()),loadError=ref('');
const loadWindow=computed(()=>rollingLoadWindow(new Date(Number(props.businessMonth.slice(0,4)),Number(props.businessMonth.slice(5))-1,1)));
const sourcePeriod=computed(()=>({start:loadWindow.value.historyWindowStart,endExclusive:loadWindow.value.historyWindowEndExclusive}));
const period=computed(()=>futureScenePeriod(props.businessMonth));
const loadChoices=computed(()=>[...(loadWorkflow.value?.platform??[]).map(r=>({key:'PLATFORM:'+r.policyId,id:r.policyId,name:r.name,source:'PLATFORM' as const})),
 ...(loadWorkflow.value?.personal??[]).map(r=>({key:'PERSONAL:'+r.id,id:r.id,name:r.name,source:'PERSONAL' as const}))]);
const loadChoice=computed(()=>loadWorkflow.value?.selectedId?loadWorkflow.value.source+':'+loadWorkflow.value.selectedId:'');
const result=shallowRef<SceneWindResult|null>(null),busy=ref(false),error=ref('');
function invalidate(){++previewEpoch;result.value=null;busy.value=false;error.value='';}
watch(province,()=>{city.value='';county.value='';},{flush:'sync'});watch(city,()=>{county.value='';},{flush:'sync'});
watch(()=>[props.weatherPort,props.countryCode,props.businessMonth,props.workingContextKey,props.catalogRevision] as const,async()=>{
 const ticket=++indexEpoch;index.value=null;province.value='';city.value='';county.value='';locationError.value='';if(!props.weatherPort)return;
 try{const value=await props.weatherPort.distribution(props.countryCode,props.businessMonth,false);if(value.countryCode!==props.countryCode)throw Error();if(ticket===indexEpoch)index.value=value;}
 catch{if(ticket===indexEpoch)locationError.value='地区暂时无法读取，请检查连接后重试。';}
},{immediate:true});
watch(()=>[props.sceneWorkflow,props.countryCode,props.workingContextKey,props.catalogRevision,source.value,primaryClass.value] as const,async()=>{
 const ticket=++sceneEpoch;++productEpoch;scenes.value=[];sceneId.value='';products.value=[];productId.value='';sceneError.value='';sceneBusy.value=false;if(!props.sceneWorkflow)return;
 sceneBusy.value=true;
 try{const rows:SceneConfiguration[]=[];let total:number|null=null;
  while(true){const page=await props.sceneWorkflow.list({source:source.value,modelCode:'WIND',primaryClass:primaryClass.value,limit:50,offset:rows.length});if(ticket!==sceneEpoch)return;
   if(page.total>1000||total!==null&&total!==page.total||!page.items.length&&rows.length<page.total)throw Error();total=page.total;rows.push(...page.items);if(rows.length>=total)break;}
  if(ticket===sceneEpoch)scenes.value=rows;
 }catch{if(ticket===sceneEpoch)sceneError.value='风电场景暂时无法读取，请重试。';}finally{if(ticket===sceneEpoch)sceneBusy.value=false;}
},{immediate:true});
watch(sceneId,async()=>{
 const ticket=++productEpoch;products.value=[];productId.value='';sceneError.value='';const workflow=props.sceneWorkflow,port=props.productPort,id=sceneId.value;if(!id||!workflow||!port)return;sceneBusy.value=true;
 try{const row=await workflow.read(source.value,id),draft=sceneDraft(row);if(draft.reference.modelCode!=='WIND'||draft.reference.primaryClass!==primaryClass.value)throw Error();
  const rows:ProductRecord[]=[];for(const ref of draft.roles.WIND??[]){const actual=await port.read(ref.ownership,ref.productId);if(ticket!==productEpoch)return;
   if(actual.productId!==ref.productId||actual.ownership!==ref.ownership||(actual.ownerUserId??null)!==ref.ownerUserId||actual.draft.category!=='WIND'||actual.ownership==='PLATFORM'&&actual.status!=='PUBLISHED')throw Error();rows.push(actual);}
  if(ticket===productEpoch)products.value=rows;
 }catch{if(ticket===productEpoch)sceneError.value='所选场景的风机暂时无法读取，请重试。';}finally{if(ticket===productEpoch)sceneBusy.value=false;}
});
watch(()=>[props.parameterPort,props.catalogRevision,props.countryCode,selectedProduct.value,province.value,city.value,county.value] as const,async()=>{
 const ticket=++parameterEpoch,previous=profileId.value;parameters.value=null;profileId.value='';parameterError.value='';parameterBusy.value=false;
 if(!props.parameterPort||!selectedProduct.value||!province.value)return;parameterBusy.value=true;
 try{const value=await props.parameterPort.read(selectedProduct.value.productId,Object.values(location.value).filter((id):id is string=>id!==null));if(ticket!==parameterEpoch)return;parameters.value=value;
  profileId.value=profiles.value.some(r=>r.parameterId===previous)?previous:profiles.value.length===1?profiles.value[0]!.parameterId:'';
  if(!profiles.value.length)parameterError.value='此风机暂无配套塔高参数，请选择其他产品或更新数据。';
 }catch{if(ticket===parameterEpoch)parameterError.value='风机参数暂时无法读取，请检查连接或更新数据后重试。';}finally{if(ticket===parameterEpoch)parameterBusy.value=false;}
},{immediate:true});
watch(()=>[props.loadPort,props.countryCode,props.workingContextKey,props.businessMonth] as const,async()=>{
 const ticket=++loadEpoch;loadWorkflow.value?.close();loadWorkflow.value=null;energy.value='';loadError.value='';if(!props.loadPort)return;
 const workflow=reactive(new LoadConfigurations(props.loadPort));loadWorkflow.value=workflow;await workflow.open(props.countryCode,Number(props.businessMonth.slice(0,4)));if(ticket!==loadEpoch)workflow.close();
},{immediate:true});
watch(energyUnit,(unit,previous)=>{saveEnergyUnit(unit);try{energy.value=convertEnergy(energy.value,previous,unit);}catch{loadError.value='请输入有效的电量数值。';}},{flush:'sync'});
watch(()=>{try{return convertEnergy(energy.value,energyUnit.value,'kWh');}catch{return 'INVALID:'+energy.value;}},()=>{loadWorkflow.value?.changed();loadError.value='';});
function chooseLoad(key:string){const row=loadChoices.value.find(r=>r.key===key);loadWorkflow.value?.select(row?.source??'PLATFORM',row?.id??'');}
async function generateLoad(){const workflow=loadWorkflow.value;if(!workflow||workflow.busy)return;
 try{loadError.value='';await workflow.generate({year:Number(props.businessMonth.slice(0,4)),inputMode:'ANNUAL_ENERGY',energy:convertEnergy(energy.value,energyUnit.value,'kWh'),billingMonth:null,historyWindowStart:sourcePeriod.value.start,historyWindowEndExclusive:sourcePeriod.value.endExclusive});}
 catch{loadError.value='请核对年用电量后重试。';}
}
async function readDefaults(refresh=false){const ticket=++defaultEpoch,port=props.defaultPort;if(!port)return;defaultBusy.value=true;defaultNotice.value='';
 try{const record=parseSimulationPreviewDefaults(await port.read(refresh),'WIND');if(ticket!==defaultEpoch||port!==props.defaultPort)return;
  if(record){for(const [key,target,percent] of [['ratedCapacityKva',capacity,false],['safetyRatio',safety,true],['generationUtilizationRatio',utilization,true]] as const){
   if(!touched.has(key)&&Object.hasOwn(record.defaults,key)){const value=record.defaults[key];target.value=value==null?'':percent?ratioToPercent(value as string):value as string;}}
  }if(refresh)defaultNotice.value='默认设置已更新。';
 }catch{if(ticket===defaultEpoch)defaultNotice.value='默认设置暂时无法读取，已填写的内容保持不变。';}finally{if(ticket===defaultEpoch)defaultBusy.value=false;}
}
watch(()=>[props.defaultPort,props.countryCode,props.workingContextKey] as const,()=>{touched.clear();capacity.value='';safety.value='';utilization.value='80';void readDefaults();},{immediate:true});
watch(()=>[props.workingContextKey,props.countryCode,props.professionalPort,props.parameterPort,sceneId.value,selectedProduct.value,province.value,city.value,county.value,profileId.value,capacity.value,safety.value,utilization.value,loadWorkflow.value?.result] as const,invalidate,{deep:true,flush:'sync'});
async function calculate(){
 if(busy.value)return;const load=loadWorkflow.value?.result,product=selectedProduct.value,actual=index.value,weather=props.weatherPort,params=props.parameterPort,professional=props.professionalPort;
 if(!load){error.value='请先生成负荷预览。';return;}if(!product||!sceneId.value){error.value='请选择场景和风机。';return;}
 if(!actual||!province.value||!weather||!params||!professional?.wind){error.value='请选择地区并检查连接后重试。';return;}
 if(!profileId.value){error.value='请选择塔高。';return;}
 const ticket=++previewEpoch;busy.value=true;error.value='';result.value=null;
 try{const selected=JSON.parse(JSON.stringify({countryCode:props.countryCode,period:period.value,load:mapSceneLoadToPeriod(load,sourcePeriod.value,period.value),index:actual,
  location:location.value,product,profileParameterId:profileId.value,generationUtilizationRatio:percentToRatio(utilization.value),transformer:{ratedCapacityKva:capacity.value||null,safetyRatio:safety.value?percentToRatio(safety.value):null}}));
  const adopted=await selectProjectWeather(weather,selected.index,{countryCode:props.countryCode,...selected.location},weather.seats);if(ticket!==previewEpoch)return;
  const reference='reference' in adopted?adopted.reference:adopted;
  const value=await previewSceneWind({...selected,weather:reference},weather,params,professional);if(ticket===previewEpoch)result.value=value;
 }catch(reason){if(ticket===previewEpoch){const code=String(reason);error.value=code.includes('WEATHER_SEAT_UNAVAILABLE')?'暂时取不到这个地区政府所在区县的风速数据。请直接选择区县，或检查网络后重试。':code.includes('REGIONAL_PARAMETER_MISSING')?'此地区暂无风切变参数，请更新数据或选择已维护的地区。':code.includes('RESOURCE')||code.includes('WEATHER')?'所选地区风速数据不完整，请更新数据后重试。':code.includes('HEIGHT')?'请选择塔高。':code.includes('REFERENCE')?'风机参数已变化，请重新选择产品并更新数据。':'测算未完成，请核对地区、机型、塔高及数值后重试。';}}
 finally{if(ticket===previewEpoch)busy.value=false;}
}
const status=(value:string)=>({TARGET_NOT_REACHABLE:'无法达到该消纳率',GENERATION_RESOURCE_EMPTY:'暂无有效发电量',TRANSFORMER_LIMIT_MISSING:'未填写变压器参数'}[value]??'可用');
function number(value:string|null){if(value===null)return '-';const [w,f='']=value.split('.');return w+(f?'.'+f.slice(0,4).replace(/0+$/,''):'');}
function percent(value:string|null){return value===null?'-':number(ratioToPercent(value))+'%';}
onBeforeUnmount(()=>{++indexEpoch;++sceneEpoch;++productEpoch;++parameterEpoch;++loadEpoch;++defaultEpoch;++previewEpoch;loadWorkflow.value?.close();});
</script>
<template>
 <section class="wind-preview" aria-label="风电档位测算">
  <div class="fields"><label>国家／地区<select :value="countryCode" @change="emit('countryChange',($event.target as HTMLSelectElement).value)"><option value="CN">中国</option><option value="VN">越南</option></select></label>
   <label>省级区域<select data-wind-province v-model="province"><option value="">请选择省级区域</option><option v-for="r in provinces" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
   <label>市<select v-model="city" :disabled="!province"><option value="">全部市</option><option v-for="r in cities" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label>
   <label>区县<select v-model="county" :disabled="!province"><option value="">全部区县</option><option v-for="r in counties" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label></div>
  <p v-if="locationError" role="alert">{{locationError}}</p>
  <div class="fields"><label>负荷配置<select :value="loadChoice" @change="chooseLoad(($event.target as HTMLSelectElement).value)"><option value="">请选择配置</option><option v-for="r in loadChoices" :key="r.key" :value="r.key">{{r.name}}</option></select></label>
   <label>年用电量<span class="unit-input"><input data-wind-energy v-model="energy" inputmode="decimal" /><select v-model="energyUnit" aria-label="电量单位"><option>万kWh</option><option>kWh</option></select></span></label>
   <p class="period">测算期间：{{period.start}} 至 {{period.endExclusive}}（不含）</p>
   <button data-wind-load type="button" :disabled="!loadWorkflow?.current||loadWorkflow.busy" @click="generateLoad">{{loadWorkflow?.busy?'正在生成…':'生成负荷预览'}}</button></div>
  <p v-if="loadError||loadWorkflow?.error" role="alert">{{loadError||loadWorkflow?.error}}</p><p v-if="loadWorkflow?.result" role="status">已生成 {{loadWorkflow.result.hours.length}} 小时负荷预览</p>
  <div class="fields"><label>应用分类<select v-model="primaryClass"><option>户用</option><option>工商业</option><option>集中式</option></select></label><label>场景来源<select v-model="source"><option value="PLATFORM">平台场景</option><option value="PERSONAL">我的场景</option></select></label>
   <label>应用场景<select data-wind-scene v-model="sceneId" :disabled="sceneBusy"><option value="">请选择场景</option><option v-for="r in scenes" :key="r.configurationId" :value="r.configurationId">{{sceneDraft(r).reference.name}}</option></select></label>
   <label>风机<select data-wind-product v-model="productId" :disabled="sceneBusy"><option value="">请选择风机</option><option v-for="r in products" :key="r.productId" :value="r.productId">{{r.draft.name}} {{r.draft.model}}</option></select></label>
   <label>塔高<select data-wind-height v-model="profileId" :disabled="parameterBusy"><option value="">请选择塔高</option><option v-for="r in profiles" :key="r.parameterId" :value="r.parameterId">{{(r.configuration as WindProfile).hubHeightM}} m</option></select></label></div>
  <p v-if="sceneBusy||parameterBusy" role="status">正在读取风机配置…</p><p v-if="sceneError||parameterError" role="alert">{{sceneError||parameterError}}</p>
  <p v-if="selectedProfile?.hubHeightStatus==='APPROXIMATE_SOURCE_HEIGHT'">当前塔高为资料中的近似值。</p>
  <div class="fields"><label>变压器容量<span class="unit-input"><input data-wind-transformer v-model="capacity" inputmode="decimal" @input="touched.add('ratedCapacityKva')" /><span>kVA</span></span></label>
   <label>变压器可用比例<span class="unit-input"><input v-model="safety" inputmode="decimal" @input="touched.add('safetyRatio')" /><span>%</span></span></label>
   <label>发电利用率<span class="unit-input"><input data-wind-utilization v-model="utilization" inputmode="decimal" @input="touched.add('generationUtilizationRatio')" /><span>%</span></span></label></div>
  <div class="actions"><button v-if="defaultPort" data-wind-default-refresh type="button" :disabled="defaultBusy" @click="readDefaults(true)">{{defaultBusy?'更新中…':'更新默认设置'}}</button><button data-wind-calculate type="button" :disabled="busy||parameterBusy" :aria-busy="busy" @click="calculate">{{busy?'正在测算…':'测算风电档位'}}</button></div>
  <p v-if="defaultNotice" role="status">{{defaultNotice}}</p><p v-if="error" role="alert">{{error}}</p>
  <p v-if="result?.missingFlags.some(Boolean)" role="status" data-wind-resource-warning>风速有 {{result.missingFlags.filter(Boolean).length}} 个时点缺少观测值，本次按0计算。</p>
  <div v-if="result" class="table-wrap"><table><caption>风电档位</caption><thead><tr><th scope="col">档位</th><th scope="col">容量（kW）</th><th scope="col">等效台数</th><th scope="col">消纳率</th><th scope="col">相邻整数方案</th></tr></thead><tbody>
   <tr v-for="(r,i) in result.tiers" :key="r.kind"><th scope="row">{{i<5?`${90-i*10}%消纳`:'变压器容量'}}</th><td>{{number(r.capacityKw)}}</td><td>{{number(r.equivalentTurbineCount)}}</td><td>{{percent(r.actualConsumptionRatio)}}</td>
    <td><template v-if="r.status==='SUCCESS'"><p v-for="c in r.integerCandidates" :key="c.turbineCount">{{c.turbineCount}} 台 · {{number(c.capacityKw)}} kW · 消纳率 {{percent(c.actualConsumptionRatio)}}<span v-if="c.meetsTarget!==null"> · {{c.meetsTarget?'达到目标':'未达到目标'}}</span><span v-if="c.withinTransformer!==null"> · {{c.withinTransformer?'变压器允许':'超出变压器容量'}}</span></p></template><template v-else>{{status(r.status)}}</template></td></tr>
  </tbody></table></div>
 </section>
</template>
<style scoped>
.wind-preview{display:grid;gap:1.25rem;color:var(--approved-ink)}.fields{display:flex;flex-wrap:wrap;align-items:end;gap:1rem}.fields>label{display:grid;gap:.5rem;flex:1 1 12rem;min-width:0}.unit-input{display:flex;align-items:center;gap:.5rem}.unit-input input{width:100%}.period{flex:1 1 18rem;align-self:center}.actions{display:flex;flex-wrap:wrap;gap:.75rem;justify-content:flex-end}button,input,select{font:inherit;color:inherit;min-width:0;border:1px solid var(--approved-line);border-radius:.6rem;padding:.75rem 1rem;background:var(--approved-paper)}button{cursor:pointer}button:disabled,select:disabled{cursor:default;opacity:.6}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--approved-blue);outline-offset:2px}[data-wind-calculate]{background:var(--approved-blue);color:var(--approved-paper)}p{margin:0}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse}caption{text-align:left;font-weight:600;margin-bottom:.75rem}th,td{border:1px solid var(--approved-line);padding:.75rem;text-align:center}th{background:var(--approved-paper)}td p{white-space:nowrap}
</style>
