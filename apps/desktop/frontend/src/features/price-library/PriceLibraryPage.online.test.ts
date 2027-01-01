import {flushPromises,mount} from '@vue/test-utils';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {CatalogQueryPort,GeoNavigationView} from '../../application/catalogQueryWorkflow';
import type {CatalogContentScope} from '../../application/catalogTypes';
import PriceLibraryPage from './PriceLibraryPage.vue';

// The web edition: no catalogue on this computer, every month is asked for.
vi.mock('../../application/catalogBusiness',()=>({validateBusinessRecord:()=>true,validateBusinessChunk:()=>true,validateBusinessSelection:()=>true}));
beforeEach(()=>{vi.useFakeTimers({toFake:['Date'],now:new Date(2031,0,1,9)});});
afterEach(()=>{vi.useRealTimers();});

const scope:CatalogContentScope={countryCode:'CN',scopeType:'GLOBAL',ownerOemId:null,featureCodes:['TARIFF']} as CatalogContentScope;
function online(latest:string|null,published:(month:string)=>boolean,areaWithoutPrices=true){
 const release=(categoryCode:string,id:string)=>({releaseId:id,objectId:id,categoryCode,schemaVersion:'3.0.0',status:'PUBLISHED',scopeType:'GLOBAL',ownerOemId:null,sourceRefs:[],validFrom:'2020-01-01T00:00:00Z',validTo:null,businessMonth:'2020-01',businessEndMonth:null});
 const wrap=(response:object)=>({packageId:'a'.repeat(64),formalRevision:1,sourceScope:scope,response:{projection:'business-1',countryCode:'CN',...response}});
 const dimensions={userCategory:'工商业用电',userType:'常规代理购电',billingMode:'两部制',voltageLevel:'1-10千伏'};
 const item=(month:string)=>({projection:'business-1',countryCode:'CN',priceAreaObjectId:'area',simulationMonth:month,status:'RESOLVED',dimensions,record:{release:release('PROXY_TARIFF','t-'+month),
  data:{priceAreaObjectId:'area',billingPeriod:month,...dimensions,rates:[],components:[{componentCode:'AGENCY_PURCHASE_PRICE',energyPrice:'0.4321'}]}}});
 const items=(month:string|null)=>month&&published(month)?[item(month)]:[];
 const port={
  read:vi.fn(async(_scope,query)=>wrap({priceAreaObjectId:'area',simulationMonth:query.month,status:'MISSING',record:null})),
  readCollection:vi.fn(async(_scope,query)=>wrap({priceAreaObjectId:'area',simulationMonth:query.month,selection:'EXPLICIT_REQUIRED',items:items(query.month)})),
  readLatestTariffs:vi.fn(async()=>wrap({priceAreaObjectId:'area',simulationMonth:latest,latestValidMonth:true,selection:'EXPLICIT_REQUIRED',items:items(latest)})),
  // The site names the price area of a month only once that month has prices; the periods know theirs.
  readGeo:vi.fn(async(_scope,query)=>!areaWithoutPrices&&query.dimensions.catalogType==='proxy-tariffs'&&!published(query.month)
   ?wrap({contractVersion:'2.0.0',simulationMonth:query.month,status:'NO_EFFECTIVE_RELEASE',priceAreaObjectId:null,bindingReleaseId:null,record:null}):wrap({contractVersion:'2.0.0',simulationMonth:query.month,status:'RESOLVED',priceAreaObjectId:'area',bindingReleaseId:'b',
   record:{release:release('REGION_PRICE_AREA_BINDING','b'),data:{regionObjectId:'p',priceAreaObjectId:'area'}}})),
 };
 const geoNavigation={packageId:'a'.repeat(64),formalRevision:1,sourceScope:scope,month:'2031-01',response:{contractVersion:'2.0.0',countryCode:'CN',status:'RESOLVED',
  countries:[],regions:[{regionObjectId:'p',regionReleaseId:'p-r',parentRegionObjectId:null,regionCode:'CN_P',displayName:'测试省',level:'PROVINCE'}]}} as unknown as GeoNavigationView;
 const wrapper=mount(PriceLibraryPage,{props:{catalog:null,catalogStatus:'SCOPED_QUERY',countryCode:'CN',regionObjectId:'p',priceRegions:[{id:'p',label:'测试省'}],
  geoNavigation,queryPort:port as unknown as CatalogQueryPort,queryScope:scope}});
 return {wrapper,port};
}
const settle=async()=>{for(let turn=0;turn<10;turn++)await flushPromises();};
type Page=ReturnType<typeof online>['wrapper'];
const years=(page:Page)=>page.findAll('[data-year]').map(b=>b.text());
const pressed=(page:Page)=>page.findAll('[data-year]').filter(b=>b.attributes('aria-pressed')==='true').map(b=>b.text());
const prices=(page:Page)=>page.findAll('[data-price-column="agency"]').map(cell=>cell.text());

it('opens on the year before while the new year has no prices, and offers it to who picks the new year',async()=>{
 const {wrapper,port}=online('2030-12',month=>month.startsWith('2030'));
 try{
  await settle();
  expect(years(wrapper)).toEqual(['2031','2030']);expect(pressed(wrapper)).toEqual(['2030']);
  expect(prices(wrapper)).toContain('0.4321');
  await wrapper.get('[data-year="2031"]').trigger('click');await settle();
  expect(pressed(wrapper)).toEqual(['2031']);
  expect(wrapper.get('[data-year-without-prices]').text()).toContain('这个地区 2031 年还没有电价。');
  await wrapper.get('[data-year-without-prices] button').trigger('click');await settle();
  expect(pressed(wrapper)).toEqual(['2030']);expect(prices(wrapper)).toContain('0.4321');
  expect(port.readLatestTariffs).toHaveBeenCalledTimes(1);
 }finally{wrapper.unmount();}
});
it('opens on the year before when the months of the new year name no price area yet',async()=>{
 const {wrapper,port}=online(null,month=>month.startsWith('2030-0'),false);
 try{
  await settle();
  expect(years(wrapper)).toEqual(['2031','2030']);expect(pressed(wrapper)).toEqual(['2030']);
  expect(prices(wrapper)).toContain('0.4321');expect(port.readLatestTariffs).not.toHaveBeenCalled();
 }finally{wrapper.unmount();}
 const entered=online(null,month=>month==='2031-01'||month.startsWith('2030'),false);
 try{await settle();expect(pressed(entered.wrapper)).toEqual(['2031']);expect(prices(entered.wrapper)).toContain('0.4321');}finally{entered.wrapper.unmount();}
});
it('stays on the new year once a single month of it is published, with the old year still in the list',async()=>{
 const {wrapper,port}=online('2031-01',month=>month==='2031-01'||month.startsWith('2030'));
 try{
  await settle();
  expect(years(wrapper)).toEqual(['2031','2030']);expect(pressed(wrapper)).toEqual(['2031']);
  expect(prices(wrapper)).toContain('0.4321');expect(port.readLatestTariffs).not.toHaveBeenCalled();
 }finally{wrapper.unmount();}
});
it('reaches a year further back, and says plainly when a place has no prices at all',async()=>{
 const old=online('2028-05',month=>month==='2028-05');
 try{await settle();expect(years(old.wrapper)).toEqual(['2031','2030','2028']);expect(pressed(old.wrapper)).toEqual(['2028']);}finally{old.wrapper.unmount();}
 const none=online(null,()=>false);
 try{await settle();expect(pressed(none.wrapper)).toEqual(['2031']);expect(none.wrapper.get('[data-year-without-prices]').text()).toBe('这个地区还没有电价。');}finally{none.wrapper.unmount();}
});
