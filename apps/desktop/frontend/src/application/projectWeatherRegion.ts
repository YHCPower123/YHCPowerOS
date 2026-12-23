import type {CouplingCommon} from './couplingTypes';
import {readSceneCountySelection,selectSceneWindResource} from './scenePreviewWorkflow';
import {climateSource,type WeatherDistribution,type WeatherResourcePort} from './weatherResourceWorkflow';

type Location=Pick<CouplingCommon,'countryCode'|'provinceObjectId'|'cityObjectId'|'countyObjectId'>;
type Seats=((country:string)=>Promise<Readonly<Record<string,string>>>)|undefined;

/** Whose climate a new project uses. Null when the county of the government cannot be found. */
export async function projectWeatherRegion(index:WeatherDistribution,common:Location,seats:Seats):Promise<string|null>{
 const path=[common.countyObjectId,common.cityObjectId,common.provinceObjectId];
 // A selected county with data needs no rule, so it also works before the rule was ever read.
 return climateSource(index,[path[0]],null)??climateSource(index,path,seats?await seats(common.countryCode).catch(()=>({})):null);
}
export async function selectProjectWeather(port:WeatherResourcePort,index:WeatherDistribution,common:Location,seats:Seats){
 const region=await projectWeatherRegion(index,common,seats),level=index.regions.find(row=>row.regionObjectId===region)?.level;
 if(!region)throw Error('WEATHER_SEAT_UNAVAILABLE');
 if(level==='COUNTY')return readSceneCountySelection(port,index,region);
 return selectSceneWindResource(port,index,{provinceObjectId:common.provinceObjectId!,
  cityObjectId:region===common.provinceObjectId?null:common.cityObjectId,countyObjectId:null});
}
/** A seat county is outside the project's own path, which only happens when no county was selected. */
export function weatherServesLocation(common:Location,regionObjectId:string):boolean{
 return !common.countyObjectId||[common.countyObjectId,common.cityObjectId,common.provinceObjectId].includes(regionObjectId);
}
