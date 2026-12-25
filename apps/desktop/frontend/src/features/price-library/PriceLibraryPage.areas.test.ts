import {mount,flushPromises} from '@vue/test-utils';
import {expect,it} from 'vitest';
import PriceLibraryPage from './PriceLibraryPage.vue';
import type {CatalogRecord,VerifiedLocalCatalog} from '../../application/catalogTypes';

// Synthetic published records exercise real local resolvers. No database writes.
function catalog():VerifiedLocalCatalog {
  const geo:CatalogRecord[]=[], prices:CatalogRecord[]=[];
  function row(category:string,id:string,data:Record<string,unknown>,from='2020-01',to:string|null=null):CatalogRecord {
    return {release:{releaseId:id+'-r',objectId:id,categoryCode:category,schemaVersion:category==='PROXY_TARIFF'?'3.0.0':'2.0.0',
      status:'PUBLISHED',scopeType:'GLOBAL',ownerOemId:null,businessMonth:from,businessEndMonth:to,validFrom:from+'-01T00:00:00Z',validTo:null,version:1,sourceRefs:[]},data} as CatalogRecord;
  }
  geo.push(row('ADMIN_REGION','cn',{level:'COUNTRY',regionCode:'CN',displayName:'中国',active:true,parentRegionReleaseId:null}),
    row('ADMIN_REGION','p',{level:'PROVINCE',regionCode:'CN_P',displayName:'测试省',active:true,parentRegionReleaseId:'cn-r'}));
  for(const id of ['c1','c2','c3'])geo.push(row('ADMIN_REGION',id,{level:'CITY',regionCode:id,displayName:id,active:true,parentRegionReleaseId:'p-r'}));
  geo.push(row('ADMIN_REGION','d1',{level:'COUNTY',regionCode:'d1',displayName:'d1',active:true,parentRegionReleaseId:'c1-r'}));
  for(const [id,label] of [['a','甲区5市'],['b','乙区'],['c','甲区6市']])geo.push(row('PRICE_AREA',id!,{priceAreaCode:id,displayName:label,active:true}));
  for(const [id,region,area,from,to] of [['a-c1','c1','a','2020-01','2026-08'],['c-c1','c1','c','2026-08',null],['b-c2','c2','b','2020-01',null],['b-c3','c3','b','2020-01',null]])
    geo.push(row('REGION_PRICE_AREA_BINDING',id!,{regionObjectId:region,priceAreaObjectId:area,coverageType:'COMBINATION',gridAreaObjectId:null,isDefault:false},from!,to));
  for(const y of [2025,2026])for(let n=1;n<=12;n++)for(const area of ['a','b','c']){
    if(area==='c'&&(y<2026||n<8)||area==='a'&&y===2026&&n>=8)continue;
    const month=y+'-'+String(n).padStart(2,'0');
    prices.push(row('PROXY_TARIFF',area+'-'+month,{priceAreaObjectId:area,billingPeriod:month,userCategory:'工商业用电',userType:'常规代理购电',
      billingMode:'两部制',voltageLevel:'1-10千伏',rates:[{tierCode:'FLAT',energyPrice:area==='a'?'0.1':area==='b'?'0.2':'0.3'}],components:[]},month,
      n===12?(y+1)+'-01':y+'-'+String(n+1).padStart(2,'0')));
  }
  return {packageId:'a'.repeat(64),formalRevision:1,projection:'business-1',
    'geo-grid':{contractVersion:'3.0.0',records:geo},'proxy-tariffs':{contractVersion:'3.0.0',records:prices},
    'tou-plans':{contractVersion:'3.0.0',records:[]}} as unknown as VerifiedLocalCatalog;
}
async function open(){
  const w=mount(PriceLibraryPage,{props:{catalog:catalog(),catalogStatus:'READY',countryCode:'CN',regionObjectId:'p',priceRegions:[{id:'p',label:'测试省'}]}});
  await flushPromises(); return w;
}
it('uses the chat month and city to resolve the historical area and published rate',async()=>{
  const w=mount(PriceLibraryPage,{props:{catalog:catalog(),catalogStatus:'READY',countryCode:'CN',
    regionObjectId:'p',priceRegions:[{id:'p',label:'测试省'}],initialSelection:{city:'c1',month:'2026-07'}}});
  try{
    await flushPromises();
    expect((w.get('[aria-label="选择城市"]').element as HTMLSelectElement).value).toBe('c1');
    expect(w.get('[data-month="2026-07"]').attributes('aria-pressed')).toBe('true');
    expect(w.get('[data-actual-price-area="a"]').attributes('aria-pressed')).toBe('true');
    expect(w.get('[aria-label="代理购电价矩阵"]').text()).toContain('0.1');
  }finally{w.unmount();}
});
it('shows a separate sorted actual-area row below applicability for the whole year without linked cities',async()=>{
  const w=await open();
  const row=w.get('[data-actual-price-area-row]');
  expect(row.element.previousElementSibling?.textContent).toContain('适用区域');
  expect(w.find('[data-actual-price-area-cities]').exists()).toBe(false);
  expect(w.findAll('[data-actual-price-area]').map(b=>b.attributes('data-actual-price-area'))).toEqual(['a','c','b']);
  expect(w.get('[data-actual-price-area="a"]').attributes('aria-pressed')).toBe('true');
  await w.get('[data-actual-price-area="b"]').trigger('click');
  expect(w.get('[aria-label="代理购电价矩阵"]').text()).toContain('0.2');
  await w.get('[data-month="2026-07"]').trigger('click');
  expect(w.get('[data-actual-price-area="b"]').attributes('aria-pressed')).toBe('true');
  expect(w.find('[data-actual-price-area="c"]').exists()).toBe(false);
  w.unmount();
});
it('selects the explicit city or county area and reverse selection clears incompatible state without picking a city from a multi-city area',async()=>{
  const w=await open();
  await w.get('[aria-label="选择城市"]').setValue('c1');
  await w.get('[aria-label="选择区县"]').setValue('d1');
  expect(w.get('[data-actual-price-area="a"]').attributes('aria-pressed')).toBe('true');
  await w.get('[data-actual-price-area="b"]').trigger('click');
  expect((w.get('[aria-label="选择城市"]').element as HTMLSelectElement).value).toBe('');
  expect((w.get('[aria-label="选择区县"]').element as HTMLSelectElement).value).toBe('');
  expect(w.get('[data-actual-price-area="b"]').attributes('aria-pressed')).toBe('true');
  await w.get('[aria-label="选择城市"]').setValue('c2');
  expect(w.get('[data-actual-price-area="b"]').attributes('aria-pressed')).toBe('true');
  await w.get('[data-actual-price-area="b"]').trigger('click');
  expect((w.get('[aria-label="选择城市"]').element as HTMLSelectElement).value).toBe('c2');
  w.unmount();
});
it('keeps historical area effective months and drops a manual area only when the new month cannot use it',async()=>{
  const w=await open();
  await w.get('[aria-label="选择城市"]').setValue('c1');
  await w.get('[data-actual-price-area="c"]').trigger('click');
  expect(w.get('[aria-label="代理购电价矩阵"] tbody tr:first-child').text()).not.toContain('0.3');
  expect(w.get('[aria-label="代理购电价矩阵"]').text()).toContain('0.3');
  await w.get('[data-month="2026-07"]').trigger('click');
  expect(w.get('[data-actual-price-area="a"]').attributes('aria-pressed')).toBe('true');
  expect(w.get('[aria-label="代理购电价矩阵"]').text()).toContain('0.1');
  await w.get('[data-month="2026-08"]').trigger('click');
  expect(w.get('[data-actual-price-area="c"]').attributes('aria-pressed')).toBe('true');
  expect(w.get('[aria-label="代理购电价矩阵"]').text()).toContain('0.3');
  w.unmount();
});

