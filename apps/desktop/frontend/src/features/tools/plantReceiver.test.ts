import {walk} from './deskWalk.testkit'
import {mount,flushPromises} from "@vue/test-utils"
import {it,expect,vi,afterEach} from 'vitest'
import {measures,status,observeReceipt,type Receiver} from "./plantReceiver"
import EnergyOverview from "./EnergyOverview.vue"
import PlantMeterBoard from './PlantMeterBoard.vue'
import {createLab,energyKey} from "./energyLab"
const invoke=vi.hoisted(()=>vi.fn())
vi.mock('@tauri-apps/api/core',async(importOriginal)=>({...await importOriginal<object>(),invoke}))
const at=Math.floor(Date.now()/900000)*900
function response():Receiver{
 return {enabled:true,status:'connected',healthy:Date.now()/1000,pulse:Date.now()/1000,expires:at+86400,receiver:"a".repeat(64),sites:[
 {plan:-1,name:'某大型汽车零部件生产厂',park:'示范园区',labels:['01','02','03','04'],state:'running',frames:
 [0,1,3].map(k=>({at:at-2700+k*900,seq:k+1,kw:[800+k*8,808,856,736],quality:'SSIS',received:at,broadcastAt:'2026-12-20T22:45',interval:'2025-12-20T22:45'}))}
 ]}
}
afterEach(()=>{vi.clearAllMocks();localStorage.clear()})
it('does not bridge a missed quarter, a missed record, a stopped source or a stale snapshot',()=>{
 const r=response(),s=r.sites[0]!
 expect(measures(s)[0]).toMatchObject({count:1,kwh:201,kw:824})
 expect(measures(s)[2]?.estimated).toBe(3)
 s.frames[1]!.seq=20
 expect(measures(s)[0]?.count).toBe(0)
 expect(status(r,r.healthy,s)).toBe('接收中')
 expect(status(r,r.healthy+120,s)).not.toBe('接收中')
 s.state='removed'
 expect(status(r,r.healthy,s)).not.toBe('接收中')
})
it('shows a resting reader as waiting for the page, not as a broken connection',()=>{
 const r={...response(),status:'idle',pulse:0}
 expect(status(r,r.healthy+3600,r.sites[0])).toBe('打开园区后更新')
 expect(status({...r,enabled:false,status:'off'},r.healthy,r.sites[0])).toBe('已停止接收')
})
it('never imports files or addresses, sends only typed local operations',async()=>{
 invoke.mockResolvedValue(response())
 const w=mount(PlantMeterBoard,{props:{setupMode:true}})
 try{
 await flushPromises()
 expect(w.find('input').exists()).toBe(false)
 expect(w.text()).not.toMatch(/入库|原始样本|补值|一次侧|进程未响应/)
 expect(w.text()).not.toMatch(/负荷包|仿真机|测试服|仿真读数/)
 // Collecting is switched inside each project, never for the whole computer.
 expect(w.find('button').exists()).toBe(false)
 expect(invoke.mock.calls.every(([,args])=>args.op==='plant_status')).toBe(true)
 }finally{w.unmount()}
})
it('does not project old quarter-only references as current plant data',async()=>{
 invoke.mockImplementation((_:string,b:any)=>Promise.resolve(b?.op==='plant_status'?response():null))
 const lab=createLab()
 const w=mount(EnergyOverview,{global:{provide:{[energyKey as symbol]:lab}}})
 try{
  await flushPromises()
  await walk(()=>w).all('overview')
  expect(w.get('[data-overview]').text()).not.toMatch(/8\d\d/)
  expect(w.find('[data-plant]').exists()).toBe(false)
  expect(w.find('[data-rollup]').exists()).toBe(false)
  expect(w.text()).not.toMatch(/仿真|测试服|负荷包|工厂计量|原始样本|脱敏工厂|最近入库|补值/)
  expect(lab.frames.value.length).toBe(0)
 }finally{w.unmount()}
})

it('separates receiver age and source age for all reporting periods, even on clock skew',()=>{
 const r=response(),site=r.sites[0]!,now=at+1
 const raw={...r,enabled:true,pulse:now,healthy:now,revision:44,receivedAt:now}
 for(const skew of [-70,-5,0,4,70]){
  for(const period of [1,2,3,5,15,30,60,120,180,300,900,1800]){
   const sourceAt=now-skew
   const s={...site,streamPlan:-2,period,live:{at:sourceAt-period,ref:4,rows:[]}}
   const packet={...raw,sourceAt}
   expect(status(packet,now+4,s)).toBe('接收中')
   const duplicate=observeReceipt(packet,{...packet,receivedAt:now+6},now+6)
   expect(status(duplicate,now+6,s)).toBe('等待更新')
   expect(status({...packet,enabled:false,status:'off'},now,s)).toBe('已停止接收')
   expect(status({...packet,expires:now},now,s)).not.toBe('接收中')
   expect(status(packet,now,{...s,state:'paused'})).toBe('数据源已暂停')
   expect(status(packet,now,{...s,frames:[]})).toBe('等待更新')
   expect(status({...packet,sourceAt:sourceAt-period-1},now,s)).toBe('等待更新')
   expect(status({...packet,sourceAt:sourceAt+6},now,s)).toBe('等待更新')
   expect(observeReceipt(packet,{...packet,revision:45,receivedAt:now+6},now+6).receivedAt).toBe(now+6)
  }
 }
})
