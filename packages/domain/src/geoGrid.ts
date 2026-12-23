import {
  CatalogContractValidationError,
  parseCatalogReleaseEnvelope,
  type CatalogErrorCode,
  type CatalogErrorResponse,
  type CatalogReleaseEnvelope,
} from "./catalogCore.ts";

export type AdminRegionLevel = "COUNTRY" | "PROVINCE" | "CITY" | "COUNTY";
export type DefaultPathType =
  | "PROVINCE_TO_DEFAULT_CITY"
  | "CITY_TO_DEFAULT_COUNTY";

export type AdminRegionData = Readonly<{
  regionCode: string;
  displayName: string;
  level: AdminRegionLevel;
  parentRegionReleaseId: string | null;
  active: boolean;
}>;

export type RegionDefaultPathData = Readonly<{
  pathType: DefaultPathType;
  sourceRegionReleaseId: string;
  targetRegionReleaseId: string;
}>;

export type GridAreaData = Readonly<{
  gridAreaCode: string;
  displayName: string;
}>;

export type RegionGridBindingData = Readonly<{
  regionReleaseId: string;
  gridAreaReleaseId: string;
  isDefault: boolean;
}>;

export type PriceAreaData = Readonly<{
  priceAreaCode: string;
  displayName: string;
}>;

export type RegionPriceAreaBindingData = Readonly<{
  regionReleaseId: string | null;
  gridAreaReleaseId: string | null;
  priceAreaReleaseId: string;
  isDefault: boolean;
}>;

export type RepresentativeLocationTarget = Readonly<{
  targetType: "REPRESENTATIVE_LOCATION";
  locator: string;
  resourceAreaObjectId: null;
  resourceAreaReleaseId: null;
}>;

export type ResourceAreaTarget = Readonly<{
  targetType: "RESOURCE_AREA";
  locator: null;
  resourceAreaObjectId: string;
  resourceAreaReleaseId: string;
}>;

export type RegionResourceBindingData = Readonly<{
  regionReleaseId: string;
  resourceTypeCode: string;
  target: RepresentativeLocationTarget | ResourceAreaTarget;
  isDefault: boolean;
}>;

export type GeoGridData =
  | AdminRegionData
  | RegionDefaultPathData
  | GridAreaData
  | RegionGridBindingData
  | PriceAreaData
  | RegionPriceAreaBindingData
  | RegionResourceBindingData;

export type GeoGridReleaseRecord = Readonly<{
  release: CatalogReleaseEnvelope;
  data: GeoGridData;
}>;

export type ResolutionScope = Readonly<{
  scopeType: "GLOBAL" | "OEM";
  ownerOemId: string | null;
}>;

export type LocationResolutionRequest = Readonly<{
  contractVersion: "1.0.0";
  effectiveAt: string;
  scope: ResolutionScope;
  provinceObjectId: string;
  cityObjectId: string | null;
  countyObjectId: string | null;
  gridAreaObjectId: string | null;
  priceAreaObjectId: string | null;
  resourceSelections: Readonly<Record<string, string | null>>;
}>;

export type ResolutionOrigin = "USER" | "SYSTEM_DEFAULT" | "SYSTEM_UNIQUE_MATCH";

export type ResolvedEntityRef = Readonly<{
  objectId: string;
  releaseId: string;
  version: number;
  origin: ResolutionOrigin;
  relationReleaseId: string | null;
}>;

export type ResolvedResourceRef = Readonly<{
  bindingObjectId: string;
  bindingReleaseId: string;
  bindingVersion: number;
  resourceTypeCode: string;
  origin: ResolutionOrigin;
  target: RepresentativeLocationTarget | ResourceAreaTarget;
}>;

export type LocationResolutionResult = Readonly<{
  contractVersion: "1.0.0";
  effectiveAt: string;
  scope: ResolutionScope;
  administrativePath: Readonly<{
    province: ResolvedEntityRef | null;
    city: ResolvedEntityRef | null;
    county: ResolvedEntityRef | null;
  }>;
  gridArea: ResolvedEntityRef | null;
  priceArea: ResolvedEntityRef | null;
  resources: readonly ResolvedResourceRef[];
  issues: readonly CatalogErrorResponse[];
}>;

