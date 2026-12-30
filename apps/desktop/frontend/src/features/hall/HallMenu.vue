<script setup lang="ts">
import {computed} from 'vue'
import {demo,go,marketTalks,reached,steps,view} from './hallDemo'
const talks=computed(()=>Object.values(marketTalks).filter(t=>t!=='NONE').length+Object.values(demo.talks).filter(t=>t!=='NONE').length)
</script>
<template>
 <nav class="price-region-list" aria-label="项目大厅" data-hall-menu data-web-allow>
  <button type="button" :aria-current="view==='market'?'page':undefined" :aria-pressed="view==='market'" data-hall-view="market" @click="view='market'">找项目、找合作方</button>
  <button type="button" :aria-current="view==='talks'?'page':undefined" :aria-pressed="view==='talks'" data-hall-view="talks" @click="view='talks'">我的联系<template v-if="talks">（{{talks}}）</template></button>
  <h3>示例项目全过程</h3>
  <button v-for="(s,i) in steps" :key="s.id" type="button" :aria-current="view===s.id?'page':undefined" :aria-pressed="view===s.id" :class="{later:!reached(s.id)}" :data-hall-view="s.id" @click="go(s.id)">{{i+1}}　{{s.name}}</button>
 </nav>
</template>
<style scoped>h3{margin:16px 10px 6px;font-size:13px;font-weight:600;color:#5a6b7f}.later:not([aria-pressed=true]){color:#6d7d90}</style>
