import {expect,it,vi} from 'vitest';
import {CouplingSession} from './couplingSession';
import {emptyBill} from './couplingProjection';
import {createCouplingWorkspacePorts,type CouplingWorkspaceInput,type CouplingWorkspacePreparation,type CouplingSourceSnapshot,type CouplingCatalogValue} from './couplingCatalog';
import type {WeatherDistribution,WeatherMonth,WeatherResourcePort,WeatherResourceReference} from './weatherResourceWorkflow';

const old:WeatherResourceReference={countryCode:'CN',regionObjectId:'county',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
const fresh={...old,resourceVersion:'c'.repeat(64),artifactSha256:'d'.repeat(64)};
function fixture(){
 const common={...new CouplingSession('CN').common,businessMonth:'2027-01',provinceObjectId:'province',cityObjectId:'city',countyObjectId:'county'};
 const input:CouplingWorkspaceInput={common,models:['PV'],modelInputs:{PV:{}},economicProfiles:{},references:{},bill:emptyBill(common.businessMonth),load:null,climate:null,
  evaluation:{operatingYears:20,discountRate:'0.06'}};
 const index:WeatherDistribution={countryCode:'CN',sourceYear:2024,regions:[{regionObjectId:'county',displayName:'合成县',level:'COUNTY',parentRegionObjectId:'city'}],
  resources:[{regionObjectId:'county',displayName:'合成县',level:'COUNTY',year:2024,resourceVersion:fresh.resourceVersion}]};
 const port:WeatherResourcePort={distribution:vi.fn(async()=>index),month:vi.fn(async(_country,_region,_year,version,month,field):Promise<WeatherMonth>=>{
  const reference=version===old.resourceVersion?old:fresh,n=new Date(Date.UTC(2024,month,0)).getUTCDate()*24;
  const values:(number|null)[]=Array(n).fill(field==='temp_c'?(version===old.resourceVersion?-3:-4):(version===old.resourceVersion?100:200));
  if(month===1){values[0]=0;values[1]=null;}
  return {year:2024,month,field,reference:{...reference},unit:field==='temp_c'?'degC':'W/m2',values,
   coverage:values.map(v=>v===null?[0,1,0,1]:[1,1,1,1]),resource:{...reference,displayName:'合成县',level:'COUNTY',year:2024,coordinates:[23,113],
    coordinateSource:'SYNTHETIC',normalizationRule:'LST_VERIFIED_TO_BJT_START_0_23_V1'} as any,
   annualSummary:{quality:'WARNING'},summary:{validHours:n-1,expectedHours:n,min:0,max:200},cached:true};
 })};
 const ports=createCouplingWorkspacePorts({formal:null,defaults:{},readers:()=>({weather:port})});
 const prepared:CouplingWorkspacePreparation={regions:index.regions,modelInputs:{},economicProfiles:{},physicalFields:{},referenceFields:{},references:{},
  physicalReferenceKeys:{},tariffOptions:{voltageLevel:[],userCategory:[],userType:[],billingMode:[]},spotNodes:[],loadPolicy:null,climate:{},readyToRun:false};
 const source:CouplingSourceSnapshot={countryCode:'CN',projectType:common.projectType,businessMonth:common.businessMonth,sessionId:'synthetic',products:[],scenes:{},weatherIndex:index,weatherReference:old,wind:{}};
 ports.restoreSources!(prepared,source,common);
 const catalog:CouplingCatalogValue={countryCode:'CN',projectType:common.projectType,profile:null,profileStatus:'PUBLISHED',snapshots:{},defaults:{},unavailable:[]};
 const prepare=async(pin:WeatherResourceReference|null)=>ports.prepare(input,catalog,false,await ports.prepareBasics!(input,false,undefined,undefined,undefined,undefined,pin));
 return {input,index,port,ports,prepared,prepare};
}
it('keeps adopted V1 through automatic source recovery with directory V2 and reuses exact values after a business-month edit',async()=>{
 const f=fixture(),pin=f.ports.retainedWeatherReference!(f.prepared,f.input.common);expect(pin).toEqual(old);
 f.input.common.businessMonth='2027-02';expect(f.ports.retainedWeatherReference!(f.prepared,f.input.common)).toEqual(old);
 const next=await f.prepare(pin);expect(f.ports.exportSources!(next)?.weatherReference).toEqual(old);
 expect(next.climate.temperature_c).toContain('-3');expect(next.climate.temperature_c).not.toContain('-4');
 expect(next.climate.ghi_w_m2).toContain('0');expect(next.climate.ghi_w_m2).toContain(null);
 expect(vi.mocked(f.port.month).mock.calls.every(call=>call[3]===old.resourceVersion)).toBe(true);
});
it('does not retain a reference for another place and only explicit re-adoption selects V2',async()=>{
 const f=fixture();expect(f.ports.retainedWeatherReference!(f.prepared,{...f.input.common,countyObjectId:'other'})).toBeNull();
 const oldResult=await f.prepare(old);expect(f.ports.exportSources!(oldResult)?.weatherReference).toEqual(old);
 const newResult=await f.prepare(null);expect(f.ports.exportSources!(newResult)?.weatherReference).toEqual(fresh);
 expect(newResult.climate.temperature_c).toContain('-4');
});
it('prepares a project that names only a city a second time with the county it took the weather from',async()=>{
 const f=fixture(),common={...f.input.common,countyObjectId:null};
 const again=(c:typeof common,pin:WeatherResourceReference)=>f.ports.prepareBasics!({...f.input,common:c},false,undefined,undefined,undefined,undefined,pin);
 const seat={...old,regionObjectId:'seat-county'},next=await again(common,seat);
 expect(f.ports.exportSources!(next)?.weatherReference).toEqual(seat);
 await expect(again({...common,countyObjectId:'county'} as never,seat)).rejects.toThrow('COUPLING_SOURCE_CHANGED');
});
it('propagates a missing adopted version without trying V2 or replacing the retained source',async()=>{
 const f=fixture();vi.mocked(f.port.month).mockRejectedValue(Error('WEATHER_HTTP_409'));
 await expect(f.prepare(old)).rejects.toThrow('COUPLING_WEATHER_PINNED_UNAVAILABLE');
 expect(vi.mocked(f.port.month).mock.calls.every(call=>call[3]===old.resourceVersion)).toBe(true);
 expect(f.ports.exportSources!(f.prepared)?.weatherReference).toEqual(old);
});
it('keeps independent new-project parameter preparation when the county is absent, without reading an upper region',async()=>{
 const f=fixture();f.index.resources=[];const next=await f.prepare(null);
 expect(next.climate).toEqual({});expect(next.physicalFields.PV?.length).toBeGreaterThan(0);
 expect(f.port.month).not.toHaveBeenCalled();expect(f.ports.exportSources!(next)?.weatherReference).toBeNull();
});
it('keeps the adopted coordinate provenance through restored ordinary basics preparation',async()=>{
 const f=fixture(),snapshot=f.ports.exportSources!(f.prepared)!;
 const coordinate={kind:'RESOURCE' as const,sequenceReference:{...old},latitudeDeg:23,longitudeDeg:113,coordinateSource:'SYNTHETIC',coordinateVersion:old.resourceVersion};
 snapshot.weatherCoordinateReference=coordinate;f.ports.restoreSources!(f.prepared,snapshot,f.input.common);
 const next=await f.ports.prepareBasics!(f.input,false,f.prepared,undefined,undefined,undefined,old);
 expect(f.ports.exportSources!(next)?.weatherCoordinateReference).toEqual(coordinate);
 const adopted=await f.ports.prepareBasics!(f.input,true,f.prepared);
 expect(f.ports.exportSources!(adopted)?.weatherCoordinateReference).toBeUndefined();
});
it('includes adopted coordinate identity in the source generation used by the project codec',()=>{
 const f=fixture(),before=f.ports.sourceVersion!(f.prepared),saved=f.ports.exportSources!(f.prepared)!;
 saved.weatherCoordinateReference={kind:'RESOURCE',sequenceReference:{...old},latitudeDeg:23,longitudeDeg:113,coordinateSource:'SYNTHETIC',coordinateVersion:old.resourceVersion};
 f.ports.restoreSources!(f.prepared,saved,f.input.common);
 const adopted=f.ports.sourceVersion!(f.prepared);expect(adopted).not.toBe(before);
 const reordered=JSON.parse(JSON.stringify(saved));reordered.weatherCoordinateReference.sequenceReference={artifactSha256:old.artifactSha256,resourceVersion:old.resourceVersion,sourceYear:2024,regionObjectId:old.regionObjectId,countryCode:'CN'};
 f.ports.restoreSources!(f.prepared,reordered,f.input.common);expect(f.ports.sourceVersion!(f.prepared)).toBe(adopted);
});
it('restores a settings-only coordinate pin when adopted preparation was cleared',async()=>{
 const f=fixture(),coordinate={kind:'RESOURCE' as const,sequenceReference:{...old},latitudeDeg:23,longitudeDeg:113,coordinateSource:'SYNTHETIC_V1',coordinateVersion:old.resourceVersion};
 const saved=JSON.parse(JSON.stringify(coordinate));
 const next=await f.ports.prepareBasics!(f.input,false,undefined,undefined,undefined,undefined,old,saved);
 expect(f.ports.exportSources!(next)?.weatherCoordinateReference).toEqual(coordinate);
});
