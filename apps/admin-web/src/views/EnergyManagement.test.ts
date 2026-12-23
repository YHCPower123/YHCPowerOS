import {flushPromises,mount} from '@vue/test-utils'
import {it,expect,vi} from 'vitest'
import App from '../App.vue'
import {catalogFetch} from '../lib/acceptanceSession'
vi.mock('../lib/acceptanceSession',async original=>({...await original<object>(),catalogFetch:vi.fn()}))
it('opens the guarded energy category and reads only the cloud project',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,status:401}))
 const read=vi.mocked(catalogFetch)
 read.mockImplementation(async url=>!String(url).endsWith('?campus=true')?new Response('{}',{status:404}):new Response(JSON.stringify({now:101,items:[
  {park:'园区',name:'中山光储项目',state:'running',count:1,cloud:true,last:{at:100,pv:1,grid:25,export:0,soc:65,storage:-1.5}},
  {park:'园区',name:'企业乙',state:'running',count:4,cloud:false,linked:true,last:{grid:99997}}
 ]})))
 const view=mount(App)
 try{
  await view.get('[data-menu-group="energy"]').trigger('click')
  await view.get('[data-page="energy"]').trigger('click')
  await vi.waitFor(()=>expect(view.find('[data-energy-management]').text()).toContain('25.00 kW'),{timeout:5000})
  const panel=view.get('[data-energy-management]')
  expect(panel.text()).toContain('25.00 kW')
  expect(panel.text()).toContain('仅本机')
  expect(panel.text()).not.toContain('99,997')
  expect(read.mock.calls.some(c=>String(c[0]).endsWith('?campus=true'))).toBe(true)
 }finally{view.unmount();vi.unstubAllGlobals()}
})
