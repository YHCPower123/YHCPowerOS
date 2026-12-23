import { expect, it } from 'vitest';
import { proposalEquipmentSection } from './proposalEquipment';
import { newProductDraft, type ProductRecord } from '../../application/productCatalog';
import { couplingProductKey } from '../../application/couplingCatalog';
import type { DraftContentV4 } from '../../application/workingDraft';
import { proposalBusinessFixtures } from './__fixtures__/proposalExportFixtures';
import { renderProposalHtml } from './proposalRender';
import { equipmentIllustration } from './__fixtures__/equipmentIllustration';

it('reads only the exact selected archived record, separates storage totals and never infers quantity', () => {
  const draft = newProductDraft('STORAGE'); Object.assign(draft, { name: '归档储能柜', brand: '归档品牌', model: 'MODEL-S' });
  draft.parameters = { kind: 'STORAGE', ratedEnergyKwh: '261', ratedOutputPowerKw: '125' };
  const record: ProductRecord = { productId: 'S', revision: 1, ownership: 'PLATFORM', configurationVersion: 'v1', priceVersion: 'p1', draft };
  const content = { couplingWorkspace: { input: { modelInputs: { STORAGE: { productId: couplingProductKey(record) } } }, adopted: { sources: { products: [record] } } } } as unknown as DraftContentV4;
  const before = JSON.stringify(content), section = proposalEquipmentSection(content, [{ modelCode: 'STORAGE', physical: { capacityKw: '250', capacityKwh: '522' } }]);
  expect(section.title).toBe('设备选型与装机配置');
  expect(section.equipment![0]).toMatchObject({ name: '归档储能柜', brand: '归档品牌', model: 'MODEL-S', quantity: '—', totalPower: '250 kW', totalCapacity: '522 kWh' });
  expect(section.equipment![0]!.specification).toContain('261 kWh');
  expect(JSON.stringify(content)).toBe(before);
  content.couplingWorkspace!.input.modelInputs.STORAGE!.productId = 'other';
  expect(proposalEquipmentSection(content, [{ modelCode: 'STORAGE', physical: { capacityKw: '125', capacityKwh: '261' } }]).equipment![0]!.model).toBe('—');
});

it('keeps explicit adopted counts including zero and never treats financial price quantity as device count', () => {
  const content = { couplingWorkspace: { input: { modelInputs: { CHARGING: { count: 0 }, DIESEL: { count: 3 }, PV: { inverterId: null, inverterQuantity: 2 } } } } } as unknown as DraftContentV4;
  const section = proposalEquipmentSection(content, [
    { modelCode: 'CHARGING', physical: { capacityKw: '0' } }, { modelCode: 'DIESEL', physical: { capacityKw: '300' } }, { modelCode: 'PV', physical: { capacityKw: '200' } },
  ]);
  expect(section.equipment!.map(item => item.quantity)).toEqual(['0 台', '3 台', '—', '2 台']);
  const pv = proposalEquipmentSection(content, [{ modelCode: 'PV', physical: { capacityKw: '200' } }], { PV: '9 元/Wp' }, undefined, { PV: '1800000 元' });
  expect(pv.equipment!.filter(item => item.investmentTotal === '1800000 元')).toHaveLength(1);
  expect(pv.equipment![1]!.investmentPrice).toBe('');
});

it('uses saved charging equipment power times count instead of the observed running peak',()=>{
 const content={couplingWorkspace:{input:{modelInputs:{CHARGING:{count:3,ratedPowerKw:'240'}}}}} as unknown as DraftContentV4;
 const request={models:[{modelCode:'CHARGING',input:{equipment:[{count:3,ratedPowerKw:'240'}]}}]} as any;
 const models=[{modelCode:'CHARGING' as const,physical:{capacityKw:'191.1'}}];
 const before=JSON.stringify([content,models,request]);
 const item=proposalEquipmentSection(content,models,{},undefined,{},request).equipment![0]!;
 expect(item).toMatchObject({quantity:'3 台',totalPower:'720 kW'});
 expect(item.specification).toContain('240 kW');
 expect(JSON.stringify([content,models,request])).toBe(before);
 // Legacy archives with explicit saved settings remain usable, without a new catalogue read.
 expect(proposalEquipmentSection(content,models).equipment![0]!.totalPower).toBe('720 kW');
});
it('does not replace missing or conflicting charging equipment facts with a running peak',()=>{
 const content={couplingWorkspace:{input:{modelInputs:{CHARGING:{count:3,ratedPowerKw:'240'}}}}} as unknown as DraftContentV4;
 const models=[{modelCode:'CHARGING' as const,physical:{capacityKw:'191.1'}}];
 const conflict={models:[{modelCode:'CHARGING',input:{equipment:[{count:2,ratedPowerKw:'240'}]}}]} as any;
 expect(proposalEquipmentSection(content,models,{},undefined,{},conflict).equipment![0]).toMatchObject({quantity:'—',totalPower:'—'});
 delete content.couplingWorkspace!.input.modelInputs.CHARGING!.ratedPowerKw;
 expect(proposalEquipmentSection(content,models).equipment![0]!.totalPower).toBe('—');
 Object.assign(content.couplingWorkspace!.input.modelInputs.CHARGING!,{count:0,ratedPowerKw:'240'});
 expect(proposalEquipmentSection(content,models).equipment![0]).toMatchObject({quantity:'0 台',totalPower:'0 kW'});
});

