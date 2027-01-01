import type {Accounting} from './enterpriseSettings'
import {shallowRef,watch} from 'vue'
import type {Station} from './plantReceiver'
import {accountKey,owner,readOwn,signedOut} from './energyOwner'
import {isPlace,type Place} from './projectPlaces'
/** How a project is shown and managed. The devices and their history are the same in both. */
export type Mode='operations'|'carbon'
/** What the project was built with, and what its calculation expects. */
export type Plant={pvKw?:number;pvYearKwh?:number;storageKw?:number;storageKwh?:number;chargeKw?:number;guns?:number;from?:{id:string;name:string}}
/** Yuan per kWh: average purchase price, the prices while storage discharges and charges, and the charging service fee. */
export type Prices={buy?:number;peak?:number;valley?:number;service?:number}
export type Enterprise={id:string;name:string;source:string;hidden?:boolean;sample?:boolean;standalone?:boolean;lifePower?:import("./enterpriseCarbon").LifePower;accounting?:Accounting;electricity?:import("./enterpriseCarbon").GridSource;gas?:Accounting;mode?:Mode;plant?:Plant;prices?:Prices;place?:Place;/** The 项目档案 whose work orders, devices and dates belong to it. */record?:string}
export type Campus={id:string;name:string;members:string[];sample?:boolean;place?:Place}
/** `examples` holds only this account's own calculation settings for the sample projects. */
export type Directory={companies:Enterprise[];parks:Campus[];removed:string[];examples?:Enterprise[]}
export const directoryKey='yhcpower.energy.directory.v1'
// The projects that everyone sees as an example (names as in sample_sites.py). They are never among an account's own enterprises.
const sampleNames:Record<string,string>={'plant-90a65aad47324fb9aa150d4938e1b529':'某大型汽车零部件生产厂','plant-27b528982bae4815b4c9c4fc05f50469':'中山光储项目',
 'plant-c5b87ce1a9604e0f8d3a6b7214f0e001':'工厂光储充综合示例',
 ...Object.fromEntries([...[1,2,3,4,5].map(n=>['1'+n,'分布式光伏示例 0'+n]),...[1,2,3,4,5].map(n=>['2'+n,'工商业储能示例 0'+n]),['31','公共充电站示例 01']].map(([no,name])=>['plant-c5b87ce1a9604e0f8d3a6b7214f0e0'+no,name]))}
export const sampleKeys:readonly string[]=Object.keys(sampleNames)
/** The examples that are only a power station: no factory behind the meter, so nothing to balance or to account carbon for. */
export const isPlantOnly=(source:string)=>sampleKeys.indexOf(source)>2
const examplesOf=(kept:Enterprise[]=[]):Enterprise[]=>sampleKeys.map(source=>
 ({...kept.find(c=>c.source===source),id:'sample:'+source,name:sampleNames[source]!,source,sample:true}))
