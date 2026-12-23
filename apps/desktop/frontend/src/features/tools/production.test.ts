import {expect,it} from 'vitest';
import {plantDefaults,productionError,takeProduction,validBatch,type Routing} from './production';
import {type Frame} from './energyLab';
import {simulate,industry} from './industry';

function route():Routing{
 const r=plantDefaults();
 const p=r.plants[0]!.products[0]!;
 // Preserve the original three-stage snapshot for backward-compatibility tests.
 delete p.life;
 r.plants[0]!.products=[p];p.stages=p.stages.slice(0,2);
 for (const [i,s] of p.stages.entries()){
  s.machines=[{name:'工装'+i,points:[{code:'M'+i,kind:i?'gas':'electric',source:'branch',rating:10}]}];
 }
 return r;
}
function frame(at:number,r=route()):Frame{
 const f:Frame={at,session:1,v:[36,at/100,25,at*.007,0,0,0,60,0,0,0,0,1,10,6,10,6,10]};
 f.process={...simulate(f,2),gas:6,boiler:3,fire:3,steam:30,air:1,compressor:3};
 f.production=takeProduction(f,r);
 f.production.points=[18,1.8]; f.production.outputs=[at,Math.floor(at/2)];
 return f;
}
it('uses the energy meters, interval and last good-output meter, not a fixed allocation',()=>{
 const f=frame(100),g=frame(110);
 const out=industry([f,g]).factory!;
 const a=out.selected!;
 expect(a.stages[0]!.kg).toBeCloseTo(.025);
 expect(a.stages[1]!.kg).toBeCloseTo(.01);
 expect(a.stages[0]!.quantity).toBe(10);
 expect(a.quantity).toBe(5);
 expect(a.intensity).toBeCloseTo(.007);
 g.production!.points[0]=0;
 expect(industry([f,g]).factory!.selected!.intensity).toBeCloseTo(.0045);
 expect(validBatch(g.production!)).toBe(true);
});
it('does not reassign history, bridge gaps, ignore counter reset or divide by zero',()=>{
 const f=frame(100),g=frame(110);
 const r=route(),original=r.plants[0]!.name;
 const first=frame(100,r);
 r.plants[0]!.name='另一工厂';
 expect(first.production!.plant.name).toBe(original);
 for(const changed of [{...g,gap:true},frame(110,r),{...g,session:2}]){
  expect(industry([f,changed]).factory!.selected!.intensity).toBeNull();
 }
 for(const x of [null,0,50]){g.production!.outputs[1]=x;expect(industry([f,g]).factory!.selected!.intensity).toBeNull()}
 g.production!.outputs[1]=55;g.production!.points[0]=null;
 expect(industry([f,g]).factory!.selected!.intensity).toBeNull();
 g.production!.points[0]=60;
 expect(industry([f,g]).factory!.selected!.issue).toMatch(/超过/);
});
it('validates every assignment, including case-normalized point IDs and source overlap',()=>{
 const r=route(),p=r.plants[0]!.products[0]!,d=p.stages[1]!.machines[0]!.points[0]!;
 expect(productionError(plantDefaults())).toBe('');
 d.code=' m0 ';expect(productionError(r)).toMatch(/重复/);
 d.code='M3';d.kind='electric';d.source='main';expect(productionError(r)).toMatch(/总表/);
 d.source='branch';p.stages[0]!.cycle=0;expect(productionError(r)).toBeTruthy();
});
it('allocates supplied steam and air once, without altering purchased energy or gas',()=>{
 const r=route();
 const s=r.plants[0]!.products[0]!.stages;
 s[0]!.machines[0]!.points=[{kind:'air',source:'main',code:'A',rating:1}];
 s[1]!.machines[0]!.points=[{kind:'steam',source:'main',code:'S',rating:1}];
 const out=industry([frame(100,r),frame(110,r)]);
 expect(out.factory!.selected!.kg).toBeCloseTo((3*.5+3*2)/360);
 expect(out.total).toBeCloseTo((36*.5+6*2)/360);
 expect(out.factory!.kg!+out.remaining!).toBeCloseTo(out.total!);
});
it('suppresses electricity claims when the source meter cannot cover the workshop',()=>{
 const a=frame(100),b=frame(110);
 b.v[3]=a.v[3]!+.2;
 const output=industry([a,b]);
 expect(output.factory!.selected.issue).toMatch(/车间用电/);
 expect(output.factory!.selected.intensity).toBeNull();
 expect(output.total).toBeCloseTo(.05+6*2/360);
});
it('keeps the other product when one meter is missing and reads different output units',()=>{
 const r=plantDefaults();
 // Fixture supplies only 30 kg/h of steam and 3 Nm³/h of direct gas.
 // First check the deliberately oversized demo branches, then size them for this plant.
 const build=()=>[100,102,104,106,108,110].map(at=>{
  const f=frame(at);
  f.production=takeProduction(f,r);
  return f;
 });
 expect(industry(build(),1).factory!.selected.issue).toMatch(/超过/);
 r.plants[0]!.products[1]!.stages[1]!.machines[0]!.points[0]!.rating=20;
 r.plants[0]!.products[0]!.stages[2]!.machines[0]!.points[0]!.rating=2;
 const frames=build();
 expect(industry(frames).factory!.kg).toBeGreaterThan(0);
 frames[1]!.production!.points[0]=null;
 const a=industry(frames).factory!,b=industry(frames,1).factory!;
 expect(a.kg).toBeNull();
 expect(a.selected.intensity).toBeNull();
 expect(b.selected.unit).toBe('套');
 expect(b.selected.intensity).toBeGreaterThan(0);
});

