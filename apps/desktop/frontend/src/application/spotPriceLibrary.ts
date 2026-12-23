import type {CatalogRecord,CatalogContentScope} from './catalogTypes';
export interface SpotBand {band:number;sourceHourCount:number;durationMinutes:number;averagePriceCnyPerKwh:string|null}
export interface SpotSummary {yearMonth:string;sourceHourCount:number;missingHourCount:number;bands:SpotBand[];minimumPriceCnyPerKwh:string|null;maximumPriceCnyPerKwh:string|null}
export interface SpotHour {timestamp:string;priceCnyPerKwh:string|null;band:number|null;durationMinutes:number;sourcePriceText?:string|null}
export interface SpotMonth {nodeId:string;countryCode:string;regionObjectId:string;displayName:string;sourceKind:string;billingPeriod:string;summary:SpotSummary;hourly?:SpotHour[];releaseId?:string}
export interface SpotNode {nodeId:string;countryCode:string;countyObjectId:string;displayName:string;availableMonths:string[]}
export interface SpotContext {source:'platform'|'personal';countryCode:string;scope?:CatalogContentScope;packageId?:string;regionObjectIds?:string[];nodeId?:string}
export interface SpotImport {countryCode:string;provinceObjectId:string;cityObjectId:string;countyObjectId:string;displayName:string}
export interface SpotRegion {id:string;parentId:string|null;level:'COUNTRY'|'PROVINCE'|'CITY'|'COUNTY'|'DISTRICT';code:string;name:string}
export interface SpotRegionContext {packageId:string;formalRevision:number;countryCode:string;scopeType:CatalogContentScope['scopeType'];ownerOemId:string|null;regions:SpotRegion[]}
export interface SpotPricePort {
 regions?(context:SpotContext):Promise<SpotRegionContext|null>;
 nodes(context:SpotContext):Promise<SpotMonth[]|SpotNode[]>;
 year(context:SpotContext,year:number):Promise<SpotMonth[]>;
 month(context:SpotContext,month:string,expectedReleaseId?:string):Promise<SpotMonth|null>;
 refresh?(context:SpotContext):Promise<boolean>;
 importFile(metadata:SpotImport,file:File):Promise<string>;
}
export function spotLocalRegionChain(context:SpotRegionContext,country:string,selected:string):string[]{
 if(context.countryCode!==country)throw Error('SPOT_REGION_COUNTRY_MISMATCH');
 const chain:string[]=[];const seen=new Set<string>();let id:string|null=selected;
 while(id){if(seen.has(id))throw Error('SPOT_REGION_PARENT_INVALID');seen.add(id);
  const rows=context.regions.filter(r=>r.id===id);if(rows.length!==1)throw Error('SPOT_REGION_PARENT_INVALID');const row=rows[0]!;
  if(row.level==='COUNTRY'){if(row.code!==country)throw Error('SPOT_REGION_COUNTRY_MISMATCH');return chain;}
  if(!['COUNTY','DISTRICT','CITY','PROVINCE'].includes(row.level))throw Error('SPOT_REGION_PARENT_INVALID');
  chain.push(row.id);id=row.parentId;
 }
 throw Error('SPOT_REGION_PARENT_INVALID');
}
export function spotRegionChain(records:readonly CatalogRecord[],country:string,selected:string):string[]{
 const regions=records.filter(r=>r.release.categoryCode==='ADMIN_REGION');
 const current=(id:string)=>{const rows=regions.filter(r=>r.release.objectId===id&&r.release.status==='PUBLISHED'&&r.data.active===true);if(rows.length!==1)throw Error('SPOT_REGION_PARENT_INVALID');return rows[0]!;};
 const chain:string[]=[];const seen=new Set<string>();let row=current(selected);
 while(row){if(seen.has(row.release.objectId))throw Error('SPOT_REGION_PARENT_INVALID');seen.add(row.release.objectId);
  if(row.data.level==='COUNTRY'){if(row.data.regionCode!==country)throw Error('SPOT_REGION_COUNTRY_MISMATCH');return chain;}
  if(!['COUNTY','DISTRICT','CITY','PROVINCE'].includes(row.data.level))throw Error('SPOT_REGION_PARENT_INVALID');
  chain.push(row.release.objectId);
  const parents=regions.filter(r=>r.release.releaseId===row.data.parentRegionReleaseId);
  if(parents.length!==1)throw Error('SPOT_REGION_PARENT_INVALID');
  row=current(parents[0]!.release.objectId);
 }
 throw Error('SPOT_REGION_PARENT_INVALID');
}
export function selectSpotMonths(records:readonly SpotMonth[],country:string,chain:readonly string[],year:number,explicitNode?:string){
 return Array.from({length:12},(_,index)=>{const month=`${year}-${String(index+1).padStart(2,'0')}`;
  const usable=records.filter(r=>r.countryCode===country&&r.billingPeriod===month&&r.summary.sourceHourCount>0);
  if(explicitNode)return {month,candidates:usable.filter(r=>r.nodeId===explicitNode&&chain.includes(r.regionObjectId))};
  for(const region of chain){const candidates=usable.filter(r=>r.regionObjectId===region).sort((a,b)=>a.nodeId.localeCompare(b.nodeId));if(candidates.length)return {month,candidates};}
  return {month,candidates:[] as SpotMonth[]};
 });
}
export function spotCurveDays(rows:readonly SpotHour[]){
 const days=new Map<string,(SpotHour|null)[]>();
 for(const row of rows){const date=row.timestamp.slice(0,10);if(!days.has(date))days.set(date,Array(24).fill(null));days.get(date)![Number(row.timestamp.slice(11,13))]=row;}
 return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,hours])=>({date,hours}));
}
