import {it,expect} from 'vitest';
import {bookError,freshBook,syncProjection} from './deviceAccess';
import {assignSource,installPark} from './parkSources';
import {planOf,pointRows} from './mappedFeeds';
import {applySnapshot} from './collector';
import {defaults} from './energyLab';

it('resolves each clock independently, keeps explicit choices on park reassignment and excludes disabled points',()=>{
 const b=freshBook();installPark(b,2);
 const d=b.devices[0]!,p=d.points[0]!,other=b.devices[1]!;
 d.sampleSeconds=5;d.archiveSeconds=30;p.sampleSeconds=1;
 other.points[0]!.archiveSeconds=60;other.points[1]!.enabled=false;
 assignSource(b,0,d.id,10);
 const plan=planOf(b,15);
 expect(plan[0]!.points.map(x=>[x.sampleSeconds,x.archiveSeconds])).toEqual([[1,30],[5,30]]);
 expect(plan[1]!.points.map(x=>[x.sampleSeconds,x.archiveSeconds])).toEqual([[2,60]]);
 expect(plan[2]!.points[0]!.archiveSeconds).toBe(15);
 expect(bookError(b)).toBe('');
 b.mode='plan';b.selected=[d.id];expect(syncProjection(b)!.devices[0]!.points[0]).toHaveProperty('sampleSeconds',1);
 p.archiveSeconds=7;expect(bookError(b)).toContain('保存间隔');delete p.archiveSeconds;
 d.sampleSeconds=0;expect(bookError(b)).toContain('保存间隔');
});
it('distinguishes slow tags from missing observations and preserves zero',()=>{
 const rows=[{at:1,values:[5,0],code:'ok'},{at:2,values:[6,null],code:'ok|0'},{at:6,values:[7,null],code:'partial'}];
 expect(pointRows(rows,1).map(x=>x.values[1])).toEqual([0,null]);
 expect(pointRows(rows,0).map(x=>x.code)).toEqual(['ok','ok','ok']);
});
it('binds the simultaneous analysis step to the frozen capture',()=>{
 const f=applySnapshot({at:8,session:1,v:[]},defaults(),false,{values:Array(18).fill(0),plan:8,step:10});
 expect(f.jointSeconds).toBe(10);
});
