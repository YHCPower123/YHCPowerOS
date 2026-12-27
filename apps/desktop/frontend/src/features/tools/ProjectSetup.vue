<script setup lang="ts">
import {computed,inject,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import EnterpriseEnergy from './EnterpriseEnergy.vue'
import ProductionSetup from './ProductionSetup.vue'
import {energyKey} from './energyLab'
import {held,useEnergyDraft} from './energyDraft'
import {owner,signedOut} from './energyOwner'
import {parkOwner,type Campus,type Enterprise} from './campusDirectory'
import type {Receiver} from './plantReceiver'
/** Devices and interfaces of one project or park, or how a project's carbon and production are calculated. */
const props=defineProps<{org?:Enterprise|undefined;park?:Campus|undefined;receiver?:Receiver|undefined;part:'devices'|'accounting'}>()
const emit=defineEmits<{updated:[r:Receiver]}>()
const lab=inject(energyKey)!
const draft=useEnergyDraft(lab),{book,config,dirty,unreadable}=draft
const company=computed<Enterprise|undefined>(()=>{
 if(props.park)return {id:parkOwner(props.park.id),name:props.park.name,source:'',sample:!!props.park.sample}
 const {companies,examples}=draft.org.value
 return companies.find(c=>c.id===props.org?.id)??examples?.find(c=>c.id===props.org?.id)
})
const note=ref(''),problem=ref('')
watch([draft.org,book,config],()=>{note.value='';problem.value=''},{deep:true,flush:'sync'})
function save(){const failed=draft.save();problem.value=failed?.problem??'';note.value=failed?'':'已保存';return !failed}
const leaving=(e:BeforeUnloadEvent)=>{if(dirty.value){e.preventDefault();e.returnValue=true}}
onMounted(()=>addEventListener('beforeunload',leaving));
// Leaving energy management altogether keeps what was not saved.
const id=props.park?parkOwner(props.park.id):props.org?.id??'',before=held.value
if(before&&before.owner===owner.value&&before.id===id&&before.part===props.part){
 draft.org.value=before.org as typeof draft.org.value;book.value=before.book as typeof book.value;config.value=before.config as typeof config.value
 held.value=null
}
onBeforeUnmount(()=>{
 removeEventListener('beforeunload',leaving)
 if(dirty.value)held.value={owner:owner.value,id,part:props.part,org:draft.org.value,book:book.value,config:config.value}
})
const initial=lab.configureProduction.value?lab.configureProduct.value:0,open=lab.configureProduction.value
lab.configureProduction.value=false
defineExpose({dirty,save,cancel:draft.cancel})
</script>
<template>
 <div class="sheet" :data-project-setup="part">
  <p v-if="signedOut()&&!company?.sample">登录后可以接入自己的设备。</p>
  <template v-else>
   <p v-if="unreadable" role="alert">设备资料读取失败，原资料没有改动。</p>
   <p v-if="park&&!park.sample" class="lead">这里只放整个园区共用的设备，例如总进线电表。它们不计入项目合计，避免重复计算。各项目自己的设备请进入项目设置。</p>
   <EnterpriseEnergy v-if="company" :key="company.id+part" :company="company" :receiver="receiver" :locked="unreadable" :part="part" v-model="book" v-model:config="config" @updated="emit('updated',$event)"/>
   <details v-if="part==='accounting'&&!org?.sample" class="production" :open="open"><summary>生产工艺</summary>
    <p>产品的工序、用能设备和原材料。这台电脑上的项目共用同一份工艺资料。</p>
    <ProductionSetup :book="book" :locked="unreadable" :running="!!lab.background.value?.desired" v-model="config" :initial-product="initial"/></details>
   <footer v-if="dirty||note||problem"><span v-if="problem" role="alert">{{problem}}</span><span v-else role="status">{{note||'更改尚未保存'}}</span>
    <button type="button" data-cancel-setup :disabled="!dirty" @click="draft.cancel()">取消更改</button><button type="button" class="primary" data-save-setup :disabled="!dirty" @click="save">保存更改</button></footer>
  </template>
 </div>
</template>
<style scoped>
.sheet{background:#eef4fa;color:#183754;border-radius:10px;padding:clamp(10px,1.2cqw,20px);color-scheme:light;font-size:14px;line-height:1.55}
.sheet p{color:#506b82}.lead{margin:0 0 12px}
.production{margin-top:16px;padding:14px 18px;background:white;border:1px solid #d6e5f1;border-radius:12px}.production summary{cursor:pointer;font-weight:600;font-size:16px}
footer{position:sticky;bottom:0;z-index:5;display:flex;align-items:center;gap:10px;margin:16px 0 0;padding:12px 16px;background:white;border:1px solid #c9dced;border-radius:10px;box-shadow:0 -4px 16px #0b2b4a1f}
footer span{margin-right:auto;color:#476177}[role=alert]{color:#a03a19!important}
.sheet footer button{border:1px solid #c8d8e5;border-radius:7px;padding:8px 16px;background:white;color:#12527f;font:inherit;cursor:pointer}.sheet footer button.primary{background:#0d64b8;color:white;border-color:#0d64b8}.sheet footer button:disabled{opacity:.5}
</style>
