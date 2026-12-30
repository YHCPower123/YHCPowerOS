import {walk} from './deskWalk.testkit'
import {describe,it,expect,afterEach,vi} from 'vitest';
import {mount,flushPromises} from '@vue/test-utils';
import App from '../../App.vue';
import {configKey,defaults,validConfig,decodeFrame} from './energyLab';
import {applySnapshot,restoreQueue} from './collector';
import {newDevice,newPoint,connectionProblem,pointValueFromWords,bookKey,readBook,enabledCount,channelsFor,syncProjection,estimate} from './deviceAccess';

const raw=[0x5948,1,0,88,0,100,...Array.from({length:18},()=>[0,1500]).flat()];
afterEach(()=>{localStorage.clear();vi.restoreAllMocks()});
describe('meter commissioning',()=>{
 it('keeps previous snapshots, applies per-point scaling once to live and queued samples; disabled is missing',async()=>{
   const base=defaults(),cfg=defaults();
   expect(validConfig(base)).toBe(true);
   cfg.channels=channelsFor(base);
   cfg.channels[0]!.gain=2;cfg.channels[1]!.enabled=false;
   expect(applySnapshot(decodeFrame(raw,100),base,false).v.slice(0,2)).toEqual([1.5,1.5]);
   expect(applySnapshot(decodeFrame(raw,100),cfg,false).v.slice(0,2)).toEqual([3,null]);
   const frames=await restoreQueue({config:cfg,records:[{seq:1,gap:true,words:raw}]},[],async()=>{});
   expect(frames[0]?.v.slice(0,2)).toEqual([3,null]);
   expect(enabledCount(cfg)).toBe(17);
   cfg.channels[7]!.gain=2;expect(validConfig(cfg)).toBe(false);
 });
 it('validates addresses, width, station, conflicts, floating point and word order',()=>{
   const d=newDevice(2);d.host='192.168.1.50';const p=d.points[0]!;
   expect(connectionProblem([d])).toBe('');
   p.format='float32';p.scale=2;p.offset=1;p.order='CDAB';
   expect(pointValueFromWords(p,[0,0x3fc0])).toBe(4);
   expect(()=>pointValueFromWords(p,[0,0x7fc0])).toThrow();
   d.points.push({...newPoint(),address:p.address+1});
   expect(connectionProblem([d])).toContain('重叠');
   d.points.pop();d.unitId=0;expect(connectionProblem([d])).toContain('站号');
   d.unitId=1;p.address=65535;expect(connectionProblem([d])).toContain('地址');
   p.address=0;d.host='user:password@host';expect(connectionProblem([d])).toContain('地址');
 });
 it('never uploads or includes host, raw or other configuration by default, even with a saved plan',()=>{
   const b=readBook(),d=newDevice(2);d.host='192.168.10.20';b.devices=[d];
   expect(b.mode).toBe('local');
   expect(syncProjection(b)).toBeNull();
   b.mode='plan';b.selected=[d.id];
   const safe=JSON.stringify(syncProjection(b));
   expect(safe).toContain(d.id);expect(safe).not.toMatch(/192\.168|production|password/);
   expect(estimate(0).amount).toBe(0);
   expect(estimate(1).amount).toBe(99);expect(estimate(100).amount).toBe(99);
   expect(estimate(101).amount).toBe(198);expect(estimate(500).amount).toBe(495);
   expect(estimate(501).amount).toBe(594);
 });
 it('opens settings, creates an offline connection and its point, persists and reopens without editing live settings',async()=>{
   const fetch=vi.spyOn(globalThis,'fetch');
   const w=mount(App);
   try{
  await w.get('[data-screen="iot-operations"]').trigger('click');await flushPromises();
  await w.get('[data-create-own]').trigger('click');
  await w.get('[aria-label="项目名称"]').setValue('计量验收企业');
  await w.get('[data-create-form]').trigger('submit');await flushPromises();
     await w.get('[data-add-link]').trigger('click');
     await w.get('[data-link-name]').setValue('空压车间');
     await w.get('[data-link-host]').setValue('192.168.1.40');
     await w.get('[data-edit-points]').trigger('click');
     await w.get('[data-new-tag]').trigger('click');
     await w.get('[data-tag-name]').setValue('支路 A 相电流');
     await w.get('[data-save-setup]').trigger('click');
     expect(w.get('[data-project-setup]').text()).toContain('已保存');
     expect(localStorage.getItem(configKey)).toBeNull();
     expect(localStorage.getItem(bookKey)).toContain('支路 A 相电流');
     await w.get('[data-all-projects]').trigger('click');
     await w.get('[data-park-site]').trigger('click');await flushPromises();
     await walk(()=>w).page('devices');
   await w.get('[data-edit-points]').trigger('click');
     expect(w.text()).toContain('空压车间');
     await w.get('.admin-entry').trigger('click');
     await w.get('[data-category="sync"]').trigger('click');
     expect(w.text()).toContain('仅本机');
     expect(fetch.mock.calls.filter(x=>String(x[0]).includes('energy-sync'))).toHaveLength(0);
   }finally{w.unmount()}
 });
});
it('reads only the named simulation point through the local gateway, never through a saved field address',async()=>{
 const {readSimulationPoint}=await import('./deviceAccess');
 const d=newDevice(0);d.host='192.168.33.17';const p=d.points[0]!;
 const probe=vi.fn(async()=>raw);
 p.address=6;p.scale=0.001;
 expect(await readSimulationPoint(d,p,probe,100)).toEqual([0,1500]);
 expect(probe).toHaveBeenCalledWith();
 p.address=14;await expect(readSimulationPoint(d,p,probe,100)).rejects.toThrow();
 expect(probe).toHaveBeenCalledTimes(1);
 p.address=6;await expect(readSimulationPoint(d,p,probe,200)).rejects.toThrow();
});
it('omits devices with no enabled points and keeps connection metadata separate from a report',()=>{
 const b=readBook(),x=newDevice(0),y=newDevice(2);
 x.host='10.2.5.1';y.host='10.2.5.2';y.points[0]!.enabled=false;
 b.devices=[x,y];b.mode='plan';b.selected=[x.id,y.id];
 expect(syncProjection(b)?.devices.map(k=>k.id)).toEqual([x.id]);
 const cfg=defaults();cfg.channels=channelsFor(cfg);cfg.channels[2]!.gain=3;
 const s=applySnapshot(decodeFrame(raw,100),cfg,true);
 expect(s.mapping).toBeTruthy();
 expect(JSON.stringify(s)).not.toContain('10.2.5.1');
});
it('no commercial point ceiling; customers may reserve more than currently needed; no order created',()=>{
 for(const [p,packs] of [[0,0],[1,1],[99,1],[100,1],[101,2],[500,5],[501,6],[600,6],[601,7],[1001,11],[10001,101],[1300000,13000]] as const){
   expect(estimate(p)).toEqual({packs,amount:99*packs});
 }
 for(const n of [-1,1.2,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])expect(estimate(n).amount).toBeNull();
 const b=readBook(),d=newDevice(0);d.host='10.2.1.22';
 b.mode='plan';b.devices=[d];b.selected=[d.id];b.plannedPacks=11;
 d.points=Array.from({length:1001},(_,i)=>newPoint(i*2));
 expect(syncProjection(b)?.devices[0]?.points).toHaveLength(1001);
 expect(JSON.stringify(syncProjection(b))).not.toContain('plannedPacks');
 b.plannedPacks=10;expect(syncProjection(b)).toBeNull();
 b.plannedPacks=22;expect(syncProjection(b)?.devices).toHaveLength(1);
});
