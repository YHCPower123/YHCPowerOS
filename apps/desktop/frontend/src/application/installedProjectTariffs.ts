import type {CatalogDistributionClient, CatalogType} from '../infrastructure/catalogDistributionClient';
import {sameContentScope} from './catalogAccess';
import type {CatalogQuery, CatalogQueryPort, ClassifiedResponse} from './catalogQueryWorkflow';
import {resolveGeo, resolveProxyTariff, resolveRetailTouTariff, resolveTou,proxyTariffDimensions} from './catalogResolver';
import {readInstalledCatalogChunk, sameCatalogGeneration, type CatalogContentScope, type CatalogResolution, type GeoSelectionCatalog} from './catalogTypes';
import {priceLibraryCandidateAreas} from './priceLibraryIndex';
import {activeCatalogRegions,catalogRegionCountries} from './catalogRegionCountries';
import type {GeoNavigationRegion} from './catalogQueryWorkflow';

const tariffFields=proxyTariffDimensions;
const retailFields=['usePurpose','voltageBand'] as const;

function selected(result:CatalogResolution):Pick<ClassifiedResponse,'status'|'record'> {
 if(result.status!=='RESOLVED')return {status:result.status==='AMBIGUOUS'?'AMBIGUOUS_MATCH':result.status,record:null};
 const record=result.value.business?.record;
 if(!record)throw Error('CATALOG_BUSINESS_CONTRACT_INVALID');
 return {status:'RESOLVED',record};
}

