import {readOnlyProjectWorkspace} from './projectCouplingContract';
import {validateBusinessSelection} from "./catalogBusiness";
import {parseStorageThresholdContext,parseStorageThresholdValue,type StorageThresholdValue} from './sceneSizingWorkflow';
import {productSnapshot,validateScene,type ProductRole,type SceneProductRecord} from './sceneProductMatching';
import type {ProductRecord} from './productCatalog';
import { validateResidentialSelection, validateResidentialOverrides, type ResidentialOverrides } from "./residentialTariff";
import type { CatalogResolution, ResolvedCatalogValue } from "./catalogTypes";
import type { PersonalPriceCopy, PersonalPriceRecord } from "./personalPriceLibrary";
import { validateDraftTransition, retainApplicablePrices, asDraftContentV2, asDraftContentV3, asDraftContentV4, decodeDraftContent, type DraftContent, type DraftContentV2, type DraftContentV3, type DraftContentV4,
  type ProjectWorkingDraft, type SelectedCatalogValue, type SelectedPersonalPriceValue,type PvAdvancedInputs } from "./workingDraft";

const savedDraftOwners=new WeakSet<object>();
function freezeSaved<T>(value:T):T{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);for(const child of Object.values(value))freezeSaved(child);}return value;}
/** An in-memory ownership proof is issued only after the original full decoder.
 * Serialization loses this proof; it is never a platform/source authority. */
export function ownSavedProjectDraft(value:ProjectWorkingDraft):ProjectWorkingDraft{
 if(savedDraftOwners.has(value))return value;
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join('|')!=='content|projectId|revision|savedAt'
  ||typeof value.projectId!=='string'||!value.projectId||!Number.isSafeInteger(value.revision)||value.revision<1||typeof value.savedAt!=='string')throw Error('PROJECT_SAVED_DRAFT_INVALID');
 const content=decodeDraftContent(value.content);if(content.schemaVersion===4&&content.couplingWorkspace)content.couplingWorkspace=readOnlyProjectWorkspace(content.couplingWorkspace);
 const owned=freezeSaved({...value,content});savedDraftOwners.add(owned);return owned;
}
export function isOwnedSavedProjectDraft(value:unknown):value is ProjectWorkingDraft{return !!value&&typeof value==='object'&&savedDraftOwners.has(value);}

