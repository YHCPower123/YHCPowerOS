import { expect, it } from 'vitest';
import { billMonthTotal, billSimulationInput } from './couplingBill';
import { emptyBill, projectEnergyBill, visibleSavedBill, withEstimatedTransformer } from './couplingProjection';
import { CouplingSession } from './couplingSession';
import { readCouplingValuation } from './couplingAdapters';
import { createCouplingWorkspacePorts, type CouplingPreparedSources, type CouplingWorkspaceInput, type CouplingWorkspacePreparation } from './couplingCatalog';
import type { EnergyBillInput } from './couplingTypes';
import { completeMeterLoad, measuredBillConflicts, type HourlyImport } from './couplingImports';
import type { LoadConfigurationPort } from './loadConfigurations';
import type { CurrentLoadPolicy } from './loadPolicy';
import { pvClassificationAxis } from './pvGenerationClassification';
import { couplingPeriods } from './couplingPeriods';
import { economicSum } from './economicDecimal';

const bill: EnergyBillInput = {
  userEnergyEntered: true,
  tariffScope: { voltageLevel: '', userCategory: '', userType: '', billingMode: '', taxIncluded: 'true' },
  spotNodeId: null, loadPolicy: null,
  months: [
    { month: '2026-10', totalKwh: '9999', bandKwh: ['1', '2', '3', '4', '5'], bandPrices: Array(5).fill(null),
      origins: { totalKwh: 'SIMULATED', bandKwh: Array(5).fill('SIMULATED'), bandPrices: Array(5).fill(null) } },
    { month: '2026-11', reportedTotalKwh: '2711', totalKwh: '2711', bandKwh: [null, '1103', '907', '701', null],
      bandPrices: [null, '0.9231', '0.6142', '0.3283', null] },
  ],
};

it('fills only missing hours and marks only the affected month as simulated', () => {
  const timestamps = ['2026-10-01T00:00:00', '2026-10-01T01:00:00', '2026-11-01T00:00:00'];
  const measured: HourlyImport = { timestamps, series: { load_kw: ['0', null, '7'] }, missingIndexes: { load_kw: [1] }, requiresConfirmation: true, sourceRows: 2, droppedLeapRows: 0 };
  const generated: HourlyImport = { ...measured, origin: 'GENERATED', series: { load_kw: ['9', '2', '9'] }, missingIndexes: { load_kw: [] }, requiresConfirmation: false };
  const completed = completeMeterLoad(measured, generated);
  expect(completed.series.load_kw).toEqual(['0', '2', '7']);
  expect(completeMeterLoad(measured, generated, '12').series.load_kw).toEqual(['0', '5', '7']);
  expect(measured.series.load_kw).toEqual(['0', null, '7']);
  const projection = projectEnergyBill(bill, timestamps, completed.series.load_kw!, 'GENERATED' === completed.origin ? 'SIMULATED' : 'MEASURED', null, {}, undefined, {}, new Set([1]));
  expect(projection.months[0]).toMatchObject({ totalKwh: '2', origins: { totalKwh: 'SIMULATED' } });
  expect(projection.months[1]).toMatchObject({ totalKwh: '2711', origins: { totalKwh: 'USER' } });
});

it('reports conflicts for excess measured energy and differing complete months, preserving measured hours', () => {
  const timestamps = ['2026-01-01T00:00:00', '2026-01-01T01:00:00', '2026-02-01T00:00:00'];
  const measured: HourlyImport = { timestamps, series: { load_kw: ['80', null, '10'] }, missingIndexes: { load_kw: [1] }, requiresConfirmation: true, sourceRows: 2, droppedLeapRows: 0 };
  const generated: HourlyImport = { ...measured, origin: 'GENERATED', series: { load_kw: ['2', '8', '12'] }, missingIndexes: { load_kw: [] }, requiresConfirmation: false };
  const targets = { '2026-01': '79', '2026-02': '20', '2025-01': '200' };
  expect(completeMeterLoad(measured, generated, '500', targets).series.load_kw).toEqual(['80', '0', '10']);
  expect(measuredBillConflicts(measured, targets)).toEqual([
    { month: '2026-01', measuredKwh: '80', billedKwh: '79' },
    { month: '2026-02', measuredKwh: '10', billedKwh: '20' },
  ]);
});

