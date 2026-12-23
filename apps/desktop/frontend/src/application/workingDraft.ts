import type {WeatherResourceReference} from "./weatherResourceWorkflow";
import {parseProjectWorkspace,type ProjectCouplingDraft} from './projectCouplingContract';
import {parseStorageThresholdContext,parseStorageThresholdValue,type StorageThresholdValue} from './sceneSizingWorkflow';
import {validateProjectProducts,type ProjectProducts,type ProjectProductChoice} from './sceneProductMatching';
import {parsePublishedSceneMethods,type PublishedSceneMethods} from '../infrastructure/sceneMethodsBridge';
import {validateBusinessSelection,type BusinessSelection} from "./catalogBusiness";
import { validateResidentialSelection, validateResidentialOverrides, type ResidentialReference, type ResidentialOverrides } from "./residentialTariff";
import type { SelectionContext } from "./catalogTypes";
export interface DraftContentV1 {
  schemaVersion: 1;
  objectiveText: string;
  projectName: string;
}

export interface LocalUnassignedDraft {
  scratchId: string;
  revision: number;
  savedAt: string;
  content: DraftContent;
}

export interface SelectedCatalogValue {
  business?: BusinessSelection;
  source: "PLATFORM";
  residential?: ResidentialReference;
  selectionContext?: SelectionContext;
  packageId: string;
  objectId: string;
  releaseId: string;
  schemaVersion: string;
  categoryCode: string;
  scopeType: "GLOBAL" | "OEM";
  ownerOemId?: string | null;
  validFrom: string;
  validTo: string | null;
  sourceRefs: Array<Record<string, unknown>>;
  contentHash: string;
  data: Record<string, unknown>;
}

export interface DraftContentV2 {
  schemaVersion: 2;
  objectiveText: string;
  projectName: string;
  geoSelection: SelectedCatalogValue | null;
  touSelection: SelectedCatalogValue | null;
  tariffSelection: SelectedCatalogValue | null;
}

export interface SelectedPersonalPriceValue {
  source: "PERSONAL";
  copyId: string;
  copyRevision: number;
  priceAreaObjectId: string;
  month: string;
  packageId: string;
  objectId: string;
  releaseId: string;
  schemaVersion: string;
  categoryCode: "TOU_PLAN" | "PROXY_TARIFF";
  scopeType: "GLOBAL" | "OEM";
  ownerOemId?: string | null;
  validFrom: string;
  validTo: string | null;
  sourceRefs: Array<Record<string, unknown>>;
  sourceRelease: Record<string, unknown>;
  contentHash: string;
  data: Record<string, unknown>;
}

export type SelectedPriceValue = SelectedCatalogValue | SelectedPersonalPriceValue;

export interface DraftContentV3 {
  schemaVersion: 3;
  objectiveText: string;
  projectName: string;
  geoSelection: SelectedCatalogValue | null;
  touSelection: SelectedPriceValue | null;
  tariffSelection: SelectedPriceValue | null;
}

/** Mutable user inputs. Missing physics is permitted in Save, not invented for calculation. */
export interface PvAdvancedInputs {
  countryCode:string;sceneId:string;installationMode:'FLAT'|'BALANCED'|'ROOF'|'CUSTOM';
  tiltDeg:string|null;azimuthDeg:string|null;groundAlbedo:string|null;modulesPerString:string|null;
  dcLengthM:string|null;acLengthM:string|null;powerFactor:string|null;
  dcCable:ProjectProductChoice|null;acCable:ProjectProductChoice|null;sceneMethods:PublishedSceneMethods|null;
}

export interface DraftContentV4 {
  schemaVersion: 4;
  countryCode: string;
  objectiveText: string;
  projectName: string;
  geoSelection: SelectedCatalogValue | null;
  touSelection: SelectedPriceValue | null;
  tariffSelection: SelectedPriceValue | null;
  retailSelection: SelectedCatalogValue | null;
  residentialOverrides?: ResidentialOverrides;
  weatherResourceReference?: WeatherResourceReference;
  projectProducts?:ProjectProducts;
  storageThreshold?:StorageThresholdValue;
  pvAdvanced?:PvAdvancedInputs;
  couplingWorkspace?:ProjectCouplingDraft;
}

export type DraftContent = DraftContentV1 | DraftContentV2 | DraftContentV3 | DraftContentV4;

export interface ProjectWorkingDraft {
  projectId: string;
  revision: number;
  savedAt: string;
  content: DraftContent;
}

