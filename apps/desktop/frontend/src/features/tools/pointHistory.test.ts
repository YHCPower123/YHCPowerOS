import {describe,expect,it} from 'vitest';
import {historySnapshot,historyWorkbook,readSeries, type Selection,type HistoryBin} from './pointHistory';
import * as XLSX from 'xlsx';
const pick:Selection={
 plan:13,device:'d1',name:'仿真进线',protocol:'MQTT',start:100,end:130,
 point:{id:'p1',name:'购电',code:'001',mode:'rate',unit:'kW',sampleSeconds:5,archiveSeconds:10,scale:0.1,offset:0}
};
const bin=(part:Partial<HistoryBin>={}):HistoryBin=>({slot:110,at:115,step:5,width:10,n:2,value:120,lo:119,hi:121,covered:10,area:1200,gaps:0,code:'ok',...part});
const make=(bins:HistoryBin[],change:Partial<Selection['point']>={})=>historySnapshot({...pick,point:{...pick.point,...change}},{bins,raw:[]});
describe('点位历史按落盘时的口径查询',()=>{
 it('已经换算的功率、流量按有效秒数积分，不二次乘倍率',()=>{
  expect(make([bin()]).total).toBeCloseTo(1200/3600,10);
  expect(make([bin()],{unit:'Nm³/min'})).toMatchObject({total:20,unit:'Nm³',covered:10});
 });
 it('只用后台记录的连续增量，计数器回落和重启断点不做差',()=>{
  const a=make([bin({value:98,area:8}),bin({slot:120,at:125,value:3,area:2,gaps:1,covered:5})],{mode:'counter',unit:'件'});
  expect(a).toMatchObject({total:10,covered:15,breaks:1});
  expect(readSeries(a,false)[1]?.split).toBe(true);
 });
 it('状态按时长加权，无用量，缺测不补零，有效零值保留',()=>{
  const a=make([bin({area:500}),bin({slot:120,at:125,covered:5,area:100})],{mode:'gauge',unit:'%'});
  expect(a).toMatchObject({label:'加权均值',total:40,unit:'%'});
  expect(make([bin({area:0,covered:0,value:null,lo:null,hi:null})]).total).toBeNull();
  expect(make([bin({area:0})]).total).toBe(0);
 });
 it('查询边界只显示范围内的末次读数，跨界窗口不摊算，不泄漏窗口外极值',()=>{
  const a=make([bin({slot:90,at:99}),bin({slot:100,at:105}),bin({slot:130,at:135})]);
  expect(a.rows).toHaveLength(1);
  expect(a.rows[0]).toMatchObject({value:120,amount:null,edge:true});
  expect(a.total).toBeNull();
  expect(make([]).total).toBeNull();
 });
 it('不把缺口连成有效趋势，不混配置',()=>{
  expect(readSeries(make([bin({at:105,slot:100,covered:5}),bin({slot:120,at:125})]),true)[1]?.split).toBe(true);
  expect(()=>make([bin({width:5})])).toThrow();
 });
 it('跨页保存所有结果和逐次样本，编号保留前导零，文本不写成公式',async()=>{
  const a=historySnapshot({...pick,name:'=100+1'},{bins:[bin()],raw:[{at:115,value:120,code:'ok',written:116}]});
  const book=XLSX.read(await (await historyWorkbook(a)).arrayBuffer(),{type:'array'});
  expect(book.SheetNames).toEqual(['查询摘要','历史明细','近期读数']);
  const table=book.Sheets['历史明细']!;
  expect(table['C2']?.v).toBe(120);
  expect(table['C2']?.w).toBe('120.00');
  expect(table['D2']?.w).toBe('0.33');
  expect(table['G2']?.w).not.toContain('.');
  expect(book.Sheets['查询摘要']?.['B18']?.w).toBe('0.33');
  expect(book.Sheets['近期读数']?.['B2']?.w).toBe('120.00');
  expect(table['D2']?.v).toBeCloseTo(1/3,9);
  expect(book.Sheets['近期读数']?.['B2']?.v).toBe(120);
  expect(Object.values(book.Sheets['查询摘要']!).some(c=>c?.v==='=100+1'&&!c.f)).toBe(true);
 });
});
