<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,watchEffect} from 'vue';
import {parameterFields,priceUnit,productCategories,sizeNote,type ProductRecord} from '../../application/productCatalog';
import {productVisual, mountProductVisual} from '../../application/productVisual';
import {models3d} from '../../infrastructure/models3dBridge';
import {productSubcategoryLabels} from './productLibraryFilters';
import ProductModelView from './ProductModelView.vue';
const props=defineProps<{product:ProductRecord}>();const emit=defineEmits<{close:[]}>();const closeButton=ref<HTMLButtonElement|null>(null);const previous=document.activeElement as HTMLElement|null;
const stage=ref<HTMLElement|null>(null);
const unavailable=ref(false);
const shared=computed(()=>models3d.find(props.product));const sharedFailed=ref(false);
const model=computed(()=>shared.value&&!sharedFailed.value?null:productVisual(props.product));
watchEffect(()=>{
 if (!stage.value || !model.value) return;
 try { mountProductVisual(stage.value,model.value); }
 catch { unavailable.value=true; }
});
const dialog=ref<HTMLElement|null>(null);
const isCable=computed(()=>props.product.draft.category==='MATERIAL'&&props.product.draft.subcategory==='CABLE');
function field(key:string){return (props.product.draft.parameters as unknown as Record<string,unknown>)[key];}
function label(key:string,spec:readonly [string,string,...unknown[]]){return isCable.value&&key==='nominalSectionText'?'标称截面积（mm²）':spec[0]+(spec[1]?'（'+spec[1]+'）':'');}
function display(value:unknown):string{if(value==null||value==='')return '-';if(Array.isArray(value))return value.map(x=>typeof x==='string'?x:`${x.powerKw} kW（${x.condition}）`).join('、')||'-';if(typeof value==='boolean')return value?'是':'否';const labels:Record<string,string>={GRID:'并网',HYBRID:'混合',OFFGRID:'离网',SINGLE:'单相',THREE:'三相',STEP_UP:'升压',STEP_DOWN:'降压'};return labels[String(value)]??String(value);}
function trapTab(event:KeyboardEvent){
 const controls=dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]');
 const first=controls?.[0],last=controls?.[controls.length-1];
 if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
 else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
}
onMounted(()=>closeButton.value?.focus());onUnmounted(()=>previous?.focus());
</script>
<template><div class="dialog-backdrop"><section ref="dialog" class="product-dialog product-details" role="dialog" aria-modal="true" aria-label="产品详情" @keydown.esc="emit('close')" @keydown.tab="trapTab">
<header class="dialog-heading"><h2>{{product.draft.name}}</h2><button ref="closeButton" data-close-product type="button" aria-label="关闭产品详情" @click="emit('close')">×</button></header>
<div class="details-content"><ProductModelView v-if="shared && !sharedFailed" :model="shared" @failed="sharedFailed=true" />
<template v-else-if="model && !unavailable">
<div ref="stage"></div>
</template>
<p v-else role="status">暂无 3D 模型</p>
<h3>基本资料</h3><dl><dt>类别</dt><dd>{{productCategories.find(c=>c[0]===product.draft.category)?.[1]}}</dd><dt>子类</dt><dd>{{productSubcategoryLabels[product.draft.category]?.[product.draft.subcategory]??display(product.draft.subcategory)}}</dd><dt>品牌</dt><dd>{{display(product.draft.brand)}}</dd><dt>型号</dt><dd>{{display(product.draft.model)}}</dd><dt>描述</dt><dd>{{display(product.draft.description)}}</dd></dl>
<h3>技术参数</h3><dl><template v-for="(spec,key) in parameterFields[product.draft.category]" :key="key"><dt>{{label(String(key),spec)}}</dt><dd>{{display(field(String(key)))}}</dd></template><template v-if="isCable"><dt>线缆分类</dt><dd>未提供</dd><dt>线芯数</dt><dd>未提供</dd></template></dl>
<h3>价格</h3><dl><dt>单价（{{priceUnit(product.draft)}}）</dt><dd>{{display(product.draft.price.unitPrice)}}</dd><dt>单设备总价</dt><dd>{{display(product.draft.price.totalPrice)}}</dd><dt>计价基数</dt><dd>{{display(product.draft.price.basisQuantity)}} {{product.draft.price.basisUnit}}</dd><dt>计价条件</dt><dd>{{display(product.draft.price.condition)}}</dd><dt>含税说明</dt><dd>{{display(product.draft.price.taxNote)}}</dd><dt>价格范围说明</dt><dd>{{display(product.draft.price.scopeNote)}}</dd><dt>报价日期</dt><dd>{{display(product.draft.price.quoteDate)}}</dd></dl>
<h3>尺寸与重量</h3><dl><template v-for="[key,label] in [['lengthMm','长'],['widthMm','宽'],['heightMm','高'],['depthMm','深']] as const" :key="key"><dt>{{label}}（mm）</dt><dd>{{display(product.draft.dimensions[key])}}</dd></template><dt>尺寸说明</dt><dd>{{display(sizeNote(product.draft.dimensions.text))}}</dd><dt>重量（kg）</dt><dd>{{display(product.draft.weight.kg)}}</dd><dt>米重（kg/m）</dt><dd>{{display(product.draft.weight.kgPerMeter)}}</dd><dt>重量说明</dt><dd>{{display(product.draft.weight.text)}}</dd></dl></div></section></div></template>
<style>
.sku-stage{box-sizing:border-box;position:relative;padding:16px;border-radius:14px;background:linear-gradient(135deg,#f6fafb,#e1ebf0);border:1px solid #dbe6eb;margin:10px 0;color:#214152}
.sku-stage p{font-size:14px;font-weight:600;margin:0;overflow-wrap:anywhere}
.sku-stage svg{display:block;width:100%;height:clamp(215px,32vh,365px);cursor:grab;touch-action:none;filter:drop-shadow(0 12px 9px #284c6424)}
.sku-stage svg:active{cursor:grabbing}
.sku-stage div{display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin:5px 0 10px}
.sku-stage div button{font:inherit;font-size:13px;color:#174458;background:white;border:1px solid #bfd0da;border-radius:7px;padding:7px 11px;cursor:pointer}
.sku-stage div button:hover{color:white;background:#145675}
.sku-stage small{display:block;text-align:center;line-height:1.55;font-size:12px;color:#496578}
</style>
<style scoped>.product-details{width:min(800px,calc(100vw - 40px))}.details-content{padding:20px}h3{font-size:var(--desktop-font-subheading);margin:24px 0 12px}dl{display:grid;grid-template-columns:minmax(130px,1fr) minmax(0,2fr);margin:0}dt,dd{margin:0;padding:9px 12px;border-bottom:1px solid var(--approved-line);overflow-wrap:anywhere;font-size:var(--desktop-font-body)}dt{color:var(--approved-muted)}button{padding:6px 12px;border:1px solid var(--approved-line);background:white;border-radius:8px}</style>
