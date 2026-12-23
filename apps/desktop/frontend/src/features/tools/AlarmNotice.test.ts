import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,vi,afterEach} from 'vitest';
import {invoke} from '@tauri-apps/api/core';
import AlarmSetup from './AlarmSetup.vue';

vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
const rpc=vi.mocked(invoke);
afterEach(()=>{rpc.mockReset()});
const policy={plan:13,revision:2,devices:[],settings:{offline:3,interrupt:30,points:[]},
 notices:[0,300,60].map(seconds=>({seconds,popup:false,sound:false})),grades:{offline:2,interrupt:3,points:[]}};
it('keeps reminders per severity and supports cancel, saved state and reset without editing thresholds',async()=>{
 rpc.mockResolvedValueOnce(structuredClone(policy));
 const w=mount(AlarmSetup);
 try{
  await flushPromises();
  const urgent=w.get('[aria-label="紧急桌面弹窗"]');
  await urgent.setValue(true);
  await w.get('[aria-label="紧急重复间隔"]').setValue('5');
  await w.get('[aria-label="重要声音提醒"]').setValue(true);
  expect(w.vm.dirty).toBe(true);
  rpc.mockResolvedValueOnce({revision:3});
  expect(await w.vm.save()).toBe('');
  expect(rpc).toHaveBeenLastCalledWith('energy_collector_control',{op:'alarm_save',arg:{
   plan:13,revision:2,settings:policy.settings,grades:policy.grades,notices:[policy.notices[0],{...policy.notices[1],sound:true},{popup:true,sound:false,seconds:5}]
  }});
  expect(w.vm.dirty).toBe(false);
  w.vm.reset();await flushPromises();
  expect((urgent.element as HTMLInputElement).checked).toBe(false);
  w.vm.cancel();await flushPromises();
  expect((urgent.element as HTMLInputElement).checked).toBe(true);
 }finally{w.unmount()}
});
