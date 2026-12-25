import {resolveGeo,type GeoCatalogType} from './catalogResolver';
import {indexPriceLibrary,freezeProjection} from './priceLibraryIndex';
import {catalogRegionCountries} from './catalogRegionCountries';
import {projectPriceLibrary,type PriceLibraryQuery,type PriceLibraryResult} from './priceLibraryProjection';
import type {VerifiedLocalCatalog} from './catalogTypes';

export type PriceLibraryArea = Readonly<{objectId:string;label:string;compatible:boolean;regionsByMonth:Readonly<Record<string,readonly string[]>>}>;
/** App-owned UI handle; never an authorization or another catalog truth. */
export type PriceLibraryBrowserOwner={catalog:VerifiedLocalCatalog;browser:ReturnType<typeof createPriceLibraryBrowser>};
/** Local UI browsing of an explicit area's monthly scope. Exact project GEO resolution is unchanged. */
export function createPriceLibraryBrowser(source:VerifiedLocalCatalog) {
  const indexed=indexPriceLibrary(source);
  const navigation=new Map<string,readonly PriceLibraryArea[]>();
  const matches=new Map<string,boolean>();
  const regionCatalogs=new Map<string,VerifiedLocalCatalog>();
  const projections=new Map<string,PriceLibraryResult>();
  function compatible(region:string,area:string,month:string,country:string,catalogType:GeoCatalogType="proxy-tariffs"):boolean {
    const key=JSON.stringify([region,area,month,country,catalogType]);
    const cached=matches.get(key);if(cached!==undefined)return cached;
    const r=resolveGeo({countryCode:country,regionObjectId:region,priceAreaObjectId:area,month,catalogType},forRegion(region,[month]));
    const ok=r.status==='RESOLVED'&&r.value.data.priceAreaObjectId===area;
    if(matches.size>=4096)matches.delete(matches.keys().next().value!);
    matches.set(key,ok);return ok;
  }
  // Browsing may show an explicitly selected province default. Personal
  // copies require the exact location to have one unambiguous source area.
  function copyCompatible(region:string,area:string,month:string,country:string,catalogType:GeoCatalogType):boolean {
    const r=resolveGeo({countryCode:country,regionObjectId:region,month,catalogType,exactRegion:true},forRegion(region,[month]));
    return r.status==='RESOLVED'&&r.value.data.priceAreaObjectId===area;
  }
  /** The area whose prices a region shows before the user picks one. */
  function defaultArea(region:string,months:readonly string[],country:string):string|undefined {
    for(const month of [...months].sort().reverse())for(const catalogType of ['proxy-tariffs','tou-plans'] as const){
      const r=resolveGeo({countryCode:country,regionObjectId:region,month,catalogType},forRegion(region,[month]));
      if(r.status==='RESOLVED')return String(r.value.data.priceAreaObjectId);
    }
    return undefined;
  }
  const hierarchyByMonth=new Map<string,ReturnType<typeof catalogRegionCountries>>();
  const descendants=new Map<string,ReadonlySet<string>>();
  function scope(province:string,month:string):ReadonlySet<string>{
    const key=JSON.stringify([province,month]);const cached=descendants.get(key);if(cached)return cached;
    let hierarchy=hierarchyByMonth.get(month);
    if(!hierarchy){hierarchy=catalogRegionCountries(indexed(province)['geo-grid'].records,month);hierarchyByMonth.set(month,hierarchy);}
    const ids=new Set([province]),queue=[province];
    for(let i=0;i<queue.length;i++)for(const child of hierarchy.childrenByParent[queue[i]!]??[]){
      if(!ids.has(child.id)){ids.add(child.id);queue.push(child.id);}
    }
    if(descendants.size>=512)descendants.delete(descendants.keys().next().value!);
    descendants.set(key,ids);return ids;
  }
  // Supply a superset of the resolver's relevant GEO rows, without rewriting
  // country/month/status/absence decisions or narrowing away descendant exceptions.
  const allGeo=indexed('')['geo-grid'].records;
  const objectByRelease=new Map(allGeo.filter(r=>r.release.categoryCode==='ADMIN_REGION').map(r=>[r.release.releaseId,r.release.objectId]));
  const parentsByObject=new Map<string,Set<string>>();
  for(const row of allGeo)if(row.release.categoryCode==='ADMIN_REGION'){
    const parent=objectByRelease.get(String(row.data.parentRegionReleaseId));if(!parent)continue;
    const parents=parentsByObject.get(row.release.objectId)??new Set<string>();
    parents.add(parent);parentsByObject.set(row.release.objectId,parents);
  }
  function forRegion(region:string,months:readonly string[]):VerifiedLocalCatalog{
    const key=JSON.stringify([region,months]);const cached=regionCatalogs.get(key);if(cached)return cached;
    const related=new Set(months.flatMap(m=>[...scope(region,m)])),queue=[...related];
    for(let i=0;i<queue.length;i++)for(const parent of parentsByObject.get(queue[i]!)??[]){
      if(!related.has(parent)){related.add(parent);queue.push(parent);}
    }
    const base=indexed(region);
    const records=allGeo.filter(r=>r.release.categoryCode==='ADMIN_REGION'?related.has(r.release.objectId):
      r.release.categoryCode==='REGION_PRICE_AREA_BINDING'?typeof r.data.regionObjectId!=='string'||related.has(r.data.regionObjectId):true);
    const value={...base,'geo-grid':{...base['geo-grid'],records}};
    if(regionCatalogs.size>=64)regionCatalogs.delete(regionCatalogs.keys().next().value!);
    regionCatalogs.set(key,value);return value;
  }
  function queryCatalog(query:PriceLibraryQuery):VerifiedLocalCatalog{
    return forRegion(query.regionObjectId,query.month?[query.month]:Array.from({length:12},(_,i)=>query.year+'-'+String(i+1).padStart(2,'0')));
  }
  function covers(region:string,area:Pick<PriceLibraryArea,'objectId'|'regionsByMonth'>,country:string):boolean{
    return Object.entries(area.regionsByMonth).some(([m,ids])=>(compatible(region,area.objectId,m,country) || compatible(region,area.objectId,m,country,"tou-plans"))
      ||ids.some(id=>scope(region,m).has(id)));
  }
  function areas(province:string,region:string,year:number,month:string|null,country:string):readonly PriceLibraryArea[] {
    const key=JSON.stringify([province,region,year,month,country]);
    const cached=navigation.get(key);if(cached)return cached;
    const catalog=indexed(province);
    const months=month?[month]:Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0'));
    const candidates=new Map<string,Set<string>>();
    for(const r of catalog['geo-grid'].records){
      if(r.release.categoryCode!=='REGION_PRICE_AREA_BINDING'||typeof r.data.priceAreaObjectId!=='string'
        ||typeof r.data.regionObjectId!=='string'||!months.some(m=>scope(province,m).has(r.data.regionObjectId)))continue;
      const regions=candidates.get(r.data.priceAreaObjectId)??new Set<string>();
      regions.add(r.data.regionObjectId);candidates.set(r.data.priceAreaObjectId,regions);
    }
    const result:PriceLibraryArea[]=[];
    for(const [objectId,regions] of candidates){
      const regionsByMonth:Record<string,string[]>={};
      for(const m of months){
        const usable=[...regions].filter(id=>scope(province,m).has(id)&&(compatible(id,objectId,m,country)||compatible(id,objectId,m,country,"tou-plans"))).sort();
        if(usable.length)regionsByMonth[m]=usable;
      }
      if(!Object.keys(regionsByMonth).length)continue;
      const label=String(catalog['geo-grid'].records.find(r=>r.release.categoryCode==='PRICE_AREA'&&r.release.objectId===objectId)?.data.displayName??objectId);
      result.push({objectId,label,regionsByMonth,compatible:covers(region,{objectId,regionsByMonth},country)});
    }
    result.sort((a,b)=>a.label.localeCompare(b.label,'zh-CN')||a.objectId.localeCompare(b.objectId));
    if(navigation.size>=64)navigation.delete(navigation.keys().next().value!);
    navigation.set(key,result);return result;
  }
  function projectUncached(query:PriceLibraryQuery,province:string,defaultAreaId?:string):PriceLibraryResult {
    if(!query.countryCode)return projectPriceLibrary(queryCatalog(query),query);
    if(!query.priceAreaObjectId){
      // A visible default must not replace one-area-per-month historical facts.
      const exact=projectPriceLibrary(queryCatalog(query),query);
      if(defaultAreaId)for(const month of [...exact.geoAmbiguousMonths]){
        const part=project({...query,month,priceAreaObjectId:defaultAreaId},province);
        if(!part.priceAreaByMonth[month]&&!part.touPriceAreaByMonth?.[month])continue;
        if(!exact.priceAreaByMonth[month]) {
          Object.assign(exact.priceAreaByMonth,part.priceAreaByMonth);
          exact.tariff.push(...part.tariff);exact.retail.push(...part.retail);
          exact.copyRecordIds.tariff.push(...part.copyRecordIds.tariff);
        }
        if(!exact.touPriceAreaByMonth?.[month]) {
          Object.assign(exact.touPriceAreaByMonth!,part.touPriceAreaByMonth);
          exact.tou.push(...part.tou);exact.copyRecordIds.tou.push(...part.copyRecordIds.tou);
        }
        if(!part.geoAmbiguousMonths.includes(month)) exact.geoAmbiguousMonths=exact.geoAmbiguousMonths.filter(m=>m!==month);
        exact.ambiguous.push(...part.ambiguous);
      }
      exact.copyRecordIds.tou=[...new Set(exact.copyRecordIds.tou)];exact.copyRecordIds.tariff=[...new Set(exact.copyRecordIds.tariff)];
      const ids=[...new Set([...Object.values(exact.priceAreaByMonth),...Object.values(exact.touPriceAreaByMonth ?? {})])];exact.priceAreaObjectId=ids.length===1?ids[0]!:null;
      return exact;
    }
    const selected=areas(province,query.regionObjectId,query.year,query.month,query.countryCode).find(a=>a.objectId===query.priceAreaObjectId);
    const result:PriceLibraryResult={priceAreaByMonth:{},touPriceAreaByMonth:{},geoAmbiguousMonths:[],priceAreaObjectId:null,tou:[],tariff:[],retail:[],copyRecordIds:{tou:[],tariff:[]},ambiguous:[]};
    for(const [month,regions] of Object.entries(selected?.regionsByMonth??{})){
      const region=(compatible(query.regionObjectId,query.priceAreaObjectId,month,query.countryCode)||compatible(query.regionObjectId,query.priceAreaObjectId,month,query.countryCode,"tou-plans"))?query.regionObjectId:
        regions.find(id=>scope(query.regionObjectId,month).has(id));
      if(!region)continue;
      const part=projectPriceLibrary(forRegion(region,[month]),{...query,regionObjectId:region,month});
      Object.assign(result.priceAreaByMonth,part.priceAreaByMonth);
      Object.assign(result.touPriceAreaByMonth!,part.touPriceAreaByMonth);
      for(const kind of ['tou','tariff','retail','ambiguous','geoAmbiguousMonths'] as const)(result[kind] as unknown[]).push(...part[kind]);
      result.copyRecordIds.tou.push(...part.copyRecordIds.tou);result.copyRecordIds.tariff.push(...part.copyRecordIds.tariff);
    }
    result.copyRecordIds.tou=[...new Set(result.copyRecordIds.tou)];result.copyRecordIds.tariff=[...new Set(result.copyRecordIds.tariff)];
    result.priceAreaObjectId=(Object.keys(result.priceAreaByMonth).length||Object.keys(result.touPriceAreaByMonth!).length)?query.priceAreaObjectId:null;
    return result;
  }
  function project(query:PriceLibraryQuery,province:string,defaultAreaId?:string):PriceLibraryResult{
    const key=JSON.stringify([query,province,defaultAreaId]);const cached=projections.get(key);if(cached)return cached;
    const value=freezeProjection(projectUncached(query,province,defaultAreaId));
    if(projections.size>=64)projections.delete(projections.keys().next().value!);
    projections.set(key,value);return value;
  }
  return {areas,compatible,copyCompatible,covers,defaultArea,project};
}
