import { abandonCatalogRangeGroup, CatalogApiError, confirmCatalogRange, createCatalogRangeGroup, previewCatalogRange,
  previewCatalogRangePublication, publishCatalogRangeGroup, saveCatalogRangeGroup,
  type CatalogMonthRange, type CatalogRangeGroup, type CatalogRangePreview } from "../api/catalog";

// One formal price row is one exact month range (area, month and all identity
// dimensions). Every write goes through the existing month-range routes, which
// own the permission check, the overlap rules and the publication transaction.
export type TariffFieldKind = "dimension" | "price" | "text";
export type TariffField = Readonly<{ code: string; label: string; kind: TariffFieldKind }>;
export type TariffFieldGroup = Readonly<{ title: string; unit?: string; fields: readonly TariffField[] }>;
export type TariffFormValues = Record<string, string>;
export type TariffChange = Readonly<{ code: string; label: string; before: string; after: string }>;
export type PreparedTariffChange = Readonly<{ group: CatalogRangeGroup; preview: CatalogRangePreview; changes: readonly TariffChange[] }>;

const price = (code: string, label: string): TariffField => ({ code, label, kind: "price" });
export const tariffDimensionFields: readonly TariffField[] = [
  { code: "userCategory", label: "用电分类", kind: "dimension" }, { code: "userType", label: "代理购电类型", kind: "dimension" },
  { code: "billingMode", label: "计价方式", kind: "dimension" }, { code: "voltageLevel", label: "电压等级", kind: "dimension" },
];
export const tariffFieldGroups: readonly TariffFieldGroup[] = [
  { title: "电价", unit: "元/千瓦时", fields: [price("agencyPurchasePriceCnyPerKwh", "代理购电价"), price("SHARP", "尖价"),
    price("PEAK", "峰价"), price("FLAT", "平价"), price("VALLEY", "谷价"), price("DEEP_VALLEY", "深谷价")] },
  { title: "基本电费", unit: "容量：元/千伏安·月；需量：元/千瓦·月", fields: [
    price("capacityPriceCnyPerKvaMonth", "容量费用"), price("demandPriceCnyPerKwMonth", "需量费用")] },
  { title: "电价组成", unit: "元/千瓦时", fields: [price("TRANSMISSION_DISTRIBUTION_FEE", "输配电费"),
    price("LINE_LOSS_FEE", "上网环节线损费用"), price("SYSTEM_OPERATION_FEE", "系统运行费用"),
    price("GOVERNMENT_FUND_SURCHARGE", "政府性基金及附加"), price("COAL_CAPACITY_FEE", "煤电容量费用"),
    price("PUMPED_STORAGE_CAPACITY_FEE", "抽水蓄能容量费用"), price("RENEWABLE_ENERGY_FEE", "可再生能源费用"),
    price("ANCILLARY_SERVICE_FEE", "辅助服务费用"), price("DEVIATION_FEE", "偏差费用"),
    price("CROSS_SUBSIDY_ADJUSTMENT", "交叉补贴损益调整"), price("LINE_LOSS_PURCHASE_ADJUSTMENT", "线损采购损益调整")] },
];
/** Only rows restored from the approved workbook carry these two source texts. */
export const tariffSourceTextFields: readonly TariffField[] = [
  { code: "pendingAgencyPriceText", label: "代理购电价待选文本", kind: "text" },
  { code: "otherAreaMonthCategoryText", label: "其他区域月度分类_原名数值", kind: "text" },
];
const TIERS = ["SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY"] as const;
const COMPONENTS = tariffFieldGroups[2]!.fields.map(field => field.code);
const AGENCY_COMPONENT = "AGENCY_PURCHASE_PRICE";
const allFields = [...tariffDimensionFields, ...tariffFieldGroups.flatMap(group => group.fields), ...tariffSourceTextFields];
const DECIMAL = /^-?\d+(\.\d+)?$/;

type Data = Readonly<Record<string, unknown>>;
type PriceItem = Readonly<Record<string, unknown>>;
const isWorkbookRow = (data: Data) => Boolean(data.sourceWorkbookSha256);
const items = (value: unknown): readonly PriceItem[] => Array.isArray(value) ? value as PriceItem[] : [];
const text = (value: unknown) => value === null || value === undefined ? "" : String(value);

export function tariffFormValues(data: Data): TariffFormValues {
  const values: TariffFormValues = {};
  for (const field of [...tariffDimensionFields, ...tariffSourceTextFields]) values[field.code] = text(data[field.code]);
  for (const tier of TIERS) values[tier] = text(items(data.rates).find(item => item.tierCode === tier)?.energyPrice);
  for (const code of COMPONENTS) values[code] = text(items(data.components).find(item => item.componentCode === code)?.energyPrice);
  values.agencyPurchasePriceCnyPerKwh = text(isWorkbookRow(data) ? data.agencyPurchasePriceCnyPerKwh
    : items(data.components).find(item => item.componentCode === AGENCY_COMPONENT)?.energyPrice);
  values.capacityPriceCnyPerKvaMonth = text(data.capacityPriceCnyPerKvaMonth);
  values.demandPriceCnyPerKwMonth = text(data.demandPriceCnyPerKwMonth);
  values.taxIncluded = data.taxIncluded === false ? "false" : "true";
  return values;
}

