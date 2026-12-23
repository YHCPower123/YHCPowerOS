<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {modelQuantity,quantityCapacity,type CouplingSizingFacts} from '../application/couplingSizing';
import {storageDeviceQuantity} from '../application/formalStorageWorkflow';
const props=defineProps<{model:'PV'|'STORAGE';facts:CouplingSizingFacts;value:string;fieldId:string;label:string;disabled?:boolean}>();
const emit=defineEmits<{'update:value':[value:string];validity:[valid:boolean]}>();
const quantityDraft=ref<string|null>(null),error=ref('');let ownValue:string|null=null;
const rating=computed(()=>props.model==='PV'?props.facts.ratedModuleWp:props.facts.ratedStorageKwh);
const ratingReady=computed(()=>{try{return modelQuantity(props.model,{[props.model==='PV'?'capacityKw':'capacityKwh']:'1'},props.facts)!==null;}catch{return false;}});
const quantity=computed(()=>modelQuantity(props.model,{[props.model==='PV'?'capacityKw':'capacityKwh']:props.value},props.facts));
const quantityValue=computed(()=>{
 if(quantityDraft.value!==null)return quantityDraft.value;
 if(!quantity.value)return '';
 if(props.model==='PV')return quantity.value.integer?quantity.value.display:'';
 const value=storageDeviceQuantity(props.value,rating.value!,2).display,[whole,tail='']=value.split('.');return whole+'.'+tail.padEnd(2,'0');
});
const hint=computed(()=>!ratingReady.value?(props.model==='PV'?'未读取到当前组件规格，暂不能换算块数。':'未读取到当前单柜容量，暂不能换算台数。'):props.model==='PV'&&!quantity.value?.integer&&quantity.value?'当前容量折算 '+quantity.value.display+' 块；可输入整数块数，原容量不会自动取整。':props.model==='STORAGE'?'按当前单台 '+rating.value+' kWh 折算，保留两位小数；仅供测算，不是订购台数。':'按当前组件 '+rating.value+' Wp 换算。');
function valid(value:boolean){emit('validity',value);}
function capacityInput(event:Event){quantityDraft.value=null;error.value='';valid(true);ownValue=(event.target as HTMLInputElement).value;emit('update:value',ownValue);}
function countInput(event:Event){
 const value=(event.target as HTMLInputElement).value;quantityDraft.value=value;error.value='';
 if(!value){ownValue='';emit('update:value','');valid(true);return;}
 if(props.model==='PV'&&(!/^\d{1,12}$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<=0))error.value='组件数量请填写大于 0 的整数。';
 const next=error.value?null:quantityCapacity(props.model,value,props.facts);
 if(!next){error.value||=(props.model==='PV'?'请核对组件数量和当前组件规格。':'请填写大于 0 的台数，并核对当前设备容量。');valid(false);return;}
 ownValue=next.value;emit('update:value',next.value);valid(true);
}
function countBlur(){if(!error.value)quantityDraft.value=null;}
watch(()=>props.value,value=>{if(ownValue===value){ownValue=null;return;}quantityDraft.value=null;error.value='';valid(true);});
watch(()=>[props.model,rating.value],()=>{quantityDraft.value=null;error.value='';ownValue=null;valid(true);},{immediate:true});
</script>
<template>
 <div class="manual-pair" :data-manual-capacity="model">
  <div class="pair-fields">
   <label><span>{{model==='PV'?'光伏装机容量':'储能装机容量'}}（{{model==='PV'?'kWp':'kWh'}}）</span><input :value="value" :data-field="fieldId+'-manual'" :aria-label="label+'自行填写'" inputmode="decimal" maxlength="17" :disabled="disabled" placeholder="输入容量" @input="capacityInput"></label>
   <label><span>{{model==='PV'?'组件数量（块）':'储能折算台数（台）'}}</span><input :value="quantityValue" :data-field="fieldId+'-quantity'" :aria-label="model==='PV'?'光伏组件数量（块）':'储能折算台数（台）'" :inputmode="model==='PV'?'numeric':'decimal'" maxlength="17" :disabled="disabled||!ratingReady" :aria-invalid="!!error||undefined" placeholder="输入数量" @input="countInput" @blur="countBlur"></label>
  </div>
  <small>{{hint}}</small><p v-if="error" role="alert">{{error}}</p>
 </div>
</template>
<style scoped>
.manual-pair{min-width:0}.pair-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.6rem}.pair-fields label{display:flex;flex-direction:column;gap:.35rem;min-width:0}.pair-fields span{font-size:.9em}input{box-sizing:border-box;font:inherit;min-height:2.6rem;padding:.4rem .6rem;min-width:0;max-width:100%;width:100%;border:1px solid #cadce8;border-radius:.45rem;background:white;color:inherit}input:disabled{opacity:.6}input:focus-visible{outline:3px solid #5b9ac8;outline-offset:2px}small{display:block;color:#516779;line-height:1.5;margin-top:.4rem;overflow-wrap:anywhere}[role=alert]{color:#a62c32}@media(max-width:30rem){.pair-fields{grid-template-columns:1fr}}
</style>
