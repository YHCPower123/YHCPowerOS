import { expect, it } from 'vitest';
import { proposalEquipmentSection } from './proposalEquipment';
import { proposalMonthlyBillTable, proposalBillBandPrice } from './proposalBillEnergy';
import { proposalClimateSection } from './proposalClimate';
import { newProductDraft, type ProductRecord } from '../../application/productCatalog';
import { couplingProductKey } from '../../application/couplingCatalog';
import { emptyBill } from '../../application/couplingProjection';
import type { DraftContentV4 } from '../../application/workingDraft';
import type { ProjectCouplingArchive } from '../../application/projectCouplingContract';
import type { CoupledRequest, CoupledResult } from '../../application/couplingTypes';

it('shows explicit inverter rated power times saved quantity without inferring PV module or storage counts', () => {
  const draft = newProductDraft('PV_INVERTER');
  Object.assign(draft, { name: '工商业逆变器', model: 'INV-100', brand: '选型品牌' });
  draft.parameters = { kind: 'PV_INVERTER', ratedPowerKw: '100' };
  const product: ProductRecord = { productId:'inverter', revision:1, ownership:'PLATFORM', configurationVersion:'v1', priceVersion:'p1', draft };
  const content = { couplingWorkspace: { input: { modelInputs: { PV: { inverterId:couplingProductKey(product), inverterQuantity:7 } } },
    adopted: { sources: { products:[product] } } } } as unknown as DraftContentV4;
  const before=JSON.stringify(content);
  const section=proposalEquipmentSection(content,[{modelCode:'PV',physical:{capacityKw:'724.1'}},{modelCode:'STORAGE',physical:{capacityKw:'105',capacityKwh:'233'}}]);
  expect(section.equipment![1]).toMatchObject({model:'INV-100',quantity:'7 台',totalPower:'700 kW'});
  expect(section.equipment![0]!.quantity).toBe('—');
  expect(section.equipment![2]!.quantity).toBe('—');
  expect(section.equipment![0]!.totalCapacity).toBe('');
  expect(JSON.stringify(section)).not.toMatch(/待补|不适用|本次归档|未选型/);
  expect(JSON.stringify(content)).toBe(before);
  const conflicting={models:[{modelCode:'PV',input:{equipment:{inverter:{productId:'inverter',configurationVersion:'v1',ratedAcKw:'100',quantity:6}}}}]} as unknown as Partial<CoupledRequest>;
  expect(proposalEquipmentSection(content,[{modelCode:'PV',physical:{capacityKw:'724.1'}}],{},undefined,{},conflicting).equipment![1]).toMatchObject({quantity:'—',totalPower:'—'});
});

it('retains exact saved month keys for five TOU bands and never averages missing data', () => {
  const bill=emptyBill('2026-11');
  bill.months=bill.months.map((month,i)=>({...month,month:i<2?`2026-${11+i}`:`2027-${String(i-1).padStart(2,'0')}`,bandKwh:['0',String(i+1),'20.1200',null,'-1.5'],totalKwh:'100'}));
  const workspace={input:{bill,common:{}},adopted:null} as unknown as NonNullable<ProjectCouplingArchive['content']['couplingWorkspace']>;
  const before=JSON.stringify(workspace);
  const table=proposalMonthlyBillTable(workspace,{timestamps:[],hourly:{}} as unknown as CoupledResult);
  expect(table.columns).toEqual(['月份','尖峰 kWh','高峰 kWh','平时 kWh','低谷 kWh','深谷 kWh','合计 kWh']);
  expect(table.rows[0]).toEqual(['2026-11','0','1','20.1200','—','-1.5','100']);
  expect(table.rows[2]![0]).toBe('2027-01');
  expect(JSON.stringify(workspace)).toBe(before);
  workspace.input.bill.months[0]!.bandKwh[3]=null;
  Object.assign(workspace,{adopted:{preparation:{bill:{months:[{...workspace.input.bill.months[0],bandKwh:['999','999','999','999','999']}]}}}});
  expect(proposalMonthlyBillTable(workspace,{timestamps:['2030-11-01T00:00:00'],hourly:{baseLoadKwh:['999']}} as unknown as CoupledResult).rows[0]![4]).toBe('—');
});

it('does not display an absent TOU tier as a fictional zero price while retaining an applicable zero', () => {
  const bill=emptyBill('2026-11');
  bill.touPlan={schemaVersion:1,context:{countryCode:'CN',businessMonth:'2026-11'},source:{periods:[{month:Number(bill.months[0]!.month.slice(5)),dayTypeCode:'ALL_DAYS',startMinute:0,endMinute:1440,tierCode:'FLAT',order:1}]},overrides:{}} as NonNullable<typeof bill.touPlan>;
  bill.months[0]!.bandPrices=['0','1','0','0.2','0'];
  expect(proposalBillBandPrice(bill,bill.months[0]!,0)).toBeNull();
  expect(proposalBillBandPrice(bill,bill.months[0]!,2)).toBe('0');
  expect(proposalBillBandPrice(bill,bill.months[0]!,4)).toBeNull();
  bill.months[0]!.bandKwh=['0','0','0','0','0'];
  const workspace={input:{bill,common:{}},adopted:null} as unknown as NonNullable<ProjectCouplingArchive['content']['couplingWorkspace']>;
  expect(proposalMonthlyBillTable(workspace,{} as CoupledResult).rows[0]!.slice(1,6)).toEqual(['—','—','0','—','—']);
  bill.touPlan!.source!.periods[0]!.endMinute=60;
  expect(proposalBillBandPrice(bill,bill.months[0]!,0)).toBe('0');
});