export type GeoGridPublishedView = Readonly<{
  adminRegions: readonly GeoGridReleaseRecord[];
  defaultPaths: readonly GeoGridReleaseRecord[];
  gridAreas: readonly GeoGridReleaseRecord[];
  regionGridBindings: readonly GeoGridReleaseRecord[];
  priceAreas: readonly GeoGridReleaseRecord[];
  regionPriceAreaBindings: readonly GeoGridReleaseRecord[];
  regionResourceBindings: readonly GeoGridReleaseRecord[];
}>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORY_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
const RFC3339_UTC_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;

const GEO_GRID_CATEGORIES = [
  "ADMIN_REGION",
  "REGION_DEFAULT_PATH",
  "GRID_AREA",
  "REGION_GRID_BINDING",
  "PRICE_AREA",
  "REGION_PRICE_AREA_BINDING",
  "REGION_RESOURCE_BINDING",
] as const;

type GeoGridCategory = (typeof GEO_GRID_CATEGORIES)[number];

function fail(field: string): never {
  throw new CatalogContractValidationError(field);
}

function requireRecord(input: unknown, field: string): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return fail(field);
  }
  return input as Record<string, unknown>;
}

function requireExactFields(
  value: Record<string, unknown>,
  fields: readonly string[],
  field: string,
): void {
  const allowed = new Set(fields);
  if (
    Object.keys(value).length !== fields.length
    || Object.keys(value).some((key) => !allowed.has(key))
  ) {
    fail(field);
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return fail(field);
  }
  return value;
}

function requireText(value: unknown, field: string): string {
  return typeof value === "string" ? value : fail(field);
}

function requireUuid(value: unknown, field: string): string {
  const result = requireString(value, field);
  return UUID_PATTERN.test(result) ? result : fail(field);
}

function requireNullableUuid(value: unknown, field: string): string | null {
  return value === null ? null : requireUuid(value, field);
}

function requireCode(value: unknown, field: string): string {
  const result = requireString(value, field);
  return CATEGORY_CODE_PATTERN.test(result) ? result : fail(field);
}

function requireBoolean(value: unknown, field: string): boolean {
  return typeof value === "boolean" ? value : fail(field);
}

function requireUtc(value: unknown, field: string): string {
  const timestamp = requireString(value, field);
  const parts = RFC3339_UTC_PATTERN.exec(timestamp);
  const parsed = new Date(timestamp);
  if (
    parts === null
    || Number.isNaN(parsed.getTime())
    || parsed.getUTCFullYear() !== Number(parts[1])
    || parsed.getUTCMonth() + 1 !== Number(parts[2])
    || parsed.getUTCDate() !== Number(parts[3])
    || parsed.getUTCHours() !== Number(parts[4])
    || parsed.getUTCMinutes() !== Number(parts[5])
    || parsed.getUTCSeconds() !== Number(parts[6])
  ) {
    return fail(field);
  }
  return timestamp;
}

function parseTarget(value: unknown, field: string): RepresentativeLocationTarget | ResourceAreaTarget {
  const target = requireRecord(value, field);
  requireExactFields(
    target,
    ["targetType", "locator", "resourceAreaObjectId", "resourceAreaReleaseId"],
    field,
  );
  if (target.targetType === "REPRESENTATIVE_LOCATION") {
    if (target.resourceAreaObjectId !== null || target.resourceAreaReleaseId !== null) {
      fail(field);
    }
    return Object.freeze({
      targetType: "REPRESENTATIVE_LOCATION",
      locator: requireString(target.locator, `${field}.locator`),
      resourceAreaObjectId: null,
      resourceAreaReleaseId: null,
    });
  }
  if (target.targetType === "RESOURCE_AREA") {
    if (target.locator !== null) {
      fail(field);
    }
    return Object.freeze({
      targetType: "RESOURCE_AREA",
      locator: null,
      resourceAreaObjectId: requireUuid(
        target.resourceAreaObjectId,
        `${field}.resourceAreaObjectId`,
      ),
      resourceAreaReleaseId: requireUuid(
        target.resourceAreaReleaseId,
        `${field}.resourceAreaReleaseId`,
      ),
    });
  }
  return fail(`${field}.targetType`);
}

