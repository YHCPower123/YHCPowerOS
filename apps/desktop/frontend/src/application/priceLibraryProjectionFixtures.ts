// SYNTHETIC test-only workload; shared fixture remains read-only.
import formalFixture from "../../../../../services/platform-api/tests/catalog_distribution_v1_formal.fixture.json";
import type {VerifiedLocalCatalog} from "./catalogTypes";
const id = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`;
export function projectionCatalog(): VerifiedLocalCatalog {
  const chunks = Object.fromEntries(Object.entries(formalFixture.catalogs).map(([catalogType, content]) =>
    [catalogType, { contractVersion: "1.0.0", formalRevision: 1, catalogType, ...content }]));
  const local = structuredClone({ packageId: "a".repeat(64), formalRevision: 1, ...chunks }) as unknown as VerifiedLocalCatalog;
  local["proxy-tariffs"].records[0]!.release.validFrom = "2025-12-31T16:00:00Z";
  for (const type of ["geo-grid", "tou-plans", "proxy-tariffs"] as const) for (const r of local[type].records)
    Object.assign(r.release, {businessMonth: type === "proxy-tariffs" ? "2026-01" : "2020-01", businessEndMonth: type === "proxy-tariffs" ? "2026-02" : null});
  return local;
}

export function projectionWorkload(scale:number){
 const result=projectionCatalog();
 for(const type of ["geo-grid","tou-plans","proxy-tariffs"] as const){
  const originals=structuredClone(result[type].records);
  for(let i=0;i<100*scale;i++)for(const original of originals){
   const row=structuredClone(original);row.release.objectId+=`-${i}`;row.release.releaseId+=`-${i}`;
   for(const key of ["regionObjectId","priceAreaObjectId"])if(typeof row.data[key]==="string")row.data[key]+=`-${i}`;
   result[type].records.push(row);
  }
 }
 return result;
}

// Test-only business adapter; never used for installed-package conversion.
import businessSchema from '../../../../../contracts/catalog/data-distribution/business-1/schema.json';
export function projectionBusinessCatalog():VerifiedLocalCatalog {
 const c=projectionCatalog();c.projection='business-1';
 const defs:any=businessSchema.$defs;
 for(const kind of ['geo-grid','tou-plans','proxy-tariffs'] as const){
  c[kind].contractVersion='3.0.0';c[kind].projection='business-1';
  for(const record of c[kind].records){
   record.projection='business-1';
   for(const key of Object.keys(record.release))if(!(key in defs.record.properties.release.properties))delete (record.release as any)[key];
   record.release.sourceRefs=record.release.sourceRefs.map(({sourceId,sourceTypeCode})=>({sourceId,sourceTypeCode}));
   if(kind==='proxy-tariffs'){
    const allowed={...defs.tariffCommonV2V3.properties,...defs[record.release.schemaVersion==='3.0.0'?'tariffV3':'tariffV2'].properties};
    for(const key of Object.keys(record.data))if(!(key in allowed))delete record.data[key];
   }
  }
 }
 const base=structuredClone(c['geo-grid'].records[0]!);
 const row=(objectId:string,releaseId:string,categoryCode:string,schemaVersion:string,data:any)=>({...structuredClone(base),release:{...structuredClone(base.release),objectId,releaseId,categoryCode,schemaVersion},data});
 c['geo-grid'].records.push(
  row(id('90'),id('91'),'ADMIN_REGION','2.0.0',{regionCode:'CN',displayName:'中国',level:'COUNTRY',parentRegionReleaseId:null,active:true}),
  row(id('04'),id('92'),'ADMIN_REGION','1.0.0',{regionCode:'CN_TEST',displayName:'测试省',level:'PROVINCE',parentRegionReleaseId:id('91'),active:true}),
  row(id('05'),id('93'),'PRICE_AREA','1.0.0',{priceAreaCode:'CN_TEST',displayName:'测试价区'}));
 c['geo-grid'].selectionExclusions=[];c['tou-plans'].v4Boundaries=[];
 c['retail-tou-tariffs']={contractVersion:'3.0.0',formalRevision:1,catalogType:'retail-tou-tariffs',projection:'business-1',records:[]};
 return c;
}
export function projectionBusinessWorkload(scale:number){
 const c=projectionBusinessCatalog();
 for(const kind of ['geo-grid','tou-plans','proxy-tariffs'] as const){
  const originals=structuredClone(c[kind].records);
  for(let i=0;i<100*scale;i++)for(const original of originals){
   const r=structuredClone(original);r.release.releaseId+=`-${i}`;r.release.objectId+=`-${i}`;
   for(const key of ['regionObjectId','priceAreaObjectId'])if(typeof r.data[key]==='string')r.data[key]+=`-${i}`;
   c[kind].records.push(r);
  }
 }
 return c;
}

export function hierarchyCatalog(){
 const c=projectionBusinessCatalog(); const rows=c['geo-grid'].records;
 const province=rows.find(r=>r.data.level==='PROVINCE')!;
 const child=(id:string,level:string,parent:string)=>({...structuredClone(province),release:{...province.release,objectId:id,releaseId:id+'-release'},data:{...province.data,regionCode:id,displayName:id,level,parentRegionReleaseId:parent}});
 rows.push(child('city','CITY',province.release.releaseId),child('county','COUNTY','city-release'));
 return c;
}

export function annualAreaChangeCatalog():VerifiedLocalCatalog {
 const c=hierarchyCatalog();const binding=c['geo-grid'].records.find(r=>r.release.categoryCode==='REGION_PRICE_AREA_BINDING')!;
 binding.release.businessEndMonth='2026-08';
 const next=structuredClone(binding);next.release.objectId='binding-next';next.release.releaseId='binding-next-release';next.release.businessMonth='2026-08';next.release.businessEndMonth=null;next.data.priceAreaObjectId='area-next';
 const area=structuredClone(c['geo-grid'].records.find(r=>r.release.categoryCode==='PRICE_AREA')!);area.release.objectId='area-next';area.release.releaseId='area-next-release';area.data.priceAreaCode='CN_NEXT';area.data.displayName='后续价区';c['geo-grid'].records.push(next,area);
 const tou=c['tou-plans'].records[0]!;tou.data.periods=Array.from({length:12},(_,i)=>({month:i+1,dayTypeCode:'ORDINARY',startMinute:0,endMinute:1440,tierCode:'FLAT',order:i+1}));
 const nextTou=structuredClone(tou);nextTou.release.objectId='tou-next';nextTou.release.releaseId='tou-next-release';nextTou.data.priceAreaObjectId='area-next';c['tou-plans'].records.push(nextTou);
 const tariff=c['proxy-tariffs'].records[0]!;
 c['proxy-tariffs'].records=[7,8,9].map(m=>{const r=structuredClone(tariff);r.release.objectId=`tariff-${m}`;r.release.releaseId=`tariff-${m}-release`;r.release.businessMonth=`2026-0${m}`;r.release.businessEndMonth=m===9?'2026-10':`2026-0${m+1}`;r.data.billingPeriod=r.release.businessMonth;r.data.city=null;r.data.voltageLevel='1-10(20)千伏';r.data.priceAreaObjectId=m===7?binding.data.priceAreaObjectId:'area-next';r.data.agencyPurchasePriceCnyPerKwh=`0.${m}00000`;return r;});
 return c;
}
