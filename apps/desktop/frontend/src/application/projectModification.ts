import type {ProjectResultReference} from './projectResultHistory';
export const modificationParameters={
 'physical.PV.availableAreaM2':{model:'PV',selector:'[data-physical="availableAreaM2"]'},
 'physical.PV.tiltDeg':{model:'PV',selector:'[data-physical="tiltDeg"]'},
 'evaluation.discountRate':{model:null,selector:'[data-evaluation="discountRate"]'},
} as const;
export type ModificationParameter=keyof typeof modificationParameters;
export function modificationParameter(key:string):key is ModificationParameter{return Object.hasOwn(modificationParameters,key);}
export interface ProjectModificationLink extends ProjectResultReference{parameterKey:ModificationParameter}
export interface AreaConfirmationChange{parameterKey:'physical.PV.availableAreaM2';before:string;after:string}
