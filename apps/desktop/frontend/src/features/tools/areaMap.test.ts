import {beforeAll,beforeEach,describe,expect,it,vi} from 'vitest'
import {flushPromises,mount} from '@vue/test-utils'
import {defineComponent,h} from 'vue'
import {loadRegions} from '../../../../../../packages/ui-components/src/map/regions'
import {mapSource,parseMapSource} from '../../application/mapSource'
import {sampleKeys,type Campus,type Enterprise} from './campusDirectory'
import {isPlace,spotFor} from './projectPlaces'
/** Stands in for the drawn map: it shows the marks and tells where it was sent. */
vi.mock('../../../../../../packages/ui-components/src/map/BaseMap.vue',()=>({__esModule:true,__isTeleport:false,__isKeepAlive:false,default:defineComponent({name:'BaseMap',props:['source','look','region','fit','zoom','marks','size','inset','label','layers','maxZoom'],emits:['view','failed','press'],
 setup(p,{slots,expose}){expose({back(){}});return()=>h('div',{'data-map':p.region},[...(p.marks as {id:string}[]).map(mark=>slots.mark?.({mark,side:'right'})),slots.default?.(),slots.legend?.()])}})}))
import AreaMap,{type Placed} from './AreaMap.vue'
import PlaceForm from './PlaceForm.vue'
const source={provider:'tianditu' as const,key:'0123456789abcdef'.repeat(2),approval:'GS(2024)0000号'}
const org=(id:string,place?:Enterprise['place'])=>({id,name:id,source:'',...(place?{place}:{})}) as Enterprise
const placed=(o:Enterprise,park?:Campus):Placed=>({id:o.id,org:o,park,name:o.name,value:'1 kW',icon:'factory',bad:false})
const show=(list:Placed[],single=false)=>mount(AreaMap,{props:{source,list,single,inset:[0,0,0,0],sum:(ids:string[])=>ids.length+' 个'}})
beforeAll(()=>loadRegions())
beforeEach(()=>{mapSource.value=source})

