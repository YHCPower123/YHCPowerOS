import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {flushPromises,mount} from '@vue/test-utils'
import AppShell from '../../components/AppShell.vue'
import EnergyOverview from './EnergyOverview.vue'
import {directoryKey,emptyBook,loadDirectory,sampleKeys,saved,valid,withSamples,type Directory} from './campusDirectory'
import {bookKey,freshBook,newDevice,readBook} from './deviceAccess'
import {companyError} from './enterpriseSettings'
import {owner,signIn,useAccount,waiting} from './energyOwner'
import {EnergyWorkspaceSync,merge,shared,type Workspace} from './energyWorkspace'
import type {Station} from './plantReceiver'
const invoke=vi.hoisted(()=>vi.fn())
vi.mock('@tauri-apps/api/core',async original=>({...await original<object>(),invoke}))
const A='00000000-0000-4000-8000-00000000000a',B='00000000-0000-4000-8000-00000000000b'
const now=Math.floor(Date.now()/1000)
const sample=(n:0|1):Station=>{
 const labels=n?['进线总表']:['计量点 01','计量点 02','计量点 03','计量点 04']
 return {name:n?'中山光储项目':'某大型汽车零部件生产厂',park:'制造业示范园区',plan:-n-1,streamPlan:-n-3,siteKey:sampleKeys[n]!,cloudProject:!!n,
  period:1,labels,state:'running',frames:[],live:{at:now,ref:1,rows:labels.map(()=>[100,9,0,50,2,8,7,6,11,5])}}
}
const sites=[sample(0),sample(1)]
const firm=(id:string,name:string)=>({id,name,source:'',standalone:true})
const store=(id:string,companies:Directory['companies'])=>localStorage.setItem(directoryKey+'@'+id,JSON.stringify({...emptyBook(),companies}))
beforeEach(()=>{
 localStorage.clear();owner.value=null;loadDirectory()
 invoke.mockReset().mockImplementation(async(_:string,{op}:any={})=>op==='plant_status'?
  {enabled:true,healthy:now,pulse:now,expires:now+300,status:'connected',sourceAt:now,receivedAt:now,sites}:undefined)
})
afterEach(()=>{localStorage.clear();owner.value=null;loadDirectory();signIn.value=null;waiting.value=false})

