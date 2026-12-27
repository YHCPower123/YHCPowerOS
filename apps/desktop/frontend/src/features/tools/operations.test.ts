import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {flushPromises,mount} from '@vue/test-utils'
import {deviceTemplates,parseDeviceTemplates,refreshDeviceTemplates} from '../../application/deviceTemplates'
import AppShell from '../../components/AppShell.vue'
import EnergyOverview from './EnergyOverview.vue'
import {builtFacts} from './builtProjects'
import {changeProject,directoryKey,emptyBook,modeOf,sampleKeys,samplesOf,saved,type Enterprise} from './campusDirectory'
import {bookError,freshBook,newDevice} from './deviceAccess'
import {accountKey,owner} from './energyOwner'
import {attention,dayStart,expectedToday,ownDevices,readDay,revenueOf,sampleDevices} from './operations'
import type {Station} from './plantReceiver'
import {applyTemplate,templateChoices} from './templateDevice'

const invoke=vi.hoisted(()=>vi.fn())
vi.mock('@tauri-apps/api/core',async original=>({...await original<object>(),invoke}))
const now=Math.floor(Date.now()/1000)
//                grid pv  storage(+out) soc charger wind water cool heat gas
const row=[120,200,-60,62,14,3,40,0,0,8]
const site=(n:number,labels:number):Station=>({siteKey:sampleKeys[n]!,name:'示例',park:'示范',plan:-n-1,streamPlan:-n-11,state:'running',cloudProject:true,period:1,
 frames:[],labels:Array.from({length:labels},(_,i)=>`计量点 ${i+1}`),live:{at:now-1,ref:1,rows:Array.from({length:labels},()=>row)}})
const factory=site(0,4),solar=site(1,1),sample=(s:Station)=>samplesOf(emptyBook(),[s]).companies[0]!
beforeEach(()=>{localStorage.clear();invoke.mockReset();saved.value=emptyBook()})
afterEach(()=>{owner.value=null;saved.value=emptyBook()})

