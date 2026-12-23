import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,vi,afterEach} from 'vitest';
import {invoke} from '@tauri-apps/api/core';
import AlarmSetup from './AlarmSetup.vue';
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
const api=vi.mocked(invoke);
afterEach(()=>{api.mockReset()});
const policy={plan:13,revision:4,devices:[],settings:{offline:3,interrupt:30,points:[]},
 notices:[0,300,60].map(seconds=>({seconds,popup:false,sound:false})),grades:{offline:2,interrupt:3,points:[]},
 wechat:{eligible:true,enabled:false,epoch:0,people:[{id:'shift',name:'值班员'},{id:'ops',name:'运维员'}],routes:[[],[],[]],points:42}};
it('separates simulator consent from real cloud, gates preview on saved routes, restores and cancels',async()=>{
 api.mockResolvedValueOnce(structuredClone(policy));
 const w=mount(AlarmSetup);
 try{
  await flushPromises();
  const toggle=w.get('[aria-label="启用微信通知"]');
  expect(w.find('[aria-label="紧急微信接收人 值班员"]').exists()).toBe(false);
  await toggle.setValue(true);
  expect(await w.vm.save()).toContain('接收人');
  await w.get('[aria-label="紧急微信接收人 值班员"]').setValue(true);
  await w.get('[aria-label="紧急微信接收人 运维员"]').setValue(true);
  await w.get('[aria-label="重要微信接收人 运维员"]').setValue(true);
  expect(w.vm.dirty).toBe(true);
  const choices={enabled:true,routes:[[],['ops'],['shift','ops']]};
  api.mockResolvedValueOnce({revision:5,wechat:{...policy.wechat,...choices,epoch:1}});
  expect(await w.vm.save()).toBe('');
  expect(api.mock.calls.at(-1)?.[1]).toMatchObject({op:'alarm_save',arg:{wechat:choices}});
  w.vm.reset();await flushPromises();expect((toggle.element as HTMLInputElement).checked).toBe(false);
  w.vm.cancel();await flushPromises();expect(w.vm.dirty).toBe(false);
  api.mockResolvedValueOnce({opened:true});
  await w.get('[aria-label="查看手机预览"]').trigger('click');await flushPromises();
  expect(api.mock.calls.at(-1)?.[1]).toMatchObject({op:'alarm_wx_open',arg:{recipient:'shift',epoch:1}});
 }finally{w.unmount()}
});
it('no valid cloud rights cannot turn messaging on',async()=>{
 api.mockResolvedValueOnce({...policy,wechat:{...policy.wechat,eligible:false}});
 const w=mount(AlarmSetup);
 try{
  await flushPromises();
  expect(w.get('[aria-label="启用微信通知"]').attributes('disabled')).toBeDefined();
  expect(w.find('[aria-label="查看手机预览"]').exists()).toBe(false);
 }finally{w.unmount()}
});
