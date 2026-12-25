<script setup lang="ts">
/** 居民电价: the one table that the price library and the project settings show. */
import {computed,ref,watch} from 'vue';
import type {CatalogRecord} from '../../application/catalogTypes';
import {residentialMonthApplies,residentialMonths,type PriceFact,type ResidentialOverrides} from '../../application/residentialTariff';
const props=defineProps<{record:CatalogRecord;month:string;editable?:boolean;disabled?:boolean;overrides?:ResidentialOverrides | undefined}>();
const emit=defineEmits<{'edit-overrides':[value:ResidentialOverrides]}>();
const periods=['PEAK','FLAT','VALLEY'] as const;
const labels={PEAK:'峰',FLAT:'平',VALLEY:'谷'};
const fact=(f:PriceFact)=>f.status==='KNOWN'?f.value:f.status==='UNKNOWN'?'未收录':'-';
const time=(n:number)=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
const data=computed(()=>props.record.data);
const unit=computed(()=>data.value.currency==='CNY'?'元/度':data.value.energyUnit);
/** What the kWh limits are counted over. */
const basis=computed(()=>data.value.cycle.kind==='BILLING_MONTH'?'每月用电量（度）':['CALENDAR_YEAR','METERING_YEAR'].includes(data.value.cycle.kind)?'每年用电量（度）':'用电量（度）');
const facts=computed(()=>[
 `${data.value.effectiveFromMonth} 起执行${data.value.effectiveToMonthExclusive?`，到 ${data.value.effectiveToMonthExclusive} 换新价格`:''}`,
 `单位：${unit.value}`,...(data.value.taxTreatment==='INCLUDED'?['含税']:data.value.taxTreatment==='EXCLUDED'?['不含税']:[])]);
const bandsOf=(season:any):(keyof typeof labels)[]=>periods.filter(p=>season.periods[p].status==='KNOWN'||season.tiers.some((t:any)=>t.prices[p].status==='KNOWN'));
const seasons=computed(()=>data.value.seasons.map((season:any,index:number)=>({season,index,bands:bandsOf(season),
 title:season.applicability.kind==='ALL_YEAR'?'全年':season.applicability.kind==='MONTHS'?residentialMonths(season.applicability.months):season.applicability.kind==='DATE_RANGE'?`${season.applicability.startMonthDay} 至 ${season.applicability.endMonthDayExclusive}（不含当天）`:'适用月份未收录',
 current:data.value.seasons.length>1&&residentialMonthApplies(season,Number(props.month.slice(5)))})));
