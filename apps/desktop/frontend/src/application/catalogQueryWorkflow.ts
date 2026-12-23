import type {CatalogContentScope,CatalogRecord} from './catalogTypes';
import {validateBusinessRecord} from './catalogBusiness';

export interface CatalogQuery {
  catalogType:'tou-plans'|'proxy-tariffs'|'retail-tou-tariffs';
  priceAreaObjectId:string;
  month:string;
  dimensions:Record<string,string|boolean>;
}
export interface ClassifiedResponse {
  projection:'business-1';
  countryCode?:string;
  priceAreaObjectId:string;
  sourcePriceAreaObjectId?:string;
  simulationMonth?:string;
  billingPeriod?:string;
  status:'RESOLVED'|'MISSING'|'STOPPED'|'UNRESOLVED'|'AMBIGUOUS_MATCH';
  record:CatalogRecord|null;
  dimensions?:Record<string,string|boolean|null>;
}
export interface ClassifiedCollection {projection:'business-1';countryCode:string;priceAreaObjectId:string;simulationMonth:string;selection:'EXPLICIT_REQUIRED';items:ClassifiedResponse[]}
export interface NativeCollectionEntry {packageId:string;formalRevision:number;sourceScope:CatalogContentScope;response:ClassifiedCollection}
export interface LatestTariffQuery {catalogType:'proxy-tariffs';priceAreaObjectId:string;latestValidMonth:true;dimensions:Record<string,string|boolean>}
export interface LatestTariffResponse extends Omit<ClassifiedCollection,'simulationMonth'> {simulationMonth:string|null;latestValidMonth:true}
export interface NativeLatestTariffEntry extends Omit<NativeCollectionEntry,'response'> {response:LatestTariffResponse}
export interface ScopedLatestTariffs extends NativeLatestTariffEntry {kind:'SCOPED_LATEST_TARIFFS';query:LatestTariffQuery}
export interface GeoCatalogQuery {priceAreaObjectId:string;month:string;dimensions:Record<string,string>}
export interface GeoQueryEntry {packageId:string;formalRevision:number;sourceScope:CatalogContentScope;response:{contractVersion:'2.0.0';projection?:'business-1';countryCode?:string;simulationMonth?:string;record?:import('./catalogTypes').CatalogRecord|null;status:'RESOLVED'|'MISSING'|'UNRESOLVED'|'STOPPED'|'NO_EFFECTIVE_RELEASE'|'AMBIGUOUS_MATCH';priceAreaObjectId:string|null;provinceReleaseId?:string|null;cityReleaseId?:string|null;countyReleaseId?:string|null;priceAreaReleaseId?:string|null;bindingReleaseId?:string|null}}
export interface ScopedCatalogCollection extends NativeCollectionEntry {kind:'SCOPED_COLLECTION';query:CatalogQuery}
export interface NativeQueryEntry {packageId:string;formalRevision:number;sourceScope:CatalogContentScope;response:ClassifiedResponse}
/** A classified result is not a complete VerifiedLocalCatalog or an installed package. */
export interface ScopedCatalogView extends NativeQueryEntry {kind:'SCOPED_QUERY';query:CatalogQuery}
export interface GeoNavigationRegion {regionObjectId:string;regionReleaseId:string;parentRegionObjectId:string|null;regionCode:string;displayName:string;level:'PROVINCE'|'CITY'|'DISTRICT'|'COUNTY'}
export interface GeoNavigationEntry {packageId:string;formalRevision:number;sourceScope:CatalogContentScope;response:{contractVersion:'2.0.0';countryCode:string;status:'RESOLVED'|'MISSING';countries:readonly {countryCode:string;displayName:string;regionObjectId:string;regionReleaseId:string}[];regions:readonly GeoNavigationRegion[]}}
export interface GeoNavigationView extends GeoNavigationEntry {month:string}
export interface CatalogQueryPort {read(scope:CatalogContentScope,query:CatalogQuery):Promise<NativeQueryEntry>;readCollection?(scope:CatalogContentScope,query:CatalogQuery):Promise<NativeCollectionEntry>;readLatestTariffs?(scope:CatalogContentScope,query:LatestTariffQuery):Promise<NativeLatestTariffEntry>;readGeo?(scope:CatalogContentScope,query:GeoCatalogQuery):Promise<GeoQueryEntry>;readNavigation?(scope:CatalogContentScope,month:string):Promise<GeoNavigationEntry>}
export function navigationHierarchy(view:GeoNavigationView|null){
 const countries=view?.response.countries.map(c=>({code:c.countryCode,label:c.displayName}))??[];
 const regionsByCountry:Record<string,{id:string;label:string}[]>={};
 const childrenByParent:Record<string,{id:string;label:string;level:'CITY'|'DISTRICT'|'COUNTY'}[]>={};
 for(const row of view?.response.regions??[]){
  if(row.level==='PROVINCE')(regionsByCountry[view!.response.countryCode]??=[]).push({id:row.regionObjectId,label:row.displayName});
  else if(row.parentRegionObjectId)(childrenByParent[row.parentRegionObjectId]??=[]).push({id:row.regionObjectId,label:row.displayName,level:row.level});
 }
 return {countries,regionsByCountry,childrenByParent};
}
export class CatalogQueryWorkflow {
  private epoch=0;
  private readonly pending=new Map<string,Promise<ScopedCatalogView>>();
  private readonly collections=new Map<string,Promise<ScopedCatalogCollection>>();
  private readonly latestPending=new Map<string,Promise<ScopedLatestTariffs>>();
  private readonly geoPending=new Map<string,Promise<GeoQueryEntry>>();
  private readonly navigationPending=new Map<string,Promise<GeoNavigationView>>();
  constructor(private readonly port:CatalogQueryPort){}
  reset():void{this.epoch++;this.pending.clear();this.collections.clear();this.latestPending.clear();this.geoPending.clear();this.navigationPending.clear();}
  latestTariffs(scope:CatalogContentScope,query:LatestTariffQuery):Promise<ScopedLatestTariffs>{
    if(!this.port.readLatestTariffs)return Promise.reject(Error('CATALOG_QUERY_COLLECTION_UNAVAILABLE'));
    const requestedScope={...scope,featureCodes:[...scope.featureCodes]},requestedQuery={...query,dimensions:{...query.dimensions}};
    const key=JSON.stringify([requestedScope,requestedQuery]),previous=this.latestPending.get(key);if(previous)return previous;
    const epoch=this.epoch;
    const task=(async()=>{
      const entry=await this.port.readLatestTariffs!(requestedScope,requestedQuery);
      if(epoch!==this.epoch)throw Error('CATALOG_QUERY_STALE_RESPONSE');
      const response=entry?.response,month=response?.simulationMonth;
      if(!sourceMatches(entry,requestedScope)||!response||response.projection!=='business-1'
        ||response.countryCode!==requestedScope.countryCode||response.priceAreaObjectId!==requestedQuery.priceAreaObjectId
        ||response.latestValidMonth!==true||response.selection!=='EXPLICIT_REQUIRED'||!Array.isArray(response.items)
        ||(month===null?response.items.length!==0:typeof month!=='string'||!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(month))
        ||response.items.some(item=>!month||!responseMatches(item,requestedScope,{...requestedQuery,month})
          ||Object.entries(requestedQuery.dimensions).some(([field,value])=>item.dimensions?.[field]!==value)
          ||(item.record!==null&&(item.record.release.categoryCode!=='PROXY_TARIFF'
            ||item.record.release.scopeType!==requestedScope.scopeType||(item.record.release.ownerOemId??null)!==requestedScope.ownerOemId
            ||item.record.data.priceAreaObjectId!==requestedQuery.priceAreaObjectId||item.record.data.billingPeriod!==month
            ||Object.entries(requestedQuery.dimensions).some(([field,value])=>item.record!.data[field]!==value)))))throw Error('CATALOG_QUERY_RESPONSE_MISMATCH');
      return {...entry,kind:'SCOPED_LATEST_TARIFFS' as const,query:requestedQuery};
    })();
    this.latestPending.set(key,task);const clear=()=>{if(this.latestPending.get(key)===task)this.latestPending.delete(key);};void task.then(clear,clear);return task;
  }
  navigation(scope:CatalogContentScope,month:string):Promise<GeoNavigationView>{
    if(!this.port.readNavigation)return Promise.reject(Error('CATALOG_QUERY_GEO_UNAVAILABLE'));
    const requested={...scope,featureCodes:[...scope.featureCodes]},key=JSON.stringify([requested,month]),previous=this.navigationPending.get(key);if(previous)return previous;
    const epoch=this.epoch;
    const task=(async()=>{
      const entry=await this.port.readNavigation!(requested,month);if(epoch!==this.epoch)throw Error('CATALOG_QUERY_STALE_RESPONSE');
      const response=entry?.response;
      if(!sourceMatches(entry,requested)||!response||response.contractVersion!=='2.0.0'||response.countryCode!==requested.countryCode
        ||!['RESOLVED','MISSING'].includes(response.status)||!Array.isArray(response.countries)||!Array.isArray(response.regions))throw Error('CATALOG_QUERY_RESPONSE_MISMATCH');
      return {...entry,month};
    })();
    this.navigationPending.set(key,task);const clear=()=>{if(this.navigationPending.get(key)===task)this.navigationPending.delete(key);};void task.then(clear,clear);return task;
  }
  geo(scope:CatalogContentScope,query:GeoCatalogQuery):Promise<GeoQueryEntry>{
    if(!this.port.readGeo)return Promise.reject(Error('CATALOG_QUERY_GEO_UNAVAILABLE'));
    const requestedScope={...scope,featureCodes:[...scope.featureCodes]},requestedQuery={...query,dimensions:{...query.dimensions}};
    const key=JSON.stringify([requestedScope,requestedQuery]),previous=this.geoPending.get(key);if(previous)return previous;
    const epoch=this.epoch,read=this.port.readGeo.bind(this.port);
    const task=(async()=>{
      const entry=await read(requestedScope,requestedQuery);if(epoch!==this.epoch)throw Error('CATALOG_QUERY_STALE_RESPONSE');
      const response=entry?.response;
      if(!sourceMatches(entry,requestedScope)||!response||response.contractVersion!=='2.0.0'
        ||(response.countryCode!==undefined&&response.countryCode!==requestedScope.countryCode)
        ||!['RESOLVED','MISSING','UNRESOLVED','STOPPED','NO_EFFECTIVE_RELEASE','AMBIGUOUS_MATCH'].includes(response.status)
        ||(response.status==='RESOLVED'&&(!response.priceAreaObjectId||(requestedQuery.priceAreaObjectId!==''&&response.priceAreaObjectId!==requestedQuery.priceAreaObjectId))))throw Error('CATALOG_QUERY_RESPONSE_MISMATCH');
      if(requestedQuery.priceAreaObjectId===''||response.record!==undefined){
        const record=response.record;
        if(response.projection!=='business-1'||response.countryCode!==requestedScope.countryCode||response.simulationMonth!==requestedQuery.month
          ||record===undefined||(response.status==='RESOLVED'&&(!record||!validateBusinessRecord(record)
            ||record.release.categoryCode!=='REGION_PRICE_AREA_BINDING'||record.release.releaseId!==response.bindingReleaseId
            ||record.release.scopeType!==requestedScope.scopeType||(record.release.ownerOemId??null)!==requestedScope.ownerOemId
            ||record.data.priceAreaObjectId!==response.priceAreaObjectId))||(response.status!=='RESOLVED'&&record!==null))throw Error('CATALOG_QUERY_RESPONSE_MISMATCH');
      }
      return entry;
    })();
    this.geoPending.set(key,task);const clear=()=>{if(this.geoPending.get(key)===task)this.geoPending.delete(key);};void task.then(clear,clear);return task;
  }
  collection(scope:CatalogContentScope,query:CatalogQuery):Promise<ScopedCatalogCollection>{
    const requestedScope={...scope,featureCodes:[...scope.featureCodes]},requestedQuery={...query,dimensions:{...query.dimensions}};
    if(!['proxy-tariffs','retail-tou-tariffs'].includes(query.catalogType)||!this.port.readCollection)return Promise.reject(Error('CATALOG_QUERY_COLLECTION_UNAVAILABLE'));
    const key=JSON.stringify([{...requestedScope,featureCodes:[...requestedScope.featureCodes].sort()},requestedQuery]);
    const previous=this.collections.get(key);if(previous)return previous;
    const epoch=this.epoch,read=this.port.readCollection.bind(this.port);
    const task=(async()=>{
      const entry=await read(requestedScope,requestedQuery);
      if(epoch!==this.epoch)throw Error('CATALOG_QUERY_STALE_RESPONSE');
      const response=entry?.response;
      if(!sourceMatches(entry,requestedScope)||!response||response.projection!=='business-1'||response.countryCode!==scope.countryCode
        ||response.priceAreaObjectId!==query.priceAreaObjectId||response.simulationMonth!==query.month||response.selection!=='EXPLICIT_REQUIRED'
        ||!Array.isArray(response.items)||response.items.some(item=>!responseMatches(item,requestedScope,requestedQuery)))throw Error('CATALOG_QUERY_RESPONSE_MISMATCH');
      return {...entry,kind:'SCOPED_COLLECTION' as const,query:requestedQuery};
    })();
    this.collections.set(key,task);const clear=()=>{if(this.collections.get(key)===task)this.collections.delete(key);};void task.then(clear,clear);return task;
  }
  query(scope:CatalogContentScope,query:CatalogQuery):Promise<ScopedCatalogView>{
    // Vue consumers supply reactive DTOs; copy their primitive contract fields
    // into plain IPC values instead of attempting to structuredClone a Proxy.
    const requestedScope={...scope,featureCodes:[...scope.featureCodes]},requestedQuery={...query,dimensions:{...query.dimensions}};
    if(requestedQuery.catalogType==='tou-plans')requestedQuery.dimensions={};
    requestedQuery.dimensions=Object.fromEntries(Object.entries(requestedQuery.dimensions).sort(([a],[b])=>a.localeCompare(b)));
    const key=JSON.stringify([{...requestedScope,featureCodes:[...requestedScope.featureCodes].sort()},requestedQuery]),existing=this.pending.get(key);
    if(existing)return existing;
    const epoch=this.epoch;
    const task=(async()=>{
      const entry=await this.port.read(requestedScope,requestedQuery);
      if(epoch!==this.epoch)throw Error('CATALOG_QUERY_STALE_RESPONSE');
      if(!sourceMatches(entry,requestedScope)||!responseMatches(entry?.response,requestedScope,requestedQuery)) {
        throw Error('CATALOG_QUERY_RESPONSE_MISMATCH');
      }
      return {...entry,kind:'SCOPED_QUERY' as const,query:requestedQuery};
    })();
    this.pending.set(key,task);
    const clear=()=>{if(this.pending.get(key)===task)this.pending.delete(key);};
    void task.then(clear,clear);return task;
  }
}
function sourceMatches(entry:{packageId:string;formalRevision:number;sourceScope:CatalogContentScope},scope:CatalogContentScope):boolean{
 const source=entry?.sourceScope;
 return Boolean(entry&&/^[a-f0-9]{64}$/.test(entry.packageId)&&Number.isSafeInteger(entry.formalRevision)&&entry.formalRevision>0
  &&source&&source.countryCode===scope.countryCode&&source.scopeType===scope.scopeType&&source.ownerOemId===scope.ownerOemId
  &&Array.isArray(source.featureCodes)&&JSON.stringify([...source.featureCodes].sort())===JSON.stringify([...scope.featureCodes].sort()));
}
function responseMatches(response:ClassifiedResponse,scope:CatalogContentScope,query:CatalogQuery):boolean{
 const monthKey=query.catalogType==='retail-tou-tariffs'?'billingPeriod':'simulationMonth';
 return Boolean(response&&response.projection==='business-1'&&response.priceAreaObjectId===query.priceAreaObjectId&&response[monthKey]===query.month
  &&(response.countryCode===undefined||response.countryCode===scope.countryCode)&&['RESOLVED','MISSING','STOPPED','UNRESOLVED','AMBIGUOUS_MATCH'].includes(response.status)
  &&(response.record===null||validateBusinessRecord(response.record))&&(response.status!=='RESOLVED'||response.record!==null));
}
