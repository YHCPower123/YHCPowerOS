import {pvClassificationAxis,type PvHistoricalSpotClassification} from './pvGenerationClassification';
import type {SpotSummary} from './spotPriceLibrary';
import type {SpotBillMatrix} from './couplingBillDetails';
import {isUuid} from './simulationPresets';
export type ProjectPriceUnit='CNY_PER_KWH'|'CNY_PER_MWH';
export interface ProjectSpotPrices{
 schemaVersion:1;source:'USER';id:string;countryCode:string;fileName:string;sourceSha256:string;inputUnit:ProjectPriceUnit;
 policyVersion:'SPOT_BANDING_V1';rounding:'HALF_UP_6';period:{start:string;endExclusive:string};timestamps:string[];
 prices:(string|null)[];bands:(number|null)[];monthly:SpotSummary[];sourceRows:number;droppedLeapRows:number;
}
export type ProjectSpotPreview={sourceSha256:string;policyVersion:'SPOT_BANDING_V1';rounding:'HALF_UP_6';period:ProjectSpotPrices['period'];inputUnit:ProjectPriceUnit;sourceRows:number;droppedLeapRows:number;monthly:SpotSummary[];hourly:{timestamp:string;priceCnyPerKwh:string|null;band:number|null;durationMinutes:number}[]};
export type ProjectSpotImportPort=(file:File,unit:ProjectPriceUnit,period:ProjectSpotPrices['period'],countryCode:string)=>Promise<ProjectSpotPrices>;
const fail=():never=>{throw Error('PROJECT_SPOT_INVALID');};
const money=(v:unknown)=>v===null||typeof v==='string'&&/^-?\d{1,30}(?:\.\d{1,6})?$/.test(v)&&Number.isFinite(Number(v));
export function parseProjectSpotPrices(value:unknown):ProjectSpotPrices{
 if(!value||typeof value!=='object'||Array.isArray(value))return fail();const p=value as ProjectSpotPrices;
 if(p.schemaVersion!==1||p.source!=='USER'||!isUuid(p.id)||! /^[A-Z]{2}$/.test(p.countryCode)||typeof p.fileName!=='string'||!p.fileName||p.fileName.length>512||! /^[a-f0-9]{64}$/.test(p.sourceSha256)||!['CNY_PER_KWH','CNY_PER_MWH'].includes(p.inputUnit)||p.policyVersion!=='SPOT_BANDING_V1'||p.rounding!=='HALF_UP_6')return fail();
 if(!p.period||!/^\d{4}-\d{2}-01$/.test(p.period.start)||!/^\d{4}-\d{2}-01$/.test(p.period.endExclusive)||Number(p.period.endExclusive.slice(0,4))!==Number(p.period.start.slice(0,4))+1||p.period.start.slice(4)!==p.period.endExclusive.slice(4))return fail();
 const expected=pvClassificationAxis(p.period);
 if(!Array.isArray(p.timestamps)||p.timestamps.length!==8760||expected.length!==8760||p.timestamps.some((t,i)=>t!==expected[i])||!Array.isArray(p.prices)||p.prices.length!==8760||!Array.isArray(p.bands)||p.bands.length!==8760)return fail();
 for(let i=0;i<8760;i++)if(!money(p.prices[i])||(p.prices[i]===null?p.bands[i]!==null:!Number.isInteger(p.bands[i])||p.bands[i]!<1||p.bands[i]!>5))return fail();
 if(!Number.isSafeInteger(p.sourceRows)||p.sourceRows<1||p.sourceRows>8760||!Number.isSafeInteger(p.droppedLeapRows)||p.droppedLeapRows<0||p.droppedLeapRows>24||!Array.isArray(p.monthly)||p.monthly.length!==12)return fail();
 const months=[...new Set(expected.map(t=>t.slice(0,7)))];
 for(const [i,m]of p.monthly.entries())if(m.yearMonth!==months[i]||!Number.isInteger(m.sourceHourCount)||m.sourceHourCount<0||!Number.isInteger(m.missingHourCount)||m.missingHourCount<0||!money(m.minimumPriceCnyPerKwh)||!money(m.maximumPriceCnyPerKwh)||!Array.isArray(m.bands)||m.bands.length!==5||m.bands.some((b,j)=>b.band!==j+1||!Number.isInteger(b.sourceHourCount)||b.sourceHourCount<0||b.durationMinutes!==b.sourceHourCount*60||!money(b.averagePriceCnyPerKwh)))return fail();
 return JSON.parse(JSON.stringify(p));
}
/** Same calendar reference mapping used by existing model projections. No ranking. */
export function projectSpotSeries(p:ProjectSpotPrices,timestamps:readonly string[]){
 const byHour=new Map(p.timestamps.map((t,i)=>[t.slice(5),i]));
 const indexes=timestamps.map(t=>byHour.get(t.slice(5)));
 return {prices:indexes.map(i=>i===undefined?null:p.prices[i]??null),minuteCounts:indexes.map(i=>{const n=i===undefined?null:p.bands[i],counts=[0,0,0,0,0];if(n!=null&&p.prices[i!]!==null)counts[5-n]=60;return counts;})};
}
export function projectSpotHistory(p:ProjectSpotPrices,timestamps:readonly string[],regionObjectId:string):PvHistoricalSpotClassification{
 const months=[...new Set(p.timestamps.map(t=>t.slice(0,7)))];
 return {mode:'SPOT',countryCode:p.countryCode,nodeId:p.id,regionObjectId,sourceStartMonth:months[0]!,sourceEndMonth:months.at(-1)!,mappingRule:'REFERENCE_MONTH_DAY_HOUR_DROP_FEB29_V1',sourceMonths:months.map(sourceMonth=>({sourceMonth,releaseId:null})),sourceInput:{countryCode:p.countryCode,sourceKind:'PROJECT_USER_SPOT',importId:p.id,sourceSha256:p.sourceSha256},minuteCounts:projectSpotSeries(p,timestamps).minuteCounts};
}
export function projectSpotBillMatrix(p:ProjectSpotPrices,months:readonly string[]):SpotBillMatrix{
 return {nodeId:p.id,months:months.map(month=>{const row=p.monthly.find(m=>m.yearMonth.slice(5)===month.slice(5));return {month,releaseId:null,prices:[5,4,3,2,1].map(band=>row?.bands.find(b=>b.band===band)?.averagePriceCnyPerKwh??null)};})};
}
