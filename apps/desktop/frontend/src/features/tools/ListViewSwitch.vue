<script setup lang="ts">
import {listView} from './listView'
</script>
<template>
 <div class="switch" role="group" aria-label="显示方式">
  <button v-for="[id,name] in ([['cards','卡片'],['table','列表']] as const)" :key="id" type="button" data-web-allow :data-list-view="id" :aria-pressed="listView===id" @click="listView=id">{{name}}</button>
 </div>
</template>
<style scoped>
.switch{display:flex;border:1px solid #b9cadb;border-radius:6px;overflow:hidden;flex:none}
.switch button{padding:.35em .95em!important;border:0!important;border-radius:0!important;background:none;color:#2b465f;font:inherit;cursor:pointer}
.switch button[aria-pressed=true]{background:#0d64b8!important;color:#fff}
</style>
