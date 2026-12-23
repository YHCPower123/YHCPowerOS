<script setup lang="ts">
import ListPager from '../components/ListPager.vue';
import {computed,nextTick,onUnmounted,ref,shallowRef,watch} from 'vue';import {categories,newDraft,productApi,type DeletePreview,type ProductCategory,type ProductDraft,type ProductRecord,type ProductAdminRow,type SceneEntry} from '../api/products';
import ProductEditor from '../components/products/ProductEditor.vue';import SceneProductEditor from '../components/products/SceneProductEditor.vue';
import {mountProductVisual,productVisual} from '../../../../services/platform-api/src/yhcpower_platform/identity_oem/product_visual.js';
import ModelSides from '../../../../packages/ui-components/src/model3d/ModelSides.vue';
import type {LibraryModel} from '../../../../packages/ui-components/src/model3d/library';
import {fetchModelFile,fetchModelInterior,fetchProductModels,thumbUrl} from '../api/models3d';
/** The same models as in 3D模型库; products without one keep their simple drawing. */
const models=shallowRef<Map<string,LibraryModel>|null>(null);
void fetchProductModels().then(found=>{models.value=found;}).catch(()=>{models.value=new Map();});
const modelOf=(row:{productId:string}|null)=>row?models.value?.get(row.productId):undefined;
function renderProductModel(node:unknown) {
 if (!(node instanceof HTMLElement) || !details.value) return;
 const model=productVisual({...details.value, ownership:'PLATFORM'});
 if(model){try{mountProductVisual(node,model);return;}catch{/* Keep all fields usable. */}}
 node.textContent='暂无 3D 模型';
}
// Display-only entries; never persist these navigation keys as product categories.
const productSections:Array<{key:string;label:string;category:ProductCategory;subcategory?:string}>=[
 ...categories.map(([category,label])=>({key:category,label,category})),
 {key:'CABLE',label:'线缆',category:'MATERIAL',subcategory:'CABLE'},
 {key:'TRAY',label:'桥架',category:'MATERIAL',subcategory:'TRAY'},
];
const section=ref('PV_MODULE');const selectedSection=computed(()=>productSections.find(entry=>entry.key===section.value)??productSections[0]!);
const category=computed(()=>selectedSection.value.category);
function add(){const draft=newDraft(category.value);draft.subcategory=selectedSection.value.subcategory??'';editor.value={record:null,draft};}
const emit=defineEmits<{guard:[busy:boolean]}>();const props=defineProps<{view?:'products'|'scenes'}>();const tab=computed(()=>props.view??'products');const country=ref<'CN'|'VN'>('CN');const search=ref('');const brand=ref('');const status=ref('');const rows=ref<ProductAdminRow[]>([]);const total=ref(0);const offset=ref(0);const scenes=ref<SceneEntry[]>([]);const loading=ref(false);const busy=ref(false);const notice=ref('');const editor=ref<{record:ProductRecord|null;draft:ProductDraft}|null>(null);const sceneEditor=ref<SceneEntry|null>(null);const deletion=ref<DeletePreview|null>(null);const source=ref<unknown|null>(null);const details=ref<ProductRecord|null>(null);let epoch=0;
const api=computed(()=>productApi(country.value));const guarded=computed(()=>busy.value||!!editor.value||!!sceneEditor.value||!!deletion.value||source.value!==null||details.value!==null);watch(guarded,v=>emit('guard',v));
const simpleDialog=ref<HTMLElement|null>(null);let modalFocus:HTMLElement|null=null;let alive=true;
watch(()=>deletion.value!==null||source.value!==null||details.value!==null,async open=>{if(open){if(!details.value)modalFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;await nextTick();if(alive)simpleDialog.value?.focus();}else{await nextTick();if(alive)modalFocus?.focus();}});
function modalKeys(event:KeyboardEvent){if(event.key==='Escape'&&!busy.value){event.preventDefault();deletion.value=null;source.value=null;details.value=null;}if(event.key==='Tab'){const controls=Array.from(simpleDialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')??[]);const first=controls[0],last=controls.at(-1);if(!first){event.preventDefault();return;}if(event.shiftKey&&(document.activeElement===first||document.activeElement===simpleDialog.value)){event.preventDefault();last?.focus();}else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===simpleDialog.value)){event.preventDefault();first.focus();}}}
async function load(){const ticket=++epoch;loading.value=true;notice.value='';try{if(tab.value==='products'){const result=await api.value.list({category:category.value,...(selectedSection.value.subcategory?{subcategory:selectedSection.value.subcategory}:{}),search:search.value,status:status.value,offset:offset.value,...(brand.value?{brand:brand.value}:{})});if(ticket===epoch){rows.value=result.items;total.value=result.total;}}else if(tab.value==='scenes'){const result=await api.value.scenes();if(ticket===epoch)scenes.value=result;}}catch(error){if(ticket===epoch){rows.value=[];scenes.value=[];total.value=0;notice.value=error instanceof Error?error.message:'暂时无法读取，请重试。';}}finally{if(ticket===epoch)loading.value=false;}}
watch([tab,country,section],()=>{search.value='';brand.value='';offset.value=0;rows.value=[];void load();},{immediate:true});
async function action(work:()=>Promise<unknown>,message:string){if(busy.value)return;busy.value=true;notice.value='';try{await work();await load();if(!notice.value)notice.value=message;}catch(error){notice.value=error instanceof Error?error.message:'操作未完成，请重试。';}finally{busy.value=false;}}
async function showDetails(row:ProductRecord,event:MouseEvent){
 if(guarded.value)return;
 const trigger=event.currentTarget instanceof HTMLElement?event.currentTarget:null;
 busy.value=true;notice.value='';
 try{
  const result=await api.value.details(row.productId);
  if(alive){
   modalFocus=trigger;
   details.value=result.current??result.draft;
  }
 }catch{if(alive)notice.value='暂时无法读取产品详情，请重试。';}
 finally{if(alive)busy.value=false;}
}
async function edit(row:ProductRecord){await action(async()=>{const detail=await api.value.details(row.productId);editor.value={record:detail.draft,draft:detail.draft.draft};},'');}
async function save(draft:ProductDraft){await action(async()=>{await api.value.save(draft,editor.value?.record??null);editor.value=null;},'已保存草稿。');}
async function preview(row:ProductRecord){await action(async()=>{deletion.value=await api.value.preview(row.productId);},'');}
async function remove(){if(!deletion.value)return;const proof=deletion.value;await action(async()=>{await api.value.remove(proof.productId,proof.previewDigest);deletion.value=null;},'已删除产品，项目已保存选值不变。');}
function next(delta:number){offset.value+=delta;void load();}
const orderedScenes=computed(()=>[...scenes.value].sort((a,b)=>['户用','工商业','集中式'].indexOf(a.reference.primaryClass??'')-['户用','工商业','集中式'].indexOf(b.reference.primaryClass??'')||(a.reference.order??0)-(b.reference.order??0)));
const sceneClasses=['户用','工商业','集中式'];const sceneClass=ref('');const sceneSearch=ref('');const sceneStatus=ref<''|'published'|'unpublished'|'draft'>('');const scenePage=ref(0);
const hasDraft=(entry:(typeof scenes.value)[number])=>!!entry.draft&&entry.draft.revision!==entry.current?.revision;
const matchedScenes=computed(()=>orderedScenes.value.filter(entry=>(!sceneClass.value||entry.reference.primaryClass===sceneClass.value)&&(!sceneSearch.value.trim()||entry.reference.name.includes(sceneSearch.value.trim()))&&(!sceneStatus.value||(sceneStatus.value==='draft'?hasDraft(entry):!!entry.current===(sceneStatus.value==='published')))));
const shownScenes=computed(()=>matchedScenes.value.slice(scenePage.value*20,(scenePage.value+1)*20));watch([sceneClass,sceneSearch,sceneStatus,country],()=>{scenePage.value=0});
onUnmounted(()=>{alive=false;epoch++;emit('guard',false);});
</script>
<template><section class="catalog-view products-admin"><p role="status" aria-live="polite">{{loading?'正在读取…':notice}}</p><label class="country">国家／地区<select v-model="country" :disabled="guarded"><option value="CN">中国</option><option value="VN">越南</option></select></label>
<template v-if="tab==='products'"><form class="toolbar" @submit.prevent="offset=0;load()"><label>类别<select v-model="section" :disabled="guarded"><option v-for="entry in productSections" :key="entry.key" :value="entry.key">{{entry.label}}</option></select></label><label>名称或型号<input v-model="search" :disabled="guarded" /></label><label>品牌<input name="product-brand-filter" v-model="brand" maxlength="300" :disabled="guarded" /></label><label>发布状态<select v-model="status" :disabled="guarded"><option value="">全部状态</option><option value="DRAFT">草稿</option><option value="PUBLISHED">已发布</option><option value="STOPPED">已停用</option></select></label><button :disabled="guarded||loading">查询</button><button data-new-platform-product type="button" class="list-toolbar-end" :disabled="guarded" @click="add">新增产品</button></form><div class="table-scroll"><table><thead><tr><th>产品</th><th>单价</th><th>单设备总价</th><th>状态</th><th>操作</th></tr></thead><tbody><tr v-for="row in rows" :key="row.productId"><td><div class="product-cell"><img v-if="modelOf(row)" :src="thumbUrl(modelOf(row)!)" alt="" width="80" height="60" loading="lazy"><div><b>{{row.draft.name}}</b><small>{{row.draft.brand}} {{row.draft.model}}</small></div></div></td><td>{{row.draft.price.unitPrice??'-'}} {{row.draft.price.currency==='CNY'?'元':row.draft.price.currency}}/{{row.draft.price.basisUnit??'-'}}</td><td>{{row.draft.price.totalPrice??'-'}}</td><td>{{row.status==='PUBLISHED'?'已发布':row.status==='STOPPED'?'已停用':'草稿'}}<small v-if="row.status==='DRAFT'&&row.currentStatus">{{row.currentStatus==='PUBLISHED'?'已有发布版本':'发布版本已停用'}}</small></td><td class="actions"><button data-platform-product-details :disabled="guarded" @click="showDetails(row,$event)">详情</button><button :disabled="guarded" @click="edit(row)">编辑</button><button :disabled="guarded||row.status==='PUBLISHED'" @click="action(()=>api.publish(row.productId,row.revision),'已发布。')">发布</button><button :disabled="guarded||row.currentStatus!=='PUBLISHED'||row.currentRevision===null" @click="action(()=>api.stop(row.productId,row.currentRevision!),'已停用。')" class="danger">停用</button><button :disabled="guarded" @click="action(async()=>{source=(await api.details(row.productId)).source??{}},'')">来源</button><button data-delete-platform-product :disabled="guarded" @click="preview(row)" class="danger">删除</button></td></tr></tbody></table><p v-if="!loading&&!rows.length" class="empty">暂无符合条件的产品。</p></div><footer class="pagination"><span>{{total}}个产品</span><button :disabled="guarded||loading||offset===0" @click="next(-50)">上一页</button><button :disabled="guarded||loading||offset+50>=total" @click="next(50)">下一页</button></footer></template>
<section v-else-if="tab==='scenes'" class="records"><div class="list-toolbar"><label>应用分类<select v-model="sceneClass" data-scene-class><option value="">全部分类</option><option v-for="name in sceneClasses" :key="name">{{name}}</option></select></label><label>场景名称<input v-model="sceneSearch" type="search" data-scene-search placeholder="输入场景名称" /></label><label>状态<select v-model="sceneStatus" data-scene-status><option value="">全部状态</option><option value="published">已发布</option><option value="unpublished">未发布</option><option value="draft">有草稿</option></select></label></div><article v-for="entry in shownScenes" :key="entry.reference.sceneId"><div><strong>{{entry.reference.primaryClass}} · {{entry.reference.name}}</strong><small>{{entry.current?'已发布':'未发布'}}{{entry.draft&&entry.draft.revision!==entry.current?.revision?' · 有草稿':''}}</small></div><div class="actions"><button class="quiet" :disabled="guarded" @click="sceneEditor=entry">设置匹配产品</button><button class="quiet" :disabled="guarded||!entry.draft||entry.current?.revision===entry.draft?.revision" @click="action(()=>api.publishScene(entry.reference.sceneId,entry.draft!.revision),'已发布场景匹配。')">发布</button></div></article><p v-if="!loading&&!matchedScenes.length" class="empty">没有符合条件的场景。</p><ListPager v-if="matchedScenes.length" v-model="scenePage" :total="matchedScenes.length" unit="个场景" /></section>
<div v-if="details" class="overlay">
 <section ref="simpleDialog" class="dialog source platform-product-details" tabindex="-1" @keydown="modalKeys" role="dialog" aria-modal="true" aria-label="产品详情">
  <header><h2>{{details.draft.name}}</h2><button type="button" aria-label="关闭产品详情" @click="details=null">关闭</button></header>
  <ModelSides v-if="modelOf(details)" :load="()=>fetchModelFile(modelOf(details)!)" :model-key="modelOf(details)!.file" :label="details.draft.name" :interior="modelOf(details)!.interior" :load-interior="fetchModelInterior" :topology="modelOf(details)!.topology" :section="modelOf(details)!.section" />
  <div v-else-if="models" :ref="renderProductModel" class="admin-product-shape"></div>
  <h3>基本资料</h3>
  <dl><dt>类别</dt><dd>{{categories.find(row=>row[0]===details?.draft.category)?.[1]}}</dd>
   <dt>子类</dt><dd>{{details.draft.subcategory||'—'}}</dd>
   <dt>品牌</dt><dd>{{details.draft.brand||'—'}}</dd>
   <dt>型号</dt><dd>{{details.draft.model||'—'}}</dd>
   <dt>描述</dt><dd>{{details.draft.description||'—'}}</dd>
  </dl>
 </section>
</div>
<ProductEditor v-if="editor" :draft="editor.draft" :busy="busy" @save="save" @close="editor=null" /><SceneProductEditor v-if="sceneEditor" :entry="sceneEditor" :country="country" :busy="busy" @close="sceneEditor=null" @save="(association,revision)=>action(async()=>{await api.saveScene(association,revision);sceneEditor=null},'已保存场景草稿。')" />
<div v-if="deletion" class="overlay"><section ref="simpleDialog" class="dialog" tabindex="-1" @keydown="modalKeys" role="dialog" aria-modal="true" aria-label="确认删除产品"><h3>确认删除产品？</h3><p>影响 {{deletion.sceneIds.length}} 个场景匹配。已保存到项目的产品选值不会改变。</p><footer><button :disabled="busy" @click="deletion=null">取消</button><button data-confirm-platform-delete :disabled="busy" @click="remove">确认删除</button></footer></section></div><div v-if="source!==null" class="overlay"><section ref="simpleDialog" class="dialog source" tabindex="-1" @keydown="modalKeys" role="dialog" aria-modal="true" aria-label="产品来源"><h3>产品来源</h3><template v-if="source&&Object.keys(source).length"><p>这条产品来自导入的资料。</p><details><summary>查看原始记录</summary><pre>{{JSON.stringify(source,null,2)}}</pre></details></template><p v-else>没有导入来源，由后台直接维护。</p><button @click="source=null">关闭</button></section></div>
</section></template>
<style scoped>.product-cell{display:flex;gap:.75rem;align-items:center}.product-cell img{flex:none;background:#eef3f5;border-radius:6px}.tabs{display:flex;gap:.5rem;margin-bottom:1rem;flex-wrap:wrap}.tabs button{background:var(--yhc-surface);color:var(--yhc-blue-action)}.tabs button[aria-pressed=true]{background:var(--yhc-blue-action);color:white}.country{max-width:15rem;margin-bottom:1rem}.country select,select{padding:.6rem;min-height:var(--yhc-control-height);font:inherit;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);color:var(--yhc-text);background:var(--yhc-surface)}.toolbar{flex-wrap:wrap}.table-scroll{overflow:auto;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface)}table{border-collapse:collapse;width:100%;min-width:800px;font-size:.82rem}th,td{padding:.9rem;border-bottom:1px solid var(--yhc-line);text-align:left}th{background:var(--yhc-paper)}small{display:block;color:var(--yhc-text-muted);margin-top:.4rem}.pagination{display:flex;align-items:center;gap:.7rem;justify-content:flex-end;margin:1rem 0}.pagination span{margin-right:auto;color:var(--yhc-text-muted)}.overlay{position:fixed;inset:0;z-index:60;background:#071c31a6;display:grid;place-items:center;padding:1rem}.dialog{padding:1.5rem;background:var(--yhc-surface);border-radius:var(--yhc-radius-card);width:min(700px,100%)}.dialog footer{display:flex;gap:.7rem;justify-content:flex-end}.source{max-height:90vh;overflow:auto}.source pre{white-space:pre-wrap;overflow-wrap:anywhere;font-family:var(--yhc-font-mono);font-size:.72rem}.records article{gap:1rem}
.platform-product-details>header{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:1rem}
.platform-product-details>header h2{margin:0;overflow-wrap:anywhere}
.platform-product-details dl{display:grid;grid-template-columns:minmax(5rem,1fr) minmax(0,3fr);margin:0}
.platform-product-details dt,.platform-product-details dd{margin:0;padding:.55rem .4rem;border-bottom:1px solid var(--yhc-line);overflow-wrap:anywhere}
.platform-product-details dt{color:var(--yhc-text-muted)}
</style>

<style>
.admin-product-shape .sku-stage svg { display:block; max-height:300px; width:100%; cursor:grab; touch-action:none }
.admin-product-shape .sku-stage div { display:flex; flex-wrap:wrap; gap:.5rem }
</style>
