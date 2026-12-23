import { mount, flushPromises } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import component from './ResidentialTariffAdminView.vue';
import * as api from '../api/catalog';
import samples from '../../../../tests/fixtures/residential/review-samples.json';
vi.mock('../api/catalog',()=>({listAdminCatalog:vi.fn(),fetchPublishedGeoOptions:vi.fn(),fetchResidentialEffective:vi.fn(),fetchResidentialMonths:vi.fn(),resolvePublishedPriceArea:vi.fn(),getAdminCatalog:vi.fn(),createCatalogDraft:vi.fn(),updateCatalogDraft:vi.fn(),catalogAction:vi.fn()}));
const clone=<T,>(x:T):T=>JSON.parse(JSON.stringify(x));
const record=()=>({release:{releaseId:'draft-1',objectId:'obj-1',schemaVersion:'2.0.0',categoryCode:'RETAIL_TOU_TARIFF',scopeType:'GLOBAL',ownerOemId:null,status:'DRAFT',sourceRefs:[{sourceId:'source-1',sourceTypeCode:'OFFICIAL_PUBLICATION',locator:'source'}]},data:clone(samples.records[0]!)});
beforeEach(()=>{
  vi.mocked(api.fetchResidentialMonths).mockImplementation(async(country,area,months,scheme,fetcher,signal)=>({months:await Promise.all(months.map(async businessMonth=>({businessMonth,...await api.fetchResidentialEffective(country,area,businessMonth,scheme,fetcher,signal)})))}));
 vi.clearAllMocks();vi.mocked(api.listAdminCatalog).mockResolvedValue([record()]);
 vi.mocked(api.fetchPublishedGeoOptions).mockImplementation(async country=>({countryCode:country,status:'RESOLVED',countries:[],regions:[],priceAreas:[{priceAreaCode:country,displayName:country,priceAreaObjectId:country==='CN'?samples.records[0]!.priceAreaObjectId:samples.records[1]!.priceAreaObjectId,priceAreaReleaseId:country==='CN'?samples.records[0]!.priceAreaReleaseId:samples.records[1]!.priceAreaReleaseId}]}));
 vi.mocked(api.getAdminCatalog).mockResolvedValue(record());
 vi.mocked(api.updateCatalogDraft).mockImplementation(async (_t,_id,p)=>({...record(),data:clone(p.data as typeof samples.records[0])}));
 vi.mocked(api.catalogAction).mockImplementation(async()=>({...record(),release:{...record().release,status:'PUBLISHED'}}));
});
async function open(){const w=mount(component);await flushPromises();await w.get('[data-open-record]').trigger('click');await flushPromises();return w;}
describe('residential fixed table',()=>{
 it('edits unknown bounds and an inapplicable cycle without inventing numbers',async()=>{
  const value=record();value.data.cycle={kind:'NOT_APPLICABLE'} as any;
  value.data.seasons[0]!.tiers[0]!.lowerExclusiveKwh='UNKNOWN';value.data.seasons[0]!.tiers[0]!.upperInclusiveKwh='UNKNOWN';
  vi.mocked(api.getAdminCatalog).mockResolvedValue(value);
  const w=await open();
  expect((w.get('[aria-label="下界kWh"]').element as HTMLInputElement).value).toBe('未知');
  expect((w.get('[aria-label="上界kWh，空为不限"]').element as HTMLInputElement).value).toBe('未知');
  const cycle=w.findAll('select').find(x=>x.text().includes('自然年'))!;
  expect((cycle.element as HTMLSelectElement).value).toBe('NOT_APPLICABLE');
  await w.get('[aria-label="下界kWh"]').setValue('0');await w.get('[aria-label="下界kWh"]').setValue('未知');
  await w.get('[data-save]').trigger('click');await flushPromises();
  const payload=vi.mocked(api.updateCatalogDraft).mock.calls[0]![2] as any;
  expect(payload.data.cycle).toEqual({kind:'NOT_APPLICABLE'});
  expect(payload.data.seasons[0].tiers[0]).toMatchObject({lowerExclusiveKwh:'UNKNOWN',upperInclusiveKwh:'UNKNOWN'});w.unmount();
 });
 it('labels user workbook provenance separately from synthetic data',async()=>{
  const value=record();value.data.provenance={kind:'USER_FILE',recordId:'SYNTHETIC-fixture',version:'1',fileSha256:'a'.repeat(64),fieldPaths:{}} as any;
  vi.mocked(api.getAdminCatalog).mockResolvedValue(value);
  const w=await open();expect(w.text()).not.toContain('SYNTHETIC 测试数据');w.unmount();
 });
 it('saves decimal zero without replacing NA and reloads before publication',async()=>{
  const w=await open();
  expect(w.findAll('[data-tier-row]')).toHaveLength(3);
  await w.get('[data-price="allDayPrice-0-0"]').setValue('0');
  expect(w.get('[data-publish]').attributes('disabled')).toBeDefined();
  await w.get('[data-save]').trigger('click');await flushPromises();
  const payload=vi.mocked(api.updateCatalogDraft).mock.calls[0]![2] as any;
  expect(payload.data.seasons[0].tiers[0].allDayPrice).toEqual({status:'KNOWN',value:'0'});
  expect(payload.data.seasons[0].tiers[0].prices.FLAT).toEqual({status:'NOT_APPLICABLE',value:null});
  expect(payload.data.effectiveFromMonth).toBe('2023-01');
  await w.get('[data-reload]').trigger('click');await flushPromises();
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe('0.5380');
  await w.get('[data-publish]').trigger('click');await flushPromises();
  expect(api.catalogAction).toHaveBeenCalledWith('retail-tou-tariffs','draft-1','publish',expect.any(String));
  w.unmount();
 });
 it('country switch clears date, prices, selected area, cycle and record',async()=>{
  const w=await open();await w.get('[data-country]').setValue('VN');await flushPromises();
  expect((w.get('[data-effective-from]').element as HTMLInputElement).value).toBe('2023-01');
  expect(w.get('[data-effective-from]').attributes('type')).toBe('month');
  expect((w.get('[data-area]').element as HTMLSelectElement).value).toBe('');
  expect((w.get('[data-currency]').element as HTMLInputElement).value).toBe('');
  expect(w.text()).not.toContain('0.5380');
  expect(w.get('[data-publish]').attributes('disabled')).toBeDefined();w.unmount();
 });
 it('adds arbitrary tiers and preserves six-tier non-TOU records',async()=>{
  const vn={...record(),data:clone(samples.records[1]!)};vi.mocked(api.listAdminCatalog).mockResolvedValue([vn]);vi.mocked(api.getAdminCatalog).mockResolvedValue(vn);
  const w=mount(component);await flushPromises();await w.get('[data-country]').setValue('VN');await flushPromises();await w.get('[data-open-record]').trigger('click');await flushPromises();
  expect(w.findAll('[data-tier-row]')).toHaveLength(6);
  await w.get('[data-add-tier]').trigger('click');expect(w.findAll('[data-tier-row]')).toHaveLength(7);
  expect(w.findAll('[data-price^="FLAT"]').every(x=>x.attributes('disabled')!==undefined)).toBe(true);w.unmount();
 });
});

