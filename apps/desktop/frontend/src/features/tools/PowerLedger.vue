<script setup lang="ts">
import {computed,inject,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import LedgerProject from '../../../../../../packages/ui-components/src/ledger/LedgerProject.vue'
import {capacity,energyText,kindNames} from '../../../../../../packages/ui-components/src/ledger/format'
import type {LedgerListed} from '../../../../../../packages/ui-components/src/ledger/types'
import {ledgerPortOf,powerLedgerKey} from './powerLedgerPort'
import {signIn} from './energyOwner'
/** The electricity ledger: the account's own projects that have a number, and the examples of the platform. */
const access=inject(powerLedgerKey,null),read=computed(()=>access?.value??null)
const items=shallowRef<LedgerListed[]>(),chosen=ref(''),problem=ref('')
const port=computed(()=>read.value?ledgerPortOf(read.value):null)
let turn=0
async function load(){
 const key=++turn,ask=read.value
 items.value=undefined;problem.value='';if(!ask)return
 try{
  const list=(await ask<{items:LedgerListed[]}>('')).items
  if(key!==turn)return
  items.value=list
  if(!list.some(p=>p.id===chosen.value))chosen.value=list[0]?.id??''
 }catch{if(key===turn)problem.value='暂时读取不到台账，请稍后重试。'}
}
watch(read,()=>void load(),{immediate:true})
onBeforeUnmount(()=>{turn++})
</script>
<template>
 <div class="col" data-power-ledger data-web-allow>
  <section v-if="!port" class="card"><p class="note">登录后可以查看电碳台账：每 15 分钟记一笔，写明发了多少电、用在哪里、属于谁。先用两个示例电站试用。</p><button v-if="signIn" type="button" class="btn main first" @click="signIn()">登录</button></section>
  <p v-else-if="problem" class="card note" role="alert">{{problem}} <button type="button" class="link" @click="load">重试</button></p>
  <p v-else-if="!items" class="card note" role="status">正在读取…</p>
  <template v-else>
   <div class="g auto"><button v-for="p in items" :key="p.id" type="button" class="card pick" :aria-pressed="chosen===p.id" :data-ledger="p.code" @click="chosen=p.id"><b>{{p.name}} <span v-if="p.sample" class="pill idle">示例</span></b><span>{{kindNames[p.kind]}}　{{capacity(p)}}</span><span>{{p.days?`累计发电 ${energyText(p.pvWh)}`:'还没有记账'}}</span></button></div>
   <LedgerProject v-if="chosen" :id="chosen" :port="port"/>
  </template>
 </div>
</template>
<style scoped>.first{margin-top:12px}.pick{display:grid;gap:2px;border:2px solid transparent;font:inherit;color:#5a6b7f;cursor:pointer}.pick b{color:#16263a;font-weight:600}.pick[aria-pressed=true]{border-color:#0d64b8}.pick:focus-visible{outline:2px solid #0d64b8;outline-offset:2px}</style>
