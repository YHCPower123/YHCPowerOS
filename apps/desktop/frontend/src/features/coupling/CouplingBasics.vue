<script setup lang="ts">
import {loadChartMonthSources,type ChartBandSource,type ChartMonthDetails,type LoadChartSource} from '../../application/chartTime';
import type {MeasuredBillConflict} from '../../application/couplingImports';
import {calendarMonths,calendarMonthLabel} from '../../application/couplingPeriods';

import {billTouBackground,billTouCell,billTouClassification,billTouDailyHours} from '../../application/couplingBillPeriods';
import {spotBillBandLabels} from '../../application/couplingBillDetails';
import {computed,nextTick,onBeforeUnmount,ref,watch} from 'vue';
import {beginDesktopTiming} from '../../application/desktopPerformance';
import WorkspacePanel from './WorkspacePanel.vue';
import {gridCapacityWording} from '../../application/gridCapacity';
import WorkspaceProjectSummary from './WorkspaceProjectSummary.vue';
import DataSourceLegend from './DataSourceLegend.vue';
import HourlySeriesViews from './HourlySeriesViews.vue';
import {projectSpotSeries} from '../../application/projectSpotPrices';
import {pvClassificationAxis} from '../../application/pvGenerationClassification';
import {couplingPeriods} from '../../application/couplingPeriods';
import type {PvBandClassification} from '../../application/pvGenerationClassification';
import {scheduleDayValue,billReviewValue,projectBillReviews,type BillDetails} from '../../application/couplingBillDetails';
import {billLoadEvidence} from '../../application/billLoadScreen';
import {billFundNote,monthBilling,billAnnualTotal,billEnteredEnergy} from '../../application/couplingBill';
import {modelLabel,businessValue,billCellOrigin,energyDisplayValue,projectBillPrices,withEstimatedTransformer} from '../../application/couplingProjection';
import type {BillValueOrigin,CouplingCommon,EnergyBillInput,ModelCode} from '../../application/couplingTypes';
import {economicSum,Exact} from '../../application/economicDecimal';
const props=defineProps<{installedKw?:string|null|undefined;chartStartedAt?:number|undefined;openingPreview?:boolean;assistant?:boolean|undefined;loadSources?:readonly LoadChartSource[]|undefined;loadBillConflicts?:readonly MeasuredBillConflict[]|undefined;simulatedHours?:number;transformerIncludesEstimates?:boolean;aggregate?:{loadMessage:string;references:Record<string,{value:string|null;method:'CAPACITY'|'DEMAND'|null;origin:string|null}>};meterTotals?:{annual:string|null;transformer:string|null}|undefined;initialBillView?:'ENERGY'|'PRICE'|'TOU'|'PRODUCTION'|'SPOT'|undefined;spotChart?:{timestamps:string[];prices:(string|null)[];classification:PvBandClassification|null}|null;priceBusy?:boolean;priceError?:string;bandSource?:ChartBandSource|null;common:CouplingCommon;models:readonly ModelCode[];bill:EnergyBillInput|null;timestamps:string[];load:(string|null)[];regionLabels?:string[];simulatedMonthlyPeaks?:Record<string,string>;spotNodeName?:string|null;billDetails?:BillDetails;detailsBusy?:boolean;detailsError?:string}>();
const emit=defineEmits<{'project-settings':[];'energy-bill':[];'load-input':[];'bill-view':[view:string];'price-input':[];'price-view':[view:'PROXY'|'SPOT']}>();
const billView=ref<'ENERGY'|'PRICE'|'TOU'|'PRODUCTION'|'SPOT'>(props.initialBillView??'ENERGY');
watch(billView,view=>emit('bill-view',view),{immediate:true});
const tabs=[['ENERGY','电量信息'],['PRICE','电价信息'],['TOU','分时时段'],['PRODUCTION','生产排班'],['SPOT','实时电价']] as const;
const bands=['尖','峰','平','谷','深谷'];
const originLabel:Record<BillValueOrigin,string>={SIMULATED:'模拟数据',PLATFORM:'平台数据',USER:'用户数据',MEASURED:'实测负荷汇总'};
function cellOriginTitle(...args:Parameters<typeof billCellOrigin>){
 const origin=billCellOrigin(...args);
 return origin===null?undefined:originLabel[origin];
}
const sortedMonths=computed(()=>calendarMonths(props.bill?.months??[]));
const openingAxis=computed(()=>sortedMonths.value.map(row=>row.month+'-01T00:00:00').sort());
const chartEnds=props.openingPreview||props.chartStartedAt===undefined?null:beginDesktopTiming('projectChartsReady',props.chartStartedAt),readyCharts=new Set<string>();let chartsAlive=true;
function chartReady(kind:string){if(props.openingPreview||!chartEnds)return;readyCharts.add(kind);if(readyCharts.size===2)void nextTick().then(()=>requestAnimationFrame(()=>{if(chartsAlive)chartEnds();}));}
onBeforeUnmount(()=>{chartsAlive=false;chartEnds?.(false);});
const effectiveCommon=computed(()=>withEstimatedTransformer(props.common,adoptedAnnual.value??enteredAnnual.value,props.installedKw));
const billingLabel=computed(()=>props.meterTotals?undefined:props.common.basicChargeMethod==='DEMAND'?'需量计费':'容量计费');
const rowBilling=(row:EnergyBillInput['months'][number])=>props.aggregate?.references[row.month]??monthBilling(row,effectiveCommon.value,props.simulatedMonthlyPeaks??{});
const heatReferences=computed(()=>Object.fromEntries((props.bill?.months??[]).map(row=>[row.month,rowBilling(row).value])));
const referenceLabels=computed(()=>Object.fromEntries((props.bill?.months??[]).map(row=>[row.month,rowBilling(row).method==='DEMAND'?'最大需量':'安全值'])));
const statistics=computed(()=>props.billDetails?.production);
const billReviews=computed(()=>projectBillReviews(props.bill?.months??[],props.timestamps,props.load));
const loadMonths=computed<ChartMonthDetails>(()=>{
 const conflicts=new Map(props.loadBillConflicts?.map(c=>[c.month,c]));
 return Object.fromEntries(Object.entries(loadChartMonthSources(props.loadSources??[])).map(([month,source])=>{
  const conflict=conflicts.get(month);
  const label=source==='USER'?'用户负荷数据':source==='MIXED'?'用户负荷数据（含模拟补齐）':'模拟负荷数据';
  const title=conflict?label+'\n'+`${month} 实测负荷合计 ${conflict.measuredKwh} kWh 与票面电量 ${conflict.billedKwh} kWh 不一致，已保留实测小时。请核对计量点及账期。`:label;
  return [month,{source,title}];
 }));
});
const productionRows=[['productionDays','生产天数'],['restDays','休息天数'],['weightedRestDays','负荷加权天数'],['effectiveDays','有效负荷天数']] as const;
const productionMonth=(month:string)=>statistics.value?.months.find(m=>m.month===month);
const shiftSummary=computed(()=>settings.value?.shifts.filter(s=>s.enabled).map(s=>({morning:'上午班',afternoon:'下午班',evening:'晚上班',night:'夜间班'}[s.id])).join('+'));
const referenceTitle=computed(()=>{const methods=new Set((props.bill?.months??[]).map(row=>rowBilling(row).method));return methods.size===1?(methods.has('DEMAND')?'最大需量（kW）':'安全值（kW）'):'安全值/最大需量（kW）';});
const enteredAnnual=computed(()=>props.bill?.userEnergyEntered?billAnnualTotal(props.bill):null);
const hourlyAnnual=computed(()=>props.load.length===8760&&props.load.every(v=>v!==null)?economicSum(props.load as string[]).text():null);
const enteredMonthCount=computed(()=>props.bill?.userEnergyEntered?Object.keys(billEnteredEnergy(props.bill).monthlyTargets).length:0);
const partialBill=computed(()=>!props.meterTotals&&enteredMonthCount.value>0&&enteredAnnual.value===null);
const annual=computed(()=>{
 const {energyInputMode,annualEnergyKwh,monthlyReferenceEnergyKwh,monthlyEnergyKwh}=props.common;
 if(enteredAnnual.value!==null)return enteredAnnual.value;
 if(energyInputMode==='ANNUAL_ENERGY')return annualEnergyKwh;
 if(monthlyReferenceEnergyKwh!==undefined)return partialBill.value?null:hourlyAnnual.value;
 return monthlyEnergyKwh.every(v=>v!==null)?economicSum(monthlyEnergyKwh as string[]).text():null;
});
const adoptedAnnual=computed(()=>{
 const rows=props.bill?.months??[];
 return rows.length===12&&rows.every(row=>row.totalKwh!==null)?economicSum(rows.map(row=>row.totalKwh!)).text():null;
});
const simulatedAnnual=computed(()=>props.bill?.months.some(row=>billCellOrigin(row,'totalKwh')==='SIMULATED'));
const summaryAnnual=computed(()=>props.meterTotals?props.meterTotals.annual:adoptedAnnual.value??annual.value??hourlyAnnual.value);
const summaryEnergy=computed(()=>businessValue(summaryAnnual.value===null?null:Exact.of(summaryAnnual.value).div('10000').text(),props.meterTotals||simulatedAnnual.value?2:0));
const settings=computed(()=>props.bill?.loadPolicy?.defaultParameters?.productionSettings);
const heatReference=computed(()=>(props.common.basicChargeMethod==='DEMAND'?props.common.contractDemandKw:effectiveCommon.value.gridImportLimitKw)??null);
const priceKind=ref<'PROXY'|'SPOT'>('PROXY'),priceAxis=computed(()=>pvClassificationAxis(couplingPeriods(props.common.businessMonth).history));
watch(()=>props.bill?.projectSpot,value=>{if(value)priceKind.value='SPOT';},{immediate:true});
watch(priceKind,value=>emit('price-view',value),{immediate:true});
const userPrices=computed(()=>props.bill?.projectSpot),userPriceSeries=computed(()=>userPrices.value?projectSpotSeries(userPrices.value,priceAxis.value):null);
const spotEmpty=computed(()=>priceKind.value==='SPOT'&&!userPrices.value&&!props.bill?.spotNodeId);
const priceEmptyMessage=computed(()=>props.aggregate?(priceKind.value==='SPOT'||!props.bill?.touPlan?'请在具体计量点查看各自采用的电价。':''):spotEmpty.value?'请选择节点电价，选择后将使用实时电价进行仿真模拟和投资测算':'');
const proxyHourlyPrices=computed(()=>{
 const classification=proxyPriceBands.value.classification,months=new Map((props.bill?.months??[]).map(row=>[row.month,projectBillPrices(row,props.bill?.touPlan)]));
 return priceAxis.value.map((t,i)=>{const counts=classification?.minuteCounts[i],rates=months.get(t.slice(0,7));if(!counts||!rates||counts.reduce((a,b)=>a+b,0)!==60)return null;
  let value=Exact.of('0');for(let band=0;band<5;band++)if(counts[band]){const rate=rates[band];if(rate==null)return null;value=value.add(Exact.of(rate).mul(String(counts[band])).div('60'));}return value.text();
 });
});
const priceValues=computed(()=>priceKind.value==='PROXY'?proxyHourlyPrices.value:spotEmpty.value?[]:userPrices.value?(userPrices.value.countryCode===props.common.countryCode?userPriceSeries.value!.prices:Array(8760).fill(null)):props.spotChart?.prices??Array(8760).fill(null));
const proxyPriceBands=computed(()=>{try{return {classification:props.bill?.touPlan?billTouClassification(props.bill.touPlan,props.common,priceAxis.value):null,error:''};}catch{return {classification:null,error:'电费单分时时段与当前地区或期间不一致，请重新采用资料。'};}});
const priceBands=computed<ChartBandSource|null>(()=>priceKind.value==='SPOT'?(spotEmpty.value?null:userPrices.value?{timestamps:priceAxis.value,classification:{mode:'SPOT',minuteCounts:userPriceSeries.value!.minuteCounts,sourceReferences:[]}}:props.spotChart?{timestamps:props.spotChart.timestamps,classification:props.spotChart.classification}:null):{timestamps:priceAxis.value,classification:proxyPriceBands.value.classification});
const priceSummary=computed(()=>{if(priceKind.value==='SPOT')return userPrices.value?`用户提供 · ${userPrices.value.fileName}${userPrices.value.countryCode===props.common.countryCode?'':' · 国家不匹配，请重新导入'}`:spotEmpty.value?'尚未选择节点电价':props.spotChart?'平台实时电价':'暂无可用的平台实时电价';const origins=[...new Set((props.bill?.months??[]).flatMap(m=>[0,1,2,3,4].map(b=>billCellOrigin(m,'bandPrices',b))).filter(Boolean))].map(v=>v==='USER'?'用户数据':v==='PLATFORM'?'平台数据':'模拟数据');return `按各月分时时段和各档电价显示 · ${origins.join(' / ')||'尚未填写电价'}`;});
const meterEditHint='请切换到具体计量点进行设置。';
const billScreenEvidence=computed(()=>!props.aggregate&&props.bill&&props.models.includes('PV')&&props.models.includes('STORAGE')
 ?billLoadEvidence(props.bill):null);
