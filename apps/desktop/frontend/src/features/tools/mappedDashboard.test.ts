import {afterEach,expect,it,vi} from 'vitest';
import {mount,flushPromises} from '@vue/test-utils';
import {bookKey,freshBook,newDevice,newPoint} from './deviceAccess';
import {createFeed} from './mappedFeeds';
import {createLab,energyKey,stamp} from './energyLab';
import Park from './ParkDashboard.vue';

afterEach(()=>localStorage.clear());
function saved(){
 const d=newDevice(0);d.host='192.168.1.40';d.name='模拟进线';d.points=[{...newPoint(6),name:'进线功率',scale:0.001}];
 const b={...freshBook(),devices:[d]};
 const save=()=>localStorage.setItem(bookKey,JSON.stringify(b));save();return {d,save};
}
it('hands off only saved edits and suppresses stale responses',async()=>{
 const {d,save}=saved();
 let delayed:()=>void=()=>{};
 const invoke=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{delayed=()=>resolve({version:1,series:{}})}))
   .mockResolvedValue({version:2,series:{}});
 const pipe=createFeed(invoke);
 const request=pipe.refresh();
 d.points[0]!.scale=2;save();delayed();await request;
 expect(pipe.state.value.version).toBe(0);
 await pipe.refresh();expect(pipe.state.value.version).toBe(2);
 d.points[0]!.enabled=false;await pipe.refresh();
 expect(invoke).toHaveBeenLastCalledWith('point_feed',2);
 save();await pipe.refresh();
 expect(JSON.parse(invoke.mock.lastCall![1])[0].points).toEqual([]);
 expect(invoke.mock.lastCall![1]).not.toContain('192.168');
});
it('reads committed values on the real dashboard, filters by kind and never adds the same source to totals',async()=>{
 const {d}=saved();
 const now=Math.floor(Date.now()/1000);
 const series={[d.id]:[0,1].map(i=>({at:now-10+10*i,written:now,values:[i?0:41],code:'ok'}))};
 const feed=createFeed(vi.fn().mockResolvedValue({version:5,series,fault:''}));await feed.refresh();
 const lab=createLab();
 lab.background.value={desired:true} as any;lab.pointFeed.value=feed.state.value;
 lab.frames.value=[{at:now,session:1,v:[70,100,40,20,30,830,-10,65,20,90,10,920,4,720,100,371,50,681]}];
 const w=mount(Park,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
  const card=w.get('[data-configured]');
  expect(card.text()).toContain('模拟进线');expect(card.text()).toContain('1 / 1 实时');
  expect(card.text()).toContain('进线功率0.00 kW');expect(card.find('polyline').exists()).toBe(true);
  expect(w.get('[data-load]').text()).toContain('100');
  await card.get('button[aria-expanded]').trigger('click');expect(card.text()).toContain('IR 6');
  expect(card.text()).toContain('更新于 '+stamp(now));
  await w.get('[data-park-link="2"]').trigger('click');expect(w.find('[data-configured]').exists()).toBe(false);
  await w.get('[data-park-link="0"]').trigger('click');expect(w.get('[data-configured]').text()).toContain('模拟进线');
  lab.background.value={desired:false} as any;await flushPromises();
  expect(w.get('[data-configured]').text()).toContain('已停止');
 }finally{w.unmount();lab.dispose()}
});
