<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue'
import BaseMap from '../../../../../../packages/ui-components/src/map/BaseMap.vue'
import RegionPath from '../../../../../../packages/ui-components/src/map/RegionPath.vue'
import {common,country,loadRegions,pathTo,regionOf} from '../../../../../../packages/ui-components/src/map/regions'
import type {Point} from '../../../../../../packages/ui-components/src/map/coordinates'
import type {MapSource,MapView} from '../../../../../../packages/ui-components/src/map/types'
import EnergyIcon from './EnergyIcon.vue'
import {spotFor,type Spot} from './projectPlaces'
import type {Campus,Enterprise} from './campusDirectory'
/** The projects on the map of the country, a province or a city; one project at the place where it is. */
export type Placed={id:string;org:Enterprise;park?:Campus|undefined;name:string;value:string;icon:string;bad:boolean}
const props=defineProps<{source:MapSource;list:Placed[];single:boolean;inset:number[];sum:(ids:string[])=>string}>()
const emit=defineEmits<{pick:[id:string];place:[id:string];failed:[]}>()
const ready=ref(false),photo=ref(false)
onMounted(()=>void loadRegions().then(()=>{ready.value=true}))
const spots=computed(()=>ready.value?props.list.flatMap(p=>{const spot=spotFor(p.org,p.park);return spot?[{...p,spot}]:[]}):[])
const lost=computed(()=>ready.value?props.list.filter(p=>!spots.value.some(s=>s.id===p.id)):[])
const start=computed(()=>common(spots.value.map(p=>p.spot.code)))
/** `region` is where the page sends the map, `viewed` what the user sees after moving it by hand. */
const region=ref(country),viewed=ref(country),stage=ref<{back:()=>void}>()
watch(()=>start.value+spots.value.map(p=>p.id).join(),()=>{region.value=viewed.value=start.value},{immediate:true})
function go(code:string){const same=region.value===code;region.value=viewed.value=code;if(same)stage.value?.back()}
function moved(v:MapView){if(v.byHand)viewed.value=v.region.code}
const codes=computed(()=>[...new Set(spots.value.flatMap(p=>pathTo(p.spot.code).map(r=>r.code)))])
type Mark={id:string;at:Point;name:string;value:string;bad:boolean;icon?:string;count?:number;go?:string}
const marks=computed<Mark[]>(()=>{
 const one=(p:Placed&{spot:Spot}):Mark=>({id:p.id,at:p.spot.at,name:p.name,value:p.value,bad:p.bad,icon:p.icon})
 const way=new Set(pathTo(viewed.value).map(r=>r.code)),all=new Map<string,(Placed&{spot:Spot})[]>()
 if(props.single)return spots.value.map(one)
 // Together by the first region that is not on the way to what is shown: cities of the province, provinces around it.
 for(const p of spots.value){const code=pathTo(p.spot.code).find(r=>!way.has(r.code))?.code??p.id;all.set(code,[...all.get(code)??[],p])}
 return [...all].flatMap(([code,list]):Mark[]=>{const to=regionOf(code);return list.length>1&&to?.center?[{id:'r'+code,at:to.center,name:to.name,value:props.sum(list.map(p=>p.id)),bad:list.some(p=>p.bad),count:list.length,go:code}]:apart(list).map(one)})
})
/** Projects of which only the town is known lie side by side instead of on top of each other. */
function apart(list:(Placed&{spot:Spot})[]){
 const met=new Map<string,number>()
 return list.map(p=>{const key=p.spot.at.join(),n=met.get(key)??0;met.set(key,n+1);return n?{...p,spot:{...p.spot,at:[p.spot.at[0]+.05*(n%4),p.spot.at[1]-.05*Math.floor(n/4)-.02*(n%2)] as const}}:p})
}
const fit=computed<Point|null>(()=>props.single&&spots.value[0]?.spot.exact&&!props.list[0]!.org.sample?spots.value[0].spot.at:null)
const sample=computed(()=>props.list.some(p=>p.org.sample))
const note=computed(()=>props.single&&spots.value[0]&&!spots.value[0].spot.exact)
/** About what the name and the reading take up. */
const wide=(t:string)=>[...t].reduce((n,c)=>n+(c.charCodeAt(0)>255?1:.6),0)
const need=(m:Mark)=>[Math.max(wide(m.name)*13,wide(m.value)*14)+20,42] as const
function touch(m:Mark){if(m.go)go(m.go);else if(!props.single)emit('pick',m.id)}
</script>
<template>
 <BaseMap ref="stage" :source="source" :look="photo?'photo':'plan'" :region="region" :fit="fit" :marks="marks" :size="need" :inset="inset" label="项目地图" @view="moved" @failed="emit('failed')">
  <template #mark="{mark,side}"><button type="button" class="pin" data-web-allow :class="[side,{bad:mark.bad,many:mark.count}]" :data-pin="mark.id" @click="touch(mark)"><i><b v-if="mark.count">{{mark.count}}</b><EnergyIcon v-else :name="mark.icon!"/></i><span>{{mark.name}}<b>{{mark.value}}</b></span></button></template>
  <div v-if="ready" class="where" :style="{left:inset[3]+'px',top:inset[0]+'px'}"><RegionPath :region="viewed" :only="codes" @go="go"/></div>
  <p v-if="ready&&(lost.length||note)" class="lost" role="status" :style="{left:inset[3]+'px',top:inset[0]!+46+'px'}"><template v-if="single">还没有设置{{note?'具体位置，现在显示所在地区':'所在地点'}}。</template><template v-else>{{lost.length}} 个项目还没有设置地点。</template><button type="button" data-set-place @click="emit('place',(lost[0]??list[0]!).id)">去设置</button></p>
  <template #legend><p v-if="sample" class="sample">示例项目，位置为虚构</p><button type="button" class="look" data-web-allow data-map-look @click="photo=!photo">{{photo?'看地图':'看卫星影像'}}</button></template>
 </BaseMap>
