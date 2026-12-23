import {describe,expect,it} from 'vitest';
import * as XLSX from 'xlsx';
import {periodSet,change,analyseTime,timeBook,windowRequest,rollingPair,type QuerySpec} from './timeCompare';
import {stampLocal,type Selection} from './pointHistory';
import type {ComparedPage} from './pointComparison';
const at=(s:string)=>+new Date(s)/1000;
const now=at('2026-04-02T12:00:00');
const p:Selection={plan:13,device:'d1',name:'仿真进线',protocol:'MQTT',start:0,end:0,
 point:{id:'p1',code:'001',name:'购电功率',mode:'rate',unit:'kW',sampleSeconds:1,archiveSeconds:5,scale:.1,offset:0}};
const q=(mode:QuerySpec['mode'],value:string):QuerySpec=>({mode,value,until:'',base:''});
const data=(pick:Selection,cuts:number[],n:number):ComparedPage=>({
 device:pick.device,point:pick.point.id,windows:cuts.length-1,unassigned:[0,0],
 buckets:cuts.slice(1).map((end,i)=>{const seconds=end-cuts[i]!;return [seconds*n,seconds,0,0,1]}),trend:[]});
describe('单点跨期对比',()=>{
 it('同日上年、前一日分别按本地时钟，未结束的日按同一时刻截止',()=>{
  const set=periodSet(q('day','2026-04-02'),now);
  expect(set.map(x=>x&&stampLocal(x.end))).toEqual(['2026-04-02 12:00:00','2025-04-02 12:00:00','2026-04-01 12:00:00']);
  expect(periodSet(q('day','2024-02-29'),now)[1]).toBeNull();
  expect(periodSet(q('day','2025-01-01'),now)[2]?.start).toBe(at('2024-12-31T00:00:00'));
 });
 it('自然月按真实天数，年以月划分，年环比和同比复用上年',()=>{
  const m=periodSet(q('month','2024-03'),now);
  expect(m.map(r=>r&&r.cuts.length-1)).toEqual([31,31,29]);
  const y=periodSet(q('year','2025'),now);
  expect(y[0].cuts).toHaveLength(13);expect(y[1]).toEqual(y[2]);
  expect(y[1]?.end).toBe(y[0].start);
  const leap=periodSet(q('year','2024'),at('2024-02-29T17:00:00'));
  expect(stampLocal(leap[1]!.end)).toBe('2023-03-01 00:00:00');
 });
 it('自定义允许指定任意基准起点，按等长同序分段，拒绝越界和未来时刻',()=>{
  const custom={...q('custom','2026-03-01T10:00'),until:'2026-03-01T10:15',base:'2026-02-25T07:00'};
  const [a,,b]=periodSet(custom,now);
  expect(b?.end).toBe(at('2026-02-25T07:15:00'));
  expect(b?.cuts.length).toBe(a.cuts.length);
  expect(()=>periodSet({...custom,base:'2027-01-01T00:00'},now)).toThrow();
  expect(()=>periodSet({...custom,value:''},now)).toThrow();
  const [r,,last]=periodSet(rollingPair(now,5),now);
  expect(r.start).toBe(last?.end);expect(r.end-r.start).toBe(900);
 });
 it('负向、零基数、无数据与增减百分比分开',()=>{
  expect(change(12,10)).toMatchObject({delta:2,ratio:.2});
  expect(change(9,12)).toMatchObject({delta:-3,ratio:-.25});
  expect(change(9,0)).toMatchObject({delta:9,ratio:null});
  expect(change(0,12)).toMatchObject({delta:-12,ratio:-1});
  expect(change(null,12)).toMatchObject({delta:null,ratio:null});
  expect(change(12,-20)).toMatchObject({delta:32,ratio:null});
 });
 it('同一设备及计划，读满三期，Excel 数值、日期、差值、比例可回读',async()=>{
  const args=q('day','2026-01-03'),set=periodSet(args,now);
  expect(windowRequest(p,set[0])).toMatchObject({plan:13,picks:[{point:'p1',device:'d1'}]});
  const report=analyseTime(p,args,set,set.map((r,i)=>r&&data(p,r.cuts,[120,100,150][i]!)));
  expect(report.lines.map(l=>l.total)).toEqual([2880,2400,3600]);
  expect(report.rows).toHaveLength(24);
  expect(report.rows[0]?.changes.map(c=>c.ratio)).toEqual([.2,-.2]);
  const out=await timeBook(report);
  const wb=XLSX.read(await new Promise<ArrayBuffer>((resolve,reject)=>{const f=new FileReader();f.onload=()=>resolve(f.result as ArrayBuffer);f.onerror=reject;f.readAsArrayBuffer(out)}),{type:'array'});
  const rows=XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['趋势对比']!,{header:1});
  expect(rows[1]?.slice(1,8)).toEqual([120,100,20,.2,150,-30,-.2]);
  expect(wb.Sheets['趋势对比']!['E2']!.w).toContain('%');
  expect(wb.SheetNames).toEqual(['跨期摘要','趋势对比','覆盖明细']);
 });
 it('缺失与短月份留空，状态量按秒加权，错位响应不得使用',()=>{
  const args=q('month','2024-03'),set=periodSet(args,now);
  const s={...p,point:{...p.point,unit:'%',mode:'gauge' as const}};
  const pages=set.map((r,i)=>r&&data(s,r.cuts,[70,61,60][i]!));
  const report=analyseTime(s,args,set,pages);
  expect(report.lines[0]!.total).toBe(70);
  expect(report.rows[30]!.values[2]).toBeNull();
  expect(report.rows[30]!.changes[1]!.delta).toBeNull();
  pages[0]!.point='another';expect(()=>analyseTime(s,args,set,pages)).toThrow();
 });
});