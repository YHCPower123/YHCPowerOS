import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,afterEach,vi} from 'vitest';
import {invoke} from '@tauri-apps/api/core';
import AlarmCenter from './AlarmCenter.vue';
import AlarmsPage from './AlarmsPage.vue';
import {bookKey,freshBook,newDevice} from './deviceAccess';
import {createLab,energyKey} from './energyLab';
vi.mock('@tauri-apps/api/core',async original=>({...await original<object>(),invoke:vi.fn()}));
const rpc=vi.mocked(invoke);
afterEach(()=>{rpc.mockReset();localStorage.clear();vi.restoreAllMocks()});
const point={id:'p1',name:'购电功率',code:'P01',unit:'kW',mode:'rate',sampleSeconds:1};
const device={id:'line',name:'进线',points:[point]};
const policy={plan:8,revision:4,devices:[device],settings:{offline:3,interrupt:30,points:[]}};
const setup=async()=>{
 const w=mount(AlarmsPage,{props:{companies:[],one:true,owner:'a'},global:{stubs:{AlarmCenter:true},provide:{[energyKey as symbol]:createLab()}}});
 await flushPromises();
 return w;
};
it('publishes only the changed point, keeps the plan identity and preserves a failed draft',async()=>{
 const own=newDevice(0);own.host='192.168.1.9';own.enterpriseId='a';
 localStorage.setItem(bookKey,JSON.stringify({...freshBook(),devices:[own]}));
 rpc.mockResolvedValueOnce({...policy,devices:[{...device,id:own.id}]});
 const w=await setup();
 try{
  const high=w.get('input[aria-label="进线购电功率上限"]');
  await high.setValue(190);
  await w.get('input[aria-label="进线购电功率下限"]').setValue(190);
  const save=()=>w.get('[data-save-alarms]');
  await save().trigger('click');await flushPromises();
  expect(rpc).toHaveBeenCalledTimes(1);expect(w.text()).toContain('上限应高于下限');
  await w.get('input[aria-label="进线购电功率下限"]').setValue('');
  rpc.mockRejectedValueOnce(Error('stale'));
  await save().trigger('click');await flushPromises();
  expect(w.text()).toContain('没有保存成功');
  expect((high.element as HTMLInputElement).value).toBe('190');
  rpc.mockResolvedValueOnce({revision:5});
  await save().trigger('click');await flushPromises();
  expect(rpc).toHaveBeenLastCalledWith('energy_collector_control',{op:'alarm_save',arg:{plan:8,revision:4,
   settings:{offline:3,interrupt:30,points:[{point:'p1',device:own.id,mode:'rate',unit:'kW',enabled:true,n:2,miss:3,low:null,high:190}]}}});
  expect(w.text()).toContain('告警设置已保存');
  expect(w.find('[data-save-alarms]').exists()).toBe(false);
  expect((w.get('input[aria-label="进线购电功率上限"]').element as HTMLInputElement).value).toBe('190');
 }finally{w.unmount()}
});
it('shows a single alarm, searches archived evidence and keeps original time and rule',async()=>{
 const row={kind:'high',started:100,ended:null,id:1,label:'进线 购电功率 P01',detail:{value:222,limit:190,n:2,unit:'kW',plan:8,revision:5}};
 const page={desired:true,active:1,now:130,stamp:130,total:1,events:[row]};
 rpc.mockResolvedValueOnce(page).mockResolvedValue({...page,events:[{...row,ended:120,reason:'normal'}]});
 const w=mount(AlarmCenter);
 try{
  const dialog=w.get('dialog').element as HTMLDialogElement;
  dialog.showModal=()=>dialog.setAttribute('open','');
  await flushPromises();
  expect(w.get('[data-live-alarms]').text()).toContain('222 kW');
  await w.get('[data-alarm-history]').trigger('click');await flushPromises();
  expect(w.text()).toContain('已恢复');expect(w.text()).not.toContain('点表');
  await w.get('input[type=search]').setValue('P01');
  await w.get('select').setValue('high');
  await w.get('form').trigger('submit');await flushPromises();
  expect(rpc).toHaveBeenLastCalledWith('energy_collector_control',{op:'alarm_query',arg:expect.objectContaining({history:true,kind:'high',search:'P01'})});
  expect(w.get('tbody').text()).toContain('190 kW');
 }finally{w.unmount()}
});
it('does not show a healthy state when the collector dies',async()=>{
 rpc.mockResolvedValueOnce({desired:true,active:0,now:200,stamp:100,pending:true,events:[]});
 const w=mount(AlarmCenter);
 try{await flushPromises();expect(w.text()).toContain('采集中断');expect(w.text()).not.toContain('暂无活动告警')}
 finally{w.unmount()}
});