export function tariffFormIssue(values: TariffFormValues): string | null {
  for (const field of tariffDimensionFields) if (!values[field.code]?.trim()) return `请填写${field.label}。`;
  for (const field of allFields) {
    const value = values[field.code]?.trim() ?? "";
    if (field.kind === "price" && value && !DECIMAL.test(value)) return `${field.label}“${value}”不是数字，请改成类似 0.6532 的数值；没有就留空。`;
  }
  for (const code of ["capacityPriceCnyPerKvaMonth", "demandPriceCnyPerKwMonth"])
    if (values[code]?.trim().startsWith("-")) return "容量费用和需量费用不能是负数。";
  if (values.agencyPurchasePriceCnyPerKwh?.trim() && values.pendingAgencyPriceText?.trim())
    return "已填写代理购电价数值，请清空“代理购电价待选文本”，两者只能保留一个。";
  return null;
}

export function tariffChanges(before: TariffFormValues, after: TariffFormValues): TariffChange[] {
  const show = (value: string) => value === "" ? "空" : value;
  const changes = allFields.map(field => ({ code: field.code, label: field.label,
    before: before[field.code] ?? "", after: (after[field.code] ?? "").trim() })).filter(change => change.before !== change.after)
    .map(change => ({ ...change, before: show(change.before), after: show(change.after) }));
  if (before.taxIncluded !== after.taxIncluded) {
    const tax = (value?: string) => value === "false" ? "不含税" : "含税";
    changes.push({ code: "taxIncluded", label: "含税状态", before: tax(before.taxIncluded), after: tax(after.taxIncluded) });
  }
  return changes;
}

/** Sparse patch: untouched fields are never sent, so their exact source text stays unchanged. */
export function tariffDataPatch(data: Data, values: TariffFormValues): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const rates: PriceItem[] = [], components: PriceItem[] = [];
  for (const { code } of tariffChanges(tariffFormValues(data), values)) {
    const value = values[code]?.trim() || null;
    if ((TIERS as readonly string[]).includes(code)) rates.push({ tierCode: code, energyPrice: value });
    else if (COMPONENTS.includes(code)) components.push({ componentCode: code, energyPrice: value });
    else if (code === "agencyPurchasePriceCnyPerKwh" && !isWorkbookRow(data)) components.push({ componentCode: AGENCY_COMPONENT, energyPrice: value });
    else patch[code] = code === "taxIncluded" ? values.taxIncluded !== "false" : value;
  }
  if (rates.length) patch.rates = rates;
  if (components.length) {
    patch.components = components;
    const priced = components.filter(item => item.energyPrice !== null).map(item => item.componentCode);
    const pending = Array.isArray(data.pendingComponentCodes) ? data.pendingComponentCodes : [];
    if (pending.some(code => priced.includes(code))) patch.pendingComponentCodes = pending.filter(code => !priced.includes(code));
  }
  return patch;
}

export function tariffRowRange(countryCode: string, data: Data): CatalogMonthRange {
  const only = (key: string) => [data[key] as string | boolean | null];
  return { countryCode, month: String(data.billingPeriod ?? ""), scopeType: "GLOBAL", ownerOemId: null,
    priceAreaObjectIds: [String(data.priceAreaObjectId ?? "")],
    dimensions: { userCategory: only("userCategory"), userType: only("userType"), billingMode: only("billingMode"),
      voltageLevel: only("voltageLevel"), taxIncluded: only("taxIncluded") } };
}

const messages: Readonly<Record<string, string>> = {
  VERSION_CONFLICT: "这条电价刚被更新过。请关闭后刷新，再重新修改；这次没有保存。",
  CURRENT_FORMAL_VALUE_CONFLICT: "相同分类在这个月已经有一条电价，不能重复。请直接修改原来那条；如果它已停用，请在“已停用的电价”里恢复。",
  AMBIGUOUS_EFFECTIVE_RELEASE: "这个月有多条重复的电价，请先核对来源，只保留一条。",
  SCHEMA_INVALID: "填写内容不符合要求，没有保存。请检查数值和分类。",
};
export function tariffErrorText(cause: unknown, fallback: string): string {
  if (cause instanceof CatalogApiError) return messages[cause.code] ?? (/[\u4e00-\u9fff]/.test(cause.message) ? cause.message : fallback);
  return cause instanceof Error && /[\u4e00-\u9fff]/.test(cause.message) ? cause.message : fallback;
}

