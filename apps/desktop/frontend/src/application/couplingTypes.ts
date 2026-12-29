import type {ProjectType,PresetRelease,CoupledParameters} from './simulationPresets';
import type {assembleFormalPvRequest} from './formalPvWorkflow';
import type {WindFormalRequest} from './formalWindWorkflow';
import type {StorageFormalRequest} from './formalStorageWorkflow';
import type {ChargingFormalRequest} from './formalChargingWorkflow';
import type {DieselFormalRequest} from './formalDieselWorkflow';
import type {CurrentLoadPolicy} from './loadPolicy';
export type ModelCode='WIND'|'PV'|'DIESEL'|'STORAGE'|'CHARGING';
export type WorkspacePage='BASICS'|'ASSUMPTIONS'|'ANALYSIS'|'FINANCE'|'OPTIMIZATION'|'PROPOSAL';
export type WorkspaceView='CONTRIBUTION'|'BASELINE';
export interface BusinessLocation{provinceObjectId:string|null;cityObjectId:string|null;countyObjectId:string|null}
export interface ProjectMeteringPoint { name: string; number: string }
export interface CouplingCommon extends BusinessLocation{
 projectName:string;countryCode:string;projectType:ProjectType;businessMonth:string;
 meteringPoint?:ProjectMeteringPoint|null;
 energyInputMode:'ANNUAL_ENERGY'|'MONTHLY_ENERGY';monthlyReferenceEnergyKwh?:string|null;annualEnergyKwh:string|null;monthlyEnergyKwh:(string|null)[];
 transformerCapacityKva:string|null;gridImportLimitKw:string|null;gridExportLimitKw:string|null;chargingIncludedInBaseLoad:boolean;
 capacityRule?:import('./gridCapacity').ProjectCapacityRule;
 transformerSafetyRatio?:string;basicChargeMethod?:'CAPACITY'|'DEMAND';contractDemandKw?:string|null;
}
export type CouplingOperatingSettings=Pick<CouplingCommon,'gridImportLimitKw'|'gridExportLimitKw'|'chargingIncludedInBaseLoad'>;
export interface CoupledContext{scope:'TOOL';countryCode:string;projectType:ProjectType;sessionId:string}
export interface EvaluationParameters{operatingYears:number|null;discountRate:string|null}
export interface CommonFinancialInput{enabled:boolean;values:Record<string,unknown>}
export type BillValueOrigin='SIMULATED'|'PLATFORM'|'USER'|'MEASURED';
export interface EnergyBillInput{
 projectSpot?:import('./projectSpotPrices').ProjectSpotPrices;
 agencyConversion?:import('./billAgencyConversion').AgencyPriceBasis;
 userEnergyEntered?:true;
 tariffScope:{voltageLevel:string;userCategory:string;userType:string;billingMode:string;taxIncluded:string};
 months:{month:string;reportedTotalKwh?:string|null;agencyDerived?:true;includedFundCnyPerKwh?:string|null;agencyPurchasePriceCnyPerKwh?:string|null;billing?:{basicChargeMethod?:'CAPACITY'|'DEMAND';maximumDemandKw?:string|null};totalKwh:string|null;bandKwh:(string|null)[];bandPrices:(string|null)[];origins?:{agencyPurchasePrice?:BillValueOrigin|null;totalKwh:BillValueOrigin|null;bandKwh:(BillValueOrigin|null)[];bandPrices:(BillValueOrigin|null)[]}}[];
 loadPolicy:CurrentLoadPolicy|null;spotNodeId:string|null;touPlan?:import('./couplingBillPeriods').ProjectBillTou;
 manualScope?:boolean;manualPolicy?:boolean;manualNode?:boolean;
}
export interface CouplingParameterField{
 key:string;label:string;unit:string;kind:'amount'|'signed'|'ratio'|'integer'|'enum'|'bool'|'text';
 options?:{value:string;label:string}[];min?:string;max?:string;description?:string;
}
export interface CouplingModelPresentation{modelCode:ModelCode;timestamps:string[];originalLoad:(string|null)[];output:(string|null)[];remainingLoad:(string|null)[]}
export interface Rational{numerator:string;denominator:string}
export interface ModelInputMap{PV:Awaited<ReturnType<typeof assembleFormalPvRequest>>;WIND:WindFormalRequest;STORAGE:StorageFormalRequest;CHARGING:ChargingFormalRequest;DIESEL:DieselFormalRequest}
export type CoupledModelInput={[K in ModelCode]:{modelCode:K;input:ModelInputMap[K]}&(K extends 'WIND'|'PV'?{consumptionMode:'ONSITE'|'FULL_EXPORT'|'ONSITE_CURTAIL'}:{})}[ModelCode];
export interface CoupledNumericPolicy{policy:'COUPLED_RESIDENT_FINITE_SPIKE_V4';guardPlaces:12;implementationVersion:'V10_SELECTED_20261025'}
export interface CoupledRequest{
 contractVersion:'1.0.0'|'1.1.0'|'1.2.0'|'1.3.0'|'1.4.0'|'1.5.0';numericPolicy?:CoupledNumericPolicy;requestId:string;context:CoupledContext;profile:PresetRelease;
 overrides:Partial<Pick<CoupledParameters,'operatingYears'|'discountRate'|'sourceAllocation'>>;location:BusinessLocation;
 period:{start:string;endExclusive:string};timestamps:string[];baseLoadKwh:(string|null)[];gridImportLimitKw:string;monthlyGridImportLimitKw?:Record<string,string>;gridExportLimitKw:string;
 chargingIncludedInBaseLoad:boolean;valuation:{sourceIdentity:string;priceCnyPerKwh:(string|Rational|null)[];renewableStoragePricesCnyPerKwh?:Partial<Record<'PV'|'WIND',string>>}|null;models:CoupledModelInput[];
 statisticalBasis?:{billingClassification?:import('./pvGenerationClassification').PvBandClassification|null;storageFirstReplacementYear?:number;methodVersion:'FIRST_YEAR_BAND_STATISTICS_V1';classification:import('./pvGenerationClassification').PvBandClassification|null};
 climateOverride?:{origin:'USER_INPUT';series:Partial<Record<'ghi_w_m2'|'wind_speed_m_s'|'temperature_c',(string|null)[]>>};
}
export type CoupledHourKey='baseLoadKwh'|'servedBaseKwh'|'unservedBaseKwh'|'chargingRequestedKwh'|'chargingDeliveredKwh'|'chargingUnmetKwh'|'gridImportKwh'|'gridExportKwh'|'storageChargeKwh'|'storageDischargeKwh'|'dieselGenerationKwh'|'dumpedKwh';
export interface SourceFlow{source:'WIND'|'PV'|'DIESEL'|'STORAGE'|'GRID'|'INITIAL_STORAGE';sink:'BASE_LOAD'|'CHARGING'|'STORAGE'|'GRID'|'CURTAILMENT';energyKwhExact:Rational[]}
export interface CoupledValuedFlow{source:SourceFlow['source'];sink:SourceFlow['sink'];energyKwhExact:Rational;purchaseValueCnyExact:Rational|null}
export interface CoupledStorageStatisticsYear{startSohExact:Rational;endSohExact:Rational;energyFactorExact:Rational;cyclesExact:Rational;cumulativeCyclesExact:Rational;initialInventoryDischargeKwhExact:Rational;replacedAtStart:boolean;replacementNextYear:boolean}
export interface CoupledStorageYear extends CoupledStorageStatisticsYear{sourceLimited:boolean}
export interface CoupledProjectionMonth{month:string;totals:Record<CoupledHourKey|'dieselFuelLiters',Rational>;generationKwh:Record<'WIND'|'PV'|'DIESEL',Rational>;flows:CoupledValuedFlow[];bands?:CoupledStatisticalBand[];billingDeliveredKwhByBand?:Partial<Record<CoupledStatisticalBand['band'],Rational>>}
export interface CoupledProjectionYear{year:number;months:CoupledProjectionMonth[];storage:CoupledStorageYear|CoupledStorageStatisticsYear|null;basis?:'FIRST_YEAR_ACTUAL'|'FIRST_YEAR_BAND_STATISTICS'}
export interface CoupledResult{
 contractVersion:'1.0.0'|'1.1.0'|'1.2.0'|'1.3.0'|'1.4.0'|'1.5.0';numericPolicy?:CoupledNumericPolicy;numericRemainders?:CoupledNumericRemainder[];methodVersion:'COUPLED_FORMAL_FIRST_YEAR_V1'|'COUPLED_COMPILED_FINITE_V1'|'COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1';requestId:string;context:CoupledContext;runId:string;inputSha256:string;
 period:CoupledRequest['period'];timestamps:string[];hourly:Record<CoupledHourKey,string[]>;sourceFlows:SourceFlow[];
 models:{modelCode:ModelCode;physical:{capacityKw:string;capacityKwh:string|null;missingIndexes:number[]};actual:{outputKwh:string[];inputKwh:string[];toSiteLoadKwh:string[]};annualSummary:{year:number;outputKwh:string;inputKwh:string;toSiteLoadKwh:string}[]}[];
 projection:{operatingYears:number;years:CoupledProjectionYear[];methodVersion?:'FIRST_YEAR_BAND_STATISTICS_V1';firstYearStatistics?:CoupledFirstYearStatistics};missingIndexes:number[];warnings:string[];
}
import type {FinancialScope,WorkingCapitalParameters,StorageSettlementItems,FinancialYear,TaxRates,FinancialAccount,InternalTransaction,FinancialRequest,FinancialValueStatus,FinancialCell,FinancialMetric,FinancialView,IndependentFinancialMetrics,FinancialResult} from './financialTypes';
export type {FinancialScope,WorkingCapitalParameters,StorageSettlementItems,FinancialYear,TaxRates,FinancialAccount,InternalTransaction,FinancialRequest,FinancialValueStatus,FinancialCell,FinancialMetric,FinancialView,IndependentFinancialMetrics,FinancialResult} from './financialTypes';
/** An internal financial fact input, deliberately lacking full physical/archival fields. */
export type CoupledFinancialFacts=Pick<CoupledResult,'requestId'|'runId'|'inputSha256'|'context'|'projection'>&{models:{modelCode:ModelCode}[]};