function parseData(category: GeoGridCategory, input: unknown): GeoGridData {
  const data = requireRecord(input, "data");
  switch (category) {
    case "ADMIN_REGION": {
      requireExactFields(data, ["regionCode", "displayName", "level", "parentRegionReleaseId", "active"], "data");
      const level = data.level;
      if (level !== "COUNTRY" && level !== "PROVINCE" && level !== "CITY" && level !== "COUNTY") {
        fail("data.level");
      }
      const parentRegionReleaseId = requireNullableUuid(data.parentRegionReleaseId, "data.parentRegionReleaseId");
      if ((level === "COUNTRY") !== (parentRegionReleaseId === null)) {
        fail("data.parentRegionReleaseId");
      }
      return Object.freeze({
        regionCode: requireCode(data.regionCode, "data.regionCode"),
        displayName: requireText(data.displayName, "data.displayName"),
        level,
        parentRegionReleaseId,
        active: requireBoolean(data.active, "data.active"),
      });
    }
    case "REGION_DEFAULT_PATH": {
      requireExactFields(data, ["pathType", "sourceRegionReleaseId", "targetRegionReleaseId"], "data");
      const pathType = data.pathType;
      if (pathType !== "PROVINCE_TO_DEFAULT_CITY" && pathType !== "CITY_TO_DEFAULT_COUNTY") {
        fail("data.pathType");
      }
      const sourceRegionReleaseId = requireUuid(data.sourceRegionReleaseId, "data.sourceRegionReleaseId");
      const targetRegionReleaseId = requireUuid(data.targetRegionReleaseId, "data.targetRegionReleaseId");
      if (sourceRegionReleaseId === targetRegionReleaseId) {
        fail("data.targetRegionReleaseId");
      }
      return Object.freeze({ pathType, sourceRegionReleaseId, targetRegionReleaseId });
    }
    case "GRID_AREA": {
      requireExactFields(data, ["gridAreaCode", "displayName"], "data");
      return Object.freeze({
        gridAreaCode: requireCode(data.gridAreaCode, "data.gridAreaCode"),
        displayName: requireString(data.displayName, "data.displayName"),
      });
    }
    case "REGION_GRID_BINDING": {
      requireExactFields(data, ["regionReleaseId", "gridAreaReleaseId", "isDefault"], "data");
      return Object.freeze({
        regionReleaseId: requireUuid(data.regionReleaseId, "data.regionReleaseId"),
        gridAreaReleaseId: requireUuid(data.gridAreaReleaseId, "data.gridAreaReleaseId"),
        isDefault: requireBoolean(data.isDefault, "data.isDefault"),
      });
    }
    case "PRICE_AREA": {
      requireExactFields(data, ["priceAreaCode", "displayName"], "data");
      return Object.freeze({
        priceAreaCode: requireCode(data.priceAreaCode, "data.priceAreaCode"),
        displayName: requireString(data.displayName, "data.displayName"),
      });
    }
    case "REGION_PRICE_AREA_BINDING": {
      requireExactFields(data, ["regionReleaseId", "gridAreaReleaseId", "priceAreaReleaseId", "isDefault"], "data");
      const regionReleaseId = requireNullableUuid(data.regionReleaseId, "data.regionReleaseId");
      const gridAreaReleaseId = requireNullableUuid(data.gridAreaReleaseId, "data.gridAreaReleaseId");
      if ((regionReleaseId === null) === (gridAreaReleaseId === null)) {
        fail("data");
      }
      return Object.freeze({
        regionReleaseId,
        gridAreaReleaseId,
        priceAreaReleaseId: requireUuid(data.priceAreaReleaseId, "data.priceAreaReleaseId"),
        isDefault: requireBoolean(data.isDefault, "data.isDefault"),
      });
    }
    case "REGION_RESOURCE_BINDING": {
      requireExactFields(data, ["regionReleaseId", "resourceTypeCode", "target", "isDefault"], "data");
      return Object.freeze({
        regionReleaseId: requireUuid(data.regionReleaseId, "data.regionReleaseId"),
        resourceTypeCode: requireCode(data.resourceTypeCode, "data.resourceTypeCode"),
        target: parseTarget(data.target, "data.target"),
        isDefault: requireBoolean(data.isDefault, "data.isDefault"),
      });
    }
  }
}

export function parseGeoGridRelease(input: unknown): GeoGridReleaseRecord {
  const record = requireRecord(input, "root");
  requireExactFields(record, ["release", "data"], "root");
  const release = parseCatalogReleaseEnvelope(record.release);
  if (!GEO_GRID_CATEGORIES.includes(release.categoryCode as GeoGridCategory) || release.schemaVersion !== "1.0.0") {
    fail("release.schemaVersion");
  }
  const data = parseData(release.categoryCode as GeoGridCategory, record.data);
  return Object.freeze({ release, data });
}

