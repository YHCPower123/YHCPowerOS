import {computed} from 'vue'
import {carbonCatalogKey,resolveFactor} from './enterpriseCarbon'
import {it,expect,vi,beforeEach,afterEach} from 'vitest'
import {mount,flushPromises} from '@vue/test-utils'
import AppShell from '../../components/AppShell.vue'
import EnergyOverview from './EnergyOverview.vue'
import {held} from './energyDraft'
import {discover,emptyBook,saved,directoryKey,combined,listings,membersOf} from './campusDirectory'
import {bookKey,freshBook,newDevice,readBook,bookError} from './deviceAccess'
import {planOf} from './mappedFeeds'
import {type Station} from './plantReceiver'
const invoke=vi.hoisted(()=>vi.fn())
vi.mock('@tauri-apps/api/core',async original=>({...await original<object>(),invoke}))
const station=(n:number):Station=>{
 const at=Math.floor(Date.now()/1000)
 const labels=n===1?['计量点 01','计量点 02','计量点 03','计量点 04']:['进线总表']
 return {name:n===1?'某大型汽车零部件生产厂':'中山光储项目',park:'制造业示范园区',plan:-n,siteKey:'site-'+n,cloudProject:n===2,
   period:1,streamPlan:-n-2,labels,frames:[{seq:1,kw:labels.map(()=>n*111),at,received:at,interval:'',broadcastAt:'',quality:'SSSS'}],
   live:{at,ref:1,rows:labels.map(()=>[n*111,9,0,50,2,n*8,7,6,11,5])},state:'running'}
}
let sites:Station[]
let w:ReturnType<typeof mount>
const open=async(catalog?:unknown)=>{
 w=mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview},global:{provide:catalog?{[carbonCatalogKey as symbol]:computed(()=>catalog)}:{}}})
 await flushPromises()
}
const click=async(key:string)=>{await w.get(key).trigger('click');await flushPromises()}
const save=()=>click('[data-save-setup]')
const enter=async(plan:number,page:string)=>{await click(`[data-park-site="${plan}"]`);await click(`[data-page="${page}"]`)}
const first=(page='devices')=>enter(-1,page)
const second=(page='devices')=>enter(-2,page)
beforeEach(async()=>{
 localStorage.clear();saved.value=emptyBook();held.value=null;sites=[station(1),station(2)]
 invoke.mockReset().mockImplementation(async(cmd:string,{op}:any={})=>{
  if(cmd==='read_energy_lab'){
    const at=Math.floor(Date.now()/1000)
    return [0x5948,1,0,0,Math.floor(at/65536),at%65536,0,5234,...Array(34).fill(0)]
  }
  if(op==='plant_status'){
   const at=Math.floor(Date.now()/1000)
   return {enabled:true,healthy:at,pulse:at,expires:at+300,status:'connected',sourceAt:at,receivedAt:at,sites}
  }
 })
 await open()
})
afterEach(()=>{w?.unmount();localStorage.clear();saved.value=emptyBook()})
it('keeps company readings, carbon, interfaces and history isolated across six tabs',async()=>{
 await first()
 const panel=()=>w.get('[data-enterprise]').text()
 expect(panel()).toContain('111.00')
 expect(panel()).not.toContain('222.00')
 await click('[data-receiver-check]')
 expect(panel()).toContain('连接正常')
 await click('[data-carrier="water"]')
 expect(panel()).toContain('8.00')
 await click('[data-carrier="cold"]')
 expect(panel()).toContain('暂无')
 await first('setup')
 await w.get('[data-carbon-factor]').setValue('0.32')
 await w.get('[data-lifecycle-factor]').setValue('0.67')
 await w.get('[data-carbon-link]').setValue('meter:0')
 expect(panel()).toContain('35.52')
 await save()
 await second()
 expect(panel()).toContain('222.00')
 expect(panel()).not.toContain('111.00')
 await second('setup')
 expect((w.get('[data-carbon-factor]').element as HTMLInputElement).value).not.toBe('0.32')
 expect((w.get('[data-lifecycle-factor]').element as HTMLInputElement).value).toBe('')
 await first('setup')
 expect((w.get('[data-carbon-factor]').element as HTMLInputElement).value).toBe('0.32')
 expect((w.get('[data-lifecycle-factor]').element as HTMLInputElement).value).toBe('0.67')
 expect(new Set(invoke.mock.calls.filter(([cmd])=>cmd==='energy_collector_control').map(([,args])=>args.op))).toEqual(new Set(['alarm_query','plant_status']))
})
it('creates a standalone enterprise, saves and reopens its Modbus point and tests it without uploading',async()=>{
 await click('[data-create-own]')
 await w.get('[aria-label="项目名称"]').setValue('独立新厂')
 await w.get('[data-create-form]').trigger('submit')
 await flushPromises()
 await click('[data-add-link]')
 await w.get('[data-link-name]').setValue('独立电表')
 await w.get('[data-link-host]').setValue('192.168.1.50')
 await click('[data-edit-points]')
 await click('[data-example]')
 await w.get('[data-tag-name]').setValue('独立厂进线')
 await save()
 const b=readBook(),c=saved.value.companies.find(c=>c.name==='独立新厂')!
 expect(saved.value.parks.every(p=>!p.members.includes(c.id))).toBe(true)
 expect(b.devices[0]!.enterpriseId).toBe(c.id)
 expect(b.selected).toEqual([])
 expect(planOf(b)[0]?.points[0]?.name).toBe('独立厂进线')
 w.unmount();saved.value=JSON.parse(localStorage.getItem(directoryKey)!)
 await open()
 await w.findAll('[data-park-site]').find(b=>b.text()==='独立新厂')!.trigger('click')
 expect(w.get('[data-page="view"]').attributes('aria-current')).toBe('page')
 await click('[data-page="devices"]')
 await click('[data-edit-points]')
 await click('[data-test-point]')
 expect(w.get('[data-enterprise]').text()).toContain('已读取本机网关')
 expect(w.get('[data-preview]').text()).toContain('kW')
 expect(invoke).toHaveBeenCalledWith('read_energy_lab',{probe:false})
 await first()
 expect(w.get('[data-enterprise]').text()).not.toContain('独立电表')
 expect(readBook()).toEqual(b)
})
it('edits names and membership with stable keys, never toggles sync',async()=>{
 await first('setup')
 await w.get('[data-rename]').setValue('新厂名')
 await w.get('[data-project-settings] form').trigger('submit')
 await click('[data-park-group="auto"]');await click('[data-page="setup"]')
 await w.get('[data-rename]').setValue('新园名')
 await w.get('[data-project-settings] form').trigger('submit')
 w.unmount();saved.value=JSON.parse(localStorage.getItem(directoryKey)!)
 await open()
 expect(w.get('.directory').text()).toContain('新厂名')
 const d=saved.value,park=d.parks[0]!
 expect(park.name).toBe('新园名')
 expect(park.id).toBe('auto')
 expect(d.companies.find(c=>c.id==='feed:site-1')?.source).toBe('site-1')
 const members=membersOf(park,listings(d,sites))
 expect(members.map(m=>m.cloudProject)).toEqual([false,true])
 expect(combined(park,members,0).live?.rows).toHaveLength(5)
 await click('[data-park-group="auto"]');await click('[data-page="setup"]')
 await w.get('.tick input').setValue(false)
 await w.get('[data-project-settings] form').trigger('submit')
 expect(saved.value.parks[0]!.members).toEqual(['feed:site-2'])
 expect(saved.value.companies.filter(c=>!c.hidden)).toHaveLength(2)
 expect(listings(saved.value,sites).find(s=>s.plan===-1)?.park).toBe('独立项目')
 expect(localStorage.getItem(bookKey)).toBeNull()
})
it('leaves legacy equipment unassigned and permits identical private addresses only across companies',async()=>{
 const b=freshBook(),a=newDevice(0),other=newDevice(0)
 a.host=other.host='192.168.4.1';a.name='旧仪表'
 b.devices=[a];localStorage.setItem(bookKey,JSON.stringify(b))
 w.unmount();await open();await first()
 expect(w.get('[data-enterprise]').text()).not.toContain('旧仪表')
 expect(readBook().devices[0]!.enterpriseId).toBeUndefined()
 b.devices.push(other)
 a.enterpriseId='feed:site-1';other.enterpriseId='feed:site-2'
 expect(bookError(b)).toBe('')
 other.enterpriseId=a.enterpriseId;expect(bookError(b)).toContain('已存在')
})

