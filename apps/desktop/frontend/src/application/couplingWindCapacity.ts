import {Exact} from './economicDecimal';
import {windDisplayDecimal} from './formalWindWorkflow';
import {sha256Data} from './projectWorkflow';
import {isImmutableCouplingData} from './couplingProjection';
import {couplingLoadForSimulation} from './couplingPeriods';
import {readSceneWeatherField,readSceneWindEquipment,futureScenePeriod,type SceneWindRequest} from './scenePreviewWorkflow';
import {couplingSelectedProduct,couplingProductKey,type CouplingPreparedSources,type CouplingWorkspaceInput} from './couplingCatalog';
import type {SceneWindTier} from '../infrastructure/scenePreviewBridge';
export interface CouplingWindTierPlan{version:'WIND_TIERS_PROJECT_V1';dependencySha256:string;tiers:SceneWindTier[]}
const labels:Record<string,string>={CONSUMPTION_90:'90%消纳',CONSUMPTION_80:'80%消纳',CONSUMPTION_70:'70%消纳',CONSUMPTION_60:'60%消纳',CONSUMPTION_50:'50%消纳',TRANSFORMER:'变压器容量'};
export function savedCouplingWindTier(plan:CouplingWindTierPlan|undefined,selection:unknown){
 if(!plan||plan.version!=='WIND_TIERS_PROJECT_V1'||!/^[a-f0-9]{64}$/.test(plan.dependencySha256)||!Array.isArray(plan.tiers)||plan.tiers.length!==6)return null;
 for(const [i,kind]of Object.keys(labels).entries()){const row=plan.tiers[i];if(!row||row.kind!==kind||!['SUCCESS','TARGET_NOT_REACHABLE','GENERATION_RESOURCE_EMPTY','TRANSFORMER_LIMIT_MISSING'].includes(row.status)||row.capacityKw!==null&&!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(row.capacityKw))return null;}
 const available=(r:SceneWindTier)=>r.status==='SUCCESS'&&r.capacityKw!==null&&Exact.of(r.capacityKw).compare('0')>0;
 return {selected:(selection==null?plan.tiers.slice(1):plan.tiers).find(r=>(selection==null||r.kind===selection)&&available(r))??null,options:plan.tiers.map(r=>({value:r.kind,label:labels[r.kind]+(available(r)?' · '+windDisplayDecimal(r.capacityKw)+' kW':' · 暂不可用')}))};
}
const qualified=new WeakMap<object,{load:object;climate:unknown;key:string;plan:CouplingWindTierPlan}>();
export async function prepareCouplingWindCapacity(input:CouplingWorkspaceInput,s:CouplingPreparedSources,values:Record<string,unknown>){
 const product=couplingSelectedProduct(s,'WIND',values,'productId','WIND'),weather=s.readers.weather,professional=s.readers.professional,reference=s.weatherReference;
 if(!input.load||!product||!weather||!professional?.wind||!reference||!input.common.provinceObjectId)return null;
 const parameters=s.wind[couplingProductKey(product)];if(!parameters||typeof values.profileId!=='string'||typeof values.generationUtilizationRatio!=='string')return null;
 const c=input.common,equipment=readSceneWindEquipment(product,parameters,{provinceObjectId:c.provinceObjectId!,cityObjectId:c.cityObjectId,countyObjectId:c.countyObjectId},values.profileId,values.generationUtilizationRatio);
 for(const key of ['hubHeightM','regionalCoefficient'] as const)if(typeof values[key]==='string')equipment[key]=values[key] as string;
 if(Exact.of(equipment.hubHeightM).compare('10')<=0)equipment.influenceFactor=null;
 const period=futureScenePeriod(c.businessMonth),limit=c.transformerCapacityKva&&c.transformerSafetyRatio?Exact.of(c.transformerCapacityKva).mul(c.transformerSafetyRatio).text():null;
 const smallKey=JSON.stringify([reference,parameters,product,equipment,period,limit]);const reusable=isImmutableCouplingData(input.load)&&isImmutableCouplingData(input.climate),old=qualified.get(professional);
 if(reusable&&old?.load===input.load&&old.climate===input.climate&&old.key===smallKey){s.windCapacityPlan=old.plan;return savedCouplingWindTier(old.plan,values.capacityTier);}
 const load=couplingLoadForSimulation(input.load,c.businessMonth);if(!load)return null;
 const dependencySha256=await sha256Data({smallKey,load,inputClimate:input.climate});
 const remember=(plan:CouplingWindTierPlan)=>{s.windCapacityPlan=plan;if(reusable)qualified.set(professional,{load:input.load!,climate:input.climate,key:smallKey,plan});return savedCouplingWindTier(plan,values.capacityTier);};
 if(s.windCapacityPlan?.dependencySha256===dependencySha256)return remember(s.windCapacityPlan);
 const mapped=await readSceneWeatherField(weather,reference,'wind_10m_m_s',period);
 const custom=input.climate?.series.wind_speed_m_s,missingFlags=custom?custom.map(v=>v===null):mapped.missingFlags;
 const request:SceneWindRequest={schemaVersion:1,operation:'WIND_SCENE_PREVIEW',period,loadAlgorithmVersion:'5.0.0',timestamps:load.timestamps,loadKwh:load.series.load_kw!.map(q=>q??'0'),wind:{unit:'m/s',heightM:'10',values:custom?custom.map(v=>v===null?0:Number(v)):mapped.values,missingFlags,coverage:custom?custom.map(v=>v===null?[0,1,0,1]:[1,1,1,1]):mapped.coverage},equipment,limits:{transformerLimitKw:limit}};
 const result=await professional.wind(request);return remember({version:'WIND_TIERS_PROJECT_V1',dependencySha256,tiers:result.tiers});
}
