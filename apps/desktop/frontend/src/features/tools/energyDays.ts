import {onBeforeUnmount,ref,shallowRef,watch,type Ref} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import {dayStart,readDay,type Day} from './operations'
import type {Company} from './energyScope'
/** Days that are over do not change any more; they are read once. */
const past=new Map<string,Day|null>()
const read=(c:Company,at:number)=>readDay(c.site,at,arg=>invoke('energy_collector_control',{op:'point_history',arg}))
/** The moment a project's day is read for: now, or its last reading once it was stopped. */
export const momentOf=(c:Company)=>c.state.on||!c.site.live?Date.now()/1000:c.site.live.at
/** Today's records of the projects shown, read one after another and again every five minutes. */
export function useToday(list:Ref<Company[]>){
 const days=shallowRef(new Map<number,Day|null>()),reading=ref(false)
 let turn=0,timer:ReturnType<typeof setInterval>|undefined
 async function load(){
  const key=++turn
  reading.value=true
  for(const c of list.value){
   if(c.site.streamPlan==null)continue
   let day:Day|null=null
   try{day=await read(c,momentOf(c))}catch{/* Stays without amounts. */}
   if(key!==turn)return
   days.value=new Map(days.value).set(c.plan,day)
  }
  reading.value=false
 }
 watch(()=>list.value.map(c=>[c.plan,c.site.streamPlan,c.state.on,!!c.site.live].join()).join(';'),()=>void load(),{immediate:true})
 timer=setInterval(()=>void load(),300_000)
 onBeforeUnmount(()=>{turn++;clearInterval(timer)})
 return {days,reading}
}
export type DayRow={start:number;days:Map<number,Day|null>}
/** The last days of the projects shown, newest first. */
export function useDays(list:Ref<Company[]>,count:Ref<number>){
 const rows=shallowRef<DayRow[]>([]),reading=ref(false)
 let turn=0
 async function load(){
  const key=++turn,found:DayRow[]=[]
  rows.value=[];reading.value=true
  const now=Date.now()/1000
  for(let i=0;i<count.value;i++){
   const date=new Date(dayStart(now)*1000);date.setDate(date.getDate()-i)
   const start=date.getTime()/1000,days=new Map<number,Day|null>()
   for(const c of list.value){
    if(c.site.streamPlan==null)continue
    const id=[c.site.streamPlan,c.site.siteKey,start].join()
    let day=i?past.get(id):undefined
    if(day===undefined){
     try{day=await read(c,i?start+86399:now);if(i)past.set(id,day)}catch{day=null}
     if(key!==turn)return
    }
    days.set(c.plan,day)
   }
   if(key!==turn)return
   found.push({start,days});rows.value=[...found]
  }
  reading.value=false
 }
 watch(()=>[count.value,...list.value.map(c=>[c.plan,c.site.streamPlan].join())].join(';'),()=>void load(),{immediate:true})
 onBeforeUnmount(()=>{turn++})
 return {rows,reading}
}
