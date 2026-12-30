import {seen,type Region} from '../../../../../../packages/ui-components/src/map/regions'
import type {Point} from '../../../../../../packages/ui-components/src/map/coordinates'
import {sampleKeys,type Campus,type Enterprise} from './campusDirectory'
/** Where a project or park is: the six-digit code of its province, city or county, and its spot (WGS 84) once somebody set it. */
export type Place={code:string;at?:Point}
export const isPlace=(p:Place|undefined)=>p===undefined||!!p&&/^\d{6}$/.test(p.code)&&(p.at===undefined||Array.isArray(p.at)&&p.at.length===2&&p.at.every(Number.isFinite)&&Math.abs(p.at[0]!)<=180&&Math.abs(p.at[1]!)<=85)
// The examples are invented; these towns only spread them over the map. In the order of sampleKeys.
const towns=['440600','440600','440600','440600','440100','330200','320500','370200','440300','320100','430100','510100','330100','440100']
/** What the map knows about a place. `exact` is false when only the town is known. */
export type Spot={code:string;at:Point;exact:boolean}
/** Needs the list of regions (loadRegions). A project without a place of its own is where its park is. */
export function spotFor(org:Enterprise,park?:Campus):Spot|null{
 const i=sampleKeys.indexOf(org.source)
 if(org.sample&&i>=0){const town=seen(towns[i]);return town?.center?{code:town.code,at:[town.center[0]+(i%3-1)*.16,town.center[1]+(i%2)*.13],exact:true}:null}
 const place=org.place??park?.place,region:Region|undefined=seen(place?.code)
 return place&&region?.center?{code:region.code,at:place.at??region.center,exact:!!place.at}:null
}
