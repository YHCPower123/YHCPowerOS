<script setup lang="ts">
import {computed,defineAsyncComponent,onMounted,ref,watch} from 'vue'
import {below,country,loadRegions,pathTo,regionOf} from '../../../../../../packages/ui-components/src/map/regions'
import {readPoint,type Point} from '../../../../../../packages/ui-components/src/map/coordinates'
import {mapSource,readMapSource} from '../../application/mapSource'
import type {Place} from './projectPlaces'
const BaseMap=defineAsyncComponent(()=>import('../../../../../../packages/ui-components/src/map/BaseMap.vue'))
/** Province, city, county and the spot of a project or park. The spot is set by a click on the map or typed in. */
const place=defineModel<Place|undefined>({required:true})
withDefaults(defineProps<{map?:boolean}>(),{map:true})
const ready=ref(false),broken=ref(false),photo=ref(false),typed=ref(''),wrong=ref(false)
onMounted(()=>{void loadRegions().then(()=>{ready.value=true});void readMapSource()})
const path=computed(()=>ready.value?pathTo(place.value?.code).slice(1):[])
/** One list for each step, as far as there are places below. */
const steps=computed(()=>{
 if(!ready.value)return []
 const list=[{label:'省',at:path.value[0]?.code??'',rows:below(country)}]
 for(const [i,row] of path.value.entries()){const rows=below(row.code);if(rows.length)list.push({label:rows[0]!.level==='city'?'市':'区县',at:path.value[i+1]?.code??'',rows})}
 return list
})
function choose(i:number,code:string){const to=code||path.value[i-1]?.code;place.value=to?{code:to}:undefined}
const shown=(p:Point|undefined)=>p?p.map(v=>v.toFixed(5)).join('，'):''
watch(()=>place.value?.at,at=>{typed.value=shown(at);wrong.value=false},{immediate:true})
function put(at:Point|undefined){if(place.value)place.value={code:place.value.code,...(at?{at:[at[0],at[1]] as const}:{})}}
function type(){
 const text=typed.value.trim(),at=readPoint(text)
 wrong.value=!!text&&!at
 if(!text)put(undefined);else if(at&&shown(at)!==shown(place.value?.at))put(at)
}
const marks=computed(()=>place.value?.at?[{id:'it',at:place.value.at}]:[])
defineExpose({wrong})
</script>
<template>
 <div class="place" data-place-form>
  <div class="steps"><span>所在地区</span><select v-for="(s,i) in steps" :key="s.label" :value="s.at" :aria-label="s.label" :data-place-step="i" @change="choose(i,($event.target as HTMLSelectElement).value)"><option value="">{{i?'不选'+s.label:'选择省'}}</option><option v-for="r in s.rows" :key="r.code" :value="r.code">{{r.name}}</option></select></div>
  <template v-if="map&&place">
   <label class="spot"><span>具体位置</span><input v-model="typed" data-place-spot placeholder="经度，纬度" :aria-invalid="wrong||undefined" @change="type"></label>
   <p v-if="wrong" role="alert">请填写经度和纬度，中间用逗号隔开，例如 113.38210，22.52110。</p>
   <template v-if="mapSource&&!broken"><div class="map"><BaseMap :source="mapSource" :look="photo?'photo':'plan'" :region="place.code" :fit="place.at??null" :marks="marks" label="选择项目位置" @press="put" @failed="broken=true"><template #mark><i class="pin"/></template>
     <template #legend><button type="button" class="look" @click="photo=!photo">{{photo?'看地图':'看卫星影像'}}</button></template></BaseMap></div>
    <p>在地图上点击项目所在的位置。{{regionOf(place.code)?.level==='province'?'先选择市，找起来更快。':''}}</p></template>
  </template>
 </div>
</template>
<style scoped>
.place{margin-top:.9em;color:#2b465f}.steps,.spot{display:flex;flex-wrap:wrap;gap:.5em;align-items:center}.steps>span,.spot>span{width:9em}.spot{margin-top:.9em}select,input{font:inherit;min-width:9em;border:1px solid #c9dbee;border-radius:8px;background:#fff;color:#16263a;padding:.5em .7em}input[aria-invalid]{border-color:#c8322b}.spot input{width:16em}
.map{position:relative;height:340px;margin-top:.9em;border:1px solid #dbe5ee;border-radius:8px;overflow:hidden;cursor:crosshair}p{margin:.5em 0 0}
.pin{position:absolute;left:-13px;top:-32px;width:26px;height:26px;border-radius:50% 50% 50% 0;rotate:-45deg;background:#0d64b8;border:3px solid #fff;box-shadow:0 3px 8px #1b365d59;pointer-events:none}.look{border:1px solid #c9dbee;border-radius:8px;background:#fff;color:#0d64b8;padding:4px 12px;font:inherit;font-size:13px;cursor:pointer}
</style>