export function emptyDraftContentV1(): DraftContentV1 {
  return { schemaVersion: 1, objectiveText: "", projectName: "" };
}

export function decodeDraftContentV1(value: unknown): DraftContentV1 {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("DRAFT_CONTENT_INVALID");
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join("|") !== "objectiveText|projectName|schemaVersion"
    || record.schemaVersion !== 1
    || typeof record.objectiveText !== "string"
    || typeof record.projectName !== "string") throw new Error("DRAFT_CONTENT_INVALID");
  return { schemaVersion: 1, objectiveText: record.objectiveText, projectName: record.projectName };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parsePvAdvancedInputs(value:unknown,countryCode:string):PvAdvancedInputs {
  const invalid=()=>{throw Error('DRAFT_PV_ADVANCED_INVALID');};
  const fields=['countryCode','sceneId','installationMode','tiltDeg','azimuthDeg','groundAlbedo','modulesPerString',
    'dcLengthM','acLengthM','powerFactor','dcCable','acCable','sceneMethods'];
  if(!isRecord(value)||Object.keys(value).length!==fields.length||fields.some(key=>!Object.hasOwn(value,key)))return invalid();
  if(value.countryCode!==countryCode||typeof value.sceneId!=='string'||!value.sceneId.trim()||value.sceneId.length>160
    ||!['FLAT','BALANCED','ROOF','CUSTOM'].includes(String(value.installationMode)))return invalid();
  const number=(v:unknown,max:number|null,positive=false)=>{
    if(v===null)return true;
    if(typeof v!=='string'||!/^\d{1,30}(?:\.\d{1,12})?$/.test(v))return false;
    const [whole,part='']=v.split('.'),n=BigInt(whole!+part),scale=10n**BigInt(part.length);
    return (!positive||n>0n)&&(max===null||n<=BigInt(max)*scale);
  };
  if(!number(value.tiltDeg,180)||!number(value.azimuthDeg,360)||!number(value.groundAlbedo,1)
    ||!number(value.dcLengthM,null)||!number(value.acLengthM,null)||!number(value.powerFactor,1,true)
    ||(value.modulesPerString!==null&&(typeof value.modulesPerString!=='string'
      ||!/^\d{1,30}$/.test(value.modulesPerString)||BigInt(value.modulesPerString)===0n)))return invalid();
  for(const field of ['dcCable','acCable'] as const){
    if(value[field]===null)continue;
    const selected=validateProjectProducts({scenes:[],products:[value[field]]}).products[0]!;
    if(selected.role!=='MATERIAL')return invalid();
  }
  parsePublishedSceneMethods(value.sceneMethods,countryCode,value.sceneId);
  return structuredClone(value) as unknown as PvAdvancedInputs;
}

function selected(value: unknown): SelectedCatalogValue | null {
  if (value === null) return null;
  if (!isRecord(value)) throw new Error("DRAFT_CONTENT_INVALID");
  const keys = Object.keys(value).filter(k => k !== "selectionContext" && k !== "ownerOemId" && k !== "residential" && k !== "business").sort().join("|");
  if (keys !== "categoryCode|contentHash|data|objectId|packageId|releaseId|schemaVersion|scopeType|source|sourceRefs|validFrom|validTo"
    || value.source !== "PLATFORM" || !["GLOBAL", "OEM"].includes(String(value.scopeType))
    || (value.scopeType === "OEM" && typeof value.ownerOemId !== "string")
    || (value.scopeType === "GLOBAL" && value.ownerOemId != null)
    || (value.selectionContext !== undefined && !validSelectionContext(value.selectionContext))
    || !/^[0-9a-f]{64}$/.test(String(value.packageId))
    || !/^[0-9a-f]{64}$/.test(String(value.contentHash))
    || !["objectId", "releaseId", "schemaVersion", "categoryCode", "validFrom"].every((key) => typeof value[key] === "string")
    || !(value.validTo === null || typeof value.validTo === "string")
    || !Array.isArray(value.sourceRefs) || !value.sourceRefs.every(isRecord)
    || !isRecord(value.data)) throw new Error("DRAFT_CONTENT_INVALID");
  if (!validateBusinessSelection(value)) throw new Error("DRAFT_BUSINESS_SELECTION_INVALID");
  if (value.residential !== undefined || (value.categoryCode === "RETAIL_TOU_TARIFF" && value.schemaVersion === "2.0.0")) validateResidentialSelection(value as unknown as SelectedCatalogValue);
  return structuredClone(value) as unknown as SelectedCatalogValue;
}