export function parseLocationResolutionRequest(input: unknown): LocationResolutionRequest {
  const request = requireRecord(input, "root");
  requireExactFields(
    request,
    ["contractVersion", "effectiveAt", "scope", "provinceObjectId", "cityObjectId", "countyObjectId", "gridAreaObjectId", "priceAreaObjectId", "resourceSelections"],
    "root",
  );
  if (request.contractVersion !== "1.0.0") {
    fail("contractVersion");
  }
  const scopeInput = requireRecord(request.scope, "scope");
  requireExactFields(scopeInput, ["scopeType", "ownerOemId"], "scope");
  if (scopeInput.scopeType !== "GLOBAL" && scopeInput.scopeType !== "OEM") {
    fail("scope.scopeType");
  }
  const ownerOemId = requireNullableUuid(scopeInput.ownerOemId, "scope.ownerOemId");
  if ((scopeInput.scopeType === "GLOBAL") !== (ownerOemId === null)) {
    fail("scope.ownerOemId");
  }
  const selectionsInput = requireRecord(request.resourceSelections, "resourceSelections");
  const selections: Record<string, string | null> = {};
  for (const [resourceTypeCode, objectId] of Object.entries(selectionsInput)) {
    requireCode(resourceTypeCode, `resourceSelections.${resourceTypeCode}`);
    selections[resourceTypeCode] = requireNullableUuid(
      objectId,
      `resourceSelections.${resourceTypeCode}`,
    );
  }
  const scope = Object.freeze({ scopeType: scopeInput.scopeType, ownerOemId });
  return Object.freeze({
    contractVersion: "1.0.0",
    effectiveAt: requireUtc(request.effectiveAt, "effectiveAt"),
    scope,
    provinceObjectId: requireUuid(request.provinceObjectId, "provinceObjectId"),
    cityObjectId: requireNullableUuid(request.cityObjectId, "cityObjectId"),
    countyObjectId: requireNullableUuid(request.countyObjectId, "countyObjectId"),
    gridAreaObjectId: requireNullableUuid(request.gridAreaObjectId, "gridAreaObjectId"),
    priceAreaObjectId: requireNullableUuid(request.priceAreaObjectId, "priceAreaObjectId"),
    resourceSelections: Object.freeze(selections),
  });
}

function category<T extends GeoGridData>(
  records: readonly GeoGridReleaseRecord[],
  code: GeoGridCategory,
): readonly (GeoGridReleaseRecord & Readonly<{ data: T }>)[] {
  return records.filter((record) => record.release.categoryCode === code) as unknown as readonly (
    GeoGridReleaseRecord & Readonly<{ data: T }>
  )[];
}

function effective(
  record: GeoGridReleaseRecord,
  request: LocationResolutionRequest,
): boolean {
  const release = record.release;
  return release.status === "PUBLISHED"
    && release.scopeType === request.scope.scopeType
    && release.ownerOemId === request.scope.ownerOemId
    && Date.parse(release.validFrom) <= Date.parse(request.effectiveAt)
    && (release.validTo === null || Date.parse(request.effectiveAt) < Date.parse(release.validTo));
}

function issue(
  request: LocationResolutionRequest,
  code: CatalogErrorCode,
  categoryCode: string,
  fieldPath: string,
  detailCode: string,
): CatalogErrorResponse {
  const message = code === "AMBIGUOUS_MATCH"
    ? "Multiple compatible records exist and no unique default is published."
    : code === "NO_EFFECTIVE_RELEASE"
      ? "No compatible effective record is published."
      : code === "REGION_GRID_INCOMPATIBLE"
        ? "The explicit grid selection is incompatible with the resolved region."
        : "The selected relationship is incompatible.";
  return Object.freeze({
    contractVersion: "1.0.0",
    code,
    message,
    categoryCode,
    fieldPath,
    scope: request.scope,
    details: Object.freeze([
      Object.freeze({
        code: detailCode,
        message: "Selection was left unresolved.",
        fieldPath,
      }),
    ]),
  });
}

function entity(
  record: GeoGridReleaseRecord,
  origin: ResolutionOrigin,
  relationReleaseId: string | null,
): ResolvedEntityRef {
  return Object.freeze({
    objectId: record.release.objectId,
    releaseId: record.release.releaseId,
    version: record.release.version,
    origin,
    relationReleaseId,
  });
}