export interface ProjectDraftPort {
  open(projectId: string, resumeWorkspaceCountry?: string): Promise<ProjectWorkingDraft | null>;
  save(projectId: string, expectedRevision: number | null, content: DraftContentV2 | DraftContentV3 | DraftContentV4): Promise<ProjectWorkingDraft>;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function sha256Data(data: Record<string, unknown>): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("DRAFT_HASH_UNAVAILABLE");
  const bytes = new TextEncoder().encode(canonical(data));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function snapshot(value: ResolvedCatalogValue, contentHash: string): SelectedCatalogValue {
  if (!validateBusinessSelection(value)) throw new Error("DRAFT_BUSINESS_SELECTION_INVALID");
  return {
    ...(value.business ? {business:structuredClone(value.business)} : {}),
    source: "PLATFORM", packageId: value.packageId, objectId: value.objectId, releaseId: value.releaseId,
    schemaVersion: value.schemaVersion, categoryCode: value.categoryCode, scopeType: value.scopeType,
    validFrom: value.validFrom, validTo: value.validTo, sourceRefs: structuredClone(value.sourceRefs),
    ...(value.selectionContext ? {selectionContext: structuredClone(value.selectionContext)} : {}),
    ...(value.ownerOemId ? {ownerOemId: value.ownerOemId} : {}),
    ...(value.residential ? {residential: structuredClone(value.residential)} : {}),
    contentHash, data: structuredClone(value.data),
  };
}

export function personalSnapshot(copy: PersonalPriceCopy, record: PersonalPriceRecord, contentHash: string): SelectedPersonalPriceValue {
  const sourceRelease = record.sourceRelease;
  const releaseId = sourceRelease.releaseId;
  const categoryCode = record.catalogType === "tou-plans" ? "TOU_PLAN" : "PROXY_TARIFF";
  const current = copy.records.find((item) => item.catalogType === record.catalogType && item.month === record.month
    && item.sourceRelease.releaseId === releaseId);
  if (!current || canonical(current.data) !== canonical(record.data) || canonical(current.sourceRelease) !== canonical(sourceRelease)
    || sourceRelease.categoryCode !== categoryCode || !/^[0-9a-f]{64}$/.test(copy.sourcePackageId)
    || !copy.copyId || !Number.isInteger(copy.revision) || copy.revision < 1
    || !/^[0-9a-f]{64}$/.test(contentHash) || typeof releaseId !== "string"
    || typeof sourceRelease.objectId !== "string" || typeof sourceRelease.schemaVersion !== "string"
    || typeof sourceRelease.validFrom !== "string" || !Array.isArray(sourceRelease.sourceRefs)) throw new Error("PERSONAL_PRICE_SELECTION_INVALID");
  return { source: "PERSONAL", copyId: copy.copyId, copyRevision: copy.revision, priceAreaObjectId: copy.priceAreaObjectId, month: record.month,
    packageId: copy.sourcePackageId, objectId: sourceRelease.objectId, releaseId,
    schemaVersion: sourceRelease.schemaVersion, categoryCode, scopeType: sourceRelease.scopeType === "OEM" ? "OEM" : "GLOBAL",
    ...(typeof sourceRelease.ownerOemId === "string" ? {ownerOemId: sourceRelease.ownerOemId} : {}),
    validFrom: sourceRelease.validFrom, validTo: sourceRelease.validTo ?? null,
    sourceRefs: structuredClone(sourceRelease.sourceRefs), sourceRelease: structuredClone(sourceRelease),
    contentHash, data: structuredClone(current.data) };
}

export class ProjectWorkflow {
  projectId: string | null = null;
  revision: number | null = null;
  savedAt: string | null = null;
  content: DraftContentV2 | DraftContentV3 | DraftContentV4 = asDraftContentV2({ schemaVersion: 1, objectiveText: "", projectName: "" });
  dirty = false;
  private savedContent: DraftContent | null = null;
  private openedSnapshot:ProjectWorkingDraft|null=null;
  private editKey = 0;
  private openRequestKey = 0;
  private requestKeys = { geoSelection: 0, touSelection: 0, tariffSelection: 0, retailSelection: 0 };

  constructor(private readonly port: ProjectDraftPort, private readonly hashData: (data: Record<string, unknown>) => Promise<string> = sha256Data, private readonly defaultCountry = "CN") {
    if (defaultCountry !== "CN") this.content = {...asDraftContentV4(this.content), countryCode: defaultCountry};
  }

  savedDraftForOpen(projectId:string):ProjectWorkingDraft|null{
    const value=this.openedSnapshot;
    return !this.dirty&&value?.projectId===projectId&&this.projectId===projectId&&this.revision===value.revision&&this.savedContent===value.content?value:null;
  }
  /** Display only the last successfully persisted selection, even while a new
   * working selection is dirty or its save has failed. Never expose the draft. */
  savedWeatherReference(projectId:string):import('./weatherResourceWorkflow').WeatherResourceReference|null{
    if(this.projectId!==projectId||!this.savedContent)return null;
    const value=asDraftContentV4(this.savedContent).weatherResourceReference;
    return value?{...value}:null;
  }

  restoreSavedDraft(saved:ProjectWorkingDraft):void{
    if(!isOwnedSavedProjectDraft(saved))throw Error('PROJECT_SAVED_DRAFT_NOT_OWNED');
    if(this.dirty)throw Error('PROJECT_UNSAVED_INPUT');
    this.openRequestKey++;this.projectId=saved.projectId;this.revision=saved.revision;this.savedAt=saved.savedAt;
    this.savedContent=saved.content;this.openedSnapshot=saved;
    const decoded=saved.content;
    this.content=decoded.schemaVersion===4?(decoded.couplingWorkspace?{...structuredClone({...decoded,couplingWorkspace:undefined}),couplingWorkspace:readOnlyProjectWorkspace(decoded.couplingWorkspace)}:structuredClone(decoded)):decoded.schemaVersion===3?asDraftContentV3(decoded):asDraftContentV2(decoded);
  }