it('uses final accepted quantity for each input and converts kg to tonnes once per leg',()=>{
 const r=route(),p=r.plants[0]!.products[0]!;
 p.supply={target:5,materials:[
  {name:'钢',kgPerUnit:2,factor:1.5,legs:[{mode:'rail',km:400,factor:.02},{mode:'road',km:100,factor:.1}]},
  {name:'涂料',kgPerUnit:.1,factor:2,legs:[]}
 ],dispatch:{kgPerUnit:1.9,legs:[{mode:'ship',km:1000,factor:.01}]}};
 const frames=[frame(100,r),frame(110,r)],a=industry(frames),selected=a.factory!.selected;
 expect(selected.supply?.materials).toHaveLength(2);
 expect(selected.supply?.materialKg).toBeCloseTo(16,9);
 expect(selected.supply?.legs.map(l=>l.tonKm)).toEqual([4,1,9.5]);
 expect(selected.supply?.transportKg).toBeCloseTo(.275,9);
 expect(selected.kg).toBeCloseTo(.035,9);
 expect(selected.supply?.total).toBeCloseTo(16.31,9);
 expect(a.intensity).toBeCloseTo(3.262,9);
 expect(a.total).toBeCloseTo(.05+6*2/360,9);
 expect(a.foot!+a.remaining!).toBeCloseTo(a.total!,9);
 p.supply.materials[0]!.kgPerUnit=8;
 expect(industry(frames).intensity).toBeCloseTo(3.262,9);
 expect(industry([frames[0]!,frame(110,r)]).intensity).toBeNull();
 delete p.supply;
 const old=industry([frame(100,r),frame(110,r)]);
 expect(old.factory!.selected.supply).toBeNull();
 expect(old.intensity).toBeCloseTo(.007,9);
});
it('keeps product quantities and factors isolated and missing totals unknown',()=>{
 const r=route(),p=r.plants[0]!.products[0]!;
 const f=frame(100,r),g=frame(110,r);
 expect(p.supply?.materials.length).toBeGreaterThan(0);
 expect(industry([f,g]).factory!.selected.supply?.total).toBeGreaterThan(.035);
 g.production!.outputs[1]=50;
 expect(industry([f,g]).factory!.selected.supply?.total).toBeNull();
 g.production!.outputs[1]=55;g.production!.points[0]=null;
 const missing=industry([f,g]);
 expect(missing.factory!.selected.supply?.materialKg).toBeGreaterThan(0);
 expect(missing.factory!.selected.supply?.total).toBeNull();
 expect(missing.intensity).toBeNull();
 const material=p.supply!.materials[0]!,leg=material.legs[0]!;
 leg.km=-2;expect(productionError(r)).toMatch(/里程|距离/);
 leg.km=2;leg.factor=NaN;expect(productionError(r)).toMatch(/因子/);
 leg.factor=.1;material.kgPerUnit=0;expect(productionError(r)).toMatch(/用量/);
 material.kgPerUnit=1;material.legs=[];expect(productionError(r)).toBe('');
 p.supply!.materials=[];expect(productionError(r)).toMatch(/原料|原材料/);
});