export const isSample=(s:Station)=>sampleKeys.includes(s.siteKey??'')
export const factoryId=(s:Station)=>s.siteKey||'plan:'+s.plan
/** Projects from before the modes existed are energy and carbon projects. */
const figures=(v:object|undefined)=>v===undefined||!!v&&Object.entries(v).every(([k,n])=>k==='from'||typeof n==='number'&&Number.isFinite(n)&&n>=0)
export const emptyBook=():Directory=>({companies:[],parks:[],removed:[]})
export const saved=shallowRef<Directory>(emptyBook())
export let directoryFault=false
export function valid(d:Directory){
 const clean=(s:string)=>typeof s==='string'&&!!s.trim()&&s.length<=48
 if(!d||![d.companies,d.parks,d.removed].every(Array.isArray))return false
 const unique=(ids:string[])=>new Set(ids).size===ids.length
 const ids=d.companies.map(c=>c.id)
 if(d.examples!==undefined&&!Array.isArray(d.examples))return false
 return unique(ids)&&unique(d.parks.map(p=>p.id))&&unique(d.companies.map(c=>c.source).filter(Boolean))&&
  [...d.companies,...d.examples??[]].every(c=>isPlace(c.place)&&figures(c.plant)&&figures(c.prices)&&clean(c.name)&&typeof c.source==='string'&&typeof c.id==='string'&&!!c.id&&
    (c.accounting===undefined||!!c.accounting&&['electricity','gas'].includes(c.accounting.basis)&&
     typeof c.accounting.link==='string'&&Number.isFinite(c.accounting.factor)&&(c.accounting.factor>0||c.accounting.catalog!=null&&c.accounting.factor===0)))&&
  d.parks.every(p=>isPlace(p.place)&&!!p.id&&clean(p.name)&&Array.isArray(p.members)&&unique(p.members)&&p.members.every(id=>ids.includes(id)))&&
  d.removed.every(s=>typeof s==='string')
}
// Earlier versions stored the samples as if they were the user's. One with own equipment stays, as an own enterprise.
function withoutSamples(d:Directory):Directory{
 const used=new Set<string>()
 try{
  const book=JSON.parse(readOwn('yhc.desktop.energy.connections.v1')??'{}')
  for(const item of [...book.devices??[],...book.gateways??[]])if(item.enterpriseId)used.add(item.enterpriseId)
 }catch{for(const c of d.companies)used.add(c.id)}
 const companies=d.companies.flatMap(c=>!sampleKeys.includes(c.source)?[c]:used.has(c.id)?[{...c,source:'',standalone:true}]:[])
 const ids=new Set(companies.map(c=>c.id))
 const parks=d.parks.map(p=>({...p,members:p.members.filter(id=>ids.has(id))}))
 const examples=d.examples??d.companies.filter(c=>sampleKeys.includes(c.source)).map(({hidden:_h,standalone:_s,...c})=>
  c.lifePower?{...c,lifePower:{...c.lifePower,company:'sample:'+c.source}}:c)
 return {...d,examples,companies,parks:parks.filter(p=>p.id!=='auto'||p.members.length)}
}
export function loadDirectory(){
 directoryFault=false
 try{
  const raw=readOwn(directoryKey),data=raw?JSON.parse(raw):emptyBook()
  if(!valid(data))throw Error()
  saved.value=discover(withoutSamples(data),[])
 }catch{directoryFault=true;saved.value=discover(emptyBook(),[])}
}
loadDirectory()
/** Changes projects and parks at once. A visitor's choices last until the application closes. Nothing is kept when it cannot be saved. */
export function changeDirectory(change:(d:Directory)=>void){
 if(directoryFault)return false
 const next:Directory=JSON.parse(JSON.stringify(saved.value))
 change(next)
 if(!valid(next))return false
 if(!signedOut())try{localStorage.setItem(accountKey(directoryKey),JSON.stringify(next))}catch{return false}
 saved.value=next
 return true
}
/** Changes one project from its own page. */
export function changeProject(project:Enterprise,change:Partial<Pick<Enterprise,'name'|'mode'|'plant'|'prices'|'place'|'record'>>){
 return changeDirectory(d=>{
  const list=project.sample?(d.examples??=[]):d.companies
  const row=list.find(c=>c.id===project.id)
  if(row)Object.assign(row,change)
  else list.push({...JSON.parse(JSON.stringify(project)),...change})
 })
}
/** A project keeps its devices and history when it is removed, so that it can be restored. */
export function removeProject(id:string){
 return changeDirectory(d=>{
  const item=d.companies.find(c=>c.id===id)
  if(item){item.hidden=true;item.standalone=true}
  for(const p of d.parks)p.members=p.members.filter(v=>v!==id)
 })
}
export function removePark(id:string){
 return changeDirectory(d=>{
  const members=d.parks.find(p=>p.id===id)?.members??[]
  for(const c of d.companies)if(members.includes(c.id))c.standalone=true
  d.parks=d.parks.filter(p=>p.id!==id)
  if(id==='auto')d.removed.push(id)
 })
}
/** Devices that belong to a park itself, such as its main meter. They never count into the sum of its projects. */
export const parkOwner=(id:string)=>'park:'+id
watch(owner,loadDirectory,{flush:'sync'})
/** The examples in two parks: the factories, and the power stations, which are never added to the factories' sum inside a park. */
export function samplesOf(d:Directory,sites:Station[]):Directory{
 const companies=examplesOf(d.examples).filter(c=>sites.some(s=>factoryId(s)===c.source)),of=(plant:boolean)=>companies.filter(c=>isPlantOnly(c.source)===plant).map(c=>c.id)
 const parks=[{id:'samples',name:'制造业示范园区',members:of(false),sample:true},{id:'sample-stations',name:'新能源示范电站群',members:of(true),sample:true}]
 return {companies,removed:[],parks:parks.filter(p=>p.members.length)}
}
/** Own enterprises first, then the samples. For display only. */
export function withSamples(d:Directory,sites:Station[]):Directory{
 const own=discover(d,sites),samples=samplesOf(d,sites)
 return {companies:[...own.companies,...samples.companies],parks:[...own.parks,...samples.parks],removed:own.removed}
}
export function discover(d:Directory,sites:Station[]):Directory{
 const result:Directory=JSON.parse(JSON.stringify(d))
 result.examples=examplesOf(result.examples)
 for(const site of sites){
  if(isSample(site))continue
  const source=factoryId(site)
  if(result.companies.some(c=>c.source===source))continue
  const id='feed:'+source
  result.companies.push({id,name:site.name,source})
  // Only the two prearranged projects are joint members by default.
  if(site.cloudProject||(site.name==='某大型汽车零部件生产厂'&&site.park==='制造业示范园区'&&site.labels.length===4)){
   if(result.removed.includes('auto'))continue
   let park=result.parks.find(p=>p.id==='auto')
   if(!park){park={id:'auto',name:'制造业示范园区',members:[]};result.parks.push(park)}
   if(!park.members.includes(id))park.members.push(id)
  }
 }
 return result
}
export function listings(d:Directory,sites:Station[]){
 return d.companies.flatMap((c,i)=>{
  if(c.hidden)return []
  const actual=sites.find(s=>factoryId(s)===c.source)
  const empty:Station={plan:i+1,name:c.name,park:'独立项目',labels:[],frames:[],state:'unlinked'}
  const membership=d.parks.filter(p=>p.members.includes(c.id)).map(p=>p.name)
  return [{...(actual??empty),park:membership.join('、')||(!c.standalone&&actual?.park)||'独立项目',name:c.name,enterprise:c.id,sample:!!c.sample}]
 })
}
export function membersOf(campus:Campus,list:ReturnType<typeof listings>){
 return campus.members.flatMap(id=>list.filter(s=>s.enterprise===id))
}
export function combined(park:Campus,sites:Station[],index:number):Station{
 const labels=sites.flatMap((s,i)=>s.labels.map(label=>(i+1)+' · '+label))
 const capacities=sites.flatMap(s=>s.labels.map((_,i)=>s.cloudProject?300:(s.spec as {storage?:{kwh:number}[]}|undefined)?.storage?.[i]?.kwh??[240,320,360,280][i%4]!))
 const plan=1_000_000+index
 const shell:Station={plan,streamPlan:plan,park:'零碳园区',name:park.name,labels,capacities,state:'running',frames:[],campus:true}
 if(!sites.length||sites.length!==park.members.length||sites.some(s=>!s.live||s.state!=='running'||s.streamPlan==null))return shell
 const clocks=sites.map(s=>new Map([...(s.live!.tail??[]),s.live!].map(x=>[x.at,x.rows])))
 const latest=Math.min(...sites.map(s=>s.live!.at))
 const tail=[]
 for(let at=latest;at>latest-90;at--){
  const readings=clocks.map(c=>c.get(at))
  if(readings.some((rows,i)=>!rows||rows.length!==sites[i]!.labels.length))break
  tail.push({at,rows:readings.flatMap(rows=>rows!)})
 }
 const end=tail.shift()
 if(end)shell.live={...end,ref:latest,tail:tail.reverse()}
 return shell
}
