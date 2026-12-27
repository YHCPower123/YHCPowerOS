import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {flushPromises,mount} from '@vue/test-utils'
import AppShell from '../../components/AppShell.vue'
import EnergyOverview from './EnergyOverview.vue'
import {emptyBook,sampleKeys,saved} from './campusDirectory'
import {held} from './energyDraft'
import type {Station} from './plantReceiver'
const invoke=vi.hoisted(()=>vi.fn())
vi.mock('@tauri-apps/api/core',async original=>({...await original<object>(),invoke}))
const now=Math.floor(Date.now()/1000)
let halted:Set<string>,kept:Partial<Station>,w:ReturnType<typeof mount>
const sample=(n:0|1):Station=>{
 const labels=n?['进线总表']:['计量点 01','计量点 02','计量点 03','计量点 04'],key=sampleKeys[n]!,stopped=halted.has(key)
 return {name:n?'中山光储项目':'某大型汽车零部件生产厂',park:'制造业示范园区',plan:-n-1,streamPlan:-n-3,siteKey:key,cloudProject:!!n,collecting:!stopped,stoppedAt:stopped?now:null,
  period:1,labels,state:'running',frames:[],...stopped?kept:{live:{at:now,ref:1,rows:labels.map(()=>[n?25:100,9,0,50,2,8,7,6,11,5])}}}
}
const click=async(key:string)=>{await w.get(key).trigger('click');await flushPromises()}
const calls=(op:string)=>invoke.mock.calls.filter(([,a])=>a?.op===op).map(([,a])=>a.arg)
beforeEach(async()=>{
 localStorage.clear();saved.value=emptyBook();held.value=null;halted=new Set();kept={}
 invoke.mockReset().mockImplementation(async(_:string,{op,arg}:any={})=>{
  for(const key of op==='plant_stop'?arg.sites:[])halted.add(key)
  for(const key of op==='plant_start'?arg.sites:[])halted.delete(key)
  return op==='plant_status'?{enabled:halted.size<2,healthy:now,pulse:now,expires:now+300,status:'connected',sourceAt:now,receivedAt:now,sites:[sample(0),sample(1)]}:undefined
 })
 w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 await flushPromises()
})
afterEach(()=>{w.unmount();localStorage.clear();saved.value=emptyBook();held.value=null})
const kw=()=>w.get('[data-meter-row="-1"] [data-quantity="0"]').text()

