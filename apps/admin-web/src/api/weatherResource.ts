import {catalogFetch,acceptanceTransport} from '../lib/acceptanceSession';
import type {GeoRegionScope,PublishedGeoOptions,PriceAreaResolution} from './catalog';
export type WeatherField='ghi_w_m2'|'dhi_w_m2'|'dni_w_m2'|'temp_c'|'wind_10m_m_s'|'rh_pct'|'pressure_kpa';
export const WEATHER_FIELDS:readonly Readonly<{code:WeatherField;label:string}>[]=[
 {code:'ghi_w_m2',label:'总水平辐射 GHI'},{code:'dhi_w_m2',label:'水平散射辐射 DHI'},{code:'dni_w_m2',label:'直接法向辐射 DNI'},
 {code:'temp_c',label:'气温'},{code:'wind_10m_m_s',label:'10米风速'},{code:'rh_pct',label:'相对湿度'},{code:'pressure_kpa',label:'地面气压'}];
type WeatherRegion = Omit<PublishedGeoOptions['regions'][number], 'regionReleaseId'>;
type WeatherCountry = Pick<PublishedGeoOptions['countries'][number], 'countryCode' | 'displayName'>;
export type WeatherDescriptor = Readonly<{regionObjectId: string; year: number; resourceVersion: string}>;
export type WeatherOptions = Readonly<{
 countries: readonly WeatherCountry[];
 regions: readonly WeatherRegion[];
 resources: readonly WeatherDescriptor[];
 years: readonly number[];
}>;
export type WeatherCoverage=readonly [number,number,number,number];
export interface GovernmentSeatSource {methodVersion:string;sourceReference:{countryCode:string;regionObjectId:string;sourceYear:number;resourceVersion:string;artifactSha256:string};seatEvidence?:{sourceCountyName?:string;evidenceKind?:string;providedOn?:string;sourceMessageId?:string;sourceDocumentSha256?:string;sources?:readonly {title:string;locator:string}[]}}
export interface PvIrradianceCorrection {methodVersion?:'PV_IRRADIANCE_EMPIRICAL_V1'|'PV_IRRADIANCE_CITY_ESTIMATE_V1'|'PV_IRRADIANCE_PUBLIC_REFERENCE_V1'|'PV_IRRADIANCE_MANUAL_V1';manual?:{reason:string};reference?:{level:'COUNTY'|'CITY'|'PROVINCE';regionId:string;regionName:string;hours:string;year:number|null;resourceClass:1|2|3|4|null;upliftRatio:string;targetHours:string;sourceRefs:{title:string;locator:string;url?:string}[]};status:'AVAILABLE'|'NO_SAMPLES';ratio:string|null;medianHours:string|null;sampleCount:number;aboveOne:boolean;baseline?:{efficiencyRatio:string;generationHours:string};samples:{sampleId:string;plantName:string;hours:string;included:boolean;exclusionReason?:string;sourceRefs:{url:string;locator:string}[]}[];estimate?:{sourceCityId:string;sourceCityName:string;sourceYear:number;sourceSampleCount:number;sourceMedianHours:string;upliftRatio:string;targetHours:string;sourceSnapshotSha256:string;samples:PvIrradianceCorrection['samples'];adjustmentEvidence:{url:string;locator:string}[]}}
export type WeatherMonth=Readonly<{year:number;month:number;field:WeatherField;unit:string;start:string;timeStandard:'BJT';hourLabelConvention:'START_0_23';values:readonly (number|null)[];coverage:readonly WeatherCoverage[];
 resource:Readonly<{countryCode:string;regionObjectId:string;year:number;resourceVersion:string;level:'COUNTY'|'CITY'|'PROVINCE';displayName:string;coordinates?:readonly number[];coordinateSource?:string;lstUtcOffsetHours?:number|null;lstUtcOffsetHoursByField?:Readonly<Record<WeatherField,number>>;aggregationRule?:string;pvIrradianceCorrection?:PvIrradianceCorrection;governmentSeatSource?:GovernmentSeatSource}>;
 annualSummary:Readonly<{validHours:number;expectedHours:number;min:number|null;max:number|null;mean:number|null;expectedMembers:number;expectedLeaves:number;partialCoverageHours:number;quality:'BLOCK'|'WARNING'|'INFO'}>;
 timeProofCount:number;boundaryGaps:readonly Readonly<{start:string;hours:number;reason:string;requiredSourceYear:number;fields?:readonly WeatherField[];countyRegionObjectId?:string}>[]}>;
