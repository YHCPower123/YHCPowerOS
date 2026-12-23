import assert from "node:assert/strict";
import { test } from "node:test";

import { parseProxyTariffRelease, parseProxyTariffReleaseV2, validateProxyTariff } from "./proxyTariff.ts";
import { parseTouPlanRelease } from "./touPeriod.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function envelope(categoryCode: string, releaseId: string) {
  return {
    contractVersion: "1.0.0", categoryCode, objectId: id(categoryCode === "TOU_PLAN" ? 1 : 11), releaseId,
    version: 1, scopeType: "GLOBAL", ownerOemId: null, status: "PUBLISHED",
    validFrom: "2026-01-01T00:00:00Z", validTo: null,
    sourceRefs: [{ sourceId: id(categoryCode === "TOU_PLAN" ? 3 : 13), sourceTypeCode: "SYNTHETIC_SOURCE", locator: "synthetic://catalog" }],
    createdAt: "2026-01-01T00:00:00Z", createdBy: id(4), publishedAt: "2026-01-02T00:00:00Z", publishedBy: id(4), schemaVersion: "1.0.0",
  };
}
function tou() {
  return parseTouPlanRelease({
    release: envelope("TOU_PLAN", id(2)),
    data: { regionReleaseId: id(20), gridAreaReleaseId: id(21), displayName: "Synthetic", userCategoryCode: "INDUSTRIAL_GENERAL", voltageLevelCode: "VOLTAGE_SYNTHETIC", periods: [
      { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 0, endMinute: 720, tierCode: "VALLEY", order: 1 },
      { month: 1, dayTypeCode: "ALL_DAYS", startMinute: 720, endMinute: 1440, tierCode: "PEAK", order: 2 },
    ] },
  });
}
function tariff(rates: unknown[]) {
  return parseProxyTariffRelease({
    release: envelope("PROXY_TARIFF", id(12)),
    data: { regionReleaseId: id(20), gridAreaReleaseId: id(21), userCategoryCode: "INDUSTRIAL_GENERAL", voltageLevelCode: "VOLTAGE_SYNTHETIC", billingPeriod: "2026-01", touPlanReleaseId: id(2), currency: "CNY", energyUnit: "CNY/kWh", taxIncluded: true, rates },
  });
}

test("proxy tariff parser rejects duplicate rates and non-exact identifiers", () => {
  assert.throws(() => tariff([{ tierCode: "PEAK", energyPrice: 0.2 }, { tierCode: "PEAK", energyPrice: 0.3 }]));
  const invalid = { release: envelope("PROXY_TARIFF", id(12)), data: { regionReleaseId: id(20), gridAreaReleaseId: null, userCategoryCode: "INDUSTRIAL_GENERAL", voltageLevelCode: "VOLTAGE_SYNTHETIC", billingPeriod: "2026-01", touPlanReleaseId: "latest", currency: "CNY", energyUnit: "CNY/kWh", taxIncluded: true, rates: [{ tierCode: "PEAK", energyPrice: 0.2 }] } };
  assert.throws(() => parseProxyTariffRelease(invalid));
  const wrongVersion = { release: { ...envelope("PROXY_TARIFF", id(12)), schemaVersion: "2.0.0" }, data: { regionReleaseId: id(20), gridAreaReleaseId: null, userCategoryCode: "INDUSTRIAL_GENERAL", voltageLevelCode: "VOLTAGE_SYNTHETIC", billingPeriod: "2026-01", touPlanReleaseId: id(2), currency: "CNY", energyUnit: "CNY/kWh", taxIncluded: true, rates: [{ tierCode: "PEAK", energyPrice: 0.2 }] } };
  assert.throws(() => parseProxyTariffRelease(wrongVersion));
});

test("proxy tariff validation blocks missing tiers and scope mismatches", () => {
  const issues = validateProxyTariff(tariff([{ tierCode: "PEAK", energyPrice: 0.2 }]), tou());
  assert.ok(issues.some((issue) => issue.severity === "BLOCK" && issue.code === "TARIFF_RATE_MISSING"));
  const source = tou();
  const mismatch = parseTouPlanRelease({ ...source, data: { ...source.data, gridAreaReleaseId: null } });
  assert.ok(validateProxyTariff(tariff([{ tierCode: "PEAK", energyPrice: 0.2 }, { tierCode: "VALLEY", energyPrice: 0.1 }]), mismatch).some((issue) => issue.code === "CATALOG_SCOPE_MISMATCH"));
});

test("proxy tariff v2 keeps partial fields and treats missing calculation inputs as warnings", () => {
  const release = { ...envelope("PROXY_TARIFF", id(32)), schemaVersion: "2.0.0" };
  const record = parseProxyTariffReleaseV2({ release, data: {
    regionReleaseId: id(20), gridAreaReleaseId: null, city: null, gridZone: null, userCategory: null, userType: null,
    voltageLevel: null, billingMode: null, capacityBand: null, billingPeriod: null, touPlanReleaseId: null,
    currency: "CNY", energyUnit: "CNY/kWh", taxIncluded: true, rates: [],
    capacityPriceCnyPerKvaMonth: null, demandPriceCnyPerKwMonth: null, components: [], priceComponent: null,
    dataStatus: null, sourceLevel: null, sourceName: null, sourceUrl: null, publishDate: null, collectDate: null,
  }});
  assert.equal(record.data.taxIncluded, true);
  assert.ok(validateProxyTariff(record, null).every((issue) => issue.severity === "WARNING"));
});