it('requires explicit valid transport and never infers shipping weight from materials',()=>{
 const r=route(),p=r.plants[0]!.products[0]!,s=p.supply!;
 s.materials.forEach(m=>m.legs=[]);
 const a=industry([frame(100,r),frame(110,r)]).factory!.selected;
 expect(a.supply?.transportKg).toBe(0);
 expect(a.supply?.total).toBeCloseTo(.035+5*(.102*1.85+.006*3.5),9);
 s.dispatch={kgPerUnit:0,legs:[]};
 expect(productionError(r)).toMatch(/重量/);
 s.dispatch.kgPerUnit=.07;expect(productionError(r)).toMatch(/运输段/);
 s.dispatch.legs.push({mode:'air',km:20,factor:.6});
 expect(productionError(r)).toBe('');
 const b=industry([frame(100,r),frame(110,r)]).factory!.selected;
 expect(b.supply?.transportKg).toBeCloseTo(.07*5/1000*20*.6,10);
 expect(b.supply?.materials[0]?.mass).toBeCloseTo(.102*5,8);
 expect(b.supply?.total).not.toEqual(a.supply?.total);
});

it('adds lifetime energy per accepted product and routes end mass once, not per year',()=>{
 const r=route(),p=r.plants[0]!.products[0]!;
 p.supply={target:1,materials:[{name:'材料',kgPerUnit:1,factor:1,legs:[{mode:'road',factor:.1,km:100}]}]};
 p.life={years:2.5,target:12,energy:[{name:'运行',kind:'power',annual:4,factor:.5},{name:'保养',kind:'gas',annual:1,factor:2}],
  mass:.8,paths:[{kind:'recycle',share:75,factor:.3},{kind:'landfill',share:25,factor:.1}]};
 const fs=[frame(100,r),frame(110,r)];
 const data=industry(fs),v=data.factory!.selected;
 expect(v.quantity).toBe(5);
 expect(v.life?.energy.map(i=>i.amount)).toEqual([50,12.5]);
 expect(v.life?.useKg).toBeCloseTo(50,9);
 expect(v.life?.paths.map(i=>i.mass)).toEqual([3,1]);
 expect(v.life?.endKg).toBeCloseTo(1,9);
 expect(v.life?.total).toBeCloseTo(56.085,9);
 expect(data.intensity).toBeCloseTo(11.217,9);
 expect(v.displayTarget).toBe(12);
 expect(data.total).toBeCloseTo(.05+6*2/360,9);
 expect(data.foot!+data.remaining!).toBeCloseTo(data.total!,9);
 p.life.years=20;p.life.paths[0]!.factor=99;
 expect(industry(fs).intensity).toBeCloseTo(11.217,9);
 expect(industry([fs[0]!,frame(110,r)]).intensity).toBeNull();
 delete p.life;
 const old=industry([frame(100,r),frame(110,r)]);
 expect(old.factory!.selected.life).toBeNull();
 expect(old.intensity).toBeCloseTo(1.017,9);
});
it('requires 100 percent disposition, explicit non-consuming use, and a complete boundary',()=>{
 const r=route(),p=r.plants[0]!.products[0]!;
 p.life={years:5,target:2,mass:.05,energy:[],paths:[{kind:'reuse',share:99.9,factor:.3}]};
 expect(productionError(r)).toMatch(/100/);
 const path=p.life.paths[0]!;
 path.share=100;expect(productionError(r)).toBe('');
 const read=()=>industry([frame(100,r),frame(110,r)]).factory!.selected;
 expect(read().life?.useKg).toBe(0);expect(read().life?.endKg).toBeCloseTo(.075,8);
 path.share=60;p.life.paths.push({...path,share:40});expect(productionError(r)).toMatch(/重复/);
 p.life.paths[1]!.kind='burn';p.life.paths[1]!.share=45;expect(productionError(r)).toMatch(/100/);
 p.life.paths[1]!.share=40;path.factor=-1;expect(productionError(r)).toMatch(/因子/);
 path.factor=.3;p.life.years=0;expect(productionError(r)).toMatch(/寿命/);
 p.life.years=1;p.life.mass=0;expect(productionError(r)).toMatch(/重量/);
 p.life.mass=1;p.life.energy.push({name:'运行',kind:'power',annual:NaN,factor:.5});
 expect(productionError(r)).toMatch(/能耗/);
 p.life.energy=[];delete p.supply;
 expect(read().displayIntensity).toBeNull();
 expect(read().life?.total).toBeNull();
});
it('does not give a whole-life result for a counter gap, no output or missing energy',()=>{
 const r=plantDefaults(),p=r.plants[0]!.products[0]!;
 const old=route();old.plants[0]!.products[0]!.life=p.life!;
 const a=frame(100,old),b=frame(110,old);
 b.production!.outputs[1]=50;
 expect(industry([a,b]).factory!.selected.life?.total).toBeNull();
 b.production!.outputs[1]=55;b.production!.points[1]=null;
 expect(industry([a,b]).factory!.selected.life?.total).toBeNull();
 expect(industry([a,{...b,gap:true}]).factory!.selected.life?.useKg).toBeNull();
});