describe('places',()=>{
 it('takes the place of the park for a project without one',()=>{
  const park={id:'p',name:'p',members:['a'],place:{code:'440600'}} as Campus
  expect(spotFor(org('a'),park)).toMatchObject({code:'440600',exact:false})
  expect(spotFor(org('a',{code:'330200',at:[121.5,29.9]}),park)).toEqual({code:'330200',at:[121.5,29.9],exact:true})
  expect(spotFor(org('a'))).toBeNull()
  expect(spotFor(org('a',{code:'999999'}))).toBeNull()
 })
 it('has a town for every example',()=>{for(const key of sampleKeys)expect(spotFor({...org(key),source:key,sample:true} as Enterprise)).not.toBeNull()})
 it('refuses what is no place',()=>{
  expect(isPlace(undefined)).toBe(true);expect(isPlace({code:'440600',at:[113,23]})).toBe(true)
  expect(isPlace({code:'44'})).toBe(false);expect(isPlace({code:'440600',at:[113,95]})).toBe(false)
 })
 it('trusts only a complete map source',()=>{
  expect(parseMapSource({source})).toEqual(source)
  for(const bad of [null,{source:null},{source:{...source,key:'x'}},{source:{...source,approval:''}},{source:{...source,provider:'other'}}])expect(parseMapSource(bad)).toBeNull()
 })
})
describe('map of the projects',()=>{
 const list=[org('a',{code:'440600',at:[113,23]}),org('b',{code:'440600',at:[113.1,23]}),org('c',{code:'440100'}),org('d',{code:'330200'})].map(o=>placed(o))
 it('goes from the country to a province, a city and a project',async()=>{
  const w=show(list);await flushPromises()
  expect(w.get('[data-map]').attributes('data-map')).toBe('000000')
  expect(w.findAll('[data-pin]').map(p=>p.attributes('data-pin')).sort()).toEqual(['d','r440000'])
  expect(w.get('[data-pin=r440000]').text()).toContain('3 个')
  await w.get('[data-pin=r440000]').trigger('click')
  expect(w.get('[data-map]').attributes('data-map')).toBe('440000')
  expect(w.findAll('[data-pin]').map(p=>p.attributes('data-pin')).sort()).toEqual(['c','d','r440600'])
  await w.get('[data-pin=r440600]').trigger('click')
  await w.get('[data-pin=b]').trigger('click')
  expect(w.emitted('pick')).toEqual([['b']])
  await w.get('[data-region="000000"]').trigger('click')
  expect(w.get('[data-map]').attributes('data-map')).toBe('000000')
 })
 it('opens on the smallest region that holds all of them',async()=>{const w=show(list.slice(0,3));await flushPromises();expect(w.get('[data-map]').attributes('data-map')).toBe('440000')})
 it('follows only what the user moves',async()=>{
  const w=show(list);await flushPromises();const map=w.getComponent({name:'BaseMap'}),region={code:'440000',name:'广东省',level:'province',parent:'000000'}
  map.vm.$emit('view',{region,byHand:false});await flushPromises();expect(w.find('[data-pin=r440000]').exists()).toBe(true)
  map.vm.$emit('view',{region,byHand:true});await flushPromises();expect(w.find('[data-pin=r440600]').exists()).toBe(true)
 })
 it('shows one project at its spot and says when the spot is missing',async()=>{
  const w=show([list[0]!],true);await flushPromises()
  expect(w.getComponent({name:'BaseMap'}).props('fit')).toEqual([113,23]);expect(w.find('[data-set-place]').exists()).toBe(false)
  await w.setProps({list:[list[2]!]});expect(w.getComponent({name:'BaseMap'}).props('fit')).toBeNull();expect(w.text()).toContain('还没有设置具体位置')
  await w.setProps({list:[placed(org('e'))]});expect(w.text()).toContain('还没有设置所在地点')
  await w.get('[data-set-place]').trigger('click');expect(w.emitted('place')).toEqual([['e']])
 })
 it('counts projects without a place',async()=>{const w=show([...list,placed(org('e'))]);await flushPromises();expect(w.text()).toContain('1 个项目还没有设置地点')})
})
describe('form for the place',()=>{
 const form=()=>{const w=mount(PlaceForm,{props:{modelValue:undefined,'onUpdate:modelValue':(v:unknown)=>void w.setProps({modelValue:v as never})}});return w}
 it('asks for province, city and county and takes the spot from the map or typed',async()=>{
  const w=form();await flushPromises()
  await w.get('[data-place-step="0"]').setValue('440000');await w.get('[data-place-step="1"]').setValue('440600')
  expect(w.props('modelValue')).toEqual({code:'440600'});expect(w.find('[data-place-step="2"]').exists()).toBe(true)
  await flushPromises();await vi.waitFor(()=>expect(w.findComponent({name:'BaseMap'}).exists()).toBe(true))
  w.getComponent({name:'BaseMap'}).vm.$emit('press',[113.1,23.05]);await flushPromises()
  expect(w.props('modelValue')).toEqual({code:'440600',at:[113.1,23.05]})
  await w.get('[data-place-spot]').setValue('hier');expect(w.find('[role=alert]').exists()).toBe(true);expect(w.props('modelValue')).toEqual({code:'440600',at:[113.1,23.05]})
  await w.get('[data-place-spot]').setValue('');expect(w.props('modelValue')).toEqual({code:'440600'})
  await w.get('[data-place-step="0"]').setValue('');expect(w.props('modelValue')).toBeUndefined()
 })
 it('works without a map',async()=>{mapSource.value=null;const w=form();await flushPromises();await w.get('[data-place-step="0"]').setValue('440000');await flushPromises();expect(w.findComponent({name:'BaseMap'}).exists()).toBe(false);expect(w.find('[data-place-spot]').exists()).toBe(true)})
})
