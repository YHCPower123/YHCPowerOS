import {it,expect} from 'vitest';
import * as XLSX from 'xlsx';
import {collectPeriods,multiBook,periodGraph,type Request} from './multiPeriod';
import type {Selection} from './pointHistory';
import type {ComparedPage} from './pointComparison';
const ts=(s:string)=>+new Date(s)/1000;
const now=ts('2026-12-19T15:00:00');
const p:Selection={plan:13,device:'wind',name:'风机',protocol:'Modbus TCP',start:0,end:1,
 point:{id:'w1',code:'P01',name:'功率',mode:'rate',unit:'kW',sampleSeconds:1,archiveSeconds:5,scale:1,offset:0}};
const h:Selection={...p,device:'water',name:'水表',point:{...p.point,id:'h1',name:'流量',unit:'m³',mode:'counter',archiveSeconds:30}};
const s:Selection={...p,device:'ess',name:'储能',point:{...p.point,id:'s1',name:'SOC',unit:'%',mode:'gauge',archiveSeconds:60}};
const day={mode:'day',value:'2026-01-02',base:'',until:''} as const;
const custom={mode:'custom',value:'2026-12-19T10:00:00',base:'',until:'2026-12-19T10:15:00'} as const;
function read(a:Request):ComparedPage[]{
 const yearAgo=new Date(1000*a.start).getFullYear()===2025;
 return a.picks.map(({device,point},j)=>{
  const n=(yearAgo?[20,0,60]:[25,3,66])[j]!;
  return {device,point,windows:a.cuts.length-1,unassigned:[0,0],trend:[],buckets:a.cuts.slice(1).map((v,i)=>{
   const len=v-a.cuts[i]!;return [len*n,len,0,0,1];
  })};
 });
}
const run=(q=day)=>collectPeriods([p,h,s],q,now,async a=>read(a));
it('按期批量读，同名编码不同设备不串。倍率、计量单位、百分点与零基数分开',async()=>{
 const calls:Request[]=[];
 const rows=await collectPeriods([p,h,s],day,now,async a=>{calls.push(a);return read(a)});
 expect(calls).toHaveLength(3);
 expect(calls.every(x=>x.picks.map(v=>v.device).join()==='wind,water,ess')).toBe(true);
 expect(rows.map(r=>[r.lines[0]!.total,r.unit,r.changes[0]!.delta,r.changes[0]!.ratio])).toEqual([
  [600,'kWh',120,.25],[259200,'m³',259200,null],[66,'%',6,.1]]);
 expect(rows[2]!.diffUnit).toBe('百分点');
 expect(periodGraph(rows,'ratio',0).series.map(line=>line.periods[0]?.amount)).toEqual([25,null,10]);
 const sameId=await collectPeriods([p,{...h,point:{...h.point,id:p.point.id}}],day,now,async a=>read(a));
 expect(sameId.map(r=>r.p.device)).toEqual(['wind','water']);
 expect(periodGraph(rows,'total',0).series.map(line=>line.unit)).toEqual(['kWh','m³','%']);
});
it('自定义同一组边界，去年与相邻等长时段，手选基准不称环比，闰日不平移到三月',async()=>{
 const qs:Request[]=[];
 const rows=await collectPeriods([p,h,s],custom,now,async a=>{qs.push(a);return read(a)});
 expect(qs.map(x=>x.start)).toEqual(['2026-12-19T10:00','2025-12-19T10:00','2026-12-19T09:45'].map(ts));
 expect(rows.map(x=>x.rows.length)).toEqual([15,15,15]);
 const [x]=await collectPeriods([p],{...custom,base:'2026-12-12T08:01'},now,async a=>read(a));
 expect(x!.cols).toEqual(['同比','较指定时段']);
 const [leap]=await collectPeriods([p],{...custom,value:'2024-02-29T10:00',until:'2024-02-29T11:00'},now,async a=>read(a));
 expect(leap!.lines[1]!.quality).toBe('无对应日期');
 expect(leap!.changes[0]!.delta).toBeNull();
});
it('年基准只读一次。2月与上月长度不同，点位缺测只影响本点',async()=>{
 let n=0;
 const rows=await collectPeriods([p,h],{...day,mode:'year',value:'2025'},now,async a=>{n++;return read(a)});
 expect(n).toBe(2);expect(rows[0]!.rows).toHaveLength(12);expect(rows[0]!.cols).toEqual(['同比 / 环比']);
 const m=await collectPeriods([p,h],{...day,mode:'month',value:'2025-02'},now,async a=>{
  const pages=read(a);pages[1]!.buckets[0]=[0,0,1,0,1];return pages;
 });
 expect(m[0]!.rows).toHaveLength(31);expect(m[0]!.rows[28]!.values[0]).toBeNull();
 expect(m[1]!.partial).toBe(true);expect(m[1]!.rows[0]!.changes[1]!.delta).toBeNull();
 expect(m[0]!.partial).toBe(false);
});
it('拒绝重复、跨配置、错序与漏行，避免导出错误点位',async()=>{
 const loader=async(a:Request)=>read(a);
 for(const list of [[],[p,p],[p,{...h,plan:99}]])await expect(collectPeriods(list,day,now,loader)).rejects.toThrow();
 await expect(collectPeriods([p,h],day,now,async a=>read(a).reverse())).rejects.toThrow();
 await expect(collectPeriods([p,h],day,now,async a=>read(a).slice(1))).rejects.toThrow();
});
it('多点工作簿全部点位、分段和覆盖，比例按百分比数值留存，不拼总计',async()=>{
 const blob=await multiBook(await run());
 const bytes=await new Promise<ArrayBuffer>((resolve,reject)=>{const f=new FileReader();f.onload=()=>resolve(f.result as ArrayBuffer);f.onerror=reject;f.readAsArrayBuffer(blob)});
 const wb=XLSX.read(bytes,{type:'array'});
 const [summary,trend,coverage]=wb.SheetNames.map(k=>XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[k]!,{header:1,defval:null}));
 expect(summary).toHaveLength(4);expect(trend).toHaveLength(73);expect(coverage).toHaveLength(217);
 expect(summary![1]!.slice(6,13)).toEqual([600,480,120,.25,600,0,0]);
 expect(summary![2]![9]).toBeNull();
 expect(wb.Sheets[wb.SheetNames[0]!]!['J2']!.w).toContain('%');
});