  async openDraft(projectId: string, resumeWorkspaceCountry?: string): Promise<ProjectWorkingDraft | null> {
    const requestKey = ++this.openRequestKey;
    const saved = await (resumeWorkspaceCountry
      ? this.port.open(projectId, resumeWorkspaceCountry)
      : this.port.open(projectId));
    if (requestKey !== this.openRequestKey || this.dirty) return saved;
    if(saved){
      const owned=ownSavedProjectDraft(saved);if(owned.projectId!==projectId)throw Error('PROJECT_SAVED_DRAFT_INVALID');
      this.restoreSavedDraft(owned);return owned;
    }
    this.projectId=projectId;this.revision=null;this.savedAt=null;this.savedContent=null;this.openedSnapshot=null;
    const decoded=this.defaultCountry==='CN'?{schemaVersion:1 as const,objectiveText:'',projectName:''}
      :{...asDraftContentV4({schemaVersion:1,objectiveText:'',projectName:''}),countryCode:this.defaultCountry};
    this.content=decoded.schemaVersion===4?asDraftContentV4(decoded):asDraftContentV2(decoded);
    return null;
  }

  invalidateCatalogSelections(): void { for (const field of Object.keys(this.requestKeys) as Array<keyof typeof this.requestKeys>) this.requestKeys[field]++; }

  selectProduct(role:ProductRole,product:ProductRecord):void{if(!this.projectId)throw new Error('DRAFT_PROJECT_REQUIRED');const content=asDraftContentV4(this.content);const current=content.projectProducts??{scenes:[],products:[]};this.content=decodeDraftContent({...content,projectProducts:{scenes:current.scenes,products:[...current.products.filter(p=>p.role!==role),productSnapshot(role,product)]}}) as DraftContentV4;this.dirty=true;this.editKey++;}
  selectProductScene(scene:SceneProductRecord):void{if(!this.projectId)throw new Error('DRAFT_PROJECT_REQUIRED');const pinned=validateScene(scene);const content=asDraftContentV4(this.content);const current=content.projectProducts??{scenes:[],products:[]};this.content=decodeDraftContent({...content,projectProducts:{products:current.products,scenes:[...current.scenes.filter(s=>s.association.modelCode!==pinned.association.modelCode),pinned]}}) as DraftContentV4;this.dirty=true;this.editKey++;}
  removeProduct(role:ProductRole):void{const content=asDraftContentV4(this.content);if(!content.projectProducts)return;content.projectProducts.products=content.projectProducts.products.filter(p=>p.role!==role);this.content=content;this.dirty=true;this.editKey++;}

  editProjectName(value: string): void {
    this.content = { ...this.content, projectName: value };
    this.dirty = true;
    this.editKey++;
  }

  editCouplingWorkspace(projectName:string,countryCode:string,workspace:unknown):void {
    if(!this.projectId||this.content.schemaVersion!==4||!this.content.couplingWorkspace)throw Error('PROJECT_WORKSPACE_REQUIRED');
    const next=decodeDraftContent({...this.content,projectName,countryCode,couplingWorkspace:workspace}) as DraftContentV4;
    if(canonical(next)===canonical(this.content))return;
    this.content=next;this.dirty=true;this.editKey++;
  }

  editObjective(value: string): void {
    this.content = { ...this.content, objectiveText: value };
    this.dirty = true;
    this.editKey++;
  }

  editResidentialOverrides(value: ResidentialOverrides): void {
    const content = asDraftContentV4(this.content);
    validateResidentialOverrides(value, content.retailSelection);
    this.content = {...content, residentialOverrides: structuredClone(value)};
    this.dirty = true;
    this.editKey++;
  }

