import {expect,it} from 'vitest';
import {inverterShortfall,roundedInverterQuantity} from './couplingSizing';

it.each([['872.3','110',8],['550','110',5],['20','110',1]])('needs the automatic count for %s kW',(capacity,rated,required)=>{
 expect(roundedInverterQuantity(capacity,rated)).toBe(required);
 expect(inverterShortfall(required,capacity,rated)).toBeNull();expect(inverterShortfall(required+3,capacity,rated)).toBeNull();
});
it('reports how many inverters are missing, or only the need while no count is entered',()=>{
 expect(inverterShortfall(5,'872.3','110')).toEqual({required:8,shortfall:3});
 expect(inverterShortfall('5','872.3','110')).toEqual({required:8,shortfall:3});
 expect(inverterShortfall(null,'872.3','110')).toEqual({required:8,shortfall:null});
});
it('stays silent without a capacity or a rated power',()=>{
 expect(inverterShortfall(1,null,'110')).toBeNull();expect(inverterShortfall(1,'872.3',null)).toBeNull();expect(inverterShortfall(1,'0','110')).toBeNull();
});