it('keeps technical climate identity in the frozen request while presenting only monthly resources', () => {
  const timestamps=Array.from({length:8760},(_,h)=>new Date(Date.UTC(2026,11,1,h)).toISOString().slice(0,19));
  const request={models:[{modelCode:'PV',input:{timestamps,radiation:{unit:'W/m2',ghi:timestamps.map(stamp=>Number(stamp.slice(5,7))*100),reference:{
    sourceYear:2024,countryCode:'CN',regionObjectId:'private-region-uuid',resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64),
  }}}}]} as unknown as Partial<CoupledRequest>;
  const before=JSON.stringify(request),section=proposalClimateSection(request)!;
  expect(section.title).toBe('气候资源');
  expect(section.charts![0]!.labels).toEqual(['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']);
  expect(section.charts![0]!.series[0]!.values[0]).toBe(74.4);
  expect(section.charts![0]!.series[0]!.values[11]).toBe(892.8);
  expect(section.table!.rows[0]![0]).toBe('2026-12');
  expect(JSON.stringify(section.paragraphs)).not.toMatch(/2024|国家|UUID|SHA|private-region|资源版本|不随平台|原始/);
  expect(JSON.stringify(request)).toBe(before);
});

it('reads an explicitly saved selected-tier module count only when the frozen product and capacities agree', () => {
  const draft=newProductDraft('PV_MODULE');Object.assign(draft,{name:'已选组件',model:'P650'});
  draft.parameters={kind:'PV_MODULE',ratedPowerWp:'650'};
  const product:ProductRecord={productId:'P650',revision:1,ownership:'PLATFORM',configurationVersion:'p-v1',priceVersion:'price-v1',draft};
  const kinds=['CONSUMPTION_90','CONSUMPTION_80','CONSUMPTION_70','CONSUMPTION_60','CONSUMPTION_50','TRANSFORMER','AREA'];
  const content={couplingWorkspace:{editor:{pvManualCapacity:false},input:{modelInputs:{PV:{moduleId:couplingProductKey(product),capacityKw:'724.1',capacityTier:'CONSUMPTION_80'}}},
    adopted:{sources:{products:[product],pvCapacityPlan:{version:'PV_TIERS_PROJECT_V1',dependencySha256:'a'.repeat(64),tiers:kinds.map(kind=>({kind,status:'SUCCESS',installedCapacityKw:'724.1',moduleCount:1114,generationKwh:null}))}}}}} as unknown as DraftContentV4;
  const request={models:[{modelCode:'PV',input:{installedCapacityKw:'724.1',equipment:{module:{productId:'P650',configurationVersion:'p-v1',ratedPowerWp:'650'}}}}]} as unknown as Partial<CoupledRequest>;
  const read=()=>proposalEquipmentSection(content,[{modelCode:'PV',physical:{capacityKw:'724.1'}}],{},undefined,{},request).equipment![0]!.quantity;
  expect(read()).toBe('1114 块');
  content.couplingWorkspace!.editor.pvManualCapacity=true;
  expect(read()).toBe('—');
  content.couplingWorkspace!.editor.pvManualCapacity=false;
  content.couplingWorkspace!.input.modelInputs.PV!.capacityKw='724';
  expect(read()).toBe('—');
});

it('uses the same qualified frozen adopted bill as the existing base Excel and preserves entered zero',()=>{
  const bill=emptyBill('2026-11');bill.months[0]!.bandKwh[1]='0';
  const adopted=structuredClone(bill);adopted.months[0]!.totalKwh='300';adopted.months[0]!.bandKwh=['0','99','101','100',null];
  const workspace={input:{bill,common:{},load:{origin:'GENERATED',timestamps:[],series:{}}},adopted:{preparation:{bill:adopted}}} as unknown as NonNullable<ProjectCouplingArchive['content']['couplingWorkspace']>;
  expect(proposalMonthlyBillTable(workspace,{timestamps:[],hourly:{}} as unknown as CoupledResult).rows[0]).toEqual([bill.months[0]!.month,'0','0','101','100','—','300']);
});

it('distinguishes a complete zero-radiation month from missing data and omits an empty wind resource chapter',()=>{
  const timestamps=Array.from({length:744},(_,h)=>new Date(Date.UTC(2026,0,1,h)).toISOString().slice(0,19));
  const input={models:[{modelCode:'PV',input:{timestamps,radiation:{unit:'W/m2',ghi:timestamps.map(()=>0),reference:{sourceYear:2024}}}}]} as unknown as Partial<CoupledRequest>;
  expect(proposalClimateSection(input)!.table!.rows[0]![1]).toBe('0.00');
  const wind={models:[{modelCode:'WIND',input:{sources:{weather:{sourceYear:2024}}}}]} as unknown as Partial<CoupledRequest>;
  expect(proposalClimateSection(wind)).toBeUndefined();
});
