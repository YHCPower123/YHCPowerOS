import type {ComputedRef, InjectionKey} from 'vue'
import {latestCarbonRecord,parseCarbonReferences,type CarbonList,type CarbonReferencePort} from '../../application/provinceCarbonReferenceWorkflow'
import {sampleKeys,type Enterprise} from './campusDirectory'
import type {Frame} from './energyLab'
import {productionTotals,newStage,type Plant} from './production'
import {exampleSupply} from './productSupply'
import {lifeExample} from './productLife'
import {describeFootprint} from './footprintReport'

export type CatalogPin={country:string;region:string;label:string;list:CarbonList}
export type GridSource={factor:number;catalogRequired?:boolean;catalog?:CatalogPin;link:string}
export const carbonCatalogKey:InjectionKey<ComputedRef<{country:string;regions:()=>Promise<readonly {id:string;label:string}[]>;port:CarbonReferencePort}>>=Symbol('enterprise-carbon')
export const isDemo=(c:Enterprise)=>sampleKeys.includes(c.source)
export const factorMonth=(at:number)=>new Date((at+28800)*1000).toISOString().slice(0,7)
export const gridSource=(c:Enterprise)=>c.accounting?.basis==='electricity'?c.accounting:c.electricity
// The published provincial contract supplies operational CO2 only. Product
// electricity is separately supplied and scoped; a change in geography or
// accounting month must not silently carry an old value into the report.
export type LifePower={
 purpose:'PRODUCT_ELECTRICITY';unit:'kgCO2e/kWh';company:string
 country:string;region:string;month:string;value:number
}
export function lifeScope(c:Enterprise){
 const pin=gridSource(c)?.catalog
 return {country:pin?.country??'',region:pin?.region??'',company:c.id}
}
export function resolveLifePower(c:Enterprise,at:number):LifePower|null{
 const p=c.lifePower,scope=lifeScope(c)
 return p&&p.purpose==='PRODUCT_ELECTRICITY'&&p.unit==='kgCO2e/kWh'&&
  p.country===scope.country&&p.region===scope.region&&p.company===scope.company&&
  p.month===factorMonth(at)&&Number.isFinite(p.value)&&p.value>0?p:null
}
export type Factor={value:number|null;source:string;revision?:number;release?:string}
export function resolveFactor(c:Enterprise,at:number):Factor{
 const a=gridSource(c)
 if(!a)return {value:null,source:'购电因子不可用'}
 if(!a.catalogRequired&&!('catalog' in a))return Number.isFinite(a.factor)&&a.factor>0?{value:a.factor,source:'企业自定'}:{value:null,source:'购电因子不可用'}
 if(!a.catalog)return {value:null,source:'购电因子不可用'}
 try{
  const {country,region,label,list}=a.catalog
  const match=latestCarbonRecord(parseCarbonReferences(list,country,region),factorMonth(at))
  const r=match.record
  if(!r||r.data.emissionFactorKgCo2PerKwh==null||!(Number(r.data.emissionFactorKgCo2PerKwh)>0))return {value:null,source:label+' · '+(match.status==='AMBIGUOUS'?'数据需要核对':'当月缺因子')}
  return {value:Number(r.data.emissionFactorKgCo2PerKwh),source:label+' · '+(r.data.factorYear??r.data.effectiveFromMonth)+' · '+r.data.factorSource,revision:list.formalRevision,release:r.release.releaseId}
 }catch{return {value:null,source:'数据需要更新'}}
}
export function factorLabel(f:Factor){
 return f.value==null?f.source:f.value+' kg CO₂/kWh · '+f.source
}
export type Quantities={start:number;end:number;grid:number;pv:number;discharge:number;process:number;kg:number|null;processKg:number|null;source:string;count:number}
export const productionShare=(grid:number,pv:number,discharge:number,process:number,kg:number)=>{
 const gross=grid+pv+discharge
 if(!Number.isFinite(kg)||process>gross+1e-6)return NaN
 return gross>0?kg*process/gross:0
}
// Every input row covers [at,at+1). Use the same per-meter emissions as the dashboard.
export function siteQuantities(frames:Frame[],offset:number,n:number):Quantities|null{
 const first=frames[0],last=frames.at(-1)
 if(!first||!last||!n||offset<0)return null
 const sources=new Set<string>()
 let grid=0,pv=0,discharge=0,process=0,kg=0,processKg=0
 for(const [i,f] of frames.entries()){
  if(f.at!==first.at+i||f.session!==first.session||!f.metering||f.gap)return null
  for(let j=offset;j<offset+n;j++){
   const r=f.metering.rows[j],src=f.metering.factors?.[j]
   if(!r||!src||![r[0],r[1],r[8],r[11]].every(Number.isFinite))return null
   grid+=r[0]!;pv+=r[1]!;process+=r[8]!;processKg+=r[9]!;discharge+=r[11]!;kg+=r[12]!
   sources.add(factorLabel(src))
  }
 }
 return {start:first.at,end:last.at+1,grid:grid/3600,pv:pv/3600,discharge:discharge/3600,process:process/3600,kg:Number.isFinite(kg)?kg/3600:null,processKg:Number.isFinite(processKg)?processKg/3600:null,source:[...sources].join(' / '),count:frames.length}
}
// The two demo feeds publish process electricity but not finished units.
// Existing sample BOM, logistics & life profiles are explicit scenarios only.
export function enterpriseReport(org:Enterprise,q:Quantities){
 const power=resolveLifePower(org,q.start)
 if(!isDemo(org)||!power||!resolveLifePower(org,q.end-1)||!(q.end>q.start)||!Number.isFinite(q.process)||q.process<0)return null
 const index=org.source.startsWith('plant-27b')?1:0
 const cycle=index?5:4, name=index?'密封组件':'精密壳体'
 const quantity=Math.floor(q.end/cycle)-Math.floor(q.start/cycle)
 if(!quantity)return null
 const life=lifeExample(index)
 for(const item of life.energy)if(item.kind==='power')item.factor=power.value
 const plant:Plant={name:org.name,products:[{name,unit:index?'套':'件',target:index ? .18 : .25,
  supply:exampleSupply(index),life,stages:[newStage('生产加工','01','工艺用电',cycle,[{code:'process',kind:'electric',rating:1,source:'main'}])]}]}
 const result=productionTotals(plant,{grid:q.process*power.value,gross:q.process,shop:q.process,air:null,compressor:0,steam:null,gas:null,boiler:null,factor:null},
   true,(_,counter)=>counter?quantity:q.process,0,true)
 const doc=describeFootprint(result,0,org.name,name,q.start,q.end,q.count,q.end-q.start,'','产品用电与购电核算分开。未接入成品计数，产量按演示节拍估算。',true)
 doc.note='产品用电因子 '+power.value+' kg CO₂e/kWh（企业自定，'+power.month+'）。生产工艺取本企业工艺用电，产量按演示节拍（每 '+cycle+' 秒 1 '+doc.unit+'）估算。其余环节使用演示参数，未经核证。'
 return doc
}