it('retains an exact legacy selected label without guessing its brand or model', () => {
  const content = { couplingWorkspace: { input: { modelInputs: { STORAGE: { productId: 'selected' } } }, adopted: { sources: null,
    preparation: { physicalFields: { STORAGE: [{ key: 'productId', options: [{ value: 'selected', label: '原始归档名称与选型文字' }] }] } } } } } as unknown as DraftContentV4;
  const item = proposalEquipmentSection(content, [{ modelCode: 'STORAGE', physical: { capacityKw: '125', capacityKwh: '261' } }]).equipment![0]!;
  expect(item.name).toBe('原始归档名称与选型文字'); expect(item.brand).toBe('—'); expect(item.model).toBe('—');
});
it('does not merge different frozen charging identities or mislabel them with one archived product',()=>{
 const draft=newProductDraft('CHARGING');Object.assign(draft,{name:'已选充电设备A',model:'A-240'});
 const record:ProductRecord={productId:'A',revision:1,ownership:'PLATFORM',configurationVersion:'v1',priceVersion:'p1',draft};
 const content={couplingWorkspace:{input:{modelInputs:{CHARGING:{productId:couplingProductKey(record),count:3,ratedPowerKw:'240'}}},adopted:{sources:{products:[record]}}}} as unknown as DraftContentV4;
 const model=[{modelCode:'CHARGING' as const,physical:{capacityKw:'191.1'}}];
 for(const equipment of [
  [{productId:'A',configurationVersion:'v1',count:1,ratedPowerKw:'240'},{productId:'B',configurationVersion:'v1',count:2,ratedPowerKw:'240'}],
  [{productId:'B',configurationVersion:'v1',count:3,ratedPowerKw:'240'}],
  [{productId:'A',configurationVersion:'v2',count:3,ratedPowerKw:'240'}],
 ]){
  const item=proposalEquipmentSection(content,model,{},undefined,{}, {models:[{modelCode:'CHARGING',input:{equipment}}]} as any).equipment![0]!;
  expect(item).toMatchObject({quantity:'—',totalPower:'—',model:'—'});expect(item.media).toBeUndefined();
 }
});

it('builds clean business examples through the real selected-product archive and contains no QA sections or marker metric', () => {
  for (const { document } of proposalBusinessFixtures()) {
    const section = document.sections.find(section => section.title === '设备选型与装机配置')!;
    expect(section.equipment![0]!.model).toBe('LAYOUT-S-A（合成）');
    expect(section.equipment![0]!.media?.configurationVersion).toBe('fixture-v1');
    const html = renderProposalHtml(document);
    for (const marker of ['合成口径与明细核验', '合成宽表核验', '-12.3400', '=SYNTHETIC']) expect(html).not.toContain(marker);
    expect(document.sections.flatMap(section => section.metrics ?? []).some(metric => metric.label === '零值' || metric.label === '负值')).toBe(false);
  }
});

it('renders equipment data without fetching a gallery and preserves already embedded snapshots',()=>{
    const section = { title: '设备选型与装机配置', equipment: [{ name: '设备', brand: '品牌', model: '型号', specification: '单台规格', quantity: '2 台', totalPower: '250 kW', totalCapacity: '522 kWh', investmentPrice: '待补', media: { productId: 'S', configurationVersion: 'v1', ownership: 'PLATFORM' as const } }] };
    const document={title:'归档方案',versionLabel:'',sections:[section]};
    expect(renderProposalHtml(document)).not.toContain('/product-images/');
    const stored={...document,sections:[{...section,equipment:[{...section.equipment[0]!,image:equipmentIllustration}]}]};
    const before=JSON.stringify(stored);
    expect(renderProposalHtml(stored)).toContain(equipmentIllustration);
    expect(JSON.stringify(stored)).toBe(before);
});
