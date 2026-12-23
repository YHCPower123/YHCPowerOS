// @vitest-environment node
import {expect,it} from 'vitest';
import {read,utils} from 'xlsx';
import {analyse,alarmWorkbook,type Entry} from './alarmReport';

const at=1797683883;
const sample:Entry={id:2,device:'A',point:'P',label:'进线 购电 P01',kind:'high',level:3,stage:'done',started:at,ended:null,reason:'',
 detail:{deviceName:'进线',pointName:'购电',code:'P01',unit:'kW',plan:13,revision:2,limit:195,n:2,value:197.408},
 actions:[{id:1,type:'ack',actor:'A',text:'',at:at+3},{id:2,type:'note',actor:'B',text:'=1+2',at:at+7},
 {id:3,type:'done',actor:'B',text:'已处理',at:at+9}]};
const events=Array.from({length:25},(_,i):Entry=>i===0?sample:{...sample,id:2+i,level:i===1?0:1,started:at-86400,
 ended:at-86400+8,reason:'normal',actions:[],stage:'new'});
it('separates action state, physical recovery and old ungraded events across pages',()=>{
 const stats=analyse(events);
 expect([stats.total,stats.active,stats.recovered,stats.pending,stats.done,stats.meanAck]).toEqual([25,1,24,24,1,3]);
 expect(stats.daily.map(d=>d.count)).toEqual([24,1]);
 expect(stats.levels.map(d=>d.count)).toEqual([1,0,23,1]);
 expect(stats.ranking[0]?.count).toBe(25);
 expect(analyse([]).meanAck).toBeNull();
});
it('exports the full selection including actual observations and a separate per-action log',async()=>{
 const book=read(await (await alarmWorkbook(events,at+10,'测试筛选')).arrayBuffer(),{type:'array'});
 expect(book.SheetNames).toEqual(['统计概览','按日趋势','设备排行','告警明细','处理记录']);
 const details=utils.sheet_to_json<(number|string)[]>(book.Sheets['告警明细']!,{header:1});
 expect(details.length).toBe(26);
 expect(details[1]).toEqual(expect.arrayContaining(['紧急','告警中','已处理',197.408,195]));
 expect(details[2]).toContain('未分级');
 const actions=book.Sheets['处理记录']!;
 expect(utils.sheet_to_json(actions).length).toBe(3);
 const note=Object.values(actions).find(c=>c?.v==='=1+2');
 expect(note?.t).toBe('s');expect(note?.f).toBeUndefined();
});
