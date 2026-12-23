import {expect,it} from 'vitest';
import {projectWeatherRegion,selectProjectWeather,weatherServesLocation} from './projectWeatherRegion';
import type {WeatherDistribution} from './weatherResourceWorkflow';

const row=(regionObjectId:string)=>({regionObjectId,year:2024,resourceVersion:'v',displayName:regionObjectId,level:'COUNTY'});
const index={countryCode:'CN',sourceYear:2024,regions:[],resources:['province','city','county','seat'].map(row)} as unknown as WeatherDistribution;
const at=(countyObjectId:string|null,cityObjectId:string|null='city')=>({countryCode:'CN',provinceObjectId:'province',cityObjectId,countyObjectId});
const seats=async()=>({city:'seat',province:'county'});

it('uses the county where the government sits when only a city or province is selected',async()=>{
 expect(await projectWeatherRegion(index,at(null),seats)).toBe('seat');
 expect(await projectWeatherRegion(index,at(null,null),seats)).toBe('county');
 expect(await projectWeatherRegion(index,at('county'),seats)).toBe('county');
});
it('uses the seat of the city for a county without data, and of the province for a city without a seat',async()=>{
 expect(await projectWeatherRegion(index,at('without-data'),seats)).toBe('seat');
 expect(await projectWeatherRegion(index,at(null),async()=>({province:'county'}))).toBe('county');
 expect(await projectWeatherRegion(index,at(null),async()=>({city:'without-data',province:'county'}))).toBe('county');
});
it('never takes the average of an area when its seat cannot be found',async()=>{
 expect(await projectWeatherRegion(index,at(null),async()=>{throw Error('offline');})).toBeNull();
 expect(await projectWeatherRegion(index,at(null),async()=>({}))).toBeNull();
 expect(await projectWeatherRegion(index,at('county'),async()=>{throw Error('offline');})).toBe('county');
 await expect(selectProjectWeather({} as never,index,at(null),async()=>({}))).rejects.toThrow('WEATHER_SEAT_UNAVAILABLE');
});
it('accepts another county only when the project names none',()=>{
 expect(weatherServesLocation(at(null),'seat')).toBe(true);
 expect(weatherServesLocation(at('county'),'seat')).toBe(false);
});