it('keeps a legacy measured projection out of bill targets while keeping an explicit ticket', () => {
  const original = emptyBill('2027-01');
  original.months[0] = { ...original.months[0]!, totalKwh: '80', bandKwh: ['0', '0', '80', '0', '0'],
    origins: { totalKwh: 'USER', bandKwh: Array(5).fill('USER'), bandPrices: Array(5).fill(null) } };
  original.months[1] = { ...original.months[1]!, totalKwh: '25', reportedTotalKwh: '25' };
  const measured: HourlyImport = { timestamps: ['2026-01-01T00:00:00', '2026-02-01T00:00:00'],
    series: { load_kw: ['80', '25'] }, missingIndexes: { load_kw: [] }, requiresConfirmation: false, sourceRows: 2, droppedLeapRows: 0 };
  const shown = visibleSavedBill(original, undefined, measured);
  expect(shown.months[0]?.origins?.totalKwh).toBe('MEASURED');
  expect(billSimulationInput(shown)?.monthlyTargets).toEqual({ '2026-02': '25' });
});

it('fits the same-month billed residual to missing hours through project preparation', async () => {
  const session = new CouplingSession('CN');
  const common = { ...session.common, businessMonth: '2027-01', annualEnergyKwh: '1000' };
  const timestamps = pvClassificationAxis(couplingPeriods(common.businessMonth).history);
  const values = timestamps.map((_, i) => i === 0 ? '80' : i === 1 || i === 2 ? null : '0');
  const load: HourlyImport = { timestamps, series: { load_kw: values }, missingIndexes: { load_kw: [1, 2] }, requiresConfirmation: true, sourceRows: 8758, droppedLeapRows: 0 };
  const bill = emptyBill(common.businessMonth);
  bill.months[0]!.reportedTotalKwh = '100';
  bill.months[0]!.totalKwh = '100';
  bill.userEnergyEntered = true;
  const policy: CurrentLoadPolicy = {
    contractVersion: '1.0.0', countryCode: 'CN', status: 'PUBLISHED', revision: 1, scope: { scopeType: 'GLOBAL', ownerOemId: null },
    policySnapshot: { policyId: '00000000-0000-4000-8000-000000000001', policyVersion: '1', loadAlgorithmVersion: '5.0.0',
      initializationAlgorithm: 'SHA256_TRIANGLE_V1', distribution: 'SYMMETRIC_TRIANGLE', ratioDecimalPlaces: 6,
      afternoon: { low: '70', high: '80' }, evening: { low: '70', high: '80' }, night: { low: '70', high: '80' } },
    defaultParameters: { productionSchedule: { normalDailyVariation: '0', normalHourlyVariation: '0',
      holidayDailyVariation: '0', holidayHourlyVariation: '0', nonProductionLoadRatio: '0' } },
  };
  const unused = async (): Promise<never> => { throw Error('Unexpected load configuration operation'); };
  const port: LoadConfigurationPort = {
    platform: unused, personal: unused, save: unused, delete: unused, setDefault: unused,
    default: async () => ({ name: 'test', current: policy }), calendar: async () => null,
    preview: async () => ({ algorithmVersion: '5.0.0', monthlyTargets: [], hours: timestamps.map((t, i) =>
      [t, i === 1 ? '1' : i === 2 ? '3' : '50', 'FLAT', 'ON', 'WORKDAY', {}]) }),
  };
  const ports = createCouplingWorkspacePorts({ formal: null, defaults: {}, readers: () => ({ load: port }) });
  let previews=0;
  const preview=port.preview;
  port.preview=(...args)=>{previews++;return preview(...args);};
  for(const source of [null,load]){
    const recorded=await ports.prepareBasics!({common,bill,load:source,models:[],modelInputs:{},economicProfiles:{},references:{},
      climate:null,evaluation:session.evaluation},false,undefined,undefined,undefined,{newProject:true,skipLoadSimulation:true});
    expect(previews).toBe(0);
    expect(recorded.bill?.months[0]?.reportedTotalKwh).toBe('100');
    expect(recorded.load?.origin).not.toBe('GENERATED');
  }
  const prepared = await ports.prepareBasics!({ common, bill, load, models: [], modelInputs: {}, economicProfiles: {}, references: {},
    climate: null, evaluation: session.evaluation }, false);
  expect(prepared.load?.series.load_kw?.slice(0, 4)).toEqual(['80', '5', '15', '0']);
  expect(economicSum(prepared.load!.series.load_kw!.map(v => v!)).text()).toBe('100');
  expect(load.series.load_kw?.slice(0, 4)).toEqual(['80', null, null, '0']);
});

it('keeps the confirmed ticket total and absent bands when no simulated load is available', () => {
  const restored = projectEnergyBill(bill, [], [], 'SIMULATED', null);
  expect(restored.months[1]).toMatchObject({ totalKwh: '2711', bandKwh: [null, '1103', '907', '701', null] });
  expect(billMonthTotal(restored.months[1]!)).toBe('2711');
});

