// @vitest-environment jsdom
import {flushPromises,mount} from '@vue/test-utils'
import {expect,it,vi} from 'vitest'
import {shallowRef} from 'vue'
import PowerLedger from './PowerLedger.vue'
import {powerLedgerKey,type LedgerRead} from './powerLedgerPort'
const listed=(id:string,name:string,sample:boolean)=>({id,code:id,name,kind:'CI',place:'',pvKw:1,windKw:0,storageKwh:0,sample,until:null,meters:0,hasRight:false,pvWh:0,loadWh:0,days:0})
it('asks to sign in, then shows the own projects and the examples, and forgets them after signing out',async()=>{
 const own=listed('own','甲厂',false),read=vi.fn(async(tail:string)=>tail?{project:{...listed(tail.slice(1),tail==='/own'?'甲厂':'示例',tail!=='/own')},meters:[],rights:[],months:[],days:[]}:{items:[own,listed('sl','示例',true)]})
 const access=shallowRef<LedgerRead|null>(null),w=mount(PowerLedger,{global:{provide:{[powerLedgerKey as symbol]:access}}})
 expect(w.text()).toContain('登录后可以查看');expect(read).not.toHaveBeenCalled()
 access.value=read as unknown as LedgerRead;await flushPromises();await flushPromises()
 expect(w.findAll('[data-ledger]').map(b=>b.attributes('data-ledger'))).toEqual(['own','sl']);expect(read).toHaveBeenLastCalledWith('/own')
 await w.get('[data-ledger=sl]').trigger('click');await flushPromises();expect(read).toHaveBeenLastCalledWith('/sl')
 access.value=null;await flushPromises();expect(w.text()).not.toContain('甲厂')
})
