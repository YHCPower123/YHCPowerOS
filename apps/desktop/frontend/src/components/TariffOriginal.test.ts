import {mount,flushPromises} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
import {tariffSource} from '../application/tariffSource';
import type {ResolvedCatalogValue,CatalogContentScope} from '../application/catalogTypes';
import {invokeDesktopCommand} from '../infrastructure/desktopBridge';
import TariffOriginal from './TariffOriginal.vue';
import reviewed from '../../../../../contracts/catalog/data-distribution/business-1/tests/shandong-implementation.json';
import {validateBusinessRecord} from '../application/catalogBusiness';
import type {CatalogRecord} from '../application/catalogTypes';
vi.mock('../infrastructure/desktopBridge',()=>({invokeDesktopCommand:vi.fn()}));
const scope:CatalogContentScope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['GEO_GRID','TOU_PERIOD','PROXY_TARIFF']};
const sample={categoryCode:'PROXY_TARIFF',releaseId:'r1',sourceRefs:[{sourceTypeCode:'OFFICIAL_PUBLICATION'}],
 data:{priceAreaObjectId:'a1',sourceName:'电价公告',sourceUrl:'https://www.nea.gov.cn/example/notice.html'}} as unknown as ResolvedCatalogValue;

it('only invokes the native resolver after an explicit click and does not pass text or a URL',async()=>{
 const row=reviewed as CatalogRecord;
 expect(validateBusinessRecord(row)).toBe(true);
 const info=tariffSource(row);
 expect(info.text).toContain('威海市发展和改革委员会');
 expect(info.text).toContain('实施公告');
 expect(info.text).not.toMatch(/省政策原件|代理购电价表/);
 const source=info.original!;
 const w=mount(TariffOriginal,{props:{scope,month:'2026-10',source}});
 try{
  expect(vi.mocked(invokeDesktopCommand)).not.toHaveBeenCalled();
  expect(w.get('button').text()).toContain('打开实施公告');
  await w.get('button').trigger('click');await flushPromises();
  expect(vi.mocked(invokeDesktopCommand).mock.calls).toEqual([['open_tariff_original',{source:{kind:'TOU',
    releaseId:reviewed.release.releaseId,areaId:reviewed.data.priceAreaObjectId},month:'2026-10',scope}]]);
  vi.mocked(invokeDesktopCommand).mockRejectedValueOnce(new Error('stale'));
  await w.get('button').trigger('click');await flushPromises();
  expect(w.text()).toContain('未能打开这版原文');
  await w.setProps({scope:null});expect(w.get('button').element.disabled).toBe(true);
 }finally{w.unmount();}
});

it('does not invent a public link from a workbook, document ID, URL-like text, or edited data',()=>{
 for(const sourceUrl of [null,'file:///example.xlsx','https://example.test/notice','http://www.nea.gov.cn/doc','https://www.nea.gov.cn/']){
  const source=tariffSource({...sample,data:{...sample.data,sourceUrl},sourceRefs:[{sourceTypeCode:'APPROVED_V22_WORKBOOK_ROW',locator:'review.xlsx'}]});
  expect(source.original).toBeUndefined();expect(source.text).not.toContain('review.xlsx');
 }
 const notice=tariffSource({...sample,categoryCode:'TOU_PLAN',data:{priceAreaObjectId:'tou'},sourceRefs:[{sourceTypeCode:'OFFICIAL_PUBLICATION',locator:sample.data.sourceUrl}]});
 expect(notice.original).toBeUndefined();
 expect(tariffSource(sample).original).toBeUndefined();
 const scan=tariffSource({...sample,sourceRefs:[{sourceTypeCode:'PUBLIC_REPUBLICATION_GRID_SCAN',locator:'内部核对公告'}]});
 expect(scan.text).toContain('公开转载的电网扫描件');
 expect(scan.text).not.toMatch(/内部核对|官方原文|https:/);
 expect(scan.original).toBeUndefined();
 for(const update of [{version:3},{status:'INACTIVE'},{scopeType:'OEM'},
   {sourceRefs:[...reviewed.release.sourceRefs,...reviewed.release.sourceRefs]},
   ...[{kind:'REPRINT'},{title:'改写'},{url:'https://private.invalid/?key=not-public'},{sourceId:'other'}]
     .map(p=>({publicNotice:{...p}}))]){
   expect(tariffSource({...reviewed,release:{...reviewed.release,...update}} as CatalogRecord).original).toBeUndefined();
 }
});
