import {readingText,countText} from './energyDisplay'
import AppShell from '../../components/AppShell.vue'
import {expect,it,vi,afterEach} from 'vitest'
import {mount,flushPromises,DOMWrapper} from '@vue/test-utils'
import EnergyOverview from './EnergyOverview.vue'
import {createLab,energyKey} from './energyLab'
import PlantMeterBoard from './PlantMeterBoard.vue'
import {historySnapshot} from './pointHistory'
import {saved,emptyBook} from './campusDirectory'
const invoke=vi.hoisted(()=>vi.fn())
vi.mock('@tauri-apps/api/core',async(importOriginal)=>({...await importOriginal<object>(),invoke}))
const now=Math.floor(Date.now()/1000)
const site={plan:-1,streamPlan:-2,name:'甲厂',park:'示范园区',state:'running',labels:['01','02','03','04'],widths:[60,60,60,60],
 frames:[{seq:20,kw:[600,700,800,900],quality:'SSSS',at:now,received:now,broadcastAt:'2026-12-21T00:30',interval:'2025-12-21T00:30'}],
 live:{at:now,ref:20,rows:Array.from({length:4},(_,i)=>[622+i*100,123+i,-40,55,16,6,312,32,657,250+i])}}
const doc={enabled:true,healthy:now,status:'connected',pulse:now,expires:now+3600,sites:[site]}
afterEach(()=>vi.clearAllMocks())
it('opens the current total in the existing park and follows the point into every subsystem',async()=>{
 const rows=site.live.rows.map(r=>r.slice())
 const before=saved.value
 rows[0]![1]=0
 rows[0]![8]=600 // keep process demand within gross supply on the zero-PV meter
 const live={...site.live,rows,tail:[{at:now-1,rows}]}
 invoke.mockResolvedValue({...doc,sites:[{...site,live}]})
 const lab=createLab()
 const w=mount(EnergyOverview,{global:{provide:{[energyKey as symbol]:lab}}})
 try{
  await flushPromises()
  expect(w.find('[data-factory-replay]').exists()).toBe(false)
  expect(w.find('[data-plant]').exists()).toBe(false)
  expect(w.get('[data-park-overview]').text()).toContain('3,088'.replace(',',''))
  expect(w.get('[data-pick="-1"]').attributes('aria-pressed')).toBe('true')
  expect(w.findAll('[data-meter-row]')).toHaveLength(5)
  const table=(i:number,k:number)=>w.get('[data-meter-row="'+i+'"] [data-quantity="'+k+'"]').text()
  expect(table(-1,0)).toBe('3,088.00')
  expect(table(-1,1)).toBe('375.00')
  expect(table(-1,3)).toBe('55.00')
  // No company factor: never show the upstream illustrative CO2 column.
  expect(table(-1,9)).toBe('—')
  expect(w.text()).toContain('购电因子不可用')
  saved.value={...emptyBook(),companies:[{id:'factory',source:'plan:-1',name:site.name,
   accounting:{basis:'electricity',link:'meter:all',factor:.41}}]}
  await flushPromises()
  const process=rows.map(r=>r[0]!*.41*r[8]!/(r[0]!+r[1]!))
  expect(table(-1,9)).toBe(readingText(process.reduce((a,b)=>a+b,0)))
  expect(table(0,1)).toBe('0.00')
  await w.get('[data-amount]').trigger('click')
  expect(table(-1,10)).toBe('0.09');expect(table(-1,11)).toBe('0.00')
  await w.get('[data-instant]').trigger('click')
  for(const id of [0,1,2,3,4,6,10,12,13]){
   await w.get(id===13?'[data-page="report"]':'[data-park-link="'+id+'"]').trigger('click');await flushPromises()
   const view=w.get(id<9?'[data-system-board="'+id+'"]':'[data-industry="'+id+'"]')
   expect(view.findAll('[data-series]').length).toBeGreaterThanOrEqual(1)
   expect(w.text()).not.toMatch(/NaN|Infinity|辅助估算|仿真|模拟器|负荷包|工厂计量|原始样本|本机按采样/)
   if(id===1)expect(view.get('[data-primary]').text().replaceAll(',','')).toBe('3088.00')
   await w.get('[data-pick="3"]').trigger('click')
   expect(w.get('[data-factory-scope]').text()).toContain('04')
   if(id===1)expect(view.get('[data-primary]').text()).toBe('922.00')
   if(id===2)expect(view.text()).toContain('126')
   if(id===12)expect(table(3,9)).toBe(readingText(process[3]))
   await w.get('[data-pick="-1"]').trigger('click')
  }
  await w.get('[data-page="view"]').trigger('click');await flushPromises()
  await w.get('[data-pick="0"]').trigger('click')
  expect(w.get('[data-park-overview]').text()).toContain('622')
  expect(w.get('[data-flow="2"]').text()).toContain('0')
 }finally{w.unmount();saved.value=before}
})
it('edits only the requested saving interval',async()=>{
 invoke.mockResolvedValue(doc)
 const w=mount(PlantMeterBoard,{props:{setupMode:true,pointList:true}})
 try{
 await flushPromises()
 const widths=w.findAll('[data-width]')
 expect(widths).toHaveLength(4)
 expect(widths[1]!.findAll('option')).toHaveLength(9)
 await widths[1]!.setValue('5')
 await flushPromises()
 expect(invoke).toHaveBeenCalledWith('energy_collector_control',{op:'plant_policy',arg:{plan:-1,widths:[60,5,60,60]}})
 }finally{w.unmount()}
})
it('accepts an exact right boundary and integrates only received seconds',()=>{
 const p={id:'p',name:'功率',unit:'kW',mode:'rate' as const,sampleSeconds:1,archiveSeconds:60,code:'grid',scale:1,offset:0}
 const s=historySnapshot({plan:-2,device:'d',name:'01',protocol:'工厂用能',point:p,start:120,end:240},{raw:[],bins:[
 {slot:120,at:180,width:60,step:1,value:600,area:36000,covered:60,gaps:0,n:60,code:'estimated',lo:500,hi:750},
 {slot:180,at:240,width:60,step:1,value:600,area:18000,covered:30,gaps:1,n:30,code:'estimated',lo:500,hi:750}]})
 expect(s.covered).toBe(90);expect(s.total).toBe(15)
})

