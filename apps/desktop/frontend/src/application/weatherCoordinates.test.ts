import {expect,it} from 'vitest';
import {readScenePvRadiation} from './scenePreviewWorkflow';
import type {WeatherMonth,WeatherResourcePort,WeatherResourceReference} from './weatherResourceWorkflow';
import {assembleFormalPvRequest,type FormalPvSelection} from './formalPvWorkflow';
import formalSelection from './fixtures/coordinate-pv-synthetic.json';

const reference:WeatherResourceReference={countryCode:'CN',regionObjectId:'34b73c75-559b-5810-bedc-d455366112ba',sourceYear:2024,resourceVersion:'a'.repeat(64),artifactSha256:'b'.repeat(64)};
const period={start:'2027-01-01',endExclusive:'2028-01-01'};
const coordinate={kind:'GOVERNMENT_SEAT',sequenceReference:reference,latitudeDeg:23.02486,longitudeDeg:113.74373,
 coordinateSource:'GeoNames 7001855; WGS84; CC BY 4.0; Nancheng street representative point',coordinateVersion:'c'.repeat(64),
 governmentSeat:{recordId:'CN-441900-NANCHENG-GEONAMES-7001855-20261201',countryCode:'CN',regionObjectId:reference.regionObjectId,regionLevel:'CITY',seatName:'南城街道',coordinateSystem:'WGS84',coordinates:[23.02486,113.74373],pointScope:'STREET_REPRESENTATIVE_POINT'}};
function port(options:{coordinates?:[number,number];projection?:unknown;region?:string;level?:string}={}):WeatherResourcePort{
 return {distribution:async()=>{throw Error('No directory refresh allowed');},async month(_country,_region,_year,_version,month,field){
  const count=new Date(Date.UTC(2024,month,0)).getUTCDate()*24;
  return {year:2024,month,field,unit:'W/m2',values:Array(count).fill(month),coverage:Array.from({length:count},()=>[1,1,1,1]),
   reference:{...reference},cached:true,resource:{countryCode:'CN',regionObjectId:options.region??reference.regionObjectId,year:2024,resourceVersion:reference.resourceVersion,displayName:'东莞市',level:options.level??'CITY',normalizationRule:'LST_VERIFIED_TO_BJT_START_0_23_V1',...(options.coordinates?{coordinates:options.coordinates,coordinateSource:'SYNTHETIC_ORIGINAL'}:{})},
   ...(options.projection?{coordinateReference:options.projection}:{}),annualSummary:{quality:'OK'},summary:{validHours:count,expectedHours:count,min:month,max:month}} as unknown as WeatherMonth;
 }};
}
it('uses native verified seat geometry without replacing the selected CITY series or reference',async()=>{
 const result=await readScenePvRadiation(port({projection:coordinate}),reference,period,true);
 expect(result.reference).toEqual(reference);expect(result.ghi).toHaveLength(8760);
 expect(result.ghi[0]).toBe(1);expect(result.ghi[31*24]).toBe(2);expect(result.location.latitudeDeg).toBe(23.02486);
 expect((result as any).coordinateReference).toEqual(coordinate);
});
it('preserves original valid zero latitude before any government-seat projection',async()=>{
 const result=await readScenePvRadiation(port({coordinates:[0,120],projection:coordinate}),reference,period,true);
 expect(result.location).toEqual({latitudeDeg:0,longitudeDeg:120,coordinateSource:'SYNTHETIC_ORIGINAL'});
});
it('gives an explicit source-required error when a city has no verified seat coordinate',async()=>{
 await expect(readScenePvRadiation(port(),reference,period,true)).rejects.toThrow('WEATHER_GOVERNMENT_SEAT_COORDINATES_UNAVAILABLE');
});
it('does not accept a same-name catalog COUNTY or another city as the government seat',async()=>{
 await expect(readScenePvRadiation(port({projection:coordinate,level:'COUNTY',region:'338bf4d5-e1e9-581f-8b07-13dd90d60b77'}),reference,period,true)).rejects.toThrow('SCENE_PREVIEW_SOLAR_METADATA_INVALID');
 const foreign={...coordinate,sequenceReference:{...reference,regionObjectId:'other'}};
 await expect(readScenePvRadiation(port({projection:foreign}),reference,period,true)).rejects.toThrow('SCENE_PREVIEW_SOLAR_METADATA_INVALID');
});
it('does not fabricate missing series from a coordinate record',async()=>{
 const missing:WeatherResourcePort={distribution:async()=>{throw Error('unused');},month:async()=>{throw Error('WEATHER_RESOURCE_NOT_CACHED');}};
 await expect(readScenePvRadiation(missing,reference,period,true)).rejects.toThrow('WEATHER_RESOURCE_NOT_CACHED');
});
it('checks the adopted geometry during formal assembly even when capacity is already frozen',async()=>{
 const selection={...structuredClone(formalSelection),coordinateReference:structuredClone(coordinate)} as FormalPvSelection;
 let adopted=0;
 await expect(assembleFormalPvRequest(selection,port({projection:{...coordinate,coordinateVersion:'d'.repeat(64)}}),()=>{adopted++;})).rejects.toThrow('WEATHER_COORDINATE_VERSION_CHANGED');
 expect(adopted).toBe(0);expect(selection.coordinateReference).toEqual(coordinate);
});
it('accepts semantically identical adopted provenance regardless of JSON member order',async()=>{
 const reordered={...coordinate,sequenceReference:{artifactSha256:reference.artifactSha256,resourceVersion:reference.resourceVersion,sourceYear:2024,regionObjectId:reference.regionObjectId,countryCode:'CN'}};
 const selection={...structuredClone(formalSelection),coordinateReference:reordered} as FormalPvSelection;
 let adopted:unknown;
 const request=await assembleFormalPvRequest(selection,port({projection:coordinate}),value=>{adopted=value;});
 expect(request.radiation.reference).toEqual(reference);expect(request.radiation.latitudeDeg).toBe(23.02486);expect(adopted).toEqual(coordinate);
 expect(request.radiation).not.toHaveProperty('coordinateReference');
});
