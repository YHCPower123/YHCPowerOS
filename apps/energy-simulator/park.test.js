import {mount,flushPromises} from '@vue/test-utils'
import {it,expect,vi,afterEach} from 'vitest'
import Fleet from './Fleet.vue'
import * as io from './io.js'
afterEach(()=>vi.restoreAllMocks())
const ms=[{label:'甲表',role:'unverified',filled:0,raw:35040},{label:'乙表',role:'mixedPV',filled:0,raw:35040}]
const site=(id,park)=>({id,park,meters:ms,clock:'calendar',source:'工厂多点同步',config:{name:id,seconds:900},seq:1,state:'running',run:1,n:35040})
it('shows scoped factory clocks and never sums additive PV or unknowns',async()=>{
 vi.spyOn(io,'api').mockImplementation(async path=>{
 if(path==='/points')return {version:1,modules:[]}
 if(!path||path==='?sites=true')return {items:[site('一厂','甲园'),site('二厂','甲园'),site('三厂','乙园')]}
 return {now:200,heartbeat:200,frames:[{at:198,seq:1,run:1,cycle:1,interval:'2025-12-20T12:00',broadcastAt:'2026-12-20T12:00',kw:[100,40],quality:'SM',solarReference:[null,18],solarBasis:[null,'filled'],solarIntegral:[null,4.5],integral:[25,null],load:null}]}
 })
 const w=mount(Fleet);await flushPromises()
 try{
  for(const s of ['甲园','乙园','二厂','三厂','甲表','乙表','2025-12-20 12:00','2026-12-20 12:00','叠加','暂不合计','18.00','补月'])expect(w.text()).toContain(s)
  expect(w.text()).not.toContain('140.00')
  await w.findAll('button').find(x=>x.text().includes('二厂')).trigger('click');await flushPromises()
  expect(w.get('h1').text()).toContain('二厂')
 }finally{w.unmount()}
})


it('four meters in one submission, only masked values and quality, no real name or workbook',async()=>{
 const {default:Builder}=await import('./Builder.vue')
 const send=vi.spyOn(io,'api').mockResolvedValue({ids:['plant-a']})
 const w=mount(Builder,{props:{upload:true}})
 const input=w.get('input[accept=".json"]')
 const meters=Array.from({length:4},(_,i)=>({label:'M'+i,role:'unverified',quality:'SI',kw:[518,0],extra:'secret'}))
 Object.defineProperty(input.element,'files',{value:[{size:700,name:'private.json',text:async()=>JSON.stringify({format:'yhc.park-meters.v1',meters,start:'2025-12-01T00:00',name:'private'})}]})
 await input.trigger('change');await flushPromises()
 expect(w.text()).toContain('4 个计量点')
 await w.get('input[aria-label="所属园区"]').setValue('园区甲')
 await w.get('input[aria-label="工厂名称"]').setValue('一厂')
 await w.get('form').trigger('submit');await flushPromises()
 expect(send).toHaveBeenCalledTimes(1)
 const obj=send.mock.calls[0][1]
 expect(obj.site.profile.meters).toHaveLength(4)
 expect(obj.site.clock).toBe('calendar')
 expect(JSON.stringify(obj)).not.toMatch(/private|secret/)
 w.unmount()
})

import Plant from './Plant.vue'
it('updates the factory transport period separately from its 24h permission',async()=>{
 let period=1
 const mock=vi.spyOn(io,'api').mockImplementation(async(_,data)=>({expires:2000,period:period=data?.period||period}))
 const w=mount(Plant,{props:{site:site('一厂','甲园'),now:500,history:[]}})
 try{
 const box=w.get('details');box.element.open=true;await box.trigger('toggle');await flushPromises()
 const sel=w.get('[aria-label="传输间隔"]')
 expect(sel.findAll('option').map(x=>Number(x.element.value))).toEqual([1,2,3,5,15,30,60,120,180,300,900,1800])
 await sel.setValue('180');await w.get('[data-send-period]').trigger('click');await flushPromises()
 expect(mock).toHaveBeenCalledWith('/一厂/receiver',{period:180})
 expect(w.text()).toContain('每 3 分钟')
 }finally{w.unmount()}
})