it('matches the incoming cadence even when archiving every minute',async()=>{
 // Slow mounts in earlier tests must not age this synthetic source.
 vi.useFakeTimers({toFake:['Date']})
 vi.setSystemTime(now*1000)
 try{
 for(const period of [1,2,3,5,15,30,60,120,180,300,900,1800]){
  invoke.mockResolvedValue({...doc,sites:[{...site,period,live:{...site.live,at:now-period}}]})
  const view=mount(PlantMeterBoard,{props:{setupMode:true,pointList:true}})
  try{
   await flushPromises()
   expect(view.text()).toContain('接收中')
   expect(view.get('[data-receive-period]').text()).toBe(period<60?period+' 秒':period/60+' 分钟')
   expect((view.get('[data-width]').element as HTMLSelectElement).value).toBe('60')
  }finally{view.unmount()}
 }
 }finally{vi.useRealTimers()}
})

it('keeps the board fixed as delayed, disconnected, and recovered states replace only the masthead status',async()=>{
 vi.useFakeTimers({toFake:['Date','setInterval','clearInterval']})
 vi.setSystemTime(now*1000)
 const tick=(at:number,st='connected',missing=false)=>({...doc,revision:5,status:st,sourceAt:at+1,sites:[{...site,period:1,live:missing?null:{...site.live,at}}]})
 invoke.mockResolvedValue(tick(now-5))
 const w=mount(EnergyOverview,{global:{provide:{[energyKey as symbol]:createLab()}}})
 try{
  await flushPromises()
  const table=w.get('[data-meter-row="-1"]').element
  const check=(label:string)=>{
   expect(w.find('.notice').exists()).toBe(false)
   expect(w.get('.signal span').text()).toBe(label)
   expect(w.get('[data-meter-row="-1"]').element).toBe(table)
   expect(w.get('[data-meter-row="-1"] [data-quantity="0"]').text()).toBe('3,088.00')
  }
  async function step(at:number,st='connected',missing=false){
   invoke.mockResolvedValue(tick(at,st,missing))
   await vi.advanceTimersByTimeAsync(1000);await flushPromises()
  }
  for(let i=1;i<=7;i++){await step(now-5+i-(i%2));check('采集中')}
  for(let i=0;i<6;i++)await step(now+1)
  check('等待更新')
  await step(now+9,'offline',true);check('重连中')
  await step(now+10);check('采集中')
  await step(now+11,'storage');check('保存异常')
  await step(now+12,'invalid');check('读数异常')
  await step(now+13);check('采集中')
 }finally{w.unmount();vi.useRealTimers()}
})

