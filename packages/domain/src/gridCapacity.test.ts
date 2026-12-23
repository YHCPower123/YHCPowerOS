import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { annualFromMonth, energyCapacity, stationCapacity, type GridCapacityRule } from "./gridCapacity.ts";

const { gridCapacity: rule, monthWeights } = JSON.parse(readFileSync(
  new URL("../../../tests/fixtures/calculation-rules-current.json", import.meta.url), "utf8",
)) as { gridCapacity: GridCapacityRule; monthWeights: string[] };

test("one month becomes a year through month weights", () => {
  assert.equal(annualFromMonth("100000", 2, monthWeights), "1714285.7143");
  assert.equal(annualFromMonth("100000", 4, monthWeights), "1200000");
  assert.equal(annualFromMonth("100000", 13, monthWeights), null);
  assert.equal(annualFromMonth("0", 1, monthWeights), "0");
});

test("commercial transformer uses the listed sizes, then whole steps", () => {
  const size = (kwh: string) => energyCapacity(rule.COMMERCIAL_INDUSTRIAL, kwh);
  assert.deepEqual(["900000", "900001", "3428571", "3500000", "4000000", "5000000", "8571429"].map(size),
    ["315", "500", "1200", "1250", "1600", "2000", "4000"]);
  assert.equal(energyCapacity({ ...rule.COMMERCIAL_INDUSTRIAL, enabled: false }, "900000"), null);
});

test("household limit is one of the listed sizes", () => {
  assert.deepEqual(["3600", "10000", "20000", "45000"].map(kwh => energyCapacity(rule.RESIDENTIAL, kwh)),
    ["8", "12", "25", "60"]);
});

test("station voltage follows installed power and size carries it within the safety ratio", () => {
  const station = (kw: string) => {
    const found = stationCapacity(rule.UTILITY_SCALE, kw);
    return found && [found.line.voltageKv, found.size];
  };
  assert.deepEqual(station("20000"), ["10", "25000"]);
  assert.deepEqual(station("49999"), ["10", "63000"]);
  assert.deepEqual(station("50000"), ["35", "63000"]);
  assert.deepEqual(station("100000"), ["35", "120000"]);
  assert.deepEqual(station("100001"), ["110", "120000"]);
  assert.deepEqual(station("500000"), ["110", "600000"]);
  assert.equal(station("0"), null);
});