it('stops one project after a question that names it, and leaves the others collecting',async()=>{
 await click('[data-park-site="-2"]')
 expect(kw()).toBe('25.00')
 await click('[data-collect]')
 expect(w.get('[data-collect-dialog]').text()).toContain('停止「中山光储项目」的采集')
 expect(calls('plant_stop')).toEqual([])
 await click('[data-collect-confirm]')
 expect(calls('plant_stop')).toEqual([{sites:[sampleKeys[1]]}])
 expect(w.get('[data-collect]').text()).toContain('开始采集')
 // The page stays as it was, with the last reading and its time.
 expect(w.get('[data-frozen]').text()).toContain('已停止采集，数据停在')
 expect(kw()).toBe('25.00')
 await click('[data-park-site="-1"]')
 expect(kw()).toBe('400.00')
 expect(w.get('[data-collect]').text()).toContain('停止采集')
 // The park adds up what is collected and says what is missing.
 await click('[data-park-group="samples"]')
 expect(kw()).toBe('400.00')
 expect(w.get('[data-missing]').text()).toContain('中山光储项目（已停止）')
})
it('shows the last readings of stopped projects after the program was opened again',async()=>{
 halted=new Set(sampleKeys);w.unmount()
 const row=(kw:number)=>[kw,9,0,50,2,8,7,6,11,5]
 invoke.mockImplementation(async(_:string,{op}:any={})=>op==='plant_status'?{enabled:false,healthy:0,pulse:0,expires:0,status:'idle',sites:[
  {...sample(0),last:{at:now-7200,ref:1,rows:Array.from({length:4},()=>row(100))}},{...sample(1),last:{at:now-90000,ref:1,rows:[row(25)]}}]}:undefined)
 w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 await flushPromises()
 await click('[data-park-site="-1"]')
 expect(kw()).toBe('400.00')
 expect(w.get('[data-frozen]').text()).toContain('数据停在')
 // Stopped at different times: the sum uses the last reading of each.
 await click('[data-park-group="samples"]')
 expect(kw()).toBe('425.00')
 expect(w.get('[data-frozen]').text()).toContain('已全部停止采集')
 expect(w.find('[data-missing]').exists()).toBe(false)
 // The operations view keeps its page too, and nothing in it reads as live.
 await click('[data-park-site="-1"]');await click('[data-mode-menu]');await click('[data-mode="operations"]')
 expect(w.get('[data-frozen]').text()).toContain('数据停在')
 expect(w.find('[data-operations]').text()).toContain('光伏发电')
})
it('keeps the page layout without values for a project that never had a reading',async()=>{
 await click('[data-park-site="-2"]');const parts=w.findAll('[data-quantity]').length
 w.unmount();halted=new Set(sampleKeys)
 w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 await flushPromises();await click('[data-park-site="-2"]')
 expect(w.findAll('[data-quantity]')).toHaveLength(parts)
 expect(kw()).toBe('—')
 expect(w.get('[data-frozen]').text()).toContain('还没有保存过读数')
 expect(w.text()).not.toMatch(/NaN|Infinity/)
})
it('stops a whole park except the projects that were unticked',async()=>{
 await click('[data-park-group="samples"]')
 expect(kw()).toBe('425.00')
 await click('[data-collect-all="stop"]')
 const boxes=w.findAll('[data-collect-dialog] input')
 expect(boxes).toHaveLength(2)
 await boxes[0]!.setValue(false)
 await click('[data-collect-confirm]')
 expect(calls('plant_stop')).toEqual([{sites:[sampleKeys[1]]}])
 await click('[data-collect-all="start"]')
 expect(w.findAll('[data-collect-dialog] input')).toHaveLength(1)
 await click('[data-collect-confirm]')
 expect(kw()).toBe('425.00')
})
it('lets nobody add devices to the example park',async()=>{
 await click('[data-park-group="samples"]');await click('[data-page="devices"]')
 expect(w.get('[data-enterprise]').text()).toContain('制造业示范园区')
 expect(w.find('[data-add-link]').exists()).toBe(false)
})
it('lists every project with its own switch',async()=>{
 await click('[data-all-projects]')
 expect(w.get('[data-running]').text()).toContain('2')
 await click(`[data-collect-one="${sampleKeys[0]}"]`);await click('[data-collect-confirm]')
 expect(w.get('[data-running]').text()).toContain('1')
 expect(w.get('[data-project-row="-1"]').text()).toContain('已停止')
 expect(w.get('[data-project-row="-2"]').text()).toContain('正在采集')
})
it('asks before unsaved devices are left, and keeps them when energy management is left',async()=>{
 await click('[data-create-own]')
 await w.get('[aria-label="项目名称"]').setValue('新电站')
 await w.get('[data-create-form]').trigger('submit');await flushPromises()
 expect(w.find('[data-collect]').exists()).toBe(false)
 await click('[data-add-link]')
 await w.get('[data-link-name]').setValue('逆变器一')
 await click('[data-park-site="-1"]')
 expect(w.get('.leave').text()).toContain('有修改还没有保存')
 await click('[data-stay]')
 expect(w.get('[data-project-name]').text()).toContain('新电站')
 w.unmount()
 w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 await flushPromises()
 expect(w.get('[data-project-name]').text()).toContain('新电站')
 expect(w.get('[data-project-setup]').text()).toContain('更改尚未保存')
 expect(w.html()).toContain('逆变器一')
 await click('[data-park-site="-1"]');await click('[data-drop]')
 expect(w.get('[data-project-name]').text()).toContain('某大型汽车零部件生产厂')
})
it('sends the former settings entries to energy management',async()=>{
 await click('.admin-entry')
 expect(w.findAll('[data-moved]').map(b=>b.attributes('data-moved'))).toEqual(['companies','campus','receiver','process'])
 expect(w.find('[data-category="gateway"]').exists()).toBe(false)
 await click('[data-moved="companies"]')
 expect(w.find('[data-settings-page]').exists()).toBe(false)
 expect(w.emitted('navigate')??[['iot-operations']]).toContainEqual(['iot-operations'])
})
