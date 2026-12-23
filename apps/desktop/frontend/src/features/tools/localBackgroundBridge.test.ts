import {it,expect,vi,afterEach,beforeEach} from 'vitest';
import {flushPromises} from '@vue/test-utils';
import {mount} from '@vue/test-utils';
const bridge=vi.hoisted(()=>vi.fn());
vi.mock('@tauri-apps/api/core',async importOriginal=>({...await importOriginal<object>(),isTauri:()=>true,invoke:bridge}));
const save=vi.hoisted(()=>vi.fn());
vi.mock('./energyHistory',()=>({archiveFrames:save}));
import {createLab,defaults,energyKey,sampleKey} from './energyLab';
import Setup from './EnergySetup.vue';
let state:any;
let order:string[];
const encoded=(x:number)=>[x>>>16,x&65535];
const raw=(t:number,i:number)=>({seq:i,gap:i===1,words:[0x5948,1,0,55,...encoded(t),...Array.from({length:18},()=>encoded(1000)).flat()]});
beforeEach(()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout','setInterval','clearInterval']});
 localStorage.clear();save.mockReset().mockResolvedValue(undefined);
 order=[];state={desired:true,resume:true,installed:true,registered:true,pid:94,seconds:2,heartbeat:Math.floor(Date.now()/1000),last:0,pending:3,removed:0,total:3,status:'live',gateway:true};
 bridge.mockReset().mockImplementation(async(cmd,{op,arg})=>{
   expect(cmd).toBe('energy_collector_control');order.push(op);
   if(op==='batch'){const c=defaults();c.gasFactor=3;return {snapshot:JSON.stringify(c),records:[raw(10,1),raw(12,2),raw(14,3)]}}
   if(op==='ack'){expect(arg).toEqual({seq:3,at:14});state.pending=0;return null}
   if(op==='stop'){state.desired=false;state.status='stopped'}
   if(op==='login'){state.resume=arg;state.registered=arg}
   if(op==='start'){expect(JSON.parse(arg).seconds).toBe(2);state.desired=true;state.status='live'}
   return {...state};
 });
});
afterEach(()=>{localStorage.clear();vi.useRealTimers()});
it('stays active on dashboard disposal and follows explicit stop and login switch',async()=>{
 const lab=createLab();
 await flushPromises();
 const panel=mount(Setup,{props:{modelValue:defaults(),dirty:false},global:{provide:{[energyKey as symbol]:lab}}});
 try{
  expect(lab.active.value).toBe(true);expect(lab.frames.value.length).toBe(3);
  expect(lab.latest.value?.process?.factor).toBe(3);expect(order).toEqual(['inspect','batch','ack']);
  expect(panel.text()).toContain('最近一次保存');
  expect(panel.get('[role=switch]').attributes('aria-checked')).toBe('true');
  await panel.get('[role=switch]').trigger('click');await flushPromises();
  expect(state.resume).toBe(false);
  await panel.get('[data-lab-run]').trigger('click');await flushPromises();expect(state.desired).toBe(false);
  await panel.get('[data-lab-run]').trigger('click');await flushPromises();expect(state.desired).toBe(true);
 }finally{panel.unmount();lab.dispose()}
 await vi.advanceTimersByTimeAsync(12000);
 expect(order).toEqual(['inspect','batch','ack','login','stop','start']);expect(state.desired).toBe(true);
});
it('rejects an uncommitted batch and retries without false ack or cache writes',async()=>{
 save.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('no space'));
 const lab=createLab();
 try{
   await flushPromises();expect(order).toEqual(['inspect','batch']);
   expect(lab.issue.value).toContain('后台连接失败');expect(localStorage.getItem(sampleKey)).toBeNull();expect(state.pending).toBe(3);
   await vi.advanceTimersByTimeAsync(2000);await flushPromises();
   expect(order).toEqual(['inspect','batch','status','batch','ack']);
   expect(lab.frames.value).toHaveLength(3);expect(state.pending).toBe(0);
 }finally{lab.dispose()}
});
it('reports stale sessions and unavailable storage without foreground fallback',async()=>{
 state.heartbeat-=35;state.pending=0;
 const lab=createLab();await flushPromises();
 try{expect(lab.active.value).toBe(false);expect(lab.issue.value).toContain('采集没有响应')}finally{lab.dispose()}
 bridge.mockRejectedValueOnce(Error('profile offline'));
 const broken=createLab();await flushPromises();
 try{await broken.start();expect(broken.actionError.value).toContain('无法确认采集状态');expect(broken.active.value).toBe(false);expect(order).toEqual(['inspect'])}finally{broken.dispose()}
});
