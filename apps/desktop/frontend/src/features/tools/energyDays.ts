import {computed,onBeforeUnmount,ref,shallowRef,watch,type Ref} from 'vue'
import {invoke} from '@tauri-apps/api/core'
import {dayStart,readDay,type Day} from './operations'
import {dayBeside} from './pvForecast'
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
/** One day of one project, today up to now. */
export async function dayAt(c:Company,start:number):Promise<Day|null>{
 const now=Date.now()/1000,over=dayBeside(start,1)<=now,id=[c.site.streamPlan,c.site.siteKey,start].join(),known=over?past.get(id):undefined
 if(known!==undefined)return known
 try{const day=await read(c,over?dayBeside(start,1)-1:now);if(over)past.set(id,day);return day}catch{return null}
}
/** These days of the projects shown, in the order asked for, filling up while they are read. */
export function useRange(list:Ref<Company[]>,starts:Ref<number[]>){
 const rows=shallowRef<DayRow[]>([]),reading=ref(false)
 let turn=0
 async function load(){
  const key=++turn,found:DayRow[]=[]
  rows.value=[];reading.value=true
  for(const start of starts.value){
   const days=new Map<number,Day|null>()
   for(const c of list.value){
    if(c.site.streamPlan==null)continue
    const day=await dayAt(c,start)
    if(key!==turn)return
    days.set(c.plan,day)
   }
   found.push({start,days});rows.value=[...found]
  }
  if(key===turn)reading.value=false
 }
 watch(()=>[starts.value.join(),...list.value.map(c=>[c.plan,c.site.streamPlan].join())].join(';'),()=>void load(),{immediate:true})
 onBeforeUnmount(()=>{turn++})
 return {rows,reading}
}
/** `count` days back from `last`, newest first. */
export const daysBack=(count:number,last=dayStart(Date.now()/1000))=>Array.from({length:count},(_,i)=>dayBeside(last,-i))
/** The last days of the projects shown, newest first. */
export const useDays=(list:Ref<Company[]>,count:Ref<number>)=>useRange(list,computed(()=>daysBack(count.value)))