  selectWeatherResource(reference:import('./weatherResourceWorkflow').WeatherResourceReference):void {
    const content=asDraftContentV4(this.content);
    if(!this.projectId||reference.countryCode!==content.countryCode)throw new Error('DRAFT_WEATHER_COUNTRY_MISMATCH');
    this.content=decodeDraftContent({...content,weatherResourceReference:{...reference}}) as DraftContentV4;this.dirty=true;this.editKey++;
  }
  selectStorageThreshold(value:StorageThresholdValue):void {
    if(!this.projectId)throw Error('PROJECT_NOT_OPEN');
    const content=asDraftContentV4(this.content),pinned=parseStorageThresholdValue(value,parseStorageThresholdContext(value.context));
    this.content=decodeDraftContent({...content,storageThreshold:pinned}) as DraftContentV4;
    this.dirty=true;this.editKey++;
  }
  selectPvAdvanced(value:PvAdvancedInputs,weatherReference?:import('./weatherResourceWorkflow').WeatherResourceReference|null):void {
    if(!this.projectId)throw Error('PROJECT_NOT_OPEN');
    const next={...asDraftContentV4(this.content),pvAdvanced:value};
    if(weatherReference!==undefined){
      if(weatherReference===null)delete next.weatherResourceReference;
      else next.weatherResourceReference={...weatherReference};
    }
    this.content=decodeDraftContent(next) as DraftContentV4;
    this.dirty=true;this.editKey++;
  }
  editCountry(countryCode: string): void {
    if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error("DRAFT_COUNTRY_INVALID");
    if (asDraftContentV4(this.content).countryCode === countryCode) return;
    this.content = { ...asDraftContentV4(this.content), countryCode,
      geoSelection: null, touSelection: null, tariffSelection: null, retailSelection: null };
    delete this.content.residentialOverrides;
    delete this.content.weatherResourceReference;
    delete this.content.storageThreshold;
    delete this.content.pvAdvanced;
    this.dirty = true;
    this.editKey++;
    for (const field of Object.keys(this.requestKeys) as Array<keyof typeof this.requestKeys>) this.requestKeys[field]++;
  }

  private async select(field: keyof ProjectWorkflow["requestKeys"], resolution: CatalogResolution, countryCode?: string): Promise<boolean> {
    if (!this.projectId) throw new Error("PROJECT_NOT_OPEN");
    if (resolution.status !== "RESOLVED") throw new Error(`CATALOG_SELECTION_${resolution.status}`);
    if (field === "retailSelection" && ((resolution.value.schemaVersion === "2.0.0" && !asDraftContentV4(this.content).geoSelection)
      || resolution.value.categoryCode !== "RETAIL_TOU_TARIFF"
      || resolution.value.data.countryCode !== asDraftContentV4(this.content).countryCode
      || (resolution.value.schemaVersion !== "2.0.0" && asDraftContentV4(this.content).countryCode !== "VN")
      || (asDraftContentV4(this.content).geoSelection && resolution.value.data.priceAreaObjectId !== asDraftContentV4(this.content).geoSelection?.data.priceAreaObjectId)))
      throw new Error("CATALOG_RETAIL_COUNTRY_OR_AREA_MISMATCH");
    if (field === "tariffSelection" && this.content.schemaVersion === 4 && this.content.countryCode !== "CN")
      throw new Error("CATALOG_TARIFF_COUNTRY_MISMATCH");
    if (field === "retailSelection" && resolution.value.schemaVersion === "2.0.0") validateResidentialSelection(resolution.value);
    const preview = {...asDraftContentV4(this.content),
      ...(field === "geoSelection" && countryCode ? {countryCode} : {}),
      [field]: snapshot(resolution.value, "0".repeat(64))};
    // A location switch clears incompatible values before validating its new selection.
    validateDraftTransition(field === "geoSelection" ? retainApplicablePrices(preview,
      asDraftContentV4(this.content).geoSelection?.data.priceAreaObjectId) : preview, this.content);
    const key = ++this.requestKeys[field];
    const editKey = this.editKey;
    const projectId = this.projectId;
    const openRequestKey = this.openRequestKey;
    const hash = await this.hashData(resolution.value.data);
    if (key !== this.requestKeys[field] || editKey !== this.editKey
      || projectId !== this.projectId || openRequestKey !== this.openRequestKey) return false;
    const currentCountry = this.content.schemaVersion === 4 ? this.content.countryCode : "CN";
    const base = field === "geoSelection" && countryCode && countryCode !== currentCountry
      ? { ...asDraftContentV4(this.content), countryCode, touSelection: null, tariffSelection: null, retailSelection: null }
      : this.content;
    if (base.schemaVersion === 4 && !base.retailSelection) delete base.residentialOverrides;
    const previousArea = base.geoSelection?.data.priceAreaObjectId;
    this.content = { ...(field === "retailSelection" ? asDraftContentV4(base) : base), [field]: snapshot(resolution.value, hash) };
    if (this.content.schemaVersion === 4) {
      if (field === "retailSelection") {
        delete this.content.residentialOverrides;
        if (this.content.retailSelection?.residential) this.content.tariffSelection = null;
      } else if (field === "tariffSelection" && this.content.retailSelection?.residential) {
        this.content.retailSelection = null;
        delete this.content.residentialOverrides;
      }
    }
    if (field === "geoSelection") this.content = retainApplicablePrices(this.content, previousArea);
    this.dirty = true;
    this.editKey++;
    return true;
  }

