<script setup lang="ts">
import {computed} from 'vue'
import {countText,readingText} from './energyDisplay'
import {splitPower,type PowerRow} from './operations'
/** Where the power comes from and where it goes at this moment. Both sides always add up to the same total. */
const props=defineProps<{row:PowerRow}>()
const split=computed(()=>splitPower(props.row))
const colors:Record<string,string>={grid:'#7d94a8',pv:'#c77f00',battery:'#2a78d6',load:'#102a43',ev:'#d14a7c',charge:'#2a78d6'}
const names:Record<string,string>={grid:'电网购电',pv:'光伏发电',battery:'储能放电',load:'工厂用电',ev:'充电桩',charge:'储能充电'}
const gap=5
/** Every entry keeps room for its label, however little power it carries. */
function stack(list:{key:string;kw:number}[],total:number){
 const free=200-gap*(list.length-1),least=34,small=list.filter(p=>p.kw/total*free<least),rest=free-small.length*least,big=list.filter(p=>!small.includes(p)).reduce((s,p)=>s+p.kw,0)
 let at=0
 return list.map(p=>{const h=small.includes(p)?least:p.kw/big*rest,top=at;at+=h+gap;return {...p,top,h}})
}
const view=computed(()=>{
 const s=split.value
 if(!s||!s.total)return null
 const from=stack(s.from,s.total),to=stack(s.to,s.total),used=to.map(()=>0)
 const bands=from.flatMap(f=>{let out=0;return to.map((t,j)=>{
  const a=t.kw/s.total*f.h,b=f.kw/s.total*t.h,y1=f.top+out,y2=t.top+used[j]!
  out+=a;used[j]!+=b
  return {id:f.key+t.key,color:colors[f.key]!,d:`M0 ${y1}C50 ${y1} 50 ${y2} 100 ${y2}V${y2+b}C50 ${y2+b} 50 ${y1+a} 0 ${y1+a}Z`}
 })})
 return {from,to,bands,total:s.total}
})
</script>
<template>
 <div v-if="view" class="balance" data-load-balance>
  <div class="heads"><span>电从哪里来</span><span>用到哪里去</span></div>
  <div class="body">
   <ul><li v-for="p in view.from" :key="p.key" :data-from="p.key" :style="{top:p.top/2+'%',height:p.h/2+'%',borderColor:colors[p.key]}"><span>{{names[p.key]}}</span><b>{{readingText(p.kw)}} <small>kW · {{countText(p.kw/view.total*100)}}%</small></b></li></ul>
   <svg viewBox="0 0 100 200" preserveAspectRatio="none" aria-hidden="true"><path v-for="b in view.bands" :key="b.id" :d="b.d" :fill="b.color"/></svg>
   <ul><li v-for="p in view.to" :key="p.key" :data-to="p.key" :class="{key:p.key==='load'}" :style="{top:p.top/2+'%',height:p.h/2+'%',borderColor:colors[p.key]}"><span>{{names[p.key]}}</span><b>{{readingText(p.kw)}} <small>kW</small></b></li></ul>
  </div>
 </div>
 <p v-else class="empty">{{split?'现在没有用电。':'还没有同一时刻的完整读数，暂时算不出工厂用电。'}}</p>
</template>
<style scoped>
.balance{display:flex;flex-direction:column;min-height:clamp(220px,22cqw,400px)}
.heads{display:flex;justify-content:space-between;color:#566f86;font-size:.93em;margin:.5em 0 .7em}
.body{flex:1;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(30px,.8fr) minmax(0,1.15fr)}
ul{position:relative;list-style:none;margin:0;padding:0}li{position:absolute;left:0;right:0;display:flex;flex-direction:column;justify-content:center;padding:0 .8em;background:#f3f6fa;border-radius:5px;border:0 solid;border-right-width:5px;overflow:hidden;line-height:1.3}
svg+ul li{border-right-width:0;border-left-width:5px}li.key{background:#e4edf6}li.key b{font-size:1.45em}
li span{font-size:.88em;color:#2b465f}li b{font-weight:650;white-space:nowrap;font-variant-numeric:tabular-nums}li small{font-weight:400;color:#566f86;font-size:.8em}li.key small{font-size:.6em}
svg{width:100%;height:100%}path{opacity:.38}.empty{color:#566f86;margin-top:.9em}
</style>