async function read(path:string,signal?:AbortSignal,fetcher:typeof fetch=catalogFetch):Promise<unknown>{
 const response=await acceptanceTransport(fetcher)(path,{headers:{accept:'application/json'},...(signal?{signal}:{})});
 if(!response.ok){const message=response.status===409?'数据刚刚有更新，请刷新后重选。':response.status===403?'当前账号没有该国家的资源读取权限。':'气候数据暂时无法读取，请稍后重试。';throw new Error(message);}
 return response.json();
}
function object(value:unknown):value is Record<string,unknown>{return value!==null&&typeof value==='object'&&!Array.isArray(value);}
export async function fetchWeatherOptions(countryCode:string,relationBusinessMonth:string,signal?:AbortSignal,fetcher:typeof fetch=catalogFetch,scope?:GeoRegionScope):Promise<WeatherOptions>{
 const body = await read('/api/v2/catalog/weather-resources/options?' +
  new URLSearchParams({countryCode, relationBusinessMonth, view: 'admin', ...scope}), signal, fetcher);
 const invalid = () => new Error('读取的数据不完整，请刷新后重试。');
 if (!object(body) || body.countryCode !== countryCode || body.relationBusinessMonth !== relationBusinessMonth ||
     !Array.isArray(body.regions) || !Array.isArray(body.resources) || !Array.isArray(body.countries) ||
     !Array.isArray(body.years) || body.years.some((year: unknown) => !Number.isInteger(year))) throw invalid();

 const rows: unknown[] = body.regions;
 const countries = body.countries.map((row: unknown): WeatherCountry => {
  if (!object(row) || typeof row.countryCode !== 'string' || typeof row.displayName !== 'string') throw invalid();
  return {countryCode: row.countryCode, displayName: row.displayName};
 });
 const regions = rows.map((row): WeatherRegion => {
  if (!Array.isArray(row) || row.length !== 5) throw invalid();
  const [regionObjectId, parent, regionCode, displayName, level] = row;
  const parentRow = parent === null ? null : rows[parent];
  if (typeof regionObjectId !== 'string' || typeof regionCode !== 'string' || typeof displayName !== 'string' ||
      (level !== 'PROVINCE' && level !== 'CITY' && level !== 'DISTRICT' && level !== 'COUNTY') ||
      (parent !== null && (!Number.isInteger(parent) || !Array.isArray(parentRow) || typeof parentRow[0] !== 'string'))) {
   throw invalid();
  }
  return {regionObjectId, parentRegionObjectId: Array.isArray(parentRow) ? parentRow[0] : null, regionCode, displayName, level};
 });
 const resources = body.resources.map((row: unknown): WeatherDescriptor => {
  if (!Array.isArray(row) || row.length !== 3) throw invalid();
  const [index, year, resourceVersion] = row;
  if (!Number.isInteger(index) || !regions[index] || !Number.isInteger(year) ||
      typeof resourceVersion !== 'string' || !/^[0-9a-f]{64}$/.test(resourceVersion)) throw invalid();
  return {regionObjectId: regions[index].regionObjectId, year, resourceVersion};
 });
 return {countries, regions, resources, years: body.years as number[]};
}
export async function fetchWeatherNavigation(countryCode:string,relationBusinessMonth:string,provinceObjectId:string,priceAreaObjectId?:string,signal?:AbortSignal):Promise<PriceAreaResolution>{
 const body=await read('/api/v2/catalog/weather-resources/navigation?'+new URLSearchParams({countryCode,relationBusinessMonth,provinceObjectId,...(priceAreaObjectId?{priceAreaObjectId}:{})}),signal);
 if(!object(body)||!object(body.navigation)||body.navigation.countryCode!==countryCode||body.navigation.businessMonth!==relationBusinessMonth||body.navigation.provinceObjectId!==provinceObjectId||!Array.isArray(body.navigation.priceAreas))throw new Error('读取的数据不完整，请刷新后重试。');
 return body as PriceAreaResolution;
}
export async function fetchWeatherMonth(selection:Readonly<{countryCode:string;regionObjectId:string;year:number;month:number;field:WeatherField;resourceVersion:string}>,signal?:AbortSignal,fetcher:typeof fetch=catalogFetch):Promise<WeatherMonth>{
 const query=new URLSearchParams(Object.entries(selection).map(([key,value])=>[key,String(value)]));const body=await read('/api/v2/catalog/weather-resources/series?'+query,signal,fetcher);
 if(!object(body)||body.timeStandard!=='BJT'||body.hourLabelConvention!=='START_0_23'||body.year!==selection.year||body.month!==selection.month||body.field!==selection.field||!Array.isArray(body.values)||!Array.isArray(body.coverage)||body.values.length!==body.coverage.length||!object(body.resource)||body.resource.regionObjectId!==selection.regionObjectId||body.resource.resourceVersion!==selection.resourceVersion||body.resource.countryCode!==selection.countryCode)throw new Error('读取的数据不完整，请刷新后重试。');
 if(body.values.some(v=>v!==null&&(typeof v!=='number'||!Number.isFinite(v)))||body.coverage.some(v=>!Array.isArray(v)||v.length!==4||v.some(n=>!Number.isInteger(n)||n<0)))throw new Error('资源值或覆盖计数无效。');
 return body as WeatherMonth;
}
