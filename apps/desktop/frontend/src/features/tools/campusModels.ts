import type {Frame} from './energyLab';
import {sample} from './industry';
import {palette} from './parkMetrics';

/** The devices on the map, all from the 3D model library. */
export const devices={panel:'PV-L-650',inverter:'INV-C-110',battery:'ESS-C-233',charger:'DC-F-H-120',turbine:'WT-M-100',transformer:'YD-MAIN-TRANSFORMER',switchgear:'MAT-OTHER-0028'} as const;
export type DeviceKind=keyof typeof devices;
export const colors=[...palette,'#ffbb62','#60d8cd','#ff96b8'];
export const labels=['配电房','车间电表','光伏','储能','充电桩','风电','水表','冷量表','热量表','天然气','压缩空气','蒸汽'];
export const units=['kW','kW','kW','kW','kW','kW','m³/h','kW冷','kW热','Nm³/h','Nm³/min','kg/h'];
export function readings(f?:Frame){
 return [...Array.from({length:9},(_,i)=>f?.v[i*2]??null),sample(f,'gas'),f?.metering?f.metering.rates[6]!/60:sample(f,'air'),sample(f,'steam')];
}
// +1 toward bus, -1 toward consumer, zero means no animation.
export function flowDirection(i:number,n:number|null,live:boolean){
 if(!live||n==null||!Number.isFinite(n)||n===0)return 0;
 return i===3?Math.sign(n):[0,2,5].includes(i)?1:-1;
}
