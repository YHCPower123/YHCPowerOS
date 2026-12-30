import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {flushPromises,mount} from '@vue/test-utils'
import {deviceTemplates,parseDeviceTemplates,refreshDeviceTemplates} from '../../application/deviceTemplates'
import AppShell from '../../components/AppShell.vue'
import EnergyOverview from './EnergyOverview.vue'
import {builtFacts} from './builtProjects'
import {changeProject,directoryKey,emptyBook,modeOf,sampleKeys,samplesOf,saved,type Enterprise} from './campusDirectory'
import {bookError,freshBook,newDevice} from './deviceAccess'
import {accountKey,owner} from './energyOwner'
import {attention,dayStart,glance,guidance,hasLoad,learnSamples,loadAgainstPeers,loadOf,meterRows,peakLoad,plantOf,splitPower,sumRows,usedOf,expectedToday,ownDevices,readDay,revenueOf,sampleDevices} from './operations'
import type {Station} from './plantReceiver'
import {addParts,partCount} from './deviceParts'
import {applyTemplate,templateChoices} from './templateDevice'

const invoke=vi.hoisted(()=>vi.fn())
vi.mock('@tauri-apps/api/core',async original=>({...await original<object>(),invoke}))
const now=Math.floor(Date.now()/1000)
//                grid pv  storage(+out) soc charger wind water cool heat gas
const row=[120,200,-60,62,14,3,40,0,0,8]
const site=(n:number,labels:number):Station=>({siteKey:sampleKeys[n]!,name:'示例',park:'示范',plan:-n-1,streamPlan:-n-11,state:'running',cloudProject:true,period:1,
 frames:[],labels:Array.from({length:labels},(_,i)=>`计量点 ${i+1}`),live:{at:now-1,ref:1,rows:Array.from({length:labels},()=>row)}})
