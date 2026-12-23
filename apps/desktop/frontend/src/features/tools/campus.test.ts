import {expect,it} from 'vitest';
import {models,flowDirection,readings} from './campusModels';
it('uses pinned catalogue shells and preserves size and version',()=>{
 expect(models.map(m=>m.productId)).toEqual(['PV-L-650','INV-C-110','ESS-C-233','DC-F-H-120','WT-M-100']);
 expect(models.map(m=>m.version)).toEqual([1,1,1,2,2]);
 expect(models[0]!.sizeMm).toEqual([1134,30,2382]);
 expect(models[4]!.rotorMm).toBe(25000);
 expect(models.every(m=>m.quads.length>0)).toBe(true);
});
it('follows signed EMS and stops on gaps, stale or zero',()=>{
 expect(flowDirection(3,30,true)).toBe(1);
 expect(flowDirection(3,-30,true)).toBe(-1);
 expect(flowDirection(4,30,true)).toBe(-1);
 for(const n of [null,0])expect(flowDirection(2,n,true)).toBe(0);
 expect(flowDirection(0,30,false)).toBe(0);
 expect(readings(undefined)).toEqual(Array(12).fill(null));
});