const fundNote=computed(()=>props.aggregate?'':billFundNote(props.bill?.months??[]));
const billSummary=computed(()=>props.aggregate?billView.value==='ENERGY'?'按同月同档汇总。任一点当月使用模拟电量，合计电量标为模拟；缺少适用档位数据时留空。':'电价、时段和排班按计量点采用。相同的项目资料可在合计页查看，差异或缺失请查看具体计量点。':billView.value==='ENERGY'||billView.value==='PRICE'?'本次采用的用电量、电价和生产安排。':'');
</script>
<template>
 <div class="coupling-basics" :class="{'opening-preview':openingPreview}">
  <WorkspaceProjectSummary :title="common.projectName||'本次测算'" :models="models" :region-labels="regionLabels" :energy="summaryEnergy" :energy-label="simulatedAnnual?'模拟年用电量':undefined" :transformer="businessValue(meterTotals?meterTotals.transformer:effectiveCommon.transformerCapacityKva,meterTotals?2:0)" :transformer-estimated="meterTotals?transformerIncludesEstimates&&meterTotals.transformer!==null:common.transformerCapacityKva===null&&effectiveCommon.transformerCapacityKva!==null" :wording="gridCapacityWording(common)" :billing-label="billingLabel"><template #settings><button type="button" data-project-settings @click="emit('project-settings')">项目设置</button></template><template v-if="$slots['saved-proposals']||$slots['meter-bar']" #default><slot name="meter-bar"/><slot name="saved-proposals"/></template></WorkspaceProjectSummary>
  <slot name="rooftop-visual"/>
  <WorkspacePanel preview-section="energy-bill" title="电费单信息" :summary="billSummary" :unit="bill&&(billView==='ENERGY'||billView==='PRICE')?(billView==='ENERGY'?'kWh':'元/kWh'):undefined"><template #settings><button type="button" data-energy-bill :disabled="!!aggregate" :title="aggregate?meterEditHint:undefined" @click="emit('energy-bill')">电费单录入</button></template><template #views><button v-for="[id,label] in tabs" :key="id" type="button" :disabled="openingPreview&&(id==='PRODUCTION'||id==='SPOT')" :aria-pressed="billView===id" @click="billView=id">{{label}}</button></template>
   <template v-if="bill&&(billView==='ENERGY'||billView==='PRICE')" #legend><DataSourceLegend/></template>
   <p v-if="billScreenEvidence?.months.length" class="detail-note" data-bill-load-evidence>
     已记录 {{billScreenEvidence.months.length}} 个账期，票面总电量 {{billScreenEvidence.totalKwh}} kWh；各档电量按账单原值显示。
   </p>
   <p v-if="billView==='PRICE'&&fundNote" class="detail-note" data-bill-fund>{{fundNote}}</p>
   <template v-if="bill"><div v-if="billView==='ENERGY'||billView==='PRICE'">
    <div class="table-scroll" tabindex="0" aria-label="十二个月分档资料"><table><thead><tr><th scope="col">{{billView==='ENERGY'?'电量':'电价'}}</th><th v-for="row in sortedMonths" :key="row.month" scope="col">{{calendarMonthLabel(row.month)}}</th></tr></thead><tbody>
     <tr v-if="billView==='ENERGY'"><th scope="row">总用电量</th><td v-for="row in sortedMonths" :key="row.month" class="coupling-origin-cell" :data-value-origin="billCellOrigin(row,'totalKwh')" :title="cellOriginTitle(row,'totalKwh')">{{energyDisplayValue(row.totalKwh)}}</td></tr>
     <tr v-for="(band,i) in bands" :key="band"><th scope="row">{{band}}</th><td v-for="row in sortedMonths" :key="row.month" class="coupling-origin-cell" :data-value-origin="billCellOrigin(row,billView==='ENERGY'?'bandKwh':'bandPrices',i)" :title="cellOriginTitle(row,billView==='ENERGY'?'bandKwh':'bandPrices',i)">{{billView==='ENERGY'?energyDisplayValue(row.bandKwh[i],billTouDailyHours(bill?.touPlan,row.month)[i]==='0'?'-':'待补资料'):(projectBillPrices(row,bill?.touPlan)[i]===null?'待地区电价':businessValue(projectBillPrices(row,bill?.touPlan)[i],4))}}</td></tr>
     <tr v-if="billView==='PRICE'"><th scope="row">代理购电价</th><td v-for="row in sortedMonths" :key="row.month" class="coupling-origin-cell" :data-value-origin="billCellOrigin(row,'agencyPurchasePriceCnyPerKwh')" :title="cellOriginTitle(row,'agencyPurchasePriceCnyPerKwh')">{{businessValue(row.agencyPurchasePriceCnyPerKwh??null,4)}}</td></tr>
     <template v-if="billView==='ENERGY'"><tr><th scope="row">{{referenceTitle}}</th><td v-for="row in sortedMonths" :key="row.month" :data-month-reference="row.month" :title="rowBilling(row).method==='DEMAND'?'最大需量':'安全值'" :data-value-origin="rowBilling(row).origin" class="coupling-origin-cell">{{energyDisplayValue(rowBilling(row).value)}}</td></tr><tr><th scope="row">数据复核</th><td v-for="row in sortedMonths" :key="row.month" :data-bill-review="row.month" class="coupling-origin-cell" data-value-origin="SIMULATED"><template v-if="assistant">{{billReviewValue(statistics?.billReview?.find(m=>m.month===row.month))}}</template><strong v-else-if="billReviews[row.month]?.outside">{{billReviews[row.month]?.value}}</strong><template v-else>{{billReviews[row.month]?.value??'—'}}</template></td></tr></template>
    </tbody></table></div></div>
    <div v-else-if="billView==='TOU'" data-tou-summary><div class="table-scroll"><table class="tou-table" aria-label="十二个月分时时段"><thead><tr><th scope="col">月份</th><th v-for="hour in 24" :key="hour" scope="col">{{hour-1}}时</th></tr></thead><tbody><tr v-for="row in sortedMonths" :key="row.month"><th scope="row">{{calendarMonthLabel(row.month)}}</th><td v-for="hour in 24" :key="hour" :style="{background:billTouBackground(bill?.touPlan,row.month,hour-1)}"><span class="tou-period-label" :style="{background:billTouBackground(bill?.touPlan,row.month,hour-1)}" :data-value-origin="billTouCell(bill?.touPlan,row.month,hour-1).origin" :title="billTouCell(bill?.touPlan,row.month,hour-1).title">{{billTouCell(bill?.touPlan,row.month,hour-1).label}}</span></td></tr></tbody></table></div><DataSourceLegend/></div>
    <div v-else-if="billView==='PRODUCTION'" data-production-summary>
     <p v-if="detailsBusy" role="status">正在读取排班统计…</p><p v-else-if="detailsError" role="status">{{detailsError}}</p>
     <div class="table-scroll"><table aria-label="十二个月生产排班统计"><thead><tr><th scope="col">天数</th><th v-for="row in sortedMonths" :key="row.month" scope="col">{{calendarMonthLabel(row.month)}}</th></tr></thead><tbody><tr v-for="[key,label] in productionRows" :key="key"><th scope="row">{{label}}</th><td v-for="row in sortedMonths" :key="row.month" :data-schedule-month="row.month" :data-statistic="key">{{scheduleDayValue(productionMonth(row.month)?.[key])}}</td></tr></tbody></table></div>
     <div v-if="settings" class="schedule-chips"><span>{{settings.weeklyRestType}}</span><span>{{shiftSummary?shiftSummary+'生产':'未选择生产时段'}}</span><span>年有效天数：{{scheduleDayValue(statistics?.annualEffectiveDays)}}</span></div>
    </div>
    <div v-else data-spot-summary><p v-if="detailsBusy" role="status">正在读取五档月均价…</p><p v-else-if="detailsError" role="status">{{detailsError}}</p><div class="table-scroll"><table aria-label="实时电价五档月均价"><thead><tr><th scope="col">电价</th><th v-for="row in sortedMonths" :key="row.month" scope="col">{{calendarMonthLabel(row.month)}}</th></tr></thead><tbody><tr v-for="(band,i) in spotBillBandLabels" :key="band"><th scope="row">{{band}}</th><td v-for="row in sortedMonths" :key="row.month" class="coupling-origin-cell" :data-value-origin="bill.projectSpot?'USER':billDetails?.spot?.months.find(m=>m.month===row.month)?.releaseId?'PLATFORM':null">{{(bill.spotNodeId||bill.projectSpot)?businessValue(billDetails?.spot?.months.find(m=>m.month===row.month)?.prices[i]??null,4):'-'}}</td></tr></tbody></table></div><p class="detail-note spot-note" data-spot-note><span>单位：元/kWh；选择节点启用实时电价，将采用实时电价进行模拟测算。</span><span data-spot-node>交易节点：{{bill.projectSpot?'用户提供 · '+bill.projectSpot.fileName:spotNodeName||'尚未选择'}}</span></p></div>
   </template><p v-else class="empty">尚未录入本次电费单。</p>
  </WorkspacePanel>
  <p v-if="simulatedHours" class="detail-note" data-simulated-load-hours>采用负荷含 {{simulatedHours.toLocaleString('zh-CN')}} 个模拟小时。</p>
  <HourlySeriesViews :loading="openingPreview" @ready="chartReady('LOAD')" :band-source="openingPreview?null:bandSource" :month-details="loadMonths" preview-section="load-preview" panel-title="负荷预览" :empty-message="aggregate?.loadMessage??''" panel-summary="负荷比例的 100%：容量计费按安全功率，需量计费按最大需量。" :preview-mode="true" :heat-reference="heatReference" :heat-references="heatReferences" :reference-labels="referenceLabels" :timestamps="openingPreview?openingAxis:timestamps" :values="openingPreview?[]:load" label="负荷" unit="kW"><template #settings><button type="button" :disabled="openingPreview||!!aggregate" :title="aggregate?meterEditHint:undefined" data-load-input @click="emit('load-input')">负荷数据录入</button></template></HourlySeriesViews>
  <HourlySeriesViews data-price-panel :loading="openingPreview||(priceKind==='SPOT'&&priceBusy)" @ready="chartReady('PRICE')" :empty-message="openingPreview?'':priceEmptyMessage" preview-section="project-prices" panel-title="电价信息" :panel-summary="priceSummary" :allow-heatmap="false" :timestamps="openingPreview?openingAxis:priceAxis" :values="openingPreview?[]:priceValues" :band-source="openingPreview?null:priceBands" :label="priceKind==='PROXY'?'代理购电价':'实时电价'" unit="元/kWh"><template #after-views><div class="price-sources" role="group" aria-label="电价展示类型"><button type="button" :disabled="openingPreview" :aria-pressed="priceKind==='PROXY'" data-price-kind="PROXY" @click="priceKind='PROXY'">代理购电价</button><button type="button" :disabled="openingPreview" :aria-pressed="priceKind==='SPOT'" data-price-kind="SPOT" @click="priceKind='SPOT'">实时电价</button></div></template><template #settings><button type="button" :disabled="openingPreview||!!aggregate" :title="aggregate?meterEditHint:undefined" data-project-price-input data-desktop-only="实时电价导入" @click="emit('price-input')">实时电价导入</button></template></HourlySeriesViews>
  <template v-if="!openingPreview">
  <p v-if="priceKind==='PROXY'&&proxyPriceBands.error" role="status">{{proxyPriceBands.error}}</p><p v-if="priceKind==='SPOT'&&priceBusy" role="status">正在读取实时电价…</p><p v-if="priceKind==='SPOT'&&priceError" role="status">{{priceError}}</p><p v-if="userPrices&&priceKind==='PROXY'" class="price-source-note" data-active-price-source>测算实时电价：用户提供（{{userPrices.fileName}}）。当前按钮只切换图表展示。</p>
  </template>
 </div>
