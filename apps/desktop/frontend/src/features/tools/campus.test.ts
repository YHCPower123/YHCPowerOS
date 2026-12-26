import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {devices,flowDirection,readings} from './campusModels';
it('shows devices that are in the 3D model library',()=>{
 const ids=new Set((JSON.parse(readFileSync('public/models3d/library.json','utf8')) as {models:{id:string}[]}).models.map(model=>model.id));
 expect(Object.values(devices).filter(id=>!ids.has(id))).toEqual([]);
});
it('follows signed EMS and stops on gaps, stale or zero',()=>{
 expect(flowDirection(3,30,true)).toBe(1);
 expect(flowDirection(3,-30,true)).toBe(-1);
 expect(flowDirection(4,30,true)).toBe(-1);
 for(const n of [null,0])expect(flowDirection(2,n,true)).toBe(0);
 expect(flowDirection(0,30,false)).toBe(0);
 expect(readings(undefined)).toEqual(Array(12).fill(null));
});
