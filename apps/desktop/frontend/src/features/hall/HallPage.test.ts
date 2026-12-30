import {mount} from '@vue/test-utils'
import {nextTick,ref} from 'vue'
import {beforeEach,expect,it} from 'vitest'
import {powerLedgerKey} from '../tools/powerLedgerPort'
import HallMenu from './HallMenu.vue'
import HallPage from './HallPage.vue'
import {demo,go,market,measured,payouts,restart,result,view} from './hallDemo'
beforeEach(()=>{restart();measured.value=null;view.value='market'})
const page=()=>mount(HallPage,{global:{provide:{[powerLedgerKey as symbol]:ref(null)}}})
it('opens the documents of a project only after both sides agreed',async()=>{
 const w=page();await w.get('[data-listing=p1]').trigger('click')
 expect(w.text()).not.toContain('示例食品有限公司');await w.get('[data-talk-ask]').trigger('click');expect(w.text()).not.toContain('示例食品有限公司')
 await w.get('[data-talk-accept]').trigger('click');expect(w.text()).toContain('示例食品有限公司')
})
it('leads one project from the plan to the confirmed shares',async()=>{
 const w=page();view.value='plan';await nextTick()
 await w.get('[data-publish]').trigger('click');expect(market.value[0]!.id).toBe('own')
 await w.get('[data-next]').trigger('click')
 for(const id of ['i1','i2','b1']){await w.get(`[data-ask=${id}]`).trigger('click');await w.get(`[data-accept=${id}]`).trigger('click')}
 expect(w.find('[data-ask=b3]').attributes('disabled')).toBeDefined()
 await w.get('[data-share=site]').setValue(20);expect(w.get('[data-found]').attributes('disabled')).toBeDefined()
 await w.get('[data-share=site]').setValue(10);await w.get('[data-found]').trigger('click');await w.get('[data-next]').trigger('click')
 for(let i=0;i<8;i++)await w.get('[data-finish]').trigger('click')
 await w.get('[data-next]').trigger('click')
 expect(w.find('[data-join]').exists()).toBe(false)
 await w.get('[data-delegate=VPP]').trigger('click');await w.get('[data-take=VPP]').trigger('click');await w.get('[data-join]').trigger('click')
 await w.get('[data-revoke=VPP]').trigger('click');expect(demo.mandates.VPP!.state).toBe('REVOKED')
 await w.get('[data-next]').trigger('click');expect(w.text()).toContain('登录后可以查看电碳台账')
 await w.get('[data-next]').trigger('click');expect(w.find('[data-line=vpp]').exists()).toBe(true)
 expect(payouts.value.reduce((s,p)=>s+p.fen,0)).toBe(result.value.payable)
 expect(w.get('[data-sheet]').attributes('disabled')).toBeDefined()
 while(w.find('[data-confirm]').exists())await w.get('[data-confirm]').trigger('click')
 expect(w.get('[data-sheet]').attributes('disabled')).toBeUndefined()
 await w.get('[data-edit-income]').trigger('click');await w.get('[data-cost=rent]').setValue(9500)
 expect(w.get('[data-sheet]').attributes('disabled')).toBeDefined()
})
it('jumps to any step and fills in what comes before',async()=>{
 const w=mount(HallMenu);await w.get('[data-hall-view=income]').trigger('click')
 expect(demo.founded).toBe(true);expect(demo.done).toHaveLength(8);expect(view.value).toBe('income')
 restart();demo.needs.BUILDER=false;demo.needs.INVESTOR=false;demo.plan.kwh=0;demo.plan.chargerKw=0
 go('run');expect(demo.founded).toBe(true)
 restart();demo.needs.INVESTOR=false;go('income');expect(demo.holders).toEqual([expect.objectContaining({share:100})])
})
