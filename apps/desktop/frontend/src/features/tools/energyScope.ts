import {hasLoad,loadOf,meterRows,plantOf,pricesOf,revenueOf,socOf,sumRows,usedOf,type Amounts,type Day,type OpsDevice,type PowerRow,type Revenue,type Tick} from './operations'
import {resolveFactor} from './enterpriseCarbon'
import {gridFactor} from './parkMetrics'
import type {Kind} from './energyMenu'
import type {Enterprise,Plant,Prices} from './campusDirectory'
import type {Listing,Summary} from './projectState'
import type {DeviceTypeId} from '../../application/deviceTemplates'
/** One project as all energy pages see it. `grid` in `row` is negative while power goes out. */
export type Company={id:string;plan:number;name:string;org:Enterprise;site:Listing;state:Summary;devices:OpsDevice[];kinds:Kind[];hasLoad:boolean;row:PowerRow;load:number|null;plant:Plant;prices:Prices}
export const typeOf:Record<Kind,DeviceTypeId>={pv:'PV',bat:'STORAGE',ev:'CHARGER'}
const add=(list:(number|null|undefined)[])=>{const known=list.filter((v):v is number=>v!=null);return known.length?known.reduce((a,b)=>a+b,0):null}
/** A station without a factory: what it does not use itself goes out, what it needs comes in. */
const net=(r:PowerRow):PowerRow=>r.pv==null&&r.battery==null&&r.ev==null?r:{...r,grid:(r.ev??0)-(r.pv??0)-(r.battery??0)}
export function companyOf(org:Enterprise,site:Listing,state:Summary):Company{
 const devices=state.list,factory=hasLoad(org),of=(k:Kind)=>devices.filter(d=>d.type===typeOf[k])
 const sum=(k:Kind)=>add(of(k).map(d=>d.power)),read=meterRows(site),plant=plantOf(org)
 const row=read.length?sumRows(read):{grid:null,pv:sum('pv'),battery:sum('bat'),ev:sum('ev')}
 const kinds=(['pv','bat','ev'] as const).filter(k=>of(k).length)
 // Without a factory there is nothing to work out; a project with own devices only has no supply meter in this form.
 return {id:org.id,plan:site.plan,name:site.name,org,site,state,devices,kinds,hasLoad:factory,plant,prices:pricesOf(org),row:factory?row:net(row),load:factory&&read.length?loadOf(row):null}
}
export type Totals={row:PowerRow;buy:number|null;sell:number|null;load:number|null;soc:number|null;storageKwh:number;pvKw:number;guns:{busy:number;off:number;total:number};devices:OpsDevice[]}
export function totalsOf(list:Company[]):Totals{
 const grid=list.map(c=>c.row.grid),part=(sign:1|-1)=>add(grid.map(v=>v==null?null:Math.max(0,v*sign))),devices=list.flatMap(c=>c.devices),guns=devices.flatMap(d=>d.guns??[]),of=(k:keyof PowerRow)=>add(list.map(c=>c.row[k]))
 return {row:{grid:of('grid'),pv:of('pv'),battery:of('battery'),ev:of('ev')},buy:part(1),sell:part(-1),load:add(list.map(c=>c.load)),soc:socOf(devices),devices,
  storageKwh:list.reduce((s,c)=>s+(c.plant.storageKwh??add(c.devices.filter(d=>d.type==='STORAGE').map(d=>d.capacity))??0),0),
  pvKw:list.reduce((s,c)=>s+(c.plant.pvKw??0),0),
  guns:{busy:guns.filter(g=>g.state==='充电中').length,off:guns.filter(g=>g.state==='离线').length,total:guns.length}}
}
/** An example without a factor of its own is shown with the illustrative one. */
export const factorOf=(org:Enterprise,at:number)=>resolveFactor(org,at).value??(org.sample?gridFactor:null)
/** The amounts of several projects on one day. `grid` is what was bought. */
export type DaySum={start:number;total:Amounts;out:number;load:number|null;revenue:Revenue;kg:number|null;saved:number|null;curve:(Tick&{load:number|null})[];partial:boolean}
const zero=():Amounts=>({grid:0,pv:0,charge:0,discharge:0,ev:0})
const outOf=(a:Amounts)=>Math.max(0,a.pv+a.discharge-a.charge-a.ev)
export function dayOf(list:{company:Company;day:Day|null|undefined}[]):DaySum|null{
 const known=list.flatMap(({company,day})=>day?[{company,day}]:[])
 if(!known.length)return null
 const total=zero(),revenue:Revenue={pv:null,storage:null,charging:null,total:null}
 let out=0,load:number|null=null,kg:number|null=0,saved:number|null=0
 const curves=known.map(({company:c,day})=>{
  const t=c.hasLoad?day.total:{...day.total,grid:Math.max(0,day.total.ev+day.total.charge-day.total.pv-day.total.discharge)},money=revenueOf(day.total,c.prices)
  for(const k of Object.keys(total) as (keyof Amounts)[])total[k]+=t[k]
  for(const k of Object.keys(revenue) as (keyof Revenue)[])if(money[k]!=null)revenue[k]=(revenue[k]??0)+money[k]!
  if(c.hasLoad)load=(load??0)+usedOf(day.total);else out+=outOf(day.total)
  const factor=factorOf(c.org,day.start+43200)
  if(factor==null){kg=null;saved=null}else{if(kg!=null)kg+=t.grid*factor;if(saved!=null)saved+=t.pv*factor}
  return new Map(day.curve.map(p=>{const r=c.hasLoad?p:{...p,...net(p)};return [p.at,{...r,grid:r.grid==null?null:Math.max(0,r.grid),load:c.hasLoad?loadOf(p):0}] as const}))
 })
 const spans=curves.map(m=>[Math.min(...m.keys()),Math.max(...m.keys())] as const)
 const curve=[...new Set(curves.flatMap(m=>[...m.keys()]))].sort((a,b)=>a-b).map(at=>{
  // Before its first and after its last record a project adds nothing; a hole in between leaves a hole in the sum.
  const sum=(k:'grid'|'pv'|'battery'|'ev'|'load')=>curves.reduce<number|null>((s,m,i)=>{const p=m.get(at);return s==null?null:p?p[k]==null?null:s+p[k]!:at>spans[i]![0]&&at<spans[i]![1]?null:s},0)
  return {at,grid:sum('grid'),pv:sum('pv'),battery:sum('battery'),ev:sum('ev'),load:load==null?null:sum('load')}
 })
 return {start:known[0]!.day.start,total,out,load,revenue,kg,saved,curve,partial:known.length<list.length}
}
export const flowWord=(p:number|null|undefined)=>p==null?'':p>.05?'放电':p<-.05?'充电':'待机'
/** Where the power comes from and where it goes, for one project or many. */
export function balanceOf(t:Totals):{from:[string,string,number][];to:[string,string,number][]}{
 const {pv,battery,ev}=t.row,some=(l:[string,string,number|null][])=>l.filter((x):x is [string,string,number]=>x[2]!=null&&x[2]>.05)
 return {from:some([['光伏发电','pv',pv],['储能放电','bat',battery],['电网购电','grid',t.buy]]),
  to:some([['工厂用电','load',t.load],['充电桩','ev',ev],['储能充电','bat',battery==null?null:-battery],['上网','grid',t.sell]])}
}
