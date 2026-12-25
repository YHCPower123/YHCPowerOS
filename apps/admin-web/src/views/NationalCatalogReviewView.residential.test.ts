import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import View from './NationalCatalogReviewView.vue';
import * as catalog from '../api/catalog';
import * as imports from '../api/catalogImport';
import samples from '../../../../tests/fixtures/residential/review-samples.json';

vi.mock('../api/catalogImport', async original => ({
  ...await original<typeof import('../api/catalogImport')>(),
  getCatalogUiSnapshot: vi.fn().mockResolvedValue(null),
  listCatalogImportRegions:vi.fn().mockResolvedValue([]),
  listCatalogImportCandidates: vi.fn().mockResolvedValue({items:[],total:0,page:1}),
  getCatalogImportSummary: vi.fn().mockResolvedValue({candidateCount:0,classificationCounts:{},catalogTypeCounts:{},issueSeverityCounts:{}}),
}));
vi.mock('../api/catalog', async original => ({
  ...await original<typeof import('../api/catalog')>(),
  listAdminCatalog:vi.fn(), fetchPublishedGeoOptions:vi.fn(), resolvePublishedPriceArea:vi.fn(), createPriceAreaYearResolver:vi.fn(),
  fetchPublishedTariffYear:vi.fn(), fetchTouEffectiveYear:vi.fn(), fetchRetailTouEffective:vi.fn(),
  fetchResidentialEffective:vi.fn(),fetchResidentialMonths:vi.fn(), getAdminCatalog:vi.fn(),
  updateCatalogDraft:vi.fn(), catalogAction:vi.fn(),
}));
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
const makeRecord=(index=0)=>({release:{releaseId:`r-${index}`,objectId:`o-${index}`,categoryCode:'RETAIL_TOU_TARIFF',schemaVersion:'2.0.0',status:'PUBLISHED',scopeType:'GLOBAL',ownerOemId:null,sourceRefs:[{sourceId:'source-test',sourceTypeCode:'SOURCE_REVIEW',locator:'TEST fixture'}]},data:{...clone(samples.records[index]!),...samples.records[index]!.countryCode==='CN'?{countryCode:'TH'}:{}}});
let records:ReturnType<typeof makeRecord>[];
const mounted:ReturnType<typeof mount>[]=[];
beforeEach(()=>{ vi.setSystemTime(new Date("2026-12-22T00:00:00Z"));
  vi.mocked(catalog.fetchResidentialMonths).mockImplementation(async(country,area,months,scheme,fetcher,signal)=>({months:await Promise.all(months.map(async businessMonth=>({businessMonth,...await catalog.fetchResidentialEffective(country,area,businessMonth,scheme,fetcher,signal)})))}));
  vi.clearAllMocks(); records=[makeRecord(0),makeRecord(1),makeRecord(5)];
  vi.mocked(imports.getCatalogUiSnapshot).mockResolvedValue(null as any);
  vi.mocked(catalog.listAdminCatalog).mockImplementation(async type=>type==='retail-tou-tariffs'?clone(records):[]);
  vi.mocked(catalog.fetchPublishedGeoOptions).mockImplementation(async country=>({countryCode:country,status:'RESOLVED',
    countries:['CN','TH','VN'].map(code=>({countryCode:code,displayName:{CN:'中国',TH:'其他国家',VN:'越南'}[code]!,regionObjectId:code,regionReleaseId:code+'-r'})),
    regions:[{regionCode:country+'-P',displayName:country==='CN'?'浙江省':'河内市',level:'PROVINCE',regionObjectId:country+'-p',regionReleaseId:country+'-pr',parentRegionObjectId:country},
      {regionCode:country+'-C',displayName:'样例城市',level:'CITY',regionObjectId:country+'-c',regionReleaseId:country+'-cr',parentRegionObjectId:country+'-p'},
      {regionCode:country+'-D',displayName:'样例区县',level:'COUNTY',regionObjectId:country+'-d',regionReleaseId:country+'-dr',parentRegionObjectId:country+'-c'}],
    priceAreas:[{priceAreaCode:country,displayName:country+'测试价区',priceAreaObjectId:samples.records[country==='VN'?1:0]!.priceAreaObjectId,priceAreaReleaseId:samples.records[country==='VN'?1:0]!.priceAreaReleaseId}],
    residentialAreaBindings:[{regionObjectId:country+'-p',priceAreaObjectId:samples.records[country==='VN'?1:0]!.priceAreaObjectId,coverageType:'PROVINCE_DEFAULT'}]}));
  vi.mocked(catalog.resolvePublishedPriceArea).mockImplementation(async (_location,_month,country)=>({status:'RESOLVED',priceAreaObjectId:samples.records[country==='VN'?1:0]!.priceAreaObjectId}));
  vi.mocked(catalog.createPriceAreaYearResolver).mockImplementation((_year,country,fetcher,signal)=>
    (location,month,area)=>catalog.resolvePublishedPriceArea(location,month,country,area,fetcher,signal));
  vi.mocked(catalog.fetchPublishedTariffYear).mockResolvedValue({priceAreaObjectId:'',year:2025,items:[]});
  vi.mocked(catalog.fetchTouEffectiveYear).mockResolvedValue({priceAreaObjectId:'',year:2025,months:[]});
  vi.mocked(catalog.fetchResidentialEffective).mockImplementation(async (country,area,month,scheme)=>{const record=records.find(r=>r.release.status==='PUBLISHED'&&r.data.countryCode===country&&r.data.priceAreaObjectId===area&&r.data.schemeCode===scheme&&r.data.effectiveFromMonth<=month&&(!r.data.effectiveToMonthExclusive||month<r.data.effectiveToMonthExclusive))??null;return {status:record?'RESOLVED':'MISSING',record};});
  vi.mocked(catalog.getAdminCatalog).mockImplementation(async (_type,id)=>records.find(r=>r.release.releaseId===id)!);
});
afterEach(()=>{mounted.splice(0).forEach(w=>w.unmount());vi.restoreAllMocks();});
async function chip(w:ReturnType<typeof mount>,label:string,value:string){const row=w.findAll('.filter-row').find(r=>r.find('strong').text()===label)!;const button=row.findAll('button').find(b=>b.text()===value);expect(button,`${label} offers ${value}`).toBeDefined();await button!.trigger('click');await flushPromises();}
async function open(){const w=mount(View,{props:{initialCatalogType:'proxy-tariffs'}});mounted.push(w);await flushPromises();return w;}
async function select(w:ReturnType<typeof mount>,country='TH',month='4月'){
  await w.get('[data-country-select]').setValue(country);await flushPromises();
  await chip(w,'用电分类','居民用电');
  await w.get('[data-region-cascade] select').setValue(country+'-P');await flushPromises();
  await chip(w,'查询年度','2025');await chip(w,'查询月份',month);
}