const bandsMissing=computed(()=>data.value.seasons.every((s:any)=>!bandsOf(s).length)&&data.value.seasons.some((s:any)=>periods.some(p=>s.periods[p].status==='UNKNOWN')));
const incompleteBounds=computed(()=>data.value.seasons.some((season:any)=>season.tiers.some((tier:any)=>tier.lowerExclusiveKwh==='UNKNOWN'||tier.upperInclusiveKwh==='UNKNOWN')));
function tierRange(tier:{lowerExclusiveKwh:string;upperInclusiveKwh:string|null}){
 const lower=tier.lowerExclusiveKwh,upper=tier.upperInclusiveKwh;
 if(lower==='UNKNOWN'||upper==='UNKNOWN')return '未收录';
 return upper===null?(Number(lower)===0?'不分档':`${lower} 以上`):Number(lower)===0?`${upper} 及以下`:`${lower} 至 ${upper}`;
}
const hoursOf=(period:any)=>period.status==='KNOWN'?period.intervals.map((v:any)=>`${time(v.startMinute)}–${time(v.endMinute)}`).join('、'):period.status==='UNKNOWN'?'未收录':'-';
const path=ref(''),status=ref<PriceFact['status']>('KNOWN'),value=ref(''),reason=ref(''),error=ref('');
watch(()=>[props.record.release.releaseId,props.month],()=>{path.value='';value.value='';reason.value='';status.value='KNOWN';error.value='';});
const choices=computed(()=>seasons.value.flatMap((row:any)=>row.season.tiers.flatMap((_:unknown,ti:number)=>(['allDayPrice',...row.bands.map((p:string)=>`prices/${p}`)] as string[]).map(p=>({path:`seasons/${row.index}/tiers/${ti}/${p}`,label:`${row.title} · 第${ti+1}档 · ${p==='allDayPrice'?'不分时电价':labels[p.slice(7) as keyof typeof labels]+'价'}`})))));
function apply(){
 if(!path.value||props.disabled)return;
 if(status.value==='KNOWN'&&!/^[0-9]+(?:\.[0-9]+)?$/.test(value.value)){error.value='请填写不小于 0 的数字。';return;}
 const field={path:path.value,value:{status:status.value,value:status.value==='KNOWN'?value.value:null},reason:reason.value};
 emit('edit-overrides',{selectionReleaseId:props.record.release.releaseId,fields:[...(props.overrides?.fields??[]).filter(f=>f.path!==path.value),field]});error.value='';
}
function overrideLabel(path:string){return choices.value.find((c:{path:string;label:string})=>c.path===path)?.label??'项目电价';}
</script>
<template>
 <section class="residential-panel" aria-label="居民阶梯电价">
  <header><h3>{{ data.displayName }}</h3><p>{{ facts.join(' · ') }}</p></header>
  <p v-if="incompleteBounds">各档电量还不完整，暂时不能按档计算电费。</p>
  <div v-for="row in seasons" :key="row.index" class="tou-table-region" tabindex="0" role="region" :aria-label="`${row.title}居民电价`">
   <h4>{{ row.title }}<span v-if="row.current" data-current-season>所选月份用这一组</span></h4>
   <table class="tou-period-table resident-matrix" data-residential-matrix>
    <thead><tr><th scope="col">档位</th><th scope="col">{{ basis }}</th><th scope="col">不分时电价</th><th v-for="p in row.bands" :key="p" scope="col">{{ labels[p as keyof typeof labels] }}价</th></tr></thead>
    <tbody>
     <tr v-for="(tier,ti) in row.season.tiers" :key="Number(ti)" data-tier-row><th scope="row">第{{ Number(ti)+1 }}档</th><td>{{ tierRange(tier) }}</td><td>{{ fact(tier.allDayPrice) }}</td><td v-for="p in row.bands" :key="p" :data-period="p">{{ fact(tier.prices[p]) }}</td></tr>
     <tr v-if="row.bands.length" data-time-row><th scope="row" colspan="3">时段</th><td v-for="p in row.bands" :key="p" :data-period="p">{{ hoursOf(row.season.periods[p]) }}</td></tr>
    </tbody>
   </table>
  </div>
  <p v-if="bandsMissing" class="residential-note">这个地区的峰谷电价暂未收录，按不分时电价计算。</p>
  <div v-if="overrides?.fields.length" aria-label="本项目调整"><h4>本项目调整</h4><p v-for="field in overrides.fields" :key="field.path">{{ overrideLabel(field.path) }}：{{ fact(field.value) }} · {{ field.reason }}</p></div>
  <fieldset v-if="editable" :disabled="disabled"><legend>调整本项目电价</legend><label>价格项<select v-model="path" data-override-path><option value="">请选择价格项</option><option v-for="c in choices" :key="c.path" :value="c.path">{{ c.label }}</option></select></label><label>这个价格<select v-model="status" data-override-status><option value="KNOWN">填写价格</option><option value="UNKNOWN">暂时没有</option><option value="NOT_APPLICABLE">不适用</option></select></label><label v-if="status==='KNOWN'">价格<input v-model="value" data-override-value inputmode="decimal" /></label><label>调整说明<input v-model="reason" data-override-reason /></label><button type="button" data-apply-override :disabled="!path" @click="apply">应用到本项目</button><p v-if="error" role="alert">{{ error }}</p></fieldset>
 </section>
</template>
<style scoped>
.residential-panel{margin:.75rem 0}.residential-panel header{display:flex;flex-wrap:wrap;gap:.25rem 1rem;align-items:baseline}.residential-panel h3{margin:0}.residential-panel p{margin:.35rem 0}.residential-panel header p,.residential-note{color:#526d80}
.residential-panel fieldset{display:flex;flex-wrap:wrap;gap:.75rem}.residential-panel label{display:grid;gap:.25rem}
.resident-matrix{width:100%;min-width:30rem;margin:.5rem 0;border-collapse:collapse}.residential-panel h4{margin:.5rem .6rem 0;font-size:1em}.residential-panel h4 span{margin-left:.6rem;color:#1767a8;font-weight:400}
.resident-matrix th,.resident-matrix td{padding:.5rem .6rem;text-align:left;border:1px solid var(--border-color,#d9e0e7);vertical-align:top}
</style>
