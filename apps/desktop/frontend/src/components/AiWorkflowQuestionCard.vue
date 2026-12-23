<script lang="ts">
export interface AiQuestionOption{value:string;label:string;detail?:string;disabled?:boolean}
export interface AiQuestionField{id:string;label:string;kind:'text'|'decimal'|'select'|'radio';manual?:{unit:string;placeholder?:string;value?:string;quantity?:{model:'PV'|'STORAGE';facts:import('../application/couplingSizing').CouplingSizingFacts}};required?:boolean;value?:string;placeholder?:string;options?:AiQuestionOption[];pattern?:string;maxLength?:number}
export interface AiQuestionAnswer{choice:string;choices:string[];values:Record<string,string>;comment:string}
</script>
<script setup lang="ts">
import {ref,useId,watch} from 'vue';
import AiCapacityManualInput from './AiCapacityManualInput.vue';
const props=withDefaults(defineProps<{cardId:string;title:string;description?:string;mode:'single'|'multiple'|'form'|'actions'|'confirm';options?:readonly AiQuestionOption[];fields?:readonly AiQuestionField[];allowOther?:boolean;initialChoice?:string;submitLabel?:string;submitDisabled?:boolean;busy?:boolean;cancelable?:boolean;error?:string}>(),{cancelable:true});
const emit=defineEmits<{submit:[answer:AiQuestionAnswer];cancel:[]}>();
const manualValid=ref<Record<string,boolean>>({});
const composing=ref(false);let imeEnter=false;const edited=new Set<string>();
const group=useId(),choice=ref(''),choices=ref<string[]>([]),values=ref<Record<string,string>>({}),comment=ref(''),validation=ref('');
watch(()=>props.cardId,()=>{composing.value=false;imeEnter=false;manualValid.value={};edited.clear();choice.value=props.initialChoice??'';choices.value=[];values.value=Object.fromEntries((props.fields??[]).flatMap(f=>[[f.id,f.value??''],...(f.manual?[[f.id+'-manual',f.manual.value??'']]:[])]));comment.value='';validation.value='';},{immediate:true});
watch(()=>props.fields,fields=>{for(const field of fields??[])if(!edited.has(field.id))values.value[field.id]=field.value??'';});
function keydown(event:KeyboardEvent){if(event.key==='Enter'&&(event.isComposing||composing.value||event.keyCode===229)){imeEnter=true;event.preventDefault();event.stopPropagation();}}
function submit(action?:string){
 if(props.busy||props.submitDisabled||composing.value||imeEnter)return;
 validation.value='';
 for(const field of props.fields??[]){
  const raw=(values.value[field.id]??'').trim();
  if(field.required&&!raw){validation.value='请填写'+field.label+'。';return;}
  if(raw&&(field.kind==='decimal'&&!new RegExp(field.pattern??'^\\d+(?:\\.\\d{1,4})?$','u').test(raw)||(field.kind==='select'||field.kind==='radio')&&!(field.manual&&raw==='OTHER')&&!field.options?.some(o=>o.value===raw&&!o.disabled))){validation.value=field.label+'格式或选项不适用，请核对。';return;}
  if(field.manual&&raw==='OTHER'){if(manualValid.value[field.id]===false){validation.value='请核对'+field.label+'的数量。';return;}const custom=(values.value[field.id+'-manual']??'').trim();if(!custom||!/^\d{1,12}(?:\.\d{1,4})?$/.test(custom)){validation.value='请填写'+field.label+'的有效数值。';return;}}
 }
 const selected=action??choice.value;
 if(props.mode==='single'&&!props.options?.some(o=>o.value===selected&&!o.disabled)&&!(props.allowOther&&selected==='OTHER')){validation.value='请选择一项，或自行填写。';return;}
 if(selected==='OTHER'&&!comment.value.trim()){validation.value='请填写其他说明。';return;}
 if(props.mode==='multiple'&&(!choices.value.length||choices.value.some(v=>!props.options?.some(o=>o.value===v&&!o.disabled)))){validation.value='请至少选择一个有效选项。';return;}
 emit('submit',{choice:selected,choices:[...choices.value],values:{...values.value},comment:comment.value.trim()});
}
</script>
<template>
 <section class="ai-question" :aria-label="title" data-ai-question-card>
  <header><strong>{{title}}</strong><slot name="badge" /></header>
  <p v-if="description">{{description}}</p>
  <form @submit.prevent="submit()" @compositionstart="composing=true" @compositionend="composing=false" @keydown="keydown" @keyup="imeEnter=false">
   <slot name="before-fields" />
    <fieldset v-if="mode==='single'||mode==='multiple'"><legend class="sr-only">{{title}}</legend>
    <label v-for="option in options??[]" :key="option.value" class="option"><input v-if="mode==='single'" v-model="choice" type="radio" :name="group" :value="option.value" :disabled="busy||option.disabled"><input v-else v-model="choices" type="checkbox" :value="option.value" :disabled="busy||option.disabled"><span>{{option.label}}<small v-if="option.detail">{{option.detail}}</small></span></label>
    <label v-if="allowOther&&mode==='single'" class="option"><input v-model="choice" type="radio" :name="group" value="OTHER" :disabled="busy">其他／自行填写</label>
   </fieldset>
   <div v-if="fields?.length" class="fields"><template v-for="field in fields" :key="field.id">
    <fieldset v-if="field.kind==='radio'" class="radio-field"><legend>{{field.label}}<span v-if="field.required" aria-hidden="true"> *</span></legend>
     <label v-for="option in field.options??[]" :key="option.value" class="radio-row" :class="{'selected':values[field.id]===option.value}"><input v-model="values[field.id]" type="radio" :name="group+'-'+field.id" :value="option.value" :disabled="busy||option.disabled" :data-field="field.id" @change="edited.add(field.id)"><span>{{option.label}}<small v-if="option.detail">{{option.detail}}</small></span></label>
     <div v-if="field.manual" class="radio-row manual-row" :class="{'selected':values[field.id]==='OTHER'}"><label><input v-model="values[field.id]" type="radio" :name="group+'-'+field.id" value="OTHER" :disabled="busy" @change="edited.add(field.id)"><span>自行填写</span></label><label class="manual-value"><span class="sr-only">{{field.label}}自行填写</span><input v-model="values[field.id+'-manual']" :data-field="field.id+'-manual'" inputmode="decimal" maxlength="17" :disabled="busy" :placeholder="field.manual.placeholder??'输入容量'" @input="edited.add(field.id);values[field.id]='OTHER'"><span>{{field.manual.unit}}</span></label></div>
    </fieldset>
    <div v-else class="field"><label :for="group+'-'+field.id">{{field.label}}<span v-if="field.required" aria-hidden="true"> *</span></label>
    <select v-if="field.kind==='select'" :id="group+'-'+field.id" v-model="values[field.id]" @change="edited.add(field.id)" :data-field="field.id" :disabled="busy" :aria-required="field.required"><option value="" disabled>请选择</option><option v-for="option in field.options??[]" :key="option.value" :value="option.value" :disabled="option.disabled">{{option.label}}</option><option v-if="field.manual" value="OTHER">自行填写</option></select>
    <AiCapacityManualInput v-if="field.kind==='select'&&field.manual?.quantity" v-show="values[field.id]==='OTHER'" :key="cardId+'-'+field.id" :model="field.manual.quantity.model" :facts="field.manual.quantity.facts" :value="values[field.id+'-manual']??''" :field-id="field.id" :label="field.label" :disabled="busy===true" @update:value="value=>{values[field.id+'-manual']=value;edited.add(field.id)}" @validity="value=>manualValid[field.id]=value" />
    <span v-else-if="field.kind==='select'&&field.manual&&values[field.id]==='OTHER'" class="manual-value"><input v-model="values[field.id+'-manual']" :data-field="field.id+'-manual'" :aria-label="field.label+'自行填写'" inputmode="decimal" maxlength="17" :disabled="busy" :placeholder="field.manual.placeholder??'输入容量'" @input="edited.add(field.id)"><span>{{field.manual.unit}}</span></span>
    <input v-if="field.kind!=='select'" :id="group+'-'+field.id" v-model="values[field.id]" @input="edited.add(field.id)" @change="edited.add(field.id)" :data-field="field.id" :inputmode="field.kind==='decimal'?'decimal':undefined" :disabled="busy" :maxlength="field.maxLength??500" :placeholder="field.placeholder" :aria-required="field.required">
   </div></template></div>
   <slot name="body" :values="values" :choice="choice" />
   <label v-if="allowOther" class="comment">补充说明／自行填写<textarea v-model="comment" :disabled="busy" maxlength="2000" rows="2" /></label>
   <p v-if="validation||error" role="alert">{{validation||error}}</p>
   <footer v-if="mode==='actions'"><button v-for="option in options??[]" :key="option.value" type="button" :data-option="option.value" :disabled="busy||option.disabled" @click="submit(option.value)">{{option.label}}</button></footer>
   <footer v-else><button v-if="cancelable!==false" type="button" data-card-cancel :disabled="busy" @click="emit('cancel')">取消</button><button type="submit" class="primary" data-card-submit @pointerdown="imeEnter=false" :disabled="busy||submitDisabled">{{submitLabel??'确认并提交'}}</button></footer>
  </form>
 </section>
