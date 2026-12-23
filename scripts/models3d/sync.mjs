// Run after changing anything under visual-v62 or packages/ui-components/src/model3d:
// copies the shared drawing code to the static pages and renews the list of reviewed files,
// which every build compares with what it ships.
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const project = fileURLToPath(new URL('../../', import.meta.url));
const shared = join(project, 'packages/ui-components/src/model3d');
const pages = join(project, 'apps/desktop/frontend/public/visual-v62');
const tiersFile = join(project, 'apps/desktop/frontend/knowledge-member-tiers.json');
const custodyFile = join(pages, 'source-custody.json');

copyFileSync(join(shared, 'sceneQuality.js'), join(pages, 'scene-quality.js'));
copyFileSync(join(shared, 'siteKit.js'), join(pages, 'site-kit.js'));
copyFileSync(join(shared, 'topology.js'), join(pages, 'topology.js'));
copyFileSync(join(shared, 'modelFile.js'), join(pages, 'model-file.js'));
copyFileSync(join(shared, 'meshoptDecoder.js'), join(pages, 'vendor/libs/meshopt-decoder.js'));

const digest = name => createHash('sha256').update(readFileSync(join(pages, name))).digest('hex');
// The lists keep their line endings, so that a change shows only what changed.
const save = (file, value, indent) => {
  const windows = readFileSync(file, 'utf8').includes('\r\n'), text = JSON.stringify(value, null, indent) + '\n';
  writeFileSync(file, windows ? text.replaceAll('\n', '\r\n') : text);
};

// The compressed models take the place of the ones they were made from; new ones are added.
const custody = JSON.parse(readFileSync(custodyFile, 'utf8'));
for (const found of readdirSync(pages, {recursive: true})) {
  const name = String(found).replaceAll('\\', '/');
  if (name.endsWith('.glb')) custody.installedFromSource[name] = digest(name);
}
save(custodyFile, custody, 2);
const provenanceFile = join(pages, 'source-asset-provenance.json');
const provenance = JSON.parse(readFileSync(provenanceFile, 'utf8'));
for (const entry of provenance) if (existsSync(join(pages, entry.file))) entry.sha256 = digest(entry.file);
save(provenanceFile, provenance, 2);

const tiers = JSON.parse(readFileSync(tiersFile, 'utf8')), members = new Set(tiers.full);
tiers.files = Object.fromEntries(readdirSync(pages, {recursive: true}).map(name => String(name).replaceAll('\\', '/'))
  .filter(name => statSync(join(pages, name)).isFile()).sort()
  .map(name => [name, {sha256: digest(name), byteLength: statSync(join(pages, name)).size, tier: members.has(name) ? 'FULL' : 'LITE'}]));
save(tiersFile, tiers, 2);
console.log(`已更新 ${Object.keys(tiers.files).length} 个文件的核对清单`);