type AdminRecord = GeoGridReleaseRecord & Readonly<{ data: AdminRegionData }>;
type GridRecord = GeoGridReleaseRecord & Readonly<{ data: GridAreaData }>;
type GridBindingRecord = GeoGridReleaseRecord & Readonly<{ data: RegionGridBindingData }>;
type PriceRecord = GeoGridReleaseRecord & Readonly<{ data: PriceAreaData }>;
type PriceBindingRecord = GeoGridReleaseRecord & Readonly<{ data: RegionPriceAreaBindingData }>;
type ResourceBindingRecord = GeoGridReleaseRecord & Readonly<{ data: RegionResourceBindingData }>;

function explicitAdmin(
  objectId: string,
  expectedLevel: AdminRegionLevel,
  parentReleaseId: string | null,
  fieldPath: string,
  admins: readonly AdminRecord[],
  request: LocationResolutionRequest,
  issues: CatalogErrorResponse[],
): AdminRecord | null {
  const matches = admins.filter((item) => item.release.objectId === objectId);
  if (matches.length === 0) {
    issues.push(issue(request, "NO_EFFECTIVE_RELEASE", "ADMIN_REGION", fieldPath, "NO_EFFECTIVE_RELEASE"));
    return null;
  }
  if (matches.length > 1) {
    issues.push(issue(request, "AMBIGUOUS_MATCH", "ADMIN_REGION", fieldPath, "MULTIPLE_MATCHES_NO_DEFAULT"));
    return null;
  }
  const match = matches[0]!;
  if (
    match.data.level !== expectedLevel
    || (parentReleaseId !== null && match.data.parentRegionReleaseId !== parentReleaseId)
  ) {
    issues.push(issue(request, "SCHEMA_INVALID", "ADMIN_REGION", fieldPath, "REGION_HIERARCHY_INCOMPATIBLE"));
    return null;
  }
  return match;
}

function defaultAdmin(
  source: AdminRecord,
  pathType: DefaultPathType,
  expectedLevel: AdminRegionLevel,
  fieldPath: string,
  paths: readonly (GeoGridReleaseRecord & Readonly<{ data: RegionDefaultPathData }>)[],
  admins: readonly AdminRecord[],
  request: LocationResolutionRequest,
  issues: CatalogErrorResponse[],
): readonly [AdminRecord, string] | null {
  const matches = paths.filter(
    (path) =>
      path.data.pathType === pathType
      && path.data.sourceRegionReleaseId === source.release.releaseId,
  );
  if (matches.length === 0) {
    issues.push(issue(request, "NO_EFFECTIVE_RELEASE", "REGION_DEFAULT_PATH", fieldPath, "DEFAULT_PATH_MISSING"));
    return null;
  }
  if (matches.length > 1) {
    issues.push(issue(request, "AMBIGUOUS_MATCH", "REGION_DEFAULT_PATH", fieldPath, "MULTIPLE_MATCHES_NO_DEFAULT"));
    return null;
  }
  const path = matches[0]!;
  const target = admins.find(
    (admin) => admin.release.releaseId === path.data.targetRegionReleaseId,
  );
  if (
    target === undefined
    || target.data.level !== expectedLevel
    || target.data.parentRegionReleaseId !== source.release.releaseId
  ) {
    issues.push(issue(request, "SCHEMA_INVALID", "REGION_DEFAULT_PATH", fieldPath, "DEFAULT_PATH_CROSS_PROVINCE"));
    return null;
  }
  return [target, path.release.releaseId] as const;
}

