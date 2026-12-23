<script setup lang="ts">
import type {ChartBandSource} from '../../application/chartTime';
import {modificationParameters,modificationParameter} from '../../application/projectModification';
import {calendarMonths,calendarMonthLabel} from '../../application/couplingPeriods';

import {computed,nextTick,ref,watch} from 'vue';
import WorkspacePanel from './WorkspacePanel.vue';
import ModelBadges from './ModelBadges.vue';
import CouplingKeyMetrics from './CouplingKeyMetrics.vue';
import ModelParametersEditor from './ModelParametersEditor.vue';
import ModelMoreParametersDialog from './ModelMoreParametersDialog.vue';
import HourlySeriesViews from './HourlySeriesViews.vue';
import type {CoupledKeyMetrics,CommonFinancialInput,CouplingCommon,CouplingOperatingSettings,ModelCode,CouplingParameterField,FinancialView,EvaluationParameters} from '../../application/couplingTypes';
import type {EconomicProfile} from '../../application/modelEconomicDefaults';
import type {ProjectType} from '../../application/simulationPresets';
import {bandEnergyAnalysis,effectiveBandEnergy,type BandEnergyMonth,modelLabel,energyDisplayValue,metricValue} from '../../application/couplingProjection';
import {Exact} from '../../application/economicDecimal';
import type {RenewableSiteDetails,WindSite} from '../../application/couplingSiteDetails';
import type {CouplingSizingFacts} from '../../application/couplingSizing';
const props=defineProps<{inverterNotice?:{required:number;shortfall:number|null}|null;pvAreaNotice?:{requiredAreaM2:string;shortfallM2:string}|null;emptyState?:string|undefined;drawingCapacity?:string|null;chargingFirstYear?:{deliveredKwh:string|null;incomeCny:string|null}|undefined;chargingBillPricesIncomplete?:boolean|undefined;chargingBillPricesPresent?:boolean|undefined;annualCycles?:string|null;perspective?:'INVESTOR'|'MARKET';bandSource?:ChartBandSource|null;taxBands?:Record<string,'LOW'|'MIDDLE'|'HIGH'|null|undefined>;financialRuleName?:string|undefined;common?:CouplingCommon;monthlyPowerRows?:{month:string;method:string;value:string|null;origin:string|null}[];models:readonly ModelCode[];projectType:ProjectType;siteDetails?:RenewableSiteDetails;spotNodeId?:string|null;replacementYears?:number[]|undefined;modelInputs:Partial<Record<ModelCode,Record<string,unknown>>>;physicalFields:Partial<Record<ModelCode,CouplingParameterField[]>>;economicProfiles:Partial<Record<ModelCode,EconomicProfile>>;referenceFields?:Partial<Record<ModelCode,CouplingParameterField[]>>;references?:Partial<Record<ModelCode,Record<string,unknown>>>;timestamps:string[];load:(string|null)[];climate:Record<string,(string|null)[]>;metrics:FinancialView['metrics']|null;baselineMetrics?:import('../../application/couplingTypes').IndependentFinancialMetrics;keyMetrics?:CoupledKeyMetrics|null;evaluation?:EvaluationParameters;commonFinance?:CommonFinancialInput;busy?:boolean;calculating?:boolean;loading?:boolean|undefined;energyBands?:BandEnergyMonth[];effectiveDays?:Record<string,string|null>;dailyBandHours?:Record<string,(string|null)[]>;sizingFacts?:Partial<Record<ModelCode,CouplingSizingFacts>>;generationHours?:Partial<Record<'PV'|'WIND',import('../../application/couplingTypes').KeyMetricDatum>>;referenceHours?:Partial<Record<'PV'|'WIND',string>>;investments?:Partial<Record<ModelCode,import('../../application/couplingInvestment').CouplingInvestmentDisplay>>}>();
const emit=defineEmits<{'update:perspective':[value:'INVESTOR'|'MARKET'];'project-type-change':[value:ProjectType];'site-change':[model:ModelCode,value:WindSite];'climate-field':[key:string];'model-selection':[];'energy-bill':[];'climate-import':[];'physical-change':[model:ModelCode,key:string,value:unknown];'economic-change':[model:ModelCode,profile:EconomicProfile];'reference-change':[model:ModelCode,key:string,value:unknown];'evaluation-change':[key:keyof EvaluationParameters,value:string|number|null];'common-finance-change':[value:CommonFinancialInput];'operation-change':[value:CouplingOperatingSettings]}>();
const selected=ref<ModelCode|null>(null),energy=ref<'HOURLY'|'DAILY'|'MONTHLY'>('HOURLY'),climateField=ref('ghi_w_m2'),error=ref('');
const more=ref(false);
const renewableStoragePrices=computed(()=>Object.fromEntries((['PV','WIND'] as const).filter(model=>props.models.includes(model)).map(model=>[model,typeof props.references?.[model]?.renewableStoragePriceCnyPerKwh==='string'?props.references[model]!.renewableStoragePriceCnyPerKwh:null])) as Partial<Record<'PV'|'WIND',string|null>>);
// Match the existing valuation choice; confidence-price availability does not select a tariff.
const settlementPriceLabel=computed(()=>props.projectType==='UTILITY_SCALE'||!!props.spotNodeId?'实时电价' as const:'电费单电价' as const);
watch(()=>props.models,models=>{if(selected.value===null||!models.includes(selected.value))selected.value=models[0]??null;},{immediate:true});
const climateFields=[{key:'ghi_w_m2',label:'总辐射',unit:'W/m²'},{key:'dhi_w_m2',label:'散射辐射',unit:'W/m²'},{key:'wind_speed_m_s',label:'风速',unit:'m/s'},{key:'temperature_c',label:'温度',unit:'℃'},{key:'rh_pct',label:'湿度',unit:'%'}];
watch(climateField,key=>emit('climate-field',key));
const climateChoice=computed(()=>climateFields.find(f=>f.key===climateField.value)!);
const energyRows=computed(()=>calendarMonths(props.energyBands??bandEnergyAnalysis(props.timestamps,props.load,null)));
function applyMore(value:{physical:Record<string,unknown>;economic:EconomicProfile;references:Record<string,unknown>;commonFinance:CommonFinancialInput;operation?:CouplingOperatingSettings}){
 const m=selected.value;if(!m)return;
 for(const [key,v] of Object.entries(value.physical))if(JSON.stringify(v)!==JSON.stringify(props.modelInputs[m]?.[key]))emit('physical-change',m,key,v);
 if(JSON.stringify(value.economic)!==JSON.stringify(props.economicProfiles[m]??{}))emit('economic-change',m,value.economic);
 for(const [key,v] of Object.entries(value.references))if(JSON.stringify(v)!==JSON.stringify(props.references?.[m]?.[key]))emit('reference-change',m,key,v);
 if(JSON.stringify(value.commonFinance)!==JSON.stringify(props.commonFinance??{enabled:false,values:{}}))emit('common-finance-change',value.commonFinance);
 if(value.operation&&props.common&&(['gridImportLimitKw','gridExportLimitKw','chargingIncludedInBaseLoad'] as const).some(key=>value.operation![key]!==props.common![key]))emit('operation-change',value.operation);
 more.value=false;
}
const parameterRoot=ref<HTMLElement|null>(null);
async function focusParameter(key:string){
 if(!modificationParameter(key))return false;
 const target=modificationParameters[key];
 if(target.model&&!props.models.includes(target.model))return false;
 if(target.model)selected.value=target.model;
 await nextTick();
 const field=parameterRoot.value?.querySelector<HTMLElement>(target.selector);
 if(!field)return false;
 field.scrollIntoView?.({block:'center',behavior:'instant'});field.focus({preventScroll:true});return true;
}
defineExpose({focusParameter});
</script>
<template>
 <div class="assumptions" ref="parameterRoot">
  <WorkspacePanel preview-section="key-metrics" title="关键指标"  :summary="perspective==='MARKET'?'按实际收入和支出计算，修改参数后自动更新。':'按相同的测算年限和折现率计算，修改参数后自动更新。'" :busy="busy"><template #views><div class="perspective-selector" role="group" aria-label="指标财务算法"><button v-for="p in (['INVESTOR','MARKET'] as const)" :key="p" type="button" :data-metrics-perspective="p" :aria-pressed="(perspective??'INVESTOR')===p" @click="emit('update:perspective',p)">{{p==='INVESTOR'?'资方算法':'市场算法'}}</button></div></template><slot name="metric-status"/><CouplingKeyMetrics :empty-state="emptyState" :charging-first-year="chargingFirstYear" :annual-cycles="annualCycles??null" :loading="loading" :perspective="perspective??'INVESTOR'" :model-inputs="modelInputs" :baseline-metrics="baselineMetrics??{}" :summary="keyMetrics??null" :models="models" :generation-hours="generationHours??{}" :reference-hours="referenceHours??{}" :metrics="metrics" :calculating="calculating"/><slot name="meter-bar"/></WorkspacePanel>
  <WorkspacePanel preview-section="model-assumptions" :title="selected?modelLabel(selected)+'测算参数假设':'参数假设'"><template #settings><button type="button" data-model-selection @click="emit('model-selection')">模拟内容选择</button></template><template #views><button v-for="model in models" :key="model" type="button" :data-model-tab="model" :aria-pressed="selected===model" @click="selected=model"><ModelBadges :models="[model]"/></button></template>
   <ModelParametersEditor :area-notice="selected==='PV'?pvAreaNotice??null:null" :inverter-notice="selected==='PV'?inverterNotice??null:null" :drawing-capacity="selected==='PV'?drawingCapacity??null:null" :charging-bill-prices-incomplete="chargingBillPricesIncomplete" :charging-bill-prices-present="chargingBillPricesPresent" :renewable-storage-prices="selected==='STORAGE'?renewableStoragePrices:undefined" @renewable-price-change="(model,value)=>emit('reference-change',model,'renewableStoragePriceCnyPerKwh',value)" :applied-tax-band="selected?taxBands?.[selected]:undefined" :financial-rule-name="financialRuleName" :replacement-years="replacementYears" @project-type-change="value=>emit('project-type-change',value)" :site="selected==='PV'||selected==='WIND'?siteDetails?.[selected]:undefined" @site-change="value=>emit('site-change',selected!,value)" :settlement-price-label="settlementPriceLabel" v-if="selected" :key="selected" parameter-view="MAIN" :model="selected" :project-type="projectType" :physical="modelInputs[selected]??{}" :physical-fields="physicalFields[selected]??[]" :references="references?.[selected]??{}" :reference-fields="referenceFields?.[selected]??[]" :economic="economicProfiles[selected]??{}" :sizing="sizingFacts?.[selected]??{}" :evaluation="evaluation" @evaluation-change="(key,value)=>emit('evaluation-change',key,value)" :investment="investments?.[selected]" @reference-change="(key,value)=>emit('reference-change',selected!,key,value)" @economic-change="value=>emit('economic-change',selected!,value)" @physical-change="(key,value)=>emit('physical-change',selected!,key,value)"/><p v-else>请选择本次采用的模型。</p>

  
   <div v-if="selected" class="more-action"><span>地区、负荷及项目分类由所有选中模型共用。</span><button type="button" data-more-parameters @click="more=true">更多参数</button></div>
  <ModelMoreParametersDialog :financial-rule-name="financialRuleName" :settlement-price-label="settlementPriceLabel" :monthly-power-rows="monthlyPowerRows" v-if="selected" :open="more" :common="common" :model="selected" :project-type="projectType" :physical="modelInputs[selected]??{}" :physical-fields="physicalFields[selected]??[]" :economic="economicProfiles[selected]??{}" :references="references?.[selected]??{}" :reference-fields="referenceFields?.[selected]??[]" :common-finance="commonFinance??{enabled:false,values:{}}" @cancel="more=false" @confirm="applyMore"/>
  </WorkspacePanel>
  <WorkspacePanel preview-section="energy-analysis" title="电量分析" :unit="energy==='HOURLY'?'kWh/h':energy==='DAILY'?'kWh/日':'kWh'" summary="小时：每天平均用电量 ÷ 该档每天时长。日：当月该档电量 ÷ 有生产的天数。月：各档电量合计。"><template #settings><button type="button" @click="emit('energy-bill')">电费单录入</button></template><template #views><button v-for="[id,label] in [['HOURLY','每小时负荷'],['DAILY','日均有效电量'],['MONTHLY','月用电量']]" :key="id" type="button" :aria-pressed="energy===id" @click="energy=id as typeof energy">{{label}}</button></template>
   <div v-if="energyRows.length" class="table-scroll" tabindex="0"><table><thead><tr><th scope="col">{{energy==='HOURLY'?'平均每小时':energy==='DAILY'?'平均每日':'月用电量'}}</th><th v-for="row in energyRows" :key="row.month" scope="col">{{calendarMonthLabel(row.month)}}</th></tr></thead><tbody><tr v-for="(band,b) in ['尖','峰','平','谷','深谷']" :key="band"><th scope="row">{{band}}</th><td v-for="row in energyRows" :key="row.month">{{projectType==='RESIDENTIAL'?'不适用':energyDisplayValue(effectiveBandEnergy(row,b,energy,effectiveDays?.[row.month]??Object.entries(effectiveDays??{}).find(([m])=>m.slice(5)===row.month.slice(5))?.[1],dailyBandHours?.[row.month]),'待补')}}</td></tr></tbody></table></div><p v-else>请先采用本次小时负荷。</p>
  </WorkspacePanel>
  <HourlySeriesViews :band-source="bandSource" preview-section="climate" panel-title="资源与气候" panel-summary="显示本次测算采用的每小时气候数据。" fixed-view="TIMELINE" :timestamps="timestamps" :values="climate[climateField]??[]" :label="climateChoice.label" :unit="climateChoice.unit"><template #fields><div class="climate-fields" role="group" aria-label="气候资料"><button v-for="field in climateFields" :key="field.key" type="button" :aria-pressed="climateField===field.key" @click="climateField=field.key">{{field.label}}</button></div></template><template #settings><button type="button" @click="emit('climate-import')">气候数据导入</button></template></HourlySeriesViews>
 </div>