it('offers residents here for other countries only; China has its own page',async()=>{
  const w=await open(),offered=()=>w.findAll('.filter-row').find(r=>r.find('strong').text()==='用电分类')?.findAll('button').map(b=>b.text())??[];
  expect(offered()).not.toContain('居民用电');
  await w.get('[data-country-select]').setValue('TH');await flushPromises();
  expect(offered()).toContain('居民用电');
});
it('does not reload identical identity metadata for resident months or a repeated category click',async()=>{
  const w=await open();await select(w);
  const reads=vi.mocked(catalog.fetchPublishedGeoOptions).mock.calls.length;
  await chip(w,'查询月份','5月');await chip(w,'用电分类','居民用电');
  expect(catalog.fetchPublishedGeoOptions).toHaveBeenCalledTimes(reads);
});
it('uses the original cascade and month controls to show the three-tier core table',async()=>{
  const w=await open();await select(w);
  await w.findAll('[data-region-cascade] select')[1]!.setValue('TH-C');await flushPromises();
  await w.findAll('[data-region-cascade] select')[2]!.setValue('TH-D');await flushPromises();
  expect(catalog.fetchResidentialEffective).toHaveBeenCalledWith('TH',samples.records[0]!.priceAreaObjectId,'2025-04',samples.records[0]!.schemeCode,expect.anything(),expect.any(AbortSignal));
  expect(w.findAll('[data-tier-row]')).toHaveLength(3);
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe('0.5380');
  expect(w.find('[data-residential-view] [data-country]').exists()).toBe(false);
  expect(w.find('[data-residential-view] [data-area]').exists()).toBe(false);
  await chip(w,'用电分类','工商业用电');
  expect(w.find('[data-residential-view]').exists()).toBe(false);
});
it('keeps the resident selection across CN→VN, resolves May policy and never calls industrial retail',async()=>{
  const w=await open();await select(w,'VN','5月');
  expect(w.findAll('[data-tier-row]')).toHaveLength(6);
  expect(catalog.fetchResidentialEffective).toHaveBeenCalledWith('VN',samples.records[1]!.priceAreaObjectId,'2025-05',samples.records[5]!.schemeCode,expect.anything(),expect.any(AbortSignal));
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe(samples.records[5]!.seasons[0]!.tiers[0]!.allDayPrice.value);
  expect(catalog.fetchRetailTouEffective).not.toHaveBeenCalled();
  expect(w.find('[data-retail-tou-view]').exists()).toBe(false);
});
it.each([['2023','1月',1],['2024','11月',4],['2025','6月',5]] as const)('reads VN %s %s through existing identities when monthly GEO predates ingestion',async(year,month,index)=>{
  records=samples.records.map((_,i)=>makeRecord(i));
  const original=vi.mocked(catalog.fetchPublishedGeoOptions).getMockImplementation()!;
  vi.mocked(catalog.fetchPublishedGeoOptions).mockImplementation(async(country,businessMonth,...rest)=>{
    const geo=await original(country,businessMonth,...rest);
    return {...geo,priceAreas:businessMonth&&businessMonth<'2025-07'?[]:geo.priceAreas,
      residentialAreaBindings:geo.priceAreas.map(a=>({regionObjectId:country+'-p',priceAreaObjectId:a.priceAreaObjectId,coverageType:'COMBINATION' as const}))};
  });
  vi.mocked(catalog.resolvePublishedPriceArea).mockResolvedValue({status:'NO_EFFECTIVE_RELEASE',priceAreaObjectId:null});
  const w=await open();await select(w,'VN');await chip(w,'查询年度',year);await chip(w,'查询月份',month);
  expect(w.findAll('[data-actual-price-area]')).toHaveLength(1);
  expect(w.findAll('[data-tier-row]')).toHaveLength(6);
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe(samples.records[index]!.seasons[0]!.tiers[0]!.allDayPrice.value);
  expect(catalog.fetchRetailTouEffective).not.toHaveBeenCalled();
});
it('shows an explicit empty state when the selected country and month have no residential data',async()=>{
  records=[];const w=await open();await select(w);
  expect(w.get('[data-residential-view]').text()).toContain('暂无居民电价');
  expect(w.findAll('[data-tier-row]')).toHaveLength(0);
  expect(catalog.fetchResidentialEffective).not.toHaveBeenCalled();
});
it('requires an explicit choice between real schemes rather than selecting the first list item',async()=>{
  const other=makeRecord();other.release.releaseId='other';other.data.schemeCode='OTHER';other.data.displayName='另一居民方案';records.push(other);
  const w=await open();await select(w);
  expect(w.get('[data-residential-scheme]').text()).toContain('另一居民方案');
  expect(catalog.fetchResidentialEffective).not.toHaveBeenCalled();
  expect(w.findAll('[data-tier-row]')).toHaveLength(0);
  await w.get('[data-residential-scheme]').setValue('OTHER');await flushPromises();
  expect(w.findAll('[data-tier-row]')).toHaveLength(3);
});