function chooseGrid(
  requestedObjectId: string | null,
  regionReleaseId: string,
  grids: readonly GridRecord[],
  bindings: readonly GridBindingRecord[],
  request: LocationResolutionRequest,
  issues: CatalogErrorResponse[],
): ResolvedEntityRef | null {
  const candidates = bindings
    .filter((binding) => binding.data.regionReleaseId === regionReleaseId)
    .flatMap((binding) => {
      const target = grids.find(
        (grid) => grid.release.releaseId === binding.data.gridAreaReleaseId,
      );
      return target === undefined ? [] : [{ binding, target }];
    });
  if (requestedObjectId !== null) {
    const matches = candidates.filter(({ target }) => target.release.objectId === requestedObjectId);
    if (matches.length !== 1) {
      issues.push(issue(request, "REGION_GRID_INCOMPATIBLE", "REGION_GRID_BINDING", "/gridArea", "EXPLICIT_GRID_INCOMPATIBLE"));
      return null;
    }
    return entity(matches[0]!.target, "USER", matches[0]!.binding.release.releaseId);
  }
  const defaults = candidates.filter(({ binding }) => binding.data.isDefault);
  if (defaults.length === 1) {
    return entity(defaults[0]!.target, "SYSTEM_DEFAULT", defaults[0]!.binding.release.releaseId);
  }
  if (defaults.length > 1 || candidates.length > 1) {
    issues.push(issue(request, "AMBIGUOUS_MATCH", "REGION_GRID_BINDING", "/gridArea", "MULTIPLE_MATCHES_NO_DEFAULT"));
    return null;
  }
  if (candidates.length === 1) {
    return entity(candidates[0]!.target, "SYSTEM_UNIQUE_MATCH", candidates[0]!.binding.release.releaseId);
  }
  issues.push(issue(request, "NO_EFFECTIVE_RELEASE", "REGION_GRID_BINDING", "/gridArea", "NO_EFFECTIVE_RELEASE"));
  return null;
}

function choosePrice(
  requestedObjectId: string | null,
  regionReleaseId: string,
  gridReleaseId: string | null,
  prices: readonly PriceRecord[],
  bindings: readonly PriceBindingRecord[],
  request: LocationResolutionRequest,
  issues: CatalogErrorResponse[],
): ResolvedEntityRef | null {
  const candidates = bindings
    .filter(
      (binding) =>
        binding.data.regionReleaseId === regionReleaseId
        || (gridReleaseId !== null && binding.data.gridAreaReleaseId === gridReleaseId),
    )
    .flatMap((binding) => {
      const target = prices.find(
        (price) => price.release.releaseId === binding.data.priceAreaReleaseId,
      );
      return target === undefined ? [] : [{ binding, target }];
    });
  const groups = new Map<string, typeof candidates>();
  for (const candidate of candidates) {
    const group = groups.get(candidate.target.release.releaseId) ?? [];
    group.push(candidate);
    groups.set(candidate.target.release.releaseId, group);
  }
  const pickRelation = (group: typeof candidates) => {
    const defaults = group.filter(({ binding }) => binding.data.isDefault);
    if (defaults.length === 1) return defaults[0]!;
    return group.length === 1 ? group[0]! : null;
  };
  if (requestedObjectId !== null) {
    const matchingGroups = [...groups.values()].filter(
      (group) => group[0]?.target.release.objectId === requestedObjectId,
    );
    const selected = matchingGroups.length === 1 ? pickRelation(matchingGroups[0]!) : null;
    if (selected === null) {
      issues.push(issue(request, "SCHEMA_INVALID", "REGION_PRICE_AREA_BINDING", "/priceArea", "EXPLICIT_PRICE_AREA_INCOMPATIBLE"));
      return null;
    }
    return entity(selected.target, "USER", selected.binding.release.releaseId);
  }
  const defaultGroups = [...groups.values()].filter((group) =>
    group.some(({ binding }) => binding.data.isDefault),
  );
  if (defaultGroups.length === 1) {
    const selected = pickRelation(defaultGroups[0]!);
    if (selected !== null) {
      return entity(selected.target, "SYSTEM_DEFAULT", selected.binding.release.releaseId);
    }
  }
  if (defaultGroups.length > 1 || groups.size > 1) {
    issues.push(issue(request, "AMBIGUOUS_MATCH", "REGION_PRICE_AREA_BINDING", "/priceArea", "MULTIPLE_MATCHES_NO_DEFAULT"));
    return null;
  }
  if (groups.size === 1) {
    const selected = pickRelation([...groups.values()][0]!);
    if (selected !== null) {
      return entity(selected.target, "SYSTEM_UNIQUE_MATCH", selected.binding.release.releaseId);
    }
  }
  if (groups.size > 0) {
    issues.push(issue(request, "AMBIGUOUS_MATCH", "REGION_PRICE_AREA_BINDING", "/priceArea", "MULTIPLE_MATCHES_NO_DEFAULT"));
  } else {
    issues.push(issue(request, "NO_EFFECTIVE_RELEASE", "REGION_PRICE_AREA_BINDING", "/priceArea", "NO_EFFECTIVE_RELEASE"));
  }
  return null;
}

