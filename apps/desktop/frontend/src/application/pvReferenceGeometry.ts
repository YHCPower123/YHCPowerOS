/** Internal parser for already-published facts. No port, lookup, fallback or calculation. */
import type {WeatherResourceReference} from './weatherResourceWorkflow';
export interface PublishedPvGeometry{tiltDeg:string;azimuthDeg:string;groundAlbedoRatio:string;referenceYear:number;sourceArtifactSha256:string;methodVersion:'SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'}
const original='SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1';
const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function publishedPvGeometry(resource:Record<string,any>,reference:WeatherResourceReference,allowSeatCopy=false):PublishedPvGeometry|null{
 const v=resource.pvReferenceTilt;
 if(resource.countryCode!==reference.countryCode||resource.regionObjectId!==reference.regionObjectId||resource.year!==reference.sourceYear||resource.resourceVersion!==reference.resourceVersion
  ||!v||v.status!=='AVAILABLE'||v.referenceYear!==reference.sourceYear)return null;
 for(const [name,max] of [['tiltDeg',90],['azimuthDeg',360],['albedo',1]] as const)if(typeof v[name]!=='string'||!/^\d+(?:\.\d+)?$/.test(v[name])||Number(v[name])>max)return null;
 const base={tiltDeg:v.tiltDeg,azimuthDeg:v.azimuthDeg,groundAlbedoRatio:v.albedo,referenceYear:v.referenceYear,sourceArtifactSha256:v.sourceArtifactSha256,methodVersion:v.methodVersion};
 if(v.methodVersion!==original||!hash(v.sourceArtifactSha256))return null;
  if(['COUNTY','STREET'].includes(resource.level))return v.sourceArtifactSha256===reference.artifactSha256?base:null;
 // This parser reads the selected parent's published facts only. Native binds
 // the exact canonical metadata before Runtime accepts a different source SHA.
 return allowSeatCopy&&['PROVINCE','CITY'].includes(resource.level)?base:null;
}

export interface PublishedPvInstallationReference {
 tiltDeg:string;sourceRegionObjectId:string;sourceLabel:string;reference:WeatherResourceReference;
}
/** Already verified publication/administrative binding, supplied by the catalog adapter.
 * A name match, a coordinate record, or an arbitrary capital city is not this binding. */
export interface GovernmentSeatTiltSource {
 countryCode:string;forRegionObjectId:string;forRegionLevel:string;
 regionObjectId:string;regionLevel:string;displayName:string;status:string;active:boolean;
 validFromMonth:string;validToMonthExclusive:string|null;
 reference:WeatherResourceReference;resource:Record<string,any>;
}
export function publishedPvInstallationReference(resource:Record<string,any>,reference:WeatherResourceReference,businessMonth:string,seat?:GovernmentSeatTiltSource|null):PublishedPvInstallationReference|null{
 if(resource.countryCode!==reference.countryCode||resource.regionObjectId!==reference.regionObjectId||resource.year!==reference.sourceYear||resource.resourceVersion!==reference.resourceVersion)return null;
 const direct=publishedPvGeometry(resource,reference,true);
 if(direct){
  const source=resource.pvReferenceTiltSource;
  if(source!==undefined&&(source?.kind!=='GOVERNMENT_SEAT_POINT'||source.parentRegionObjectId!==reference.regionObjectId||source.sourceYear!==reference.sourceYear
   ||source.inputArtifactSha256!==direct.sourceArtifactSha256||!hash(source.inputArtifactSha256)||typeof source.seatName!=='string'||!source.seatName.trim()||source.seatName.length>100||typeof source.registryRecordId!=='string'||!source.registryRecordId))return null;
  return {tiltDeg:direct.tiltDeg,sourceRegionObjectId:reference.regionObjectId,sourceLabel:'参考'+String(resource.displayName??'所选地区')+(source?.seatName??''),reference:{...reference}};
 }
 if(!seat||!['CITY','PROVINCE'].includes(resource.level)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(businessMonth)
  ||seat.countryCode!==reference.countryCode||seat.forRegionObjectId!==reference.regionObjectId||seat.forRegionLevel!==resource.level
  ||!['COUNTY','STREET'].includes(seat.regionLevel)||seat.status!=='PUBLISHED'||!seat.active
  ||!/^\d{4}-(0[1-9]|1[0-2])$/.test(seat.validFromMonth)||seat.validFromMonth>businessMonth
  ||seat.validToMonthExclusive!==null&&businessMonth>=seat.validToMonthExclusive
  ||seat.reference.countryCode!==reference.countryCode||seat.reference.regionObjectId!==seat.regionObjectId||seat.reference.sourceYear!==reference.sourceYear
  ||seat.resource.level!==seat.regionLevel||seat.resource.displayName!==seat.displayName)return null;
 const fallback=publishedPvGeometry(seat.resource,seat.reference);
 return fallback?{tiltDeg:fallback.tiltDeg,sourceRegionObjectId:seat.regionObjectId,sourceLabel:'参考'+String(resource.displayName??'所选地区')+seat.displayName,reference:{...seat.reference}}:null;
}
export function installationTiltValue(current:unknown,recommendation:PublishedPvInstallationReference|null):string|null{
 if(current!==null&&current!==undefined&&current!=='')return typeof current==='string'&&/^\d+(?:\.\d+)?$/.test(current)&&Number(current)<=180?current:null;
 return recommendation?.tiltDeg??null;
}
