import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,vi,afterEach} from 'vitest';
const api=vi.hoisted(()=>({connect:vi.fn(),logout:vi.fn()}));
vi.mock('../infrastructure/desktopBridge',()=>({connectLoopback:api.connect,logoutLoopback:api.logout}));
import LoopbackAccess from './LoopbackAccess.vue';
afterEach(()=>vi.clearAllMocks());
it('clears the password before awaiting Native and emits no credential',async()=>{
 let finish!:(value:any)=>void;api.connect.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 const w=mount(LoopbackAccess,{props:{status:{environment:'local',origin:'http://127.0.0.1:18205',connected:false}}});
 await w.get('input[type=password]').setValue('SYNTHETIC_ONLY');await w.get('form').trigger('submit');
 expect((w.get('input').element as HTMLInputElement).value).toBe('');expect(api.connect).toHaveBeenCalledWith('SYNTHETIC_ONLY', true);
 expect(w.emitted('changing')).toHaveLength(1);finish({environment:'local',origin:'http://127.0.0.1:18205',connected:true});await flushPromises();
 expect(w.emitted('changed')?.[0]?.[0]).toEqual({environment:'local',origin:'http://127.0.0.1:18205',connected:true});expect(w.html()).not.toContain('SYNTHETIC_ONLY');
});
it('never displays raw Native errors and logout invalidates views before awaiting Native',async()=>{
 api.connect.mockRejectedValue(new Error('SYNTHETIC_SECRET_IN_ERROR'));
 const w=mount(LoopbackAccess,{props:{status:{environment:'staging',origin:'http://localhost:18302',connected:false}}});
 await w.get('input').setValue('SYNTHETIC_ONLY');await w.get('form').trigger('submit');await flushPromises();expect(w.text()).not.toContain('SYNTHETIC_SECRET');expect(w.text()).toContain('连接失败');
 await w.setProps({status:{environment:'staging',origin:'http://localhost:18302',connected:true}});api.logout.mockResolvedValue({environment:'staging',origin:'http://localhost:18302',connected:false});
 await w.get('[data-loopback-logout]').trigger('click');await flushPromises();expect(api.logout).toHaveBeenCalledOnce();expect(w.emitted('changing')).toHaveLength(2);
});
it('allows offline knowledge logout without a remembered login credential',async()=>{
 const status={environment:'local' as const,origin:'http://127.0.0.1:18205',connected:false};
 api.logout.mockResolvedValue(status);
 const w=mount(LoopbackAccess,{props:{status:{...status,knowledgeAccessUntil:2_000_000_000},loginInDialog:true}});
 await w.get('[data-loopback-logout]').trigger('click');await flushPromises();
 expect(api.logout).toHaveBeenCalledOnce();
 expect(w.emitted('changed')?.[0]?.[0]).toEqual(status);
});
