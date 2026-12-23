import {expect,it} from 'vitest';
import {annualSettlementProfile,reviewAnnualSettlementInput} from './couplingAnnualSettlement';
import {readAnnualProjectParameterEdit} from './projectParameterEdit';
const profile={income:{settlementMode:'FIXED_PRICE',fixedPriceCnyPerKwh:'0.5',annualAdjustments:[{fromYear:4,values:{fixedPriceCnyPerKwh:'0.7',serviceFeeCnyPerKwh:'0.1'}},{fromYear:9,values:{fixedPriceCnyPerKwh:'0.9'}}]}};
const price=(p:typeof profile,year:number)=>(annualSettlementProfile(p,year).income as Record<string,unknown>|undefined)?.fixedPriceCnyPerKwh;
it('uses the same negation protection before showing a yearly edit card',()=>{
 const target={key:'annual.PV',label:'光伏逐年调整',names:['逐年调整'],display:'当前条款',model:'PV' as const,field:{key:'annualAdjustments',label:'逐年调整',kind:'text' as const,unit:''},annual:{model:'PV' as const,profile,years:12,fields:[{key:'fixedPriceCnyPerKwh' as const,label:'合同结算单价',unit:'元/kWh'}]},read:()=>null,apply:()=>{}};
 for(const message of ['光伏第3年合同价不改为0.8元/kWh','先不把光伏第3年的合同价改为0.8元/kWh','他说光伏第3年合同价改为0.8元/kWh'])expect(readAnnualProjectParameterEdit(message,[target])).toBeNull();
});
it('keeps the expert single-year change-point rule and later independent settings',()=>{
 const result=reviewAnnualSettlementInput(profile,'PV',12,{key:'fixedPriceCnyPerKwh',fromYear:3,input:'0.8'});
 expect(price(result.profile as typeof profile,2)).toBe('0.5');expect(price(result.profile as typeof profile,3)).toBe('0.8');
 expect(price(result.profile as typeof profile,4)).toBe('0.7');expect(price(result.profile as typeof profile,9)).toBe('0.9');
 expect(result.changedYears.map(row=>row.year)).toEqual([3]);expect(price(profile,3)).toBe('0.5');
});
it('changes only the explicit range and preserves later years and other annual fields',()=>{
 const result=reviewAnnualSettlementInput(profile,'PV',12,{key:'fixedPriceCnyPerKwh',fromYear:3,toYear:5,input:'0.8'});
 expect([3,4,5].map(year=>price(result.profile as typeof profile,year))).toEqual(['0.8','0.8','0.8']);
 expect(price(result.profile as typeof profile,6)).toBe('0.7');expect(price(result.profile as typeof profile,9)).toBe('0.9');
 expect((annualSettlementProfile(result.profile,4).income as Record<string,unknown>|undefined)?.serviceFeeCnyPerKwh).toBe('0.1');
 expect(result.changedYears.map(row=>row.year)).toEqual([3,4,5]);
});
it('uses the active cooperation field and percentage convention including true zero',()=>{
 const current={income:{storageCooperationMode:'EMC',emcOwnerRatio:'0.3'}};
 expect((annualSettlementProfile(reviewAnnualSettlementInput(current,'STORAGE',10,{key:'emcOwnerRatio',fromYear:2,input:'0'}).profile,2).income as Record<string,unknown>|undefined)?.emcOwnerRatio).toBe('0');
 expect(()=>reviewAnnualSettlementInput(current,'STORAGE',10,{key:'fixedPriceCnyPerKwh',fromYear:2,input:'0.8'})).toThrow();
 expect(()=>reviewAnnualSettlementInput(current,'STORAGE',10,{key:'emcOwnerRatio',fromYear:11,input:'20'})).toThrow();
});
it('rejects fixed charging electricity prices in bill mode while allowing service-fee years',()=>{
 const current={income:{serviceFeeCnyPerKwh:'0.5'}};
 expect(()=>reviewAnnualSettlementInput(current,'CHARGING',10,{key:'electricityChargeCnyPerKwh',fromYear:2,input:'0.8'},true)).toThrow();
 expect(reviewAnnualSettlementInput(current,'CHARGING',10,{key:'serviceFeeCnyPerKwh',fromYear:2,input:'0.8'},true).changedYears).toHaveLength(9);
});
