import {it,expect,afterEach} from 'vitest';
import {mount} from '@vue/test-utils';
import Park from './ParkDashboard.vue';
import {createLab,energyKey,defaults,devices} from './energyLab';
import {freshBook,newDevice,bookError} from './deviceAccess';
import {planOf} from './mappedFeeds';
import {installPark,assignSource} from './parkSources';
import {restoreQueue} from './collector';
import {balance,gridCarbon} from './parkMetrics';

afterEach(()=>localStorage.clear());
it('provisions twelve categories once, retains other readers and allows one primary per category',()=>{
 const b=freshBook(),other=newDevice(0);
 other.host='192.168.20.21';b.devices.push(other);
 installPark(b,2);const first=JSON.stringify(b);
 installPark(b,2);expect(JSON.stringify(b)).toEqual(first);
 expect(bookError(b)).toBe('');
 const sources=planOf(b).filter(d=>d.parkSource);
 expect(new Set(sources.map(d=>d.kind)).size).toBe(12);
 expect(sources.flatMap(d=>d.points)).toHaveLength(27);
 expect(new Set(sources.map(d=>d.protocol)).size).toBe(2);
 expect(b.park).not.toContain(other.id);
 assignSource(b,0,other.id,2);
 expect(planOf(b).filter(d=>d.parkSource&&d.kind===0).map(d=>d.id)).toEqual([other.id]);
 assignSource(b,0,'',2);expect(planOf(b).filter(d=>d.parkSource)).toHaveLength(11);
});
const values=[70,100,40,20,30,830,-10,65,20,90,10,920,4,720,100,371,50,681];
const record=(at:number,version=7,v:(number|null)[]=values)=>({seq:at,gap:false,words:[0x5948,1,0,4,0,at,...Array(36).fill(1)],park:{plan:version,values:v}});
it('replays committed engineering values, never raw words or legacy gains; breaks change boundaries',async()=>{
 const cfg=defaults();
 cfg.channels=values.map(()=>({name:'',gain:1,enabled:true}));cfg.channels[0]!.gain=4;
 const saved:any[]=[];
 const v=[...values];v[1]=108;
 const fs=await restoreQueue({config:cfg,records:[record(10),record(12,7,v),record(14,8,values.map((x,i)=>i?x:null))]},[],async f=>{saved.push(...f)});
 expect(balance(fs[0]).load).toBe(100);
 expect(gridCarbon(fs.slice(0,2))).toBe(4);
 expect(saved[0].v).toEqual(values);
 expect(fs[2]!.gap).toBe(true);expect(balance(fs[2]).load).toBeNull();
 expect(fs[2]!.mapping).toBe('park:8');
 await expect(restoreQueue({config:cfg,records:[record(20,9,[80])]},[],async()=>{})).rejects.toThrow();
});
it('overview and all nine drilldowns read the active plan, and old samples cannot fill a disabled tag',async()=>{
 const lab=createLab(),b=freshBook();installPark(b,2);
 lab.pointFeed.value={version:7,devices:planOf(b),now:10,series:{},fault:''};
 lab.frames.value=await restoreQueue({config:defaults(),records:[record(8,6),record(10),record(12)]},[],async()=>{});
 const w=mount(Park,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
  expect(w.get('[data-load]').text()).toContain('100');
  expect(w.find('[data-configured]').exists()).toBe(false);
  expect(lab.boardFrames.value).toHaveLength(2);
  for(let i=0;i<9;i++){
   await w.get('[data-park-link="'+i+'"]').trigger('click');
   expect(w.get('[data-park-input]').text()).toContain(devices[i]![1]);
   expect(w.get('[data-park-input]').text()).toContain(String(values[i*2]));
   const board=w.get('[data-system-board="'+i+'"]');
   const active=lab.pointFeed.value.devices.find(d=>d.parkSource&&d.kind===i)!;
   expect(board.text()).toContain(active.protocol);
   expect(board.text()).not.toMatch(/SIM-0|OCPP|127\.0\.0\.1/);
   if(i===6){
    await board.get('[data-log]').trigger('click');
    expect(board.text()).not.toContain('127.0.0.1');
   }
  }
  await w.get('[data-back-park]').trigger('click');
  lab.pointFeed.value={...lab.pointFeed.value,version:8};await w.vm.$nextTick();
  expect(lab.boardFrames.value).toEqual([]);
  expect(w.get('[data-load]').text()).not.toContain('100');
 }finally{w.unmount();lab.dispose()}
});

it('reads configured utility stations in the overview and each drilldown',async()=>{
 const lab=createLab(),b=freshBook();installPark(b,2);
 lab.pointFeed.value={version:7,devices:planOf(b),now:10,series:{},fault:''};
 const all=[...values,40,25,18,1.5,9,.72,245,186,.85];
 lab.frames.value=await restoreQueue({config:defaults(),records:[record(10,7,all),record(12,7,all)]},[],async()=>{});
 const w=mount(Park,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
  expect(w.get('[data-park-input]').text()).toContain('27 / 27');
  for(const k of [9,10,11]){
   const card=w.get('[data-flow="'+k+'"]');
   expect(card.text()).toContain(String(all[18+(k-9)*3]));
   await card.trigger('click');
   expect(w.get('[data-park-input]').text()).toContain('MQTT');
   expect(w.get('[data-park-input]').text()).toContain(String(all[18+(k-9)*3]));
   await w.get('[data-back-park]').trigger('click');
  }
 }finally{w.unmount();lab.dispose()}
});
