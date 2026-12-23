import type {TaxRates} from './financialTypes';
import {Exact} from './economicDecimal';
export const taxBands=[['LOW','低档','≤100万元'],['MIDDLE','中档','＞100且＜300万元'],['HIGH','高档','≥300万元']] as const;
export const taxRateLabels:[keyof TaxRates,string][]=[['vatRatio','增值税'],['localEducationRatio','地方教育'],['cityConstructionRatio','城建'],['educationRatio','教育'],['propertyRatio','房产'],['landUseRatio','土地使用'],['incomeTaxRatio','所得税']];
export function taxRateTooltip(rates:Partial<TaxRates>|undefined){return taxRateLabels.map(([key,label])=>`${label} ${rates?.[key]==null?'未填写':Exact.of(rates[key]!).mul('100').text()+'%'}`).join('；');}
