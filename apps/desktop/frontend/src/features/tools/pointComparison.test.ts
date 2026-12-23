import {describe,it,expect} from 'vitest';
import * as XLSX from 'xlsx';
import {calendar,comparison,comparisonWorkbook,scaleFor,type ComparedPage} from './pointComparison';
import {type Selection} from './pointHistory';
const t=(s:string)=>new Date(s).getTime()/1000;
const start=t('2024-12-31T23:30:00'),end=t('2025-01-01T00:30:00');
const p:Selection={start,end,plan:13,name:'仿真进线',device:'d1',protocol:'MQTT',
 point:{id:'p1',code:'001',name:'功率',mode:'rate',unit:'kW',sampleSeconds:1,archiveSeconds:5,scale:0.1,offset:0}};
const c:Selection={...p,device:'d2',name:'车间分表',point:{...p.point,id:'p2',name:'电量',mode:'counter',unit:'kWh'}};
const s:Selection={...p,device:'d3',name:'储能',point:{...p.point,id:'p3',name:'SOC',mode:'gauge',unit:'%'}};
const page=(sel:Selection,first:number,second:number,seconds=1800):ComparedPage=>({
 device:sel.device,point:sel.point.id,windows:2,
 trend:[[start+5,60,false],[end,80,true]],
 buckets:[[first,1800,0,0,1],[second,seconds,1,0,1]],unassigned:[0,0]
});
describe('同一时轴，分别统计',()=>{
 it('按本地整点、自然日、月、年切分，跨年和闰日不重复',()=>{
  for(const k of ['hour','day','month','year'] as const)
    expect(calendar(start,end,k)).toEqual([start,t('2025-01-01T00:00:00'),end]);
  expect(calendar(t('2024-02-28T00:00:00'),t('2024-03-01T00:00:00'),'day')).toHaveLength(3);
  expect(calendar(t('2024-02-28T00:00:00'),t('2024-03-01T00:00:00'),'hour')).toHaveLength(49);
  expect(calendar(t('2024-02-28T00:00:00'),t('2024-03-01T00:00:00'),'month')).toHaveLength(2);
  expect(()=>calendar(end,start,'hour')).toThrow();
 });
 it('分表不并入进线，功率积分不重复换算，SOC 时间加权，缺测与零分离',()=>{
  const result=comparison([p,c,s],'hour',[page(p,360000,0),page(c,40,0,0),page(s,90000,81000,900)]);
  expect(result.series.map(x=>x.total)).toEqual([100,40,171000/2700]);
  expect(result.series[0]!.periods.map(r=>r.amount)).toEqual([100,0]);
  expect(result.series[1]!.periods[1]!.amount).toBeNull();
  expect(result.series[2]!.periods[1]!.amount).toBe(90);
  expect(result.series[2]!.unit).toBe('%');
  expect(result.series[0]!.unit).toBe('kWh');
  expect(result.series[0]!.trend[1]!.split).toBe(true);
 });
 it('无法分到两小时的完整段只计入区间总量，披露未分配秒数',()=>{
  const a=page(c,8,4,900);
  a.unassigned=[2,5];a.buckets[0]![1]=1795;
  const result=comparison([c],'day',[a]).series[0]!;
  expect(result.total).toBe(14);expect(result.unassigned).toBe(2);
  expect(result.periods.map(r=>r.amount)).toEqual([8,4]);
 });
 it('拒绝重复点位、错位响应、混合版本与混合区间',()=>{
  expect(()=>comparison([p,p],'year',[page(p,1,1),page(p,1,1)])).toThrow();
  expect(()=>comparison([p,c],'month',[page(c,1,1),page(p,1,1)])).toThrow();
  expect(()=>comparison([p,{...c,plan:12}],'hour',[page(p,1,1),page(c,1,1)])).toThrow();
  expect(()=>comparison([p,{...c,end:end-5}],'year',[page(p,1,1),page(c,1,1)])).toThrow();
 });
 it('同单位共用实值轴，异单位显示各自范围相对位置，平值不除零',()=>{
  const r=comparison([p,c],'hour',[page(p,36000,0),page(c,1,1)]);
  expect(scaleFor(r.series,false).relative).toBe(true);
  expect(scaleFor(r.series,true).relative).toBe(false);
  expect(scaleFor(r.series,false).value(0,70)).toBeCloseTo(50);
  expect(scaleFor(r.series,true).value(1,1)).toBe(1);
 });
 it('多点 Excel 保留分列、单位、周期、空单元格和文本，不合并总分表',async()=>{
  const result=comparison([p,{...c,name:'=2+3'}],'month',[page(p,36000,0),page(c,1,0,0)]);
  const file=await comparisonWorkbook(result);
  const b=XLSX.read(await file.arrayBuffer(),{type:'array'});
  expect(b.SheetNames).toEqual(['查询摘要','按月对比','统计明细','趋势读数']);
  const w=b.Sheets['按月对比']!;
  expect(w['A2']!.v).toBe('2024-12');expect(w['A3']!.v).toBe('2025-01');
  expect(w['D2']!.v).toBe(10);expect(w['E2']!.v).toBe(1);
  expect(w['D2']!.w).toBe('10.00');expect(w['D3']!.w).toBe('0.00');
  expect(b.Sheets['统计明细']?.['I2']?.w).toBe('10.00');
  expect(w['D3']!.v).toBe(0);expect(w['E3']).toBeUndefined();
  expect(Object.values(w).some(c=>c?.f)).toBe(false);
 });
});
