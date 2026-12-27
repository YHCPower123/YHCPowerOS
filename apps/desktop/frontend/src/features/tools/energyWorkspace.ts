import {watch} from 'vue'
import {directoryFault,directoryKey,saved,valid,type Directory,type Enterprise} from './campusDirectory'
import {accountKey,owner,readOwn,waiting} from './energyOwner'

/**
 * Enterprises, parks and accounting settings follow the account to every computer.
 * Equipment, its network addresses and all readings stay on the computer that collects them.
 */
export type Workspace={revision:number;content:Directory|null}
export type WorkspacePort={read():Promise<Workspace>;save(expectedRevision:number,content:Directory):Promise<Workspace>}

const heldKey='yhcpower.energy.held.v1'
const same=(a:unknown,b:unknown)=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b))
// The server may return the fields of a record in another order.
function sorted(value:unknown):unknown{
 if(Array.isArray(value))return value.map(sorted)
 if(!value||typeof value!=='object')return value
 return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a<b?-1:1).map(([k,v])=>[k,sorted(v)]))
}
const onThisComputer=(link:string|undefined)=>!!link&&!link.startsWith('meter:')
const slots=['accounting','electricity','gas'] as const

/** What the account holds: a factor's link to a point of local equipment means nothing on another computer. */
export function shared(d:Directory):Directory{
 const strip=(c:Enterprise):Enterprise=>{
  const copy:Enterprise=JSON.parse(JSON.stringify(c))
  for(const k of slots)if(copy[k]&&onThisComputer(copy[k]!.link))copy[k]!.link=''
  return copy
 }
 return {companies:d.companies.map(strip),parks:JSON.parse(JSON.stringify(d.parks)),removed:[...d.removed],examples:(d.examples??[]).map(strip)}
}
function withLinks(next:Directory,local:Directory):Directory{
 const keep=(c:Enterprise)=>{
  const old=[...local.companies,...local.examples??[]].find(o=>o.id===c.id)
  for(const k of slots)if(old?.[k]&&c[k]&&!c[k]!.link&&onThisComputer(old[k]!.link))c[k]!.link=old[k]!.link
  return c
 }
 return {...next,companies:next.companies.map(keep),examples:(next.examples??[]).map(keep)}
}
/** Records changed here win, all others follow the account. An enterprise is never dropped, only hidden. */
export function merge(base:Directory|null,local:Directory,remote:Directory):Directory{
 function records<T extends {id:string}>(was:T[],here:T[],there:T[],keep:boolean){
  const ids=[...new Set([...there,...here].map(x=>x.id))]
  return ids.flatMap(id=>{
   const [b,l,r]=[was,here,there].map(list=>list.find(x=>x.id===id))
   const picked=same(l,b)?r??(keep?l:undefined):l??(keep?r:undefined)
   return picked?[picked]:[]
  })
 }
 const companies=records(base?.companies??[],local.companies,remote.companies,true)
 const known=new Set(companies.map(c=>c.id))
 const parks=records(base?.parks??[],local.parks,remote.parks,false)
  .map(p=>({...p,members:p.members.filter(id=>known.has(id))}))
 return {companies,parks,removed:[...new Set([...remote.removed,...local.removed])],
  examples:records(base?.examples??[],local.examples??[],remote.examples??[],true)}
}
const blank=(d:Directory)=>!d.companies.length&&!d.parks.length&&!d.removed.length&&
 !(d.examples??[]).some(c=>c.accounting||c.electricity||c.gas||c.lifePower||c.mode)

function held():Workspace{
 try{
  const value=JSON.parse(readOwn(heldKey)??'null') as Workspace|null
  if(value&&Number.isSafeInteger(value.revision)&&(value.content===null||valid(value.content)))return value
 }catch{/* Compare with the account again. */}
 return {revision:0,content:null}
}

export class EnergyWorkspaceSync{
 private running:Promise<void>|null=null
 private again=false
 private stopWatch:(()=>void)|undefined
 /** `port` is null while nobody is signed in or the computer is offline. */
 constructor(private readonly port:()=>WorkspacePort|null){}
 start(){this.stopWatch=watch(saved,()=>{if(this.changed())void this.run()})}
 stop(){this.stopWatch?.()}
 private changed(){
  if(!owner.value||directoryFault)return false
  const kept=held().content,now=shared(saved.value)
  return kept?!same(kept,now):!blank(now)
 }
 run():Promise<void>{
  if(this.running){this.again=true;return this.running}
  this.running=this.loop().finally(()=>{this.running=null})
  return this.running
 }
 private async loop(){
  do{
   this.again=false
   // Two computers may save at the same moment: read again, then merge again.
   for(let attempt=0;attempt<3;attempt++){
    try{await this.once();break}
    catch(error){if(!String(error).includes('ENERGY_WORKSPACE_CONFLICT'))break}
   }
   waiting.value=this.changed()
  }while(this.again)
 }
 private async once(){
  const port=this.port(),who=owner.value
  if(!port||!who||directoryFault)return
  const remote=await port.read()
  if(owner.value!==who)return
  if(remote.content&&!valid(remote.content))return
  const local=shared(saved.value)
  const merged=remote.content?merge(held().content,local,remote.content):local
  if(!same(merged,local)){
   const next=withLinks(merged,saved.value)
   if(!valid(next))return
   localStorage.setItem(accountKey(directoryKey),JSON.stringify(next))
   saved.value=next
  }
  const result=same(merged,remote.content)||!remote.content&&blank(merged)?remote:await port.save(remote.revision,merged)
  if(owner.value!==who)return
  localStorage.setItem(accountKey(heldKey),JSON.stringify({revision:result.revision,content:remote.content||result!==remote?merged:null}))
 }
}
