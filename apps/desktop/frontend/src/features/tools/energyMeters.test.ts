import {it,expect} from 'vitest';
import {mount} from '@vue/test-utils';
import {reactive} from 'vue';
import ProductionSetup from './ProductionSetup.vue';
import {defaults,type Frame} from './energyLab';
import {bookError,freshBook} from './deviceAccess';
import {applySnapshot} from './collector';
import {productionError,plantDefaults,stepsOf,pointsOf} from './production';
import {industry} from './industry';
import {historicalReport,accumulate,addPair} from './historyTotals';
import {installPark,installCounters,installEnergyMeters,energyOptions} from './parkSources';
import {planOf} from './mappedFeeds';
function fixture(){
 const book=freshBook(),cfg={...defaults(),gasFactor:2,production:plantDefaults()};
 installPark(book,2);installCounters(book,cfg.production,2);
 installEnergyMeters(book,cfg.production,2);
 const plant=cfg.production.plants[0]!,steps=stepsOf(plant),tags=pointsOf(plant);
 const tag=(code:string)=>tags.find(p=>p.code===code)!;
 function sample(i:number){
  const counters=[...steps.map((s,j)=>({...s.counter!,value:100+[12,9,8,6,5][j]!*i})),
   ...energyOptions(book).map(({ref})=>({...ref,value:({e101:80+.004*i,e102:5,e201:2,g103:1,a101:.5,s202:30} as Record<string,number>)[ref.field]??0}))];
  return {counters,values:[50,70+i*.03,35,30+i*.02,0,10,0,60,0,0,0,0,1,10,6,10,6,10,40,25,18,1.5,9,.72,245,186,.85],plan:7};
 }
 function read(i:number,s=sample(i)){
  const f:Frame={at:3600+i*2,session:2,v:[]};return applySnapshot(f,cfg,false,s);
 }
 return {book,cfg,plant,tag,sample,read};
}
it('meters cumulative and rate channels, distributes the remainder only and reconciles the report',()=>{
 const {book,plant,tag,cfg,sample,read}=fixture();
 expect(bookError(book)).toBe('');expect(productionError(cfg.production)).toBe('');
 expect(planOf(book).filter(d=>d.productionSource)).toHaveLength(5);
 expect(tag('E-101').meter?.field).toBe('e101');
 const y=sample(1);y.counters.reverse();
 const fs=[read(0),read(1,y)],r=industry(fs).factory!;
 const items=r.products.flatMap(p=>p.stages.flatMap(s=>s.items));
 const n=(code:string)=>items.find(item=>item.code===code)!.amount;
 expect(n('E-101')).toBeCloseTo(.004,10);
 expect(n('E-102')).toBeCloseTo(5/1800,10);
 expect(n('A-101')).toBeCloseTo(.5/30,10);
 expect(n('G-103')).toBeCloseTo(1/1800,10);
 expect(n('S-202')).toBeCloseTo(30/1800,10);
 const residual=.02-9/1800-.004-5/1800;
 expect(n('E-103')).toBeCloseTo(residual*4/9,10);
 expect(n('E-201')).toBeCloseTo(residual*5/9,10);
 expect(items.filter(x=>x.kind==='electric').reduce((s,x)=>s+x.amount!,0)).toBeCloseTo(.015,10);
 expect(r.products[0]!.quantity).toBe(8);
 expect(r.products[1]!.quantity).toBe(5);
 const stats=accumulate(fs,2)!;
 for (const i of [0,1]){
  const rep=historicalReport(stats,plant,i,{start:3600,end:3602,label:'验证'},10);
  expect(rep.intensity).toBeCloseTo(r.products[i]!.displayIntensity!,9);
  expect(JSON.stringify(rep)).toContain('独立');
  expect(rep.note).toContain('独立计量');
  expect(rep.note).toContain('按额定值分摊');
 }
});
it('custom weights and same-unit output shares use period quantities, never a second share of the header',()=>{
 const {plant,tag,read,cfg}=fixture();
 plant.allocation={electric:'weight'};tag('E-103').weight=1;tag('E-201').weight=3;
 const x=read(0),a=industry([x,read(1)]).factory!;
 expect(a.products[1]!.stages[0]!.items[0]!.fraction).toBe(.75);
 const rep=historicalReport(accumulate([x,read(1)],2)!,plant,1,{start:3600,end:3602,label:'权重'},10);
 expect(rep.note).toContain('按自定义权重分摊');
 expect(rep.note).not.toContain('额定');
 expect(JSON.stringify(rep.sections)).toContain('75%');
 plant.allocation.electric='quantity';
 expect(productionError(cfg.production)).toContain('单位');
 const first=tag('E-102'),other=tag('E-201');
 other.source='direct';other.meter=first.meter!;delete first.meter;first.source='branch';
 expect(productionError(cfg.production)).toBe('');
 expect(addPair(x,read(1),2)).toBeNull();
 const fs=[read(0),read(1),read(2)];
 const b=industry(fs).factory!;
 expect(b.selected.stages[1]!.items[0]!.fraction).toBeCloseTo(9/17);
 expect(historicalReport(accumulate(fs,2)!,plant,0,{start:3600,end:3604,label:'验证'},11).intensity).toBeCloseTo(b.selected.displayIntensity!,9);
});
it('does not reassign missing, swapped, reset, mismatched, or excessive metered consumption',()=>{
 const {tag,sample,read,cfg}=fixture();
 for(const change of [{value:79},{id:'changed'},{device:'other'},{unit:'kW'},{field:'e102'},{value:82}]){
  const y=sample(1);
  Object.assign(y.counters.find(c=>c.field==='e101')!,change);
  const fs=[read(0),read(1,y)],r=industry(fs).factory!;
  expect(r.selected.displayIntensity).toBeNull();
  expect(r.products[1]!.stages[0]!.items[0]!.amount).toBeNull();
  expect(()=>historicalReport(accumulate(fs,2)!,fs[0]!.production!.plant,0,{start:3600,end:3602,label:''},9)).toThrow();
 }
 const y=sample(1);y.counters.find(c=>c.field==='e101')!.value=80;
 expect(industry([read(0),read(1,y)]).factory!.selected.stages[0]!.items[0]!.amount).toBe(0);
 const p=tag('E-102');p.meter=tag('E-101').meter!;
 expect(productionError(cfg.production)).toContain('重复');
});
it('allows manual binding in the production form, blocks duplicate use and preserves operator edits',async()=>{
 const v=fixture(),cfg=reactive(v.cfg),book=reactive(v.book);
 const w=mount(ProductionSetup,{props:{modelValue:cfg,book}});
 try{
  const p=v.tag('E-101'),m=v.tag('E-102').meter!;
  expect(w.find('[data-energy-meter] option[value="'+m.id+'"]').attributes('disabled')).toBeDefined();
  await w.get('[data-source]').setValue('branch');
  expect(p.meter).toBeUndefined();
  await w.get('[data-allocation]').setValue('weight');
  await w.get('[data-weight]').setValue('7');
  expect(v.plant.allocation?.electric).toBe('weight');
  expect(p.weight).toBe(7);
  await w.get('[data-install-energy]').trigger('click');
  expect(p.source).toBe('branch');
  await w.get('[data-source]').setValue('direct');
  await w.get('[data-energy-meter]').setValue(energyOptions(v.book).find(x=>x.ref.field==='e201')!.ref.id);
  expect(v.tag('E-101').meter?.field).toBe('e201');
 }finally{w.unmount()}
});
