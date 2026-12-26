// 产品版本号只在这里改，桌面端、网页端、接口和总后台共用一个号。
//   node scripts/release/version.mjs          查看并核对各处是否一致
//   node scripts/release/version.mjs next     升到下一个号（0.2.21 变 0.2.22）
//   node scripts/release/version.mjs 0.3.11   指定版本号，只能升不能降
// 规则：开发分支的号总是比已发布的大。每次发布后，先升号再继续开发；
// 同一个号下的多次测试版用源码提交号区分。
// 最后一段固定两位，从 11 到 99：0.2.99 之后是 0.3.11，0.9.99 之后是 1.0.11。
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const places = [
  ["package.json", /^( {2}"version": ")([^"]+)(")/m],
  ["apps/desktop/src-tauri/tauri.conf.json", /^( {2}"version": ")([^"]+)(")/m],
  ["apps/desktop/src-tauri/Cargo.toml", /^(\[package\]\r?\n(?:[^[\r\n].*\r?\n)*?version = ")([^"]+)(")/m],
  ["apps/desktop/src-tauri/Cargo.lock", /^(name = "yhcpower-desktop-rebuild"\r?\nversion = ")([^"]+)(")/m],
];
// The updater orders releases by these three numbers.
const parse = (text) => /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text)?.slice(1).map(Number);

export function readVersions(root) {
  return places.map(([file, pattern]) => {
    const version = pattern.exec(readFileSync(resolve(root, file), "utf8"))?.[2];
    if (!version) throw new Error(`${file} 里没有找到版本号`);
    return { file, version };
  });
}

export function currentVersion(root) {
  const found = readVersions(root);
  if (new Set(found.map((item) => item.version)).size !== 1) {
    throw new Error(`版本号不一致：${found.map((item) => `${item.file} ${item.version}`).join("，")}`);
  }
  return found[0].version;
}

const following = ([first, second, third]) =>
  third < 99 ? [first, second, Math.max(third + 1, 11)] : second < 9 ? [first, second + 1, 11] : [first + 1, 0, 11];

export function setVersion(root, wanted) {
  const now = parse(currentVersion(root));
  const next = wanted === "next" ? now && following(now) : parse(wanted);
  if (!now || !next) throw new Error("版本号要写成 0.2.21 这样的三段数字");
  const step = next.map((part, index) => part - now[index]).find((difference) => difference !== 0);
  if (next[2] < 11 || next[2] > 99) throw new Error("最后一段要在 11 到 99 之间");
  if (!(step > 0)) throw new Error(`新版本号要大于现在的 ${now.join(".")}`);
  const version = next.join(".");
  for (const [file, pattern] of places) {
    const path = resolve(root, file);
    writeFileSync(path, readFileSync(path, "utf8").replace(pattern, (_, before, _old, after) => before + version + after));
  }
  return version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  try {
    console.log(process.argv[2] ? setVersion(root, process.argv[2]) : currentVersion(root));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
