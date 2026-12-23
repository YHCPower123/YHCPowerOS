<script setup lang="ts">
import {computed} from 'vue';
import {Exact} from '../../application/economicDecimal';
import {businessValue,energyDisplayValue,fixedMetric as fixed,metricValue,projectMetricDefinitions as definitions,projectMetricKeys,scaledMetric as scaled} from '../../application/couplingProjection';
import type {CoupledKeyMetrics,KeyMetricName,KeyMetricDatum,FinancialView,ModelCode} from '../../application/couplingTypes';
const props=withDefaults(defineProps<{emptyState?:string|undefined;chargingFirstYear?:{deliveredKwh:string|null;incomeCny:string|null}|undefined;annualCycles?:string|null;perspective?:'INVESTOR'|'MARKET';summary?:CoupledKeyMetrics|null;metrics?:FinancialView['metrics']|null;models?:readonly ModelCode[];calculating?:boolean;loading?:boolean|undefined;modelInputs?:Partial<Record<ModelCode,Record<string,unknown>>>;baselineMetrics?:import('../../application/couplingTypes').IndependentFinancialMetrics;generationHours?:Partial<Record<'PV'|'WIND',KeyMetricDatum>>;referenceHours?:Partial<Record<'PV'|'WIND',string>>;mode?:'PROJECT'|'FINANCIAL'}>(),{mode:'PROJECT',models:()=>[]});
const financial=['projectIrr','equityIrr','projectNpv','projectDynamicPayback'] as const;
const cards=computed(()=>props.mode==='FINANCIAL'?financial:projectMetricKeys(props.models));
const isFinance=(k:KeyMetricName)=>k==='totalInvestmentCny'||(financial as readonly string[]).includes(k);
function datum(k:KeyMetricName):KeyMetricDatum|undefined{
 if(props.perspective==='MARKET'&&(financial as readonly string[]).includes(k))return props.metrics?.[k as typeof financial[number]];
 if(props.summary)return props.summary.values[k];
 if((financial as readonly string[]).includes(k))return props.metrics?.[k as typeof financial[number]];
 if(k==='confidenceRatio')return {value:null,status:'NOT_CALCULATED'};
 if(k==='pvConsumptionRatio'&&!props.models.some(m=>m==='PV'||m==='WIND')||['dailyCycles','storageChargeKwh','storageDischargeKwh'].includes(k)&&!props.models.includes('STORAGE'))return {value:null,status:'NOT_APPLICABLE'};
 return undefined;
}
const label=(k:KeyMetricName)=>props.perspective==='MARKET'?({projectIrr:'全投资收益率',equityIrr:'资本金收益率',projectNpv:'全投资净收入',projectDynamicPayback:'全投资回收期'} as Partial<Record<KeyMetricName,string>>)[k]??definitions[k].label:definitions[k].label;
const pending=(k:KeyMetricName)=>!props.loading&&!!props.calculating&&(props.perspective==='MARKET'&&(financial as readonly string[]).includes(k)?!props.metrics:isFinance(k)?!props.summary?.financialIdentity:!props.summary)&&datum(k)?.status!=='NOT_APPLICABLE';
function text(k:KeyMetricName,d=datum(k)):string{
 if(props.loading&&d?.status!=='COMPLETE')return '加载中…';
 if(props.emptyState&&d?.status!=='COMPLETE'&&d?.status!=='NOT_APPLICABLE')return props.emptyState;
 if(d?.status==='NOT_CALCULATED')return '未计算';
 if(d?.status!=='COMPLETE'||d.value===null)return metricValue(d as any);
 if(definitions[k].unit==='%')return metricValue(d as any,true)+'%';
 if(k==='dailyCycles')return fixed(d.value,2);
 if(definitions[k].unit==='元'||definitions[k].unit==='kWh')return scaled(d.value,definitions[k].unit).text;
 return definitions[k].unit==='kWh'?energyDisplayValue(d.value):metricValue(d as any);
}
function unit(k:KeyMetricName){const d=datum(k);return d?.status==='COMPLETE'&&d.value!==null&&['元','kWh'].includes(definitions[k].unit)?scaled(d.value,definitions[k].unit).unit:definitions[k].unit;}
const chargingCards=computed(()=>props.mode==='PROJECT'&&props.models.includes('CHARGING')?[
 {key:'chargingDeliveredKwh',label:'首年充电量',value:props.chargingFirstYear?.deliveredKwh??null,unit:'kWh',financial:false},
 {key:'chargingIncomeCny',label:'首年收入',value:props.chargingFirstYear?.incomeCny??null,unit:'元',financial:true}]:[]);
