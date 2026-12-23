import {it,expect} from 'vitest';
import {newDevice,newPoint,freshBook} from './deviceAccess';
import {planOf,feedStatus,readTrace} from './mappedFeeds';

it('sends only active mappings, excludes routing secrets and freezes coefficients',()=>{
 const d=newDevice(0); d.name='电表 A';d.host='192.168.3.10';
 d.points=[newPoint(6),{...newPoint(8),enabled:false}];
 const plan=planOf({...freshBook(),devices:[d]});
 expect(plan[0]?.points).toHaveLength(1);
 expect(JSON.stringify(plan)).not.toContain(d.host);
 d.points[0]!.scale=4;expect(plan[0]?.points[0]?.scale).toBe(1);
 expect(planOf({...freshBook(),devices:[d]})[0]?.points[0]?.scale).toBe(4);
});
it('shows late and stopped readings as history, breaks traces on gaps and retains zero',()=>{
 const r={at:50,code:'ok',values:[0]};
 expect(feedStatus(r,51,2,true)).toBe('实时');
 expect(feedStatus(r,75,2,true)).toBe('已延迟');
 expect(feedStatus(r,51,2,false)).toBe('已停止');
 expect(feedStatus({...r,code:'offline'},51,2,true)).toBe('通信中断');
 expect(readTrace([r,{...r,at:52,values:[null]},{...r,at:54},{...r,at:75}],0,2)).toEqual([[0],[0],[0]]);
});
