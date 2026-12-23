import type {CouplingCommon} from './couplingTypes';
import {sameWeatherReference,type WeatherResourceReference} from './weatherResourceWorkflow';
import type {WeatherCoordinateReference} from './weatherCoordinates';

/** Project Working Data: the existing adopted source and its geographic scope,
 * retained while unrelated preparation is replaced. Contains no computed value. */
export interface ProjectWeatherPin {
 reference:WeatherResourceReference;
 location:Pick<CouplingCommon,'countryCode'|'provinceObjectId'|'cityObjectId'|'countyObjectId'>;
 coordinateReference?:WeatherCoordinateReference;
}
const keys=['countryCode','provinceObjectId','cityObjectId','countyObjectId'] as const;
export function makeProjectWeatherPin(common:CouplingCommon,reference:WeatherResourceReference|null,coordinateReference?:WeatherCoordinateReference|null):ProjectWeatherPin|null{
 if(!reference||reference.countryCode!==common.countryCode)return null;
 if(coordinateReference&&!sameWeatherReference(coordinateReference.sequenceReference,reference))throw Error('WEATHER_COORDINATE_VERSION_CHANGED');
 return {reference:{...reference},location:{countryCode:common.countryCode,provinceObjectId:common.provinceObjectId,cityObjectId:common.cityObjectId,countyObjectId:common.countyObjectId},...(coordinateReference?{coordinateReference:JSON.parse(JSON.stringify(coordinateReference)) as WeatherCoordinateReference}:{})};
}
export function retainedProjectWeatherCoordinates(pin:ProjectWeatherPin|null|undefined,common:CouplingCommon):WeatherCoordinateReference|undefined{
 const reference=retainedProjectWeatherReference(pin,common),coordinate=pin?.coordinateReference;
 if(!reference||!coordinate)return undefined;
 if(!sameWeatherReference(coordinate.sequenceReference,reference))throw Error('WEATHER_COORDINATE_VERSION_CHANGED');
 return JSON.parse(JSON.stringify(coordinate)) as WeatherCoordinateReference;
}
export function retainedProjectWeatherReference(pin:ProjectWeatherPin|null|undefined,common:CouplingCommon):WeatherResourceReference|null{
 return pin&&keys.every(key=>pin.location[key]===common[key])?makeProjectWeatherPin(common,pin.reference)?.reference??null:null;
}