it('clears inapplicable period errors and errors belonging to a removed season',async()=>{
 const w=await open();await w.get('input[aria-label="峰时段"]').setValue('08:');
 expect(w.get('[data-save]').attributes('disabled')).toBeDefined();
 await w.get('select[aria-label="峰时段状态"]').setValue('NOT_APPLICABLE');
 expect(w.get('[data-save]').attributes('disabled')).toBeUndefined();
 const buttons=()=>w.findAll('button');await buttons().find(x=>x.text()==='增加季节')!.trigger('click');
 await w.get('select[aria-label="谷时段状态"]').setValue('KNOWN');await w.get('input[aria-label="谷时段"]').setValue('bad');
 await buttons().find(x=>x.text()==='移除草稿季节')!.trigger('click');
 expect(w.get('[data-save]').attributes('disabled')).toBeUndefined();w.unmount();
});

it('copies a published record into a saved editable maintenance draft',async()=>{
 const formal={...record(),release:{...record().release,status:'PUBLISHED'}};
 vi.mocked(api.listAdminCatalog).mockResolvedValue([formal]);vi.mocked(api.getAdminCatalog).mockResolvedValue(formal);
 vi.mocked(api.catalogAction).mockResolvedValue(record());
 const w=await open();expect(w.get('[data-save]').attributes('disabled')).toBeDefined();
 await w.get('[data-copy]').trigger('click');await flushPromises();
 expect(api.catalogAction).toHaveBeenCalledWith('retail-tou-tariffs','draft-1','copy',expect.any(String));
 expect(w.get('[data-save]').attributes('disabled')).toBeUndefined();
 expect(w.get('[data-publish]').attributes('disabled')).toBeUndefined();w.unmount();
});

