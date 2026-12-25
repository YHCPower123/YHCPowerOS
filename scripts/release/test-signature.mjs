// 测试安装包的签名。密钥只用于测试版，放在仓库以外；正式发布的签名不经过这里。
//   node scripts/release/test-signature.mjs key <密钥文件夹>            没有就生成一对，输出公钥（编译时用）
//   node scripts/release/test-signature.mjs sign <密钥文件夹> <文件>    在文件旁边写出 <文件>.minisig
// 格式同 minisign（先算 BLAKE2b，再用 Ed25519 签名），软件里的校验代码不用改。
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const [action, folderArgument, file] = process.argv.slice(2);
if (!["key", "sign"].includes(action) || !folderArgument || (action === "sign") !== Boolean(file)) {
  console.error("用法：test-signature.mjs key <密钥文件夹> | sign <密钥文件夹> <文件>");
  process.exit(64);
}
const folder = resolve(folderArgument);
const inside = relative(fileURLToPath(new URL("../../", import.meta.url)), folder);
if (!inside.startsWith("..") && !isAbsolute(inside)) {
  console.error("密钥不能放在仓库里");
  process.exit(1);
}
const privateFile = join(folder, "test-program-private.pem");
const publicFile = join(folder, "test-program-public.key");
const comment = "untrusted comment: YHCPowerOS TEST ONLY";

if (action === "key" && !existsSync(privateFile)) {
  mkdirSync(folder, { recursive: true });
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  writeFileSync(privateFile, privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 });
  writeFileSync(publicFile, `${comment}\n${Buffer.concat([Buffer.from("Ed"), randomBytes(8), raw]).toString("base64")}\n`, { flag: "wx" });
}
const publicText = readFileSync(publicFile);
if (action === "key") {
  console.log(publicText.toString("base64"));
} else {
  const key = createPrivateKey(readFileSync(privateFile));
  const known = Buffer.from(publicText.toString("utf8").split("\n")[1], "base64");
  if (!createPublicKey(key).export({ type: "spki", format: "der" }).subarray(-32).equals(known.subarray(10))) {
    throw new Error("公钥和私钥不是一对");
  }
  const signature = sign(null, createHash("blake2b512").update(readFileSync(file)).digest(), key);
  const trusted = `timestamp:${Math.floor(Date.now() / 1000)}\tfile:${basename(file)}\ttest`;
  const whole = sign(null, Buffer.concat([signature, Buffer.from(trusted)]), key);
  writeFileSync(`${file}.minisig`, `${comment}\n${Buffer.concat([Buffer.from("ED"), known.subarray(2, 10), signature]).toString("base64")}\n` +
    `trusted comment: ${trusted}\n${whole.toString("base64")}\n`);
}