// Made-up equipment: the real one comes with the curves and is not in the repository.
const none={pv:[],storage:[],piles:[],guns:0,gunKw:0,inverters:[],prices:{},plant:{}}
const specs=[{...none,pv:[300,200,100],inverters:[1,1,1],storage:Array.from({length:3},()=>({kw:100,kwh:200,clusters:1})),piles:[0,0,10],guns:1,gunKw:50,plant:{guns:10}},
 ...[7,0,0,0,0].map(silent=>({...none,pv:[1000],kwp:[1,2,1,2,1,1,2,1],inverters:Array.from({length:8},(_,i)=>i+1===silent?null:i%2?.98:1.02),plant:{pvKw:1000}})),
 ...[6,4,8,9,9].map(cabinets=>({...none,storage:[{kw:100,kwh:200,cabinets,clusters:1}]})),
 {...none,piles:[10],guns:2,gunKw:50,plant:{guns:20}}]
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
it('goes down to strings and battery clusters without changing what the device shows',()=>{
 for(const s of [factory,solar])for(const d of sampleDevices(sample(s),s)){
  if(d.type==='PV')expect(d.parts!.reduce((a,p)=>a+p.values.current!*p.values.voltage!/1000,0)).toBeCloseTo(d.power!)
  if(d.type==='STORAGE'){
   expect(d.parts!.reduce((a,p)=>a+p.values.power!,0)).toBeCloseTo(d.power!)
   expect(d.parts!.reduce((a,p)=>a+p.values.soc!,0)/d.parts!.length).toBeCloseTo(d.soc!)
   expect(Math.max(...d.parts!.map(p=>p.values.temp_max!))).toBeCloseTo(d.values.find(v=>v.name==='电池最高温度')!.value!)
  }
  // A unit is marked exactly when the device asks for attention.
  if(d.parts)expect(d.parts.some(p=>p.note)).toBe(d.state==='warn')
 }
 const {live:_live,...silent}=solar
 expect(sampleDevices(sample(solar),silent).flatMap(d=>d.parts??[]).every(p=>!p.note&&(p.values.power??p.values.current??null)===null)).toBe(true)
})
it('shows no equipment for an example station whose data did not come along',()=>{
 const s=site(3,1)
 expect([sampleDevices(sample(s),s),plantOf(sample(s))]).toEqual([[],{}])
 learnSamples([s,...specs.map((spec,i)=>({...site(i+2,1),spec}))])
 expect(sampleDevices(sample(s),s)).toHaveLength(9)
})
it('shows a power station without a factory: its own equipment only, no load, and an inverter without data as offline',()=>{
 for(let n=3;n<sampleKeys.length;n++){
  const kind=n<8?'PV':n<13?'STORAGE':'CHARGER',at={PV:1,STORAGE:2,CHARGER:4}[kind]!
  const base=site(n,1),s={...base,live:{...base.live!,rows:[row.map((v,k)=>k===at||k===3?v:0)]}},org=sample(s),list=sampleDevices(org,s)
  expect([...new Set(list.map(d=>d.type))]).toEqual([kind,'METER'])
  expect([hasLoad(org),modeOf(org),samplesOf(emptyBook(),[s]).parks]).toEqual([false,'operations',[]])
  const own=list.filter(d=>d.type===kind)
  expect(own.reduce((a,d)=>a+(d.power??0),0)).toBeCloseTo(row[at]!)
  expect(own.reduce((a,d)=>a+d.share!,0)).toBeCloseTo(1)
  expect(new Set(own.map(d=>d.id)).size).toBe(own.length)
  expect(own.reduce((a,d)=>a+(d.guns?.length??0),0)).toBe(plantOf(org).guns??0)
  expect(attention(list).map(i=>i.text)).toEqual(n===3?['离线，没有收到数据']:[])
  const {live:_live,...silent}=s
  expect(sampleDevices(org,silent).every(d=>d.state==='waiting')).toBe(true)
 }
})
it('puts the chargers of the combined factory behind their own meter only',()=>{
 const s=site(2,3),list=sampleDevices(sample(s),s)
 expect(list.filter(d=>d.type==='CHARGER').every(d=>d.meter===2)).toBe(true)
 expect(['PV','STORAGE','CHARGER'].map(t=>new Set(list.filter(d=>d.type===t).map(d=>d.name)).size)).toEqual([9,3,10])
 expect([hasLoad(sample(s)),attention(list),samplesOf(emptyBook(),[s]).parks[0]?.members.length]).toEqual([true,[],1])
})
it('groups the readings of an own device by battery cluster and names the hot one',()=>{
 const d=newDevice(3);Object.assign(d,{name:'一号柜',host:'192.168.1.40'})
 expect([addParts(d,3),addParts(d,3),partCount(d),addParts(newDevice(0),2)]).toEqual([27,0,3,0])
 expect(bookError({...freshBook(),devices:[d]})).toBe('')
 // Listed readings are off until an address is given.
 expect(ownDevices([d],()=>({value:1,at:999}),1000)[0]!.parts).toBeUndefined()
 for(const p of d.points)if(p.code?.endsWith('_temp_max'))p.enabled=true
 const heat=(hot:number)=>ownDevices([d],(_,id)=>({value:d.points.find(p=>p.id===id)!.code==='cluster_2_temp_max'?hot:30,at:999}),1000)[0]!
 expect([heat(31).state,heat(31).values]).toEqual(['run',[]])
 expect(heat(42)).toMatchObject({state:'warn',note:'2 号电池簇温度偏高'})
 expect(attention([heat(42)])).toHaveLength(1)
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
 expect(day.curves.map(c=>c.map(t=>t.pv))).toEqual([[400,80],[200,null]])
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
  expect(w.text()).toContain('2 号电池簇温度偏高')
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

it('says at a glance what a project has, and nothing about what it lacks',()=>{
 const org=sample(factory),list=sampleDevices(org,factory),view=glance(list,plantOf(org))
 expect(view.pv).toEqual({power:800,capacity:1355})
 expect(view.storage!.soc).toBeCloseTo(62)
 expect(view.guns!.total).toBe(16)
 expect(glance([],{pvKw:9})).toEqual({})
 const {live:_live,...silent}=factory
 expect(glance(sampleDevices(org,silent),plantOf(org)).pv!.power).toBeNull()
})
it('finds the factory load from what comes in and what the chargers take',()=>{
 const now=sumRows(meterRows(factory))
 expect(now).toEqual({grid:480,pv:800,battery:-240,ev:56})
 expect(loadOf(now)).toBe(984)
 const split=splitPower(now)!,sum=(l:{kw:number}[])=>l.reduce((s,p)=>s+p.kw,0)
 expect(split.from.map(p=>p.key)).toEqual(['pv','grid'])
 expect(split.to.map(p=>p.key)).toEqual(['load','ev','charge'])
 expect(sum(split.to)).toBeCloseTo(sum(split.from))
 expect(usedOf({grid:10,pv:5,charge:2,discharge:3,ev:4})).toBe(12)
 // A missing reading, or readings that cannot belong together, give no load instead of a wrong one.
 expect(loadOf({...now,pv:null})).toBeNull()
 expect(loadOf({grid:0,pv:1,battery:-9,ev:0})).toBeNull()
 expect(sumRows([])).toEqual({grid:null,pv:null,battery:null,ev:null})
 expect(peakLoad([{at:1,grid:5,pv:0,battery:0,ev:0},{at:2,grid:9,pv:0,battery:0,ev:1},{at:3,grid:null,pv:0,battery:0,ev:0}])).toEqual({at:2,kw:8})
})
it('compares an inverter with the others of its project',()=>{
 const list=sampleDevices(sample(solar),solar),low=list.find(d=>d.state==='warn')!,load=loadAgainstPeers(low,list)!
 expect(load.own/load.peers).toBeCloseTo(.74)
 expect(loadAgainstPeers({...low,power:null},list)).toBeNull()
 expect(loadAgainstPeers(low,[low])).toBeNull()
 for(const i of attention(list))expect(guidance[i.type]!.steps.length).toBeGreaterThan(1)
})
it('filters devices by state, switches to a table and opens one with its remedy',async()=>{
 invoke.mockImplementation(async(_:string,args:any={})=>args.op==='point_history'?{raw:false,bins:[]}:
  {enabled:true,healthy:now,status:'connected',pulse:now,expires:now+3600,sites:[factory,solar]})
 const w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 const click=async(key:string)=>{await w.get(key).trigger('click');await flushPromises()}
 try{
  await flushPromises()
  await click('[data-mode-menu]');await click('[data-mode="operations"]')
  expect(w.get('[data-load-now]').text()).toContain('984.00')
  expect(w.get('[data-to="load"]').text()).toContain('984.00')
  await click('[data-ops-view="LOAD"]');expect(w.findAll('[data-workshops] tbody tr')).toHaveLength(4)
  await click('[data-ops-view="STORAGE"]')
  await click('[data-state-filter="warn"]')
  expect(w.findAll('[data-device]')).toHaveLength(1)
  await click('[data-list-view="table"]')
  expect(w.get('tr[data-device]').text()).toContain('2 号电池簇温度偏高')
  await click('[data-open-device]')
  expect(w.get('[data-guidance]').text()).toContain('按顺序这样处理')
  expect(w.findAll('[data-parts] tr[data-part]')).toHaveLength(3)
  await click('[data-device-back]')
  await click('[data-level="cluster"]');expect(w.findAll('[data-clusters] tr[data-part]')).toHaveLength(3);await click('[data-level="device"]')
  expect(w.findAll('[data-device]')).toHaveLength(1)
  await click('[data-state-filter="all"]');expect(w.findAll('[data-device]')).toHaveLength(4)
  // From the overview a warning leads straight to its device.
  await click('[data-ops-view="all"]');await click('[data-issue-device]')
  expect(w.find('[data-device-detail]').exists()).toBe(true)
  await click('[data-all-projects]');await click('[data-list-view="cards"]')
  expect(w.findAll('article[data-project-row]')).toHaveLength(2)
  await click('[data-filter="off"]');expect(w.findAll('[data-project-row]')).toHaveLength(0)
  await click('[data-filter="issues"]');expect(w.findAll('[data-project-row]')).toHaveLength(2)
  expect(w.text()).not.toMatch(/NaN|Infinity/)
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
