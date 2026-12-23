import {it,expect} from 'vitest';
import {plantDefaults,takeProduction} from './production';
import type {Frame} from './energyLab';
import {simulate,industry} from './industry';
import {reportPeriods,createFootprintReport,reportName} from './footprintReport';
function samples(active=0,at=1700000000){
 const r=plantDefaults();r.active=active;
 return Array.from({length:14},(_,i)=>{
  const t=at+i*2;
  const f:Frame={at:t,session:1,v:[50,70+i*.025,35,30+i*.017,0,10,0,60,0,0,0,0,1,10,6,10,6,10]};
  f.process={...simulate(f,2),gas:40,boiler:25,fire:15,steam:250,air:1.5,compressor:9};
  f.production=takeProduction(f,r);return f;
 });
}
it('separates sampled enterprises, changes of routing, gaps, clock breaks and resets',()=>{
 const a=samples(),b=samples(1,1700000028);a[3]!.gap=true;
 a[6]!.production!.plant.products[0]!.name='已改';
 b[3]!.session=2;b[7]!.at+=10;
 const parts=reportPeriods([...a,...b],2);
 expect(parts[0]!.plant.name).toBe('轻纺二厂');
 expect(parts.at(-1)!.plant.name).toBe('智造一厂');
 for(const w of parts)expect(w.frames.every((v,i,fs)=>!i||(!v.gap&&v.at>fs[i-1]!.at&&v.at-fs[i-1]!.at<=4&&v.session===fs[0]!.session&&JSON.stringify(v.production!.plant)===JSON.stringify(w.plant)))).toBe(true);
 expect(()=>createFootprintReport(a,'智造一厂','精密壳体',2)).toThrow();
});
it('uses the exact sub-period and product, retaining the five totals, scope and analysis',()=>{
 const fs=samples().slice(2,12), plant=fs[0]!.production!.plant;
 for(const [i,p] of plant.products.entries()){
  const m=createFootprintReport(fs,plant.name,p.name,2);
  const v=industry(fs,i).factory!.selected;
  expect(m.quantity).toBe(v.quantity);expect(m.intensity).toEqual(v.displayIntensity);
  expect(m.parts.map(s=>s.name)).toEqual(['原材料','运输','生产工艺','产品使用','报废回收']);
  expect(m.parts.reduce((s,k)=>s+k.kg,0)).toBeCloseTo(v.displayTotal!,10);
  expect(m.parts.reduce((s,k)=>s+k.percent,0)).toBeCloseTo(100,8);
  expect(m.parts[3]!.kg).toBeCloseTo(i?0:m.quantity*.072);
  expect(m.parts[4]!.kg).toBeCloseTo(i?m.quantity*.043*(.35*.32+.65*1.1):m.quantity*.02842);
  expect(m.start).toBe(fs[0]!.at);expect(m.end).toBe(fs.at(-1)!.at);
  expect(m.sections).toHaveLength(5);
  expect(reportName(m,'pdf')).toMatch(/\.pdf$/);
 }
});
it('never substitutes the first product or a different enterprise, nor missing or discontinuous samples',()=>{
 const fs=samples();const run=(xs:Frame[])=>createFootprintReport(xs,'智造一厂','精密壳体',2);
 expect(()=>createFootprintReport(fs,'轻纺二厂','染整面料',2)).toThrow();
 expect(()=>createFootprintReport(fs,'智造一厂','未知',2)).toThrow();
 expect(()=>run(fs.slice(0,1))).toThrow();
 expect(()=>run(fs.slice(0,2))).toThrow();
 const frozen=run(fs),before=JSON.stringify(frozen);
 fs[4]!.production!.points[0]=null;
 expect(()=>run(fs)).toThrow();
 fs.at(-1)!.production!.plant.name='其他企业';
 expect(JSON.stringify(frozen)).toEqual(before);
});
it('rejects partial old stages and missing final output instead of estimating missing data as zero',()=>{
 for(const key of ['supply','life'] as const){
  const a=samples();for(const f of a)delete f.production!.plant.products[0]![key];
  expect(()=>createFootprintReport(a,'智造一厂','精密壳体',2)).toThrow();
 }
 const a=samples(1);a[4]!.production!.outputs[2]=0;
 expect(()=>createFootprintReport(a,'轻纺二厂','染整面料',2)).toThrow();
});
it('supports a second enterprise with several energy carriers and unique safe filenames',()=>{
 const fs=samples(1);for(const f of fs)f.production!.plant.name='示例/工厂:二';
 const r=createFootprintReport(fs,'示例/工厂:二','染整面料',2);
 expect(r.parts[3]!.kg).toBeCloseTo(r.quantity*3*(.09*.5+.003*2));
 expect(reportName(r,'docx')).not.toMatch(/[\\/:*?"<>|]/);
 expect(r.sections[3]!.rows).toHaveLength(2);
});
