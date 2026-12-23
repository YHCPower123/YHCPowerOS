<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import ModelEconomicDefaultsEditor from './ModelEconomicDefaultsEditor.vue';
import schema from '../../../../../contracts/coupled-parameter-suite/v1/schema.json';
import {mergeSuiteDefaults,copySuiteValue,type SuiteGroup} from '../../api/coupledParameterSuites';
import {economicGet,economicSet,economicDisplay,economicInput,type EconomicField,type EconomicProfiles,type EconomicProjectType,type PreviewModel} from '../../api/systemSettings';
const props=defineProps<{model:PreviewModel;projectType:EconomicProjectType;group:SuiteGroup;source:Record<string,unknown>;changes:Record<string,unknown>;disabled?:boolean}>();
const emit=defineEmits<{(e:'update:changes',value:Record<string,unknown>):void}>();
const value=computed(()=>mergeSuiteDefaults(props.source,props.changes)),economic=ref<EconomicProfiles>({});
watch(value,v=>economic.value=copySuiteValue(v.economicProfiles??{}) as EconomicProfiles,{immediate:true});
const names:Record<string,string>={chargingStrategy:'充电策略',householdVoltageV:'户用电压等级',roof:'屋面类型',availableAreaM2:'可用面积',ratedCapacityKva:'参考变压器容量',safetyRatio:'变压器安全比例',areaUtilizationRatio:'面积利用率',projectionFactor:'投影系数',totalEfficiencyRatio:'综合发电利用率',installationMode:'安装方式',tiltDeg:'倾角',azimuthDeg:'方位角',groundAlbedo:'地面反射率',modulesPerString:'每串组件数量',dcLengthM:'直流线缆单程长度',acLengthM:'交流线缆单程长度',powerFactor:'功率因数',operatingYears:'运营年限',replacementMode:'换芯方式',sohThreshold:'换芯健康度阈值',confidenceRatio:'置信水平',minSoc:'最低电量',maxSoc:'最高电量',initialSoc:'初始电量',soh:'首年电池健康度',chargeEfficiency:'设备充电效率',dischargeEfficiency:'设备放电效率',dischargeLoadReserveKw:'放电负荷余量',minimumSpreadMode:'最低套利价差设置',minimumSpreadCnyPerKwh:'有效最低套利价差',equipmentOverrides:'设备覆盖参数',generationUtilizationRatio:'综合发电利用率',formalProfiles:'风电运行参数',annualDegradationRatio:'年度衰减率',strategy:'运行策略',auxiliaryEnabled:'计入辅助用电',auxiliaryPowerKw:'辅助功率',importLimitKw:'进口功率',connectionSource:'接入依据',sceneProfiles:'场景参数',equipmentProfiles:'设备参数',averageDailySessions:'历史日均车次',averageDailySessionsPerPile:'日均单桩充电次数',averageRequestedEnergyKwhPerSession:'单车平均充电量',weekdayDemandWeights:'工作日需求曲线（24小时）',weekendDemandWeights:'休息日需求曲线（24小时）',weekdayAvailability:'工作日可用曲线（24小时）',weekendAvailability:'休息日可用曲线（24小时）',equivalentEfficiency:'等效效率',effectivePowerRatio:'有效功率比例',availability:'可用率',fuelSupplyMode:'供油方式',minStableLoadRatio:'最低稳定出力比例',maxOutputRatio:'最高出力比例',capacityDerateFactor:'容量修正系数',availabilityFactor:'可用系数',reserveRatio:'备用比例',fuelSlopeLPerKwh:'发电耗油系数',fuelInterceptLPerHourPerOnlineUnit:'在线空载耗油',startupFuelLPerStart:'单次启动耗油',criticalLoadRatio:'关键负荷比例',peakShavingLimitKw:'削峰限制',initialOnlineUnits:'初始在线台数',source:'参数依据',configurationVersion:'版本',ratedEnergyKwh:'额定电量',ratedChargePowerKw:'额定充电功率',ratedDischargePowerKw:'额定放电功率',mode:'取值方式',PRODUCT:'按产品',PREVIEW_OVERRIDE:'本次覆盖',value:'明确值'};
const options:Record<string,string>={AUTO:'按项目选择默认',RENEWABLE_FIRST:'新能源电力优先',ARBITRAGE_FIRST:'峰谷套利优先',VPP_FIRST:'虚拟电厂优先',FLAT:'平屋面',SLOPED:'斜屋面',COLOR_STEEL:'彩钢瓦',CUSTOM:'自定义',BALANCED:'均衡',ROOF:'屋面',SOH_THRESHOLD:'达到健康度阈值更换',CUMULATIVE_EFC:'循环寿命到期更换',REFERENCE_RATIO:'区域价格比例参考',EXPLICIT_AMOUNT:'明确金额',IMMEDIATE:'即时充电',LOW_PRICE_FIRST:'低价优先',PEAK_SHAVING:'削峰',EMERGENCY_BACKUP:'应急备用',CONTINUOUS:'连续供油'};
const sceneKeys=new Set(['householdVoltageV','roof','availableAreaM2','ratedCapacityKva','safetyRatio','installationMode','modulesPerString','equipmentOverrides','strategy','importLimitKw','sceneProfiles','equipmentProfiles','connectionSource','fuelSupplyMode']);
const ratios=new Set(['safetyRatio','areaUtilizationRatio','totalEfficiencyRatio','groundAlbedo','powerFactor','sohThreshold','confidenceRatio','minSoc','maxSoc','initialSoc','soh','chargeEfficiency','dischargeEfficiency','generationUtilizationRatio','annualDegradationRatio','equivalentEfficiency','effectivePowerRatio','availability','minStableLoadRatio','maxOutputRatio','capacityDerateFactor','availabilityFactor','reserveRatio','criticalLoadRatio']);
const units:Record<string,string>={availableAreaM2:'m²',ratedCapacityKva:'kVA',tiltDeg:'°',azimuthDeg:'°',dcLengthM:'m',acLengthM:'m',dischargeLoadReserveKw:'kW',minimumSpreadCnyPerKwh:'元/kWh',importLimitKw:'kW',auxiliaryPowerKw:'kW',operatingYears:'年',ratedEnergyKwh:'kWh',ratedChargePowerKw:'kW',ratedDischargePowerKw:'kW',averageDailySessionsPerPile:'次/日/桩',averageRequestedEnergyKwhPerSession:'kWh/车',fuelSlopeLPerKwh:'L/kWh',fuelInterceptLPerHourPerOnlineUnit:'L/小时·台',startupFuelLPerStart:'L/次'};
type Field={path:string;label:string;schema:any;ratio:boolean;unit:string};
function read(root:Record<string,unknown>,path:string):unknown{return path.split('.').reduce<unknown>((v,k)=>v&&typeof v==='object'?(v as Record<string,unknown>)[k]:undefined,root);}
function definition(raw:any):any{if(raw.$ref)return definition((schema.$defs as any)[raw.$ref.split('/').at(-1)]);if(raw.anyOf)return definition(raw.anyOf.find((v:any)=>v.type!=='null'));return raw;}
const fields=computed(()=>{
 const out:Field[]=[];
 function visit(raw:any,path:string,prefix:string){
  const s=definition(raw),key=path.split('.').at(-1)!;
  if(s.type==='object'){
   const keys=s.properties?Object.keys(s.properties):path.endsWith('formalProfiles')?[props.projectType]:Object.keys((read(value.value,path)??{}) as object);
   for(const child of keys)visit(s.properties?.[child]??s.additionalProperties,path+'.'+child,prefix+(names[key]?names[key]+' · ':'')+(child===props.projectType?'':s.properties?'':child+' · '));
  }else out.push({path,label:prefix+(names[key]??key),schema:s,ratio:ratios.has(key),unit:ratios.has(key)?'%':units[key]??''});
 }
 const root=(schema.$defs as any)[props.model+'Defaults'];
 for(const [key,s] of Object.entries(root.properties)){
  if(key==='economicProfiles')continue;
  if((props.group==='SCENE')!==sceneKeys.has(key)||!['SCENE','OPERATION'].includes(props.group))continue;
  visit(s,key,'');
 }
 return out;
});
function display(field:Field,v:unknown){if(v===undefined||v===null)return '';if(field.schema.type==='array')return (v as string[]).join(', ');return field.ratio?economicDisplay(v,true):String(v);}
function update(path:string,v:unknown){
 const patch=copySuiteValue(props.changes);economicSet(patch,path,v);emit('update:changes',patch);
}
function edit(field:Field,event:Event){
 const text=(event.target as HTMLInputElement).value;
 let v:unknown=text===''?null:field.schema.type==='array'?text.split(',').map(v=>v.trim()):field.schema.type==='boolean'?text==='true':field.schema.type==='integer'?Number(text):field.ratio?economicInput(text,{kind:'ratio'} as EconomicField):text;
 update(field.path,v);
}
function reset(path:string){
 const patch=copySuiteValue(props.changes),parts=path.split('.');let node=patch;
 for(const key of parts.slice(0,-1)){if(!node[key]||typeof node[key]!=='object')return;node=node[key] as Record<string,unknown>;}
 delete node[parts.at(-1)!];emit('update:changes',patch);
}
const groups=computed(()=>props.group==='OPERATION'?['projection','expense']:props.group==='FINANCE'?['financing','taxParameters']:props.group==='REFERENCE'?['income','carbon']:[]);
function economicEdit(type:EconomicProjectType,path:string){update('economicProfiles.'+type+'.'+path,economicGet(economic.value[type]??{},path));}
</script>
<template>
 <section class="coupled-model-fields">
  <p>没有单独设置的项目使用原来的默认参数。</p>
  <div class="fields"><label v-for="field in fields" :key="field.path">{{field.label}} <span v-if="field.unit">{{field.unit}}</span>
   <select v-if="field.schema.enum||field.schema.type==='boolean'" :data-suite-field="field.path" :disabled="disabled" :value="read(changes,field.path)===undefined?'INHERIT':display(field,read(changes,field.path))" @change="($event.target as HTMLSelectElement).value==='INHERIT'?reset(field.path):edit(field,$event)">
    <option value="INHERIT">默认：{{display(field,read(source,field.path))||'未设置'}}</option><option value="">明确留空</option>
    <template v-if="field.schema.type==='boolean'"><option value="true">是</option><option value="false">否</option></template><option v-for="v in field.schema.enum" v-else :key="v" :value="v">{{options[v]??names[v]??v}}</option>
   </select>
   <input v-else :data-suite-field="field.path" :disabled="disabled" :value="display(field,read(changes,field.path))" :placeholder="'沿用：'+(display(field,read(source,field.path))||'未设置')" @input="edit(field,$event)">
   <button v-if="read(changes,field.path)!==undefined" type="button" :disabled="disabled" @click="reset(field.path)">使用默认</button>
  </label></div>
  <p v-if="group==='REFERENCE'">机制电价、交易参考价、碳因子和储能收益按项目所在地区自动读取。</p>
  <ModelEconomicDefaultsEditor v-if="groups.length" v-model="economic" :model="model" :project-types="[projectType]" :groups="groups" embedded preserve-input coupled :disabled="disabled" @field-edit="economicEdit"/>
 </section>
</template>
<style scoped>
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem}label{display:flex;flex-direction:column;gap:.4rem}input,select,button{font:inherit;min-height:2.75rem;padding:.5rem;color:var(--yhc-text);background:var(--yhc-surface);border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control)}p{color:var(--yhc-text-muted);line-height:1.6}button{cursor:pointer}:is(input,select,button):focus-visible{outline:3px solid var(--yhc-focus-color);outline-offset:2px}
</style>
