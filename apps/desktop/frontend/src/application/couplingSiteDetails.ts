import type {ProjectType} from './simulationPresets';
export type SiteType='CEMENT_FLAT_ROOF'|'STEEL_SLOPED_ROOF'|'MIXED_ROOFS'|'MOUNTAIN'|'HILLSIDE'|'WATER_TIDAL'|'CUSTOM';
export interface RenewableSite {type?:SiteType|null;customText?:string}
export interface WindSite extends RenewableSite {availableAreaM2?:string|null}
/** Project description only. PV area remains in its existing physical input. */
export interface RenewableSiteDetails {PV?:RenewableSite;WIND?:WindSite}
export function defaultSiteType(type:ProjectType):SiteType|null{return type==='UTILITY_SCALE'?null:'CEMENT_FLAT_ROOF';}
export function siteChoices(type:ProjectType):{value:SiteType;label:string}[]{return type==='UTILITY_SCALE'?[{value:'MOUNTAIN',label:'山地'},{value:'HILLSIDE',label:'缓坡草地'},{value:'WATER_TIDAL',label:'水面滩涂'},{value:'CUSTOM',label:'自定义'}]:[{value:'CEMENT_FLAT_ROOF',label:'水泥平屋顶'},{value:'STEEL_SLOPED_ROOF',label:'彩钢瓦斜屋顶'},{value:'MIXED_ROOFS',label:'多种混合屋顶'},{value:'CUSTOM',label:'自定义'}];}
