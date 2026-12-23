import {it,expect} from 'vitest';
import {mount} from '@vue/test-utils';
import ProductionSetup from './ProductionSetup.vue';
import {defaults,type Frame} from './energyLab';
import {bookError,freshBook} from './deviceAccess';
import {applySnapshot} from './collector';
import {productionError,plantDefaults,stepsOf} from './production';
import {industry} from './industry';
import {historicalReport,accumulate,addPair} from './historyTotals';
import {installPark} from './parkSources';
import {planOf} from './mappedFeeds';

function demo(){
 const book=freshBook(),cfg={...defaults(),gasFactor:2,production:plantDefaults()};
 installPark(book,2);
 const w=mount(ProductionSetup,{props:{modelValue:cfg,book}});
 w.get('[data-install-counters]').element.dispatchEvent(new MouseEvent('click'));
 w.unmount();
 const plant=cfg.production.plants[0]!,steps=stepsOf(plant);
 function frame(i:number,delta=[13,12,11,7,5]){
  const f:Frame={at:3600+i*2,session:2,v:[]};
  const counters=steps.map((s,j)=>({...s.counter!,value:200+(delta[j]??0)*i}));
  const values=[50,70+i*.025,35,30+i*.017,0,10,0,60,0,0,0,0,1,10,6,10,6,10,40,25,18,1.5,9,.72,245,186,.85];
  return {f,counters,values};
 }
 function read(x:ReturnType<typeof frame>){
  return applySnapshot(x.f,cfg,false,{plan:8,values:x.values,counters:x.counters});
 }
 return {book,cfg,plant,steps,frame,read};
}
it('configures points per product and stage, keeping the park and units intact',()=>{
 const {book,cfg,steps}=demo();
 expect(bookError(book)).toBe('');
 expect(planOf(book).filter(d=>d.productionSource)).toHaveLength(3);
 expect(steps.map(s=>s.counter?.field)).toEqual(['q101','q102','q103','q201','q202']);
 expect(stepsOf(cfg.production.plants[1]!).map(s=>s.counter?.unit)).toEqual(['米','米','米']);
 expect(productionError(cfg.production)).toBe('');
 steps[2]!.counter=steps[1]!.counter!;
 expect(productionError(cfg.production)).toContain('重复');
});
it('uses the collected final delta, never adds intermediate units or picks a different product',()=>{
 const {cfg,frame,read,plant}=demo();
 const x=frame(0),y=frame(1);
 y.counters.reverse();
 const fs=[read(x),read(y)],factory=industry(fs).factory!;
 expect(factory.products.map(p=>p.quantity)).toEqual([11,5]);
 expect(factory.selected.stages.map(s=>s.quantity)).toEqual([13,12,11]);
 expect(factory.selected.intensity).toBeCloseTo(factory.selected.kg!/11,10);
 const report=historicalReport(accumulate(fs,2)!,plant,0,{start:3600,end:3602,label:'区间'},7);
 expect(report.quantity).toBe(11);
 expect(report.note).toContain('累计');
 expect(report.intensity).toBeCloseTo(factory.selected.displayTotal!/11,8);
 cfg.production.plants[0]!.products[0]!.stages.reverse();
 expect(addPair(fs[1]!,read(frame(2)),2)).toBeNull();
 expect(industry(fs).factory!.selected.quantity).toBe(11);
});
it('refuses stale/missing, wrong unit, reset, disabled, or zero counters and preserves the other SKU',()=>{
 const {frame,read}=demo();
 for(const change of [{id:'other'},{device:'other'},{field:'q101'},{unit:'套'},{value:null},{value:199},{value:200}]){
  const y=frame(1);
  Object.assign(y.counters[2]!,change);
  const m=industry([read(frame(0)),read(y)]).factory!;
  expect(m.selected.displayIntensity).toBeNull();
  expect(m.products[1]!.quantity).toEqual(5);
 }
 const y=frame(1);y.counters.splice(2,1);
 expect(industry([read(frame(0)),read(y)]).factory!.selected.quantity).toBeNull();
});

it('allows explicit reassignment in a draft and does not fill missing readings from takt',async()=>{
 const {cfg,book,steps,read,frame}=demo();
 const {reactive}=await import('vue');
 const model=reactive(cfg),draft=reactive(book);
 const w=mount(ProductionSetup,{props:{modelValue:model,book:draft}});
 try{
  const last=steps[2]!.counter!,first=steps[0]!.counter!;
  const before=read(frame(0));
  expect(w.find('option[value="'+last.id+'"]').attributes('disabled')).toBeDefined();
  await w.get('[data-counter]').setValue('');
  await w.get('[data-step="2"]').trigger('click');
  await w.get('[data-counter]').setValue(first.id);
  await w.get('[data-step="0"]').trigger('click');
  await w.get('[data-counter]').setValue(last.id);
  const a=read(frame(0)),b=read(frame(1));
  expect(a.production!.plant.products[0]!.stages[2]!.counter?.id).toBe(first.id);
  expect(before.production!.plant.products[0]!.stages[2]!.counter?.id).toBe(last.id);
  expect(industry([before,b]).factory!.selected.quantity).toBeNull();
  const y=frame(1); y.counters[0]!.value=247;
  const measured=industry([a,read(y)]).factory!.selected;
  expect(measured.quantity).toBe(11);
  expect(measured.stages[0]!.quantity).toBe(47);
  await w.get('[data-counter]').setValue('');
  expect(industry([read(frame(0)),read(frame(1))]).factory!.selected.displayIntensity).toBeNull();
  expect(w.text()).toContain('不会用估算产量代替');
 }finally{w.unmount()}
});
it('preserves the same references on re-enrolment and ignores disabled or duplicate data',async()=>{
 const {cfg,book,read,frame}=demo();
 const frozen=JSON.stringify(cfg),ids=JSON.stringify(book);
 const w=mount(ProductionSetup,{props:{modelValue:cfg,book}});
 try{await w.get('[data-install-counters]').trigger('click')}finally{w.unmount()}
 expect(JSON.stringify(cfg)).toBe(frozen);
 expect(JSON.stringify(book)).toBe(ids);
 const a=frame(1);a.counters.push(a.counters[2]!);
 expect(read(a).production!.outputs[2]).toBeNull();
 const d=book.devices.find(x=>x.kind===13)!;
 d.points[2]!.enabled=false;
 expect(planOf(book).find(x=>x.id===d.id)!.points).toHaveLength(2);
 const period=frame(1); period.counters.splice(2,1);
 const fs=[read(frame(0)),read(period)];
 expect(()=>historicalReport(accumulate(fs,2)!,fs[0]!.production!.plant,0,{start:3600,end:3602,label:'test'},8)).toThrow(/产量/);
 expect(historicalReport(accumulate(fs,2)!,fs[0]!.production!.plant,1,{start:3600,end:3602,label:'test'},8).quantity).toBe(5);
});
