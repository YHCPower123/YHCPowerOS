export interface WeatherResourceReference {countryCode:string;regionObjectId:string;sourceYear:number;resourceVersion:string;artifactSha256:string}
export interface WeatherRegion {regionObjectId:string;displayName:string;level:'PROVINCE'|'CITY'|'COUNTY';parentRegionObjectId:string|null}
export interface WeatherDescriptor {regionObjectId:string;year:number;level:string;resourceVersion:string;displayName:string}
export interface WeatherDistribution {countryCode:string;sourceYear:number;regions:WeatherRegion[];resources:WeatherDescriptor[];relationBusinessMonth?:string;navigationProjectionStatus?:string}
export interface WeatherMonth {year:number;month:number;field:string;unit:string;values:(number|null)[];coverage:[number,number,number,number][];resource:{displayName:string;level:string;coordinates?:readonly [number,number];pvReferenceTilt?:unknown;pvIrradianceCorrection?:unknown};reference:WeatherResourceReference;governmentSeat?:Record<string,unknown>;coordinateReference?:import('./weatherCoordinates').WeatherCoordinateReference;coordinateIssue?:string;annualSummary:{quality:string};summary:{validHours:number;expectedHours:number;min:number|null;max:number|null};cached:boolean}
export interface WeatherResourcePort {distribution(country:string,relationMonth:string,refresh:boolean):Promise<WeatherDistribution>;month(country:string,region:string,year:number,version:string,month:number,field:string):Promise<WeatherMonth>;
 /** Province or city to the county where its government sits, as published by the platform. */
 seats?(country:string):Promise<Readonly<Record<string,string>>>}
/** Whose climate stands for a selection: the county itself, otherwise the county where the government
 * of its city, then of its province, sits. Only a source without any seat list uses the area's own row. */
