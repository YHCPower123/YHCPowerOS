import {expect,it,vi} from 'vitest';
import {billForLoadScreen,screenBillLoad} from './billLoadScreen';
import {emptyBill} from './couplingProjection';
import type {CouplingWorkspaceInput} from './couplingCatalog';
import type {CouplingWorkspacePorts} from './couplingCatalog';

const sample=()=> {
 const bill=emptyBill('2026-07');
 const may=bill.months.find(m=>m.month==='2026-05')!;
 Object.assign(may,{reportedTotalKwh:'1200',totalKwh:'1200',bandKwh:['100','300','400','400',null],bandPrices:['1.2','1','0.8','0.4',null]});
 const june=bill.months.find(m=>m.month==='2026-06')!;
 Object.assign(june,{reportedTotalKwh:'1080',totalKwh:'1080',bandKwh:['80','200','400','400',null]});
 bill.userEnergyEntered=true;
 return bill;
};

it('derives a monthly-total simulation input without changing any original bill fields',()=>{
 const bill=sample(), before=JSON.stringify(bill);
 const projected=billForLoadScreen(bill);
 expect(JSON.stringify(bill)).toBe(before);
 expect(projected.months.find(m=>m.month==='2026-05')).toMatchObject({
  totalKwh:'1200',reportedTotalKwh:'1200',bandKwh:[null,null,null,null,null],bandPrices:[null,null,null,null,null],
 });
 expect(projected.months.filter(m=>m.reportedTotalKwh!==undefined)).toHaveLength(2);
});
it('returns useful evidence even if the published simulation policy cannot run',async()=>{
 const bill=sample(), preview=vi.fn(async()=>{throw Error('no load policy')});
 const output=await screenBillLoad({bill,common:{countryCode:'CN',businessMonth:'2026-07'}} as CouplingWorkspaceInput,
   {previewLoad:preview} as unknown as CouplingWorkspacePorts);
 expect(output).toEqual({months:['2026-05','2026-06'],totalKwh:'2280',peakKw:null});
 expect(bill.months.find(m=>m.month==='2026-05')?.bandKwh[0]).toBe('100');
});

it('reuses the Expert load simulator without passing tariffs or saving the simulated load',async()=>{
 const bill=sample(), before=JSON.stringify(bill);
 const policy={countryCode:'CN',status:'PUBLISHED'} as NonNullable<typeof bill.loadPolicy>;
 const preview=vi.fn<NonNullable<CouplingWorkspacePorts['previewLoad']>>(async()=>({
  origin:'GENERATED',timestamps:Array(8760).fill('2026-05-01T00:00:00'),
  series:{load_kw:Array(8760).fill('2.5')},missingIndexes:{},requiresConfirmation:false,droppedLeapRows:0,sourceRows:8760
 }));
 const summary=await screenBillLoad({
  bill,common:{countryCode:'CN',businessMonth:'2026-07'}
 } as CouplingWorkspaceInput,{
  previewLoad:preview,
  loadSchedules:async()=>({defaultKey:'published',items:[{key:'published',name:'已发布排班',current:policy}]})
 });
 expect(summary.peakKw).toBe('2.5');
 expect(preview).toHaveBeenCalledTimes(1);
 const basis=preview.mock.calls[0]?.[0].bill;
 expect(basis?.months.find(m=>m.month==='2026-05')?.bandKwh).toEqual(Array(5).fill(null));
 expect(basis?.touPlan).toBeUndefined();
 expect(preview.mock.calls[0]?.[0].load).toBeNull();
 expect(JSON.stringify(bill)).toBe(before);
});
