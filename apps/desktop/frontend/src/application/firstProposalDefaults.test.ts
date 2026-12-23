import {expect,it} from 'vitest';
import {firstProposalDefaults} from './firstProposalDefaults';
import type {ProjectAiCapacityGroup} from './projectAi';

const group=(model:'PV'|'STORAGE',selected:string|null)=>({model,selected,options:[
 {value:selected??'unavailable',label:'推荐',available:selected!==null},
]}) satisfies ProjectAiCapacityGroup;

it('adopts the Expert defaults instead of the seeded initial storage capacity',()=>{
 expect(firstProposalDefaults([group('PV','CONSUMPTION_80'),group('STORAGE','2')],undefined))
  .toEqual({PV:'CONSUMPTION_80',STORAGE:'2'});
});
it('preserves explicit capacities, including explicit zero for an expert to validate',()=>{
 expect(firstProposalDefaults([group('PV','CONSUMPTION_80'),group('STORAGE','2')],{STORAGE:{capacityKwh:'0'}}))
  .toEqual({PV:'CONSUMPTION_80'});
});
it('does not replace a missing or nonfitting model default with any arbitrary tier',()=>{
 expect(firstProposalDefaults([group('PV','CONSUMPTION_80'),group('STORAGE',null)],undefined)).toBeNull();
 const pv=group('PV','CONSUMPTION_80');
 expect(firstProposalDefaults([{...pv,options:pv.options.map(o=>({...o,fitsAvailableArea:false}))},group('STORAGE','2')],undefined)).toBeNull();
});

it('uses only the verified area tier when the implicit PV target does not fit',()=>{
 const pv={...group('PV','CONSUMPTION_80'),options:[
  {value:'CONSUMPTION_80',available:true,label:'80%',fitsAvailableArea:false},
  {value:'AREA',available:true,label:'面积',fitsAvailableArea:true}]};
 const storage=group('STORAGE','2');
 expect(firstProposalDefaults([pv,storage],undefined)).toEqual({PV:'AREA',STORAGE:'2'});
 expect(firstProposalDefaults([pv,storage],{PV:{capacityKw:'190.1234'}})).toEqual({STORAGE:'2'});
 expect(firstProposalDefaults([{...pv,selected:null},storage],undefined)).toBeNull();
});
