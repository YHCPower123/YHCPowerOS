<script setup lang="ts">
import {computed,inject,reactive,ref} from 'vue'
import {changeProject,type Enterprise,type Plant,type Prices} from './campusDirectory'
import {builtProjectsKey} from './builtProjects'
const props=defineProps<{org:Enterprise;stay?:boolean}>()
const emit=defineEmits<{close:[]}>()
type Key=keyof Omit<Plant,'from'>|keyof Prices
const fields:{key:Key;group:'plant'|'prices';name:string;unit:string}[]=[
 {key:'pvKw',group:'plant',name:'光伏装机',unit:'kWp'},{key:'pvYearKwh',group:'plant',name:'测算年发电量',unit:'kWh'},
 {key:'storageKw',group:'plant',name:'储能功率',unit:'kW'},{key:'storageKwh',group:'plant',name:'储能容量',unit:'kWh'},{key:'chargeKw',group:'plant',name:'充电桩总功率',unit:'kW'},
 {key:'buy',group:'prices',name:'平均电价',unit:'元/kWh'},{key:'peak',group:'prices',name:'储能放电时的电价',unit:'元/kWh'},
 {key:'valley',group:'prices',name:'储能充电时的电价',unit:'元/kWh'},{key:'service',group:'prices',name:'充电服务费',unit:'元/kWh'}]
const form=reactive<Partial<Record<Key,number|''>>>({...props.org.plant,...props.org.prices} as Partial<Record<Key,number>>)
const from=ref(props.org.plant?.from),message=ref(''),busy=ref(false),chosen=ref('')
const built=inject(builtProjectsKey,null)
const list=computed(()=>built?.list.value??[])
async function load(){
 const project=list.value.find(p=>p.id===chosen.value)
 if(!project||busy.value)return
 busy.value=true;message.value=''
 try{
  const {plant,prices}=await built!.read(project.id)
  Object.assign(form,plant,prices);from.value={id:project.id,name:project.name}
  message.value=Object.keys({...plant,...prices}).length?'已带入，请核对后保存。':'这个项目还没有可以带入的数据。'
 }catch{message.value='没有读到这个项目，请先打开并保存一次。'}
 finally{busy.value=false}
}
function save(){
 const pick=(group:'plant'|'prices')=>Object.fromEntries(fields.filter(f=>f.group===group&&typeof form[f.key]==='number').map(f=>[f.key,form[f.key]]))
 const plant:Plant={...props.org.plant,...pick('plant'),...(from.value?{from:from.value}:{})}
 for(const f of fields)if(f.group==='plant'&&typeof form[f.key]!=='number')delete plant[f.key as keyof Plant]
 if(changeProject(props.org,{plant,prices:pick('prices')})){if(props.stay)message.value='已保存';else emit('close')}
 else message.value='没有保存成功，请检查数字后重试。'
}
</script>
<template>
 <form class="setup" data-ops-form @submit.prevent="save">
  <h2>装机和电价</h2>
  <p v-if="list.length" class="from"><label>从测算项目带入 <select v-model="chosen" aria-label="测算项目"><option value="">请选择</option><option v-for="p in list" :key="p.id" :value="p.id">{{p.name}}</option></select></label>
   <button type="button" :disabled="!chosen||busy" @click="load">{{busy?'正在读取…':'带入'}}</button></p>
  <div class="fields"><label v-for="f in fields" :key="f.key">{{f.name}}<span><input v-model.number="form[f.key]" type="number" min="0" step="any" :name="f.key"> {{f.unit}}</span></label></div>
  <p v-if="message" role="status">{{message}}</p>
  <div class="end"><button type="submit" class="main">保存</button><button v-if="!stay" type="button" @click="emit('close')">取消</button></div>
 </form>
</template>
<style scoped>
.setup{background:#f3f6fa;border:1px solid #2f5f82;border-radius:9px;padding:16px 20px;display:grid;gap:12px}
.setup h2{font-size:1.15em;margin:0}.setup p{margin:0}
.fields{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px 18px}
.fields label{display:grid;gap:4px;color:#2b465f}.fields span{color:#566f86;white-space:nowrap}
.setup input,.setup select{background:#ffffff;border:1px solid #b9cadb;border-radius:5px;color:#102a43;font:inherit;padding:6px 9px;max-width:260px}
.setup input{width:120px}
.setup .from,.end{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.setup button{border:1px solid #b9cadb;border-radius:5px;padding:6px 14px;background:none;color:inherit;font:inherit;cursor:pointer}
.setup button.main{background:#0d64b8;color:#fff}.setup button:disabled{opacity:.5;cursor:default}
</style>