export function climateSource(index:WeatherDistribution,selected:readonly (string|null|undefined)[],seats:Readonly<Record<string,string>>|null):string|null{
 const available=(id:string|null|undefined):id is string=>!!id&&index.resources.some(row=>row.regionObjectId===id&&row.year===index.sourceYear);
 const [county,...areas]=selected;
 if(available(county))return county;
 return seats?areas.map(id=>id?seats[id]:null).find(available)??null:areas.find(available)??null;
}
/** County, city and province of a region in this index. */
export function climatePath(index:WeatherDistribution,regionObjectId:string):[string|null,string|null,string|null]{
 const path:[string|null,string|null,string|null]=[null,null,null];
 for(let id:string|null=regionObjectId,n=0;id&&n<4;n++){
  const row=index.regions.find(region=>region.regionObjectId===id);if(!row)break;
  path[row.level==='COUNTY'?0:row.level==='CITY'?1:2]=row.regionObjectId;id=row.parentRegionObjectId;
 }
 return path;
}
export function sameWeatherReference(left:WeatherResourceReference|null,right:WeatherResourceReference|null):boolean {
 return !!left&&!!right&&(['countryCode','regionObjectId','sourceYear','resourceVersion','artifactSha256'] as const).every(key=>left[key]===right[key]);
}
export const WEATHER_FIELDS=[{code:'ghi_w_m2',label:'水平面总辐射'},{code:'dhi_w_m2',label:'水平面散射辐射'},{code:'dni_w_m2',label:'法向直接辐射'},{code:'temp_c',label:'温度'},{code:'wind_10m_m_s',label:'10米风速'},{code:'rh_pct',label:'相对湿度'},{code:'pressure_kpa',label:'气压'}] as const;
export function weatherMessage(error:unknown):string{const text=String(error);if(text.includes('AUTHORIZATION_EXPIRED'))return '登录已过期，请重新登录。';if(text.includes('AUTHORIZATION')||text.includes('CREDENTIAL_REQUIRED')||text.includes('STALE_OPERATION'))return '请先登录，再查看气候资料。';if(text.includes('HTTP_401')||text.includes('HTTP_403'))return '当前账号不能查看这项资料。';if(text.includes('HTTP_404'))return '该地区暂无气候资料。';if(text.includes('HTTP_409'))return '气候资料有更新，请更新数据后重新选择。';if(text.includes('NETWORK'))return '网络暂时不可用，已下载的资料仍可查看。';return '气候资源读取失败，请重试或重新选择地区。';}
export class WeatherResourceWorkflow {
 manifest:WeatherDistribution|null=null;series:WeatherMonth|null=null;country='CN';region='';month=1;field='ghi_w_m2';busy=false;message='';navigationNotice='';private key=0;
 private seats:Readonly<Record<string,string>>|null=null;
 constructor(private port:WeatherResourcePort,private pinned:WeatherResourceReference|null=null) {if(pinned){this.pinned={...pinned};this.country=pinned.countryCode;}}
 async syncPinned(reference:WeatherResourceReference|null){
  const previous=this.pinned;this.pinned=reference?{...reference}:null;
  if(sameWeatherReference(previous,this.pinned))return;
  const loadingDirectory=this.busy&&!this.manifest;
  this.key++;this.busy=false;
  if(this.series&&reference&&sameWeatherReference(this.series.reference,reference))return;
  this.series=null;
  if(loadingDirectory){await this.load();return;}
  if(!reference||reference.countryCode!==this.country||reference.regionObjectId!==this.region)return;
  // A saved selection is authoritative for subsequent reads in this same page.
  // During initial directory loading, load() will pick up the new pin itself.
  if(this.manifest)await this.read();
 }
 invalidate(){this.key++;this.series=null;this.manifest=null;this.busy=false;this.message='请重新登录后再试。';}
 async load(refresh=false,preserveRegion=false){
  const selected=this.region,country=this.country,previous=this.series,key=++this.key;
  this.busy=true;this.message='';this.series=null;this.manifest=null;this.region='';this.navigationNotice='';
  try{
   const now=new Date(),[result,seats]=await Promise.all([this.port.distribution(country,`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`,refresh),
    this.port.seats?this.port.seats(country).catch(()=>({})):null]);
   if(key!==this.key||country!==this.country)return;
   if(result.countryCode!==country)throw Error('WEATHER_RESPONSE_INVALID');
   this.manifest=result;this.seats=seats;
   this.navigationNotice=result.navigationProjectionStatus==='LAST_SYNCED_MONTH'?'当前离线，显示的是上次更新的资料。':'';
   this.region=this.pinned?.countryCode===country?this.pinned.regionObjectId:preserveRegion
    ?(result.regions.some(r=>r.regionObjectId===selected)?selected:'')
    :result.regions.find(r=>r.level==='PROVINCE'&&this.source(r.regionObjectId))?.regionObjectId??'';
   if(!this.region){this.message='该国家暂无气候资料。';return;}
   if(preserveRegion){
    // Apply only re-reads the local directory. New annual bodies remain user-requested.
    const descriptor=result.resources.find(row=>row.regionObjectId===this.source(this.region));
    const pinned=this.pinned?.countryCode===country&&this.pinned.regionObjectId===this.region?this.pinned:null;
    if(previous&&previous.reference.countryCode===country&&previous.reference.regionObjectId===(pinned?this.region:this.source(this.region))
      &&previous.reference.sourceYear===(pinned?.sourceYear??descriptor?.year)
      &&previous.reference.resourceVersion===(pinned?.resourceVersion??descriptor?.resourceVersion)
      &&(!pinned||previous.reference.artifactSha256===pinned.artifactSha256)
      &&previous.month===this.month&&previous.field===this.field)this.series=previous;
   }else await this.read();
  }catch(e){if(key===this.key)this.message=weatherMessage(e);}
  finally{if(key===this.key)this.busy=false;}
 }
 /** The region whose data is shown for a selected region. */
 private source(region:string){return this.manifest?climateSource(this.manifest,climatePath(this.manifest,region),this.seats):null;}
 async read(){
  if(this.busy&&!this.manifest)return;
  const key=++this.key,country=this.country,region=this.region,month=this.month,field=this.field;
  this.busy=true;this.message='';this.series=null;
  const pinned=this.pinned?.countryCode===country&&this.pinned.regionObjectId===region?{...this.pinned}:null;
  const source=pinned?region:this.source(region),descriptor=this.manifest?.resources.find(x=>x.regionObjectId===source);
  if(!descriptor&&!pinned){this.message='该地区暂无气候资料，请改选其他地区。';this.busy=false;return;}
  const year=pinned?.sourceYear??descriptor!.year,version=pinned?.resourceVersion??descriptor!.resourceVersion;
  try{
   const result=await this.port.month(country,source!,year,version,month,field);
   if(key!==this.key)return;
   const actual=result.reference;
   if(result.year!==year||result.month!==month||result.field!==field||actual?.countryCode!==country||actual.regionObjectId!==source||actual.sourceYear!==year||
     actual.resourceVersion!==version||!/^[a-f0-9]{64}$/.test(actual.artifactSha256)||pinned&&!sameWeatherReference(actual,pinned))throw Error('WEATHER_RESPONSE_SCOPE_INVALID');
   this.series=result;
  }catch(e){if(key===this.key){const code=String(e);this.message=code.includes('WEATHER_RESPONSE_SCOPE_INVALID')?'读取到的资料与所选月份不一致，请重新读取。':
   pinned&&/HTTP_40[49]|RESOURCE_NOT_CACHED|HASH_MISMATCH/.test(code)?'项目原来采用的气候资料暂时打不开，请检查网络后重试，或重新选择。':weatherMessage(e);}}
  finally{if(key===this.key)this.busy=false;}
 }
 async select(region:string){this.region=region;this.pinned=null;await this.read();}
}
export const WEATHER_EXPORT_FIELDS=[
 ['ghi_w_m2','总辐射','W/m²','ghi_w_m2'],['dhi_w_m2','散射辐射','W/m²','dhi_w_m2'],
 ['wind_speed_m_s','风速','m/s','wind_10m_m_s'],['temperature_c','温度','℃','temp_c'],['rh_pct','湿度','%','rh_pct'],
] as const;