function chargingCardPending(card:typeof chargingCards.value[number]){return !!props.calculating&&(card.value===null||card.financial&&!props.summary?.financialIdentity);}
function chargingCardText(card:typeof chargingCards.value[number]){if(props.loading&&card.value===null)return '读取中…';if(chargingCardPending(card))return '计算中..';return card.value===null?(props.emptyState??'待补'):scaled(card.value,card.unit).text;}
const hourCards=computed(()=>props.mode==='PROJECT'?(['PV','WIND'] as const).filter(m=>props.models.includes(m)):[]);
const hourText=(m:'PV'|'WIND')=>props.loading&&props.generationHours?.[m]?.status!=='COMPLETE'?'加载中…':props.calculating&&!props.summary?'计算中..':props.generationHours?.[m]?.status==='COMPLETE'?fixed(props.generationHours[m]!.value!,2):(props.emptyState??'未计算');
const confidenceModel=computed(()=>props.models.includes('PV')&&!props.models.includes('WIND')?'PV':props.models.includes('WIND')&&!props.models.includes('PV')?'WIND':null);
const paired=(k:KeyMetricName)=>props.mode==='PROJECT'&&props.models.includes('STORAGE')&&(k==='confidenceRatio'?confidenceModel.value!==null:k==='pvConsumptionRatio'&&props.models.some(m=>m==='PV'||m==='WIND'));
const baseline=(k:KeyMetricName)=>props.summary?.comparisons[k==='pvConsumptionRatio'?'pvIndependentConsumptionRatio':confidenceModel.value==='WIND'?'windIndependentConfidenceRatio':'pvIndependentConfidenceRatio']??{value:null,status:'NOT_CALCULATED'} as KeyMetricDatum;
type Aux={label:string;number:string;unit:string;model?:'PV'|'WIND'|undefined};
function auxiliary(k:KeyMetricName,d:KeyMetricDatum|undefined,label:string,model?:'PV'|'WIND'|undefined):Aux{
 if(props.loading&&d?.status!=='COMPLETE')return {label,number:'加载中…',unit:'',model};
 if(pending(k)||props.calculating&&!d)return {label,number:'计算中..',unit:'',model};
 if(d?.status!=='COMPLETE'||d.value===null)return {label,number:text(k,d??{value:null,status:'MISSING'}),unit:'',model};
 const u=definitions[k].unit;if(u==='%')return {label,number:metricValue(d as any,true),unit:'%',model};
 const formatted=u==='元'||u==='kWh'?scaled(d.value,u):{text:fixed(d.value,2),unit:u};return {label,number:formatted.text,unit:formatted.unit,model};
}
function comparisons(k:KeyMetricName):Aux[]{
 if(props.mode!=='PROJECT')return [];
 if((financial as readonly string[]).includes(k))return (['PV','WIND'] as const).filter(m=>props.models.includes(m)).map(m=>auxiliary(k,props.baselineMetrics?.[m]?.[k as typeof financial[number]],m==='PV'?'纯光伏':'纯风电',m));
 return paired(k)?[auxiliary(k,baseline(k),!props.models.includes('PV')&&props.models.includes('WIND')?'纯风电':'纯光伏')]:[];
}
const annualCycleText=computed(()=>{
 if(props.mode!=='PROJECT'||datum('dailyCycles')?.status!=='COMPLETE'||props.annualCycles==null)return null;
 try{const value=Exact.of(props.annualCycles);return value.compare('0')<0?null:value.text(0).replace(/\B(?=(\d{3})+(?!\d))/g,',');}catch{return null;}
});
const investmentUnit=computed<Aux|null>(()=>{
 if(props.mode!=='PROJECT'||pending('totalInvestmentCny'))return null;
 const only=(...m:ModelCode[])=>props.models.length===m.length&&m.every(v=>props.models.includes(v));
 const basis=only('PV')||only('PV','STORAGE')?'PV':only('STORAGE')?'STORAGE':null;if(!basis)return null;
 const total=datum('totalInvestmentCny');if(total?.status!=='COMPLETE'||total.value===null)return null;
 try{const capacity=Exact.of(String(props.modelInputs?.[basis]?.[basis==='STORAGE'?'capacityKwh':'capacityKw']));if(capacity.compare('0')<=0)return null;
 return {label:only('PV','STORAGE')?'光+储投资单价':'投资单价',number:fixed(Exact.of(total.value).div(capacity.mul('1000')).text(),2),unit:basis==='STORAGE'?'元/Wh':'元/Wp'};}catch{return null;}
});
</script>
<template><div class="key-metrics metrics" :class="{'scope-finance':mode==='FINANCIAL'}">
 <article v-for="key in cards" :key="key" :data-metric-key="key"><span>{{label(key)}}</span><strong>{{pending(key)?'计算中..':text(key)}}<small v-if="!pending(key)&&datum(key)?.status==='COMPLETE'&&definitions[key].unit!=='%'">{{unit(key)}}</small></strong>
  <div v-if="comparisons(key).length" class="auxiliary"><small v-for="row in comparisons(key)" :key="row.label" :data-baseline="row.model?undefined:''" :data-independent-model="row.model">{{row.label}} <span class="aux-number">{{row.number}}</span><span class="aux-unit">{{row.unit}}</span></small></div>
  <div v-if="key==='dailyCycles'&&annualCycleText!==null" class="auxiliary"><small data-annual-cycles>全年充放 <span class="aux-number">{{annualCycleText}}</span><span class="aux-unit">次</span></small></div>
  <div v-if="key==='totalInvestmentCny'&&investmentUnit" class="auxiliary"><small data-investment-unit>{{investmentUnit.label}} <span class="aux-number">{{investmentUnit.number}}</span><span class="aux-unit">{{investmentUnit.unit}}</span></small></div>
 </article>
 <article v-for="card in chargingCards" :key="card.key" :data-charging-metric="card.key"><span>{{card.label}}</span><strong>{{chargingCardText(card)}}<small v-if="card.value!==null&&!chargingCardPending(card)">{{scaled(card.value,card.unit).unit}}</small></strong></article>
 <article v-for="model in hourCards" :key="model" :data-generation-hours="model"><span>{{model==='PV'?'光伏':'风电'}}首年发电小时数</span><strong>{{hourText(model)}}<small v-if="generationHours?.[model]?.status==='COMPLETE'">小时</small></strong><div class="auxiliary"><small data-reference-hours><template v-if="referenceHours?.[model]">参考值 <span class="aux-number">{{fixed(referenceHours[model]!,2)}}</span><span class="aux-unit">小时</span></template><template v-else>{{loading?'加载中…':calculating?'读取中…':emptyState?'暂无参考值':'参考值未发布'}}</template></small></div></article>
 </div></template>
<style scoped>
.key-metrics.key-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:.75rem}.key-metrics article{box-sizing:border-box;height:6rem;min-height:6rem;padding:.6rem .85rem;border:1px solid var(--yhc-line,#dce6ee);border-radius:.65rem;display:flex;flex-direction:column;gap:.2rem;background:#f0f6fa}.key-metrics article>span{font-size:var(--desktop-font-body);color:var(--yhc-text-muted,#526d80)}.key-metrics strong{font-size:var(--desktop-font-metric);line-height:1.25;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.key-metrics small{font-weight:400;font-size:var(--desktop-font-small);color:var(--yhc-text-muted,#526d80)}strong small{margin-left:.4rem}.auxiliary{margin-top:auto;align-self:flex-end;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.1rem .65rem;text-align:right;line-height:1.2;max-width:100%}.auxiliary small{white-space:nowrap}.aux-number{font-size:calc(var(--desktop-font-small) + 1px);font-weight:400}.aux-unit{font-size:var(--desktop-font-small);font-weight:400}@media(min-width:100rem){.key-metrics.key-metrics{grid-template-columns:repeat(6,minmax(0,1fr))}.scope-finance{grid-template-columns:repeat(4,minmax(0,1fr))}}
</style>