</template>
<style scoped>
button,input{font:inherit;padding:.55rem .85rem;min-height:2.75rem;border:1px solid var(--yhc-line,#cadce8);border-radius:.6rem;color:inherit;background:var(--yhc-surface,#fff);box-sizing:border-box}button{cursor:pointer}button[aria-pressed=true]{background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);box-shadow:inset 0 0 0 1px var(--yhc-surface-tint,#e8f2fa),inset 0 -2px var(--yhc-blue-action,#176197)}.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:1rem}.metrics article{background:#f0f6fa;border:1px solid var(--yhc-line,#dce6ee);border-radius:.75rem;padding:1rem;display:grid;gap:.7rem}.metrics span{color:var(--yhc-text-muted,#526d80);font-size:var(--desktop-font-body)}.metrics strong{font-size:var(--desktop-font-metric);line-height:1.5;font-variant-numeric:tabular-nums}.metrics small{font-size:var(--desktop-font-small);margin-left:.5rem;font-weight:400}.table-scroll{overflow:auto;max-height:32rem}table{border-collapse:collapse;white-space:nowrap;min-width:100%;font-variant-numeric:tabular-nums}th,td{padding:.6rem;border:1px solid var(--yhc-line,#dce6ee);text-align:center}th{background:#edf4f8}thead{position:sticky;top:0}p{line-height:1.6}[role=alert]{color:#b52d36}:is(button,input,.table-scroll):focus-visible{outline:3px solid #237cab;outline-offset:2px}
</style>
<style scoped>
.more-action{display:flex;align-items:center;justify-content:space-between;gap:1rem;margin-top:1rem}.more-action>span{color:var(--yhc-text-muted,#526d80);font-size:var(--desktop-font-caption)}.more-action button{background:var(--yhc-blue-action,#176197);color:var(--yhc-on-primary,#fff)}
</style>

<style scoped>.climate-fields{display:flex;gap:0;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.6rem .6rem 0 0;overflow:hidden}.climate-fields button{border:0;border-radius:0;background:transparent}</style>