it('switches by enterprise identity, not label, across authorized parks and resets meter scope',async()=>{
 const clone=(plan:number,park:string,name:string,kw:number,state='running')=>({...site,plan,streamPlan:plan-100,park,name,state,
  live:{...site.live,rows:site.live.rows.map(row=>[kw,...row.slice(1)])}})
 const b=clone(-3,site.park,'乙厂',510),c=clone(-4,'工业园区','甲厂',705)
 invoke.mockResolvedValue({...doc,sites:[site,b,c,clone(-5,'已移除','旧厂',900,'removed')]})
 const w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 try{
  await flushPromises()
  const side=()=>w.get('[data-park-directory]')
  // Nobody has put them into a park yet.
  expect(side().findAll('[data-park-group]')).toHaveLength(0)
  expect(side().findAll('[data-park-site]')).toHaveLength(3)
  expect(side().text()).not.toContain('旧厂')
  const kw=()=>w.get('[data-meter-row="-1"] [data-quantity="0"]').text()
  expect(kw()).toBe('3,088.00')
  await w.get('[data-pick="3"]').trigger('click')
  await w.get('[data-park-link="3"]').trigger('click')
  await side().get('[data-park-site="-3"]').trigger('click')
  expect(kw()).toBe('2,040.00')
  expect(w.get('[data-pick="-1"]').attributes('aria-pressed')).toBe('true')
  expect(w.get('[data-back-park]').attributes('aria-pressed')).toBe('true')
  await side().get('[data-park-site="-4"]').trigger('click')
  expect(kw()).toBe('2,820.00')
  expect(side().get('[data-park-site="-4"]').attributes('aria-current')).toBe('true')
  await w.get('.approved-sidebar-toggle').trigger('click')
  expect(w.find('[data-park-directory]').exists()).toBe(false)
  expect(kw()).toBe('2,820.00')
  await w.get('.approved-sidebar-toggle').trigger('click')
  expect(side().get('[data-park-site="-4"]').attributes('aria-current')).toBe('true')
  expect(w.findAll('[data-rollup] col')).toHaveLength(11)
  expect(w.find('[data-iot-project]').exists()).toBe(false)
 }finally{w.unmount()}
})

it('keeps archived and live versions for the selected enterprise, never a neighbouring plan',async()=>{
 const entry=(id:number,name:string)=>({id,created:now-3600,devices:[{id:'d'+id,name,protocol:'工厂用能',points:[
  {id:'p'+id,name:'电网购电',code:'grid',unit:'kW',mode:'rate',sampleSeconds:1,archiveSeconds:60,scale:1,offset:0}
 ]}]})
 // The unit-test DOM does not implement the native modal API.
 const proto=Object.getPrototypeOf(document.createElement('dialog'))
 const modal=Object.getOwnPropertyDescriptor(proto,'showModal')
 if(!modal)Object.defineProperty(proto,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute('open','')}})
 const other=entry(-8,'乙厂'),old=entry(-1,'甲厂'),current=entry(-2,'甲厂')
 let plans=[other,old,current]
 const calls:number[]=[]
 invoke.mockImplementation((_name,{op,arg})=>{
  if(op==='plant_status')return Promise.resolve(doc)
  if(arg?.catalog)return Promise.resolve(plans)
  if(arg?.plan!=null)calls.push(arg.plan)
  return Promise.resolve({raw:[],bins:[]})
 })
 const w=mount(EnergyOverview,{global:{provide:{[energyKey as symbol]:createLab()}}})
 try{
  await flushPromises()
  await w.get('[data-page="history"]').trigger('click');await flushPromises()
  calls.length=0
  await w.get('[data-history]').trigger('click')
  await flushPromises()
  const body=new DOMWrapper(document.body)
  const versions=body.get('[aria-label="历史设置"]')
  expect(versions.findAll('option').map(x=>x.attributes('value'))).toEqual(['-1','-2'])
  expect(calls).toEqual([-2])
  await versions.setValue('-1')
  await flushPromises()
  expect(calls).toEqual([-2,-1])
  await body.get('dialog[data-point-history]').trigger('close')
  plans=[other,old]
  await w.get('[data-history]').trigger('click')
  await flushPromises()
  expect(body.text()).toContain('该项目还没有可查询的点位历史')
  expect(calls).toEqual([-2,-1])
 }finally{
  w.unmount()
  if(!modal)Reflect.deleteProperty(proto,'showModal')
 }
})

it('formats measured quantities with two decimals without replacing missing values or rounding counts as rates',()=>{
 expect([0,-0.000005,1.005,15.8734,9821.999,null,undefined,NaN].map(n=>readingText(n)))
  .toEqual(['0.00','0.00','1.01','15.87','9,822.00','—','—','—'])
 expect(countText(900)).toBe('900')
})