export async function abandonTariffChange(prepared: Pick<PreparedTariffChange, "group">, actorId: string): Promise<void> {
  await abandonCatalogRangeGroup("proxy-tariffs", prepared.group.groupId, prepared.group.fingerprint, actorId);
}
async function reviewed(group: CatalogRangeGroup, actorId: string, changes: (group: CatalogRangeGroup) => Promise<{ group: CatalogRangeGroup; changes: readonly TariffChange[] }>): Promise<PreparedTariffChange> {
  let current = group;
  try {
    const result = await changes(group);
    current = result.group;
    return { ...result, preview: await previewCatalogRangePublication("proxy-tariffs", current.groupId, actorId) };
  } catch (cause) {
    // Leave no half-finished draft behind; the original error is what matters.
    await abandonTariffChange({ group: current }, actorId).catch(() => undefined);
    throw cause;
  }
}

/** Saves an isolated draft and returns the before/after list. Formal data is unchanged. */
export async function prepareTariffEdit(countryCode: string, row: Data, values: TariffFormValues, actorId: string): Promise<PreparedTariffChange> {
  const range = tariffRowRange(countryCode, row);
  const target = await previewCatalogRange("proxy-tariffs", range, "UPDATE", actorId);
  if (target.targetCount !== 1) throw new CatalogApiError("VERSION_CONFLICT", "", []);
  const group = await saveCatalogRangeGroup("proxy-tariffs", range, target.fingerprint, actorId);
  return reviewed(group, actorId, async draft => {
    const member = draft.members[0];
    if (draft.members.length !== 1 || !member || member.sourceReleaseId !== row.__releaseId) throw new CatalogApiError("VERSION_CONFLICT", "", []);
    const patch = tariffDataPatch(member.record.data, values);
    const saved = Object.keys(patch).length === 0 ? draft : await saveCatalogRangeGroup("proxy-tariffs", range, draft.fingerprint, actorId,
      draft.groupId, { [String(member.record.release.releaseId)]: patch });
    return { group: saved, changes: tariffChanges(tariffFormValues(row), tariffFormValues(saved.members[0]!.record.data)) };
  });
}

export type TariffArea = Readonly<{ objectId: string; releaseId: string; label: string }>;
/** More than one area means the administrator must choose; none is preselected. */
export type NewTariffTarget = Readonly<{ month: string; areas: readonly TariffArea[] }>;
export async function prepareTariffCreate(countryCode: string, month: string, area: TariffArea, values: TariffFormValues, sourceLocator: string, actorId: string): Promise<PreparedTariffChange> {
  const empty: Data = { priceAreaObjectId: area.objectId, priceAreaReleaseId: area.releaseId,
    city: null, gridZone: null, userCategory: null, userType: null, voltageLevel: null, billingMode: null, capacityBand: null,
    billingPeriod: month, touPlanReleaseId: null, currency: "CNY", energyUnit: "CNY/kWh", taxIncluded: true, rates: [],
    capacityPriceCnyPerKvaMonth: null, demandPriceCnyPerKwMonth: null, components: [], pendingComponentCodes: [],
    priceComponent: "TOTAL_RETAIL_TOU", dataStatus: null, sourceLevel: null, sourceName: null, sourceUrl: null, publishDate: null, collectDate: null };
  const patch = tariffDataPatch(empty, values);
  // Empty prices are absent in a new record; null items are only for clearing an existing one.
  const data: Data = { ...empty, ...patch };
  const range = tariffRowRange(countryCode, data);
  const group = await createCatalogRangeGroup("proxy-tariffs", range, [{ schemaVersion: "3.0.0", draft: {
    categoryCode: "PROXY_TARIFF", objectId: null, scopeType: "GLOBAL", ownerOemId: null, validFrom: `${month}-01T00:00:00Z`, validTo: null,
    businessMonth: month, sourceRefs: [{ sourceId: crypto.randomUUID(), sourceTypeCode: "ADMIN_CONFIRMED", locator: sourceLocator.trim() }], data } }], actorId);
  return reviewed(group, actorId, async draft => ({ group: draft,
    changes: tariffChanges(tariffFormValues({ taxIncluded: true }), tariffFormValues(draft.members[0]!.record.data)) }));
}

export async function publishTariffChange(prepared: PreparedTariffChange, actorId: string): Promise<void> {
  await publishCatalogRangeGroup("proxy-tariffs", prepared.group.groupId, prepared.preview.fingerprint, actorId);
}

/** Stopping and restoring change availability only; the stored prices stay as they are. */
export async function setTariffRowStopped(countryCode: string, row: Data, stopped: boolean, actorId: string): Promise<void> {
  const operation = stopped ? "STOP" : "RESTORE", range = tariffRowRange(countryCode, row);
  const target = await previewCatalogRange("proxy-tariffs", range, operation, actorId);
  if (target.targetCount !== 1 || target.changeCount !== 1) throw new CatalogApiError("VERSION_CONFLICT", "", []);
  await confirmCatalogRange("proxy-tariffs", range, operation, target.fingerprint, actorId);
}