it('gives each account its own enterprises and shows nobody\'s to a visitor',()=>{
 store(A,[firm('a','甲厂')]);store(B,[firm('b','乙厂')])
 const names=()=>withSamples(saved.value,sites).companies.map(c=>c.name)
 useAccount(A);expect(names()).toEqual(['甲厂','某大型汽车零部件生产厂','中山光储项目'])
 useAccount(B);expect(names()).toEqual(['乙厂','某大型汽车零部件生产厂','中山光储项目'])
 useAccount(null);expect(names()).toEqual(['某大型汽车零部件生产厂','中山光储项目'])
})
it('hands settings from before accounts to the first account only',()=>{
 localStorage.setItem(directoryKey,JSON.stringify({...emptyBook(),companies:[firm('old','老厂')]}))
 useAccount(null);expect(saved.value.companies).toEqual([])
 useAccount(A);expect(saved.value.companies.map(c=>c.name)).toEqual(['老厂'])
 useAccount(B);expect(saved.value.companies).toEqual([])
})
it('moves stored samples out of the own enterprises but keeps their settings and any own equipment',()=>{
 const [plant,solar]=sampleKeys.map((source,i)=>({id:'feed:'+source,name:i?'中山光储项目':'改过的名字',source}))
 const device=newDevice(0);device.enterpriseId=plant!.id;device.host='192.168.1.9'
 localStorage.setItem(bookKey,JSON.stringify({...freshBook(),devices:[device]}))
 localStorage.setItem(directoryKey,JSON.stringify({companies:[plant,{...solar,accounting:{basis:'electricity',factor:.5,link:'meter:all'}}],
  parks:[{id:'auto',name:'制造业示范园区',members:[plant!.id,solar!.id]}],removed:[]}))
 useAccount(A)
 expect(saved.value.companies).toEqual([{id:plant!.id,name:'改过的名字',source:'',standalone:true}])
 expect(saved.value.parks[0]!.members).toEqual([plant!.id])
 expect(saved.value.examples!.find(c=>c.source===solar!.source)?.accounting?.factor).toBe(.5)
 expect(valid(saved.value)).toBe(true)
 expect(companyError(saved.value,readBook())).toBe('')
 const all=withSamples(saved.value,sites).companies
 expect(new Set(all.map(c=>c.id)).size).toBe(3)
})
it('lists own enterprises apart from the samples, and asks a visitor to sign in',async()=>{
 const open=()=>mount(AppShell,{props:{screen:'iot-operations',mode:'ai'},slots:{default:EnergyOverview}})
 useAccount(null)
 const login=vi.fn();signIn.value=login
 let w=open();await flushPromises()
 expect(w.findAll('.directory h3').map(h=>h.text())).toEqual(['我的企业','示例项目'])
 expect(w.findAll('[data-park-site]')).toHaveLength(2)
 await w.get('.directory [data-energy-sign-in] button').trigger('click')
 expect(login).toHaveBeenCalledOnce()
 await w.get('.admin-entry').trigger('click');await w.get('[data-category="companies"]').trigger('click')
 expect(w.find('[data-create-company]').exists()).toBe(false)
 expect(w.find('main [data-energy-sign-in]').exists()).toBe(true)
 w.unmount()
 store(A,[firm('a','甲厂')]);useAccount(A)
 w=open();await flushPromises()
 expect(w.findAll('.enterprises button').map(b=>b.text().split(/\d/)[0])).toEqual(['甲厂','某大型汽车零部件生产厂','中山光储项目'])
 expect(w.get('.enterprises button[aria-current]').text()).toContain('甲厂')
 await w.get('.admin-entry').trigger('click');await w.get('[data-category="companies"]').trigger('click');await flushPromises()
 const samples=w.get('[data-samples]')
 expect(samples.findAll('.line')).toHaveLength(2)
 expect(samples.find('.drop').exists()).toBe(false)
 await samples.get('button').trigger('click')
 expect(w.get('[data-enterprise]').text()).toContain('示例')
 expect(w.find('[data-add-link]').exists()).toBe(false)
 w.unmount()
})
it('keeps equipment addresses and point links on this computer',()=>{
 const d:Directory={...emptyBook(),companies:[{...firm('a','甲厂'),accounting:{basis:'electricity',factor:.5,link:'point-1'}}]}
 expect(shared(d).companies[0]!.accounting!.link).toBe('')
 expect(d.companies[0]!.accounting!.link).toBe('point-1')
})
it('merges edits made on two computers by record',()=>{
 const base:Directory={companies:[firm('a','甲'),firm('b','乙')],parks:[{id:'p',name:'园',members:['a']}],removed:[]}
 const here={...base,companies:[firm('a','甲改'),firm('b','乙'),firm('c','丙')]}
 const there={...base,companies:[firm('a','甲'),firm('b','乙改'),firm('d','丁')],parks:[]}
 const result=merge(base,here,there)
 expect(result.companies.map(c=>c.name).sort()).toEqual(['丁','丙','乙改','甲改'])
 expect(result.parks).toEqual([])
})
it('carries enterprises to a second computer, retries a clash and keeps offline edits',async()=>{
 let cloud:Workspace={revision:0,content:null},online=true,clash=false
 const port={read:async()=>JSON.parse(JSON.stringify(cloud)) as Workspace,save:async(expected:number,content:Directory)=>{
  if(clash){clash=false;cloud={revision:cloud.revision+1,content:{...cloud.content!,companies:[...cloud.content!.companies,firm('x','另一台新增')]}}}
  if(expected!==cloud.revision)throw 'ENERGY_WORKSPACE_CONFLICT'
  cloud={revision:expected+1,content:JSON.parse(JSON.stringify(content))}
  return cloud
 }}
 const sync=new EnergyWorkspaceSync(()=>online?port:null)
 const linked={...firm('a','甲厂'),accounting:{basis:'electricity' as const,factor:.5,link:'point-1'}}
 useAccount(A);await sync.run();expect(cloud.revision).toBe(0)
 saved.value={...saved.value,companies:[linked]}
 await sync.run()
 expect(cloud.content!.companies.map(c=>c.name)).toEqual(['甲厂'])
 expect(saved.value.companies[0]!.accounting!.link).toBe('point-1')
 const revision=cloud.revision;await sync.run();expect(cloud.revision).toBe(revision)
 clash=true;saved.value={...saved.value,companies:[{...linked,name:'甲厂改名'}]}
 await sync.run()
 expect(cloud.content!.companies.map(c=>c.name).sort()).toEqual(['另一台新增','甲厂改名'].sort())
 expect(saved.value.companies.find(c=>c.id==='a')!.accounting!.link).toBe('point-1')
 online=false;saved.value={...saved.value,companies:[...saved.value.companies,firm('o','离线新增')]}
 await sync.run();expect(waiting.value).toBe(true)
 online=true;await sync.run();expect(waiting.value).toBe(false)
 localStorage.clear();loadDirectory();expect(saved.value.companies).toEqual([])
 await sync.run()
 expect(saved.value.companies.map(c=>c.name).sort()).toEqual(['另一台新增','甲厂改名','离线新增'].sort())
})
it('never writes one account\'s enterprises into another when the account changes midway',async()=>{
 let release!:(w:Workspace)=>void
 const save=vi.fn()
 const sync=new EnergyWorkspaceSync(()=>({read:()=>new Promise<Workspace>(ok=>{release=ok}),save}))
 useAccount(A)
 const running=sync.run()
 useAccount(B);release({revision:3,content:{...emptyBook(),companies:[firm('a','甲厂')]}})
 await running
 expect(saved.value.companies).toEqual([]);expect(save).not.toHaveBeenCalled()
 expect(localStorage.getItem(directoryKey+'@'+B)).toBeNull()
})
