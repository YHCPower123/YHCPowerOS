import { describe, expect, it } from 'vitest';
import { sumMeterValues, mergeMeterLoads, mergeMeterFinance, mergeMeterBills, meterInputOverview, historicalMeterCashMetrics, meterLabel, meterTransformer, type MeterRead } from './projectMeterTotals';
import { CouplingSession } from './couplingSession';
import {emptyBill} from './couplingProjection';

describe('meter rollup', () => {
 it('includes the estimated transformer capacity without replacing entered capacity', () => {
  const common=new CouplingSession('CN').common;
  const point:MeterRead={common:{...common,annualEnergyKwh:'6390000'},projectName:'Meter',revision:1,models:[]};
  expect(meterTransformer(point)).toEqual({value:'2500',estimated:true});
  expect(meterTransformer({...point,common:{...point.common,transformerCapacityKva:'3150'}})).toEqual({value:'3150',estimated:false});
 });
 it('shows simulated contributions by month without treating missing active bands as zero', () => {
  const a=emptyBill('2026-12'),b=emptyBill('2026-12');
  const source=(month:string,total:string,origin:'USER'|'SIMULATED'|'PLATFORM')=>({
   month,totalKwh:total,bandKwh:[null,total,null,null,'0'],bandPrices:[null,'1',null,null,null],
   origins:{totalKwh:origin,bandKwh:[null,origin,null,null,origin],bandPrices:[null,'PLATFORM' as const,null,null,null]},
  });
  a.months=[source('2026-10','10','PLATFORM'),source('2026-11','15','USER')];
  b.months=[source('2026-10','20','PLATFORM'),source('2026-11','25','SIMULATED')];
  const result=mergeMeterBills([a,b],'2026-12');
  expect(result.months.find(row=>row.month==='2026-10')).toMatchObject({totalKwh:'30',origins:{totalKwh:'PLATFORM'}});
  expect(result.months.find(row=>row.month==='2026-11')).toMatchObject({totalKwh:'40',bandKwh:[null,'40',null,null,'0'],origins:{totalKwh:'SIMULATED',bandKwh:[null,'SIMULATED',null,null,'SIMULATED']}});
  expect(result.months.find(row=>row.month==='2026-09')?.totalKwh).toBeNull();
  b.months[1]!.bandPrices[1]='2';
  expect(mergeMeterBills([a,b],'2026-12').months.find(row=>row.month==='2026-11')?.bandPrices[1]).toBeNull();
 });
 it('keeps real zero and refuses to treat a missing contribution as zero', () => {
  expect(sumMeterValues(['0','200.15','0.05'])).toBe('200.2');
  expect(sumMeterValues(['0',null,'1'])).toBeNull();
  expect(meterLabel({ordinal:2,number:'0064932'})).toBe('计量点2（4932）');
 });
 it('aligns by actual local timestamps and preserves gaps', () => {
  const t=['2026-11-01T00:00:00','2026-11-01T01:00:00'];
  expect(mergeMeterLoads([{timestamps:t,values:['5','0']},{timestamps:['2026-11-01 01:00'],values:['7']}]))
   .toEqual({timestamps:t,values:[null,'7']});
 });
 it('derives returns from summed cash flows instead of summing point returns', () => {
  const metrics=historicalMeterCashMetrics(['-200','120','121'],0.05);
  expect(Number(metrics.irr.value)).toBeCloseTo(0.1337,3);
  expect(Number(metrics.npv.value)).toBeCloseTo(24.0363,3);
  expect(Number(metrics.payback.value)).toBeCloseTo(1+80/121,6);
  expect(Number(metrics.dynamicPayback.value)).toBeCloseTo(1+(200-120/1.05)/(121/1.05**2),6);
  expect(historicalMeterCashMetrics(['-200',null,'120'],0.05).irr.status).toBe('MISSING');
 });
 it('adds comparable saved report rows and keeps a changed or missing scope out of totals', () => {
  const point=(flows:string[],month='2026-11')=>({
   projectName:'多点验证',revision:3,models:['STORAGE'],common:{businessMonth:month},
   finance:{evaluation:{operatingYears:2,discountRate:'0.05'},views:[{scopeCode:'COMBINED',tables:[{sectionId:'project_cf',label:'现金流',rows:[
    {lineId:'project_cf.net_cashflow',label:'净现金流',unit:'元',cells:flows.map(value=>({value,status:'COMPLETE'}))},
    {lineId:'test.price',label:'单价',unit:'元/kWh',cells:flows.map(()=>({value:'0.5',status:'COMPLETE'}))}
   ]}]}]}
  }) as unknown as MeterRead;
  const a=point(['-150','90','85']),b=point(['-50','30','36']);
  const total=mergeMeterFinance([a,b],false,'HISTORICAL')!;
  expect(total.tables[0]?.rows[0]?.cells.map(c=>c.value)).toEqual(['-200','120','121']);
  expect(total.tables[0]?.rows[1]?.cells[0]?.status).toBe('NOT_APPLICABLE');
  expect(total.metrics.projectIrr.value).toBe(historicalMeterCashMetrics(['-200','120','121'],0.05).irr.value);
  expect(mergeMeterFinance([a,point(['-50','30','36'],'2026-12')],false,'HISTORICAL')).toBeNull();
  expect(mergeMeterFinance([a,{...b,finance:undefined} as unknown as MeterRead],false,'HISTORICAL')).toBeNull();
 });
});

it('totals only comparable annual usage, transformer capacities and additive equipment settings',()=>{
 const common=new CouplingSession('CN').common;
 const first:MeterRead={projectName:'合成厂区',revision:8,common:{...common,businessMonth:'2027-01',annualEnergyKwh:'150000',transformerCapacityKva:'315'},
  models:['PV','STORAGE','CHARGING'],modelInputs:{PV:{capacityKw:'80.3'},STORAGE:{capacityKwh:'233'},CHARGING:{ratedPowerKw:'120',count:2}}};
 const second:MeterRead={...first,common:{...first.common,annualEnergyKwh:'0',transformerCapacityKva:'500'},
  models:['PV','CHARGING'],modelInputs:{PV:{capacityKw:'19.7'},CHARGING:{ratedPowerKw:'7',count:1}}};
 const overlap=[{...first,common:{...first.common,annualEnergyKwh:'100'}},{...second,common:{...second.common,annualEnergyKwh:'40'}}];
 expect(meterInputOverview(overlap)).toMatchObject({energy:null,transformer:null});
 expect(meterInputOverview(overlap,false)).toMatchObject({energy:null,transformer:null});
 expect(meterInputOverview(overlap,true)).toMatchObject({energy:'140',transformer:'815'});
 expect(meterInputOverview([first,second],true)).toMatchObject({energy:'150000',transformer:'815',configuration:[
  {label:'光伏装机',value:'100'},{label:'储能容量',value:'233'},{label:'充电设备总额定功率',value:'247'}]});
 expect(meterInputOverview([first,null])).toMatchObject({energy:null,transformer:null,complete:false});
 expect(meterInputOverview([first,{...second,common:{...second.common,businessMonth:'2027-02'}}])).toMatchObject({energy:null,periodMismatch:true});
 expect(meterInputOverview([first,{...second,modelInputs:{PV:{}}}]).configuration[0]?.value).toBeNull();
 const estimate:MeterRead={...second,common:{...second.common,annualEnergyKwh:'6390000',transformerCapacityKva:null}};
 expect(meterInputOverview([first,estimate],true)).toMatchObject({transformer:'2815',estimatedTransformer:true});
});
