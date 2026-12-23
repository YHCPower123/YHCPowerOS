<script setup lang="ts">
import {computed,ref,shallowRef,watch,onBeforeUnmount} from 'vue';
import {weatherReferenceHoursApi,type WeatherReferenceHoursList,type WeatherReferenceHoursRow} from '../../api/weatherReferenceHours';
const props=defineProps<{countryCode:string;sourceYear:number|null;relationBusinessMonth:string;provinceId:string}>();const emit=defineEmits<{published:[];openProvince:[id:string]}>();
const data=shallowRef<WeatherReferenceHoursList|null>(null),selected=shallowRef<WeatherReferenceHoursRow|null>(null),hours=ref(''),source=ref(''),busy=ref(false),error=ref(''),message=ref(''),confirmDelete=ref(false);let epoch=0;
// The province of the page's region filter, and which of its cities shows its counties.
const province=ref(''),city=ref('');
const shown=computed(()=>{
 const rows=data.value?.items??[];if(!province.value)return rows;
 const below=(id:string,level:string)=>rows.filter(v=>v.level===level&&v.parentRegionObjectId===id);
 return [...rows.filter(v=>v.level==='PROVINCE'),...below(province.value,'CITY').flatMap(v=>[v,...(v.regionObjectId===city.value?below(v.regionObjectId,'COUNTY'):[])]),...below(province.value,'COUNTY')];
});
const withCounties=computed(()=>new Set((data.value?.items??[]).filter(v=>v.level==='COUNTY').map(v=>v.parentRegionObjectId)));
// Data published earlier shares the hours of the region above; a new publication shares its coefficient.
const sharesHours=(v:WeatherReferenceHoursRow)=>!!(v.referenceHours&&v.resourceHours&&v.correctionRatio)&&Math.abs(Number(v.referenceHours)/Number(v.resourceHours)-Number(v.correctionRatio))<1e-6;
const stateOf=(v:WeatherReferenceHoursRow)=>v.inheritedFrom?'沿用'+v.inheritedFrom.displayName+(!v.resourceHours?'':sharesHours(v)?'的参考值':'的修正系数'):v.sourceKind==='REMOVED'?'已撤下':v.referenceHours?'本地区的值':'没有';
const api=()=>weatherReferenceHoursApi(props.countryCode,props.sourceYear!,props.relationBusinessMonth);
const valid=computed(()=>/^(?:0|[1-9]\d*)(?:\.\d{1,12})?$/.test(hours.value)&&Number(hours.value)>0&&Number(hours.value)<=8760&&!!source.value.trim()&&source.value.length<=2000);
const dirty=computed(()=>!!selected.value&&(hours.value!==start(selected.value).hours||source.value!==start(selected.value).source));
const preview=computed(()=>selected.value?.resourceHours&&valid.value?(Number(hours.value)/Number(selected.value.resourceHours)*100).toFixed(4)+'%':'未计算');
const display=(value:string|null,digits=2)=>value===null?'未提供':Number(value).toLocaleString('zh-CN',{maximumFractionDigits:digits,minimumFractionDigits:digits});
const start=(row:WeatherReferenceHoursRow)=>({hours:row.draft?.hours??(row.inheritedFrom?'':row.referenceHours??''),source:row.draft?.sourceNote??(row.inheritedFrom?'':row.sourceNote)});
function edit(row:WeatherReferenceHoursRow){selected.value=row;({hours:hours.value,source:source.value}=start(row));confirmDelete.value=false;error.value='';message.value='';void check(row);}
// The hours that a new value of this place will be divided by.
const measuring=ref(false);
async function check(row:WeatherReferenceHoursRow){measuring.value=true;await measure(row);if(selected.value?.regionObjectId===row.regionObjectId)measuring.value=false;}
// Weather hours of the listed places that are not stored yet are worked out one after another.
watch(()=>[data.value?.revision,province.value,city.value,shown.value.length],async()=>{
 const token=epoch,area=city.value;
 for(const row of shown.value.filter(v=>v.resourceVersion&&!v.resourceHours)){if(token!==epoch||area!==city.value)return;await measure(row);}
});
async function measure(row:WeatherReferenceHoursRow){
 const token=epoch;
 try{const found=await api().resourceHours(row.regionObjectId);if(token!==epoch||!data.value)return;
  const filled={...row,resourceHours:found};data.value={...data.value,items:data.value.items.map(v=>v.regionObjectId===row.regionObjectId?filled:v)};if(selected.value?.regionObjectId===row.regionObjectId)selected.value=filled;
 }catch{/* The editor says that this place has no usable weather data. */}
}
function openProvince(id:string){province.value=id;city.value='';void load();}
async function load(){const token=++epoch;data.value=null;selected.value=null;error.value='';confirmDelete.value=false;if(props.sourceYear===null)return;busy.value=true;try{const result=await api().list(province.value||undefined);if(token!==epoch)return;data.value=result;}catch(e){if(token===epoch)error.value=e instanceof Error?e.message:'参考值读取失败。';}finally{if(token===epoch)busy.value=false;}}
async function act(action:'save'|'publish'|'delete'){
 if(!selected.value||!data.value||busy.value)return;let token=epoch;const row=selected.value,client=api(),revision=data.value.revision;
 if(action==='save'&&!valid.value){error.value='参考小时数应大于 0，不超过 8760，并填写来源。';return;}
 if(action==='publish'&&(dirty.value||!row.draft)){error.value='请先保存草稿，再发布。';return;}
 busy.value=true;error.value='';message.value='';
 try{const result=action==='save'?await client.save(row,revision,{hours:hours.value,sourceNote:source.value}):action==='publish'?await client.publish(row,revision):await client.remove(row,revision);
  if(token!==epoch)return;data.value={...data.value,revision:result.revision,items:data.value.items.map(v=>v.regionObjectId===row.regionObjectId?result.item:v)};if(action==='save')edit(result.item);else{token=epoch+1;await load();const now=data.value?.items.find(v=>v.regionObjectId===row.regionObjectId);if(now)edit(now);}message.value=action==='save'?'草稿已保存，尚未发布。':action==='publish'?'已发布，桌面更新资料后可采用。':'参考值已撤下，已保存的项目不变。';if(action!=='save')emit('published');
 }catch(e){if(token===epoch)error.value=e instanceof Error?e.message:'操作未完成，请重试。';}finally{if(token===epoch)busy.value=false;}
}
watch(()=>[props.countryCode,props.sourceYear,props.relationBusinessMonth,props.provinceId],()=>openProvince(props.provinceId),{immediate:true});onBeforeUnmount(()=>++epoch);
</script>
<template><section class="reference-hours" data-weather-reference-hours aria-label="光伏参考小时维护">
 <header><h2>光伏参考小时与修正系数</h2><button type="button" :disabled="busy||sourceYear===null" @click="load">重新读取</button></header>
 <p>参考值来自多年实际项目，修正系数 = 参考值 ÷ 按当地气候数据算出的小时数，用来修正测算和真实发电的偏差。市、县没有自己的参考值时，沿用上级，“来自”一列会标明。</p>
 <div v-if="province" class="actions"><button type="button" data-reference-all :disabled="busy" @click="emit('openProvince','')">查看各省</button></div>
 <p v-if="busy" role="status">正在处理参考资料…</p><p v-if="error" role="alert" class="error">{{error}}</p><p v-if="message" role="status">{{message}}</p>
 <div v-if="data" class="table-wrap"><table><thead><tr><th>地区</th><th>参考值（小时）</th><th>气候数据算出的小时数</th><th>修正系数</th><th>来自</th><th>操作</th></tr></thead><tbody>
 <tr v-for="item in shown" :key="item.regionObjectId" :data-reference-row="item.regionObjectId"><th :class="'level-'+item.level">{{item.displayName}}</th><td>{{item.inheritedFrom&&!sharesHours(item)?'—':display(item.referenceHours)}}</td><td>{{item.resourceHours?display(item.resourceHours):item.resourceVersion?'—':'没有气候数据'}}</td><td>{{item.correctionRatio===null?'没有':display(String(Number(item.correctionRatio)*100),2)+'%'}}</td><td>{{stateOf(item)}}<small v-if="item.draft">有草稿未发布</small><small v-if="item.sourceKind==='RECONSTRUCTED_FROM_COEFFICIENT'">按已存系数还原</small></td>
  <td class="row-actions"><button type="button" :disabled="busy||!item.resourceVersion" :data-reference-edit="item.regionObjectId" @click="edit(item)">{{item.inheritedFrom?'单独设置':'编辑'}}</button><button v-if="!province" type="button" :disabled="busy" :data-reference-open="item.regionObjectId" @click="emit('openProvince',item.regionObjectId)">市和县</button><button v-else-if="item.level==='CITY'&&withCounties.has(item.regionObjectId)" type="button" :data-reference-counties="item.regionObjectId" @click="city=city===item.regionObjectId?'':item.regionObjectId">{{city===item.regionObjectId?'收起区县':'区县'}}</button></td></tr>
 </tbody></table></div>
 <fieldset v-if="selected" data-reference-editor :disabled="busy"><legend>{{selected.displayName}}参考值</legend><div class="fields">
 <label>参考值<span class="unit"><input v-model="hours" data-reference-hours inputmode="decimal" aria-label="参考值"/><span>小时</span></span></label>
 <label>气候数据算出的小时数<span class="unit"><input :value="measuring?'正在计算…':display(selected.resourceHours)" readonly aria-label="气候数据算出的小时数"/><span>小时</span></span></label>
 <label>修正系数<input :value="preview" readonly aria-label="修正系数"/></label></div>
 <p v-if="selected.inheritedFrom">目前{{stateOf(selected)}}。填写并发布后，改用本地区自己的值。</p>
 <p v-if="!selected.resourceHours&&!measuring">这个地区的气候数据缺少位置或辐射资料，暂时不能设置。</p>
 <label>来源及说明<textarea v-model="source" data-reference-source rows="2" maxlength="2000"/></label>
 <button v-if="!selected.inheritedFrom&&selected.originalReferenceHours&&selected.originalReferenceHours!==selected.referenceHours" type="button" @click="hours=selected.originalReferenceHours">采用原公开参考值 {{display(selected.originalReferenceHours)}} 小时</button>
 <div class="actions"><button type="button" data-reference-save :disabled="!valid||!selected.resourceHours" @click="act('save')">保存草稿</button><button type="button" data-reference-publish :disabled="dirty||!selected.draft" @click="act('publish')">发布</button><button v-if="!selected.inheritedFrom&&selected.referenceHours" type="button" data-reference-delete @click="confirmDelete=true">删除参考值</button><button type="button" @click="selected=null">关闭编辑</button></div>
 <div v-if="confirmDelete" role="alertdialog" aria-label="确认删除参考值"><p>确认撤下{{selected.displayName}}的参考值？{{selected.level==='PROVINCE'?'':'撤下后沿用上级。'}}已保存的项目不变。</p><button type="button" data-reference-confirm-delete @click="act('delete')">确认删除</button><button type="button" @click="confirmDelete=false">取消</button></div>
 </fieldset>
 <p v-else-if="!data&&!busy&&!error">请先选择年份。</p>