it('retains reported May and June sharp energy but only constrains feasible monthly totals when the system has no sharp hours',()=>{
 const months=['2026-05','2026-06','2026-07'].map(month=>({month,reportedTotalKwh:'2400',totalKwh:'2400',bandKwh:['100','500','1000','800',null],bandPrices:Array(5).fill(null)}));
 const sample:EnergyBillInput={...bill,months,touPlan:{schemaVersion:1,context:{countryCode:'CN',businessMonth:'2026-11',provinceObjectId:null,cityObjectId:null,countyObjectId:null},
  overrides:{},source:{releaseId:'test',priceAreaObjectId:'area',periods:[5,6,7].flatMap(month=>([
   {month,order:1,dayTypeCode:'ALL_DAYS',tierCode:'VALLEY' as const,startMinute:0,endMinute:480},
   {month,order:2,dayTypeCode:'ALL_DAYS',tierCode:'FLAT' as const,startMinute:480,endMinute:1080},
   {month,order:3,dayTypeCode:'ALL_DAYS',tierCode:'PEAK' as const,startMinute:1080,endMinute:month===7?1380:1440},
   ...(month===7?[{month,order:4,dayTypeCode:'ALL_DAYS',tierCode:'SHARP' as const,startMinute:1380,endMinute:1440}]:[]),
  ]))}}};
 const before=JSON.stringify(sample);
 expect(billSimulationInput(sample)?.monthlyTargets).toEqual({'2026-05':'2400','2026-06':'2400','2026-07':'2400'});
 expect(billSimulationInput(sample)?.bandTargets).toEqual({'2026-07':{SHARP:'100',PEAK:'500',FLAT:'1000',VALLEY:'800'}});
 expect(JSON.stringify(sample)).toBe(before);
 const noSchedule={...sample};delete noSchedule.touPlan;
 expect(billSimulationInput(noSchedule)?.bandTargets['2026-05']?.SHARP).toBe('100');
 months[0]!.reportedTotalKwh='2300';
 expect(billSimulationInput(sample)?.bandTargets['2026-05']?.SHARP).toBe('100');
});

it('uses the recognised month to seed the existing monthly model without pinning simulated cells', () => {
  expect(billSimulationInput(bill)).toEqual({
    inputMode: 'MONTHLY_ENERGY', energy: '2711', billingMonth: '2026-11',
    monthlyTargets: { '2026-11': '2711' },
    bandTargets: { '2026-11': { PEAK: '1103', FLAT: '907', VALLEY: '701' } },
  });
});

it('uses a complete manual bill month to seed annual simulation without adopting generated months', () => {
  const manualBill: EnergyBillInput = { ...bill, months: Array.from({ length: 12 }, (_, i) => ({
    month: `2026-${String(i + 1).padStart(2, '0')}`, totalKwh: null,
    bandKwh: Array(5).fill(null), bandPrices: Array(5).fill(null),
  })) };
  manualBill.months[8] = { ...manualBill.months[8]!, totalKwh: '199330', bandKwh: ['0', '54080', '89850', '55400', '0'] };
  manualBill.months[9] = { ...bill.months[0]! };
  expect(billSimulationInput(manualBill)).toEqual({
    inputMode: 'MONTHLY_ENERGY', energy: '199330', billingMonth: '2026-09',
    monthlyTargets: { '2026-09': '199330' },
    bandTargets: { '2026-09': { SHARP: '0', PEAK: '54080', FLAT: '89850', VALLEY: '55400', DEEP_VALLEY: '0' } },
  });
  manualBill.months[8]!.bandKwh[4] = null;
  expect(billSimulationInput(manualBill)).toBeNull();
});