function chooseResource(
  resourceTypeCode: string,
  requestedBindingObjectId: string | null,
  regionReleaseId: string,
  bindings: readonly ResourceBindingRecord[],
  request: LocationResolutionRequest,
  issues: CatalogErrorResponse[],
): ResolvedResourceRef | null {
  const fieldPath = `/resources/${resourceTypeCode}`;
  const candidates = bindings.filter(
    (binding) =>
      binding.data.regionReleaseId === regionReleaseId
      && binding.data.resourceTypeCode === resourceTypeCode,
  );
  let selected: ResourceBindingRecord | undefined;
  let origin: ResolutionOrigin;
  if (requestedBindingObjectId !== null) {
    const matches = candidates.filter(
      (binding) => binding.release.objectId === requestedBindingObjectId,
    );
    if (matches.length !== 1) {
      issues.push(issue(request, "SCHEMA_INVALID", "REGION_RESOURCE_BINDING", fieldPath, "EXPLICIT_RESOURCE_BINDING_INCOMPATIBLE"));
      return null;
    }
    selected = matches[0];
    origin = "USER";
  } else {
    const defaults = candidates.filter((binding) => binding.data.isDefault);
    if (defaults.length === 1) {
      selected = defaults[0];
      origin = "SYSTEM_DEFAULT";
    } else if (defaults.length === 0 && candidates.length === 1) {
      selected = candidates[0];
      origin = "SYSTEM_UNIQUE_MATCH";
    } else {
      issues.push(issue(
        request,
        candidates.length === 0 ? "NO_EFFECTIVE_RELEASE" : "AMBIGUOUS_MATCH",
        "REGION_RESOURCE_BINDING",
        fieldPath,
        candidates.length === 0 ? "NO_EFFECTIVE_RELEASE" : "MULTIPLE_MATCHES_NO_DEFAULT",
      ));
      return null;
    }
  }
  const resolved = selected!;
  return Object.freeze({
    bindingObjectId: resolved.release.objectId,
    bindingReleaseId: resolved.release.releaseId,
    bindingVersion: resolved.release.version,
    resourceTypeCode,
    origin,
    target: resolved.data.target,
  });
}