function personalSelected(value: unknown, expectedCategory: "TOU_PLAN" | "PROXY_TARIFF"): SelectedPersonalPriceValue {
  const keys = isRecord(value) ? Object.keys(value).filter(k => k !== "ownerOemId").sort().join("|") : "";
  if (!isRecord(value)
    || !["categoryCode|contentHash|copyId|copyRevision|data|month|objectId|packageId|priceAreaObjectId|releaseId|schemaVersion|scopeType|source|sourceRefs|sourceRelease|validFrom|validTo",
      "categoryCode|contentHash|copyId|copyRevision|data|month|objectId|packageId|releaseId|schemaVersion|scopeType|source|sourceRefs|sourceRelease|validFrom|validTo"].includes(keys)
    || value.source !== "PERSONAL" || !["GLOBAL", "OEM"].includes(String(value.scopeType))
    || (value.scopeType === "OEM" && typeof value.ownerOemId !== "string")
    || (value.scopeType === "GLOBAL" && value.ownerOemId != null) || value.categoryCode !== expectedCategory
    || typeof value.copyId !== "string" || !value.copyId
    || (value.priceAreaObjectId !== undefined && (typeof value.priceAreaObjectId !== "string" || !value.priceAreaObjectId))
    || !Number.isInteger(value.copyRevision) || Number(value.copyRevision) < 1
    || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value.month))
    || !/^[0-9a-f]{64}$/.test(String(value.packageId)) || !/^[0-9a-f]{64}$/.test(String(value.contentHash))
    || !["objectId", "releaseId", "schemaVersion", "validFrom"].every((key) => typeof value[key] === "string" && value[key] !== "")
    || !(value.validTo === null || typeof value.validTo === "string")
    || !Array.isArray(value.sourceRefs) || !value.sourceRefs.every(isRecord)
    || !isRecord(value.sourceRelease) || value.sourceRelease.releaseId !== value.releaseId
    || value.sourceRelease.categoryCode !== value.categoryCode || !isRecord(value.data)) throw new Error("DRAFT_CONTENT_INVALID");
  return { ...structuredClone(value), priceAreaObjectId: value.priceAreaObjectId ?? "" } as unknown as SelectedPersonalPriceValue;
}

function priceSelected(value: unknown, category: "TOU_PLAN" | "PROXY_TARIFF"): SelectedPriceValue | null {
  if (value === null) return null;
  if (isRecord(value) && value.source === "PERSONAL") return personalSelected(value, category);
  const platform = selected(value);
  if (platform?.categoryCode !== category) throw new Error("DRAFT_CONTENT_INVALID");
  return platform;
}

