import {shallowRef,watch} from 'vue'
import {invokeDesktopCommand,isNativeDesktop} from '../infrastructure/desktopBridge'
import {refusal} from '../../../../../packages/ui-components/src/map/refusal'
import type {MapSource} from '../../../../../packages/ui-components/src/map/types'

/** The base map that this website set up. Null while it is not known, and on a site without one: pages then show no real map. */
export const mapSource=shallowRef<MapSource|null>(null)
let reading:Promise<void>|undefined,readAt=0
export const parseMapSource=(value:unknown):MapSource|null=>{
 const s=(value as {source?:Partial<MapSource>}|null)?.source
 return s?.provider==='tianditu'&&typeof s.key==='string'&&/^[0-9a-f]{32}$/.test(s.key)&&typeof s.approval==='string'&&/^GS.{4,40}$/.test(s.approval)?{provider:'tianditu',key:s.key,approval:s.approval}:null
}
/** Asks again after ten minutes, so that a key entered in the meantime works without a restart. */
export function readMapSource(){
 if(Date.now()-readAt<600_000)return Promise.resolve()
 return reading??=(async()=>{
  try{
   if(isNativeDesktop())mapSource.value=parseMapSource(await invokeDesktopCommand('read_map_source'))
   else{const answer=await fetch('/api/v2/system/map-source',{credentials:'omit',cache:'no-store'});if(answer.ok)mapSource.value=parseMapSource(await answer.json())}
   readAt=Date.now()
  }catch{/* Without the website the last answer stays. */}
  finally{reading=undefined}
 })()
}
/** Tells the website, whose administrators can have the amount raised. Once for each run of the program is enough. */
let told=false
watch(refusal,async now=>{
 if(!now||told)return
 told=true
 try{
  if(isNativeDesktop())await invokeDesktopCommand('report_map_refused')
  else await fetch('/api/v2/system/map-source/refused',{method:'POST',credentials:'omit'})
 }catch{/* Another user's program tells it. */}
})