it.each(['metadata','verified-area'])('preserves an unsaved embedded draft after a late %s update for the same scope',async(kind)=>{
 const sample=samples.records[0]!;
 const draft={...record(),release:{...record().release,categoryCode:'RETAIL_TOU_TARIFF'}};
 vi.mocked(api.listAdminCatalog).mockResolvedValue([draft]);vi.mocked(api.getAdminCatalog).mockResolvedValue(draft);
 vi.mocked(api.resolvePublishedPriceArea).mockResolvedValue({status:'RESOLVED',priceAreaObjectId:sample.priceAreaObjectId});
 const context={countryCode:'CN',year:'2025',month:'04',location:{provinceObjectId:'province',cityObjectId:null,countyObjectId:null},priceAreaObjectId:null as string|null,priceAreas:[{objectId:sample.priceAreaObjectId,releaseId:sample.priceAreaReleaseId,label:'测试价区'}]};
 const w=mount(component,{props:{context}});await flushPromises();await w.get('[data-open-record]').trigger('click');await flushPromises();
 await w.get('[data-price="allDayPrice-0-0"]').setValue('0');
 await w.setProps({context:{...context,...(kind==='metadata'?{priceAreas:[{...context.priceAreas[0]!,label:'更新后的展示名'}]}:{priceAreaObjectId:sample.priceAreaObjectId})}});await flushPromises();
 expect(w.findAll('[data-tier-row]')).toHaveLength(3);
 expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe('0');
 expect(w.emitted('guardChange')!.at(-1)).toEqual([true]);w.unmount();
});

it('preserves an edited selected-area draft when late metadata adds another compatible area',async()=>{
 const sample=samples.records[0]!;
 const draft={...record(),release:{...record().release,categoryCode:'RETAIL_TOU_TARIFF'}};
 vi.mocked(api.listAdminCatalog).mockResolvedValue([draft]);vi.mocked(api.getAdminCatalog).mockResolvedValue(draft);
 const context={countryCode:'CN',year:'2025',month:'04',location:{provinceObjectId:'province',cityObjectId:null,countyObjectId:null},priceAreaObjectId:sample.priceAreaObjectId,priceAreas:[{objectId:sample.priceAreaObjectId,releaseId:sample.priceAreaReleaseId,label:'测试价区'}]};
 const w=mount(component,{props:{context}});await flushPromises();await w.get('[data-open-record]').trigger('click');await flushPromises();
 await w.get('[data-price="allDayPrice-0-0"]').setValue('0');
 await w.setProps({context:{...context,priceAreas:[{objectId:'SYNTHETIC-area-b',releaseId:'b-r',label:'新候选'},...context.priceAreas]}});await flushPromises();
 expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe('0');
 expect(w.emitted('guardChange')!.at(-1)).toEqual([true]);w.unmount();
});

it('preserves the whole GEO evidence map through a price edit and reload',async()=>{
 const value:any=record();const refs=[{fromMonth:'2023-01',toMonthExclusive:'2025-01',priceAreaReleaseId:value.data.priceAreaReleaseId},{fromMonth:'2025-01',toMonthExclusive:null,priceAreaReleaseId:'00000000-0000-4000-8000-000000009999'}];
 value.data.priceAreaReferences=refs;vi.mocked(api.getAdminCatalog).mockResolvedValue(value);
 const w=await open();await w.get('[data-price="allDayPrice-0-0"]').setValue('0.5000');await w.get('[data-save]').trigger('click');await flushPromises();
 const payload=vi.mocked(api.updateCatalogDraft).mock.calls[0]![2] as any;
 expect(payload.data.priceAreaReferences).toEqual(refs);expect(payload.data.priceAreaReleaseId).toBe(refs[0]!.priceAreaReleaseId);
 await w.get('[data-reload]').trigger('click');await flushPromises();expect(w.text()).not.toContain('priceAreaReferences');w.unmount();
});
