import {flushPromises,mount} from '@vue/test-utils'
import {ref} from 'vue'
import {afterEach,expect,it} from 'vitest'
import CarePage from './CarePage.vue'
import {changeDirectory,loadDirectory,saved} from './campusDirectory'
import {projectRecordsKey} from '../../application/projectRecords'
import {buildPortKey} from '../../application/buildRecords'
import type {Company} from './energyScope'
afterEach(()=>{localStorage.clear();loadDirectory()})
const company=():Company=>{const org=saved.value.companies.find(c=>c.id==='own')!;return {id:'own',plan:1,name:org.name,org,plant:{pvKw:800},prices:{},kinds:['pv'],devices:[],hasLoad:true,state:{issues:[]},site:{labels:[]}} as unknown as Company}
it('brings a project together with its 项目档案 once, and opens an alarm as a filled-in work order',async()=>{
 changeDirectory(d=>{d.companies.push({id:'own',name:'某厂屋顶',source:'',standalone:true})})
 const sent:unknown[]=[],list:{id:string;name:string;code:string}[]=[{id:'p1',name:'别的项目',code:'P1'}]
 const ask=async(method:string,_tail='',body?:{name:string})=>{if(method==='POST'){sent.push(body);list.push({id:'p2',code:'P2',name:body!.name})}return {projects:[...list]}}
 const port={epoch:1,local:null,orders:async(p:string)=>{sent.push(p);return {orders:[],people:[]}},templates:async()=>({templates:[{id:'t',name:'故障维修',use:'ORDER',steps:[]}]})}
 const w=mount(CarePage,{props:{company:company(),about:'orders',start:{kind:'REPAIR',title:'01 号逆变器：离线'}},global:{provide:{[projectRecordsKey as symbol]:ref(ask),[buildPortKey as symbol]:ref(port)}}})
 await flushPromises()
 expect(w.find('[data-work-orders]').exists()).toBe(false)
 await w.get('[data-create-record]').trigger('click');await flushPromises()
 expect(sent[0]).toMatchObject({name:'某厂屋顶',stage:'RUN',pvKw:800});expect(saved.value.companies.find(c=>c.id==='own')!.record).toBe('p2')
 await w.setProps({company:company()});await flushPromises()
 expect(sent[1]).toBe('p2');expect(w.get<HTMLInputElement>('[data-order-title]').element.value).toBe('01 号逆变器：离线');expect(w.get<HTMLSelectElement>('[data-order-kind]').element.value).toBe('REPAIR')
 expect(w.emitted('started')).toHaveLength(1);expect(w.find('[data-orders-back]').exists()).toBe(false)
})
it('asks a visitor to sign in',async()=>{
 changeDirectory(d=>{d.companies.push({id:'own',name:'某厂屋顶',source:'',standalone:true})})
 const w=mount(CarePage,{props:{company:company(),about:'upkeep'}});await flushPromises()
 expect(w.find('[data-energy-sign-in]').exists()).toBe(true)
})