export function createInstalledProjectTariffPort(
 client:CatalogDistributionClient,readGeoCatalog:()=>Promise<GeoSelectionCatalog|null>,fallback:CatalogQueryPort,
):CatalogQueryPort {
 async function installed(scope:CatalogContentScope) {
  const geo=await readGeoCatalog();
  if(!geo){
   if(client.state.status==='NO_VERIFIED_PACKAGE')return null;
   if(client.state.status==='FAILED')throw Error(client.state.reason);
   throw Error('CATALOG_INSTALLED_GEO_UNAVAILABLE');
  }
  if(!sameContentScope(geo.contentScope,scope))throw Error('CATALOG_CONTENT_SCOPE_MISMATCH');
  if((client.state.status!=='READY'&&client.state.status!=='OFFLINE')||!sameCatalogGeneration(geo,client.state))throw Error('CATALOG_ACTIVE_IDENTITY_CHANGED');
  return {geo,source:{packageId:geo.packageId,formalRevision:geo.formalRevision,sourceScope:scope},years:client.state.queryYears??[]};
 }

 function readChunk(geo:GeoSelectionCatalog,type:CatalogType,priceAreaObjectIds:string[],months:string[]) {
  return readInstalledCatalogChunk(client,geo,type,{packageId:geo.packageId,formalRevision:geo.formalRevision,priceAreaObjectIds,months});
 }

 function base(scope:CatalogContentScope,query:CatalogQuery) {
  return {projection:'business-1' as const,countryCode:scope.countryCode,priceAreaObjectId:query.priceAreaObjectId,
   ...(query.catalogType==='retail-tou-tariffs'?{billingPeriod:query.month}:{simulationMonth:query.month})};
 }

 function resolve(scope:CatalogContentScope,query:CatalogQuery,catalog:Parameters<typeof resolveTou>[1]) {
  const request={countryCode:scope.countryCode,priceAreaObjectId:query.priceAreaObjectId,month:query.month};
  if(query.catalogType==='tou-plans')return resolveTou(request,catalog);
  if(query.catalogType==='retail-tou-tariffs')return resolveRetailTouTariff({...request,usePurpose:'PRODUCTION',voltageBand:String(query.dimensions.voltageBand)},catalog);
  return resolveProxyTariff({...request,...query.dimensions},catalog);
 }

 function collectionItems(scope:CatalogContentScope,query:CatalogQuery,catalog:Parameters<typeof resolveTou>[1]):ClassifiedResponse[] {
  const keys=query.catalogType==='proxy-tariffs'?tariffFields:retailFields;
  const rows=catalog[query.catalogType]?.records??[];
  const groups=new Map<string,ClassifiedResponse['dimensions']>();
  for(const {release,data} of rows){
   if(release.scopeType!==scope.scopeType||(release.ownerOemId??null)!==scope.ownerOemId||
      data.priceAreaObjectId!==query.priceAreaObjectId||data.billingPeriod!==query.month||
      Object.entries(query.dimensions).some(([key,value])=>data[key]!==value))continue;
   const dimensions=Object.fromEntries(keys.map(key=>[key,data[key]??null]));
   groups.set(JSON.stringify(dimensions),dimensions);
  }
  return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,dimensions])=>({
   ...base(scope,query),dimensions:dimensions!,
   ...selected(resolve(scope,{...query,dimensions:dimensions as CatalogQuery['dimensions']},catalog)),
  }));
 }

 // A selected category read does not claim coverage of the other categories.
 const readTarget=async(geo:GeoSelectionCatalog,query:CatalogQuery)=>{
  const chunk=await readChunk(geo,query.catalogType,[query.priceAreaObjectId],[query.month]);
  return {...geo,[query.catalogType]:chunk} as Parameters<typeof resolveTou>[1];
 };
 const residential=(query:CatalogQuery)=>query.catalogType==='retail-tou-tariffs'&&query.dimensions.usePurpose!=='PRODUCTION';

 return {
  async readNavigation(scope,month){
   const current=await installed(scope);
   if(!current){
    if(!fallback.readNavigation)throw Error('CATALOG_QUERY_GEO_UNAVAILABLE');
    return fallback.readNavigation(scope,month);
   }
   // Re-authorize the actual native read; a retained UI hierarchy is not a grant.
   const chunk=await readChunk(current.geo,'geo-grid',[],[]);
   const rows=chunk.records.filter(row=>row.release.scopeType===scope.scopeType&&(row.release.ownerOemId??null)===scope.ownerOemId);
   const hierarchy=catalogRegionCountries(rows,month),ids=new Set<string>();
   const add=(id:string)=>{if(ids.has(id))return;ids.add(id);for(const child of hierarchy.childrenByParent[id]??[])add(child.id);};
   for(const row of hierarchy.regionsByCountry[scope.countryCode]??[])add(row.id);
   const active=activeCatalogRegions(rows,month);
   const regions:GeoNavigationRegion[]=active.filter(row=>ids.has(row.release.objectId)).map(row=>({
    regionObjectId:row.release.objectId,regionReleaseId:row.release.releaseId,
    parentRegionObjectId:rows.find(parent=>parent.release.releaseId===row.data.parentRegionReleaseId)?.release.objectId??null,
    regionCode:String(row.data.regionCode),displayName:String(row.data.displayName),level:row.data.level,
   }));
   const countries=active.filter(row=>row.data.level==='COUNTRY'&&row.data.regionCode===scope.countryCode).map(row=>({
    countryCode:scope.countryCode,displayName:String(row.data.displayName),regionObjectId:row.release.objectId,regionReleaseId:row.release.releaseId,
   }));
   return {...current.source,response:{contractVersion:'2.0.0',countryCode:scope.countryCode,status:regions.length?'RESOLVED':'MISSING',countries,regions}};
  },
  async readGeo(scope,query){
   const current=await installed(scope);
   if(!current)return fallback.readGeo!(scope,query);
   const {geo,source}=current,regionObjectId=query.dimensions.countyObjectId||query.dimensions.cityObjectId||query.dimensions.provinceObjectId;
   if(!regionObjectId)throw Error('CATALOG_QUERY_GEO_INVALID');
   const catalogType=query.dimensions.catalogType==='tou-plans'?'tou-plans':'proxy-tariffs';
   const catalog=catalogType==='tou-plans'?geo:{...geo,'proxy-tariffs':await readChunk(geo,catalogType,priceLibraryCandidateAreas(geo,regionObjectId),[query.month])};
   const result=resolveGeo({catalogType,countryCode:scope.countryCode,regionObjectId,month:query.month,
    ...(query.priceAreaObjectId?{priceAreaObjectId:query.priceAreaObjectId}:{})},catalog);
   const value=selected(result);
   return {...source,response:{contractVersion:'2.0.0',projection:'business-1',countryCode:scope.countryCode,simulationMonth:query.month,
    ...value,priceAreaObjectId:value.record?.data.priceAreaObjectId??null,bindingReleaseId:value.record?.release.releaseId??null}};
  },
  async read(scope,query){
   if(residential(query))return fallback.read(scope,query);
   const current=await installed(scope);
   if(!current)return fallback.read(scope,query);
   const catalog=await readTarget(current.geo,query),result=resolve(scope,query,catalog);
   return {...current.source,response:{...base(scope,query),...selected(result),
    ...(query.catalogType==='tou-plans'&&result.status==='RESOLVED'?{sourcePriceAreaObjectId:result.value.selectionContext?.sourcePriceAreaObjectId??query.priceAreaObjectId}:{})}};
  },
  async readCollection(scope,query){
   if(residential(query))return fallback.readCollection!(scope,query);
   const current=await installed(scope);
   if(!current)return fallback.readCollection!(scope,query);
   const catalog=await readTarget(current.geo,query);
   return {...current.source,response:{...base(scope,query),simulationMonth:query.month,selection:'EXPLICIT_REQUIRED',items:collectionItems(scope,query,catalog)}};
  },
  async readLatestTariffs(scope,query){
   const current=await installed(scope);
   if(!current)return fallback.readLatestTariffs!(scope,query);
   const response={projection:'business-1' as const,countryCode:scope.countryCode,priceAreaObjectId:query.priceAreaObjectId,latestValidMonth:true as const,selection:'EXPLICIT_REQUIRED' as const};
   for(const year of [...current.years].sort((a,b)=>b-a)){
    const months=Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0'));
    const chunk=await readChunk(current.geo,query.catalogType,[query.priceAreaObjectId],months);
    const latest=chunk.records.filter(({release,data})=>['PUBLISHED','INACTIVE'].includes(release.status)
      &&release.scopeType===scope.scopeType&&(release.ownerOemId??null)===scope.ownerOemId
      &&data.priceAreaObjectId===query.priceAreaObjectId&&months.includes(data.billingPeriod)
      &&Object.entries(query.dimensions).every(([key,value])=>data[key]===value))
      .map(({data})=>String(data.billingPeriod)).sort().at(-1);
    if(latest){
     const catalog={...current.geo,'proxy-tariffs':chunk} as Parameters<typeof resolveTou>[1];
     return {...current.source,response:{...response,simulationMonth:latest,items:collectionItems(scope,{...query,month:latest},catalog)}};
    }
   }
   return {...current.source,response:{...response,simulationMonth:null,items:[]}};
  },
 };
}
