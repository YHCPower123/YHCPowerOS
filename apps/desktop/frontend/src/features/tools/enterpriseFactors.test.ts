import {mount} from '@vue/test-utils'
import {energyKey} from './energyLab'
import EnterpriseResults from './EnterpriseResults.vue'
import {describe,it,expect} from 'vitest'
import {resolveFactor,resolveLifePower,enterpriseReport,siteQuantities,type LifePower} from './enterpriseCarbon'
import {plantFrames} from './plantPark'
import {subhead,quantityText,emissionUnit} from './footprintPages'
import type {Enterprise} from './campusDirectory'
import type {Station} from './plantReceiver'
const at=Date.parse('2026-12-12T12:00:00+08:00')/1000
const id='00000000-0000-4000-8000-000000000001'
const source='plant-90a65aad47324fb9aa150d4938e1b529'
const make=():Enterprise=>({id:'my-site',name:'独立测试企业',source})
const life:LifePower={purpose:'PRODUCT_ELECTRICITY',unit:'kgCO2e/kWh',company:'my-site',region:id,country:'CN',month:'2026-12',value:.72}
const region={country:'CN',region:id,label:'广东',list:{contractVersion:'1.0.0' as const,formalRevision:32,records:[]}}
const withGrid=():Enterprise=>{
 const release={categoryCode:'PROVINCE_CARBON_REFERENCE' as const,status:'PUBLISHED' as const,releaseId:id,objectId:id,version:2,schemaVersion:'1.0.0' as const,scopeType:'GLOBAL' as const,ownerOemId:null,sourceRefs:[{sourceId:id,sourceTypeCode:'TEST',locator:'isolated'}]}
 const data={countryCode:'CN',regionObjectId:id,displayName:'广东',effectiveFromMonth:'2026-12',effectiveToMonthExclusive:'2027-01',emissionFactorKgCo2PerKwh:'0.4123',priceCnyPerTonne:null,priceSource:null,factorSource:'测试省级购电',factorUnit:'kgCO2/kWh' as const,priceUnit:'CNY/tCO2' as const}
 return {...make(),accounting:{basis:'electricity',link:'meter:all',factor:.52,catalog:{...region,list:{...region.list,records:[{release,data}]}}}}
}
const sample=(org:Enterprise)=>{
 const rows=[[120,0,0,30,0,0,0,0,60,999]]
 const site:Station={siteKey:'a',name:org.name,plan:-1,streamPlan:-3,state:'running',frames:[],park:'P',labels:['主表'],live:{at,ref:0,rows,tail:Array.from({length:59},(_,i)=>({at:at-59+i,rows}))}}
 return siteQuantities(plantFrames(site,-1,60,[org]),0,1)!
}
describe('同省同月按用途分别取值',()=>{
 it('无可用因子不补零或默认值，仍可读到用电量',()=>{
  const a=make()
  expect(resolveFactor(a,at).value).toBeNull()
  expect(sample(a)).toMatchObject({grid:2,kg:null,process:1})
  expect(enterpriseReport(a,sample(a))).toBeNull()
  const cached=withGrid()
  cached.accounting!.catalogRequired=true
  delete cached.accounting!.catalog
  expect(resolveFactor(JSON.parse(JSON.stringify(cached)),at).value).toBeNull()
  const b=withGrid()
  b.accounting!.catalog!.list.records=[]
  expect(resolveFactor(b,at).value).toBeNull()
  expect(enterpriseReport(b,sample(b))).toBeNull()
 })
 it('省级购电 CO₂ 无法生成 CO₂e 报告，独立生命周期输入不回填园区',()=>{
  const a=withGrid()
  expect(resolveFactor(a,at)).toMatchObject({value:.4123,revision:32,release:id})
  expect(enterpriseReport(a,sample(a))).toBeNull()
  a.lifePower={...life}
  const q=sample(a),r=enterpriseReport(a,q)!
  expect(q.kg).toBeCloseTo(.8246)
  expect(r.parts[2]!.kg).toBeCloseTo(.72)
  expect(r.parts[3]!.kg).toBeCloseTo(.018*8*r.quantity*.72)
  expect(emissionUnit(r)).toBe('kg CO₂e')
  expect(subhead(r)).toContain(r.period)
  expect(quantityText(r)).toContain('演示估算产量')
  expect(quantityText(r)).not.toContain('Q-01')
  expect(r.note).not.toContain('0.4123')
  expect(r.note).toContain('0.72')
  a.accounting!.catalog!.list.records=[]
  expect(sample(a).kg).toBeNull()
  expect(enterpriseReport(a,sample(a))!.parts[2]!.kg).toBeCloseTo(.72)
  a.lifePower.value=.91
  expect(r.parts[2]!.kg).toBeCloseTo(.72)
 })
 it('拒绝不同归属、失效、误投用途和量纲',()=>{
  const a=withGrid()
  for(const wrong of [{company:'another'},{country:'VN'},{region:'elsewhere'},{month:'2026-11'},{unit:'kgCO2/kWh'},{purpose:'GRID'},{value:0}]){
   a.lifePower={...life,...wrong} as LifePower
   expect(resolveLifePower(a,at)).toBeNull()
  }
  const bad:any=a.accounting!.catalog!.list.records[0]!
  bad.data.factorUnit='kgCO2e/kWh'
  expect(resolveFactor(a,at).value).toBeNull()
 })
})

it('缺因子时保留读数，零负荷不假定排放为零，切换企业时不沿用报告',async()=>{
 const a=make()
 const rows=[[0,0,0,50,0,0,0,0,0,0]]
 const site:Station={siteKey:a.id,name:a.name,plan:-1,streamPlan:-3,state:'running',frames:[],park:'P',labels:['主表'],live:{at,ref:0,rows,tail:Array.from({length:30},(_,i)=>({at:at-30+i,rows}))}}
 const frames=plantFrames(site,-1,30,[a])
 const w=mount(EnterpriseResults,{props:{targets:[{org:a,offset:0,site}],frames,meter:-1,focus:13,live:true},global:{provide:{[energyKey as symbol]:{}}}})
 try{
  expect(w.text()).toContain('购电因子不可用')
  expect(w.text()).toContain('生命周期因子不可用')
  expect(w.text()).toContain('0.00 kWh')
  expect(w.text()).not.toContain('0.00 kg CO₂')
  expect(w.find('[data-carbon-report]').exists()).toBe(false)
  const b=withGrid()
  b.lifePower={...life}
  const c:Enterprise={...b,id:'other',name:'另一家',source:'plant-27b528982bae4815b4c9c4fc05f50469',lifePower:{...life,company:'other',value:.65}}
  rows[0]![0]=120;rows[0]![8]=60
  const dual={...site,labels:['甲','乙'],live:{at,ref:0,rows:[...rows,...rows],tail:site.live!.tail!.map(r=>({...r,rows:[...rows,...rows]}))}}
  const both=plantFrames(dual,-1,30,[b,c])
  await w.setProps({targets:[{org:b,offset:0,site},{org:c,offset:1,site}],frames:both})
  const reports=w.findAll('[data-carbon-report]')
  expect(reports).toHaveLength(2)
  await reports[0]!.trigger('click')
  const snap=()=>w.get('[data-carbon-snapshot]').text()
  expect(snap()).toContain('精密壳体')
  const first=snap()
  await w.setProps({frames:both.slice(1)})
  expect(snap()).toEqual(first)
  await reports[1]!.trigger('click')
  expect(snap()).not.toContain('精密壳体')
  expect(snap()).toContain('另一家')
  expect(snap()).toContain('密封组件')
 }finally{w.unmount()}
})
