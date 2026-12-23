<script setup lang="ts">
import {computed,onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import {productApi,type ProductRecord,type SceneAdminRow,type SceneConfigurationRecord} from '../../api/products';
import {scenePreviewApi,futureScenePeriod,mapSceneLoadToPeriod,type SceneLocationOptions,type SceneWindPreviewInputs,type SceneWindPreviewResult} from '../../api/scenePreview';
import {windParametersApi,type PublishedWindParameter} from '../../api/windParameters';
import {listLoadConfigurations,previewLoadPolicy,rollingLoadWindow,type ConfigurationCatalog,type LoadPreviewRequest,type LoadPreviewResult} from '../../api/loadPolicy';
import {fetchSimulationPreviewDefaults,saveSimulationPreviewDefaults,type SimulationPreviewDefaults} from '../../api/systemSettings';
import {convertEnergy,readEnergyUnit,saveEnergyUnit,type EnergyUnit} from '../../api/energyUnit';
import {percentToRatio} from './previewUnits';
import WindParameterManager from './WindParameterManager.vue';
const props=defineProps<{country:'CN'|'VN';businessMonth:string}>();
const emit=defineEmits<{countryChange:[country:'CN'|'VN']}>();
const index=shallowRef<SceneLocationOptions|null>(null),province=ref(''),city=ref(''),county=ref(''),readError=ref('');
const provinces=computed(()=>index.value?.regions.filter(r=>r.level==='PROVINCE')??[]),cities=computed(()=>index.value?.regions.filter(r=>r.level==='CITY'&&r.parentRegionObjectId===province.value)??[]),counties=computed(()=>index.value?.regions.filter(r=>r.level==='COUNTY'&&r.parentRegionObjectId===(city.value||province.value))??[]);
const primaryClass=ref('工商业'),scenes=shallowRef<SceneAdminRow[]>([]),sceneId=ref(''),configuration=shallowRef<SceneConfigurationRecord|null>(null),products=shallowRef<ProductRecord[]>([]),productId=ref(''),sceneError=ref('');
const product=computed(()=>products.value.find(r=>r.productId===productId.value)??null);
const records=shallowRef<PublishedWindParameter[]>([]),profileId=ref(''),parameterError=ref('');
const profiles=computed(()=>records.value.filter(r=>r.configuration.kind==='PROFILE'&&r.configuration.productId===productId.value&&r.configuration.productConfigurationVersion===product.value?.configurationVersion));
const loads=shallowRef<ConfigurationCatalog|null>(null),loadId=ref(''),energy=ref(''),unit=ref<EnergyUnit>(readEnergyUnit()),generatedLoad=shallowRef<LoadPreviewResult|null>(null),loadBusy=ref(false),loadError=ref('');
const publishedLoads=computed(()=>loads.value?.items.filter(r=>r.current.status==='PUBLISHED')??[]);
const window=computed(()=>rollingLoadWindow(new Date(Number(props.businessMonth.slice(0,4)),Number(props.businessMonth.slice(5))-1,1))),sourcePeriod=computed(()=>({start:window.value.historyWindowStart,endExclusive:window.value.historyWindowEndExclusive})),period=computed(()=>futureScenePeriod(props.businessMonth));
const transformer=ref(''),safety=ref(''),utilization=ref('80'),defaults=shallowRef<SimulationPreviewDefaults|null>(null),defaultBusy=ref(false),defaultNotice=ref('');
const defaultTouched=new Set<string>();const showManager=ref(false),result=shallowRef<SceneWindPreviewResult|null>(null),busy=ref(false),error=ref('');
type DefaultField='ratedCapacityKva'|'safetyRatio'|'generationUtilizationRatio';
const defaultEdits:Record<DefaultField,number>={ratedCapacityKva:0,safetyRatio:0,generationUtilizationRatio:0};
function editDefault(key:DefaultField){++defaultEdits[key];defaultTouched.add(key);}
let readEpoch=0,sceneEpoch=0,productEpoch=0,parameterEpoch=0,loadEpoch=0,defaultEpoch=0,previewEpoch=0,controller:AbortController|null=null;
function ratioPercent(v:string){const [w,f='']=v.split('.'),scale=10n**24n,n=(BigInt(w!)*scale+BigInt(f.padEnd(24,'0')))*100n,tail=(n%scale).toString().padStart(24,'0').replace(/0+$/,'');return (n/scale).toString()+(tail?'.'+tail:'');}
function invalidate(){++previewEpoch;controller?.abort();controller=null;result.value=null;busy.value=false;error.value='';}
async function readDefaults(){const ticket=++defaultEpoch;defaultBusy.value=true;defaultNotice.value='';try{const value=await fetchSimulationPreviewDefaults('WIND');if(ticket!==defaultEpoch)return;defaults.value=value;
  for(const [key,target,percentage] of [['ratedCapacityKva',transformer,false],['safetyRatio',safety,true],['generationUtilizationRatio',utilization,true]] as const){if(!defaultTouched.has(key)&&Object.hasOwn(value.defaults,key)){const v=value.defaults[key];target.value=v==null?'':percentage?ratioPercent(v as string):v as string;}}
 }catch{if(ticket===defaultEpoch)defaultNotice.value='默认设置暂时无法读取；当前输入保持不变。';}finally{if(ticket===defaultEpoch)defaultBusy.value=false;}}
async function saveDefaults(){if(!defaults.value||defaultBusy.value)return;const ticket=++defaultEpoch;defaultBusy.value=true;defaultNotice.value='';
 const submittedEdits={...defaultEdits};
 try{const values={ratedCapacityKva:transformer.value||null,safetyRatio:safety.value?percentToRatio(safety.value):null,generationUtilizationRatio:percentToRatio(utilization.value)};
  const value=await saveSimulationPreviewDefaults(defaults.value,values);if(ticket===defaultEpoch){defaults.value=value;for(const key of Object.keys(submittedEdits) as DefaultField[]){if(defaultEdits[key]===submittedEdits[key])defaultTouched.delete(key);}defaultNotice.value='默认设置已保存。';}
 }catch(reason){if(ticket===defaultEpoch)defaultNotice.value=reason instanceof Error?reason.message:'默认设置未保存。';}finally{if(ticket===defaultEpoch)defaultBusy.value=false;}}
watch(()=>[props.country,props.businessMonth] as const,async()=>{
 const ticket=++readEpoch;++loadEpoch;index.value=null;loads.value=null;province.value='';city.value='';county.value='';loadId.value='';generatedLoad.value=null;readError.value='';defaultTouched.clear();transformer.value='';safety.value='';utilization.value='80';defaults.value=null;void readDefaults();
 try{const [geo,value]=await Promise.all([scenePreviewApi(props.country).locations(props.businessMonth),listLoadConfigurations(props.country)]);if(ticket===readEpoch){index.value=geo;loads.value=value;loadId.value=value.systemDefaultId??'';}}
 catch{if(ticket===readEpoch)readError.value='地区或负荷配置暂时无法读取，请检查连接后重试。';}
},{immediate:true});
watch(()=>[props.country,primaryClass.value] as const,async()=>{
 const ticket=++sceneEpoch;++productEpoch;scenes.value=[];sceneId.value='';configuration.value=null;products.value=[];productId.value='';sceneError.value='';
 try{const rows:SceneAdminRow[]=[];let total:number|null=null;while(true){const page=await productApi(props.country).sceneConfigurations({modelCode:'WIND',primaryClass:primaryClass.value,ownership:'PLATFORM',status:'PUBLISHED',limit:50,offset:rows.length});if(ticket!==sceneEpoch)return;
   if(page.total>1000||total!==null&&total!==page.total||!page.items.length&&rows.length<page.total||page.items.some(r=>r.ownership!=='PLATFORM'||r.status!=='PUBLISHED'||r.reference.modelCode!=='WIND'||r.reference.primaryClass!==primaryClass.value))throw Error();total=page.total;rows.push(...page.items);if(rows.length>=total)break;}if(ticket===sceneEpoch)scenes.value=rows;
 }catch{if(ticket===sceneEpoch)sceneError.value='风电场景暂时无法读取，请重试。';}
},{immediate:true});
watch(sceneId,async()=>{const ticket=++productEpoch;configuration.value=null;products.value=[];productId.value='';if(!sceneId.value)return;
 try{const value=await productApi(props.country).sceneConfiguration(sceneId.value),current=value.current;if(!current||current.status!=='PUBLISHED'||current.ownership!=='PLATFORM'||current.reference.modelCode!=='WIND')throw Error();
  const rows:ProductRecord[]=[];for(const ref of current.roles.WIND??[]){if(ref.ownership!=='PLATFORM'||ref.ownerUserId!==null)throw Error();const value=await productApi(props.country).details(ref.productId);if(ticket!==productEpoch)return;const actual=value.current;if(!actual||actual.productId!==ref.productId||actual.status!=='PUBLISHED'||actual.draft.category!=='WIND')throw Error();rows.push(actual);}if(ticket===productEpoch){configuration.value=current;products.value=rows;}
 }catch{if(ticket===productEpoch)sceneError.value='所选场景的风机暂时无法读取，请重试。';}});
watch(()=>[props.country,product.value] as const,async()=>{const ticket=++parameterEpoch;records.value=[];profileId.value='';parameterError.value='';if(!product.value)return;
 try{const rows=await windParametersApi(props.country).published();if(ticket!==parameterEpoch)return;records.value=rows;profileId.value=profiles.value.length===1?profiles.value[0]!.parameterId:'';if(!profiles.value.length)parameterError.value='此风机暂无配套塔高参数，请先维护参数。';}
 catch{if(ticket===parameterEpoch)parameterError.value='风机配套参数暂时无法读取，请重试。';}});
watch(province,()=>{city.value='';county.value='';},{flush:'sync'});watch(city,()=>{county.value='';},{flush:'sync'});
function loadRequest():LoadPreviewRequest|null{const value=publishedLoads.value.find(r=>r.policyId===loadId.value)?.current;if(!value?.policySnapshot||!value.defaultParameters)return null;
 const {policyId:_,policyVersion:__,...policy}=value.policySnapshot;try{return {draft:{policy,defaultParameters:JSON.parse(JSON.stringify(value.defaultParameters))},year:Number(props.businessMonth.slice(0,4)),inputMode:'ANNUAL_ENERGY',energy:convertEnergy(energy.value,unit.value,'kWh'),billingMonth:null,historyWindowStart:sourcePeriod.value.start,historyWindowEndExclusive:sourcePeriod.value.endExclusive};}catch{return null;}}
const loadSignature=computed(()=>JSON.stringify([props.country,loadRequest()]));
watch(unit,(value,previous)=>{saveEnergyUnit(value);try{energy.value=convertEnergy(energy.value,previous,value);}catch{loadError.value='请输入有效的电量。';}},{flush:'sync'});
watch(loadSignature,()=>{++loadEpoch;generatedLoad.value=null;loadBusy.value=false;loadError.value='';},{flush:'post'});
async function generateLoad(){const request=loadRequest();if(loadBusy.value||!request){loadError.value='请选择负荷配置并填写有效电量。';return;}const ticket=++loadEpoch,signature=loadSignature.value;loadBusy.value=true;generatedLoad.value=null;
 try{const value=await previewLoadPolicy(props.country,request);if(ticket===loadEpoch&&signature===loadSignature.value)generatedLoad.value=value;}catch{if(ticket===loadEpoch)loadError.value='负荷预览未完成，请核对配置和电量后重试。';}finally{if(ticket===loadEpoch)loadBusy.value=false;}}
watch(()=>[props.country,props.businessMonth,sceneId.value,product.value,province.value,city.value,county.value,profileId.value,transformer.value,safety.value,utilization.value,generatedLoad.value] as const,invalidate,{deep:true,flush:'sync'});
async function calculate(){if(busy.value)return;const load=generatedLoad.value,selected=product.value,scene=configuration.value,options=index.value;error.value='';result.value=null;
 if(!load){error.value='请先生成负荷预览。';return;}if(!selected||!scene||!profileId.value){error.value='请选择场景、风机和塔高。';return;}if(!options||!province.value){error.value='请选择测算地区。';return;}
 const region=options.regions.find(r=>r.regionObjectId===(county.value||city.value||province.value)),descriptors=options.resources.filter(r=>r.regionObjectId===region?.regionObjectId&&r.year===2024);
 if(!region||!['PROVINCE','CITY','COUNTY'].includes(region.level)||descriptors.length!==1){error.value='所选地区暂无可用风资源，请更新数据后重试。';return;}
 const ticket=++previewEpoch,api=scenePreviewApi(props.country),abort=new AbortController();controller=abort;busy.value=true;
 try{const inputs=JSON.parse(JSON.stringify({period:period.value,loadPreview:mapSceneLoadToPeriod(load,sourcePeriod.value,period.value),selection:{productId:selected.productId,configurationVersion:selected.configurationVersion,profileParameterId:profileId.value},
  location:{provinceObjectId:province.value,cityObjectId:city.value||null,countyObjectId:county.value||null},advanced:{generationUtilizationRatio:percentToRatio(utilization.value)},transformer:{ratedCapacityKva:transformer.value||null,safetyRatio:safety.value?percentToRatio(safety.value):null}}));
  const weather=await api.windReference(region.regionObjectId,descriptors[0]!.resourceVersion,region.level as 'PROVINCE'|'CITY'|'COUNTY',abort.signal);if(ticket!==previewEpoch)return;
  const value=await api.wind(scene.baseSceneId,{...inputs,weather} as SceneWindPreviewInputs,abort.signal);if(ticket===previewEpoch)result.value=value;
 }catch(reason){if(ticket===previewEpoch)error.value=reason instanceof Error?reason.message:'风电测算未完成，请重试。';}finally{if(ticket===previewEpoch){busy.value=false;controller=null;}}}
function number(value:string|null){if(value===null)return '-';const [w,f='']=value.split('.'),tail=f.slice(0,4).replace(/0+$/,'');return w+(tail?'.'+tail:'');}
const percentage=(value:string|null)=>value===null?'-':number(ratioPercent(value))+'%';
const status=(s:string)=>({TARGET_NOT_REACHABLE:'无法达到该消纳率',GENERATION_RESOURCE_EMPTY:'暂无有效发电量',TRANSFORMER_LIMIT_MISSING:'未填写变压器参数'}[s]??'可用');
onBeforeUnmount(()=>{++readEpoch;++sceneEpoch;++productEpoch;++parameterEpoch;++loadEpoch;++defaultEpoch;invalidate();});
</script>
<template>
 <section class="wind-preview" aria-label="风电档位测算"><div class="fields"><label>国家／地区<select :value="country" @change="emit('countryChange',($event.target as HTMLSelectElement).value as 'CN'|'VN')"><option value="CN">中国</option><option value="VN">越南</option></select></label>
  <label>省级区域<select data-wind-province v-model="province"><option value="">请选择省级区域</option><option v-for="r in provinces" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label><label>市<select v-model="city" :disabled="!province"><option value="">全部市</option><option v-for="r in cities" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label><label>区县<select v-model="county" :disabled="!province"><option value="">全部区县</option><option v-for="r in counties" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}}</option></select></label></div>
  <p v-if="readError" role="alert">{{readError}}</p>
  <div class="fields"><label>负荷配置<select data-wind-load-choice v-model="loadId"><option value="">请选择配置</option><option v-for="r in publishedLoads" :key="r.policyId" :value="r.policyId">{{r.name}}</option></select></label><label>年用电量<span class="unit-input"><input data-wind-energy v-model="energy" inputmode="decimal" /><select v-model="unit" aria-label="电量单位"><option>万kWh</option><option>kWh</option></select></span></label><p class="period">测算期间：{{period.start}} 至 {{period.endExclusive}}（不含）</p><button data-wind-load type="button" :disabled="loadBusy||!loadId" @click="generateLoad">{{loadBusy?'正在生成…':'生成负荷预览'}}</button></div>
  <p v-if="loadError" role="alert">{{loadError}}</p><p v-if="generatedLoad" role="status">已生成 {{generatedLoad.hours.length}} 小时负荷预览</p>
  <div class="fields"><label>应用分类<select v-model="primaryClass"><option>户用</option><option>工商业</option><option>集中式</option></select></label><label>应用场景<select data-wind-scene v-model="sceneId"><option value="">请选择场景</option><option v-for="r in scenes" :key="r.configurationId" :value="r.configurationId">{{r.reference.name}}</option></select></label><label>风机<select data-wind-product v-model="productId"><option value="">请选择风机</option><option v-for="r in products" :key="r.productId" :value="r.productId">{{r.draft.name}} {{r.draft.model}}</option></select></label><label>塔高<select data-wind-height v-model="profileId"><option value="">请选择塔高</option><option v-for="r in profiles" :key="r.parameterId" :value="r.parameterId">{{r.configuration.hubHeightM}} m</option></select></label></div>
  <p v-if="sceneError||parameterError" role="alert">{{sceneError||parameterError}}</p>
  <div class="fields"><label>变压器容量<span class="unit-input"><input data-wind-transformer v-model="transformer" inputmode="decimal" @input="editDefault('ratedCapacityKva')" /><span>kVA</span></span></label><label>变压器可用比例<span class="unit-input"><input data-wind-safety v-model="safety" inputmode="decimal" @input="editDefault('safetyRatio')" /><span>%</span></span></label><label>发电利用率<span class="unit-input"><input data-wind-utilization v-model="utilization" inputmode="decimal" @input="editDefault('generationUtilizationRatio')" /><span>%</span></span></label></div>
  <div class="actions"><button data-wind-calculate type="button" :disabled="busy" :aria-busy="busy" @click="calculate">{{busy?'正在测算…':'测算风电档位'}}</button><button data-wind-default-save type="button" :disabled="defaultBusy||!defaults" @click="saveDefaults">保存为默认设置</button><button type="button" :disabled="defaultBusy" @click="readDefaults">重新读取默认设置</button></div>
  <p v-if="defaultNotice" role="status">{{defaultNotice}}</p><p v-if="error" role="alert">{{error}}</p>
  <p v-if="result?.missingFlags.some(Boolean)" role="status" data-wind-resource-warning>风速有 {{result.missingFlags.filter(Boolean).length}} 个小时没有数据，按 0 计算。</p>
  <div v-if="result" class="table-wrap"><table><caption>风电档位</caption><thead><tr><th scope="col">档位</th><th scope="col">容量（kW）</th><th scope="col">等效台数</th><th scope="col">消纳率</th><th scope="col">相邻整数方案</th></tr></thead><tbody><tr v-for="(r,i) in result.tiers" :key="r.kind"><th scope="row">{{i<5?`${90-i*10}%消纳`:'变压器容量'}}</th><td>{{number(r.capacityKw)}}</td><td>{{number(r.equivalentTurbineCount)}}</td><td>{{percentage(r.actualConsumptionRatio)}}</td><td><template v-if="r.status==='SUCCESS'"><p v-for="c in r.integerCandidates" :key="c.turbineCount">{{c.turbineCount}} 台 · {{number(c.capacityKw)}} kW · 消纳率 {{percentage(c.actualConsumptionRatio)}}<span v-if="c.meetsTarget!==null"> · {{c.meetsTarget?'达到目标':'未达到目标'}}</span><span v-if="c.withinTransformer!==null"> · {{c.withinTransformer?'变压器允许':'超出变压器容量'}}</span></p></template><template v-else>{{status(r.status)}}</template></td></tr></tbody></table></div>
  <details @toggle="showManager=($event.target as HTMLDetailsElement).open"><summary>维护风电参数</summary><WindParameterManager v-if="showManager" :country="country" :business-month="businessMonth" /></details>
 </section>
</template>
<style scoped>
.wind-preview{display:grid;gap:1.25rem;color:var(--yhc-text)}.fields{display:flex;flex-wrap:wrap;align-items:end;gap:1rem}.fields>label{display:grid;gap:.5rem;flex:1 1 12rem;min-width:0}.unit-input{display:flex;align-items:center;gap:.5rem}.unit-input input{width:100%}.period{flex:1 1 18rem;align-self:center}.actions{display:flex;gap:.75rem;flex-wrap:wrap}button,input,select{font:inherit;color:inherit;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.75rem 1rem;min-width:0;background:var(--yhc-surface)}button{cursor:pointer}button:disabled{opacity:.6;cursor:default}button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--yhc-focus-color);outline-offset:2px}[data-wind-calculate]{background:var(--yhc-blue-action);color:var(--yhc-surface)}p{margin:0}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse}caption{text-align:left;font-weight:600;margin-bottom:.75rem}th,td{border:1px solid var(--yhc-line);padding:.75rem;text-align:center}th{background:var(--yhc-table-head)}td p{white-space:nowrap}summary{cursor:pointer;padding:.75rem 0}
</style>
