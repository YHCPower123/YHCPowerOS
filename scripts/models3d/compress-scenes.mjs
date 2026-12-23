// Compresses the GLB files of the teaching scenes in place. Files that are compressed already are left alone.
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {compressScene} from './compress.mjs';

const root = fileURLToPath(new URL('../../apps/desktop/frontend/public/visual-v62/', import.meta.url));
let before = 0, after = 0;
for (const name of readdirSync(root, {recursive: true}).map(String).filter(name => name.endsWith('.glb')).sort()) {
  const source = readFileSync(join(root, name));
  if (source.includes('EXT_meshopt_compression')) continue;
  const result = Buffer.from(await compressScene(source));
  if (result.length < source.length) writeFileSync(join(root, name), result);
  before += source.length; after += Math.min(source.length, result.length);
}
console.log(`教学场景模型：${(before / 1e6).toFixed(1)} MB → ${(after / 1e6).toFixed(1)} MB`);