it('opens only the selected enterprise history, even if another plan is first',async()=>{
 const catalog=[-1,-2,-3,-4].map(id=>{
  const name=id%2===0?'中山进线':'汽车零部件进线'
  return {id,created:1,devices:[{name,protocol:'工厂用能',id:'d'+id,points:[
   {id:'t'+id,name:name+'功率',mode:'rate',unit:'kW',code:'P',sampleSeconds:1,archiveSeconds:60,scale:1,offset:0}
  ]}]}
 })
 const original=invoke.getMockImplementation()!
 invoke.mockImplementation(async(cmd:string,args:any={})=>args.op==='point_history'?
   args.arg.catalog?catalog:{bins:[],raw:[]}:original(cmd,args))
 const dialog=HTMLDialogElement.prototype
 const descriptor=Object.getOwnPropertyDescriptor(dialog,'showModal')
 Object.defineProperty(dialog,'showModal',{value:()=>{},configurable:true})
 try{
   for(const [pick,plan,name,excluded] of [[first,-3,'汽车零部件进线','中山进线'],[second,-4,'中山进线','汽车零部件进线']] as const){
    await pick()
    await click('[data-enterprise-history]')
    const history=document.querySelector('[data-point-history]')!
    expect(history.querySelector('[aria-label="查询设备"]')?.textContent).toContain(name)
    expect(history.textContent).not.toContain(excluded)
    const req=invoke.mock.calls.filter(([,args])=>args?.op==='point_history'&&!args.arg.catalog).at(-1)
    expect(req?.[1].arg).toMatchObject({plan,device:'d'+plan,point:'t'+plan})
    history.dispatchEvent(new Event('close'))
    await flushPromises()
   }
 }finally{
  if(descriptor)Object.defineProperty(dialog,'showModal',descriptor)
  else Reflect.deleteProperty(dialog,'showModal')
 }
})
it('limits mixed local history by device UUID and explicitly assigns a legacy gateway as one unit',async()=>{
 const {scopedPlans,legacySets,assignLegacy}=await import('./enterpriseSettings')
 const {newGateway,bindGateway}=await import('./gatewayMap')
 const g=newGateway(1),a=newDevice(0),b=newDevice(0),x=newDevice(6)
 g.host='192.168.1.15';bindGateway(a,g);bindGateway(b,g);b.unitId=2
 x.host='192.168.1.22';x.enterpriseId='feed:site-2'
 const book={...freshBook(),devices:[a,b,x],gateways:[g]}
 const old=JSON.stringify(planOf(book)),org=discover(emptyBook(),sites)
 expect(legacySets(book)).toHaveLength(1)
 expect(assignLegacy(book,g.id,'missing',org)).toBe(false)
 expect(assignLegacy(book,g.id,'feed:site-1',org)).toBe(true)
 expect([g.enterpriseId,a.enterpriseId,b.enterpriseId,x.enterpriseId]).toEqual(['feed:site-1','feed:site-1','feed:site-1','feed:site-2'])
 expect(bookError(book)).toBe('')
 expect(JSON.stringify(planOf(book))).toBe(old)
 const plan={id:1,created:0,devices:[a,b,x].map(d=>({id:d.id,name:d.name,protocol:d.protocol,points:[]}))}
 const history=[{...plan,id:-4},plan]
 expect(scopedPlans(history,[a.id,b.id]).map(p=>p.devices.map(d=>d.id))).toEqual([[a.id,b.id]])
 expect(scopedPlans(history,[x.id])[0]!.devices.map(d=>d.id)).toEqual([x.id])
 expect(scopedPlans(history,[])).toEqual([])
})
it('keeps an auto-discovered enterprise and its user-added devices after local restart with no receiver',async()=>{
 await first()
 await click('[data-add-link]')
 await w.get('[data-link-host]').setValue('192.168.1.71')
 await w.get('[data-link-name]').setValue('本厂用电')
 await save()
 const org=JSON.parse(localStorage.getItem(directoryKey)!)
 expect(org.companies.some((c:{id:string})=>c.id==='feed:site-1')).toBe(true)
 w.unmount();saved.value=org;sites=[]
 await open();await enter(1,'devices')
 expect(w.get('[data-enterprise]').text()).toContain('本厂用电')
 const original=localStorage.getItem(bookKey)
 await click('[data-page="setup"]')
 await w.get('[data-rename]').setValue('企业改名')
 await w.get('[data-project-settings] form').trigger('submit')
 expect(localStorage.getItem(bookKey)).toBe(original)
 expect(saved.value.companies.find(c=>c.id==='feed:site-1')?.name).toBe('企业改名')
})

