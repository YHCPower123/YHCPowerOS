// Builds the platform's own 3D model library from the delivered model package:
//   node build-library.mjs <package folder>
// apps/desktop/frontend/public/models3d/library.json  what there is and which products use it
// apps/desktop/frontend/public/models3d/files/*.glbz  one compressed model each (a gzip file holding a GLB)
// services/platform-api/src/yhcpower_platform/models3d/interior/            interiors, handed out by the server to members only
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {basename, join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {compactModel} from './compress.mjs';

const source = process.argv[2];
if (!source) throw Error('请给出模型包解压后的文件夹');
const project = fileURLToPath(new URL('../../', import.meta.url));
const target = join(project, 'apps/desktop/frontend/public/models3d');
const interiorTarget = join(project, 'services/platform-api/src/yhcpower_platform/models3d/interior');
for (const folder of [join(target, 'files'), interiorTarget]) {
  rmSync(folder, {recursive: true, force: true});
  mkdirSync(folder, {recursive: true});
}
const read = (...path) => JSON.parse(readFileSync(join(source, ...path), 'utf8'));
const round = values => values.map(value => Math.round(value * 1000) / 1000);
const total = {before: 0, after: 0, interiorBefore: 0, interiorAfter: 0};

/** Same input, same file name: a changed model gets a new name, so copies can be kept for good. */
function store(folder, bytes) {
  const packed = gzipSync(bytes, {level: 9}), file = createHash('sha256').update(packed).digest('hex').slice(0, 32);
  writeFileSync(join(folder, file + '.glbz'), packed);
  return {file, bytes: packed.length};
}

const GROUPS = {PV_MODULE: '光伏组件', PV_INVERTER: '逆变器', STORAGE: '储能', DIESEL: '柴油发电', CHARGING: '充电', WIND: '风电',
  TRANSFORMER: '变配电', CABLE: '电缆', TRAY: '桥架', PRIMARY_CABINET: '变配电', SECONDARY_CABINET: '变配电',
  PREFABRICATED_CABIN: '变配电', COMBINER: '变配电'};
const rows = read('产品库外观', 'mapping.json').rows.filter(row => row.url);
const inner = new Map(read('产品库内部联图', 'index.json').rows.map(row => [row.id, row]));
const boxes = new Map(read('产品库外观', 'manifest.json').map(item => [item.url, item]));
const byFile = Map.groupBy(rows, row => row.url);

const interiors = {};
const parts = new Set(readdirSync(join(source, '产品库内部联图', 'models')));
for (const name of [...parts].sort()) {
  const bytes = readFileSync(join(source, '产品库内部联图', 'models', name));
  const result = await compactModel(bytes, node => {
    const {id, label} = node.getExtras();
    return id ? {id, label: label ?? id} : null;
  });
  const saved = store(interiorTarget, result);
  interiors[basename(name, '.glb')] = saved;
  total.interiorBefore += bytes.length; total.interiorAfter += saved.bytes;
}

/** Catalogue names carry the internal code of the material, which says nothing to a reader. */
const plainName = name => name.replace(/^其他\s*/, '').replace(/\s+[a-z][A-Za-z0-9]*$/, '').trim();

const models = [];
for (const [url, users] of byFile) {
  const first = users[0], bytes = readFileSync(join(source, '产品库外观', url));
  const result = await compactModel(bytes, (node, mesh) =>
    [node, mesh].some(item => item.getExtras().externalLead) ? {id: 'lead', label: '外接线缆'} : null);
  const saved = store(join(target, 'files'), result), box = boxes.get(url);
  const asset = inner.get(first.productId)?.asset;
  models.push({
    id: basename(url, '.glb'),
    name: plainName(users.length > 1 && /[一-龥]/.test(first.family) ? first.family : first.name),
    group: GROUPS[first.subcategory] ?? GROUPS[first.category] ?? '辅材与施工',
    file: saved.file, bytes: saved.bytes,
    // Width, height, depth in metres; lowest point. Cables that lead away are not counted by `body`.
    size: round(box.size), floor: Math.round(box.min[1] * 1000) / 1000,
    ...(first.ports?.body && {body: round(first.ports.body)}),
    ...(first.turn && {turn: true}),
    ...(first.ports?.labels && {ports: Object.values(first.ports.labels)}),
    ...(interiors[asset] && {interior: interiors[asset].file}),
    products: users.map(user => user.productId),
  });
  total.before += bytes.length; total.after += saved.bytes;
}
models.sort((a, b) => a.group.localeCompare(b.group, 'zh') || a.id.localeCompare(b.id));
writeFileSync(join(target, 'library.json'), JSON.stringify({version: 1, models}).replaceAll('},{', '},\n{') + '\n');
const megabytes = value => (value / 1e6).toFixed(1) + ' MB';
console.log(`外观 ${models.length} 个：${megabytes(total.before)} → ${megabytes(total.after)}`);
console.log(`内部结构 ${Object.keys(interiors).length} 个：${megabytes(total.interiorBefore)} → ${megabytes(total.interiorAfter)}`);
