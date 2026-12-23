<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import type {CatalogRecord} from '../../application/catalogTypes';
import type {PriceFact,ResidentialOverrides} from '../../application/residentialTariff';
const props=defineProps<{record:CatalogRecord;month:string;variant?:'project'|'library';groupLabel?:string|undefined;editable?:boolean;disabled?:boolean;overrides?:ResidentialOverrides | undefined}>();
const emit=defineEmits<{'edit-overrides':[value:ResidentialOverrides]}>();
const periods=['PEAK','FLAT','VALLEY'] as const;
const labels={PEAK:'峰',FLAT:'平',VALLEY:'谷'};
const fact=(f:PriceFact)=>f.status==='KNOWN'?f.value:f.status==='UNKNOWN'?'未提供':'不适用';
const time=(n:number)=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
const cycle=computed(()=>({CALENDAR_YEAR:'自然年',METERING_YEAR:'计量年',BILLING_MONTH:'账单月',UNKNOWN:'周期未提供',NOT_APPLICABLE:'不适用阶梯累计周期'}[props.record.data.cycle.kind as string]));
const incompleteBounds=computed(()=>props.record.data.seasons.some((season:any)=>season.tiers.some((tier:any)=>tier.lowerExclusiveKwh==='UNKNOWN'||tier.upperInclusiveKwh==='UNKNOWN')));
function tierRange(tier:{lowerExclusiveKwh:string;upperInclusiveKwh:string|null}){
 const lower=tier.lowerExclusiveKwh,upper=tier.upperInclusiveKwh;
 if(lower==='UNKNOWN'||upper==='UNKNOWN')return `${lower==='UNKNOWN'?'下界未知':`${lower} 以上` }；${upper==='UNKNOWN'?'上界未知':upper===null?'无上限':`${upper}（含）`}`;
 return `${lower} 以上至 ${upper===null?'无上限':`${upper}（含）`}`;
}
function seasonRule(rule:any){return rule.kind==='ALL_YEAR'?'全年':rule.kind==='MONTHS'?`${rule.months.join('、')}月`:rule.kind==='DATE_RANGE'?`${rule.startMonthDay} 至 ${rule.endMonthDayExclusive}（不含结束日）`:'适用季节未提供';}
const matrixLabels:Record<string,string>={SHARP:'尖',PEAK:'峰',FLAT:'平',VALLEY:'谷',DEEP_VALLEY:'深谷'};
function matrixBands(season:any){return ['SHARP','PEAK','FLAT','VALLEY','DEEP_VALLEY'].filter(p=>periods.includes(p as any)||Object.hasOwn(season.periods,p)||season.tiers.some((t:any)=>Object.hasOwn(t.prices,p)));}
const matrixFact=(f:PriceFact|undefined)=>!f||f.status==='NOT_APPLICABLE'?'-':f.status==='UNKNOWN'?'未提供':f.value;
function matrixPeriod(period:any){return !period||period.status==='NOT_APPLICABLE'?'-':period.status==='UNKNOWN'?'未提供':period.intervals.map((v:any)=>`${time(v.startMinute)}–${time(v.endMinute)}`).join('、');}
function matrixSeason(season:any,index:number){return season.displayName??({ALL_YEAR:'全年',SUMMER:'夏季',WINTER:'冬季'}[String(season.seasonId).toUpperCase() as string]??season.seasonId??`季节 ${index+1}`);}
const path=ref(''),status=ref<PriceFact['status']>('KNOWN'),value=ref(''),reason=ref(''),error=ref('');
watch(()=>[props.record.release.releaseId,props.month],()=>{path.value='';value.value='';reason.value='';status.value='KNOWN';error.value='';});
const choices=computed(()=>props.record.data.seasons.flatMap((season:any,si:number)=>season.tiers.flatMap((_:unknown,ti:number)=>['allDayPrice',...periods.map(p=>`prices/${p}`)].map(p=>({path:`seasons/${si}/tiers/${ti}/${p}`,label:`${season.displayName ?? `季节 ${si+1}`} · 第${ti+1}阶 · ${p==='allDayPrice'?'全天价':labels[p.slice(7) as keyof typeof labels]+'价'}`})))));
function apply(){
 if(!path.value||props.disabled)return;
 if(status.value==='KNOWN'&&!/^[0-9]+(?:\.[0-9]+)?$/.test(value.value)){error.value='请输入非负小数，保留原始精度。';return;}
 const field={path:path.value,value:{status:status.value,value:status.value==='KNOWN'?value.value:null},reason:reason.value};
 emit('edit-overrides',{selectionReleaseId:props.record.release.releaseId,fields:[...(props.overrides?.fields??[]).filter(f=>f.path!==path.value),field]});error.value='';
}
function overrideLabel(path:string){return choices.value.find((c:{path:string;label:string})=>c.path===path)?.label??'项目电价';}
</script>
<template>
 <section class="residential-panel" :class="{'residential-panel--library':variant==='library'}" aria-label="居民阶梯电价">
  <h3 v-if="variant!=='library'">{{ record.data.displayName }}</h3><p v-if="variant!=='library'">选用月份：{{ month }} · {{ cycle }} · {{ record.data.energyUnit }} · {{ record.data.taxTreatment==='INCLUDED'?'含税':record.data.taxTreatment==='EXCLUDED'?'不含税':'是否含税待确认' }}</p>
  <p v-if="variant!=='library'">适用月份：{{ record.data.effectiveFromMonth }} 至 {{ record.data.effectiveToMonthExclusive ? `${record.data.effectiveToMonthExclusive}（不含）` : '未设结束月' }}</p>
  <p v-if="variant!=='library'&&record.data.cycle.boundaryDescription">{{ record.data.cycle.boundaryDescription }}</p>
  <p v-if="variant!=='library'&&record.data.cycle.kind==='METERING_YEAR'">起算日期：{{ record.data.cycle.anchorMonthDay ?? '未提供' }}</p>
  <p v-if="variant!=='library'&&incompleteBounds">档界资料不完整，暂不能据此计算阶梯费用。</p>
  <template v-if="variant==='library'">
    <section v-for="(season,si) in record.data.seasons" :key="season.seasonId">
     <div class="tou-table-region" tabindex="0" role="region" aria-label="居民阶梯分时矩阵">
      <table class="tou-period-table resident-matrix" data-residential-matrix>
       <thead><tr><th scope="col">档位</th><th scope="col">档位范围（kWh）</th><th scope="col">电费单价（{{record.data.energyUnit}}）</th><th class="matrix-label" aria-label="时段信息"></th><th v-for="p in matrixBands(season)" :key="p" scope="col">{{matrixLabels[p]??p}}</th></tr></thead>
       <tbody><tr v-if="groupLabel||record.data.seasons.length>1" data-residential-group><th :colspan="4+matrixBands(season).length" scope="rowgroup">{{[groupLabel,record.data.seasons.length>1?matrixSeason(season,Number(si)):''].filter(Boolean).join(' · ')}}</th></tr><tr v-for="(tier,ti) in season.tiers" :key="Number(ti)" data-tier-row><th scope="row">第{{Number(ti)+1}}档</th><td>{{tierRange(tier)}}</td><td>{{matrixFact(tier.allDayPrice)}}</td><td></td><td v-for="p in matrixBands(season)" :key="p" :data-period="p">{{matrixFact(tier.prices[p])}}</td></tr>
        <tr data-time-row><td colspan="3"></td><th scope="row">时间</th><td v-for="p in matrixBands(season)" :key="p" :data-period="p">{{matrixPeriod(season.periods[p])}}</td></tr>
       </tbody>
      </table>
     </div>
    </section>
   </template>
   <section v-for="(season,si) in variant==='library'?[]:record.data.seasons" :key="season.seasonId">
   <h4>{{ season.displayName ?? `季节 ${Number(si)+1}` }} · {{ seasonRule(season.applicability) }}</h4>
   <p v-for="period in periods" :key="period">{{ labels[period] }}时段：{{ season.periods[period].status==='KNOWN' ? season.periods[period].intervals.map((v:any)=>`${time(v.startMinute)}–${time(v.endMinute)}`).join('、') : season.periods[period].status==='UNKNOWN'?'未提供':'不适用' }}</p>
   <div class="tou-table-region" tabindex="0" role="region" aria-label="居民阶梯价格表"><table class="tou-period-table"><thead><tr><th>阶梯电量（kWh）</th><th>全天价</th><th v-for="p in periods" :key="p">{{ labels[p] }}价</th></tr></thead><tbody><tr v-for="(tier,ti) in season.tiers" :key="Number(ti)"><td>{{ tierRange(tier) }}</td><td>{{ fact(tier.allDayPrice) }}</td><td v-for="p in periods" :key="p">{{ fact(tier.prices[p]) }}</td></tr></tbody></table></div>
  </section>
  <div v-if="variant!=='library'&&overrides?.fields.length" aria-label="本项目调整"><h4>本项目调整</h4><p v-for="field in overrides.fields" :key="field.path">{{ overrideLabel(field.path) }}：{{ fact(field.value) }} · {{ field.reason }}</p></div>
  <fieldset v-if="variant!=='library'&&editable" :disabled="disabled"><legend>调整本项目电价</legend><label>价格项<select v-model="path" data-override-path><option value="">请选择价格项</option><option v-for="c in choices" :key="c.path" :value="c.path">{{ c.label }}</option></select></label><label>资料状态<select v-model="status" data-override-status><option value="KNOWN">已知</option><option value="UNKNOWN">未提供</option><option value="NOT_APPLICABLE">不适用</option></select></label><label v-if="status==='KNOWN'">价格<input v-model="value" data-override-value inputmode="decimal" /></label><label>调整说明<input v-model="reason" data-override-reason /></label><button type="button" data-apply-override :disabled="!path" @click="apply">应用到本项目</button><p v-if="error" role="alert">{{ error }}</p></fieldset>
 </section>
</template>
<style scoped>
.residential-panel{margin:1rem 0;padding:1rem;border:1px solid var(--border-color,#d9e0e7);border-radius:8px}.residential-panel fieldset{display:flex;flex-wrap:wrap;gap:.75rem}.residential-panel label{display:grid;gap:.25rem}.residential-panel p{margin:.5rem 0}
.residential-panel--library{padding:0;border:0;margin:.75rem 0}.resident-matrix{width:100%;border-collapse:collapse;min-width:36rem}.resident-matrix th,.resident-matrix td{border:1px solid var(--border-color,#d9e0e7);padding:.6rem;vertical-align:top}.resident-matrix .matrix-label{width:4rem}.resident-matrix [data-time-row] td{white-space:normal}
</style>
