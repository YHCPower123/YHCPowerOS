import type {ModelCode} from './couplingTypes';
export type ParameterGroup='SCENE'|'OPERATION'|'FINANCE'|'REFERENCE'|'COMMON';
export const parameterTabs=[['SCENE','项目场景参数（主要参数）'],['OPERATION','运行/运维参数'],['FINANCE','财务/贷款参数'],['REFERENCE','机制电价与财务参数'],['COMMON','公共费用参数']] as const;
const main:Record<ModelCode,readonly string[]>={
 PV:['sceneId','moduleId','inverterId','capacityTier','capacityKw','availableAreaM2','inverterQuantity','tiltDeg','baselineEfficiencyRatio'],
 WIND:['sceneId','productId','hubHeightM','capacityKw','capacityTier','regionalCoefficient','generationUtilizationRatio'],
 STORAGE:['chargingStrategy','sceneId','productId','capacityKwh','capacityTier','minimumSpreadCnyPerKwh'],
 CHARGING:['sceneId','kind','productId','ratedPowerKw','powerSide','count','dailySessions','dailySessionsPerPile','energyPerSessionKwh','strategy'],
 DIESEL:['sceneId','productId','count','ratedPowerKw','strategy','criticalLoadRatio','peakShavingLimitKw','noOutage','outageRanges']
};
export const mainParameterKeys=(model:ModelCode)=>main[model];
/** Presentation metadata only. Values, defaults and model behavior remain owned by their original modules. */
export function parameterGroup(model:ModelCode,source:'physical'|'economic'|'reference',key:string):ParameterGroup{
 if(source==='reference')return 'REFERENCE';
 if(source==='physical')return main[model].includes(key)||model==='PV'&&key==='areaUtilizationRatio'||key.startsWith('weekday')||key.startsWith('weekend')||['presetId','householdVoltageV','powerBasis','powerSide'].includes(key)?'SCENE':'OPERATION';
 if(key.startsWith('carbon.'))return 'REFERENCE';
 if(key.startsWith('financing.')||key.startsWith('taxParameters.')||/^expense\.(investmentMode|constructionCnyPerUnit|engineeringCnyPerUnit|designCnyPerUnit|serviceCnyPerUnit|residualRatio)$/.test(key))return 'FINANCE';
 return 'OPERATION';
}

export const mainEconomicKeys=['expense.engineeringCnyPerUnit','expense.designCnyPerUnit','expense.serviceCnyPerUnit','income.settlementMode','income.fixedPriceCnyPerKwh','income.emcOwnerRatio','financing.loanRatio','financing.annualInterestRate','financing.loanYears'] as const;
