import {it,expect} from 'vitest';
import {plantDefaults,takeProduction} from './production';
import {simulate} from './industry';
import {createLab,sampleKey,type Frame} from './energyLab';
import {createFootprintReport,reportName} from './footprintReport';
import {accumulate,addPair,periodOf,historicalReport,mergeStats} from './historyTotals';
function run(at:number,count=241){
 const cfg=plantDefaults();
 return Array.from({length:count},(_,i)=>{
  const f:Frame={at:at+2*i,session:1,gap:i===0,v:[50,70+i*.025,35,30+i*.017,0,10,(-1)**i*2,60,0,0,0,0,1,10,6,10,6,10]};
  f.process={...simulate(f,2),gas:40,boiler:25,fire:15,steam:250,air:1.5,compressor:9};
  f.production=takeProduction(f,cfg);return f;
 });
}
const year=periodOf.bind(null,'year'),ms=(x:string)=>new Date(x).getTime()/1000;
it('selects local civil day, month, leap year, year crossing and custom time',()=>{
 expect(periodOf('day','2024-02-29').end).toBe(ms('2024-03-01T00:00'));
 expect(periodOf('month','2024-12').end).toBe(ms('2025-01-01T00:00'));
 expect(year('2024').end-year('2024').start).toBe(366*86400);
 expect(periodOf('custom','2024-12-31T23:59:00','2025-01-01T00:01:00').end).toBe(year('2025').start+60);
 expect(()=>periodOf('day','2025-02-29')).toThrow();
 expect(()=>periodOf('custom','2024-01-01T12:00','2024-01-01T11:30')).toThrow();
});
it('retains over 180 frames with the same energy, output and five totals as the board',()=>{
 const fs=run(year('2024').start),v=fs[0]!.production!.plant;
 const full=createFootprintReport(fs,v.name,v.products[0]!.name,2);
 const a=accumulate(fs.slice(0,97),2)!,b=accumulate(fs.slice(96),2)!;
 const r=historicalReport(mergeStats(a,b),v,0,year('2024'),1);
 expect(r.count).toBe(241);expect(r.quantity).toBe(full.quantity);expect(r.covered).toBe(480);
 expect(r.intensity).toBeCloseTo(full.intensity,10);expect(r.parts.map(x=>x.kg)).toEqual(full.parts.map(x=>expect.closeTo(x.kg,9)));
 expect(r.quality).toContain('部分覆盖');
});
it('does not bridge gaps, duplicate boundary output or average the individual intensities',()=>{
 const fs=run(year('2025').start-120,121),v=fs[0]!.production!.plant;
 const dec=accumulate(fs.slice(0,61),2)!,jan=accumulate(fs.slice(60),2)!;
 expect(mergeStats(dec,jan).outputs).toEqual(accumulate(fs,2)!.outputs);
 const g=run(year('2025').start+3600,25);
 expect(addPair(fs.at(-1)!,g[0]!,2)).toBeNull();
 const m=mergeStats(jan,accumulate(g,2)!);
 const r=historicalReport(m,v,0,year('2025'),1);
 expect(r.covered).toBe(168);expect(r.quantity).toBe(42);expect(r.count).toBe(86);expect(r.quality).toContain('2 段');
 expect(r.intensity).toBeCloseTo(r.total/42,12);
});
it('rejects mismatched measurement configurations, sessions and missing boundaries',()=>{
 const fs=run(year('2025').start,25),a=fs[0]!,b=fs[1]!;
 expect(addPair(a,{...b,gap:true},2)).toBeNull();
 expect(addPair(a,{...b,session:5},2)).toBeNull();
 expect(addPair(a,{...b,at:a.at+30},2)).toBeNull();
 b.production!.plant.name='变化';expect(addPair(a,b,2)).toBeNull();
 b.production!.plant.name=a.production!.plant.name;
 b.production!.points[0]=null;
 expect(()=>historicalReport(accumulate(fs,2)!,a.production!.plant,0,year('2025'),1)).toThrow();
});
it('will not spread production or interpolate a missing midnight reading',()=>{
 const cut=year('2026').start,fs=run(cut-11,12);
 const x=accumulate(fs.filter(f=>f.at<=cut),2)!,y=accumulate(fs.filter(f=>f.at>=cut),2)!;
 expect(x.covered+y.covered).toBe(20);expect(accumulate(fs,2)!.covered).toBe(22);
 expect(x.last).toBe(cut-1);expect(y.first).toBe(cut+1);
});

it('stops without advancing the cache or publishing success when the history transaction fails',async()=>{
 localStorage.removeItem(sampleKey);
 const time=Math.floor(Date.now()/1000);
 const words=[0x5948,1,0,10,time>>>16,time&65535,...Array(36).fill(0)];
 const lab=createLab(async()=>words,async entries=>{if(entries.length)throw Error('database full')});
 await lab.start();
 try{
  expect(lab.active.value).toBe(false);expect(lab.latest.value).toBeUndefined();
  expect(localStorage.getItem(sampleKey)).toBeNull();expect(lab.issue.value).toContain('读数保存失败');
 }finally{lab.stop()}
});

it('keeps every day digit in the export filename within the label limit',()=>{
 const fs=run(ms('2026-12-18T07:00'));
 const daily=historicalReport(accumulate(fs,2)!,fs[0]!.production!.plant,0,periodOf('day','2026-12-18'),1);
 for(const format of ['docx','pdf'] as const)expect(reportName(daily,format)).toContain('2026-12-18');
});
