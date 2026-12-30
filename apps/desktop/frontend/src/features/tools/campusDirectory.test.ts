import {it,expect,vi} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import AppShell from '../../components/AppShell.vue'
import EnergyOverview from './EnergyOverview.vue'
import {combined,discover,emptyBook,listings,valid,directoryKey,saved} from './campusDirectory'
import {walk} from './deskWalk.testkit'
import {plantFrames} from './plantPark'
import type {Station} from './plantReceiver'
const invoke=vi.hoisted(()=>vi.fn())
vi.mock('@tauri-apps/api/core',async original=>({...await original<object>(),invoke}))
const now=Math.floor(Date.now()/1000)
const factory:Station={plan:-1,name:'某大型汽车零部件生产厂',park:'制造业示范园区',labels:['计量点 01','计量点 02','计量点 03','计量点 04'],period:1,
 streamPlan:-2,state:'running',frames:[{received:now,quality:'SSSS',interval:'',at:now,broadcastAt:'',seq:1,kw:[100,100,100,100]}],
 live:{at:now-1,ref:1,rows:Array.from({length:4},()=>[100,0,-10,50,0,3,100,10,80,40])}}
const other:Station={plan:-3,name:'中山光储项目',park:factory.park,cloudProject:true,labels:['进线总表'],period:5,streamPlan:-4,
 state:'running',frames:[],live:{at:now-1,ref:4,rows:[[25,75,20,75,10,1,100,20,90,30]]}}
it('five meters at equal timestamps only, SOC weighted by actual capacity, directory edits stay local',()=>{
 const d=discover(emptyBook(),[factory,other])
 expect(valid(d)).toBe(true)
 expect(discover(d,[other,factory])).toEqual(d)
 const s=combined(d.parks[0]!,[factory,other],0)
 expect(plantFrames(s,-1,30)[0]!.metering!.all.slice(0,4)).toEqual([425,75,-20,55])
 expect(combined(d.parks[0]!,[factory,{...other,live:{...other.live!,at:now-2}}],0).live).toBeUndefined()
 expect(combined(d.parks[0]!,[factory],0).live).toBeUndefined()
 d.companies[1]!.hidden=true
 expect(listings(d,[factory,other]).map(x=>x.plan)).toEqual([-1])
 d.parks[0]!.members.push(d.parks[0]!.members[0]!)
 expect(valid(d)).toBe(false)
})
it('switches company, campus and back without leaking grouped values or changing sync settings',async()=>{
 invoke.mockResolvedValue({enabled:true,healthy:now,status:'connected',pulse:now,expires:now+3600,sites:[other,factory]})
 const w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 try{
  await flushPromises()
  const value=()=>w.get('[data-meter-row="-1"] [data-quantity="0"]').text()
  const go=walk(()=>w)
  await go.site(-1,'water')
  expect(value()).toBe('400.00')
  await go.site(-3,'water')
  expect(value()).toBe('25.00')
  await go.park('auto','water')
  expect(value()).toBe('425.00')
  expect(w.findAll('[data-meter-row]')).toHaveLength(6)
  await go.site(-3,'water')
  expect(value()).toBe('25.00')
 }finally{w.unmount()}
})

it('saves enterprise and campus membership, unlinks deleted members and keeps original readings',async()=>{
 const previous=saved.value
 const raw=localStorage.getItem(directoryKey)
 saved.value=emptyBook()
 invoke.mockResolvedValue({enabled:true,healthy:now,status:'connected',pulse:now,expires:now+3600,sites:[other,factory]})
 const open=async()=>{
  const w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
  await flushPromises()
  return w
 }
 let w=await open()
 const {click,page,all}=walk(()=>w)
 try{
  const stored=()=>JSON.parse(localStorage.getItem(directoryKey)!)
  await click('[data-create-own]')
  await w.get('[aria-label="项目名称"]').setValue('丙厂')
  await w.get('[data-create-form]').trigger('submit');await flushPromises()
  // A new project opens where its first device is added.
  expect(w.get('[data-project-name]').text()).toContain('丙厂')
  expect(w.get('[data-page="devices"]').attributes('aria-current')).toBe('page')
  await all();await click('[data-create-own]')
  await click('[data-kind="park"]')
  await w.get('[aria-label="园区名称"]').setValue('二园')
  await w.findAll('.tick input')[2]!.setValue(true)
  await w.get('[data-create-form]').trigger('submit');await flushPromises()
  expect(valid(stored())).toBe(true)
  expect(stored().parks[1].members).toEqual([stored().companies[2].id])
  w.unmount()
  saved.value=stored()
  w=await open()
  expect(w.findAll('[data-park-group]')[1]!.text()).toBe('二园')
  const third=()=>w.findAll('[data-park-site]').find(b=>b.text()==='丙厂')!
  await third().trigger('click');await flushPromises()
  await page('setup')
  await click('[data-remove]');await click('[data-remove-confirm]')
  expect(stored().parks[1].members).toEqual([])
  expect(stored().companies[2].hidden).toBe(true)
  expect(third()).toBeUndefined()
  // It is kept, and comes back from the list of all projects.
  await all('sites');await click('[data-restore]')
  expect(third().text()).toBe('丙厂')
  await w.findAll('[data-park-group]')[1]!.trigger('click');await flushPromises()
  await page('setup')
  await click('[data-remove]');await click('[data-remove-confirm]')
  expect(stored().parks).toHaveLength(1)
  expect(stored().parks[0].members).toHaveLength(2)
  expect(listings(stored(),[other,factory]).map(s=>s.plan)).toEqual([-1,-3,3])
 }finally{
  w.unmount()
  saved.value=previous
  if(raw===null)localStorage.removeItem(directoryKey)
  else localStorage.setItem(directoryKey,raw)
 }
})
