import {it,expect} from 'vitest';
import {defaults,type Frame} from './energyLab';
import {applySnapshot} from './collector';
import {industry,validProcess} from './industry';
import {accumulate,addPair,historicalReport} from './historyTotals';
import {plantDefaults} from './production';
import {freshBook,bookError,readBook,bookKey} from './deviceAccess';
import {installPark} from './parkSources';
import {planOf} from './mappedFeeds';

const rates=[40,25,18,1.5,9,.72,245,186,.85];
function frames(tags:(number|null)[]=rates,plan=3){
 const cfg={...defaults(),production:plantDefaults(),gasFactor:2};
 return Array.from({length:31},(_,i)=>{
  const f:Frame={at:3600+i*2,session:2,v:[]};
  return applySnapshot(f,cfg,false,{plan,values:[50,70+i*.025,35,30+i*.017,0,10,0,60,0,0,0,0,1,10,6,10,6,10,...tags]});
 });
}
it('preserves old sources, requires explicit enrollment and keeps utility mappings stable',()=>{
 const b=freshBook();installPark(b,2);
 const ids=b.park!.slice(0,9);
 b.park=ids.slice();b.devices=b.devices.filter(d=>d.kind<9);
 localStorage.setItem(bookKey,JSON.stringify(b));
 try{
  const upgraded=readBook();
  expect(upgraded.park).toEqual([...ids,'','','']);
  expect(planOf(upgraded)[0]).toHaveProperty('parkSchema',2);
  installPark(upgraded,2);
  expect(bookError(upgraded)).toBe('');
  expect(upgraded.park!.slice(0,9)).toEqual(ids);
 }finally{localStorage.removeItem(bookKey)}
});
it('computes from stored flow, compressor and boiler readings, including the archived calculation',()=>{
 const fs=frames(),m=industry(fs);
 expect(validProcess(fs[0]!.process!)).toBe(true);
 expect(m.gas).toBeCloseTo(40/60,9);expect(m.fire).toBeCloseTo(.25,9);
 expect(m.air).toBeCloseTo(1.5,9);expect(m.steam).toBeCloseTo(245/60,9);
 expect(m.compression).toBeCloseTo(.15,9);
 const products=m.factory!.products;
 const items=products.flatMap(p=>p.stages.flatMap(s=>s.items));
 const gas=items.find(pt=>pt.kind==='gas')!,steam=items.find(pt=>pt.kind==='steam')!;
 expect(gas.kg).toBeCloseTo(.5,9);
 expect(steam.kg).toBeCloseTo(25*2/60,9);
 expect(m.factory!.kg).toBeCloseTo(m.direct!+m.grid!*.51/.75,7);
 const stats=accumulate(fs,2)!;
 const report=historicalReport(stats,fs[0]!.production!.plant,0,{start:3600,end:3660,label:'采集测试'},1);
 expect(report.note).toContain('额定');
 expect(report.parts[2]!.kg).toBeCloseTo(products[0]!.kg!,8);
 const changed=industry(frames([50,...rates.slice(1)]));
 expect(changed.factory!.selected.kg!-products[0]!.kg!).toBeCloseTo(10*2/60,9);
});
it('missing channels and contradictory branches never create substitutes',()=>{
 for(const j of [0,1,3,4,6]){
  const fs=frames(rates.map((v,i)=>i===j?null:v));
  expect(validProcess(fs[0]!.process!)).toBe(true);
  expect(industry(fs).factory!.kg).toBeNull();
 }
 const inconsistent=industry(frames([20,...rates.slice(1)]));
 expect(inconsistent.gas).toBeCloseTo(20/60);
 expect(inconsistent.fire).toBeNull();expect(inconsistent.factory!.kg).toBeNull();
 expect(addPair(frames()[0]!,frames(rates,4)[1]!,2)).toBeNull();
});
