/** Read native verified geometry separately from immutable weather observations. */
import {sameWeatherReference,type WeatherMonth,type WeatherResourceReference} from './weatherResourceWorkflow';
export interface WeatherCoordinateReference {
 kind:'RESOURCE'|'GOVERNMENT_SEAT';sequenceReference:WeatherResourceReference;
 latitudeDeg:number;longitudeDeg:number;coordinateSource:string;coordinateVersion:string;
 governmentSeat?:Record<string,unknown>;
}
export function weatherCoordinateKey(value:WeatherCoordinateReference):string{
 const r=value.sequenceReference;
 return JSON.stringify([r.countryCode,r.regionObjectId,r.sourceYear,r.resourceVersion,r.artifactSha256,value.kind,value.coordinateVersion,value.latitudeDeg,value.longitudeDeg,value.coordinateSource,value.governmentSeat?.recordId??null,value.governmentSeat?.coordinateSystem??null]);
}
export function sameWeatherCoordinates(a:WeatherCoordinateReference,b:WeatherCoordinateReference):boolean{
 return weatherCoordinateKey(a)===weatherCoordinateKey(b);
}
export function assertAdoptedWeatherCoordinates(adopted:WeatherCoordinateReference|undefined,current:WeatherCoordinateReference|undefined):void{
 if(adopted&&(!current||!sameWeatherCoordinates(adopted,current)))throw Error('WEATHER_COORDINATE_VERSION_CHANGED');
}
const coordinates=(v:unknown):v is [number,number]=>Array.isArray(v)&&v.length===2&&v.every(n=>typeof n==='number'&&Number.isFinite(n))&&v[0]>=-90&&v[0]<=90&&v[1]>=-180&&v[1]<=180;
const nonblank=(v:unknown):v is string=>typeof v==='string'&&!!v.trim();
export function weatherCoordinates(month:WeatherMonth,reference:WeatherResourceReference):WeatherCoordinateReference{
 const metadata=month.resource as unknown as Record<string,unknown>,own=metadata.coordinates;
 if(own!==null&&own!==undefined){
  if(!coordinates(own)||!nonblank(metadata.coordinateSource))throw Error('SCENE_PREVIEW_SOLAR_METADATA_INVALID');
  return {kind:'RESOURCE',sequenceReference:{...reference},latitudeDeg:own[0],longitudeDeg:own[1],coordinateSource:metadata.coordinateSource,coordinateVersion:reference.resourceVersion};
 }
 const projected=month.coordinateReference;
 if(!projected)throw Error('WEATHER_GOVERNMENT_SEAT_COORDINATES_UNAVAILABLE');
 const seat=projected.governmentSeat;
 if(!['CITY','PROVINCE'].includes(String(metadata.level))||projected.kind!=='GOVERNMENT_SEAT'
  ||!sameWeatherReference(projected.sequenceReference,reference)||!coordinates([projected.latitudeDeg,projected.longitudeDeg])
  ||!nonblank(projected.coordinateSource)||! /^[a-f0-9]{64}$/.test(projected.coordinateVersion)
  ||!seat||seat.countryCode!==reference.countryCode||seat.regionObjectId!==reference.regionObjectId||seat.regionLevel!==metadata.level
  ||seat.coordinateSystem!=='WGS84'||!nonblank(seat.recordId)||!nonblank(seat.seatName)||!nonblank(seat.pointScope)
  ||!coordinates(seat.coordinates)||seat.coordinates[0]!==projected.latitudeDeg||seat.coordinates[1]!==projected.longitudeDeg)throw Error('SCENE_PREVIEW_SOLAR_METADATA_INVALID');
 return JSON.parse(JSON.stringify(projected)) as WeatherCoordinateReference;
}
