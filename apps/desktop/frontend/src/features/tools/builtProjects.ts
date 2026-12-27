import type {ComputedRef,InjectionKey} from 'vue'
import type {CouplingWorkspaceInput} from '../../application/couplingCatalog'
import type {Plant,Prices} from './campusDirectory'

/** Calculation projects that a new-energy project can take its sizes and prices from. */
export type BuiltFacts={plant:Plant;prices:Prices}
export type BuiltProjects={list:ComputedRef<readonly {id:string;name:string}[]>;read(id:string):Promise<BuiltFacts>}
export const builtProjectsKey:InjectionKey<BuiltProjects>=Symbol('built-projects')

const number=(value:unknown)=>{const n=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;return Number.isFinite(n)&&n>0?n:undefined}
const defined=<T extends object>(value:T)=>Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined)) as {[K in keyof T]?:NonNullable<T[K]>}
type Input=Pick<CouplingWorkspaceInput,'models'|'modelInputs'|'bill'>
/** `generation`: first-year generation of the saved result. With wind in the project it is not solar alone. */
export function builtFacts(input:Input,generation:unknown):BuiltFacts{
 const of=(model:'PV'|'STORAGE'|'CHARGING')=>input.models.includes(model)?input.modelInputs[model]??{}:{}
 const pv=of('PV'),storage=of('STORAGE'),charging=of('CHARGING'),guns=number(charging.count),each=number(charging.ratedPowerKw)
 const months=input.bill.months
 // Bands: sharp, peak, flat, valley, deep valley. Weighted by the energy of the bill; plain means without it.
 const mean=(bands:number[])=>{
  let cost=0,energy=0;const plain:number[]=[]
  for(const m of months)for(const b of bands){
   const price=number(m.bandPrices?.[b]),kwh=number(m.bandKwh?.[b])
   if(price===undefined)continue
   plain.push(price);if(kwh!==undefined){cost+=price*kwh;energy+=kwh}
  }
  const value=energy?cost/energy:plain.length?plain.reduce((a,b)=>a+b,0)/plain.length:undefined
  return value===undefined?undefined:Math.round(value*10000)/10000
 }
 return {plant:defined({pvKw:number(pv.capacityKw),pvYearKwh:pv.capacityKw&&!input.models.includes('WIND')?number(generation):undefined,
   storageKw:number(storage.chargePowerKw),storageKwh:number(storage.capacityKwh),guns,chargeKw:guns&&each?guns*each:undefined}) as Plant,
  prices:defined({buy:mean([0,1,2,3,4]),peak:mean([0,1]),valley:mean([3,4])}) as Prices}
}
