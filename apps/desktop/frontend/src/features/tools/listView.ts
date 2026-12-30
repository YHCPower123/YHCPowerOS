import {ref,watch} from 'vue'
/** Cards or a table, for projects and devices alike. Kept on this computer. */
export type ListView='cards'|'table'
const key='yhcpower.energy.list-view.v1'
const kept=():ListView=>{try{return localStorage.getItem(key)==='table'?'table':'cards'}catch{return 'cards'}}
export const listView=ref<ListView>(kept())
watch(listView,v=>{try{localStorage.setItem(key,v)}catch{/* The choice holds until the program is closed. */}})
