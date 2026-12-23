import { validateResidentialSelection, validateResidentialOverrides, type ResidentialOverrides } from "./residentialTariff";
import { validateDraftTransition, retainApplicablePrices, asDraftContentV2, asDraftContentV3, asDraftContentV4, decodeDraftContent, emptyDraftContentV1, type DraftContent, type LocalUnassignedDraft,type PvAdvancedInputs } from "./workingDraft";
import type { CatalogResolution } from "./catalogTypes";
import type { PersonalPriceCopy, PersonalPriceRecord } from "./personalPriceLibrary";
import { sha256Data, snapshot, personalSnapshot } from "./projectWorkflow";

export interface UnassignedDraftPort {
  openActive(): Promise<LocalUnassignedDraft | null>;
  save(expectedRevision: number | null, content: DraftContent): Promise<LocalUnassignedDraft>;
}

export class UnassignedDraftWorkflow {
  content: DraftContent = emptyDraftContentV1();
  scratchId: string | null = null;
  revision: number | null = null;
  savedAt: string | null = null;
  dirty = false;
  private savedContent: DraftContent | null = null;
  private editKey = 0;
  private requestKey = 0;

  constructor(private readonly port: UnassignedDraftPort,
    private readonly hashData: (data: Record<string, unknown>) => Promise<string> = sha256Data, private readonly defaultCountry = "CN") {
    if (defaultCountry !== "CN") this.content = {...asDraftContentV4(this.content), countryCode: defaultCountry};
  }

  async load(): Promise<LocalUnassignedDraft | null> {
    const saved = await this.port.openActive();
    if (!saved || this.dirty) return saved;
    this.content = decodeDraftContent(saved.content);
    this.savedContent = structuredClone(saved.content);
    this.savedContent = structuredClone(saved.content);
    this.scratchId = saved.scratchId;
    this.revision = saved.revision;
    this.savedAt = saved.savedAt;
    return saved;
  }

  editObjective(value: string): void {
    this.content = { ...this.content, objectiveText: value };
    this.dirty = true;
    this.editKey++;
  }

  invalidateCatalogSelections(): void { this.requestKey++; }

  editProjectName(value: string): void {
    this.content = { ...this.content, projectName: value };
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

  editCountry(countryCode: string): void {
    if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error("DRAFT_COUNTRY_INVALID");
    if (asDraftContentV4(this.content).countryCode === countryCode) return;
    this.content = { ...asDraftContentV4(this.content), countryCode,
      geoSelection: null, touSelection: null, tariffSelection: null, retailSelection: null };
    delete this.content.residentialOverrides;
    delete this.content.pvAdvanced;
    delete this.content.weatherResourceReference;
    this.dirty = true;
    this.editKey++;
    this.requestKey++;
  }

  selectPvAdvanced(value:PvAdvancedInputs,weatherReference?:import('./weatherResourceWorkflow').WeatherResourceReference|null):void {
    const next={...asDraftContentV4(this.content),pvAdvanced:value};
    if(weatherReference!==undefined){
      if(weatherReference===null)delete next.weatherResourceReference;
      else next.weatherResourceReference={...weatherReference};
    }
    this.content=decodeDraftContent(next);
    this.dirty=true;this.editKey++;
  }

  private async select(field: "geoSelection" | "touSelection" | "tariffSelection" | "retailSelection", resolution: CatalogResolution,
    countryCode?: string): Promise<boolean> {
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
    const key = ++this.requestKey;
    const editKey = this.editKey;
    const hash = await this.hashData(resolution.value.data);
    if (key !== this.requestKey || editKey !== this.editKey) return false;
    const currentCountry = this.content.schemaVersion === 4 ? this.content.countryCode : "CN";
    const base = field === "geoSelection" && countryCode && countryCode !== currentCountry
      ? { ...asDraftContentV4(this.content), countryCode, touSelection: null, tariffSelection: null, retailSelection: null }
      : this.content.schemaVersion === 4 ? asDraftContentV4(this.content)
        : this.content.schemaVersion === 3 ? asDraftContentV3(this.content) : asDraftContentV2(this.content);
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
    if (record.catalogType !== (field === "touSelection" ? "tou-plans" : "proxy-tariffs")) throw new Error("PERSONAL_PRICE_CATEGORY_MISMATCH");
    const selectedArea = this.content.schemaVersion === 1 ? null : this.content.geoSelection?.data.priceAreaObjectId;
    if (selectedArea && selectedArea !== copy.priceAreaObjectId) throw new Error("PERSONAL_PRICE_AREA_MISMATCH");
    const key = ++this.requestKey;
    const editKey = this.editKey;
    const hash = await this.hashData(record.data);
    if (key !== this.requestKey || editKey !== this.editKey) return false;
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

  async save(): Promise<LocalUnassignedDraft> {
    const savedContent = decodeDraftContent(this.content);
    validateDraftTransition(savedContent, this.savedContent);
    const editKey = this.editKey;
    const saved = await this.port.save(this.revision, savedContent);
    this.savedContent = structuredClone(saved.content);
    this.scratchId = saved.scratchId;
    this.revision = saved.revision;
    this.savedAt = saved.savedAt;
    if (editKey === this.editKey) {
      this.dirty = false;
    }
    return saved;
  }
}