</section></template>
<style scoped>
.reference-hours{margin:1rem 0;padding:1rem;border:1px solid var(--yhc-line);border-radius:var(--yhc-radius-card);background:var(--yhc-surface);color:var(--yhc-text)}header,.actions{display:flex;gap:.75rem;align-items:center;flex-wrap:wrap}header{justify-content:space-between}h2{font-size:1.1rem;margin:0}p{font-size:.82rem;line-height:1.6}button,input,textarea{font:inherit;color:inherit;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding:.6rem;background:var(--yhc-surface)}button{cursor:pointer;min-height:2.5rem}button:disabled{opacity:.55;cursor:default}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--yhc-focus-color);outline-offset:2px}.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{border:1px solid var(--yhc-line);padding:.55rem;text-align:center}th{background:var(--yhc-surface-soft)}td small{display:block;color:var(--yhc-text-muted)}fieldset{margin-top:1rem;padding:1rem;border:1px solid var(--yhc-line)}.fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem}label{display:grid;gap:.4rem;margin-bottom:.8rem}input,textarea{width:100%;min-width:0;box-sizing:border-box}.unit{display:flex;align-items:center;border:1px solid var(--yhc-control-line);border-radius:var(--yhc-radius-control);padding-right:.65rem}.unit input{border:0}.unit span{white-space:nowrap}.level-COUNTY{font-weight:400;padding-left:1.5rem}.row-actions{white-space:nowrap}.row-actions button+button{margin-left:.4rem}.error{color:var(--yhc-danger)}.actions{margin-top:.8rem}[role=alertdialog]{margin-top:.8rem;padding:.8rem;border:1px solid var(--yhc-danger)}@media(max-width:45rem){.fields{grid-template-columns:1fr}}
</style>