</template>
<style scoped>
.opening-preview button:disabled{opacity:1;cursor:default}
.price-sources{display:flex;gap:0;background:var(--yhc-surface-tint,#e8f2fa);border-radius:.6rem .6rem 0 0;overflow:hidden}.price-sources button{border:0;border-radius:0;background:transparent}.price-sources button[aria-pressed=true]{background:var(--yhc-surface,#fff);box-shadow:inset 0 -2px var(--yhc-blue-action,#176197)}.price-source-note{color:var(--yhc-text-muted,#526d80);font-size:var(--desktop-font-small)}


button{padding:.55rem .85rem;min-height:2.75rem;border:1px solid var(--yhc-line,#cadce8);border-radius:.6rem;color:inherit;background:var(--yhc-surface,#fff);cursor:pointer}.table-scroll{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap;font-variant-numeric:tabular-nums}th,td{padding:.65rem;border:1px solid var(--yhc-line,#dce6ee);text-align:center;vertical-align:middle}th{background:#edf4f8}td{font-size:var(--desktop-font-small)}tbody th{position:sticky;left:0}p{line-height:1.6}.source-legend{display:flex;gap:1rem;flex-wrap:wrap;font-size:var(--desktop-font-small)}.empty,.region{color:var(--yhc-text-muted,#526d80)}:is(button,.table-scroll):focus-visible{outline:3px solid #237cab;outline-offset:2px}
.schedule-chips{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.8rem}.schedule-chips span{border:1px solid var(--yhc-line,#cadce8);border-radius:.35rem;padding:.3rem .6rem;font-size:var(--desktop-font-caption);color:var(--yhc-text-muted,#526d80)}.detail-note{font-size:var(--desktop-font-caption);color:var(--yhc-text-muted,#526d80)}
.spot-note{display:flex;align-items:baseline;gap:.35rem 1rem;flex-wrap:wrap}
.tou-table{table-layout:fixed;width:100%;min-width:0}.tou-table th:first-child{width:5.8em}.tou-table thead th{font-weight:400}.tou-table .tou-period-label{display:block;min-height:1.8rem;line-height:1.8rem;white-space:nowrap;border-radius:0;color:#123d5e}.tou-table th,.tou-table td{padding:0;font-size:var(--desktop-font-caption)}
</style>