  selectGeo(resolution: CatalogResolution, countryCode?: string): Promise<boolean> { return this.select("geoSelection", resolution, countryCode); }
  selectTou(resolution: CatalogResolution): Promise<boolean> { return this.select("touSelection", resolution); }
  selectTariff(resolution: CatalogResolution): Promise<boolean> { return this.select("tariffSelection", resolution); }
  selectRetail(resolution: CatalogResolution): Promise<boolean> { return this.select("retailSelection", resolution); }

  private async selectPersonal(field: "touSelection" | "tariffSelection", copy: PersonalPriceCopy, record: PersonalPriceRecord): Promise<boolean> {
    if (!this.projectId) throw new Error("PROJECT_NOT_OPEN");
    if (record.catalogType !== (field === "touSelection" ? "tou-plans" : "proxy-tariffs")) throw new Error("PERSONAL_PRICE_CATEGORY_MISMATCH");
    const selectedArea = this.content.geoSelection?.data.priceAreaObjectId;
    if (selectedArea && selectedArea !== copy.priceAreaObjectId) throw new Error("PERSONAL_PRICE_AREA_MISMATCH");
    const key = ++this.requestKeys[field];
    const editKey = this.editKey;
    const projectId = this.projectId;
    const openRequestKey = this.openRequestKey;
    const hash = await this.hashData(record.data);
    if (key !== this.requestKeys[field] || editKey !== this.editKey || projectId !== this.projectId
      || openRequestKey !== this.openRequestKey) return false;
    this.content = { ...(this.content.schemaVersion === 4 ? asDraftContentV4(this.content) : asDraftContentV3(this.content)),
      [field]: personalSnapshot(copy, record, hash) };
    if (field === "tariffSelection" && this.content.schemaVersion === 4 && this.content.retailSelection?.residential) {
      this.content.retailSelection = null;
      delete this.content.residentialOverrides;
    }
    this.dirty = true; this.editKey++;
    return true;
  }

  selectPersonalTou(copy: PersonalPriceCopy, record: PersonalPriceRecord): Promise<boolean> { return this.selectPersonal("touSelection", copy, record); }
  selectPersonalTariff(copy: PersonalPriceCopy, record: PersonalPriceRecord): Promise<boolean> { return this.selectPersonal("tariffSelection", copy, record); }

  async saveDraft(): Promise<ProjectWorkingDraft> {
    if (!this.projectId) throw new Error("PROJECT_NOT_OPEN");
    const projectId=this.projectId,openKey=this.openRequestKey,revision=this.revision;
    const snapshotContent = this.content.schemaVersion === 4 ? asDraftContentV4(this.content)
      : this.content.schemaVersion === 3 ? asDraftContentV3(this.content) : asDraftContentV2(this.content);
    validateDraftTransition(snapshotContent, this.savedContent);
    const savedKey = this.editKey;
    const saved = await this.port.save(projectId, revision, snapshotContent);
    if(this.projectId!==projectId||this.openRequestKey!==openKey)throw Error('PROJECT_SAVE_STALE');
    if(saved.projectId!==projectId||saved.revision!==(revision??0)+1||
      canonical(asDraftContentV4(saved.content).weatherResourceReference??null)!==canonical(asDraftContentV4(snapshotContent).weatherResourceReference??null))throw Error('PROJECT_DRAFT_SAVE_RECEIPT_INVALID');
    this.savedContent = structuredClone(saved.content);
    this.revision = saved.revision;
    this.savedAt = saved.savedAt;
    if (savedKey === this.editKey) this.dirty = false;
    return saved;
  }
}
