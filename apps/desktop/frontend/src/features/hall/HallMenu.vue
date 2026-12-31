<script setup lang="ts">
import {computed} from 'vue'
import {hall,type HallPageKey} from '../../application/projectHall'
import {demo,go,marketTalks,reached,steps,view} from './hallDemo'
const talks=computed(()=>Object.values(marketTalks).filter(t=>t!=='NONE').length+Object.values(demo.talks).filter(t=>t!=='NONE').length)
/** With access the hall comes first; the story stays as an explanation. */
const real=computed<[HallPageKey,string,number][]>(()=>{const o=hall.overview;return o?[['market','找项目',0],['own','我发布的项目',o.listings.filter(l=>['OWNER','TEAM'].includes(l.who)).length],['quotes','我的报价',o.quotes.length],['roles','我参与的项目',new Set(o.roles.map(r=>r.listing)).size]]:[]})
const story=computed(()=>!hall.overview||hall.page==='story')
function openPage(page:HallPageKey){Object.assign(hall,{page,listing:'',project:null})}
function toStory(act:()=>void){if(hall.overview)hall.page='story';act()}
</script>
<template>
 <nav class="price-region-list" aria-label="项目大厅" data-hall-menu data-web-allow>
  <template v-if="real.length"><button v-for="[key,name,n] in real" :key="key" type="button" :aria-current="hall.page===key?'page':undefined" :aria-pressed="hall.page===key" :data-hall-page="key" @click="openPage(key)">{{name}}<template v-if="n">（{{n}}）</template></button></template>
  <template v-else>
   <button type="button" :aria-current="view==='market'?'page':undefined" :aria-pressed="view==='market'" data-hall-view="market" @click="view='market'">找项目、找合作方</button>
   <button type="button" :aria-current="view==='talks'?'page':undefined" :aria-pressed="view==='talks'" data-hall-view="talks" @click="view='talks'">我的联系<template v-if="talks">（{{talks}}）</template></button></template>
  <h3>示例项目全过程</h3>
  <button v-for="(s,i) in steps" :key="s.id" type="button" :aria-current="story&&view===s.id?'page':undefined" :aria-pressed="story&&view===s.id" :class="{later:!reached(s.id)}" :data-hall-view="s.id" @click="toStory(()=>go(s.id))">{{i+1}}　{{s.name}}</button>
 </nav>
</template>
<style scoped>h3{margin:16px 10px 6px;font-size:13px;font-weight:600;color:#5a6b7f}.later:not([aria-pressed=true]){color:#6d7d90}</style>
