<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,watch} from 'vue';
import type {CatalogRecord} from '../../application/catalogTypes';
import {catalogRegionCountries} from '../../application/catalogRegionCountries';
import type {SpotPricePort} from '../../application/spotPriceLibrary';
import templateUrl from '../../../../../../contracts/catalog/spot-price/v1/实时电价导入模板.xlsx?url';
const props=defineProps<{countryCode:string;records:readonly CatalogRecord[];port:SpotPricePort}>();
const emit=defineEmits<{cancel:[];imported:[nodeId:string];'busy-change':[value:boolean]}>();
const province=ref(''),city=ref(''),county=ref(''),name=ref(''),file=ref<File|null>(null),busy=ref(false),error=ref(''),dragging=ref(false);
const dialog=ref<HTMLElement|null>(null),input=ref<HTMLInputElement|null>(null);const previous=document.activeElement as HTMLElement|null;
const hierarchy=computed(()=>catalogRegionCountries(props.records));
const provinces=computed(()=>hierarchy.value.regionsByCountry[props.countryCode]??[]);
const cities=computed(()=>(hierarchy.value.childrenByParent[province.value]??[]).filter(r=>r.level==='CITY'));
const counties=computed(()=>(hierarchy.value.childrenByParent[city.value]??[]).filter(r=>['COUNTY','DISTRICT'].includes(r.level)));
watch(province,()=>{city.value='';county.value='';},{flush:'sync'});watch(city,()=>{county.value='';},{flush:'sync'});
const ready=computed(()=>!!province.value&&!!city.value&&!!county.value&&!!name.value.trim()&&!!file.value&&!busy.value);
watch(busy,value=>emit('busy-change',value),{flush:'sync'});
function choose(files:FileList|File[]|null){error.value='';file.value=null;if(!files?.length)return;if(files.length!==1){error.value='每次请选择一个节点的文件。';return;}const value=files[0]!;if(!value.name.toLowerCase().endsWith('.xlsx')){error.value='请选择 Excel（.xlsx）文件。';return;}if(!value.size||value.size>64*1024*1024){error.value='文件为空或超过 64 MB。';return;}file.value=value;}
function drop(event:DragEvent){dragging.value=false;if(!busy.value)choose(event.dataTransfer?.files??null);}
function close(){if(!busy.value)emit('cancel');}
function keys(event:KeyboardEvent){if(event.key==='Escape'){event.preventDefault();close();}if(event.key==='Tab'){const items=Array.from(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]')??[]).filter(el=>!el.hidden);const first=items[0],last=items.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}
async function submit(){if(!ready.value||!file.value)return;busy.value=true;error.value='';try{const node=await props.port.importFile({countryCode:props.countryCode,provinceObjectId:province.value,cityObjectId:city.value,countyObjectId:county.value,displayName:name.value.trim()},file.value);emit('imported',node);}catch(cause){const located=String(cause).match(/SPOT_([A-Z_]+):(\d+):(\d+)/);error.value=located&&Number(located[2])?`第 ${located[2]} 行、第 ${located[3]} 列无法导入，请检查日期、整点时间、价格或重复记录。`:'文件未导入，请核对三列表头、地区和数据格式后重试。';}finally{busy.value=false;}}
onMounted(async()=>{await nextTick();dialog.value?.querySelector<HTMLElement>('select')?.focus();});onUnmounted(()=>previous?.focus());
</script>
<template><div class="spot-modal-mask" @click.self="close"><section ref="dialog" class="spot-modal" role="dialog" aria-modal="true" aria-labelledby="spot-upload-title" @keydown="keys">
<header><h2 id="spot-upload-title">上传节点电价</h2><button aria-label="关闭上传弹窗" title="关闭" :disabled="busy" @click="close">×</button></header>
<div class="spot-location"><label>省级区域<select v-model="province" aria-label="省级区域" :disabled="busy"><option value="">请选择</option><option v-for="r in provinces" :key="r.id" :value="r.id">{{r.label}}</option></select></label><label>城市<select v-model="city" aria-label="城市" :disabled="busy||!province"><option value="">请选择</option><option v-for="r in cities" :key="r.id" :value="r.id">{{r.label}}</option></select></label><label>区县<select v-model="county" aria-label="区县" :disabled="busy||!city"><option value="">请选择</option><option v-for="r in counties" :key="r.id" :value="r.id">{{r.label}}</option></select></label></div>
<label class="spot-node-name">节点名称<input v-model="name" maxlength="200" aria-label="节点名称" :disabled="busy" /></label>
<div data-drop class="spot-drop" :class="{dragging}" @dragover.prevent="dragging=true" @dragleave.prevent="dragging=false" @drop.prevent="drop"><p>{{file?.name??'将节点电价文件拖到这里'}}</p><button :disabled="busy" @click="input?.click()">上传</button><input ref="input" hidden type="file" accept=".xlsx" aria-label="选择节点电价文件" @change="choose(($event.target as HTMLInputElement).files)" /></div>
<a :href="templateUrl" download="实时电价导入模板.xlsx">下载实时电价模板</a>
<p class="spot-instructions">日期 YYYY-MM-DD，时间 HH:mm，每小时一行（00:00–23:00）；实时电价为元/kWh，保留六位小数。一份文件对应一个节点，可跨月、跨年。</p>
<p v-if="error" role="alert">{{error}}</p><p v-if="busy" role="status">正在导入，请稍候…</p>
<footer><button :disabled="busy" @click="close">取消</button><button data-submit class="primary" :disabled="!ready" @click="submit">保存到我的电价库</button></footer>
</section></div></template>
<style scoped>
.spot-modal-mask{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:1rem;background:#08213977}.spot-modal{width:min(46rem,100%);max-height:90vh;overflow:auto;box-sizing:border-box;padding:1.5rem;border-radius:1rem;background:var(--yhc-surface,#fff);color:var(--yhc-text,#17394f);box-shadow:0 1rem 3rem #08213933}.spot-modal header{display:flex;align-items:center;justify-content:space-between}.spot-modal h2{margin:0 0 1rem;font-size:var(--desktop-font-section)}.spot-location{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.75rem}.spot-modal label{display:grid;gap:.4rem;font-size:var(--desktop-font-body)}.spot-node-name{margin:1rem 0}.spot-modal select,.spot-modal input,.spot-modal button{font:inherit;color:inherit;border:1px solid var(--yhc-line,#dce6ee);border-radius:.6rem;background:var(--yhc-surface,#fff);padding:.6rem .8rem;min-width:0}.spot-modal button{cursor:pointer;min-height:2.75rem}.spot-modal button:disabled{cursor:default;opacity:.55}.spot-modal .primary{color:white;background:var(--yhc-primary,#195d92)}.spot-drop{text-align:center;border:1px dashed var(--yhc-line,#bdd0df);border-radius:.75rem;padding:1.75rem;margin-bottom:.75rem;background:var(--yhc-surface-muted,#f4f8fb)}.spot-drop.dragging{outline:2px solid var(--yhc-primary,#195d92)}.spot-modal a{color:var(--yhc-primary,#195d92)}.spot-instructions{line-height:1.65;font-size:var(--desktop-font-small);color:var(--yhc-text-muted,#526d80)}.spot-modal [role=alert]{color:#ab2634}.spot-modal footer{display:flex;justify-content:flex-end;gap:.75rem;margin-top:1.25rem}.spot-modal :focus-visible{outline:2px solid var(--yhc-primary,#195d92);outline-offset:2px}@media(max-width:600px){.spot-location{grid-template-columns:1fr}}
</style>
