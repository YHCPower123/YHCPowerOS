import {futureScenePeriod,type ScenePeriod} from './scenePreviewWorkflow';
import {pvClassificationAxis} from './pvGenerationClassification';
import type {HourlyImport} from './couplingImports';
/** Business calendar only. Never shift hours or regenerate the historical realization. */
export function couplingPeriods(businessMonth:string){
 const simulation=futureScenePeriod(businessMonth);
 const history={start:String(Number(businessMonth.slice(0,4))-1).padStart(4,'0')+businessMonth.slice(4)+'-01',endExclusive:businessMonth+'-01'};
 pvClassificationAxis(history);
 return {history,simulation};
}
export function mapCouplingHours<T>(timestamps:readonly string[],values:readonly T[],target:ScenePeriod):T[]{
 if(timestamps.length!==8760||values.length!==8760||new Set(timestamps).size!==8760)throw Error('COUPLING_HISTORY_PERIOD_INVALID');
 const sourcePeriod={start:timestamps[0]!.slice(0,7)+'-01',endExclusive:String(Number(timestamps[0]!.slice(0,4))+1)+timestamps[0]!.slice(4,7)+'-01'};
 const expected=pvClassificationAxis(sourcePeriod);
 if(expected.some((t,i)=>t!==timestamps[i]))throw Error('COUPLING_HISTORY_PERIOD_INVALID');
 const indexes=new Map(timestamps.map((t,i)=>[t.slice(5),i]));
 return pvClassificationAxis(target).map(t=>{const i=indexes.get(t.slice(5));if(i===undefined)throw Error('COUPLING_HISTORY_PERIOD_INVALID');return values[i]!;});
}
export function couplingLoadForSimulation(load:HourlyImport|null,businessMonth:string):HourlyImport|null{
 if(!load)return null;
 const {history,simulation}=couplingPeriods(businessMonth),source=pvClassificationAxis(history);
 if(source.some((t,i)=>load.timestamps[i]!==t))throw Error('COUPLING_HISTORY_PERIOD_INVALID');
 const series=Object.fromEntries(Object.entries(load.series).map(([key,values])=>[key,mapCouplingHours(load.timestamps,values,simulation)]));
 return {...load,timestamps:pvClassificationAxis(simulation),series,missingIndexes:Object.fromEntries(Object.entries(series).map(([key,values])=>[key,values.flatMap((v,i)=>v===null?[i]:[])]))};
}

/** Presentation only: retain full keys and row objects for editing and persistence. */
export function calendarMonths<T extends {month:string}>(rows:readonly T[]):T[]{
 return [...rows].sort((a,b)=>a.month.slice(5,7).localeCompare(b.month.slice(5,7)));
}
export function calendarMonthLabel(month:string):string{return Number(month.slice(5,7))+'月';}
/** Explicit reference window, distinct from the project's immutable load/calendar axis.
 * A missing latest publication uses the latest available preceding twelve months.
 * Never consume a publication newer than the project's reference cutoff. */
export function couplingPriceReference(businessMonth:string,latestMonth:string|null){
 const target=couplingPeriods(businessMonth).history;
 if(latestMonth!==null&&!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(latestMonth))throw Error('COUPLING_PRICE_SOURCE_REQUIRED');
 const next=(month:string)=>{const n=Number(month.slice(0,4))*12+Number(month.slice(5));return String(Math.floor(n/12)).padStart(4,'0')+'-'+String(n%12+1).padStart(2,'0');};
 const asOfBusinessMonth=latestMonth&&next(latestMonth)<businessMonth?next(latestMonth):businessMonth;
 const sourcePeriod=couplingPeriods(asOfBusinessMonth).history;
 const sourceMonths=[...new Set(pvClassificationAxis(sourcePeriod).map(t=>t.slice(0,7)))],targets=[...new Set(pvClassificationAxis(target).map(t=>t.slice(0,7)))];
 const monthMapping=Object.fromEntries(targets.map(month=>[month,sourceMonths.find(m=>m.slice(5)===month.slice(5))!]));
 return {asOfBusinessMonth,sourcePeriod,monthMapping};
}
