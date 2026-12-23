<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,ref,useId,watch} from 'vue';
import type {EconomicProfile} from '../../application/modelEconomicDefaults';
import type {ModelCode} from '../../application/couplingTypes';
import {annualSettlementFields,annualSettlementReadOnly,annualSettlementValue,editAnnualSettlement,type AnnualSettlementField} from '../../application/couplingAnnualSettlement';
import {Exact} from '../../application/economicDecimal';
import {copyFormal} from '../../application/simulationPresets';
const props=defineProps<{electricityFromBill?:boolean|undefined;open:boolean;model:ModelCode;years:number;profile:EconomicProfile}>();
const emit=defineEmits<{cancel:[];confirm:[profile:EconomicProfile]}>();
const draft=ref<EconomicProfile>({}),errors=ref<Record<string,string>>({}),texts=ref<Record<string,string>>({}),panel=ref<HTMLElement>(),titleId=useId();let focus:HTMLElement|null=null;
watch(()=>props.open,async open=>{if(open){draft.value=copyFormal(props.profile);errors.value={};texts.value={};focus=document.activeElement as HTMLElement;await nextTick();panel.value?.focus();}else focus?.focus();},{immediate:true});
onBeforeUnmount(()=>focus?.focus());
const fields=computed(()=>annualSettlementFields(props.model,draft.value,props.electricityFromBill===true));
const rows=computed(()=>Array.from({length:Number.isSafeInteger(props.years)&&props.years>0&&props.years<=9999?props.years:0},(_,i)=>i+1));
function edit(year:number,field:AnnualSettlementField,event:Event){
 const value=(event.target as HTMLInputElement).value,key=year+':'+field.key;texts.value[key]=value;
 try{let number:string|null=null;if(value!==''){if(!(field.ratio?/^\d{1,30}(?:\.\d{1,22})?$/:/^-?\d{1,30}(?:\.\d{1,24})?$/).test(value))throw Error();const n=Exact.of(value);if(field.ratio&&(n.compare('0')<0||n.compare('100')>0))throw Error();number=field.ratio?n.div('100').text():n.text();}
  draft.value=editAnnualSettlement(draft.value,year,field.key,number);delete errors.value[key];delete texts.value[key];
 }catch{errors.value[key]=field.ratio?'比例需为0–100%。':'请填写合法单价。';}
}
function confirm(){if(Object.keys(errors.value).length||!rows.value.length)return;emit('confirm',copyFormal(draft.value));}
function keydown(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();emit('cancel');return;}if(e.key!=='Tab')return;const nodes=Array.from(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')??[]),first=nodes[0],last=nodes.at(-1);if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.value)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}
</script>
<template>
 <div v-if="open" class="annual-veil"><section class="annual-dialog" ref="panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" tabindex="-1" @keydown="keydown">
  <header><h2 :id="titleId">逐年调整</h2><button type="button" aria-label="关闭逐年调整" @click="emit('cancel')">关闭</button></header>
  <div class="annual-scroll"><table><thead><tr><th>运营年份</th><th v-for="field in fields" :key="field.key">{{field.label}}（{{field.unit}}）</th><th v-if="!fields.length">结算方式</th></tr></thead><tbody><tr v-for="year in rows" :key="year"><th>第{{year}}年</th><td v-for="field in fields" :key="field.key"><input :aria-label="'第'+year+'年'+field.label" :data-year="year" :data-annual-field="field.key" inputmode="decimal" :aria-invalid="!!errors[year+':'+field.key]||undefined" :value="texts[year+':'+field.key]??annualSettlementValue(draft,year,field)" @input="edit(year,field,$event)"/></td><td v-if="!fields.length">{{annualSettlementReadOnly(model,draft)}}</td></tr></tbody></table></div>
  <p>修改从该年起延续，后续已单独设置的年份保留。</p><p v-for="(message,key) in errors" :key="key" role="alert">{{message}}</p>
  <footer><button type="button" data-annual-cancel @click="emit('cancel')">取消</button><button type="button" data-annual-confirm @click="confirm">确定</button></footer>
 </section></div>
</template>
<style scoped>
.annual-veil{position:fixed;inset:0;z-index:1100;display:grid;place-items:center;background:#16314266;padding:1.5rem}.annual-dialog{width:min(45rem,100%);max-height:85vh;display:flex;flex-direction:column;box-sizing:border-box;padding:1.25rem;background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);border-radius:1rem;outline:0}header,footer{display:flex;align-items:center;gap:.75rem;justify-content:space-between}h2{font-size:var(--desktop-font-title);margin:0}.annual-scroll{overflow:auto;margin-top:1rem}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{border:1px solid var(--yhc-line,#dce6ee);padding:.3rem .6rem;text-align:center}th{background:var(--yhc-surface-tint,#e8f2fa);font-weight:500}thead{position:sticky;top:0}input,button{font:inherit;color:inherit;background:var(--yhc-surface,#fff);border:1px solid var(--yhc-line,#cadce8);border-radius:.4rem;padding:.4rem .65rem;box-sizing:border-box;min-height:2.25rem}input{width:100%;min-width:5rem;text-align:center}button{cursor:pointer}footer{justify-content:flex-end}footer button:last-child{background:var(--yhc-blue-action,#176197);color:#fff}p{font-size:var(--desktop-font-caption);margin:.65rem 0;color:var(--yhc-text-muted,#526d80)}[role=alert]{color:#b52d36}:is(input,button):focus-visible{outline:2px solid #237cab;outline-offset:1px}
</style>
