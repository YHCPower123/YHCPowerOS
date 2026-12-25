import {loadInstalledPriceLibraryCatalog,sameCatalogGeneration,type GeoSelectionCatalog,type InstalledPriceLibraryCatalog} from './catalogTypes';
import type {CatalogDistributionClient} from '../infrastructure/catalogDistributionClient';
import {createPriceLibraryBrowser} from './priceLibraryAreaNavigation';
import {catalogRegionCountries} from './catalogRegionCountries';

export type InstalledPrices=Readonly<{catalog:InstalledPriceLibraryCatalog;browser:ReturnType<typeof createPriceLibraryBrowser>}>;
export type InstalledPlace=Readonly<{geo:GeoSelectionCatalog;countryCode:string;region:string;year:number;month:string|null}>;
/** One installed package as one sign-in opened it. Any update or sign-out starts a new one. */
type Package={state:CatalogDistributionClient['state'];geo:GeoSelectionCatalog;years:Map<number,InstalledPrices>;reading:Set<number>};

const YEARS_KEPT=2;
const packages=new WeakMap<CatalogDistributionClient,Package>();
const sameGeo=(a:GeoSelectionCatalog,b:GeoSelectionCatalog)=>a['geo-grid']===b['geo-grid']&&a.regionSeats===b.regionSeats&&sameCatalogGeneration(a,b);

function current(client:CatalogDistributionClient,geo:GeoSelectionCatalog):Package{
  const known=packages.get(client);
  if(known&&known.state===client.state&&sameGeo(known.geo,geo))return known;
  const opened:Package={state:client.state,geo,years:new Map(),reading:new Set()};
  packages.set(client,opened);return opened;
}
const open=(client:CatalogDistributionClient,read:Package)=>packages.get(client)===read&&client.state===read.state;

/** A year that has been read already, so that a place shows its prices at once. */
export function keptInstalledPrices(client:CatalogDistributionClient,{geo,year}:InstalledPlace):InstalledPrices|undefined{
  return current(client,geo).years.get(year);
}
/** The prices of one place, from the installed package. */
export async function readInstalledPrices(client:CatalogDistributionClient,{geo,region,year,month}:InstalledPlace):Promise<InstalledPrices>{
  const catalog=await loadInstalledPriceLibraryCatalog(client,geo,region,year,month);
  return {catalog,browser:createPriceLibraryBrowser(catalog)};
}
/** Reads the whole year of every place, then prepares the provinces one by one between the user's actions. */
export async function readYearAhead(client:CatalogDistributionClient,{geo,countryCode,year}:InstalledPlace,pause:()=>Promise<void>):Promise<void>{
  const read=current(client,geo);
  if(read.years.has(year)||read.reading.has(year))return;
  read.reading.add(year);
  try{
    const catalog=await loadInstalledPriceLibraryCatalog(client,geo,null,year,null);
    await pause();
    if(!open(client,read))return;
    const prices:InstalledPrices={catalog,browser:createPriceLibraryBrowser(catalog)};
    read.years.set(year,prices);
    if(read.years.size>YEARS_KEPT)read.years.delete(read.years.keys().next().value!);
    for(const {id} of catalogRegionCountries(geo['geo-grid'].records).regionsByCountry[countryCode]??[]){
      await pause();
      if(!open(client,read)||read.years.get(year)!==prices)return;
      prices.browser.areas(id,id,year,null,countryCode);
    }
  }catch{
    // Reading ahead is only for speed; a place that is asked for is read, and reports, by itself.
  }finally{read.reading.delete(year);}
}