export interface CoupledNumericRemainder{year:number;month:string;hour:number;source:'PV';sink:'GRID'|'CURTAILMENT';energyKwh:Rational;rawCapKwh:Rational;workingChargeKwh:Rational;valuationCny:Rational|null;isCashIncome:false;isPhysicalLoss:false}


/** V1.2 statistical settlement tables. Future years are not physical years. */
export interface CoupledStatisticalBand{
 band:'SHARP_PEAK'|'PEAK'|'FLAT'|'VALLEY'|'DEEP_VALLEY'|'UNCLASSIFIED'|'RESIDENTIAL';hoursExact:Rational;
 totals:CoupledProjectionMonth['totals'];generationKwh:CoupledProjectionMonth['generationKwh'];flows:CoupledValuedFlow[];
 storageCyclesExact:Rational;referencePriceCnyPerKwhExact:Rational|null;
}
export interface CoupledFirstYearStatistics{
 methodVersion:'FIRST_YEAR_BAND_STATISTICS_V1';billingClassification?:{mode:'TOU'|'UNCLASSIFIED';sourceReferences:import('./pvGenerationClassification').PvClassificationSource[]};classification:{mode:'TOU'|'SPOT'|'RESIDENTIAL'|'UNCLASSIFIED';sourceReferences:{countryCode:string;releaseId:string}[]};
 sourceAllocation:'WIND_FIRST'|'PV_FIRST'|'BALANCED';valuationSourceIdentity:string|null;
 models:Partial<Record<'WIND'|'PV',{annualDegradation:Rational|null;consumptionMode:'ONSITE'|'FULL_EXPORT'|'ONSITE_CURTAIL'}>>;
 modelCodes:ModelCode[];months:{month:string;bands:CoupledStatisticalBand[];billingDeliveredKwhByBand?:Partial<Record<CoupledStatisticalBand['band'],Rational>>}[];
 storage:({firstReplacementYear?:number;initialSoh:Rational;firstCycles:Rational;firstChargeKwh:Rational;firstDischargeKwh:Rational;initialInventoryDischargeKwh:Rational;
 repeatChargeBySourceKwh:Record<'WIND'|'PV'|'GRID',Rational>;repeatDischargeKwh:Rational;cyclesPerPercent:Rational;cycleLife:Rational;sohThreshold:Rational;replacementMode:'SOH_THRESHOLD'|'CUMULATIVE_EFC'})|null;
}
export interface CoupledStatisticalYear extends CoupledProjectionYear{basis:'FIRST_YEAR_ACTUAL'|'FIRST_YEAR_BAND_STATISTICS';storage:CoupledStorageStatisticsYear|null}
export interface CoupledStatisticalResult extends CoupledResult{
 contractVersion:'1.2.0'|'1.3.0'|'1.4.0'|'1.5.0';methodVersion:'COUPLED_FIRST_YEAR_STATISTICAL_LIFETIME_V1';numericPolicy:CoupledNumericPolicy;
 projection:{operatingYears:number;methodVersion:'FIRST_YEAR_BAND_STATISTICS_V1';firstYearStatistics:CoupledFirstYearStatistics;years:CoupledStatisticalYear[]};
}