it.each(['权限不足 403','授权适配器未配置 503'])('reports %s separately from missing catalog data',async(message)=>{
  vi.mocked(catalog.listAdminCatalog).mockRejectedValue(new Error(message));
  const w=await open();await select(w);
  expect(w.get('[data-residential-view]').text()).toContain(message);
  expect(w.find('[data-residential-missing]').exists()).toBe(false);
  expect(w.findAll('[data-tier-row]')).toHaveLength(0);
});
it('rejects a detail response for a different release instead of showing its values',async()=>{
  vi.mocked(catalog.fetchResidentialEffective).mockResolvedValue({status:'RESOLVED',record:{...makeRecord(),release:{...makeRecord().release,releaseId:'fresh-release'}}});
  vi.mocked(catalog.getAdminCatalog).mockResolvedValue({...makeRecord(),release:{...makeRecord().release,releaseId:'wrong-release'}});
  const w=await open();await select(w);
  expect(w.findAll('[data-tier-row]')).toHaveLength(0);
  expect(w.get('[data-residential-view]').text()).toContain('内容刚刚有变化');
});
it('drops a late CN detail after switching to VN',async()=>{
  let complete!:(value:ReturnType<typeof makeRecord>)=>void;
  const late=new Promise<ReturnType<typeof makeRecord>>(resolve=>{complete=resolve;});
  const original=vi.mocked(catalog.fetchResidentialEffective).getMockImplementation()!;
  vi.mocked(catalog.fetchResidentialEffective).mockImplementation(async(...args)=>args[0]==='TH'?{status:'RESOLVED',record:{...makeRecord(),release:{...makeRecord().release,releaseId:'fresh-release'}}}:original(...args));
  vi.mocked(catalog.getAdminCatalog).mockImplementation(async(_type,id)=>id==='fresh-release'?late:records.find(r=>r.release.releaseId===id)!);
  const w=await open();await select(w);
  await w.get('[data-country-select]').setValue('VN');await flushPromises();
  complete(makeRecord());await flushPromises();
  expect(w.findAll('[data-tier-row]')).toHaveLength(0);
  await w.get('[data-region-cascade] select').setValue('VN-P');await flushPromises();
  await chip(w,'查询月份','5月');
  expect(w.findAll('[data-tier-row]')).toHaveLength(6);
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).not.toBe('0.5380');
});
it('shows actual year policy versions and selects the right-open April/May boundary',async()=>{
  records=samples.records.map((_,index)=>makeRecord(index));
  const w=await open();await select(w,'VN','4月');
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe(samples.records[4]!.seasons[0]!.tiers[0]!.allDayPrice.value);
  await chip(w,'查询月份','5月');
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe(samples.records[5]!.seasons[0]!.tiers[0]!.allDayPrice.value);
  await chip(w,'查询月份','全部');
  expect(w.get('[data-residential-view]').text()).toContain('这一年有多份电价');
  expect(w.findAll('[data-tier-row]')).toHaveLength(0);
  expect(w.get('[data-residential-view]').text()).toContain('2024-10');
  expect(w.get('[data-residential-view]').text()).toContain('2025-05');
});
it.each([1,2,3,4,5])('displays all six tiers verbatim for VN review policy %i at its explicit start month',async(index)=>{
  records=samples.records.map((_,i)=>makeRecord(i));
  const source=samples.records[index]!;
  const w=await open();await select(w,'VN','5月');
  await chip(w,'查询年度',source.effectiveFromMonth.slice(0,4));
  await chip(w,'查询月份',`${Number(source.effectiveFromMonth.slice(5))}月`);
  expect(w.findAll('[data-tier-row]')).toHaveLength(6);
  for(let tier=0;tier<6;tier++){
    expect((w.get(`[data-price="allDayPrice-0-${tier}"]`).element as HTMLInputElement).value).toBe(source.seasons[0]!.tiers[tier]!.allDayPrice.value);
    expect(w.get(`[data-price="FLAT-0-${tier}"]`).attributes('disabled')).toBeDefined();
  }
  expect((w.get('[data-currency]').element as HTMLInputElement).value).toBe('VND');
  expect((w.get('[data-effective-from]').element as HTMLInputElement).value).toBe(source.effectiveFromMonth);
});
it('saves, reloads and publishes an embedded draft while protecting the shared filters',async()=>{
  const draft=makeRecord();draft.release.status='DRAFT';draft.release.releaseId='draft';records=[draft];
  vi.mocked(catalog.updateCatalogDraft).mockImplementation(async(_type,_id,payload)=>{draft.data=clone(payload.data) as typeof draft.data;return clone(draft);});
  vi.mocked(catalog.catalogAction).mockImplementation(async()=>{draft.release.status='PUBLISHED';return clone(draft);});
  const w=await open();await select(w);await w.get('[data-open-record]').trigger('click');await flushPromises();
  await w.get('[data-price="allDayPrice-0-0"]').setValue('0');
  expect(w.get('[data-country-select]').attributes('disabled')).toBeDefined();
  expect(w.get('[data-region-cascade]').attributes('disabled')).toBeDefined();
  await w.get('[data-save]').trigger('click');await flushPromises();
  expect(w.get('[data-country-select]').attributes('disabled')).toBeUndefined();
  await w.get('[data-reload]').trigger('click');await flushPromises();
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe('0');
  await w.get('[data-publish]').trigger('click');await flushPromises();
  expect(w.find('[data-copy]').exists()).toBe(true);
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe('0');
  expect(w.get('[data-residential-view]').text()).toContain('等待核对');
});

