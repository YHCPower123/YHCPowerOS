import {it,expect} from 'vitest';
import {defaults,validConfig,type Frame} from './energyLab';
import {historicalReport,accumulate,mergeStats,periodOf} from './historyTotals';
import {plantDefaults,takeProduction} from './production';
import {simulate} from './industry';
import {intervals,mergeInterval} from './rollup';
import {metric,compare,comparisonRanges,slices} from './intensity';
function series(n=61,at=3600){
 const r=plantDefaults();
 return Array.from({length:n},(_,i)=>{
  const f:Frame={at:at+i*2,session:1,v:[50,70+i*.025,35,30+i*.017,0,10,(-1)**i*2,60,0,0,0,0,1,10,6,10,6,10]};
  f.process={...simulate(f,2),metered:1,gas:40,boiler:25,fire:15,steam:250,air:1.5,compressor:9};
  f.production=takeProduction(f,r);
  return f;
 });
}
it('supports all nine storage clocks, keeps sampling independent and reads old preferences',()=>{
 expect(intervals).toEqual([1,5,15,30,60,300,900,1800,3600]);
 for(const archiveSeconds of intervals)expect(validConfig({...defaults(),archiveSeconds})).toBe(true);
 expect(validConfig({...defaults(),archiveSeconds:17})).toBe(false);
 const old=defaults();delete old.archiveSeconds;expect(validConfig(old)).toBe(true);
 expect(validConfig({...old,seconds:1})).toBe(true);
});
it('compacts adjacent contributions without dropping pulses, integrals or crossing resets',()=>{
 const frames=series(),whole=accumulate(frames,2)!;
 for(const size of intervals){
  const parts:typeof whole[]=[];
  for(let i=1;i<frames.length;i++){
   const x=accumulate(frames.slice(i-1,i+1),2)!;
   const out=mergeInterval(parts.at(-1),x,size);
   if(out===x)parts.push(x);else parts[parts.length-1]=out;
  }
  if(size===60)expect(parts).toHaveLength(2);
  if(size===1)expect(parts).toHaveLength(60);
  const m=parts.reduce(mergeStats);
  expect(m.outputs).toEqual(whole.outputs);expect(m.covered).toBe(120);
  m.rates.forEach((x,i)=>expect(x).toBeCloseTo(whole.rates[i]!,9));
 }
 const a=accumulate(frames.slice(0,4),2)!,b=accumulate(frames.slice(5,8),2)!;
 expect(mergeInterval(a,b,60)).toBe(b);
});
it('computes stage and product ratios from summed amounts and the correct output, independent of report overhead',()=>{
 const fs=series(),plant=fs[0]!.production!.plant,t=accumulate(fs,2)!;
 const report=historicalReport(t,plant,0,{start:t.first,end:t.last,label:''},1);
 const p=metric(t,plant,0,-1,'electric')!,s=metric(t,plant,0,0,'air')!;
 expect(p.quantity).toBe(t.outputs[2]);expect(s.quantity).toBe(t.outputs[0]);
 expect(p.carbon).toBeCloseTo(report.parts[2]!.kg/p.quantity!,9);
 expect(s.energy).toBeCloseTo(3/s.quantity!,10);
 expect(metric(t,plant,0,1,'steam')!.energy).toBeNull();
 expect(metric({...t,outputs:[3,4,0,2,1]},plant,0,-1,'electric')!.carbon).toBeNull();
 expect(metric(t,plant,1,-1,'steam')!.quantity).toBe(t.outputs[4]);
 expect(compare(3,2)).toBeCloseTo(50);expect(compare(3,0)).toBeNull();expect(compare(null,1)).toBeNull();
});
it('uses civil periods and same elapsed position, with no fabricated leap day',()=>{
 const d=periodOf('day','2024-02-29'),m=periodOf('month','2025-03'),y=periodOf('year','2026');
 expect(comparisonRanges('day',d).year).toBeNull();
 expect(comparisonRanges('month',m).prior).toMatchObject({start:periodOf('month','2025-02').start,end:m.start});
 expect(comparisonRanges('year',y).year).toMatchObject({start:periodOf('year','2025').start,end:y.start});
 expect(comparisonRanges('custom',{...d,end:d.start+600}).prior).toMatchObject({start:d.start-600,end:d.start});
 expect(slices('month',m).length).toBe(31);expect(slices('year',y).length).toBe(12);
 expect(slices('day',d).length).toBe(24);
 expect(comparisonRanges('day',d,d.start+3600).prior!.end).toBe(d.start-86400+3600);
});
