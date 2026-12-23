import {expect,it} from 'vitest';
import { industry, simulate, validProcess } from './industry';
import { defaults, validConfig, type Frame } from './energyLab';

function row(at:number):Frame{
 const f:Frame={at,session:1,v:[130,at*.04,60,at*.016,12,at*.003,-4,50,10,at*.003,6,at*.002,12,1,6,1,3,1]};
 f.process=simulate(f,2);
 return f;
}
it('counts boiler gas and air compressor electricity only once',()=>{
 const m=industry([row(100),row(106)]);
 expect(m.direct).toBeCloseTo(m.gas!*2);
 expect(m.total).toBeCloseTo(.12+m.direct!);
 expect(m.pieces).toBe(2);
 expect(m.stages.reduce((n,s)=>n+s.kg!,0)).toBeCloseTo(m.foot!);
 expect(m.foot!+m.remaining!).toBeCloseTo(m.total!);
 expect(m.air).toBeGreaterThan(0);
 expect(m.steam).toBeCloseTo(m.boiler!*10);
 expect(m.intensity).toBeCloseTo(m.foot!/2);
});
it('never fills old samples, missing readings, time gaps or mixed factors',()=>{
 const f=row(100),g=row(106);
 expect(industry([f]).total).toBeNull();
 expect(industry([f,row(101)]).intensity).toBeNull();
 expect(industry([f,{...g,gap:true}]).gas).toBeNull();
 expect(industry([f,{...g,process:undefined}]).total).toBeNull();
 expect(industry([f,{...g,process:simulate(g,3)}]).direct).toBeNull();
 g.v[3]=null;
 expect(industry([f,g]).foot).toBeNull();
 expect(industry([f,g]).direct).toBeGreaterThan(0);
 g.v[1]=0;
 expect(industry([f,g]).total).toBeNull();
 expect(validProcess({...g.process!,gas:-1})).toBe(false);
 expect(validConfig({...defaults(),gasFactor:-1})).toBe(false);
 expect(validConfig(defaults())).toBe(true);
});
import {mount} from '@vue/test-utils';
import {createLab,energyKey} from './energyLab';
import ParkDashboard from './ParkDashboard.vue';

it('opens all five extensions on the same frame and preserves the expanded map on return',async()=>{
 const lab=createLab();
 lab.config.value.seconds=5;
 lab.frames.value=[row(100),row(106)];
 const w=mount(ParkDashboard,{global:{provide:{[energyKey as symbol]:lab}}});
 try{
  await w.get('[data-view=map]').trigger('click');
  await w.get('[data-size]').trigger('click');
  for(const id of [9,10,11,12,13]){
   await w.get('[data-metric="'+id+'"]').trigger('click');
   expect(w.get('[data-industry="'+id+'"]').text()).toContain('按参数估算');
   expect(w.findAll('.analysis .trace')).toHaveLength(2);
  }
  await w.get('[data-back-park]').trigger('click');
  expect(w.find('.hub.enlarged .site').exists()).toBe(true);
 }finally{w.unmount()}
});
