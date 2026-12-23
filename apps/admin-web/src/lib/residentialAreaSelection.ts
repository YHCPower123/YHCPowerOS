import type { PriceAreaAdministrativeSelection,PublishedGeoOptions } from '../api/catalog';

/** Residential navigation uses existing identities, independently of tariff months.
 * Multiple compatible areas remain explicit choices; no source notes or prices
 * can create a relationship absent from the published identity directory.
 */
export function residentialAreaIds(geo:PublishedGeoOptions,selection:PriceAreaAdministrativeSelection|null):string[] {
 if(!selection)return [];
 const regions=new Map(geo.regions.map(r=>[r.regionObjectId,r]));
 const {provinceObjectId:province,cityObjectId:city,countyObjectId:county}=selection;
 if(regions.get(province)?.level!=='PROVINCE'
   ||city&&(regions.get(city)?.level!=='CITY'||regions.get(city)?.parentRegionObjectId!==province)
   ||county&&(!city||!['COUNTY','DISTRICT'].includes(regions.get(county)?.level??'')||regions.get(county)?.parentRegionObjectId!==city))return [];
 const allowed=new Set(geo.priceAreas.map(a=>a.priceAreaObjectId));
 const bindings=(geo.residentialAreaBindings??[]).filter(b=>allowed.has(b.priceAreaObjectId)&&regions.has(b.regionObjectId));
 let direct=bindings.filter(b=>b.regionObjectId===province&&b.coverageType==='PROVINCE_DEFAULT');
 for(const region of [county,city,province]){
  const found=bindings.filter(b=>b.regionObjectId===region&&b.coverageType==='COMBINATION');
  if(found.length){direct=found;break;}
 }
 const selected=county??city??province;
 const descendant=(id:string)=>{
  const seen=new Set<string>();let current:string|null=id;
  while(current&&!seen.has(current)){if(current===selected)return true;seen.add(current);current=regions.get(current)?.parentRegionObjectId??null;}
  return false;
 };
 const children=bindings.filter(b=>b.coverageType==='COMBINATION'&&b.regionObjectId!==selected&&descendant(b.regionObjectId));
 return [...new Set([...direct,...children].map(b=>b.priceAreaObjectId))].sort();
}

/** Coarse navigation keeps compatible child groups; exact paths never cross groups. */
export function residentialGroupMatches(binding:import('../api/catalog').ResidentialGroupBinding|undefined,selection:PriceAreaAdministrativeSelection|null,regions:PublishedGeoOptions['regions']):boolean {
 if(!binding||!selection)return true;
 const selected=selection.countyObjectId??selection.cityObjectId??selection.provinceObjectId;
 const parents=new Map(regions.map(r=>[r.regionObjectId,r.parentRegionObjectId]));
 const contains=(ancestor:string,id:string)=>{const seen=new Set<string>();let current:string|null=id;while(current&&!seen.has(current)){if(current===ancestor)return true;seen.add(current);current=parents.get(current)??null;}return false;};
 if(binding.excludedRegionObjectIds.some(id=>contains(id,selected)))return false;
 return binding.regionObjectIds.some(id=>contains(id,selected)||contains(selected,id));
}
