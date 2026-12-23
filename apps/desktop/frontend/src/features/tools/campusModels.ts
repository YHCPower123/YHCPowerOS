import {productVisual,type ProductVisual} from '../../application/productVisual';
import type {Frame} from './energyLab';
import {sample} from './industry';
import {palette} from './parkMetrics';

// Offline, immutable catalogue inputs. Geometry comes from the same factory as the selection and scene editors.
const rows=[
 {"productId":"PV-L-650","configurationVersion":"796d8ce668e542078b71a04169d49dd6","status":"PUBLISHED","ownership":"PLATFORM","draft":{"parameters":{"hubHeightM":null,"kind":"PV_MODULE","rotorDiameterM":null},"model":"PV-L-650","dimensions":{"depthMm":null,"heightMm":"30","lengthMm":"2382","text":"2382×1134×30mm","widthMm":"1134"},"category":"PV_MODULE"}},
 {"productId":"INV-C-110","configurationVersion":"4b245d50-bd2a-441f-b98a-541e6cbee12c","status":"PUBLISHED","ownership":"PLATFORM","draft":{"parameters":{"hubHeightM":null,"kind":"PV_INVERTER","rotorDiameterM":null},"model":"INV-C-110","dimensions":{"depthMm":"362.5","heightMm":"660","lengthMm":null,"text":"1051×660×362.5 mm","widthMm":"1051"},"category":"PV_INVERTER"}},
 {"productId":"ESS-C-233","configurationVersion":"b6b9e525-b08b-42c2-9766-67e1dd93584b","status":"PUBLISHED","ownership":"PLATFORM","draft":{"parameters":{"hubHeightM":null,"kind":"STORAGE","rotorDiameterM":null},"model":"ESS-C-233","dimensions":{"depthMm":null,"heightMm":"2050","lengthMm":"1020","text":"1020×1387×2050 mm","widthMm":"1387"},"category":"STORAGE"}},
 {"productId":"DC-F-H-120","configurationVersion":"961525845b3941d4831ccfe8211d5799","status":"PUBLISHED","ownership":"PLATFORM","draft":{"parameters":{"hubHeightM":null,"kind":"CHARGING","rotorDiameterM":null},"model":"DC-F-H-120","dimensions":{"depthMm":null,"heightMm":null,"lengthMm":null,"text":"700×600×1800 mm","widthMm":null},"category":"CHARGING"}},
 {"productId":"WT-M-100","configurationVersion":"03497ffb012448fab2ddf8ae64890084","status":"PUBLISHED","ownership":"PLATFORM","draft":{"parameters":{"hubHeightM":null,"kind":"WIND","rotorDiameterM":"25"},"model":"WT-M-100","dimensions":{"depthMm":null,"heightMm":null,"lengthMm":null,"text":"按受控产品档案","widthMm":null},"category":"WIND"}}
];
export const models=rows.map(productVisual).filter((m):m is ProductVisual=>!!m);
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
