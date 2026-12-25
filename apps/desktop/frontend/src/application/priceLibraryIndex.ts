import type {CatalogRecord,GeoSelectionCatalog,VerifiedLocalCatalog} from './catalogTypes';

function group(records:CatalogRecord[],key:(row:CatalogRecord)=>unknown){
 const groups=new Map<string,CatalogRecord[]>();
 for(const row of records){const value=key(row);if(typeof value==='string'){const bucket=groups.get(value);if(bucket)bucket.push(row);else groups.set(value,[row]);}}
 return groups;
}
export function freezeProjection<T>(value:T):T {
 if(value && typeof value==='object' && !Object.isFrozen(value)){for(const child of Object.values(value))freezeProjection(child);Object.freeze(value);}return value;
}
// Copy verified JSON directly: avoid allocating a second full-size JSON string.
// Traversal intentionally works with Vue proxies and does not freeze caller data.
function copyJson<T>(value:T):T {
 if(Array.isArray(value))return value.map(copyJson) as T;
 if(value && typeof value==='object'){
  const copy:Record<string,unknown>={};
  for(const key of Object.keys(value)){
   const child=copyJson((value as Record<string,unknown>)[key]);
   if(key==='__proto__')Object.defineProperty(copy,key,{value:child,enumerable:true,writable:true,configurable:true});
   else copy[key]=child;
  }
  return copy as T;
 }
 return value;
}
// Index one owned platform snapshot. This selects a superset of candidates only;
// unchanged resolvers still decide country/scope/month/status/ambiguity and exact values.
/** The price areas a region can lead to: its own, those of every place below it, and those of all their ancestors. */
function candidateAreas(source:GeoSelectionCatalog):(region:string)=>string[]{
 const geo=source['geo-grid'].records,objects=new Map<string,string>();
 for(const row of geo)if(!objects.has(row.release.releaseId))objects.set(row.release.releaseId,row.release.objectId);
 const parents=new Map<string,Set<string>>(),children=new Map<string,Set<string>>(),bound=new Map<string,Set<string>>();
 const add=(map:Map<string,Set<string>>,key:string,value:string)=>{const set=map.get(key);if(set)set.add(value);else map.set(key,new Set([value]));};
 for(const row of geo){
  if(row.release.categoryCode==='REGION_PRICE_AREA_BINDING'&&typeof row.data.priceAreaObjectId==='string')add(bound,row.data.regionObjectId,row.data.priceAreaObjectId);
  if(row.release.categoryCode!=='ADMIN_REGION')continue;
  const parent=objects.get(row.data.parentRegionReleaseId);
  if(parent!==undefined){add(parents,row.release.objectId,parent);add(children,parent,row.release.objectId);}
 }
 // A Set visits what is added while it is being walked.
 return region=>{
  const related=new Set([region]);
  for(const id of related)for(const child of children.get(id)??[])related.add(child);
  for(const id of related)for(const parent of parents.get(id)??[])related.add(parent);
  return [...new Set([...related].flatMap(id=>[...bound.get(id)??[]]))];
 };
}
export function priceLibraryCandidateAreas(source:GeoSelectionCatalog,region:string):string[]{
 return candidateAreas(source)(region);
}
/** Every price area that any region can lead to. */
export function priceLibraryAreas(source:GeoSelectionCatalog):string[]{
 return [...new Set(source['geo-grid'].records.filter(r=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING').map(r=>r.data.priceAreaObjectId).filter((v):v is string=>typeof v==='string'))];
}
export function indexPriceLibrary(source:VerifiedLocalCatalog){
 // JSON contract, also unwraps Vue proxies. Never freeze or mutate the caller's draft/catalog.
 const catalog=copyJson(source);
 const geo=catalog['geo-grid'].records,areasOf=candidateAreas(catalog);
 const byArea=new Map((['tou-plans','proxy-tariffs','retail-tou-tariffs'] as const).map(kind=>[kind,group(catalog[kind]?.records??[],r=>r.data.priceAreaObjectId)]));
 const order=new Map<CatalogRecord,number>();
 for(const chunk of [catalog['geo-grid'],catalog['tou-plans'],catalog['proxy-tariffs'],catalog['retail-tou-tariffs']])chunk?.records.forEach((row,i)=>order.set(row,i));
 const regions=new Map<string,VerifiedLocalCatalog>();
 function rows(kind:'tou-plans'|'proxy-tariffs'|'retail-tou-tariffs',areas:Set<string>){return [...areas].flatMap(area=>byArea.get(kind)!.get(area)??[]).sort((a,b)=>order.get(a)!-order.get(b)!);}
 return (region:string):VerifiedLocalCatalog=>{
  const hit=regions.get(region);if(hit){regions.delete(region);regions.set(region,hit);return hit;}
  // GEO resolution needs current ancestors and descendant exceptions. Keep the
  // owned GEO snapshot intact; narrow the larger price tables using its bindings.
  const areas=new Set(areasOf(region));
  const mappings=(catalog['tou-plans'].sourceMappings??[]).filter(m=>areas.has(m.targetPriceAreaObjectId));
  const sources=new Set([...areas,...mappings.map(m=>m.sourcePriceAreaObjectId)]);
  const narrowed:VerifiedLocalCatalog={...catalog,
   'geo-grid':{...catalog['geo-grid'],records:geo},
   'tou-plans':{...catalog['tou-plans'],records:rows('tou-plans',sources),sourceMappings:mappings},
   'proxy-tariffs':{...catalog['proxy-tariffs'],records:rows('proxy-tariffs',areas)},
   ...(catalog['retail-tou-tariffs']?{'retail-tou-tariffs':{...catalog['retail-tou-tariffs'],records:rows('retail-tou-tariffs',areas)}}:{}),
  };
  if(regions.size>=512)regions.delete(regions.keys().next().value!);
  regions.set(region,narrowed);return narrowed;
 };
}