export function resolveGeoGridLocation(
  request: LocationResolutionRequest,
  view: GeoGridPublishedView,
): LocationResolutionResult {
  const issues: CatalogErrorResponse[] = [];
  const admins = category<AdminRegionData>(view.adminRegions, "ADMIN_REGION")
    .filter((item) => effective(item, request) && item.data.active);
  const paths = category<RegionDefaultPathData>(view.defaultPaths, "REGION_DEFAULT_PATH")
    .filter((item) => effective(item, request));
  const grids = category<GridAreaData>(view.gridAreas, "GRID_AREA")
    .filter((item) => effective(item, request));
  const gridBindings = category<RegionGridBindingData>(view.regionGridBindings, "REGION_GRID_BINDING")
    .filter((item) => effective(item, request));
  const prices = category<PriceAreaData>(view.priceAreas, "PRICE_AREA")
    .filter((item) => effective(item, request));
  const priceBindings = category<RegionPriceAreaBindingData>(view.regionPriceAreaBindings, "REGION_PRICE_AREA_BINDING")
    .filter((item) => effective(item, request));
  const resourceBindings = category<RegionResourceBindingData>(view.regionResourceBindings, "REGION_RESOURCE_BINDING")
    .filter((item) => effective(item, request));

  const provinceRecord = explicitAdmin(
    request.provinceObjectId,
    "PROVINCE",
    null,
    "/administrativePath/province",
    admins,
    request,
    issues,
  );
  const province = provinceRecord === null ? null : entity(provinceRecord, "USER", null);

  let cityRecord: AdminRecord | null = null;
  let city: ResolvedEntityRef | null = null;
  if (provinceRecord !== null) {
    if (request.cityObjectId !== null) {
      cityRecord = explicitAdmin(
        request.cityObjectId,
        "CITY",
        provinceRecord.release.releaseId,
        "/administrativePath/city",
        admins,
        request,
        issues,
      );
      city = cityRecord === null ? null : entity(cityRecord, "USER", null);
    } else {
      const selected = defaultAdmin(
        provinceRecord,
        "PROVINCE_TO_DEFAULT_CITY",
        "CITY",
        "/administrativePath/city",
        paths,
        admins,
        request,
        issues,
      );
      if (selected !== null) {
        cityRecord = selected[0];
        city = entity(selected[0], "SYSTEM_DEFAULT", selected[1]);
      }
    }
  } else if (request.cityObjectId !== null) {
    const unresolvedCity = explicitAdmin(
      request.cityObjectId,
      "CITY",
      null,
      "/administrativePath/city",
      admins,
      request,
      issues,
    );
    if (unresolvedCity !== null) {
      issues.push(issue(request, "SCHEMA_INVALID", "ADMIN_REGION", "/administrativePath/city", "REGION_HIERARCHY_INCOMPATIBLE"));
    }
  }

  let countyRecord: AdminRecord | null = null;
  let county: ResolvedEntityRef | null = null;
  if (cityRecord !== null) {
    if (request.countyObjectId !== null) {
      countyRecord = explicitAdmin(
        request.countyObjectId,
        "COUNTY",
        cityRecord.release.releaseId,
        "/administrativePath/county",
        admins,
        request,
        issues,
      );
      county = countyRecord === null ? null : entity(countyRecord, "USER", null);
    } else {
      const selected = defaultAdmin(
        cityRecord,
        "CITY_TO_DEFAULT_COUNTY",
        "COUNTY",
        "/administrativePath/county",
        paths,
        admins,
        request,
        issues,
      );
      if (selected !== null) {
        countyRecord = selected[0];
        county = entity(selected[0], "SYSTEM_DEFAULT", selected[1]);
      }
    }
  } else if (request.countyObjectId !== null) {
    const unresolvedCounty = explicitAdmin(
      request.countyObjectId,
      "COUNTY",
      null,
      "/administrativePath/county",
      admins,
      request,
      issues,
    );
    if (unresolvedCounty !== null) {
      issues.push(issue(request, "SCHEMA_INVALID", "ADMIN_REGION", "/administrativePath/county", "REGION_HIERARCHY_INCOMPATIBLE"));
    }
  }

  const deepest = countyRecord ?? cityRecord ?? provinceRecord;
  let gridArea: ResolvedEntityRef | null = null;
  let priceArea: ResolvedEntityRef | null = null;
  const resources: ResolvedResourceRef[] = [];
  if (deepest !== null) {
    gridArea = chooseGrid(
      request.gridAreaObjectId,
      deepest.release.releaseId,
      grids,
      gridBindings,
      request,
      issues,
    );
    priceArea = choosePrice(
      request.priceAreaObjectId,
      deepest.release.releaseId,
      gridArea?.releaseId ?? null,
      prices,
      priceBindings,
      request,
      issues,
    );
    for (const [resourceTypeCode, bindingObjectId] of Object.entries(request.resourceSelections)) {
      const resource = chooseResource(
        resourceTypeCode,
        bindingObjectId,
        deepest.release.releaseId,
        resourceBindings,
        request,
        issues,
      );
      if (resource !== null) resources.push(resource);
    }
  } else {
    if (request.gridAreaObjectId !== null) {
      issues.push(issue(request, "REGION_GRID_INCOMPATIBLE", "REGION_GRID_BINDING", "/gridArea", "EXPLICIT_GRID_INCOMPATIBLE"));
    }
    if (request.priceAreaObjectId !== null) {
      issues.push(issue(request, "SCHEMA_INVALID", "REGION_PRICE_AREA_BINDING", "/priceArea", "EXPLICIT_PRICE_AREA_INCOMPATIBLE"));
    }
    for (const [resourceTypeCode, bindingObjectId] of Object.entries(request.resourceSelections)) {
      const fieldPath = `/resources/${resourceTypeCode}`;
      issues.push(issue(
        request,
        bindingObjectId === null ? "NO_EFFECTIVE_RELEASE" : "SCHEMA_INVALID",
        "REGION_RESOURCE_BINDING",
        fieldPath,
        bindingObjectId === null ? "NO_EFFECTIVE_RELEASE" : "EXPLICIT_RESOURCE_BINDING_INCOMPATIBLE",
      ));
    }
  }

  return Object.freeze({
    contractVersion: "1.0.0",
    effectiveAt: request.effectiveAt,
    scope: request.scope,
    administrativePath: Object.freeze({ province, city, county }),
    gridArea,
    priceArea,
    resources: Object.freeze(resources),
    issues: Object.freeze(issues),
  });
}
