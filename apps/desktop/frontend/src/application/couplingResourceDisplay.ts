import {pvParameters} from './simulationPresets';
import {publishedPvInstallationReference,type PublishedPvInstallationReference} from './pvReferenceGeometry';
import {couplingProductKey,couplingSelectedProduct,type CouplingWorkspaceInput,type CouplingCatalogValue,type CouplingPreparedSources} from './couplingCatalog';
export interface CouplingResourceDisplay{tiltDeg:string|null;referenceHours:Partial<Record<'PV'|'WIND',string>>;installationReference?:PublishedPvInstallationReference|null}
/** Reuse a validated, already-adopted module value; do not manufacture an AI default. */
export function withPublishedPvDefaults(values:Record<string,unknown>,current:CouplingCatalogValue):Record<string,unknown>{
 if(values.tiltDeg!=null)return values;
 const tilt=current.defaults.PV?.defaults.tiltDeg;
 return typeof tilt==='string'&&/^\d+(?:\.\d+)?$/.test(tilt)&&Number(tilt)<=180?{...values,tiltDeg:tilt}:values;
}
const cache=new WeakMap<object,Map<string,Promise<CouplingResourceDisplay>>>();
const positive=(v:unknown):v is string=>typeof v==='string'&&/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v)&&Number(v)>0;
/** Read display facts from the exact adopted resource, never from a current or neighboring release. */
export function readCouplingResourceDisplay(input:CouplingWorkspaceInput,current:CouplingCatalogValue,s:CouplingPreparedSources):Promise<CouplingResourceDisplay>{
  const values=withPublishedPvDefaults(input.modelInputs.PV??{},current),wind=input.modelInputs.WIND??{},c=input.common;
 const key=JSON.stringify([input.models,values.presetId,values.tiltDeg,wind.productId,c.businessMonth,c.provinceObjectId,c.cityObjectId,c.countyObjectId,s.weatherReference]);
 let entries=cache.get(s);if(!entries){entries=new Map();cache.set(s,entries);}const found=entries.get(key);if(found)return found;
 const pending=(async()=>{
  const out:CouplingResourceDisplay={tiltDeg:typeof values.tiltDeg==='string'?values.tiltDeg:null,referenceHours:{}};
  if(input.models.includes('WIND')){
   const product=couplingSelectedProduct(s,'WIND',wind,'productId','WIND'),rows=product?s.wind[couplingProductKey(product)]?.items??[]:[];
   for(const [id,level]of [[c.countyObjectId,'COUNTY'],[c.cityObjectId,'CITY'],[c.provinceObjectId,'PROVINCE']] as const){if(!id)continue;
    const matches=rows.filter(row=>row.countryCode===c.countryCode&&row.status==='PUBLISHED'&&row.configuration.kind==='REGIONAL'&&row.configuration.regionObjectId===id&&row.configuration.regionLevel===level);
    if(matches.length>1)break;const selected=matches[0]?.configuration;if(selected?.kind==='REGIONAL'){if(positive(selected.referenceHours))out.referenceHours.WIND=selected.referenceHours;break;}
   }
  }
  const ref=s.weatherReference,port=s.readers.weather;if(!input.models.includes('PV')||!ref||!port)return out;
  const row=await port.month(ref.countryCode,ref.regionObjectId,ref.sourceYear,ref.resourceVersion,1,'ghi_w_m2');
  const resource=row.resource as Record<string,any>;
  if(row.year!==ref.sourceYear||row.month!==1||row.field!=='ghi_w_m2'||row.unit!=='W/m2'||(['countryCode','regionObjectId','sourceYear','resourceVersion','artifactSha256'] as const).some(k=>row.reference[k]!==ref[k])
   ||resource.countryCode!==ref.countryCode||resource.regionObjectId!==ref.regionObjectId||resource.year!==ref.sourceYear||resource.resourceVersion!==ref.resourceVersion)return out;
   out.installationReference=publishedPvInstallationReference(resource,ref,c.businessMonth);
   const release=current.snapshots.PV_FORMAL_DEFAULTS?.items.find(r=>r.releaseId===values.presetId),base=release?pvParameters(release):null;
  if(out.tiltDeg===null&&base?.tiltStrategy==='EXPLICIT')out.tiltDeg=base.tiltDeg;
   if(out.tiltDeg===null)out.tiltDeg=out.installationReference?.tiltDeg??null;
  const regions=[ref.regionObjectId,c.countyObjectId,c.cityObjectId,c.provinceObjectId].filter(Boolean),managed=resource.pvGenerationReference;
  if(managed!==undefined){
   if(managed?.status==='PUBLISHED'&&regions.includes(managed.regionId)&&positive(managed.hours))out.referenceHours.PV=managed.hours;
  }else{
   // Previous corrections are retained provenance inside this exact adopted
   // publication, never a request for a newer or neighboring weather release.
   let correction=resource.pvIrradianceCorrection;const seen=new Set<object>();
   while(correction?.status==='AVAILABLE'&&correction.methodVersion==='PV_IRRADIANCE_MANUAL_V1'&&!seen.has(correction)){
    seen.add(correction);correction=correction.previousCorrection;
   }
   const reference=correction?.reference;
   if(correction?.status==='AVAILABLE'&&correction.methodVersion==='PV_IRRADIANCE_PUBLIC_REFERENCE_V1'&&regions.includes(reference?.regionId)&&positive(reference?.hours))out.referenceHours.PV=reference.hours;
  }
  return out;
 })();entries.set(key,pending);void pending.catch(()=>{if(entries!.get(key)===pending)entries!.delete(key);});return pending;
}
