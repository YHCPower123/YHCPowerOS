import {computed,ref,shallowRef,watch} from 'vue'
import {configKey,validConfig,type Config,type EnergyLab} from './energyLab'
import {bookError,bookKey,connectionProblem,freshBook,readBook,validChannels} from './deviceAccess'
import {companyError} from './enterpriseSettings'
import {directoryFault,directoryKey,discover,saved,valid} from './campusDirectory'
import {accountKey,signedOut} from './energyOwner'
import {merge} from './energyWorkspace'
import {productionError} from './production'

/** Changes that were not saved when the page was left. They are there again when it is opened. */
export type Held={owner:string|null;id:string;part:'devices'|'accounting';org:unknown;book:unknown;config:unknown}
export const held=shallowRef<Held|null>(null)
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value))
/** Where a problem has to be corrected. */
export type Place='devices'|'points'|'production'|'gateway'

/** Settings of energy management that are edited first and saved together: devices, accounting and production. */
export function useEnergyDraft(lab:EnergyLab){
 saved.value=discover(saved.value,[])
 const org=ref(discover(saved.value,[])),config=ref(clone(lab.config.value))
 // Changes that arrive from the account meanwhile keep the edits made here.
 watch(saved,(next,old)=>{org.value=merge(old,org.value,next)},{flush:'sync'})
 const unreadable=ref(false),kept=ref(freshBook())
 try{kept.value=readBook()}catch{unreadable.value=true}
 const book=ref(clone(kept.value))
 const differs=(a:unknown,b:unknown)=>JSON.stringify(a)!==JSON.stringify(b)
 const orgDirty=computed(()=>differs(saved.value,org.value)),bookDirty=computed(()=>differs(book.value,kept.value)),configDirty=computed(()=>differs(config.value,lab.config.value))
 const dirty=computed(()=>orgDirty.value||bookDirty.value||configDirty.value)
 function cancel(){org.value=discover(saved.value,[]);config.value=clone(lab.config.value);book.value=clone(kept.value)}
 /** What has to be written, or why it cannot be. */
 function check():{writes:[string,string][]}|{problem:string;place?:Place}{
  const writes:[string,string][]=[]
  if(signedOut()&&dirty.value)return {problem:'请先登录，再保存能碳管理的设置。'}
  if(orgDirty.value||bookDirty.value){
   // Source directories may contain namesakes. Block only newly introduced conflicts.
   const duplicate=(items:{id:string;name:string}[],old:{id:string;name:string}[])=>items.some(item=>
    !old.some(v=>v.id===item.id&&v.name===item.name)&&items.some(v=>v.id!==item.id&&v.name.trim()===item.name.trim()))
   if(duplicate(org.value.companies.filter(c=>!c.hidden),saved.value.companies.filter(c=>!c.hidden))||duplicate(org.value.parks,saved.value.parks))return {problem:'项目或园区名称已存在。'}
   const problem=companyError(org.value,book.value)
   if(problem||directoryFault)return {problem:problem||'项目信息无法读取，原资料没有改动。'}
  }
  // Persist the owner even if its row came from discovery, so it survives an offline restart.
  if(orgDirty.value||(bookDirty.value&&[...book.value.devices,...book.value.gateways??[]].some(d=>d.enterpriseId))){
   if(directoryFault||!valid(org.value))return {problem:'项目与园区信息无法保存，已保留原设置。'}
   writes.push([accountKey(directoryKey),JSON.stringify(org.value)])
  }
  if(bookDirty.value){
   const problem=unreadable.value?'原有设备资料读取失败，为避免丢失，暂不能保存。':bookError(book.value)
   if(problem)return {problem,place:connectionProblem(book.value.devices,book.value.gateways)?'devices':'points'}
   writes.push([accountKey(bookKey),JSON.stringify(book.value)])
  }
  if(configDirty.value){
   if(!validChannels(config.value))return {problem:'请填写有效的点位别名和大于 0 且不超过 1000 的倍率，SOC 固定为 1。',place:'gateway'}
   if(lab.background.value?.desired||lab.checking.value)return {problem:'请先停止本地网关的后台采集，再保存。当前修改已保留。',place:'gateway'}
   const problem=config.value.production?productionError(config.value.production):''
   if(problem)return {problem,place:'production'}
   if(lab.warning.value||!validConfig(config.value))return {problem:lab.warning.value||'请核对设备名称（最多 24 字）及燃气因子（大于 0 且不超过 10）',place:'gateway'}
   writes.push([accountKey(configKey),JSON.stringify(config.value)])
  }
  return {writes}
 }
 /** After everything was written. */
 function commit(){
  if(orgDirty.value)saved.value=discover(org.value,[])
  if(bookDirty.value){kept.value=clone(book.value);lab.refreshPoints?.()}
  if(configDirty.value)lab.apply(config.value as Config)
 }
 function save():{problem:string;place?:Place}|undefined{
  const result=check()
  if('problem' in result)return result
  const problem=writeAll(result.writes)
  if(problem)return {problem}
  commit()
  return undefined
 }
 return {org,book,config,unreadable,dirty,configDirty,bookDirty,cancel,check,commit,save}
}
export type EnergyDraft=ReturnType<typeof useEnergyDraft>

/** All or nothing: a failed write puts the earlier values back. Returns why it failed. */
export function writeAll(writes:[string,string][]){
 const previous:[string,string|null][]=[]
 try{
  for(const [key,value] of writes){
   const old=localStorage.getItem(key)
   localStorage.setItem(key,value)
   previous.push([key,old])
  }
  return ''
 }catch{
  try{
   for(const [key,old] of previous.reverse())if(old===null)localStorage.removeItem(key);else localStorage.setItem(key,old)
   return '没有保存成功，原设置不变。请检查电脑空间后重试。'
  }catch{return '可能只保存了部分设置，请检查后重新保存。'}
 }
}