it.each(['SAME_ORDER','NATIVE_KEY_ORDER','CHANGED_BILLING','CHANGED_VOLTAGE','CHANGED_REGION'])('uses only the applicable saved tariff scope %s and keeps explicit missing rates unknown', async (variant) => {
  const currentBill={...bill,tariffScope:variant==='NATIVE_KEY_ORDER'?Object.fromEntries(Object.entries(bill.tariffScope).sort(([a],[b])=>a.localeCompare(b))):{...bill.tariffScope,...(variant==='CHANGED_BILLING'?{billingMode:'other'}:{}),...(variant==='CHANGED_VOLTAGE'?{voltageLevel:'other'}:{})}};
  const input = {
    common: { countryCode: 'CN', projectType: 'COMMERCIAL_INDUSTRIAL', businessMonth: '2026-12',
      provinceObjectId:variant==='CHANGED_REGION'?'other':'region', cityObjectId: null, countyObjectId: null },
    bill:currentBill, models: [], modelInputs: {},
  } as unknown as CouplingWorkspaceInput;
  const savedKey = JSON.stringify(['HISTORY', 'CN', 'COMMERCIAL_INDUSTRIAL', '2026-12', 'region', null, null, bill.tariffScope, null]);
  const sources = { restored: true, readers:{}, valuations: { [savedKey]: {
    kind: 'TARIFF', source: { kind: 'TARIFF' }, classification: null, confidenceClassification: null,
    tariffFacts: { '2026-11': {
      currency: 'CNY', energyUnit: 'CNY/kWh',
      rates: [{tierCode:'SHARP',energyPrice:'1.02'}, {tierCode:'PEAK',energyPrice:'0.85'},
        {tierCode:'DEEP_VALLEY',energyPrice:null}, {tierCode:'FLAT',energyPrice:'0.52'}],
      periods: [['SHARP',0,60],['PEAK',60,120],['DEEP_VALLEY',120,180],['FLAT',180,1440]].map(
        ([tierCode,startMinute,endMinute],order)=>({month:11,dayTypeCode:'ALL_DAYS',tierCode,startMinute,endMinute,order})),
    } },
  } } } as unknown as CouplingPreparedSources;
  if(variant.startsWith('CHANGED_')){await expect(readCouplingValuation(input,{} as CouplingWorkspacePreparation,sources,'HISTORY')).rejects.toThrow('COUPLING_SOURCE_CHANGED');return;}
  const result = await readCouplingValuation(input, {} as CouplingWorkspacePreparation, sources, 'HISTORY');
  const simulation=await readCouplingValuation(input,{} as CouplingWorkspacePreparation,sources,'SIMULATION');
  const originalOrder={...input,bill:{...currentBill,tariffScope:bill.tariffScope}};
  const historyBaseline=await readCouplingValuation(originalOrder,{} as CouplingWorkspacePreparation,sources,'HISTORY');
  const simulationBaseline=await readCouplingValuation(originalOrder,{} as CouplingWorkspacePreparation,sources,'SIMULATION');
  expect(result?.dispatch).toEqual(historyBaseline?.dispatch);
  expect(simulation?.dispatch).toEqual(simulationBaseline?.dispatch);
  expect(result?.dispatch.slice(-24, -20)).toEqual(['1.02', '0.9231', null, '0.6142']);
  expect(bill.months[1]!.bandPrices[0]).toBeNull();
});

it('derives an annual figure from the adopted generated load only while bill coverage is partial', async () => {
  const {billAnnualUsage}=await import('./couplingBill');
  const row={month:'2026-09',reportedTotalKwh:'373619',totalKwh:'373619',bandKwh:[],bandPrices:[]};
  const bill:Parameters<typeof billAnnualUsage>[0]={userEnergyEntered:true,months:[row],loadPolicy:null,spotNodeId:null,
   tariffScope:{userCategory:'',userType:'',billingMode:'',voltageLevel:'',taxIncluded:'true'}};
  expect(billAnnualUsage(bill, Array(8760).fill('500'))).toEqual({kwh:'4380000',origin:'SIMULATED'});
  expect(billAnnualUsage(bill, Array(8759).fill('500'))).toBeNull();
  const {userEnergyEntered:_,...untouched}=bill;
  expect(billAnnualUsage(untouched,Array(8760).fill('500'))).toBeNull();
  const full={...bill,months:Array.from({length:12},(_, i)=>({...row,month:'2026-'+String(i+1).padStart(2,'0')}))};
  expect(billAnnualUsage(full,Array(8760).fill('500'))).toEqual({kwh:'4483428',origin:'USER'});
});

it('adopts transformer safety limits in both directions and preserves confirmed project limits', () => {
  const common = new CouplingSession('CN').common;
  const estimated = withEstimatedTransformer(common, '1002000');
  expect(estimated).toMatchObject({transformerCapacityKva:'500',gridImportLimitKw:'450',gridExportLimitKw:'450'});
  expect(common).toMatchObject({transformerCapacityKva:null,gridImportLimitKw:null,gridExportLimitKw:null});
  const manual = {...common,transformerCapacityKva:'500',transformerSafetyRatio:'0.8',gridImportLimitKw:'350'};
  expect(withEstimatedTransformer(manual)).toMatchObject({gridImportLimitKw:'350',gridExportLimitKw:'400'});
  expect(withEstimatedTransformer({...manual,gridExportLimitKw:'0'}).gridExportLimitKw).toBe('0');
  expect(withEstimatedTransformer(common).gridExportLimitKw).toBeNull();
});
