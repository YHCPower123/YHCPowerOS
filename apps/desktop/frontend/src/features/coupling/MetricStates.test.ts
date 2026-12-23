import {it,expect} from 'vitest'
import {mount} from '@vue/test-utils'
import CouplingKeyMetrics from './CouplingKeyMetrics.vue'
it('distinguishes loading, computing, blocked and completed KPI cards',async()=>{
 const w=mount(CouplingKeyMetrics,{props:{models:['PV','STORAGE'],loading:true,calculating:true}})
 expect(w.text()).not.toContain('待补')
 expect(w.text()).toContain('加载中')
 await w.setProps({loading:false})
 expect(w.text()).toContain('计算中')
 await w.setProps({calculating:false,emptyState:'计算中断'})
 expect(w.text()).toContain('计算中断')
 expect(w.text()).not.toContain('待补')
 await w.setProps({emptyState:'需完善'})
 expect(w.text()).toContain('需完善')
 w.unmount()
})