<script setup lang="ts">
import {readingText} from './energyDisplay'
import {computed,onBeforeUnmount,onMounted,ref} from 'vue';
import type {Frame} from './energyLab';
import {campusView,type Marker} from './campusView';
import {readings,labels,colors,units,models} from './campusModels';
const props=defineProps<{frame:Frame|undefined;live:boolean;big:boolean}>();
const emit=defineEmits<{open:[number]}>();
const canvas=ref<HTMLCanvasElement>(),ready=ref(false),unavailable=ref(false),hover=ref(-1);
const pins=ref<Marker[]>([]);
const left=[2,1,6,0,4,10],right=[5,9,11,8,7,3];
let view:Awaited<ReturnType<typeof campusView>>,gone=false;
const values=computed(()=>readings(props.frame));
const visible=(i:number)=>!props.frame?.metering||[0,1,2,3,4,6,10].includes(i)
const title=(i:number)=>props.frame?.metering&&i===1?'生产工艺':labels[i]
function open(i:number){if(visible(i))emit('open',props.frame?.metering&&i===1?12:i)}
const state=computed(()=>({live:props.live,data:values.value,big:props.big,highlight:hover.value}));
function fail(){unavailable.value=true;ready.value=false;view?.dispose();view=undefined}
onMounted(async()=>{
 if(!window.WebGL2RenderingContext){fail();return}
 try{
  const next=await campusView(canvas.value!,()=>state.value,open,p=>pins.value=p,i=>hover.value=visible(i)?i:-1,fail);
  if(gone){next?.dispose();return}
  view=next;ready.value=!!next;
 }catch{fail()}
});
onBeforeUnmount(()=>{gone=true;view?.dispose()});
const fmt=(i:number)=>{
 const n=values.value[i];
 if(n==null)return '缺测';
 return (i===3?(n<0?'充 ':n>0?'放 ':''):'')+readingText(Math.abs(n));
};
const catalog=computed(()=>models.map(m=>m.productId+' · v'+m.version).join('　'));
</script>
<template>
 <canvas v-show="!unavailable" ref="canvas" class="city" :data-scene="ready?'ready':'loading'" aria-label="三维园区设备，拖动旋转，滚轮缩放，点设备进入分屏"/>
 <slot v-if="!ready"/>
 <span v-if="unavailable" class="mode">3D 暂不可用 · 平面图</span>
 <template v-if="ready">
  <div class="camera"><button type="button" @click="view?.scale(1.2)" aria-label="放大园区">＋</button>
   <button type="button" @click="view?.scale(1/1.2)" aria-label="缩小园区">−</button>
   <button type="button" @click="view?.reset()">复位</button></div>
  <div class="hint" v-if="hover<0">{{live?'实时更新':'历史读数'}} · 拖动旋转 / 滚轮缩放 / 点击设备</div>
  <div class="hint active" v-else>{{title(hover)}}　{{fmt(hover)}} {{units[hover]}}　查看分屏 ›</div>
  <template v-if="big">
   <div class="bank" v-for="(group,n) in [left,right]" :key="n" :class="{east:n===1}">
    <button v-for="i in group.filter(visible)" :key="i" type="button" :data-building="i" :style="{'--c':colors[i]}" :class="{selected:hover===i}"
      @mouseenter="hover=i" @mouseleave="hover=-1" @focus="hover=i" @blur="hover=-1" @click="open(i)">
      <span>{{title(i)}}<em v-if="i===3&&frame?.v[7]!=null">{{readingText(frame.v[7])}}%</em></span>
      <b>{{fmt(i)}} <small>{{units[i]}}</small></b>
    </button>
   </div>
  </template>
  <button class="pin3d" v-for="i in (big?[0,1,2,3,4,5,6,7,8,9,10,11]:[0,2,3,4,5])" v-show="pins[i]&&visible(i)" type="button"
    :key="i" :data-pin="i" :aria-label="title(i)+'分屏'" :class="{chosen:hover===i,grouped:big}"
    :style="{left:pins[i]?.x+'px',top:pins[i]?.y+'px','--c':colors[i]}"
    @mouseenter="hover=i" @mouseleave="hover=-1" @click="open(i)">
    <span>{{title(i)}}</span>
  </button>
  <div class="note" :title="catalog">{{frame?.metering?'产品库示意模型':'气汽为辅助估算 · 产品库示意模型 · 风机尺寸部分估算'}}<span v-if="big">　{{catalog}}</span></div>
 </template>
</template>
<style scoped>
.city{display:block;position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}
.camera,.hint,.note,.mode{position:absolute;z-index:3;font-size:clamp(11px,.83cqw,15px)}
.camera{right:2px;top:0;display:flex;gap:4px}
.camera button{padding:4px 9px;border-radius:5px;border:1px solid #37627a;background:#112f45;color:#caeafa}
.hint,.mode{top:4px;left:4px;color:#a2c8df;pointer-events:none}
.hint.active{color:#7cffff;background:#08172cee;padding:.3em .7em}
.note{bottom:0;left:50%;width:99%;transform:translateX(-50%);text-align:center;color:#abc1d5;pointer-events:none}
.bank{position:absolute;top:8%;bottom:7%;left:.35%;width:min(13%,206px);display:grid;grid-template-rows:repeat(6,minmax(0,1fr));gap:1.25cqh;z-index:2}
.east{left:auto;right:.35%}
.bank button{display:grid;align-content:center;gap:.12em;padding-left:1.3cqw;border-radius:6px;border:1px solid #29475f;border-left:3px solid var(--c);background:linear-gradient(100deg,#102c42f2,#081b2dd6);font-size:clamp(12px,1.02cqw,19px)}
.bank button.selected{border-color:var(--c);background:#163b50}
.bank button span{color:var(--c)}
.bank button b{font-size:1.26em;font-weight:600;white-space:nowrap}
.bank button em,.bank button small{font:normal .66em 'Segoe UI';color:#b9d0e1}
.bank button em{font-size:.87em;margin-left:.7em}
.pin3d{background:transparent!important;padding:0!important;min-width:0!important;min-height:0!important;box-shadow:none!important;border:none!important;position:absolute;transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;filter:drop-shadow(0 2px 4px #081827);z-index:1}
.pin3d span{background:#041626ed;font:500 clamp(11px,1cqw,17px) 'Microsoft YaHei';color:var(--c);border:1px solid var(--c);padding:.15em .5em;border-radius:5px;white-space:nowrap}
.pin3d:after{content:"";height:clamp(9px,2.1cqh,23px);width:2px;background:var(--c)}
.pin3d.chosen{z-index:2}
.pin3d.chosen span{background:var(--c);color:#082338}
@container (max-width:860px){.bank,.note span{display:none}}
@container (max-width:540px){.hint{display:none}.pin3d span{padding:2px}.note{font-size:10px}}
</style>