it('keeps both verified areas available when entering residents after an industrial province/month selection',async()=>{
  const first=makeRecord(),second=makeRecord();second.release.releaseId='area-b-r';second.data.priceAreaObjectId='area-b';records=[first,second];
  vi.mocked(catalog.fetchPublishedGeoOptions).mockResolvedValue({countryCode:'CN',status:'RESOLVED',countries:[{countryCode:'CN',displayName:'中国',regionObjectId:'cn',regionReleaseId:'cn-r'}],
    regions:[{regionCode:'CN_P_33',displayName:'浙江省（测试）',level:'PROVINCE',regionObjectId:'province',regionReleaseId:'province-r',parentRegionObjectId:'cn'}],
    priceAreas:records.map(r=>({priceAreaCode:r.data.priceAreaObjectId,priceAreaObjectId:r.data.priceAreaObjectId,priceAreaReleaseId:r.data.priceAreaReleaseId,displayName:r.data.priceAreaObjectId})),
    residentialAreaBindings:records.map(r=>({regionObjectId:'province',priceAreaObjectId:r.data.priceAreaObjectId,coverageType:'COMBINATION'}))});
  vi.mocked(imports.getCatalogUiSnapshot).mockResolvedValue({catalogType:'proxy-tariffs',generation:1,sourceUpdatedAt:'2026-10-03',provinces:[],regionGroups:[],summary:{candidateCount:0},priceAreas:records.map(r=>({provinceCode:'33',objectId:r.data.priceAreaObjectId,displayName:r.data.priceAreaObjectId,cityNames:[],isDefault:false}))} as any);
  vi.mocked(catalog.resolvePublishedPriceArea).mockImplementation(async(_location,_month,_country,area)=>({status:area?'RESOLVED':'AMBIGUOUS_MATCH',priceAreaObjectId:area??null}));
  const w=await open();await chip(w,'查询年度','2025');await chip(w,'查询月份','4月');
  await w.get('[data-region-cascade] select').setValue('CN_P_33');await flushPromises();
  expect(w.findAll('[data-actual-price-area]')).toHaveLength(2);
  await chip(w,'用电分类','居民用电');
  expect(w.findAll('[data-actual-price-area]')).toHaveLength(2);
  expect(w.get('[data-residential-view]').text()).toContain('请选择适用的实际电价区域');
  expect(w.findAll('[data-tier-row]')).toHaveLength(0);
  await w.get('[data-actual-price-area="area-b"]').trigger('click');await flushPromises();
  expect(w.findAll('[data-tier-row]')).toHaveLength(3);
  expect(catalog.fetchResidentialEffective).toHaveBeenLastCalledWith('CN','area-b','2025-04',first.data.schemeCode,expect.anything(),expect.any(AbortSignal));
});
it('preserves the embedded draft on a repeated resident category click without refreshing metadata',async()=>{
  const draft=makeRecord();draft.release.status='DRAFT';records=[draft];
  const w=await open();await select(w);await w.get('[data-open-record]').trigger('click');await flushPromises();
  const reads=vi.mocked(catalog.fetchPublishedGeoOptions).mock.calls.length;
  await chip(w,'用电分类','居民用电');
  await w.get('[data-price="allDayPrice-0-0"]').setValue('0');
  expect(catalog.fetchPublishedGeoOptions).toHaveBeenCalledTimes(reads);
  expect(w.get('[data-country-select]').attributes('disabled')).toBeDefined();
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe('0');
});
it('keeps the saved draft and its prices visible after publication fails',async()=>{
  const draft=makeRecord();draft.release.status='DRAFT';records=[draft];
  vi.mocked(catalog.catalogAction).mockRejectedValue(new Error('发布失败：目录冲突 409'));
  const w=await open();await select(w);await w.get('[data-open-record]').trigger('click');await flushPromises();
  await w.get('[data-publish]').trigger('click');await flushPromises();
  expect(w.get('[data-residential-view]').text()).toContain('发布失败：目录冲突 409');
  expect((w.get('[data-price="allDayPrice-0-0"]').element as HTMLInputElement).value).toBe('0.5380');
  expect(w.find('[data-copy]').exists()).toBe(false);
  expect(w.get('[data-publish]').attributes('disabled')).toBeUndefined();
  expect(catalog.fetchResidentialEffective).not.toHaveBeenCalled();
});