it('adopts an explicit published provincial reference in the enterprise editor and keeps its version after reopening',async()=>{
 w.unmount()
 const id='00000000-0000-4000-8000-000000000001'
 const release={categoryCode:'PROVINCE_CARBON_REFERENCE',status:'PUBLISHED',releaseId:id,objectId:id,version:1,schemaVersion:'1.0.0',scopeType:'GLOBAL',ownerOemId:null,sourceRefs:[{sourceId:id,sourceTypeCode:'test',locator:'test'}]}
 const data={countryCode:'CN',regionObjectId:id,displayName:'广东',effectiveFromMonth:'2022-01',effectiveToMonthExclusive:null,emissionFactorKgCo2PerKwh:'0.4012',factorSource:'省级测试资料',priceCnyPerTonne:null,priceSource:null,factorUnit:'kgCO2/kWh',priceUnit:'CNY/tCO2'}
 const read=vi.fn(async()=>({contractVersion:'1.0.0',formalRevision:31,records:[{release,data}]}))
 await open({country:'CN',regions:async()=>[{id,label:'广东'}],port:{read}})
 await first('setup')
 await click('[data-carbon-catalog]')
 await w.get('[aria-label="项目省份"]').setValue(id)
 await click('[data-carbon-catalog]')
 expect(read).toHaveBeenCalledWith(id)
 expect(w.get('[data-enterprise]').text()).toContain('省级测试资料')
 await save()
 const org=JSON.parse(localStorage.getItem(directoryKey)!).companies.find((v:{id:string})=>v.id==='feed:site-1')
 expect(resolveFactor(org,sites[0]!.live!.at)).toMatchObject({value:0.4012,revision:31,release:id})
 w.unmount()
 await open()
 await first('setup')
 expect(w.get('[data-enterprise]').text()).toContain('省级测试资料')
 await second('setup')
 expect(w.get('[data-enterprise]').text()).not.toContain('省级测试资料')
})
