import type {ModelCode,CoupledContext} from './couplingTypes';
export type FinancialScope=ModelCode|'COMMON';
export interface WorkingCapitalParameters{cashTurnoverDays:string|null;receivableTurnoverDays:string|null;inventoryTurnoverDays:string|null;payableTurnoverDays:string|null;workingCapitalDaysPerYear:string|null}
export type StorageSettlementItems=Record<'renewableChargeCny'|'gridChargeCny'|'dischargeBenefitCny'|'fixedSettlementCny'|'ownerShareCny'|'responseCompensationCny'|'investorNetEnergyCny'|'ownerNetEnergyCny'|'ownerGridChargeCny',string|null>;
export interface FinancialYear{storageSettlement?:StorageSettlementItems;insuranceCny?:string|null;managementCny?:string|null;year:number;revenueCny:string|null;operatingCostCny:string|null;replacementCny:string|null;replacementInputVatCny:string|null;disposalCny:string|null;potentialRevenueCny:string|null;workingCapitalBases:Record<'cashCny'|'receivableCny'|'inventoryCny'|'payableCny',string|null>}
export type TaxRates=Record<'vatRatio'|'localEducationRatio'|'cityConstructionRatio'|'educationRatio'|'propertyRatio'|'landUseRatio'|'incomeTaxRatio',string|null>;
export type OperatingKind='INCOME'|'EXPENSE'|'POTENTIAL';
export interface FinancialOperatingLine{code:string;kind:OperatingKind;quantity:string|null;quantityUnit:string;amountCny:string|null;internalTransactionId:string|null}
export interface FinancialOwnerBenefit{cooperationMode:'FIXED_PRICE'|'EMC'|'SELF_INVESTMENT'|'RENEWABLE_PAIRING';settlementValue:string|null;amountCny:string|null}
export interface FinancialOperatingYear{ownerBenefit?:FinancialOwnerBenefit;year:number;avoidedCostCny:string|null;lines:FinancialOperatingLine[]}
export interface FinancialOperatingMonth{month:string;lines:FinancialOperatingLine[];ownerBenefit?:FinancialOwnerBenefit}
export interface FinancialReporting{capacityBaseUnits:string;years:FinancialOperatingYear[];firstYearMonths?:FinancialOperatingMonth[];financing?:Pick<FinancialAccount['financing'],'loanRatio'|'loanYears'|'annualInterestRate'>}
export interface FinancialOperatingAccount extends FinancialReporting{scopeCode:FinancialScope}
export interface FinancialAccount{reporting?:FinancialReporting;
 scopeCode:FinancialScope;investment:{grossCny:string|null;inputVatCny:string|null};asset:{depreciationYears:number|null;residualRatio:string|null};
 financing:{constructionMonths?:number|null;loanRatio:string|null;loanYears:number|null;annualInterestRate:string|null;repaymentMode:'EQUAL_PRINCIPAL'|'ANNUITY'|null};
 taxes:{projectTierOverride?:boolean;smallEnterprise:boolean|null;pricesTaxInclusive:boolean|null;tiers:Record<'LOW'|'MIDDLE'|'HIGH',TaxRates>};workingCapital:WorkingCapitalParameters;years:FinancialYear[];
}
export interface InternalTransaction{transactionId:string;year:number;supplier:ModelCode;consumer:ModelCode;amountCny:string}
export interface FinancialRequest{contractVersion:'1.0.0';requestId:string;context:CoupledContext;runIdentity:{runId:string;inputSha256:string};evaluation:{operatingYears:number;discountRate:string};ledger:{ledgerId:string;accounts:FinancialAccount[];internalTransactions:InternalTransaction[]}}
export type FinancialValueStatus='COMPLETE'|'MISSING'|'NOT_APPLICABLE'|'NOT_RECOVERED_WITHIN_HORIZON'|'NO_IRR'|'MULTIPLE_OR_AMBIGUOUS_IRR';
export interface FinancialCell{value:string|null;status:FinancialValueStatus}
export interface FinancialMetric extends FinancialCell{}
export interface FinancialView{taxBand?:'LOW'|'MIDDLE'|'HIGH'|null;scopeCode:FinancialScope|'COMBINED';status:'COMPLETE'|'INCOMPLETE';tables:{sectionId:string;label:string;rows:{lineId:string;label:string;unit:string;cells:FinancialCell[]}[]}[];metrics:Record<'projectIrr'|'equityIrr'|'projectPayback'|'equityPayback'|'projectNpv'|'equityNpv'|'projectDynamicPayback'|'equityDynamicPayback',FinancialMetric>}
/** Small display-only projection of already qualified independent financial results. */
export type IndependentFinancialMetrics=Partial<Record<'PV'|'WIND',Pick<FinancialView['metrics'],'projectIrr'|'equityIrr'|'projectNpv'|'projectDynamicPayback'>>>;
export type FinancialPerspective='INVESTOR'|'MARKET';
export interface FinancialResult{cashViews?:FinancialView[];operatingAccounts?:FinancialOperatingAccount[];contractVersion:'1.0.0';methodVersion:'MODEL_FINANCIAL_STATEMENTS_V1';requestId:string;context:CoupledContext;runIdentity:FinancialRequest['runIdentity'];ledgerId:string;evaluationIdentity:string;evaluation:FinancialRequest['evaluation'];views:FinancialView[];eliminations:InternalTransaction[];warnings:string[]}