export function decodeDraftContent(value: unknown): DraftContent {
  if (!isRecord(value)) throw new Error("DRAFT_CONTENT_INVALID");
  if (value.schemaVersion === 1) return decodeDraftContentV1(value);
  if (value.schemaVersion === 4) {
    if (Object.keys(value).filter(k => k !== "residentialOverrides" && k !== "weatherResourceReference" && k !== "projectProducts" && k !== "storageThreshold" && k !== "pvAdvanced" && k !== "couplingWorkspace").sort().join("|") !== "countryCode|geoSelection|objectiveText|projectName|retailSelection|schemaVersion|tariffSelection|touSelection"
      || typeof value.countryCode !== "string" || !/^[A-Z]{2}$/.test(value.countryCode)
      || typeof value.objectiveText !== "string" || typeof value.projectName !== "string") throw new Error("DRAFT_CONTENT_INVALID");
    const geo = selected(value.geoSelection);
    if (geo && geo.categoryCode !== "REGION_PRICE_AREA_BINDING") throw new Error("DRAFT_CONTENT_INVALID");
    const tou = priceSelected(value.touSelection, "TOU_PLAN");
    const tariff = priceSelected(value.tariffSelection, "PROXY_TARIFF");
    const retail = selected(value.retailSelection);
    if (retail && (retail.categoryCode !== "RETAIL_TOU_TARIFF" || (retail.schemaVersion !== "2.0.0" && value.countryCode !== "VN")
      || retail.data.countryCode !== value.countryCode
      || (geo && retail.data.priceAreaObjectId !== geo.data.priceAreaObjectId))) throw new Error("DRAFT_CONTENT_INVALID");
    if (tariff && value.countryCode !== "CN") throw new Error("DRAFT_CONTENT_INVALID");
    const area = geo?.data.priceAreaObjectId;
    if(value.storageThreshold!==undefined&&!isRecord(value.storageThreshold))throw Error('DRAFT_CONTENT_INVALID');
    const storageThreshold=value.storageThreshold===undefined?undefined:parseStorageThresholdValue(value.storageThreshold,
      parseStorageThresholdContext((value.storageThreshold as Record<string,unknown>).context));
    if(storageThreshold&&(storageThreshold.context.countryCode!==value.countryCode||(area&&storageThreshold.context.priceAreaObjectId!==area)))
      throw Error('DRAFT_STORAGE_THRESHOLD_CONTEXT_MISMATCH');
    if (area && ((tou?.source === "PERSONAL" && tou.priceAreaObjectId && tou.priceAreaObjectId !== area)
      || (tariff?.source === "PERSONAL" && tariff.priceAreaObjectId && tariff.priceAreaObjectId !== area))) throw new Error("DRAFT_CONTENT_INVALID");
    validateResidentialOverrides(value.residentialOverrides as ResidentialOverrides | undefined, retail);
    if(value.weatherResourceReference!==undefined){const r=value.weatherResourceReference as WeatherResourceReference;if(!isRecord(r)||Object.keys(r).sort().join('|')!=='artifactSha256|countryCode|regionObjectId|resourceVersion|sourceYear'||r.countryCode!==value.countryCode||typeof r.regionObjectId!=='string'||!r.regionObjectId||!Number.isInteger(r.sourceYear)||r.sourceYear<1900||r.sourceYear>2200||!/^[0-9a-f]{64}$/.test(r.resourceVersion)||!/^[0-9a-f]{64}$/.test(r.artifactSha256))throw new Error('DRAFT_WEATHER_REFERENCE_INVALID');}
    const pvAdvanced=value.pvAdvanced===undefined?undefined:parsePvAdvancedInputs(value.pvAdvanced,value.countryCode);
    const couplingWorkspace=value.couplingWorkspace===undefined?undefined:parseProjectWorkspace(value.couplingWorkspace);
    return { schemaVersion: 4, countryCode: value.countryCode, objectiveText: value.objectiveText,...(pvAdvanced?{pvAdvanced}:{}),...(couplingWorkspace?{couplingWorkspace}:{}),
      projectName: value.projectName, geoSelection: geo, touSelection: tou, tariffSelection: tariff,...(storageThreshold?{storageThreshold}:{}),...(value.projectProducts!==undefined?{projectProducts:validateProjectProducts(value.projectProducts)}:{}),
      retailSelection: retail, ...(value.weatherResourceReference!==undefined?{weatherResourceReference:structuredClone(value.weatherResourceReference) as WeatherResourceReference}:{}), ...(value.residentialOverrides !== undefined ? {residentialOverrides: structuredClone(value.residentialOverrides) as ResidentialOverrides} : {}) };
  }
  if (value.schemaVersion !== 2 && value.schemaVersion !== 3
    || Object.keys(value).sort().join("|") !== "geoSelection|objectiveText|projectName|schemaVersion|tariffSelection|touSelection"
    || typeof value.objectiveText !== "string" || typeof value.projectName !== "string") throw new Error("DRAFT_CONTENT_INVALID");
  if (value.schemaVersion === 3) {
    const geo = selected(value.geoSelection);
    if (geo && geo.categoryCode !== "REGION_PRICE_AREA_BINDING") throw new Error("DRAFT_CONTENT_INVALID");
    const tou = priceSelected(value.touSelection, "TOU_PLAN");
    const tariff = priceSelected(value.tariffSelection, "PROXY_TARIFF");
    const area = geo?.data.priceAreaObjectId;
    if (area && ((tou?.source === "PERSONAL" && tou.priceAreaObjectId && tou.priceAreaObjectId !== area)
      || (tariff?.source === "PERSONAL" && tariff.priceAreaObjectId && tariff.priceAreaObjectId !== area))) throw new Error("DRAFT_CONTENT_INVALID");
    return { schemaVersion: 3, objectiveText: value.objectiveText, projectName: value.projectName,
      geoSelection: geo, touSelection: tou, tariffSelection: tariff };
  }
  return {
    schemaVersion: 2,
    objectiveText: value.objectiveText,
    projectName: value.projectName,
    geoSelection: selected(value.geoSelection),
    touSelection: selected(value.touSelection),
    tariffSelection: selected(value.tariffSelection),
  };
}

export function asDraftContentV2(value: DraftContent): DraftContentV2 {
  if (value.schemaVersion === 2) return structuredClone(value);
  if (value.schemaVersion === 3 || value.schemaVersion === 4) throw new Error("DRAFT_CANNOT_DOWNGRADE");
  return { schemaVersion: 2, objectiveText: value.objectiveText, projectName: value.projectName,
    geoSelection: null, touSelection: null, tariffSelection: null };
}