</template>
<style scoped>
button{border:0;background:none;font:inherit;color:#16263a;cursor:pointer;white-space:nowrap;text-align:left}p{margin:0}
.pin{position:absolute;left:-17px;top:-40px;display:flex;gap:6px;align-items:center;padding:0}.pin i{flex:none;width:34px;height:34px;border-radius:50% 50% 50% 0;rotate:-45deg;background:#0d64b8;color:#fff;display:grid;place-items:center;border:2px solid #fff;box-shadow:0 3px 8px #1b365d40;font-style:normal}.pin i>*{rotate:45deg;font-size:14px}.pin.bad i{background:#c26a00}
.pin.many{left:-20px;top:-38px}.pin.many i{width:40px;height:40px;border-radius:50%;rotate:0deg}.pin.many i>*{rotate:0deg}
.pin span{background:#fffffff2;border-radius:6px;padding:2px 9px;font-size:13px;line-height:1.35;box-shadow:0 2px 8px #1b365d26}.pin span b{display:block;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}.pin:hover span{color:#0d64b8}.pin.left{flex-direction:row-reverse;left:auto;right:-17px}.pin.many.left{left:auto;right:-20px}.pin.none span{display:none}.pin.none:hover span,.pin.none:focus-visible span{display:block}
.where,.lost{position:absolute;z-index:2;background:#fffffff2;border-radius:8px;padding:6px 14px;box-shadow:0 3px 12px #1b365d14;font-size:14px;white-space:nowrap}.lost{font-size:13px}.lost button{color:#0d64b8;margin-left:6px;padding:0}
.look{border:1px solid #c9dbee;border-radius:8px;background:#fffffff2;color:#0d64b8;padding:4px 12px;font-size:13px}.look:hover{background:#e8f2fc}.sample{background:#ffffffd9;border-radius:4px;padding:1px 8px;font-size:12px;color:#33465b}
</style>