it('retains a legal coarse city when reverse area selection changes its descendant county',async()=>{
  const local=catalog(),geo=local['geo-grid'].records;
  local['geo-grid'].records=geo.filter(r=>!['a-c1','c-c1'].includes(r.release.objectId));
  const d1=geo.find(r=>r.release.objectId==='d1')!;
  local['geo-grid'].records.push({...structuredClone(d1),release:{...d1.release,objectId:'d2',releaseId:'d2-r'},data:{...d1.data,regionCode:'d2',displayName:'d2'}});
  const base=geo.find(r=>r.release.objectId==='b-c2')!;
  for(const [id,area] of [['d1','a'],['d2','b']])local['geo-grid'].records.push({...structuredClone(base),
    release:{...base.release,objectId:id+'-binding',releaseId:id+'-binding-r'},data:{...base.data,regionObjectId:id,priceAreaObjectId:area}});
  const w=mount(PriceLibraryPage,{props:{catalog:local,catalogStatus:'READY',countryCode:'CN',regionObjectId:'p',priceRegions:[{id:'p',label:'测试省'}]}});
  await flushPromises();await w.get('[data-month="2026-07"]').trigger('click');
  await w.get('[aria-label="选择城市"]').setValue('c1');
  await w.get('[aria-label="选择区县"]').setValue('d1');
  await w.get('[data-actual-price-area="b"]').trigger('click');
  expect((w.get('[aria-label="选择城市"]').element as HTMLSelectElement).value).toBe('c1');
  expect((w.get('[aria-label="选择区县"]').element as HTMLSelectElement).value).toBe('');
  expect(w.get('[data-actual-price-area="b"]').attributes('aria-pressed')).toBe('true');
  expect(w.get('[aria-label="代理购电价矩阵"]').text()).toContain('0.2');
  w.unmount();
});

it('shows the prices of the provincial capital until a city is chosen',async()=>{
  const local=catalog(),d1=local['geo-grid'].records.find(r=>r.release.objectId==='d1')!;
  local['geo-grid'].records.push({...structuredClone(d1),release:{...d1.release,objectId:'d2',releaseId:'d2-r'},
    data:{...d1.data,regionCode:'d2',displayName:'d2',parentRegionReleaseId:'c2-r'}});
  const w=mount(PriceLibraryPage,{props:{catalog:{...local,regionSeats:{p:'d2'}},catalogStatus:'READY',countryCode:'CN',regionObjectId:'p',priceRegions:[{id:'p',label:'测试省'}]}});
  await flushPromises();
  const matrix=()=>w.get('[aria-label="代理购电价矩阵"]').text();
  expect(w.get('[data-actual-price-area="b"]').attributes('aria-pressed')).toBe('true');
  expect(matrix()).toContain('0.2');expect(matrix()).not.toContain('0.1');
  expect(w.text()).not.toContain('请选择市或区县');
  await w.get('[aria-label="选择城市"]').setValue('c1');
  expect(matrix()).toContain('0.1');expect(matrix()).not.toContain('0.2');
  w.unmount();
});
