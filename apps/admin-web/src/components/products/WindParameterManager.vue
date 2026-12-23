<script setup lang="ts">
import {computed,onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import {windParametersApi,type WindParameterKind,type WindParameterState,type WindParameterConfiguration,type WindDeletePreview} from '../../api/windParameters';
import {fetchPublishedGeoOptions,type PublishedGeoOptions} from '../../api/catalog';
import {scenePreviewApi} from '../../api/scenePreview';
import type {ProductRecord} from '../../api/products';
const props=defineProps<{country:'CN'|'VN';businessMonth:string}>();
const kind=ref<WindParameterKind>('REGIONAL'),rows=shallowRef<WindParameterState[]>([]),total=ref(0),page=ref(0),selectedId=ref('');
const current=shallowRef<WindParameterState|null>(null),draft=ref<WindParameterConfiguration|null>(null),identity=ref(''),dirty=ref(false),busy=ref(false),message=ref(''),error=ref('');
const geo=shallowRef<PublishedGeoOptions|null>(null),products=shallowRef<ProductRecord[]>([]),confirmation=shallowRef<WindDeletePreview|null>(null);let epoch=0,auxEpoch=0;
const labels=[['REGIONAL','地区风切变系数'],['PROFILE','机型／塔高参数'],['CURVE','功率曲线']] as const;
const fields=computed(()=>kind.value==='REGIONAL'?[['sourceCoefficient','系数（六位小数）']]:kind.value==='PROFILE'?
 [['profileVersion','参数版本'],['hubHeightM','塔高（m）'],['influenceFactor','风切变影响系数（四位小数）'],['provincesPassed','通过省份数'],['provincesTotal','验证省份数'],['maxAbsRelativeError','最大相对误差']]:
 [['curveVersion','曲线版本'],['ratedPowerKw','额定功率（kW）'],['cutInMS','切入风速（m/s）'],['ratedMS','额定风速（m/s）'],['cutOutMS','切出风速（m/s）'],['generationMethod','曲线取得方式']]);
const points=computed(()=>Array.isArray(draft.value?.points)?draft.value!.points as {windSpeedMS:string;powerKw:string}[]:[]);
function display(value:unknown){return value==null?'':String(value);}
function edit(key:string,value:string){if(!draft.value)return;draft.value[key]=['provincesPassed','provincesTotal'].includes(key)?value===''?'':Number(value):value;dirty.value=true;confirmation.value=null;}
function show(value:WindParameterState){current.value=value;identity.value=value.parameterId;draft.value=JSON.parse(JSON.stringify(value.draft??value.current?.configuration??null));dirty.value=false;confirmation.value=null;}
function choose(){const row=rows.value.find(r=>r.parameterId===selectedId.value);if(row)show(row);else{current.value=null;draft.value=null;}}
async function load(){const ticket=++epoch;busy.value=true;error.value='';confirmation.value=null;
 try{const result=await windParametersApi(props.country).list(kind.value,50,page.value*50);if(ticket!==epoch)return;rows.value=result.items;total.value=result.total;selectedId.value='';current.value=null;draft.value=null;}
 catch(reason){if(ticket===epoch)error.value=reason instanceof Error?reason.message:'暂时无法读取风电参数。';}finally{if(ticket===epoch)busy.value=false;}}
async function auxiliary(){const ticket=++auxEpoch;try{const [regions,items]=await Promise.all([fetchPublishedGeoOptions(props.country,props.businessMonth),scenePreviewApi(props.country).products('WIND')]);if(ticket===auxEpoch){geo.value=regions;products.value=items;}}
 catch{if(ticket===auxEpoch)error.value='地区或风机选项暂时无法读取；已有参数未改变。';}}
function create(){current.value=null;selectedId.value='';identity.value='';confirmation.value=null;dirty.value=true;draft.value={kind:kind.value,sourceRef:'',sourceSha256:'',...(kind.value==='CURVE'?{points:[]}:{} )};void auxiliary();}
function chooseRegion(id:string){const row=geo.value?.regions.find(r=>r.regionObjectId===id);if(!row||!draft.value)return;draft.value.regionObjectId=row.regionObjectId;draft.value.regionCode=row.regionCode;draft.value.regionLevel=row.level;dirty.value=true;}
function chooseProduct(id:string){const row=products.value.find(r=>r.productId===id);if(!row||!draft.value||row.draft.parameters.kind!=='WIND')return;
 Object.assign(draft.value,{productId:id,productConfigurationCode:row.draft.model,productConfigurationVersion:row.configurationVersion});
 if(kind.value==='CURVE')Object.assign(draft.value,{ratedPowerKw:row.draft.parameters.ratedPowerKw,cutInMS:row.draft.parameters.cutInSpeedMps,ratedMS:row.draft.parameters.ratedSpeedMps,cutOutMS:row.draft.parameters.cutOutSpeedMps});dirty.value=true;}
async function action(which:'save'|'publish'|'stop'|'previewDelete'|'delete'){
 if(busy.value)return;const ticket=epoch,id=identity.value,port=windParametersApi(props.country);busy.value=true;error.value='';message.value='';
 try{
  if(which==='previewDelete'){confirmation.value=await port.previewDelete(id);return;}
  if(which==='delete'){if(!confirmation.value)return;await port.delete(id,confirmation.value);if(ticket!==epoch)return;await load();message.value='参数已永久删除。';return;}
  const revision=current.value?.revision??0;
  const result=which==='save'?await port.save(id,revision,draft.value!):which==='publish'?await port.publish(id,revision):await port.stop(id,revision);
  if(ticket!==epoch)return;show(result);const at=rows.value.findIndex(r=>r.parameterId===id);rows.value=at<0?[...rows.value,result]:rows.value.map((r,i)=>i===at?result:r);
  message.value=which==='save'?'参数草稿已保存。':which==='publish'?'参数已发布。':'参数已停用。';
 }catch(reason){if(ticket===epoch)error.value=reason instanceof Error?reason.message:'参数操作未完成，请重试。';}finally{if(ticket===epoch)busy.value=false;}}
watch(()=>[props.country,kind.value,page.value] as const,load,{immediate:true});
watch(()=>[props.country,kind.value] as const,()=>{page.value=0;geo.value=null;products.value=[];++auxEpoch;});
onBeforeUnmount(()=>{++epoch;++auxEpoch;});
</script>
<template>
 <section class="wind-parameters" aria-label="风电参数维护"><h3>风电参数维护</h3>
  <nav aria-label="参数类别"><button v-for="[key,label] in labels" :key="key" :aria-pressed="kind===key" :disabled="busy" type="button" @click="kind=key">{{label}}</button></nav>
  <div class="actions"><label>参数<select data-wind-parameter-choice v-model="selectedId" :disabled="busy" @change="choose"><option value="">请选择参数</option><option v-for="r in rows" :key="r.parameterId" :value="r.parameterId">{{r.parameterId}} · {{r.current?'已发布':r.draft?'草稿':'已停用'}}</option></select></label><button type="button" :disabled="busy" @click="create">新增参数</button><button type="button" :disabled="busy" @click="load">重新读取</button></div>
  <div v-if="total>50" class="actions"><button :disabled="busy||page===0" @click="page--">上一页</button><span>{{page+1}}</span><button :disabled="busy||(page+1)*50>=total" @click="page++">下一页</button></div>
  <form v-if="draft" @submit.prevent="action('save')"><fieldset :disabled="busy"><legend>{{current?'编辑参数':'新增参数'}}</legend>
   <label>参数编号<input v-model="identity" :readonly="!!current" required maxlength="120" /></label>
   <template v-if="kind==='REGIONAL'"><label>行政区域<select :value="draft.regionObjectId??''" @focus="!geo&&auxiliary()" @change="chooseRegion(($event.target as HTMLSelectElement).value)"><option v-if="!geo&&draft.regionObjectId" :value="draft.regionObjectId as string">{{draft.regionCode}}</option><option value="">请选择行政区域</option><option v-for="r in geo?.regions??[]" :key="r.regionObjectId" :value="r.regionObjectId">{{r.displayName}} · {{r.regionCode}}</option></select></label><p v-if="draft.calculationCoefficient!==undefined">发布计算系数：{{draft.calculationCoefficient}}</p></template>
   <template v-else><label>风机<select :value="draft.productId??''" @focus="!products.length&&auxiliary()" @change="chooseProduct(($event.target as HTMLSelectElement).value)"><option v-if="!products.length&&draft.productId" :value="draft.productId as string">{{draft.productConfigurationCode}}</option><option value="">请选择风机</option><option v-for="r in products" :key="r.productId" :value="r.productId">{{r.draft.name}} {{r.draft.model}}</option></select></label></template>
   <label v-for="[key,label] in fields" :key="key">{{label}}<input :data-wind-source-coefficient="key==='sourceCoefficient'?'':undefined" :value="display(draft[key!])" required @input="edit(key!,($event.target as HTMLInputElement).value)" /></label>
   <template v-if="kind==='PROFILE'"><label>塔高资料精度<select :value="draft.hubHeightStatus??''" @change="edit('hubHeightStatus',($event.target as HTMLSelectElement).value)"><option value="">请选择</option><option value="EXACT">明确塔高</option><option value="APPROXIMATE_SOURCE_HEIGHT">资料近似塔高</option></select></label><label>地形<select :value="draft.terrainCode??''" @change="edit('terrainCode',($event.target as HTMLSelectElement).value)"><option value="">请选择地形</option><option value="DISTRIBUTED_COMPOSITE_TERRAIN">分布式复合地形</option><option value="CENTRALIZED_COMPOSITE_TERRAIN">集中式复合地形</option></select></label></template>
   <template v-if="kind==='CURVE'"><label>曲线证据等级<select :value="draft.evidenceGrade??''" @change="edit('evidenceGrade',($event.target as HTMLSelectElement).value)"><option value="">请选择等级</option><option>A</option><option>B</option><option>C</option><option>D</option></select></label><table><thead><tr><th>风速（m/s）</th><th>功率（kW）</th><th>操作</th></tr></thead><tbody><tr v-for="(p,i) in points" :key="i"><td><input v-model="p.windSpeedMS" :aria-label="`第${i+1}点风速`" @input="dirty=true" /></td><td><input v-model="p.powerKw" :aria-label="`第${i+1}点功率`" @input="dirty=true" /></td><td><button type="button" @click="points.splice(i,1);dirty=true">移除</button></td></tr></tbody></table><button type="button" @click="points.push({windSpeedMS:'',powerKw:''});dirty=true">增加曲线点</button></template>
   <label>来源说明<input :value="draft.sourceRef" required @input="edit('sourceRef',($event.target as HTMLInputElement).value)" /></label><label>文件校验码<input :value="draft.sourceSha256" required @input="edit('sourceSha256',($event.target as HTMLInputElement).value)" /></label>
   <div class="actions"><button type="submit" :disabled="!dirty||!identity">保存参数草稿</button><button type="button" :disabled="dirty||!current?.draft" @click="action('publish')">发布参数</button><button type="button" :disabled="!current?.current" @click="action('stop')">停用</button><button data-wind-parameter-delete type="button" :disabled="!current" @click="action('previewDelete')">永久删除</button></div>
  </fieldset></form>
  <div v-if="confirmation" role="group" aria-label="确认删除风电参数"><p>永久删除这条参数？已保存的项目不变。</p><button type="button" :disabled="busy" @click="confirmation=null">取消</button><button data-wind-parameter-confirm-delete type="button" :disabled="busy" @click="action('delete')">确认永久删除</button></div>
  <p v-if="busy" role="status">正在处理…</p><p v-if="message" role="status">{{message}}</p><p v-if="error" role="alert">{{error}}</p>
 </section>
</template>
<style scoped>
.wind-parameters,fieldset{display:grid;gap:1rem}fieldset{border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-control);padding:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))}fieldset>p,fieldset>table,fieldset>.actions{grid-column:1/-1}nav,.actions{display:flex;gap:.75rem;flex-wrap:wrap;align-items:end}label{display:grid;gap:.5rem;min-width:0}button,input,select{font:inherit;color:inherit;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.75rem 1rem;min-width:0;background:var(--yhc-surface)}button{cursor:pointer}button[aria-pressed=true]{background:var(--yhc-blue-action);color:var(--yhc-surface)}button:disabled{opacity:.6;cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--yhc-focus-color);outline-offset:2px}table{border-collapse:collapse}th,td{padding:.5rem;border:1px solid var(--yhc-line)}td input{width:100%}p,h3{margin:0}
</style>