it('spreads the live readings of a sample over its devices without changing the totals',()=>{
 for(const s of [factory,solar]){
  const list=sampleDevices(sample(s),s),power=(type:string)=>list.filter(d=>d.type===type).reduce((a,d)=>a+d.power!,0)
  expect(power('PV')).toBeCloseTo(200*s.labels.length)
  expect(power('STORAGE')).toBeCloseTo(-60*s.labels.length)
  expect(attention(list)[0]!.state).toBe('fault')
  const {live:_live,...silent}=s
  const without=sampleDevices(sample(s),silent)
  expect(without.every(d=>d.state==='waiting'&&d.power===null)).toBe(true)
  expect(attention(without)).toEqual([])
 }
})
it('never shows an own device without fresh readings as running',()=>{
 const d=newDevice(2),point=d.points[0]!
 const state=(value:number,at:number)=>ownDevices([d],()=>({value,at}),1000)[0]!.state
 expect(ownDevices([d],()=>undefined,1000)[0]!.state).toBe('waiting')
 expect([state(30,995),state(0,995),state(30,900)]).toEqual(['run','idle','waiting'])
 point.enabled=false
 expect(state(30,995)).toBe('unset')
})
it('adds today up from the kept history and leaves gaps out of the curve',async()=>{
 const start=dayStart(now),end=start+1800
 const bin=(slot:number,area:number)=>({slot,step:900,width:900,at:slot+900,value:1,lo:1,hi:1,n:1,covered:900,area,gaps:0,code:''})
 const query=vi.fn(async(arg:any)=>({raw:false,bins:arg.device.endsWith('02')&&arg.point.endsWith('.pv')?[bin(start,3600*50)]:
  [bin(start,arg.point.endsWith('.battery')?-3600*10:3600*100),bin(start+900,3600*20)]}))
 const day=(await readDay(site(0,2),end,query))!
 expect(day.meters[0]).toEqual({grid:120,pv:120,charge:10,discharge:20,ev:120})
 expect(day.total.pv).toBe(170)
 expect(day.curve.map(t=>t.pv)).toEqual([(100+50)*4,null])
 expect(await readDay({...factory,streamPlan:3},end,query)).toBeNull()
})
it('estimates only what prices and capacities allow',()=>{
 const amounts={grid:0,pv:100,charge:50,discharge:40,ev:10}
 expect(revenueOf(amounts,{})).toEqual({pv:null,storage:null,charging:null,total:null})
 const all=revenueOf(amounts,{buy:.7,peak:1,valley:.3,service:.4})
 expect([all.pv,all.storage,all.charging,all.total].map(v=>+v!.toFixed(6))).toEqual([70,25,4,99])
 const noon=dayStart(now)+12*3600
 expect(expectedToday({pvYearKwh:365000},noon)).toBeCloseTo(500)
 expect(expectedToday({pvYearKwh:365000},dayStart(now)+5*3600)).toBeNull()
 expect(expectedToday({},noon)).toBeNull()
})
it('takes sizes and prices from a calculation project, and wind keeps the generation out',()=>{
 const input=(models:string[])=>({models,modelInputs:{PV:{capacityKw:'500'},STORAGE:{chargePowerKw:100,capacityKwh:200},CHARGING:{count:4,ratedPowerKw:60}},
  bill:{months:[{bandPrices:['1.2','1.0','0.7','0.3',null],bandKwh:['100','100','200','200',null]}]}}) as never
 expect(builtFacts(input(['PV','STORAGE','CHARGING']),'510000')).toEqual({
  plant:{pvKw:500,pvYearKwh:510000,storageKw:100,storageKwh:200,guns:4,chargeKw:240},prices:{buy:.7,peak:1.1,valley:.3}})
 expect(builtFacts(input(['PV','WIND']),510000).plant).toEqual({pvKw:500})
})
it('every shipped template gives a device that can be saved',()=>{
 for(const id of templateChoices().flatMap(t=>t.templates.map(x=>x.id))){
  const device={...newDevice(0),host:'192.168.1.40'}
  expect(applyTemplate(device,id)).toBeTruthy()
  expect(bookError({...freshBook(),devices:[device]}),id).toBe('')
  expect(device.points.every(p=>p.enabled)||device.points.every(p=>!p.enabled)).toBe(true)
 }
})
it('keeps the present templates when an answer does not fit',async()=>{
 const before=deviceTemplates.value,type={id:'PV',name:'光伏',readings:[{code:'power',name:'功率',unit:'kW',mode:'rate'}]}
 expect(await refreshDeviceTemplates(async()=>({revision:9,types:[type],templates:[{id:'x'}]}))).toBe(false)
 expect(deviceTemplates.value).toBe(before)
 const next={revision:9,types:[type],templates:[{id:'x',type:'PV',brand:'甲',model:'一',protocol:'Modbus TCP',note:'',hidden:false,points:[]}]}
 expect(await refreshDeviceTemplates(async()=>next)).toBe(true)
 expect(deviceTemplates.value).toEqual(parseDeviceTemplates(next))
 deviceTemplates.value=before
})
it('old projects open in the carbon mode, and a switch keeps the project and its devices',()=>{
 owner.value='7'
 const own:Enterprise={id:'a',name:'甲厂',source:'',accounting:{basis:'electricity',link:'x',factor:.5} as never}
 saved.value={...emptyBook(),companies:[own]}
 expect(modeOf(own)).toBe('carbon')
 expect(changeProject(own,{mode:'operations'})).toBe(true)
 expect(saved.value.companies).toEqual([{...own,mode:'operations'}])
 expect(JSON.parse(localStorage.getItem(accountKey(directoryKey))!).companies[0].mode).toBe('operations')
 expect(changeProject(own,{plant:{pvKw:-1}})).toBe(false)
 expect(changeProject(saved.value.companies[0]!,{mode:'carbon'})).toBe(true)
 expect(saved.value.companies[0]).toEqual({...own,mode:'carbon'})
})
it('shows the same sample devices in both modes, back and forth',async()=>{
 invoke.mockImplementation(async(_:string,args:any={})=>args.op==='point_history'?{raw:false,bins:[]}:
  {enabled:true,healthy:now,status:'connected',pulse:now,expires:now+3600,sites:[factory,solar]})
 const w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 try{
  await flushPromises()
  const total=()=>w.get('[data-meter-row="-1"] [data-quantity="0"]').text(),before=total()
  await w.get('[data-mode-menu]').trigger('click')
  await w.get('[data-mode="operations"]').trigger('click');await flushPromises()
  expect(w.find('[data-meter-row]').exists()).toBe(false)
  expect(w.get('[data-issues]').text()).toContain('2')
  expect(w.find('[data-ops-view="WATER"]').exists()).toBe(false)
  await w.get('[data-ops-view="STORAGE"]').trigger('click')
  expect(w.findAll('[data-device]')).toHaveLength(4)
  expect(w.text()).toContain('电池温度偏高')
  // The other project keeps its own mode.
  await w.get('[data-park-site="-2"]').trigger('click');await flushPromises()
  expect(w.find('[data-operations]').exists()).toBe(false)
  await w.get('[data-park-site="-1"]').trigger('click');await flushPromises()
  expect(w.find('[data-operations]').exists()).toBe(true)
  await w.get('[data-mode-menu]').trigger('click')
  await w.get('[data-mode="carbon"]').trigger('click');await flushPromises()
  expect(total()).toBe(before)
 }finally{w.unmount()}
})

it('starts and stops collecting only after the question is confirmed',async()=>{
 let enabled=false
 invoke.mockImplementation(async(_:string,args:any={})=>{
  if(args.op==='plant_start')enabled=true
  if(args.op==='plant_stop')enabled=false
  return args.op==='point_history'?{raw:false,bins:[]}:{enabled,healthy:now,status:enabled?'connected':'off',pulse:now,expires:now+3600,sites:[factory,solar]}
 })
 const w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 const sent=()=>invoke.mock.calls.map(([,a])=>a?.op).filter(op=>op==='plant_start'||op==='plant_stop')
 try{
  await flushPromises()
  expect(w.get('[data-collect]').text()).toContain('开始采集')
  await w.get('[data-collect]').trigger('click');await flushPromises()
  await w.get('[data-collect-dialog] button').trigger('click')
  expect([w.find('[data-collect-dialog]').exists(),sent()]).toEqual([false,[]])
  for(const mode of ['carbon','operations']){
   await w.get('[data-mode-menu]').trigger('click')
   await w.get(`[data-mode="${mode}"]`).trigger('click')
   await w.get('[data-collect]').trigger('click');await flushPromises()
   await w.get('[data-collect-confirm]').trigger('click');await flushPromises()
   expect(w.get('[data-collect]').text()).toContain(enabled?'停止采集':'开始采集')
  }
  expect(sent()).toEqual(['plant_start','plant_stop'])
 }finally{w.unmount()}
})