export function asDraftContentV3(value: DraftContent): DraftContentV3 {
  if (value.schemaVersion === 3) return structuredClone(value);
  if (value.schemaVersion === 4) throw new Error("DRAFT_V4_CANNOT_DOWNGRADE");
  const prior = asDraftContentV2(value);
  return { ...prior, schemaVersion: 3 };
}

export function asDraftContentV4(value: DraftContent): DraftContentV4 {
  if (value.schemaVersion === 4) return structuredClone(value);
  return { ...asDraftContentV3(value), schemaVersion: 4, countryCode: "CN", retailSelection: null };
}

export function validSelectionContext(value: unknown): value is SelectionContext {
  return isRecord(value) && Object.keys(value).filter(k=>k!=="selectedRegionObjectId").sort().join("|") === "countryCode|month|sourcePriceAreaObjectId|targetPriceAreaObjectId"
    && (value.selectedRegionObjectId === undefined || (typeof value.selectedRegionObjectId === "string" && value.selectedRegionObjectId.length > 0))
    && typeof value.countryCode === "string" && /^[A-Z]{2}$/.test(value.countryCode)
    && typeof value.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)
    && typeof value.sourcePriceAreaObjectId === "string" && value.sourcePriceAreaObjectId.length > 0
    && typeof value.targetPriceAreaObjectId === "string" && value.targetPriceAreaObjectId.length > 0;
}

export function retainApplicablePrices<T extends DraftContentV2 | DraftContentV3 | DraftContentV4>(content: T, previousArea: unknown): T {
  if(content.schemaVersion===4&&content.pvAdvanced&&content.pvAdvanced.countryCode!==content.countryCode){
    const changed={...content};delete (changed as DraftContentV4).pvAdvanced;content=changed;
  }
  const area = content.geoSelection?.data.priceAreaObjectId;
  if (area === previousArea) return content;
  const country = content.schemaVersion === 4 ? content.countryCode : "CN";
  const applicable = (value: SelectedPriceValue | null | undefined) => !value || (value.source === "PERSONAL"
    ? value.priceAreaObjectId === area
    : value.selectionContext?.targetPriceAreaObjectId === area && value.selectionContext?.countryCode === country);
  const retained = { ...content, touSelection: applicable(content.touSelection) ? content.touSelection : null,
    tariffSelection: applicable(content.tariffSelection) ? content.tariffSelection : null,
    ...(content.schemaVersion === 4 ? {retailSelection: applicable(content.retailSelection) ? content.retailSelection : null} : {}) };
  if (retained.schemaVersion === 4 && !retained.retailSelection) delete retained.residentialOverrides;
  if(retained.schemaVersion===4&&retained.storageThreshold&&(retained.storageThreshold.context.countryCode!==country
    ||retained.storageThreshold.context.priceAreaObjectId!==area))delete retained.storageThreshold;
  return retained;
}

/** Validate a mutation, never use current catalogs to reinterpret historical saved data. */
export function validateDraftTransition(next: DraftContent, previous: DraftContent | null): void {
  const current = asDraftContentV4(next);
  const old = previous ? asDraftContentV4(previous) : null;
  const area = current.geoSelection?.data.priceAreaObjectId;
  const sameLocation = old?.countryCode === current.countryCode
    && old.geoSelection?.data.priceAreaObjectId === area;
  for (const field of ["geoSelection", "touSelection", "tariffSelection", "retailSelection"] as const) {
    const value = current[field];
    if (!value || (sameLocation && JSON.stringify(value) === JSON.stringify(old?.[field]))) continue;
    if (value.source === "PERSONAL") {
      if (!value.priceAreaObjectId || (area && value.priceAreaObjectId !== area)) throw new Error("DRAFT_SELECTION_CONTEXT_MISMATCH");
      continue;
    }
    const context = value.selectionContext;
    if (!validSelectionContext(context) || context.countryCode !== current.countryCode
      || (area && context.targetPriceAreaObjectId !== area)
      || context.sourcePriceAreaObjectId !== value.data.priceAreaObjectId
      || (field !== "touSelection" && context.sourcePriceAreaObjectId !== context.targetPriceAreaObjectId)
      || (typeof value.data.billingPeriod === "string" && context.month !== value.data.billingPeriod))
      throw new Error("DRAFT_SELECTION_CONTEXT_MISMATCH");
  }
}
