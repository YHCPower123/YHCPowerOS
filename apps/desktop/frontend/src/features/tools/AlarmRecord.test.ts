import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,afterEach,vi} from 'vitest';
import {invoke} from '@tauri-apps/api/core';
import AlarmRecord from './AlarmRecord.vue';
import type {Entry} from './alarmReport';

vi.mock('@tauri-apps/api/core',async original=>({...await original<object>(),invoke:vi.fn()}));
const rpc=vi.mocked(invoke);
afterEach(()=>{rpc.mockReset();vi.restoreAllMocks()});
const sample:Entry={id:2,device:'A',point:'P',label:'进线 购电 P01',kind:'high',level:3,stage:'new',started:100,ended:null,reason:'',
 detail:{deviceName:'进线',pointName:'购电',code:'P01',unit:'kW',plan:13,revision:2,limit:195,n:2,value:197.408},actions:[]};

it('validates local operator and retains a single request ID after an ambiguous failure',async()=>{
 const w=mount(AlarmRecord,{props:{entry:sample}});
 try{
  (w.get('dialog').element as HTMLDialogElement).close=vi.fn();
  const ack=w.get('.primary');
  await ack.trigger('click');expect(rpc).not.toHaveBeenCalled();
  await w.get('input').setValue(' A ');
  rpc.mockRejectedValueOnce(Error('response lost')).mockResolvedValueOnce({id:10});
  await ack.trigger('click');await flushPromises();
  expect(w.text()).toContain('内容已保留');
  expect(w.emitted('saved')).toBeUndefined();
  await ack.trigger('click');await flushPromises();
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  expect(rpc).toHaveBeenCalledWith('energy_collector_control',{op:'alarm_action',arg:{
   event:2,prior:0,type:'ack',actor:'A',text:'',request:expect.stringMatching(/^[a-f0-9]{32}$/)}});
  expect(w.emitted('saved')).toEqual([[2]]);
 }finally{w.unmount()}
});
it('requires treatment detail and cannot double-submit a pending completion',async()=>{
 const entry:Entry={...sample,stage:'ack',actions:[{id:12,type:'ack',actor:'A',at:101,text:''}]};
 const w=mount(AlarmRecord,{props:{entry}});
 try{
  (w.get('dialog').element as HTMLDialogElement).close=vi.fn();
  await w.get('input').setValue('B');
  const done=w.get('.primary');
  await done.trigger('click');expect(rpc).not.toHaveBeenCalled();
  await w.get('textarea').setValue('现场排查完毕');
  rpc.mockResolvedValue({id:13});
  await Promise.all([done.trigger('click'),done.trigger('click')]);await flushPromises();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('energy_collector_control',{op:'alarm_action',
   arg:expect.objectContaining({event:2,prior:12,type:'done',actor:'B',text:'现场排查完毕'})});
  expect(w.emitted('saved')).toEqual([[2]]);
 }finally{w.unmount()}
});
