import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { currentVersion, readVersions, setVersion } from "../../scripts/release/version.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

function copy(t) {
  const folder = mkdtempSync(join(tmpdir(), "yhc-version-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const { file } of readVersions(root)) cpSync(join(root, file), join(folder, file), { recursive: true });
  return folder;
}

test("every shipped part carries the same product version", () => {
  assert.match(currentVersion(root), /^\d+\.\d+\.\d+$/);
});

test("the version only moves forward and changes nothing else", (t) => {
  const folder = copy(t);
  setVersion(folder, "7.1.9");
  const before = readFileSync(join(folder, "apps/desktop/src-tauri/Cargo.lock"), "utf8");
  assert.equal(setVersion(folder, "next"), "7.1.10");
  assert.equal(currentVersion(folder), "7.1.10");
  assert.equal(readFileSync(join(folder, "apps/desktop/src-tauri/Cargo.lock"), "utf8"),
    before.replace('name = "yhcpower-desktop-rebuild"\nversion = "7.1.9"', 'name = "yhcpower-desktop-rebuild"\nversion = "7.1.10"'));
  for (const wrong of ["7.1.10", "7.1.9", "7.0.99", "8.0", "v8.0.0"]) assert.throws(() => setVersion(folder, wrong));
  assert.equal(currentVersion(folder), "7.1.10");
});

test("a part left behind is named", (t) => {
  const folder = copy(t);
  setVersion(folder, "7.0.0");
  const path = join(folder, "package.json");
  writeFileSync(path, readFileSync(path, "utf8").replace('"version": "7.0.0"', '"version": "6.0.0"'));
  assert.throws(() => currentVersion(folder), /package\.json 6\.0\.0/);
});
