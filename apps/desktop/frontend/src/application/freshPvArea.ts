import {pvAreaSizing,pvRequiredArea,type PvFacts} from '../../../../../packages/domain/src/sceneSizing';
import {Exact} from './economicDecimal';
import type {ScenePvTier} from '../infrastructure/scenePreviewBridge';

// Only for newly computed, out-of-area suggestions. Preserve stored tiers and all explicit areas.
export function freshPvArea(row:ScenePvTier,facts:PvFacts):ScenePvTier {
 if(row.status!=='SUCCESS'||row.fitsAvailableArea!==false||row.requiredAreaM2==null||!row.moduleCount)return row;
 const desired=pvRequiredArea({...facts,count:row.moduleCount});
 const exact=Exact.of(desired.requiredAreaM2);
 if(exact.compare(row.requiredAreaM2)<=0)return row;
 return {...row,requiredAreaM2:roundedArea(facts,row.moduleCount,desired.requiredAreaM2)};
}

// Keep the two-decimal suggestion if representable. Verify the panel count in the existing sizing domain.
function roundedArea(facts:PvFacts,count:number,requiredAreaM2:string):string{
 const exact=Exact.of(requiredAreaM2);
 for(const precision of [100n,10000n]){
  const area=new Exact((exact.n*precision+exact.d-1n)/exact.d,precision).text();
  if(pvAreaSizing({...facts,areaM2:area}).count===count)return area;
 }
 throw Error('SCENE_SIZING_AREA_PRECISION_UNREPRESENTABLE');
}

// Two decimals where they keep the module count, otherwise four.
export function pvAreaForCapacity(facts:PvFacts,capacityKw:unknown):string|null{
 try{
  const modules=Exact.of(capacityKw as string).mul('1000').div(facts.ratedPowerWp!);
  const count=Number((modules.n+modules.d-1n)/modules.d);
  if(!Number.isSafeInteger(count)||count<1)return null;
  return roundedArea(facts,count,pvRequiredArea({...facts,count}).requiredAreaM2);
 }catch{return null;}
}
export function pvAreaShortfall(facts:PvFacts,areaM2:unknown,capacityKw:unknown):{requiredAreaM2:string;shortfallM2:string}|null{
 if(typeof areaM2!=='string'||areaM2==='')return null;
 const requiredAreaM2=pvAreaForCapacity(facts,capacityKw);
 try{
  if(requiredAreaM2===null||Exact.of(areaM2).compare(requiredAreaM2)>=0)return null;
  // A saved area can carry a rounding that still holds every module.
  if(Exact.of(capacityKw as string).compare(pvAreaSizing({...facts,areaM2}).capacityKw)<=0)return null;
  return {requiredAreaM2,shortfallM2:Exact.of(requiredAreaM2).sub(areaM2).text()};
 }catch{return null;}
}
/** Only the area choice and the fit flags depend on area. The professional
 * consumption and transformer rows are kept exactly as calculated. */
export function pvTiersForArea(rows:readonly ScenePvTier[],facts:PvFacts,areaM2:string|null):ScenePvTier[]{
 let limit:ReturnType<typeof pvAreaSizing>|null=null;
 try{if(areaM2!==null)limit=pvAreaSizing({...facts,areaM2});}catch{limit=null;}
 return rows.map(row=>{
  if(row.kind!=='AREA')return row.moduleCount==null?row:freshPvArea({...row,fitsAvailableArea:limit===null?null:row.moduleCount<=limit.count},facts);
  if(limit!==null&&row.moduleCount===limit.count)return row;
  const fits=limit!==null&&limit.count>0;
  return {...row,status:fits?'SUCCESS':'NO_MODULE_FITS',moduleCount:limit?.count??null,capacityKw:limit?.capacityKw??null,
   installedCapacityKw:limit?.capacityKw??null,requiredAreaM2:limit===null?null:Exact.of(limit.requiredAreaM2).text(2),
   fitsAvailableArea:limit===null?null:true,actualConsumptionRatio:null};
 });
}

// The area option must be a successful expert result. Do not infer feasibility
// from the rounded area text, or replace an absent or explicit selection.
export function fitImplicitPvTier<T extends {fitsAvailableArea?:boolean|null}>(target:T|null,area:T|null):T|null{
 if(target?.fitsAvailableArea!==false)return target;
 return area?.fitsAvailableArea===true?area:null;
}
