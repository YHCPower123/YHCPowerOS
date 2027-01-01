import {computed,inject,ref,shallowRef,watch,type Ref} from 'vue'
import {loadRegions} from '../../../../../../packages/ui-components/src/map/regions'
import {forecastReaderKey} from '../../application/postReview'
import {spotFor} from './projectPlaces'
import {checks,pastOf,planOf,type Past,type Plan} from './pvForecast'
import type {DayRow} from './energyDays'
import type {Company} from './energyScope'
/** The stations with solar among the projects shown, each with its past days, its latitude and its plan. */
export type Solar={company:Company;latitude:number;past:Past[];plan:Plan|null}
export const hasSolar=(c:Company)=>c.kinds.includes('pv')||!!c.plant.pvKw
export function useSolar(companies:Ref<Company[]>,rows:Ref<DayRow[]>){
 const known=ref(false),readForecast=inject(forecastReaderKey,null),months=shallowRef(new Map<string,readonly {month:number;pvWh:number}[]>())
 void loadRegions().then(()=>{known.value=true}).catch(()=>{/* The middle of the country will do. */})
 const from=(c:Company)=>c.plant.from?.id
 watch(()=>companies.value.map(c=>from(c)??'').join(),async()=>{
  for(const id of new Set(companies.value.flatMap(c=>from(c)??[])))if(readForecast&&!months.value.has(id))
   try{const {body}=await readForecast(id);months.value=new Map(months.value).set(id,body.months)}catch{/* The yearly figure stays. */}
 },{immediate:true})
 return computed<Solar[]>(()=>companies.value.filter(hasSolar).map(company=>{
  const latitude=(known.value?spotFor(company.org)?.at[1]:company.org.place?.at?.[1])??32
  return {company,latitude,past:rows.value.flatMap(r=>pastOf(r.days.get(company.plan))??[]),plan:planOf(company.plant,latitude,months.value.get(from(company)??''))}
 }))
}
/** Forecast and reality of the last days, only for days on which all stations that have any can be compared. */
export function checksOf(list:readonly Solar[],count:number){
 const each=list.map(s=>checks(s.past,s.latitude,count)).filter(c=>c.length),starts=[...new Set(each.flatMap(c=>c.map(d=>d.start)))].sort((a,b)=>b-a)
 return starts.flatMap(start=>{const day=each.flatMap(c=>c.find(d=>d.start===start)??[]);return day.length===each.length?[{start,real:day.reduce((s,d)=>s+d.real,0),guess:day.reduce((s,d)=>s+d.guess,0)}]:[]})
}