/** Read-only display projection. Never a replacement for a Run or a Ledger. */
export type KeyMetricName='totalInvestmentCny'|'firstGenerationKwh'|'pvConsumptionRatio'|'dailyCycles'|'storageChargeKwh'|'storageDischargeKwh'|'confidenceRatio'|'projectIrr'|'equityIrr'|'projectNpv'|'projectDynamicPayback';
export type KeyMetricDatum={value:string|null;status:FinancialValueStatus|'NOT_CALCULATED'};
export interface CoupledKeyMetrics{
 kind:'COUPLED_KEY_METRICS_V1';physicalIdentity:FinancialRequest['runIdentity'];physicalGeneration:number|null;adoptionSha256:string|null;
 financialIdentity:{requestId:string;ledgerId:string;evaluationIdentity:string}|null;
 values:Record<KeyMetricName,KeyMetricDatum>;comparisons:{pvIndependentConsumptionRatio:KeyMetricDatum;pvIndependentConfidenceRatio:KeyMetricDatum;windIndependentConfidenceRatio?:KeyMetricDatum};
}

/** Read-only confidence bound to one physical run; not a formal result field. */
export interface CoupledConfidenceProjection {physicalIdentity:{runId:string;inputSha256:string};confidenceRatio:KeyMetricDatum;pvIndependentConfidenceRatio:KeyMetricDatum;windIndependentConfidenceRatio?:KeyMetricDatum}
