import {describe,it,expect} from 'vitest'
import {resolveFactor, factorMonth, enterpriseReport, siteQuantities} from './enterpriseCarbon'
import {plantFrames} from './plantPark'
import {overview} from './parkAnalysis'
import {combined} from './campusDirectory'
import type {Station} from './plantReceiver'
const owner=(id:string,factor:number)=>({id,name:id,source:id,accounting:{basis:'electricity' as const,link:'meter:all',factor}})
const at=Date.parse('2026-12-01T00:10:00+08:00')/1000
function site(name:string,n:number,power:number):Station{
 const rows=Array.from({length:n},()=>[power,0,0,45,0,1,0,0,power,999])
 return {siteKey:name,name,plan:-n,streamPlan:-n-10,state:'running',frames:[],park:'P',labels:rows.map((_,i)=>name+i),live:{at,ref:0,rows,tail:Array.from({length:59},(_,i)=>({at:at-59+i,rows}))}}
}
describe('按企业逐表核算',()=>{
 it('两套因子同一秒分别计算，园区不平均因子、不叠加工艺或来报碳值',()=>{
 const a=site('a',4,150),b=site('b',1,100)
 const p=combined({id:'P',members:['a','b'],name:'P'},[a,b],0)
 const fs=plantFrames(p,-1,60,[...a.labels.map(()=>owner('a',0.4)),owner('b',0.7)])
 expect(overview(fs).co2.rate.at(-1)).toBeCloseTo(310)
 expect(overview(fs).co2.kg).toBeCloseTo(310/60)
 expect(fs.at(-1)!.metering!.amounts[9]).toBeCloseTo(310/60)
 expect(overview(plantFrames(p,4,60,[...a.labels.map(()=>owner('a',0.4)),owner('b',0.7)])).co2.kg).toBeCloseTo(70/60)
 })
 it('区域、有效期与时区一致，缺月停算；不以价格、示例值填补',()=>{
 const a:any=owner('a',.5)
 const id='00000000-0000-4000-8000-000000000001'
 const r={categoryCode:'PROVINCE_CARBON_REFERENCE',status:'PUBLISHED',releaseId:id,objectId:id,version:1,schemaVersion:'1.0.0',scopeType:'GLOBAL',ownerOemId:null,sourceRefs:[{sourceId:id,sourceTypeCode:'test',locator:'test'}]}
 const d={countryCode:'CN',regionObjectId:id,displayName:'广东',effectiveFromMonth:'2026-12',effectiveToMonthExclusive:'2027-01',emissionFactorKgCo2PerKwh:'0.4012',factorSource:'测试',priceCnyPerTonne:null,priceSource:null,factorUnit:'kgCO2/kWh',priceUnit:'CNY/tCO2'}
 a.accounting.catalog={country:'CN',region:id,label:'广东',list:{contractVersion:'1.0.0',formalRevision:31,records:[{release:r,data:d}]}}
 expect(factorMonth(at-600)).toBe('2026-12')
 expect(resolveFactor(a,at).value).toBe(.4012)
 expect(resolveFactor(a,at-601).value).toBeNull()
 const bad=site('a',1,100);bad.live!.at=at-601
 expect(overview(plantFrames(bad,-1,1,[a])).co2.kg).toBeNull()
 d.regionObjectId='wrong';expect(resolveFactor(a,at).value).toBeNull()
 })
 it('复用五阶段报告，因子快照不会被新设置修改，缺口不外推',()=>{
 const a=owner('plant-27b528982bae4815b4c9c4fc05f50469',.41)
 const fs=plantFrames(site(a.id,1,120),-1,60,[a])
 const q=siteQuantities(fs,0,1)!
 const doc=enterpriseReport({...a,lifePower:{value:.82,purpose:'PRODUCT_ELECTRICITY',unit:'kgCO2e/kWh',company:a.id,month:'2026-12',country:'',region:''}},q)!
 expect(q.process).toBeCloseTo(2)
 expect(q.processKg).toBeCloseTo(.82)
 expect(doc.parts[2]!.kg).toBeCloseTo(1.64)
 a.accounting.factor=.71
 expect(doc.note).toContain('0.82')
 expect(siteQuantities(fs.filter((_,i)=>i!==13),0,1)).toBeNull()
 })
})