</template>
<style scoped>
.ai-question{border:1px solid var(--approved-line,#cadce8);border-radius:.8rem;padding:1rem;margin:.75rem 0;background:var(--approved-surface,#f7fbff);color:var(--approved-text,#17394f)}header,footer{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap}header{justify-content:space-between}p{margin:.6rem 0;line-height:1.5}fieldset{display:flex;flex-wrap:wrap;gap:.5rem 1rem;padding:0;margin:.75rem 0;border:0}.option{display:flex;align-items:flex-start;gap:.4rem;cursor:pointer}.option small{display:block;color:#516779}input[type=radio],input[type=checkbox]{margin:.25rem 0}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:.75rem}.fields label,.fields .field,.comment{display:flex;flex-direction:column;gap:.35rem}.comment{margin-top:.75rem}input:not([type=radio]):not([type=checkbox]),select,textarea{box-sizing:border-box;font:inherit;min-height:2.6rem;padding:.4rem .6rem;max-width:100%;width:100%;border:1px solid #cadce8;border-radius:.45rem;background:white;color:inherit}textarea{resize:vertical}footer{justify-content:flex-end;margin-top:.85rem}button{font:inherit;min-height:2.65rem;padding:.4rem .85rem;border:1px solid #cadce8;border-radius:.5rem;background:white;color:inherit;cursor:pointer}button.primary{background:var(--approved-blue,#165b91);color:white;border-color:transparent}button:disabled{opacity:.5;cursor:default}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid #5b9ac8;outline-offset:2px}[role=alert]{color:#a62c32}.radio-field{display:flex;flex-direction:column;gap:.45rem;min-width:0;margin:0}.radio-field legend{margin-bottom:.5rem}.fields .radio-row{display:flex;flex-direction:row;align-items:center;gap:.65rem;box-sizing:border-box;min-height:2.8rem;padding:.55rem .7rem;border:1px solid var(--approved-line,#cadce8);border-radius:.5rem;background:var(--approved-surface,#fff);cursor:pointer}.radio-row.selected{border-color:var(--approved-blue,#165b91);background:var(--approved-active,#e9f3fc)}.radio-row small{display:block}.manual-row{flex-wrap:wrap}.fields .manual-row>label{display:flex;flex-direction:row;align-items:center;gap:.65rem}.fields .manual-value{display:flex;flex-direction:row;align-items:center;gap:.5rem;flex:1;min-width:min(100%,12rem)}.manual-value input{min-width:0;flex:1}.manual-value>span:last-child{white-space:nowrap}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
</style>
