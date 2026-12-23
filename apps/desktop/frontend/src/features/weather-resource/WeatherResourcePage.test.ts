import {mount,flushPromises} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
import WeatherResourcePage from './WeatherResourcePage.vue';
import type {WeatherResourcePort,WeatherMonth,WeatherDistribution} from '../../application/weatherResourceWorkflow';

it('uses the saved selection receipt on the same page after updating its directory and changing month',async()=>{
 const reference={countryCode:'CN',regionObjectId:'county',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
 const manifest:WeatherDistribution={countryCode:'CN',sourceYear:2024,regions:[
  {regionObjectId:'province',parentRegionObjectId:null,level:'PROVINCE',displayName:'合成省'},
  {regionObjectId:'city',parentRegionObjectId:'province',level:'CITY',displayName:'合成市'},
  {regionObjectId:'county',parentRegionObjectId:'city',level:'COUNTY',displayName:'合成县'}],resources:[
   {regionObjectId:'county',displayName:'合成县',level:'COUNTY',year:2024,resourceVersion:reference.resourceVersion}]};
 const port:WeatherResourcePort={distribution:vi.fn(async()=>structuredClone(manifest)),month:vi.fn(async(_country,_region,_year,version,month,field):Promise<WeatherMonth>=>({
  year:2024,month,field,unit:'W/m2',reference:{...reference,resourceVersion:version},values:[0,null],coverage:[[1,1,1,1],[0,1,0,1]],
  resource:{displayName:'合成县',level:'COUNTY'},summary:{validHours:1,expectedHours:2,min:0,max:0},annualSummary:{quality:'WARNING'},cached:true}))};
 const w=mount(WeatherResourcePage,{props:{port,canSelect:true},global:{stubs:{WeatherDailyCurves:true}}});
 try{
  await flushPromises();const selects=w.findAll('select');
  await selects[1]!.setValue('province');await flushPromises();await selects[2]!.setValue('city');await flushPromises();await selects[3]!.setValue('county');await flushPromises();
  await w.get('[data-select-project]').trigger('click');expect(w.emitted('select-reference')).toEqual([[reference]]);
  await w.setProps({pinned:{...reference}});await flushPromises();manifest.resources[0]!.resourceVersion='c'.repeat(64);
  await w.get('header button').trigger('click');await flushPromises();await w.get('[data-month]').setValue('2');await flushPromises();
  expect(vi.mocked(port.month).mock.calls.at(-1)).toEqual(['CN','county',2024,reference.resourceVersion,2,'ghi_w_m2']);
  await w.get('[data-select-project]').trigger('click');expect(w.emitted('select-reference')?.at(-1)).toEqual([reference]);
 }finally{w.unmount();}
});
it('attributes independent government-seat geometry without relabeling the original CITY average',async()=>{
 const reference={countryCode:'CN',regionObjectId:'city',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
 const distribution:WeatherDistribution={countryCode:'CN',sourceYear:2024,regions:[{regionObjectId:'province',parentRegionObjectId:null,level:'PROVINCE',displayName:'合成省'},{regionObjectId:'city',parentRegionObjectId:'province',level:'CITY',displayName:'合成市'}],resources:[{regionObjectId:'city',displayName:'合成市',level:'CITY',year:2024,resourceVersion:reference.resourceVersion}]};
 const port:WeatherResourcePort={distribution:async()=>distribution,month:async(_c,_r,_y,_v,month,field)=>({year:2024,month,field,unit:'W/m2',reference,values:[1],coverage:[[1,1,1,1]],resource:{displayName:'合成市',level:'CITY'},summary:{validHours:1,expectedHours:1,min:1,max:1},annualSummary:{quality:'OK'},cached:true,coordinateReference:{kind:'GOVERNMENT_SEAT',sequenceReference:reference,latitudeDeg:23,longitudeDeg:113,coordinateVersion:'c'.repeat(64),coordinateSource:'GeoNames · WGS84 · CC BY 4.0',governmentSeat:{seatName:'南城街道'}}})};
 const w=mount(WeatherResourcePage,{props:{port,pinned:reference},global:{stubs:{WeatherDailyCurves:true}}});
 try{await flushPromises();expect(w.get('[data-coordinate-source]').text()).toContain('南城街道');expect(w.get('[data-coordinate-source]').text()).toContain('GeoNames');expect(w.get('.summary').text()).toContain('市级平均');expect(w.findAll('[data-coordinate-source] a').map(a=>a.attributes('href'))).toContain('https://creativecommons.org/licenses/by/4.0/');}finally{w.unmount();}
});
it('shows the county where the government sits when only a province or city is chosen',async()=>{
 const row=(regionObjectId:string,parentRegionObjectId:string|null,level:'PROVINCE'|'CITY'|'COUNTY',displayName:string)=>({regionObjectId,parentRegionObjectId,level,displayName});
 const regions=[row('province',null,'PROVINCE','合成省'),row('city','province','CITY','合成市'),row('seat','city','COUNTY','政府区'),row('bare','city','COUNTY','无数据县')];
 const manifest:WeatherDistribution={countryCode:'CN',sourceYear:2024,regions,resources:regions.slice(0,3).map(r=>({regionObjectId:r.regionObjectId,displayName:r.displayName,level:r.level,year:2024,resourceVersion:'a'.repeat(64)}))};
 const month=vi.fn(async(_c:string,region:string,_y:number,version:string,month:number,field:string):Promise<WeatherMonth>=>({year:2024,month,field,unit:'W/m2',
  reference:{countryCode:'CN',regionObjectId:region,sourceYear:2024,resourceVersion:version,artifactSha256:'b'.repeat(64)},values:[1],coverage:[[1,1,1,1]],
  resource:{displayName:'政府区',level:'COUNTY'},summary:{validHours:1,expectedHours:1,min:1,max:1},annualSummary:{quality:'OK'},cached:true}));
 const w=mount(WeatherResourcePage,{props:{port:{distribution:async()=>manifest,month,seats:async()=>({province:'seat',city:'seat'})}},global:{stubs:{WeatherDailyCurves:true}}});
 try{
  await flushPromises();expect(w.get('.summary').text()).toContain('政府区 · 合成省政府所在区县');
  await w.findAll('select')[2]!.setValue('city');await flushPromises();expect(w.get('.summary').text()).toContain('合成市政府所在区县');
  await w.findAll('select')[3]!.setValue('bare');await flushPromises();expect(w.get('.summary').text()).toContain('无数据县没有自己的数据');
  expect(new Set(month.mock.calls.map(call=>call[1]))).toEqual(new Set(['seat']));
 }finally{w.unmount();}
});
