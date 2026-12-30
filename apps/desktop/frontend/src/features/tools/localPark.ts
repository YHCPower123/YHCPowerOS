import {saved} from './campusDirectory'
import type {EnergyLab} from './energyLab'
/** A computer from before projects existed shows its one configured park, until it has a project. */
export const isLocalPark=(lab:Pick<EnergyLab,'latest'|'active'|'routed'>|undefined)=>!!lab&&!saved.value.companies.some(c=>!c.hidden)&&!!(lab.latest.value||lab.active.value||lab.routed.value)
